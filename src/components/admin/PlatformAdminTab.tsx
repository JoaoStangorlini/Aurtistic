// Este programa é um software livre (Licença AGPLv3)
'use client';

import { useCallback, useEffect, useState } from 'react';
import type { PlatformAdminEntry } from '@/app/(dashboard)/admin/actions';
import {
  addOrgMemberByPlatformAdminAction,
  addPlatformAdminAction,
  archiveOrganizationAction,
  deleteOrganizationAction,
  getPlatformStatsAction,
  listAllOrganizationsForPlatformAdminAction,
  listOrgMembersForPlatformAdminAction,
  removeOrgMemberByPlatformAdminAction,
  removePlatformAdminAction,
  searchUsersForPlatformAdminAction,
  updateOrgMemberRoleByPlatformAdminAction,
  type PlatformOrganizationRow,
  type PlatformOrgMemberRow,
  type PlatformStats,
  type PlatformUserSearchResult,
} from '@/app/(dashboard)/admin/platform-actions';

interface PlatformAdminTabProps {
  platformAdmins: PlatformAdminEntry[];
  onRefreshBootstrap: () => Promise<void>;
}

type ConfirmModalState =
  | {
      type: 'archive-org';
      org: PlatformOrganizationRow;
      archive: boolean;
    }
  | {
      type: 'delete-org';
      org: PlatformOrganizationRow;
    }
  | {
      type: 'remove-member';
      member: PlatformOrgMemberRow;
    }
  | {
      type: 'remove-platform-admin';
      admin: PlatformAdminEntry;
    }
  | null;

