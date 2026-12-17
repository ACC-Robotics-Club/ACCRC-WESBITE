/**
 * Browser-side data layer for the SKRC Task Management System.
 * Reuses the existing Firebase web app (Firestore, Storage, Auth) and the
 * existing EmailJS sender in src/lib/clubEmail.ts.
 */
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  Timestamp,
  type Unsubscribe,
  onSnapshot,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db } from './firebase';
import { storage } from './firebaseStorage';
import { sendClubEmail } from './clubEmail';
import {
  DEFAULT_TASK_SETTINGS,
  FIXED_DATE_DEFAULT_ROLE,
  buildGeneratedTask,
  daysBefore,
  dhakaToDate,
  fixedDateCampaignId,
  fixedDatePostId,
  occurrenceForYear,
  taskEmailData,
  taskEmailFor,
  taskIdFor,
  sanitizeId,
  toDateInput,
  type CommitteeMemberRef,
  type CommitteeRoleAssignment,
  type EmailKind,
  type FixedDateAssignee,
  type FixedDateCategory,
  type FixedDateTemplate,
  type GeneratedRole,
  type TaskRecord,
  type TaskSettings,
  type TaskStatus,
} from './taskCore';

export type { TaskRecord, TaskSettings, CommitteeMemberRef, CommitteeRoleAssignment, TaskStatus, FixedDateTemplate };
export type { FixedDateCategory, FixedDateAssignee };

export interface MemberRecord {
  id: string;
  uid?: string;
  name: string;
  email: string;
  clubId: string;
  classSection: string;
  collegeId: string;
  whatsapp: string;
  status: 'accepted' | 'pending' | 'other';
  hasLogin?: boolean;
}

export interface Committee {
  id: string;
  name: string;
  description: string;
  active: boolean;
  roles: CommitteeRoleAssignment[];
  createdAt?: Date;
  updatedAt?: Date;
}

export interface Campaign {
  id: string;
  name: string;
  description: string;
  committeeId: string;
  committeeName: string;
  status: 'active' | 'archived';
  sourceFileName?: string;
  postCount?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface FacebookPost {
  id: string;
  campaignId: string;
  campaignName: string;
  title: string;
  description: string;
  pageName: string;
  category: string;
  publicationDate: Date;
  publicationTime: string;
  publicationDateText: string;
  designInstructions: string;
  captionRequirements: string;
  specialInstructions: string;
  notes: string;
  ambiguous: string[];
  committeeId: string;
  committeeSnapshot: CommitteeRoleAssignment[];
  status: 'scheduled' | 'tasks_created' | 'published' | 'cancelled';
  tasksCreated: boolean;
  scheduleAt?: Date;
  deadlineOverride?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface Task extends TaskRecord {
  id: string;
}

export interface Submission {
  id: string;
  taskId: string;
  campaignId: string;
  postId: string;
  memberUid: string;
  memberId: string;
  memberName: string;
  submissionType: 'file' | 'drive' | 'caption' | 'mixed';
  fileName: string;
  fileUrl: string;
  storagePath: string;
  driveUrl: string;
  captionText: string;
  comments: string;
  version: number;
  createdAt?: Date;
}

export interface TaskActivity {
  id: string;
  taskId: string;
  campaignId: string;
  postId: string;
  action: string;
  actorUid: string;
  actorName: string;
  details: string;
  createdAt?: Date;
}

export interface NotificationLog {
  id: string;
  taskId: string;
  recipientUid: string;
  recipientEmail: string;
  recipientName: string;
  type: string;
  subject: string;
  status: string;
  problem: string;
  createdAt?: Date;
  sentAt?: Date | null;
}

/* ─── Helpers ─── */

function dateOf(value: unknown): Date | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return value;
  if (value instanceof Timestamp) return value.toDate();
  if (typeof value === 'object' && value && 'seconds' in (value as { seconds?: number })) {
    return new Date(Number((value as { seconds: number }).seconds) * 1000);
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  return undefined;
}

const sortNewest = <T extends { createdAt?: Date }>(items: T[]) =>
  items.sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));

/* ─── Member directory (from existing registrations) ─── */

