// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/video-transcription-worker.ts
// Motor de transcrição PT-BR sob demanda (Whisper-tiny ONNX ~55 MB em Web Worker WASM single-thread,
// sem exigir headers COOP/COEP globais) + parsers/serializadores .srt / .vtt / manual.

export const WHISPER_TINY_MODEL_ID = 'Xenova/whisper-tiny';
export const WHISPER_TINY_ESTIMATED_MB = 55;
export const WHISPER_MAX_MEDIA_BYTES = 150 * 1024 * 1024; // 150 MB limite seguro contra OOM no decodificador Web Audio
export const WHISPER_MAX_AUDIO_DURATION_SEC = 600; // 10 min máximo por transcrição local
export const WHISPER_TINY_DEFAULT_CDN_URL =
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0/+esm';

export const WHISPER_TINY_CONSENT_SUMMARY =
  'O modelo Whisper-tiny (ONNX quantizado, ~55 MB) será baixado uma única vez para o cache local do navegador e executado localmente em WASM single-thread, sem enviar áudio para servidores externos.';

export type TranscriptSource = 'whisper-tiny' | 'srt' | 'vtt' | 'manual';

export interface TranscriptCue {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
  speaker?: string;
  source?: TranscriptSource;
  confidence?: number;
}

export interface WhisperProgressEvent {
  phase: 'consent' | 'downloading' | 'loading' | 'decoding' | 'transcribing' | 'done' | 'error';
  progressPercent: number;
  loadedMb?: number;
  totalMb?: number;
  message: string;
}

export interface WhisperTranscriptionOptions {
  consentConfirmed: boolean;
  language?: string;
  modelId?: string;
  moduleUrl?: string;
  signal?: AbortSignal;
  onProgress?: (event: WhisperProgressEvent) => void;
}

export interface WhisperTranscriptionResult {
  ok: boolean;
  cues: TranscriptCue[];
  fullText: string;
  modelId: string;
  cachedLocally: boolean;
  errorCode?:
    | 'CONSENT_REQUIRED'
    | 'WORKER_UNAVAILABLE'
    | 'AUDIO_DECODE_FAILED'
    | 'MODEL_LOAD_FAILED'
    | 'ABORTED';
  error?: string;
  fallbackSuggestion?: string;
}

function clampNonNegative(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.round(value * 1000) / 1000;
}

/**
 * Converte timestamp `.srt` / `.vtt` / manual (`HH:MM:SS,mmm`, `HH:MM:SS.mmm`, `MM:SS.mmm` ou `MM:SS`) em segundos.
 */
export function parseSubtitleTimestamp(raw: string): number | null {
  const clean = String(raw || '').trim().replace(',', '.');
  if (!clean) return null;

  const parts = clean.split(':');
  if (parts.length === 3) {
    const hours = Number(parts[0]);
    const mins = Number(parts[1]);
    const secs = Number(parts[2]);
    if (!Number.isFinite(hours) || !Number.isFinite(mins) || !Number.isFinite(secs)) return null;
    if (hours < 0 || mins < 0 || mins >= 60 || secs < 0 || secs >= 60) return null;
    return clampNonNegative(hours * 3600 + mins * 60 + secs);
  }

  if (parts.length === 2) {
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (!Number.isFinite(mins) || !Number.isFinite(secs)) return null;
    if (mins < 0 || secs < 0 || secs >= 60) return null;
    return clampNonNegative(mins * 60 + secs);
  }

  if (parts.length === 1 && /^\d+(?:\.\d+)?$/.test(clean)) {
    return clampNonNegative(Number(clean));
  }

  return null;
}

/**
 * Formata segundos em timestamp padrão `.srt` (`HH:MM:SS,mmm`) ou `.vtt` (`HH:MM:SS.mmm`).
 */
export function formatSubtitleTimestamp(seconds: number, format: 'srt' | 'vtt' = 'srt'): string {
  const totalMs = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);

  const hh = String(hrs).padStart(2, '0');
  const mm = String(min).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  const mmm = String(ms).padStart(3, '0');
  const sep = format === 'srt' ? ',' : '.';
  return `${hh}:${mm}:${ss}${sep}${mmm}`;
}

