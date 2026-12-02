// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/video-editor-engine.ts
// Motor de Vídeo 60 FPS isolado fora do StudioContext, validação de timeline,
// renovação silenciosa de ticket <video> (V3-Q2) e exportação adaptativa (V3-Q11/V3-Q12).

import {
  ArrayBufferTarget,
  FileSystemWritableFileStreamTarget,
  Muxer,
} from 'mp4-muxer';
function getLocalDesktopBridge(): {
  exportVideoFfmpeg?: unknown;
  checkFfmpegAvailable?: () => Promise<{ available: boolean; ffmpegPath?: string; version?: string }>;
  stageTempMedia?: (input: {
    filename: string;
    bytes: Uint8Array;
    mimeType: string;
  }) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
} | null {
  if (typeof window === 'undefined') return null;
  return ((window as unknown as { aurtisticDesktop?: Record<string, unknown> }).aurtisticDesktop as {
    exportVideoFfmpeg?: unknown;
    checkFfmpegAvailable?: () => Promise<{ available: boolean; ffmpegPath?: string; version?: string }>;
    stageTempMedia?: (input: {
      filename: string;
      bytes: Uint8Array;
      mimeType: string;
    }) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  }) || null;
}

function isLocalAndroidEnv(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string } };
  if (w.Capacitor?.isNativePlatform?.() && w.Capacitor?.getPlatform?.() === 'android') return true;
  return false;
}
import {
  VideoResourceTracker,
  safeRevokeObjectUrl,
} from './video-cache';

export const MAX_VIDEO_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MB
export const MAX_VIDEO_DURATION_SEC = 180; // 3 minutos
export const MIN_CLIP_TRIM_SPAN_SEC = 0.1;

export type VideoAspectPreset = '9:16' | '16:9' | '1:1' | '4:5';
export type VideoFilterPreset = 'none' | 'vivid' | 'warm' | 'cool' | 'noir' | 'documentary';

export const VIDEO_ASPECT_DIMENSIONS: Record<
  VideoAspectPreset,
  { width: number; height: number; label: string }
> = {
  '9:16': { width: 720, height: 1280, label: 'Reels / Shorts (9:16)' },
  '16:9': { width: 1280, height: 720, label: 'YouTube / Horizontal (16:9)' },
  '1:1': { width: 1080, height: 1080, label: 'Quadrado (1:1)' },
  '4:5': { width: 1080, height: 1350, label: 'Feed Vertical (4:5)' },
};

export interface VideoFilterConfig {
  preset: VideoFilterPreset;
  brightness: number; // 50..150 (100 = neutro)
  contrast: number; // 50..150 (100 = neutro)
  saturation: number; // 0..200 (100 = neutro)
}

export const DEFAULT_VIDEO_FILTERS: VideoFilterConfig = {
  preset: 'none',
  brightness: 100,
  contrast: 100,
  saturation: 100,
};

export interface VideoClipItem {
  id: string;
  label: string;
  sourceKind: 'edge_drive' | 'local_file';
  relativePath?: string;
  streamUrl?: string;
  streamExpiresAt?: number;
  localFilePath?: string;
  localObjectUrl?: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  trimInSec: number;
  trimOutSec: number;
  volume: number; // 0..1
  speed: number; // 0.25..4
  filters: VideoFilterConfig;
}

export interface VideoAudioTrackItem {
  id: string;
  label: string;
  source: 'music_bank' | 'local';
  relativePath?: string;
  streamUrl?: string;
  streamExpiresAt?: number;
  localFilePath?: string;
  localObjectUrl?: string;
  durationSec: number;
  startSec: number;
  trimInSec: number;
  trimOutSec: number;
  volume: number; // 0..1
  fadeInSec: number;
  fadeOutSec: number;
}

export interface VideoSubtitleCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface StudioVideoTimelinePayload {
  version: 1;
  fps: 30 | 60;
  aspectRatio: VideoAspectPreset;
  width: number;
  height: number;
  clips: VideoClipItem[];
  audioTracks: VideoAudioTrackItem[];
  subtitles: VideoSubtitleCue[];
  updatedAt: string;
}

