'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth } from '@/lib/firebaseAuth';
import { db } from '@/lib/firebase';
import { Loader2, LogOut, LayoutList, UsersRound, ListChecks } from 'lucide-react';
import { isSharedTaskViewer } from '@/lib/taskCore';

export interface TaskMemberSession {
  user: User;
  isAdmin: boolean;
  /** Shared task manager account (e.g. task@accrcbd.com): full task powers, no admin portal. */
  sharedViewer: boolean;
  memberId: string;
  name: string;
  email: string;
  clubId: string;
}

const navLinks = [
  { href: '/member/tasks', label: 'My Tasks', icon: ListChecks },
  { href: '/member/workspace', label: 'Team Workspace', icon: UsersRound },
];

function MemberHeader({ session }: { session: TaskMemberSession }) {
  const router = useRouter();
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      if (auth) await signOut(auth);
      router.push('/member/login');
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[#cfc9bc] bg-[#ede7da] shadow-xs">
      <div className="container-content flex flex-wrap items-center justify-between gap-2 py-2">
        <Link href="/member/tasks/" className="flex items-center gap-2.5">
          <img src="/accrc-logo.png" alt="SKRC" className="h-8 w-8 rounded-full object-contain" />
          <div className="flex flex-col">
            <span className="text-sm font-extrabold leading-none tracking-wider text-[#141210]">SKRC TASK MANAGEMENT</span>
            <span className="mt-0.5 hidden font-mono text-[9px] font-bold uppercase tracking-wider text-[#6b6258] sm:inline">
              {session.name}{session.clubId ? ` · ${session.clubId}` : ''}
            </span>
          </div>
        </Link>
        <div className="flex flex-wrap items-center gap-1">
          {navLinks.map((item) => {
            const Icon = item.icon;
            const active = pathname?.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors ${
                  active ? 'bg-[#c94030] text-white' : 'text-[#3a3530] hover:bg-[#e6dfd1]'
                }`}
              >
                <Icon size={13} /> {item.label}
              </Link>
            );
          })}
          {session.isAdmin && (
            <>
              <Link href="/admin/tasks/" className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[#3a3530] hover:bg-[#e6dfd1]">
                <LayoutList size={13} /> Admin Tasks
              </Link>
              <Link href="/admin/committees/" className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[#3a3530] hover:bg-[#e6dfd1]">
                Committees
              </Link>
            </>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className="inline-flex items-center gap-1.5 rounded border border-[#cfc9bc] bg-[#f6f0e7] px-3 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[#c72c2c] transition-colors hover:border-[#c72c2c] hover:bg-[#c72c2c] hover:text-white disabled:opacity-50"
          >
            {signingOut ? <Loader2 size={13} className="animate-spin" /> : <LogOut size={13} />} Sign out
          </button>
        </div>
      </div>
    </header>
  );
}

export default function MemberGuard({ children }: { children: (session: TaskMemberSession) => React.ReactNode }) {
  const router = useRouter();
  const [session, setSession] = useState<TaskMemberSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState<string | null>(null);

  useEffect(() => {
    const firebaseAuth = auth;
    if (!firebaseAuth) {
      setDenied('Firebase Auth is not configured.');
      setLoading(false);
      return;
    }
    let cancelled = false;
    const unsubscribe = onAuthStateChanged(firebaseAuth, async (user) => {
      if (cancelled) return;
      if (!user) {
        setSession(null);
        setLoading(false);
        router.replace('/member/login/');
        return;
      }
      try {
        const token = await user.getIdTokenResult(true);
        const isAdmin = token.claims.admin === true;
        let account: Record<string, unknown> | null = null;
        try {
          const snap = await getDoc(doc(db, 'taskAccounts', user.uid));
          if (snap.exists()) account = snap.data() as Record<string, unknown>;
        } catch {
          account = null;
        }
        const sharedViewer = isSharedTaskViewer(user.email);
        if (!isAdmin && !account && !sharedViewer) {
          setDenied(
            'This account is not linked to an SKRC member in the Task Management System. Use the same email you registered with, or ask an administrator to create your task login from the Member Directory.',
          );
          setSession(null);
          setLoading(false);
          return;
        }
        setDenied(null);
        setSession({
          user,
          isAdmin,
          sharedViewer,
          memberId: account?.memberId ? String(account.memberId) : '',
          name: sharedViewer && !account ? 'Shared Task Manager' : account?.name ? String(account.name) : user.displayName || user.email || 'SKRC Member',
          email: user.email || '',
          clubId: account?.clubId ? String(account.clubId) : '',
        });
        setLoading(false);
      } catch (error) {
        setDenied((error as Error)?.message || 'Could not verify your membership.');
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [router]);

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#f6f0e7] text-[#141210]">
        <Loader2 className="mb-3 h-10 w-10 animate-spin text-[#c94030]" />
        <p className="font-mono text-xs uppercase tracking-widest text-[#6b6258]">Checking SKRC membership...</p>
      </div>
    );
  }

  if (denied) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f6f0e7] p-4 pt-28 text-[#141210]">
        <div className="w-full max-w-md rounded border border-[#c72c2c]/40 bg-[#ede7da] p-6 text-center">
          <p className="mb-2 text-sm font-bold uppercase tracking-wider text-[#c72c2c]">Access restricted</p>
          <p className="mb-4 text-sm leading-relaxed text-[#3a3530]">{denied}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={async () => {
                if (auth) await signOut(auth);
                router.replace('/member/login/');
              }}
              className="rounded bg-[#c94030] px-4 py-2 font-mono text-xs font-bold uppercase tracking-wider text-white"
            >
              Sign in with another account
            </button>
            <Link href="/" className="rounded border border-[#cfc9bc] px-4 py-2 font-mono text-xs font-bold uppercase tracking-wider text-[#3a3530]">
              Back to site
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (!session) return null;

  return (
    <div className="min-h-screen bg-[#f6f0e7] text-[#141210]">
      <div className="pt-24 sm:pt-28">
        <MemberHeader session={session} />
        <main className="container-content py-8">{children(session)}</main>
      </div>
    </div>
  );
}