export function PlatformAdminTab({
  platformAdmins,
  onRefreshBootstrap,
}: PlatformAdminTabProps) {
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [orgs, setOrgs] = useState<PlatformOrganizationRow[]>([]);
  const [orgFilter, setOrgFilter] = useState<'all' | 'active' | 'archived'>('active');
  const [orgSearch, setOrgSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Membros da organização selecionada
  const [selectedOrg, setSelectedOrg] = useState<PlatformOrganizationRow | null>(null);
  const [members, setMembers] = useState<PlatformOrgMemberRow[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);

  // Busca de usuários (para adicionar membro ou admin global)
  const [userQuery, setUserQuery] = useState('');
  const [userResults, setUserResults] = useState<PlatformUserSearchResult[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [newMemberRole, setNewMemberRole] = useState<'admin' | 'member' | 'guest'>('member');

  // Busca de usuários para admin global
  const [adminUserQuery, setAdminUserQuery] = useState('');
  const [adminUserResults, setAdminUserResults] = useState<PlatformUserSearchResult[]>([]);
  const [searchingAdminUsers, setSearchingAdminUsers] = useState(false);
  const [adminNotes, setAdminNotes] = useState('');

  // Modal de confirmação destrutiva
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');

  const loadPlatformData = useCallback(async () => {
    setLoading(true);
    const [statsRes, orgsRes] = await Promise.all([
      getPlatformStatsAction(),
      listAllOrganizationsForPlatformAdminAction(),
    ]);
    if (statsRes.ok) setStats(statsRes.data);
    if (orgsRes.ok) {
      setOrgs(orgsRes.data);
    } else {
      setFeedback({ type: 'err', text: orgsRes.error });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadPlatformData();
  }, [loadPlatformData]);

  const loadMembers = async (org: PlatformOrganizationRow) => {
    setSelectedOrg(org);
    setLoadingMembers(true);
    setUserResults([]);
    setUserQuery('');
    const res = await listOrgMembersForPlatformAdminAction(org.id);
    if (res.ok) {
      setMembers(res.data);
    } else {
      setFeedback({ type: 'err', text: res.error });
    }
    setLoadingMembers(false);
  };

  const handleSearchUsers = async (query: string, target: 'member' | 'admin') => {
    if (target === 'member') setSearchingUsers(true);
    else setSearchingAdminUsers(true);

    const res = await searchUsersForPlatformAdminAction(query);
    if (res.ok) {
      if (target === 'member') setUserResults(res.data);
      else setAdminUserResults(res.data);
    } else {
      setFeedback({ type: 'err', text: res.error });
    }

    if (target === 'member') setSearchingUsers(false);
    else setSearchingAdminUsers(false);
  };

  const handleAddMember = async (user: PlatformUserSearchResult) => {
    if (!selectedOrg) return;
    setBusyKey(`add-member-${user.id}`);
    const res = await addOrgMemberByPlatformAdminAction({
      orgId: selectedOrg.id,
      userId: user.id,
      fullName: user.full_name,
      email: user.email,
      avatarUrl: user.avatar_url,
      orgRole: newMemberRole,
    });
    if (res.ok) {
      setFeedback({ type: 'ok', text: `${user.full_name} adicionado à organização.` });
      await loadMembers(selectedOrg);
      await loadPlatformData();
    } else {
      setFeedback({ type: 'err', text: res.error });
    }
    setBusyKey(null);
  };

  const handleRoleChange = async (
    member: PlatformOrgMemberRow,
    orgRole: 'admin' | 'member' | 'guest'
  ) => {
    setBusyKey(`role-${member.id}`);
    const res = await updateOrgMemberRoleByPlatformAdminAction({
      memberId: member.id,
      orgRole,
    });
    if (res.ok) {
      setMembers((prev) =>
        prev.map((m) => (m.id === member.id ? { ...m, org_role: orgRole } : m))
      );
      setFeedback({ type: 'ok', text: `Papel de ${member.full_name} atualizado.` });
    } else {
      setFeedback({ type: 'err', text: res.error });
    }
    setBusyKey(null);
  };

  const handleAddPlatformAdmin = async (user: PlatformUserSearchResult) => {
    setBusyKey(`add-admin-${user.id}`);
    const res = await addPlatformAdminAction({
      userId: user.id,
      notes: adminNotes,
    });
    if (res.ok) {
      setFeedback({ type: 'ok', text: `${user.full_name} promovido a administrador global.` });
      setAdminUserResults([]);
      setAdminUserQuery('');
      setAdminNotes('');
      await onRefreshBootstrap();
      await loadPlatformData();
    } else {
      setFeedback({ type: 'err', text: res.error });
    }
    setBusyKey(null);
  };

  const executeConfirmedAction = async () => {
    if (!confirmModal) return;
    setBusyKey('confirm-modal');

    if (confirmModal.type === 'archive-org') {
      const res = await archiveOrganizationAction({
        orgId: confirmModal.org.id,
        archive: confirmModal.archive,
      });
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: confirmModal.archive
            ? `Organização "${confirmModal.org.name}" arquivada.`
            : `Organização "${confirmModal.org.name}" restaurada.`,
        });
        await loadPlatformData();
      } else {
        setFeedback({ type: 'err', text: res.error });
      }
    } else if (confirmModal.type === 'delete-org') {
      const res = await deleteOrganizationAction(confirmModal.org.id);
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: `Organização "${confirmModal.org.name}" excluída permanentemente.`,
        });
        if (selectedOrg?.id === confirmModal.org.id) {
          setSelectedOrg(null);
          setMembers([]);
        }
        await loadPlatformData();
        await onRefreshBootstrap();
      } else {
        setFeedback({ type: 'err', text: res.error });
      }
    } else if (confirmModal.type === 'remove-member') {
      const res = await removeOrgMemberByPlatformAdminAction(confirmModal.member.id);
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: `Membro "${confirmModal.member.full_name}" removido.`,
        });
        if (selectedOrg) await loadMembers(selectedOrg);
        await loadPlatformData();
      } else {
        setFeedback({ type: 'err', text: res.error });
      }
    } else if (confirmModal.type === 'remove-platform-admin') {
      const targetUserId = (confirmModal.admin as PlatformAdminEntry & { user_id?: string }).user_id;
      if (!targetUserId) {
        setFeedback({ type: 'err', text: 'ID do administrador não disponível.' });
        setBusyKey(null);
        setConfirmModal(null);
        return;
      }
      const res = await removePlatformAdminAction(targetUserId);
      if (res.ok) {
        setFeedback({ type: 'ok', text: 'Administrador global removido.' });
        await onRefreshBootstrap();
        await loadPlatformData();
      } else {
        setFeedback({ type: 'err', text: res.error });
      }
    }

    setBusyKey(null);
    setConfirmModal(null);
  };

  const filteredOrgs = orgs.filter((org) => {
    if (orgFilter === 'active' && org.archived_at) return false;
    if (orgFilter === 'archived' && !org.archived_at) return false;
    if (orgSearch.trim()) {
      const q = orgSearch.toLowerCase();
      return (
        org.name.toLowerCase().includes(q) ||
        org.slug.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Métricas Globais */}
      <div className="backdrop-card space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-fg">Visão Geral da Plataforma</h2>
            <p className="text-xs text-fg-secondary">
              Métricas agregadas via RLS para administradores globais.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadPlatformData()}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg border border-border-subtle text-xs font-semibold text-fg hover:bg-surface-hover disabled:opacity-50"
          >
            {loading ? 'Atualizando...' : 'Atualizar'}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Organizações', value: stats?.organizationsCount ?? '—' },
            { label: 'Orgs Ativas', value: stats?.activeOrganizationsCount ?? '—' },
            { label: 'Orgs Arquivadas', value: stats?.archivedOrganizationsCount ?? '—' },
            { label: 'Membros Totais', value: stats?.membersCount ?? '—' },
            { label: 'Projetos Studio', value: stats?.studioProjectsCount ?? '—' },
            { label: 'Admins Globais', value: stats?.platformAdminsCount ?? '—' },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-border-subtle bg-surface-elevated/60 px-3 py-2.5"
            >
              <p className="text-[11px] text-fg-secondary">{item.label}</p>
              <p className="text-lg font-black text-fg mt-0.5">{item.value}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Gestão de Organizações */}
      <div className="backdrop-card space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-fg">Organizações ({filteredOrgs.length})</h2>
            <p className="text-xs text-fg-secondary">
              Gerencie organizações ativas e arquivadas, membros e exclusões.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={orgSearch}
              onChange={(e) => setOrgSearch(e.target.value)}
              placeholder="Buscar por nome ou slug..."
              className="px-3 py-1.5 rounded-lg border border-border-subtle bg-surface-elevated text-xs text-fg placeholder:text-fg-secondary/60"
            />
            <div className="inline-flex rounded-lg border border-border-subtle overflow-hidden text-xs">
              {(['active', 'archived', 'all'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setOrgFilter(f)}
                  className={`px-2.5 py-1.5 font-semibold ${
                    orgFilter === f
                      ? 'bg-accent-primary text-on-accent-primary'
                      : 'text-fg-secondary hover:bg-surface-hover'
                  }`}
                >
                  {f === 'active' ? 'Ativas' : f === 'archived' ? 'Arquivadas' : 'Todas'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredOrgs.length === 0 ? (
          <p className="text-xs text-fg-secondary py-4 text-center">
            Nenhuma organização encontrada para o filtro atual.
          </p>
        ) : (
          <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl overflow-hidden">
            {filteredOrgs.map((org) => (
              <div
                key={org.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-surface-elevated/40"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-fg truncate">{org.name}</span>
                    <span className="text-[11px] font-mono text-fg-secondary">/{org.slug}</span>
                    {org.archived_at && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        Arquivada
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-fg-secondary mt-0.5">
                    {org.membersCount} membro(s)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadMembers(org)}
                    className="px-2.5 py-1 rounded-lg border border-border-subtle text-xs font-semibold text-fg hover:bg-surface-hover"
                  >
                    Membros
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmModal({
                        type: 'archive-org',
                        org,
                        archive: !org.archived_at,
                      })
                    }
                    className="px-2.5 py-1 rounded-lg border border-amber-500/30 text-xs font-semibold text-amber-300 hover:bg-amber-500/10"
                  >
                    {org.archived_at ? 'Restaurar' : 'Arquivar'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmModal({ type: 'delete-org', org })}
                    className="px-2.5 py-1 rounded-lg border border-rose-500/30 text-xs font-semibold text-rose-300 hover:bg-rose-500/10"
                  >
                    Excluir
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Gestão de Membros da Organização Selecionada */}
      {selectedOrg && (
        <div className="backdrop-card space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-fg">
                Membros de {selectedOrg.name} ({members.length})
              </h3>
              <p className="text-xs text-fg-secondary">
                Adicione usuários autenticados, altere papéis ou remova membros.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedOrg(null);
                setMembers([]);
              }}
              className="px-2.5 py-1 rounded-lg border border-border-subtle text-xs text-fg-secondary hover:text-fg"
            >
              Fechar
            </button>
          </div>

          {/* Adicionar membro */}
          <div className="p-3 rounded-xl border border-border-subtle bg-surface-elevated/40 space-y-2.5">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="Buscar usuário por email ou nome..."
                className="flex-1 px-3 py-1.5 rounded-lg border border-border-subtle bg-surface-elevated text-xs text-fg"
              />
              <select
                value={newMemberRole}
                onChange={(e) =>
                  setNewMemberRole(e.target.value as 'admin' | 'member' | 'guest')
                }
                className="px-2.5 py-1.5 rounded-lg border border-border-subtle bg-surface-elevated text-xs text-fg"
              >
                <option value="member">Membro</option>
                <option value="admin">Admin</option>
                <option value="guest">Convidado</option>
              </select>
              <button
                type="button"
                onClick={() => void handleSearchUsers(userQuery, 'member')}
                disabled={searchingUsers}
                className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary text-xs font-bold disabled:opacity-50"
              >
                {searchingUsers ? 'Buscando...' : 'Buscar'}
              </button>
            </div>

            {userResults.length > 0 && (
              <div className="divide-y divide-border-subtle border border-border-subtle rounded-lg overflow-hidden">
                {userResults.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs bg-surface-elevated/60"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-fg truncate">{u.full_name}</p>
                      <p className="text-fg-secondary truncate">{u.email}</p>
                    </div>
                    <button
                      type="button"
                      disabled={busyKey === `add-member-${u.id}`}
                      onClick={() => void handleAddMember(u)}
                      className="px-2.5 py-1 rounded-md bg-accent-primary text-on-accent-primary font-bold disabled:opacity-50"
                    >
                      Adicionar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Lista de membros */}
          {loadingMembers ? (
            <p className="text-xs text-fg-secondary">Carregando membros...</p>
          ) : members.length === 0 ? (
            <p className="text-xs text-fg-secondary">Nenhum membro nesta organização.</p>
          ) : (
            <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl overflow-hidden">
              {members.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-surface-elevated/40 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-fg truncate">{m.full_name}</p>
                    <p className="text-fg-secondary truncate">{m.email ?? m.user_id ?? '—'}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={m.org_role}
                      disabled={busyKey === `role-${m.id}`}
                      onChange={(e) =>
                        void handleRoleChange(
                          m,
                          e.target.value as 'admin' | 'member' | 'guest'
                        )
                      }
                      className="px-2 py-1 rounded-lg border border-border-subtle bg-surface-elevated text-xs text-fg"
                    >
                      <option value="admin">Admin</option>
                      <option value="member">Membro</option>
                      <option value="guest">Convidado</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setConfirmModal({ type: 'remove-member', member: m })}
                      className="px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-300 font-semibold hover:bg-rose-500/10"
                    >
                      Remover
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Gestão de Administradores Globais */}
      <div className="backdrop-card space-y-4">
        <div>
          <h2 className="text-base font-bold text-fg">
            Administradores Globais da Plataforma ({platformAdmins.length})
          </h2>
          <p className="text-xs text-fg-secondary">
            Gerenciado via <code>app_platform_admins</code>. A remoção do último admin é bloqueada.
          </p>
        </div>

        <div className="p-3 rounded-xl border border-border-subtle bg-surface-elevated/40 space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={adminUserQuery}
              onChange={(e) => setAdminUserQuery(e.target.value)}
              placeholder="Buscar usuário para conceder acesso global..."
              className="flex-1 px-3 py-1.5 rounded-lg border border-border-subtle bg-surface-elevated text-xs text-fg"
            />
            <input
              type="text"
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
              placeholder="Observação (opcional)"
              className="sm:w-52 px-3 py-1.5 rounded-lg border border-border-subtle bg-surface-elevated text-xs text-fg"
            />
            <button
              type="button"
              onClick={() => void handleSearchUsers(adminUserQuery, 'admin')}
              disabled={searchingAdminUsers}
              className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary text-xs font-bold disabled:opacity-50"
            >
              {searchingAdminUsers ? 'Buscando...' : 'Buscar'}
            </button>
          </div>

          {adminUserResults.length > 0 && (
            <div className="divide-y divide-border-subtle border border-border-subtle rounded-lg overflow-hidden">
              {adminUserResults.map((u) => (
                <div
                  key={u.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs bg-surface-elevated/60"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-fg truncate">{u.full_name}</p>
                    <p className="text-fg-secondary truncate">{u.email}</p>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === `add-admin-${u.id}`}
                    onClick={() => void handleAddPlatformAdmin(u)}
                    className="px-2.5 py-1 rounded-md bg-accent-primary text-on-accent-primary font-bold disabled:opacity-50"
                  >
                    Conceder Admin
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl overflow-hidden">
          {platformAdmins.map((adm) => {
            const isLastAdmin = platformAdmins.length <= 1;
            const admUserId = (adm as PlatformAdminEntry & { user_id?: string }).user_id;
            return (
              <div
                key={`${adm.display_name}-${adm.created_at}`}
                className="flex items-center justify-between gap-3 p-3 bg-surface-elevated/40 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-mono text-fg truncate">{adm.display_name}</p>
                  <p className="text-fg-secondary truncate">
                    {adm.notes || 'Sem observações'} • {new Date(adm.created_at).toLocaleDateString('pt-BR')}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isLastAdmin || !admUserId}
                  title={
                    isLastAdmin
                      ? 'Não é possível remover o último administrador global'
                      : 'Remover administrador global'
                  }
                  onClick={() =>
                    setConfirmModal({ type: 'remove-platform-admin', admin: adm })
                  }
                  className="px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-300 font-semibold hover:bg-rose-500/10 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Remover
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal próprio de confirmação para ações destrutivas */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface-elevated p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-fg">
              {confirmModal.type === 'archive-org' &&
                (confirmModal.archive ? 'Arquivar organização' : 'Restaurar organização')}
              {confirmModal.type === 'delete-org' && 'Excluir organização permanentemente'}
              {confirmModal.type === 'remove-member' && 'Remover membro da organização'}
              {confirmModal.type === 'remove-platform-admin' && 'Remover administrador global'}
            </h3>

            <p className="text-xs text-fg-secondary leading-relaxed">
              {confirmModal.type === 'archive-org' &&
                (confirmModal.archive
                  ? `Tem certeza que deseja arquivar "${confirmModal.org.name}"?`
                  : `Deseja restaurar "${confirmModal.org.name}" para ativa?`)}
              {confirmModal.type === 'delete-org' &&
                `Esta ação é irreversível e excluirá "${confirmModal.org.name}" e todos os seus dados associados.`}
              {confirmModal.type === 'remove-member' &&
                `Deseja remover "${confirmModal.member.full_name}" desta organização?`}
              {confirmModal.type === 'remove-platform-admin' &&
                `Deseja revogar o acesso de administrador global do usuário ${confirmModal.admin.display_name}?`}
            </p>

            {confirmModal.type === 'delete-org' && (
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-fg-secondary">
                  Digite <span className="text-fg font-bold">{confirmModal.org.name}</span> para confirmar:
                </label>
                <input
                  type="text"
                  value={deleteConfirmName}
                  onChange={(e) => setDeleteConfirmName(e.target.value)}
                  placeholder={confirmModal.org.name}
                  className="w-full px-3 py-1.5 rounded-lg border border-border-subtle bg-surface text-xs text-fg focus:outline-none focus:ring-1 focus:ring-rose-500"
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmModal(null);
                  setDeleteConfirmName('');
                }}
                disabled={busyKey === 'confirm-modal'}
                className="px-3 py-1.5 rounded-lg border border-border-subtle text-xs font-semibold text-fg-secondary hover:text-fg"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeleteConfirmName('');
                  void executeConfirmedAction();
                }}
                disabled={
                  busyKey === 'confirm-modal' ||
                  (confirmModal.type === 'delete-org' &&
                    deleteConfirmName.trim() !== confirmModal.org.name.trim())
                }
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-500 disabled:opacity-50"
              >
                {busyKey === 'confirm-modal' ? 'Processando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
