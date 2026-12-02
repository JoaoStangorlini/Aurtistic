// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/video-cache.ts
// Módulo M9 — Performance & Estabilidade do Editor de Vídeo:
// - Cache LRU em IndexedDB de 150 MB para proxies 480p/720p sob demanda (`aurtistic_studio_video_cache_v1`)
// - Higiene estrita de recursos (VideoFrame, ImageBitmap, ObjectURL e Workers)
// - Pipeline Web Worker + OffscreenCanvas para downscale/thumbnails fora da main thread
// - Controlador de rebaixamento dinâmico de preview em caso de dropped frames

import {
  ArrayBufferTarget,
  Muxer,
} from 'mp4-muxer';

export const VIDEO_CACHE_DB_NAME = 'aurtistic_studio_video_cache_v1';
export const VIDEO_CACHE_DB_VERSION = 1;
export const VIDEO_CACHE_STORE_NAME = 'proxies';
export const VIDEO_CACHE_MAX_BYTES = 150 * 1024 * 1024; // 150 MB

export type VideoProxyQuality = '480p' | '720p';
export type VideoPreviewQualityTier = 'original' | '720p' | '480p';

export interface VideoCacheDeps {
  indexedDB?: IDBFactory;
}

export interface VideoProxyEntryMetadata {
  cacheKey: string;
  clipKey: string;
  quality: VideoProxyQuality;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  createdAt: number;
  lastAccessedAt: number;
}

export interface VideoProxyRecord extends VideoProxyEntryMetadata {
  bytes: ArrayBuffer;
}

export interface VideoCacheStats {
  totalBytes: number;
  maxBytes: number;
  entryCount: number;
  entries: VideoProxyEntryMetadata[];
}

export interface LruEvictionPlan {
  accepted: boolean;
  reason?: 'EMPTY_PAYLOAD' | 'EXCEEDS_MAX_CACHE_BYTES';
  keysToEvict: string[];
  projectedTotalBytes: number;
}

export interface VideoProxyDimensionResult {
  width: number;
  height: number;
  shouldDownscale: boolean;
}

export interface GenerateVideoProxyResult {
  ok: boolean;
  fromCache?: boolean;
  skippedAlreadySmaller?: boolean;
  cacheKey?: string;
  quality: VideoProxyQuality;
  objectUrl?: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
  mimeType?: string;
  usedWorkerOffscreen?: boolean;
  error?: string;
}

// ============================================================================
// Higiene Estrita de Recursos (VideoFrame / ImageBitmap / ObjectURL / Worker)
// ============================================================================

export function safeCloseVideoFrame(frame: VideoFrame | null | undefined): boolean {
  if (!frame) return false;
  try {
    frame.close();
    return true;
  } catch {
    return false;
  }
}

export function safeCloseImageBitmap(bitmap: ImageBitmap | null | undefined): boolean {
  if (!bitmap) return false;
  try {
    bitmap.close();
    return true;
  } catch {
    return false;
  }
}

