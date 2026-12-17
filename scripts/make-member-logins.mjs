#!/usr/bin/env node
/**
 * Creates Firebase Auth logins with random passwords for accepted members and
 * links them in `taskAccounts/{uid}`, so they can sign in at /member/login/.
 *
 * Usage:
 *   node scripts/make-member-logins.mjs <membership.csv> [--send] [--only=email]
 *
 * Reads FIREBASE_SERVICE_ACCOUNT from the environment or .env.local.
 * Writes member-logins.csv (name, email, club ID, password) in the project root.
 * --send also emails each member their login details through EmailJS; it needs
 * EMAILJS_PRIVATE_KEY in the environment. Without --send, share the CSV yourself.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = process.cwd();
const args = process.argv.slice(2);
const csvPath = args.find((a) => !a.startsWith('--'));
const send = args.includes('--send');
const only = (args.find((a) => a.startsWith('--only=')) || '').slice('--only='.length).trim().toLowerCase();
const outPath = path.join(root, 'member-logins.csv');

if (!csvPath) {
  console.error('Usage: node scripts/make-member-logins.mjs <membership.csv> [--send] [--only=email]');
  process.exit(1);
}

/* ─── Load environment ─── */
const envText = fs.existsSync(path.join(root, '.env.local')) ? fs.readFileSync(path.join(root, '.env.local'), 'utf8') : '';
const env = { ...process.env };
for (const line of envText.split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
  if (m && !env[m[1]]) env[m[1]] = m[2];
}
const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT || '{}');
if (!sa.project_id || !sa.client_email || !sa.private_key) {
  console.error('FIREBASE_SERVICE_ACCOUNT is missing. Add it to .env.local or the environment.');
  process.exit(1);
}

/* ─── Google access token (uses Google's clock, not the local PC clock) ─── */
const b64u = (b) => Buffer.from(b).toString('base64url');
const tokenRes = await fetch('https://oauth2.googleapis.com/token', { method: 'HEAD' });
const now = Math.floor(new Date(tokenRes.headers.get('date') || Date.now()).getTime() / 1000) - 5;
const header = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
const claims = b64u(JSON.stringify({
  iss: sa.client_email,
  scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/cloud-platform',
  aud: 'https://oauth2.googleapis.com/token',
  iat: now,
  exp: now + 3600,
}));
const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${claims}`), sa.private_key).toString('base64url');
const tokRes = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${sig}` }),
});
const tok = await tokRes.json();
if (!tok.access_token) {
  console.error('Could not get a Google token:', tokRes.status, tok.error_description || tok.error || '');
  process.exit(1);
}
const accessToken = tok.access_token;
const fb = `https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}`;
const fsBase = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;

const authHeaders = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

async function identity(pathname, body) {
  const res = await fetch(`${fb}/${pathname}`, { method: 'POST', headers: authHeaders, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

/* ─── CSV parser (markdown pipe table or normal comma CSV) ─── */
function parseTable(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const isPipe = lines[0].trim().startsWith('|');
  const splitLine = isPipe
    ? (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
    : (line) => {
        const out = [];
        let cur = '';
        let quoted = false;
        for (let i = 0; i < line.length; i += 1) {
          const ch = line[i];
          if (quoted) {
            if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
            else if (ch === '"') quoted = false;
            else cur += ch;
          } else if (ch === '"') quoted = true;
          else if (ch === ',') { out.push(cur.trim()); cur = ''; }
          else cur += ch;
        }
        out.push(cur.trim());
        return out;
      };
  const rows = lines.map(splitLine).filter((row) => !row.every((c) => /^:?-{2,}:?$/.test(c) || c === ''));
  const headers = rows.shift().map((h) => h.toLowerCase());
  return rows.map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i] || ''])));
}

const rows = parseTable(fs.readFileSync(path.resolve(csvPath), 'utf8'));
const pick = (row, ...names) => {
  for (const n of names) {
    const key = Object.keys(row).find((k) => k.replace(/\s+/g, ' ').trim() === n || k.startsWith(n));
    if (key && row[key]) return row[key].trim();
  }
  return '';
};

