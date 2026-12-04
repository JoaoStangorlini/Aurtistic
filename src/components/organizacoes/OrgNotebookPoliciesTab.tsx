// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  NotebookDeleteOthersRule,
  NotebookEditOthersRule,
  NotebookRecord,
  NotebookRoleRule,
  OrgNotebookPolicy,
} from '@/lib/notebooks/notebook-types';
import {
  getOrgNotebookPoliciesAction,
  listNotebooksAction,
  upsertOrgNotebookPolicyAction,
} from '@/app/(dashboard)/notebooks-actions';

export interface OrgNotebookPoliciesTabProps {
  organizationId: string;
  onStatusMessage?: (msg: string | null) => void;
}

interface PolicyDraft {
  create_notebook_role: NotebookRoleRule;
  create_entry_role: NotebookRoleRule;
  edit_own_entry: boolean;
  edit_others_role: NotebookEditOthersRule;
  delete_others_role: NotebookDeleteOthersRule;
}

const DEFAULT_POLICY_DRAFT: PolicyDraft = {
  create_notebook_role: 'admins_only',
  create_entry_role: 'all_members',
  edit_own_entry: true,
  edit_others_role: 'admins_only',
  delete_others_role: 'admins_only',
};

function toDraft(policy?: OrgNotebookPolicy | null): PolicyDraft {
  if (!policy) return { ...DEFAULT_POLICY_DRAFT };
  return {
    create_notebook_role: policy.create_notebook_role,
    create_entry_role: policy.create_entry_role,
    edit_own_entry: policy.edit_own_entry,
    edit_others_role: policy.edit_others_role,
    delete_others_role: policy.delete_others_role,
  };
}

