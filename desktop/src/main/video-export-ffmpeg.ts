// Este programa é um software livre (Licença AGPLv3)
import { execFile, execFileSync, spawn } from 'node:child_process';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AuthorizedPathsRegistry, isSafeExternalUrl } from './security';

export interface FfmpegAvailabilityInfo {
  available: boolean;
  ffmpegPath?: string;
  version?: string;
}

export interface FfmpegChromaKeyInput {
  enabled: boolean;
  keyColorHex: string;
  threshold: number;
  smoothness: number;
  spillSuppression: number;
}

export interface FfmpegExportClipInput {
  id?: string;
  label: string;
  localFilePath?: string;
  streamUrl?: string;
  trimInSec: number;
  trimOutSec: number;
  volume?: number;
  speed?: number;
  filterPreset?: 'none' | 'vivid' | 'warm' | 'cool' | 'documentary' | 'noir';
  brightness?: number;
  contrast?: number;
  saturation?: number;
  chromaKey?: FfmpegChromaKeyInput;
}

export interface FfmpegExportOverlayInput {
  id: string;
  kind: 'image' | 'slide' | 'video' | 'math';
  localFilePath?: string;
  streamUrl?: string;
  startSec: number;
  durationSec: number;
  trimInSec?: number;
  trimOutSec?: number;
  x: number;
  y: number;
  scale: number;
  rotation?: number;
  opacity: number;
  chromaKey?: FfmpegChromaKeyInput;
}

export interface FfmpegExportTextOverlayInput {
  id: string;
  kind: 'text' | 'lower_third' | 'math' | 'capcut_caption';
  text: string;
  subtitle?: string;
  startSec: number;
  durationSec: number;
  x: number;
  y: number;
  fontSize?: number;
  color?: string;
  bgColor?: string;
}

export interface FfmpegExportTransitionInput {
  id: string;
  betweenClipIds: [string, string];
  kind: 'crossfade' | 'dip_black' | 'slide' | 'zoom';
  durationSec: number;
}

export interface FfmpegExportAudioInput {
  label: string;
  role?: 'voice' | 'music' | 'sfx';
  localFilePath?: string;
  streamUrl?: string;
  startSec?: number;
  trimInSec: number;
  trimOutSec: number;
  volume?: number;
}

export interface FfmpegExportSubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface FfmpegNleExportInput {
  suggestedFilename?: string;
  width: number;
  height: number;
  fps?: 30 | 60;
  bgBlurFill?: boolean;
  autoDucking?: {
    enabled: boolean;
    reductionDb: number;
    rampMs: number;
  };
  clips: FfmpegExportClipInput[];
  overlays?: FfmpegExportOverlayInput[];
  textOverlays?: FfmpegExportTextOverlayInput[];
  transitions?: FfmpegExportTransitionInput[];
  audioTracks?: FfmpegExportAudioInput[];
  subtitles?: FfmpegExportSubtitleCue[];
  styledSubtitles?: {
    enabled: boolean;
    highlightColor?: string;
    fontSize?: number;
  };
}

export interface FfmpegExportRequest extends FfmpegNleExportInput {
  outputFilePath: string;
}

export interface FfmpegExportResult {
  ok: boolean;
  filePath?: string;
  durationMs?: number;
  error?: string;
}

function getCandidateFfmpegPaths(): string[] {
  const candidates: string[] = [];
  if (process.env.AURTISTIC_FFMPEG_PATH?.trim()) {
    candidates.push(process.env.AURTISTIC_FFMPEG_PATH.trim());
  }
  candidates.push('ffmpeg');
  if (process.platform === 'linux') {
    candidates.push('/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/snap/bin/ffmpeg');
  } else if (process.platform === 'darwin') {
    candidates.push('/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg');
  } else if (process.platform === 'win32') {
    candidates.push('C:\\ffmpeg\\bin\\ffmpeg.exe');
  }
  return candidates;
}