export interface VideoExportCapabilityReport {
  environment: 'electron' | 'capacitor_android' | 'web';
  electronFfmpegAvailable: boolean;
  electronFfmpegPath?: string;
  webCodecsSupported: boolean;
  h264Supported: boolean;
  h264CodecString: string | null;
  aacAudioSupported: boolean;
  audioCodecString: string | null;
  opfsSupported: boolean;
  mediaRecorderWebmSupported: boolean;
  recommendedMode: 'electron_ffmpeg' | 'webcodecs_mp4' | 'mediarecorder_webm' | 'unsupported';
  summaryLabel: string;
  simpleSummaryLabel: string;
  needsFormatChoiceBeforeEdit: boolean;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function createEmptyVideoTimelinePayload(
  aspectRatio: VideoAspectPreset = '9:16'
): StudioVideoTimelinePayload {
  const dims = VIDEO_ASPECT_DIMENSIONS[aspectRatio] || VIDEO_ASPECT_DIMENSIONS['9:16'];
  return {
    version: 1,
    fps: 60,
    aspectRatio,
    width: dims.width,
    height: dims.height,
    clips: [],
    audioTracks: [],
    subtitles: [],
    updatedAt: new Date().toISOString(),
  };
}

export function validateClipTrimRange(
  trimInSec: number,
  trimOutSec: number,
  durationSec: number
): { ok: boolean; trimInSec: number; trimOutSec: number; error?: string } {
  const safeDuration = Math.max(MIN_CLIP_TRIM_SPAN_SEC, Number(durationSec) || MIN_CLIP_TRIM_SPAN_SEC);
  const rawIn = Number(trimInSec);
  const rawOut = Number(trimOutSec);
  if (!Number.isFinite(rawIn) || !Number.isFinite(rawOut)) {
    return {
      ok: false,
      trimInSec: 0,
      trimOutSec: safeDuration,
      error: 'Valores de corte inválidos.',
    };
  }
  const clampedIn = Math.max(0, Math.min(rawIn, safeDuration - MIN_CLIP_TRIM_SPAN_SEC));
  const clampedOut = Math.min(safeDuration, Math.max(rawOut, clampedIn + MIN_CLIP_TRIM_SPAN_SEC));

  if (rawIn >= rawOut) {
    return {
      ok: false,
      trimInSec: clampedIn,
      trimOutSec: clampedOut,
      error: 'O ponto de entrada (trimIn) deve ser menor que o ponto de saída (trimOut).',
    };
  }
  if (rawOut - rawIn < MIN_CLIP_TRIM_SPAN_SEC) {
    return {
      ok: false,
      trimInSec: clampedIn,
      trimOutSec: clampedOut,
      error: `A duração mínima do clipe é ${MIN_CLIP_TRIM_SPAN_SEC}s.`,
    };
  }
  return {
    ok: true,
    trimInSec: Number(clampedIn.toFixed(3)),
    trimOutSec: Number(clampedOut.toFixed(3)),
  };
}

export function parseVideoTimelinePayload(raw: unknown): StudioVideoTimelinePayload {
  const fallback = createEmptyVideoTimelinePayload('9:16');
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const aspectRaw = String(obj.aspectRatio || '9:16');
  const aspectRatio: VideoAspectPreset =
    aspectRaw in VIDEO_ASPECT_DIMENSIONS ? (aspectRaw as VideoAspectPreset) : '9:16';
  const dims = VIDEO_ASPECT_DIMENSIONS[aspectRatio];

  const clipsRaw = Array.isArray(obj.clips) ? obj.clips : [];
  const clips: VideoClipItem[] = [];
  for (const item of clipsRaw) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    const durationSec = clampNum(c.durationSec, MIN_CLIP_TRIM_SPAN_SEC, 3600, 10);
    const trimCheck = validateClipTrimRange(
      Number(c.trimInSec ?? 0),
      Number(c.trimOutSec ?? durationSec),
      durationSec
    );
    const rawFilters = (c.filters && typeof c.filters === 'object' ? c.filters : {}) as Record<string, unknown>;
    const presetRaw = String(rawFilters.preset || 'none');
    const preset: VideoFilterPreset =
      ['none', 'vivid', 'warm', 'cool', 'noir', 'documentary'].includes(presetRaw)
        ? (presetRaw as VideoFilterPreset)
        : 'none';

    clips.push({
      id: String(c.id || `clip_${clips.length + 1}`),
      label: String(c.label || 'Clipe de Vídeo').slice(0, 140),
      sourceKind: c.sourceKind === 'local_file' ? 'local_file' : 'edge_drive',
      relativePath: typeof c.relativePath === 'string' ? c.relativePath : undefined,
      streamUrl: typeof c.streamUrl === 'string' ? c.streamUrl : undefined,
      streamExpiresAt: typeof c.streamExpiresAt === 'number' ? c.streamExpiresAt : undefined,
      localFilePath: typeof c.localFilePath === 'string' ? c.localFilePath : undefined,
      mimeType: String(c.mimeType || 'video/mp4'),
      sizeBytes: Math.max(0, Number(c.sizeBytes) || 0),
      durationSec,
      trimInSec: trimCheck.trimInSec,
      trimOutSec: trimCheck.trimOutSec,
      volume: clampNum(c.volume, 0, 1, 1),
      speed: clampNum(c.speed, 0.25, 4, 1),
      filters: {
        preset,
        brightness: clampNum(rawFilters.brightness, 50, 150, 100),
        contrast: clampNum(rawFilters.contrast, 50, 150, 100),
        saturation: clampNum(rawFilters.saturation, 0, 200, 100),
      },
    });
  }

  const audioRaw = Array.isArray(obj.audioTracks) ? obj.audioTracks : [];
  const audioTracks: VideoAudioTrackItem[] = [];
  for (const item of audioRaw) {
    if (!item || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;
    const durationSec = clampNum(a.durationSec, MIN_CLIP_TRIM_SPAN_SEC, 3600, 30);
    const trimCheck = validateClipTrimRange(
      Number(a.trimInSec ?? 0),
      Number(a.trimOutSec ?? durationSec),
      durationSec
    );
    audioTracks.push({
      id: String(a.id || `audio_${audioTracks.length + 1}`),
      label: String(a.label || 'Trilha Sonora').slice(0, 140),
      source: a.source === 'local' ? 'local' : 'music_bank',
      relativePath: typeof a.relativePath === 'string' ? a.relativePath : undefined,
      streamUrl: typeof a.streamUrl === 'string' ? a.streamUrl : undefined,
      streamExpiresAt: typeof a.streamExpiresAt === 'number' ? a.streamExpiresAt : undefined,
      localFilePath: typeof a.localFilePath === 'string' ? a.localFilePath : undefined,
      durationSec,
      startSec: clampNum(a.startSec, 0, 3600, 0),
      trimInSec: trimCheck.trimInSec,
      trimOutSec: trimCheck.trimOutSec,
      volume: clampNum(a.volume, 0, 1, 0.35),
      fadeInSec: clampNum(a.fadeInSec, 0, 10, 0.5),
      fadeOutSec: clampNum(a.fadeOutSec, 0, 10, 1),
    });
  }

  const subsRaw = Array.isArray(obj.subtitles) ? obj.subtitles : [];
  const subtitles: VideoSubtitleCue[] = [];
  for (const item of subsRaw) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const startSec = Math.max(0, Number(s.startSec) || 0);
    const endSec = Math.max(startSec + 0.1, Number(s.endSec) || startSec + 2);
    const text = String(s.text || '').trim();
    if (!text) continue;
    subtitles.push({
      id: String(s.id || `sub_${subtitles.length + 1}`),
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      text: text.slice(0, 500),
    });
  }

  return {
    version: 1,
    fps: obj.fps === 30 ? 30 : 60,
    aspectRatio,
    width: dims.width,
    height: dims.height,
    clips,
    audioTracks,
    subtitles,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
  };
}

export function stripEphemeralVideoUrls(
  payload: StudioVideoTimelinePayload
): StudioVideoTimelinePayload {
  return {
    ...payload,
    clips: payload.clips.map((c) => {
      const copy = { ...c };
      delete copy.localObjectUrl;
      return copy;
    }),
    audioTracks: payload.audioTracks.map((a) => {
      const copy = { ...a };
      delete copy.localObjectUrl;
      return copy;
    }),
  };
}

/**
 * Rejeita explicitamente qualquer URL `blob:` (ou `data:`) em entradas destinadas ao FFmpeg desktop,
 * garantindo que apenas `localFilePath` ou `streamUrl` HTTP(S) válido cheguem ao processo principal.
 */
