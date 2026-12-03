// Este programa é um software livre (Licença AGPLv3)
// Segmentação Inteligente (Assunto / Fundo) com @imgly/background-removal + Blindagem Mobile + Fallback 2D

import { loadImageElement, removeSolidBackground2D } from './background-removal';

const MAX_INFERENCE_DIM = 1024;
const SEG_DB_NAME = 'aurtistic_smart_seg_v1';
const SEG_STORE_NAME = 'mask_cache';

export type SmartSegmentationTarget = 'subject' | 'background';

export interface SmartSegmentationOptions {
  target?: SmartSegmentationTarget;
  signal?: AbortSignal;
  onProgress?: (pct: number, stage: string) => void;
}

export interface SmartSegmentationResult {
  ok: true;
  maskBlob: Blob;
  maskDataUrl: string;
  width: number;
  height: number;
  usedFallback: boolean;
}

export type SmartSegmentationOutcome =
  | SmartSegmentationResult
  | { ok: false; aborted?: boolean; error: string };

function openSegCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !window.indexedDB) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(SEG_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SEG_STORE_NAME)) {
          db.createObjectStore(SEG_STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function getCachedMask(key: string): Promise<{ maskBlob: Blob; width: number; height: number } | null> {
  const db = await openSegCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SEG_STORE_NAME, 'readonly');
      const store = tx.objectStore(SEG_STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const row = req.result as { maskBlob?: Blob; width?: number; height?: number } | undefined;
        if (row?.maskBlob instanceof Blob) {
          resolve({ maskBlob: row.maskBlob, width: row.width || 800, height: row.height || 800 });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function setCachedMask(key: string, maskBlob: Blob, width: number, height: number): Promise<void> {
  const db = await openSegCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SEG_STORE_NAME, 'readwrite');
      const store = tx.objectStore(SEG_STORE_NAME);
      store.put({ key, maskBlob, width, height, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Falha ao ler máscara gerada.'));
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

async function downscaleImageForInference(img: HTMLImageElement): Promise<{
  blob: Blob;
  origW: number;
  origH: number;
}> {
  const origW = Math.max(1, img.naturalWidth || img.width || 1);
  const origH = Math.max(1, img.naturalHeight || img.height || 1);
  const scale = Math.min(1, MAX_INFERENCE_DIM / Math.max(origW, origH));
  const w = Math.max(1, Math.round(origW * scale));
  const h = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Contexto 2D indisponível para downscale.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Falha ao gerar blob para inferência.'))), 'image/png');
    });
    return { blob, origW, origH };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Converte o blob retornado pelo @imgly/background-removal (foreground RGBA ou alpha)
 * para uma máscara branca (#ffffff) com canal alpha suavizado na resolução original,
 * invertendo quando target === 'background'.
 */
async function upscaleAndNormalizeMask(
  segBlob: Blob,
  origW: number,
  origH: number,
  target: SmartSegmentationTarget
): Promise<{ maskBlob: Blob; maskDataUrl: string }> {
  const segUrl = URL.createObjectURL(segBlob);
  const outCanvas = document.createElement('canvas');
  try {
    const segImg = await loadImageElement(segUrl);
    outCanvas.width = origW;
    outCanvas.height = origH;
    const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
    if (!outCtx) throw new Error('Contexto 2D indisponível para upscale.');

    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(segImg, 0, 0, origW, origH);

    const imgData = outCtx.getImageData(0, 0, origW, origH);
    const d = imgData.data;
    const invert = target === 'background';
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3];
      d[i] = 255;
      d[i + 1] = 255;
      d[i + 2] = 255;
      d[i + 3] = invert ? 255 - a : a;
    }
    outCtx.putImageData(imgData, 0, 0);

    const maskBlob = await new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Falha ao codificar máscara PNG.'))), 'image/png');
    });
    const maskDataUrl = outCanvas.toDataURL('image/png');
    return { maskBlob, maskDataUrl };
  } finally {
    URL.revokeObjectURL(segUrl);
    outCanvas.width = 0;
    outCanvas.height = 0;
  }
}

export async function runSmartSegmentation(
  imageSrc: string,
  options: SmartSegmentationOptions = {}
): Promise<SmartSegmentationOutcome> {
  const target: SmartSegmentationTarget = options.target ?? 'subject';
  const { signal, onProgress } = options;

  if (signal?.aborted) {
    return { ok: false, aborted: true, error: 'Segmentação cancelada.' };
  }

  const cacheKey = `${target}::${imageSrc.slice(0, 240)}`;
  const cached = await getCachedMask(cacheKey);
  if (cached) {
    onProgress?.(100, 'Máscara recuperada do cache');
    const maskDataUrl = await blobToDataUrl(cached.maskBlob);
    return {
      ok: true,
      maskBlob: cached.maskBlob,
      maskDataUrl,
      width: cached.width,
      height: cached.height,
      usedFallback: false,
    };
  }

  let img: HTMLImageElement;
  try {
    onProgress?.(5, 'Carregando imagem...');
    img = await loadImageElement(imageSrc);
  } catch (err) {
    return { ok: false, error: (err as Error).message || 'Falha ao carregar imagem.' };
  }

  if (signal?.aborted) {
    return { ok: false, aborted: true, error: 'Segmentação cancelada.' };
  }

  const origW = Math.max(1, img.naturalWidth || img.width || 1);
  const origH = Math.max(1, img.naturalHeight || img.height || 1);

  try {
    onProgress?.(12, 'Preparando resolução mobile-safe (≤1024px)...');
    const { blob: inputBlob } = await downscaleImageForInference(img);

    if (signal?.aborted) {
      return { ok: false, aborted: true, error: 'Segmentação cancelada.' };
    }

    onProgress?.(20, 'Carregando motor neural WASM...');
    const { segmentForeground } = await import('@imgly/background-removal');

    if (signal?.aborted) {
      return { ok: false, aborted: true, error: 'Segmentação cancelada.' };
    }

    const segBlob = await segmentForeground(inputBlob, {
      model: 'isnet_quint8',
      device: 'cpu',
      proxyToWorker: false,
      fetchArgs: signal ? { signal } : undefined,
      output: { format: 'image/png', quality: 1 },
      progress: (_key: string, current: number, total: number) => {
        if (signal?.aborted) return;
        const ratio = total > 0 ? Math.min(1, current / total) : 0;
        const pct = Math.round(25 + ratio * 65);
        onProgress?.(pct, 'Segmentando assunto...');
      },
    });

    if (signal?.aborted) {
      return { ok: false, aborted: true, error: 'Segmentação cancelada.' };
    }

    onProgress?.(94, 'Refinando bordas...');
    const { maskBlob, maskDataUrl } = await upscaleAndNormalizeMask(segBlob, origW, origH, target);
    if (signal?.aborted) {
      return { ok: false, aborted: true, error: 'Segmentação cancelada.' };
    }
    await setCachedMask(cacheKey, maskBlob, origW, origH);
    onProgress?.(100, 'Concluído');

    return {
      ok: true,
      maskBlob,
      maskDataUrl,
      width: origW,
      height: origH,
      usedFallback: false,
    };
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      return { ok: false, aborted: true, error: 'Segmentação cancelada.' };
    }

    // Fallback local 2D caso WASM falhe (ex.: rede offline sem modelo em cache ou dispositivo restrito)
    onProgress?.(80, 'Aplicando fallback local 2D...');
    const fallback = removeSolidBackground2D(img, { tolerance: 36, feather: 14, sampleMode: 'edges' });
    if (!fallback.ok) {
      return { ok: false, error: fallback.error };
    }

    let finalDataUrl = fallback.maskDataUrl;
    if (target === 'background') {
      const fImg = await loadImageElement(fallback.maskDataUrl);
      const invCanvas = document.createElement('canvas');
      invCanvas.width = fImg.naturalWidth || origW;
      invCanvas.height = fImg.naturalHeight || origH;
      const invCtx = invCanvas.getContext('2d', { willReadFrequently: true });
      if (invCtx) {
        invCtx.drawImage(fImg, 0, 0);
        const id = invCtx.getImageData(0, 0, invCanvas.width, invCanvas.height);
        for (let i = 0; i < id.data.length; i += 4) {
          id.data[i] = 255;
          id.data[i + 1] = 255;
          id.data[i + 2] = 255;
          id.data[i + 3] = 255 - id.data[i + 3];
        }
        invCtx.putImageData(id, 0, 0);
        finalDataUrl = invCanvas.toDataURL('image/png');
      }
    }

    const maskBlob = await dataUrlToBlob(finalDataUrl);
    onProgress?.(100, 'Concluído (fallback 2D)');
    return {
      ok: true,
      maskBlob,
      maskDataUrl: finalDataUrl,
      width: origW,
      height: origH,
      usedFallback: true,
    };
  }
}

const hydratedMaskObjectUrls = new Map<string, string>();

export async function hydrateMaskUrlFromCache(assetId: string): Promise<string | null> {
  if (!assetId) return null;
  const existing = hydratedMaskObjectUrls.get(assetId);
  if (existing) return existing;
  const cached = await getCachedMask(assetId);
  if (!cached || typeof URL === 'undefined') return null;
  const url = URL.createObjectURL(cached.maskBlob);
  hydratedMaskObjectUrls.set(assetId, url);
  return url;
}

export async function createMaskThumbnail(srcOrBlob: string | Blob): Promise<string | undefined> {
  if (typeof document === 'undefined') return undefined;
  let objectUrl: string | null = null;
  try {
    const src = typeof srcOrBlob === 'string' ? srcOrBlob : (objectUrl = URL.createObjectURL(srcOrBlob));
    const img = await loadImageElement(src);
    const size = 40;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.fillStyle = '#111111';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, 0, 0, size, size);
    return canvas.toDataURL('image/png');
  } catch {
    return undefined;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

export async function persistMaskBlobToVault(input: {
  maskId: string;
  maskBlob: Blob;
  fallbackDataUrl: string;
  organizationId?: string | null;
  adapter?: {
    projects?: {
      issueMediaSession?: (args: { organizationId: string }) => Promise<{
        ok?: boolean;
        writeTicket?: string;
        serverUrl?: string;
      }>;
    };
    platform?: {
      uploadTenantFileChunked?: (args: Record<string, unknown>) => Promise<{
        item?: { relativePath: string; name?: string };
      }>;
    };
  } | null;
}): Promise<{
  assetId: string;
  vaultRelativePath?: string;
  resolvedUrl: string;
  localMaskDataUrl?: string;
}> {
  const assetId = `mask_${input.maskId}`;
  await setCachedMask(assetId, input.maskBlob, 800, 800);
  const objectUrl = typeof URL !== 'undefined' ? URL.createObjectURL(input.maskBlob) : input.fallbackDataUrl;

  const orgId = typeof input.organizationId === 'string' ? input.organizationId.trim() : '';
  if (
    orgId &&
    input.adapter?.projects?.issueMediaSession &&
    input.adapter?.platform?.uploadTenantFileChunked
  ) {
    try {
      const session = await input.adapter.projects.issueMediaSession({ organizationId: orgId });
      if (session?.ok && session.writeTicket && session.serverUrl) {
        const file = new File([input.maskBlob], `${assetId}.png`, { type: 'image/png' });
        const uploadRes = await input.adapter.platform.uploadTenantFileChunked({
          file,
          folderPath: '.studio-assets/masks',
          ticket: session.writeTicket,
          serverUrl: session.serverUrl,
          overwrite: true,
        });
        const relPath = uploadRes?.item?.relativePath;
        if (relPath) {
          return {
            assetId,
            vaultRelativePath: relPath,
            resolvedUrl: objectUrl,
          };
        }
      }
    } catch {
      // Fallback para cache local IDB se edge estiver offline
    }
  }

  return {
    assetId,
    resolvedUrl: objectUrl,
    localMaskDataUrl: input.fallbackDataUrl,
  };
}