export function OrgNotebookPoliciesTab({
  organizationId,
  onStatusMessage,
}: OrgNotebookPoliciesTabProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notebooks, setNotebooks] = useState<NotebookRecord[]>([]);
  const [policies, setPolicies] = useState<OrgNotebookPolicy[]>([]);
  const [selectedNotebookId, setSelectedNotebookId] = useState<string>('__default__');
  const [draft, setDraft] = useState<PolicyDraft>(DEFAULT_POLICY_DRAFT);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const [polRes, nbRes] = await Promise.all([
      getOrgNotebookPoliciesAction(organizationId),
      listNotebooksAction(organizationId),
    ]);

    if (polRes.ok) {
      setPolicies(polRes.policies);
    } else if (polRes.error) {
      onStatusMessage?.(polRes.error);
    }

    if (nbRes.ok) {
      setNotebooks(nbRes.notebooks);
    }
    setLoading(false);
  }, [organizationId, onStatusMessage]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activePolicy = useMemo(() => {
    if (selectedNotebookId === '__default__') {
      return policies.find((p) => p.notebook_id === null) || null;
    }
    return (
      policies.find((p) => p.notebook_id === selectedNotebookId) ||
      policies.find((p) => p.notebook_id === null) ||
      null
    );
  }, [policies, selectedNotebookId]);

  const hasSpecificOverride = useMemo(() => {
    if (selectedNotebookId === '__default__') return false;
    return policies.some((p) => p.notebook_id === selectedNotebookId);
  }, [policies, selectedNotebookId]);

  useEffect(() => {
    setDraft(toDraft(activePolicy));
  }, [activePolicy]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    onStatusMessage?.(null);

    const targetNotebookId = selectedNotebookId === '__default__' ? null : selectedNotebookId;
    const res = await upsertOrgNotebookPolicyAction({
      organizationId,
      notebookId: targetNotebookId,
      ...draft,
    });

    if (res.ok && res.policy) {
      setPolicies((prev) => {
        const filtered = prev.filter((p) => p.id !== res.policy!.id);
        return [...filtered, res.policy!];
      });
      onStatusMessage?.(
        targetNotebookId
          ? 'Política específica do caderno salva com sucesso.'
          : 'Política padrão da organização salva com sucesso.'
      );
    } else {
      onStatusMessage?.(res.error || 'Erro ao salvar política de cadernos.');
    }

    setSaving(false);
  };

  if (loading) {
    return (
      <div className="py-10 text-center text-xs text-fg-muted">
        Carregando políticas de cadernos...
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="rounded-xl border border-border-subtle bg-app p-3.5 text-xs text-fg-secondary space-y-1">
        <p className="font-bold text-fg">Permissões RBAC dos Cadernos da Organização</p>
        <p>
          Configure quem pode criar cadernos, registrar ocorrências/relatos e editar ou excluir
          registros de outros membros. Você pode definir a regra padrão da organização ou
          sobrescrever para um caderno específico.
        </p>
      </div>

      {/* Seletor de Escopo da Política */}
      <div className="rounded-xl border border-border-subtle bg-app p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-bold text-fg">Alvo da Política</label>
          {selectedNotebookId !== '__default__' && (
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                hasSpecificOverride
                  ? 'bg-accent-primary/15 text-accent-primary'
                  : 'bg-surface text-fg-muted border border-border-subtle'
              }`}
            >
              {hasSpecificOverride ? 'Override específico ativo' : 'Herdando política padrão'}
            </span>
          )}
        </div>
        <select
          value={selectedNotebookId}
          onChange={(e) => setSelectedNotebookId(e.target.value)}
          className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs text-fg focus:border-accent-primary focus:outline-none cursor-pointer"
        >
          <option value="__default__">Padrão da Organização (todos os cadernos sem override)</option>
          {notebooks.map((nb) => {
            const hasOverride = policies.some((p) => p.notebook_id === nb.id);
            return (
              <option key={nb.id} value={nb.id}>
                Caderno: {nb.title} {hasOverride ? '• (Override ativo)' : ''}
              </option>
            );
          })}
        </select>
      </div>

      {/* Campos RBAC */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border-subtle bg-app p-3.5 space-y-1.5">
          <label className="block text-xs font-bold text-fg">Quem pode criar novos cadernos</label>
          <select
            value={draft.create_notebook_role}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                create_notebook_role: e.target.value as NotebookRoleRule,
              }))
            }
            className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs text-fg focus:border-accent-primary focus:outline-none cursor-pointer"
          >
            <option value="admins_only">Apenas Administradores</option>
            <option value="subteam_leads">Admins e Líderes de Subequipe</option>
            <option value="all_members">Todos os Membros</option>
          </select>
        </div>

        <div className="rounded-xl border border-border-subtle bg-app p-3.5 space-y-1.5">
          <label className="block text-xs font-bold text-fg">Quem pode criar registros</label>
          <select
            value={draft.create_entry_role}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                create_entry_role: e.target.value as NotebookRoleRule,
              }))
            }
            className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs text-fg focus:border-accent-primary focus:outline-none cursor-pointer"
          >
            <option value="admins_only">Apenas Administradores</option>
            <option value="subteam_leads">Admins e Líderes de Subequipe</option>
            <option value="all_members">Todos os Membros</option>
          </select>
        </div>

        <div className="rounded-xl border border-border-subtle bg-app p-3.5 space-y-1.5">
          <label className="block text-xs font-bold text-fg">
            Editar registros de outros membros
          </label>
          <select
            value={draft.edit_others_role}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                edit_others_role: e.target.value as NotebookEditOthersRule,
              }))
            }
            className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs text-fg focus:border-accent-primary focus:outline-none cursor-pointer"
          >
            <option value="admins_only">Apenas Administradores</option>
            <option value="subteam_leads">Admins e Líderes de Subequipe</option>
            <option value="never">Nunca (somente o autor)</option>
          </select>
        </div>

        <div className="rounded-xl border border-border-subtle bg-app p-3.5 space-y-1.5">
          <label className="block text-xs font-bold text-fg">
            Excluir registros de outros membros
          </label>
          <select
            value={draft.delete_others_role}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                delete_others_role: e.target.value as NotebookDeleteOthersRule,
              }))
            }
            className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs text-fg focus:border-accent-primary focus:outline-none cursor-pointer"
          >
            <option value="admins_only">Apenas Administradores</option>
            <option value="never">Nunca (somente o autor)</option>
          </select>
        </div>
      </div>

      {/* Toggle edit_own_entry */}
      <label className="flex cursor-pointer items-center justify-between rounded-xl border border-border-subtle bg-app p-3.5 text-xs">
        <div>
          <span className="font-bold text-fg block">Autor pode editar o próprio registro</span>
          <span className="text-[11px] text-fg-muted">
            Quando desativado, apenas quem tem permissão de edição de terceiros pode alterar após
            publicar.
          </span>
        </div>
        <input
          type="checkbox"
          checked={draft.edit_own_entry}
          onChange={(e) =>
            setDraft((prev) => ({ ...prev, edit_own_entry: e.target.checked }))
          }
          className="h-4 w-4 rounded border-border-strong accent-accent-primary cursor-pointer"
        />
      </label>

      <div className="flex justify-end pt-1">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-xl bg-accent-primary px-4 py-2 text-xs font-bold text-on-accent-primary transition hover:bg-accent-primary-hover disabled:opacity-50 cursor-pointer shadow-sm"
        >
          <span className="material-symbols-outlined text-[16px]">save</span>
          <span>{saving ? 'Salvando...' : 'Salvar Política de Cadernos'}</span>
        </button>
      </div>
    </form>
  );
}

export default OrgNotebookPoliciesTab;