export function safeRevokeObjectUrl(url: string | null | undefined): boolean {
  if (!url || !url.startsWith('blob:')) return false;
  try {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Rastreador determinístico de ciclo de vida de recursos nativos de mídia.
 * Garante fechamento de todos os `VideoFrame`, `ImageBitmap`, `ObjectURL` e `Worker` ao desmontar ou abortar.
 */
export class VideoResourceTracker {
  private objectUrls = new Set<string>();
  private videoFrames = new Set<VideoFrame>();
  private imageBitmaps = new Set<ImageBitmap>();
  private workers = new Set<Worker>();

  createObjectUrl(blob: Blob | MediaSource): string {
    const url = URL.createObjectURL(blob);
    this.objectUrls.add(url);
    return url;
  }

  trackObjectUrl(url: string): string {
    if (url && url.startsWith('blob:')) {
      this.objectUrls.add(url);
    }
    return url;
  }

  revokeObjectUrl(url: string | null | undefined): boolean {
    if (!url) return false;
    const removed = this.objectUrls.delete(url);
    const revoked = safeRevokeObjectUrl(url);
    return removed || revoked;
  }

  trackVideoFrame(frame: VideoFrame): VideoFrame {
    this.videoFrames.add(frame);
    return frame;
  }

  releaseVideoFrame(frame: VideoFrame | null | undefined): boolean {
    if (!frame) return false;
    this.videoFrames.delete(frame);
    return safeCloseVideoFrame(frame);
  }

  trackImageBitmap(bitmap: ImageBitmap): ImageBitmap {
    this.imageBitmaps.add(bitmap);
    return bitmap;
  }

  releaseImageBitmap(bitmap: ImageBitmap | null | undefined): boolean {
    if (!bitmap) return false;
    this.imageBitmaps.delete(bitmap);
    return safeCloseImageBitmap(bitmap);
  }

  trackWorker(worker: Worker): Worker {
    this.workers.add(worker);
    return worker;
  }

  terminateWorker(worker: Worker | null | undefined): boolean {
    if (!worker) return false;
    this.workers.delete(worker);
    try {
      worker.terminate();
      return true;
    } catch {
      return false;
    }
  }

  getCounts(): { objectUrls: number; videoFrames: number; imageBitmaps: number; workers: number } {
    return {
      objectUrls: this.objectUrls.size,
      videoFrames: this.videoFrames.size,
      imageBitmaps: this.imageBitmaps.size,
      workers: this.workers.size,
    };
  }

  disposeAll(): {
    revokedUrls: number;
    closedFrames: number;
    closedBitmaps: number;
    terminatedWorkers: number;
  } {
    let revokedUrls = 0;
    for (const url of Array.from(this.objectUrls)) {
      if (safeRevokeObjectUrl(url)) revokedUrls++;
    }
    this.objectUrls.clear();

    let closedFrames = 0;
    for (const frame of Array.from(this.videoFrames)) {
      if (safeCloseVideoFrame(frame)) closedFrames++;
    }
    this.videoFrames.clear();

    let closedBitmaps = 0;
    for (const bitmap of Array.from(this.imageBitmaps)) {
      if (safeCloseImageBitmap(bitmap)) closedBitmaps++;
    }
    this.imageBitmaps.clear();

    let terminatedWorkers = 0;
    for (const worker of Array.from(this.workers)) {
      try {
        worker.terminate();
        terminatedWorkers++;
      } catch {
        // Ignora erro de terminação
      }
    }
    this.workers.clear();

    return { revokedUrls, closedFrames, closedBitmaps, terminatedWorkers };
  }
}

// ============================================================================
// Geometria de Proxies 480p / 720p & Planejador LRU (150 MB)
// ============================================================================

export function buildVideoProxyCacheKey(clipKey: string, quality: VideoProxyQuality): string {
  const cleanKey = String(clipKey || '').trim() || 'clip';
  return `${cleanKey}::${quality}`;
}

function toEvenDimension(value: number): number {
  const rounded = Math.max(2, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

export function computeProxyDimensions(
  srcWidth: number,
  srcHeight: number,
  quality: VideoProxyQuality
): VideoProxyDimensionResult {
  const safeW = Number.isFinite(srcWidth) && srcWidth > 0 ? srcWidth : 1280;
  const safeH = Number.isFinite(srcHeight) && srcHeight > 0 ? srcHeight : 720;

  const isPortrait = safeH > safeW;
  const maxW = quality === '480p' ? (isPortrait ? 480 : 854) : isPortrait ? 720 : 1280;
  const maxH = quality === '480p' ? (isPortrait ? 854 : 480) : isPortrait ? 1280 : 720;

  if (safeW <= maxW && safeH <= maxH) {
    return {
      width: toEvenDimension(safeW),
      height: toEvenDimension(safeH),
      shouldDownscale: false,
    };
  }

  const ratio = Math.min(maxW / safeW, maxH / safeH);
  return {
    width: toEvenDimension(safeW * ratio),
    height: toEvenDimension(safeH * ratio),
    shouldDownscale: true,
  };
}

export function computeLruEvictions(
  entries: Array<{ cacheKey: string; sizeBytes: number; lastAccessedAt: number }>,
  incomingBytes: number,
  incomingCacheKey: string,
  maxBytes = VIDEO_CACHE_MAX_BYTES
): LruEvictionPlan {
  const cleanIncoming = Math.max(0, Number(incomingBytes) || 0);
  const existingTotal = entries.reduce((sum, item) => sum + Math.max(0, Number(item.sizeBytes) || 0), 0);

  if (cleanIncoming <= 0) {
    return {
      accepted: false,
      reason: 'EMPTY_PAYLOAD',
      keysToEvict: [],
      projectedTotalBytes: existingTotal,
    };
  }

  if (cleanIncoming > maxBytes) {
    return {
      accepted: false,
      reason: 'EXCEEDS_MAX_CACHE_BYTES',
      keysToEvict: [],
      projectedTotalBytes: existingTotal,
    };
  }

  const candidates = entries
    .filter((item) => item.cacheKey !== incomingCacheKey)
    .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);

  let remainingBytes = candidates.reduce((sum, item) => sum + Math.max(0, Number(item.sizeBytes) || 0), 0);
  const keysToEvict: string[] = [];

  for (const item of candidates) {
    if (remainingBytes + cleanIncoming <= maxBytes) break;
    keysToEvict.push(item.cacheKey);
    remainingBytes -= Math.max(0, Number(item.sizeBytes) || 0);
  }

  return {
    accepted: true,
    keysToEvict,
    projectedTotalBytes: Math.max(0, remainingBytes) + cleanIncoming,
  };
}

// ============================================================================
// Cache LRU IndexedDB (150 MB)
// ============================================================================

function resolveIndexedDB(deps?: VideoCacheDeps): IDBFactory | null {
  if (deps?.indexedDB) return deps.indexedDB;
  if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
    return globalThis.indexedDB;
  }
  return null;
}

function idbReqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erro no IndexedDB de cache de vídeo.'));
  });
}

function idbTxComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Transação IndexedDB falhou.'));
    tx.onabort = () => reject(tx.error || new Error('Transação IndexedDB abortada.'));
  });
}

