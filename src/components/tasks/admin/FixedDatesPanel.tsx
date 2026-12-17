'use client';

import { useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Edit3, Plus, Repeat, Sparkles, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, FieldLabel, Modal, Notice, inputClass, selectClass } from '@/components/tasks/TaskUI';
import {
  generateFixedDatePostsForYear,
  saveFixedDateTemplate,
  seedDemoFixedDateTemplates,
  sendTaskEmail,
  setFixedDateTemplateActive,
  deleteFixedDateTemplate,
  type FacebookPost,
  type FixedDateCategory,
  type FixedDateTemplate,
  type MemberRecord,
  type TaskSettings,
} from '@/lib/taskSystem';
import {
  FIXED_DATE_CATEGORIES,
  FIXED_DATE_DEFAULT_ROLE,
  fixedDatePostId,
  formatDate,
  nextFixedOccurrence,
  occurrenceForYear,
  type RoleTemplate,
} from '@/lib/taskCore';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const ROLE_OPTIONS: { template: RoleTemplate; roleId: string; roleName: string }[] = [
  { template: 'design', roleId: 'design', roleName: 'Graphic Designer' },
  { template: 'caption', roleId: 'caption', roleName: 'Caption Writer' },
  { template: 'publish', roleId: 'publish', roleName: 'Facebook Page Manager' },
  { template: 'review', roleId: 'review', roleName: 'Content Reviewer' },
  { template: 'custom', roleId: 'custom', roleName: 'Custom Responsibility' },
];

interface Draft {
  id?: string;
  title: string;
  month: number;
  day: number;
  category: FixedDateCategory;
  roleTemplate: RoleTemplate;
  roleId: string;
  roleName: string;
  assigneeId: string;
  time: string;
  pageName: string;
  designInstructions: string;
  captionRequirements: string;
  specialInstructions: string;
  active: boolean;
  note: string;
}

function blankDraft(): Draft {
  return {
    title: '',
    month: 1,
    day: 1,
    category: 'other',
    roleTemplate: 'design',
    roleId: FIXED_DATE_DEFAULT_ROLE.id,
    roleName: FIXED_DATE_DEFAULT_ROLE.name,
    assigneeId: '',
    time: '10:00',
    pageName: 'Adamjee Cantonment College Robotics Club',
    designInstructions: '',
    captionRequirements: '',
    specialInstructions: '',
    active: true,
    note: '',
  };
}

function draftFromTemplate(tpl: FixedDateTemplate): Draft {
  return {
    id: tpl.id,
    title: tpl.title,
    month: tpl.month,
    day: tpl.day,
    category: tpl.category,
    roleTemplate: tpl.template,
    roleId: tpl.roleId || FIXED_DATE_DEFAULT_ROLE.id,
    roleName: tpl.roleName || FIXED_DATE_DEFAULT_ROLE.name,
    assigneeId: tpl.assignee?.memberId || '',
    time: tpl.time || '10:00',
    pageName: tpl.pageName || 'Adamjee Cantonment College Robotics Club',
    designInstructions: tpl.designInstructions || '',
    captionRequirements: tpl.captionRequirements || '',
    specialInstructions: tpl.specialInstructions || '',
    active: tpl.active,
    note: tpl.note || '',
  };
}