export function assertNoBlobUrlsForFfmpeg(input: {
  clips?: Array<{ label?: string; localFilePath?: string; streamUrl?: string; localObjectUrl?: string }>;
  overlays?: Array<{ id?: string; label?: string; localFilePath?: string; streamUrl?: string; localObjectUrl?: string }>;
  audioTracks?: Array<{ label?: string; localFilePath?: string; streamUrl?: string; localObjectUrl?: string }>;
}): void {
  const checkList = (
    items: Array<{ id?: string; label?: string; localFilePath?: string; streamUrl?: string; localObjectUrl?: string }> | undefined,
    groupName: string
  ) => {
    if (!Array.isArray(items)) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || typeof item !== 'object') continue;
      const itemLabel = item.label || item.id || `${groupName}[${i}]`;
      for (const field of [item.localFilePath, item.streamUrl, item.localObjectUrl]) {
        if (typeof field === 'string' && /^blob:/i.test(field.trim())) {
          throw new Error(
            `URL blob: não pode ser enviada ao FFmpeg desktop ("${itemLabel}"). Faça staging para arquivo temporário ou use mídia do Edge Drive.`
          );
        }
      }
    }
  };
  checkList(input.clips, 'clips');
  checkList(input.overlays, 'overlays');
  checkList(input.audioTracks, 'audioTracks');
}

export function validateVideoUploadFile(
  file: { size: number; type?: string; name: string },
  durationSec?: number
): { ok: boolean; error?: string } {
  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    return { ok: false, error: 'Arquivo de vídeo inválido ou vazio.' };
  }
  if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      error: `O vídeo (${mb} MB) excede o limite de 250 MB para envio direto ao Drive.`,
    };
  }
  const lower = file.name.toLowerCase();
  const isVideoMime = Boolean(file.type?.startsWith('video/'));
  const isVideoExt = /\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(lower);
  if (!isVideoMime && !isVideoExt) {
    return { ok: false, error: 'Formato não suportado. Use MP4, MOV, WebM ou MKV.' };
  }
  if (typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > MAX_VIDEO_DURATION_SEC) {
    return {
      ok: false,
      error: `A duração do vídeo (${Math.round(durationSec)}s) ultrapassa o limite de 3 minutos (180s).`,
    };
  }
  return { ok: true };
}

export function getClipTimelineDurationSec(clip: VideoClipItem): number {
  const span = Math.max(MIN_CLIP_TRIM_SPAN_SEC, clip.trimOutSec - clip.trimInSec);
  const speed = clampNum(clip.speed, 0.25, 4, 1);
  return span / speed;
}

export function computeTimelineTotalDuration(clips: VideoClipItem[]): number {
  let total = 0;
  for (const clip of clips) {
    total += getClipTimelineDurationSec(clip);
  }
  return Number(total.toFixed(3));
}

export interface ResolvedTimelinePosition {
  clip: VideoClipItem;
  clipIndex: number;
  clipStartOnTimelineSec: number;
  clipDurationOnTimelineSec: number;
  localClipTimeSec: number;
}

export function resolveActiveClipAtTime(
  clips: VideoClipItem[],
  timelineSec: number
): ResolvedTimelinePosition | null {
  if (!clips.length) return null;
  const target = Math.max(0, timelineSec);
  let cursor = 0;

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i];
    const clipDur = getClipTimelineDurationSec(clip);
    const clipEnd = cursor + clipDur;
    if (target < clipEnd || i === clips.length - 1) {
      const offsetInTimeline = Math.min(clipDur, Math.max(0, target - cursor));
      const speed = clampNum(clip.speed, 0.25, 4, 1);
      const localClipTimeSec = Math.min(
        clip.trimOutSec,
        Math.max(clip.trimInSec, clip.trimInSec + offsetInTimeline * speed)
      );
      return {
        clip,
        clipIndex: i,
        clipStartOnTimelineSec: cursor,
        clipDurationOnTimelineSec: clipDur,
        localClipTimeSec,
      };
    }
    cursor = clipEnd;
  }
  return null;
}

export function splitVideoClipAtTime(
  clips: VideoClipItem[],
  clipId: string,
  timelineSec: number
): { ok: boolean; clips: VideoClipItem[]; error?: string } {
  const idx = clips.findIndex((c) => c.id === clipId);
  if (idx < 0) {
    return { ok: false, clips, error: 'Clipe selecionado não encontrado.' };
  }
  let cursor = 0;
  for (let i = 0; i < idx; i++) {
    cursor += getClipTimelineDurationSec(clips[i]);
  }
  const target = clips[idx];
  const speed = clampNum(target.speed, 0.25, 4, 1);
  const splitSourceTime = target.trimInSec + (timelineSec - cursor) * speed;

  if (
    splitSourceTime <= target.trimInSec + MIN_CLIP_TRIM_SPAN_SEC ||
    splitSourceTime >= target.trimOutSec - MIN_CLIP_TRIM_SPAN_SEC
  ) {
    return {
      ok: false,
      clips,
      error: 'Posicione o cursor dentro do clipe (com margem mínima de 0,1s nas pontas) para dividir.',
    };
  }

  const splitPoint = Number(splitSourceTime.toFixed(3));
  const left: VideoClipItem = {
    ...target,
    trimOutSec: splitPoint,
  };
  const right: VideoClipItem = {
    ...target,
    id: `${target.id}_part_${Date.now().toString(36)}`,
    label: `${target.label} (Parte 2)`,
    trimInSec: splitPoint,
  };

  const next = [...clips.slice(0, idx), left, right, ...clips.slice(idx + 1)];
  return { ok: true, clips: next };
}

export function buildCssFilterFromVideoConfig(filters: VideoFilterConfig): string {
  const b = clampNum(filters.brightness, 50, 150, 100);
  const c = clampNum(filters.contrast, 50, 150, 100);
  const s = clampNum(filters.saturation, 0, 200, 100);

  let presetCss = '';
  switch (filters.preset) {
    case 'vivid':
      presetCss = 'saturate(125%) contrast(108%)';
      break;
    case 'warm':
      presetCss = 'sepia(18%) saturate(115%)';
      break;
    case 'cool':
      presetCss = 'hue-rotate(10deg) saturate(92%) contrast(106%)';
      break;
    case 'noir':
      presetCss = 'grayscale(100%) contrast(125%)';
      break;
    case 'documentary':
      presetCss = 'contrast(112%) saturate(90%) brightness(98%)';
      break;
    default:
      presetCss = '';
  }

  const customCss = `brightness(${b}%) contrast(${c}%) saturate(${s}%)`;
  return presetCss ? `${presetCss} ${customCss}` : customCss;
}

