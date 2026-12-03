// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useState } from 'react';
import { useStudioHostAdapter } from '../host-adapter';
import type { StudioDraft } from './types';

export interface StudioTransferModalSource {
  type: 'draft' | 'project';
  id: string;
  title: string;
  orgSlug?: string | null;
  slotIndex?: number;
  branchId?: string;
  draftSnapshot?: StudioDraft;
}

export interface StudioTransferModalProps {
  open: boolean;
  source: StudioTransferModalSource | null;
  organizations: Array<{ id: string; name: string; slug: string }>;
  defaultOrgId?: string | null;
  availableProjects?: Array<{ id: string; title: string; organization_id?: string }>;
  onClose: () => void;
  onSuccess?: (result: {
    targetProjectId?: string;
    targetBranchName?: string;
    targetDraftId?: string;
  }) => void;
}

export function StudioTransferModal({
  open,
  source,
  organizations,
  defaultOrgId,
  availableProjects = [],
  onClose,
  onSuccess,
}: StudioTransferModalProps) {
  const adapter = useStudioHostAdapter();
  const [mode, setMode] = useState<'move' | 'copy'>('move');
  const [destType, setDestType] = useState<'project' | 'draft'>('project');
  const [fetchedOrgs, setFetchedOrgs] = useState<Array<{ id: string; name: string; slug: string }>>([]);
  const orgList = organizations.length > 0 ? organizations : fetchedOrgs;
  const [selectedOrgId, setSelectedOrgId] = useState<string>(
    defaultOrgId || orgList[0]?.id || '',
  );

  useEffect(() => {
    if (!open || organizations.length > 0 || !adapter.projects.listUserOrganizations) return;
    let active = true;
    void adapter.projects.listUserOrganizations().then((rows) => {
      if (!active) return;
      setFetchedOrgs(rows);
      if (rows.length > 0) {
        setSelectedOrgId((prev) => prev || defaultOrgId || rows[0].id);
      }
    });
    return () => {
      active = false;
    };
  }, [open, organizations.length, adapter.projects, defaultOrgId]);
  const [targetProjectId, setTargetProjectId] = useState<string>('');
  const [newProjectTitle, setNewProjectTitle] = useState<string>('');
  const [branchMode, setBranchMode] = useState<'personal' | 'main' | 'new'>('personal');
  const [newBranchName, setNewBranchName] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [loadedOrgProjects, setLoadedOrgProjects] = useState<Array<{ id: string; title: string; organization_id?: string }>>([]);

  useEffect(() => {
    if (!open || !selectedOrgId || !adapter.projects?.listOrgProjects) return;
    let active = true;
    void adapter.projects.listOrgProjects(selectedOrgId).then((rows) => {
      if (active) {
        setLoadedOrgProjects(rows.map((r) => ({ ...r, organization_id: selectedOrgId })));
      }
    });
    return () => {
      active = false;
    };
  }, [open, selectedOrgId, adapter.projects]);

  if (!open || !source) return null;

  const selectedOrg = orgList.find((o) => o.id === selectedOrgId) ?? orgList[0];
  const orgProjects = loadedOrgProjects.length > 0
    ? loadedOrgProjects
    : availableProjects.filter(
        (p) => !selectedOrg || p.organization_id === selectedOrg.id,
      );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adapter.projects.transferAsset) {
      setError('Transferência não configurada neste host.');
      return;
    }
    if (destType === 'project' && !selectedOrg) {
      setError('Selecione uma organização de destino.');
      return;
    }
    if (destType === 'project' && branchMode === 'new' && !newBranchName.trim()) {
      setError('Informe o nome da nova branch.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await adapter.projects.transferAsset({
        mode,
        source:
          source.type === 'draft'
            ? {
                type: 'draft',
                draftId: source.id,
                slotIndex: source.slotIndex,
                orgSlug: source.orgSlug,
                draftSnapshot: source.draftSnapshot,
              }
            : {
                type: 'project',
                projectId: source.id,
                branchId: source.branchId,
              },
        destination:
          destType === 'draft'
            ? {
                type: 'draft',
                orgSlug: selectedOrg?.slug ?? null,
                title: newProjectTitle.trim() || `${source.title} (Cópia)`,
              }
            : {
                type: 'project',
                organizationId: selectedOrg!.id,
                orgSlug: selectedOrg!.slug,
                targetProjectId: targetProjectId || undefined,
                newProjectTitle: !targetProjectId
                  ? newProjectTitle.trim() || source.title
                  : undefined,
                branchMode,
                newBranchName: branchMode === 'new' ? newBranchName.trim() : undefined,
              },
      });

      if (!res.ok) {
        setError(res.error || 'Falha ao transferir arte.');
        return;
      }

      onSuccess?.({
        targetProjectId: res.targetProjectId,
        targetBranchName: res.targetBranchName,
        targetDraftId: res.targetDraftId,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro inesperado.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Mover ou Copiar Arte"
    >
      <div className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface p-4 text-fg shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold">Mover ou Copiar Arte</h2>
            <p className="text-xs text-fg-muted truncate max-w-[280px]">{source.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-fg-muted hover:bg-elevated hover:text-fg hover:text-fg"
            aria-label="Fechar"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Toggle Mover vs Copiar */}
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-white/5 p-1">
            <button
              type="button"
              onClick={() => setMode('move')}
              className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                mode === 'move' ? 'bg-indigo-500 text-white' : 'text-fg-muted hover:text-fg'
              }`}
            >
              Mover (padrão)
            </button>
            <button
              type="button"
              onClick={() => setMode('copy')}
              className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                mode === 'copy' ? 'bg-indigo-500 text-white' : 'text-fg-muted hover:text-fg'
              }`}
            >
              Copiar
            </button>
          </div>

          {/* Tipo de destino */}
          <div className="flex gap-2 text-xs">
            <button
              type="button"
              onClick={() => setDestType('project')}
              className={`flex-1 rounded-lg border px-3 py-2 text-left transition ${
                destType === 'project'
                  ? 'border-indigo-500 bg-indigo-500/15 text-fg'
                  : 'border-border-subtle bg-elevated text-fg-muted'
              }`}
            >
              Para Projeto da Org
            </button>
            <button
              type="button"
              onClick={() => setDestType('draft')}
              className={`flex-1 rounded-lg border px-3 py-2 text-left transition ${
                destType === 'draft'
                  ? 'border-indigo-500 bg-indigo-500/15 text-fg'
                  : 'border-border-subtle bg-elevated text-fg-muted'
              }`}
            >
              Para Rascunho
            </button>
          </div>

          {destType === 'project' && (
            <>
              {orgList.length > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-fg-muted">
                    Organização
                  </label>
                  <select
                    value={selectedOrg?.id || ''}
                    onChange={(e) => {
                      setSelectedOrgId(e.target.value);
                      setTargetProjectId('');
                    }}
                    className="w-full rounded-lg border border-border-subtle bg-app px-3 py-2 text-xs text-fg"
                  >
                    {orgList.map((org) => (
                      <option key={org.id} value={org.id}>
                        {org.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-fg-muted">
                  Projeto de destino
                </label>
                <select
                  value={targetProjectId}
                  onChange={(e) => setTargetProjectId(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-app px-3 py-2 text-xs text-fg"
                >
                  <option value="">+ Criar novo projeto na organização</option>
                  {orgProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>

              {!targetProjectId && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-fg-muted">
                    Nome do novo projeto
                  </label>
                  <input
                    type="text"
                    value={newProjectTitle}
                    onChange={(e) => setNewProjectTitle(e.target.value)}
                    placeholder={source.title}
                    className="w-full rounded-lg border border-border-subtle bg-app px-3 py-2 text-xs text-fg placeholder:text-fg-muted"
                  />
                </div>
              )}

              {/* Seletor de Branch obrigatório */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-fg-muted">
                  Branch de destino
                </label>
                <div className="space-y-1.5 text-xs">
                  <label className="flex items-center gap-2 rounded-lg border border-border-subtle bg-elevated px-3 py-2 cursor-pointer">
                    <input
                      type="radio"
                      name="branchMode"
                      checked={branchMode === 'personal'}
                      onChange={() => setBranchMode('personal')}
                    />
                    <span>Sua branch (padrão)</span>
                  </label>
                  <label className="flex items-center gap-2 rounded-lg border border-border-subtle bg-elevated px-3 py-2 cursor-pointer">
                    <input
                      type="radio"
                      name="branchMode"
                      checked={branchMode === 'main'}
                      onChange={() => setBranchMode('main')}
                    />
                    <span>Branch principal (main)</span>
                  </label>
                  <label className="flex items-center gap-2 rounded-lg border border-border-subtle bg-elevated px-3 py-2 cursor-pointer">
                    <input
                      type="radio"
                      name="branchMode"
                      checked={branchMode === 'new'}
                      onChange={() => setBranchMode('new')}
                    />
                    <span>Criar nova branch</span>
                  </label>
                </div>

                {branchMode === 'new' && (
                  <input
                    type="text"
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="ex: revisao-capa"
                    className="mt-2 w-full rounded-lg border border-border-subtle bg-app px-3 py-2 text-xs text-fg placeholder:text-fg-muted"
                  />
                )}
              </div>
            </>
          )}

          {destType === 'draft' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-fg-muted">
                Título do rascunho
              </label>
              <input
                type="text"
                value={newProjectTitle}
                onChange={(e) => setNewProjectTitle(e.target.value)}
                placeholder={`${source.title} (Cópia)`}
                className="w-full rounded-lg border border-border-subtle bg-app px-3 py-2 text-xs text-fg placeholder:text-fg-muted"
              />
            </div>
          )}

          {error && (
            <p className="rounded-lg bg-red-500/15 px-3 py-2 text-xs text-red-300">{error}</p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-3 py-2 text-xs text-fg-muted hover:bg-elevated hover:text-fg"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
            >
              {submitting ? 'Transferindo...' : mode === 'move' ? 'Mover arte' : 'Copiar arte'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
