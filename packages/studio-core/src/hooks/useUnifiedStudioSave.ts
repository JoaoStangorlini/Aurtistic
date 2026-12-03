// Este programa é um software livre (Licença AGPLv3)
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AspectRatioKey, StudioSlide } from '../components/types';

export type UnifiedStudioSaveStatus = 'idle' | 'saving' | 'saved' | 'local_offline' | 'conflict';

export interface UnifiedRemoteState {
  revision: number;
  updatedAt: string | null;
  lastSavedBy: string | null;
  aspectRatio?: AspectRatioKey;
  slides?: StudioSlide[];
}

export interface UnifiedSavePayload {
  mode: 'project' | 'draft' | 'personal';
  projectId: string | null;
  branchId: string | null;
  scopeKey: string;
  draftId: string | null;
  aspectRatio: AspectRatioKey;
  slides: StudioSlide[];
  expectedRevision: number;
  clientSessionId: string;
  forceOverwrite?: boolean;
}

export interface UnifiedSaveResult {
  ok: boolean;
  status?: number;
  revision?: number;
  updatedAt?: string;
  lastSavedBy?: string | null;
  skippedEmptyOverwrite?: boolean;
  skippedStale?: boolean;
  conflict?: boolean;
  error?: string;
}

export interface UseUnifiedStudioSaveOptions {
  enabled: boolean;
  mode: 'project' | 'draft' | 'personal';
  projectId: string | null;
  branchId: string | null;
  scopeKey: string;
  draftId: string | null;
  currentUserId: string | null;
  aspectRatio: AspectRatioKey;
  slides: StudioSlide[];
  initialRevision: number;
  isReadOnly?: boolean;
  debounceMs?: number;
  onSave: (payload: UnifiedSavePayload) => Promise<UnifiedSaveResult>;
  onCheckRemote?: () => Promise<UnifiedRemoteState | null>;
  onRemoteHydrate?: (remote: UnifiedRemoteState) => void;
  onSaved?: (res: UnifiedSaveResult) => void;
}

export interface UseUnifiedStudioSaveResult {
  status: UnifiedStudioSaveStatus;
  lastSavedAt: string | null;
  hasPendingSave: boolean;
  conflict409: boolean;
  remoteAhead: UnifiedRemoteState | null;
  expectedRevision: number;
  clientSessionId: string;
  flushNow: (opts?: { forceOverwrite?: boolean }) => Promise<boolean>;
  acceptRemoteVersion: () => Promise<void>;
  keepLocalVersion: () => void;
  resetRevision: (nextRevision: number) => void;
}

function createClientSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function computeCanvasSig(
  targetKey: string,
  aspectRatio: AspectRatioKey,
  slides: StudioSlide[]
): string {
  try {
    return `${targetKey}|${aspectRatio}|${JSON.stringify(slides)}`;
  } catch {
    return `${targetKey}|${aspectRatio}|${slides.length}|${Date.now()}`;
  }
}

