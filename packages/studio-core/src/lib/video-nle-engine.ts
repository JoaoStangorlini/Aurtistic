// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: packages/studio-core/src/lib/video-nle-engine.ts
// Motor NLE do Studio de Vídeo (V4): keyframes, animações, auto-ducking, transições,
// chroma key (WebGL + fallback CPU 2D), blur-fill e geração pura do filtergraph FFmpeg.
// Zero dependências de DOM no nível de módulo (testável em Node).

import type {
  EvaluatedTransformState,
  FfmpegNleExportInput,
  StudioVideoNleTimelinePayload,
  VideoAnimationPreset,
  VideoAudioTrackNleItem,
  VideoAudioTrackRole,
  VideoAutoDuckingConfig,
  VideoCapCutWordTiming,
  VideoChromaKeyConfig,
  VideoEasing,
  VideoFreezeFrameItem,
  VideoKeyframe,
  VideoNleEngineApi,
  VideoNleTrackKey,
  VideoNleTrackState,
  VideoOverlayClipItem,
  VideoTextOverlayItem,
  VideoTimelineMarker,
  VideoTransitionItem,
  VideoTransitionKind,
} from '../types/studio-suite-contracts';
import {
  assertNoBlobUrlsForFfmpeg,
  parseVideoTimelinePayload,
  type VideoClipItem,
  type VideoSubtitleCue,
} from './video-editor-engine';

// ============================================================================
// Utilitários numéricos
// ============================================================================

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function applyEasing(t: number, easing: VideoEasing | undefined): number {
  const p = clamp(t, 0, 1);
  if (easing === 'ease-in-out') return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
  return p;
}

// ============================================================================
// Keyframes
// ============================================================================

type KeyframeProp = 'x' | 'y' | 'scale' | 'opacity' | 'rotation';
const KEYFRAME_PROPS: KeyframeProp[] = ['x', 'y', 'scale', 'opacity', 'rotation'];

export function evaluateKeyframesAtTime(
  base: EvaluatedTransformState,
  keyframes: VideoKeyframe[] | undefined,
  localTimeSec: number
): EvaluatedTransformState {
  const out: EvaluatedTransformState = { ...base };
  if (!keyframes || keyframes.length === 0) return out;
  const t = finiteOr(localTimeSec, 0);
  for (const prop of KEYFRAME_PROPS) {
    const frames = keyframes
      .filter((k) => typeof k[prop] === 'number' && Number.isFinite(k[prop] as number))
      .sort((a, b) => a.timeSec - b.timeSec);
    if (frames.length === 0) continue;
    const first = frames[0];
    const last = frames[frames.length - 1];
    if (t <= first.timeSec) {
      out[prop] = first[prop] as number;
      continue;
    }
    if (t >= last.timeSec) {
      out[prop] = last[prop] as number;
      continue;
    }
    for (let i = 0; i < frames.length - 1; i++) {
      const a = frames[i];
      const b = frames[i + 1];
      if (t >= a.timeSec && t <= b.timeSec) {
        const span = Math.max(1e-6, b.timeSec - a.timeSec);
        const p = applyEasing((t - a.timeSec) / span, a.easing);
        const av = a[prop] as number;
        const bv = b[prop] as number;
        out[prop] = av + (bv - av) * p;
        break;
      }
    }
  }
  return out;
}

// ============================================================================
// Animações (in/out)
// ============================================================================

const ANIMATION_MAX_SEC = 0.5;

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const p = clamp(t, 0, 1);
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
}

export function evaluateAnimationTransform(
  state: EvaluatedTransformState,
  animationIn: VideoAnimationPreset | undefined,
  animationOut: VideoAnimationPreset | undefined,
  localTimeSec: number,
  durationSec: number
): EvaluatedTransformState & { textRevealRatio: number } {
  const out = { ...state, textRevealRatio: 1 };
  const dur = Math.max(0.001, finiteOr(durationSec, 0.001));
  const t = clamp(finiteOr(localTimeSec, 0), 0, dur);
  const edgeSec = Math.min(ANIMATION_MAX_SEC, dur * 0.25);

  const applyEdge = (preset: VideoAnimationPreset | undefined, progress: number, side: 'in' | 'out') => {
    if (!preset || preset === 'none' || preset === 'ken_burns') return;
    const e = applyEasing(progress, 'ease-in-out');
    const dir = side === 'in' ? -1 : 1;
    switch (preset) {
      case 'fade':
        out.opacity *= e;
        break;
      case 'slide':
        out.x += dir * (1 - e) * 0.15;
        out.opacity *= e;
        break;
      case 'zoom':
        out.scale *= 0.6 + 0.4 * e;
        out.opacity *= e;
        break;
      case 'pop':
        out.scale *= Math.max(0, easeOutBack(progress));
        out.opacity *= clamp(progress * 2, 0, 1);
        break;
      case 'typewriter':
        out.textRevealRatio = Math.min(out.textRevealRatio, clamp(progress, 0, 1));
        break;
      default:
        break;
    }
  };

  if (animationIn && animationIn !== 'none' && animationIn !== 'ken_burns' && edgeSec > 0 && t < edgeSec) {
    applyEdge(animationIn, t / edgeSec, 'in');
  }
  if (animationOut && animationOut !== 'none' && animationOut !== 'ken_burns' && edgeSec > 0 && t > dur - edgeSec) {
    applyEdge(animationOut, (dur - t) / edgeSec, 'out');
  }
  if (animationIn === 'ken_burns' || animationOut === 'ken_burns') {
    const p = t / dur;
    out.scale *= 1 + 0.12 * p;
    out.x -= 0.02 * p;
    out.y -= 0.01 * p;
  }
  return out;
}