function openVideoCacheDb(deps?: VideoCacheDeps): Promise<IDBDatabase> {
  const idb = resolveIndexedDB(deps);
  if (!idb) {
    return Promise.reject(new Error('IndexedDB indisponível neste ambiente.'));
  }

  return new Promise((resolve, reject) => {
    const req = idb.open(VIDEO_CACHE_DB_NAME, VIDEO_CACHE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VIDEO_CACHE_STORE_NAME)) {
        const store = db.createObjectStore(VIDEO_CACHE_STORE_NAME, { keyPath: 'cacheKey' });
        store.createIndex('by_last_accessed', 'lastAccessedAt', { unique: false });
        store.createIndex('by_clip', 'clipKey', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Falha ao abrir cache LRU de vídeo.'));
  });
}

function closeDbQuietly(db: IDBDatabase | null): void {
  if (!db) return;
  try {
    db.close();
  } catch {
    // Ignora falha ao fechar
  }
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014 ||
    /quota/i.test(String(e.message || ''))
  );
}

function stripRecordBytes(rec: VideoProxyRecord): VideoProxyEntryMetadata {
  return {
    cacheKey: rec.cacheKey,
    clipKey: rec.clipKey,
    quality: rec.quality,
    mimeType: rec.mimeType,
    width: rec.width,
    height: rec.height,
    sizeBytes: rec.sizeBytes,
    createdAt: rec.createdAt,
    lastAccessedAt: rec.lastAccessedAt,
  };
}

export async function putVideoProxyCache(
  input: {
    clipKey: string;
    quality: VideoProxyQuality;
    blob?: Blob;
    bytes?: ArrayBuffer;
    mimeType?: string;
    width: number;
    height: number;
    nowMs?: number;
    maxBytes?: number;
  },
  deps?: VideoCacheDeps
): Promise<{
  cached: boolean;
  reason?: string;
  cacheKey: string;
  evictedKeys: string[];
  totalBytes: number;
}> {
  const cacheKey = buildVideoProxyCacheKey(input.clipKey, input.quality);
  const rawBytes =
    input.bytes instanceof ArrayBuffer
      ? input.bytes
      : input.blob
        ? await input.blob.arrayBuffer()
        : new ArrayBuffer(0);
  const sizeBytes = rawBytes.byteLength;
  const maxBytes = input.maxBytes ?? VIDEO_CACHE_MAX_BYTES;
  const now = input.nowMs ?? Date.now();

  const idb = resolveIndexedDB(deps);
  if (!idb) {
    return {
      cached: false,
      reason: 'INDEXEDDB_UNAVAILABLE',
      cacheKey,
      evictedKeys: [],
      totalBytes: 0,
    };
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openVideoCacheDb(deps);

    const readTx = db.transaction([VIDEO_CACHE_STORE_NAME], 'readonly');
    const existingAll = (await idbReqToPromise(
      readTx.objectStore(VIDEO_CACHE_STORE_NAME).getAll()
    )) as VideoProxyRecord[];

    const metas = (existingAll || []).map(stripRecordBytes);
    const plan = computeLruEvictions(metas, sizeBytes, cacheKey, maxBytes);
    if (!plan.accepted) {
      return {
        cached: false,
        reason: plan.reason,
        cacheKey,
        evictedKeys: [],
        totalBytes: plan.projectedTotalBytes,
      };
    }

    const writeTx = db.transaction([VIDEO_CACHE_STORE_NAME], 'readwrite');
    const done = idbTxComplete(writeTx);
    const store = writeTx.objectStore(VIDEO_CACHE_STORE_NAME);

    for (const evictKey of plan.keysToEvict) {
      store.delete(evictKey);
    }

    const existingSame = existingAll.find((r) => r.cacheKey === cacheKey);
    const record: VideoProxyRecord = {
      cacheKey,
      clipKey: input.clipKey,
      quality: input.quality,
      mimeType: input.mimeType || input.blob?.type || 'video/mp4',
      width: input.width,
      height: input.height,
      sizeBytes,
      createdAt: existingSame?.createdAt ?? now,
      lastAccessedAt: now,
      bytes: rawBytes,
    };
    store.put(record);
    try {
      await done;
    } catch (writeErr) {
      if (!isQuotaExceededError(writeErr)) throw writeErr;
      // Em ambientes restritos (/embed/studio ou aba anônima), limpa entradas antigas e tenta 1x
      const oldestKeys = metas
        .filter((m) => m.cacheKey !== cacheKey && !plan.keysToEvict.includes(m.cacheKey))
        .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt)
        .map((m) => m.cacheKey);
      if (oldestKeys.length === 0) {
        return {
          cached: false,
          reason: 'QUOTA_EXCEEDED',
          cacheKey,
          evictedKeys: plan.keysToEvict,
          totalBytes: 0,
        };
      }
      const retryTx = db.transaction([VIDEO_CACHE_STORE_NAME], 'readwrite');
      const retryDone = idbTxComplete(retryTx);
      const retryStore = retryTx.objectStore(VIDEO_CACHE_STORE_NAME);
      for (const k of oldestKeys) retryStore.delete(k);
      retryStore.put(record);
      try {
        await retryDone;
        return {
          cached: true,
          cacheKey,
          evictedKeys: [...plan.keysToEvict, ...oldestKeys],
          totalBytes: sizeBytes,
        };
      } catch {
        return {
          cached: false,
          reason: 'QUOTA_EXCEEDED',
          cacheKey,
          evictedKeys: [...plan.keysToEvict, ...oldestKeys],
          totalBytes: 0,
        };
      }
    }

    return {
      cached: true,
      cacheKey,
      evictedKeys: plan.keysToEvict,
      totalBytes: plan.projectedTotalBytes,
    };
  } catch (err) {
    return {
      cached: false,
      reason: isQuotaExceededError(err)
        ? 'QUOTA_EXCEEDED'
        : err instanceof Error
          ? err.message
          : 'IDB_WRITE_FAILED',
      cacheKey,
      evictedKeys: [],
      totalBytes: 0,
    };
  } finally {
    closeDbQuietly(db);
  }
}