export default function FixedDatesPanel({
  templates,
  members,
  settings,
  posts,
  actor,
  onRefresh,
}: {
  templates: FixedDateTemplate[];
  members: MemberRecord[];
  settings: TaskSettings;
  posts: FacebookPost[];
  actor: { uid: string; name: string };
  onRefresh: () => Promise<void>;
}) {
  const currentYear = new Date().getFullYear();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [year, setYear] = useState(currentYear);

  const sorted = useMemo(
    () => [...templates].sort((a, b) => a.month - b.month || a.day - b.day || a.title.localeCompare(b.title)),
    [templates],
  );

  const generatedForYear = useMemo(() => {
    const set = new Set<string>();
    posts.forEach((post) => {
      if (post.id.startsWith('fixed_post_') && post.id.endsWith(`_${year}`)) set.add(post.id);
    });
    return set;
  }, [posts, year]);

  const flash = (kind: 'error' | 'success', message: string) => {
    setError(kind === 'error' ? message : null);
    setNotice(kind === 'success' ? message : null);
  };

  const setRole = (template: RoleTemplate) => {
    if (!draft) return;
    const option = ROLE_OPTIONS.find((item) => item.template === template) || ROLE_OPTIONS[0];
    setDraft({ ...draft, roleTemplate: template, roleId: option.roleId, roleName: option.roleName });
  };

  const handleSave = async () => {
    if (!draft) return;
    if (!draft.title.trim()) {
      flash('error', 'Enter the post title.');
      return;
    }
    if (!occurrenceForYear(Number(draft.month), Number(draft.day), 2024)) {
      flash('error', 'Enter a valid month and day.');
      return;
    }
    const member = draft.assigneeId ? members.find((m) => m.id === draft.assigneeId) : null;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await saveFixedDateTemplate({
        id: draft.id,
        title: draft.title,
        month: Number(draft.month),
        day: Number(draft.day),
        category: draft.category,
        roleId: draft.roleId || draft.roleTemplate,
        roleName: draft.roleName.trim() || 'Graphic Designer',
        template: draft.roleTemplate,
        instructions: '',
        designInstructions: draft.designInstructions,
        captionRequirements: draft.captionRequirements,
        specialInstructions: draft.specialInstructions,
        time: draft.time || '10:00',
        pageName: draft.pageName,
        assignee: member ? { memberId: member.id, uid: member.uid || '', name: member.name, email: member.email } : null,
        active: draft.active,
        note: draft.note,
      });
      setDraft(null);
      flash('success', 'Fixed-date template saved. The scheduler will create it every year on its preparation date.');
      await onRefresh();
    } catch (err) {
      flash('error', (err as Error)?.message || 'Could not save the fixed-date template.');
    } finally {
      setSaving(false);
    }
  };

  const handleSeed = async () => {
    if (!window.confirm('Load the demo fixed-date templates (June–December 2025 poster table plus 2026 fixed occasions)? Existing rows with the same title and date are kept.')) return;
    setBusy('seed');
    setError(null);
    setNotice(null);
    try {
      const result = await seedDemoFixedDateTemplates(members);
      flash('success', `Demo templates loaded: ${result.added} added, ${result.skipped} already existed. Historical assignee names were matched to the existing member directory where possible.`);
      await onRefresh();
    } catch (err) {
      flash('error', (err as Error)?.message || 'Could not load the demo templates.');
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateYear = async () => {
    const targetYear = Number(year);
    if (!Number.isInteger(targetYear) || targetYear < 2020 || targetYear > 2100) {
      flash('error', 'Enter a valid year.');
      return;
    }
    if (!window.confirm(`Create all active fixed-date posts and tasks for ${targetYear} now?\n\nExisting posts for that year are skipped. Unassigned templates create a post but no task. For your demo sheet, set year 2025 and generate.`)) return;
    setBusy('generate');
    setError(null);
    setNotice(null);
    try {
      const result = await generateFixedDatePostsForYear(targetYear, settings, actor);
      let sent = 0;
      let failed = 0;
      for (const task of result.tasks) {
        const mail = await sendTaskEmail('assigned', task);
        if (mail.sent) sent += 1;
        else failed += 1;
      }
      const errorNote = result.errors.length ? ` Errors: ${result.errors.slice(0, 3).join(' | ')}` : '';
      flash(
        result.errors.length && result.postsCreated === 0 ? 'error' : 'success',
        `${targetYear}: created ${result.postsCreated} post(s) and ${result.tasks.length} task(s); skipped ${result.skipped} existing post(s). Assignment emails: ${sent} sent, ${failed} failed.${errorNote}`,
      );
      await onRefresh();
    } catch (err) {
      flash('error', (err as Error)?.message || 'Could not generate the fixed-date posts.');
    } finally {
      setBusy(null);
    }
  };

  const handleToggle = async (tpl: FixedDateTemplate) => {
    if (!tpl.id) return;
    try {
      await setFixedDateTemplateActive(tpl.id, !tpl.active);
      await onRefresh();
    } catch (err) {
      flash('error', (err as Error)?.message || 'Could not update the template.');
    }
  };

  const handleDelete = async (tpl: FixedDateTemplate) => {
    if (!tpl.id) return;
    if (!window.confirm(`Delete fixed-date template "${tpl.title}"? Already generated posts stay in their campaigns.`)) return;
    try {
      await deleteFixedDateTemplate(tpl.id);
      await onRefresh();
    } catch (err) {
      flash('error', (err as Error)?.message || 'Could not delete the template.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-[#141210]"><Repeat size={18} className="text-[#c94030]" /> Fixed-Date Posts (Automatic Every Year)</h2>
            <p className="mt-1 max-w-3xl text-sm leading-relaxed text-[#3a3530]">
              Use this for posts that repeat on the same date every year: founder birthday, national days, international observances and the club anniversary. Each template stores a month/day, a default member and automatic instructions. On the preparation date ({settings.preparationDays} day{settings.preparationDays === 1 ? '' : 's'} before the date), the scheduler creates the yearly campaign, post, task and email automatically.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" loading={busy === 'seed'} disabled={!!busy} onClick={() => void handleSeed()}>
              <Sparkles size={14} /> Load Demo Templates
            </Button>
            <Button type="button" disabled={!!busy} onClick={() => { setDraft(blankDraft()); setError(null); setNotice(null); }}>
              <Plus size={14} /> Add Fixed-Date Post
            </Button>
          </div>
        </div>

        <div className="mt-4 rounded border border-[#cfc9bc] bg-[#f6f0e7] p-4">
          <h3 className="mb-2 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]">Demo Working Procedure</h3>
          <ol className="list-inside list-decimal space-y-1.5 text-xs leading-relaxed text-[#3a3530]">
            <li>Press <strong>Load Demo Templates</strong>. This adds your June–December 2025 poster schedule rows (World Environment Day, Eid Ul Adha, Goodluck HSC 25, Arduino posters, July Revolution, Victory Day, etc.) plus the 2026 fixed occasions (Founder birthday Feb 23, Independence Day Mar 26, Pohela Boishakh Apr 14, May Day May 1, Armed Forces Day Nov 21, Martyred Intellectual Day Dec 14, Victory Day Dec 16, ACCRC Anniversary Oct 21). Assignee names from the table are matched to the existing member directory automatically.</li>
            <li>Check the rows below. Each member row now has a default role (<strong>Graphic Designer</strong>) and can be edited, deactivated or deleted.</li>
            <li>Set the year (for example <strong>2025</strong> to reproduce the demo sheet, or <strong>{currentYear}</strong> for this year) and press <strong>Generate Year</strong>. The system creates one campaign <code>Fixed-Date Posts {year}</code>, one post per active template, and one linked task per assigned member, then sends the EmailJS assignment email.</li>
            <li>From then on you do nothing: the daily scheduler (Vercel Cron + admin dashboard backup) creates each future year automatically when the preparation date arrives. Generated posts are skipped on later runs, so there are no duplicates.</li>
            <li>Open the <strong>Campaigns</strong> tab to review the generated posts, or the <strong>Tasks</strong> tab to reassign, review or resend emails.</li>
          </ol>
          <p className="mt-2 text-[11px] text-[#6b6258]">
            Tip: templates without a default member still create the post, but no task. Assign a member to get automatic task creation and email. Deadlines use your settings: {settings.deadlineDaysBefore} day(s) before the post date at {settings.deadlineTime} (Asia/Dhaka).
          </p>
        </div>

        {error && <div className="mt-4"><Notice kind="error">{error}</Notice></div>}
        {notice && <div className="mt-4"><Notice kind="success">{notice}</Notice></div>}

        <div className="mt-4 flex flex-wrap items-end gap-3 rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3">
          <label className="block">
            <FieldLabel>Demo / Backfill Year</FieldLabel>
            <input type="number" min={2020} max={2100} value={year} onChange={(e) => setYear(Number(e.target.value))} className={`${inputClass} w-28`} />
          </label>
          <Button type="button" loading={busy === 'generate'} disabled={!!busy || templates.length === 0} onClick={() => void handleGenerateYear()}>
            <CalendarClock size={14} /> Generate {year} Now
          </Button>
          <span className="font-mono text-[11px] text-[#6b6258]">
            {templates.length} template{templates.length === 1 ? '' : 's'} · {generatedForYear.size} already generated for {year} · next automatic occurrence:{' '}
            {templates.length > 0 && nextFixedOccurrence(templates[0].month, templates[0].day)
              ? formatDate(nextFixedOccurrence(templates[0].month, templates[0].day))
              : '—'}
          </span>
        </div>
      </div>

      {sorted.length === 0 ? (
        <EmptyState title="No fixed-date templates yet." hint="Press 'Load Demo Templates' to load the June–December 2025 demo table, or add a fixed-date post manually." />
      ) : (
        <div className="overflow-x-auto rounded border border-[#cfc9bc]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#141210] font-mono text-[11px] uppercase text-white">
              <tr>
                <th className="px-3 py-2.5">Date (Every Year)</th>
                <th className="px-3 py-2.5">Post Title</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5">Responsibility</th>
                <th className="px-3 py-2.5">Default Member</th>
                <th className="px-3 py-2.5">{year} Status</th>
                <th className="px-3 py-2.5"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e3ded2] bg-[#ede7da]">
              {sorted.map((tpl) => {
                const generated = tpl.id ? generatedForYear.has(fixedDatePostId(tpl.id, year)) : false;
                const validThisYear = Boolean(occurrenceForYear(tpl.month, tpl.day, year));
                const nextDate = nextFixedOccurrence(tpl.month, tpl.day);
                return (
                  <tr key={tpl.id} className={`${tpl.active ? '' : 'opacity-60'} hover:bg-[#e6dfd1]`}>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs font-bold text-[#141210]">
                      {MONTHS[tpl.month - 1]?.slice(0, 3)} {String(tpl.day).padStart(2, '0')}
                      <span className="mt-0.5 block text-[10px] font-normal text-[#6b6258]">
                        {validThisYear ? `Next: ${nextDate ? formatDate(nextDate) : '—'}` : `Not valid in ${year}`}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-[#141210]">{tpl.title}</p>
                      {tpl.note && <p className="mt-0.5 max-w-md text-[10px] leading-snug text-[#6b6258]">{tpl.note}</p>}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[10px] uppercase tracking-wider text-[#3a3530]">
                      {FIXED_DATE_CATEGORIES.find((c) => c.value === tpl.category)?.label || tpl.category}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-[#3a3530]">{tpl.roleName}</td>
                    <td className="px-3 py-2.5 text-xs text-[#141210]">
                      {tpl.assignee?.name || <span className="text-[#8a8278]">Unassigned (post only)</span>}
                      {tpl.assignee?.email && <span className="mt-0.5 block font-mono text-[10px] text-[#6b6258]">{tpl.assignee.email}</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      {!tpl.active ? (
                        <span className="rounded border border-[#cfc9bc] bg-[#f6f0e7] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#6b6258]">Inactive</span>
                      ) : generated ? (
                        <span className="inline-flex items-center gap-1 rounded border border-[#2f7d4f]/40 bg-[#2f7d4f]/10 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#2f7d4f]"><CheckCircle2 size={11} /> Generated</span>
                      ) : (
                        <span className="rounded border border-[#cfc9bc] bg-[#f6f0e7] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#6b6258]">Not generated</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        <Button type="button" size="sm" variant="secondary" onClick={() => { setDraft(draftFromTemplate(tpl)); setError(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                          <Edit3 size={12} /> Edit
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => void handleToggle(tpl)}>{tpl.active ? 'Pause' : 'Activate'}</Button>
                        <Button type="button" size="sm" variant="danger" onClick={() => void handleDelete(tpl)}><Trash2 size={12} /></Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!draft} title={draft?.id ? 'Edit Fixed-Date Post' : 'Add Fixed-Date Post'} onClose={() => setDraft(null)} wide>
        {draft && (
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <label className="block md:col-span-2">
                <FieldLabel>Post Title</FieldLabel>
                <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="e.g. Birthday of Founder & President" className={inputClass} />
              </label>
              <label className="block">
                <FieldLabel>Month</FieldLabel>
                <select value={draft.month} onChange={(e) => setDraft({ ...draft, month: Number(e.target.value) })} className={selectClass}>
                  {MONTHS.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
                </select>
              </label>
              <label className="block">
                <FieldLabel>Day</FieldLabel>
                <input type="number" min={1} max={31} value={draft.day} onChange={(e) => setDraft({ ...draft, day: Number(e.target.value) })} className={inputClass} />
              </label>
              <label className="block">
                <FieldLabel>Category</FieldLabel>
                <select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as FixedDateCategory })} className={selectClass}>
                  {FIXED_DATE_CATEGORIES.map((cat) => <option key={cat.value} value={cat.value}>{cat.label}</option>)}
                </select>
              </label>
              <label className="block">
                <FieldLabel>Post Time (Asia/Dhaka)</FieldLabel>
                <input type="time" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} className={inputClass} />
              </label>
              <label className="block">
                <FieldLabel>Responsibility / Task Template</FieldLabel>
                <select value={draft.roleTemplate} onChange={(e) => setRole(e.target.value as RoleTemplate)} className={selectClass}>
                  {ROLE_OPTIONS.map((option) => <option key={option.template} value={option.template}>{option.roleName}</option>)}
                </select>
              </label>
              <label className="block">
                <FieldLabel>Responsibility Name</FieldLabel>
                <input value={draft.roleName} onChange={(e) => setDraft({ ...draft, roleName: e.target.value })} className={inputClass} />
              </label>
              <label className="block md:col-span-2">
                <FieldLabel>Default Member (from existing directory)</FieldLabel>
                <select value={draft.assigneeId} onChange={(e) => setDraft({ ...draft, assigneeId: e.target.value })} className={selectClass}>
                  <option value="">— No default member (post created, assign manually) —</option>
                  {members.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.email}{m.clubId ? ` · ${m.clubId}` : ''}</option>)}
                </select>
              </label>
              <label className="block md:col-span-2">
                <FieldLabel>Facebook Page Name</FieldLabel>
                <input value={draft.pageName} onChange={(e) => setDraft({ ...draft, pageName: e.target.value })} className={inputClass} />
              </label>
              <label className="block">
                <FieldLabel>Design Instructions</FieldLabel>
                <textarea value={draft.designInstructions} onChange={(e) => setDraft({ ...draft, designInstructions: e.target.value })} className={`${inputClass} min-h-[70px]`} />
              </label>
              <label className="block">
                <FieldLabel>Caption Requirements</FieldLabel>
                <textarea value={draft.captionRequirements} onChange={(e) => setDraft({ ...draft, captionRequirements: e.target.value })} className={`${inputClass} min-h-[70px]`} />
              </label>
              <label className="block md:col-span-2">
                <FieldLabel>Special Instructions</FieldLabel>
                <textarea value={draft.specialInstructions} onChange={(e) => setDraft({ ...draft, specialInstructions: e.target.value })} className={`${inputClass} min-h-[55px]`} />
              </label>
              <label className="block md:col-span-2">
                <FieldLabel>Internal Note (not shown in the post)</FieldLabel>
                <input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} className={inputClass} />
              </label>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#141210]">
              <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} className="h-4 w-4 accent-[#c94030]" />
              Active (include in automatic yearly scheduling)
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="button" loading={saving} onClick={() => void handleSave()}>Save Template</Button>
              <Button type="button" variant="secondary" onClick={() => setDraft(null)}><X size={14} /> Cancel</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
