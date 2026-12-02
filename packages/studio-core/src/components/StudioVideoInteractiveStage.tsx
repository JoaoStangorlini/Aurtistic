// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  EvaluatedTransformState,
  VideoNleEngineApi,
  VideoNleTrackKey,
  VideoNleTrackState,
  VideoOverlayClipItem,
  VideoStageCallbacks,
  VideoSubtitleCue,
  VideoTextOverlayItem,
} from '../types/studio-suite-contracts';
import { StudioKaTeXSpan } from './StudioKaTeXSpan';

export interface StagePlayheadLike {
  subscribe: (listener: (timeSec: number) => void) => () => void;
  getTime: () => number;
}

/** Tokens de marca da organização (valores CSS: var(--token), cor, família tipográfica). */
export interface StageBrandTokens {
  name?: string;
  primary?: string;
  onPrimary?: string;
  fontFamily?: string;
}

export interface StudioVideoInteractiveStageProps {
  width: number;
  height: number;
  overlays: VideoOverlayClipItem[];
  textOverlays: VideoTextOverlayItem[];
  subtitles: VideoSubtitleCue[];
  playhead: StagePlayheadLike;
  engine: Pick<
    VideoNleEngineApi,
    'evaluateKeyframesAtTime' | 'evaluateAnimationTransform' | 'interpolateCapCutWords'
  >;
  callbacks: VideoStageCallbacks;
  brand?: StageBrandTokens;
  selected?: { type: 'overlay' | 'text' | 'clip'; id: string } | null;
  trackStates?: Partial<Record<VideoNleTrackKey, VideoNleTrackState>>;
  fps?: number;
  /** Camada base (vídeo V1) renderizada atrás dos overlays. */
  children?: React.ReactNode;
  className?: string;
}

type TransformPatch = Partial<Pick<VideoOverlayClipItem, 'x' | 'y' | 'scale' | 'rotation'>>;
type DragMode = 'move' | 'scale' | 'rotate';