export async function getVideoProxyCache(
  clipKey: string,
  quality: VideoProxyQuality,
  deps?: VideoCacheDeps & { nowMs?: number }
): Promise<{ blob: Blob; metadata: VideoProxyEntryMetadata } | null> {
  const idb = resolveIndexedDB(deps);
  if (!idb) return null;

  const cacheKey = buildVideoProxyCacheKey(clipKey, quality);
  let db: IDBDatabase | null = null;
  try {
    db = await openVideoCacheDb(deps);
    const readTx = db.transaction([VIDEO_CACHE_STORE_NAME], 'readonly');
    const record = (await idbReqToPromise(
      readTx.objectStore(VIDEO_CACHE_STORE_NAME).get(cacheKey)
    )) as VideoProxyRecord | undefined;

    if (!record || !(record.bytes instanceof ArrayBuffer)) {
      return null;
    }

    const touchedAt = deps?.nowMs ?? Date.now();
    const updatedRecord: VideoProxyRecord = {
      ...record,
      lastAccessedAt: touchedAt,
    };
    const writeTx = db.transaction([VIDEO_CACHE_STORE_NAME], 'readwrite');
    const done = idbTxComplete(writeTx);
    writeTx.objectStore(VIDEO_CACHE_STORE_NAME).put(updatedRecord);
    await done;

    return {
      blob: new Blob([record.bytes], { type: record.mimeType || 'video/mp4' }),
      metadata: stripRecordBytes(updatedRecord),
    };
  } catch {
    return null;
  } finally {
    closeDbQuietly(db);
  }
}

export async function getVideoCacheStats(deps?: VideoCacheDeps): Promise<VideoCacheStats> {
  const idb = resolveIndexedDB(deps);
  if (!idb) {
    return { totalBytes: 0, maxBytes: VIDEO_CACHE_MAX_BYTES, entryCount: 0, entries: [] };
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openVideoCacheDb(deps);
    const tx = db.transaction([VIDEO_CACHE_STORE_NAME], 'readonly');
    const records = (await idbReqToPromise(
      tx.objectStore(VIDEO_CACHE_STORE_NAME).getAll()
    )) as VideoProxyRecord[];

    const entries = (records || [])
      .map(stripRecordBytes)
      .sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
    const totalBytes = entries.reduce((sum, e) => sum + e.sizeBytes, 0);

    return {
      totalBytes,
      maxBytes: VIDEO_CACHE_MAX_BYTES,
      entryCount: entries.length,
      entries,
    };
  } catch {
    return { totalBytes: 0, maxBytes: VIDEO_CACHE_MAX_BYTES, entryCount: 0, entries: [] };
  } finally {
    closeDbQuietly(db);
  }
}

export async function deleteVideoProxyCache(
  clipKey: string,
  quality?: VideoProxyQuality,
  deps?: VideoCacheDeps
): Promise<void> {
  const idb = resolveIndexedDB(deps);
  if (!idb) return;

  let db: IDBDatabase | null = null;
  try {
    db = await openVideoCacheDb(deps);
    if (quality) {
      const tx = db.transaction([VIDEO_CACHE_STORE_NAME], 'readwrite');
      const done = idbTxComplete(tx);
      tx.objectStore(VIDEO_CACHE_STORE_NAME).delete(buildVideoProxyCacheKey(clipKey, quality));
      await done;
      return;
    }

    const readTx = db.transaction([VIDEO_CACHE_STORE_NAME], 'readonly');
    const keys = (await idbReqToPromise(
      readTx.objectStore(VIDEO_CACHE_STORE_NAME).index('by_clip').getAllKeys(clipKey)
    )) as IDBValidKey[];
    const writeTx = db.transaction([VIDEO_CACHE_STORE_NAME], 'readwrite');
    const done = idbTxComplete(writeTx);
    const store = writeTx.objectStore(VIDEO_CACHE_STORE_NAME);
    for (const key of keys || []) {
      store.delete(key);
    }
    await done;
  } catch {
    // Falha silenciosa em limpeza
  } finally {
    closeDbQuietly(db);
  }
}