// ============================================================================
// Auto-ducking (A1 voice -> A2 música/sfx)
// ============================================================================

export const DEFAULT_AUTO_DUCKING: VideoAutoDuckingConfig = {
  enabled: true,
  reductionDb: -10,
  rampMs: 150,
};

export interface VoiceSegment {
  startSec: number;
  endSec: number;
}

export function collectVoiceSegments(audioTracks: VideoAudioTrackNleItem[]): VoiceSegment[] {
  const segments: VoiceSegment[] = [];
  for (const track of audioTracks) {
    if (track.role !== 'voice') continue;
    const start = Math.max(0, finiteOr(track.startSec, 0));
    const span = Math.max(0, finiteOr(track.trimOutSec, 0) - finiteOr(track.trimInSec, 0));
    if (span <= 0) continue;
    segments.push({ startSec: start, endSec: start + span });
  }
  return segments;
}

export function resolveDuckingTargetGain(config?: VideoAutoDuckingConfig): number {
  const db = -Math.abs(finiteOr(config?.reductionDb, DEFAULT_AUTO_DUCKING.reductionDb));
  return Math.pow(10, db / 20);
}

/** Intensidade 0..1: rampa linear (attack no início da voz; release após o fim). */
function duckingIntensity(timeSec: number, seg: VoiceSegment, rampSec: number): number {
  const attack = (timeSec - seg.startSec) / rampSec;
  const release = (seg.endSec + rampSec - timeSec) / rampSec;
  return clamp(Math.min(attack, release), 0, 1);
}

export function computeAutoDuckingGain(
  timeSec: number,
  audioTracks: VideoAudioTrackNleItem[],
  config?: VideoAutoDuckingConfig
): number {
  const cfg = config ?? DEFAULT_AUTO_DUCKING;
  if (!cfg.enabled) return 1;
  const rampSec = Math.max(0.001, clamp(finiteOr(cfg.rampMs, 150), 1, 2000) / 1000);
  const target = resolveDuckingTargetGain(cfg);
  let intensity = 0;
  for (const seg of collectVoiceSegments(audioTracks)) {
    intensity = Math.max(intensity, duckingIntensity(timeSec, seg, rampSec));
  }
  return 1 - (1 - target) * intensity;
}

// ============================================================================
// Legendas CapCut (palavra a palavra)
// ============================================================================

export function interpolateCapCutWords(cue: VideoSubtitleCue): VideoCapCutWordTiming[] {
  const words = String(cue.text || '')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (words.length === 0) return [];
  const total = Math.max(0.001, cue.endSec - cue.startSec);
  const weights = words.map((w) => Math.max(1, w.length));
  const sum = weights.reduce((a, b) => a + b, 0);
  const result: VideoCapCutWordTiming[] = [];
  let cursor = cue.startSec;
  for (let i = 0; i < words.length; i++) {
    const end = i === words.length - 1 ? cue.endSec : cursor + (total * weights[i]) / sum;
    result.push({
      word: words[i],
      startSec: Number(cursor.toFixed(4)),
      endSec: Number(end.toFixed(4)),
    });
    cursor = end;
  }
  return result;
}

// ============================================================================
// Freeze frame
// ============================================================================

export function buildFreezeFrameOverlay(
  clipId: string,
  atSec: number,
  holdSec?: number
): VideoFreezeFrameItem {
  const at = Math.max(0, finiteOr(atSec, 0));
  return {
    id: `freeze_${clipId}_${Math.round(at * 1000)}`,
    clipId,
    atSec: Number(at.toFixed(3)),
    holdSec: Number(clamp(finiteOr(holdSec, 1), 0.1, 10).toFixed(3)),
  };
}

// ============================================================================
// Transições (modelo de sobreposição: o clipe seguinte inicia d antes do fim do anterior)
// ============================================================================

function clipTimelineDuration(clip: VideoClipItem): number {
  const speed = clamp(finiteOr(clip.speed, 1), 0.25, 4);
  return Math.max(0.1, (clip.trimOutSec - clip.trimInSec) / speed);
}

function findTransitionBetween(
  transitions: VideoTransitionItem[] | undefined,
  fromId: string | undefined,
  toId: string | undefined
): VideoTransitionItem | null {
  if (!transitions || !fromId || !toId) return null;
  return (
    transitions.find((t) => t.betweenClipIds[0] === fromId && t.betweenClipIds[1] === toId) ?? null
  );
}