export function formatTimecode(sec: number, showTenths = true): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return showTenths ? `${mm}:${ss}.${tenths}` : `${mm}:${ss}`;
}

export function resolveSubtitleAtTime(
  subtitles: VideoSubtitleCue[],
  timelineSec: number
): VideoSubtitleCue | null {
  for (const cue of subtitles) {
    if (timelineSec >= cue.startSec && timelineSec <= cue.endSec) {
      return cue;
    }
  }
  return null;
}

// ============================================================================
// Store Isolado 60 FPS (useRef + requestAnimationFrame fora do StudioContext)
// ============================================================================

export interface VideoPlayheadState {
  currentTimeSec: number;
  durationSec: number;
  isPlaying: boolean;
  activeClipId: string | null;
  activeSubtitleText: string;
}

export interface VideoPlayheadDomRefs {
  progressFillEl: HTMLElement | null;
  playheadThumbEl: HTMLElement | null;
  timecodeEl: HTMLElement | null;
  subtitleOverlayEl: HTMLElement | null;
}

export class VideoPlayheadStore {
  private state: VideoPlayheadState = {
    currentTimeSec: 0,
    durationSec: 0,
    isPlaying: false,
    activeClipId: null,
    activeSubtitleText: '',
  };

  private listeners = new Set<() => void>();
  private domRefs: VideoPlayheadDomRefs = {
    progressFillEl: null,
    playheadThumbEl: null,
    timecodeEl: null,
    subtitleOverlayEl: null,
  };
  private rafId: number | null = null;
  private lastNotifyMs = 0;

  getSnapshot(): VideoPlayheadState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  bindDomRefs(refs: Partial<VideoPlayheadDomRefs>): void {
    this.domRefs = { ...this.domRefs, ...refs };
    this.flushDomDirect();
  }

