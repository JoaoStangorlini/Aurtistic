// Este programa é um software livre (Licença AGPLv3)
// Motor puro de formatos canônicos do Canvas Studio (M7A):
// - Teto seguro de 1440px no maior lado durante a edição
// - Formatos sociais (1:1, 4:5, 9:16, 16:9) + Poster A3/A4 + Panfleto Frente/Verso + Trifold + Custom (mm/cm/px)
// - Regras de página única (`insta_imagem`, `poster`, `a3`) vs Frente/Verso (`panfleto`, máx. 2)

import type {
  AspectDimension,
  AspectRatioKey,
  StudioCanvasFormatMeta,
  StudioCustomUnit,
  StudioOrientation,
} from '@/components/organizacoes/studio/types';
import type { StudioProjectType } from '@/types/studio-projects';

export const STUDIO_EDITOR_MAX_SIDE_PX = 1440;
const MM_PER_INCH = 25.4;
const PRINT_DPI = 300;
const SCREEN_DPI = 96;

export const LEGACY_ASPECT_DIMENSIONS: Record<
  '1:1' | '4:5' | '9:16' | '16:9',
  AspectDimension
> = {
  '1:1': { width: 1080, height: 1080, label: '1:1 Feed', cssAspect: '1 / 1' },
  '4:5': { width: 1080, height: 1350, label: '4:5 Retrato', cssAspect: '4 / 5' },
  '9:16': { width: 1080, height: 1920, label: '9:16 Reels/Story', cssAspect: '9 / 16' },
  '16:9': { width: 1920, height: 1080, label: '16:9 Paisagem', cssAspect: '16 / 9' },
};

export interface ResolvedCanvasDimensions {
  aspectRatio: AspectRatioKey;
  orientation: StudioOrientation;
  /** Dimensões de edição no Canvas DOM (maior lado limitado a 1440px). */
  editWidth: number;
  editHeight: number;
  /** Dimensões alvo de exportação 1x em pixels. */
  exportWidth: number;
  exportHeight: number;
  /** Dimensões físicas em milímetros para o PDF vetorial/híbrido (jsPDF). */
  pageMmWidth: number;
  pageMmHeight: number;
  trifoldEnabled: boolean;
  bleedMm: number;
  bleedRatioX: number;
  bleedRatioY: number;
  label: string;
  cssAspect: string;
  isSinglePageOnly: boolean;
  maxSlides: number | null;
}

export function mmToPrintPx(mm: number): number {
  return Math.round((Math.max(10, mm) * PRINT_DPI) / MM_PER_INCH);
}

export function pxToMm(px: number, dpi = PRINT_DPI): number {
  return Number(((Math.max(1, px) * MM_PER_INCH) / dpi).toFixed(2));
}

export function capDimensionsToMaxSide(
  width: number,
  height: number,
  maxSide = STUDIO_EDITOR_MAX_SIDE_PX
): { width: number; height: number } {
  const safeW = Math.max(120, Math.round(width));
  const safeH = Math.max(120, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxSide) {
    return { width: safeW, height: safeH };
  }
  const scale = maxSide / longest;
  return {
    width: Math.max(120, Math.round(safeW * scale)),
    height: Math.max(120, Math.round(safeH * scale)),
  };
}

export function convertCustomValueToPx(value: number, unit: StudioCustomUnit): number {
  const safeVal = Number.isFinite(value) && value > 0 ? value : 1080;
  if (unit === 'mm') return Math.max(200, Math.min(7200, mmToPrintPx(safeVal)));
  if (unit === 'cm') return Math.max(200, Math.min(7200, mmToPrintPx(safeVal * 10)));
  return Math.max(200, Math.min(7200, Math.round(safeVal)));
}

export function convertCustomValueToMm(value: number, unit: StudioCustomUnit): number {
  const safeVal = Number.isFinite(value) && value > 0 ? value : 1080;
  if (unit === 'mm') return Math.max(20, Math.min(1500, Number(safeVal.toFixed(2))));
  if (unit === 'cm') return Math.max(20, Math.min(1500, Number((safeVal * 10).toFixed(2))));
  return Math.max(20, Math.min(1500, pxToMm(safeVal, SCREEN_DPI)));
}

export function getDefaultOrientationForAspect(
  aspectRatio: AspectRatioKey,
  trifoldEnabled?: boolean
): StudioOrientation {
  if (aspectRatio === '16:9') return 'landscape';
  if (aspectRatio === 'panfleto' && trifoldEnabled) return 'landscape';
  return 'portrait';
}

export function getSlidePageLimit(
  aspectRatio: AspectRatioKey,
  projectType?: StudioProjectType | string | null
): number | null {
  if (projectType === 'insta_imagem' || projectType === 'poster' || aspectRatio === 'a3') {
    return 1;
  }
  if (aspectRatio === 'panfleto' || projectType === 'panfleto') {
    return 2;
  }
  return null;
}