function clampTransitionDuration(requested: number, fromDur: number, toDur: number): number {
  return Number(clamp(finiteOr(requested, 0.5), 0.1, Math.max(0.1, 0.9 * Math.min(fromDur, toDur))).toFixed(3));
}

export interface NleClipPlacement {
  startSec: number;
  durationSec: number;
  transitionIn: VideoTransitionItem | null;
  transitionInDurationSec: number;
}

export function computeNleClipPlacements(
  clips: Array<{ id?: string; trimInSec: number; trimOutSec: number; speed?: number }>,
  transitions: VideoTransitionItem[] | undefined
): { placements: NleClipPlacement[]; totalDurationSec: number } {
  const placements: NleClipPlacement[] = [];
  let totalEnd = 0;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const speed = clamp(finiteOr(c.speed, 1), 0.25, 4);
    const durationSec = Math.max(0.1, (c.trimOutSec - c.trimInSec) / speed);
    let startSec = totalEnd;
    let transitionIn: VideoTransitionItem | null = null;
    let transitionInDurationSec = 0;
    if (i > 0) {
      transitionIn = findTransitionBetween(transitions, clips[i - 1].id, c.id);
      if (transitionIn) {
        transitionInDurationSec = clampTransitionDuration(
          transitionIn.durationSec,
          placements[i - 1].durationSec,
          durationSec
        );
        startSec = totalEnd - transitionInDurationSec;
      }
    }
    placements.push({ startSec, durationSec, transitionIn, transitionInDurationSec });
    totalEnd = startSec + durationSec;
  }
  return { placements, totalDurationSec: Number(totalEnd.toFixed(3)) };
}

export function computeNleTimelineDuration(
  clips: VideoClipItem[],
  transitions: VideoTransitionItem[] | undefined
): number {
  return computeNleClipPlacements(clips, transitions).totalDurationSec;
}

export function resolveActiveTransitionAtTime(
  transitions: VideoTransitionItem[] | undefined,
  clips: VideoClipItem[],
  timeSec: number
): {
  transition: VideoTransitionItem;
  fromClip: VideoClipItem;
  toClip: VideoClipItem;
  progress: number;
} | null {
  if (!transitions || transitions.length === 0 || clips.length < 2) return null;
  const { placements } = computeNleClipPlacements(clips, transitions);
  for (let i = 1; i < clips.length; i++) {
    const p = placements[i];
    if (!p.transitionIn || p.transitionInDurationSec <= 0) continue;
    if (timeSec >= p.startSec && timeSec < p.startSec + p.transitionInDurationSec) {
      return {
        transition: p.transitionIn,
        fromClip: clips[i - 1],
        toClip: clips[i],
        progress: clamp((timeSec - p.startSec) / p.transitionInDurationSec, 0, 1),
      };
    }
  }
  return null;
}

// ============================================================================
// Regras de overlay V2 (Simples/mobile vs Complexo/Desktop)
// ============================================================================

export function validateV2OverlayAllowed(
  kind: VideoOverlayClipItem['kind'],
  opts: { isSimple: boolean; isDesktopApp: boolean; isMobileViewport: boolean }
): { allowed: boolean; reason?: string; forceProxy480p?: boolean } {
  if (kind === 'image' || kind === 'slide' || kind === 'math') return { allowed: true };
  if (opts.isSimple) {
    return {
      allowed: false,
      reason: 'No modo Simples, a camada V2 aceita apenas imagem, slide ou fórmula. B-roll em vídeo exige o modo Complexo.',
    };
  }
  if (opts.isMobileViewport) {
    return {
      allowed: false,
      reason: 'B-roll em vídeo na camada V2 não está disponível em telas móveis. Use o Aurtistic Desktop.',
    };
  }
  if (!opts.isDesktopApp) {
    return {
      allowed: false,
      reason: 'B-roll em vídeo na camada V2 exige o Aurtistic Desktop (modo Complexo).',
    };
  }
  return { allowed: true, forceProxy480p: true };
}

// ============================================================================
// Chroma key (CPU puro + WebGL)
// ============================================================================

