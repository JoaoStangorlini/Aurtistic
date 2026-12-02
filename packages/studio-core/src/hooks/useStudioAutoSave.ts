// Este programa é um software livre (Licença AGPLv3)
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudioDraft, StudioStage } from '../components/types';
import { saveDraftToIdb } from '../lib/studio-idb';
import { hasMeaningfulDraftContent } from '../lib/studio-session-keys';

export type StudioAutoSaveStatus = 'idle' | 'saving' | 'saved' | 'local_offline';

export interface UseStudioAutoSaveOptions {
  stage: StudioStage;
  activeDraftSlot: 1 | 2 | 3 | null;
  draft: StudioDraft | null;
  sessionKey?: string;
  isHydrating?: boolean;
  orgSlug?: string | null;
  scope?: 'personal' | 'org';
  scopeKey?: string;
  userId?: string | null;
  editorMode?: 'imagem' | 'grafica' | 'video';
  debounceMs?: number;
  maxWaitMs?: number;
  onSaved?: (savedAt: string, draft: StudioDraft) => void;
  onStatusChange?: (status: StudioAutoSaveStatus, savedAt: string | null) => void;
}

export interface UseStudioAutoSaveResult {
  status: StudioAutoSaveStatus;
  lastSavedAt: string | null;
  hasPendingSave: boolean;
  flushNow: (opts?: { force?: boolean; title?: string }) => Promise<boolean>;
  retrySync: () => Promise<boolean>;
}

interface FrozenPendingSnapshot {
  sessionKey: string;
  draft: StudioDraft;
  sig: string;
  slot: 1 | 2 | 3;
  scope: 'personal' | 'org';
  orgSlug: string;
  scopeKey?: string;
  userId?: string | null;
  editorMode?: 'imagem' | 'grafica' | 'video';
}

export function computeDraftContentSignature(draft: StudioDraft): string {
  try {
    return JSON.stringify({
      id: draft.draftId || draft.id,
      slot: draft.slotIndex,
      editorType: draft.editorType,
      title: draft.title,
      isCustomTitle: Boolean(draft.isCustomTitle),
      aspect: draft.aspectRatio,
      draftKind: draft.draftKind,
      slides: draft.slides,
    });
  } catch {
    return `${draft.id}:${draft.slides.length}:${Date.now()}`;
  }
}

