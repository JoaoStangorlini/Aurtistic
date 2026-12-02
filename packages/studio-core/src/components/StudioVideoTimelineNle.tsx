// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  StudioVideoNleTimelinePayload,
  VideoAudioTrackNleItem,
  VideoNleEngineApi,
  VideoNleTrackKey,
  VideoTimelineMarker,
  VideoTransitionItem,
} from '../types/studio-suite-contracts';

// ============================================================================
// Operações puras sobre o payload NLE (exportadas para teste)
// ============================================================================

export const NLE_MIN_ITEM_SEC = 0.1;
export const NLE_TRACK_ORDER: VideoNleTrackKey[] = ['V2', 'V1', 'T1', 'A1', 'A2'];

export interface VideoPlayheadStoreLike {
  subscribe: (listener: (timeSec: number) => void) => () => void;
  getTime: () => number;
  setTime: (timeSec: number) => void;
}

export interface ClipSpan {
  id: string;
  startSec: number;
  endSec: number;
}

function clipTimelineDuration(clip: { trimInSec: number; trimOutSec: number; speed: number }): number {
  const speed = clip.speed > 0 ? clip.speed : 1;
  return Math.max(0, (clip.trimOutSec - clip.trimInSec) / speed);
}

/** Posições sequenciais dos clipes V1 na linha do tempo. */
export function computeClipSpans(clips: StudioVideoNleTimelinePayload['clips']): ClipSpan[] {
  let cursor = 0;
  return clips.map((clip) => {
    const startSec = cursor;
    cursor += clipTimelineDuration(clip);
    return { id: clip.id, startSec, endSec: cursor };
  });
}

export function computePayloadDuration(payload: StudioVideoNleTimelinePayload): number {
  const spans = computeClipSpans(payload.clips);
  let end = spans.length ? spans[spans.length - 1].endSec : 0;
  for (const a of payload.audioTracks) {
    end = Math.max(end, a.startSec + Math.max(0, a.trimOutSec - a.trimInSec));
  }
  for (const o of payload.overlayClips ?? []) end = Math.max(end, o.startSec + o.durationSec);
  for (const t of payload.textOverlays ?? []) end = Math.max(end, t.startSec + t.durationSec);
  for (const s of payload.subtitles) end = Math.max(end, s.endSec);
  return end;
}

/** Divide o clipe V1 que cobre `timeSec`. Retorna o mesmo payload se o corte for inválido. */
export function splitClipAtTime(
  payload: StudioVideoNleTimelinePayload,
  clipId: string,
  timeSec: number
): StudioVideoNleTimelinePayload {
  const spans = computeClipSpans(payload.clips);
  const idx = payload.clips.findIndex((c) => c.id === clipId);
  if (idx < 0) return payload;
  const span = spans[idx];
  const clip = payload.clips[idx];
  if (timeSec - span.startSec < NLE_MIN_ITEM_SEC || span.endSec - timeSec < NLE_MIN_ITEM_SEC) {
    return payload;
  }
  const speed = clip.speed > 0 ? clip.speed : 1;
  const sourceCut = clip.trimInSec + (timeSec - span.startSec) * speed;
  const idA = `${clip.id}-a`;
  const idB = `${clip.id}-b`;
  const first = { ...clip, id: idA, trimOutSec: sourceCut };
  const second = { ...clip, id: idB, trimInSec: sourceCut };
  const clips = [...payload.clips.slice(0, idx), first, second, ...payload.clips.slice(idx + 1)];
  const transitions = payload.transitions?.map((t): VideoTransitionItem => {
    const [from, to] = t.betweenClipIds;
    return {
      ...t,
      betweenClipIds: [from === clipId ? idB : from, to === clipId ? idA : to],
    };
  });
  return {
    ...payload,
    clips,
    ...(transitions ? { transitions } : {}),
    updatedAt: new Date().toISOString(),
  };
}

