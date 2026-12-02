// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useMemo, useState } from 'react';
import type { StudioDocumentBranch, StudioDocumentCommit } from '../types/studio-projects';
import { computeVirtualWindowRange } from '../lib/studio-local-recovery';

export interface StudioRevisionHistoryDrawerProps {
  isOpen: boolean;
  branch: StudioDocumentBranch | null;
  commits: StudioDocumentCommit[];
  isSimple?: boolean;
  onClose: () => void;
  onRestoreContent?: (content: string, message: string) => Promise<void>;
}

export function StudioRevisionHistoryDrawer({
  isOpen,
  branch,
  commits,
  isSimple = false,
  onClose,
  onRestoreContent,
}: StudioRevisionHistoryDrawerProps) {
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(480);

  const branchCommits = useMemo(() => {
    if (!branch) return [];
    return commits
      .filter((c) => c.branch_id === branch.id)
      .sort((a, b) => b.version_number - a.version_number);
  }, [commits, branch]);

  const shouldVirtualize = branchCommits.length > 30;
  const virtualWindow = useMemo(
    () =>
      shouldVirtualize
        ? computeVirtualWindowRange(branchCommits.length, 120, scrollTop, viewportH, 4)
        : null,
    [shouldVirtualize, branchCommits.length, scrollTop, viewportH]
  );

  const visibleCommits = useMemo(
    () =>
      virtualWindow
        ? branchCommits.slice(virtualWindow.startIndex, virtualWindow.endIndex)
        : branchCommits,
    [branchCommits, virtualWindow]
  );

  if (!isOpen || !branch) return null;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs"
    >
      <div className="w-full max-w-md bg-surface border-l border-border-subtle h-full p-5 flex flex-col gap-4 shadow-2xl text-fg text-xs">
        <div className="flex items-center justify-between border-b border-border-subtle pb-3">
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wider">
              {isSimple ? 'Versões anteriores do texto' : `Histórico de Commits — ${branch.branch_name}`}
            </h3>
            <p className="text-[11px] text-fg-muted">{branchCommits.length} versão(ões) salva(s)</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-fg-muted hover:text-fg cursor-pointer">
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        <div
          onScroll={(e) => {
            setScrollTop(e.currentTarget.scrollTop);
            if (e.currentTarget.clientHeight > 0) {
              setViewportH(e.currentTarget.clientHeight);
            }
          }}
          className="flex-1 overflow-y-auto space-y-2.5"
        >
          {virtualWindow && virtualWindow.topPaddingPx > 0 && (
            <div style={{ height: virtualWindow.topPaddingPx }} aria-hidden="true" />
          )}
          {visibleCommits.map((c) => (
            <div
              key={c.id}
              className="h-[120px] overflow-hidden flex flex-col justify-between p-3 rounded-xl bg-app border border-border-subtle"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-amber-800 dark:text-amber-300 shrink-0">
                  v{c.version_number}
                </span>
                <span className="text-[10px] text-fg-muted truncate">
                  {new Date(c.created_at).toLocaleString('pt-BR')}
                </span>
              </div>
              <div className="font-semibold text-fg truncate">{c.commit_message}</div>
              <div className="text-[11px] text-fg-muted truncate">
                Autor: {c.author_name || 'Membro'}
                {!isSimple ? ` • Status: ${c.approval_status}` : ''}
              </div>
              {onRestoreContent && branch.status === 'open' ? (
                <button
                  type="button"
                  onClick={() =>
                    onRestoreContent(c.content, `Restaurar conteúdo da v${c.version_number}`)
                  }
                  className="text-left text-[11px] font-bold text-[var(--accent-primary-text)] hover:underline cursor-pointer truncate"
                >
                  Restaurar esta versão
                </button>
              ) : (
                <span className="text-[10px] text-fg-muted truncate">Somente leitura</span>
              )}
            </div>
          ))}
          {virtualWindow && virtualWindow.bottomPaddingPx > 0 && (
            <div style={{ height: virtualWindow.bottomPaddingPx }} aria-hidden="true" />
          )}
        </div>
      </div>
    </div>
  );
}