/* Keep accepted members with a usable email; one login per email. */
const byEmail = new Map();
for (const row of rows) {
  const status = pick(row, 'status').toLowerCase();
  if (status && status !== 'accepted') continue;
  const email = pick(row, 'email').toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) continue;
  const member = {
    email,
    name: pick(row, 'name') || 'SKRC Member',
    clubId: pick(row, 'club id', 'clubid'),
    collegeId: pick(row, 'college id', 'collegeid'),
    classSection: pick(row, 'class / section', 'class'),
    whatsapp: pick(row, 'whatsapp'),
  };
  const existing = byEmail.get(email);
  if (!existing || (!existing.clubId && member.clubId)) byEmail.set(email, member);
}
const members = [...byEmail.values()]
  .filter((m) => !only || m.email === only)
  .sort((a, b) => a.name.localeCompare(b.name));
console.log(`Members to provision: ${members.length}`);

/* ─── Existing membership records (for memberId linking) ─── */
const regRes = await fetch(`${fsBase}:runQuery`, {
  method: 'POST',
  headers: authHeaders,
  body: JSON.stringify({
    structuredQuery: {
      from: [{ collectionId: 'registrations' }],
      where: { fieldFilter: { field: { fieldPath: 'type' }, op: 'EQUAL', value: { stringValue: 'membership' } } },
    },
  }),
});
const regRows = (await regRes.json()).filter((r) => r.document).map((r) => ({
  id: r.document.name.split('/').pop(),
  email: (r.document.fields?.email?.stringValue || '').trim().toLowerCase(),
  clubId: (r.document.fields?.clubId?.stringValue || '').trim().toUpperCase(),
  status: r.document.fields?.status?.stringValue || '',
}));
const regByEmail = new Map();
for (const r of regRows) {
  if (!r.email) continue;
  const prev = regByEmail.get(r.email);
  if (!prev || (!prev.clubId && r.clubId)) regByEmail.set(r.email, r);
}

/* ─── Password generator: 10 clear characters, mixed case + digit ─── */
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function makePassword() {
  for (;;) {
    let p = '';
    for (let i = 0; i < 10; i += 1) p += ALPHA[crypto.randomInt(ALPHA.length)];
    if (/[A-Z]/.test(p) && /[a-z]/.test(p) && /[0-9]/.test(p)) return p;
  }
}

const toValue = (value) => {
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') return { integerValue: String(value) };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  return { stringValue: String(value ?? '') };
};

