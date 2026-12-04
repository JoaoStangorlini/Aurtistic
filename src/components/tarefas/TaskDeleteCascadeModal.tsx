// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect } from 'react';

export interface TaskDeleteCascadeModalProps {
  isOpen: boolean;
  taskTitle: string;
  descendantCount: number;
  isDeleting: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function TaskDeleteCascadeModal({
  isOpen,
  taskTitle,
  descendantCount,
  isDeleting,
  onConfirm,
  onCancel,
}: TaskDeleteCascadeModalProps) {
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) {
        e.preventDefault();
        onCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isDeleting, onCancel]);

  if (!isOpen) return null;

  const descendantLabel =
    descendantCount === 1
      ? '1 subtarefa descendente'
      : `${descendantCount} subtarefas descendentes`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
      onClick={() => {
        if (!isDeleting) onCancel();
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-delete-cascade-title"
        aria-describedby="task-delete-cascade-desc"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface p-6 shadow-2xl text-fg"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-500/15 text-red-500">
            <span className="material-symbols-outlined text-[22px]">
              delete_forever
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <h2
              id="task-delete-cascade-title"
              className="text-base font-bold text-fg leading-snug"
            >
              Excluir tarefa e subtarefas?
            </h2>
            <p
              id="task-delete-cascade-desc"
              className="mt-1.5 text-xs text-fg-secondary leading-relaxed"
            >
              Você está prestes a excluir{' '}
              <span className="font-semibold text-fg break-words">
                &ldquo;{taskTitle}&rdquo;
              </span>
              .
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-3 text-xs text-fg-secondary">
          <p className="font-semibold text-red-500 flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[16px]">
              warning
            </span>
            Ação em cascata
          </p>
          <p className="mt-1 leading-relaxed">
            {descendantCount > 0 ? (
              <>
                Esta exclusão removerá permanentemente a tarefa principal e{' '}
                <strong className="text-fg">{descendantLabel}</strong> em todos
                os níveis abaixo dela.
              </>
            ) : (
              'Esta exclusão removerá permanentemente a tarefa selecionada.'
            )}
          </p>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={isDeleting}
            className="rounded-xl border border-border-subtle bg-app px-4 py-2 text-xs font-semibold text-fg-secondary hover:bg-surface-hover hover:text-fg transition-colors disabled:opacity-50 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isDeleting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {isDeleting ? (
              <>
                <span className="material-symbols-outlined text-[16px] animate-spin">
                  progress_activity
                </span>
                Excluindo...
              </>
            ) : (
              <>
                <span className="material-symbols-outlined text-[16px]">
                  delete
                </span>
                Excluir tudo
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
