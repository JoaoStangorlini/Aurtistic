// Este programa é um software livre (Licença AGPLv3)
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

export type StudioLayoutPreset = 'dual-studio' | 'focus' | 'classic';
export type StudioToolbarAnchor = 'bottom' | 'left' | 'right' | 'top' | 'floating';
export type StudioPinnablePanel = 'layers' | 'inspector' | 'tools';

export interface StudioWorkspaceLayoutState {
  preset: StudioLayoutPreset;
  toolbarAnchor: StudioToolbarAnchor;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  pinnedPanels: StudioPinnablePanel[];
}

export interface StudioStageBounds {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const STORAGE_KEY_PREFIX = 'aurtistic:studio:workspace-layout:v1';

function isTouchOrMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth < 1024 || window.matchMedia('(pointer: coarse)').matches;
}

function getDefaultLayout(): StudioWorkspaceLayoutState {
  const isMobile = isTouchOrMobileViewport();
  return {
    preset: isMobile ? 'focus' : 'dual-studio',
    toolbarAnchor: isMobile ? 'bottom' : 'left',
    leftPanelOpen: !isMobile,
    rightPanelOpen: !isMobile,
    pinnedPanels: isMobile ? [] : ['layers', 'inspector'],
  };
}

const SSR_DEFAULT_LAYOUT: StudioWorkspaceLayoutState = {
  preset: 'dual-studio',
  toolbarAnchor: 'left',
  leftPanelOpen: true,
  rightPanelOpen: true,
  pinnedPanels: ['layers', 'inspector'],
};

export function useStudioWorkspaceLayout(userId?: string | null) {
  const storageKey = `${STORAGE_KEY_PREFIX}:${userId || 'anon'}`;

  const [layout, setLayout] = useState<StudioWorkspaceLayoutState>(SSR_DEFAULT_LAYOUT);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let next = getDefaultLayout();
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StudioWorkspaceLayoutState>;
        next = { ...next, ...parsed };
      }
    } catch {
      // Ignore storage errors
    }
    setLayout(next);
    setHydrated(true);
  }, [storageKey]);

  useEffect(() => {
    if (!hydrated || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(layout));
    } catch {
      // Ignore storage errors
    }
  }, [hydrated, layout, storageKey]);

  const setPreset = useCallback((preset: StudioLayoutPreset) => {
    setLayout((prev) => {
      if (preset === 'focus') {
        return { ...prev, preset, leftPanelOpen: false, rightPanelOpen: false };
      }
      if (preset === 'classic') {
        return { ...prev, preset, toolbarAnchor: 'top', leftPanelOpen: false, rightPanelOpen: true };
      }
      return { ...prev, preset, toolbarAnchor: 'left', leftPanelOpen: true, rightPanelOpen: true };
    });
  }, []);

  const setToolbarAnchor = useCallback((toolbarAnchor: StudioToolbarAnchor) => {
    setLayout((prev) => ({ ...prev, toolbarAnchor }));
  }, []);

  const toggleLeftPanel = useCallback((force?: boolean) => {
    setLayout((prev) => ({
      ...prev,
      leftPanelOpen: typeof force === 'boolean' ? force : !prev.leftPanelOpen,
    }));
  }, []);

  const toggleRightPanel = useCallback((force?: boolean) => {
    setLayout((prev) => ({
      ...prev,
      rightPanelOpen: typeof force === 'boolean' ? force : !prev.rightPanelOpen,
    }));
  }, []);

  const togglePinnedPanel = useCallback((panel: StudioPinnablePanel) => {
    setLayout((prev) => {
      const exists = prev.pinnedPanels.includes(panel);
      return {
        ...prev,
        pinnedPanels: exists
          ? prev.pinnedPanels.filter((p) => p !== panel)
          : [...prev.pinnedPanels, panel],
      };
    });
  }, []);

  const resetToDefault = useCallback(() => {
    setLayout(getDefaultLayout());
  }, []);

  const stageBounds = useMemo<StudioStageBounds>(() => {
    const left = (layout.leftPanelOpen ? 264 : 0) + (layout.toolbarAnchor === 'left' ? 56 : 0);
    const right = (layout.rightPanelOpen ? 288 : 0) + (layout.toolbarAnchor === 'right' ? 56 : 0);
    const top = 56 + (layout.toolbarAnchor === 'top' ? 52 : 0);
    const bottom = layout.toolbarAnchor === 'bottom' ? 68 : 16;
    return { top, right, bottom, left };
  }, [layout.leftPanelOpen, layout.rightPanelOpen, layout.toolbarAnchor]);

  return {
    ...layout,
    stageBounds,
    setPreset,
    setToolbarAnchor,
    toggleLeftPanel,
    toggleRightPanel,
    togglePinnedPanel,
    resetToDefault,
  };
}
