/**
 * Shared, dependency-free task-management logic used by both the browser and
 * the Vercel server routes. Keep Firebase/Node imports out of this file.
 */

export type TaskStatus =
  | 'pending'
  | 'in_progress'
  | 'submitted'
  | 'under_review'
  | 'revision_requested'
  | 'approved'
  | 'completed'
  | 'cancelled';

export const TASK_STATUSES: { value: TaskStatus; label: string; color: string }[] = [
  { value: 'pending', label: 'Pending', color: '#6b6258' },
  { value: 'in_progress', label: 'In Progress', color: '#b26a00' },
  { value: 'submitted', label: 'Submitted', color: '#1d5fa8' },
  { value: 'under_review', label: 'Under Review', color: '#6b3fa0' },
  { value: 'revision_requested', label: 'Revision Requested', color: '#c72c2c' },
  { value: 'approved', label: 'Approved', color: '#2f7d4f' },
  { value: 'completed', label: 'Completed', color: '#2f7d4f' },
  { value: 'cancelled', label: 'Cancelled', color: '#8a8278' },
];

export const statusLabel = (status: string) =>
  TASK_STATUSES.find((item) => item.value === status)?.label || status;

export type RoleTemplate = 'design' | 'caption' | 'publish' | 'review' | 'custom';

export interface RoleDefinition {
  id: string;
  name: string;
  template: RoleTemplate;
  instructions?: string;
}

export interface CommitteeMemberRef {
  memberId: string;
  uid?: string;
  name: string;
  email: string;
  clubId?: string;
  classSection?: string;
}

export interface CommitteeRoleAssignment extends RoleDefinition {
  members: CommitteeMemberRef[];
}

/** Default responsibilities every new committee starts with. */
export const DEFAULT_COMMITTEE_ROLES: RoleDefinition[] = [
  { id: 'design', name: 'Graphic Designer', template: 'design' },
  { id: 'caption', name: 'Caption Writer', template: 'caption' },
  { id: 'publish', name: 'Facebook Page Manager', template: 'publish' },
  { id: 'review', name: 'Content Reviewer', template: 'review' },
];

export const DEFAULT_TASK_SETTINGS = {
  preparationDays: 2,
  deadlineDaysBefore: 1,
  deadlineTime: '18:00',
  autoSchedule: true,
  sendReminders: true,
  reminderHoursBefore: 24,
  adminEmail: '',
  customRoles: [] as RoleDefinition[],
  allowedExtensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'docx', 'xlsx', 'txt'],
  timezone: 'Asia/Dhaka',
};

export interface TaskSettings {
  preparationDays: number;
  deadlineDaysBefore: number;
  deadlineTime: string;
  autoSchedule: boolean;
  sendReminders: boolean;
  reminderHoursBefore: number;
  adminEmail: string;
  customRoles: RoleDefinition[];
  allowedExtensions: string[];
  timezone: string;
  updatedAt?: unknown;
  lastRunAt?: Date;
  lastRunSummary?: Record<string, unknown>;
}

export const TASK_APP_NAME = 'SKRC TASK MANAGEMENT SYSTEM';

/**
 * Shared read-only viewer account created in Firebase Authentication
 * (task@accrcbd.com). It can open the member task list and Team Workspace and
 * preview shared files, but it cannot submit, edit or review work. Keep this
 * email in sync with firestore.rules and storage.rules.
 */
export const TASK_SHARED_VIEWER_EMAIL = 'task@accrcbd.com';

export function isSharedTaskViewer(email?: string | null): boolean {
  return String(email || '').trim().toLowerCase() === TASK_SHARED_VIEWER_EMAIL;
}

