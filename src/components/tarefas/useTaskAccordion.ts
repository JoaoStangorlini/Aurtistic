// Este programa é um software livre (Licença AGPLv3)
'use client';

import { useState, useCallback } from 'react';

export interface ActiveRootMenu {
  taskId: string;
  menu: string;
}

export interface UseTaskAccordionReturn {
  activeRootMenu: ActiveRootMenu | null;
  activeBranchByLevel: Record<number, string>;
  toggleRootMenu: (taskId: string, menu: string) => void;
  closeRootMenu: () => void;
  toggleBranch: (taskId: string, depth: number) => void;
  expandForNewChild: (
    parentTaskId: string,
    parentDepth: number,
    ancestorIds?: string[],
  ) => void;
  isExpanded: (taskId: string, depth: number) => boolean;
  resetAccordion: () => void;
}

/**
 * Gerencia o estado de acordeão estrito para árvores de tarefas até 5 níveis:
 * apenas um ramo expandido por nível e fechamento automático de subníveis ao trocar de ramo.
 */
export function useTaskAccordion(): UseTaskAccordionReturn {
  const [activeRootMenu, setActiveRootMenu] = useState<ActiveRootMenu | null>(
    null,
  );
  const [activeBranchByLevel, setActiveBranchByLevel] = useState<
    Record<number, string>
  >({});

  const toggleRootMenu = useCallback((taskId: string, menu: string) => {
    setActiveRootMenu((prev) =>
      prev && prev.taskId === taskId && prev.menu === menu
        ? null
        : { taskId, menu },
    );
  }, []);

  const closeRootMenu = useCallback(() => {
    setActiveRootMenu(null);
  }, []);

  const toggleBranch = useCallback((taskId: string, depth: number) => {
    setActiveBranchByLevel((prev) => {
      const isCurrentlyOpen = prev[depth] === taskId;
      const next: Record<number, string> = {};

      for (const [levelStr, id] of Object.entries(prev)) {
        const level = Number(levelStr);
        if (level < depth) {
          next[level] = id;
        }
      }

      if (!isCurrentlyOpen) {
        next[depth] = taskId;
      }

      return next;
    });
  }, []);

  const expandForNewChild = useCallback(
    (parentTaskId: string, parentDepth: number, ancestorIds?: string[]) => {
      setActiveBranchByLevel((prev) => {
        const next: Record<number, string> = {};

        if (ancestorIds && ancestorIds.length > 0) {
          ancestorIds.forEach((ancestorId, index) => {
            const level = index + 1;
            if (level < parentDepth) {
              next[level] = ancestorId;
            }
          });
        } else {
          for (const [levelStr, id] of Object.entries(prev)) {
            const level = Number(levelStr);
            if (level < parentDepth) {
              next[level] = id;
            }
          }
        }

        next[parentDepth] = parentTaskId;
        return next;
      });
    },
    [],
  );

  const isExpanded = useCallback(
    (taskId: string, depth: number) => activeBranchByLevel[depth] === taskId,
    [activeBranchByLevel],
  );

  const resetAccordion = useCallback(() => {
    setActiveRootMenu(null);
    setActiveBranchByLevel({});
  }, []);

  return {
    activeRootMenu,
    activeBranchByLevel,
    toggleRootMenu,
    closeRootMenu,
    toggleBranch,
    expandForNewChild,
    isExpanded,
    resetAccordion,
  };
}