  setDuration(durationSec: number): void {
    const clean = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0);
    if (clean === this.state.durationSec) return;
    this.state.durationSec = clean;
    if (this.state.currentTimeSec > clean) {
      this.state.currentTimeSec = clean;
    }
    this.flushDomDirect();
    this.emit(true);
  }

  setPlayhead(
    currentTimeSec: number,
    options?: {
      activeClipId?: string | null;
      activeSubtitleText?: string;
      forceNotify?: boolean;
    }
  ): void {
    const maxDur = Math.max(this.state.durationSec, 0);
    const clamped = Math.max(0, maxDur > 0 ? Math.min(currentTimeSec, maxDur) : currentTimeSec);
    this.state.currentTimeSec = clamped;
    if (options?.activeClipId !== undefined) {
      this.state.activeClipId = options.activeClipId;
    }
    if (options?.activeSubtitleText !== undefined) {
      this.state.activeSubtitleText = options.activeSubtitleText;
    }
    this.flushDomDirect();
    this.emit(Boolean(options?.forceNotify));
  }

  setPlaying(isPlaying: boolean): void {
    if (this.state.isPlaying === isPlaying) return;
    this.state.isPlaying = isPlaying;
    this.emit(true);
  }

  startRafLoop(tickFn: (dtSec: number, nowMs: number) => void): void {
    this.stopRafLoop();
    let prevMs = performance.now();
    const step = (nowMs: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (nowMs - prevMs) / 1000));
      prevMs = nowMs;
      tickFn(dtSec, nowMs);
      if (this.state.isPlaying) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(step);
  }

  stopRafLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private flushDomDirect(): void {
    const dur = this.state.durationSec > 0 ? this.state.durationSec : 1;
    const pct = Math.min(100, Math.max(0, (this.state.currentTimeSec / dur) * 100));

    if (this.domRefs.progressFillEl) {
      this.domRefs.progressFillEl.style.width = `${pct.toFixed(3)}%`;
    }
    if (this.domRefs.playheadThumbEl) {
      this.domRefs.playheadThumbEl.style.left = `${pct.toFixed(3)}%`;
    }
    if (this.domRefs.timecodeEl) {
      this.domRefs.timecodeEl.textContent = `${formatTimecode(this.state.currentTimeSec)} / ${formatTimecode(this.state.durationSec)}`;
    }
    if (this.domRefs.subtitleOverlayEl) {
      const txt = this.state.activeSubtitleText;
      this.domRefs.subtitleOverlayEl.textContent = txt;
      this.domRefs.subtitleOverlayEl.style.display = txt ? 'block' : 'none';
    }
  }

  private emit(force: boolean): void {
    const now = performance.now();
    // Limita notificações React a ~10 Hz durante playback contínuo; DOM já roda a 60 FPS via rAF
    if (!force && now - this.lastNotifyMs < 100) return;
    this.lastNotifyMs = now;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

// ============================================================================
// Renovação Silenciosa de Ticket <video> sem trocar video.src durante playback (V3-Q2)
// ============================================================================

export class VideoTicketRenewalController {
  private activeByKey = new Map<string, { streamUrl: string; expiresAt: number }>();
  private pendingByKey = new Map<string, { streamUrl: string; expiresAt: number }>();

  registerActive(key: string, streamUrl: string, expiresAt?: number): void {
    if (!key || !streamUrl) return;
    this.activeByKey.set(key, {
      streamUrl,
      expiresAt: expiresAt || Date.now() + 4 * 60 * 60 * 1000,
    });
  }

  stageRefreshed(key: string, streamUrl: string, expiresAt?: number): void {
    if (!key || !streamUrl) return;
    const current = this.activeByKey.get(key);
    if (current?.streamUrl === streamUrl) return;
    this.pendingByKey.set(key, {
      streamUrl,
      expiresAt: expiresAt || Date.now() + 4 * 60 * 60 * 1000,
    });
  }

  hasPending(key: string): boolean {
    return this.pendingByKey.has(key);
  }

  needsRefresh(key: string, bufferMs = 30 * 60 * 1000): boolean {
    const pending = this.pendingByKey.get(key);
    if (pending && pending.expiresAt - Date.now() > bufferMs) return false;
    const active = this.activeByKey.get(key);
    if (!active) return false;
    return active.expiresAt - Date.now() <= bufferMs;
  }

  /**
   * Aplica a URL renovada SOMENTE em pausa, troca de clipe ou recuperação de MEDIA_ERR_NETWORK.
   * Nunca troca `video.src` durante playback ativo.
   */
  consumePendingIfSafe(
    key: string,
    reason: 'pause' | 'clip_switch' | 'media_err_network',
    videoEl: HTMLVideoElement | null
  ): { streamUrl: string; resumeTimeSec: number } | null {
    const pending = this.pendingByKey.get(key);
    if (!pending) return null;

    const isActivelyPlaying = Boolean(videoEl && !videoEl.paused && !videoEl.ended);
    if (isActivelyPlaying && reason === 'pause') {
      return null;
    }

    const resumeTimeSec = videoEl && Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
    this.activeByKey.set(key, pending);
    this.pendingByKey.delete(key);
    return {
      streamUrl: pending.streamUrl,
      resumeTimeSec,
    };
  }
}

// ============================================================================
// Detecção Prévia de Capacidades de Exportação (V3-Q11 / V3-Q12)
// ============================================================================

export async function detectVideoExportCapabilities(): Promise<VideoExportCapabilityReport> {
  const desktop = getLocalDesktopBridge();
  const isElectron = Boolean(desktop?.exportVideoFfmpeg);
  const isAndroid = isLocalAndroidEnv();

  let electronFfmpegAvailable = false;
  let electronFfmpegPath: string | undefined;
  if (isElectron && desktop?.checkFfmpegAvailable) {
    const res: { available: boolean; ffmpegPath?: string; version?: string } = await desktop
      .checkFfmpegAvailable()
      .catch(() => ({ available: false }));
    electronFfmpegAvailable = Boolean(res?.available);
    electronFfmpegPath = res?.ffmpegPath;
  }

  const webCodecsSupported = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  let h264Supported = false;
  let h264CodecString: string | null = null;
  let aacAudioSupported = false;
  let audioCodecString: string | null = null;

  if (webCodecsSupported) {
    const candidates = ['avc1.42E01E', 'avc1.4d002a', 'avc1.640028'];
    for (const codec of candidates) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec,
          width: 1280,
          height: 720,
          bitrate: 4_000_000,
          framerate: 30,
        });
        if (support.supported) {
          h264Supported = true;
          h264CodecString = codec;
          break;
        }
      } catch {
        // Segue para próximo profile H.264
      }
    }
  }

  // Verifica suporte a AudioEncoder AAC (mp4a.40.2) com fallback limpo para browsers Linux sem AAC
  if (typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
    for (const sampleRate of [48000, 44100]) {
      try {
        const aacSupport = await AudioEncoder.isConfigSupported({
          codec: 'mp4a.40.2',
          sampleRate,
          numberOfChannels: 2,
          bitrate: 128_000,
        });
        if (aacSupport.supported) {
          aacAudioSupported = true;
          audioCodecString = 'mp4a.40.2';
          break;
        }
      } catch {
        // Fallback limpo: segue sem AAC via WebCodecs
      }
    }
  }

  const opfsSupported =
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function';

  const mediaRecorderWebmSupported =
    typeof MediaRecorder !== 'undefined' &&
    (MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ||
      MediaRecorder.isTypeSupported('video/webm;codecs=vp8') ||
      MediaRecorder.isTypeSupported('video/webm'));

  const environment: VideoExportCapabilityReport['environment'] = isElectron
    ? 'electron'
    : isAndroid
      ? 'capacitor_android'
      : 'web';

  let recommendedMode: VideoExportCapabilityReport['recommendedMode'] = 'unsupported';
  let summaryLabel = 'Exportação de vídeo indisponível neste navegador.';
  let simpleSummaryLabel = 'Este navegador não consegue salvar o vídeo pronto. Use o App para computador.';
  let needsFormatChoiceBeforeEdit = false;

  if (isElectron && electronFfmpegAvailable) {
    recommendedMode = 'electron_ffmpeg';
    summaryLabel = 'Exportação nativa via FFmpeg Desktop (MP4 H.264 + AAC).';
    simpleSummaryLabel = 'Tudo pronto para criar e salvar seu vídeo em MP4 neste computador.';
  } else if (h264Supported) {
    recommendedMode = 'webcodecs_mp4';
    if (aacAudioSupported) {
      summaryLabel = opfsSupported
        ? 'Exportação MP4 H.264 + AAC acelerada (WebCodecs + mp4-muxer + OPFS).'
        : 'Exportação MP4 H.264 + AAC (WebCodecs + mp4-muxer em memória).';
      simpleSummaryLabel = 'Seu aparelho está pronto para salvar vídeos em MP4 com alta qualidade.';
    } else {
      summaryLabel =
        'MP4 H.264 ativo, porém navegador sem AudioEncoder AAC (mp4a.40.2): MP4 exportará sem faixa de áudio; use WebM ou FFmpeg Desktop para áudio completo.';
      simpleSummaryLabel =
        'Este navegador salva o vídeo em MP4 sem som. Para manter música e voz, escolha salvar no formato de navegador (WebM) ou use o App Desktop.';
      needsFormatChoiceBeforeEdit = mediaRecorderWebmSupported;
    }
  } else if (mediaRecorderWebmSupported) {
    recommendedMode = 'mediarecorder_webm';
    needsFormatChoiceBeforeEdit = true;
    summaryLabel = isElectron
      ? 'FFmpeg não encontrado no sistema: usando fallback WebM (MediaRecorder).'
      : 'Este navegador não suporta codificação H.264 via WebCodecs: disponível em WebM ou via App Desktop FFmpeg.';
    simpleSummaryLabel =
      'Atenção antes de editar: este navegador salva em formato WebM (compatível com a web), não em MP4. Para MP4 direto, use o App Desktop ou escolha continuar em WebM.';
  } else {
    needsFormatChoiceBeforeEdit = true;
  }

  return {
    environment,
    electronFfmpegAvailable,
    electronFfmpegPath,
    webCodecsSupported,
    h264Supported,
    h264CodecString,
    aacAudioSupported,
    audioCodecString,
    opfsSupported,
    mediaRecorderWebmSupported,
    recommendedMode,
    summaryLabel,
    simpleSummaryLabel,
    needsFormatChoiceBeforeEdit,
  };
}

// ============================================================================
// Pipeline de Exportação WebCodecs + mp4-muxer + OPFS / Fallback WebM / Capacitor
// ============================================================================

function drawClipFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  targetW: number,
  targetH: number,
  filters: VideoFilterConfig,
  subtitleText?: string
): void {
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, targetW, targetH);

  const vw = video.videoWidth || targetW;
  const vh = video.videoHeight || targetH;
  const scale = Math.min(targetW / vw, targetH / vh);
  const drawW = vw * scale;
  const drawH = vh * scale;
  const dx = (targetW - drawW) / 2;
  const dy = (targetH - drawH) / 2;

  ctx.filter = buildCssFilterFromVideoConfig(filters);
  ctx.drawImage(video, dx, dy, drawW, drawH);
  ctx.filter = 'none';

  if (subtitleText && subtitleText.trim()) {
    const fontSize = Math.max(22, Math.round(targetH * 0.032));
    ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';

    const maxTextWidth = targetW * 0.84;
    const words = subtitleText.trim().split(/\s+/);
    const lines: string[] = [];
    let currentLine = '';
    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxTextWidth) {
        currentLine = candidate;
      } else {
        if (currentLine) lines.push(currentLine);
        currentLine = word;
      }
    }
    if (currentLine) lines.push(currentLine);

    const lineHeight = fontSize * 1.28;
    const totalTextH = lines.length * lineHeight;
    const boxY = targetH - Math.round(targetH * 0.08) - totalTextH;

    let widest = 0;
    for (const ln of lines) {
      widest = Math.max(widest, ctx.measureText(ln).width);
    }

    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    const padX = 18;
    const padY = 10;
    ctx.beginPath();
    ctx.roundRect(
      targetW / 2 - widest / 2 - padX,
      boxY - padY,
      widest + padX * 2,
      totalTextH + padY * 2,
      10
    );
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    lines.forEach((ln, idx) => {
      ctx.fillText(ln, targetW / 2, boxY + (idx + 1) * lineHeight - fontSize * 0.18);
    });
  }
  ctx.restore();
}

async function seekVideoElement(video: HTMLVideoElement, targetTimeSec: number): Promise<void> {
  if (Math.abs(video.currentTime - targetTimeSec) < 0.005) return;
  await new Promise<void>((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Falha ao posicionar vídeo para exportação.'));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, 3500);
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = targetTimeSec;
  });
}

async function loadExportVideoSource(srcUrl: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = srcUrl;

  await new Promise<void>((resolve, reject) => {
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Não foi possível carregar o vídeo com CORS para exportação.'));
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('error', onErr, { once: true });
  });
  return video;
}

async function decodeAudioBufferFromUrl(
  audioCtx: BaseAudioContext,
  url: string,
  signal?: AbortSignal
): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(url, { mode: 'cors', signal });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    if (!arr.byteLength) return null;
    return await audioCtx.decodeAudioData(arr);
  } catch {
    return null;
  }
}

async function mixTimelineAudioToBuffer(
  timeline: StudioVideoTimelinePayload,
  totalDurSec: number,
  sampleRate = 48000,
  signal?: AbortSignal
): Promise<AudioBuffer | null> {
  if (typeof window === 'undefined') return null;
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx || totalDurSec <= 0) return null;

  const hasClipAudio = timeline.clips.some((c) => c.volume > 0 && (c.localObjectUrl || c.streamUrl));
  const hasMusicTracks = timeline.audioTracks.some((a) => a.volume > 0 && (a.localObjectUrl || a.streamUrl));
  if (!hasClipAudio && !hasMusicTracks) return null;

  const frameCount = Math.max(1, Math.ceil(totalDurSec * sampleRate));
  const offline = new OfflineCtx(2, frameCount, sampleRate);
  let mixedAnySource = false;

  let cursorSec = 0;
  for (const clip of timeline.clips) {
    if (signal?.aborted) break;
    const clipDur = getClipTimelineDurationSec(clip);
    const src = clip.localObjectUrl || clip.streamUrl;
    if (src && clip.volume > 0) {
      const decoded = await decodeAudioBufferFromUrl(offline, src, signal);
      if (decoded) {
        const speed = clampNum(clip.speed, 0.25, 4, 1);
        const srcOffset = Math.max(0, Math.min(decoded.duration, clip.trimInSec));
        const srcSpan = Math.max(0.05, Math.min(decoded.duration - srcOffset, clip.trimOutSec - clip.trimInSec));
        const node = offline.createBufferSource();
        node.buffer = decoded;
        node.playbackRate.value = speed;
        const gain = offline.createGain();
        gain.gain.value = clampNum(clip.volume, 0, 1, 1);
        node.connect(gain);
        gain.connect(offline.destination);
        node.start(cursorSec, srcOffset, srcSpan);
        mixedAnySource = true;
      }
    }
    cursorSec += clipDur;
  }

  for (const track of timeline.audioTracks) {
    if (signal?.aborted) break;
    const src = track.localObjectUrl || track.streamUrl;
    if (!src || track.volume <= 0) continue;
    const decoded = await decodeAudioBufferFromUrl(offline, src, signal);
    if (!decoded) continue;

    const whenSec = Math.max(0, track.startSec);
    if (whenSec >= totalDurSec) continue;
    const srcOffset = Math.max(0, Math.min(decoded.duration, track.trimInSec));
    const requestedSpan = Math.max(0.05, track.trimOutSec - track.trimInSec);
    const maxPlayableSpan = Math.min(decoded.duration - srcOffset, requestedSpan, totalDurSec - whenSec);
    if (maxPlayableSpan <= 0.02) continue;

    const node = offline.createBufferSource();
    node.buffer = decoded;
    const gain = offline.createGain();
    const targetVol = clampNum(track.volume, 0, 1, 0.35);
    const fadeIn = Math.min(maxPlayableSpan / 2, Math.max(0, track.fadeInSec || 0));
    const fadeOut = Math.min(maxPlayableSpan / 2, Math.max(0, track.fadeOutSec || 0));

    if (fadeIn > 0.02) {
      gain.gain.setValueAtTime(0.001, whenSec);
      gain.gain.linearRampToValueAtTime(targetVol, whenSec + fadeIn);
    } else {
      gain.gain.setValueAtTime(targetVol, whenSec);
    }
    if (fadeOut > 0.02) {
      const fadeOutStart = whenSec + maxPlayableSpan - fadeOut;
      gain.gain.setValueAtTime(targetVol, Math.max(whenSec, fadeOutStart));
      gain.gain.linearRampToValueAtTime(0.001, whenSec + maxPlayableSpan);
    }

    node.connect(gain);
    gain.connect(offline.destination);
    node.start(whenSec, srcOffset, maxPlayableSpan);
    mixedAnySource = true;
  }

  if (!mixedAnySource) return null;
  try {
    return await offline.startRendering();
  } catch {
    return null;
  }
}

