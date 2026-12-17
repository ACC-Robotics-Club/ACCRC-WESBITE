/**
 * POST /api/tasks/members
 * Admin-only. Creates Firebase Authentication accounts for existing accepted
 * SKRC members (from the existing `registrations` collection), links them in
 * `taskAccounts/{uid}`, and sends each member a password-reset email so they
 * can set their own password. Existing logins are linked, never duplicated.
 */
import {
  HttpError,
  FirestoreAdmin,
  createAuthUser,
  findAuthUserByEmail,
  identityRequest,
  readServiceAccount,
  requireAdmin,
  sendPasswordReset,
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

interface TaskAccountDoc {
  uid?: string;
  email?: string;
  name?: string;
  memberId?: string;
  clubId?: string;
}

interface ProvisionResult {
  memberId: string;
  name: string;
  email: string;
  status: 'provisioned' | 'linked' | 'exists' | 'failed' | 'no_email';
  uid?: string;
  problem?: string;
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: Request) {
  try {
    const admin = await requireAdmin(request);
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
    const accounts = await db.listCollection<TaskAccountDoc>('taskAccounts', 1000);
    const byEmail = new Map<string, TaskAccountDoc>();
    for (const item of accounts) {
      if (item.data.email) byEmail.set(item.data.email.toLowerCase(), item.data);
    }

    const results: ProvisionResult[] = [];
    const now = new Date();

    for (const { id: memberId, data: member } of memberships) {
      if (onlyIds && !onlyIds.has(memberId)) continue;
      if (member.status === 'rejected') continue;
      const name = (member.name || '').trim() || 'SKRC Member';
      const email = (member.email || '').trim().toLowerCase();
      if (!email) {
        results.push({ memberId, name, email: '', status: 'no_email' });
        continue;
      }
      if (byEmail.has(email)) {
        const existing = byEmail.get(email)!;
        results.push({ memberId, name, email, status: 'exists', uid: existing.uid });
        continue;
      }

      try {
        let authUser = await findAuthUserByEmail(account, email);
        let status: ProvisionResult['status'] = 'linked';
        if (!authUser) {
          const randomPassword = `${crypto.randomUUID()}Aa1!`;
          authUser = await createAuthUser(account, email, randomPassword, name);
          status = 'provisioned';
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
            clubId: member.clubId || '',
            classSection: member.classSection || '',
            collegeId: member.collegeId || '',
            role: 'member',
            active: true,
            provisionedBy: admin.uid,
            updatedAt: now,
          },
          true,
        );

        let resetSent = false;
        if (status === 'provisioned') {
          resetSent = await sendPasswordReset(account, email).catch(() => false);
        }
        results.push({
          memberId,
          name,
          email,
          status,
          uid,
          problem: status === 'provisioned' && !resetSent ? 'Account created, but the password-set email could not be sent. Ask the member to use "Forgot password".' : undefined,
        });
      } catch (error) {
        results.push({
          memberId,
          name,
          email,
          status: 'failed',
          problem: (error as Error)?.message || 'Could not create the login.',
        });
      }
    }

    return json({
      ok: true,
      summary: {
        total: results.length,
        provisioned: results.filter((r) => r.status === 'provisioned').length,
        linked: results.filter((r) => r.status === 'linked').length,
        exists: results.filter((r) => r.status === 'exists').length,
        failed: results.filter((r) => r.status === 'failed').length,
      },
      results,
    });
  } catch (error) {
    if (error instanceof HttpError) return json({ ok: false, error: error.message }, error.status);
    console.error('Member login provisioning failed.', error);
    return json({ ok: false, error: (error as Error)?.message || 'Member login provisioning failed.' }, 500);
  }
}

/** GET: reports whether provisioning is possible and lists linked logins. */
export async function GET(request: Request) {
  try {
    await requireAdmin(request);
    const account = readServiceAccount();
    const db = new FirestoreAdmin(account);
    const accounts = await db.listCollection<TaskAccountDoc>('taskAccounts', 1000);
    return json({ ok: true, configured: true, accounts: accounts.map((a) => ({ uid: a.id, email: a.data.email, name: a.data.name, memberId: a.data.memberId })) });
  } catch (error) {
    if (error instanceof HttpError) {
      return json({ ok: false, configured: error.status !== 503, error: error.message }, error.status);
    }
    return json({ ok: false, error: 'Could not load member logins.' }, 500);
  }
}

// Keeps the unused import intentional for future admin-only account repairs.
void identityRequest;
