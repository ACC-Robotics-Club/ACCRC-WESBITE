'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  Clock,
  FileUp,
  FolderKanban,
  ListChecks,
  Loader2,
  Mail,
  Play,
  RefreshCw,
  Repeat,
  Send,
  Settings as SettingsIcon,
  UsersRound,
} from 'lucide-react';
import AdminGuard from '@/components/admin/AdminGuard';
import { Button } from '@/components/ui/Button';
import { EmptyState, Notice, StatCard, StatusPill, inputClass } from '@/components/tasks/TaskUI';
import ScheduleUploader from '@/components/tasks/admin/ScheduleUploader';
import CampaignsPanel from '@/components/tasks/admin/CampaignsPanel';
import TasksPanel from '@/components/tasks/admin/TasksPanel';
import MemberDirectoryPanel from '@/components/tasks/admin/MemberDirectoryPanel';
import SettingsPanel from '@/components/tasks/admin/SettingsPanel';
import FixedDatesPanel from '@/components/tasks/admin/FixedDatesPanel';
import { auth } from '@/lib/firebaseAuth';
import {
  dispatchPendingEmails,
  getCampaigns,
  getCommittees,
  getMemberDirectory,
  getNotifications,
  getPosts,
  getSubmissions,
  getFixedDateTemplates,
  getTaskActivities,
  getTaskSettings,
  getTasks,
  runClientFixedDateScheduler,
  runClientScheduler,
  sendTaskEmail,
  type Campaign,
  type Committee,
  type FacebookPost,
  type MemberRecord,
  type NotificationLog,
  type Submission,
  type Task,
  type FixedDateTemplate,
  type TaskActivity,
  type TaskSettings,
} from '@/lib/taskSystem';
import { DEFAULT_TASK_SETTINGS, formatDateTime, isOverdue } from '@/lib/taskCore';

type Tab = 'overview' | 'upload' | 'campaigns' | 'tasks' | 'fixed' | 'members' | 'settings';

const TABS: { id: Tab; label: string; icon: typeof BarChart3 }[] = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'upload', label: 'Upload Schedule', icon: FileUp },
  { id: 'campaigns', label: 'Campaigns', icon: FolderKanban },
  { id: 'tasks', label: 'Tasks', icon: ListChecks },
  { id: 'fixed', label: 'Fixed Dates', icon: Repeat },
  { id: 'members', label: 'Member Directory', icon: UsersRound },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

