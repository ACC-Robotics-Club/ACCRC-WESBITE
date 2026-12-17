'use client';

import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, Loader2, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { FieldLabel, MemberPicker, Notice, inputClass, selectClass } from '@/components/tasks/TaskUI';
import {
  confirmCampaign,
  createTasksForPost,
  sendTaskEmail,
  type Committee,
  type CommitteeMemberRef,
  type CommitteeRoleAssignment,
  type MemberRecord,
  type PostDraft,
  type Task,
  type TaskSettings,
} from '@/lib/taskSystem';
import { DEFAULT_COMMITTEE_ROLES, dhakaToDate, formatDate, type RoleTemplate } from '@/lib/taskCore';

interface ExtractedPost {
  title: string;
  description: string;
  pageName: string;
  category: string;
  publicationDate: string;
  publicationTime: string;
  designInstructions: string;
  captionRequirements: string;
  specialInstructions: string;
  notes: string;
  ambiguous: string[];
}

interface ExtractResponse {
  campaignName: string;
  posts: ExtractedPost[];
  warnings: string[];
  source?: { fileName: string; fileType: string; characters: number; truncated: boolean };
}

interface ConfirmSummary {
  campaignName: string;
  createdPosts: number;
  createdTasks: number;
  emailsSent: number;
  emailsFailed: number;
  scheduledLater: number;
  scheduledFor?: string;
}

function memberRef(member: MemberRecord): CommitteeMemberRef {
  return {
    memberId: member.id,
    uid: member.uid || '',
    name: member.name,
    email: member.email,
    clubId: member.clubId || '',
    classSection: member.classSection || '',
  };
}

function defaultAdhocRoles(): CommitteeRoleAssignment[] {
  return DEFAULT_COMMITTEE_ROLES.map((role) => ({ ...role, members: [] }));
}

function cloneRoles(roles: CommitteeRoleAssignment[]): CommitteeRoleAssignment[] {
  return roles.map((role) => ({ ...role, members: role.members.map((m) => ({ ...m })) }));
}

