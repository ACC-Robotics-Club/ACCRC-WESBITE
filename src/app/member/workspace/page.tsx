'use client';

import { useEffect, useMemo, useState } from 'react';
import { Eye, Filter, RefreshCw, Search } from 'lucide-react';
import MemberGuard, { type TaskMemberSession } from '@/components/tasks/MemberGuard';
import { Button } from '@/components/ui/Button';
import { EmptyState, Notice, StatusPill, inputClass, selectClass } from '@/components/tasks/TaskUI';
import SubmissionItem from '@/components/tasks/SubmissionItem';
import TasksPanel from '@/components/tasks/admin/TasksPanel';
import {
  getCampaigns,
  getPosts,
  getSubmissions,
  getTaskActivities,
  getTaskSettings,
  getTasks,
  type Campaign,
  type FacebookPost,
  type MemberRecord,
  type Submission,
  type Task,
  type TaskActivity,
  type TaskSettings,
} from '@/lib/taskSystem';
import { DEFAULT_TASK_SETTINGS, TASK_STATUSES, formatDate, formatDateTime, toDateInput } from '@/lib/taskCore';

function WorkspaceInner({ session }: { session: TaskMemberSession }) {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [posts, setPosts] = useState<FacebookPost[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [activities, setActivities] = useState<TaskActivity[]>([]);
  const [settings, setSettings] = useState<TaskSettings>({ ...DEFAULT_TASK_SETTINGS });
  const [members, setMembers] = useState<MemberRecord[]>([]);
  const [managerError, setManagerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [campaignId, setCampaignId] = useState('all');
  const [memberId, setMemberId] = useState('all');
  const [role, setRole] = useState('all');
  const [status, setStatus] = useState('all');
  const [pageFilter, setPageFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [submissionType, setSubmissionType] = useState('all');
  const [search, setSearch] = useState('');

  const load = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      setError(null);
      setManagerError(null);
      const [campaignList, postList, taskList, submissionList, activityList, settingsData] = await Promise.all([
        getCampaigns(),
        getPosts(),
        getTasks(),
        getSubmissions(),
        getTaskActivities().catch(() => [] as TaskActivity[]),
        getTaskSettings().catch(() => ({ ...DEFAULT_TASK_SETTINGS })),
      ]);
      setCampaigns(campaignList);
      setPosts(postList);
      setTasks(taskList);
      setSubmissions(submissionList);
      setActivities(activityList);
      setSettings(settingsData);
      if (session.sharedViewer) {
        try {
          const token = await session.user.getIdToken();
          const response = await fetch('/api/tasks/directory/', { headers: { Authorization: `Bearer ${token}` } });
          const data = (await response.json().catch(() => ({}))) as { members?: MemberRecord[]; error?: string };
          if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
          setMembers(data.members || []);
        } catch (directoryError) {
          setManagerError((directoryError as Error)?.message || 'Could not load the member directory for task assignment.');
        }
      }
    } catch (err) {
      setError((err as Error)?.message || 'Could not load the team workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const membersWithTasks = useMemo(() => {
    const map = new Map<string, string>();
    tasks.forEach((task) => {
      if (task.assignedMemberId) map.set(task.assignedMemberId, task.assignedMemberName || task.assignedMemberEmail);
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [tasks]);

  const roles = useMemo(() => Array.from(new Set(tasks.map((task) => task.assignedRole).filter(Boolean))).sort(), [tasks]);
  const pages = useMemo(() => Array.from(new Set([...posts.map((p) => p.pageName), ...tasks.map((t) => t.facebookPage)].filter(Boolean))).sort(), [posts, tasks]);

  const submissionsByTask = useMemo(() => {
    const map = new Map<string, Submission[]>();
    submissions.forEach((submission) => {
      const list = map.get(submission.taskId) || [];
      list.push(submission);
      map.set(submission.taskId, list);
    });
    map.forEach((list) => list.sort((a, b) => (b.version || 0) - (a.version || 0)));
    return map;
  }, [submissions]);

  const hasTaskFilters = memberId !== 'all' || role !== 'all' || status !== 'all' || submissionType !== 'all';

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((task) => {
      if (campaignId !== 'all' && task.campaignId !== campaignId) return false;
      if (memberId !== 'all' && task.assignedMemberId !== memberId) return false;
      if (role !== 'all' && task.assignedRole !== role) return false;
      if (status !== 'all' && task.status !== status) return false;
      if (pageFilter !== 'all' && task.facebookPage !== pageFilter) return false;
      if (dateFilter && toDateInput(task.publicationDate) !== dateFilter) return false;
      const taskSubs = submissionsByTask.get(task.id) || [];
      if (submissionType !== 'all') {
        if (submissionType === 'none') {
          if (taskSubs.length > 0) return false;
        } else if (!taskSubs.some((s) => s.submissionType === submissionType || (submissionType === 'file' && s.fileUrl) || (submissionType === 'drive' && s.driveUrl) || (submissionType === 'caption' && s.captionText))) {
          return false;
        }
      }
      if (!q) return true;
      const haystack = [
        task.title,
        task.campaignName,
        task.postTitle,
        task.assignedMemberName,
        task.assignedRole,
        task.facebookPage,
        task.instructions,
        ...taskSubs.flatMap((s) => [s.memberName, s.fileName, s.captionText, s.comments]),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [tasks, submissionsByTask, campaignId, memberId, role, status, pageFilter, dateFilter, submissionType, search]);

  const clearFilters = () => {
    setCampaignId('all');
    setMemberId('all');
    setRole('all');
    setStatus('all');
    setPageFilter('all');
    setDateFilter('');
    setSubmissionType('all');
    setSearch('');
  };

  const renderTask = (task: Task) => {
    const taskSubs = submissionsByTask.get(task.id) || [];
    return (
      <details key={task.id} className="group rounded border border-[#cfc9bc] bg-[#f6f0e7]">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 p-3">
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-[#141210]">{task.title}</span>
              <StatusPill status={task.status} />
            </span>
            <span className="mt-1 block font-mono text-[11px] text-[#6b6258]">
              {task.assignedRole} · {task.assignedMemberName} · Deadline {formatDateTime(task.deadline)} · {taskSubs.length} submission{taskSubs.length === 1 ? '' : 's'}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-wider text-[#c94030]">
            <Eye size={13} /> View
          </span>
        </summary>
        <div className="space-y-3 border-t border-[#cfc9bc] p-3">
          <div className="grid gap-1 font-mono text-[11px] text-[#6b6258] sm:grid-cols-2">
            <span>Campaign: <strong className="text-[#141210]">{task.campaignName || '—'}</strong></span>
            <span>Post: <strong className="text-[#141210]">{task.postTitle || '—'}</strong></span>
            <span>Facebook Page: <strong className="text-[#141210]">{task.facebookPage || '—'}</strong></span>
            <span>Publication: <strong className="text-[#141210]">{formatDate(task.publicationDate)}{task.publicationTime ? ` · ${task.publicationTime}` : ''}</strong></span>
          </div>
          <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-3 text-sm whitespace-pre-wrap text-[#3a3530]">{task.instructions}</div>
          {task.status === 'revision_requested' && task.feedback && (
            <p className="rounded border border-[#c72c2c]/30 bg-[#c72c2c]/10 p-2 text-xs text-[#c72c2c]"><strong>Revision feedback:</strong> {task.feedback}</p>
          )}
          {taskSubs.length === 0 ? (
            <p className="text-xs text-[#6b6258]">No submissions yet.</p>
          ) : (
            <div className="space-y-2">
              <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#6b6258]">Submission history (read-only)</p>
              {taskSubs.map((submission) => <SubmissionItem key={submission.id} submission={submission} showMember />)}
            </div>
          )}
        </div>
      </details>
    );
  };

  const visibleCampaigns = campaigns.filter((c) => campaignId === 'all' || c.id === campaignId);
  const manualTasks = filteredTasks.filter((task) => !task.campaignId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-[#c94030]">Shared Team Area</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-[#141210]">SKRC Team Workspace</h1>
          <p className="mt-1 max-w-2xl text-sm text-[#3a3530]">
            {session.sharedViewer
              ? 'Task manager account. You can preview every task and submission, assign or reassign tasks, correct task details and verify submitted work below. Other members only see this area read-only.'
              : "View every campaign, post, assigned task and submitted work. This workspace is read-only for members so nobody can change another member's work."}
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>
      </div>

      {error && <Notice kind="error">{error}</Notice>}
      {managerError && <Notice kind="error">{managerError}</Notice>}

      {session.sharedViewer && !loading && (
        <section className="rounded border border-[#c94030]/40 bg-[#ede7da] p-4">
          <h2 className="mb-1 text-lg font-bold text-[#141210]">Task Manager</h2>
          <p className="mb-3 text-xs leading-relaxed text-[#3a3530]">
            Assign tasks to any member, edit task details and deadlines, request revisions, approve or complete work, and send assignment emails. This account cannot open the admin portal or change member logins.
          </p>
          <TasksPanel
            tasks={tasks}
            members={members}
            campaigns={campaigns}
            posts={posts}
            submissions={submissions}
            activities={activities}
            settings={settings}
            actor={{ uid: session.user.uid, name: session.name }}
            onRefresh={async () => { await load(true); }}
          />
        </section>
      )}

      <section className="rounded border border-[#cfc9bc] bg-[#ede7da] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]"><Filter size={14} className="text-[#c94030]" /> Filters</h2>
          <button type="button" onClick={clearFilters} className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#c94030] underline">Clear all filters</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6b6258]" aria-hidden />
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tasks, members, captions..." className={`${inputClass} pl-9`} />
          </div>
          <select value={campaignId} onChange={(e) => setCampaignId(e.target.value)} className={selectClass} aria-label="Filter by campaign">
            <option value="all">All campaigns</option>
            {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
          </select>
          <select value={memberId} onChange={(e) => setMemberId(e.target.value)} className={selectClass} aria-label="Filter by member">
            <option value="all">All members</option>
            {membersWithTasks.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <select value={role} onChange={(e) => setRole(e.target.value)} className={selectClass} aria-label="Filter by responsibility">
            <option value="all">All responsibilities</option>
            {roles.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={selectClass} aria-label="Filter by task status">
            <option value="all">All task statuses</option>
            {TASK_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <select value={pageFilter} onChange={(e) => setPageFilter(e.target.value)} className={selectClass} aria-label="Filter by Facebook page">
            <option value="all">All Facebook pages</option>
            {pages.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <input type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} className={inputClass} aria-label="Filter by publication date" title="Filter by publication date" />
          <select value={submissionType} onChange={(e) => setSubmissionType(e.target.value)} className={selectClass} aria-label="Filter by submission type">
            <option value="all">All submission types</option>
            <option value="file">File upload</option>
            <option value="drive">Google Drive link</option>
            <option value="caption">Caption text</option>
            <option value="mixed">Mixed submission</option>
            <option value="none">No submission yet</option>
          </select>
        </div>
      </section>

      {loading ? (
        <div className="py-10 text-center font-mono text-xs uppercase tracking-widest text-[#6b6258]">Loading shared workspace...</div>
      ) : campaigns.length === 0 && tasks.length === 0 ? (
        <EmptyState title="No campaigns or tasks yet." hint="When an admin uploads a content schedule, all campaigns and submitted work will appear here." />
      ) : (
        <div className="space-y-6">
          {visibleCampaigns.map((campaign) => {
            const campaignPosts = posts.filter((post) => post.campaignId === campaign.id);
            const campaignPostBlocks = campaignPosts
              .map((post) => {
                if (pageFilter !== 'all' && post.pageName !== pageFilter) return null;
                if (dateFilter && toDateInput(post.publicationDate) !== dateFilter) return null;
                const postTasks = filteredTasks.filter((task) => task.postId === post.id);
                if (hasTaskFilters && postTasks.length === 0) return null;
                return { post, postTasks };
              })
              .filter((block): block is { post: FacebookPost; postTasks: Task[] } => Boolean(block));

            if (campaignId === 'all' && hasTaskFilters && campaignPostBlocks.length === 0) return null;
            if (campaignPostBlocks.length === 0) return null;

            return (
              <section key={campaign.id} className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#cfc9bc] pb-3">
                  <div>
                    <h2 className="text-lg font-bold text-[#141210]">{campaign.name}</h2>
                    <p className="mt-0.5 font-mono text-[11px] text-[#6b6258]">
                      {campaign.status} · {campaign.committeeName || 'Ad-hoc committee'} · {campaignPosts.length} post{campaignPosts.length === 1 ? '' : 's'}
                    </p>
                  </div>
                  {campaign.description && <p className="max-w-md text-xs text-[#3a3530]">{campaign.description}</p>}
                </div>

                <div className="space-y-4">
                  {campaignPostBlocks.map(({ post, postTasks }) => (
                    <article key={post.id} className="rounded border border-[#cfc9bc] bg-[#ede7da] p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-bold text-[#141210]">{post.title || 'Untitled post'}</h3>
                          <p className="mt-1 font-mono text-[11px] text-[#6b6258]">
                            {formatDate(post.publicationDate)}{post.publicationTime ? ` · ${post.publicationTime}` : ''} · {post.pageName || 'Page not set'}{post.category ? ` · ${post.category}` : ''}
                          </p>
                        </div>
                        <span className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${post.status === 'published' ? 'border-[#2f7d4f]/40 bg-[#2f7d4f]/10 text-[#2f7d4f]' : post.status === 'cancelled' ? 'border-[#c72c2c]/40 bg-[#c72c2c]/10 text-[#c72c2c]' : 'border-[#cfc9bc] bg-[#f6f0e7] text-[#6b6258]'}`}>
                          {post.status.replace('_', ' ')}
                        </span>
                      </div>
                      {post.description && <p className="mt-2 text-sm text-[#3a3530]">{post.description}</p>}
                      <div className="mt-3 space-y-2">
                        {postTasks.length === 0 ? (
                          <p className="rounded border border-dashed border-[#cfc9bc] bg-[#f6f0e7] p-3 text-xs text-[#6b6258]">
                            {post.tasksCreated ? 'No tasks match the current filters for this post.' : 'Tasks for this post are not created yet.'}
                          </p>
                        ) : (
                          postTasks.map(renderTask)
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}

          {manualTasks.length > 0 && (
            <section className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5">
              <h2 className="mb-4 border-b border-[#cfc9bc] pb-3 text-lg font-bold text-[#141210]">Manual Tasks</h2>
              <div className="space-y-2">{manualTasks.map(renderTask)}</div>
            </section>
          )}

          {visibleCampaigns.length === 0 && manualTasks.length === 0 && (
            <EmptyState title="No work matches these filters." hint="Clear or change the filters to see shared tasks and submissions." />
          )}
        </div>
      )}
    </div>
  );
}

export default function WorkspacePage() {
  return <MemberGuard>{(session) => <WorkspaceInner session={session} />}</MemberGuard>;
}
