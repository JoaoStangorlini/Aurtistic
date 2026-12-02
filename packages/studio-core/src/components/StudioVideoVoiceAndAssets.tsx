// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VideoNleEngineApi, VideoVoiceRecorderCallbacks } from '../types/studio-suite-contracts';
import { enqueueStudioVoiceBinaryJob, isStudioRecoveryQuotaError } from '../lib/studio-local-recovery';

// ============================================================================
// Helpers puros (exportados)
// ============================================================================

/** Erros que indicam Edge offline / 503 / rede — habilitam fallback na fila binária. */
export function isEdgeUnavailableError(err: unknown, online: boolean = true): boolean {
  if (!online) return true;
  if (err instanceof TypeError) return true;
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; statusCode?: number; name?: string; message?: string };
  if (e.status === 503 || e.statusCode === 503 || e.status === 502 || e.status === 504) return true;
  if (e.name === 'NetworkError' || e.name === 'AbortError') return true;
  return typeof e.message === 'string' && /network|fetch|offline|503|unavailable|edge|timeout|ECONN/i.test(e.message);
}

/** Converte Markdown do roteiro em lista de palavras para o teleprompter. */
export function markdownToTeleprompterWords(markdown: string): string[] {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[#>\-*+\s]+/gm, '')
    .replace(/[*_`~|]/g, '')
    .split(/\s+/)
    .filter(Boolean);
}

export function teleprompterWordIndex(elapsedSec: number, wordsPerMinute: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(total - 1, Math.max(0, Math.floor((elapsedSec * wordsPerMinute) / 60)));
}

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const c of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return '';
}

function extensionFor(mime: string): string {
  if (mime.includes('mp4')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  return 'webm';
}

// ============================================================================
// Componente
// ============================================================================

export type VideoDockSection = 'clips' | 'overlay' | 'text' | 'audio' | 'effects' | 'export';

const DOCK: Array<{ key: VideoDockSection; label: string }> = [
  { key: 'clips', label: 'Clipes' },
  { key: 'overlay', label: 'Sobreposição' },
  { key: 'text', label: 'Texto/Legenda' },
  { key: 'audio', label: 'Áudio/Voz' },
  { key: 'effects', label: 'Efeitos' },
  { key: 'export', label: 'Exportar' },
];

export interface ProjectSlideRef {
  id: string;
  title: string;
  thumbnailUrl?: string;
}

export interface StudioVideoVoiceAndAssetsProps {
  userId: string;
  projectId: string;
  orgSlug?: string;
  callbacks: VideoVoiceRecorderCallbacks;
  /** Posição (segundos) onde a faixa de voz será inserida — normalmente a agulha. */
  getStartSec: () => number;
  /** `project.canvas_payload.slides` mapeados pelo host. */
  slides?: ProjectSlideRef[];
  rasterizeSlide?: (
    slide: ProjectSlideRef
  ) => Promise<{ pngBytes: Uint8Array; width: number; height: number }>;
  validateV2OverlayAllowed: VideoNleEngineApi['validateV2OverlayAllowed'];
  env: { isSimple: boolean; isDesktopApp: boolean; isMobileViewport: boolean };
  roteiroMarkdown?: string;
  initialWordsPerMinute?: number;
  activeSection?: VideoDockSection;
  onSectionChange?: (section: VideoDockSection) => void;
  /** Conteúdo das seções não-pertencentes a este componente (clips/texto/efeitos/exportar). */
  renderSection?: (section: VideoDockSection) => React.ReactNode;
  className?: string;
}

type RecState = 'idle' | 'countdown' | 'recording' | 'saving';
type SyncBadge = 'none' | 'sent' | 'pending';

export function StudioVideoVoiceAndAssets({
  userId,
  projectId,
  orgSlug,
  callbacks,
  getStartSec,
  slides = [],
  rasterizeSlide,
  validateV2OverlayAllowed,
  env,
  roteiroMarkdown = '',
  initialWordsPerMinute = 130,
  activeSection,
  onSectionChange,
  renderSection,
  className = '',
}: StudioVideoVoiceAndAssetsProps) {
  const [internalSection, setInternalSection] = useState<VideoDockSection>('audio');
  const section = activeSection ?? internalSection;
  const [recState, setRecState] = useState<RecState>('idle');
  const [countdown, setCountdown] = useState(0);
  const [elapsedLabel, setElapsedLabel] = useState('0.0');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [badge, setBadge] = useState<SyncBadge>('none');
  const [message, setMessage] = useState<string | null>(null);
  const [wpm, setWpm] = useState(initialWordsPerMinute);
  const [wordIndex, setWordIndex] = useState(0);
  const [slideBusy, setSlideBusy] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelledRef = useRef(false);
  const startedAtRef = useRef(0);
  const startSecRef = useRef(0);
  const vuRef = useRef<HTMLDivElement | null>(null);
  const promptRef = useRef<HTMLDivElement | null>(null);
  const wordRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const wpmRef = useRef(wpm);
  const mountedRef = useRef(true);

  const words = useMemo(() => markdownToTeleprompterWords(roteiroMarkdown), [roteiroMarkdown]);

  useEffect(() => {
    wpmRef.current = wpm;
  }, [wpm]);

  /** Libera microfone, AudioContext, rAF e timers — idempotente. */
  const releaseResources = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      clearTimeout(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
    }
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined);
    }
    if (vuRef.current) vuRef.current.style.width = '0%';
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRef.current = true;
      const rec = recorderRef.current;
      recorderRef.current = null;
      if (rec && rec.state !== 'inactive') {
        rec.ondataavailable = null;
        rec.onstop = null;
        try {
          rec.stop();
        } catch {
          /* gravador já encerrado */
        }
      }
      releaseResources();
    };
  }, [releaseResources]);

  // ObjectURL de preview: sempre revogado ao trocar/desmontar.
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const startMeter = useCallback((stream: MediaStream) => {
    const Ctor: typeof AudioContext | undefined =
      typeof window !== 'undefined'
        ? (window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    if (!Ctor) return;
    const ctx = new Ctor();
    audioCtxRef.current = ctx;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    let lastWord = -1;
    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i += 1) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const level = Math.min(1, Math.sqrt(sum / buf.length) * 3);
      if (vuRef.current) vuRef.current.style.width = `${Math.round(level * 100)}%`;
      if (startedAtRef.current > 0) {
        const elapsed = (performance.now() - startedAtRef.current) / 1000;
        setElapsedLabel(elapsed.toFixed(1));
        const idx = teleprompterWordIndex(elapsed, wpmRef.current, words.length);
        if (idx !== lastWord) {
          lastWord = idx;
          setWordIndex(idx);
          const el = wordRefs.current[idx];
          const box = promptRef.current;
          if (el && box) box.scrollTop = Math.max(0, el.offsetTop - box.clientHeight / 2);
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [words.length]);

  const finalize = useCallback(
    async (mime: string, durationSec: number) => {
      try {
        if (cancelledRef.current || chunksRef.current.length === 0) return;
        const blob = new Blob(chunksRef.current, { type: mime });
        const url = URL.createObjectURL(blob);
        if (mountedRef.current) setPreviewUrl(url);
        else URL.revokeObjectURL(url);
        const label = `Voz ${new Date().toLocaleTimeString('pt-BR')}`;
        try {
          await callbacks.onVoiceTrackRecorded({
            blob,
            durationSec,
            startSec: startSecRef.current,
            mimeType: mime,
            label,
          });
          if (mountedRef.current) {
            setBadge('sent');
            setMessage(null);
          }
        } catch (err) {
          const online = typeof navigator === 'undefined' ? true : navigator.onLine;
          if (!isEdgeUnavailableError(err, online)) {
            if (mountedRef.current) {
              setMessage(err instanceof Error ? err.message : 'Falha ao registrar a faixa de voz.');
            }
            return;
          }
          try {
            const fileName = `voz-${Date.now()}.${extensionFor(mime)}`;
            await enqueueStudioVoiceBinaryJob({
              userId,
              projectId,
              audioData: blob,
              metadata: {
                relativePath: `voice/${projectId}/${fileName}`,
                fileName,
                mimeType: mime,
                durationSec,
                ...(orgSlug ? { orgSlug } : {}),
              },
            });
            if (mountedRef.current) {
              setBadge('pending');
              setMessage('Edge indisponível: a gravação foi guardada com segurança e será enviada depois.');
            }
          } catch (queueErr) {
            if (mountedRef.current) {
              setMessage(
                isStudioRecoveryQuotaError(queueErr)
                  ? 'Armazenamento local cheio: libere espaço ou baixe a gravação antes de continuar.'
                  : 'Não foi possível enfileirar a gravação para envio posterior.'
              );
            }
          }
        }
      } finally {
        chunksRef.current = [];
        recorderRef.current = null;
        releaseResources();
        if (mountedRef.current) {
          startedAtRef.current = 0;
          setRecState('idle');
        }
      }
    },
    [callbacks, orgSlug, projectId, releaseResources, userId]
  );

  const beginRecording = useCallback(
    (stream: MediaStream) => {
      const mime = pickMimeType();
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onerror = () => {
        cancelledRef.current = true;
        releaseResources();
        recorderRef.current = null;
        if (mountedRef.current) {
          setMessage('Erro no gravador de voz.');
          setRecState('idle');
        }
      };
      recorder.onstop = () => {
        const duration = Math.max(0.1, (performance.now() - startedAtRef.current) / 1000);
        void finalize(recorder.mimeType || mime || 'audio/webm', duration);
      };
      startSecRef.current = getStartSec();
      startedAtRef.current = performance.now();
      setWordIndex(0);
      recorder.start(250);
      setRecState('recording');
    },
    [finalize, getStartSec, releaseResources]
  );

  const startRecording = useCallback(async () => {
    if (recState !== 'idle') return;
    setMessage(null);
    setBadge('none');
    setPreviewUrl(null);
    cancelledRef.current = false;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMessage('Gravação de voz não é suportada neste dispositivo.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      if (!mountedRef.current) {
        releaseResources();
        return;
      }
      startMeter(stream);
      setRecState('countdown');
      let n = 3;
      setCountdown(n);
      const step = () => {
        n -= 1;
        if (cancelledRef.current) return;
        if (n > 0) {
          setCountdown(n);
          countdownTimerRef.current = setTimeout(step, 1000);
          return;
        }
        setCountdown(0);
        try {
          beginRecording(stream);
        } catch (err) {
          releaseResources();
          setRecState('idle');
          setMessage(err instanceof Error ? err.message : 'Falha ao iniciar a gravação.');
        }
      };
      countdownTimerRef.current = setTimeout(step, 1000);
    } catch (err) {
      releaseResources();
      setRecState('idle');
      setMessage(
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Permissão de microfone negada.'
          : err instanceof Error
            ? err.message
            : 'Falha ao acessar o microfone.'
      );
    }
  }, [beginRecording, recState, releaseResources, startMeter]);

  const stopRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive') return;
    setRecState('saving');
    try {
      rec.stop();
    } catch (err) {
      releaseResources();
      setRecState('idle');
      setMessage(err instanceof Error ? err.message : 'Falha ao finalizar a gravação.');
    }
  }, [releaseResources]);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      rec.ondataavailable = null;
      rec.onstop = null;
      try {
        rec.stop();
      } catch {
        /* já encerrado */
      }
    }
    chunksRef.current = [];
    startedAtRef.current = 0;
    releaseResources();
    setRecState('idle');
    setCountdown(0);
    setElapsedLabel('0.0');
    setWordIndex(0);
  }, [releaseResources]);

  const importSlide = useCallback(
    async (slide: ProjectSlideRef) => {
      setMessage(null);
      const gate = validateV2OverlayAllowed('slide', env);
      if (!gate.allowed) {
        setMessage(gate.reason ?? 'Este tipo de sobreposição não é permitido neste modo.');
        return;
      }
      if (!rasterizeSlide) {
        setMessage('Rasterização de slides indisponível neste ambiente.');
        return;
      }
      setSlideBusy(slide.id);
      try {
        const out = await rasterizeSlide(slide);
        await callbacks.onImportProjectSlide({
          slideId: slide.id,
          slideTitle: slide.title,
          pngBytes: out.pngBytes,
          width: out.width,
          height: out.height,
        });
      } catch (err) {
        setMessage(err instanceof Error ? err.message : 'Falha ao importar o slide.');
      } finally {
        if (mountedRef.current) setSlideBusy(null);
      }
    },
    [callbacks, env, rasterizeSlide, validateV2OverlayAllowed]
  );

  const selectSection = (key: VideoDockSection) => {
    if (onSectionChange) onSectionChange(key);
    else setInternalSection(key);
  };

  const btn =
    'rounded border border-border bg-background px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-40';
  const busy = recState !== 'idle';

  const voicePanel = (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {recState === 'idle' ? (
          <button type="button" className={`${btn} bg-primary text-primary-foreground`} onClick={() => void startRecording()}>
            ● Gravar
          </button>
        ) : (
          <>
            <button type="button" className={btn} onClick={stopRecording} disabled={recState !== 'recording'}>
              ■ Parar
            </button>
            <button type="button" className={btn} onClick={cancelRecording} disabled={recState === 'saving'}>
              Cancelar
            </button>
          </>
        )}
        {recState === 'countdown' && (
          <span className="text-2xl font-black tabular-nums" aria-live="assertive">
            {countdown}
          </span>
        )}
        {recState === 'recording' && <span className="font-mono text-sm tabular-nums">{elapsedLabel}s</span>}
        {badge === 'pending' && (
          <span className="rounded-full bg-accent px-2 py-1 text-xs text-accent-foreground">
            Pendente de envio ao Edge
          </span>
        )}
        {badge === 'sent' && (
          <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">Faixa adicionada</span>
        )}
      </div>

      <div className="h-2 w-full overflow-hidden rounded bg-muted" role="meter" aria-label="Nível do microfone">
        <div ref={vuRef} className="h-full w-0 bg-primary" />
      </div>

      {previewUrl && (
        <audio controls src={previewUrl} className="w-full">
          <track kind="captions" />
        </audio>
      )}

      {words.length > 0 && (
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Teleprompter
            <input
              type="range"
              min={60}
              max={240}
              step={5}
              value={wpm}
              onChange={(e) => setWpm(Number(e.target.value))}
              aria-label="Palavras por minuto"
            />
            <span className="tabular-nums">{wpm} ppm</span>
          </label>
          <div
            ref={promptRef}
            className="relative h-32 overflow-hidden rounded border border-border bg-card p-3 text-lg leading-relaxed"
            aria-label="Teleprompter"
          >
            {words.map((w, i) => (
              <span
                key={i}
                ref={(el) => {
                  wordRefs.current[i] = el;
                }}
                className={`mr-1 inline-block ${
                  busy && i === wordIndex
                    ? 'font-bold text-primary'
                    : busy && i < wordIndex
                      ? 'text-muted-foreground'
                      : 'text-foreground'
                }`}
              >
                {w}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  const assetsPanel = (
    <div className="flex flex-col gap-2">
      <h4 className="text-sm font-semibold">Slides do projeto</h4>
      {slides.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nenhum slide neste projeto.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2">
          {slides.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                className="flex w-full flex-col gap-1 rounded border border-border bg-card p-1 text-left text-xs hover:bg-muted disabled:opacity-40"
                disabled={slideBusy !== null}
                onClick={() => void importSlide(s)}
              >
                {s.thumbnailUrl ? (
                  <img src={s.thumbnailUrl} alt={s.title} className="aspect-video w-full rounded object-cover" />
                ) : null}
                <span className="truncate">{slideBusy === s.id ? 'Importando…' : s.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div
      data-studio-precision="true"
      className={`flex w-full max-w-[100vw] flex-col gap-2 rounded-lg border border-border bg-card p-2 text-foreground ${className}`}
    >
      <div className="min-h-0 flex-1">
        {section === 'audio' && voicePanel}
        {section === 'overlay' && (
          <>
            {assetsPanel}
            {renderSection?.('overlay')}
          </>
        )}
        {section !== 'audio' && section !== 'overlay' && renderSection?.(section)}
      </div>
      {message && (
        <p role="status" className="rounded bg-muted p-2 text-xs text-foreground">
          {message}
        </p>
      )}
      <nav
        className="flex gap-1 overflow-x-auto border-t border-border pt-1"
        aria-label="Dock do editor de vídeo"
      >
        {DOCK.map((d) => (
          <button
            key={d.key}
            type="button"
            aria-pressed={section === d.key}
            onClick={() => selectSection(d.key)}
            className={`shrink-0 whitespace-nowrap rounded px-2 py-2 text-xs ${
              section === d.key ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground'
            }`}
          >
            {d.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

export default StudioVideoVoiceAndAssets;