export async function clearVideoProxyCache(deps?: VideoCacheDeps): Promise<void> {
  const idb = resolveIndexedDB(deps);
  if (!idb) return;

  let db: IDBDatabase | null = null;
  try {
    db = await openVideoCacheDb(deps);
    const tx = db.transaction([VIDEO_CACHE_STORE_NAME], 'readwrite');
    const done = idbTxComplete(tx);
    tx.objectStore(VIDEO_CACHE_STORE_NAME).clear();
    await done;
  } catch {
    // Ignora se banco não existir
  } finally {
    closeDbQuietly(db);
  }
}

// ============================================================================
// Web Worker + OffscreenCanvas para Redimensionamento & Thumbnails sem Travar UI
// ============================================================================

export function supportsOffscreenCanvasWorker(): boolean {
  return (
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function' &&
    typeof Blob !== 'undefined' &&
    typeof URL !== 'undefined'
  );
}

const OFFSCREEN_WORKER_SCRIPT = `
let offscreen = null;
let ctx = null;

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === 'downscale_bitmap') {
    const { id, bitmap, width, height, outputMode } = msg;
    try {
      if (!offscreen || offscreen.width !== width || offscreen.height !== height) {
        offscreen = new OffscreenCanvas(width, height);
        ctx = offscreen.getContext('2d', { alpha: false });
      }
      if (!ctx) throw new Error('Contexto 2D OffscreenCanvas indisponível');
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      if (typeof bitmap.close === 'function') bitmap.close();

      if (outputMode === 'blob' && typeof offscreen.convertToBlob === 'function') {
        const blob = await offscreen.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
        self.postMessage({ id, ok: true, blob });
      } else {
        const scaledBitmap = offscreen.transferToImageBitmap();
        self.postMessage({ id, ok: true, bitmap: scaledBitmap }, [scaledBitmap]);
      }
    } catch (err) {
      try { if (bitmap && typeof bitmap.close === 'function') bitmap.close(); } catch {}
      self.postMessage({ id, ok: false, error: String(err && err.message ? err.message : err) });
    }
  }
};
`;

/**
 * Ponte Web Worker + `OffscreenCanvas` com transferência zero-copy de `ImageBitmap`
 * e limpeza obrigatória em caso de abort ou descarte.
 */
export class VideoOffscreenWorkerClient {
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private seq = 0;
  private pending = new Map<
    number,
    { resolve: (val: { bitmap?: ImageBitmap; blob?: Blob }) => void; reject: (err: Error) => void }
  >();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    if (!supportsOffscreenCanvasWorker()) {
      throw new Error('Web Worker / OffscreenCanvas indisponível neste navegador.');
    }
    const blob = new Blob([OFFSCREEN_WORKER_SCRIPT], { type: 'application/javascript' });
    this.workerUrl = URL.createObjectURL(blob);
    const worker = new Worker(this.workerUrl);
    worker.onmessage = (ev: MessageEvent) => {
      const data = ev.data || {};
      const waiter = this.pending.get(data.id);
      if (!waiter) {
        safeCloseImageBitmap(data.bitmap);
        return;
      }
      this.pending.delete(data.id);
      if (data.ok) {
        waiter.resolve({ bitmap: data.bitmap, blob: data.blob });
      } else {
        waiter.reject(new Error(data.error || 'Falha no processamento OffscreenCanvas.'));
      }
    };
    worker.onerror = (ev) => {
      const err = new Error(ev.message || 'Erro no Web Worker de vídeo.');
      for (const [, waiter] of this.pending) {
        waiter.reject(err);
      }
      this.pending.clear();
    };
    this.worker = worker;
    return worker;
  }

  async downscaleImageBitmap(
    bitmap: ImageBitmap,
    width: number,
    height: number,
    outputMode: 'bitmap' | 'blob' = 'bitmap'
  ): Promise<{ bitmap?: ImageBitmap; blob?: Blob }> {
    const worker = this.ensureWorker();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        worker.postMessage(
          { type: 'downscale_bitmap', id, bitmap, width, height, outputMode },
          [bitmap]
        );
      } catch (err) {
        this.pending.delete(id);
        safeCloseImageBitmap(bitmap);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  dispose(): void {
    for (const [, waiter] of this.pending) {
      waiter.reject(new Error('Worker encerrado.'));
    }
    this.pending.clear();
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignora
      }
      this.worker = null;
    }
    if (this.workerUrl) {
      safeRevokeObjectUrl(this.workerUrl);
      this.workerUrl = null;
    }
  }
}

// ============================================================================
// Gerador Sob Demanda de Proxies 480p / 720p (OffscreenCanvas / WebCodecs / Fallback)
// ============================================================================

async function loadProxySourceVideo(srcUrl: string): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  // Define crossOrigin antes de atribuir src para evitar canvas tainted em streams remotos
  if (!/^(blob|data):/i.test(srcUrl)) {
    video.crossOrigin = 'anonymous';
  }
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = srcUrl;

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Tempo limite ao carregar vídeo para geração de proxy.'));
    }, 15_000);
    const onReady = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Não foi possível abrir o vídeo para gerar proxy local.'));
    };
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadeddata', onReady, { once: true });
    video.addEventListener('error', onErr, { once: true });
  });
  return video;
}

async function seekProxyVideo(video: HTMLVideoElement, targetSec: number): Promise<void> {
  if (Math.abs(video.currentTime - targetSec) < 0.01) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, 2500);
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.currentTime = targetSec;
  });
}

