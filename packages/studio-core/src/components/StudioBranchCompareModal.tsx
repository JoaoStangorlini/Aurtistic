// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  buildSplitDiffRows,
  checkThreeWayMergeable,
  computeLineDiff,
} from '../lib/text-diff';
import type { StudioDocumentBranch } from '../types/studio-projects';

export interface StudioBranchCompareModalProps {
  isOpen: boolean;
  filePath: string;
  mainBranch: StudioDocumentBranch;
  sourceBranch?: StudioDocumentBranch | null;
  baseContent?: string;
  proposedContent?: string;
  proposedLabel?: string;
  canMerge: boolean;
  isSimple?: boolean;
  onClose: () => void;
  onConfirmMerge: (resolvedContent: string, commitMessage: string) => Promise<{ ok: boolean; error?: string }>;
}

export function StudioBranchCompareModal({
  isOpen,
  filePath,
  mainBranch,
  sourceBranch,
  baseContent,
  proposedContent,
  proposedLabel,
  canMerge,
  isSimple = false,
  onClose,
  onConfirmMerge,
}: StudioBranchCompareModalProps) {
  const [layout, setLayout] = useState<'unified' | 'split'>('split');
  const [commitMessage, setCommitMessage] = useState(
    sourceBranch
      ? isSimple
        ? `Aprovar alterações de ${sourceBranch.author_name || 'membro'} em ${filePath}`
        : `Merge de ${sourceBranch.branch_name} na main`
      : 'Merge assistido de commit pós-aprovação'
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const targetContent = proposedContent ?? sourceBranch?.current_content ?? '';
  const effectiveBase = baseContent ?? mainBranch.current_content;

  const mergeAnalysis = useMemo(
    () => checkThreeWayMergeable(effectiveBase, mainBranch.current_content, targetContent),
    [effectiveBase, mainBranch.current_content, targetContent]
  );

  const [resolvedText, setResolvedText] = useState(mergeAnalysis.mergedText);

  useEffect(() => {
    if (isOpen) {
      setResolvedText(mergeAnalysis.mergedText);
      setErrorMsg(null);
      setCommitMessage(
        sourceBranch
          ? isSimple
            ? `Aprovar alterações de ${sourceBranch.author_name || 'membro'} em ${filePath}`
            : `Merge de ${sourceBranch.branch_name} na main`
          : 'Aprovação de ajuste pós-aprovação'
      );
    }
  }, [isOpen, mergeAnalysis.mergedText, sourceBranch, filePath, isSimple]);

  const diffOps = useMemo(
    () => computeLineDiff(mainBranch.current_content, targetContent),
    [mainBranch.current_content, targetContent]
  );
  const splitRows = useMemo(() => buildSplitDiffRows(diffOps), [diffOps]);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    const res = await onConfirmMerge(resolvedText, commitMessage.trim() || 'Merge assistido');
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Erro ao concluir merge.');
      return;
    }
    onClose();
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs"
    >
      <div className="w-full max-w-5xl bg-surface border border-border-subtle rounded-2xl p-5 space-y-4 shadow-2xl text-fg max-h-[90vh] overflow-y-auto text-xs">
        <div className="flex items-center justify-between border-b border-border-subtle pb-3">
          <div>
            <h3 className="text-sm font-bold">
              {isSimple ? `Comparar alterações — ${filePath}` : `Comparação & Merge Assistido — ${filePath}`}
            </h3>
            <p className="text-[11px] text-fg-muted">
              {isSimple ? 'Versão oficial' : `main (v${mainBranch.current_version})`} vs.{' '}
              {proposedLabel ||
                (isSimple
                  ? `Rascunho de ${sourceBranch?.author_name || 'membro'}`
                  : sourceBranch?.branch_name)}
              {mergeAnalysis.hasConflict
                ? ` • ${mergeAnalysis.conflictCount} conflito(s) para revisar`
                : ' • Combinação automática sem conflitos'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-border-subtle overflow-hidden">
              <button
                type="button"
                onClick={() => setLayout('unified')}
                className={`px-2.5 py-1 cursor-pointer ${
                  layout === 'unified'
                    ? 'bg-accent-primary text-on-accent-primary font-bold'
                    : 'text-fg-muted'
                }`}
              >
                {isSimple ? 'Lista única' : 'Unified'}
              </button>
              <button
                type="button"
                onClick={() => setLayout('split')}
                className={`px-2.5 py-1 cursor-pointer ${
                  layout === 'split'
                    ? 'bg-accent-primary text-on-accent-primary font-bold'
                    : 'text-fg-muted'
                }`}
              >
                {isSimple ? 'Lado a lado' : 'Split'}
              </button>
            </div>
            <button type="button" onClick={onClose} className="p-1 text-fg-muted hover:text-fg cursor-pointer">
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-800 dark:text-rose-200">
            {errorMsg}
          </div>
        )}

        {/* Diff Visual */}
        <div className="rounded-xl border border-border-subtle overflow-hidden font-mono bg-app max-h-64 overflow-y-auto">
          {layout === 'unified' ? (
            <div className="p-2 space-y-0.5">
              {diffOps.map((op, idx) => (
                <div
                  key={idx}
                  className={`px-2 py-0.5 whitespace-pre-wrap ${
                    op.type === 'del'
                      ? 'bg-rose-500/15 border-l-2 border-rose-500 text-rose-800 dark:text-rose-200'
                      : op.type === 'add'
                        ? 'bg-emerald-500/15 border-l-2 border-emerald-500 text-emerald-800 dark:text-emerald-200'
                        : 'text-fg-muted'
                  }`}
                >
                  {op.oldLineNo ?? ' '} | {op.newLineNo ?? ' '} {op.type === 'del' ? '-' : op.type === 'add' ? '+' : ' '} {op.text}
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border-subtle">
              <div className="p-2 space-y-0.5">
                {splitRows.map((r, idx) =>
                  r.left ? (
                    <div
                      key={idx}
                      className={`px-1.5 py-0.5 whitespace-pre-wrap ${
                        r.left.type === 'del'
                          ? 'bg-rose-500/15 text-rose-800 dark:text-rose-200'
                          : 'text-fg-muted'
                      }`}
                    >
                      {r.left.oldLineNo} | {r.left.text}
                    </div>
                  ) : (
                    <div key={idx} className="px-1.5 py-0.5 opacity-25">
                      &nbsp;
                    </div>
                  )
                )}
              </div>
              <div className="p-2 space-y-0.5">
                {splitRows.map((r, idx) =>
                  r.right ? (
                    <div
                      key={idx}
                      className={`px-1.5 py-0.5 whitespace-pre-wrap ${
                        r.right.type === 'add'
                          ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
                          : 'text-fg-muted'
                      }`}
                    >
                      {r.right.newLineNo} | {r.right.text}
                    </div>
                  ) : (
                    <div key={idx} className="px-1.5 py-0.5 opacity-25">
                      &nbsp;
                    </div>
                  )
                )}
              </div>
            </div>
          )}
        </div>

        {/* Editor de Resultado Final (Merge Assistido P6-A) */}
        {canMerge && (
          <div className="space-y-2 pt-2 border-t border-border-subtle">
            <label className="font-bold block">
              {isSimple
                ? 'Texto final que será salvo na versão oficial (ajuste se necessário):'
                : 'Resultado Final a Gravar na main (edite para resolver eventuais conflitos):'}
            </label>
            <textarea
              rows={6}
              value={resolvedText}
              onChange={(e) => setResolvedText(e.target.value)}
              className="w-full p-3 rounded-xl bg-app border border-border-subtle font-mono text-fg"
            />
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                placeholder={isSimple ? 'Resumo da aprovação...' : 'Mensagem do commit de merge...'}
                className="flex-1 px-3 py-2 rounded-xl bg-app border border-border-subtle text-fg"
              />
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirm}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-50"
              >
                {submitting
                  ? 'Salvando...'
                  : isSimple
                    ? 'Aprovar e aplicar na versão oficial'
                    : 'Confirmar Merge na main'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