/**
 * Formata segundos de maneira legível (`MM:SS` ou `HH:MM:SS`) para comentários e timeline.
 */
export function formatCompactTimestamp(seconds: number): string {
  const totalSec = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function stripCueMarkup(line: string): string {
  return line
    .replace(/<[^>]+>/g, '')
    .replace(/\r/g, '')
    .trim();
}

/**
 * Faz parse tolerante de `.srt`, `.vtt`, linhas com timestamp (`[00:12] texto` ou `00:12 - texto`)
 * ou texto manual contínuo (dividindo sentenças em blocos sequenciais).
 */
export function parseSrtOrVtt(rawInput: string): TranscriptCue[] {
  const normalized = String(rawInput || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (!normalized) return [];

  const isVtt = /^WEBVTT\b/i.test(normalized);
  const blocks = normalized.split(/\n{2,}/);
  const structuredCues: TranscriptCue[] = [];

  for (const block of blocks) {
    const rawLines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (rawLines.length === 0) continue;

    // Pula cabeçalho WEBVTT, NOTE ou STYLE
    if (/^(WEBVTT|NOTE\b|STYLE\b|REGION\b)/i.test(rawLines[0].trim())) {
      continue;
    }

    const timingLineIdx = rawLines.findIndex((line) => line.includes('-->'));
    if (timingLineIdx >= 0) {
      const timingLine = rawLines[timingLineIdx];
      const arrowIdx = timingLine.indexOf('-->');
      const startToken = timingLine.slice(0, arrowIdx).trim().split(/\s+/)[0] || '';
      const endToken = timingLine.slice(arrowIdx + 3).trim().split(/\s+/)[0] || '';
      const startSec = parseSubtitleTimestamp(startToken);
      const endSecRaw = parseSubtitleTimestamp(endToken);

      if (startSec !== null && endSecRaw !== null) {
        const endSec = endSecRaw > startSec ? endSecRaw : clampNonNegative(startSec + 0.5);
        const textLines = rawLines
          .slice(timingLineIdx + 1)
          .map(stripCueMarkup)
          .filter(Boolean);
        const text = textLines.join(' ').trim();
        if (text) {
          structuredCues.push({
            id: `cue-${structuredCues.length + 1}`,
            startSec,
            endSec,
            text,
            source: isVtt ? 'vtt' : 'srt',
          });
        }
      }
    }
  }

  if (structuredCues.length > 0) {
    return structuredCues;
  }

  // Fallback 1: linhas manuais com timestamp explícito, ex.: "[00:12] texto" ou "00:12 - texto"
  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const inlineTimedCues: TranscriptCue[] = [];
  const inlineRe = /^\[?(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\]?\s*[-–:]?\s+(.+)$/;

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(inlineRe);
    if (!match) continue;
    const sec = parseSubtitleTimestamp(match[1]);
    if (sec === null) continue;
    inlineTimedCues.push({
      id: `cue-${inlineTimedCues.length + 1}`,
      startSec: sec,
      endSec: clampNonNegative(sec + 4),
      text: stripCueMarkup(match[2]),
      source: 'manual',
    });
  }

  if (inlineTimedCues.length > 0) {
    for (let i = 0; i < inlineTimedCues.length - 1; i += 1) {
      if (inlineTimedCues[i + 1].startSec > inlineTimedCues[i].startSec) {
        inlineTimedCues[i].endSec = inlineTimedCues[i + 1].startSec;
      }
    }
    return inlineTimedCues;
  }

  // Fallback 2: texto livre sem timestamps -> segmenta por linha/sentença (~4s cada)
  const segments =
    lines.length > 1
      ? lines
      : normalized
          .split(/(?<=[.!?])\s+/)
          .map((s) => s.trim())
          .filter(Boolean);

  let cursorSec = 0;
  return segments.map((seg, idx) => {
    const wordCount = seg.split(/\s+/).filter(Boolean).length;
    const duration = Math.max(2.5, Math.min(10, Math.round((wordCount / 2.6) * 10) / 10));
    const startSec = clampNonNegative(cursorSec);
    const endSec = clampNonNegative(cursorSec + duration);
    cursorSec = endSec;
    return {
      id: `cue-${idx + 1}`,
      startSec,
      endSec,
      text: stripCueMarkup(seg),
      source: 'manual' as const,
    };
  });
}

export function serializeCuesToSrt(cues: readonly TranscriptCue[]): string {
  return cues
    .filter((c) => c.text.trim().length > 0)
    .map((cue, idx) => {
      const start = formatSubtitleTimestamp(cue.startSec, 'srt');
      const end = formatSubtitleTimestamp(
        cue.endSec > cue.startSec ? cue.endSec : cue.startSec + 1,
        'srt'
      );
      return `${idx + 1}\n${start} --> ${end}\n${cue.text.trim()}`;
    })
    .join('\n\n');
}

export function serializeCuesToVtt(cues: readonly TranscriptCue[]): string {
  const body = cues
    .filter((c) => c.text.trim().length > 0)
    .map((cue) => {
      const start = formatSubtitleTimestamp(cue.startSec, 'vtt');
      const end = formatSubtitleTimestamp(
        cue.endSec > cue.startSec ? cue.endSec : cue.startSec + 1,
        'vtt'
      );
      return `${start} --> ${end}\n${cue.text.trim()}`;
    })
    .join('\n\n');

  return body ? `WEBVTT\n\n${body}` : 'WEBVTT\n';
}

/**
 * Decodifica áudio de um Blob/File de vídeo ou áudio para Float32Array mono 16 kHz (padrão Whisper).
 */
export async function extractMono16kAudioFromBlob(blob: Blob): Promise<Float32Array> {
  if (typeof window === 'undefined') {
    throw new Error('Decodificação de áudio disponível apenas no navegador.');
  }
  if (blob.size > WHISPER_MAX_MEDIA_BYTES) {
    throw new Error(
      `Arquivo (${Math.round(blob.size / (1024 * 1024))} MB) excede o limite de segurança (150 MB) para decodificação local sem estourar memória.`
    );
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API indisponível neste navegador.');
  }

  const audioCtx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const decoded = await audioCtx.decodeAudioData(arrayBuffer);
    if (decoded.duration > WHISPER_MAX_AUDIO_DURATION_SEC) {
      throw new Error(
        `Áudio de ${Math.round(decoded.duration)}s excede o limite de ${WHISPER_MAX_AUDIO_DURATION_SEC}s para transcrição local.`
      );
    }
    const targetRate = 16000;
    const frameCount = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0).slice();
  } finally {
    await audioCtx.close().catch(() => {});
  }
}

