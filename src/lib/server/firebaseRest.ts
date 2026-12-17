/**
 * Server-only Firebase helpers for the Vercel route handlers:
 * - verifies Firebase Auth ID tokens (admin / member claims)
 * - talks to Firestore with a service account over REST (like functions/_shared)
 * - provisions member logins with the Identity Toolkit REST API
 */
import { firebaseConfig } from '@/lib/firebaseConfig';

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

const encoder = new TextEncoder();

function base64Url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const clean = pem.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const binary = atob(clean);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

const tokenCache = new Map<string, { value: string; expiresAt: number }>();

export async function getGoogleAccessToken(account: ServiceAccount, scopes: string[]): Promise<string> {
  const cacheKey = `${account.client_email}:${scopes.join(' ')}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.value;

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = base64Url(
    encoder.encode(
      JSON.stringify({
        iss: account.client_email,
        scope: scopes.join(' '),
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600,
      }),
    ),
  );
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(account.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(`${header}.${claims}`));
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claims}.${base64Url(signature)}`,
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Google token exchange failed (${response.status}): ${detail.slice(0, 200)}`);
  }
  const body = (await response.json()) as { access_token: string; expires_in: number };
  tokenCache.set(cacheKey, { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 });
  return body.access_token;
}

export function readServiceAccount(): ServiceAccount {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    throw new HttpError(
      503,
      'FIREBASE_SERVICE_ACCOUNT is not set on the server. Add the Firebase service-account JSON to Vercel environment variables.',
    );
  }
  try {
    const parsed = JSON.parse(raw) as ServiceAccount;
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) throw new Error('missing fields');
    return parsed;
  } catch {
    throw new HttpError(503, 'FIREBASE_SERVICE_ACCOUNT is not valid JSON with project_id, client_email and private_key.');
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/* ─── Firebase ID token verification ─── */

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
}

let jwksCache: { keys: Jwk[]; expiresAt: number } | null = null;

async function getGoogleJwks(): Promise<Jwk[]> {
  if (jwksCache && jwksCache.expiresAt > Date.now()) return jwksCache.keys;
  const response = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  if (!response.ok) throw new HttpError(503, 'Could not verify the sign-in token (Google keys unavailable).');
  const body = (await response.json()) as { keys?: Jwk[] };
  const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') || '')?.[1] || 3600);
  const keys = (body.keys || []).filter((k) => k.kty === 'RSA');
  jwksCache = { keys, expiresAt: Date.now() + maxAge * 1000 };
  return keys;
}

export interface VerifiedToken {
  uid: string;
  email?: string;
  admin: boolean;
  claims: Record<string, unknown>;
}

export async function verifyFirebaseToken(idToken: string): Promise<VerifiedToken> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Invalid sign-in token.');
  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[1])));
  } catch {
    throw new HttpError(401, 'Invalid sign-in token.');
  }
  if (header.alg !== 'RS256' || !header.kid) throw new HttpError(401, 'Invalid sign-in token.');
  const keys = await getGoogleJwks();
  const jwk = keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new HttpError(401, 'Sign-in token key not recognised.');

  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlDecode(parts[2]),
    encoder.encode(`${parts[0]}.${parts[1]}`),
  );
  if (!valid) throw new HttpError(401, 'Invalid sign-in token.');

  const now = Math.floor(Date.now() / 1000);
  const projectId = firebaseConfig.projectId;
  if (payload.aud !== projectId) throw new HttpError(401, 'Sign-in token is for another project.');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new HttpError(401, 'Invalid token issuer.');
  if (typeof payload.exp !== 'number' || payload.exp <= now) throw new HttpError(401, 'Sign-in token expired.');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new HttpError(401, 'Invalid sign-in token.');
  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    admin: payload.admin === true,
    claims: payload,
  };
}

export function bearerToken(request: Request): string {
  const header = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) throw new HttpError(401, 'Please sign in again.');
  return match[1].trim();
}

export async function requireAdmin(request: Request): Promise<VerifiedToken> {
  const token = await verifyFirebaseToken(bearerToken(request));
  if (!token.admin) throw new HttpError(403, 'Only SKRC administrators can do this.');
  return token;
}

/* ─── Firestore REST ─── */

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export type FirestoreFields = Record<string, FirestoreValue>;

export interface FirestoreDocument {
  name: string;
  fields?: FirestoreFields;
}

function toValue(value: unknown): FirestoreValue {
  if (value === null || value === undefined) return { nullValue: null };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toValue) } };
  if (typeof value === 'object') {
    const fields: FirestoreFields = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (item !== undefined) fields[key] = toValue(item);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function fromValue(value: FirestoreValue): unknown {
  if (!value) return undefined;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return new Date(value.timestampValue);
  if ('nullValue' in value) return null;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(fromValue);
  if ('mapValue' in value) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value.mapValue.fields || {})) out[key] = fromValue(item);
    return out;
  }
  return undefined;
}

export function toFields(data: Record<string, unknown>): FirestoreFields {
  const fields: FirestoreFields = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) fields[key] = toValue(value);
  }
  return fields;
}

export function decodeDocument<T = Record<string, unknown>>(document: FirestoreDocument): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(document.fields || {})) out[key] = fromValue(value);
  return out as T;
}

export function docIdOf(document: FirestoreDocument): string {
  return document.name.split('/').pop() || '';
}

export class FirestoreAdmin {
  private readonly root: string;
  private token: string | null = null;
  private tokenExpiresAt = 0;

  constructor(private readonly account: ServiceAccount) {
    this.root = `projects/${account.project_id}/databases/(default)/documents`;
  }

  docName(path: string): string {
    return `${this.root}/${path.replace(/^\/+/, '')}`;
  }

  private async getToken(): Promise<string> {
    if (this.token && this.tokenExpiresAt > Date.now() + 60_000) return this.token;
    const token = await getGoogleAccessToken(this.account, ['https://www.googleapis.com/auth/datastore']);
    this.token = token;
    this.tokenExpiresAt = Date.now() + 55 * 60 * 1000;
    return token;
  }

  private async request<T>(url: string, init: RequestInit): Promise<{ status: number; data: T }> {
    const token = await this.getToken();
    const response = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    });
    const data = (await response.json().catch(() => ({}))) as T;
    return { status: response.status, data };
  }

  async getDoc<T = Record<string, unknown>>(path: string): Promise<{ id: string; data: T } | null> {
    const { status, data } = await this.request<FirestoreDocument & { error?: { message?: string } }>(
      `https://firestore.googleapis.com/v1/${this.root}/${path}`,
      { method: 'GET' },
    );
    if (status === 404) return null;
    if (status !== 200) throw new HttpError(502, `Firestore read failed (${status}): ${data.error?.message || ''}`);
    return { id: path.split('/').pop() || '', data: decodeDocument<T>(data) };
  }

  async listCollection<T = Record<string, unknown>>(collectionId: string, max = 500): Promise<Array<{ id: string; data: T }>> {
    const out: Array<{ id: string; data: T }> = [];
    let pageToken = '';
    do {
      const url = `https://firestore.googleapis.com/v1/${this.root}/${collectionId}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const { status, data } = await this.request<{ documents?: FirestoreDocument[]; nextPageToken?: string; error?: { message?: string } }>(url, { method: 'GET' });
      if (status !== 200) throw new HttpError(502, `Firestore list failed (${status}): ${data.error?.message || ''}`);
      for (const doc of data.documents || []) out.push({ id: docIdOf(doc), data: decodeDocument<T>(doc) });
      pageToken = data.nextPageToken || '';
      if (out.length >= max) break;
    } while (pageToken);
    return out.slice(0, max);
  }

  async queryField<T = Record<string, unknown>>(collectionId: string, field: string, value: unknown): Promise<Array<{ id: string; data: T }>> {
    const valueField = toFields({ v: value }).v;
    const { status, data } = await this.request<Array<{ document?: FirestoreDocument; error?: { message?: string } }>>(
      `https://firestore.googleapis.com/v1/${this.root}:runQuery`,
      {
        method: 'POST',
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId }],
            where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: valueField } },
            limit: 200,
          },
        }),
      },
    );
    if (status !== 200) throw new HttpError(502, `Firestore query failed (${status}).`);
    return data.flatMap((row) => (row.document ? [{ id: docIdOf(row.document), data: decodeDocument<T>(row.document) }] : []));
  }

  /**
   * Creates a document only if it does not exist yet. Returns false when it
   * already exists, which makes scheduled task creation idempotent.
   */
  async createDoc(path: string, data: Record<string, unknown>): Promise<boolean> {
    const { status, data: body } = await this.request<{ error?: { message?: string; status?: string } }>(
      `https://firestore.googleapis.com/v1/${this.docName(path)}?currentDocument.exists=false`,
      { method: 'PATCH', body: JSON.stringify({ fields: toFields(data) }) },
    );
    if (status === 200) return true;
    if (status === 409 || status === 400 || body.error?.status === 'ALREADY_EXISTS' || body.error?.status === 'FAILED_PRECONDITION') {
      return false;
    }
    throw new HttpError(502, `Firestore create failed (${status}): ${body.error?.message || ''}`);
  }

  async setDoc(path: string, data: Record<string, unknown>, merge = true): Promise<void> {
    const mask = merge
      ? Object.keys(data)
          .map((key) => `updateMask.fieldPaths=${encodeURIComponent(key)}`)
          .join('&')
      : '';
    const { status, data: body } = await this.request<{ error?: { message?: string } }>(
      `https://firestore.googleapis.com/v1/${this.docName(path)}${mask ? `?${mask}` : ''}`,
      { method: 'PATCH', body: JSON.stringify({ fields: toFields(data) }) },
    );
    if (status !== 200) throw new HttpError(502, `Firestore write failed (${status}): ${body.error?.message || ''}`);
  }

  /** Applies several document creates; ignores ones that already exist. */
  async createMany(docs: Array<{ path: string; data: Record<string, unknown> }>): Promise<number> {
    let created = 0;
    for (const item of docs) {
      if (await this.createDoc(item.path, item.data)) created += 1;
    }
    return created;
  }
}

