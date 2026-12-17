'use client';

import React, { useMemo, useState } from 'react';
import { CheckCircle2, Search, X } from 'lucide-react';
import { TASK_STATUSES, type TaskStatus } from '@/lib/taskCore';
import type { MemberRecord } from '@/lib/taskSystem';

export function StatusPill({ status }: { status: string }) {
  const info = TASK_STATUSES.find((item) => item.value === status);
  const color = info?.color || '#6b6258';
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider"
      style={{ color, borderColor: `${color}55`, backgroundColor: `${color}12` }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
      {info?.label || status}
    </span>
  );
}

export function StatCard({ label, value, hint, accent }: { label: string; value: number | string; hint?: string; accent?: string }) {
  return (
    <div className="border border-[#cfc9bc] bg-[#ede7da] p-4">
      <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#6b6258]">{label}</p>
      <p className="mt-2 text-2xl font-extrabold leading-none" style={{ color: accent || '#141210' }}>
        {value}
      </p>
      {hint && <p className="mt-1.5 text-[11px] text-[#6b6258]">{hint}</p>}
    </div>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'success' | 'error'; children: React.ReactNode }) {
  const styles =
    kind === 'error'
      ? 'border-[#c72c2c]/30 bg-[#c72c2c]/10 text-[#c72c2c]'
      : kind === 'success'
        ? 'border-[#2f7d4f]/30 bg-[#2f7d4f]/10 text-[#245f3c]'
        : 'border-[#cfc9bc] bg-[#ede7da] text-[#3a3530]';
  return <div className={`rounded border p-3.5 font-mono text-xs leading-relaxed ${styles}`}>{children}</div>;
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded border border-dashed border-[#cfc9bc] bg-[#f6f0e7] py-12 text-center">
      <p className="text-base font-bold text-[#141210]">{title}</p>
      {hint && <p className="mt-1 text-sm text-[#3a3530]">{hint}</p>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-12">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#cfc9bc] border-t-[#c94030]" />
      {label && <p className="font-mono text-xs uppercase tracking-widest text-[#6b6258]">{label}</p>}
    </div>
  );
}

export function ProgressBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-[#d8d1c3]" aria-label={`${pct}% complete`}>
      <div className="h-full rounded-full bg-[#2f7d4f] transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  wide,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/45 p-4 sm:p-8" role="dialog" aria-modal="true">
      <div className={`w-full ${wide ? 'max-w-4xl' : 'max-w-2xl'} rounded border border-[#cfc9bc] bg-[#f6f0e7] shadow-2xl`}>
        <div className="flex items-center justify-between gap-4 border-b border-[#cfc9bc] bg-[#ede7da] px-5 py-3.5">
          <h2 className="text-lg font-bold text-[#141210]">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-[#6b6258] hover:bg-[#e6dfd1] hover:text-[#141210]">
            <X size={18} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

/** Searchable multi-select member directory used by committees and assignments. */
export function MemberPicker({
  members,
  selected,
  onToggle,
  onClear,
  loading,
  emptyHint,
}: {
  members: MemberRecord[];
  selected: string[];
  onToggle: (member: MemberRecord) => void;
  onClear?: () => void;
  loading?: boolean;
  emptyHint?: string;
}) {
  const [term, setTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'accepted' | 'pending'>('all');
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const filtered = useMemo(() => {
    const q = term.trim().toLowerCase();
    return members.filter((member) => {
      if (statusFilter !== 'all' && member.status !== statusFilter) return false;
      if (!q) return true;
      return [member.name, member.email, member.clubId, member.classSection, member.collegeId, member.whatsapp]
        .some((value) => String(value || '').toLowerCase().includes(q));
    });
  }, [members, term, statusFilter]);

  return (
    <div className="rounded border border-[#cfc9bc] bg-[#f6f0e7]">
      <div className="flex flex-col gap-2 border-b border-[#cfc9bc] p-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6b6258]" aria-hidden />
          <input
            type="search"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Search name, email, club ID..."
            aria-label="Search members"
            className="w-full rounded border border-[#cfc9bc] bg-[#ede7da] py-2 pl-9 pr-3 text-sm text-[#141210] focus:border-[#c94030] focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value as 'all' | 'accepted' | 'pending')}
          aria-label="Filter members by status"
          className="rounded border border-[#cfc9bc] bg-[#ede7da] px-2 py-2 font-mono text-xs text-[#141210]"
        >
          <option value="all">All members</option>
          <option value="accepted">Accepted</option>
          <option value="pending">Pending review</option>
        </select>
        <span className="whitespace-nowrap font-mono text-[11px] text-[#6b6258]">
          {filtered.length} / {members.length}
        </span>
      </div>

      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[#cfc9bc] bg-[#ede7da] px-3 py-2">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#6b6258]">Selected:</span>
          {selected.map((id) => {
            const member = members.find((m) => m.id === id);
            return (
              <span key={id} className="inline-flex items-center gap-1 rounded border border-[#cfc9bc] bg-[#f6f0e7] px-2 py-0.5 text-[11px] text-[#141210]">
                {member?.name || id}
                <button type="button" aria-label={`Remove ${member?.name || id}`} onClick={() => member && onToggle(member)} className="text-[#6b6258] hover:text-[#c72c2c]">
                  <X size={11} />
                </button>
              </span>
            );
          })}
          {onClear && (
            <button type="button" onClick={onClear} className="ml-auto font-mono text-[10px] font-bold uppercase tracking-wider text-[#c94030] underline">
              Clear selection
            </button>
          )}
        </div>
      )}

      <div className="max-h-64 overflow-y-auto">
        {loading ? (
          <p className="p-6 text-center font-mono text-xs text-[#6b6258]">Loading members...</p>
        ) : filtered.length === 0 ? (
          <p className="p-6 text-center text-sm text-[#6b6258]">{emptyHint || 'No members match this search.'}</p>
        ) : (
          <ul className="divide-y divide-[#e3ded2]">
            {filtered.map((member) => {
              const checked = selectedSet.has(member.id);
              return (
                <li key={member.id}>
                  <label className={`flex cursor-pointer items-start gap-3 px-3 py-2 text-sm transition-colors hover:bg-[#ede7da] ${checked ? 'bg-[#e6dfd1]' : ''}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggle(member)}
                      className="mt-1 h-4 w-4 accent-[#c94030]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 font-semibold text-[#141210]">
                        {member.name}
                        {member.clubId && <span className="font-mono text-[10px] font-bold text-[#c94030]">{member.clubId}</span>}
                        {member.status === 'accepted' && <CheckCircle2 size={12} className="text-[#2f7d4f]" aria-label="Accepted member" />}
                        {member.hasLogin && <span className="rounded border border-[#cfc9bc] px-1 font-mono text-[9px] uppercase text-[#6b6258]">Login</span>}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[11px] text-[#6b6258]">
                        {member.email}{member.classSection ? ` · ${member.classSection}` : ''}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return <span className="mb-1 block font-mono text-[10px] font-bold uppercase tracking-wider text-[#6b6258]">{children}</span>;
}

export const inputClass =
  'w-full rounded border border-[#cfc9bc] bg-[#f6f0e7] px-3 py-2 text-sm text-[#141210] placeholder:text-[#8a8278] focus:border-[#c94030] focus:outline-none focus:shadow-[0_0_0_3px_rgba(201,64,48,0.12)]';

export const selectClass =
  'w-full rounded border border-[#cfc9bc] bg-[#f6f0e7] px-3 py-2 text-sm text-[#141210] focus:border-[#c94030] focus:outline-none';