/** Parse YYYY-MM-DD and optional HH:mm as Asia/Dhaka time (UTC+6, no DST). */
export function dhakaToDate(dateStr: string, timeStr?: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  if (!match) return null;
  let hh = 0;
  let mm = 0;
  const time = /^(\d{1,2}):(\d{2})/.exec((timeStr || '').trim());
  if (time) {
    hh = Number(time[1]);
    mm = Number(time[2]);
    if (hh > 23 || mm > 59) return null;
  }
  const iso = `${match[1]}-${match[2]}-${match[3]}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+06:00`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** YYYY-MM-DD in Dhaka time, for <input type="date">. */
export function toDateInput(value: Date | string | number | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function toTimeInput(value: Date | string | number | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return `${get('hour')}:${get('minute')}`;
}

export function formatDate(value: Date | string | number | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatDateTime(value: Date | string | number | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function daysBefore(date: Date, days: number): Date {
  return new Date(date.getTime() - days * 24 * 60 * 60 * 1000);
}

export function sanitizeId(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'item';
}

/** Deterministic task ID — duplicate creation for the same post/role/member is impossible. */
export function taskIdFor(postId: string, roleId: string, memberId: string): string {
  return `t_${sanitizeId(postId).slice(0, 30)}_${sanitizeId(roleId).slice(0, 24)}_${sanitizeId(memberId).slice(0, 28)}`;
}

export function roleTitlePrefix(template: RoleTemplate, roleName: string): string {
  switch (template) {
    case 'design':
      return 'Graphic Design';
    case 'caption':
      return 'Caption Writing';
    case 'publish':
      return 'Facebook Page Management';
    case 'review':
      return 'Content Review';
    default:
      return roleName || 'Custom Task';
  }
}

export function baseInstructions(template: RoleTemplate, roleName: string, custom?: string): string {
  switch (template) {
    case 'design':
      return 'Create the required Facebook graphic according to the campaign schedule and design instructions. Upload the completed design to the SKRC Task Management Dashboard.';
    case 'caption':
      return 'Prepare the Facebook caption according to the campaign details and submit the final caption through the SKRC Task Management Dashboard.';
    case 'publish':
      return 'Review the approved design and caption, prepare the Facebook post, publish the content on the scheduled date, and submit the published post URL or publication confirmation.';
    case 'review':
      return 'Review the content for accuracy, branding and quality before publication. Record your review notes and approval through the SKRC Task Management Dashboard.';
    default:
      return custom?.trim() || `Complete the "${roleName || 'Custom'}" responsibility for this post and submit your work through the SKRC Task Management Dashboard.`;
  }
}

export interface PostScheduleFields {
  title: string;
  description?: string;
  pageName?: string;
  category?: string;
  designInstructions?: string;
  captionRequirements?: string;
  specialInstructions?: string;
  publicationDate?: string;
  publicationTime?: string;
}

/** Combines extracted schedule details with the role's automatic instructions. */
export function buildTaskInstructions(
  template: RoleTemplate,
  roleName: string,
  post: PostScheduleFields,
  customInstructions?: string,
  campaignName?: string,
): string {
  const lines: string[] = [baseInstructions(template, roleName, customInstructions)];
  const details: string[] = [];
  if (campaignName) details.push(`Campaign: ${campaignName}`);
  if (post.title) details.push(`Post: ${post.title}`);
  if (post.pageName) details.push(`Facebook Page: ${post.pageName}`);
  if (post.publicationDate) details.push(`Publication: ${post.publicationDate}${post.publicationTime ? ` ${post.publicationTime}` : ''}`);
  if (post.category) details.push(`Content category: ${post.category}`);
  if (post.description) details.push(`Post description: ${post.description}`);
  if (post.designInstructions) details.push(`Design instructions: ${post.designInstructions}`);
  if (post.captionRequirements) details.push(`Caption requirements: ${post.captionRequirements}`);
  if (post.specialInstructions) details.push(`Special instructions: ${post.specialInstructions}`);
  if (details.length) lines.push('', details.join('\n'));
  return lines.join('\n');
}

export function taskDeadline(publication: Date, settings: Pick<TaskSettings, 'deadlineDaysBefore' | 'deadlineTime'>, template: RoleTemplate): Date {
  if (template === 'publish') {
    const dateStr = toDateInput(publication);
    const evening = dhakaToDate(dateStr, settings.deadlineTime || '18:00');
    if (evening && evening.getTime() >= publication.getTime()) return evening;
    return new Date(publication.getTime() + 24 * 60 * 60 * 1000);
  }
  const base = daysBefore(publication, Math.max(0, Number(settings.deadlineDaysBefore) || 0));
  const dateStr = toDateInput(base);
  return dhakaToDate(dateStr, settings.deadlineTime || '18:00') || base;
}

export function escapeTaskHtml(value: string): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

export interface EmailContent {
  subject: string;
  html: string;
}

function emailShell(heading: string, intro: string, rows: [string, string][], footer: string, link?: { href: string; label: string }) {
  const rowHtml = rows
    .filter(([, value]) => Boolean(value))
    .map(
      ([label, value]) =>
        `<tr><td style="padding:7px 0;color:#5b6b67;font-size:13px;width:150px;vertical-align:top;border-top:1px solid #ece8e0">${escapeTaskHtml(label)}</td><td style="padding:7px 0;color:#141210;font-size:14px;border-top:1px solid #ece8e0;white-space:pre-wrap">${escapeTaskHtml(value)}</td></tr>`,
    )
    .join('');
  const linkHtml = link
    ? `<p style="margin:24px 0 0"><a href="${escapeTaskHtml(link.href)}" style="display:inline-block;background:#c94030;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:8px;font-size:14px">${escapeTaskHtml(link.label)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f6f0e7;font-family:Segoe UI,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f0e7;padding:28px 14px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #cfc9bc;border-radius:14px;overflow:hidden">
<tr><td style="background:#141210;padding:22px 28px"><p style="margin:0;color:#c94030;font:700 11px/1 monospace;letter-spacing:2px">SKRC TASK MANAGEMENT</p><h1 style="margin:10px 0 0;color:#ffffff;font-size:22px;line-height:1.25">${escapeTaskHtml(heading)}</h1></td></tr>
<tr><td style="padding:26px 28px"><p style="margin:0 0 18px;color:#3a3530;font-size:14px;line-height:1.6">${escapeTaskHtml(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowHtml}</table>${linkHtml}
<p style="margin:22px 0 0;color:#6b6258;font-size:13px;line-height:1.6">${escapeTaskHtml(footer)}</p></td></tr>
<tr><td style="background:#ede7da;padding:16px 28px;color:#6b6258;font-size:12px">SKRC Task Management Team</td></tr>
</table></td></tr></table></body></html>`;
}

export interface TaskEmailData {
  taskId: string;
  title: string;
  campaignName: string;
  roleName: string;
  facebookPage: string;
  publicationDate: string;
  deadline: string;
  instructions: string;
  memberName: string;
  feedback?: string;
}

export function taskLink(origin: string, taskId: string): string {
  const base = (origin || '').replace(/\/+$/, '');
  return `${base}/member/tasks/?task=${encodeURIComponent(taskId)}`;
}

/** Exact assignment email template requested for new SKRC tasks. */
export function taskAssignedEmail(data: TaskEmailData, origin: string): EmailContent {
  const html = emailShell(
    'New SKRC Task Assigned',
    `Hello ${data.memberName},`,
    [
      ['Campaign', data.campaignName],
      ['Task', data.title],
      ['Responsibility', data.roleName],
      ['Facebook Page', data.facebookPage],
      ['Publication Date', data.publicationDate],
      ['Deadline', data.deadline],
      ['Instructions', data.instructions],
    ],
    'You have been assigned a new SKRC task. Please log in to your SKRC Task Management Dashboard to view and complete your task.',
    { href: taskLink(origin, data.taskId), label: 'Open My Task' },
  );
  return { subject: 'New SKRC Task Assigned', html };
}

export function taskReassignedEmail(data: TaskEmailData, origin: string): EmailContent {
  return {
    subject: 'SKRC Task Reassigned to You',
    html: emailShell(
      'SKRC Task Reassigned to You',
      `Hello ${data.memberName},`,
      [
        ['Campaign', data.campaignName],
        ['Task', data.title],
        ['Responsibility', data.roleName],
        ['Facebook Page', data.facebookPage],
        ['Publication Date', data.publicationDate],
        ['Deadline', data.deadline],
        ['Instructions', data.instructions],
      ],
      'You have been assigned this SKRC task. Please log in to your SKRC Task Management Dashboard to view and complete it.',
      { href: taskLink(origin, data.taskId), label: 'Open My Task' },
    ),
  };
}

export function taskRevisionEmail(data: TaskEmailData, origin: string): EmailContent {
  return {
    subject: 'SKRC Task Revision Requested',
    html: emailShell(
      'Revision Requested',
      `Hello ${data.memberName},`,
      [
        ['Campaign', data.campaignName],
        ['Task', data.title],
        ['Responsibility', data.roleName],
        ['Feedback', data.feedback || 'Please review your submission and submit an updated version.'],
        ['Deadline', data.deadline],
      ],
      'Please log in to your SKRC Task Management Dashboard, review the feedback and resubmit your work.',
      { href: taskLink(origin, data.taskId), label: 'Open My Task' },
    ),
  };
}

export function taskApprovedEmail(data: TaskEmailData, origin: string): EmailContent {
  return {
    subject: 'SKRC Task Approved',
    html: emailShell(
      'Task Approved',
      `Hello ${data.memberName},`,
      [
        ['Campaign', data.campaignName],
        ['Task', data.title],
        ['Responsibility', data.roleName],
        ['Feedback', data.feedback || 'Your submission has been approved.'],
      ],
      'Your work has been approved. Thank you for completing this SKRC task.',
      { href: taskLink(origin, data.taskId), label: 'View Task' },
    ),
  };
}

export function taskReminderEmail(data: TaskEmailData, origin: string): EmailContent {
  return {
    subject: 'SKRC Task Deadline Reminder',
    html: emailShell(
      'Deadline Reminder',
      `Hello ${data.memberName},`,
      [
        ['Campaign', data.campaignName],
        ['Task', data.title],
        ['Responsibility', data.roleName],
        ['Publication Date', data.publicationDate],
        ['Deadline', data.deadline],
      ],
      'This SKRC task is due soon. Please log in to your SKRC Task Management Dashboard and submit your work.',
      { href: taskLink(origin, data.taskId), label: 'Open My Task' },
    ),
  };
}

export function taskCompletedEmail(data: TaskEmailData, origin: string): EmailContent {
  return {
    subject: 'SKRC Task Completed',
    html: emailShell(
      'Task Completed',
      `Hello ${data.memberName},`,
      [
        ['Campaign', data.campaignName],
        ['Task', data.title],
        ['Responsibility', data.roleName],
      ],
      'This SKRC task is now completed.',
      { href: taskLink(origin, data.taskId), label: 'View Task' },
    ),
  };
}

export type EmailKind = 'assigned' | 'reassigned' | 'revision' | 'approved' | 'reminder' | 'completed' | 'cancelled';

export function taskEmailFor(kind: EmailKind, data: TaskEmailData, origin: string): EmailContent {
  switch (kind) {
    case 'reassigned':
      return taskReassignedEmail(data, origin);
    case 'revision':
      return taskRevisionEmail(data, origin);
    case 'approved':
      return taskApprovedEmail(data, origin);
    case 'reminder':
      return taskReminderEmail(data, origin);
    case 'completed':
      return taskCompletedEmail(data, origin);
    default:
      return taskAssignedEmail(data, origin);
  }
}

export interface GeneratedPostInfo {
  campaignId: string;
  campaignName: string;
  title: string;
  description?: string;
  pageName?: string;
  category?: string;
  publicationDate: Date;
  publicationTime?: string;
  publicationDateText?: string;
  designInstructions?: string;
  captionRequirements?: string;
  specialInstructions?: string;
}

export interface GeneratedRole extends RoleDefinition {
  members: CommitteeMemberRef[];
}

export interface TaskRecord {
  id?: string;
  taskId: string;
  title: string;
  campaignId: string;
  campaignName: string;
  postId: string;
  postTitle: string;
  facebookPage: string;
  publicationDate: Date;
  publicationTime?: string;
  assignedMemberUid: string;
  assignedMemberId: string;
  assignedMemberName: string;
  assignedMemberEmail: string;
  assignedRole: string;
  roleId: string;
  template: RoleTemplate;
  instructions: string;
  deadline: Date;
  status: TaskStatus;
  feedback?: string;
  createdAt: Date;
  updatedAt: Date;
  createdBy?: string;
  manual?: boolean;
  emailStatus?: string;
  emailProblem?: string;
  emailSentAt?: Date | null;
  reminderSentAt?: Date | null;
  startedAt?: Date | null;
  lastSubmittedAt?: Date | null;
  submissionCount?: number;
}

/** Builds the Firestore task payload for one post / role / member. */
export function buildGeneratedTask(params: {
  postId: string;
  post: GeneratedPostInfo;
  role: GeneratedRole;
  member: CommitteeMemberRef;
  settings: Pick<TaskSettings, 'deadlineDaysBefore' | 'deadlineTime'>;
  now?: Date;
  createdBy?: string;
}): Record<string, unknown> {
  const { postId, post, role, member, settings } = params;
  const now = params.now || new Date();
  const instructions = buildTaskInstructions(
    role.template,
    role.name,
    {
      title: post.title,
      description: post.description,
      pageName: post.pageName,
      category: post.category,
      designInstructions: post.designInstructions,
      captionRequirements: post.captionRequirements,
      specialInstructions: post.specialInstructions,
      publicationDate: post.publicationDateText || toDateInput(post.publicationDate),
      publicationTime: post.publicationTime,
    },
    role.instructions,
    post.campaignName,
  );
  return {
    taskId: taskIdFor(postId, role.id, member.memberId),
    title: `${roleTitlePrefix(role.template, role.name)} — ${post.title || 'Untitled Post'}`,
    campaignId: post.campaignId,
    campaignName: post.campaignName,
    postId,
    postTitle: post.title || '',
    facebookPage: post.pageName || '',
    publicationDate: post.publicationDate,
    publicationTime: post.publicationTime || '',
    assignedMemberUid: member.uid || '',
    assignedMemberId: member.memberId,
    assignedMemberName: member.name,
    assignedMemberEmail: member.email,
    assignedRole: role.name,
    roleId: role.id,
    template: role.template,
    instructions,
    deadline: taskDeadline(post.publicationDate, settings, role.template),
    status: 'pending' as TaskStatus,
    feedback: '',
    createdAt: now,
    updatedAt: now,
    createdBy: params.createdBy || '',
    manual: false,
    emailStatus: 'pending_dispatch',
    emailProblem: '',
    emailSentAt: null,
    reminderSentAt: null,
    startedAt: null,
    lastSubmittedAt: null,
    submissionCount: 0,
  };
}

export function taskEmailData(task: Partial<TaskRecord>): TaskEmailData {
  return {
    taskId: String(task.taskId || task.id || ''),
    title: String(task.title || ''),
    campaignName: String(task.campaignName || ''),
    roleName: String(task.assignedRole || ''),
    facebookPage: String(task.facebookPage || '—'),
    publicationDate: task.publicationDate ? `${formatDate(task.publicationDate as Date)}${task.publicationTime ? ` ${task.publicationTime}` : ''}` : '—',
    deadline: formatDateTime(task.deadline as Date),
    instructions: String(task.instructions || ''),
    memberName: String(task.assignedMemberName || 'Member'),
    feedback: typeof task.feedback === 'string' ? task.feedback : undefined,
  };
}

/* ─── Recurring fixed-date posts (birthdays, national days, anniversaries) ─── */

export const FIXED_DATE_CATEGORIES = [
  { value: 'birthday', label: 'Birthday' },
  { value: 'national', label: 'National Day' },
  { value: 'club_anniversary', label: 'Club Anniversary / Event' },
  { value: 'observance', label: 'International Observance' },
  { value: 'tech', label: 'Tech / History' },
  { value: 'other', label: 'Other' },
] as const;

export type FixedDateCategory = (typeof FIXED_DATE_CATEGORIES)[number]['value'];

export interface FixedDateAssignee {
  memberId: string;
  uid?: string;
  name: string;
  email: string;
}

export interface FixedDateTemplate {
  id?: string;
  title: string;
  month: number;
  day: number;
  category: FixedDateCategory;
  roleId: string;
  roleName: string;
  template: RoleTemplate;
  instructions?: string;
  designInstructions?: string;
  captionRequirements?: string;
  specialInstructions?: string;
  time?: string;
  pageName?: string;
  assignee?: FixedDateAssignee | null;
  active: boolean;
  note?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

export const FIXED_DATE_DEFAULT_ROLE = {
  id: 'design',
  name: 'Graphic Designer',
  template: 'design' as RoleTemplate,
};

export function fixedDateCampaignId(year: number): string {
  return `fixed_campaign_${year}`;
}

export function fixedDatePostId(templateId: string, year: number): string {
  return `fixed_post_${sanitizeId(templateId).slice(0, 40)}_${year}`;
}

/** A valid date for this month/day in `year`, or null (e.g. Feb 29 in a non-leap year). */
export function occurrenceForYear(month: number, day: number, year: number): Date | null {
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const date = dhakaToDate(dateStr, '10:00');
  if (!date) return null;
  return toDateInput(date) === dateStr ? date : null;
}

/** Next occurrence on or after `from` (Dhaka time). */
export function nextFixedOccurrence(month: number, day: number, from: Date = new Date()): Date | null {
  const startOfToday = dhakaToDate(toDateInput(from), '00:00');
  if (!startOfToday) return null;
  const year = Number(toDateInput(from).slice(0, 4));
  for (let offset = 0; offset < 8; offset += 1) {
    const candidate = occurrenceForYear(month, day, year + offset);
    if (candidate && candidate.getTime() >= startOfToday.getTime()) return candidate;
  }
  return null;
}

/** Builds the automatic task instructions for a fixed-date post. */
export function fixedDateInstructions(tpl: FixedDateTemplate, publicationDate: Date): string {
  const lines = [baseInstructions(tpl.template, tpl.roleName, tpl.instructions)];
  const details: string[] = [];
  details.push(`Post: ${tpl.title}`);
  details.push(`Occasion: ${FIXED_DATE_CATEGORIES.find((c) => c.value === tpl.category)?.label || tpl.category}`);
  details.push(`Publication: ${toDateInput(publicationDate)} ${tpl.time || '10:00'}`);
  if (tpl.pageName) details.push(`Facebook Page: ${tpl.pageName}`);
  if (tpl.designInstructions) details.push(`Design instructions: ${tpl.designInstructions}`);
  if (tpl.captionRequirements) details.push(`Caption requirements: ${tpl.captionRequirements}`);
  if (tpl.specialInstructions) details.push(`Special instructions: ${tpl.specialInstructions}`);
  lines.push('', details.join('\n'));
  return lines.join('\n');
}

export function isOverdue(task: { status: string; deadline?: unknown }): boolean {
  if (!task.deadline) return false;
  if (['approved', 'completed', 'cancelled'].includes(task.status)) return false;
  const deadline = task.deadline instanceof Date ? task.deadline : new Date(task.deadline as string);
  return deadline.getTime() < Date.now();
}