/** Ajusta a borda de um clipe V1 por `deltaSec` (positivo move a borda para a direita). */
export function trimClip(
  payload: StudioVideoNleTimelinePayload,
  clipId: string,
  edge: 'start' | 'end',
  deltaSec: number
): StudioVideoNleTimelinePayload {
  const idx = payload.clips.findIndex((c) => c.id === clipId);
  if (idx < 0 || !Number.isFinite(deltaSec)) return payload;
  const clip = payload.clips[idx];
  const speed = clip.speed > 0 ? clip.speed : 1;
  const minSource = NLE_MIN_ITEM_SEC * speed;
  let trimIn = clip.trimInSec;
  let trimOut = clip.trimOutSec;
  if (edge === 'start') {
    trimIn = Math.min(Math.max(0, trimIn + deltaSec * speed), trimOut - minSource);
  } else {
    trimOut = Math.max(Math.min(clip.durationSec, trimOut + deltaSec * speed), trimIn + minSource);
  }
  if (trimIn === clip.trimInSec && trimOut === clip.trimOutSec) return payload;
  const clips = payload.clips.slice();
  clips[idx] = { ...clip, trimInSec: trimIn, trimOutSec: trimOut };
  return { ...payload, clips, updatedAt: new Date().toISOString() };
}

/** Trim genérico para V2 / T1 / áudio (bordas em segundos de timeline). */
export function trimTimelineItem(
  payload: StudioVideoNleTimelinePayload,
  track: 'V2' | 'T1' | 'A1' | 'A2',
  itemId: string,
  edge: 'start' | 'end',
  deltaSec: number
): StudioVideoNleTimelinePayload {
  const stamp = new Date().toISOString();
  if (track === 'V2') {
    const list = payload.overlayClips ?? [];
    const i = list.findIndex((o) => o.id === itemId);
    if (i < 0) return payload;
    const o = list[i];
    const d =
      edge === 'start'
        ? Math.min(Math.max(deltaSec, -o.startSec), o.durationSec - NLE_MIN_ITEM_SEC)
        : Math.max(deltaSec, NLE_MIN_ITEM_SEC - o.durationSec);
    const next = list.slice();
    next[i] =
      edge === 'start'
        ? { ...o, startSec: o.startSec + d, durationSec: o.durationSec - d }
        : { ...o, durationSec: o.durationSec + d };
    return { ...payload, overlayClips: next, updatedAt: stamp };
  }
  if (track === 'T1') {
    const list = payload.textOverlays ?? [];
    const i = list.findIndex((o) => o.id === itemId);
    if (i < 0) return payload;
    const o = list[i];
    const d =
      edge === 'start'
        ? Math.min(Math.max(deltaSec, -o.startSec), o.durationSec - NLE_MIN_ITEM_SEC)
        : Math.max(deltaSec, NLE_MIN_ITEM_SEC - o.durationSec);
    const next = list.slice();
    next[i] =
      edge === 'start'
        ? { ...o, startSec: o.startSec + d, durationSec: o.durationSec - d }
        : { ...o, durationSec: o.durationSec + d };
    return { ...payload, textOverlays: next, updatedAt: stamp };
  }
  const i = payload.audioTracks.findIndex((a) => a.id === itemId);
  if (i < 0) return payload;
  const a = payload.audioTracks[i];
  const len = a.trimOutSec - a.trimInSec;
  let d = deltaSec;
  if (edge === 'start') {
    d = Math.min(Math.max(d, -Math.min(a.startSec, a.trimInSec)), len - NLE_MIN_ITEM_SEC);
  } else {
    d = Math.max(Math.min(d, a.durationSec - a.trimOutSec), NLE_MIN_ITEM_SEC - len);
  }
  const next = payload.audioTracks.slice();
  next[i] =
    edge === 'start'
      ? { ...a, startSec: a.startSec + d, trimInSec: a.trimInSec + d }
      : { ...a, trimOutSec: a.trimOutSec + d };
  return { ...payload, audioTracks: next, updatedAt: stamp };
}

