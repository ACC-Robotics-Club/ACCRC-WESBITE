/**
 * Server-side scheduled task creation, reminders and notification logging.
 * Used by /api/tasks/cron (Vercel Cron) and the admin "Run scheduler" action.
 * Every write is idempotent: task IDs are deterministic per post/role/member.
 */
import {
  DEFAULT_TASK_SETTINGS,
  FIXED_DATE_DEFAULT_ROLE,
  buildGeneratedTask,
  daysBefore,
  dhakaToDate,
  fixedDateCampaignId,
  fixedDatePostId,
  occurrenceForYear,
  taskEmailFor,
  taskEmailData,
  formatDateTime,
  toDateInput,
  type FixedDateTemplate,
  type GeneratedRole,
  type TaskRecord,
  type TaskSettings,
  type PostScheduleFields,
} from '@/lib/taskCore';
import { FirestoreAdmin, readServiceAccount } from './firebaseRest';
import { sendTaskEmailServer } from './emailjsServer';

export interface SchedulerSummary {
  ranAt: string;
  paused: boolean;
  processedPosts: number;
  createdTasks: number;
  emailsSent: number;
  emailsQueued: number;
  emailsFailed: number;
  remindersSent: number;
  errors: string[];
}

function normalizeSettings(raw: Partial<TaskSettings> | null): TaskSettings {
  return {
    ...DEFAULT_TASK_SETTINGS,
    ...(raw || {}),
    preparationDays: Number(raw?.preparationDays ?? DEFAULT_TASK_SETTINGS.preparationDays),
    deadlineDaysBefore: Number(raw?.deadlineDaysBefore ?? DEFAULT_TASK_SETTINGS.deadlineDaysBefore),
    reminderHoursBefore: Number(raw?.reminderHoursBefore ?? DEFAULT_TASK_SETTINGS.reminderHoursBefore),
    customRoles: Array.isArray(raw?.customRoles) ? raw!.customRoles : [],
    allowedExtensions: Array.isArray(raw?.allowedExtensions) ? raw!.allowedExtensions : DEFAULT_TASK_SETTINGS.allowedExtensions,
    autoSchedule: raw?.autoSchedule !== false,
    sendReminders: raw?.sendReminders !== false,
  };
}

export function schedulerOrigin(request?: Request): string {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, '');
  const host = request?.headers.get('x-forwarded-host') || request?.headers.get('host');
  if (host) return `https://${host}`;
  return 'https://accrcbd.vercel.app';
}