function AdminTasksInner() {
  const user = auth?.currentUser;
  const actor = useMemo(
    () => ({ uid: user?.uid || 'admin', name: user?.displayName || user?.email || 'Administrator' }),
    [user],
  );
  const getToken = useCallback(async () => {
    const current = auth?.currentUser;
    if (!current) throw new Error('Admin session expired. Sign in again.');
    return current.getIdToken();
  }, []);

  const [tab, setTab] = useState<Tab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [settings, setSettings] = useState<TaskSettings>({ ...DEFAULT_TASK_SETTINGS });
  const [members, setMembers] = useState<MemberRecord[]>([]);
  const [committees, setCommittees] = useState<Committee[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [posts, setPosts] = useState<FacebookPost[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [activities, setActivities] = useState<TaskActivity[]>([]);
  const [notifications, setNotifications] = useState<NotificationLog[]>([]);
  const [fixedTemplates, setFixedTemplates] = useState<FixedDateTemplate[]>([]);
  const ranInitialScheduler = useRef(false);

  const loadAll = useCallback(async () => {
    try {
      const [settingsData, directory, committeeList, campaignList, postList, taskList, submissionList, activityList, notificationList, fixedList] = await Promise.all([
        getTaskSettings(),
        getMemberDirectory().catch(() => [] as MemberRecord[]),
        getCommittees().catch(() => [] as Committee[]),
        getCampaigns(),
        getPosts(),
        getTasks(),
        getSubmissions(),
        getTaskActivities(),
        getNotifications().catch(() => [] as NotificationLog[]),
        getFixedDateTemplates().catch(() => [] as FixedDateTemplate[]),
      ]);
      setSettings(settingsData);
      setFixedTemplates(fixedList);
      setMembers(directory);
      setCommittees(committeeList);
      setCampaigns(campaignList);
      setPosts(postList);
      setTasks(taskList);
      setSubmissions(submissionList);
      setActivities(activityList);
      setNotifications(notificationList);
      setError(null);

      // Backup for the Vercel Cron job: if due posts still await task creation,
      // create them now (idempotent) and send their assignment emails.
      if (!ranInitialScheduler.current) {
        ranInitialScheduler.current = true;
        if (settingsData.autoSchedule) {
          try {
            const result = await runClientScheduler(settingsData, actor);
            if (result.createdTasks.length > 0) {
              let sent = 0;
              for (const task of result.createdTasks) {
                const mail = await sendTaskEmail('assigned', task);
                if (mail.sent) sent += 1;
              }
              const fixedResult = await runClientFixedDateScheduler(settingsData, actor);
              let fixedSent = 0;
              for (const task of fixedResult.createdTasks) {
                const mail = await sendTaskEmail('assigned', task);
                if (mail.sent) fixedSent += 1;
              }
              const totalCreated = result.createdTasks.length + fixedResult.createdTasks.length;
              const totalSent = sent + fixedSent;
              const fixedNote = fixedResult.postsCreated ? ` ${fixedResult.postsCreated} fixed-date post(s) generated.` : '';
              setNotice(`Scheduler created ${totalCreated} due task(s) automatically. ${totalSent} assignment email(s) sent.${fixedNote}`);
              const [refreshedTasks, refreshedPosts, refreshedCampaigns] = await Promise.all([getTasks(), getPosts(), getCampaigns()]);
              setTasks(refreshedTasks);
              setPosts(refreshedPosts);
              setCampaigns(refreshedCampaigns);
            } else {
              const fixedResult = await runClientFixedDateScheduler(settingsData, actor);
              if (fixedResult.createdTasks.length > 0 || fixedResult.postsCreated > 0) {
                let fixedSent = 0;
                for (const task of fixedResult.createdTasks) {
                  const mail = await sendTaskEmail('assigned', task);
                  if (mail.sent) fixedSent += 1;
                }
                setNotice(`Fixed-date scheduler created ${fixedResult.postsCreated} post(s) and ${fixedResult.createdTasks.length} task(s). ${fixedSent} email(s) sent.`);
                const [refreshedTasks, refreshedPosts, refreshedCampaigns] = await Promise.all([getTasks(), getPosts(), getCampaigns()]);
                setTasks(refreshedTasks);
                setPosts(refreshedPosts);
                setCampaigns(refreshedCampaigns);
              }
            }
          } catch (schedulerError) {
            console.warn('Client scheduler backup failed.', schedulerError);
          }
        }
      }
    } catch (err) {
      const message = (err as Error)?.message || 'Could not load task data.';
      setError(
        `${message} Make sure the new Firestore rules were published in the Firebase console and that this admin account has the admin custom claim.`,
      );
    } finally {
      setLoading(false);
    }
  }, [actor]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const stats = useMemo(() => {
    const pending = tasks.filter((t) => t.status === 'pending').length;
    const inProgress = tasks.filter((t) => t.status === 'in_progress').length;
    const submitted = tasks.filter((t) => ['submitted', 'under_review'].includes(t.status)).length;
    const approved = tasks.filter((t) => ['approved', 'completed'].includes(t.status)).length;
    const revision = tasks.filter((t) => t.status === 'revision_requested').length;
    const overdue = tasks.filter((t) => isOverdue(t)).length;
    return { pending, inProgress, submitted, approved, revision, overdue };
  }, [tasks]);

  const pendingEmails = useMemo(() => tasks.filter((t) => t.emailStatus === 'pending_dispatch' && t.status !== 'cancelled'), [tasks]);
  const recentNotifications = useMemo(() => notifications.slice(0, 25), [notifications]);

  const handleRunScheduler = async () => {
    setBusy('scheduler');
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      const response = await fetch('/api/tasks/cron/', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      const data = (await response.json().catch(() => ({}))) as { error?: string; paused?: boolean; createdTasks?: number; emailsSent?: number; emailsQueued?: number; emailsFailed?: number; remindersSent?: number; processedPosts?: number };
      if (!response.ok) throw new Error(data.error || `Server scheduler failed (${response.status}).`);
      const queuedNote = data.emailsQueued ? ` ${data.emailsQueued} email(s) queued for browser dispatch.` : '';
      setNotice(
        data.paused
          ? 'Automatic scheduling is paused in Settings. Server scheduler did nothing.'
          : `Scheduler finished: ${data.processedPosts || 0} post(s) processed, ${data.createdTasks || 0} task(s) created, ${data.emailsSent || 0} email(s) sent, ${data.emailsFailed || 0} failed, ${data.remindersSent || 0} reminder(s).${queuedNote}`,
      );
      await loadAll();
    } catch (serverError) {
      // Fall back to the in-browser scheduler when the server route cannot run
      // (for example during local development without a service account).
      try {
        const result = await runClientScheduler(settings, actor);
        let sent = 0;
        for (const task of result.createdTasks) {
          const mail = await sendTaskEmail('assigned', task);
          if (mail.sent) sent += 1;
        }
        setNotice(
          result.processedPosts === 0
            ? `No posts are due yet. (Server scheduler unavailable: ${(serverError as Error)?.message || 'unknown error'})`
            : `Browser scheduler created ${result.createdTasks.length} task(s), ${sent} email(s) sent. (Server scheduler unavailable: ${(serverError as Error)?.message || 'unknown error'})`,
        );
        await loadAll();
      } catch (err) {
        setError((err as Error)?.message || 'Scheduler failed.');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleDispatchEmails = async () => {
    setBusy('emails');
    setError(null);
    setNotice(null);
    try {
      const result = await dispatchPendingEmails(tasks);
      setNotice(`Queued emails processed: ${result.sent} sent, ${result.failed} failed. Check the notification log for any error details.`);
      await loadAll();
    } catch (err) {
      setError((err as Error)?.message || 'Could not dispatch queued emails.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="container-content min-h-screen pb-16 pt-8 text-[#141210]">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/admin" className="font-mono text-xs font-bold uppercase tracking-wider text-[#6b6258] hover:text-[#c94030]">← Admin Hub</Link>
          <p className="mt-3 font-mono text-xs uppercase tracking-widest text-[#c94030]">SKRC Task Management System</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#141210]">Task Management</h1>
          <p className="mt-2 max-w-2xl text-sm text-[#3a3530]">
            Upload a Facebook content schedule, pick a committee, review the AI extraction, and let the system assign tasks and notify members.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => void loadAll()} disabled={!!busy}><RefreshCw size={14} /> Refresh</Button>
          <Button type="button" onClick={() => void handleRunScheduler()} loading={busy === 'scheduler'} disabled={!!busy}><Play size={14} /> Run Scheduler Now</Button>
          <Link href="/admin/committees/" className="inline-flex items-center justify-center rounded border border-[#cfc9bc] bg-[#ede7da] px-4 py-2 text-[0.75rem] font-semibold uppercase tracking-[0.07em] text-[#141210] hover:bg-[#e6dfd1]">
            <UsersRound size={14} className="mr-1.5" /> Committees
          </Link>
        </div>
      </div>

      <div className="mb-6 flex overflow-x-auto border-b border-[#cfc9bc]" role="tablist" aria-label="Task management sections">
        {TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 px-4 py-3 font-mono text-xs font-bold uppercase tracking-wider transition-colors ${
                active ? 'border-[#c94030] bg-[#141210] text-[#c94030]' : 'border-transparent text-[#3a3530] hover:bg-[#ede7da]'
              }`}
            >
              <Icon size={14} /> {item.label}
              {item.id === 'tasks' && tasks.length > 0 && <span className="ml-1 rounded bg-[#c94030] px-1.5 py-0.5 text-[10px] text-white">{tasks.length}</span>}
            </button>
          );
        })}
      </div>

      {error && <div className="mb-5"><Notice kind="error">{error}</Notice></div>}
      {notice && <div className="mb-5"><Notice kind="success">{notice}</Notice></div>}

      {loading ? (
        <div className="flex flex-col items-center justify-center py-16">
          <Loader2 className="mb-3 h-8 w-8 animate-spin text-[#c94030]" />
          <p className="font-mono text-xs uppercase tracking-widest text-[#6b6258]">Loading task management data...</p>
        </div>
      ) : (
        <>
          {tab === 'overview' && (
            <div className="space-y-6">
              <section className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                <StatCard label="Campaigns" value={campaigns.filter((c) => c.status === 'active').length} hint={`${campaigns.length} total`} />
                <StatCard label="Posts" value={posts.length} />
                <StatCard label="Assigned Tasks" value={tasks.length} />
                <StatCard label="Pending" value={stats.pending} accent="#6b6258" />
                <StatCard label="In Progress" value={stats.inProgress} accent="#b26a00" />
                <StatCard label="Submitted" value={stats.submitted} accent="#1d5fa8" hint={stats.revision ? `${stats.revision} revision requested` : undefined} />
                <StatCard label="Approved" value={stats.approved} accent="#2f7d4f" />
              </section>

              {(stats.overdue > 0 || pendingEmails.length > 0) && (
                <section className="flex flex-wrap items-center gap-3 rounded border border-[#b26a00]/40 bg-[#b26a00]/10 p-4 text-sm text-[#7a4a00]">
                  <AlertTriangle size={16} />
                  {stats.overdue > 0 && <span><strong>{stats.overdue}</strong> task(s) are overdue.</span>}
                  {pendingEmails.length > 0 && (
                    <>
                      <span><strong>{pendingEmails.length}</strong> assignment email(s) are queued for browser dispatch.</span>
                      <Button type="button" size="sm" loading={busy === 'emails'} onClick={() => void handleDispatchEmails()}>
                        <Send size={13} /> Send Queued Emails
                      </Button>
                    </>
                  )}
                </section>
              )}

              <section className="grid gap-5 lg:grid-cols-2">
                <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5">
                  <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-[#141210]"><CalendarClock size={17} className="text-[#c94030]" /> How It Works</h2>
                  <ol className="space-y-2 text-sm leading-relaxed text-[#3a3530]">
                    <li><strong>1.</strong> Open <button type="button" className="font-bold text-[#c94030] underline" onClick={() => setTab('upload')}>Upload Schedule</button> and choose a committee from the existing 84-member directory.</li>
                    <li><strong>2.</strong> Upload the Facebook content schedule and review the AI extraction.</li>
                    <li><strong>3.</strong> Confirm. Posts are saved, tasks are generated from templates, and members receive EmailJS notifications.</li>
                    <li><strong>4.</strong> Tasks due later are created automatically {settings.preparationDays} day(s) before the publication date by the cron scheduler.</li>
                    <li><strong>5.</strong> Members submit work from <code>/member/tasks</code>; everyone can see team progress in <code>/member/workspace</code>.</li>
                  </ol>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button type="button" size="sm" onClick={() => setTab('upload')}><FileUp size={13} /> Upload Schedule</Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setTab('members')}><UsersRound size={13} /> Member Directory ({members.length})</Button>
                  </div>
                </div>

                <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h2 className="flex items-center gap-2 text-lg font-bold text-[#141210]"><Mail size={17} className="text-[#c94030]" /> Notification Log</h2>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#6b6258]">{notifications.length} records</span>
                  </div>
                  {recentNotifications.length === 0 ? (
                    <p className="text-sm text-[#6b6258]">No notifications recorded yet. Assignment emails are logged here with sent/failed status.</p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-[#141210] font-mono text-[10px] uppercase text-white">
                          <tr>
                            <th className="px-2 py-1.5">Recipient</th>
                            <th className="px-2 py-1.5">Subject</th>
                            <th className="px-2 py-1.5">Status</th>
                            <th className="px-2 py-1.5">When</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#e3ded2]">
                          {recentNotifications.map((item) => (
                            <tr key={item.id}>
                              <td className="px-2 py-1.5 font-semibold text-[#141210]">{item.recipientName || item.recipientEmail || 'Admin'}</td>
                              <td className="px-2 py-1.5 text-[#3a3530]">
                                {item.subject}
                                {item.problem && <span className="mt-0.5 block text-[10px] text-[#c72c2c]">{item.problem}</span>}
                              </td>
                              <td className="px-2 py-1.5 font-mono text-[10px] uppercase text-[#6b6258]">{item.status}</td>
                              <td className="px-2 py-1.5 font-mono text-[10px] text-[#6b6258]">{formatDateTime(item.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>

              <section className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5">
                <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-[#141210]"><Clock size={17} className="text-[#c94030]" /> Recent Tasks</h2>
                {tasks.length === 0 ? (
                  <EmptyState title="No tasks yet." hint="Upload a content schedule to create the first campaign and tasks." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-[#141210] font-mono text-[11px] uppercase text-white">
                        <tr>
                          <th className="px-3 py-2">Task</th>
                          <th className="px-3 py-2">Member</th>
                          <th className="px-3 py-2">Deadline</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Email</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#e3ded2]">
                        {tasks.slice(0, 8).map((task) => (
                          <tr key={task.id}>
                            <td className="px-3 py-2">
                              <p className="font-semibold text-[#141210]">{task.title}</p>
                              <p className="font-mono text-[10px] uppercase text-[#c94030]">{task.campaignName}</p>
                            </td>
                            <td className="px-3 py-2 text-xs text-[#3a3530]">{task.assignedMemberName}<span className="block text-[10px] text-[#6b6258]">{task.assignedRole}</span></td>
                            <td className={`px-3 py-2 font-mono text-[11px] ${isOverdue(task) ? 'font-bold text-[#c72c2c]' : 'text-[#6b6258]'}`}>{formatDateTime(task.deadline)}</td>
                            <td className="px-3 py-2"><StatusPill status={task.status} /></td>
                            <td className="px-3 py-2 font-mono text-[10px] uppercase text-[#6b6258]">{task.emailStatus || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="mt-3">
                      <Button type="button" size="sm" variant="secondary" onClick={() => setTab('tasks')}><CheckCircle2 size={13} /> Manage All Tasks</Button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'upload' && (
            <ScheduleUploader
              members={members}
              committees={committees}
              settings={settings}
              actor={{ ...actor, getToken }}
              onCreated={async () => { await loadAll(); }}
            />
          )}

          {tab === 'campaigns' && (
            <CampaignsPanel campaigns={campaigns} posts={posts} tasks={tasks} settings={settings} actor={actor} onRefresh={async () => { await loadAll(); }} />
          )}

          {tab === 'tasks' && (
            <TasksPanel
              tasks={tasks}
              members={members}
              campaigns={campaigns}
              posts={posts}
              submissions={submissions}
              activities={activities}
              settings={settings}
              actor={actor}
              onRefresh={async () => { await loadAll(); }}
            />
          )}

          {tab === 'fixed' && (
            <FixedDatesPanel
              templates={fixedTemplates}
              members={members}
              settings={settings}
              posts={posts}
              actor={actor}
              onRefresh={async () => { await loadAll(); }}
            />
          )}

          {tab === 'members' && (
            <MemberDirectoryPanel members={members} onRefresh={async () => { await loadAll(); }} />
          )}

          {tab === 'settings' && (
            <SettingsPanel settings={settings} onSaved={async () => { await loadAll(); }} />
          )}
        </>
      )}
    </div>
  );
}

export default function AdminTasksPage() {
  return (
    <AdminGuard>
      <AdminTasksInner />
    </AdminGuard>
  );
}
