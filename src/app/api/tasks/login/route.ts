/**
 * POST /api/tasks/login
 * Student sign-in with their College ID (or Club ID / roll number) and a
 * trusted browser. No password or email is asked from the member.
 *
 * 1. Finds the member login in `taskAccounts` by ID, or creates it from the
 *    membership record (`registrations`) on first use.
 * 2. Checks that this browser has been approved for this member in `taskDevices`.
 *    A new browser creates a pending approval request for the admin.
 * 3. Returns a short-lived Firebase custom token that the browser exchanges for
 *    a normal member session.
 *
 * Body: { idNumber: string, deviceToken: string, deviceLabel?: string }
 */
import {
  FirestoreAdmin,
  HttpError,
  createAuthUser,
  createCustomToken,
  findAuthUserByEmail,
  readServiceAccount,
} from '@/lib/server/firebaseRest';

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

interface TaskDeviceDoc {
  uid?: string;
  memberId?: string;
  name?: string;
  email?: string;
  deviceLabel?: string;
  status?: 'pending' | 'approved' | 'rejected';
  requestedAt?: Date;
  lastUsedAt?: Date;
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

/** Hashes the browser token with the member uid, so one browser cannot reuse a token for another ID. */
async function deviceDocId(deviceToken: string, uid: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${deviceToken}:${uid}`));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function POST(request: Request) {
  try {
    let body: { idNumber?: string; deviceToken?: string; deviceLabel?: string } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return json({ ok: false, error: 'Invalid request.' }, 400);
    }
    const idNumber = String(body.idNumber || '').trim();
    const target = normalizeId(idNumber);
    const deviceToken = String(body.deviceToken || '').trim();
    const deviceLabel = String(body.deviceLabel || '').trim().slice(0, 100) || 'Unknown browser';
    if (!target) return json({ ok: false, error: 'Enter your College ID.' }, 400);
    if (deviceToken.length < 20 || deviceToken.length > 200) {
      return json({ ok: false, error: 'This browser could not be verified. Reload the login page and try again.' }, 400);
    }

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
    let memberName = '';
    let memberEmail = '';
    let memberId = '';

    if (matchedAccounts.size === 1) {
      const matched = [...matchedAccounts.values()][0];
      uid = String(matched.uid || '');
      memberName = String(matched.name || '').trim() || 'SKRC Member';
      memberEmail = String(matched.email || '').trim().toLowerCase();
      memberId = String(matched.memberId || '');
      if (!uid) {
        const authUser = memberEmail ? await findAuthUserByEmail(account, memberEmail) : null;
        uid = authUser?.localId || '';
      }
      if (!uid) {
        // Linked record exists but the Auth user is gone. Recreate it from the stored email.
        const email = isUsableEmail(memberEmail) ? memberEmail : `member-${target}@members.accrcbd.com`;
        const created = await createAuthUser(account, email, `${crypto.randomUUID()}Aa1!`, memberName);
        uid = created.localId;
        await db.setDoc(`taskAccounts/${uid}`, { ...matched, uid, updatedAt: now }, true);
      }
    } else {
      // 2) No linked login yet: look in membership records and create the login automatically.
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

      const { id: regId, data: member } = matches[0];
      memberId = regId;
      memberName = String(member.name || '').trim() || 'SKRC Member';
      const rawEmail = String(member.email || '').trim().toLowerCase();
      memberEmail = isUsableEmail(rawEmail) ? rawEmail : `member-${target}@members.accrcbd.com`;

      let authUser = await findAuthUserByEmail(account, memberEmail);
      if (!authUser) {
        authUser = await createAuthUser(account, memberEmail, `${crypto.randomUUID()}Aa1!`, memberName);
      }
      uid = authUser.localId;

      await db.setDoc(
        `taskAccounts/${uid}`,
        {
          uid,
          email: memberEmail,
          name: memberName,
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

    // 3) Trusted-device check. The member's ID alone is not enough on a new browser.
    const deviceId = await deviceDocId(deviceToken, uid);
    const devicePath = `taskDevices/${deviceId}`;
    const existingDevice = await db.getDoc<TaskDeviceDoc>(devicePath);

    if (!existingDevice) {
      await db.setDoc(
        devicePath,
        {
          uid,
          memberId,
          name: memberName,
          email: memberEmail,
          deviceLabel,
          status: 'pending',
          requestedAt: now,
          lastUsedAt: now,
        },
        false,
      );
      return json(
        {
          ok: false,
          code: 'device_new',
          error: 'This is a new browser. Ask the SKRC admin to approve this device from Admin → Task Management → Member Directory → Device Approvals. After approval, press Sign In again.',
        },
        403,
      );
    }

    if (existingDevice.data.status === 'approved' && existingDevice.data.uid === uid) {
      await db.setDoc(devicePath, { lastUsedAt: now }, true);
    } else if (existingDevice.data.status === 'pending') {
      await db.setDoc(devicePath, { lastUsedAt: now }, true);
      return json(
        {
          ok: false,
          code: 'device_pending',
          error: 'This browser is still waiting for admin approval. Ask the SKRC admin to approve it in Admin → Task Management → Member Directory → Device Approvals, then press Sign In again.',
        },
        403,
      );
    } else if (existingDevice.data.status === 'approved' && existingDevice.data.uid !== uid) {
      await db.setDoc(devicePath, { uid, memberId, name: memberName, email: memberEmail, deviceLabel, status: 'pending', requestedAt: now, lastUsedAt: now }, true);
      return json(
        {
          ok: false,
          code: 'device_new',
          error: 'This browser is linked to another member. Ask the SKRC admin to approve it for your ID in Member Directory → Device Approvals, then press Sign In again.',
        },
        403,
      );
    } else {
      return json(
        {
          ok: false,
          code: 'device_blocked',
          error: 'This browser is not approved for this ID. Ask the SKRC admin to approve it in Admin → Task Management → Member Directory → Device Approvals.',
        },
        403,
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
