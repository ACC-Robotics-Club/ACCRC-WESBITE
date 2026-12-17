/**
 * GET /api/tasks/directory
 * Minimal member directory for the task manager UI (assigning/reassigning
 * tasks). Allowed for admins and the shared task manager account
 * (task@accrcbd.com). Members of the task team stay read-only.
 */
import {
  FirestoreAdmin,
  HttpError,
  bearerToken,
  readServiceAccount,
  verifyFirebaseToken,
} from '@/lib/server/firebaseRest';
import { TASK_SHARED_VIEWER_EMAIL } from '@/lib/taskCore';

export const runtime = 'nodejs';

interface MembershipDoc {
  type?: string;
  name?: string;
  email?: string;
  clubId?: string;
  classSection?: string;
  collegeId?: string;
  rollNumber?: string;
  status?: string;
  uid?: string;
}

interface TaskAccountDoc {
  uid?: string;
  email?: string;
  name?: string;
  clubId?: string;
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function GET(request: Request) {
  try {
    const token = await verifyFirebaseToken(bearerToken(request));
    const callerEmail = (token.email || '').toLowerCase();
    if (!token.admin && callerEmail !== TASK_SHARED_VIEWER_EMAIL) {
      throw new HttpError(403, 'Only task managers can load the member directory.');
    }

    const account = readServiceAccount();
    const db = new FirestoreAdmin(account);
    const [memberships, accounts] = await Promise.all([
      db.queryField<MembershipDoc>('registrations', 'type', 'membership'),
      db.listCollection<TaskAccountDoc>('taskAccounts', 1000),
    ]);

    const accountsByEmail = new Map<string, TaskAccountDoc>();
    for (const item of accounts) {
      if (item.data.email) accountsByEmail.set(item.data.email.toLowerCase(), item.data);
    }

    const byEmail = new Map<string, {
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
    }>();
    for (const { id, data } of memberships) {
      if (data.status === 'rejected') continue;
      const email = String(data.email || '').trim().toLowerCase();
      if (!email) continue;
      const linked = accountsByEmail.get(email);
      const record = {
        id,
        uid: linked?.uid || (typeof data.uid === 'string' ? data.uid : undefined),
        name: String(data.name || linked?.name || 'Unnamed member'),
        email,
        clubId: String(data.clubId || linked?.clubId || ''),
        classSection: String(data.classSection || ''),
        collegeId: String(data.collegeId || data.rollNumber || ''),
        whatsapp: '',
        status: (data.status === 'accepted' ? 'accepted' : data.status === 'pending' ? 'pending' : 'other') as 'accepted' | 'pending' | 'other',
        hasLogin: Boolean(linked),
      };
      const existing = byEmail.get(email);
      if (!existing || (!existing.clubId && record.clubId)) byEmail.set(email, record);
    }

    const members = Array.from(byEmail.values()).sort((a, b) => a.name.localeCompare(b.name));
    return json({ ok: true, members });
  } catch (error) {
    if (error instanceof HttpError) return json({ ok: false, error: error.message }, error.status);
    console.error('Could not load the member directory.', error);
    return json({ ok: false, error: 'Could not load the member directory.' }, 500);
  }
}