/** Junta bordas de clipes/itens, marcadores e agulha como pontos magnéticos. */
export function collectSnapPoints(payload: StudioVideoNleTimelinePayload, playheadSec?: number): number[] {
  const pts = new Set<number>([0]);
  for (const s of computeClipSpans(payload.clips)) {
    pts.add(s.startSec);
    pts.add(s.endSec);
  }
  for (const a of payload.audioTracks) {
    pts.add(a.startSec);
    pts.add(a.startSec + Math.max(0, a.trimOutSec - a.trimInSec));
  }
  for (const o of payload.overlayClips ?? []) {
    pts.add(o.startSec);
    pts.add(o.startSec + o.durationSec);
  }
  for (const t of payload.textOverlays ?? []) {
    pts.add(t.startSec);
    pts.add(t.startSec + t.durationSec);
  }
  for (const m of payload.markers ?? []) pts.add(m.timeSec);
  if (typeof playheadSec === 'number') pts.add(playheadSec);
  return Array.from(pts).sort((a, b) => a - b);
}

export function computeSnap(
  timeSec: number,
  points: readonly number[],
  thresholdSec: number
): { timeSec: number; snapped: boolean; point?: number } {
  let best: number | undefined;
  let bestDist = thresholdSec;
  for (const p of points) {
    const d = Math.abs(p - timeSec);
    if (d <= bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best === undefined ? { timeSec, snapped: false } : { timeSec: best, snapped: true, point: best };
}

export function addMarkerAtTime(
  payload: StudioVideoNleTimelinePayload,
  timeSec: number,
  label?: string
): StudioVideoNleTimelinePayload {
  const markers = payload.markers ?? [];
  if (markers.some((m) => Math.abs(m.timeSec - timeSec) < 0.01)) return payload;
  const marker: VideoTimelineMarker = {
    id: `marker-${Math.round(timeSec * 1000)}-${markers.length + 1}`,
    timeSec,
    label: label ?? `M${markers.length + 1}`,
  };
  return {
    ...payload,
    markers: [...markers, marker].sort((a, b) => a.timeSec - b.timeSec),
    updatedAt: new Date().toISOString(),
  };
}

export function setTrackState(
  payload: StudioVideoNleTimelinePayload,
  track: VideoNleTrackKey,
  key: 'muted' | 'hidden' | 'locked',
  value: boolean
): StudioVideoNleTimelinePayload {
  return {
    ...payload,
    trackStates: {
      ...(payload.trackStates ?? {}),
      [track]: { ...(payload.trackStates?.[track] ?? {}), [key]: value },
    },
    updatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// Componente
// ============================================================================

export interface StudioVideoTimelineNleProps {
  payload: StudioVideoNleTimelinePayload;
  onChange: (next: StudioVideoNleTimelinePayload) => void;
  playhead: VideoPlayheadStoreLike;
  engine?: Pick<VideoNleEngineApi, 'computeAutoDuckingGain'>;
  waveformPeaks?: Record<string, number[]>;
  selectedId?: string | null;
  onSelect?: (target: { track: VideoNleTrackKey; id: string } | null) => void;
  className?: string;
}

interface TimelineItemView {
  id: string;
  track: VideoNleTrackKey;
  label: string;
  startSec: number;
  endSec: number;
}

interface DragState {
  track: VideoNleTrackKey;
  id: string;
  edge: 'start' | 'end';
  originX: number;
  base: StudioVideoNleTimelinePayload;
}

const HISTORY_LIMIT = 100;
const SNAP_PX = 8;
const HEADER_PX = 76;

const TRACK_LABEL: Record<VideoNleTrackKey, string> = {
  V2: 'V2',
  V1: 'V1',
  T1: 'T1',
  A1: 'A1',
  A2: 'A2',
};

const TRACK_TONE: Record<VideoNleTrackKey, string> = {
  V2: 'bg-primary/30 border-primary/60',
  V1: 'bg-secondary border-border',
  T1: 'bg-accent border-accent-foreground/40',
  A1: 'bg-muted border-border',
  A2: 'bg-muted border-border',
};

function buildItems(payload: StudioVideoNleTimelinePayload): Record<VideoNleTrackKey, TimelineItemView[]> {
  const spans = computeClipSpans(payload.clips);
  const audio = (track: 'voice' | 'other') =>
    payload.audioTracks
      .filter((a: VideoAudioTrackNleItem) => (track === 'voice' ? a.role === 'voice' : a.role !== 'voice'))
      .map((a) => ({
        id: a.id,
        track: (track === 'voice' ? 'A2' : 'A1') as VideoNleTrackKey,
        label: a.label,
        startSec: a.startSec,
        endSec: a.startSec + Math.max(0, a.trimOutSec - a.trimInSec),
      }));
  return {
    V2: (payload.overlayClips ?? []).map((o) => ({
      id: o.id,
      track: 'V2' as const,
      label: o.label,
      startSec: o.startSec,
      endSec: o.startSec + o.durationSec,
    })),
    V1: payload.clips.map((c, i) => ({
      id: c.id,
      track: 'V1' as const,
      label: c.label,
      startSec: spans[i].startSec,
      endSec: spans[i].endSec,
    })),
    T1: (payload.textOverlays ?? []).map((t) => ({
      id: t.id,
      track: 'T1' as const,
      label: t.text,
      startSec: t.startSec,
      endSec: t.startSec + t.durationSec,
    })),
    A1: audio('other'),
    A2: audio('voice'),
  };
}

function formatTimecode(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r.toFixed(2).padStart(5, '0')}`;
}

export function StudioVideoTimelineNle({
  payload,
  onChange,
  playhead,
  engine,
  waveformPeaks,
  selectedId = null,
  onSelect,
  className = '',
}: StudioVideoTimelineNleProps) {
  const [pxPerSec, setPxPerSec] = useState(48);
  const [draft, setDraft] = useState<StudioVideoNleTimelinePayload | null>(null);
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });
  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  const undoRef = useRef<StudioVideoNleTimelinePayload[]>([]);
  const redoRef = useRef<StudioVideoNleTimelinePayload[]>([]);
  const dragRef = useRef<DragState | null>(null);
  const needleRef = useRef<HTMLDivElement | null>(null);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const view = draft ?? payload;
  const duration = Math.max(10, computePayloadDuration(view) + 2);
  const widthPx = Math.ceil(duration * pxPerSec);
  const items = useMemo(() => buildItems(view), [view]);
  const trackStates = view.trackStates ?? {};

  const commit = useCallback(
    (next: StudioVideoNleTimelinePayload) => {
      if (next === payload) return;
      undoRef.current = [...undoRef.current.slice(-(HISTORY_LIMIT - 1)), payload];
      redoRef.current = [];
      setHistoryCounts({ undo: undoRef.current.length, redo: 0 });
      onChange(next);
    },
    [onChange, payload]
  );

  const undo = useCallback(() => {
    const prev = undoRef.current.pop();
    if (!prev) return;
    redoRef.current.push(payload);
    setHistoryCounts({ undo: undoRef.current.length, redo: redoRef.current.length });
    onChange(prev);
  }, [onChange, payload]);

  const redo = useCallback(() => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push(payload);
    setHistoryCounts({ undo: undoRef.current.length, redo: redoRef.current.length });
    onChange(next);
  }, [onChange, payload]);

  // Agulha: atualização direta de DOM, zero re-render React por frame.
  const paintNeedle = useCallback(
    (timeSec: number) => {
      const el = needleRef.current;
      if (el) el.style.transform = `translate3d(${timeSec * pxPerSec}px,0,0)`;
      if (timecodeRef.current) timecodeRef.current.textContent = formatTimecode(timeSec);
    },
    [pxPerSec]
  );

  useEffect(() => {
    paintNeedle(playhead.getTime());
    return playhead.subscribe(paintNeedle);
  }, [playhead, paintNeedle]);

  const isLocked = (track: VideoNleTrackKey) => Boolean(trackStates[track]?.locked);

  const splitAtPlayhead = useCallback(() => {
    const t = playhead.getTime();
    const spans = computeClipSpans(payload.clips);
    const target =
      spans.find((s) => s.id === selectedId && t > s.startSec && t < s.endSec) ??
      spans.find((s) => t > s.startSec && t < s.endSec);
    if (!target || trackStates.V1?.locked) return;
    commit(splitClipAtTime(payload, target.id, t));
  }, [commit, payload, playhead, selectedId, trackStates.V1?.locked]);

  const markAtPlayhead = useCallback(() => {
    commit(addMarkerAtTime(payload, playhead.getTime()));
  }, [commit, payload, playhead]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if ((e.ctrlKey || e.metaKey) && key === 'y') {
      e.preventDefault();
      redo();
    } else if ((e.ctrlKey || e.metaKey) && key === 'b') {
      e.preventDefault();
      splitAtPlayhead();
    } else if (!e.ctrlKey && !e.metaKey && key === 's') {
      e.preventDefault();
      splitAtPlayhead();
    } else if (!e.ctrlKey && !e.metaKey && key === 'm') {
      e.preventDefault();
      markAtPlayhead();
    }
  };

  const onRulerPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const t = Math.max(0, (e.clientX - rect.left) / pxPerSec);
    const snap = computeSnap(t, collectSnapPoints(view), SNAP_PX / pxPerSec);
    playhead.setTime(snap.timeSec);
  };

  const beginTrim = (e: React.PointerEvent<HTMLDivElement>, item: TimelineItemView, edge: 'start' | 'end') => {
    if (isLocked(item.track)) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { track: item.track, id: item.id, edge, originX: e.clientX, base: payload };
  };

  const applyTrim = (drag: DragState, deltaSec: number): StudioVideoNleTimelinePayload =>
    drag.track === 'V1'
      ? trimClip(drag.base, drag.id, drag.edge, deltaSec)
      : trimTimelineItem(drag.base, drag.track, drag.id, drag.edge, deltaSec);

  const moveTrim = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    let deltaSec = (e.clientX - drag.originX) / pxPerSec;
    const baseItem = buildItems(drag.base)[drag.track].find((i) => i.id === drag.id);
    if (baseItem) {
      const edgeSec = (drag.edge === 'start' ? baseItem.startSec : baseItem.endSec) + deltaSec;
      const points = collectSnapPoints(drag.base, playhead.getTime()).filter(
        (p) => Math.abs(p - (drag.edge === 'start' ? baseItem.startSec : baseItem.endSec)) > 1e-6
      );
      const snap = computeSnap(edgeSec, points, SNAP_PX / pxPerSec);
      if (snap.snapped) deltaSec += snap.timeSec - edgeSec;
      setSnapGuide(snap.snapped ? snap.timeSec : null);
    }
    setDraft(applyTrim(drag, deltaSec));
  };

  const endTrim = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setSnapGuide(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!drag) return;
    const result = draft;
    setDraft(null);
    if (result) commit(result);
  };

  const duckingBands = useMemo(() => {
    if (!engine || !view.autoDucking?.enabled) return [] as Array<{ from: number; to: number }>;
    const bands: Array<{ from: number; to: number }> = [];
    const step = 0.25;
    let open: number | null = null;
    for (let t = 0; t <= duration; t += step) {
      const ducked = engine.computeAutoDuckingGain(t, view.audioTracks, view.autoDucking) < 0.999;
      if (ducked && open === null) open = t;
      if (!ducked && open !== null) {
        bands.push({ from: open, to: t });
        open = null;
      }
    }
    if (open !== null) bands.push({ from: open, to: duration });
    return bands;
  }, [engine, view.autoDucking, view.audioTracks, duration]);

  const toggleDucking = () => {
    const cur = payload.autoDucking ?? { enabled: false, reductionDb: -10, rampMs: 150 };
    commit({ ...payload, autoDucking: { ...cur, enabled: !cur.enabled }, updatedAt: new Date().toISOString() });
  };

  const transitionMarkers = useMemo(() => {
    const spans = computeClipSpans(view.clips);
    return (view.transitions ?? []).flatMap((t) => {
      const from = spans.find((s) => s.id === t.betweenClipIds[0]);
      return from ? [{ id: t.id, at: from.endSec, kind: t.kind, dur: t.durationSec }] : [];
    });
  }, [view.clips, view.transitions]);

  const rulerTicks = useMemo(() => {
    const stepSec = pxPerSec >= 80 ? 1 : pxPerSec >= 32 ? 2 : 5;
    const out: number[] = [];
    for (let t = 0; t <= duration; t += stepSec) out.push(t);
    return out;
  }, [duration, pxPerSec]);

  const btn =
    'rounded border border-border bg-background px-2 py-1 text-xs text-foreground hover:bg-muted disabled:opacity-40';

  return (
    <div
      ref={rootRef}
      data-studio-precision="true"
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={`flex w-full flex-col gap-1 rounded-lg border border-border bg-card text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}
      aria-label="Linha do tempo NLE"
    >
      <div className="flex flex-wrap items-center gap-1 border-b border-border p-1">
        <button type="button" className={btn} onClick={undo} disabled={historyCounts.undo === 0} aria-label="Desfazer">
          Desfazer
        </button>
        <button type="button" className={btn} onClick={redo} disabled={historyCounts.redo === 0} aria-label="Refazer">
          Refazer
        </button>
        <button type="button" className={btn} onClick={splitAtPlayhead} aria-label="Dividir na agulha (S)">
          Dividir
        </button>
        <button type="button" className={btn} onClick={markAtPlayhead} aria-label="Marcador (M)">
          Marcador
        </button>
        <button
          type="button"
          className={btn}
          aria-pressed={Boolean(view.autoDucking?.enabled)}
          onClick={toggleDucking}
        >
          Ducking {view.autoDucking?.enabled ? 'on' : 'off'}
        </button>
        <span className="ml-auto flex items-center gap-1">
          <span ref={timecodeRef} className="font-mono text-xs tabular-nums text-muted-foreground">
            00:00.00
          </span>
          <button
            type="button"
            className={btn}
            onClick={() => setPxPerSec((z) => Math.max(8, Math.round(z / 1.5)))}
            aria-label="Diminuir zoom"
          >
            −
          </button>
          <button
            type="button"
            className={btn}
            onClick={() => setPxPerSec((z) => Math.min(320, Math.round(z * 1.5)))}
            aria-label="Aumentar zoom"
          >
            +
          </button>
        </span>
      </div>

      <div className="overflow-x-auto">
        <div style={{ width: widthPx + HEADER_PX }} className="relative">
          <div className="flex">
            <div style={{ width: HEADER_PX }} className="shrink-0" />
            <div
              className="relative h-6 cursor-pointer border-b border-border bg-muted/40"
              style={{ width: widthPx }}
              onPointerDown={onRulerPointer}
              role="slider"
              aria-label="Régua"
              aria-valuemin={0}
              aria-valuemax={duration}
              aria-valuenow={0}
            >
              {rulerTicks.map((t) => (
                <span
                  key={t}
                  className="absolute top-0 h-full border-l border-border pl-1 text-[10px] text-muted-foreground"
                  style={{ left: t * pxPerSec }}
                >
                  {t}s
                </span>
              ))}
              {(view.markers ?? []).map((m) => (
                <span
                  key={m.id}
                  title={m.label}
                  className="absolute bottom-0 h-3 w-0 border-x-4 border-t-4 border-x-transparent border-t-primary"
                  style={{ left: m.timeSec * pxPerSec - 4 }}
                />
              ))}
            </div>
          </div>

          {NLE_TRACK_ORDER.map((track) => {
            const st = trackStates[track] ?? {};
            return (
              <div key={track} className="flex border-b border-border">
                <div
                  style={{ width: HEADER_PX }}
                  className="flex shrink-0 flex-col justify-center gap-0.5 border-r border-border bg-muted/30 px-1"
                >
                  <span className="text-[10px] font-semibold">{TRACK_LABEL[track]}</span>
                  <span className="flex gap-0.5">
                    {(
                      [
                        ['muted', 'M', 'Mutar'],
                        ['hidden', 'O', 'Ocultar'],
                        ['locked', 'B', 'Bloquear'],
                      ] as const
                    ).map(([key, ch, title]) => (
                      <button
                        key={key}
                        type="button"
                        title={title}
                        aria-label={`${title} ${track}`}
                        aria-pressed={Boolean(st[key])}
                        onClick={() => commit(setTrackState(payload, track, key, !st[key]))}
                        className={`h-4 w-4 rounded text-[9px] leading-none ${
                          st[key] ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground'
                        }`}
                      >
                        {ch}
                      </button>
                    ))}
                  </span>
                </div>
                <div
                  className={`relative h-10 ${st.hidden ? 'opacity-40' : ''}`}
                  style={{ width: widthPx }}
                  onPointerDown={() => onSelect?.(null)}
                >
                  {(track === 'A1' || track === 'A2') &&
                    duckingBands.map((b) => (
                      <span
                        key={`${b.from}`}
                        title="Ducking ativo"
                        className="absolute top-0 h-1 bg-primary/70"
                        style={{ left: b.from * pxPerSec, width: (b.to - b.from) * pxPerSec }}
                      />
                    ))}
                  {items[track].map((it) => {
                    const peaks = waveformPeaks?.[it.id];
                    return (
                      <div
                        key={it.id}
                        role="button"
                        tabIndex={-1}
                        aria-label={it.label}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          onSelect?.({ track, id: it.id });
                        }}
                        className={`absolute top-1 bottom-1 overflow-hidden rounded border text-[10px] ${TRACK_TONE[track]} ${
                          selectedId === it.id ? 'ring-2 ring-ring' : ''
                        } ${st.muted ? 'opacity-50' : ''}`}
                        style={{ left: it.startSec * pxPerSec, width: Math.max(4, (it.endSec - it.startSec) * pxPerSec) }}
                      >
                        {peaks && peaks.length > 0 && (track === 'A1' || track === 'A2') ? (
                          <div className="pointer-events-none absolute inset-0 flex items-center gap-px px-1" aria-hidden>
                            {peaks.map((p, i) => (
                              <span
                                key={i}
                                className="w-px flex-1 bg-foreground/60"
                                style={{ height: `${Math.round(Math.min(1, Math.max(0.05, p)) * 100)}%` }}
                              />
                            ))}
                          </div>
                        ) : null}
                        <span className="pointer-events-none relative truncate px-2">{it.label}</span>
                        <div
                          onPointerDown={(e) => beginTrim(e, it, 'start')}
                          onPointerMove={moveTrim}
                          onPointerUp={endTrim}
                          onPointerCancel={endTrim}
                          className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-foreground/30"
                        />
                        <div
                          onPointerDown={(e) => beginTrim(e, it, 'end')}
                          onPointerMove={moveTrim}
                          onPointerUp={endTrim}
                          onPointerCancel={endTrim}
                          className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-foreground/30"
                        />
                      </div>
                    );
                  })}
                  {track === 'V1' &&
                    transitionMarkers.map((tm) => (
                      <span
                        key={tm.id}
                        title={`Transição ${tm.kind}`}
                        className="pointer-events-none absolute top-0 z-10 flex h-full items-center justify-center rounded bg-primary/60 text-[9px] text-primary-foreground"
                        style={{ left: tm.at * pxPerSec - (tm.dur * pxPerSec) / 2, width: Math.max(8, tm.dur * pxPerSec) }}
                      >
                        ⇄
                      </span>
                    ))}
                </div>
              </div>
            );
          })}

          {snapGuide !== null && (
            <div
              className="pointer-events-none absolute top-6 bottom-0 w-px bg-primary"
              style={{ left: HEADER_PX + snapGuide * pxPerSec }}
            />
          )}
          <div className="pointer-events-none absolute top-0 bottom-0" style={{ left: HEADER_PX, width: widthPx }}>
            <div ref={needleRef} className="absolute top-0 bottom-0 w-px bg-destructive will-change-transform">
              <span className="absolute -top-0 -left-1 h-2 w-2 rounded-full bg-destructive" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default StudioVideoTimelineNle;
