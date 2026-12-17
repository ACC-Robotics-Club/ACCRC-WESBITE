'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { sendPasswordResetEmail, signInWithCustomToken, signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from '@/lib/firebaseAuth';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { IdCard, Lock, Mail } from 'lucide-react';

function friendlyError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password. If you have not set a password yet, use "Forgot password" below.';
  }
  if (code === 'auth/too-many-requests') return 'Too many attempts. Please wait a few minutes and try again.';
  if (code === 'auth/invalid-email') return 'Please enter a valid email address.';
  if (code === 'auth/network-request-failed') return 'Network error. Check your connection and try again.';
  return (err as Error)?.message || 'Sign in failed. Please try again.';
}

const DEVICE_KEY = 'skrc_task_device_v1';

function getDeviceToken(): string {
  try {
    let token = window.localStorage.getItem(DEVICE_KEY);
    if (!token || token.length < 20) {
      const bytes = new Uint8Array(32);
      window.crypto.getRandomValues(bytes);
      token = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
      window.localStorage.setItem(DEVICE_KEY, token);
    }
    return token;
  } catch {
    // Private mode without storage: a new token each time simply needs approval again.
    const bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
}

function getDeviceLabel(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iPhone/iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Unknown device';
  return `${browser} on ${os}`;
}

async function idSignInRequest(idNumber: string): Promise<{ ok: boolean; customToken?: string; error?: string; code?: string }> {
  const response = await fetch('/api/tasks/login/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idNumber, deviceToken: getDeviceToken(), deviceLabel: getDeviceLabel() }),
  });
  const data = (await response.json().catch(() => ({}))) as { ok?: boolean; customToken?: string; error?: string; code?: string };
  if (!response.ok || !data.ok) {
    return { ok: false, error: data.error || 'Sign in failed. Please try again.', code: data.code };
  }
  return { ok: true, customToken: data.customToken };
}

export default function MemberLogin() {
  const router = useRouter();
  const [mode, setMode] = useState<'id' | 'email'>('id');
  const [idNumber, setIdNumber] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resetting, setResetting] = useState(false);

  const switchMode = (next: 'id' | 'email') => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const handleIdLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!auth) {
      setError('Firebase Auth is not configured.');
      return;
    }
    const value = idNumber.trim();
    if (!value) {
      setError('Enter your College ID or Club ID.');
      return;
    }
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const result = await idSignInRequest(value);
      if (!result.ok || !result.customToken) {
        setError(result.error || 'Could not sign in with this ID.');
        if (result.code === 'device_new' || result.code === 'device_pending') setNotice('After the admin approves this browser, press Sign In again.');
        return;
      }
      await signInWithCustomToken(auth, result.customToken);
      router.push('/member/tasks/');
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleEmailLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!auth) {
      setError('Firebase Auth is not configured.');
      return;
    }
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
      router.push('/member/tasks/');
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async () => {
    if (!auth || !email.trim()) {
      setError('Enter your email address first, then press "Forgot password".');
      return;
    }
    setResetting(true);
    setError(null);
    setNotice(null);
    try {
      await sendPasswordResetEmail(auth, email.trim().toLowerCase());
      setNotice('A password reset link was sent to your email. Check your inbox and spam folder.');
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/user-not-found') {
        setError('No login exists for this email yet. Ask an SKRC administrator to check your membership record.');
      } else {
        setError(friendlyError(err));
      }
    } finally {
      setResetting(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#f6f0e7] px-4 pb-16 pt-28 text-[#141210] sm:pt-32">
      <div className="mx-auto w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-full border border-[#cfc9bc] bg-[#ede7da] text-[#c94030]">
            <Lock className="h-5 w-5" aria-hidden />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-[#141210]">SKRC Task Management</h1>
          <p className="mt-1.5 font-mono text-xs font-semibold uppercase tracking-widest text-[#6b6258]">
            {mode === 'id' ? 'Member Sign In' : 'Email Sign In'}
          </p>
        </div>

        {mode === 'id' ? (
          <form onSubmit={handleIdLogin} className="flex flex-col gap-4 rounded border border-[#cfc9bc] bg-[#ede7da] p-6 shadow-xs sm:p-7">
            {error && <div className="rounded border border-[#c72c2c]/20 bg-[#c72c2c]/10 p-3 font-mono text-xs text-[#c72c2c]">{error}</div>}
            {notice && <div className="rounded border border-[#2f7d4f]/30 bg-[#2f7d4f]/10 p-3 font-mono text-xs text-[#245f3c]">{notice}</div>}

            <div className="flex items-start gap-2 rounded border border-[#cfc9bc] bg-[#f6f0e7] p-3 text-[11px] leading-relaxed text-[#3a3530]">
              <IdCard size={14} className="mt-0.5 shrink-0 text-[#c94030]" aria-hidden />
              <span>Enter the College ID (or Club ID) saved in your SKRC membership record. No password is needed. The first time you use a new browser, the admin must approve it once.</span>
            </div>

            <Input
              label="College ID or Club ID"
              type="text"
              value={idNumber}
              onChange={(event) => setIdNumber(event.target.value)}
              placeholder="e.g. 123456 or ACCRC-26-0001"
              autoComplete="username"
              required
              className="bg-[#f6f0e7] text-[#141210]"
            />

            <Button type="submit" disabled={loading} loading={loading} className="mt-1 w-full py-3 font-mono text-xs uppercase tracking-wider">
              {loading ? 'Checking your ID...' : 'Sign In'}
            </Button>
          </form>
        ) : (
          <form onSubmit={handleEmailLogin} className="flex flex-col gap-4 rounded border border-[#cfc9bc] bg-[#ede7da] p-6 shadow-xs sm:p-7">
            {error && <div className="rounded border border-[#c72c2c]/20 bg-[#c72c2c]/10 p-3 font-mono text-xs text-[#c72c2c]">{error}</div>}
            {notice && <div className="rounded border border-[#2f7d4f]/30 bg-[#2f7d4f]/10 p-3 font-mono text-xs text-[#245f3c]">{notice}</div>}

            <Input
              label="Email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              required
              className="bg-[#f6f0e7] text-[#141210]"
            />
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
              required
              className="bg-[#f6f0e7] text-[#141210]"
            />

            <Button type="submit" disabled={loading} loading={loading} className="mt-1 w-full py-3 font-mono text-xs uppercase tracking-wider">
              {loading ? 'Signing in...' : 'Sign In'}
            </Button>
            <button
              type="button"
              onClick={() => void handleForgot()}
              disabled={resetting}
              className="inline-flex items-center justify-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[#c94030] underline disabled:opacity-50"
            >
              <Mail size={12} /> {resetting ? 'Sending...' : 'Forgot password'}
            </button>
          </form>
        )}

        <div className="mt-3 text-center">
          {mode === 'id' ? (
            <button
              type="button"
              onClick={() => switchMode('email')}
              className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#6b6258] underline hover:text-[#c94030]"
            >
              Shared viewer or admin? Sign in with email
            </button>
          ) : (
            <button
              type="button"
              onClick={() => switchMode('id')}
              className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#c94030] underline"
            >
              Back to College ID sign in
            </button>
          )}
        </div>

        <p className="mt-5 text-center text-xs leading-relaxed text-[#6b6258]">
          Students sign in with their College ID or Club ID only. The shared task viewer account and admin accounts use email and password.
          <br />
          <Link href="/" className="mt-2 inline-block font-bold text-[#c94030] underline">Back to the website</Link>
        </p>
      </div>
    </main>
  );
}
