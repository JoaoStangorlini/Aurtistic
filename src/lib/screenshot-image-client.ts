// Este programa é um software livre (Licença AGPLv3)
import {
  TARGET_SCREENSHOT_MAX_DIMENSION,
  MAX_SINGLE_IMAGE_BYTES,
} from './screenshot-task-parser';

export interface CompressedScreenshot {
  id: string;
  name: string;
  mimeType: string;
  base64: string;
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

export function computeTargetDimensions(
  width: number,
  height: number,
  maxDimension: number = TARGET_SCREENSHOT_MAX_DIMENSION
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 1, height: 1 };
  }
  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function estimateBase64Bytes(base64: string): number {
  const clean = base64.replace(/\s+/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

function dataUrlToParts(dataUrl: string): { mimeType: string; base64: string; bytes: number } {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('Falha ao codificar imagem comprimida.');
  }
  const mimeType = match[1];
  const base64 = match[2];
  return { mimeType, base64, bytes: estimateBase64Bytes(base64) };
}

function loadImageElement(file: File): Promise<{ img: HTMLImageElement; revoke: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, revoke: () => URL.revokeObjectURL(url) });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Não foi possível ler a imagem "${file.name || 'colada'}".`));
    };
    img.src = url;
  });
}

export async function compressScreenshotFile(
  file: File,
  options?: { maxDimension?: number; quality?: number }
): Promise<CompressedScreenshot> {
  if (!file.type.startsWith('image/')) {
    throw new Error(`"${file.name || 'Arquivo'}" não é uma imagem suportada.`);
  }

  const maxDimension = options?.maxDimension ?? TARGET_SCREENSHOT_MAX_DIMENSION;
  let quality = options?.quality ?? 0.82;
  const { img, revoke } = await loadImageElement(file);

  try {
    const target = computeTargetDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height, maxDimension);
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexto 2D indisponível para comprimir imagem.');
    }
    ctx.drawImage(img, 0, 0, target.width, target.height);

    let best = dataUrlToParts(canvas.toDataURL('image/webp', quality));
    if (best.mimeType !== 'image/webp') {
      best = dataUrlToParts(canvas.toDataURL('image/jpeg', quality));
    }

    // Se ainda passar do limite unitário, reduz qualidade progressivamente
    while (best.bytes > MAX_SINGLE_IMAGE_BYTES && quality > 0.45) {
      quality = Number((quality - 0.12).toFixed(2));
      const retry = dataUrlToParts(canvas.toDataURL(best.mimeType, quality));
      best = retry;
    }

    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name || 'print-whatsapp.webp',
      mimeType: best.mimeType,
      base64: best.base64,
      dataUrl: `data:${best.mimeType};base64,${best.base64}`,
      originalBytes: file.size,
      compressedBytes: best.bytes,
      width: target.width,
      height: target.height,
    };
  } finally {
    revoke();
  }
}