async function detectProxyVideoCodec(): Promise<string | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  for (const codec of ['avc1.42E01E', 'avc1.4d002a']) {
    try {
      const check = await VideoEncoder.isConfigSupported({
        codec,
        width: 854,
        height: 480,
        bitrate: 1_100_000,
        framerate: 24,
      });
      if (check.supported) return codec;
    } catch {
      // Segue para próximo profile
    }
  }
  return null;
}

/**
 * Busca proxy no cache LRU IndexedDB (150 MB) ou gera um proxy 480p/720p sob demanda
 * usando Web Worker + OffscreenCanvas e limpeza estrita de `VideoFrame`, `ImageBitmap` e `ObjectURL`.
 */
export async function generateVideoProxyOnDemand(input: {
  clipKey: string;
  sourceUrl: string;
  quality: VideoProxyQuality;
  tracker?: VideoResourceTracker;
  signal?: AbortSignal;
  onProgress?: (percent: number, message: string) => void;
  deps?: VideoCacheDeps;
}): Promise<GenerateVideoProxyResult> {
  const { clipKey, sourceUrl, quality, tracker, signal, onProgress, deps } = input;
  const cacheKey = buildVideoProxyCacheKey(clipKey, quality);

  // 1. Cache Hit LRU
  const cached = await getVideoProxyCache(clipKey, quality, deps);
  if (cached) {
    const objectUrl = tracker
      ? tracker.createObjectUrl(cached.blob)
      : URL.createObjectURL(cached.blob);
    return {
      ok: true,
      fromCache: true,
      cacheKey,
      quality,
      objectUrl,
      width: cached.metadata.width,
      height: cached.metadata.height,
      sizeBytes: cached.metadata.sizeBytes,
      mimeType: cached.metadata.mimeType,
      usedWorkerOffscreen: false,
    };
  }

  if (typeof document === 'undefined' || !sourceUrl) {
    return { ok: false, quality, error: 'Ambiente sem suporte a vídeo ou fonte vazia.' };
  }

  const localTracker = tracker ?? new VideoResourceTracker();
  const workerClient = supportsOffscreenCanvasWorker() ? new VideoOffscreenWorkerClient() : null;
  let videoEl: HTMLVideoElement | null = null;
  let encoder: VideoEncoder | null = null;

  try {
    onProgress?.(5, `Analisando resolução para proxy ${quality}...`);
    videoEl = await loadProxySourceVideo(sourceUrl);
    if (signal?.aborted) {
      return { ok: false, quality, error: 'Geração de proxy cancelada.' };
    }

    const dims = computeProxyDimensions(videoEl.videoWidth, videoEl.videoHeight, quality);
    if (!dims.shouldDownscale) {
      return {
        ok: true,
        skippedAlreadySmaller: true,
        quality,
        width: dims.width,
        height: dims.height,
      };
    }

    const h264Codec = await detectProxyVideoCodec();
    const durationSec = Math.min(180, Math.max(0.5, Number.isFinite(videoEl.duration) ? videoEl.duration : 10));
    const proxyFps = quality === '480p' ? 20 : 24;
    const totalFrames = Math.max(1, Math.ceil(durationSec * proxyFps));

    if (h264Codec) {
      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: { codec: 'avc', width: dims.width, height: dims.height, frameRate: proxyFps },
        fastStart: 'in-memory',
      });

      let encodeError: Error | null = null;
      encoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: (err) => {
          encodeError = err instanceof Error ? err : new Error(String(err));
        },
      });
      encoder.configure({
        codec: h264Codec,
        width: dims.width,
        height: dims.height,
        bitrate: quality === '480p' ? 950_000 : 1_800_000,
        framerate: proxyFps,
      });

      const canvas =
        typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(dims.width, dims.height)
          : (() => {
              const c = document.createElement('canvas');
              c.width = dims.width;
              c.height = dims.height;
              return c;
            })();
      const ctx = canvas.getContext('2d', { alpha: false }) as
        | CanvasRenderingContext2D
        | OffscreenCanvasRenderingContext2D
        | null;
      if (!ctx) throw new Error('Contexto 2D indisponível para gerar proxy.');

      const frameDurationUs = Math.round(1_000_000 / proxyFps);
      let usedWorkerOffscreen = false;

      for (let idx = 0; idx < totalFrames; idx++) {
        if (signal?.aborted) throw new Error('Geração de proxy cancelada.');
        if (encodeError) throw encodeError;

        await seekProxyVideo(videoEl, idx / proxyFps);

        let frameSource: CanvasImageSource = videoEl;
        let scaledBitmap: ImageBitmap | null = null;

        if (workerClient && typeof createImageBitmap === 'function') {
          const rawBitmap = localTracker.trackImageBitmap(await createImageBitmap(videoEl));
          try {
            const workerRes = await workerClient.downscaleImageBitmap(
              rawBitmap,
              dims.width,
              dims.height,
              'bitmap'
            );
            // Ownership do rawBitmap foi transferida ao Worker
            localTracker.releaseImageBitmap(rawBitmap);
            if (workerRes.bitmap) {
              scaledBitmap = localTracker.trackImageBitmap(workerRes.bitmap);
              frameSource = scaledBitmap;
              usedWorkerOffscreen = true;
            }
          } catch {
            localTracker.releaseImageBitmap(rawBitmap);
          }
        }

        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, dims.width, dims.height);
        ctx.drawImage(frameSource, 0, 0, dims.width, dims.height);
        if (scaledBitmap) {
          localTracker.releaseImageBitmap(scaledBitmap);
        }

        const vf = localTracker.trackVideoFrame(
          new VideoFrame(canvas as CanvasImageSource, {
            timestamp: idx * frameDurationUs,
            duration: frameDurationUs,
          })
        );
        try {
          encoder.encode(vf, { keyFrame: idx % (proxyFps * 2) === 0 });
        } finally {
          localTracker.releaseVideoFrame(vf);
        }

        if (encoder.encodeQueueSize > 8) {
          await encoder.flush();
        }
        if (idx % 10 === 0 || idx === totalFrames - 1) {
          onProgress?.(
            Math.min(95, Math.max(8, Math.round(((idx + 1) / totalFrames) * 90))),
            `Gerando proxy ${quality} (${idx + 1}/${totalFrames})...`
          );
        }
      }

      await encoder.flush();
      muxer.finalize();
      const proxyBlob = new Blob([target.buffer], { type: 'video/mp4' });

      await putVideoProxyCache(
        {
          clipKey,
          quality,
          blob: proxyBlob,
          mimeType: 'video/mp4',
          width: dims.width,
          height: dims.height,
        },
        deps
      );

      const objectUrl = localTracker.createObjectUrl(proxyBlob);
      onProgress?.(100, `Proxy ${quality} pronto.`);
      return {
        ok: true,
        fromCache: false,
        cacheKey,
        quality,
        objectUrl,
        width: dims.width,
        height: dims.height,
        sizeBytes: proxyBlob.size,
        mimeType: 'video/mp4',
        usedWorkerOffscreen,
      };
    }

    // Fallback WebM MediaRecorder se WebCodecs H.264 não estiver disponível no navegador
    if (typeof MediaRecorder !== 'undefined') {
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : 'video/webm';
      const canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Contexto 2D indisponível para fallback WebM.');

      const stream = canvas.captureStream(proxyFps);
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: quality === '480p' ? 900_000 : 1_600_000,
      });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      const stoppedPromise = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });

      recorder.start(250);
      const stepSec = 1 / proxyFps;
      for (let t = 0; t <= durationSec; t += stepSec) {
        if (signal?.aborted) {
          recorder.stop();
          throw new Error('Geração de proxy cancelada.');
        }
        await seekProxyVideo(videoEl, t);
        ctx.drawImage(videoEl, 0, 0, dims.width, dims.height);
        onProgress?.(
          Math.min(95, Math.max(8, Math.round((t / durationSec) * 90))),
          `Gerando proxy ${quality} WebM...`
        );
        await new Promise((r) => setTimeout(r, 12));
      }
      recorder.stop();
      await stoppedPromise;

      const proxyBlob = new Blob(chunks, { type: mimeType });
      await putVideoProxyCache(
        {
          clipKey,
          quality,
          blob: proxyBlob,
          mimeType,
          width: dims.width,
          height: dims.height,
        },
        deps
      );

      const objectUrl = localTracker.createObjectUrl(proxyBlob);
      onProgress?.(100, `Proxy ${quality} pronto.`);
      return {
        ok: true,
        fromCache: false,
        cacheKey,
        quality,
        objectUrl,
        width: dims.width,
        height: dims.height,
        sizeBytes: proxyBlob.size,
        mimeType,
        usedWorkerOffscreen: false,
      };
    }

    return {
      ok: false,
      quality,
      error: 'Navegador sem WebCodecs nem MediaRecorder para gerar proxy.',
    };
  } catch (err) {
    return {
      ok: false,
      quality,
      error: err instanceof Error ? err.message : 'Falha ao gerar proxy de vídeo.',
    };
  } finally {
    if (encoder) {
      try {
        if (encoder.state !== 'closed') encoder.close();
      } catch {
        // Ignora
      }
    }
    if (videoEl) {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    }
    workerClient?.dispose();
    if (!tracker) {
      localTracker.disposeAll();
    }
  }
}