interface DragSession {
  type: 'overlay' | 'text';
  id: string;
  mode: DragMode;
  startX: number;
  startY: number;
  base: { x: number; y: number; scale: number; rotation: number };
  startDist: number;
  startAngle: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const STAGE_PIP_PRESETS: Record<
  NonNullable<VideoOverlayClipItem['pipMode']>,
  TransformPatch | null
> = {
  free: null,
  pip_corner: { x: 0.8, y: 0.8, scale: 0.35, rotation: 0 },
  split_left: { x: 0.25, y: 0.5, scale: 0.5, rotation: 0 },
  split_right: { x: 0.75, y: 0.5, scale: 0.5, rotation: 0 },
};

function mediaSrc(o: VideoOverlayClipItem): string | undefined {
  return o.localObjectUrl ?? o.dataUrl ?? o.streamUrl;
}

export function StudioVideoInteractiveStage({
  width,
  height,
  overlays,
  textOverlays,
  subtitles,
  playhead,
  engine,
  callbacks,
  brand,
  selected = null,
  trackStates,
  fps = 30,
  children,
  className = '',
}: StudioVideoInteractiveStageProps) {
  const [frameTime, setFrameTime] = useState(() => playhead.getTime());
  const [drafts, setDrafts] = useState<Record<string, TransformPatch>>({});
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const lastFrameRef = useRef(-1);

  useEffect(() => {
    const step = 1 / Math.max(1, fps);
    const apply = (t: number) => {
      const frame = Math.floor(t / step);
      if (frame === lastFrameRef.current) return;
      lastFrameRef.current = frame;
      setFrameTime(frame * step);
    };
    apply(playhead.getTime());
    return playhead.subscribe(apply);
  }, [playhead, fps]);

  const t = frameTime;
  const v2Hidden = Boolean(trackStates?.V2?.hidden);
  const t1Hidden = Boolean(trackStates?.T1?.hidden);

  const evalTransform = useCallback(
    (
      item: VideoOverlayClipItem | VideoTextOverlayItem,
      draft: TransformPatch | undefined
    ): (EvaluatedTransformState & { textRevealRatio: number }) | null => {
      const local = t - item.startSec;
      if (local < 0 || local > item.durationSec) return null;
      const base: EvaluatedTransformState = {
        x: draft?.x ?? item.x,
        y: draft?.y ?? item.y,
        scale: draft?.scale ?? item.scale,
        rotation: draft?.rotation ?? item.rotation,
        opacity: item.opacity,
      };
      // Durante o arraste, o rascunho manda; fora dele, keyframes + animações.
      const kf = draft ? base : engine.evaluateKeyframesAtTime(base, item.keyframes, local);
      return engine.evaluateAnimationTransform(kf, item.animationIn, item.animationOut, local, item.durationSec);
    },
    [engine, t]
  );

  const beginDrag = (
    e: React.PointerEvent<HTMLElement>,
    type: 'overlay' | 'text',
    item: VideoOverlayClipItem | VideoTextOverlayItem,
    mode: DragMode
  ) => {
    e.stopPropagation();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const cx = rect.left + item.x * rect.width;
    const cy = rect.top + item.y * rect.height;
    dragRef.current = {
      type,
      id: item.id,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      base: { x: item.x, y: item.y, scale: item.scale, rotation: item.rotation },
      startDist: Math.max(1, Math.hypot(e.clientX - cx, e.clientY - cy)),
      startAngle: Math.atan2(e.clientY - cy, e.clientX - cx),
    };
    callbacks.onSelectTarget({ type, id: item.id });
  };

  const moveDrag = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!d || !rect) return;
    let patch: TransformPatch;
    if (d.mode === 'move') {
      patch = {
        x: clamp(d.base.x + (e.clientX - d.startX) / rect.width, 0, 1),
        y: clamp(d.base.y + (e.clientY - d.startY) / rect.height, 0, 1),
      };
    } else {
      const cx = rect.left + d.base.x * rect.width;
      const cy = rect.top + d.base.y * rect.height;
      if (d.mode === 'scale') {
        const dist = Math.hypot(e.clientX - cx, e.clientY - cy);
        patch = { scale: clamp(d.base.scale * (dist / d.startDist), 0.1, 4) };
      } else {
        const ang = Math.atan2(e.clientY - cy, e.clientX - cx);
        let deg = d.base.rotation + ((ang - d.startAngle) * 180) / Math.PI;
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        patch = { rotation: deg };
      }
    }
    setDrafts((prev) => ({ ...prev, [d.id]: patch }));
  };

  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d) return;
    const patch = drafts[d.id];
    setDrafts((prev) => {
      const { [d.id]: _removed, ...rest } = prev;
      return rest;
    });
    if (!patch) return;
    if (d.type === 'overlay') callbacks.onUpdateOverlay(d.id, patch);
    else callbacks.onUpdateTextOverlay(d.id, patch);
  };

  const selectedOverlay = useMemo(
    () => (selected?.type === 'overlay' ? overlays.find((o) => o.id === selected.id) : undefined),
    [overlays, selected]
  );

  const activeCue = useMemo(
    () => subtitles.find((c) => t >= c.startSec && t < c.endSec) ?? null,
    [subtitles, t]
  );
  const cueWords = useMemo(() => (activeCue ? engine.interpolateCapCutWords(activeCue) : []), [activeCue, engine]);

  const handles = (type: 'overlay' | 'text', item: VideoOverlayClipItem | VideoTextOverlayItem) => (
    <>
      <span
        aria-label="Escalar"
        onPointerDown={(e) => beginDrag(e, type, item, 'scale')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="absolute -right-2 -bottom-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-primary bg-background"
      />
      <span
        aria-label="Rotacionar"
        onPointerDown={(e) => beginDrag(e, type, item, 'rotate')}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="absolute -top-6 left-1/2 h-4 w-4 -translate-x-1/2 cursor-grab rounded-full border-2 border-primary bg-background"
      />
    </>
  );

  const renderCaptionWords = (words: ReturnType<typeof engine.interpolateCapCutWords>) =>
    words.map((w, i) => {
      const active = t >= w.startSec && t < w.endSec;
      return (
        <span
          key={`${w.word}-${i}`}
          className={`inline-block px-0.5 transition-transform duration-100 ${
            active ? 'scale-110 text-primary' : 'text-foreground/90'
          }`}
          style={active && brand?.primary ? { color: brand.primary } : undefined}
        >
          {w.word}
        </span>
      );
    });

  return (
    <div
      ref={stageRef}
      data-studio-precision="true"
      className={`relative mx-auto w-full max-w-full touch-none select-none overflow-hidden rounded-lg border border-border bg-background ${className}`}
      style={{ aspectRatio: `${width} / ${height}` }}
      onPointerDown={() => callbacks.onSelectTarget(null)}
    >
      <div className="absolute inset-0">{children}</div>

      {!v2Hidden &&
        overlays.map((o) => {
          const ev = evalTransform(o, drafts[o.id]);
          if (!ev) return null;
          const isSel = selected?.type === 'overlay' && selected.id === o.id;
          const src = mediaSrc(o);
          return (
            <div
              key={o.id}
              role="button"
              tabIndex={0}
              aria-label={o.label}
              onPointerDown={(e) => beginDrag(e, 'overlay', o, 'move')}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className={`absolute w-1/2 cursor-move ${isSel ? 'outline outline-2 outline-primary' : ''}`}
              style={{
                left: `${ev.x * 100}%`,
                top: `${ev.y * 100}%`,
                opacity: ev.opacity,
                transform: `translate(-50%,-50%) rotate(${ev.rotation}deg) scale(${ev.scale})`,
              }}
            >
              {o.kind === 'math' && o.latex ? (
                <div className="flex justify-center text-foreground">
                  <StudioKaTeXSpan tex={o.latex} displayMode ariaLabel={o.label} />
                </div>
              ) : o.kind === 'video' && src ? (
                <video src={src} muted playsInline className="pointer-events-none w-full" />
              ) : src ? (
                <img src={src} alt={o.label} draggable={false} className="pointer-events-none w-full" />
              ) : (
                <div className="rounded bg-muted p-2 text-center text-xs">{o.label}</div>
              )}
              {isSel && handles('overlay', o)}
            </div>
          );
        })}

      {!t1Hidden &&
        textOverlays.map((tx) => {
          const ev = evalTransform(tx, drafts[tx.id]);
          if (!ev) return null;
          const isSel = selected?.type === 'text' && selected.id === tx.id;
          const reveal =
            tx.animationIn === 'typewriter' ? tx.text.slice(0, Math.ceil(tx.text.length * ev.textRevealRatio)) : tx.text;
          const words =
            tx.kind === 'capcut_caption'
              ? engine.interpolateCapCutWords({
                  id: tx.id,
                  startSec: tx.startSec,
                  endSec: tx.startSec + tx.durationSec,
                  text: tx.text,
                })
              : [];
          const isLower = tx.kind === 'lower_third';
          return (
            <div
              key={tx.id}
              role="button"
              tabIndex={0}
              aria-label={tx.text}
              onPointerDown={(e) => beginDrag(e, 'text', tx, 'move')}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className={`absolute cursor-move whitespace-nowrap ${isSel ? 'outline outline-2 outline-primary' : ''} ${
                isLower ? 'rounded-r-md border-l-4 border-primary bg-card/90 px-3 py-1' : 'px-2 py-1'
              }`}
              style={{
                left: `${ev.x * 100}%`,
                top: `${ev.y * 100}%`,
                opacity: ev.opacity,
                transform: `translate(-50%,-50%) rotate(${ev.rotation}deg) scale(${ev.scale})`,
                fontSize: tx.fontSize ? `${(tx.fontSize / height) * 100}cqh` : undefined,
                color: tx.color,
                backgroundColor: tx.bgColor,
                fontFamily: brand?.fontFamily,
                ...(isLower && brand?.primary ? { borderLeftColor: brand.primary } : {}),
              }}
            >
              {(tx.kind === 'math' || tx.latex) && tx.latex ? (
                <StudioKaTeXSpan tex={tx.latex} displayMode ariaLabel={tx.text} />
              ) : isLower ? (
                <div className="flex flex-col leading-tight">
                  <strong className="text-sm">{reveal}</strong>
                  {tx.subtitle ? <span className="text-xs text-muted-foreground">{tx.subtitle}</span> : null}
                  {brand?.name ? (
                    <span className="text-[10px] uppercase tracking-wide text-primary">{brand.name}</span>
                  ) : null}
                </div>
              ) : words.length ? (
                <span className="text-lg font-black">{renderCaptionWords(words)}</span>
              ) : (
                <span>{reveal}</span>
              )}
              {isSel && handles('text', tx)}
            </div>
          );
        })}

      {activeCue && cueWords.length > 0 && (
        <div className="pointer-events-none absolute inset-x-4 bottom-[8%] text-center text-lg font-black leading-snug drop-shadow">
          {renderCaptionWords(cueWords)}
        </div>
      )}

      {selected && selected.type !== 'clip' && (
        <div
          className="absolute top-1 left-1 z-20 flex flex-wrap gap-1"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="rounded border border-border bg-background/90 px-2 py-1 text-xs hover:bg-muted"
            onClick={() =>
              callbacks.onAddKeyframeAtPlayhead(selected.type as 'overlay' | 'text', selected.id, playhead.getTime())
            }
          >
            ◆ Keyframe na agulha
          </button>
          {selectedOverlay &&
            (['pip_corner', 'split_left', 'split_right', 'free'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={selectedOverlay.pipMode === mode}
                className="rounded border border-border bg-background/90 px-2 py-1 text-xs hover:bg-muted"
                onClick={() =>
                  callbacks.onUpdateOverlay(selectedOverlay.id, { pipMode: mode, ...(STAGE_PIP_PRESETS[mode] ?? {}) })
                }
              >
                {mode === 'pip_corner' ? 'PiP' : mode === 'split_left' ? 'Split E' : mode === 'split_right' ? 'Split D' : 'Livre'}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

export default StudioVideoInteractiveStage;