export function detectFfmpegBinary(): FfmpegAvailabilityInfo {
  for (const candidate of getCandidateFfmpegPaths()) {
    try {
      const out = execFileSync(candidate, ['-version'], {
        encoding: 'utf8',
        timeout: 3000,
        windowsHide: true,
      });
      const firstLine = String(out || '').split('\n')[0]?.trim() || 'ffmpeg';
      return {
        available: true,
        ffmpegPath: candidate,
        version: firstLine,
      };
    } catch {
      // Tenta próximo candidato
    }
  }
  return { available: false };
}

async function resolveMediaSourceToLocalFile(
  source: { localFilePath?: string; streamUrl?: string; label?: string },
  authorizedPaths: AuthorizedPathsRegistry,
  tempDir: string,
  prefix: string
): Promise<string> {
  if (
    (typeof source.localFilePath === 'string' && /^blob:/i.test(source.localFilePath.trim())) ||
    (typeof source.streamUrl === 'string' && /^blob:/i.test(source.streamUrl.trim()))
  ) {
    throw new Error(`URL blob: rejeitada na exportação FFmpeg para "${source.label || prefix}".`);
  }

  if (source.localFilePath) {
    return authorizedPaths.assertAuthorizedPath(source.localFilePath, 'exportação de vídeo');
  }

  if (source.streamUrl) {
    if (!isSafeExternalUrl(source.streamUrl)) {
      throw new Error(`URL de mídia bloqueada por segurança para "${source.label || prefix}".`);
    }
    const res = await fetch(source.streamUrl, {
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok || !res.body) {
      throw new Error(`Falha ao baixar mídia "${source.label || prefix}" (HTTP ${res.status}).`);
    }
    const dest = path.join(tempDir, `${prefix}.media`);
    const ws = fsSync.createWriteStream(dest);
    await pipeline(Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream), ws);
    return dest;
  }

  throw new Error(`Fonte de mídia ausente para "${source.label || prefix}".`);
}

async function probeHasAudioStream(ffmpegPath: string, filePath: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      ffmpegPath,
      ['-i', filePath],
      { timeout: 6000, windowsHide: true },
      (_err, stdout, stderr) => {
        const text = `${stdout || ''}\n${stderr || ''}`;
        resolve(/Stream #\d+:\d+.*Audio:/i.test(text));
      }
    );
  });
}

function formatSrtTimestamp(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return (
    `${String(hours).padStart(2, '0')}:` +
    `${String(mins).padStart(2, '0')}:` +
    `${String(secs).padStart(2, '0')},` +
    `${String(Math.min(999, ms)).padStart(3, '0')}`
  );
}

function buildSrtContent(cues: FfmpegExportSubtitleCue[]): string {
  return cues
    .map((cue, idx) => {
      const start = formatSrtTimestamp(cue.startSec);
      const end = formatSrtTimestamp(Math.max(cue.startSec + 0.1, cue.endSec));
      const cleanText = String(cue.text || '').replace(/\r/g, '').trim();
      return `${idx + 1}\n${start} --> ${end}\n${cleanText}\n`;
    })
    .join('\n');
}

// <<FFMPEG_GRAPH_BEGIN>>
// Bloco espelhado byte-a-byte em desktop/src/main/video-export-ffmpeg.ts (paridade garantida por teste).

export interface FfmpegGraphInputSpec {
  ref: 'clips' | 'overlays' | 'audioTracks';
  refIndex: number;
  index: number;
  preArgs: string[];
}

export interface FfmpegFilterGraphOptions {
  hasAudio?: (ref: 'clips' | 'overlays' | 'audioTracks', refIndex: number) => boolean;
  subtitlesPath?: string;
}

export interface FfmpegFilterGraphResult {
  filterComplex: string;
  inputs: FfmpegGraphInputSpec[];
  videoLabel: string;
  audioLabel: string | null;
  totalDurationSec: number;
}

const XFADE_BY_KIND: Record<string, string> = {
  crossfade: 'fade',
  dip_black: 'fadeblack',
  slide: 'slideleft',
  zoom: 'zoomin',
};

function gClamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function gNum(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function gHex(hex: string | undefined, fallback = '00ff00'): string {
  const raw = String(hex || '').trim().replace(/^#/, '').replace(/^0x/i, '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  return /^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(full) ? full.slice(0, 6).toLowerCase() : fallback;
}

function gColor(color: string | undefined, fallback: string): string {
  const c = String(color || '').trim();
  if (!c) return fallback;
  const rgba = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i);
  if (rgba) {
    const hex = [rgba[1], rgba[2], rgba[3]]
      .map((n) => gClamp(Number(n), 0, 255).toString(16).padStart(2, '0'))
      .join('');
    const alpha = rgba[4] !== undefined ? gClamp(Number(rgba[4]), 0, 1) : 1;
    return `0x${hex}@${alpha.toFixed(2)}`;
  }
  if (/^#?[0-9a-fA-F]{3}$/.test(c) || /^#?[0-9a-fA-F]{6}$/.test(c)) return `0x${gHex(c)}@1.00`;
  if (/^#?[0-9a-fA-F]{8}$/.test(c)) {
    const raw = c.replace(/^#/, '');
    return `0x${raw.slice(0, 6).toLowerCase()}@${(parseInt(raw.slice(6, 8), 16) / 255).toFixed(2)}`;
  }
  return /^[a-zA-Z]+$/.test(c) ? c.toLowerCase() : fallback;
}

export function escapeDrawtextValue(text: string): string {
  // Usado entre aspas simples (filtergraph) com expansion=none: só `\`, `:` e `'` precisam de tratamento.
  return String(text || '')
    .replace(/\r?\n/g, ' ')
    .replace(/'/g, '\u2019')
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:');
}

function gAtempoChain(speed: number): string[] {
  const chain: string[] = [];
  let remaining = speed;
  while (remaining > 2) {
    chain.push('atempo=2.0');
    remaining /= 2;
  }
  while (remaining < 0.5) {
    chain.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1) > 0.0001) chain.push(`atempo=${remaining.toFixed(4)}`);
  return chain;
}

function gChromaFilters(cfg: { keyColorHex: string; threshold: number; smoothness: number; spillSuppression: number }): string[] {
  const hex = gHex(cfg.keyColorHex);
  const sim = gClamp(gNum(cfg.threshold, 0.4), 0.01, 1) * 0.5;
  const blend = gClamp(gNum(cfg.smoothness, 0.1), 0, 1) * 0.5;
  const filters = [`chromakey=0x${hex}:${sim.toFixed(3)}:${blend.toFixed(3)}`];
  const spill = gClamp(gNum(cfg.spillSuppression, 0), 0, 1);
  if (spill > 0) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const type = b > g && b >= r ? 'blue' : 'green';
    filters.push(`despill=type=${type}:mix=${(0.3 + spill * 0.5).toFixed(2)}`);
  }
  filters.push('format=yuva420p');
  return filters;
}

function gMixLabels(labels: string[], out: string): string {
  if (labels.length === 1) return `${labels[0]}anull${out}`;
  return `${labels.join('')}amix=inputs=${labels.length}:duration=longest:dropout_transition=2${out}`;
}

function gDuckingExpr(
  segments: Array<{ startSec: number; endSec: number }>,
  reductionDb: number,
  rampMs: number
): string {
  const target = Math.pow(10, -Math.abs(reductionDb) / 20);
  const r = Math.max(0.001, rampMs / 1000).toFixed(3);
  const terms = segments.map(
    (s) => `clip(min((t-${s.startSec.toFixed(3)})/${r},(${(s.endSec + Number(r)).toFixed(3)}-t)/${r}),0,1)`
  );
  let combined = terms[0];
  for (let i = 1; i < terms.length; i++) combined = `max(${combined},${terms[i]})`;
  return `1-${(1 - target).toFixed(5)}*${combined}`;
}

function gSubtitleStyle(styled: FfmpegNleExportInput['styledSubtitles']): string {
  const fontSize = Math.round(gClamp(gNum(styled?.fontSize, 22), 8, 120));
  const base = `FontSize=${fontSize},Bold=1,Outline=2,Shadow=0,Alignment=2,MarginV=60`;
  if (!styled?.enabled) return base;
  const hex = gHex(styled.highlightColor, 'ffd400');
  const bgr = `${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}`.toUpperCase();
  return `${base},PrimaryColour=&H00${bgr}&,OutlineColour=&H00000000&`;
}

export function buildFfmpegFilterGraph(
  input: FfmpegNleExportInput,
  opts: FfmpegFilterGraphOptions = {}
): FfmpegFilterGraphResult {
  if (!Array.isArray(input.clips) || input.clips.length === 0) {
    throw new Error('Nenhum clipe informado para exportação.');
  }
  const hasAudio = opts.hasAudio ?? (() => true);
  const rawW = Math.max(240, Math.min(3840, Math.floor(gNum(input.width, 1080))));
  const rawH = Math.max(240, Math.min(3840, Math.floor(gNum(input.height, 1920))));
  const W = rawW % 2 === 0 ? rawW : rawW - 1;
  const H = rawH % 2 === 0 ? rawH : rawH - 1;
  const fps = input.fps === 60 ? 60 : 30;
  const chains: string[] = [];
  const inputs: FfmpegGraphInputSpec[] = [];
  const clips = input.clips;
  const n = clips.length;

  // ---- Posicionamento (xfade sobrepõe; concat quando não há transição) ----
  const durations: number[] = [];
  const trims: Array<{ trimIn: number; trimOut: number; speed: number }> = [];
  for (const clip of clips) {
    const trimIn = Math.max(0, gNum(clip.trimInSec, 0));
    const trimOut = Math.max(trimIn + 0.1, gNum(clip.trimOutSec, trimIn + 1));
    const speed = gClamp(gNum(clip.speed, 1), 0.25, 4);
    trims.push({ trimIn, trimOut, speed });
    durations.push((trimOut - trimIn) / speed);
  }
  const starts: number[] = [];

  for (let i = 0; i < n; i++) {
    const clip = clips[i];
    const { trimIn, trimOut, speed } = trims[i];
    inputs.push({
      ref: 'clips',
      refIndex: i,
      index: i,
      preArgs: ['-ss', trimIn.toFixed(3), '-to', trimOut.toFixed(3)],
    });

    const tail: string[] = [`fps=${fps}`, `setpts=(PTS-STARTPTS)/${speed.toFixed(3)}`];
    switch (clip.filterPreset) {
      case 'vivid':
        tail.push('eq=saturation=1.25:contrast=1.08');
        break;
      case 'warm':
        tail.push('colorchannelmixer=.95:.22:.04:0:.10:.84:.06:0:.04:.10:.70:0', 'eq=saturation=1.15');
        break;
      case 'cool':
        tail.push('hue=h=10:s=0.92', 'eq=contrast=1.06');
        break;
      case 'documentary':
        tail.push('eq=contrast=1.12:saturation=0.90:brightness=-0.02');
        break;
      case 'noir':
        tail.push('hue=s=0', 'eq=contrast=1.25');
        break;
      default:
        break;
    }
    const brightness = ((gNum(clip.brightness, 100) - 100) / 100).toFixed(2);
    const contrast = (gNum(clip.contrast, 100) / 100).toFixed(2);
    const saturation = (gNum(clip.saturation, 100) / 100).toFixed(2);
    if (brightness !== '0.00' || contrast !== '1.00' || saturation !== '1.00') {
      tail.push(`eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}`);
    }
    const chromaEnabled = Boolean(clip.chromaKey?.enabled);
    const finalLabel = `[v${i}]`;
    const rawLabel = chromaEnabled ? `[vr${i}]` : finalLabel;
    const endFilters = chromaEnabled ? [] : ['format=yuv420p', 'setsar=1'];

    if (input.bgBlurFill) {
      chains.push(`[${i}:v]split=2[bgs${i}][fgs${i}]`);
      chains.push(
        `[bgs${i}]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=24:3[bgb${i}]`
      );
      chains.push(`[fgs${i}]scale=${W}:${H}:force_original_aspect_ratio=decrease[fgf${i}]`);
      chains.push(
        `[bgb${i}][fgf${i}]overlay=(main_w-overlay_w)/2:(main_h-overlay_h)/2,${[...tail, ...endFilters].join(',')}${rawLabel}`
      );
    } else {
      const head = [
        `scale=${W}:${H}:force_original_aspect_ratio=decrease`,
        `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black`,
      ];
      chains.push(`[${i}:v]${[...head, ...tail, ...endFilters].join(',')}${rawLabel}`);
    }

    if (chromaEnabled && clip.chromaKey) {
      chains.push(`${rawLabel}${gChromaFilters(clip.chromaKey).join(',')}[vk${i}]`);
      chains.push(`color=c=black:s=${W}x${H}:r=${fps}:d=${(durations[i] + 0.5).toFixed(3)}[kb${i}]`);
      chains.push(`[kb${i}][vk${i}]overlay=shortest=1,format=yuv420p,setsar=1${finalLabel}`);
    }
  }

  // ---- Sequenciamento de vídeo com transições ----
  let cur = '[v0]';
  let curEnd = durations[0];
  starts.push(0);
  for (let i = 1; i < n; i++) {
    const prevId = clips[i - 1].id;
    const thisId = clips[i].id;
    const tr =
      prevId && thisId
        ? (input.transitions || []).find((t) => t.betweenClipIds[0] === prevId && t.betweenClipIds[1] === thisId)
        : undefined;
    const out = `[x${i}]`;
    if (tr) {
      const d = Number(
        gClamp(gNum(tr.durationSec, 0.5), 0.1, Math.max(0.1, 0.9 * Math.min(durations[i - 1], durations[i]))).toFixed(3)
      );
      const offset = Math.max(0, curEnd - d);
      chains.push(
        `${cur}[v${i}]xfade=transition=${XFADE_BY_KIND[tr.kind] || 'fade'}:duration=${d.toFixed(3)}:offset=${offset.toFixed(3)}${out}`
      );
      starts.push(offset);
      curEnd = offset + durations[i];
    } else {
      chains.push(`${cur}[v${i}]concat=n=2:v=1:a=0${out}`);
      starts.push(curEnd);
      curEnd += durations[i];
    }
    cur = out;
  }
  const totalDurationSec = Math.max(0.1, Number(curEnd.toFixed(3)));
  chains.push(`${cur}null[vbase]`);
  let videoLabel = '[vbase]';

  // ---- Overlays V2 ----
  const overlays = input.overlays || [];
  for (let j = 0; j < overlays.length; j++) {
    const ov = overlays[j];
    const idx = n + j;
    const startSec = Math.max(0, gNum(ov.startSec, 0));
    const durSec = Math.max(0.1, gNum(ov.durationSec, 3));
    const endSec = startSec + durSec;
    const isVideo = ov.kind === 'video';
    if (isVideo) {
      const tIn = Math.max(0, gNum(ov.trimInSec, 0));
      const tOut = Math.max(tIn + 0.1, gNum(ov.trimOutSec, tIn + durSec));
      inputs.push({
        ref: 'overlays',
        refIndex: j,
        index: idx,
        preArgs: ['-ss', tIn.toFixed(3), '-to', tOut.toFixed(3)],
      });
    } else {
      inputs.push({
        ref: 'overlays',
        refIndex: j,
        index: idx,
        preArgs: ['-loop', '1', '-framerate', String(fps), '-t', durSec.toFixed(3)],
      });
    }
    const scaleFactor = gClamp(gNum(ov.scale, 1), 0.1, 4);
    const ow = Math.max(2, Math.floor((W * scaleFactor) / 2) * 2);
    const oh = Math.max(2, Math.floor((H * scaleFactor) / 2) * 2);
    const f: string[] = [
      'format=rgba',
      `fps=${fps}`,
      `setpts=PTS-STARTPTS+${startSec.toFixed(3)}/TB`,
      `scale=${ow}:${oh}:force_original_aspect_ratio=decrease`,
    ];
    if (ov.chromaKey?.enabled) f.push(...gChromaFilters(ov.chromaKey));
    const rot = gNum(ov.rotation, 0);
    if (Math.abs(rot) > 0.01) {
      const rad = ((rot * Math.PI) / 180).toFixed(5);
      f.push(`rotate=a=${rad}:c=none:ow=rotw(${rad}):oh=roth(${rad})`);
    }
    const opacity = gClamp(gNum(ov.opacity, 1), 0, 1);
    if (opacity < 0.999) f.push(`colorchannelmixer=aa=${opacity.toFixed(3)}`);
    chains.push(`[${idx}:v]${f.join(',')}[ov${j}]`);
    const px = gNum(ov.x, 0.5);
    const py = gNum(ov.y, 0.5);
    chains.push(
      `${videoLabel}[ov${j}]overlay=x=${(W * px).toFixed(1)}-overlay_w/2:y=${(H * py).toFixed(1)}-overlay_h/2:enable='between(t,${startSec.toFixed(3)},${endSec.toFixed(3)})':eof_action=pass:format=auto[o${j}]`
    );
    videoLabel = `[o${j}]`;
  }

  // ---- Textos T1 (drawtext) ----
  const textOverlays = (input.textOverlays || []).filter((t) => String(t.text || '').trim().length > 0);
  if (textOverlays.length > 0) {
    const refScale = Math.max(W, H) / 1280;
    const draws: string[] = [];
    for (const t of textOverlays) {
      const startSec = Math.max(0, gNum(t.startSec, 0));
      const endSec = startSec + Math.max(0.1, gNum(t.durationSec, 3));
      const fontSize = Math.max(8, Math.round(gClamp(gNum(t.fontSize, 48), 8, 400) * refScale));
      const color = gColor(t.color, 'white');
      const enable = `enable='between(t,${startSec.toFixed(3)},${endSec.toFixed(3)})'`;
      const box = t.bgColor
        ? `:box=1:boxcolor=${gColor(t.bgColor, 'black@0.5')}:boxborderw=${Math.round(fontSize * 0.3)}`
        : t.kind === 'lower_third'
          ? `:box=1:boxcolor=black@0.55:boxborderw=${Math.round(fontSize * 0.3)}`
          : '';
      draws.push(
        `drawtext=text='${escapeDrawtextValue(t.text)}':expansion=none:fontsize=${fontSize}:fontcolor=${color}:x=${(W * gNum(t.x, 0.5)).toFixed(1)}-text_w/2:y=${(H * gNum(t.y, 0.8)).toFixed(1)}-text_h/2${box}:${enable}`
      );
      if (t.subtitle && t.subtitle.trim()) {
        const subSize = Math.max(8, Math.round(fontSize * 0.6));
        draws.push(
          `drawtext=text='${escapeDrawtextValue(t.subtitle)}':expansion=none:fontsize=${subSize}:fontcolor=${color}:x=${(W * gNum(t.x, 0.5)).toFixed(1)}-text_w/2:y=${(H * gNum(t.y, 0.8)).toFixed(1)}+${Math.round(fontSize * 0.9)}:${enable}`
        );
      }
    }
    chains.push(`${videoLabel}${draws.join(',')}[vtxt]`);
    videoLabel = '[vtxt]';
  }

  // ---- Legendas ----
  const validSubs = (input.subtitles || []).filter((s) => String(s.text || '').trim().length > 0);
  if (validSubs.length > 0) {
    const escaped = String(opts.subtitlesPath || 'subtitles.srt')
      .replace(/\\/g, '/')
      .replace(/:/g, '\\:')
      .replace(/'/g, "\\'");
    chains.push(`${videoLabel}subtitles='${escaped}':force_style='${gSubtitleStyle(input.styledSubtitles)}'[vsub]`);
    videoLabel = '[vsub]';
  }

  // ---- Áudio: clipes + voz (A1) + música/sfx (A2) com auto-ducking ----
  const clipAudio: string[] = [];
  for (let i = 0; i < n; i++) {
    const vol = gClamp(gNum(clips[i].volume, 1), 0, 2);
    if (vol <= 0 || !hasAudio('clips', i)) continue;
    const delayMs = Math.max(0, Math.round(starts[i] * 1000));
    const label = `[ca${i}]`;
    const tempo = gAtempoChain(trims[i].speed);
    chains.push(
      `[${i}:a]asetpts=PTS-STARTPTS${tempo.length ? `,${tempo.join(',')}` : ''},volume=${vol.toFixed(2)},adelay=${delayMs}|${delayMs}${label}`
    );
    clipAudio.push(label);
  }

  const voiceAudio: string[] = [];
  const bgmAudio: string[] = [];
  const voiceSegments: Array<{ startSec: number; endSec: number }> = [];
  const musicTracks = input.audioTracks || [];
  const audioBase = n + overlays.length;
  for (let k = 0; k < musicTracks.length; k++) {
    const tr = musicTracks[k];
    const tIn = Math.max(0, gNum(tr.trimInSec, 0));
    const tOut = Math.max(tIn + 0.1, gNum(tr.trimOutSec, tIn + 1));
    const idx = audioBase + k;
    inputs.push({
      ref: 'audioTracks',
      refIndex: k,
      index: idx,
      preArgs: ['-ss', tIn.toFixed(3), '-to', tOut.toFixed(3)],
    });
    if (!hasAudio('audioTracks', k)) continue;
    const startSec = Math.max(0, gNum(tr.startSec, 0));
    const delayMs = Math.round(startSec * 1000);
    const vol = gClamp(gNum(tr.volume, 0.35), 0, 2);
    const isVoice = tr.role === 'voice';
    const label = isVoice ? `[va${k}]` : `[ma${k}]`;
    chains.push(
      `[${idx}:a]asetpts=PTS-STARTPTS,volume=${vol.toFixed(2)},adelay=${delayMs}|${delayMs}${label}`
    );
    if (isVoice) {
      voiceAudio.push(label);
      voiceSegments.push({ startSec, endSec: startSec + (tOut - tIn) });
    } else {
      bgmAudio.push(label);
    }
  }

  const finalLabels: string[] = [...clipAudio];
  if (voiceAudio.length > 0) {
    chains.push(gMixLabels(voiceAudio, '[voicemix]'));
    finalLabels.push('[voicemix]');
  }
  if (bgmAudio.length > 0) {
    chains.push(gMixLabels(bgmAudio, '[bgmmix]'));
    const duck = input.autoDucking;
    if (duck?.enabled && voiceSegments.length > 0) {
      const reduction = gNum(duck.reductionDb, -10);
      const ramp = gClamp(gNum(duck.rampMs, 150), 20, 2000);
      if (voiceSegments.length <= 40) {
        chains.push(
          `[bgmmix]volume='${gDuckingExpr(voiceSegments, reduction, ramp)}':eval=frame[bgmduck]`
        );
      } else {
        // Muitos segmentos de voz: usa sidechain dinâmico em vez de expressão por segmento.
        chains.push(gMixLabels(voiceAudio, '[voicesc]'));
        chains.push(
          `[bgmmix][voicesc]sidechaincompress=threshold=0.03:ratio=8:attack=${ramp.toFixed(0)}:release=${ramp.toFixed(0)}:makeup=1[bgmduck]`
        );
      }
      finalLabels.push('[bgmduck]');
    } else {
      finalLabels.push('[bgmmix]');
    }
  }

  let audioLabel: string | null = null;
  if (finalLabels.length > 0) {
    const mixed = finalLabels.length === 1 ? `${finalLabels[0]}anull[amixed]` : gMixLabels(finalLabels, '[amixed]');
    chains.push(mixed);
    chains.push(`[amixed]atrim=0:${totalDurationSec.toFixed(3)},asetpts=PTS-STARTPTS[aout]`);
    audioLabel = '[aout]';
  }

  return {
    filterComplex: chains.join(';'),
    inputs,
    videoLabel,
    audioLabel,
    totalDurationSec,
  };
}
// <<FFMPEG_GRAPH_END>>

export async function exportVideoWithFfmpeg(
  req: FfmpegExportRequest,
  authorizedPaths: AuthorizedPathsRegistry
): Promise<FfmpegExportResult> {
  const startedAt = Date.now();
  const ffmpegInfo = detectFfmpegBinary();
  if (!ffmpegInfo.available || !ffmpegInfo.ffmpegPath) {
    return {
      ok: false,
      error:
        'FFmpeg não encontrado no sistema. Instale o ffmpeg ou defina AURTISTIC_FFMPEG_PATH (ou exporte em WebCodecs MP4/WebM).',
    };
  }

  if (!Array.isArray(req.clips) || req.clips.length === 0) {
    return { ok: false, error: 'Nenhum clipe informado para exportação.' };
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aurtistic-ffmpeg-'));
  try {
    const ffmpegBin = ffmpegInfo.ffmpegPath;

    const clipFiles: string[] = [];
    const clipHasAudio: boolean[] = [];
    for (let i = 0; i < req.clips.length; i++) {
      const localPath = await resolveMediaSourceToLocalFile(
        req.clips[i],
        authorizedPaths,
        tempDir,
        `clip_${i}`
      );
      clipFiles.push(localPath);
      clipHasAudio.push(await probeHasAudioStream(ffmpegBin, localPath));
    }

    const overlayFiles: string[] = [];
    const overlays = Array.isArray(req.overlays) ? req.overlays : [];
    for (let j = 0; j < overlays.length; j++) {
      const ov = overlays[j];
      const localPath = await resolveMediaSourceToLocalFile(
        { localFilePath: ov.localFilePath, streamUrl: ov.streamUrl, label: ov.id || `overlay_${j}` },
        authorizedPaths,
        tempDir,
        `overlay_${j}`
      );
      overlayFiles.push(localPath);
    }

    const audioFiles: string[] = [];
    const audioHasStream: boolean[] = [];
    const audioTracks = Array.isArray(req.audioTracks) ? req.audioTracks : [];
    for (let k = 0; k < audioTracks.length; k++) {
      const localPath = await resolveMediaSourceToLocalFile(
        audioTracks[k],
        authorizedPaths,
        tempDir,
        `audio_${k}`
      );
      audioFiles.push(localPath);
      audioHasStream.push(await probeHasAudioStream(ffmpegBin, localPath));
    }

    let srtPath: string | undefined;
    const validSubs = (req.subtitles || []).filter((s) => String(s.text || '').trim().length > 0);
    if (validSubs.length > 0) {
      srtPath = path.join(tempDir, 'subtitles.srt');
      await fs.writeFile(srtPath, buildSrtContent(validSubs), 'utf8');
    }

    const graph = buildFfmpegFilterGraph(req, {
      subtitlesPath: srtPath,
      hasAudio: (ref, refIndex) => {
        if (ref === 'clips') return Boolean(clipHasAudio[refIndex]);
        if (ref === 'audioTracks') return Boolean(audioHasStream[refIndex]);
        return false;
      },
    });

    const args: string[] = ['-y'];
    for (const spec of graph.inputs) {
      const filePath =
        spec.ref === 'clips'
          ? clipFiles[spec.refIndex]
          : spec.ref === 'overlays'
            ? overlayFiles[spec.refIndex]
            : audioFiles[spec.refIndex];
      args.push(...spec.preArgs, '-i', filePath);
    }

    args.push('-filter_complex', graph.filterComplex);
    args.push('-map', graph.videoLabel);
    if (graph.audioLabel) {
      args.push('-map', graph.audioLabel, '-c:a', 'aac', '-b:a', '192k');
    } else {
      args.push('-an');
    }

    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-t',
      graph.totalDurationSec.toFixed(3),
      req.outputFilePath
    );

    await new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpegBin, args, { windowsHide: true });
      let stderrTail = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderrTail = `${stderrTail}${chunk.toString('utf8')}`.slice(-2500);
      });
      child.on('error', (err) => reject(err));
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg encerrou com código ${code}: ${stderrTail.slice(-300)}`));
      });
    });

    return {
      ok: true,
      filePath: req.outputFilePath,
      durationMs: Date.now() - startedAt,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao exportar vídeo via FFmpeg.',
    };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
