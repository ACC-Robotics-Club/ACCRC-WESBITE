/**
 * POST /api/tasks/members/credentials
 * Admin-only. Creates (or resets) a random password for each accepted member
 * login and returns the list so the admin's browser can email each member
 * their login details through EmailJS. Passwords are never stored or logged
 * on the server.
 *
 * Body: { memberIds?: string[] }  (omit to do every accepted member)
 */
import {
  FirestoreAdmin,
  HttpError,
  createAuthUser,
  findAuthUserByEmail,
  identityRequest,
  readServiceAccount,
  requireAdmin,
} from '@/lib/server/firebaseRest';

export const runtime = 'nodejs';
export const maxDuration = 60;

interface MembershipDoc {
  type?: string;
  name?: string;
  email?: string;
  clubId?: string;
  classSection?: string;
  collegeId?: string;
  status?: string;
}

interface Credential {
  memberId: string;
  name: string;
  email: string;
  clubId: string;
  password: string;
}

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

function makePassword(): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    const password = Array.from(bytes, (byte) => ALPHA[byte % ALPHA.length]).join('');
    if (/[A-Z]/.test(password) && /[a-z]/.test(password) && /[0-9]/.test(password)) return password;
  }
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
    const account = readServiceAccount();
    const db = new FirestoreAdmin(account);

    let body: { memberIds?: string[] } = {};
    try {
      body = (await request.json()) as { memberIds?: string[] };
    } catch {
      body = {};
    }
    const onlyIds = Array.isArray(body.memberIds) && body.memberIds.length ? new Set(body.memberIds) : null;

    const memberships = await db.queryField<MembershipDoc>('registrations', 'type', 'membership');
    const byEmail = new Map<string, { memberId: string; data: MembershipDoc }>();
    for (const { id, data } of memberships) {
      if (data.status === 'rejected') continue;
      if (onlyIds && !onlyIds.has(id)) continue;
      const email = (data.email || '').trim().toLowerCase();
      if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) continue;
      const existing = byEmail.get(email);
      if (!existing || (!existing.data.clubId && data.clubId)) byEmail.set(email, { memberId: id, data });
    }

    const now = new Date();
    const credentials: Credential[] = [];
    const failures: Array<{ name: string; email: string; problem: string }> = [];

    for (const [email, { memberId, data }] of byEmail) {
      const name = (data.name || '').trim() || 'SKRC Member';
      try {
        const password = makePassword();
        let authUser = await findAuthUserByEmail(account, email);
        if (authUser?.localId) {
          const update = await identityRequest<{ error?: { message?: string } }>(account, 'accounts:update', {
            localId: authUser.localId,
            password,
            displayName: name,
          });
          if (!update.ok) throw new Error(update.data?.error?.message || `Could not update password (${update.status}).`);
        } else {
          authUser = await createAuthUser(account, email, password, name);
        }
        if (!authUser?.localId) throw new Error('Firebase Auth did not return a user ID.');

        const uid = authUser.localId;
        await db.setDoc(
          `taskAccounts/${uid}`,
          {
            uid,
            email,
            name,
            memberId,
            clubId: data.clubId || '',
            classSection: data.classSection || '',
            collegeId: data.collegeId || '',
            role: 'member',
            active: true,
            updatedAt: now,
          },
          true,
        );
        credentials.push({ memberId, name, email, clubId: data.clubId || '', password });
      } catch (error) {
        failures.push({ name, email, problem: (error as Error)?.message || 'Could not create the login.' });
      }
    }

    return json({ ok: true, credentials, failures });
  } catch (error) {
    if (error instanceof HttpError) return json({ ok: false, error: error.message }, error.status);
    console.error('Member login credential generation failed.', error);
    return json({ ok: false, error: 'Could not prepare member logins.' }, 500);
  }
}
