// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { Task } from '@/types';
import {
  type TaskTreeNodeData,
  MAX_TASK_TREE_DEPTH,
  isTaskCompleted,
  getSubtaskCompletionStats,
  canAddChildAtDepth,
} from '@/lib/task-tree-utils';
import type { UseTaskAccordionReturn } from './useTaskAccordion';

export interface TaskTreeNodeProps {
  node: TaskTreeNodeData;
  /** Lista completa de irmãos no mesmo nível/parentId para setas e DnD */
  siblings: Task[];
  isFirstSibling: boolean;
  isLastSibling: boolean;
  accordion: UseTaskAccordionReturn;
  enableMultilevel?: boolean;
  subtaskProgressMode?: 'recursive' | 'direct';
  completionStatuses?: string[];
  /** Trava externa indicando se o contexto de subtarefas está ativo para Enter */
  isSubtasksActive?: boolean;
  onToggleComplete: (task: Task, completed: boolean) => void | Promise<void>;
  onEditTask: (task: Task) => void;
  onRequestDelete: (node: TaskTreeNodeData) => void;
  onReorderSiblings: (
    siblings: Task[],
    sourceId: string,
    targetIdOrDirection: string | 'up' | 'down',
  ) => void | Promise<void>;
  /** Cria subtarefa filha abaixo deste nó (depth + 1) */
  onCreateChild?: (parentTask: Task, title: string) => void | Promise<void>;
  /** Cria tarefa irmã no mesmo nível/parentId deste nó */
  onCreateSibling?: (
    parentId: string | null,
    title: string,
    depth: number,
  ) => void | Promise<void>;
  /** Renderizador opcional de metadados extras (badges, prazo, etc.) */
  renderMeta?: (node: TaskTreeNodeData) => React.ReactNode;
  isPrivacyMasked?: boolean;
}

const DEPTH_BAR_CLASSES: Record<number, string> = {
  1: 'border-l-amber-500 dark:border-l-[#FFCC00]',
  2: 'border-l-sky-500 dark:border-l-sky-400',
  3: 'border-l-emerald-500 dark:border-l-emerald-400',
  4: 'border-l-violet-500 dark:border-l-violet-400',
  5: 'border-l-rose-500 dark:border-l-rose-400',
};

const DEPTH_BADGE_CLASSES: Record<number, string> = {
  1: 'bg-amber-500/15 text-amber-700 dark:text-[#FFCC00]',
  2: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  3: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  4: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  5: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
};

interface ActiveDragPayload {
  taskId: string;
  parentId: string | null;
}

// Estado compartilhado durante drag-and-drop HTML5 para validar parentId em onDragOver
let activeDragPayload: ActiveDragPayload | null = null;

