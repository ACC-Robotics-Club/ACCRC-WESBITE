'use client';

import { useMemo, useState } from 'react';
import { KeyRound, RefreshCw, Search, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Notice, inputClass, selectClass } from '@/components/tasks/TaskUI';
import { auth } from '@/lib/firebaseAuth';
import { getTaskAccounts, type MemberRecord } from '@/lib/taskSystem';

interface ProvisionResult {
  memberId: string;
  name: string;
  email: string;
  status: string;
  uid?: string;
  problem?: string;
}

interface ProvisionResponse {
  ok?: boolean;
  error?: string;
  summary?: { total: number; provisioned: number; linked: number; exists: number; failed: number };
  results?: ProvisionResult[];
}

export default function MemberDirectoryPanel({ members, onRefresh }: { members: MemberRecord[]; onRefresh: () => Promise<void> }) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'accepted' | 'pending'>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [results, setResults] = useState<ProvisionResult[]>([]);
  const [summary, setSummary] = useState<ProvisionResponse['summary'] | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((member) => {
      if (statusFilter !== 'all' && member.status !== statusFilter) return false;
      if (!q) return true;
      return [member.name, member.email, member.clubId, member.classSection, member.collegeId, member.whatsapp, member.uid]
        .some((value) => String(value || '').toLowerCase().includes(q));
    });
  }, [members, search, statusFilter]);

  const toggle = (id: string) => {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const visibleIds = filtered.map((m) => m.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));

  const selectAllVisible = () => {
    setSelected((current) => (allVisibleSelected ? current.filter((id) => !visibleIds.includes(id)) : Array.from(new Set([...current, ...visibleIds]))));
  };

  const handleProvision = async () => {
    const ids = selected.length ? selected : members.filter((m) => m.status !== 'pending' || true).map((m) => m.id);
    const label = selected.length ? `${selected.length} selected member(s)` : `all ${members.length} members`;
    if (!window.confirm(`Create or link Firebase Auth logins for ${label} and send password-set emails?\n\nThis uses the Firebase service account configured on the server.`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setResults([]);
    setSummary(null);
    try {
      const user = auth?.currentUser;
      if (!user) throw new Error('Admin session expired. Sign in again.');
      const token = await user.getIdToken(true);
      const response = await fetch('/api/tasks/members/', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberIds: selected.length ? selected : undefined }),
      });
      const data = (await response.json().catch(() => ({}))) as ProvisionResponse;
      if (!response.ok || data.error) throw new Error(data.error || `Request failed (${response.status}).`);
      setSummary(data.summary || null);
      setResults(data.results || []);
      setNotice(
        `Done. Created ${data.summary?.provisioned || 0} new login(s), linked ${data.summary?.linked || 0}, already linked ${data.summary?.exists || 0}, failed ${data.summary?.failed || 0}. New members receive an email from Firebase Auth to set their password.`,
      );
      await onRefresh();
    } catch (err) {
      setError((err as Error)?.message || 'Could not create member logins.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshAccounts = async () => {
    try {
      setBusy(true);
      await getTaskAccounts();
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const loginCount = members.filter((m) => m.hasLogin).length;

  return (
    <div className="space-y-4">
      <div className="rounded border border-[#cfc9bc] bg-[#ede7da] p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-lg font-bold text-[#141210]">Member Directory ({members.length})</h2>
            <p className="mt-1 text-xs text-[#3a3530]">
              Loaded automatically from the existing Firebase membership records. {loginCount} member{loginCount === 1 ? '' : 's'} already have a task login.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => void handleRefreshAccounts()} disabled={busy}>
              <RefreshCw size={13} /> Refresh
            </Button>
            <Button type="button" size="sm" loading={busy} disabled={busy || members.length === 0} onClick={() => void handleProvision()}>
              <UserPlus size={13} /> {selected.length ? `Create Logins (${selected.length})` : 'Create Logins for All'}
            </Button>
          </div>
        </div>
        <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-[#6b6258]">
          <KeyRound size={13} className="mt-0.5 shrink-0" />
          Members can sign in at /member/login/ with only their College ID (or Club ID). Their login is created automatically on first sign-in, or you can create it now. "Create Logins" also links existing logins and sends a password-set email, which is only needed for email sign-in.
        </p>
      </div>

      {error && <Notice kind="error">{error}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}

      {summary && results.some((r) => r.problem) && (
        <Notice kind="error">
          <p className="mb-1 font-bold uppercase">Items needing attention</p>
          <ul className="list-inside list-disc space-y-1">
            {results.filter((r) => r.problem).slice(0, 20).map((r) => (
              <li key={r.memberId}>{r.name} ({r.email}): {r.problem}</li>
            ))}
          </ul>
        </Notice>
      )}

      <div className="flex flex-col gap-2 rounded border border-[#cfc9bc] bg-[#ede7da] p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6b6258]" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email, club ID, class, UID..."
            className={`${inputClass} pl-9`}
          />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | 'accepted' | 'pending')} className={`${selectClass} sm:w-44`}>
          <option value="all">All statuses</option>
          <option value="accepted">Accepted</option>
          <option value="pending">Pending review</option>
        </select>
        <Button type="button" size="sm" variant="secondary" onClick={selectAllVisible}>
          {allVisibleSelected ? 'Unselect visible' : 'Select visible'}
        </Button>
        {selected.length > 0 && (
          <Button type="button" size="sm" variant="outline" onClick={() => setSelected([])}>Clear selection ({selected.length})</Button>
        )}
      </div>

      <div className="overflow-x-auto rounded border border-[#cfc9bc]">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#141210] font-mono text-[11px] uppercase text-white">
            <tr>
              <th className="w-8 px-3 py-2.5"></th>
              <th className="px-3 py-2.5">Member</th>
              <th className="px-3 py-2.5">Registered Email</th>
              <th className="px-3 py-2.5">Member ID</th>
              <th className="px-3 py-2.5">Profile</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Login</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e3ded2] bg-[#ede7da]">
            {filtered.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-10 text-center text-sm text-[#6b6258]">No members match this search.</td></tr>
            ) : (
              filtered.map((member) => (
                <tr key={member.id} className={`hover:bg-[#e6dfd1] ${selected.includes(member.id) ? 'bg-[#e3dccd]' : ''}`}>
                  <td className="px-3 py-2">
                    <input type="checkbox" checked={selected.includes(member.id)} onChange={() => toggle(member.id)} aria-label={`Select ${member.name}`} className="h-4 w-4 accent-[#c94030]" />
                  </td>
                  <td className="px-3 py-2 font-bold text-[#141210]">{member.name}</td>
                  <td className="px-3 py-2 text-[#3a3530]">{member.email}</td>
                  <td className="px-3 py-2 font-mono text-[11px] text-[#3a3530]">
                    {member.clubId || '—'}
                    {member.uid && <span className="mt-0.5 block text-[10px] text-[#6b6258]">UID: {member.uid}</span>}
                  </td>
                  <td className="px-3 py-2 text-xs text-[#6b6258]">
                    {[member.classSection, member.collegeId, member.whatsapp].filter(Boolean).join(' · ') || '—'}
                  </td>
                  <td className="px-3 py-2">
                    <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${member.status === 'accepted' ? 'border-[#2f7d4f]/40 bg-[#2f7d4f]/10 text-[#2f7d4f]' : 'border-[#b26a00]/40 bg-[#b26a00]/10 text-[#7a4a00]'}`}>
                      {member.status === 'accepted' ? 'Accepted' : member.status === 'pending' ? 'Pending' : 'Registered'}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-[#3a3530]">
                    {member.hasLogin ? <span className="text-[#2f7d4f]">Active</span> : 'Not created'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