export async function getMemberDirectory(): Promise<MemberRecord[]> {
  const [registrationsSnap, accountsSnap] = await Promise.all([
    getDocs(collection(db, 'registrations')),
    getDocs(collection(db, 'taskAccounts')).catch(() => null),
  ]);
  const accounts = new Map<string, { uid: string; name?: string; clubId?: string; email?: string }>();
  accountsSnap?.docs.forEach((d) => {
    const data = d.data();
    if (data.email) accounts.set(String(data.email).toLowerCase(), { uid: d.id, ...data });
  });

  const byEmail = new Map<string, MemberRecord>();
  registrationsSnap.docs.forEach((d) => {
    const data = d.data();
    if (data.type !== 'membership') return;
    if (data.status === 'rejected') return;
    const email = String(data.email || '').trim().toLowerCase();
    if (!email) return;
    const account = accounts.get(email);
    const record: MemberRecord = {
      id: d.id,
      uid: account?.uid || (typeof data.uid === 'string' ? data.uid : undefined),
      name: String(data.name || account?.name || 'Unnamed member'),
      email,
      clubId: String(data.clubId || account?.clubId || ''),
      classSection: String(data.classSection || ''),
      collegeId: String(data.collegeId || data.rollNumber || ''),
      whatsapp: String(data.whatsapp || ''),
      status: data.status === 'accepted' ? 'accepted' : data.status === 'pending' ? 'pending' : 'other',
      hasLogin: Boolean(account),
    };
    const existing = byEmail.get(email);
    if (!existing || (!existing.clubId && record.clubId)) byEmail.set(email, record);
  });
  return Array.from(byEmail.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export async function getTaskAccounts(): Promise<Array<{ uid: string; email: string; name: string; memberId: string; clubId: string }>> {
  const snap = await getDocs(collection(db, 'taskAccounts'));
  return snap.docs.map((d) => ({
    uid: d.id,
    email: String(d.data().email || ''),
    name: String(d.data().name || ''),
    memberId: String(d.data().memberId || ''),
    clubId: String(d.data().clubId || ''),
  }));
}

/* ─── Trusted browsers for College ID sign-in ─── */

export interface TaskDevice {
  id: string;
  uid: string;
  memberId: string;
  name: string;
  email: string;
  deviceLabel: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt?: Date;
  lastUsedAt?: Date;
}

const toDateOrUndefined = (value: unknown): Date | undefined => {
  if (!value) return undefined;
  if (value instanceof Date) return value;
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate();
  }
  return undefined;
};

export async function getTaskDevices(): Promise<TaskDevice[]> {
  const snap = await getDocs(collection(db, 'taskDevices'));
  const order: Record<TaskDevice['status'], number> = { pending: 0, approved: 1, rejected: 2 };
  return snap.docs
    .map((d) => {
      const data = d.data();
      return {
        id: d.id,
        uid: String(data.uid || ''),
        memberId: String(data.memberId || ''),
        name: String(data.name || 'Unknown member'),
        email: String(data.email || ''),
        deviceLabel: String(data.deviceLabel || 'Unknown browser'),
        status: data.status === 'approved' ? 'approved' : data.status === 'rejected' ? 'rejected' : 'pending',
        requestedAt: toDateOrUndefined(data.requestedAt),
        lastUsedAt: toDateOrUndefined(data.lastUsedAt),
      } as TaskDevice;
    })
    .sort((a, b) => order[a.status] - order[b.status] || (b.requestedAt?.getTime() || 0) - (a.requestedAt?.getTime() || 0));
}

export async function setTaskDeviceStatus(deviceId: string, status: TaskDevice['status']): Promise<void> {
  await updateDoc(doc(db, 'taskDevices', deviceId), { status, updatedAt: new Date() });
}

export async function deleteTaskDevice(deviceId: string): Promise<void> {
  await deleteDoc(doc(db, 'taskDevices', deviceId));
}

/* ─── Settings ─── */

export async function getTaskSettings(): Promise<TaskSettings> {
  const snap = await getDoc(doc(db, 'taskSettings', 'global'));
  const raw = (snap.exists() ? snap.data() : {}) as Partial<TaskSettings>;
  return {
    ...DEFAULT_TASK_SETTINGS,
    ...raw,
    preparationDays: Number(raw.preparationDays ?? DEFAULT_TASK_SETTINGS.preparationDays),
    deadlineDaysBefore: Number(raw.deadlineDaysBefore ?? DEFAULT_TASK_SETTINGS.deadlineDaysBefore),
    reminderHoursBefore: Number(raw.reminderHoursBefore ?? DEFAULT_TASK_SETTINGS.reminderHoursBefore),
    customRoles: Array.isArray(raw.customRoles) ? raw.customRoles : [],
    allowedExtensions: Array.isArray(raw.allowedExtensions) ? raw.allowedExtensions : DEFAULT_TASK_SETTINGS.allowedExtensions,
    autoSchedule: raw.autoSchedule !== false,
    sendReminders: raw.sendReminders !== false,
    updatedAt: dateOf(raw.updatedAt),
    lastRunAt: dateOf(raw.lastRunAt),
    lastRunSummary: raw.lastRunSummary,
  };
}

export async function saveTaskSettings(patch: Partial<TaskSettings>): Promise<void> {
  await setDoc(doc(db, 'taskSettings', 'global'), { ...patch, updatedAt: new Date() }, { merge: true });
}

/* ─── Committees ─── */

function parseCommittee(id: string, data: Record<string, unknown>): Committee {
  return {
    id,
    name: String(data.name || ''),
    description: String(data.description || ''),
    active: data.active !== false,
    roles: Array.isArray(data.roles) ? (data.roles as CommitteeRoleAssignment[]) : [],
    createdAt: dateOf(data.createdAt),
    updatedAt: dateOf(data.updatedAt),
  };
}

export async function getCommittees(): Promise<Committee[]> {
  const snap = await getDocs(collection(db, 'committees'));
  return snap.docs
    .map((d) => parseCommittee(d.id, d.data()))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}

export async function saveCommittee(input: { id?: string; name: string; description: string; active: boolean; roles: CommitteeRoleAssignment[] }): Promise<string> {
  const committeeRef = input.id ? doc(db, 'committees', input.id) : doc(collection(db, 'committees'));
  const id = committeeRef.id;
  const now = new Date();

  const existingAssignments = await getDocs(query(collection(db, 'committeeAssignments'), where('committeeId', '==', id)));
  const batch = writeBatch(db);
  existingAssignments.forEach((d) => batch.delete(d.ref));
  for (const role of input.roles) {
    for (const member of role.members) {
      const assignmentId = `${id}_${sanitizeId(role.id)}_${sanitizeId(member.memberId)}`.slice(0, 200);
      batch.set(doc(db, 'committeeAssignments', assignmentId), {
        committeeId: id,
        roleId: role.id,
        roleName: role.name,
        template: role.template,
        memberId: member.memberId,
        uid: member.uid || '',
        name: member.name,
        email: member.email,
        updatedAt: now,
      });
    }
  }
  batch.set(
    committeeRef,
    {
      name: input.name.trim(),
      nameLower: input.name.trim().toLowerCase(),
      description: input.description.trim(),
      active: input.active !== false,
      roles: input.roles.map((role) => ({
        id: role.id,
        name: role.name,
        template: role.template,
        instructions: role.instructions || '',
        members: role.members.map((m) => ({
          memberId: m.memberId,
          uid: m.uid || '',
          name: m.name,
          email: m.email,
          clubId: m.clubId || '',
          classSection: m.classSection || '',
        })),
      })),
      ...(input.id ? {} : { createdAt: now }),
      updatedAt: now,
    },
    { merge: true },
  );
  await batch.commit();
  return id;
}

export async function setCommitteeActive(id: string, active: boolean): Promise<void> {
  await updateDoc(doc(db, 'committees', id), { active, updatedAt: new Date() });
}

export async function deleteCommittee(id: string): Promise<void> {
  const assignments = await getDocs(query(collection(db, 'committeeAssignments'), where('committeeId', '==', id)));
  const batch = writeBatch(db);
  assignments.forEach((d) => batch.delete(d.ref));
  batch.delete(doc(db, 'committees', id));
  await batch.commit();
}

/* ─── Campaigns & posts ─── */

export function parseCampaign(id: string, data: Record<string, unknown>): Campaign {
  return {
    id,
    name: String(data.name || ''),
    description: String(data.description || ''),
    committeeId: String(data.committeeId || ''),
    committeeName: String(data.committeeName || ''),
    status: data.status === 'archived' ? 'archived' : 'active',
    sourceFileName: data.sourceFileName ? String(data.sourceFileName) : undefined,
    postCount: Number(data.postCount || 0),
    createdAt: dateOf(data.createdAt),
    updatedAt: dateOf(data.updatedAt),
  };
}

export function parsePost(id: string, data: Record<string, unknown>): FacebookPost {
  return {
    id,
    campaignId: String(data.campaignId || ''),
    campaignName: String(data.campaignName || ''),
    title: String(data.title || ''),
    description: String(data.description || ''),
    pageName: String(data.pageName || ''),
    category: String(data.category || ''),
    publicationDate: dateOf(data.publicationDate) || new Date(0),
    publicationTime: String(data.publicationTime || ''),
    publicationDateText: String(data.publicationDateText || ''),
    designInstructions: String(data.designInstructions || ''),
    captionRequirements: String(data.captionRequirements || ''),
    specialInstructions: String(data.specialInstructions || ''),
    notes: String(data.notes || ''),
    ambiguous: Array.isArray(data.ambiguous) ? data.ambiguous.map(String) : [],
    committeeId: String(data.committeeId || ''),
    committeeSnapshot: Array.isArray(data.committeeSnapshot) ? (data.committeeSnapshot as CommitteeRoleAssignment[]) : [],
    status: (['scheduled', 'tasks_created', 'published', 'cancelled'].includes(String(data.status)) ? data.status : 'scheduled') as FacebookPost['status'],
    tasksCreated: data.tasksCreated === true,
    scheduleAt: dateOf(data.scheduleAt),
    deadlineOverride: dateOf(data.deadlineOverride),
    createdAt: dateOf(data.createdAt),
    updatedAt: dateOf(data.updatedAt),
  };
}

export async function getCampaigns(): Promise<Campaign[]> {
  const snap = await getDocs(collection(db, 'campaigns'));
  return sortNewest(snap.docs.map((d) => parseCampaign(d.id, d.data())));
}

export async function getPosts(): Promise<FacebookPost[]> {
  const snap = await getDocs(collection(db, 'facebookPosts'));
  return snap.docs
    .map((d) => parsePost(d.id, d.data()))
    .sort((a, b) => a.publicationDate.getTime() - b.publicationDate.getTime());
}

export async function getPost(id: string): Promise<FacebookPost | null> {
  const snap = await getDoc(doc(db, 'facebookPosts', id));
  if (!snap.exists()) return null;
  return parsePost(snap.id, snap.data());
}

export async function getTasks(): Promise<Task[]> {
  const snap = await getDocs(collection(db, 'tasks'));
  return sortNewest(snap.docs.map((d) => ({ ...(d.data() as TaskRecord), id: d.id })));
}

export function subscribeToTasks(callback: (tasks: Task[]) => void, onError?: (error: Error) => void): Unsubscribe {
  return onSnapshot(
    collection(db, 'tasks'),
    (snap) => callback(sortNewest(snap.docs.map((d) => ({ ...(d.data() as TaskRecord), id: d.id })))),
    onError,
  );
}

export async function getSubmissions(): Promise<Submission[]> {
  const snap = await getDocs(collection(db, 'taskSubmissions'));
  return sortNewest(
    snap.docs.map((d) => ({
      ...(d.data() as Omit<Submission, 'id'>),
      id: d.id,
      createdAt: dateOf(d.data().createdAt),
    })),
  );
}

export async function getTaskActivities(): Promise<TaskActivity[]> {
  const snap = await getDocs(collection(db, 'taskActivities'));
  return sortNewest(
    snap.docs.map((d) => ({
      ...(d.data() as Omit<TaskActivity, 'id'>),
      id: d.id,
      createdAt: dateOf(d.data().createdAt),
    })),
  );
}

export async function getNotifications(): Promise<NotificationLog[]> {
  const snap = await getDocs(collection(db, 'notifications'));
  return sortNewest(
    snap.docs.map((d) => ({
      ...(d.data() as Omit<NotificationLog, 'id'>),
      id: d.id,
      createdAt: dateOf(d.data().createdAt),
      sentAt: dateOf(d.data().sentAt) || null,
    })),
  );
}

export async function addActivity(entry: {
  taskId?: string;
  campaignId?: string;
  postId?: string;
  action: string;
  actorUid: string;
  actorName: string;
  details: string;
}): Promise<void> {
  await addDoc(collection(db, 'taskActivities'), {
    taskId: entry.taskId || '',
    campaignId: entry.campaignId || '',
    postId: entry.postId || '',
    action: entry.action,
    actorUid: entry.actorUid,
    actorName: entry.actorName,
    details: entry.details,
    createdAt: new Date(),
  });
}

export interface PostDraft {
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
  committee: CommitteeRoleAssignment[];
}

/** Saves the confirmed campaign + posts. Returns the new campaign ID and posts. */
export async function confirmCampaign(input: {
  campaignName: string;
  description: string;
  committeeId: string;
  committeeName: string;
  sourceFileName?: string;
  posts: PostDraft[];
  settings: TaskSettings;
  actor: { uid: string; name: string };
}): Promise<{ campaignId: string; posts: FacebookPost[] }> {
  const now = new Date();
  const campaignRef = await addDoc(collection(db, 'campaigns'), {
    name: input.campaignName.trim(),
    description: input.description.trim(),
    committeeId: input.committeeId || '',
    committeeName: input.committeeName || '',
    status: 'active',
    sourceFileName: input.sourceFileName || '',
    postCount: input.posts.length,
    createdAt: now,
    updatedAt: now,
    createdBy: input.actor.uid,
    createdByName: input.actor.name,
  });

  const savedPosts: FacebookPost[] = [];
  for (const post of input.posts) {
    const publication = dhakaToDate(post.publicationDate, post.publicationTime);
    if (!publication) throw new Error(`Post "${post.title || 'Untitled'}" needs a valid publication date (YYYY-MM-DD).`);
    const scheduleAt = input.settings.autoSchedule
      ? daysBefore(publication, Math.max(0, Number(input.settings.preparationDays) || 0))
      : now;
    const postData = {
      campaignId: campaignRef.id,
      campaignName: input.campaignName.trim(),
      title: post.title.trim(),
      titleLower: post.title.trim().toLowerCase(),
      description: post.description.trim(),
      pageName: post.pageName.trim(),
      category: post.category.trim(),
      publicationDate: publication,
      publicationTime: post.publicationTime || '',
      publicationDateText: post.publicationDate,
      designInstructions: post.designInstructions.trim(),
      captionRequirements: post.captionRequirements.trim(),
      specialInstructions: post.specialInstructions.trim(),
      notes: post.notes.trim(),
      ambiguous: post.ambiguous || [],
      committeeId: input.committeeId || '',
      committeeSnapshot: post.committee,
      status: 'scheduled',
      tasksCreated: false,
      scheduleAt,
      createdAt: now,
      updatedAt: now,
      createdBy: input.actor.uid,
    };
    const ref = await addDoc(collection(db, 'facebookPosts'), postData);
    savedPosts.push(parsePost(ref.id, postData));
  }
  return { campaignId: campaignRef.id, posts: savedPosts };
}

/** Creates linked tasks for a post. Idempotent: existing task IDs are skipped. */
export async function createTasksForPost(
  post: FacebookPost,
  settings: TaskSettings,
  actor: { uid: string; name: string },
): Promise<Task[]> {
  const now = new Date();
  const created: Task[] = [];
  for (const role of post.committeeSnapshot || []) {
    for (const member of role.members || []) {
      const data = buildGeneratedTask({
        postId: post.id,
        post: {
          campaignId: post.campaignId,
          campaignName: post.campaignName,
          title: post.title,
          description: post.description,
          pageName: post.pageName,
          category: post.category,
          publicationDate: post.publicationDate,
          publicationTime: post.publicationTime,
          publicationDateText: post.publicationDateText,
          designInstructions: post.designInstructions,
          captionRequirements: post.captionRequirements,
          specialInstructions: post.specialInstructions,
        },
        role,
        member,
        settings,
        now,
        createdBy: actor.uid,
      });
      if (post.deadlineOverride) data.deadline = post.deadlineOverride;
      const taskId = String(data.taskId);
      const taskRef = doc(db, 'tasks', taskId);
      const existing = await getDoc(taskRef);
      if (existing.exists()) continue;
      await setDoc(taskRef, { ...data, taskId });
      created.push({ ...(data as unknown as TaskRecord), id: taskId });
      await addActivity({
        taskId,
        campaignId: post.campaignId,
        postId: post.id,
        action: 'task_created',
        actorUid: actor.uid,
        actorName: actor.name,
        details: `Task created for ${member.name} (${role.name}).`,
      });
    }
  }
  await updateDoc(doc(db, 'facebookPosts', post.id), { tasksCreated: true, status: 'tasks_created', updatedAt: now });
  return created;
}

export async function createManualTask(input: {
  title: string;
  roleName: string;
  template: RoleTable;
  instructions: string;
  member: CommitteeMemberRef;
  campaign?: Campaign | null;
  post?: FacebookPost | null;
  publicationDate: string;
  publicationTime: string;
  deadline: string;
  deadlineTime: string;
  actor: { uid: string; name: string };
}): Promise<Task> {
  const now = new Date();
  const publication = dhakaToDate(input.publicationDate, input.publicationTime) || new Date();
  const deadline = dhakaToDate(input.deadline, input.deadlineTime) || publication;
  const id = `m_${sanitizeId(input.member.memberId).slice(0, 20)}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const data = {
    taskId: id,
    title: input.title.trim(),
    campaignId: input.campaign?.id || '',
    campaignName: input.campaign?.name || 'Manual Task',
    postId: input.post?.id || '',
    postTitle: input.post?.title || '',
    facebookPage: input.post?.pageName || '',
    publicationDate: publication,
    publicationTime: input.publicationTime || '',
    assignedMemberUid: input.member.uid || '',
    assignedMemberId: input.member.memberId,
    assignedMemberName: input.member.name,
    assignedMemberEmail: input.member.email,
    assignedRole: input.roleName.trim() || 'Custom Task',
    roleId: 'manual',
    template: input.template,
    instructions: input.instructions.trim(),
    deadline,
    status: 'pending' as TaskStatus,
    feedback: '',
    createdAt: now,
    updatedAt: now,
    createdBy: input.actor.uid,
    manual: true,
    emailStatus: 'pending_dispatch',
    emailProblem: '',
    emailSentAt: null,
    reminderSentAt: null,
    startedAt: null,
    lastSubmittedAt: null,
    submissionCount: 0,
  };
  await setDoc(doc(db, 'tasks', id), data);
  await addActivity({
    taskId: id,
    campaignId: data.campaignId,
    postId: data.postId,
    action: 'task_created_manually',
    actorUid: input.actor.uid,
    actorName: input.actor.name,
    details: `Manual task created for ${input.member.name}.`,
  });
  return { ...(data as unknown as TaskRecord), id };
}

type RoleTable = 'design' | 'caption' | 'publish' | 'review' | 'custom';

/** Runs task creation for every post whose preparation date has arrived. */
export async function runClientScheduler(
  settings: TaskSettings,
  actor: { uid: string; name: string },
): Promise<{ processedPosts: number; createdTasks: Task[] }> {
  if (!settings.autoSchedule) return { processedPosts: 0, createdTasks: [] };
  const posts = await getPosts();
  const now = Date.now();
  const createdTasks: Task[] = [];
  let processedPosts = 0;
  for (const post of posts) {
    if (post.status !== 'scheduled' || post.tasksCreated) continue;
    if ((post.scheduleAt || post.publicationDate).getTime() > now) continue;
    processedPosts += 1;
    createdTasks.push(...(await createTasksForPost(post, settings, actor)));
  }
  return { processedPosts, createdTasks };
}

/* ─── Email dispatch (existing EmailJS pipeline) ─── */

export async function sendTaskEmail(
  kind: EmailKind,
  task: Task,
  options?: { feedback?: string; actor?: { uid: string; name: string } },
): Promise<{ sent: boolean; problem?: string }> {
  const emailTask = options?.feedback !== undefined ? { ...task, feedback: options.feedback } : task;
  const content = taskEmailFor(kind, taskEmailData(emailTask), typeof window !== 'undefined' ? window.location.origin : '');
  const now = new Date();
  let result: { sent: boolean; problem?: string };
  if (!task.assignedMemberEmail) {
    result = { sent: false, problem: 'This member has no registered email address.' };
  } else {
    result = await sendClubEmail({
      toEmail: task.assignedMemberEmail,
      toName: task.assignedMemberName,
      subject: content.subject,
      html: content.html,
      extraParams: {
        task_id: task.id,
        campaign_name: task.campaignName,
        task_title: task.title,
        assigned_role: task.assignedRole,
        publication_date: toDateInput(task.publicationDate),
        deadline: task.deadline instanceof Date ? task.deadline.toISOString() : String(task.deadline),
        task_link: content.html.includes('/member/tasks/') ? `${typeof window !== 'undefined' ? window.location.origin : ''}/member/tasks/?task=${encodeURIComponent(task.id)}` : '',
        message: `${content.subject}: ${task.title}`,
      },
    });
  }
  try {
    await addDoc(collection(db, 'notifications'), {
      taskId: task.id,
      recipientUid: task.assignedMemberUid || task.assignedMemberId,
      recipientEmail: task.assignedMemberEmail || '',
      recipientName: task.assignedMemberName || '',
      type: kind === 'assigned' ? 'task_assigned' : `task_${kind}`,
      subject: content.subject,
      status: result.sent ? 'sent' : 'failed',
      problem: result.problem || '',
      createdAt: now,
      sentAt: result.sent ? now : null,
    });
  } catch (error) {
    console.warn('Could not record notification log.', error);
  }
  try {
    await updateDoc(doc(db, 'tasks', task.id), {
      emailStatus: result.sent ? 'sent' : 'failed',
      emailProblem: result.problem || '',
      emailSentAt: result.sent ? now : null,
      updatedAt: now,
    });
  } catch (error) {
    console.warn('Could not record task email status.', error);
  }
  return result;
}

/** Sends queued assignment emails for tasks created by the server scheduler. */
export async function dispatchPendingEmails(tasks: Task[]): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const task of tasks) {
    if (task.emailStatus !== 'pending_dispatch') continue;
    if (task.status === 'cancelled') continue;
    const result = await sendTaskEmail('assigned', task);
    if (result.sent) sent += 1;
    else failed += 1;
  }
  return { sent, failed };
}

/* ─── Admin task actions ─── */

export async function adminUpdateTask(
  task: Task,
  patch: Partial<Pick<Task, 'title' | 'instructions' | 'deadline' | 'publicationDate' | 'assignedMemberUid' | 'assignedMemberId' | 'assignedMemberName' | 'assignedMemberEmail' | 'assignedRole' | 'status' | 'feedback' | 'reminderSentAt'>>,
  actor: { uid: string; name: string },
  details: string,
): Promise<void> {
  await updateDoc(doc(db, 'tasks', task.id), { ...patch, updatedAt: new Date() });
  await addActivity({
    taskId: task.id,
    campaignId: task.campaignId,
    postId: task.postId,
    action: 'admin_update',
    actorUid: actor.uid,
    actorName: actor.name,
    details,
  });
}

export async function reassignTask(
  task: Task,
  member: CommitteeMemberRef,
  actor: { uid: string; name: string },
): Promise<void> {
  await updateDoc(doc(db, 'tasks', task.id), {
    assignedMemberUid: member.uid || '',
    assignedMemberId: member.memberId,
    assignedMemberName: member.name,
    assignedMemberEmail: member.email,
    status: task.status === 'cancelled' ? 'cancelled' : 'pending',
    feedback: '',
    emailStatus: 'pending',
    emailProblem: '',
    updatedAt: new Date(),
  });
  await addActivity({
    taskId: task.id,
    campaignId: task.campaignId,
    postId: task.postId,
    action: 'task_reassigned',
    actorUid: actor.uid,
    actorName: actor.name,
    details: `Reassigned from ${task.assignedMemberName} to ${member.name}.`,
  });
}

export async function reviewSubmissionDecision(
  task: Task,
  decision: 'approve' | 'revision' | 'under_review' | 'complete' | 'cancel' | 'reopen',
  feedback: string,
  actor: { uid: string; name: string },
): Promise<void> {
  const statusMap: Record<typeof decision, TaskStatus> = {
    approve: 'approved',
    revision: 'revision_requested',
    under_review: 'under_review',
    complete: 'completed',
    cancel: 'cancelled',
    reopen: 'pending',
  };
  const status = statusMap[decision];
  await updateDoc(doc(db, 'tasks', task.id), {
    status,
    feedback: feedback.trim(),
    updatedAt: new Date(),
    ...(decision === 'complete' ? { completedAt: new Date() } : {}),
  });
  await addActivity({
    taskId: task.id,
    campaignId: task.campaignId,
    postId: task.postId,
    action: `task_${decision}`,
    actorUid: actor.uid,
    actorName: actor.name,
    details: feedback.trim() || `Task marked ${status}.`,
  });
}

export async function updatePostPublication(
  post: FacebookPost,
  dateStr: string,
  timeStr: string,
  settings: TaskSettings,
  actor: { uid: string; name: string },
): Promise<void> {
  const publication = dhakaToDate(dateStr, timeStr);
  if (!publication) throw new Error('Enter a valid publication date.');
  const now = new Date();
  const scheduleAt = post.tasksCreated ? post.scheduleAt : daysBefore(publication, Math.max(0, Number(settings.preparationDays) || 0));
  await updateDoc(doc(db, 'facebookPosts', post.id), {
    publicationDate: publication,
    publicationTime: timeStr || '',
    publicationDateText: dateStr,
    scheduleAt: scheduleAt || now,
    updatedAt: now,
  });
  if (post.tasksCreated) {
    const snap = await getDocs(query(collection(db, 'tasks'), where('postId', '==', post.id)));
    for (const taskDoc of snap.docs) {
      const task = taskDoc.data() as TaskRecord;
      if (['approved', 'completed', 'cancelled'].includes(task.status)) continue;
      const deadline = taskDeadlineFor(task.template, publication, settings);
      await updateDoc(taskDoc.ref, {
        publicationDate: publication,
        publicationTime: timeStr || '',
        deadline,
        updatedAt: now,
      });
    }
  }
  await addActivity({
    campaignId: post.campaignId,
    postId: post.id,
    action: 'publication_date_changed',
    actorUid: actor.uid,
    actorName: actor.name,
    details: `Publication date changed to ${dateStr} ${timeStr}`.trim(),
  });
}

function taskDeadlineFor(template: RoleTable, publication: Date, settings: TaskSettings): Date {
  // Same rule as taskCore.taskDeadline.
  if (template === 'publish') {
    const evening = dhakaToDate(toDateInput(publication), settings.deadlineTime || '18:00');
    if (evening && evening.getTime() >= publication.getTime()) return evening;
    return new Date(publication.getTime() + 24 * 60 * 60 * 1000);
  }
  const base = daysBefore(publication, Math.max(0, Number(settings.deadlineDaysBefore) || 0));
  return dhakaToDate(toDateInput(base), settings.deadlineTime || '18:00') || base;
}

export async function cancelPost(post: FacebookPost, actor: { uid: string; name: string }): Promise<void> {
  const now = new Date();
  await updateDoc(doc(db, 'facebookPosts', post.id), { status: 'cancelled', updatedAt: now });
  const snap = await getDocs(query(collection(db, 'tasks'), where('postId', '==', post.id)));
  for (const taskDoc of snap.docs) {
    const status = String(taskDoc.data().status || '');
    if (['approved', 'completed', 'cancelled'].includes(status)) continue;
    await updateDoc(taskDoc.ref, { status: 'cancelled', updatedAt: now });
  }
  await addActivity({
    campaignId: post.campaignId,
    postId: post.id,
    action: 'post_cancelled',
    actorUid: actor.uid,
    actorName: actor.name,
    details: `Post "${post.title}" cancelled.`,
  });
}

export async function markPostPublished(post: FacebookPost, actor: { uid: string; name: string }): Promise<void> {
  await updateDoc(doc(db, 'facebookPosts', post.id), { status: 'published', updatedAt: new Date() });
  await addActivity({
    campaignId: post.campaignId,
    postId: post.id,
    action: 'post_published',
    actorUid: actor.uid,
    actorName: actor.name,
    details: `Post "${post.title}" marked as published.`,
  });
}

export async function archiveCampaign(campaign: Campaign, archived: boolean, actor: { uid: string; name: string }): Promise<void> {
  await updateDoc(doc(db, 'campaigns', campaign.id), { status: archived ? 'archived' : 'active', updatedAt: new Date() });
  await addActivity({
    campaignId: campaign.id,
    action: archived ? 'campaign_archived' : 'campaign_restored',
    actorUid: actor.uid,
    actorName: actor.name,
    details: `Campaign "${campaign.name}" ${archived ? 'archived' : 'restored'}.`,
  });
}

/* ─── Recurring fixed-date posts (birthdays, national days, club anniversary) ─── */

function parseFixedDateTemplate(id: string, data: Record<string, unknown>): FixedDateTemplate {
  const assignee = data.assignee && typeof data.assignee === 'object' ? (data.assignee as FixedDateAssignee) : null;
  return {
    id,
    title: String(data.title || ''),
    month: Number(data.month) || 1,
    day: Number(data.day) || 1,
    category: (String(data.category || 'other') as FixedDateCategory),
    roleId: String(data.roleId || FIXED_DATE_DEFAULT_ROLE.id),
    roleName: String(data.roleName || FIXED_DATE_DEFAULT_ROLE.name),
    template: (data.template === 'caption' || data.template === 'publish' || data.template === 'review' || data.template === 'custom' ? data.template : 'design'),
    instructions: String(data.instructions || ''),
    designInstructions: String(data.designInstructions || ''),
    captionRequirements: String(data.captionRequirements || ''),
    specialInstructions: String(data.specialInstructions || ''),
    time: String(data.time || '10:00'),
    pageName: String(data.pageName || ''),
    assignee: assignee && assignee.memberId ? { memberId: String(assignee.memberId), uid: assignee.uid ? String(assignee.uid) : '', name: String(assignee.name || ''), email: String(assignee.email || '') } : null,
    active: data.active !== false,
    note: String(data.note || ''),
    createdAt: dateOf(data.createdAt),
    updatedAt: dateOf(data.updatedAt),
  };
}

export async function getFixedDateTemplates(): Promise<FixedDateTemplate[]> {
  const snap = await getDocs(collection(db, 'fixedDatePosts'));
  return snap.docs
    .map((d) => parseFixedDateTemplate(d.id, d.data()))
    .sort((a, b) => a.month - b.month || a.day - b.day || a.title.localeCompare(b.title));
}

export async function saveFixedDateTemplate(input: FixedDateTemplate & { id?: string }): Promise<string> {
  const ref = input.id ? doc(db, 'fixedDatePosts', input.id) : doc(collection(db, 'fixedDatePosts'));
  const id = ref.id;
  const now = new Date();
  await setDoc(
    ref,
    {
      title: input.title.trim(),
      titleLower: input.title.trim().toLowerCase(),
      month: Number(input.month),
      day: Number(input.day),
      category: input.category || 'other',
      roleId: input.roleId || FIXED_DATE_DEFAULT_ROLE.id,
      roleName: input.roleName?.trim() || FIXED_DATE_DEFAULT_ROLE.name,
      template: input.template || 'design',
      instructions: input.instructions || '',
      designInstructions: input.designInstructions || '',
      captionRequirements: input.captionRequirements || '',
      specialInstructions: input.specialInstructions || '',
      time: input.time || '10:00',
      pageName: input.pageName || '',
      assignee: input.assignee || null,
      active: input.active !== false,
      note: input.note || '',
      ...(input.id ? {} : { createdAt: now }),
      updatedAt: now,
    },
    { merge: true },
  );
  return id;
}

export async function deleteFixedDateTemplate(id: string): Promise<void> {
  await deleteDoc(doc(db, 'fixedDatePosts', id));
}

export async function setFixedDateTemplateActive(id: string, active: boolean): Promise<void> {
  await updateDoc(doc(db, 'fixedDatePosts', id), { active, updatedAt: new Date() });
}

async function ensureFixedDateCampaign(year: number, actor: { uid: string; name: string }): Promise<string> {
  const campaignId = fixedDateCampaignId(year);
  const ref = doc(db, 'campaigns', campaignId);
  const snap = await getDoc(ref);
  if (snap.exists()) return campaignId;
  const now = new Date();
  await setDoc(ref, {
    name: `Fixed-Date Posts ${year}`,
    description: 'Recurring birthdays, national days and club events generated automatically from fixed-date templates.',
    committeeId: '',
    committeeName: 'Fixed-Date Content Team',
    status: 'active',
    sourceFileName: 'Fixed-Date Templates',
    postCount: 0,
    createdAt: now,
    updatedAt: now,
    createdBy: actor.uid,
    createdByName: actor.name,
  });
  return campaignId;
}

async function generateFixedDatePost(
  tpl: FixedDateTemplate,
  year: number,
  settings: TaskSettings,
  actor: { uid: string; name: string },
): Promise<{ post: FacebookPost | null; tasks: Task[]; reason?: string }> {
  if (!tpl.id) return { post: null, tasks: [], reason: 'Template has no ID.' };
  const publication = occurrenceForYear(tpl.month, tpl.day, year);
  if (!publication) return { post: null, tasks: [], reason: `No valid date for ${tpl.month}/${tpl.day} in ${year}.` };
  const postId = fixedDatePostId(tpl.id, year);
  const postRef = doc(db, 'facebookPosts', postId);
  const existingPost = await getDoc(postRef);
  if (existingPost.exists()) return { post: null, tasks: [], reason: 'already generated' };

  await ensureFixedDateCampaign(year, actor);
  const now = new Date();
  const campaignName = `Fixed-Date Posts ${year}`;
  const role: CommitteeRoleAssignment = {
    id: tpl.roleId || FIXED_DATE_DEFAULT_ROLE.id,
    name: tpl.roleName || FIXED_DATE_DEFAULT_ROLE.name,
    template: tpl.template || 'design',
    instructions: tpl.instructions || '',
    members: tpl.assignee && tpl.assignee.memberId
      ? [{ memberId: tpl.assignee.memberId, uid: tpl.assignee.uid || '', name: tpl.assignee.name, email: tpl.assignee.email, clubId: '', classSection: '' }]
      : [],
  };
  const publicationTime = tpl.time || '10:00';
  const postData = {
    campaignId: fixedDateCampaignId(year),
    campaignName,
    title: tpl.title,
    titleLower: tpl.title.toLowerCase(),
    description: `Recurring fixed-date post: ${tpl.title}`,
    pageName: tpl.pageName || 'Adamjee Cantonment College Robotics Club',
    category: tpl.category,
    publicationDate: publication,
    publicationTime,
    publicationDateText: toDateInput(publication),
    designInstructions: tpl.designInstructions || '',
    captionRequirements: tpl.captionRequirements || '',
    specialInstructions: tpl.specialInstructions || '',
    notes: tpl.note || 'Recurring fixed-date post',
    ambiguous: [],
    committeeId: '',
    committeeSnapshot: [role],
    status: 'scheduled',
    tasksCreated: false,
    scheduleAt: settings.autoSchedule ? daysBefore(publication, Math.max(0, Number(settings.preparationDays) || 0)) : now,
    fixedTemplateId: tpl.id,
    fixedYear: year,
    createdAt: now,
    updatedAt: now,
    createdBy: actor.uid,
  };
  await setDoc(postRef, postData);
  await updateDoc(doc(db, 'campaigns', fixedDateCampaignId(year)), { postCount: increment(1), updatedAt: now });
  const post = parsePost(postId, postData);

  if (!role.members.length) {
    await addActivity({
      campaignId: fixedDateCampaignId(year),
      postId,
      action: 'fixed_post_created_unassigned',
      actorUid: actor.uid,
      actorName: actor.name,
      details: `Fixed-date post "${tpl.title}" created for ${year}. No default member is set; assign manually.`,
    });
    return { post, tasks: [] };
  }

  const tasks = await createTasksForPost(post, settings, actor);
  return { post, tasks };
}

/** Manually creates every active fixed-date post/task for a chosen year (demo/backfill). */
export async function generateFixedDatePostsForYear(
  year: number,
  settings: TaskSettings,
  actor: { uid: string; name: string },
): Promise<{ postsCreated: number; tasks: Task[]; skipped: number; errors: string[] }> {
  const templates = await getFixedDateTemplates();
  await ensureFixedDateCampaign(year, actor);
  let postsCreated = 0;
  let skipped = 0;
  const tasks: Task[] = [];
  const errors: string[] = [];
  for (const tpl of templates) {
    if (!tpl.active) continue;
    try {
      const result = await generateFixedDatePost(tpl, year, settings, actor);
      if (result.post) postsCreated += 1;
      else skipped += 1;
      tasks.push(...result.tasks);
    } catch (err) {
      errors.push(`${tpl.title}: ${(err as Error)?.message || 'failed'}`);
    }
  }
  return { postsCreated, tasks, skipped, errors };
}

/** Automatic fixed-date generation for occurrences whose preparation date has arrived. */
export async function runClientFixedDateScheduler(
  settings: TaskSettings,
  actor: { uid: string; name: string },
): Promise<{ postsCreated: number; createdTasks: Task[] }> {
  if (!settings.autoSchedule) return { postsCreated: 0, createdTasks: [] };
  const now = new Date();
  const startOfToday = dhakaToDate(toDateInput(now), '00:00') || now;
  const baseYear = Number(toDateInput(now).slice(0, 4));
  const templates = await getFixedDateTemplates();
  let postsCreated = 0;
  const createdTasks: Task[] = [];
  for (const tpl of templates) {
    if (!tpl.active || !tpl.id) continue;
    for (let year = baseYear; year <= baseYear + 1; year += 1) {
      const publication = occurrenceForYear(tpl.month, tpl.day, year);
      if (!publication) continue;
      if (publication.getTime() < startOfToday.getTime()) continue;
      const scheduleAt = daysBefore(publication, Math.max(0, Number(settings.preparationDays) || 0));
      if (scheduleAt.getTime() > now.getTime()) break;
      try {
        const result = await generateFixedDatePost(tpl, year, settings, actor);
        if (result.post) postsCreated += 1;
        createdTasks.push(...result.tasks);
      } catch (error) {
        console.warn('Fixed-date generation failed.', tpl.title, error);
      }
      break;
    }
  }
  return { postsCreated, createdTasks };
}

interface DemoFixedDateRow {
  title: string;
  month: number;
  day: number;
  category: FixedDateCategory;
  assigneeName?: string;
}

/**
 * Demo rows from the June–December 2025 poster schedule supplied by the club,
 * plus the fixed-date occasions from the 2026 page list (founder birthday,
 * national days, club anniversary). Names are matched to the existing member
 * directory; unmatched names are kept in the note.
 */
export const DEMO_FIXED_DATE_POSTS: DemoFixedDateRow[] = [
  { title: 'World Environment Day', month: 6, day: 5, category: 'observance', assigneeName: 'Shahrier Mahmood' },
  { title: 'Eid Ul Adha', month: 6, day: 7, category: 'observance', assigneeName: 'Ayman' },
  { title: 'Goodluck HSC 25', month: 6, day: 25, category: 'other', assigneeName: 'Swakshor' },
  { title: 'How a Communication Satellite Works', month: 7, day: 9, category: 'tech', assigneeName: 'Zaima' },
  { title: 'Arduino Uno poster', month: 7, day: 16, category: 'tech', assigneeName: 'Nusrat' },
  { title: 'How an Orbital Space Craft Works', month: 7, day: 23, category: 'tech', assigneeName: 'Swakshor' },
  { title: 'Arduino Nano, Mega and Leonardo Infograph', month: 7, day: 30, category: 'tech', assigneeName: 'Nusrat' },
  { title: 'July Revolution', month: 8, day: 5, category: 'national', assigneeName: 'Swakshor' },
  { title: 'Steve Wozniak, co-founder of Apple, was born', month: 8, day: 11, category: 'birthday', assigneeName: 'Nusrat' },
  { title: 'Welcome Batch 27', month: 8, day: 30, category: 'club_anniversary', assigneeName: 'Mukaddim' },
  { title: 'The first patent for the jet bridge is granted to Frank Der Yuen', month: 8, day: 31, category: 'tech', assigneeName: 'Nusrat' },
  { title: 'Anniversary of Google Chrome', month: 9, day: 2, category: 'tech' },
  { title: 'First Integrated Circuit successfully tested (1958)', month: 9, day: 12, category: 'tech' },
  { title: 'World Engineers Day', month: 9, day: 15, category: 'observance', assigneeName: 'Swakshor' },
  { title: 'International Peace Day', month: 9, day: 21, category: 'observance', assigneeName: 'Nusrat' },
  { title: 'Intro to Robotics Session', month: 9, day: 24, category: 'club_anniversary', assigneeName: 'Nusrat' },
  { title: 'Executive Poster', month: 9, day: 25, category: 'club_anniversary', assigneeName: 'Mukaddim' },
  { title: 'Tech T poster', month: 9, day: 30, category: 'tech', assigneeName: 'Nusrat' },
  { title: 'Soviet Union launched Sputnik - 1 (1957)', month: 10, day: 4, category: 'tech', assigneeName: 'Nusrat' },
  { title: 'Tech Tuesday', month: 10, day: 7, category: 'tech', assigneeName: 'Nusrat' },
  { title: 'Steve Jobs unveiled the NeXT computers (1988)', month: 10, day: 12, category: 'tech', assigneeName: 'Swakshor' },
  { title: 'Tech Tuesday', month: 10, day: 14, category: 'tech', assigneeName: 'Nusrat' },
  { title: 'Project Idea Presentation Session', month: 10, day: 16, category: 'club_anniversary', assigneeName: 'Mukaddim' },
  { title: 'Thomas Edison created a lightbulb which burns for 13.5 hours (1879)', month: 10, day: 21, category: 'tech', assigneeName: 'Swakshor' },
  { title: 'Lenovo founded (1984)', month: 11, day: 1, category: 'tech' },
  { title: 'World Science Day for Peace and Development', month: 11, day: 10, category: 'observance' },
  { title: 'Armed Forces Day', month: 11, day: 21, category: 'national' },
  { title: 'Birthday of Ada Lovelace', month: 12, day: 10, category: 'birthday' },
  { title: 'Martyred Intellectual Day', month: 12, day: 14, category: 'national' },
  { title: 'Victory Day', month: 12, day: 16, category: 'national' },
  { title: 'Thomas Edison patented a magneto-electric machine (1879)', month: 12, day: 23, category: 'tech' },
  { title: 'Birthday of Founder & President Maud Methuen', month: 2, day: 23, category: 'birthday' },
  { title: 'Independence Day of Bangladesh', month: 3, day: 26, category: 'national' },
  { title: 'Pohela Boishakh (Shubho Noboborsho)', month: 4, day: 14, category: 'observance' },
  { title: 'May Day', month: 5, day: 1, category: 'observance' },
  { title: 'ACCRC Anniversary', month: 10, day: 21, category: 'club_anniversary' },
];

function matchMemberByName(members: MemberRecord[], name?: string): MemberRecord | null {
  if (!name) return null;
  const target = name.trim().toLowerCase();
  if (!target) return null;
  const exact = members.find((m) => m.name.trim().toLowerCase() === target);
  if (exact) return exact;
  return members.find((m) => m.name.trim().toLowerCase().includes(target)) || null;
}

/** Loads the demo fixed-date templates (idempotent: existing rows are kept). */
export async function seedDemoFixedDateTemplates(members: MemberRecord[]): Promise<{ added: number; skipped: number }> {
  const existing = await getFixedDateTemplates();
  const existingKeys = new Set(existing.map((t) => `${t.title.trim().toLowerCase()}|${t.month}|${t.day}`));
  const now = new Date();
  let added = 0;
  let skipped = 0;
  for (const row of DEMO_FIXED_DATE_POSTS) {
    const key = `${row.title.trim().toLowerCase()}|${row.month}|${row.day}`;
    if (existingKeys.has(key)) {
      skipped += 1;
      continue;
    }
    const member = matchMemberByName(members, row.assigneeName);
    const id = `demo_${sanitizeId(row.title).slice(0, 50)}_${row.month}_${row.day}`;
    const ref = doc(db, 'fixedDatePosts', id);
    const existingDoc = await getDoc(ref);
    if (existingDoc.exists()) {
      skipped += 1;
      continue;
    }
    const noteParts = ['Demo row from the June–December 2025 poster schedule'];
    if (row.assigneeName && !member) noteParts.push(`Historical assignee: ${row.assigneeName} (not found in the directory)`);
    else if (row.assigneeName && member) noteParts.push(`Matched from historical assignee: ${row.assigneeName}`);
    await setDoc(ref, {
      title: row.title,
      titleLower: row.title.toLowerCase(),
      month: row.month,
      day: row.day,
      category: row.category,
      roleId: FIXED_DATE_DEFAULT_ROLE.id,
      roleName: FIXED_DATE_DEFAULT_ROLE.name,
      template: FIXED_DATE_DEFAULT_ROLE.template,
      instructions: '',
      designInstructions: `Create the ${row.title} poster following the club's existing poster style.`,
      captionRequirements: 'Write a short Facebook caption that explains the occasion and connects it to ACCRC / SKRC.',
      specialInstructions: '',
      time: '10:00',
      pageName: 'Adamjee Cantonment College Robotics Club',
      assignee: member
        ? { memberId: member.id, uid: member.uid || '', name: member.name, email: member.email }
        : null,
      active: true,
      note: noteParts.join(' · '),
      createdAt: now,
      updatedAt: now,
    });
    added += 1;
  }
  return { added, skipped };
}