function buildWhisperWorkerScript(moduleUrl: string): string {
  const safeUrl = JSON.stringify(moduleUrl);
  return `
let transcriberPromise = null;
let loadedModelId = null;

self.onmessage = async (event) => {
  const payload = event.data || {};
  if (payload.type !== 'transcribe') return;
  const { pcmBuffer, language, modelId } = payload;
  try {
    self.postMessage({
      type: 'progress',
      phase: 'loading',
      progressPercent: 8,
      message: 'Inicializando runtime WASM single-thread (sem COOP/COEP)...',
    });

    const transformers = await import(${safeUrl});
    if (transformers.env) {
      transformers.env.allowLocalModels = false;
      transformers.env.useBrowserCache = true;
      if (transformers.env.backends?.onnx?.wasm) {
        transformers.env.backends.onnx.wasm.numThreads = 1;
        transformers.env.backends.onnx.wasm.proxy = false;
      }
    }

    if (!transcriberPromise || loadedModelId !== modelId) {
      loadedModelId = modelId;
      transcriberPromise = transformers.pipeline('automatic-speech-recognition', modelId, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (info) => {
          if (!info) return;
          const loadedMb = typeof info.loaded === 'number' ? Math.round((info.loaded / (1024 * 1024)) * 10) / 10 : undefined;
          const totalMb = typeof info.total === 'number' ? Math.round((info.total / (1024 * 1024)) * 10) / 10 : 55;
          const pct = typeof info.progress === 'number' ? Math.min(85, Math.max(10, Math.round(info.progress))) : 25;
          self.postMessage({
            type: 'progress',
            phase: 'downloading',
            progressPercent: pct,
            loadedMb,
            totalMb,
            message: info.file
              ? 'Carregando modelo Whisper-tiny (' + info.file + ')...'
              : 'Baixando pesos ONNX (~55 MB)...',
          });
        },
      });
    }

    const transcriber = await transcriberPromise;
    self.postMessage({
      type: 'progress',
      phase: 'transcribing',
      progressPercent: 88,
      message: 'Transcrevendo fala em PT-BR com timestamps...',
    });

    const audio = new Float32Array(pcmBuffer);
    const result = await transcriber(audio, {
      language: language || 'portuguese',
      task: 'transcribe',
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5,
    });

    self.postMessage({
      type: 'result',
      text: typeof result?.text === 'string' ? result.text.trim() : '',
      chunks: Array.isArray(result?.chunks) ? result.chunks : [],
    });
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err && err.message ? String(err.message) : 'Falha no Web Worker Whisper-tiny.',
    });
  }
};
`;
}