export async function exportVideoWithWebCodecsMp4(input: {
  timeline: StudioVideoTimelinePayload;
  codecString?: string;
  useOpfs?: boolean;
  onProgress?: (percent: number, statusLabel: string) => void;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; mimeType: string; usedOpfs: boolean }> {
  const { timeline, onProgress, signal } = input;
  if (!timeline.clips.length) {
    throw new Error('Adicione pelo menos um clipe antes de exportar.');
  }

  const totalDur = computeTimelineTotalDuration(timeline.clips);
  const fps = 30;
  const totalFrames = Math.max(1, Math.ceil(totalDur * fps));
  const width = timeline.width % 2 === 0 ? timeline.width : timeline.width - 1;
  const height = timeline.height % 2 === 0 ? timeline.height : timeline.height - 1;

  // Verifica AudioEncoder AAC antes de decodificar/mixar buffers para evitar trabalho inútil no Linux sem AAC
  let supportedAudioSampleRate: number | null = null;
  if (typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined') {
    for (const sr of [48000, 44100]) {
      try {
        const aacCheck = await AudioEncoder.isConfigSupported({
          codec: 'mp4a.40.2',
          sampleRate: sr,
          numberOfChannels: 2,
          bitrate: 128_000,
        });
        if (aacCheck.supported) {
          supportedAudioSampleRate = sr;
          break;
        }
      } catch {
        // Fallback limpo: segue sem AudioEncoder AAC
      }
    }
  }

  let mixedAudio: AudioBuffer | null = null;
  if (supportedAudioSampleRate !== null) {
    onProgress?.(1, 'Preparando mixagem de áudio...');
    mixedAudio = await mixTimelineAudioToBuffer(timeline, totalDur, supportedAudioSampleRate, signal);
  }
  const muxAudioConfig =
    mixedAudio && supportedAudioSampleRate !== null
      ? { codec: 'aac' as const, numberOfChannels: 2, sampleRate: mixedAudio.sampleRate }
      : undefined;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexto 2D indisponível para renderização de vídeo.');

  let opfsRoot: FileSystemDirectoryHandle | null = null;
  let opfsFileHandle: FileSystemFileHandle | null = null;
  let opfsWritable: FileSystemWritableFileStream | null = null;
  const opfsFileName = `aurtistic_export_${Date.now()}.mp4`;

  let usedOpfs = false;
  let muxer: Muxer<ArrayBufferTarget> | Muxer<FileSystemWritableFileStreamTarget>;
  let arrayTarget: ArrayBufferTarget | null = null;

  if (input.useOpfs && typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function') {
    try {
      opfsRoot = await navigator.storage.getDirectory();
      opfsFileHandle = await opfsRoot.getFileHandle(opfsFileName, { create: true });
      opfsWritable = await opfsFileHandle.createWritable();
      const target = new FileSystemWritableFileStreamTarget(opfsWritable);
      muxer = new Muxer({
        target,
        video: { codec: 'avc', width, height, frameRate: fps },
        audio: muxAudioConfig,
        fastStart: 'in-memory',
      });
      usedOpfs = true;
    } catch {
      opfsWritable = null;
      opfsFileHandle = null;
      arrayTarget = new ArrayBufferTarget();
      muxer = new Muxer({
        target: arrayTarget,
        video: { codec: 'avc', width, height, frameRate: fps },
        audio: muxAudioConfig,
        fastStart: 'in-memory',
      });
    }
  } else {
    arrayTarget = new ArrayBufferTarget();
    muxer = new Muxer({
      target: arrayTarget,
      video: { codec: 'avc', width, height, frameRate: fps },
      audio: muxAudioConfig,
      fastStart: 'in-memory',
    });
  }

  let encoderError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure({
    codec: input.codecString || 'avc1.42E01E',
    width,
    height,
    bitrate: 4_500_000,
    framerate: fps,
  });

  let audioEncoder: AudioEncoder | null = null;
  if (muxAudioConfig) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        muxer.addAudioChunk(chunk, meta);
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure({
      codec: 'mp4a.40.2',
      sampleRate: muxAudioConfig.sampleRate,
      numberOfChannels: 2,
      bitrate: 128_000,
    });
  }

  const resourceTracker = new VideoResourceTracker();
  const loadedVideos = new Map<string, HTMLVideoElement>();
  try {
    for (const clip of timeline.clips) {
      const src = clip.localObjectUrl || clip.streamUrl;
      if (!src) throw new Error(`Clipe "${clip.label}" sem fonte carregada.`);
      if (!loadedVideos.has(clip.id)) {
        onProgress?.(2, `Carregando "${clip.label}"...`);
        loadedVideos.set(clip.id, await loadExportVideoSource(src));
      }
    }

    const frameDurationUs = Math.round(1_000_000 / fps);
    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (signal?.aborted) throw new Error('Exportação cancelada.');
      if (encoderError) throw encoderError;

      const tSec = frameIdx / fps;
      const resolved = resolveActiveClipAtTime(timeline.clips, tSec);
      if (!resolved) continue;

      const videoEl = loadedVideos.get(resolved.clip.id);
      if (!videoEl) continue;

      await seekVideoElement(videoEl, resolved.localClipTimeSec);
      const subCue = resolveSubtitleAtTime(timeline.subtitles, tSec);
      drawClipFrameToCanvas(ctx, videoEl, width, height, resolved.clip.filters, subCue?.text);

      const frame = resourceTracker.trackVideoFrame(
        new VideoFrame(canvas, {
          timestamp: frameIdx * frameDurationUs,
          duration: frameDurationUs,
        })
      );
      try {
        encoder.encode(frame, { keyFrame: frameIdx % (fps * 2) === 0 });
      } finally {
        resourceTracker.releaseVideoFrame(frame);
      }

      if (encoder.encodeQueueSize > 8) {
        await encoder.flush();
      }

      if (frameIdx % 10 === 0 || frameIdx === totalFrames - 1) {
        const pct = Math.min(94, Math.max(5, Math.round(((frameIdx + 1) / totalFrames) * 92)));
        onProgress?.(pct, `Codificando frame ${frameIdx + 1}/${totalFrames}...`);
      }
    }

    if (audioEncoder && mixedAudio) {
      onProgress?.(95, 'Mixando faixa de áudio AAC...');
      const sr = mixedAudio.sampleRate;
      const ch0 = mixedAudio.getChannelData(0);
      const ch1 = mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : ch0;
      const chunkFrames = 1024;
      for (let offset = 0; offset < mixedAudio.length; offset += chunkFrames) {
        if (signal?.aborted) throw new Error('Exportação cancelada.');
        if (encoderError) throw encoderError;
        const count = Math.min(chunkFrames, mixedAudio.length - offset);
        const planar = new Float32Array(count * 2);
        planar.set(ch0.subarray(offset, offset + count), 0);
        planar.set(ch1.subarray(offset, offset + count), count);
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: sr,
          numberOfFrames: count,
          numberOfChannels: 2,
          timestamp: Math.round((offset / sr) * 1_000_000),
          data: planar,
        });
        try {
          audioEncoder.encode(audioData);
        } finally {
          audioData.close();
        }
      }
      await audioEncoder.flush();
    }

    onProgress?.(98, 'Finalizando contêiner MP4...');
    await encoder.flush();
    muxer.finalize();

    if (usedOpfs && opfsWritable && opfsFileHandle) {
      await opfsWritable.close();
      const file = await opfsFileHandle.getFile();
      const bytes = await file.arrayBuffer();
      await opfsRoot?.removeEntry(opfsFileName).catch(() => {});
      return {
        blob: new Blob([bytes], { type: 'video/mp4' }),
        mimeType: 'video/mp4',
        usedOpfs: true,
      };
    }

    const buf = arrayTarget?.buffer;
    if (!buf) throw new Error('Buffer MP4 vazio após finalização.');
    return {
      blob: new Blob([buf], { type: 'video/mp4' }),
      mimeType: 'video/mp4',
      usedOpfs: false,
    };
  } finally {
    resourceTracker.disposeAll();
    try {
      if (encoder.state !== 'closed') encoder.close();
    } catch {}
    try {
      if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
    } catch {}
    for (const v of loadedVideos.values()) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
    if (opfsWritable) {
      await opfsWritable.close().catch(() => {});
    }
    if (opfsRoot && usedOpfs) {
      await opfsRoot.removeEntry(opfsFileName).catch(() => {});
    }
  }
}