function randomId(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

interface StoredPost extends Omit<PostScheduleFields, 'publicationDate'> {
  campaignId: string;
  campaignName: string;
  publicationDateText?: string;
  publicationDate?: Date | { seconds?: number } | string;
  scheduleAt?: Date | { seconds?: number } | string;
  deadlineOverride?: Date | { seconds?: number } | string;
  committeeSnapshot?: GeneratedRole[];
  status?: string;
  tasksCreated?: boolean;
  updatedAt?: Date;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'object' && value && 'seconds' in (value as { seconds?: number })) {
    return new Date(Number((value as { seconds: number }).seconds) * 1000);
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

export async function loadTaskSettings(db: FirestoreAdmin): Promise<TaskSettings> {
  const doc = await db.getDoc<Partial<TaskSettings>>('taskSettings/global').catch(() => null);
  return normalizeSettings(doc?.data || null);
}

export async function runTaskScheduler(options: {
  now?: Date;
  origin: string;
  force?: boolean;
  db?: FirestoreAdmin;
}): Promise<SchedulerSummary> {
  const now = options.now || new Date();
  const origin = options.origin;
  const db = options.db || new FirestoreAdmin(readServiceAccount());
  const settings = await loadTaskSettings(db);

  const summary: SchedulerSummary = {
    ranAt: now.toISOString(),
    paused: !settings.autoSchedule && !options.force,
    processedPosts: 0,
    createdTasks: 0,
    emailsSent: 0,
    emailsQueued: 0,
    emailsFailed: 0,
    remindersSent: 0,
    errors: [],
  };

  if (!summary.paused) {
    const posts = await db.listCollection<StoredPost>('facebookPosts');
    for (const { id: postId, data: post } of posts) {
      try {
        if (post.status === 'published' || post.status === 'cancelled') continue;
        if (post.tasksCreated) continue;
        const scheduleAt = asDate(post.scheduleAt) || asDate(post.publicationDate);
        const publicationDate = asDate(post.publicationDate);
        if (!scheduleAt || !publicationDate) continue;
        if (options.force && !asDate(post.scheduleAt)) continue;
        if (!options.force && scheduleAt.getTime() > now.getTime()) continue;

        const committee = Array.isArray(post.committeeSnapshot) ? post.committeeSnapshot : [];
        if (!committee.length) continue;
        summary.processedPosts += 1;

        for (const role of committee) {
          for (const member of role.members || []) {
            const task = buildGeneratedTask({
              postId,
              post: {
                campaignId: post.campaignId,
                campaignName: post.campaignName,
                title: post.title || '',
                description: post.description,
                pageName: post.pageName,
                category: post.category,
                publicationDate,
                publicationTime: post.publicationTime,
                publicationDateText: post.publicationDateText || (typeof post.publicationDate === 'string' ? post.publicationDate : ''),
                designInstructions: post.designInstructions,
                captionRequirements: post.captionRequirements,
                specialInstructions: post.specialInstructions,
              },
              role,
              member,
              settings,
              now,
              createdBy: 'scheduler',
            });
            if (post.deadlineOverride) task.deadline = asDate(post.deadlineOverride) || task.deadline;
            const taskId = String(task.taskId);
            const created = await db.createDoc(`tasks/${taskId}`, task);
            if (!created) continue;
            summary.createdTasks += 1;

            await db.createDoc(`taskActivities/${randomId()}`, {
              taskId,
              campaignId: post.campaignId,
              postId,
              action: 'task_created',
              actorUid: 'system',
              actorName: 'Scheduler',
              details: `Task created automatically for ${member.name} (${role.name}).`,
              createdAt: now,
            });

            const email = taskEmailFor('assigned', taskEmailData({ ...(task as unknown as TaskRecord), taskId }), origin);
            const result = await sendTaskEmailServer({
              toEmail: member.email,
              toName: member.name,
              subject: email.subject,
              html: email.html,
              extra: { task_id: taskId, campaign_name: post.campaignName, task_title: String(task.title) },
            });
            const emailStatus = result.sent ? 'sent' : result.queued ? 'pending_dispatch' : 'failed';
            if (result.sent) summary.emailsSent += 1;
            else if (result.queued) summary.emailsQueued += 1;
            else summary.emailsFailed += 1;

            await db.setDoc(`tasks/${taskId}`, {
              emailStatus,
              emailProblem: result.problem || '',
              emailSentAt: result.sent ? now : null,
              updatedAt: now,
            });
            await db.createDoc(`notifications/${randomId()}`, {
              taskId,
              recipientUid: member.uid || member.memberId,
              recipientEmail: member.email,
              recipientName: member.name,
              type: 'task_assigned',
              subject: email.subject,
              status: emailStatus,
              problem: result.problem || '',
              createdAt: now,
              sentAt: result.sent ? now : null,
            });
          }
        }

        await db.setDoc(`facebookPosts/${postId}`, { tasksCreated: true, status: 'tasks_created', updatedAt: now });
        await db.createDoc(`taskActivities/${randomId()}`, {
          taskId: '',
          campaignId: post.campaignId,
          postId,
          action: 'tasks_generated',
          actorUid: 'system',
          actorName: 'Scheduler',
          details: `Scheduled task creation ran for "${post.title}".`,
          createdAt: now,
        });
      } catch (error) {
        summary.errors.push(`Post ${postId}: ${(error as Error)?.message || 'failed'}`);
      }
    }

    // Recurring fixed-date posts (birthdays, national days, club anniversary).
    // For each active template whose preparation date has arrived, create the
    // yearly campaign, the post, and the assigned task (idempotent).
    try {
      const fixedTemplates = await db.listCollection<FixedDateTemplate>('fixedDatePosts');
      const startOfToday = dhakaToDate(toDateInput(now), '00:00') || now;
      const baseYear = Number(toDateInput(now).slice(0, 4));
      for (const { id: templateId, data: tpl } of fixedTemplates) {
        if (!tpl || tpl.active === false) continue;
        const month = Number(tpl.month);
        const day = Number(tpl.day);
        for (let year = baseYear; year <= baseYear + 1; year += 1) {
          const publication = occurrenceForYear(month, day, year);
          if (!publication) continue;
          if (publication.getTime() < startOfToday.getTime()) continue;
          const scheduleAt = daysBefore(publication, Math.max(0, Number(settings.preparationDays) || 0));
          if (scheduleAt.getTime() > now.getTime()) continue;

          try {
            const campaignId = fixedDateCampaignId(year);
            const campaignName = `Fixed-Date Posts ${year}`;
            const campaignPath = `campaigns/${campaignId}`;
            const existingCampaign = await db.getDoc<Record<string, unknown>>(campaignPath);
            if (!existingCampaign) {
              await db.createDoc(campaignPath, {
                name: campaignName,
                description: 'Recurring birthdays, national days and club events generated automatically from fixed-date templates.',
                committeeId: '',
                committeeName: 'Fixed-Date Content Team',
                status: 'active',
                sourceFileName: 'Fixed-Date Templates',
                postCount: 0,
                createdAt: now,
                updatedAt: now,
                createdBy: 'scheduler',
                createdByName: 'Scheduler',
              });
            }

            const postId = fixedDatePostId(templateId, year);
            if (!tpl.title) break;
            const roleId = tpl.roleId || FIXED_DATE_DEFAULT_ROLE.id;
            const roleName = tpl.roleName || FIXED_DATE_DEFAULT_ROLE.name;
            const roleTemplate = tpl.template || FIXED_DATE_DEFAULT_ROLE.template;
            const assignee = tpl.assignee && tpl.assignee.memberId ? tpl.assignee : null;
            const role: GeneratedRole = {
              id: roleId,
              name: roleName,
              template: roleTemplate,
              instructions: tpl.instructions || '',
              members: assignee
                ? [{ memberId: assignee.memberId, uid: assignee.uid || '', name: assignee.name, email: assignee.email }]
                : [],
            };
            const publicationTime = tpl.time || '10:00';
            const pageName = tpl.pageName || 'Adamjee Cantonment College Robotics Club';
            const postData = {
              campaignId,
              campaignName,
              title: tpl.title,
              titleLower: tpl.title.toLowerCase(),
              description: `Recurring fixed-date post: ${tpl.title}`,
              pageName,
              category: tpl.category || 'other',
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
              scheduleAt,
              fixedTemplateId: templateId,
              fixedYear: year,
              createdAt: now,
              updatedAt: now,
              createdBy: 'scheduler',
            };
            const postCreated = await db.createDoc(`facebookPosts/${postId}`, postData);
            if (!postCreated) break;

            const campaignDoc = existingCampaign || (await db.getDoc<Record<string, unknown>>(campaignPath));
            const previousCount = Number((campaignDoc?.data as { postCount?: number } | undefined)?.postCount || 0);
            await db.setDoc(campaignPath, { postCount: previousCount + 1, updatedAt: now });
            await db.createDoc(`taskActivities/${randomId()}`, {
              taskId: '',
              campaignId,
              postId,
              action: 'fixed_post_created',
              actorUid: 'system',
              actorName: 'Scheduler',
              details: `Fixed-date post "${tpl.title}" created for ${year}.`,
              createdAt: now,
            });

            if (assignee && role.members.length) {
              const task = buildGeneratedTask({
                postId,
                post: {
                  campaignId,
                  campaignName,
                  title: tpl.title,
                  pageName,
                  category: tpl.category || 'other',
                  publicationDate: publication,
                  publicationTime,
                  publicationDateText: toDateInput(publication),
                  designInstructions: tpl.designInstructions || '',
                  captionRequirements: tpl.captionRequirements || '',
                  specialInstructions: tpl.specialInstructions || '',
                },
                role,
                member: role.members[0],
                settings,
                now,
                createdBy: 'scheduler',
              });
              const taskId = String(task.taskId);
              const taskCreated = await db.createDoc(`tasks/${taskId}`, task);
              if (taskCreated) {
                summary.createdTasks += 1;
                await db.createDoc(`taskActivities/${randomId()}`, {
                  taskId,
                  campaignId,
                  postId,
                  action: 'task_created',
                  actorUid: 'system',
                  actorName: 'Scheduler',
                  details: `Fixed-date task created automatically for ${assignee.name} (${roleName}).`,
                  createdAt: now,
                });
                const email = taskEmailFor('assigned', taskEmailData({ ...(task as unknown as TaskRecord), taskId }), origin);
                const result = await sendTaskEmailServer({
                  toEmail: assignee.email,
                  toName: assignee.name,
                  subject: email.subject,
                  html: email.html,
                  extra: { task_id: taskId, campaign_name: campaignName, task_title: String(task.title) },
                });
                const emailStatus = result.sent ? 'sent' : result.queued ? 'pending_dispatch' : 'failed';
                if (result.sent) summary.emailsSent += 1;
                else if (result.queued) summary.emailsQueued += 1;
                else summary.emailsFailed += 1;
                await db.setDoc(`tasks/${taskId}`, {
                  emailStatus,
                  emailProblem: result.problem || '',
                  emailSentAt: result.sent ? now : null,
                  updatedAt: now,
                });
                await db.createDoc(`notifications/${randomId()}`, {
                  taskId,
                  recipientUid: assignee.uid || assignee.memberId,
                  recipientEmail: assignee.email,
                  recipientName: assignee.name,
                  type: 'task_assigned',
                  subject: email.subject,
                  status: emailStatus,
                  problem: result.problem || '',
                  createdAt: now,
                  sentAt: result.sent ? now : null,
                });
              }
              await db.setDoc(`facebookPosts/${postId}`, { tasksCreated: true, status: 'tasks_created', updatedAt: now });
            }
          } catch (error) {
            summary.errors.push(`Fixed date ${tpl.title || templateId} (${year}): ${(error as Error)?.message || 'failed'}`);
          }
          break;
        }
      }
    } catch (error) {
      summary.errors.push(`Fixed-date scheduler: ${(error as Error)?.message || 'failed'}`);
    }

    if (settings.sendReminders) {
      const windowMs = Math.max(1, Number(settings.reminderHoursBefore) || 24) * 60 * 60 * 1000;
      const tasks = await db.listCollection<TaskRecord>('tasks');
      for (const { id: taskId, data: task } of tasks) {
        try {
          if (!task || task.reminderSentAt) continue;
          if (!['pending', 'in_progress', 'revision_requested'].includes(String(task.status))) continue;
          const deadline = asDate(task.deadline);
          if (!deadline) continue;
          const remaining = deadline.getTime() - now.getTime();
          if (remaining <= 0 || remaining > windowMs) continue;
          if (!task.assignedMemberEmail) continue;
          const email = taskEmailFor('reminder', taskEmailData({ ...task, taskId }), origin);
          const result = await sendTaskEmailServer({
            toEmail: task.assignedMemberEmail,
            toName: task.assignedMemberName,
            subject: email.subject,
            html: email.html,
            extra: { task_id: taskId, campaign_name: task.campaignName, task_title: task.title },
          });
          if (!result.sent) {
            if (!result.queued) {
              summary.emailsFailed += 1;
              await db.createDoc(`notifications/${randomId()}`, {
                taskId,
                recipientUid: task.assignedMemberUid || task.assignedMemberId,
                recipientEmail: task.assignedMemberEmail,
                recipientName: task.assignedMemberName,
                type: 'deadline_reminder',
                subject: email.subject,
                status: 'failed',
                problem: result.problem || '',
                createdAt: now,
                sentAt: null,
              });
            }
            continue;
          }
          summary.remindersSent += 1;
          await db.setDoc(`tasks/${taskId}`, { reminderSentAt: now, updatedAt: now });
          await db.createDoc(`notifications/${randomId()}`, {
            taskId,
            recipientUid: task.assignedMemberUid || task.assignedMemberId,
            recipientEmail: task.assignedMemberEmail,
            recipientName: task.assignedMemberName,
            type: 'deadline_reminder',
            subject: email.subject,
            status: 'sent',
            problem: '',
            createdAt: now,
            sentAt: now,
          });
        } catch (error) {
          summary.errors.push(`Reminder ${taskId}: ${(error as Error)?.message || 'failed'}`);
        }
      }
    }
  }

  await db
    .setDoc('taskSettings/global', {
      lastRunAt: now,
      lastRunSummary: {
        ranAt: summary.ranAt,
        paused: summary.paused,
        createdTasks: summary.createdTasks,
        emailsSent: summary.emailsSent,
        emailsQueued: summary.emailsQueued,
        emailsFailed: summary.emailsFailed,
        remindersSent: summary.remindersSent,
        processedPosts: summary.processedPosts,
        errors: summary.errors.slice(0, 5),
      },
    })
    .catch(() => undefined);

  return summary;
}

export function describeDeadline(value: Date | null): string {
  return value ? formatDateTime(value) : '—';
}
