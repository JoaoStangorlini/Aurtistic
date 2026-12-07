// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useState } from 'react';
import type {
  StudioDocumentBranch,
  StudioDocumentCommit,
  StudioProjectDocument,
} from '../types/studio-projects';
import type { OrganizationMember } from '../types/organizations';
import { useStudioHostAdapter } from '../host-adapter';

export interface StudioBranchManagerPanelProps {
  projectId: string;
  documents: StudioProjectDocument[];
  branches: StudioDocumentBranch[];
  commits: StudioDocumentCommit[];
  members: OrganizationMember[];
  canManageBranches: boolean;
  activeDocId?: string;
  onSelectDoc?: (docId: string) => void;
  onRefresh: () => Promise<void> | void;
}

export function StudioBranchManagerPanel({
  documents,
  branches,
  commits,
  members,
  canManageBranches,
  activeDocId,
  onSelectDoc,
  onRefresh,
}: StudioBranchManagerPanelProps) {
  const adapter = useStudioHostAdapter();
  const [selectedDocId, setSelectedDocId] = useState(activeDocId || documents[0]?.id || '');
  const [selectedBranchId, setSelectedBranchId] = useState('');

  useEffect(() => {
    if (activeDocId && documents.some((d) => d.id === activeDocId)) {
      setSelectedDocId(activeDocId);
      setSelectedBranchId('');
    } else if (!documents.some((d) => d.id === selectedDocId)) {
      setSelectedDocId(documents[0]?.id || '');
      setSelectedBranchId('');
    }
  }, [activeDocId, documents, selectedDocId]);
  const [hunks, setHunks] = useState<Array<{ value: string; added?: boolean; removed?: boolean }>>([]);
  const [outdated, setOutdated] = useState(false);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [revertCommitId, setRevertCommitId] = useState('');
  const [revertReason, setRevertReason] = useState('');

  const docBranches = branches.filter((b) => b.document_id === selectedDocId);
  const nonMainBranches = docBranches.filter((b) => !b.is_main);
  const mainCommits = commits.filter(
    (c) => docBranches.find((b) => b.is_main && b.id === c.branch_id)
  );
  const selectedBranch =
    nonMainBranches.find((b) => b.id === selectedBranchId) ?? nonMainBranches[0] ?? null;

  const loadDiff = useCallback(
    async (branchId: string) => {
      if (!adapter.docs.getBranchDiff) return;
      setLoadingDiff(true);
      try {
        const res = await adapter.docs.getBranchDiff({ branchId });
        if (!res.ok) {
          setStatus({ type: 'error', text: res.error || 'Erro ao carregar diff.' });
          return;
        }
        setHunks(res.hunks ?? []);
        setOutdated(Boolean(res.outdated));
      } finally {
        setLoadingDiff(false);
      }
    },
    [adapter.docs]
  );

  useEffect(() => {
    if (selectedBranch?.id) {
      void loadDiff(selectedBranch.id);
    } else {
      setHunks([]);
      setOutdated(false);
    }
  }, [selectedBranch?.id, loadDiff]);

  const handleMerge = async (forceStale = false) => {
    if (!selectedBranch) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await adapter.docs.merge({ sourceBranchId: selectedBranch.id, forceStale });
      if (!res.ok) {
        if (!forceStale && outdated) {
          setStatus({ type: 'error', text: 'Branch desatualizada. Confirme para mesclar mesmo assim.' });
        } else {
          setStatus({ type: 'error', text: res.error || 'Erro ao mesclar.' });
        }
        return;
      }
      setStatus({ type: 'success', text: 'Branch mesclada com sucesso!' });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleAssign = async (memberId: string) => {
    if (!selectedBranch || !adapter.docs.assignBranchResponsible) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await adapter.docs.assignBranchResponsible({
        branchId: selectedBranch.id,
        assignedToMemberId: memberId || null,
      });
      if (!res.ok) {
        setStatus({ type: 'error', text: res.error || 'Erro ao atribuir.' });
        return;
      }
      setStatus({ type: 'success', text: 'Responsável atribuído.' });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleRevert = async () => {
    if (!revertCommitId || !selectedDocId) return;
    if (!adapter.docs.revertMainToCommit) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await adapter.docs.revertMainToCommit({
        documentId: selectedDocId,
        commitId: revertCommitId,
        reason: revertReason.trim() || undefined,
      });
      if (!res.ok) {
        setStatus({ type: 'error', text: res.error || 'Erro ao reverter.' });
        return;
      }
      setStatus({ type: 'success', text: 'Revertido com sucesso!' });
      setRevertCommitId('');
      setRevertReason('');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  if (documents.length === 0) return null;

  return (
    <div className="backdrop-card p-3 sm:p-4 space-y-4 text-xs">
      <div className="flex items-center gap-2 pb-2 border-b border-border-subtle">
        <span className="material-symbols-outlined text-[18px] text-[var(--accent-primary-text)]">
          account_tree
        </span>
        <div>
          <h3 className="font-black uppercase tracking-wider text-fg text-xs">
            Branches Pessoais
          </h3>
          <p className="text-fg-muted text-[10px]">
            Compare branches pessoais com a main, atribua responsáveis, faça merge ou reverta commits.
          </p>
        </div>
      </div>

      {/* Seletor de Documento */}
      {documents.length > 1 && (
        <select
          value={selectedDocId}
          onChange={(e) => {
            const nextId = e.target.value;
            setSelectedDocId(nextId);
            setSelectedBranchId('');
            onSelectDoc?.(nextId);
          }}
          className="w-full px-3 py-1.5 rounded-lg border border-border-subtle bg-elevated text-fg"
        >
          {documents.map((d) => (
            <option key={d.id} value={d.id}>
              {d.file_path}
            </option>
          ))}
        </select>
      )}

      {status && (
        <div
          className={`p-2.5 rounded-lg text-xs font-semibold ${
            status.type === 'success'
              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
              : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/30'
          }`}
        >
          {status.text}
        </div>
      )}

      {nonMainBranches.length === 0 ? (
        <p className="text-fg-muted text-center py-4">Nenhuma branch pessoal aberta neste documento.</p>
      ) : (
        <>
          {/* Seletor de Branch */}
          <select
            value={selectedBranch?.id || ''}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="w-full px-3 py-1.5 rounded-lg border border-border-subtle bg-elevated text-fg"
          >
            {nonMainBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.branch_name} ({b.status})
              </option>
            ))}
          </select>

          {/* Atribuição de Responsável */}
          {canManageBranches && adapter.docs.assignBranchResponsible && (
            <div className="flex items-center gap-2">
              <select
                defaultValue={selectedBranch?.assigned_to_member_id || ''}
                onChange={(e) => void handleAssign(e.target.value)}
                disabled={busy}
                className="flex-1 px-3 py-1.5 rounded-lg border border-border-subtle bg-elevated text-fg disabled:opacity-50"
              >
                <option value="">Sem responsável</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name}
                  </option>
                ))}
              </select>
              <span className="text-fg-muted">responsável</span>
            </div>
          )}

          {/* Diff */}
          {loadingDiff ? (
            <p className="text-fg-muted animate-pulse">Carregando diff...</p>
          ) : (
            <div className="space-y-1 max-h-48 overflow-y-auto rounded-lg border border-border-subtle bg-app/50 p-2 font-mono text-[11px]">
              {hunks.length === 0 ? (
                <p className="text-fg-muted">Sem diferenças em relação à main.</p>
              ) : (
                hunks.map((h, i) => (
                  <span
                    key={i}
                    className={`block whitespace-pre-wrap ${
                      h.added
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : h.removed
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-fg-muted'
                    }`}
                  >
                    {h.value}
                  </span>
                ))
              )}
            </div>
          )}

          {/* Merge */}
          {canManageBranches && selectedBranch?.status === 'open' && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleMerge(false)}
                disabled={busy}
                className="flex-1 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Aguarde...' : 'Mesclar na Main'}
              </button>
              {outdated && (
                <button
                  type="button"
                  onClick={() => void handleMerge(true)}
                  disabled={busy}
                  className="px-3 py-1.5 rounded-lg border border-amber-500/50 text-amber-600 dark:text-amber-300 font-bold cursor-pointer disabled:opacity-50"
                >
                  Forçar Merge
                </button>
              )}
            </div>
          )}
        </>
      )}

      {/* Reverter Main */}
      {canManageBranches && adapter.docs.revertMainToCommit && mainCommits.length > 0 && (
        <div className="pt-3 border-t border-border-subtle space-y-2">
          <p className="font-bold text-fg">Reverter Main para Commit</p>
          <select
            value={revertCommitId}
            onChange={(e) => setRevertCommitId(e.target.value)}
            className="w-full px-3 py-1.5 rounded-lg border border-border-subtle bg-elevated text-fg"
          >
            <option value="">Escolha um commit...</option>
            {mainCommits.map((c) => (
              <option key={c.id} value={c.id}>
                v{c.version_number} — {c.commit_message || 'sem mensagem'} (
                {new Date(c.created_at).toLocaleDateString('pt-BR')})
              </option>
            ))}
          </select>
          <input
            type="text"
            value={revertReason}
            onChange={(e) => setRevertReason(e.target.value)}
            placeholder="Motivo da reversão (opcional)"
            className="w-full px-3 py-1.5 rounded-lg border border-border-subtle bg-elevated text-fg"
          />
          <button
            type="button"
            onClick={() => void handleRevert()}
            disabled={busy || !revertCommitId}
            className="w-full py-1.5 rounded-lg bg-rose-600 text-white font-bold cursor-pointer disabled:opacity-50"
          >
            {busy ? 'Revertendo...' : 'Reverter Main'}
          </button>
        </div>
      )}
    </div>
  );
}