export function useUnifiedStudioSave({
  enabled,
  mode,
  projectId,
  branchId,
  scopeKey,
  draftId,
  currentUserId,
  aspectRatio,
  slides,
  initialRevision,
  isReadOnly = false,
  debounceMs = 2000,
  onSave,
  onCheckRemote,
  onRemoteHydrate,
  onSaved,
}: UseUnifiedStudioSaveOptions): UseUnifiedStudioSaveResult {
  const [status, setStatus] = useState<UnifiedStudioSaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [hasPendingSave, setHasPendingSave] = useState(false);
  const [conflict409, setConflict409] = useState(false);
  const [remoteAhead, setRemoteAhead] = useState<UnifiedRemoteState | null>(null);
  const [clientSessionId] = useState<string>(() => createClientSessionId());

  const targetKey = `${mode}:${scopeKey}:${projectId || draftId || 'none'}:${branchId || 'main'}`;

  const expectedRevisionRef = useRef<number>(Math.max(1, initialRevision || 1));
  const inFlightRef = useRef<boolean>(false);
  const queuedFlushRef = useRef<boolean>(false);
  const isHydratingRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const activeTargetKeyRef = useRef<string>(targetKey);
  const lastSeenSigRef = useRef<string>('');
  const lastSyncedSigRef = useRef<string>('');
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pendingSnapshotRef = useRef<{
    targetKey: string;
    payload: Omit<UnifiedSavePayload, 'expectedRevision' | 'forceOverwrite'>;
    sig: string;
  } | null>(null);

  const onSaveRef = useRef(onSave);
  const onCheckRemoteRef = useRef(onCheckRemote);
  const onRemoteHydrateRef = useRef(onRemoteHydrate);
  const onSavedRef = useRef(onSaved);

  useEffect(() => {
    onSaveRef.current = onSave;
    onCheckRemoteRef.current = onCheckRemote;
    onRemoteHydrateRef.current = onRemoteHydrate;
    onSavedRef.current = onSaved;
  }, [onSave, onCheckRemote, onRemoteHydrate, onSaved]);

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const resetRevision = useCallback(
    (nextRevision: number) => {
      expectedRevisionRef.current = Math.max(1, nextRevision || 1);
      setConflict409(false);
      setRemoteAhead(null);
    },
    []
  );

  // Reinicia rastreamento ao trocar de projeto/branch/rascunho
  useEffect(() => {
    activeTargetKeyRef.current = targetKey;
    expectedRevisionRef.current = Math.max(1, initialRevision || 1);
    pendingSnapshotRef.current = null;
    lastSeenSigRef.current = computeCanvasSig(targetKey, aspectRatio, slides);
    lastSyncedSigRef.current = lastSeenSigRef.current;
    queuedFlushRef.current = false;
    clearDebounce();
    setHasPendingSave(false);
    setConflict409(false);
    setRemoteAhead(null);
    setStatus('idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey]);

  const runSequentialFlush = useCallback(
    async (opts?: { forceOverwrite?: boolean }): Promise<boolean> => {
      if (!enabled || isReadOnly || isHydratingRef.current) {
        return false;
      }
      if (inFlightRef.current) {
        queuedFlushRef.current = true;
        return false;
      }

      const frozen = pendingSnapshotRef.current ?? {
        targetKey: activeTargetKeyRef.current,
        sig: computeCanvasSig(activeTargetKeyRef.current, aspectRatio, slides),
        payload: {
          mode,
          projectId,
          branchId,
          scopeKey,
          draftId,
          aspectRatio,
          slides,
          clientSessionId,
        },
      };

      if (!opts?.forceOverwrite && frozen.sig === lastSyncedSigRef.current) {
        if (mountedRef.current) setHasPendingSave(false);
        return true;
      }

      inFlightRef.current = true;
      if (mountedRef.current) {
        setHasPendingSave(true);
        setStatus('saving');
      }

      let ok = false;
      try {
        const res = await onSaveRef.current({
          ...frozen.payload,
          expectedRevision: expectedRevisionRef.current,
          forceOverwrite: opts?.forceOverwrite,
        });

        if (activeTargetKeyRef.current !== frozen.targetKey) {
          return res.ok;
        }

        if (res.skippedEmptyOverwrite) {
          // Não marca local_offline nem derruba estado por proteção de payload vazio
          if (mountedRef.current) setHasPendingSave(false);
          return false;
        }

        if (res.ok) {
          if (typeof res.revision === 'number') {
            expectedRevisionRef.current = res.revision;
          } else {
            expectedRevisionRef.current += 1;
          }
          lastSyncedSigRef.current = frozen.sig;
          if (pendingSnapshotRef.current?.sig === frozen.sig) {
            pendingSnapshotRef.current = null;
            if (mountedRef.current) setHasPendingSave(false);
          }
          const savedLabel = res.updatedAt
            ? new Date(res.updatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
            : new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
          if (mountedRef.current) {
            setConflict409(false);
            setRemoteAhead(null);
            setLastSavedAt(savedLabel);
            setStatus('saved');
          }
          onSavedRef.current?.(res);
          ok = true;
        } else if (res.status === 409 || res.conflict) {
          const isSameUser = Boolean(currentUserId && res.lastSavedBy && res.lastSavedBy === currentUserId);
          if (isSameUser && typeof res.revision === 'number' && !opts?.forceOverwrite) {
            // Mesmo usuário em outra aba ou retry: sincroniza revisão e re-enfileira
            expectedRevisionRef.current = res.revision;
            queuedFlushRef.current = true;
            ok = false;
          } else {
            if (mountedRef.current) {
              setConflict409(true);
              setStatus('conflict');
            }
            ok = false;
          }
        } else {
          if (mountedRef.current) setStatus('local_offline');
          ok = false;
        }
      } catch {
        if (mountedRef.current && activeTargetKeyRef.current === frozen.targetKey) {
          setStatus('local_offline');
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
      enabled,
      isReadOnly,
      aspectRatio,
      slides,
      mode,
      projectId,
      branchId,
      scopeKey,
      draftId,
      clientSessionId,
      currentUserId,
    ]
  );

  // Agenda auto-save com debounce quando slides ou aspectRatio mudam
  useEffect(() => {
    if (!enabled || isReadOnly || isHydratingRef.current) return;
    const sig = computeCanvasSig(targetKey, aspectRatio, slides);
    if (!lastSeenSigRef.current) {
      lastSeenSigRef.current = sig;
      lastSyncedSigRef.current = sig;
      return;
    }
    if (sig === lastSeenSigRef.current) return;
    lastSeenSigRef.current = sig;

    pendingSnapshotRef.current = {
      targetKey,
      sig,
      payload: {
        mode,
        projectId,
        branchId,
        scopeKey,
        draftId,
        aspectRatio,
        slides,
        clientSessionId,
      },
    };
    setHasPendingSave(true);

    clearDebounce();
    debounceTimerRef.current = setTimeout(() => {
      void runSequentialFlush();
    }, debounceMs);
  }, [
    enabled,
    isReadOnly,
    targetKey,
    aspectRatio,
    slides,
    mode,
    projectId,
    branchId,
    scopeKey,
    draftId,
    clientSessionId,
    debounceMs,
    clearDebounce,
    runSequentialFlush,
  ]);

  // Sync estilo Google Workspace ao retornar para a aba (visibilitychange / focus)
  const checkRemoteSync = useCallback(async () => {
    if (!enabled || !onCheckRemoteRef.current || inFlightRef.current) return;
    try {
      const remote = await onCheckRemoteRef.current();
      if (!remote) return;
      if (remote.revision <= expectedRevisionRef.current) return;

      const hasLocalEdits = Boolean(pendingSnapshotRef.current) || hasPendingSave;
      if (!hasLocalEdits && onRemoteHydrateRef.current) {
        isHydratingRef.current = true;
        try {
          expectedRevisionRef.current = remote.revision;
          onRemoteHydrateRef.current(remote);
          const nextSig = computeCanvasSig(
            activeTargetKeyRef.current,
            remote.aspectRatio || aspectRatio,
            remote.slides || slides
          );
          lastSeenSigRef.current = nextSig;
          lastSyncedSigRef.current = nextSig;
          setRemoteAhead(null);
          setConflict409(false);
        } finally {
          setTimeout(() => {
            isHydratingRef.current = false;
          }, 50);
        }
      } else {
        setRemoteAhead(remote);
      }
    } catch {
      // ignore network errors on background focus check
    }
  }, [enabled, hasPendingSave, aspectRatio, slides]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof document === 'undefined') return;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkRemoteSync();
      }
    };
    const handleFocus = () => {
      void checkRemoteSync();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [enabled, checkRemoteSync]);

  const acceptRemoteVersion = useCallback(async () => {
    const remote = remoteAhead || (await onCheckRemoteRef.current?.());
    if (!remote || !onRemoteHydrateRef.current) return;
    isHydratingRef.current = true;
    try {
      clearDebounce();
      pendingSnapshotRef.current = null;
      setHasPendingSave(false);
      expectedRevisionRef.current = remote.revision;
      onRemoteHydrateRef.current(remote);
      const nextSig = computeCanvasSig(
        activeTargetKeyRef.current,
        remote.aspectRatio || aspectRatio,
        remote.slides || slides
      );
      lastSeenSigRef.current = nextSig;
      lastSyncedSigRef.current = nextSig;
      setRemoteAhead(null);
      setConflict409(false);
      setStatus('saved');
    } finally {
      setTimeout(() => {
        isHydratingRef.current = false;
      }, 50);
    }
  }, [remoteAhead, clearDebounce, aspectRatio, slides]);

  const keepLocalVersion = useCallback(() => {
    setRemoteAhead(null);
    void runSequentialFlush({ forceOverwrite: true });
  }, [runSequentialFlush]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearDebounce();
    };
  }, [clearDebounce]);

  return {
    status,
    lastSavedAt,
    hasPendingSave,
    conflict409,
    remoteAhead,
    expectedRevision: expectedRevisionRef.current,
    clientSessionId,
    flushNow: runSequentialFlush,
    acceptRemoteVersion,
    keepLocalVersion,
    resetRevision,
  };
}
