'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, ListChecks, Play, RefreshCw, Send } from 'lucide-react';
import MemberGuard, { type TaskMemberSession } from '@/components/tasks/MemberGuard';
import { Button } from '@/components/ui/Button';
import { EmptyState, FieldLabel, Modal, Notice, StatCard, StatusPill, inputClass } from '@/components/tasks/TaskUI';
import SubmissionItem from '@/components/tasks/SubmissionItem';
import {
  getSubmissions,
  getTasks,
  markTaskInProgress,
  submitTaskWork,
  type Submission,
  type Task,
} from '@/lib/taskSystem';
import { formatDate, formatDateTime, isOverdue, TASK_STATUSES } from '@/lib/taskCore';

function MemberTasksInner({ session }: { session: TaskMemberSession }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [driveUrl, setDriveUrl] = useState('');
  const [captionText, setCaptionText] = useState('');
  const [comments, setComments] = useState('');

  const load = useCallback(async () => {
    try {
      setError(null);
      const [allTasks, allSubmissions] = await Promise.all([
        getTasks(),
        getSubmissions().catch(() => [] as Submission[]),
      ]);
      const uid = session.user.uid;
      const email = session.email.toLowerCase();
      const mine = session.sharedViewer
        ? allTasks
        : allTasks.filter(
            (task) =>
              task.assignedMemberUid === uid ||
              (session.memberId && task.assignedMemberId === session.memberId) ||
              (email && String(task.assignedMemberEmail || '').toLowerCase() === email),
          );
      setTasks(mine);
      setSubmissions(allSubmissions);
    } catch (err) {
      setError((err as Error)?.message || 'Could not load your tasks.');
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void load();
    const params = new URLSearchParams(window.location.search);
    const taskParam = params.get('task');
    if (taskParam) setOpenId(taskParam);
  }, [load]);

  const selected = tasks.find((task) => task.id === openId) || null;

  useEffect(() => {
    setDriveUrl('');
    setCaptionText('');
    setComments('');
    setError(null);
    setNotice(null);
  }, [openId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((task) => {
      if (statusFilter === 'open' && ['approved', 'completed', 'cancelled'].includes(task.status)) return false;
      if (statusFilter !== 'all' && statusFilter !== 'open' && task.status !== statusFilter) return false;
      if (!q) return true;
      return [task.title, task.campaignName, task.assignedRole, task.postTitle, task.facebookPage]
        .some((value) => String(value || '').toLowerCase().includes(q));
    });
  }, [tasks, statusFilter, search]);

  const stats = useMemo(() => {
    const pending = tasks.filter((t) => t.status === 'pending' && !isOverdue(t)).length;
    const inProgress = tasks.filter((t) => t.status === 'in_progress').length;
    const submitted = tasks.filter((t) => ['submitted', 'under_review'].includes(t.status)).length;
    const revision = tasks.filter((t) => t.status === 'revision_requested').length;
    const approved = tasks.filter((t) => ['approved', 'completed'].includes(t.status)).length;
    const overdue = tasks.filter((t) => isOverdue(t)).length;
    return { pending, inProgress, submitted, revision, approved, overdue };
  }, [tasks]);

  const upcoming = useMemo(
    () =>
      tasks
        .filter((t) => !['approved', 'completed', 'cancelled'].includes(t.status))
        .sort((a, b) => new Date(a.deadline).getTime() - new Date(b.deadline).getTime())
        .slice(0, 3),
    [tasks],
  );

  const handleStart = async (task: Task) => {
    setBusy('start');
    setError(null);
    try {
      await markTaskInProgress(task, { uid: session.user.uid, name: session.name });
      setNotice('Task marked as In Progress.');
      await load();
    } catch (err) {
      setError((err as Error)?.message || 'Could not update the task.');
    } finally {
      setBusy(null);
    }
  };

  const handleSubmit = async () => {
    if (!selected) return;
    setError(null);
    setNotice(null);
    setBusy('submit');
    try {
      const submission = await submitTaskWork({
        task: selected,
        member: {
          uid: session.user.uid,
          memberId: session.memberId || selected.assignedMemberId,
          name: session.name,
          email: session.email,
        },
        file: null,
        driveUrl,
        captionText,
        comments,
      });
      setNotice(`Submission v${submission.version} saved. Your work is now visible to the team and the admin has been notified.`);
      setDriveUrl('');
      setCaptionText('');
      setComments('');
      await load();
    } catch (err) {
      setError((err as Error)?.message || 'Could not submit your work. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const selectedSubmissions = selected ? submissions.filter((s) => s.taskId === selected.id).sort((a, b) => (b.version || 0) - (a.version || 0)) : [];
  const readOnly = session.sharedViewer;
  const canSubmit = !!selected && !readOnly && !['approved', 'completed', 'cancelled'].includes(selected.status);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-xs uppercase tracking-widest text-[#c94030]">Member Dashboard</p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-[#141210]">{readOnly ? 'All Team Tasks' : 'My Assigned Tasks'}</h1>
          <p className="mt-1 text-sm text-[#3a3530]">
            {readOnly
              ? 'Task manager account. See every task and submission here, or open Team Workspace to assign, edit and verify tasks.'
              : 'Open a task to read the instructions, mark it in progress, and submit your work.'}
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => void load()}><RefreshCw size={14} /> Refresh</Button>
      </div>

      {readOnly && (
        <Notice kind="info">
          You are signed in with the shared task manager account. To assign or reassign tasks, edit task details, request revisions or verify and approve work, open <strong>Team Workspace</strong> above. You cannot submit work as a member or open the admin portal.
        </Notice>
      )}

      {error && !selected && <Notice kind="error">{error}</Notice>}

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Pending" value={stats.pending} accent="#6b6258" />
        <StatCard label="In Progress" value={stats.inProgress} accent="#b26a00" />
        <StatCard label="Submitted" value={stats.submitted} accent="#1d5fa8" />
        <StatCard label="Revision Requested" value={stats.revision} accent="#c72c2c" />
        <StatCard label="Approved" value={stats.approved} accent="#2f7d4f" />
        <StatCard label="Overdue" value={stats.overdue} accent="#c72c2c" />
      </section>

      {upcoming.length > 0 && (
        <section className="rounded border border-[#cfc9bc] bg-[#ede7da] p-4">
          <h2 className="mb-2 flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]"><CalendarClock size={14} className="text-[#c94030]" /> Upcoming Deadlines</h2>
          <div className="flex flex-wrap gap-2">
            {upcoming.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => setOpenId(task.id)}
                className={`rounded border px-3 py-2 text-left text-xs transition-colors hover:border-[#c94030] ${isOverdue(task) ? 'border-[#c72c2c]/50 bg-[#c72c2c]/10 text-[#c72c2c]' : 'border-[#cfc9bc] bg-[#f6f0e7] text-[#141210]'}`}
              >
                <span className="block max-w-[240px] truncate font-semibold">{task.title}</span>
                <span className="mt-0.5 block font-mono text-[10px] uppercase tracking-wider text-[#6b6258]">{formatDateTime(task.deadline)}{isOverdue(task) ? ' · OVERDUE' : ''}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-col gap-2 rounded border border-[#cfc9bc] bg-[#ede7da] p-4 sm:flex-row sm:items-center">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search my tasks..." className={`${inputClass} flex-1`} />
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inputClass} sm:w-52`}>
          <option value="all">All my tasks ({tasks.length})</option>
          <option value="open">Open tasks</option>
          {TASK_STATUSES.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
        </select>
      </div>

      {loading ? (
        <div className="py-10 text-center font-mono text-xs uppercase tracking-widest text-[#6b6258]">Loading your tasks...</div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={tasks.length === 0 ? 'No tasks are assigned to you yet.' : 'No tasks match this filter.'}
          hint={tasks.length === 0 ? 'When an admin assigns you a task for a Facebook post, it will appear here and you will receive an email.' : undefined}
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {filtered.map((task) => (
            <article key={task.id} className={`rounded border bg-[#ede7da] p-4 ${isOverdue(task) ? 'border-[#c72c2c]/50' : 'border-[#cfc9bc]'}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#c94030]">{task.assignedRole}</p>
                  <h3 className="mt-1 text-base font-bold text-[#141210]">{task.title}</h3>
                  <p className="mt-1 text-xs text-[#3a3530]">{task.campaignName}{task.postTitle ? ` · ${task.postTitle}` : ''}</p>
                </div>
                <StatusPill status={task.status} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-[11px] text-[#6b6258]">
                <span>Page: <strong className="text-[#141210]">{task.facebookPage || '—'}</strong></span>
                <span>Publish: <strong className="text-[#141210]">{formatDate(task.publicationDate)}</strong></span>
                <span className={isOverdue(task) ? 'font-bold text-[#c72c2c]' : ''}>Deadline: <strong>{formatDateTime(task.deadline)}</strong></span>
                <span>Submissions: <strong className="text-[#141210]">{task.submissionCount || 0}</strong></span>
              </div>
              <p className="mt-3 line-clamp-3 whitespace-pre-wrap text-sm text-[#3a3530]">{task.instructions}</p>
              {task.feedback && task.status === 'revision_requested' && (
                <p className="mt-2 rounded border border-[#c72c2c]/30 bg-[#c72c2c]/10 p-2 text-xs text-[#c72c2c]"><strong>Revision feedback:</strong> {task.feedback}</p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => setOpenId(task.id)}><ListChecks size={13} /> Open Task</Button>
                {!readOnly && task.status === 'pending' && (
                  <Button type="button" size="sm" variant="secondary" loading={busy === 'start'} onClick={() => void handleStart(task)}>
                    <Play size={13} /> Mark In Progress
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal open={!!selected} title={selected?.title || 'Task'} onClose={() => setOpenId(null)} wide>
        {selected && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill status={selected.status} />
              <span className="font-mono text-[11px] text-[#6b6258]">{selected.assignedRole} · {selected.campaignName}</span>
            </div>

            {error && <Notice kind="error">{error}</Notice>}
            {notice && <Notice kind="success">{notice}</Notice>}

            <div className="grid gap-3 rounded border border-[#cfc9bc] bg-[#ede7da] p-3 text-xs sm:grid-cols-2">
              <p><strong>Campaign:</strong> {selected.campaignName || '—'}</p>
              <p><strong>Post:</strong> {selected.postTitle || '—'}</p>
              <p><strong>Facebook Page:</strong> {selected.facebookPage || '—'}</p>
              <p><strong>Publication Date:</strong> {formatDate(selected.publicationDate)}{selected.publicationTime ? ` · ${selected.publicationTime}` : ''}</p>
              <p className={isOverdue(selected) ? 'font-bold text-[#c72c2c]' : ''}><strong>Deadline:</strong> {formatDateTime(selected.deadline)}{isOverdue(selected) ? ' (Overdue)' : ''}</p>
              <p><strong>Responsibility:</strong> {selected.assignedRole}</p>
            </div>

            <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-4">
              <h3 className="mb-2 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]">Instructions</h3>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#141210]">{selected.instructions}</p>
            </div>

            {selected.feedback && (
              <Notice kind={selected.status === 'revision_requested' ? 'error' : 'info'}>
                <strong>{selected.status === 'revision_requested' ? 'Revision requested: ' : 'Admin feedback: '}</strong>{selected.feedback}
              </Notice>
            )}

            {!readOnly && selected.status === 'pending' && (
              <Button type="button" size="sm" variant="secondary" loading={busy === 'start'} onClick={() => void handleStart(selected)}>
                <Play size={13} /> Mark In Progress
              </Button>
            )}

            {readOnly && (
              <Notice kind="info">Shared task manager account: you can view this task here. To edit, reassign or verify it, open Team Workspace. To submit work as a member, sign in with the assigned member&apos;s login.</Notice>
            )}

            {canSubmit ? (
              <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-4">
                <h3 className="mb-3 flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]">
                  <Send size={14} className="text-[#c94030]" /> Submit Your Work
                </h3>
                <div className="space-y-3">
                  <Notice kind="info">
                    <strong>How to submit a file:</strong> upload your file (image, PDF, Word, etc.) to your Google Drive. In Drive, set the file access to <strong>“Anyone with the link” can view</strong>. Copy the link and paste it below. Add your caption text if your task needs one.
                  </Notice>
                  <label className="block">
                    <FieldLabel>Google Drive Link (for file work)</FieldLabel>
                    <input type="url" value={driveUrl} onChange={(e) => setDriveUrl(e.target.value)} placeholder="https://drive.google.com/..." className={inputClass} />
                  </label>
                  <label className="block">
                    <FieldLabel>Caption Text (for caption writers)</FieldLabel>
                    <textarea value={captionText} onChange={(e) => setCaptionText(e.target.value)} placeholder="Paste the final Facebook caption here..." className={`${inputClass} min-h-[100px]`} />
                  </label>
                  <label className="block">
                    <FieldLabel>Comments for the Reviewer (optional)</FieldLabel>
                    <textarea value={comments} onChange={(e) => setComments(e.target.value)} placeholder="Anything the reviewer should know..." className={`${inputClass} min-h-[60px]`} />
                  </label>
                  <Button type="button" loading={busy === 'submit'} disabled={busy === 'submit'} onClick={() => void handleSubmit()}>
                    <Send size={14} /> Submit Task
                  </Button>
                  <p className="text-[11px] text-[#6b6258]">Submitting updates the task status to Submitted and notifies the admin. Earlier submissions are kept in the history below.</p>
                </div>
              </div>
            ) : !readOnly ? (
              <Notice kind={selected.status === 'cancelled' ? 'error' : 'success'}>
                {selected.status === 'cancelled' ? 'This task was cancelled by the admin.' : 'This task is approved/completed. No more submissions are needed.'}
              </Notice>
            ) : null}

            <div>
              <h3 className="mb-2 flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]">
                <Clock size={14} /> Submission History ({selectedSubmissions.length})
              </h3>
              {selectedSubmissions.length === 0 ? (
                <p className="text-sm text-[#6b6258]">No submissions yet. Your submitted files, caption text and Drive links will appear here.</p>
              ) : (
                <div className="space-y-2">
                  {selectedSubmissions.map((submission) => <SubmissionItem key={submission.id} submission={submission} />)}
                </div>
              )}
            </div>

            {selected.status === 'approved' && (
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#2f7d4f]"><CheckCircle2 size={14} /> Approved by the admin.</p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

export default function MemberTasksPage() {
  return <MemberGuard>{(session) => <MemberTasksInner session={session} />}</MemberGuard>;
}