export async function exportVideoWithMediaRecorderWebM(input: {
  timeline: StudioVideoTimelinePayload;
  onProgress?: (percent: number, statusLabel: string) => void;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; mimeType: string }> {
  const { timeline, onProgress, signal } = input;
  if (!timeline.clips.length) {
    throw new Error('Adicione pelo menos um clipe antes de exportar.');
  }
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder indisponível neste navegador.');
  }

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
    ? 'video/webm;codecs=vp9,opus'
    : MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
          ? 'video/webm;codecs=vp8'
          : 'video/webm';

  const canvas = document.createElement('canvas');
  canvas.width = timeline.width;
  canvas.height = timeline.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexto 2D indisponível.');

  const totalDur = computeTimelineTotalDuration(timeline.clips);
  const mixedAudio = await mixTimelineAudioToBuffer(timeline, totalDur, 48000, signal);
  const stream = canvas.captureStream(30);

  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;
  if (mixedAudio && typeof AudioContext !== 'undefined') {
    audioCtx = new AudioContext({ sampleRate: mixedAudio.sampleRate });
    const dest = audioCtx.createMediaStreamDestination();
    audioSource = audioCtx.createBufferSource();
    audioSource.buffer = mixedAudio;
    audioSource.connect(dest);
    for (const track of dest.stream.getAudioTracks()) {
      stream.addTrack(track);
    }
  }

  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 4_000_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const loadedVideos = new Map<string, HTMLVideoElement>();
  try {
    for (const clip of timeline.clips) {
      const src = clip.localObjectUrl || clip.streamUrl;
      if (!src) throw new Error(`Clipe "${clip.label}" sem fonte carregada.`);
      if (!loadedVideos.has(clip.id)) {
        loadedVideos.set(clip.id, await loadExportVideoSource(src));
      }
    }

    const stoppedPromise = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    if (audioCtx && audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }
    recorder.start(250);
    const startMs = performance.now();
    audioSource?.start(0);

    const stepSec = 1 / 30;
    for (let t = 0; t <= totalDur; t += stepSec) {
      if (signal?.aborted) {
        recorder.stop();
        throw new Error('Exportação cancelada.');
      }
      const resolved = resolveActiveClipAtTime(timeline.clips, t);
      if (resolved) {
        const videoEl = loadedVideos.get(resolved.clip.id);
        if (videoEl) {
          await seekVideoElement(videoEl, resolved.localClipTimeSec);
          const subCue = resolveSubtitleAtTime(timeline.subtitles, t);
          drawClipFrameToCanvas(
            ctx,
            videoEl,
            timeline.width,
            timeline.height,
            resolved.clip.filters,
            subCue?.text
          );
        }
      }
      onProgress?.(
        Math.min(97, Math.round((t / Math.max(0.1, totalDur)) * 96)),
        'Gravando WebM...'
      );
      const waitMs = audioSource ? Math.max(5, startMs + t * 1000 - performance.now()) : 10;
      await new Promise((r) => setTimeout(r, waitMs));
    }

    try {
      audioSource?.stop();
    } catch {}
    recorder.stop();
    await stoppedPromise;
    return {
      blob: new Blob(chunks, { type: mimeType }),
      mimeType,
    };
  } finally {
    try {
      audioSource?.disconnect();
    } catch {}
    if (audioCtx) {
      await audioCtx.close().catch(() => {});
    }
    for (const v of loadedVideos.values()) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
  }
}

export async function saveOrShareExportedVideoBlob(
  blob: Blob,
  fileName: string,
  platformSaveOrShare?: (
    blob: Blob,
    fileName: string,
    mimeType: string
  ) => Promise<{ ok: boolean; shared?: boolean; sharedOnAndroid?: boolean; error?: string }>
): Promise<{ ok: boolean; sharedOnAndroid?: boolean; error?: string }> {
  const cleanName = fileName.replace(/[^a-zA-Z0-9._-]/g, '-');

  if (platformSaveOrShare) {
    const res = await platformSaveOrShare(blob, cleanName, blob.type || 'video/mp4');
    return {
      ok: res.ok,
      sharedOnAndroid: Boolean(res.sharedOnAndroid || res.shared),
      error: res.error,
    };
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = cleanName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { ok: true, sharedOnAndroid: false };
}
