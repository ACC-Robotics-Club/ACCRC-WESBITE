'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, Edit3, Loader2, Plus, Save, Trash2, UsersRound, X } from 'lucide-react';
import AdminGuard from '@/components/admin/AdminGuard';
import { Button } from '@/components/ui/Button';
import { EmptyState, FieldLabel, MemberPicker, Notice, inputClass, selectClass } from '@/components/tasks/TaskUI';
import { DeleteModal } from '@/components/admin/DeleteModal';
import {
  deleteCommittee,
  getCommittees,
  getMemberDirectory,
  saveCommittee,
  setCommitteeActive,
  type Committee,
  type CommitteeMemberRef,
  type CommitteeRoleAssignment,
  type MemberRecord,
} from '@/lib/taskSystem';
import { DEFAULT_COMMITTEE_ROLES, type RoleTemplate } from '@/lib/taskCore';

interface CommitteeDraft {
  id?: string;
  name: string;
  description: string;
  active: boolean;
  roles: CommitteeRoleAssignment[];
}

function blankDraft(): CommitteeDraft {
  return {
    name: '',
    description: '',
    active: true,
    roles: DEFAULT_COMMITTEE_ROLES.map((role) => ({ ...role, members: [] })),
  };
}

function draftFromCommittee(committee: Committee): CommitteeDraft {
  return {
    id: committee.id,
    name: committee.name,
    description: committee.description,
    active: committee.active,
    roles: committee.roles.map((role) => ({ ...role, members: role.members || [] })),
  };
}

function memberRef(member: MemberRecord): CommitteeMemberRef {
  return {
    memberId: member.id,
    uid: member.uid || '',
    name: member.name,
    email: member.email,
    clubId: member.clubId || '',
    classSection: member.classSection || '',
  };
}

