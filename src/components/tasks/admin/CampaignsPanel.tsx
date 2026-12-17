'use client';

import { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, CalendarClock, CheckCircle2, ChevronDown, ChevronRight, Play, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, FieldLabel, Modal, Notice, ProgressBar, StatusPill, inputClass } from '@/components/tasks/TaskUI';
import {
  archiveCampaign,
  cancelPost,
  createTasksForPost,
  markPostPublished,
  sendTaskEmail,
  updatePostPublication,
  type Campaign,
  type FacebookPost,
  type Task,
  type TaskSettings,
} from '@/lib/taskSystem';
import { formatDate, formatDateTime, toDateInput, toTimeInput } from '@/lib/taskCore';

export default function CampaignsPanel({
  campaigns,
  posts,
  tasks,
  settings,
  actor,
  onRefresh,
}: {
  campaigns: Campaign[];
  posts: FacebookPost[];
  tasks: Task[];
  settings: TaskSettings;
  actor: { uid: string; name: string };
  onRefresh: () => Promise<void>;
}) {
  const [expanded, setExpanded] = useState<string | null>(campaigns[0]?.id || null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dateEdit, setDateEdit] = useState<{ post: FacebookPost; date: string; time: string } | null>(null);

  const sorted = useMemo(
    () => [...campaigns].sort((a, b) => Number(a.status === 'archived') - Number(b.status === 'archived') || (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0)),
    [campaigns],
  );

  const handleCreateTasks = async (post: FacebookPost) => {
    setBusy(post.id);
    setError(null);
    setNotice(null);
    try {
      const created = await createTasksForPost(post, settings, actor);
      let sent = 0;
      let failed = 0;
      for (const task of created) {
        const result = await sendTaskEmail('assigned', task);
        if (result.sent) sent += 1;
        else failed += 1;
      }
      setNotice(`Created ${created.length} task${created.length === 1 ? '' : 's'} for "${post.title}". ${sent} email${sent === 1 ? '' : 's'} sent${failed ? `, ${failed} failed` : ''}.`);
      await onRefresh();
    } catch (err) {
      setError((err as Error)?.message || 'Could not create tasks for this post.');
    } finally {
      setBusy(null);
    }
  };

  const handleCancelPost = async (post: FacebookPost) => {
    if (!window.confirm(`Cancel "${post.title}" and all its open tasks?`)) return;
    setBusy(post.id);
    setError(null);
    try {
      await cancelPost(post, actor);
      await onRefresh();
    } catch (err) {
      setError((err as Error)?.message || 'Could not cancel the post.');
    } finally {
      setBusy(null);
    }
  };

  const handleArchive = async (campaign: Campaign) => {
    setBusy(campaign.id);
    setError(null);
    try {
      await archiveCampaign(campaign, campaign.status !== 'archived', actor);
      await onRefresh();
    } catch (err) {
      setError((err as Error)?.message || 'Could not update the campaign.');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveDate = async () => {
    if (!dateEdit) return;
    setBusy(dateEdit.post.id);
    setError(null);
    try {
      await updatePostPublication(dateEdit.post, dateEdit.date, dateEdit.time, settings, actor);
      setDateEdit(null);
      setNotice('Publication date updated. Open task deadlines were recalculated.');
      await onRefresh();
    } catch (err) {
      setError((err as Error)?.message || 'Could not update the publication date.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      {error && <Notice kind="error">{error}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}

      {sorted.length === 0 ? (
        <EmptyState title="No campaigns yet." hint="Upload a Facebook content schedule to create your first campaign." />
      ) : (
        sorted.map((campaign) => {
          const campaignPosts = posts.filter((post) => post.campaignId === campaign.id);
          const campaignTasks = tasks.filter((task) => task.campaignId === campaign.id);
          const done = campaignTasks.filter((task) => ['approved', 'completed'].includes(task.status)).length;
          const pct = campaignTasks.length ? (done / campaignTasks.length) * 100 : 0;
          const isOpen = expanded === campaign.id;
          return (
            <section key={campaign.id} className="rounded border border-[#cfc9bc] bg-[#ede7da]">
              <button
                type="button"
                onClick={() => setExpanded(isOpen ? null : campaign.id)}
                className="flex w-full items-start justify-between gap-4 p-5 text-left"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {isOpen ? <ChevronDown size={16} className="text-[#6b6258]" /> : <ChevronRight size={16} className="text-[#6b6258]" />}
                    <h3 className="text-lg font-bold text-[#141210]">{campaign.name}</h3>
                    <span className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${campaign.status === 'archived' ? 'border-[#cfc9bc] bg-[#f6f0e7] text-[#6b6258]' : 'border-[#2f7d4f]/40 bg-[#2f7d4f]/10 text-[#2f7d4f]'}`}>
                      {campaign.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#3a3530]">
                    {campaignPosts.length} post{campaignPosts.length === 1 ? '' : 's'} · {campaignTasks.length} task{campaignTasks.length === 1 ? '' : 's'} · Committee: {campaign.committeeName || 'Ad-hoc'}
                    {campaign.sourceFileName ? ` · Source: ${campaign.sourceFileName}` : ''}
                  </p>
                  <div className="mt-3 max-w-md">
                    <ProgressBar value={pct} />
                    <p className="mt-1 font-mono text-[10px] uppercase tracking-wider text-[#6b6258]">{done}/{campaignTasks.length} tasks approved or completed</p>
                  </div>
                </div>
              </button>

              {isOpen && (
                <div className="space-y-4 border-t border-[#cfc9bc] p-5">
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="secondary" disabled={busy === campaign.id} onClick={() => void handleArchive(campaign)}>
                      {campaign.status === 'archived' ? <><ArchiveRestore size={13} /> Restore Campaign</> : <><Archive size={13} /> Archive Campaign</>}
                    </Button>
                  </div>

                  {campaignPosts.length === 0 && <p className="text-sm text-[#6b6258]">No posts in this campaign.</p>}

                  {campaignPosts.map((post) => {
                    const postTasks = tasks.filter((task) => task.postId === post.id);
                    const postDone = postTasks.filter((task) => ['approved', 'completed'].includes(task.status)).length;
                    return (
                      <article key={post.id} className={`rounded border bg-[#f6f0e7] p-4 ${post.status === 'cancelled' ? 'border-dashed border-[#cfc9bc] opacity-70' : 'border-[#cfc9bc]'}`}>
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <h4 className="text-base font-bold text-[#141210]">{post.title || 'Untitled post'}</h4>
                            <p className="mt-1 font-mono text-[11px] text-[#6b6258]">
                              {formatDate(post.publicationDate)}{post.publicationTime ? ` · ${post.publicationTime}` : ''} · {post.pageName || 'Page not set'} · {post.status.replace('_', ' ')}
                              {post.tasksCreated ? ` · ${postDone}/${postTasks.length} done` : ''}
                            </p>
                            {post.description && <p className="mt-2 max-w-3xl text-sm text-[#3a3530]">{post.description}</p>}
                            {post.ambiguous.length > 0 && (
                              <p className="mt-2 text-xs text-[#7a4a00]">Unclear items flagged by AI: {post.ambiguous.join(' ')}</p>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {post.status !== 'cancelled' && (
                              <>
                                <Button type="button" size="sm" variant="secondary" onClick={() => setDateEdit({ post, date: toDateInput(post.publicationDate), time: toTimeInput(post.publicationDate) })}>
                                  <CalendarClock size={13} /> Change Date
                                </Button>
                                {!post.tasksCreated && (
                                  <Button type="button" size="sm" loading={busy === post.id} disabled={busy === post.id} onClick={() => void handleCreateTasks(post)}>
                                    <Play size={13} /> Create Tasks Now
                                  </Button>
                                )}
                                {post.status !== 'published' && (
                                  <Button type="button" size="sm" variant="outline" disabled={busy === post.id} onClick={async () => { await markPostPublished(post, actor); await onRefresh(); }}>
                                    <CheckCircle2 size={13} /> Published
                                  </Button>
                                )}
                                <Button type="button" size="sm" variant="danger" disabled={busy === post.id} onClick={() => void handleCancelPost(post)}>
                                  <XCircle size={13} /> Cancel
                                </Button>
                              </>
                            )}
                          </div>
                        </div>

                        {postTasks.length > 0 && (
                          <div className="mt-3 overflow-x-auto rounded border border-[#cfc9bc]">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-[#141210] font-mono uppercase text-white">
                                <tr>
                                  <th className="px-3 py-2">Responsibility</th>
                                  <th className="px-3 py-2">Member</th>
                                  <th className="px-3 py-2">Deadline</th>
                                  <th className="px-3 py-2">Status</th>
                                  <th className="px-3 py-2">Email</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#e3ded2] bg-[#ede7da]">
                                {postTasks.map((task) => (
                                  <tr key={task.id}>
                                    <td className="px-3 py-2 font-semibold text-[#141210]">{task.assignedRole}</td>
                                    <td className="px-3 py-2 text-[#3a3530]">{task.assignedMemberName}</td>
                                    <td className="px-3 py-2 font-mono text-[11px] text-[#6b6258]">{formatDateTime(task.deadline)}</td>
                                    <td className="px-3 py-2"><StatusPill status={task.status} /></td>
                                    <td className="px-3 py-2 font-mono text-[10px] uppercase text-[#6b6258]">{task.emailStatus || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                        {!post.tasksCreated && post.status === 'scheduled' && (
                          <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-[#6b6258]">
                            Tasks scheduled automatically on {post.scheduleAt ? formatDate(post.scheduleAt) : '—'} ({settings.preparationDays} day{settings.preparationDays === 1 ? '' : 's'} before publication).
                          </p>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })
      )}

      <Modal open={!!dateEdit} title="Change Publication Date" onClose={() => setDateEdit(null)}>
        {dateEdit && (
          <div className="space-y-4">
            <p className="text-sm text-[#3a3530]">Post: <strong>{dateEdit.post.title}</strong>. Open task deadlines will be recalculated.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <FieldLabel>Publication Date</FieldLabel>
                <input type="date" value={dateEdit.date} onChange={(e) => setDateEdit({ ...dateEdit, date: e.target.value })} className={inputClass} />
              </label>
              <label className="block">
                <FieldLabel>Publication Time</FieldLabel>
                <input type="time" value={dateEdit.time} onChange={(e) => setDateEdit({ ...dateEdit, time: e.target.value })} className={inputClass} />
              </label>
            </div>
            <div className="flex gap-2">
              <Button type="button" loading={busy === dateEdit.post.id} onClick={() => void handleSaveDate()}>Save Date</Button>
              <Button type="button" variant="secondary" onClick={() => setDateEdit(null)}>Cancel</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
