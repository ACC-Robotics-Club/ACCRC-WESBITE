/**
 * GET/POST /api/tasks/cron
 * Vercel Cron hits this route daily (see vercel.json). It creates due tasks
 * two days before each Facebook publication date, sends email reminders and
 * records notification status. It is idempotent: duplicate runs create nothing.
 *
 * Auth: Vercel sends `Authorization: Bearer $CRON_SECRET` when CRON_SECRET is
 * configured. An admin Firebase ID token is also accepted (manual "Run now").
 */
import { HttpError, requireAdmin } from '@/lib/server/firebaseRest';
import { runTaskScheduler, schedulerOrigin } from '@/lib/server/taskServer';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

async function handle(request: Request) {
  try {
    const secret = process.env.CRON_SECRET?.trim();
    const authHeader = request.headers.get('authorization') || '';
    const isCron = Boolean(secret && authHeader === `Bearer ${secret}`);
    if (!isCron) await requireAdmin(request);

    const url = new URL(request.url);
    const force = url.searchParams.get('force') === '1';
    const summary = await runTaskScheduler({ origin: schedulerOrigin(request), force });
    return Response.json({ ok: true, ...summary }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof HttpError) {
      return Response.json({ ok: false, error: error.message }, { status: error.status, headers: { 'Cache-Control': 'no-store' } });
    }
    console.error('Task scheduler failed.', error);
    return Response.json(
      { ok: false, error: (error as Error)?.message || 'Task scheduler failed.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function GET(request: Request) {
  return handle(request);
}

export async function POST(request: Request) {
  return handle(request);
}