export function parseHexColor(hex: string | undefined, fallback: [number, number, number] = [0, 255, 0]): [number, number, number] {
  const raw = String(hex || '').trim().replace(/^#/, '').replace(/^0x/i, '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(full)) return fallback;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

const CHROMA_NORM = 0.6;

function rgbToCbCr(r: number, g: number, b: number): [number, number] {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return [(b - y) * 0.564, (r - y) * 0.713];
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function dominantKeyChannel(rgb: [number, number, number]): 'green' | 'blue' | 'other' {
  const [r, g, b] = rgb;
  if (g >= r && g >= b && g - Math.max(r, b) > 30) return 'green';
  if (b >= r && b >= g && b - Math.max(r, g) > 30) return 'blue';
  return 'other';
}

/** Chroma key CPU (distância CbCr com gate de saturação + supressão de spill). Opera in-place. */
export function applyChromaKeyToImageData(data: Uint8ClampedArray, config: VideoChromaKeyConfig): void {
  const keyRgb = parseHexColor(config.keyColorHex);
  const [kcb, kcr] = rgbToCbCr(keyRgb[0] / 255, keyRgb[1] / 255, keyRgb[2] / 255);
  const threshold = clamp(finiteOr(config.threshold, 0.4), 0, 1);
  const smooth = Math.max(0.001, clamp(finiteOr(config.smoothness, 0.1), 0, 1));
  const spill = clamp(finiteOr(config.spillSuppression, 0.5), 0, 1);
  const channel = dominantKeyChannel(keyRgb);
  for (let i = 0; i < data.length; i += 4) {
    let r = data[i] / 255;
    let g = data[i + 1] / 255;
    let b = data[i + 2] / 255;
    const [cb, cr] = rgbToCbCr(r, g, b);
    const dist = Math.min(1, Math.hypot(cb - kcb, cr - kcr) / CHROMA_NORM);
    const gate = smoothstep(0.02, 0.08, Math.hypot(cb, cr));
    const keyness = (1 - smoothstep(threshold, threshold + smooth, dist)) * gate;
    const alpha = 1 - keyness;
    if (spill > 0 && alpha > 0) {
      if (channel === 'green') g -= spill * Math.max(0, g - (r + b) / 2);
      else if (channel === 'blue') b -= spill * Math.max(0, b - (r + g) / 2);
    }
    data[i] = Math.round(clamp(r, 0, 1) * 255);
    data[i + 1] = Math.round(clamp(g, 0, 1) * 255);
    data[i + 2] = Math.round(clamp(b, 0, 1) * 255);
    data[i + 3] = Math.round(alpha * (data[i + 3] / 255) * 255);
  }
}

const CHROMA_VERTEX_SHADER = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const CHROMA_FRAGMENT_SHADER = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uKeyCbCr;
uniform float uThreshold;
uniform float uSmooth;
uniform float uSpill;
uniform float uChannel;
vec2 toCbCr(vec3 c) {
  float y = dot(c, vec3(0.299, 0.587, 0.114));
  return vec2((c.b - y) * 0.564, (c.r - y) * 0.713);
}
void main() {
  vec4 px = texture2D(uTex, vUv);
  vec3 c = px.rgb;
  vec2 cbcr = toCbCr(c);
  float dist = min(1.0, length(cbcr - uKeyCbCr) / ${CHROMA_NORM.toFixed(2)});
  float gate = smoothstep(0.02, 0.08, length(cbcr));
  float keyness = (1.0 - smoothstep(uThreshold, uThreshold + uSmooth, dist)) * gate;
  float alpha = 1.0 - keyness;
  if (uSpill > 0.0 && alpha > 0.0) {
    if (uChannel < 0.5) { c.g -= uSpill * max(0.0, c.g - (c.r + c.b) * 0.5); }
    else if (uChannel < 1.5) { c.b -= uSpill * max(0.0, c.b - (c.r + c.g) * 0.5); }
  }
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), alpha * px.a);
}`;

interface ChromaGlState {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  texture: WebGLTexture;
  uniforms: Record<'uTex' | 'uKeyCbCr' | 'uThreshold' | 'uSmooth' | 'uSpill' | 'uChannel', WebGLUniformLocation | null>;
}

let chromaGlState: ChromaGlState | null = null;
let chromaGlUnavailable = false;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function getChromaGlState(): ChromaGlState | null {
  if (chromaGlUnavailable) return null;
  if (chromaGlState) return chromaGlState;
  if (typeof document === 'undefined') {
    chromaGlUnavailable = true;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl', {
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      alpha: true,
    }) as WebGLRenderingContext | null;
    if (!gl) throw new Error('webgl indisponível');
    const vs = compileShader(gl, gl.VERTEX_SHADER, CHROMA_VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, CHROMA_FRAGMENT_SHADER);
    const program = gl.createProgram();
    if (!vs || !fs || !program) throw new Error('shader inválido');
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('link falhou');
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const texture = gl.createTexture();
    if (!texture) throw new Error('textura indisponível');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    chromaGlState = {
      canvas,
      gl,
      program,
      texture,
      uniforms: {
        uTex: gl.getUniformLocation(program, 'uTex'),
        uKeyCbCr: gl.getUniformLocation(program, 'uKeyCbCr'),
        uThreshold: gl.getUniformLocation(program, 'uThreshold'),
        uSmooth: gl.getUniformLocation(program, 'uSmooth'),
        uSpill: gl.getUniformLocation(program, 'uSpill'),
        uChannel: gl.getUniformLocation(program, 'uChannel'),
      },
    };
    return chromaGlState;
  } catch {
    chromaGlUnavailable = true;
    return null;
  }
}

function applyChromaKeyWebGl(
  source: CanvasImageSource,
  target: HTMLCanvasElement,
  width: number,
  height: number,
  config: VideoChromaKeyConfig
): boolean {
  const state = getChromaGlState();
  if (!state) return false;
  const ctx2d = target.getContext('2d');
  if (!ctx2d) return false;
  try {
    const { gl, canvas, uniforms } = state;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.bindTexture(gl.TEXTURE_2D, state.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
    const keyRgb = parseHexColor(config.keyColorHex);
    const [kcb, kcr] = rgbToCbCr(keyRgb[0] / 255, keyRgb[1] / 255, keyRgb[2] / 255);
    const channel = dominantKeyChannel(keyRgb);
    gl.uniform1i(uniforms.uTex, 0);
    gl.uniform2f(uniforms.uKeyCbCr, kcb, kcr);
    gl.uniform1f(uniforms.uThreshold, clamp(finiteOr(config.threshold, 0.4), 0, 1));
    gl.uniform1f(uniforms.uSmooth, Math.max(0.001, clamp(finiteOr(config.smoothness, 0.1), 0, 1)));
    gl.uniform1f(uniforms.uSpill, clamp(finiteOr(config.spillSuppression, 0.5), 0, 1));
    gl.uniform1f(uniforms.uChannel, channel === 'green' ? 0 : channel === 'blue' ? 1 : 2);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (target.width !== width) target.width = width;
    if (target.height !== height) target.height = height;
    ctx2d.clearRect(0, 0, width, height);
    ctx2d.drawImage(canvas, 0, 0, width, height);
    return true;
  } catch {
    chromaGlUnavailable = true;
    chromaGlState = null;
    return false;
  }
}

function applyChromaKeyCpu2D(
  source: CanvasImageSource,
  target: HTMLCanvasElement,
  width: number,
  height: number,
  config: VideoChromaKeyConfig
): boolean {
  try {
    if (target.width !== width) target.width = width;
    if (target.height !== height) target.height = height;
    const ctx = target.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    const image = ctx.getImageData(0, 0, width, height);
    applyChromaKeyToImageData(image.data, config);
    ctx.putImageData(image, 0, 0);
    return true;
  } catch {
    return false;
  }
}

export function applyChromaKeyWebGlOr2D(
  source: CanvasImageSource,
  targetCanvas: HTMLCanvasElement,
  width: number,
  height: number,
  config: VideoChromaKeyConfig
): boolean {
  if (!config.enabled || width <= 0 || height <= 0) return false;
  if (applyChromaKeyWebGl(source, targetCanvas, width, height, config)) return true;
  return applyChromaKeyCpu2D(source, targetCanvas, width, height, config);
}

// ============================================================================
// Blur-fill (16:9 <-> 9:16)
// ============================================================================

export interface BlurFillRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BlurFillLayout {
  needsBlurFill: boolean;
  background: BlurFillRect;
  foreground: BlurFillRect;
  blurPx: number;
}

export function computeBlurFillLayout(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): BlurFillLayout {
  const sw = Math.max(1, srcW);
  const sh = Math.max(1, srcH);
  const dw = Math.max(1, dstW);
  const dh = Math.max(1, dstH);
  const contain = Math.min(dw / sw, dh / sh);
  const cover = Math.max(dw / sw, dh / sh);
  const fgW = Math.round(sw * contain);
  const fgH = Math.round(sh * contain);
  const bgW = Math.round(sw * cover);
  const bgH = Math.round(sh * cover);
  return {
    needsBlurFill: Math.abs(dw / dh - sw / sh) > 0.01,
    background: { x: Math.round((dw - bgW) / 2), y: Math.round((dh - bgH) / 2), width: bgW, height: bgH },
    foreground: { x: Math.round((dw - fgW) / 2), y: Math.round((dh - fgH) / 2), width: fgW, height: fgH },
    blurPx: Math.max(8, Math.round(Math.min(dw, dh) * 0.03)),
  };
}

// ============================================================================
// Normalização de payload (v1 legado + campos NLE)
// ============================================================================

const ROLE_VALUES: VideoAudioTrackRole[] = ['voice', 'music', 'sfx'];
const ANIMATION_VALUES: VideoAnimationPreset[] = ['none', 'fade', 'slide', 'zoom', 'pop', 'typewriter', 'ken_burns'];
const TRANSITION_VALUES: VideoTransitionKind[] = ['crossfade', 'dip_black', 'slide', 'zoom'];
const TRACK_KEYS: VideoNleTrackKey[] = ['V2', 'V1', 'T1', 'A1', 'A2'];

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function optString(v: unknown, max = 2000): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v.slice(0, max) : undefined;
}

function normalizeAnimation(v: unknown): VideoAnimationPreset | undefined {
  return typeof v === 'string' && (ANIMATION_VALUES as string[]).includes(v) ? (v as VideoAnimationPreset) : undefined;
}

function normalizeKeyframes(v: unknown): VideoKeyframe[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: VideoKeyframe[] = [];
  for (const item of v) {
    const k = asRecord(item);
    if (!k) continue;
    const frame: VideoKeyframe = {
      id: String(k.id || `kf_${out.length + 1}`),
      timeSec: Math.max(0, finiteOr(k.timeSec, 0)),
      easing: k.easing === 'ease-in-out' ? 'ease-in-out' : 'linear',
    };
    for (const prop of KEYFRAME_PROPS) {
      if (typeof k[prop] === 'number' && Number.isFinite(k[prop] as number)) frame[prop] = k[prop] as number;
    }
    out.push(frame);
  }
  return out.length > 0 ? out.sort((a, b) => a.timeSec - b.timeSec) : undefined;
}

function normalizeChromaKey(v: unknown): VideoChromaKeyConfig | undefined {
  const c = asRecord(v);
  if (!c) return undefined;
  const [r, g, b] = parseHexColor(typeof c.keyColorHex === 'string' ? c.keyColorHex : undefined);
  const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  return {
    enabled: Boolean(c.enabled),
    keyColorHex: hex,
    threshold: clamp(finiteOr(c.threshold, 0.4), 0, 1),
    smoothness: clamp(finiteOr(c.smoothness, 0.1), 0, 1),
    spillSuppression: clamp(finiteOr(c.spillSuppression, 0.5), 0, 1),
  };
}

function normalizeOverlays(v: unknown): VideoOverlayClipItem[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const kinds = ['image', 'slide', 'video', 'math'];
  const sources = ['edge_drive', 'local_file', 'studio_slide', 'latex_math'];
  const out: VideoOverlayClipItem[] = [];
  for (const item of v) {
    const o = asRecord(item);
    if (!o) continue;
    const kind = kinds.includes(String(o.kind)) ? (o.kind as VideoOverlayClipItem['kind']) : 'image';
    const trimIn = typeof o.trimInSec === 'number' ? Math.max(0, o.trimInSec) : undefined;
    const trimOut = typeof o.trimOutSec === 'number' ? Math.max(0, o.trimOutSec) : undefined;
    out.push({
      id: String(o.id || `ov_${out.length + 1}`),
      track: 'V2',
      kind,
      label: String(o.label || 'Camada V2').slice(0, 140),
      sourceKind: sources.includes(String(o.sourceKind)) ? (o.sourceKind as VideoOverlayClipItem['sourceKind']) : 'local_file',
      relativePath: optString(o.relativePath),
      streamUrl: optString(o.streamUrl),
      streamExpiresAt: typeof o.streamExpiresAt === 'number' ? o.streamExpiresAt : undefined,
      localFilePath: optString(o.localFilePath),
      dataUrl: optString(o.dataUrl, 20_000_000),
      latex: optString(o.latex),
      startSec: Math.max(0, finiteOr(o.startSec, 0)),
      durationSec: clamp(finiteOr(o.durationSec, 3), 0.1, 3600),
      trimInSec: trimIn,
      trimOutSec: trimOut,
      x: clamp(finiteOr(o.x, 0.5), -1, 2),
      y: clamp(finiteOr(o.y, 0.5), -1, 2),
      scale: clamp(finiteOr(o.scale, 1), 0.1, 4),
      rotation: clamp(finiteOr(o.rotation, 0), -360, 360),
      opacity: clamp(finiteOr(o.opacity, 1), 0, 1),
      animationIn: normalizeAnimation(o.animationIn),
      animationOut: normalizeAnimation(o.animationOut),
      keyframes: normalizeKeyframes(o.keyframes),
      chromaKey: normalizeChromaKey(o.chromaKey),
      pipMode: ['free', 'pip_corner', 'split_left', 'split_right'].includes(String(o.pipMode))
        ? (o.pipMode as VideoOverlayClipItem['pipMode'])
        : undefined,
    });
  }
  return out;
}

function normalizeTextOverlays(v: unknown): VideoTextOverlayItem[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const kinds = ['text', 'lower_third', 'math', 'capcut_caption'];
  const out: VideoTextOverlayItem[] = [];
  for (const item of v) {
    const o = asRecord(item);
    if (!o) continue;
    out.push({
      id: String(o.id || `tx_${out.length + 1}`),
      track: 'T1',
      kind: kinds.includes(String(o.kind)) ? (o.kind as VideoTextOverlayItem['kind']) : 'text',
      text: String(o.text ?? '').slice(0, 2000),
      latex: optString(o.latex),
      subtitle: optString(o.subtitle, 500),
      startSec: Math.max(0, finiteOr(o.startSec, 0)),
      durationSec: clamp(finiteOr(o.durationSec, 3), 0.1, 3600),
      x: clamp(finiteOr(o.x, 0.5), -1, 2),
      y: clamp(finiteOr(o.y, 0.8), -1, 2),
      scale: clamp(finiteOr(o.scale, 1), 0.1, 4),
      rotation: clamp(finiteOr(o.rotation, 0), -360, 360),
      opacity: clamp(finiteOr(o.opacity, 1), 0, 1),
      color: optString(o.color, 64),
      bgColor: optString(o.bgColor, 64),
      fontSize: typeof o.fontSize === 'number' ? clamp(o.fontSize, 8, 400) : undefined,
      animationIn: normalizeAnimation(o.animationIn),
      animationOut: normalizeAnimation(o.animationOut),
      keyframes: normalizeKeyframes(o.keyframes),
    });
  }
  return out;
}

function normalizeTransitions(v: unknown): VideoTransitionItem[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: VideoTransitionItem[] = [];
  for (const item of v) {
    const o = asRecord(item);
    if (!o || !Array.isArray(o.betweenClipIds) || o.betweenClipIds.length !== 2) continue;
    out.push({
      id: String(o.id || `tr_${out.length + 1}`),
      betweenClipIds: [String(o.betweenClipIds[0]), String(o.betweenClipIds[1])],
      kind: (TRANSITION_VALUES as string[]).includes(String(o.kind)) ? (o.kind as VideoTransitionKind) : 'crossfade',
      durationSec: clamp(finiteOr(o.durationSec, 0.5), 0.1, 3),
    });
  }
  return out;
}

function normalizeMarkers(v: unknown): VideoTimelineMarker[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: VideoTimelineMarker[] = [];
  for (const item of v) {
    const o = asRecord(item);
    if (!o) continue;
    out.push({
      id: String(o.id || `mk_${out.length + 1}`),
      timeSec: Math.max(0, finiteOr(o.timeSec, 0)),
      label: String(o.label || '').slice(0, 80),
      color: optString(o.color, 32),
    });
  }
  return out;
}

function normalizeFreezeFrames(v: unknown): VideoFreezeFrameItem[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: VideoFreezeFrameItem[] = [];
  for (const item of v) {
    const o = asRecord(item);
    if (!o || typeof o.clipId !== 'string') continue;
    out.push({
      id: String(o.id || `freeze_${out.length + 1}`),
      clipId: o.clipId,
      atSec: Math.max(0, finiteOr(o.atSec, 0)),
      holdSec: clamp(finiteOr(o.holdSec, 1), 0.1, 10),
    });
  }
  return out;
}

function normalizeAutoDucking(v: unknown): VideoAutoDuckingConfig | undefined {
  const o = asRecord(v);
  if (!o) return undefined;
  return {
    enabled: Boolean(o.enabled),
    reductionDb: -Math.abs(clamp(Math.abs(finiteOr(o.reductionDb, 10)), 1, 40)),
    rampMs: clamp(finiteOr(o.rampMs, 150), 20, 2000),
  };
}

function normalizeTrackStates(v: unknown): Partial<Record<VideoNleTrackKey, VideoNleTrackState>> | undefined {
  const o = asRecord(v);
  if (!o) return undefined;
  const out: Partial<Record<VideoNleTrackKey, VideoNleTrackState>> = {};
  for (const key of TRACK_KEYS) {
    const s = asRecord(o[key]);
    if (!s) continue;
    out[key] = { muted: Boolean(s.muted), hidden: Boolean(s.hidden), locked: Boolean(s.locked) };
  }
  return out;
}

export function normalizeNleTimelinePayload(raw: unknown): StudioVideoNleTimelinePayload {
  const base = parseVideoTimelinePayload(raw);
  const obj = asRecord(raw) ?? {};

  const rawAudio = Array.isArray(obj.audioTracks) ? obj.audioTracks : [];
  const audioTracks: VideoAudioTrackNleItem[] = base.audioTracks.map((track, idx) => {
    const src = asRecord(rawAudio.find((a) => asRecord(a)?.id === track.id) ?? rawAudio[idx]) ?? {};
    const item: VideoAudioTrackNleItem = { ...track };
    if (typeof src.role === 'string' && (ROLE_VALUES as string[]).includes(src.role)) {
      item.role = src.role as VideoAudioTrackRole;
    }
    if (typeof src.pendingEdgeSync === 'boolean') item.pendingEdgeSync = src.pendingEdgeSync;
    if (typeof src.pendingJobId === 'string') item.pendingJobId = src.pendingJobId;
    return item;
  });

  const payload: StudioVideoNleTimelinePayload = {
    version: 1,
    fps: base.fps,
    aspectRatio: base.aspectRatio,
    width: base.width,
    height: base.height,
    clips: base.clips,
    audioTracks,
    subtitles: base.subtitles,
    updatedAt: base.updatedAt,
  };

  const overlayClips = normalizeOverlays(obj.overlayClips);
  const textOverlays = normalizeTextOverlays(obj.textOverlays);
  const transitions = normalizeTransitions(obj.transitions);
  const markers = normalizeMarkers(obj.markers);
  const autoDucking = normalizeAutoDucking(obj.autoDucking);
  const freezeFrames = normalizeFreezeFrames(obj.freezeFrames);
  const trackStates = normalizeTrackStates(obj.trackStates);
  if (overlayClips) payload.overlayClips = overlayClips;
  if (textOverlays) payload.textOverlays = textOverlays;
  if (transitions) payload.transitions = transitions;
  if (markers) payload.markers = markers;
  if (autoDucking) payload.autoDucking = autoDucking;
  if (freezeFrames) payload.freezeFrames = freezeFrames;
  if (trackStates) payload.trackStates = trackStates;
  if (typeof obj.bgBlurFill === 'boolean') payload.bgBlurFill = obj.bgBlurFill;

  const hasNle =
    obj.version === 2 ||
    Boolean(overlayClips || textOverlays || transitions || markers || autoDucking || freezeFrames || trackStates) ||
    typeof obj.bgBlurFill === 'boolean' ||
    audioTracks.some((t) => t.role || t.pendingEdgeSync);
  payload.version = hasNle ? 2 : 1;
  return payload;
}

// ============================================================================
// Payload NLE -> entrada FFmpeg
// ============================================================================

function describeSourceMissing(label: string): Error {
  return new Error(
    `A mídia "${label}" não possui arquivo local nem URL remota utilizável para o FFmpeg. ` +
      'Mídias apenas em memória (blob:/data:) devem ser gravadas antes via stageDesktopTempMediaFile.'
  );
}

export function buildFfmpegNleExportInput(
  payload: StudioVideoNleTimelinePayload,
  opts?: { suggestedFilename?: string }
): FfmpegNleExportInput {
  const states = payload.trackStates ?? {};
  const v1Muted = Boolean(states.V1?.muted);
  const clips: FfmpegNleExportInput['clips'] = payload.clips.map((c) => {
    if (!c.localFilePath && !c.streamUrl) throw describeSourceMissing(c.label);
    return {
      id: c.id,
      label: c.label,
      localFilePath: c.localFilePath,
      streamUrl: c.streamUrl,
      trimInSec: c.trimInSec,
      trimOutSec: c.trimOutSec,
      volume: v1Muted ? 0 : c.volume,
      speed: c.speed,
      filterPreset: c.filters.preset,
      brightness: c.filters.brightness,
      contrast: c.filters.contrast,
      saturation: c.filters.saturation,
    };
  });

  const overlays: NonNullable<FfmpegNleExportInput['overlays']> = [];
  if (!states.V2?.hidden) {
    for (const o of payload.overlayClips ?? []) {
      if (!o.localFilePath && !o.streamUrl) throw describeSourceMissing(o.label);
      overlays.push({
        id: o.id,
        kind: o.kind,
        localFilePath: o.localFilePath,
        streamUrl: o.streamUrl,
        startSec: o.startSec,
        durationSec: o.durationSec,
        trimInSec: o.trimInSec,
        trimOutSec: o.trimOutSec,
        x: o.x,
        y: o.y,
        scale: o.scale,
        rotation: o.rotation,
        opacity: o.opacity,
        chromaKey: o.chromaKey?.enabled ? o.chromaKey : undefined,
      });
    }
  }

  const textOverlays: NonNullable<FfmpegNleExportInput['textOverlays']> = [];
  if (!states.T1?.hidden) {
    for (const t of payload.textOverlays ?? []) {
      textOverlays.push({
        id: t.id,
        kind: t.kind,
        text: t.kind === 'math' && t.latex ? t.latex : t.text,
        subtitle: t.subtitle,
        startSec: t.startSec,
        durationSec: t.durationSec,
        x: t.x,
        y: t.y,
        fontSize: t.fontSize,
        color: t.color,
        bgColor: t.bgColor,
      });
    }
  }

  const audioTracks: NonNullable<FfmpegNleExportInput['audioTracks']> = [];
  for (const a of payload.audioTracks) {
    if (a.pendingEdgeSync) continue;
    const role: VideoAudioTrackRole = a.role ?? 'music';
    const laneKey: VideoNleTrackKey = role === 'voice' ? 'A1' : 'A2';
    if (states[laneKey]?.muted) continue;
    if (!a.localFilePath && !a.streamUrl) throw describeSourceMissing(a.label);
    audioTracks.push({
      label: a.label,
      role,
      localFilePath: a.localFilePath,
      streamUrl: a.streamUrl,
      startSec: a.startSec,
      trimInSec: a.trimInSec,
      trimOutSec: a.trimOutSec,
      volume: a.volume,
    });
  }

  const knownIds = new Set(clips.map((c) => c.id));
  const transitions = (payload.transitions ?? []).filter(
    (t) => knownIds.has(t.betweenClipIds[0]) && knownIds.has(t.betweenClipIds[1])
  );

  const input: FfmpegNleExportInput = {
    suggestedFilename: opts?.suggestedFilename,
    width: payload.width,
    height: payload.height,
    fps: payload.fps,
    bgBlurFill: Boolean(payload.bgBlurFill),
    autoDucking: payload.autoDucking,
    clips,
    overlays,
    textOverlays,
    transitions,
    audioTracks,
    subtitles: payload.subtitles.map((s) => ({ startSec: s.startSec, endSec: s.endSec, text: s.text })),
    styledSubtitles: { enabled: false },
  };
  assertNoBlobUrlsForFfmpeg(input);
  return input;
}

/** Overlays que dependem de bytes em memória (dataUrl/blob) e precisam de staging antes do FFmpeg. */
export function collectOverlaysNeedingStaging(payload: StudioVideoNleTimelinePayload): VideoOverlayClipItem[] {
  return (payload.overlayClips ?? []).filter(
    (o) => !o.localFilePath && !(o.streamUrl && !/^blob:/i.test(o.streamUrl)) && Boolean(o.dataUrl || o.localObjectUrl)
  );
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

// ============================================================================
// API agregada (contrato VideoNleEngineApi)
// ============================================================================

export const videoNleEngine: VideoNleEngineApi = {
  evaluateKeyframesAtTime,
  evaluateAnimationTransform,
  computeAutoDuckingGain,
  interpolateCapCutWords,
  buildFreezeFrameOverlay,
  resolveActiveTransitionAtTime,
  validateV2OverlayAllowed,
  applyChromaKeyWebGlOr2D,
};