// ============================================================================
// Rebaixamento Dinâmico de Preview por Dropped Frames
// ============================================================================

export interface PlaybackQualitySampleInput {
  totalFrames: number;
  droppedFrames: number;
  nowMs?: number;
}

export interface PreviewQualityControllerState {
  mode: 'auto' | 'manual';
  activeTier: VideoPreviewQualityTier;
  lastTotalFrames: number;
  lastDroppedFrames: number;
  dropRatio: number;
  downgradeCount: number;
  lastDowngradeReason: string | null;
}

export interface PreviewQualityEvaluation {
  downgraded: boolean;
  fromTier: VideoPreviewQualityTier;
  toTier: VideoPreviewQualityTier;
  dropRatio: number;
  droppedDelta: number;
  reason?: string;
}

export function readVideoElementPlaybackQuality(
  videoEl: HTMLVideoElement | null
): { totalFrames: number; droppedFrames: number } | null {
  if (!videoEl || typeof videoEl.getVideoPlaybackQuality !== 'function') return null;
  try {
    const q = videoEl.getVideoPlaybackQuality();
    return {
      totalFrames: Number(q.totalVideoFrames) || 0,
      droppedFrames: Number(q.droppedVideoFrames) || 0,
    };
  } catch {
    return null;
  }
}