export default function AdminCommitteesPage() {
  const [members, setMembers] = useState<MemberRecord[]>([]);
  const [committees, setCommittees] = useState<Committee[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<CommitteeDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Committee | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const [directory, list] = await Promise.all([getMemberDirectory(), getCommittees()]);
      setMembers(directory);
      setCommittees(list);
    } catch (err) {
      setError((err as Error)?.message || 'Could not load committees.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const updateRole = (index: number, patch: Partial<CommitteeRoleAssignment>) => {
    setDraft((current) => {
      if (!current) return current;
      const roles = current.roles.map((role, i) => (i === index ? { ...role, ...patch } : role));
      return { ...current, roles };
    });
  };

  const toggleRoleMember = (index: number, member: MemberRecord) => {
    setDraft((current) => {
      if (!current) return current;
      const role = current.roles[index];
      if (!role) return current;
      const exists = role.members.some((m) => m.memberId === member.id);
      const nextMembers = exists ? role.members.filter((m) => m.memberId !== member.id) : [...role.members, memberRef(member)];
      return { ...current, roles: current.roles.map((r, i) => (i === index ? { ...r, members: nextMembers } : r)) };
    });
  };

  const addCustomRole = () => {
    const name = newRoleName.trim();
    if (!name || !draft) return;
    const id = `custom_${Date.now().toString(36)}`;
    const template: RoleTemplate = 'custom';
    setDraft({ ...draft, roles: [...draft.roles, { id, name, template, instructions: '', members: [] }] });
    setNewRoleName('');
  };

  const removeRole = (index: number) => {
    setDraft((current) => (current ? { ...current, roles: current.roles.filter((_, i) => i !== index) } : current));
  };

  const handleSave = async () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      setError('Enter a committee name.');
      return;
    }
    const assignedCount = draft.roles.reduce((sum, role) => sum + role.members.length, 0);
    if (assignedCount === 0) {
      setError('Select at least one member for a responsibility.');
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await saveCommittee({
        id: draft.id,
        name: draft.name,
        description: draft.description,
        active: draft.active,
        roles: draft.roles.filter((role) => role.name.trim()),
      });
      setNotice(`Committee "${draft.name.trim()}" saved. It can now be selected when uploading a Facebook content schedule.`);
      setDraft(null);
      await load();
    } catch (err) {
      setError((err as Error)?.message || 'Could not save the committee. Check that the Firestore rules were deployed.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (committee: Committee) => {
    setError(null);
    try {
      await setCommitteeActive(committee.id, !committee.active);
      setCommittees((current) => current.map((c) => (c.id === committee.id ? { ...c, active: !committee.active } : c)));
    } catch (err) {
      setError((err as Error)?.message || 'Could not update the committee.');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteCommittee(deleteTarget.id);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError((err as Error)?.message || 'Could not delete the committee.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AdminGuard>
      <div className="container-content min-h-screen pb-16 pt-8 text-[#141210]">
        <Link href="/admin/tasks/" className="mb-6 inline-flex items-center font-mono text-sm text-[#6b6258] hover:text-[#c94030]">
          <ChevronLeft className="mr-1 h-4 w-4" /> Back to Task Management
        </Link>

        <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-xs uppercase tracking-widest text-[#c94030]">Task Management</p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#141210]">SKRC Working Committees</h1>
            <p className="mt-2 max-w-2xl text-[#3a3530]">
              Create reusable committees from the existing member directory. A saved committee can be picked in one click when you upload a content schedule.
            </p>
          </div>
          <Button type="button" onClick={() => { setDraft(blankDraft()); setError(null); setNotice(null); }}>
            <Plus size={16} /> New Committee
          </Button>
        </div>

        {error && <div className="mb-5"><Notice kind="error">{error}</Notice></div>}
        {notice && <div className="mb-5"><Notice kind="success">{notice}</Notice></div>}

        {draft ? (
          <section className="mb-10 rounded border border-[#cfc9bc] bg-[#ede7da] p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-[#141210]">{draft.id ? 'Edit Committee' : 'Create Committee'}</h2>
              <button type="button" onClick={() => setDraft(null)} className="rounded p-1 text-[#6b6258] hover:bg-[#e6dfd1]" aria-label="Cancel editing">
                <X size={18} />
              </button>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <label className="block">
                <FieldLabel>Committee Name</FieldLabel>
                <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. SKRC Facebook Content Committee" className={inputClass} />
              </label>
              <label className="block">
                <FieldLabel>Description (optional)</FieldLabel>
                <input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="Campaign or purpose of this committee" className={inputClass} />
              </label>
            </div>
            <label className="mt-4 inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-[#141210]">
              <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} className="h-4 w-4 accent-[#c94030]" />
              Active (available when creating campaigns)
            </label>

            <div className="mt-6 space-y-4">
              {draft.roles.map((role, index) => (
                <div key={role.id} className="rounded border border-[#cfc9bc] bg-[#f6f0e7] p-4">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <input
                      value={role.name}
                      onChange={(e) => updateRole(index, { name: e.target.value })}
                      aria-label="Responsibility name"
                      className="min-w-[180px] flex-1 rounded border border-[#cfc9bc] bg-[#ede7da] px-3 py-1.5 text-sm font-bold text-[#141210] focus:border-[#c94030] focus:outline-none"
                    />
                    <span className="rounded border border-[#cfc9bc] bg-[#ede7da] px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[#6b6258]">
                      {role.template === 'custom' ? 'Custom responsibility' : `Template: ${role.template}`}
                    </span>
                    {role.template === 'custom' && (
                      <button type="button" onClick={() => removeRole(index)} className="rounded p-1.5 text-[#c72c2c] hover:bg-[#c72c2c]/10" aria-label="Remove custom responsibility">
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                  {role.template === 'custom' && (
                    <label className="mb-3 block">
                      <FieldLabel>Automatic task instructions for this responsibility</FieldLabel>
                      <textarea
                        value={role.instructions || ''}
                        onChange={(e) => updateRole(index, { instructions: e.target.value })}
                        placeholder="Write the standard instruction this member should receive."
                        className={`${inputClass} min-h-[70px]`}
                      />
                    </label>
                  )}
                  <FieldLabel>Assigned members ({role.members.length} selected)</FieldLabel>
                  <MemberPicker
                    members={members}
                    loading={loading}
                    selected={role.members.map((m) => m.memberId)}
                    onToggle={(member) => toggleRoleMember(index, member)}
                    onClear={() => updateRole(index, { members: [] })}
                  />
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-col gap-2 rounded border border-dashed border-[#cfc9bc] bg-[#f6f0e7] p-3 sm:flex-row">
              <input
                value={newRoleName}
                onChange={(e) => setNewRoleName(e.target.value)}
                placeholder="Add custom responsibility (e.g. Video Editor)"
                className={`${inputClass} flex-1`}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomRole(); } }}
              />
              <Button type="button" variant="secondary" onClick={addCustomRole}>Add Responsibility</Button>
            </div>

            <div className="mt-6 flex flex-wrap gap-2">
              <Button type="button" onClick={() => void handleSave()} loading={saving} disabled={saving}>
                <Save size={15} /> Save Committee
              </Button>
              <Button type="button" variant="secondary" onClick={() => setDraft(null)} disabled={saving}>Cancel</Button>
            </div>
          </section>
        ) : null}

        {loading ? (
          <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-[#c94030]" /></div>
        ) : committees.length === 0 && !draft ? (
          <EmptyState title="No committees saved yet." hint="Create a committee with a Graphic Designer, Caption Writer, Page Manager and Reviewer to assign tasks faster." />
        ) : (
          <div className="grid gap-5 lg:grid-cols-2">
            {committees.map((committee) => (
              <article key={committee.id} className={`rounded border p-5 ${committee.active ? 'border-[#cfc9bc] bg-[#ede7da]' : 'border-dashed border-[#cfc9bc] bg-[#ede7da]/60 opacity-80'}`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-bold text-[#141210]">{committee.name}</h3>
                    {committee.description && <p className="mt-1 text-sm text-[#3a3530]">{committee.description}</p>}
                  </div>
                  <span className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${committee.active ? 'border-[#2f7d4f]/40 bg-[#2f7d4f]/10 text-[#2f7d4f]' : 'border-[#cfc9bc] bg-[#f6f0e7] text-[#6b6258]'}`}>
                    {committee.active ? 'Active' : 'Inactive'}
                  </span>
                </div>
                <dl className="mt-4 space-y-2 border-t border-[#cfc9bc] pt-3">
                  {committee.roles.map((role) => (
                    <div key={role.id} className="grid grid-cols-[150px_1fr] gap-2 text-sm">
                      <dt className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#6b6258]">{role.name}</dt>
                      <dd className="text-[#141210]">
                        {role.members.length ? role.members.map((m) => m.name).join(', ') : <span className="text-[#8a8278]">No member assigned</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-4 flex flex-wrap gap-2 border-t border-[#cfc9bc] pt-4">
                  <Button type="button" size="sm" variant="secondary" onClick={() => { setDraft(draftFromCommittee(committee)); setError(null); setNotice(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                    <Edit3 size={13} /> Edit
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => void handleToggleActive(committee)}>
                    {committee.active ? 'Deactivate' : 'Activate'}
                  </Button>
                  <Button type="button" size="sm" variant="danger" onClick={() => setDeleteTarget(committee)}>
                    <Trash2 size={13} /> Delete
                  </Button>
                </div>
              </article>
            ))}
          </div>
        )}

        <div className="mt-8 rounded border border-[#cfc9bc] bg-[#ede7da] p-4 font-mono text-[11px] leading-relaxed text-[#3a3530]">
          <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-[#141210]"><UsersRound size={13} /> Member directory source</span>
          <p className="mt-1">{members.length} registered members loaded from the existing Firebase membership records. No member profiles are duplicated.</p>
        </div>
      </div>

      <DeleteModal
        isOpen={!!deleteTarget}
        title="Delete committee?"
        description={deleteTarget ? `Delete "${deleteTarget.name}"? Campaigns already created keep their copied committee snapshot.` : ''}
        isDeleting={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </AdminGuard>
  );
}
