// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import type {
  Organization,
  OrganizationMember,
  OrganizationOwnershipAudit,
  OrganizationRole,
  OrganizationSubteam,
} from '@/types/organizations';
import {
  assignMemberHierarchyAction,
  deleteOrganizationRoleAction,
  getOrganizationHierarchyAction,
  removeOrganizationMemberAction,
  setSubteamLeadAction,
  transferOrganizationOwnershipAction,
  transferSubteamAssetsAndDeleteAction,
  updateOrgIdeaGatePolicyAction,
  upsertOrganizationRoleAction,
  type SubteamTransferDeleteResult,
} from '@/app/(dashboard)/organizacoes/hierarchy-actions';
import { ORG_DRIVE_PATHS } from '@/lib/studio/org-drive-paths';

const SUBTEAM_TRANSFER_FOLDER_OPTIONS = [
  { path: ORG_DRIVE_PATHS.TEAM_ROOT, label: '1 - Equipe (Pasta geral da equipe)' },
  { path: ORG_DRIVE_PATHS.ADMIN_ROOT, label: '2 - Administração' },
  { path: ORG_DRIVE_PATHS.COMM_ROOT, label: '3 - Comunicação (Acervo geral)' },
  { path: ORG_DRIVE_PATHS.COMM_STUDIO_PROJECTS, label: '3 - Comunicação/Projetos Studio' },
  { path: ORG_DRIVE_PATHS.SUBTEAMS_ROOT, label: 'Equipes (Raiz de subequipes)' },
] as const;

export interface OrganizationHierarchyPanelProps {
  organization: Organization;
  onStatusMessage?: (msg: string | null) => void;
  onSubteamTransferred?: (result: SubteamTransferDeleteResult) => void;
}