export const TaskTreeNode = React.memo(function TaskTreeNode({
  node,
  siblings,
  isFirstSibling,
  isLastSibling,
  accordion,
  enableMultilevel = true,
  subtaskProgressMode = 'recursive',
  completionStatuses,
  isSubtasksActive = true,
  onToggleComplete,
  onEditTask,
  onRequestDelete,
  onReorderSiblings,
  onCreateChild,
  onCreateSibling,
  renderMeta,
  isPrivacyMasked = false,
}: TaskTreeNodeProps) {
  const { task, depth, children, parentId } = node;
  const clampedDepth = Math.min(Math.max(depth, 1), MAX_TASK_TREE_DEPTH);
  const completed = isTaskCompleted(task, completionStatuses);
  const hasChildren = children.length > 0;
  const expanded = accordion.isExpanded(task.id, depth);
  const stats = useMemo(
    () =>
      getSubtaskCompletionStats(node, subtaskProgressMode, completionStatuses),
    [node, subtaskProgressMode, completionStatuses],
  );
  const canAddChild = canAddChildAtDepth(depth, enableMultilevel);

  const [isDragOver, setIsDragOver] = useState(false);
  const [draftMode, setDraftMode] = useState<'child' | 'sibling' | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [isDraftFocused, setIsDraftFocused] = useState(false);
  const [isSubmittingDraft, setIsSubmittingDraft] = useState(false);
  const draftInputRef = useRef<HTMLInputElement | null>(null);

  const childSiblings = useMemo(
    () => children.map((c) => c.task),
    [children],
  );
  const barClass = DEPTH_BAR_CLASSES[clampedDepth] ?? DEPTH_BAR_CLASSES[1];
  const depthBadgeClass =
    DEPTH_BADGE_CLASSES[clampedDepth] ?? DEPTH_BADGE_CLASSES[1];

  const openDraft = useCallback((mode: 'child' | 'sibling') => {
    setDraftMode(mode);
    setDraftTitle('');
    setTimeout(() => draftInputRef.current?.focus(), 0);
  }, []);

  const closeDraft = useCallback(() => {
    setDraftMode(null);
    setDraftTitle('');
    setIsDraftFocused(false);
  }, []);

  const submitDraft = useCallback(async () => {
    const trimmed = draftTitle.trim();
    if (!trimmed || isSubmittingDraft || !draftMode) return;

    setIsSubmittingDraft(true);
    try {
      if (draftMode === 'child' && onCreateChild) {
        accordion.expandForNewChild(task.id, depth);
        await onCreateChild(task, trimmed);
      } else if (draftMode === 'sibling' && onCreateSibling) {
        await onCreateSibling(parentId, trimmed, depth);
      }
      setDraftTitle('');
      closeDraft();
    } finally {
      setIsSubmittingDraft(false);
    }
  }, [
    draftTitle,
    isSubmittingDraft,
    draftMode,
    onCreateChild,
    accordion,
    task,
    depth,
    onCreateSibling,
    parentId,
    closeDraft,
  ]);

  const handleToggleBranch = useCallback(
    () => accordion.toggleBranch(task.id, depth),
    [accordion, task.id, depth],
  );
  const handleToggleCompleteClick = useCallback(
    () => onToggleComplete(task, !completed),
    [onToggleComplete, task, completed],
  );
  const handleMoveUp = useCallback(
    () => onReorderSiblings(siblings, task.id, 'up'),
    [onReorderSiblings, siblings, task.id],
  );
  const handleMoveDown = useCallback(
    () => onReorderSiblings(siblings, task.id, 'down'),
    [onReorderSiblings, siblings, task.id],
  );
  const handleEditClick = useCallback(
    () => onEditTask(task),
    [onEditTask, task],
  );
  const handleDeleteClick = useCallback(
    () => onRequestDelete(node),
    [onRequestDelete, node],
  );

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const payload: ActiveDragPayload = { taskId: task.id, parentId };
    activeDragPayload = payload;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(
      'application/x-aurtistic-task',
      JSON.stringify(payload),
    );
  };

  const handleDragEnd = () => {
    activeDragPayload = null;
    setIsDragOver(false);
  };

  const isSameParentDrag = (): boolean => {
    if (!activeDragPayload) return false;
    return (
      activeDragPayload.parentId === parentId &&
      activeDragPayload.taskId !== task.id
    );
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isSameParentDrag()) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (isDragOver) setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.stopPropagation();
    setIsDragOver(false);

    let sourcePayload: ActiveDragPayload | null = activeDragPayload;
    if (!sourcePayload) {
      const raw = e.dataTransfer.getData('application/x-aurtistic-task');
      if (raw) {
        try {
          sourcePayload = JSON.parse(raw) as ActiveDragPayload;
        } catch {
          sourcePayload = null;
        }
      }
    }

    if (
      !sourcePayload ||
      sourcePayload.parentId !== parentId ||
      sourcePayload.taskId === task.id
    ) {
      return;
    }

    e.preventDefault();
    onReorderSiblings(siblings, sourcePayload.taskId, task.id);
    activeDragPayload = null;
  };

  const showQuickDraftFooter =
    isLastSibling &&
    ((onCreateSibling && parentId !== null) || (onCreateChild && canAddChild));

  return (
    <div
      className="min-w-0 w-full"
      style={depth === 0 ? { contentVisibility: 'auto', containIntrinsicSize: 'auto 68px' } : undefined}
    >
      <div
        draggable
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`group rounded-xl border border-border-subtle border-l-4 ${barClass} bg-surface px-3 py-2.5 transition-colors ${
          isDragOver
            ? 'ring-2 ring-accent-primary bg-surface-hover'
            : 'hover:bg-surface-hover/60'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          {/* Esquerda: drag handle + acordeão + checkbox + título */}
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className="material-symbols-outlined text-[16px] text-fg-muted/70 cursor-grab active:cursor-grabbing shrink-0 hidden sm:inline-flex"
              title="Arrastar para reordenar entre irmãos"
              aria-hidden="true"
            >
              drag_indicator
            </span>

            {hasChildren ? (
              <button
                type="button"
                onClick={handleToggleBranch}
                aria-expanded={expanded}
                aria-label={
                  expanded ? 'Recolher subtarefas' : 'Expandir subtarefas'
                }
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-fg transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">
                  {expanded ? 'expand_more' : 'chevron_right'}
                </span>
              </button>
            ) : (
              <span className="inline-block w-6 shrink-0" aria-hidden="true" />
            )}

            <button
              type="button"
              onClick={handleToggleCompleteClick}
              aria-label={
                completed ? 'Marcar como pendente' : 'Marcar como concluída'
              }
              className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors cursor-pointer ${
                completed
                  ? 'border-emerald-500 bg-emerald-500 text-white'
                  : 'border-border-strong bg-app hover:border-accent-primary'
              }`}
            >
              {completed && (
                <span className="material-symbols-outlined text-[14px]">
                  check
                </span>
              )}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                <span
                  className={`text-sm font-semibold break-words ${
                    completed
                      ? 'line-through text-fg-muted'
                      : 'text-fg'
                  }`}
                >
                  {isPrivacyMasked ? '••••••••••••' : task.nome}
                </span>
                <span
                  className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${depthBadgeClass}`}
                  title={`Nível ${clampedDepth} de ${MAX_TASK_TREE_DEPTH}`}
                >
                  N{clampedDepth}
                </span>
                {stats.total > 0 && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full bg-app border border-border-subtle px-2 py-0.5 text-[11px] font-semibold text-fg-secondary shrink-0"
                    title={`Progresso (${
                      subtaskProgressMode === 'direct'
                        ? 'filhos diretos'
                        : 'toda a árvore'
                    })`}
                  >
                    <span className="material-symbols-outlined text-[13px] text-accent-primary">
                      checklist
                    </span>
                    {stats.completed}/{stats.total} ({stats.percentage}%)
                  </span>
                )}
              </div>
              {renderMeta && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {renderMeta(node)}
                </div>
              )}
            </div>
          </div>

          {/* Direita: reordenação ↑/↓ + editar + excluir */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={isFirstSibling}
              onClick={handleMoveUp}
              aria-label="Mover para cima"
              title="Mover para cima"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-hover hover:text-fg disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">
                arrow_upward
              </span>
            </button>
            <button
              type="button"
              disabled={isLastSibling}
              onClick={handleMoveDown}
              aria-label="Mover para baixo"
              title="Mover para baixo"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-hover hover:text-fg disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">
                arrow_downward
              </span>
            </button>
            {canAddChild && onCreateChild && (
              <button
                type="button"
                onClick={() => openDraft('child')}
                aria-label="Adicionar subtarefa filha"
                title="Adicionar subtarefa filha"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-hover hover:text-accent-primary transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">
                  playlist_add
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={handleEditClick}
              aria-label="Editar tarefa"
              title="Editar tarefa"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-hover hover:text-fg transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">
                edit
              </span>
            </button>
            <button
              type="button"
              onClick={handleDeleteClick}
              aria-label="Excluir tarefa"
              title="Excluir tarefa"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-red-500/15 hover:text-red-500 transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">
                delete
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Filhos recursivos (Acordeão estrito) */}
      {hasChildren && expanded && (
        <div className="mt-2 ml-3 sm:ml-5 pl-2.5 sm:pl-3 border-l border-border-subtle space-y-2">
          {children.map((childNode, index) => (
            <TaskTreeNode
              key={childNode.task.id}
              node={childNode}
              siblings={childSiblings}
              isFirstSibling={index === 0}
              isLastSibling={index === children.length - 1}
              accordion={accordion}
              enableMultilevel={enableMultilevel}
              subtaskProgressMode={subtaskProgressMode}
              completionStatuses={completionStatuses}
              isSubtasksActive={isSubtasksActive}
              onToggleComplete={onToggleComplete}
              onEditTask={onEditTask}
              onRequestDelete={onRequestDelete}
              onReorderSiblings={onReorderSiblings}
              onCreateChild={onCreateChild}
              onCreateSibling={onCreateSibling}
              renderMeta={renderMeta}
              isPrivacyMasked={isPrivacyMasked}
            />
          ))}
        </div>
      )}

      {/* Rascunho rápido inline + botão '+' exclusivo na última tarefa de cada ramo/nível */}
      {(draftMode !== null || showQuickDraftFooter) && (
        <div className="mt-2 ml-3 sm:ml-5 pl-2.5 border-l-2 border-l-accent-primary/60">
          {draftMode !== null ? (
            <div className="flex items-center gap-2 rounded-xl border border-accent-primary/40 bg-app px-3 py-1.5">
              <span className="material-symbols-outlined text-[16px] text-accent-primary shrink-0">
                subdirectory_arrow_right
              </span>
              <input
                ref={draftInputRef}
                type="text"
                value={draftTitle}
                onFocus={() => setIsDraftFocused(true)}
                onBlur={() => setIsDraftFocused(false)}
                onChange={(e) => setDraftTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (e.nativeEvent.isComposing) return;
                    if (!isSubtasksActive || !isDraftFocused) return;
                    e.preventDefault();
                    e.stopPropagation();
                    void submitDraft();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    closeDraft();
                  }
                }}
                placeholder={
                  draftMode === 'child'
                    ? 'Nova subtarefa filha... Enter cria, Esc cancela'
                    : 'Nova tarefa irmã... Enter cria, Esc cancela'
                }
                className="min-w-0 flex-1 bg-transparent text-xs text-fg placeholder:text-fg-muted focus:outline-none"
              />
              <button
                type="button"
                disabled={isSubmittingDraft || !draftTitle.trim()}
                onClick={() => void submitDraft()}
                className="rounded-lg bg-accent-primary px-2.5 py-1 text-[11px] font-bold text-on-accent-primary disabled:opacity-40 cursor-pointer shrink-0"
              >
                {isSubmittingDraft ? '...' : 'Criar'}
              </button>
              <button
                type="button"
                onClick={closeDraft}
                className="px-1.5 py-1 text-[11px] text-fg-muted hover:text-fg cursor-pointer shrink-0"
              >
                Esc
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {onCreateSibling && parentId !== null && (
                <button
                  type="button"
                  onClick={() => openDraft('sibling')}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-fg-muted hover:bg-surface-hover hover:text-accent-primary transition-colors cursor-pointer"
                  title="Adicionar tarefa irmã neste ramo"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    add
                  </span>
                  <span>Nova neste nível</span>
                </button>
              )}
              {onCreateChild && canAddChild && isLastSibling && (
                <button
                  type="button"
                  onClick={() => openDraft('child')}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-fg-muted hover:bg-surface-hover hover:text-accent-primary transition-colors cursor-pointer"
                  title="Adicionar subtarefa filha"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    add
                  </span>
                  <span>Subtarefa</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
