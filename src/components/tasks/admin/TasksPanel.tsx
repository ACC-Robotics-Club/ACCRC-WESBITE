'use client';

import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Plus, RotateCcw, Save, Send, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, FieldLabel, Modal, Notice, StatusPill, inputClass, selectClass } from '@/components/tasks/TaskUI';
import SubmissionItem from '@/components/tasks/SubmissionItem';
import {
  adminUpdateTask,
  createManualTask,
  reassignTask,
  reviewSubmissionDecision,
  sendTaskEmail,
  type Campaign,
  type FacebookPost,
  type MemberRecord,
  type Submission,
  type Task,
  type TaskActivity,
  type TaskSettings,
} from '@/lib/taskSystem';
import {
  TASK_STATUSES,
  dhakaToDate,
  formatDate,
  formatDateTime,
  isOverdue,
  toDateInput,
  toTimeInput,
  type RoleTemplate,
  type TaskStatus,
} from '@/lib/taskCore';

export default function TasksPanel({
  tasks,
  members,
  campaigns,
  posts,
  submissions,
  activities,
  settings,
  actor,
  onRefresh,
}: {
  tasks: Task[];
  members: MemberRecord[];
  campaigns: Campaign[];
  posts: FacebookPost[];
  submissions: Submission[];
  activities: TaskActivity[];
  settings: TaskSettings;
  actor: { uid: string; name: string };
  onRefresh: () => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [campaignFilter, setCampaignFilter] = useState<string>('all');
  const [memberFilter, setMemberFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Edit form for the open task
  const [editTitle, setEditTitle] = useState('');
  const [editInstructions, setEditInstructions] = useState('');
  const [editDeadlineDate, setEditDeadlineDate] = useState('');
  const [editDeadlineTime, setEditDeadlineTime] = useState('');
  const [editAssigneeId, setEditAssigneeId] = useState('');
  const [feedback, setFeedback] = useState('');

  // Manual task modal
  const [manualOpen, setManualOpen] = useState(false);
  const [mTitle, setMTitle] = useState('');
  const [mRole, setMRole] = useState('Custom Task');
  const [mTemplate, setMTemplate] = useState<RoleTemplate>('custom');
  const [mInstructions, setMInstructions] = useState('');
  const [mMemberId, setMMemberId] = useState('');
  const [mCampaignId, setMCampaignId] = useState('');
  const [mPostId, setMPostId] = useState('');
  const [mPubDate, setMPubDate] = useState(toDateInput(new Date(Date.now() + 2 * 86400000)));
  const [mPubTime, setMPubTime] = useState('10:00');
  const [mDeadlineDate, setMDeadlineDate] = useState(toDateInput(new Date(Date.now() + 86400000)));
  const [mDeadlineTime, setMDeadlineTime] = useState('18:00');

  const selected = tasks.find((task) => task.id === selectedId) || null;

  useEffect(() => {
    if (!selected) return;
    setEditTitle(selected.title);
    setEditInstructions(selected.instructions);
    setEditDeadlineDate(toDateInput(selected.deadline));
    setEditDeadlineTime(toTimeInput(selected.deadline));
    setEditAssigneeId(selected.assignedMemberId || '');
    setFeedback(selected.feedback || '');
    // Reset form only when a different task is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((task) => {
      if (statusFilter !== 'all' && task.status !== statusFilter) return false;
      if (campaignFilter !== 'all' && task.campaignId !== campaignFilter) return false;
      if (memberFilter !== 'all' && task.assignedMemberId !== memberFilter) return false;
      if (!q) return true;
      return [task.title, task.assignedMemberName, task.assignedRole, task.campaignName, task.postTitle, task.id]
        .some((value) => String(value || '').toLowerCase().includes(q));
    });
  }, [tasks, search, statusFilter, campaignFilter, memberFilter]);

  const refreshSelected = async (nextId?: string) => {
    await onRefresh();
    if (nextId !== undefined) setSelectedId(nextId);
  };

  const memberRefFor = (memberId: string) => {
    const member = members.find((m) => m.id === memberId);
    if (!member) return null;
    return { memberId: member.id, uid: member.uid || '', name: member.name, email: member.email, clubId: member.clubId, classSection: member.classSection };
  };

  const flash = (kind: 'success' | 'error', message: string) => {
    setNotice(kind === 'success' ? message : null);
    setError(kind === 'error' ? message : null);
  };

  const handleSaveEdits = async () => {
    if (!selected) return;
    const deadline = dhakaToDate(editDeadlineDate, editDeadlineTime);
    if (!deadline) {
      flash('error', 'Enter a valid deadline date.');
      return;
    }
    const newMember = editAssigneeId !== (selected.assignedMemberId || '') ? memberRefFor(editAssigneeId) : null;
    if (editAssigneeId && !newMember && editAssigneeId !== selected.assignedMemberId) {
      flash('error', 'Selected member was not found in the directory.');
      return;
    }
    setBusy('save');
    setError(null);
    setNotice(null);
    try {
      if (newMember) {
        await reassignTask(selected, newMember, actor);
        const updated: Task = {
          ...selected,
          assignedMemberUid: newMember.uid || '',
          assignedMemberId: newMember.memberId,
          assignedMemberName: newMember.name,
          assignedMemberEmail: newMember.email,
          status: selected.status === 'cancelled' ? 'cancelled' : 'pending',
          feedback: '',
        };
        const mail = await sendTaskEmail('reassigned', updated);
        flash(mail.sent ? 'success' : 'error', mail.sent ? `Reassigned to ${newMember.name} and email sent.` : `Reassigned to ${newMember.name}, but the email failed: ${mail.problem}`);
      }
      const updatedTask: Task = {
        ...selected,
        title: editTitle.trim(),
        instructions: editInstructions.trim(),
        deadline,
        assignedMemberId: newMember?.memberId || selected.assignedMemberId,
        assignedMemberName: newMember?.name || selected.assignedMemberName,
        assignedMemberEmail: newMember?.email || selected.assignedMemberEmail,
        assignedMemberUid: newMember?.uid || selected.assignedMemberUid,
      };
      await adminUpdateTask(updatedTask, { title: updatedTask.title, instructions: updatedTask.instructions, deadline }, actor, 'Task details updated by admin.');
      await refreshSelected(selected.id);
      if (!newMember) flash('success', 'Task updated.');
    } catch (err) {
      flash('error', (err as Error)?.message || 'Could not save the task.');
    } finally {
      setBusy(null);
    }
  };

  const handleDecision = async (decision: 'approve' | 'revision' | 'under_review' | 'complete' | 'cancel' | 'reopen') => {
    if (!selected) return;
    if (decision === 'revision' && !feedback.trim()) {
      flash('error', 'Write revision feedback for the member before requesting a revision.');
      return;
    }
    setBusy(decision);
    setError(null);
    setNotice(null);
    try {
      await reviewSubmissionDecision(selected, decision, feedback, actor);
      if (decision === 'approve') {
        const mail = await sendTaskEmail('approved', { ...selected, status: 'approved', feedback }, { feedback });
        flash(mail.sent ? 'success' : 'error', mail.sent ? 'Task approved and the member was emailed.' : `Task approved, but the email failed: ${mail.problem}`);
      } else if (decision === 'revision') {
        const mail = await sendTaskEmail('revision', { ...selected, status: 'revision_requested', feedback }, { feedback });
        flash(mail.sent ? 'success' : 'error', mail.sent ? 'Revision requested and the member was emailed.' : `Revision saved, but the email failed: ${mail.problem}`);
      } else if (decision === 'complete') {
        const mail = await sendTaskEmail('completed', { ...selected, status: 'completed' });
        flash(mail.sent ? 'success' : 'error', mail.sent ? 'Task completed and the member was emailed.' : `Task completed, but the email failed: ${mail.problem}`);
      } else {
        flash('success', `Task marked ${decision === 'under_review' ? 'under review' : decision === 'cancel' ? 'cancelled' : 'pending'}.`);
      }
      await refreshSelected(selected.id);
    } catch (err) {
      flash('error', (err as Error)?.message || 'Action failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleResend = async () => {
    if (!selected) return;
    setBusy('email');
    setError(null);
    setNotice(null);
    try {
      const result = await sendTaskEmail('assigned', selected);
      flash(result.sent ? 'success' : 'error', result.sent ? `Assignment email sent to ${selected.assignedMemberEmail}.` : `Email not sent: ${result.problem}`);
      await refreshSelected(selected.id);
    } finally {
      setBusy(null);
    }
  };

  const handleCreateManual = async () => {
    setError(null);
    setNotice(null);
    if (!mTitle.trim() || !mInstructions.trim()) {
      flash('error', 'Enter a task title and instructions.');
      return;
    }
    const member = memberRefFor(mMemberId);
    if (!member) {
      flash('error', 'Select the member who should do this task.');
      return;
    }
    if (!dhakaToDate(mPubDate, mPubTime) || !dhakaToDate(mDeadlineDate, mDeadlineTime)) {
      flash('error', 'Enter valid publication and deadline dates.');
      return;
    }
    setBusy('manual');
    try {
      const task = await createManualTask({
        title: mTitle,
        roleName: mRole,
        template: mTemplate,
        instructions: mInstructions,
        member,
        campaign: campaigns.find((c) => c.id === mCampaignId) || null,
        post: posts.find((p) => p.id === mPostId) || null,
        publicationDate: mPubDate,
        publicationTime: mPubTime,
        deadline: mDeadlineDate,
        deadlineTime: mDeadlineTime,
        actor,
      });
      const mail = await sendTaskEmail('assigned', task);
      setManualOpen(false);
      setMTitle('');
      setMInstructions('');
      await refreshSelected();
      flash(mail.sent ? 'success' : 'error', mail.sent ? `Manual task created and email sent to ${member.name}.` : `Manual task created, but the email failed: ${mail.problem}`);
    } catch (err) {
      flash('error', (err as Error)?.message || 'Could not create the manual task.');
    } finally {
      setBusy(null);
    }
  };

  const selectedSubmissions = selected ? submissions.filter((s) => s.taskId === selected.id).sort((a, b) => (b.version || 0) - (a.version || 0)) : [];
  const selectedActivities = selected ? activities.filter((a) => a.taskId === selected.id) : [];
  const manualPosts = posts.filter((p) => !mCampaignId || p.campaignId === mCampaignId);

  return (
    <div className="space-y-4">
      {error && <Notice kind="error">{error}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}

      <div className="flex flex-col gap-3 rounded border border-[#cfc9bc] bg-[#ede7da] p-4 lg:flex-row lg:items-center">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search task, member, role, campaign..."
          className={`${inputClass} flex-1`}
        />
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${selectClass} lg:w-44`}>
          <option value="all">All statuses ({tasks.length})</option>
          {TASK_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        <select value={campaignFilter} onChange={(e) => setCampaignFilter(e.target.value)} className={`${selectClass} lg:w-52`}>
          <option value="all">All campaigns</option>
          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={memberFilter} onChange={(e) => setMemberFilter(e.target.value)} className={`${selectClass} lg:w-48`}>
          <option value="all">All members</option>
          {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <Button type="button" onClick={() => setManualOpen(true)}><Plus size={14} /> Manual Task</Button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState title="No tasks match." hint="Change the filters, or upload a content schedule to create tasks." />
      ) : (
        <div className="overflow-x-auto rounded border border-[#cfc9bc]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#141210] font-mono text-[11px] uppercase text-white">
              <tr>
                <th className="px-3 py-2.5">Task</th>
                <th className="px-3 py-2.5">Campaign / Post</th>
                <th className="px-3 py-2.5">Member</th>
                <th className="px-3 py-2.5">Deadline</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Email</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e3ded2] bg-[#ede7da]">
              {filtered.map((task) => (
                <tr key={task.id} className="hover:bg-[#e6dfd1]">
                  <td className="px-3 py-2.5">
                    <p className="font-semibold text-[#141210]">{task.title}</p>
                    <p className="font-mono text-[10px] uppercase tracking-wider text-[#c94030]">{task.assignedRole}</p>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-[#3a3530]">
                    {task.campaignName || '—'}
                    {task.postTitle && <p className="text-[#6b6258]">{task.postTitle}</p>}
                  </td>
                  <td className="px-3 py-2.5 text-xs text-[#141210]">{task.assignedMemberName}</td>
                  <td className={`px-3 py-2.5 font-mono text-[11px] ${isOverdue(task) ? 'font-bold text-[#c72c2c]' : 'text-[#6b6258]'}`}>
                    {formatDateTime(task.deadline)}
                    {isOverdue(task) && <span className="block text-[10px] uppercase">Overdue</span>}
                  </td>
                  <td className="px-3 py-2.5"><StatusPill status={task.status} /></td>
                  <td className="px-3 py-2.5 font-mono text-[10px] uppercase text-[#6b6258]">{task.emailStatus || '—'}</td>
                  <td className="px-3 py-2.5 text-right">
                    <Button type="button" size="sm" variant="secondary" onClick={() => { setSelectedId(task.id); setError(null); setNotice(null); }}>Open</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!selected} title={selected?.title || 'Task'} onClose={() => setSelectedId(null)} wide>
        {selected && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill status={selected.status} />
              <span className="font-mono text-[11px] text-[#6b6258]">Task ID: {selected.id}</span>
            </div>

            {selected.feedback && (
              <Notice kind={selected.status === 'revision_requested' ? 'error' : 'info'}>
                <strong>Latest feedback:</strong> {selected.feedback}
              </Notice>
            )}

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-3 text-xs">
                <p><strong>Campaign:</strong> {selected.campaignName || '—'}</p>
                <p><strong>Post:</strong> {selected.postTitle || '—'}</p>
                <p><strong>Facebook Page:</strong> {selected.facebookPage || '—'}</p>
                <p><strong>Publication:</strong> {formatDate(selected.publicationDate)}{selected.publicationTime ? ` · ${selected.publicationTime}` : ''}</p>
                <p><strong>Responsibility:</strong> {selected.assignedRole}</p>
              </div>
              <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-3 text-xs">
                <p><strong>Member:</strong> {selected.assignedMemberName}</p>
                <p><strong>Email:</strong> {selected.assignedMemberEmail || '—'}</p>
                <p><strong>Email status:</strong> {selected.emailStatus || 'not recorded'}</p>
                {selected.emailProblem && <p className="mt-1 text-[#c72c2c]">{selected.emailProblem}</p>}
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="secondary" loading={busy === 'email'} onClick={() => void handleResend()}>
                    <Send size={12} /> {selected.emailStatus === 'sent' ? 'Resend email' : 'Send assignment email'}
                  </Button>
                </div>
              </div>
            </div>

            <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-4">
              <h3 className="mb-3 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]">Edit Task</h3>
              <div className="grid gap-3 md:grid-cols-2">
                <label className="block md:col-span-2">
                  <FieldLabel>Task Title</FieldLabel>
                  <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className={inputClass} />
                </label>
                <label className="block md:col-span-2">
                  <FieldLabel>Instructions</FieldLabel>
                  <textarea value={editInstructions} onChange={(e) => setEditInstructions(e.target.value)} className={`${inputClass} min-h-[140px]`} />
                </label>
                <label className="block">
                  <FieldLabel>Deadline Date</FieldLabel>
                  <input type="date" value={editDeadlineDate} onChange={(e) => setEditDeadlineDate(e.target.value)} className={inputClass} />
                </label>
                <label className="block">
                  <FieldLabel>Deadline Time</FieldLabel>
                  <input type="time" value={editDeadlineTime} onChange={(e) => setEditDeadlineTime(e.target.value)} className={inputClass} />
                </label>
                <label className="block md:col-span-2">
                  <FieldLabel>Assigned Member (changing this reassigns the task and emails the new member)</FieldLabel>
                  <select value={editAssigneeId} onChange={(e) => setEditAssigneeId(e.target.value)} className={selectClass}>
                    <option value="">— Keep current member —</option>
                    {members.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.email}</option>)}
                  </select>
                </label>
              </div>
              <div className="mt-3">
                <Button type="button" loading={busy === 'save'} onClick={() => void handleSaveEdits()}><Save size={14} /> Save Changes</Button>
              </div>
            </div>

            <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-4">
              <h3 className="mb-3 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]">Review &amp; Status</h3>
              <label className="block">
                <FieldLabel>Feedback / Revision Note</FieldLabel>
                <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Required when requesting a revision. Optional for approval." className={`${inputClass} min-h-[80px]`} />
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="secondary" loading={busy === 'under_review'} onClick={() => void handleDecision('under_review')}><Clock size={13} /> Under Review</Button>
                <Button type="button" size="sm" loading={busy === 'approve'} onClick={() => void handleDecision('approve')}><CheckCircle2 size={13} /> Approve &amp; Email</Button>
                <Button type="button" size="sm" variant="danger" loading={busy === 'revision'} onClick={() => void handleDecision('revision')}><RotateCcw size={13} /> Request Revision</Button>
                <Button type="button" size="sm" variant="outline" loading={busy === 'complete'} onClick={() => void handleDecision('complete')}>Mark Completed</Button>
                <Button type="button" size="sm" variant="outline" loading={busy === 'reopen'} onClick={() => void handleDecision('reopen')}>Reopen (Pending)</Button>
                <Button type="button" size="sm" variant="danger" loading={busy === 'cancel'} onClick={() => void handleDecision('cancel')}><XCircle size={13} /> Cancel Task</Button>
              </div>
              <p className="mt-2 text-xs text-[#6b6258]">Task managers (admins and the shared task manager account) can use these actions. Every action is recorded in the activity history.</p>
            </div>

            <div>
              <h3 className="mb-2 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]">Submissions ({selectedSubmissions.length})</h3>
              {selectedSubmissions.length === 0 ? (
                <p className="text-sm text-[#6b6258]">No work submitted yet.</p>
              ) : (
                <div className="space-y-2">
                  {selectedSubmissions.map((submission) => <SubmissionItem key={submission.id} submission={submission} />)}
                </div>
              )}
            </div>

            <div>
              <h3 className="mb-2 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]">Activity History ({selectedActivities.length})</h3>
              {selectedActivities.length === 0 ? (
                <p className="text-sm text-[#6b6258]">No activity recorded.</p>
              ) : (
                <ul className="space-y-1.5 rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3 text-xs">
                  {selectedActivities.map((activity) => (
                    <li key={activity.id} className="flex flex-wrap justify-between gap-2 border-b border-[#e3ded8] pb-1.5 last:border-0 last:pb-0">
                      <span><strong>{activity.actorName}</strong>: {activity.details}</span>
                      <span className="font-mono text-[10px] text-[#6b6258]">{formatDateTime(activity.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal open={manualOpen} title="Create Manual Task" onClose={() => setManualOpen(false)} wide>
        <div className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block md:col-span-2">
              <FieldLabel>Task Title</FieldLabel>
              <input value={mTitle} onChange={(e) => setMTitle(e.target.value)} placeholder="e.g. Design Eid greeting post" className={inputClass} />
            </label>
            <label className="block">
              <FieldLabel>Responsibility</FieldLabel>
              <input value={mRole} onChange={(e) => setMRole(e.target.value)} placeholder="e.g. Graphic Designer" className={inputClass} />
            </label>
            <label className="block">
              <FieldLabel>Task Template</FieldLabel>
              <select value={mTemplate} onChange={(e) => setMTemplate(e.target.value as RoleTemplate)} className={selectClass}>
                <option value="custom">Custom instructions</option>
                <option value="design">Graphic Design</option>
                <option value="caption">Caption Writing</option>
                <option value="publish">Facebook Page Management</option>
                <option value="review">Content Review</option>
              </select>
            </label>
            <label className="block md:col-span-2">
              <FieldLabel>Instructions</FieldLabel>
              <textarea value={mInstructions} onChange={(e) => setMInstructions(e.target.value)} className={`${inputClass} min-h-[90px]`} />
            </label>
            <label className="block">
              <FieldLabel>Assigned Member</FieldLabel>
              <select value={mMemberId} onChange={(e) => setMMemberId(e.target.value)} className={selectClass}>
                <option value="">— Select member —</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.email}</option>)}
              </select>
            </label>
            <label className="block">
              <FieldLabel>Campaign (optional)</FieldLabel>
              <select value={mCampaignId} onChange={(e) => { setMCampaignId(e.target.value); setMPostId(''); }} className={selectClass}>
                <option value="">No campaign (manual)</option>
                {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="block md:col-span-2">
              <FieldLabel>Facebook Post (optional)</FieldLabel>
              <select value={mPostId} onChange={(e) => setMPostId(e.target.value)} className={selectClass}>
                <option value="">No linked post</option>
                {manualPosts.map((p) => <option key={p.id} value={p.id}>{p.title} ({formatDate(p.publicationDate)})</option>)}
              </select>
            </label>
            <label className="block">
              <FieldLabel>Publication Date</FieldLabel>
              <input type="date" value={mPubDate} onChange={(e) => setMPubDate(e.target.value)} className={inputClass} />
            </label>
            <label className="block">
              <FieldLabel>Publication Time</FieldLabel>
              <input type="time" value={mPubTime} onChange={(e) => setMPubTime(e.target.value)} className={inputClass} />
            </label>
            <label className="block">
              <FieldLabel>Deadline Date</FieldLabel>
              <input type="date" value={mDeadlineDate} onChange={(e) => setMDeadlineDate(e.target.value)} className={inputClass} />
            </label>
            <label className="block">
              <FieldLabel>Deadline Time</FieldLabel>
              <input type="time" value={mDeadlineTime} onChange={(e) => setMDeadlineTime(e.target.value)} className={inputClass} />
            </label>
          </div>
          <div className="flex gap-2">
            <Button type="button" loading={busy === 'manual'} onClick={() => void handleCreateManual()}>Create &amp; Email Member</Button>
            <Button type="button" variant="secondary" onClick={() => setManualOpen(false)}>Cancel</Button>
          </div>
          <p className="text-[11px] text-[#6b6258]">Task settings default deadline: {settings.deadlineDaysBefore} day(s) before publication at {settings.deadlineTime}. You can edit any deadline later.</p>
        </div>
      </Modal>
    </div>
  );
}

// Keep Status type import used for consumers that type-check custom status selects.
export type { TaskStatus };