async function setAccountDoc(uid, data) {
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toValue(v)]));
  const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const res = await fetch(`${fsBase}/taskAccounts/${uid}?${mask}`, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`Firestore write failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
}

/* ─── Email via EmailJS (only when --send is given) ─── */
const emailjs = {
  serviceId: env.EMAILJS_SERVICE_ID || env.NEXT_PUBLIC_EMAILJS_SERVICE_ID || 'service_lr2nwbb',
  templateId: env.EMAILJS_TEMPLATE_ID || env.NEXT_PUBLIC_EMAILJS_TEMPLATE_ID || 'template_xwvt34m',
  publicKey: env.EMAILJS_PUBLIC_KEY || env.NEXT_PUBLIC_EMAILJS_PUBLIC_KEY || 'E1sdmb3CYhQKFPP4b',
  privateKey: env.EMAILJS_PRIVATE_KEY || '',
};

function loginEmailHtml(member, password) {
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return `<div style="font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#141210;font-size:15px;line-height:1.6">
<p>Hello ${esc(member.name)},</p>
<p>Your ACCRC / SKRC Task Management account is ready.</p>
<table cellpadding="6" cellspacing="0" style="border:1px solid #cfc9bc;border-radius:8px;margin:12px 0">
<tr><td style="color:#6b6258">Login page</td><td><a href="https://www.accrcbd.com/member/login/">www.accrcbd.com/member/login/</a></td></tr>
<tr><td style="color:#6b6258">Email</td><td><b>${esc(member.email)}</b></td></tr>
<tr><td style="color:#6b6258">Password</td><td><b>${esc(password)}</b></td></tr>
${member.clubId ? `<tr><td style="color:#6b6258">Club ID</td><td>${esc(member.clubId)}</td></tr>` : ''}
</table>
<p>Keep this password private. You can change it with <b>Forgot password</b> on the login page.</p>
<p>ACCRC — Adamjee Cantonment College Robotics Club</p>
</div>`;
}

async function sendEmail(member, password) {
  const body = {
    service_id: emailjs.serviceId,
    template_id: emailjs.templateId,
    user_id: emailjs.publicKey,
    ...(emailjs.privateKey ? { accessToken: emailjs.privateKey } : {}),
    template_params: {
      to_email: member.email,
      to_name: member.name,
      subject: 'Your SKRC Task Management login details',
      message_html: loginEmailHtml(member, password),
    },
  };
  const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) return { sent: false, problem: `EmailJS ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}` };
  return { sent: true };
}

/* ─── Provision ─── */
const results = [];
for (const member of members) {
  try {
    const lookup = await identity('accounts:lookup', { email: [member.email] });
    let uid = lookup.data?.users?.[0]?.localId || '';
    const password = makePassword();
    let status = 'created';
    if (uid) {
      const upd = await identity('accounts:update', { localId: uid, password, displayName: member.name });
      if (!upd.ok) throw new Error(`Auth password update failed (${upd.status}): ${upd.data?.error?.message || ''}`);
      status = 'password-reset';
    } else {
      const created = await identity('accounts', { email: member.email, password, displayName: member.name, emailVerified: false, disabled: false });
      if (!created.ok || !created.data?.localId) throw new Error(`Auth create failed (${created.status}): ${created.data?.error?.message || ''}`);
      uid = created.data.localId;
    }

    const reg = regByEmail.get(member.email);
    await setAccountDoc(uid, {
      uid,
      email: member.email,
      name: member.name,
      memberId: reg?.id || '',
      clubId: member.clubId,
      classSection: member.classSection,
      collegeId: member.collegeId,
      role: 'member',
      active: true,
      provisionedBy: 'csv-password',
      updatedAt: new Date(),
    });

    let mail = '';
    if (send) {
      const sent = await sendEmail(member, password);
      mail = sent.sent ? 'sent' : `email-failed: ${sent.problem}`;
      if (!sent.sent) console.warn(`  email to ${member.email} failed: ${sent.problem}`);
      await new Promise((r) => setTimeout(r, 350));
    }
    results.push({ ...member, uid, password, status, mail });
    console.log(`  ok ${member.email} (${member.name}) ${status}${mail ? ` · ${mail}` : ''}`);
  } catch (error) {
    results.push({ ...member, uid: '', password: '', status: `failed: ${error.message}`, mail: '' });
    console.error(`  FAIL ${member.email}: ${error.message}`);
  }
}

const csvEscape = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const lines = [['Name', 'Email', 'Club ID', 'Password', 'UID', 'Status', 'Email sent'].join(',')];
for (const r of results) lines.push([r.name, r.email, r.clubId, r.password, r.uid, r.status, r.mail].map(csvEscape).join(','));
fs.writeFileSync(outPath, `${lines.join('\r\n')}\r\n`, 'utf8');

const failed = results.filter((r) => r.status.startsWith('failed'));
console.log(`\nDone. ${results.length - failed.length} ok, ${failed.length} failed.`);
console.log(`Login list written to ${outPath} (not committed to git).`);
if (send && results.some((r) => r.mail.startsWith('email-failed'))) console.log('Some emails failed. Add EMAILJS_PRIVATE_KEY to send them from the server, or share member-logins.csv yourself.');
if (failed.length) process.exitCode = 1;