/* ─── Identity Toolkit (member login provisioning) ─── */

interface IdentityAccount {
  localId: string;
  email?: string;
}

export async function identityRequest<T>(
  account: ServiceAccount,
  path: string,
  body: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; data: T }> {
  const token = await getGoogleAccessToken(account, ['https://www.googleapis.com/auth/cloud-platform']);
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${account.project_id}/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T;
  return { ok: response.ok, status: response.status, data };
}

export async function findAuthUserByEmail(account: ServiceAccount, email: string): Promise<IdentityAccount | null> {
  const result = await identityRequest<{ users?: IdentityAccount[] }>(account, 'accounts:lookup', { email: [email] });
  return result.data.users?.[0] || null;
}

export async function createAuthUser(account: ServiceAccount, email: string, password: string, displayName: string): Promise<IdentityAccount> {
  const result = await identityRequest<IdentityAccount & { error?: { message?: string } }>(account, 'accounts', {
    email,
    password,
    displayName,
    emailVerified: false,
    disabled: false,
  });
  if (!result.ok || !result.data.localId) {
    throw new Error(result.data.error?.message || `Could not create login (${result.status}).`);
  }
  return result.data;
}

export async function sendPasswordReset(account: ServiceAccount, email: string): Promise<boolean> {
  const result = await identityRequest(account, 'accounts:sendOobCode', { requestType: 'PASSWORD_RESET', email });
  return result.ok;
}

/** Checks an email + password against Firebase Auth using the public web API key. */
export async function verifyEmailPassword(
  email: string,
  password: string,
): Promise<{ ok: true; uid: string } | { ok: false; reason: 'invalid' | 'rate_limited' | 'other' }> {
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  if (response.ok) {
    const body = (await response.json().catch(() => ({}))) as { localId?: string };
    if (body.localId) return { ok: true, uid: body.localId };
    return { ok: false, reason: 'other' };
  }
  const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
  const message = String(body.error?.message || '');
  if (message.includes('TOO_MANY_ATTEMPTS')) return { ok: false, reason: 'rate_limited' };
  if (message.includes('INVALID') || message.includes('EMAIL_NOT_FOUND') || message.includes('USER_DISABLED')) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: false, reason: 'other' };
}

/** Mints a Firebase custom-auth token so the browser can sign in after ID verification. */
export async function createCustomToken(account: ServiceAccount, uid: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = base64Url(
    encoder.encode(
      JSON.stringify({
        iss: account.client_email,
        sub: uid,
        aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
        iat: now,
        exp: now + 3600,
      }),
    ),
  );
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(account.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(`${header}.${claims}`));
  return `${header}.${claims}.${base64Url(signature)}`;
}