/**
 * Controla o rebaixamento automático da qualidade do preview (`original` → `720p` → `480p`)
 * quando detecta quedas de quadros (dropped frames) acima do limiar saudável.
 */
export class PreviewQualityController {
  private mode: 'auto' | 'manual' = 'auto';
  private activeTier: VideoPreviewQualityTier = 'original';
  private baselineTotalFrames = 0;
  private baselineDroppedFrames = 0;
  private lastTotalFrames = 0;
  private lastDroppedFrames = 0;
  private lastDropRatio = 0;
  private lastDowngradeAtMs = 0;
  private downgradeCount = 0;
  private lastDowngradeReason: string | null = null;

  private readonly minSampleFrames: number;
  private readonly dropRatioThreshold: number;
  private readonly minDroppedBurst: number;
  private readonly cooldownMs: number;

  constructor(options?: {
    initialTier?: VideoPreviewQualityTier;
    minSampleFrames?: number;
    dropRatioThreshold?: number;
    minDroppedBurst?: number;
    cooldownMs?: number;
  }) {
    this.activeTier = options?.initialTier ?? 'original';
    this.minSampleFrames = options?.minSampleFrames ?? 24;
    this.dropRatioThreshold = options?.dropRatioThreshold ?? 0.12;
    this.minDroppedBurst = options?.minDroppedBurst ?? 6;
    this.cooldownMs = options?.cooldownMs ?? 4000;
  }

  getState(): PreviewQualityControllerState {
    return {
      mode: this.mode,
      activeTier: this.activeTier,
      lastTotalFrames: this.lastTotalFrames,
      lastDroppedFrames: this.lastDroppedFrames,
      dropRatio: this.lastDropRatio,
      downgradeCount: this.downgradeCount,
      lastDowngradeReason: this.lastDowngradeReason,
    };
  }

  setMode(mode: 'auto' | 'manual', tier?: VideoPreviewQualityTier): void {
    this.mode = mode;
    if (tier) {
      this.activeTier = tier;
    } else if (mode === 'auto' && this.activeTier === 'original') {
      this.lastDowngradeReason = null;
    }
    this.resetWindow();
  }

  resetWindow(currentTotal = 0, currentDropped = 0): void {
    this.baselineTotalFrames = Math.max(0, currentTotal);
    this.baselineDroppedFrames = Math.max(0, currentDropped);
    this.lastTotalFrames = this.baselineTotalFrames;
    this.lastDroppedFrames = this.baselineDroppedFrames;
    this.lastDropRatio = 0;
  }

  samplePlaybackQuality(input: PlaybackQualitySampleInput): PreviewQualityEvaluation {
    const total = Math.max(0, Number(input.totalFrames) || 0);
    const dropped = Math.max(0, Number(input.droppedFrames) || 0);
    const nowMs = input.nowMs ?? Date.now();

    if (total < this.baselineTotalFrames || dropped < this.baselineDroppedFrames) {
      this.resetWindow(total, dropped);
    }

    this.lastTotalFrames = total;
    this.lastDroppedFrames = dropped;

    const totalDelta = Math.max(0, total - this.baselineTotalFrames);
    const droppedDelta = Math.max(0, dropped - this.baselineDroppedFrames);
    const dropRatio = totalDelta > 0 ? droppedDelta / totalDelta : 0;
    this.lastDropRatio = dropRatio;

    const fromTier = this.activeTier;
    if (this.mode !== 'auto' || fromTier === '480p') {
      return {
        downgraded: false,
        fromTier,
        toTier: fromTier,
        dropRatio,
        droppedDelta,
      };
    }

    if (nowMs - this.lastDowngradeAtMs < this.cooldownMs) {
      return {
        downgraded: false,
        fromTier,
        toTier: fromTier,
        dropRatio,
        droppedDelta,
      };
    }

    const exceeded =
      (totalDelta >= this.minSampleFrames && dropRatio >= this.dropRatioThreshold) ||
      droppedDelta >= this.minDroppedBurst * 2;

    if (!exceeded) {
      return {
        downgraded: false,
        fromTier,
        toTier: fromTier,
        dropRatio,
        droppedDelta,
      };
    }

    const toTier: VideoPreviewQualityTier = fromTier === 'original' ? '720p' : '480p';
    const pct = Math.round(dropRatio * 100);
    const reason = `${droppedDelta} quadros perdidos (${pct}%) — rebaixado para ${toTier}`;

    this.activeTier = toTier;
    this.lastDowngradeAtMs = nowMs;
    this.downgradeCount += 1;
    this.lastDowngradeReason = reason;
    this.resetWindow(total, dropped);

    return {
      downgraded: true,
      fromTier,
      toTier,
      dropRatio,
      droppedDelta,
      reason,
    };
  }
}
