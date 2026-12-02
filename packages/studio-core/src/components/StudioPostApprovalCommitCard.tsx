// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState } from 'react';
import type { StudioDocumentCommit } from '../types/studio-projects';
import { computeLineDiff } from '../lib/text-diff';

export interface StudioPostApprovalCommitCardProps {
  commit: StudioDocumentCommit;
  filePath: string;
  currentMainContent: string;
  canReview: boolean;
  isSimple?: boolean;
  onReview: (
    commitId: string,
    decision: 'approved' | 'rejected'
  ) => Promise<{ ok: boolean; status?: number; code?: string; error?: string }>;
  onOpenStaleMerge: (commit: StudioDocumentCommit) => void;
}

export function StudioPostApprovalCommitCard({
  commit,
  filePath,
  currentMainContent,
  canReview,
  isSimple = false,
  onReview,
  onOpenStaleMerge,
}: StudioPostApprovalCommitCardProps) {
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const ops = computeLineDiff(currentMainContent, commit.content).filter((o) => o.type !== 'eq');

  const handleDecision = async (decision: 'approved' | 'rejected') => {
    setBusy(true);
    setErrorMsg(null);
    const res = await onReview(commit.id, decision);
    setBusy(false);
    if (!res.ok) {
      if (res.code === 'STALE_POST_APPROVAL_COMMIT' || res.status === 409) {
        onOpenStaleMerge(commit);
        return;
      }
      setErrorMsg(res.error || 'Erro ao avaliar commit.');
    }
  };

  return (
    <div className="p-3 rounded-xl bg-app border border-amber-500/35 space-y-2 text-xs">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <span className="font-bold text-fg">
            {isSimple
              ? `Sugestão de ajuste pós-aprovação (${filePath})`
              : `Commit Público Pós-Aprovação (${filePath})`}
          </span>
          <span className="block text-[11px] text-fg-muted">
            Por {commit.author_name || 'Membro'} • {commit.commit_message}
          </span>
        </div>
        <span className="font-mono text-[10px] px-2 py-0.5 rounded border border-border-subtle uppercase text-amber-800 dark:text-amber-200">
          {isSimple ? 'aguardando decisão' : commit.approval_status}
        </span>
      </div>

      {errorMsg && (
        <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="rounded-lg border border-border-subtle bg-surface p-2 font-mono space-y-0.5 max-h-36 overflow-y-auto">
        {ops.length === 0 ? (
          <span className="text-fg-muted">
            {isSimple ? 'Sem diferenças visíveis em relação ao texto oficial.' : 'Sem diferenças visíveis em relação à main atual.'}
          </span>
        ) : (
          ops.slice(0, 12).map((op, i) => (
            <div
              key={i}
              className={
                op.type === 'del'
                  ? 'text-rose-800 dark:text-rose-200'
                  : 'text-emerald-800 dark:text-emerald-200'
              }
            >
              {op.type === 'del' ? '-' : '+'} {op.text}
            </div>
          ))
        )}
      </div>

      {commit.approval_status === 'pending_review' && canReview && (
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleDecision('approved')}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50"
          >
            {isSimple ? 'Aprovar e aplicar alteração' : 'Aprovar & Aplicar na main'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleDecision('rejected')}
            className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-800 dark:text-rose-200 font-bold cursor-pointer disabled:opacity-50"
          >
            Rejeitar
          </button>
        </div>
      )}
    </div>
  );
}
