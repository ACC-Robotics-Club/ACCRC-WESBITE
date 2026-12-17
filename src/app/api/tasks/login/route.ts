/**
 * POST /api/tasks/login
 * Student sign-in with only their College ID (or Club ID / roll number).
 *
 * No password or email is asked from the member. The endpoint:
 * 1. Finds the linked login in `taskAccounts` by College ID, Club ID or roll number.
 * 2. If no login exists yet, finds the member in `registrations` by the same ID,
 *    creates the Firebase Auth account + `taskAccounts` link automatically.
 * 3. Returns a short-lived Firebase custom token that the browser exchanges for
 *    a normal member session.
 *
 * Body: { idNumber: string }
 */
import { FirestoreAdmin, HttpError, createAuthUser, createCustomToken, findAuthUserByEmail, readServiceAccount } from '@/lib/server/firebaseRest';

export const runtime = 'nodejs';
export const maxDuration = 30;

interface TaskAccountDoc {
  uid?: string;
  email?: string;
  name?: string;
  memberId?: string;
  collegeId?: string;
  clubId?: string;
  active?: boolean;
}

interface MembershipDoc {
  type?: string;
  name?: string;
  email?: string;
  clubId?: string;
  classSection?: string;
  collegeId?: string;
  rollNumber?: string;
  status?: string;
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function normalizeId(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '');
}

function isUsableEmail(value: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) && value.length <= 254;
}

export async function POST(request: Request) {
  try {
    let body: { idNumber?: string } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ ok: false, error: 'Invalid request.' }, 400);
    }
    const idNumber = String(body.idNumber || '').trim();
    const target = normalizeId(idNumber);
    if (!target) return json({ ok: false, error: 'Enter your College ID.' }, 400);

    let account;
    try {
      account = readServiceAccount();
    } catch {
      return json(
        {
          ok: false,
          error: 'College ID sign-in is not set up on the server yet. Ask the SKRC admin to add FIREBASE_SERVICE_ACCOUNT in Vercel, then try again.',
        },
        503,
      );
    }

    const db = new FirestoreAdmin(account);
    const taskAccounts = await db.listCollection<TaskAccountDoc>('taskAccounts', 1000);
    const now = new Date();

    // 1) Already linked member login?
    const matchedAccounts = new Map<string, TaskAccountDoc>();
    for (const { id, data } of taskAccounts) {
      if (data.active === false) continue;
      const ids = [normalizeId(data.collegeId), normalizeId(data.clubId)].filter(Boolean);
      if (!ids.includes(target)) continue;
      const key = data.uid || id;
      matchedAccounts.set(key, { ...data, uid: data.uid || id });
    }

    if (matchedAccounts.size > 1) {
      return json(
        { ok: false, error: 'This ID matches more than one task account. Ask the SKRC admin to fix the duplicate IDs in Member Directory.' },
        409,
      );
    }

    let uid = '';
    if (matchedAccounts.size === 1) {
      const matched = [...matchedAccounts.values()][0];
      uid = String(matched.uid || '');
      if (!uid) {
        const email = String(matched.email || '').trim().toLowerCase();
        const authUser = email ? await findAuthUserByEmail(account, email) : null;
        uid = authUser?.localId || '';
      }
      if (!uid) {
        // Linked record exists but the Auth user is gone. Recreate it from the stored email.
        const rawEmail = String(matched.email || '').trim().toLowerCase();
        const email = isUsableEmail(rawEmail) ? rawEmail : `member-${target}@members.accrcbd.com`;
        const created = await createAuthUser(account, email, `${crypto.randomUUID()}Aa1!`, String(matched.name || 'SKRC Member'));
        uid = created.localId;
        await db.setDoc(`taskAccounts/${uid}`, { ...matched, uid, updatedAt: now }, true);
      }
    } else {
      // 2) No linked login yet: look in the membership records and create the login automatically.
      const registrations = await db.listCollection<MembershipDoc>('registrations', 1000);
      const matches = registrations.filter(({ id, data }) => {
        if (data.type !== 'membership') return false;
        if (data.status === 'rejected') return false;
        const ids = [normalizeId(data.collegeId), normalizeId(data.rollNumber), normalizeId(id), normalizeId(data.clubId)].filter(Boolean);
        return ids.includes(target);
      });

      if (matches.length === 0) {
        return json(
          { ok: false, error: 'No member found with this ID. Check your College ID or Club ID, or ask the SKRC admin to check your membership record.' },
          404,
        );
      }

      const distinctEmails = new Set(matches.map(({ data }) => String(data.email || '').trim().toLowerCase()));
      if (matches.length > 1 && distinctEmails.size > 1) {
        return json(
          { ok: false, error: 'This ID matches more than one member record. Ask the SKRC admin to fix the duplicate ID in the member list.' },
          409,
        );
      }

      const { id: memberId, data: member } = matches[0];
      const name = String(member.name || '').trim() || 'SKRC Member';
      const rawEmail = String(member.email || '').trim().toLowerCase();
      const email = isUsableEmail(rawEmail) ? rawEmail : `member-${target}@members.accrcbd.com`;

      let authUser = await findAuthUserByEmail(account, email);
      if (!authUser) {
        authUser = await createAuthUser(account, email, `${crypto.randomUUID()}Aa1!`, name);
      }
      uid = authUser.localId;

      await db.setDoc(
        `taskAccounts/${uid}`,
        {
          uid,
          email,
          name,
          memberId,
          clubId: String(member.clubId || ''),
          classSection: String(member.classSection || ''),
          collegeId: String(member.collegeId || member.rollNumber || idNumber),
          role: 'member',
          active: true,
          provisionedBy: 'id-login',
          updatedAt: now,
        },
        true,
      );
    }

    const customToken = await createCustomToken(account, uid);
    return json({ ok: true, customToken });
  } catch (error) {
    if (error instanceof HttpError) return json({ ok: false, error: error.message }, error.status);
    console.error('Member ID sign-in failed.', error);
    return json({ ok: false, error: 'Sign in failed. Please try again.' }, 500);
  }
}

/** GET: tells the login page whether College ID sign-in is configured. */
export async function GET() {
  let configured = false;
  try {
    readServiceAccount();
    configured = true;
  } catch {
    configured = false;
  }
  return json({ ok: true, configured });
}