export function resolveCanvasDimensions(
  aspectRatio: AspectRatioKey,
  meta?: StudioCanvasFormatMeta | null,
  projectType?: StudioProjectType | string | null
): ResolvedCanvasDimensions {
  const trifoldEnabled = Boolean(meta?.trifoldEnabled && aspectRatio === 'panfleto');
  const orientation: StudioOrientation =
    meta?.orientation || getDefaultOrientationForAspect(aspectRatio, trifoldEnabled);

  let baseW = 1080;
  let baseH = 1080;
  let mmW = 210;
  let mmH = 210;
  let label = '1:1 Feed';

  switch (aspectRatio) {
    case '1:1': {
      baseW = 1080;
      baseH = 1080;
      mmW = 210;
      mmH = 210;
      label = '1:1 Feed';
      break;
    }
    case '4:5': {
      baseW = 1080;
      baseH = 1350;
      mmW = 210;
      mmH = 262.5;
      label = '4:5 Retrato';
      break;
    }
    case '9:16': {
      baseW = 1080;
      baseH = 1920;
      mmW = 135;
      mmH = 240;
      label = '9:16 Stories';
      break;
    }
    case '16:9': {
      baseW = 1080;
      baseH = 1920;
      mmW = 135;
      mmH = 240;
      label = '16:9 Paisagem';
      break;
    }
    case 'a4': {
      mmW = 210;
      mmH = 297;
      baseW = mmToPrintPx(mmW);
      baseH = mmToPrintPx(mmH);
      label = 'Poster A4';
      break;
    }
    case 'a3': {
      mmW = 297;
      mmH = 420;
      baseW = mmToPrintPx(mmW);
      baseH = mmToPrintPx(mmH);
      label = 'Poster A3';
      break;
    }
    case 'panfleto': {
      mmW = 210;
      mmH = 297;
      baseW = mmToPrintPx(mmW);
      baseH = mmToPrintPx(mmH);
      label = trifoldEnabled ? 'Panfleto Trifold' : 'Panfleto A4';
      break;
    }
    case 'custom': {
      const unit: StudioCustomUnit = meta?.customUnit || 'px';
      const rawW = meta?.customWidth ?? 1200;
      const rawH = meta?.customHeight ?? 1500;
      baseW = convertCustomValueToPx(rawW, unit);
      baseH = convertCustomValueToPx(rawH, unit);
      mmW = convertCustomValueToMm(rawW, unit);
      mmH = convertCustomValueToMm(rawH, unit);
      label = `Custom (${rawW}×${rawH}${unit})`;
      break;
    }
  }

  // Aplica orientação Retrato/Paisagem de maneira uniforme (para custom, respeita flip se explicitamente pedido)
  let exportWidth = baseW;
  let exportHeight = baseH;
  let pageMmWidth = mmW;
  let pageMmHeight = mmH;

  if (aspectRatio === 'custom') {
    const isCurrentlyPortrait = exportHeight >= exportWidth;
    if (
      (orientation === 'landscape' && isCurrentlyPortrait) ||
      (orientation === 'portrait' && !isCurrentlyPortrait)
    ) {
      [exportWidth, exportHeight] = [exportHeight, exportWidth];
      [pageMmWidth, pageMmHeight] = [pageMmHeight, pageMmWidth];
    }
  } else if (orientation === 'landscape') {
    const longPx = Math.max(baseW, baseH);
    const shortPx = Math.min(baseW, baseH);
    const longMm = Math.max(mmW, mmH);
    const shortMm = Math.min(mmW, mmH);
    exportWidth = longPx;
    exportHeight = shortPx;
    pageMmWidth = longMm;
    pageMmHeight = shortMm;
  } else {
    const longPx = Math.max(baseW, baseH);
    const shortPx = Math.min(baseW, baseH);
    const longMm = Math.max(mmW, mmH);
    const shortMm = Math.min(mmW, mmH);
    exportWidth = shortPx;
    exportHeight = longPx;
    pageMmWidth = shortMm;
    pageMmHeight = longMm;
  }

  const capped = capDimensionsToMaxSide(exportWidth, exportHeight, STUDIO_EDITOR_MAX_SIDE_PX);
  const defaultBleed =
    aspectRatio === 'a4' || aspectRatio === 'a3' || aspectRatio === 'panfleto' ? 3 : 0;
  const bleedMm =
    typeof meta?.bleedMm === 'number' && meta.bleedMm >= 0
      ? Math.min(20, meta.bleedMm)
      : defaultBleed;

  const bleedRatioX = pageMmWidth > 0 ? Math.min(0.15, bleedMm / pageMmWidth) : 0;
  const bleedRatioY = pageMmHeight > 0 ? Math.min(0.15, bleedMm / pageMmHeight) : 0;
  const maxSlides = getSlidePageLimit(aspectRatio, projectType);

  return {
    aspectRatio,
    orientation,
    editWidth: capped.width,
    editHeight: capped.height,
    exportWidth,
    exportHeight,
    pageMmWidth: Number(pageMmWidth.toFixed(2)),
    pageMmHeight: Number(pageMmHeight.toFixed(2)),
    trifoldEnabled,
    bleedMm,
    bleedRatioX,
    bleedRatioY,
    label,
    cssAspect: `${capped.width} / ${capped.height}`,
    isSinglePageOnly: maxSlides === 1,
    maxSlides,
  };
}