/* ─── Member actions & submissions ─── */

const ALLOWED_SUBMISSION_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
};

export function isAllowedSubmissionFile(name: string, allowedExtensions: string[]): { ok: boolean; ext: string } {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const allowed = new Set([...Object.keys(ALLOWED_SUBMISSION_TYPES), ...allowedExtensions.map((e) => e.toLowerCase())]);
  return { ok: allowed.has(ext), ext };
}

export async function markTaskInProgress(task: Task, actor: { uid: string; name: string }): Promise<void> {
  await updateDoc(doc(db, 'tasks', task.id), { status: 'in_progress', startedAt: task.startedAt || new Date(), updatedAt: new Date() });
  await addActivity({
    taskId: task.id,
    campaignId: task.campaignId,
    postId: task.postId,
    action: 'task_started',
    actorUid: actor.uid,
    actorName: actor.name,
    details: `${actor.name} started working on this task.`,
  });
}

export async function submitTaskWork(input: {
  task: Task;
  member: { uid: string; memberId: string; name: string; email: string };
  file: File | null;
  driveUrl: string;
  captionText: string;
  comments: string;
}): Promise<Submission> {
  const { task, member, file } = input;
  const driveUrl = input.driveUrl.trim();
  const captionText = input.captionText.trim();
  const comments = input.comments.trim();
  if (!file && !driveUrl && !captionText) {
    throw new Error('Add a Google Drive link or write the caption before submitting.');
  }
  if (driveUrl && !/^https:\/\/[^\s]+$/i.test(driveUrl)) {
    throw new Error('The Google Drive link must start with https://');
  }
  if (file) {
    if (file.size > 25 * 1024 * 1024) throw new Error('Files larger than 25 MB are not allowed. Use a Google Drive link instead.');
  }

  let fileName = '';
  let fileUrl = '';
  let storagePath = '';
  if (file) {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120) || 'submission';
    // Keep the raw uid so Storage rules can match folder == request.auth.uid.
    const ownerFolder = member.uid || sanitizeId(member.memberId);
    storagePath = `taskSubmissions/${task.id}/${ownerFolder}/${Date.now()}_${safeName}`;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const fallbackType = ALLOWED_SUBMISSION_TYPES[ext] || 'application/octet-stream';
    const fileRef = ref(storage, storagePath);
    await uploadBytes(fileRef, file, { contentType: file.type || fallbackType });
    fileUrl = await getDownloadURL(fileRef);
    fileName = file.name;
  }

  const submissionType: Submission['submissionType'] =
    file && (driveUrl || captionText) ? 'mixed' : file ? 'file' : driveUrl ? 'drive' : 'caption';
  const now = new Date();
  const version = Number(task.submissionCount || 0) + 1;
  const data = {
    taskId: task.id,
    campaignId: task.campaignId,
    postId: task.postId,
    memberUid: member.uid,
    memberId: member.memberId,
    memberName: task.assignedMemberName || member.name,
    submissionType,
    fileName,
    fileUrl,
    storagePath,
    driveUrl,
    captionText,
    comments,
    version,
    createdAt: now,
  };
  const refDoc = await addDoc(collection(db, 'taskSubmissions'), data);
  await updateDoc(doc(db, 'tasks', task.id), {
    status: 'submitted',
    lastSubmittedAt: now,
    submissionCount: version,
    updatedAt: now,
  });
  await addActivity({
    taskId: task.id,
    campaignId: task.campaignId,
    postId: task.postId,
    action: 'task_submitted',
    actorUid: member.uid,
    actorName: member.name,
    details: `Submission v${version} uploaded (${submissionType}).`,
  });
  await addDoc(collection(db, 'notifications'), {
    taskId: task.id,
    recipientUid: 'admin',
    recipientEmail: '',
    recipientName: 'SKRC Admin',
    type: 'submission_alert',
    subject: `New submission: ${task.title}`,
    status: 'in_app',
    problem: '',
    createdAt: now,
    sentAt: null,
  }).catch(() => undefined);
  return { ...data, id: refDoc.id };
}
