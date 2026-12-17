'use client';

import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { FieldLabel, Notice, inputClass } from '@/components/tasks/TaskUI';
import { saveTaskSettings, type TaskSettings } from '@/lib/taskSystem';
import { formatDateTime } from '@/lib/taskCore';

export default function SettingsPanel({ settings, onSaved }: { settings: TaskSettings; onSaved: () => Promise<void> }) {
  const [preparationDays, setPreparationDays] = useState(String(settings.preparationDays));
  const [deadlineDaysBefore, setDeadlineDaysBefore] = useState(String(settings.deadlineDaysBefore));
  const [deadlineTime, setDeadlineTime] = useState(settings.deadlineTime || '18:00');
  const [autoSchedule, setAutoSchedule] = useState(settings.autoSchedule);
  const [sendReminders, setSendReminders] = useState(settings.sendReminders);
  const [reminderHoursBefore, setReminderHoursBefore] = useState(String(settings.reminderHoursBefore));
  const [adminEmail, setAdminEmail] = useState(settings.adminEmail || '');
  const [allowedExtensions, setAllowedExtensions] = useState((settings.allowedExtensions || []).join(', '));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setPreparationDays(String(settings.preparationDays));
    setDeadlineDaysBefore(String(settings.deadlineDaysBefore));
    setDeadlineTime(settings.deadlineTime || '18:00');
    setAutoSchedule(settings.autoSchedule);
    setSendReminders(settings.sendReminders);
    setReminderHoursBefore(String(settings.reminderHoursBefore));
    setAdminEmail(settings.adminEmail || '');
    setAllowedExtensions((settings.allowedExtensions || []).join(', '));
  }, [settings]);

  const handleSave = async () => {
    setError(null);
    setNotice(null);
    const prep = Number(preparationDays);
    const deadlineDays = Number(deadlineDaysBefore);
    const reminderHours = Number(reminderHoursBefore);
    if (!Number.isFinite(prep) || prep < 0 || prep > 30) {
      setError('Preparation days must be between 0 and 30.');
      return;
    }
    if (!Number.isFinite(deadlineDays) || deadlineDays < 0 || deadlineDays > 30) {
      setError('Deadline days before publication must be between 0 and 30.');
      return;
    }
    if (!Number.isFinite(reminderHours) || reminderHours < 1 || reminderHours > 720) {
      setError('Reminder hours must be between 1 and 720.');
      return;
    }
    if (adminEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail.trim())) {
      setError('Enter a valid admin email address or leave it blank.');
      return;
    }
    const ext = Array.from(new Set(allowedExtensions.split(/[,\s]+/).map((item) => item.trim().toLowerCase().replace(/^\./, '')).filter(Boolean)));
    setSaving(true);
    try {
      await saveTaskSettings({
        preparationDays: prep,
        deadlineDaysBefore: deadlineDays,
        deadlineTime: deadlineTime || '18:00',
        autoSchedule,
        sendReminders,
        reminderHoursBefore: reminderHours,
        adminEmail: adminEmail.trim(),
        allowedExtensions: ext,
      });
      setNotice('Task settings saved.');
      await onSaved();
    } catch (err) {
      setError((err as Error)?.message || 'Could not save task settings.');
    } finally {
      setSaving(false);
    }
  };

  const lastSummary = settings.lastRunSummary as
    | { ranAt?: string; paused?: boolean; createdTasks?: number; emailsSent?: number; emailsQueued?: number; emailsFailed?: number; remindersSent?: number; errors?: string[] }
    | undefined;

  return (
    <div className="space-y-5">
      <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5">
        <h2 className="text-lg font-bold text-[#141210]">Automatic Scheduling Settings</h2>
        <p className="mt-1 text-sm text-[#3a3530]">These settings control when tasks are created and when deadlines fall.</p>

        {error && <div className="mt-4"><Notice kind="error">{error}</Notice></div>}
        {notice && <div className="mt-4"><Notice kind="success">{notice}</Notice></div>}

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <label className="block">
            <FieldLabel>Preparation Period (days before publication)</FieldLabel>
            <input type="number" min={0} max={30} value={preparationDays} onChange={(e) => setPreparationDays(e.target.value)} className={inputClass} />
            <span className="mt-1 block text-[11px] text-[#6b6258]">Default 2: a 20 December post gets tasks created on 18 December.</span>
          </label>
          <label className="block">
            <FieldLabel>Deadline Offset (days before publication)</FieldLabel>
            <input type="number" min={0} max={30} value={deadlineDaysBefore} onChange={(e) => setDeadlineDaysBefore(e.target.value)} className={inputClass} />
            <span className="mt-1 block text-[11px] text-[#6b6258]">Design, caption and review deadlines. Page manager deadline is on the publication day.</span>
          </label>
          <label className="block">
            <FieldLabel>Default Deadline Time (Asia/Dhaka)</FieldLabel>
            <input type="time" value={deadlineTime} onChange={(e) => setDeadlineTime(e.target.value)} className={inputClass} />
          </label>
          <label className="block">
            <FieldLabel>Deadline Reminder (hours before deadline)</FieldLabel>
            <input type="number" min={1} max={720} value={reminderHoursBefore} onChange={(e) => setReminderHoursBefore(e.target.value)} className={inputClass} />
          </label>
          <label className="block">
            <FieldLabel>Admin Notification Email (optional)</FieldLabel>
            <input type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="admin@example.com" className={inputClass} />
            <span className="mt-1 block text-[11px] text-[#6b6258]">Used for admin notifications if you add one later.</span>
          </label>
          <label className="block">
            <FieldLabel>Allowed Submission File Extensions</FieldLabel>
            <input value={allowedExtensions} onChange={(e) => setAllowedExtensions(e.target.value)} placeholder="pdf, png, jpg, jpeg, webp, docx, xlsx, txt" className={inputClass} />
            <span className="mt-1 block text-[11px] text-[#6b6258]">Comma separated. Google Drive links and caption text are always allowed.</span>
          </label>
        </div>

        <div className="mt-5 space-y-2">
          <label className="flex cursor-pointer items-start gap-2 text-sm text-[#141210]">
            <input type="checkbox" checked={autoSchedule} onChange={(e) => setAutoSchedule(e.target.checked)} className="mt-1 h-4 w-4 accent-[#c94030]" />
            <span>
              <strong>Automatic two-day scheduling enabled</strong>
              <span className="mt-0.5 block text-xs text-[#6b6258]">When off, the scheduler pauses and tasks are only created manually or immediately on campaign confirmation.</span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 text-sm text-[#141210]">
            <input type="checkbox" checked={sendReminders} onChange={(e) => setSendReminders(e.target.checked)} className="mt-1 h-4 w-4 accent-[#c94030]" />
            <span>
              <strong>Send deadline reminder emails</strong>
              <span className="mt-0.5 block text-xs text-[#6b6258]">Reminders use the same EmailJS template. Server reminder delivery needs EMAILJS_PRIVATE_KEY.</span>
            </span>
          </label>
        </div>

        <div className="mt-5">
          <Button type="button" loading={saving} onClick={() => void handleSave()}><Save size={14} /> Save Settings</Button>
        </div>
      </div>

      <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5">
        <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-[#141210]">Scheduler Status</h3>
        {settings.lastRunAt ? (
          <div className="mt-2 text-sm text-[#3a3530]">
            <p>Last server scheduler run: <strong>{formatDateTime(settings.lastRunAt)}</strong></p>
            {lastSummary && (
              <p className="mt-1 font-mono text-[11px] text-[#6b6258]">
                {lastSummary.paused ? 'Paused' : 'Active'} · processed {lastSummary.createdTasks || 0} tasks · sent {lastSummary.emailsSent || 0} emails · queued {lastSummary.emailsQueued || 0} · failed {lastSummary.emailsFailed || 0} · reminders {lastSummary.remindersSent || 0}
              </p>
            )}
            {lastSummary?.errors && lastSummary.errors.length > 0 && <p className="mt-1 text-xs text-[#c72c2c]">Errors: {lastSummary.errors.join(' | ')}</p>}
          </div>
        ) : (
          <p className="mt-2 text-sm text-[#3a3530]">The server scheduler has not run yet. Use &quot;Run Scheduler Now&quot; on the dashboard, or wait for the Vercel Cron job.</p>
        )}
      </div>

      <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-5 text-xs leading-relaxed text-[#3a3530]">
        <h3 className="mb-2 font-mono text-xs font-bold uppercase tracking-wider text-[#141210]">Server Environment Checklist (Vercel)</h3>
        <ul className="list-inside list-disc space-y-1">
          <li><strong>Already reused:</strong> Firebase web config (built in) and EmailJS service/template/public key from <code>src/lib/clubEmail.ts</code>.</li>
          <li><strong>OPENROUTER_API_KEY</strong> (or <strong>OPENROUTER_API_KEY_2</strong>): required for AI schedule reading. Optional <strong>OPENROUTER_MODEL</strong>; default <code>openai/gpt-4o-mini</code>.</li>
          <li><strong>FIREBASE_SERVICE_ACCOUNT</strong>: required for the Cron scheduler and for creating member logins (Firebase console → Project settings → Service accounts → Generate new private key; paste the whole JSON).</li>
          <li><strong>CRON_SECRET</strong>: recommended. Vercel Cron sends it automatically as a Bearer token. Optional <strong>NEXT_PUBLIC_SITE_URL</strong> for links in emails.</li>
          <li><strong>EMAILJS_PRIVATE_KEY</strong>: optional. Needed only for emails sent by the server while nobody has the site open. Without it, automatic emails wait as &quot;pending_dispatch&quot; and the dashboard sends them from the browser using the existing EmailJS key.</li>
        </ul>
      </div>
    </div>
  );
}