export function OrganizationHierarchyPanel({
  organization,
  onStatusMessage,
  onSubteamTransferred,
}: OrganizationHierarchyPanelProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [ownerUserId, setOwnerUserId] = useState<string | null>(organization.owner_user_id || null);
  const [requireIdeaApproval, setRequireIdeaApproval] = useState(Boolean(organization.require_idea_approval));
  const [canManage, setCanManage] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [roles, setRoles] = useState<OrganizationRole[]>([]);
  const [subteams, setSubteams] = useState<OrganizationSubteam[]>([]);
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [audit, setAudit] = useState<OrganizationOwnershipAudit[]>([]);

  // Novo cargo
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleLevel, setNewRoleLevel] = useState(60);

  // Modal de transferência de Owner
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTargetMemberId, setTransferTargetMemberId] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [transferConfirmText, setTransferConfirmText] = useState('');

  // Diálogo inline obrigatório para transferência segura & exclusão de subequipe (V3-Q6)
  const [transferSubteamId, setTransferSubteamId] = useState<string | null>(null);
  const [subteamDestKind, setSubteamDestKind] = useState<'subteam' | 'folder'>('subteam');
  const [subteamTargetId, setSubteamTargetId] = useState('');
  const [subteamTargetFolder, setSubteamTargetFolder] = useState('');
  const [subteamTransferError, setSubteamTransferError] = useState<string | null>(null);
  const [lastSubteamTransferResult, setLastSubteamTransferResult] =
    useState<SubteamTransferDeleteResult | null>(null);

  const loadHierarchy = useCallback(async () => {
    setLoading(true);
    const res = await getOrganizationHierarchyAction(organization.id);
    if (res.ok) {
      setOwnerUserId(res.ownerUserId || null);
      setRequireIdeaApproval(Boolean(res.requireIdeaApproval));
      setCanManage(res.canManageHierarchy);
      setIsOwner(res.isCurrentUserOwner);
      setRoles(res.roles);
      setSubteams(res.subteams);
      setMembers(res.members);
      setAudit(res.ownershipAudit);
    } else if (res.error) {
      onStatusMessage?.(res.error);
    }
    setLoading(false);
  }, [organization.id, onStatusMessage]);

  useEffect(() => {
    void loadHierarchy();
  }, [loadHierarchy]);

  const ownerMember = members.find((m) => m.user_id && m.user_id === ownerUserId);
  const transferCandidates = members.filter(
    (m) => m.user_id && !m.is_placeholder && m.user_id !== ownerUserId
  );

  const handleToggleRoleFlag = async (
    role: OrganizationRole,
    field: keyof Pick<
      OrganizationRole,
      | 'can_manage_hierarchy'
      | 'can_view_all_drafts'
      | 'can_approve_ideas'
      | 'can_approve_scripts'
      | 'can_approve_posts'
      | 'can_merge_branches'
      | 'can_delete_any_branch'
      | 'can_direct_edit_main'
    >
  ) => {
    if (!canManage) return;
    setSaving(true);
    const res = await upsertOrganizationRoleAction({
      organizationId: organization.id,
      roleId: role.id,
      name: role.name,
      description: role.description,
      color: role.color,
      hierarchyLevel: role.hierarchy_level,
      canManageHierarchy: field === 'can_manage_hierarchy' ? !role.can_manage_hierarchy : role.can_manage_hierarchy,
      canViewAllDrafts: field === 'can_view_all_drafts' ? !role.can_view_all_drafts : role.can_view_all_drafts,
      canApproveIdeas: field === 'can_approve_ideas' ? !role.can_approve_ideas : role.can_approve_ideas,
      canApproveScripts: field === 'can_approve_scripts' ? !role.can_approve_scripts : role.can_approve_scripts,
      canApprovePosts: field === 'can_approve_posts' ? !role.can_approve_posts : role.can_approve_posts,
      canMergeBranches: field === 'can_merge_branches' ? !role.can_merge_branches : role.can_merge_branches,
      canDeleteAnyBranch: field === 'can_delete_any_branch' ? !role.can_delete_any_branch : role.can_delete_any_branch,
      canDirectEditMain: field === 'can_direct_edit_main' ? !role.can_direct_edit_main : role.can_direct_edit_main,
    });
    setSaving(false);
    if (!res.ok) {
      onStatusMessage?.(res.error || 'Falha ao atualizar permissão do cargo.');
      return;
    }
    await loadHierarchy();
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoleName.trim() || !canManage) return;
    setSaving(true);
    const res = await upsertOrganizationRoleAction({
      organizationId: organization.id,
      name: newRoleName.trim(),
      hierarchyLevel: newRoleLevel,
      canManageHierarchy: false,
      canViewAllDrafts: false,
      canApproveIdeas: newRoleLevel >= 70,
      canApproveScripts: newRoleLevel >= 70,
      canApprovePosts: false,
      canMergeBranches: newRoleLevel >= 50,
      canDeleteAnyBranch: newRoleLevel >= 70,
      canDirectEditMain: false,
    });
    setSaving(false);
    if (!res.ok) {
      onStatusMessage?.(res.error || 'Erro ao criar cargo.');
      return;
    }
    setNewRoleName('');
    onStatusMessage?.(`Cargo "${res.role?.name}" criado com sucesso!`);
    await loadHierarchy();
  };

  const handleDeleteRole = async (roleId: string) => {
    if (!canManage) return;
    setSaving(true);
    const res = await deleteOrganizationRoleAction(organization.id, roleId);
    setSaving(false);
    if (!res.ok) {
      onStatusMessage?.(res.error || 'Falha ao excluir cargo.');
      return;
    }
    await loadHierarchy();
  };

  // Estado do accordion + auto-save por membro (Wave A)
  type MemberRowState = {
    expanded: boolean;
    roleId: string | null;
    subteamId: string | null;
    customTitle: string;
    saving: 'idle' | 'saving' | 'saved' | 'error';
    pending: boolean;
  };
  const [memberRows, setMemberRows] = useState<Record<string, MemberRowState>>({});
  const [removeTargetMember, setRemoveTargetMember] = useState<OrganizationMember | null>(null);
  const saveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const getMemberRow = (m: OrganizationMember): MemberRowState =>
    memberRows[m.id] ?? {
      expanded: false,
      roleId: m.role_id || null,
      subteamId: m.subteam_id || null,
      customTitle: m.custom_title || '',
      saving: 'idle',
      pending: false,
    };

  const persistMemberRow = useCallback(
    async (memberId: string, roleId: string | null, subteamId: string | null, customTitle: string) => {
      if (!canManage) return;
      if (saveTimersRef.current[memberId]) {
        clearTimeout(saveTimersRef.current[memberId]);
        delete saveTimersRef.current[memberId];
      }
      setMemberRows((prev) => ({
        ...prev,
        [memberId]: {
          ...(prev[memberId] ?? { expanded: false, roleId, subteamId, customTitle, pending: false, saving: 'idle' }),
          roleId,
          subteamId,
          customTitle,
          saving: 'saving',
          pending: false,
        },
      }));
      const res = await assignMemberHierarchyAction({
        organizationId: organization.id,
        memberId,
        roleId,
        subteamId,
        customTitle,
      });
      if (!res.ok) {
        setMemberRows((prev) => ({
          ...prev,
          [memberId]: { ...prev[memberId], saving: 'error' },
        }));
        onStatusMessage?.(res.error || 'Erro ao atualizar membro.');
        return;
      }
      setMemberRows((prev) => ({
        ...prev,
        [memberId]: { ...prev[memberId], saving: 'saved' },
      }));
      onStatusMessage?.('Cargo/subequipe do membro atualizados.');
      await loadHierarchy();
      setTimeout(() => {
        setMemberRows((prev) =>
          prev[memberId]?.saving === 'saved'
            ? { ...prev, [memberId]: { ...prev[memberId], saving: 'idle' } }
            : prev
        );
      }, 2000);
    },
    [canManage, organization.id, onStatusMessage, loadHierarchy]
  );

  const scheduleMemberRowChange = (
    m: OrganizationMember,
    roleId: string | null,
    subteamId: string | null,
    customTitle: string
  ) => {
    if (!canManage) return;
    setMemberRows((prev) => ({
      ...prev,
      [m.id]: {
        ...getMemberRow(m),
        roleId,
        subteamId,
        customTitle,
        pending: true,
        saving: 'idle',
      },
    }));
    if (saveTimersRef.current[m.id]) {
      clearTimeout(saveTimersRef.current[m.id]);
    }
    saveTimersRef.current[m.id] = setTimeout(() => {
      void persistMemberRow(m.id, roleId, subteamId, customTitle);
    }, 500);
  };

  const toggleMemberExpanded = (m: OrganizationMember) => {
    const current = getMemberRow(m);
    setMemberRows((prev) => ({
      ...prev,
      [m.id]: { ...current, expanded: !current.expanded },
    }));
  };

  const handleMemberChange = async (
    memberId: string,
    roleId: string | null,
    subteamId: string | null,
    customTitle: string
  ) => {
    await persistMemberRow(memberId, roleId, subteamId, customTitle);
  };

  const handleConfirmRemoveMember = async () => {
    if (!canManage || !removeTargetMember) return;
    setSaving(true);
    const res = await removeOrganizationMemberAction({
      organizationId: organization.id,
      memberId: removeTargetMember.id,
    });
    setSaving(false);
    setRemoveTargetMember(null);
    if (!res.ok) {
      onStatusMessage?.(res.error || 'Erro ao remover membro.');
      return;
    }
    onStatusMessage?.('Membro removido da organização.');
    await loadHierarchy();
  };

  const handleSubteamLead = async (subteamId: string, leadMemberId: string) => {
    if (!canManage) return;
    setSaving(true);
    const res = await setSubteamLeadAction({
      organizationId: organization.id,
      subteamId,
      leadMemberId: leadMemberId || null,
    });
    setSaving(false);
    if (!res.ok) {
      onStatusMessage?.(res.error || 'Erro ao definir líder da subequipe.');
      return;
    }
    onStatusMessage?.('Responsável da subequipe atualizado.');
    await loadHierarchy();
  };

  const handleToggleIdeaGate = async () => {
    if (!canManage) return;
    setSaving(true);
    const nextVal = !requireIdeaApproval;
    const res = await updateOrgIdeaGatePolicyAction({
      organizationId: organization.id,
      requireIdeaApproval: nextVal,
    });
    setSaving(false);
    if (!res.ok) {
      onStatusMessage?.(res.error || 'Erro ao atualizar política.');
      return;
    }
    setRequireIdeaApproval(nextVal);
    onStatusMessage?.(
      nextVal
        ? 'Aprovação obrigatória ativada para transição Sugestão → Elaboração.'
        : 'Sugestão → Elaboração liberada sem aprovação prévia.'
    );
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !transferTargetMemberId) return;
    if (transferConfirmText.trim() !== organization.name.trim()) {
      onStatusMessage?.(`Digite exatamente "${organization.name}" para confirmar a transferência.`);
      return;
    }
    setSaving(true);
    const res = await transferOrganizationOwnershipAction({
      organizationId: organization.id,
      newOwnerMemberId: transferTargetMemberId,
      reason: transferReason.trim() || undefined,
    });
    setSaving(false);
    if (!res.ok) {
      onStatusMessage?.(res.error || 'Falha ao transferir titularidade.');
      return;
    }
    setTransferOpen(false);
    setTransferConfirmText('');
    setTransferReason('');
    onStatusMessage?.('Titularidade máxima transferida com sucesso! Seu cargo agora é Diretor/Admin (Nv. 100).');
    await loadHierarchy();
  };

  const handleOpenSubteamTransfer = (subteamId: string) => {
    if (!canManage || saving) return;
    if (transferSubteamId === subteamId) {
      setTransferSubteamId(null);
      setSubteamTransferError(null);
      return;
    }
    const otherSubteamsExist = subteams.some((s) => s.id !== subteamId);
    setTransferSubteamId(subteamId);
    setSubteamDestKind(otherSubteamsExist ? 'subteam' : 'folder');
    setSubteamTargetId('');
    setSubteamTargetFolder('');
    setSubteamTransferError(null);
  };

  const handleConfirmSubteamTransferDelete = async (sourceSubteam: OrganizationSubteam) => {
    if (!canManage || saving) return;
    setSubteamTransferError(null);

    const targetSubteamId = subteamDestKind === 'subteam' ? subteamTargetId.trim() || null : null;
    const targetFolderPath = subteamDestKind === 'folder' ? subteamTargetFolder.trim() || null : null;

    if (!targetSubteamId && !targetFolderPath) {
      setSubteamTransferError(
        'Escolha obrigatoriamente uma subequipe de destino ou uma pasta da organização antes de confirmar.'
      );
      return;
    }

    setSaving(true);
    const res = await transferSubteamAssetsAndDeleteAction({
      organizationId: organization.id,
      sourceSubteamId: sourceSubteam.id,
      targetSubteamId,
      targetFolderPath,
    });
    setSaving(false);

    if (!res.ok || !res.result) {
      const msg = res.error || 'Falha ao transferir ativos e excluir subequipe.';
      setSubteamTransferError(msg);
      onStatusMessage?.(msg);
      return;
    }

    setTransferSubteamId(null);
    setSubteamTargetId('');
    setSubteamTargetFolder('');
    setLastSubteamTransferResult(res.result);
    const destLabel = res.result.target_subteam_name || res.result.target_folder_path;
    onStatusMessage?.(
      `Subequipe "${res.result.deleted_subteam_name}" encerrada com segurança: arquivos preservados em "${res.result.display_name_snapshot}" para "${destLabel}".`
    );
    onSubteamTransferred?.(res.result);
    await loadHierarchy();
  };

  if (loading) {
    return (
      <div className="p-6 text-center text-xs text-fg-muted font-mono animate-pulse">
        Carregando hierarquia, cargos e titularidade...
      </div>
    );
  }

  return (
    <div className="space-y-5 text-xs">
      {/* 1. Card do Responsável Máximo (Owner) */}
      <div className="p-4 rounded-xl bg-app border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[18px] text-[var(--accent-secondary-text)]">crown</span>
            <h4 className="font-bold text-fg uppercase tracking-wider">
              Responsável Máximo (Owner)
            </h4>
          </div>
          <p className="text-fg-secondary">
            Titular atual:{' '}
            <strong className="text-fg">
              {ownerMember ? `${ownerMember.full_name} (${ownerMember.email || 'sem e-mail'})` : 'Não definido'}
            </strong>
          </p>
          <p className="text-[11px] text-fg-muted">
            Definido automaticamente na criação da organização. Ao transferir, o titular anterior passa para Diretor/Admin (Nv. 100).
          </p>
        </div>
        {isOwner && transferCandidates.length > 0 && (
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setTransferTargetMemberId(transferCandidates[0].id);
              setTransferOpen((v) => !v);
            }}
            className="px-3.5 py-2 rounded-lg bg-amber-500/15 text-amber-900 dark:text-amber-200 border border-amber-500/40 font-bold hover:bg-amber-500 hover:text-slate-950 transition-colors cursor-pointer shrink-0"
          >
            Transferir Titularidade
          </button>
        )}
      </div>

      {transferOpen && isOwner && (
        <form
          onSubmit={handleConfirmTransfer}
          className="p-4 rounded-xl bg-surface border border-amber-500/40 space-y-3"
        >
          <h5 className="font-bold text-[var(--accent-secondary-text)]">
            Confirmar Transferência do Responsável Máximo
          </h5>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-fg-muted mb-1">Novo Responsável Máximo</label>
              <select
                value={transferTargetMemberId}
                onChange={(e) => setTransferTargetMemberId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-fg"
              >
                {transferCandidates.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name} ({m.email || m.org_role})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-fg-muted mb-1">Motivo (auditoria)</label>
              <input
                type="text"
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                placeholder="Ex.: Transição de coordenação"
                className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-fg"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] text-fg-muted mb-1">
              Digite <strong>{organization.name}</strong> para confirmar:
            </label>
            <input
              type="text"
              value={transferConfirmText}
              onChange={(e) => setTransferConfirmText(e.target.value)}
              placeholder={organization.name}
              className="w-full px-3 py-2 rounded-lg bg-app border border-border-subtle text-fg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setTransferOpen(false)}
              className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg-secondary cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold cursor-pointer"
            >
              Confirmar Transferência
            </button>
          </div>
        </form>
      )}

      {/* 2. Política de Gate na Sugestão */}
      <div className="p-3.5 rounded-xl bg-app border border-border-subtle flex items-center justify-between gap-3">
        <div>
          <span className="font-bold text-fg block">Exigir aprovação na fase Sugestão → Elaboração</span>
          <span className="text-[11px] text-fg-muted">
            Quando ativo, apenas quem tem &quot;Aprova Ideias&quot; ou liderança libera a escrita de roteiros.
          </span>
        </div>
        <input
          type="checkbox"
          checked={requireIdeaApproval}
          disabled={!canManage || saving}
          onChange={handleToggleIdeaGate}
          className="w-4 h-4 accent-accent-primary cursor-pointer"
        />
      </div>

      {/* 3. Matriz de Cargos & Alçadas */}
      <div className="space-y-2">
        <h4 className="font-bold text-fg-secondary uppercase tracking-wider">
          Matriz de Cargos &amp; Alçadas ({roles.length})
        </h4>
        <div className="overflow-x-auto rounded-xl border border-border-subtle bg-app">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border-subtle text-[10px] uppercase text-fg-muted">
                <th className="py-2 px-3">Cargo</th>
                <th className="py-2 px-2">Nv.</th>
                <th className="py-2 px-2 text-center">Ver Rasc.</th>
                <th className="py-2 px-2 text-center">Edit main</th>
                <th className="py-2 px-2 text-center">Mesclar</th>
                <th className="py-2 px-2 text-center">Del Branch</th>
                <th className="py-2 px-2 text-center">Ideias</th>
                <th className="py-2 px-2 text-center">Roteiros</th>
                <th className="py-2 px-2 text-center">Posts</th>
                <th className="py-2 px-2 text-center">Gerir</th>
                <th className="py-2 px-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {roles.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 px-3 font-bold text-fg">{r.name}</td>
                  <td className="py-2 px-2 font-mono text-fg-secondary">{r.hierarchy_level}</td>
                  {(
                    [
                      'can_view_all_drafts',
                      'can_direct_edit_main',
                      'can_merge_branches',
                      'can_delete_any_branch',
                      'can_approve_ideas',
                      'can_approve_scripts',
                      'can_approve_posts',
                      'can_manage_hierarchy',
                    ] as const
                  ).map((flag) => (
                    <td key={flag} className="py-2 px-2 text-center">
                      <input
                        type="checkbox"
                        checked={Boolean(r[flag])}
                        disabled={!canManage || saving}
                        onChange={() => handleToggleRoleFlag(r, flag)}
                        className="accent-accent-primary cursor-pointer"
                      />
                    </td>
                  ))}
                  <td className="py-2 px-2 text-right">
                    {canManage && r.slug !== 'director' && r.slug !== 'member' && (
                      <button
                        type="button"
                        onClick={() => handleDeleteRole(r.id)}
                        className="text-rose-700 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-300 cursor-pointer"
                        title="Excluir cargo"
                      >
                        <span className="material-symbols-outlined text-[15px]">delete</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {canManage && (
          <form onSubmit={handleCreateRole} className="flex flex-wrap gap-2 items-center pt-1">
            <input
              type="text"
              value={newRoleName}
              onChange={(e) => setNewRoleName(e.target.value)}
              placeholder="Novo cargo (ex.: Curador Científico)..."
              className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
            />
            <input
              type="number"
              min={1}
              max={99}
              value={newRoleLevel}
              onChange={(e) => setNewRoleLevel(Number(e.target.value) || 50)}
              className="w-20 px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-fg font-mono"
            />
            <button
              type="submit"
              disabled={saving}
              className="px-3.5 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer"
            >
              + Criar Cargo
            </button>
          </form>
        )}
      </div>

      {/* 4. Responsáveis de Subequipe, Transferência Segura (V3-Q6) & Auditoria */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-3.5 rounded-xl bg-app border border-border-subtle space-y-3">
          <h4 className="font-bold text-fg-secondary uppercase tracking-wider">
            Subequipes &amp; Responsáveis ({subteams.length})
          </h4>

          {lastSubteamTransferResult && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-emerald-800 dark:text-emerald-300">
                  Transferência segura concluída
                </span>
                <button
                  type="button"
                  onClick={() => setLastSubteamTransferResult(null)}
                  className="text-[11px] text-fg-secondary hover:text-fg cursor-pointer"
                >
                  Fechar
                </button>
              </div>
              <p className="text-[11px] text-fg-secondary">
                Subequipe removida: <strong className="text-fg">{lastSubteamTransferResult.deleted_subteam_name}</strong>.
                Nenhum arquivo foi apagado — atalho criado:{' '}
                <strong className="text-fg">{lastSubteamTransferResult.display_name_snapshot}</strong> em{' '}
                <strong className="text-fg">
                  {lastSubteamTransferResult.target_subteam_name || lastSubteamTransferResult.target_folder_path}
                </strong>.
              </p>
              <p className="text-[11px] text-fg-muted">
                Preservados: {lastSubteamTransferResult.preserved_files_count} item(ns) no Cofre •
                Transferidos: {lastSubteamTransferResult.transferred_projects_count} projeto(s),{' '}
                {lastSubteamTransferResult.transferred_tasks_count} tarefa(s),{' '}
                {lastSubteamTransferResult.transferred_members_count} membro(s).
              </p>
            </div>
          )}

          {subteams.length === 0 ? (
            <p className="text-fg-muted">Nenhuma subequipe cadastrada nesta organização.</p>
          ) : (
            <div className="space-y-2.5">
              {subteams.map((s) => {
                const otherSubteams = subteams.filter((other) => other.id !== s.id);
                const isTransferOpenForThis = transferSubteamId === s.id;
                const canConfirmTransfer =
                  (subteamDestKind === 'subteam' && Boolean(subteamTargetId)) ||
                  (subteamDestKind === 'folder' && Boolean(subteamTargetFolder));

                return (
                  <div key={s.id} className="space-y-2 border-b border-border-subtle/60 pb-2.5 last:border-b-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-fg truncate">{s.name}</span>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={`Responsável por ${s.name}`}
                          value={s.lead_member_id || ''}
                          disabled={!canManage || saving}
                          onChange={(e) => handleSubteamLead(s.id, e.target.value)}
                          className="px-2.5 py-1 rounded-lg bg-surface border border-border-subtle text-fg max-w-[180px]"
                        >
                          <option value="">Sem líder</option>
                          {members
                            .filter((m) => !m.is_placeholder)
                            .map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.full_name}
                              </option>
                            ))}
                        </select>
                        {canManage && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleOpenSubteamTransfer(s.id)}
                            className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 text-[11px] font-bold transition-colors cursor-pointer"
                            title={`Transferir ativos e excluir ${s.name}`}
                          >
                            {isTransferOpenForThis ? 'Fechar' : 'Transferir e excluir'}
                          </button>
                        )}
                      </div>
                    </div>

                    {isTransferOpenForThis && canManage && (
                      <div className="p-3 rounded-xl bg-surface border border-rose-500/35 space-y-2.5">
                        <p className="font-bold text-rose-800 dark:text-rose-300">
                          Transferência obrigatória antes de excluir &quot;{s.name}&quot;
                        </p>
                        <p className="text-[11px] text-fg-secondary leading-relaxed">
                          Nenhum arquivo físico será apagado. O acervo ficará preservado e acessível pelo atalho{' '}
                          <strong className="text-fg">Arquivos de {s.name}</strong> no destino escolhido, junto com
                          projetos, tarefas, demandas e membros.
                        </p>

                        <div className="flex flex-wrap gap-2">
                          {otherSubteams.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setSubteamDestKind('subteam');
                                setSubteamTransferError(null);
                              }}
                              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                subteamDestKind === 'subteam'
                                  ? 'bg-accent-primary text-on-accent-primary border-accent-primary'
                                  : 'bg-app text-fg-secondary border-border-subtle hover:text-fg'
                              }`}
                            >
                              Para outra subequipe
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSubteamDestKind('folder');
                              setSubteamTransferError(null);
                            }}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                              subteamDestKind === 'folder'
                                ? 'bg-accent-primary text-on-accent-primary border-accent-primary'
                                : 'bg-app text-fg-secondary border-border-subtle hover:text-fg'
                            }`}
                          >
                            Para pasta da organização
                          </button>
                        </div>

                        {subteamDestKind === 'subteam' && otherSubteams.length > 0 ? (
                          <div>
                            <label className="block text-[11px] text-fg-secondary mb-1">
                              Subequipe de destino (obrigatório)
                            </label>
                            <select
                              value={subteamTargetId}
                              disabled={saving}
                              onChange={(e) => {
                                setSubteamTargetId(e.target.value);
                                setSubteamTransferError(null);
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
                            >
                              <option value="">Selecione a subequipe de destino...</option>
                              {otherSubteams.map((other) => (
                                <option key={other.id} value={other.id}>
                                  {other.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div>
                            <label className="block text-[11px] text-fg-secondary mb-1">
                              Pasta da organização (obrigatório)
                            </label>
                            <select
                              value={subteamTargetFolder}
                              disabled={saving}
                              onChange={(e) => {
                                setSubteamTargetFolder(e.target.value);
                                setSubteamTransferError(null);
                              }}
                              className="w-full px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
                            >
                              <option value="">Selecione a pasta da organização...</option>
                              {SUBTEAM_TRANSFER_FOLDER_OPTIONS.map((opt) => (
                                <option key={opt.path} value={opt.path}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        {subteamTransferError && (
                          <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                            {subteamTransferError}
                          </p>
                        )}

                        <div className="flex flex-wrap justify-end gap-2 pt-1">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setTransferSubteamId(null);
                              setSubteamTransferError(null);
                            }}
                            className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={saving || !canConfirmTransfer}
                            onClick={() => handleConfirmSubteamTransferDelete(s)}
                            className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold disabled:opacity-50 cursor-pointer"
                          >
                            {saving ? 'Transferindo...' : 'Confirmar transferência e excluir'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="p-3.5 rounded-xl bg-app border border-border-subtle space-y-2">
          <h4 className="font-bold text-fg-secondary uppercase tracking-wider">
            Auditoria de Titularidade
          </h4>
          {audit.length === 0 ? (
            <p className="text-fg-muted">Nenhuma transferência registrada.</p>
          ) : (
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {audit.map((a) => {
                const prevName = members.find((m) => m.user_id === a.previous_owner_user_id)?.full_name;
                const nextName = members.find((m) => m.user_id === a.new_owner_user_id)?.full_name;
                return (
                  <div key={a.id} className="text-[11px] text-fg-secondary border-b border-border-subtle/50 pb-1">
                    <span>
                      {prevName ? `${prevName} → ` : 'Inicial → '}
                      <strong className="text-fg">{nextName || 'Titular'}</strong>
                    </span>
                    {a.reason && <span className="block text-fg-muted">{a.reason}</span>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 5. Atribuição de Cargo/Subequipe por Membro (Accordion + Auto-save) */}
      <div className="space-y-2">
        <h4 className="font-bold text-fg-secondary uppercase tracking-wider">
          Cargos &amp; Subequipes dos Membros
        </h4>
        <div className="space-y-1.5">
          {members.map((m) => {
            const isMemberOwner = Boolean(m.user_id && m.user_id === ownerUserId);
            const row = getMemberRow(m);
            const currentSubteam = subteams.find((s) => s.id === row.subteamId);
            const isSubteamLead = Boolean(currentSubteam && currentSubteam.lead_member_id === m.id);

            return (
              <div
                key={m.id}
                className="rounded-xl bg-app border border-border-subtle overflow-hidden"
              >
                <div className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleMemberExpanded(m)}
                      className="p-1 rounded-lg hover:bg-surface text-fg-secondary cursor-pointer"
                      aria-label={row.expanded ? 'Recolher membro' : 'Expandir membro'}
                    >
                      {row.expanded ? '▲' : '▼'}
                    </button>
                    <div className="min-w-0">
                      <span className="font-bold text-fg">
                        {m.full_name} {isMemberOwner ? '👑' : ''}
                      </span>
                      <span className="block text-[10px] text-fg-muted truncate">{m.email || 'Sem e-mail'}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {row.saving === 'saving' && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-fg-secondary animate-pulse">
                        ☁ Salvando...
                      </span>
                    )}
                    {row.saving === 'saved' && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-500">
                        ✓ Salvo
                      </span>
                    )}
                    {row.saving === 'error' && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-rose-500">
                        ✕ Erro
                      </span>
                    )}
                    <select
                      value={row.roleId || ''}
                      disabled={!canManage || saving || isMemberOwner}
                      onChange={(e) => scheduleMemberRowChange(m, e.target.value || null, row.subteamId, row.customTitle)}
                      className="px-2.5 py-1 rounded-lg bg-surface border border-border-subtle text-fg"
                    >
                      {roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} (Nv.{r.hierarchy_level})
                        </option>
                      ))}
                    </select>
                    <select
                      value={row.subteamId || ''}
                      disabled={!canManage || saving}
                      onChange={(e) => scheduleMemberRowChange(m, row.roleId, e.target.value || null, row.customTitle)}
                      className="px-2.5 py-1 rounded-lg bg-surface border border-border-subtle text-fg"
                    >
                      <option value="">Geral</option>
                      {subteams.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {row.expanded && (
                  <div className="px-3 pb-3 pt-2 border-t border-border-subtle/60 bg-surface/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="text"
                        value={row.customTitle}
                        disabled={!canManage || saving}
                        onChange={(e) => scheduleMemberRowChange(m, row.roleId, row.subteamId, e.target.value)}
                        placeholder="Título personalizado..."
                        className="px-2.5 py-1 rounded-lg bg-surface border border-border-subtle text-fg text-xs w-44"
                      />
                      {currentSubteam && canManage && (
                        <button
                          type="button"
                          disabled={saving || isSubteamLead}
                          onClick={() => handleSubteamLead(currentSubteam.id, m.id)}
                          className="px-2.5 py-1 rounded-lg border border-border-subtle bg-surface text-fg hover:bg-app disabled:opacity-50 cursor-pointer"
                        >
                          {isSubteamLead
                            ? `✓ Responsável por ${currentSubteam.name}`
                            : `Tornar responsável por ${currentSubteam.name}`}
                        </button>
                      )}
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-2">
                        {!isMemberOwner && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => setRemoveTargetMember(m)}
                            className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer"
                          >
                            Remover
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={row.saving === 'saving'}
                          onClick={() => void handleMemberChange(m.id, row.roleId, row.subteamId, row.customTitle)}
                          className="px-3 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          Salvar agora
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {removeTargetMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-surface border border-border-subtle p-5 space-y-4 shadow-xl">
            <h4 className="text-base font-bold text-fg">Remover membro da organização</h4>
            <p className="text-xs text-fg-secondary leading-relaxed">
              Tem certeza que deseja remover <strong className="text-fg">{removeTargetMember.full_name}</strong>?
              Se for responsável por alguma subequipe, a liderança será desvinculada automaticamente.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setRemoveTargetMember(null)}
                className="px-3 py-1.5 rounded-lg border border-border-subtle bg-app text-fg text-xs font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmRemoveMember()}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Removendo...' : 'Confirmar remoção'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