/**
 * Executa transcrição local sob demanda usando Whisper-tiny (ONNX ~55 MB) em Web Worker WASM single-thread.
 * Exige confirmação explícita (`consentConfirmed: true`) antes de iniciar download/execução.
 */
export async function runWhisperTinyTranscription(
  mediaBlob: Blob,
  options: WhisperTranscriptionOptions
): Promise<WhisperTranscriptionResult> {
  const modelId = options.modelId || WHISPER_TINY_MODEL_ID;
  const language = options.language || 'portuguese';
  const moduleUrl = options.moduleUrl || WHISPER_TINY_DEFAULT_CDN_URL;

  if (!options.consentConfirmed) {
    return {
      ok: false,
      cues: [],
      fullText: '',
      modelId,
      cachedLocally: false,
      errorCode: 'CONSENT_REQUIRED',
      error: `Confirme o carregamento local do modelo Whisper-tiny (~${WHISPER_TINY_ESTIMATED_MB} MB em cache) antes de iniciar.`,
      fallbackSuggestion: 'Você também pode importar um arquivo .srt/.vtt ou colar o texto manualmente.',
    };
  }

  if (options.signal?.aborted) {
    return {
      ok: false,
      cues: [],
      fullText: '',
      modelId,
      cachedLocally: false,
      errorCode: 'ABORTED',
      error: 'Transcrição cancelada pelo usuário.',
    };
  }

  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return {
      ok: false,
      cues: [],
      fullText: '',
      modelId,
      cachedLocally: false,
      errorCode: 'WORKER_UNAVAILABLE',
      error: 'Web Workers indisponíveis neste ambiente.',
      fallbackSuggestion: 'Importe um arquivo .srt/.vtt ou cole a transcrição manual.',
    };
  }

  let pcm: Float32Array;
  try {
    options.onProgress?.({
      phase: 'decoding',
      progressPercent: 4,
      message: 'Extraindo trilha de áudio mono (16 kHz)...',
    });
    pcm = await extractMono16kAudioFromBlob(mediaBlob);
  } catch (err: unknown) {
    return {
      ok: false,
      cues: [],
      fullText: '',
      modelId,
      cachedLocally: false,
      errorCode: 'AUDIO_DECODE_FAILED',
      error: err instanceof Error ? err.message : 'Não foi possível decodificar o áudio do arquivo.',
      fallbackSuggestion: 'Importe um arquivo .srt/.vtt ou cole a transcrição manual.',
    };
  }

  if (options.signal?.aborted) {
    return {
      ok: false,
      cues: [],
      fullText: '',
      modelId,
      cachedLocally: false,
      errorCode: 'ABORTED',
      error: 'Transcrição cancelada pelo usuário.',
    };
  }

  const workerSource = buildWhisperWorkerScript(moduleUrl);
  const workerBlob = new Blob([workerSource], { type: 'application/javascript' });
  const workerUrl = URL.createObjectURL(workerBlob);
  const worker = new Worker(workerUrl, { type: 'module' });

  return await new Promise<WhisperTranscriptionResult>((resolve) => {
    let settled = false;

    const cleanup = () => {
      worker.terminate();
      URL.revokeObjectURL(workerUrl);
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const finish = (result: WhisperTranscriptionResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onAbort = () => {
      finish({
        ok: false,
        cues: [],
        fullText: '',
        modelId,
        cachedLocally: false,
        errorCode: 'ABORTED',
        error: 'Transcrição cancelada pelo usuário.',
      });
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<Record<string, unknown>>) => {
      const msg = event.data || {};
      if (msg.type === 'progress') {
        options.onProgress?.({
          phase: (msg.phase as WhisperProgressEvent['phase']) || 'loading',
          progressPercent: Number(msg.progressPercent || 0),
          loadedMb: typeof msg.loadedMb === 'number' ? msg.loadedMb : undefined,
          totalMb: typeof msg.totalMb === 'number' ? msg.totalMb : undefined,
          message: String(msg.message || 'Processando...'),
        });
        return;
      }

      if (msg.type === 'error') {
        finish({
          ok: false,
          cues: [],
          fullText: '',
          modelId,
          cachedLocally: false,
          errorCode: 'MODEL_LOAD_FAILED',
          error: String(msg.message || 'Falha ao executar Whisper-tiny ONNX.'),
          fallbackSuggestion: 'Use o importador .srt/.vtt ou cole a transcrição manual.',
        });
        return;
      }

      if (msg.type === 'result') {
        const rawChunks = Array.isArray(msg.chunks)
          ? (msg.chunks as Array<{ timestamp?: [number | null, number | null]; text?: string }>)
          : [];
        const fullText = String(msg.text || '').trim();

        const cues: TranscriptCue[] = rawChunks
          .map((chunk, idx) => {
            const text = String(chunk.text || '').trim();
            const startRaw = Array.isArray(chunk.timestamp) ? chunk.timestamp[0] : null;
            const endRaw = Array.isArray(chunk.timestamp) ? chunk.timestamp[1] : null;
            const startSec = typeof startRaw === 'number' ? clampNonNegative(startRaw) : idx * 4;
            const endSec =
              typeof endRaw === 'number' && endRaw > startSec
                ? clampNonNegative(endRaw)
                : clampNonNegative(startSec + 4);
            return {
              id: `cue-${idx + 1}`,
              startSec,
              endSec,
              text,
              source: 'whisper-tiny' as const,
            };
          })
          .filter((c) => c.text.length > 0);

        const finalCues =
          cues.length > 0
            ? cues
            : fullText
              ? parseSrtOrVtt(fullText).map((c) => ({ ...c, source: 'whisper-tiny' as const }))
              : [];

        options.onProgress?.({
          phase: 'done',
          progressPercent: 100,
          message: `Transcrição concluída (${finalCues.length} segmento(s)).`,
        });

        finish({
          ok: true,
          cues: finalCues,
          fullText: finalCues.map((c) => c.text).join(' ').trim() || fullText,
          modelId,
          cachedLocally: true,
        });
      }
    };

    worker.onerror = (err) => {
      finish({
        ok: false,
        cues: [],
        fullText: '',
        modelId,
        cachedLocally: false,
        errorCode: 'MODEL_LOAD_FAILED',
        error: err.message || 'Erro inesperado no Web Worker de transcrição.',
        fallbackSuggestion: 'Importe um arquivo .srt/.vtt ou cole a transcrição manual.',
      });
    };

    const transferBuffer =
      pcm.byteOffset === 0 && pcm.byteLength === pcm.buffer.byteLength
        ? pcm.buffer
        : pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength);
    worker.postMessage(
      {
        type: 'transcribe',
        pcmBuffer: transferBuffer,
        language,
        modelId,
      },
      [transferBuffer]
    );
  });
}