export function useStudioAutoSave({
  stage,
  activeDraftSlot,
  draft,
  sessionKey,
  isHydrating = false,
  orgSlug,
  scope = 'org',
  scopeKey,
  userId,
  editorMode,
  debounceMs = 2000,
  maxWaitMs = 20000,
  onSaved,
  onStatusChange,
}: UseStudioAutoSaveOptions): UseStudioAutoSaveResult {
  const [status, setStatus] = useState<StudioAutoSaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [hasPendingSave, setHasPendingSave] = useState(false);

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxWaitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSeenSigRef = useRef<string>('');
  const lastSyncedSigRef = useRef<string>('');
  const pendingDraftRef = useRef<FrozenPendingSnapshot | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const queuedFlushRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const wasNonEmptyRef = useRef<boolean>(false);
  const activeSessionKeyRef = useRef<string>('');

  // Refs para callbacks/estado evitam recriação de `updateStatus` e loops de `useEffect`
  const lastSavedAtRef = useRef<string | null>(null);
  const onSavedRef = useRef(onSaved);
  const onStatusChangeRef = useRef(onStatusChange);
  useEffect(() => {
    onSavedRef.current = onSaved;
    onStatusChangeRef.current = onStatusChange;
  }, [onSaved, onStatusChange]);

  const effectiveSessionKey =
    sessionKey || `${scopeKey || scope}:${editorMode || 'imagem'}:${draft?.draftId || draft?.id || activeDraftSlot || 1}`;

  const clearPendingTimers = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (maxWaitTimerRef.current) {
      clearTimeout(maxWaitTimerRef.current);
      maxWaitTimerRef.current = null;
    }
  }, []);

  const updateStatus = useCallback(
    (next: StudioAutoSaveStatus, savedAtIso?: string | null) => {
      if (!mountedRef.current) return;
      setStatus(next);
      if (savedAtIso !== undefined) {
        lastSavedAtRef.current = savedAtIso;
        setLastSavedAt(savedAtIso);
      }
      onStatusChangeRef.current?.(next, savedAtIso !== undefined ? savedAtIso : lastSavedAtRef.current);
    },
    []
  );

  const flushFrozenWithKeepalive = useCallback((snapshot: FrozenPendingSnapshot | null) => {
    if (!snapshot) return;
    if (snapshot.sig === lastSyncedSigRef.current) return;
    try {
      void saveDraftToIdb(snapshot.draft, snapshot.scopeKey, snapshot.userId).catch(() => {});
      const payload = JSON.stringify({
        slotIndex: snapshot.slot,
        orgSlug: snapshot.scope === 'personal' ? 'personal' : snapshot.orgSlug,
        scope: snapshot.scope,
        scopeKey: snapshot.scopeKey,
        editorMode: snapshot.editorMode,
        draft: snapshot.draft,
      });
      void fetch('/api/studio/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Rede offline: rascunho já está garantido no IndexedDB
    }
  }, []);

  // Proteção contra race conditions na troca de projeto/rascunho:
  // cancela timers pendentes e faz flush imutável do projeto anterior antes de resetar refs
  useEffect(() => {
    if (activeSessionKeyRef.current && activeSessionKeyRef.current !== effectiveSessionKey) {
      clearPendingTimers();
      const prevPending = pendingDraftRef.current;
      if (prevPending && prevPending.sessionKey === activeSessionKeyRef.current) {
        flushFrozenWithKeepalive(prevPending);
      }
      pendingDraftRef.current = null;
      lastSeenSigRef.current = '';
      lastSyncedSigRef.current = '';
      wasNonEmptyRef.current = false;
      queuedFlushRef.current = false;
      if (mountedRef.current) {
        setHasPendingSave(false);
        setStatus('idle');
      }
    }
    activeSessionKeyRef.current = effectiveSessionKey;
  }, [effectiveSessionKey, clearPendingTimers, flushFrozenWithKeepalive]);

  const sendDraftToServer = useCallback(
    async (
      snapshot: FrozenPendingSnapshot,
      opts?: { force?: boolean }
    ): Promise<boolean> => {
      const payload = {
        slotIndex: snapshot.slot,
        orgSlug: snapshot.scope === 'personal' ? 'personal' : snapshot.orgSlug,
        scope: snapshot.scope,
        scopeKey: snapshot.scopeKey,
        editorMode: snapshot.editorMode,
        force: Boolean(opts?.force),
        draft: snapshot.draft,
      };

      const res = await fetch('/api/studio/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        // 409 skippedEmptyOverwrite não deve redirecionar nem limpar estado
        throw new Error(`HTTP ${res.status}`);
      }

      if (activeSessionKeyRef.current === snapshot.sessionKey) {
        lastSyncedSigRef.current = snapshot.sig;
      }
      return true;
    },
    []
  );

  const runSequentialFlush = useCallback(
    async (opts?: { force?: boolean; title?: string }): Promise<boolean> => {
      if (isHydrating && !opts?.force) {
        return false;
      }
      if (inFlightRef.current) {
        queuedFlushRef.current = true;
        return false;
      }

      const currentPending = pendingDraftRef.current;
      const effectiveSlot: 1 | 2 | 3 = currentPending?.slot || activeDraftSlot || 1;
      const baseDraft = currentPending?.draft || (draft ? { ...draft, slotIndex: effectiveSlot } : null);
      if (!baseDraft) return true;

      const targetDraft: StudioDraft = opts?.title
        ? { ...baseDraft, title: opts.title, isCustomTitle: true, updatedAt: new Date().toISOString() }
        : baseDraft;
      const sig = opts?.title
        ? computeDraftContentSignature(targetDraft)
        : (currentPending?.sig || computeDraftContentSignature(targetDraft));

      // Empty-State Guard: nunca sobrescrever arte não-vazia com estado vazio sem force explícito
      if (!opts?.force && wasNonEmptyRef.current && !hasMeaningfulDraftContent(targetDraft)) {
        if (mountedRef.current) setHasPendingSave(false);
        return false;
      }

      if (!opts?.force && sig === lastSyncedSigRef.current) {
        if (mountedRef.current) setHasPendingSave(false);
        return true;
      }

      const frozen: FrozenPendingSnapshot = currentPending && !opts?.title
        ? currentPending
        : {
            sessionKey: effectiveSessionKey,
            draft: targetDraft,
            sig,
            slot: effectiveSlot,
            scope,
            orgSlug: orgSlug || '',
            scopeKey,
            userId,
            editorMode,
          };

      inFlightRef.current = true;
      if (mountedRef.current) setHasPendingSave(true);
      updateStatus('saving');

      let ok = false;
      try {
        await saveDraftToIdb(frozen.draft, frozen.scopeKey, frozen.userId);
        await sendDraftToServer(frozen, { force: opts?.force });
        const nowIso = new Date().toISOString();
        if (
          activeSessionKeyRef.current === frozen.sessionKey &&
          pendingDraftRef.current?.sig === frozen.sig
        ) {
          pendingDraftRef.current = null;
          if (mountedRef.current) setHasPendingSave(false);
        }
        if (activeSessionKeyRef.current === frozen.sessionKey) {
          updateStatus('saved', nowIso);
          onSavedRef.current?.(
            new Date(nowIso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
            frozen.draft
          );
        }
        ok = true;
      } catch {
        if (activeSessionKeyRef.current === frozen.sessionKey) {
          updateStatus('local_offline');
        }
        ok = false;
      } finally {
        inFlightRef.current = false;
        if (queuedFlushRef.current) {
          queuedFlushRef.current = false;
          void runSequentialFlush();
        }
      }

      return ok;
    },
    [
      isHydrating,
      activeDraftSlot,
      draft,
      effectiveSessionKey,
      scope,
      orgSlug,
      scopeKey,
      userId,
      editorMode,
      sendDraftToServer,
      updateStatus,
    ]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearPendingTimers();
    };
  }, [clearPendingTimers]);

  // Detecta alterações reais após hidratação e agenda debounce (2s) + throttle (20s)
  useEffect(() => {
    if (stage !== 'editor' || !draft || isHydrating) return;

    const effectiveSlot: 1 | 2 | 3 = activeDraftSlot || draft.slotIndex || 1;
    const normalizedDraft: StudioDraft = {
      ...draft,
      slotIndex: effectiveSlot,
      editorType: draft.editorType || editorMode || 'imagem',
      scope,
      scopeKey,
      storageKey: draft.storageKey || (scopeKey ? `${scopeKey}:${effectiveSlot}` : undefined),
      updatedAt: draft.updatedAt || new Date().toISOString(),
    };

    if (hasMeaningfulDraftContent(normalizedDraft)) {
      wasNonEmptyRef.current = true;
    }

    const sig = computeDraftContentSignature(normalizedDraft);
    if (sig === lastSeenSigRef.current) return;
    lastSeenSigRef.current = sig;

    if (!lastSyncedSigRef.current) {
      // Primeira hidratação concluída: marca como sincronizado, sem dirty nem POST redundante
      lastSyncedSigRef.current = sig;
      setHasPendingSave(false);
      updateStatus('saved', normalizedDraft.updatedAt);
      void saveDraftToIdb(normalizedDraft, scopeKey, userId).catch(() => {});
      return;
    }

    // Empty-State Guard: não agenda auto-save vazio sobre arte previamente não-vazia
    if (wasNonEmptyRef.current && !hasMeaningfulDraftContent(normalizedDraft)) {
      return;
    }

    const stampedDraft: StudioDraft = {
      ...normalizedDraft,
      updatedAt: new Date().toISOString(),
    };

    const frozenSnapshot: FrozenPendingSnapshot = {
      sessionKey: effectiveSessionKey,
      draft: stampedDraft,
      sig,
      slot: effectiveSlot,
      scope,
      orgSlug: orgSlug || '',
      scopeKey,
      userId,
      editorMode,
    };

    pendingDraftRef.current = frozenSnapshot;
    setHasPendingSave(true);

    // Espelho local imediato em IndexedDB antes de qualquer chamada de rede
    void saveDraftToIdb(stampedDraft, scopeKey, userId).catch(() => {});

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      if (maxWaitTimerRef.current) {
        clearTimeout(maxWaitTimerRef.current);
        maxWaitTimerRef.current = null;
      }
      if (activeSessionKeyRef.current === frozenSnapshot.sessionKey) {
        void runSequentialFlush();
      }
    }, debounceMs);

    if (!maxWaitTimerRef.current) {
      maxWaitTimerRef.current = setTimeout(() => {
        maxWaitTimerRef.current = null;
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        if (activeSessionKeyRef.current === frozenSnapshot.sessionKey) {
          void runSequentialFlush();
        }
      }, maxWaitMs);
    }
  }, [
    stage,
    isHydrating,
    activeDraftSlot,
    draft,
    effectiveSessionKey,
    scope,
    orgSlug,
    scopeKey,
    userId,
    editorMode,
    debounceMs,
    maxWaitMs,
    runSequentialFlush,
    updateStatus,
  ]);

  // Flush de saída (visibilitychange / pagehide / beforeunload) e reconexão online
  // Nunca altera rota/stage em visibilitychange ou focus!
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && pendingDraftRef.current) {
        flushFrozenWithKeepalive(pendingDraftRef.current);
      }
    };

    const handlePageHide = () => {
      if (pendingDraftRef.current) {
        flushFrozenWithKeepalive(pendingDraftRef.current);
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasUnsent =
        inFlightRef.current ||
        (pendingDraftRef.current !== null && pendingDraftRef.current.sig !== lastSyncedSigRef.current);
      if (hasUnsent) {
        flushFrozenWithKeepalive(pendingDraftRef.current);
        e.preventDefault();
        e.returnValue = '';
      }
    };

    const handleOnline = () => {
      if (pendingDraftRef.current && pendingDraftRef.current.sig !== lastSyncedSigRef.current) {
        void runSequentialFlush();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('online', handleOnline);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('online', handleOnline);
    };
  }, [flushFrozenWithKeepalive, runSequentialFlush]);

  return {
    status,
    lastSavedAt,
    hasPendingSave,
    flushNow: (opts) => runSequentialFlush({ force: true, ...opts }),
    retrySync: () => runSequentialFlush({ force: true }),
  };
}
