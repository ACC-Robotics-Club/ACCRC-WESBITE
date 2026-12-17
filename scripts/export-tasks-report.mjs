import fs from 'node:fs';
import crypto from 'node:crypto';

const envText = fs.readFileSync('.env.local', 'utf8');
const line = envText.split(/\r?\n/).find((l) => l.startsWith('FIREBASE_SERVICE_ACCOUNT='));
const sa = JSON.parse(line.slice('FIREBASE_SERVICE_ACCOUNT='.length).replace(/^"|"$/g, ''));
const b64u = (b) => Buffer.from(b).toString('base64url');
const hdr = await fetch('https://oauth2.googleapis.com/token', { method: 'HEAD' });
const now = Math.floor(new Date(hdr.headers.get('date')).getTime() / 1000) - 5;
const header = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
const claims = b64u(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${claims}`), sa.private_key).toString('base64url');
const tokRes = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${sig}` }) });
const tok = await tokRes.json();
const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;
const headers = { Authorization: `Bearer ${tok.access_token}` };

async function listAll(coll) {
  const out = [];
  let pageToken = '';
  do {
    const res = await fetch(`${base}/${coll}?pageSize=300${pageToken ? `&pageToken=${pageToken}` : ''}`, { headers });
    const data = await res.json();
    for (const doc of data.documents || []) out.push({ id: doc.name.split('/').pop(), fields: doc.fields || {} });
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return out;
}
const val = (v) => {
  if (!v) return '';
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return v.integerValue;
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return '';
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(val).join('; ');
  if ('mapValue' in v) return JSON.stringify(Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, val(x)])));
  return '';
};
const tasks = await listAll('tasks');
const submissions = await listAll('taskSubmissions');
const accounts = await listAll('taskAccounts');
console.log('tasks', tasks.length, 'submissions', submissions.length, 'accounts', accounts.length);
const subByTask = new Map();
for (const s of submissions) {
  const f = Object.fromEntries(Object.entries(s.fields).map(([k, v]) => [k, val(v)]));
  const list = subByTask.get(f.taskId) || [];
  list.push(f);
  subByTask.set(f.taskId, list);
}
const esc = (v) => (/[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v || ''));
const cols = ['Task ID', 'Title', 'Campaign', 'Post Title', 'Assigned To', 'Assigned Email', 'Role', 'Deadline', 'Publication Date', 'Status', 'Submitted?', 'Submission Count', 'Latest Submission At', 'Drive Link', 'Caption', 'Submission Comments', 'Feedback'];
const lines = [cols.join(',')];
const rows = tasks.map((t) => Object.fromEntries(Object.entries(t.fields).map(([k, v]) => [k, val(v)])));
rows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
for (const t of rows) {
  const subs = (subByTask.get(t.id) || []).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const latest = subs[0];
  const status = t.status || '';
  const submitted = subs.length > 0 || ['submitted', 'under_review', 'approved', 'completed', 'revision_requested'].includes(status);
  lines.push([
    t.id || '', t.title || '', t.campaignName || '', t.postTitle || '', t.assignedMemberName || '', t.assignedMemberEmail || '', t.assignedRole || '',
    t.deadline || '', t.publicationDate || '', status, submitted ? 'YES' : 'NO', subs.length,
    latest?.createdAt || '', latest?.driveUrl || '', (latest?.captionText || '').replace(/\s+/g, ' ').slice(0, 300), (latest?.comments || '').replace(/\s+/g, ' ').slice(0, 200), t.feedback || '',
  ].map(esc).join(','));
}
fs.writeFileSync('tasks-report.csv', `${lines.join('\r\n')}\r\n`, 'utf8');
console.log('wrote tasks-report.csv rows', rows.length, 'submitted', rows.filter((t) => subByTask.has(t.id)).length);