export default function ScheduleUploader({
  members,
  committees,
  settings,
  actor,
  onCreated,
}: {
  members: MemberRecord[];
  committees: Committee[];
  settings: TaskSettings;
  actor: { uid: string; name: string; getToken: () => Promise<string> };
  onCreated: () => Promise<void> | void;
}) {
  const [step, setStep] = useState<'form' | 'preview' | 'done'>('form');
  const [file, setFile] = useState<File | null>(null);
  const [committeeId, setCommitteeId] = useState<string>('');
  const [adhocRoles, setAdhocRoles] = useState<CommitteeRoleAssignment[]>(defaultAdhocRoles());
  const [adhocRoleName, setAdhocRoleName] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extract, setExtract] = useState<ExtractResponse | null>(null);
  const [campaignName, setCampaignName] = useState('');
  const [campaignDescription, setCampaignDescription] = useState('');
  const [posts, setPosts] = useState<PostDraft[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [openOverride, setOpenOverride] = useState<number | null>(null);
  const [createNow, setCreateNow] = useState(false);
  const [summary, setSummary] = useState<ConfirmSummary | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const activeCommittees = useMemo(() => committees.filter((c) => c.active), [committees]);
  const selectedCommittee = activeCommittees.find((c) => c.id === committeeId) || null;
  const isAdhoc = committeeId === '__adhoc__';

  const snapshot = (): CommitteeRoleAssignment[] =>
    isAdhoc ? cloneRoles(adhocRoles) : selectedCommittee ? cloneRoles(selectedCommittee.roles) : [];

  const toggleAdhocMember = (roleIndex: number, member: MemberRecord) => {
    setAdhocRoles((current) =>
      current.map((role, i) => {
        if (i !== roleIndex) return role;
        const exists = role.members.some((m) => m.memberId === member.id);
        return { ...role, members: exists ? role.members.filter((m) => m.memberId !== member.id) : [...role.members, memberRef(member)] };
      }),
    );
  };

  const addAdhocRole = () => {
    const name = adhocRoleName.trim();
    if (!name) return;
    setAdhocRoles((current) => [...current, { id: `custom_${Date.now().toString(36)}`, name, template: 'custom' as RoleTemplate, instructions: '', members: [] }]);
    setAdhocRoleName('');
  };

  const selectedRoles = isAdhoc ? adhocRoles : selectedCommittee?.roles || [];
  const assignedCount = selectedRoles.reduce((sum, role) => sum + role.members.length, 0);

  const handleExtract = async () => {
    setError(null);
    if (!file) {
      setError('Choose a Facebook content schedule file first.');
      return;
    }
    if (!committeeId) {
      setError('Select a saved committee, or choose "Create a committee for this campaign".');
      return;
    }
    if (!selectedCommittee && !isAdhoc) {
      setError('The selected committee is not active. Activate it or choose another committee.');
      return;
    }
    if (assignedCount === 0) {
      setError('Assign at least one member to a responsibility before uploading.');
      return;
    }
    setExtracting(true);
    try {
      const token = await actor.getToken();
      const form = new FormData();
      form.append('file', file);
      const response = await fetch('/api/tasks/extract/', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = (await response.json().catch(() => ({}))) as Partial<ExtractResponse> & { error?: string };
      if (!response.ok) throw new Error(data.error || `Schedule extraction failed (${response.status}).`);
      if (!Array.isArray(data.posts) || data.posts.length === 0) {
        setError(
          data.warnings?.length
            ? `No posts were found. ${data.warnings.join(' ')}`
            : 'No Facebook posts were found in this document. Check the file or add the schedule manually.',
        );
        return;
      }
      const roles = snapshot();
      const nextPosts: PostDraft[] = data.posts.map((post) => ({
        title: post.title || '',
        description: post.description || '',
        pageName: post.pageName || '',
        category: post.category || '',
        publicationDate: post.publicationDate || '',
        publicationTime: post.publicationTime || '',
        designInstructions: post.designInstructions || '',
        captionRequirements: post.captionRequirements || '',
        specialInstructions: post.specialInstructions || '',
        notes: post.notes || '',
        ambiguous: Array.isArray(post.ambiguous) ? post.ambiguous : [],
        committee: cloneRoles(roles),
      }));
      setExtract(data as ExtractResponse);
      setCampaignName(data.campaignName || '');
      setWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      setPosts(nextPosts);
      setStep('preview');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError((err as Error)?.message || 'Schedule extraction failed.');
    } finally {
      setExtracting(false);
    }
  };

  const updatePost = (index: number, patch: Partial<PostDraft>) => {
    setPosts((current) => current.map((post, i) => (i === index ? { ...post, ...patch } : post)));
  };

  const toggleOverrideMember = (postIndex: number, roleIndex: number, member: MemberRecord) => {
    setPosts((current) =>
      current.map((post, i) => {
        if (i !== postIndex) return post;
        const committee = post.committee.map((role, r) => {
          if (r !== roleIndex) return role;
          const exists = role.members.some((m) => m.memberId === member.id);
          return { ...role, members: exists ? role.members.filter((m) => m.memberId !== member.id) : [...role.members, memberRef(member)] };
        });
        return { ...post, committee };
      }),
    );
  };

  const removePost = (index: number) => {
    setPosts((current) => current.filter((_, i) => i !== index));
    setOpenOverride(null);
  };

  const handleConfirm = async () => {
    setError(null);
    if (!campaignName.trim()) {
      setError('Enter a campaign name before confirming.');
      return;
    }
    if (!posts.length) {
      setError('Add at least one post.');
      return;
    }
    for (let i = 0; i < posts.length; i += 1) {
      const post = posts[i];
      if (!post.title.trim()) {
        setError(`Post ${i + 1} needs a title.`);
        return;
      }
      if (!dhakaToDate(post.publicationDate, post.publicationTime)) {
        setError(`Post ${i + 1} ("${post.title}") needs a valid publication date in YYYY-MM-DD format.`);
        return;
      }
      const count = post.committee.reduce((sum, role) => sum + role.members.length, 0);
      if (count === 0) {
        setError(`Post ${i + 1} ("${post.title}") has no assigned members. Assign at least one member.`);
        return;
      }
    }

    setConfirming(true);
    try {
      const { posts: savedPosts } = await confirmCampaign({
        campaignName: campaignName.trim(),
        description: campaignDescription.trim(),
        committeeId: selectedCommittee?.id || (isAdhoc ? '' : committeeId),
        committeeName: selectedCommittee?.name || (isAdhoc ? 'Ad-hoc committee' : ''),
        sourceFileName: extract?.source?.fileName || file?.name || '',
        posts: posts.map((post) => ({ ...post, committee: post.committee.filter((role) => role.members.length > 0) })),
        settings,
        actor: { uid: actor.uid, name: actor.name },
      });

      const createdTasks: Task[] = [];
      let createdPosts = 0;
      let scheduledLater = 0;
      let scheduledFor: string | undefined;
      for (const savedPost of savedPosts) {
        const due = createNow || !savedPost.scheduleAt || savedPost.scheduleAt.getTime() <= Date.now();
        if (due) {
          const tasks = await createTasksForPost(savedPost, settings, { uid: actor.uid, name: actor.name });
          createdTasks.push(...tasks);
          createdPosts += 1;
        } else {
          scheduledLater += 1;
          if (!scheduledFor || savedPost.scheduleAt!.getTime() < new Date(scheduledFor).getTime()) {
            scheduledFor = savedPost.scheduleAt!.toISOString();
          }
        }
      }

      let emailsSent = 0;
      let emailsFailed = 0;
      for (const task of createdTasks) {
        const result = await sendTaskEmail('assigned', task);
        if (result.sent) emailsSent += 1;
        else emailsFailed += 1;
      }

      setSummary({
        campaignName: campaignName.trim(),
        createdPosts,
        createdTasks: createdTasks.length,
        emailsSent,
        emailsFailed,
        scheduledLater,
        scheduledFor,
      });
      setStep('done');
      await onCreated();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError((err as Error)?.message || 'Could not confirm the schedule.');
    } finally {
      setConfirming(false);
    }
  };

  const resetAll = () => {
    setStep('form');
    setFile(null);
    setCommitteeId('');
    setAdhocRoles(defaultAdhocRoles());
    setExtract(null);
    setCampaignName('');
    setCampaignDescription('');
    setPosts([]);
    setWarnings([]);
    setSummary(null);
    setError(null);
    setOpenOverride(null);
    setCreateNow(false);
    if (fileInput.current) fileInput.current.value = '';
  };

  if (step === 'done' && summary) {
    return (
      <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-6">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 text-[#2f7d4f]" />
          <div>
            <h2 className="text-xl font-bold text-[#141210]">Campaign Confirmed</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#3a3530]">
              <strong>{summary.campaignName}</strong> was saved with {posts.length} post{posts.length === 1 ? '' : 's'}.
            </p>
          </div>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#6b6258]">Tasks created now</p>
            <p className="mt-1 text-2xl font-extrabold text-[#141210]">{summary.createdTasks}</p>
          </div>
          <div className="rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#6b6258]">Assignment emails sent</p>
            <p className="mt-1 text-2xl font-extrabold text-[#2f7d4f]">{summary.emailsSent}</p>
          </div>
          <div className="rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#6b6258]">Emails failed</p>
            <p className="mt-1 text-2xl font-extrabold text-[#c72c2c]">{summary.emailsFailed}</p>
          </div>
          <div className="rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#6b6258]">Posts scheduled for later</p>
            <p className="mt-1 text-2xl font-extrabold text-[#141210]">{summary.scheduledLater}</p>
          </div>
        </div>
        {summary.scheduledLater > 0 && (
          <div className="mt-4">
            <Notice>
              {summary.scheduledLater} post{summary.scheduledLater === 1 ? '' : 's'} will get their tasks automatically on{' '}
              <strong>{formatDate(summary.scheduledFor)}</strong> ({settings.preparationDays} day{settings.preparationDays === 1 ? '' : 's'} before publication). The Vercel Cron job runs this daily; opening this page also runs it as a backup.
            </Notice>
          </div>
        )}
        {summary.emailsFailed > 0 && (
          <div className="mt-4">
            <Notice kind="error">
              {summary.emailsFailed} assignment email{summary.emailsFailed === 1 ? '' : 's'} could not be sent. Open the Tasks tab to see the error and resend after fixing EmailJS or the member email address.
            </Notice>
          </div>
        )}
        <div className="mt-5">
          <Button type="button" onClick={resetAll}>Upload Another Schedule</Button>
        </div>
      </div>
    );
  }

  if (step === 'preview') {
    return (
      <div className="space-y-5">
        <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-[#c94030]">AI Schedule Preview</p>
              <h2 className="mt-1 text-2xl font-bold text-[#141210]">Review before creating tasks</h2>
              <p className="mt-1 text-sm text-[#3a3530]">
                File: {extract?.source?.fileName || file?.name}{extract?.source?.truncated ? ' (long file — only the first part was read)' : ''}. Missing or unclear values are empty and highlighted below. Nothing is saved until you confirm.
              </p>
            </div>
            <Button type="button" variant="secondary" onClick={() => setStep('form')} disabled={confirming}>Back</Button>
          </div>

          {warnings.length > 0 && (
            <div className="mt-4 rounded border border-[#b26a00]/40 bg-[#b26a00]/10 p-3 text-xs text-[#7a4a00]">
              <p className="mb-1 flex items-center gap-1.5 font-mono font-bold uppercase tracking-wider"><AlertTriangle size={13} /> Document warnings</p>
              <ul className="list-inside list-disc space-y-1">
                {warnings.map((warning, i) => <li key={i}>{warning}</li>)}
              </ul>
            </div>
          )}

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <label className="block">
              <FieldLabel>Campaign Name *</FieldLabel>
              <input value={campaignName} onChange={(e) => setCampaignName(e.target.value)} placeholder="e.g. Winter Awareness Campaign" className={inputClass} />
              {!campaignName && <span className="mt-1 block text-[11px] text-[#b26a00]">Not found in the file — enter the campaign name.</span>}
            </label>
            <label className="block">
              <FieldLabel>Campaign Description (optional)</FieldLabel>
              <input value={campaignDescription} onChange={(e) => setCampaignDescription(e.target.value)} placeholder="Short note for the team" className={inputClass} />
            </label>
          </div>
        </div>

        {error && <Notice kind="error">{error}</Notice>}

        {posts.map((post, index) => (
          <article key={index} className={`rounded border bg-[#ede7da] p-5 ${post.ambiguous.length || !post.publicationDate ? 'border-[#b26a00]/60' : 'border-[#cfc9bc]'}`}>
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[#c94030]">Post {index + 1}</h3>
              <button type="button" onClick={() => removePost(index)} className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase tracking-wider text-[#c72c2c] underline">
                <Trash2 size={12} /> Remove post
              </button>
            </div>

            {(post.ambiguous.length > 0 || !post.publicationDate) && (
              <div className="mb-4 rounded border border-[#b26a00]/40 bg-[#b26a00]/10 p-3 text-xs text-[#7a4a00]">
                <p className="mb-1 flex items-center gap-1.5 font-mono font-bold uppercase tracking-wider"><AlertTriangle size={13} /> Check this post</p>
                <ul className="list-inside list-disc space-y-1">
                  {(post.ambiguous.length ? post.ambiguous : ['Publication date is missing or unclear.']).map((note, i) => <li key={i}>{note}</li>)}
                </ul>
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              <label className="block">
                <FieldLabel>Post Title *</FieldLabel>
                <input value={post.title} onChange={(e) => updatePost(index, { title: e.target.value })} className={inputClass} />
              </label>
              <label className="block">
                <FieldLabel>Facebook Page Name</FieldLabel>
                <input value={post.pageName} onChange={(e) => updatePost(index, { pageName: e.target.value })} className={inputClass} />
              </label>
              <label className="block">
                <FieldLabel>Publication Date * (YYYY-MM-DD)</FieldLabel>
                <input type="date" value={post.publicationDate} onChange={(e) => updatePost(index, { publicationDate: e.target.value })} className={inputClass} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <FieldLabel>Publication Time (optional)</FieldLabel>
                  <input type="time" value={post.publicationTime} onChange={(e) => updatePost(index, { publicationTime: e.target.value })} className={inputClass} />
                </label>
                <label className="block">
                  <FieldLabel>Content Category</FieldLabel>
                  <input value={post.category} onChange={(e) => updatePost(index, { category: e.target.value })} className={inputClass} />
                </label>
              </div>
              <label className="block md:col-span-2">
                <FieldLabel>Post Description</FieldLabel>
                <textarea value={post.description} onChange={(e) => updatePost(index, { description: e.target.value })} className={`${inputClass} min-h-[70px]`} />
              </label>
              <label className="block">
                <FieldLabel>Design Instructions</FieldLabel>
                <textarea value={post.designInstructions} onChange={(e) => updatePost(index, { designInstructions: e.target.value })} className={`${inputClass} min-h-[80px]`} />
              </label>
              <label className="block">
                <FieldLabel>Caption Requirements</FieldLabel>
                <textarea value={post.captionRequirements} onChange={(e) => updatePost(index, { captionRequirements: e.target.value })} className={`${inputClass} min-h-[80px]`} />
              </label>
              <label className="block md:col-span-2">
                <FieldLabel>Special Instructions</FieldLabel>
                <textarea value={post.specialInstructions} onChange={(e) => updatePost(index, { specialInstructions: e.target.value })} className={`${inputClass} min-h-[60px]`} />
              </label>
            </div>

            <div className="mt-4 rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <span className="font-mono font-bold uppercase tracking-wider text-[#6b6258]">Assigned committee:</span>{' '}
                  {post.committee.map((role) => (
                    <span key={role.id} className="mr-2 inline-block">
                      <strong>{role.name}:</strong> {role.members.length ? role.members.map((m) => m.name).join(', ') : <em className="text-[#c72c2c]">none</em>}
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setOpenOverride(openOverride === index ? null : index)}
                  className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#c94030] underline"
                >
                  {openOverride === index ? 'Close override' : 'Override assignments for this post'}
                </button>
              </div>
              {openOverride === index && (
                <div className="mt-3 space-y-3">
                  {post.committee.map((role, roleIndex) => (
                    <details key={role.id} className="rounded border border-[#cfc9bc] bg-[#ede7da] p-3">
                      <summary className="cursor-pointer text-sm font-bold text-[#141210]">
                        {role.name} ({role.members.length} member{role.members.length === 1 ? '' : 's'})
                      </summary>
                      <div className="mt-2">
                        <MemberPicker
                          members={members}
                          selected={role.members.map((m) => m.memberId)}
                          onToggle={(member) => toggleOverrideMember(index, roleIndex, member)}
                          onClear={() => updatePost(index, { committee: post.committee.map((r, i) => (i === roleIndex ? { ...r, members: [] } : r)) })}
                        />
                      </div>
                    </details>
                  ))}
                </div>
              )}
            </div>
          </article>
        ))}

        <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5">
          <label className="mb-3 flex cursor-pointer items-start gap-2 text-sm text-[#141210]">
            <input type="checkbox" checked={createNow} onChange={(e) => setCreateNow(e.target.checked)} className="mt-1 h-4 w-4 accent-[#c94030]" />
            <span>
              <strong>Create all tasks immediately</strong> (ignore the {settings.preparationDays}-day preparation wait).
              <span className="mt-0.5 block text-xs text-[#6b6258]">
                Leave unchecked and tasks will be created {settings.preparationDays} day{settings.preparationDays === 1 ? '' : 's'} before each publication date.
              </span>
            </span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void handleConfirm()} loading={confirming} disabled={confirming || extracting}>
              <CheckCircle2 size={16} /> Confirm &amp; Save Campaign
            </Button>
            <Button type="button" variant="secondary" onClick={() => setStep('form')} disabled={confirming}>Back to Upload</Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5 sm:p-6">
        <h2 className="text-xl font-bold text-[#141210]">Upload Facebook Content Schedule</h2>
        <p className="mt-1 text-sm text-[#3a3530]">
          Supported formats: PDF, DOCX, XLSX, CSV, TXT (max 10 MB). AI reads the schedule and shows an editable preview before anything is saved.
        </p>

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div>
            <FieldLabel>1. Choose Schedule File</FieldLabel>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded border border-dashed border-[#b8b2a6] bg-[#f6f0e7] p-5 text-center hover:border-[#c94030]">
              <FileUp className="mb-2 h-6 w-6 text-[#c94030]" />
              <span className="text-sm font-semibold text-[#141210]">{file ? file.name : 'Click to choose a file'}</span>
              <span className="mt-1 font-mono text-[10px] uppercase tracking-wider text-[#6b6258]">PDF · DOCX · XLSX · CSV · TXT</span>
              <input
                ref={fileInput}
                type="file"
                accept=".pdf,.docx,.xlsx,.xls,.csv,.txt"
                className="sr-only"
                onChange={(event) => setFile(event.target.files?.[0] || null)}
              />
            </label>
          </div>

          <div>
            <FieldLabel>2. Select Working Committee</FieldLabel>
            <select value={committeeId} onChange={(e) => setCommitteeId(e.target.value)} className={selectClass}>
              <option value="">— Select a saved committee —</option>
              {activeCommittees.map((committee) => (
                <option key={committee.id} value={committee.id}>{committee.name}</option>
              ))}
              <option value="__adhoc__">+ Create a committee for this campaign</option>
            </select>
            {activeCommittees.length === 0 && (
              <p className="mt-2 text-xs text-[#6b6258]">
                No active saved committees yet. Choose &quot;Create a committee for this campaign&quot; or save one in the Committees page.
              </p>
            )}
          </div>
        </div>

        {selectedCommittee && (
          <div className="mt-4 rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3 text-xs">
            <p className="mb-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#6b6258]">Committee snapshot (copied into this campaign)</p>
            {selectedCommittee.roles.map((role) => (
              <div key={role.id} className="mb-1 grid grid-cols-[150px_1fr] gap-2">
                <span className="font-semibold text-[#3a3530]">{role.name}</span>
                <span className="text-[#141210]">{role.members.length ? role.members.map((m) => m.name).join(', ') : <em className="text-[#c72c2c]">no member selected</em>}</span>
              </div>
            ))}
          </div>
        )}

        {isAdhoc && (
          <div className="mt-4 space-y-3">
            <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#6b6258]">Assign members from the existing directory</p>
            {adhocRoles.map((role, index) => (
              <div key={role.id} className="rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#141210]">{role.name}</span>
                  {role.template === 'custom' && (
                    <button type="button" onClick={() => setAdhocRoles((current) => current.filter((_, i) => i !== index))} className="text-[#c72c2c]" aria-label="Remove role">
                      <X size={14} />
                    </button>
                  )}
                </div>
                <MemberPicker
                  members={members}
                  selected={role.members.map((m) => m.memberId)}
                  onToggle={(member) => toggleAdhocMember(index, member)}
                  onClear={() => setAdhocRoles((current) => current.map((r, i) => (i === index ? { ...r, members: [] } : r)))}
                />
              </div>
            ))}
            <div className="flex gap-2">
              <input value={adhocRoleName} onChange={(e) => setAdhocRoleName(e.target.value)} placeholder="Add custom responsibility" className={`${inputClass} flex-1`} />
              <Button type="button" variant="secondary" onClick={addAdhocRole}><Plus size={14} /> Add</Button>
            </div>
            <p className="text-xs text-[#6b6258]">Tip: save a reusable committee in <a href="/admin/committees/" className="font-bold text-[#c94030] underline">SKRC Working Committees</a> so future schedules can use it in one click.</p>
          </div>
        )}

        {error && <div className="mt-4"><Notice kind="error">{error}</Notice></div>}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button type="button" onClick={() => void handleExtract()} loading={extracting} disabled={extracting}>
            <Sparkles size={15} /> {extracting ? 'AI is reading the schedule...' : 'Read Schedule with AI'}
          </Button>
          {extracting && <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#6b6258]"><Loader2 size={13} className="animate-spin" /> This can take up to a minute.</span>}
        </div>
      </div>
      <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-4 font-mono text-[11px] leading-relaxed text-[#3a3530]">
        <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-[#141210]"><Upload size={13} /> Automatic after confirmation</span>
        <p className="mt-1">Posts are saved in Firebase. Designer, caption writer, page manager and reviewer tasks are generated from the committee, assigned with automatic instructions, and members get an EmailJS notification.</p>
      </div>
    </div>
  );
}
