// Este programa é um software livre (Licença AGPLv3)
import { zipSync } from 'fflate';
import type {
  StudioSlide,
  AspectRatioKey,
  StudioCanvasFormatMeta,
  StudioTextLayer,
  StudioMathLayer,
} from '../components/types';
import type { StudioProjectType } from '../types/studio-projects';
import { resolveCanvasDimensions } from './canvas-formats';
import { renderSlideToCanvas, preloadSlideAssets } from './canvas-renderer';
import {
  parseMarkdownBlockLine,
  tokenizeMarkdownAndLatexLine,
  type BlockKind,
} from './md-latex-tokenizer';
import { layoutLatexFormula, renderLatexFormula } from './latex-canvas-renderer';
import type { OrgBrandTokens } from './org-brand-tokens';

export type StudioExportFormat = 'png' | 'webp' | 'jpeg';

const PT_PER_MM = 72 / 25.4;
const MAX_RASTER_EXPORT_SIDE_PX = 4961; // Suporta até Poster A3 300 DPI (3508×4961) com segurança

const PDF_TAG_COLOR_MAP: Record<string, string> = {
  r: '#ff1e1e',
  b: '#0066ff',
  g: '#00ff44',
  y: '#ffcc00',
  c: '#06b6d4',
  p: '#9d4edd',
  w: '#ffffff',
};

const IDV_TAG_DETECTION_RE = /\[([rbgypcw]):([^\]]+)\]/i;
const IDV_ACCENT_DETECTION_RE = /\*[^*]+\*/;

export interface PdfVfsFontTarget {
  addFileToVFS: (fileName: string, data: string) => unknown;
  addFont: (postScriptName: string, fontName: string, fontStyle: string) => unknown;
}

export interface PdfFontSpec {
  familyKey: string;
  pdfFamily: string;
  style: 'normal' | 'bold' | 'italic' | 'bolditalic';
  vfsFileName: string;
  urls: string[];
}

export const IDV_TTF_FONT_REGISTRY: readonly PdfFontSpec[] = [
  {
    familyKey: 'inter',
    pdfFamily: 'IDVInter',
    style: 'normal',
    vfsFileName: 'Inter-Regular.ttf',
    urls: [
      '/fonts/idv/Inter-Regular.ttf',
      'https://cdn.jsdelivr.net/fontsource/fonts/inter@latest/latin-400-normal.ttf',
    ],
  },
  {
    familyKey: 'inter',
    pdfFamily: 'IDVInter',
    style: 'bold',
    vfsFileName: 'Inter-Bold.ttf',
    urls: [
      '/fonts/idv/Inter-Bold.ttf',
      'https://cdn.jsdelivr.net/fontsource/fonts/inter@latest/latin-700-normal.ttf',
    ],
  },
  {
    familyKey: 'orbitron',
    pdfFamily: 'IDVOrbitron',
    style: 'bold',
    vfsFileName: 'Orbitron-Bold.ttf',
    urls: [
      '/fonts/idv/Orbitron-Bold.ttf',
      'https://cdn.jsdelivr.net/fontsource/fonts/orbitron@latest/latin-700-normal.ttf',
    ],
  },
  {
    familyKey: 'space-grotesk',
    pdfFamily: 'IDVSpaceGrotesk',
    style: 'bold',
    vfsFileName: 'SpaceGrotesk-Bold.ttf',
    urls: [
      '/fonts/idv/SpaceGrotesk-Bold.ttf',
      'https://cdn.jsdelivr.net/fontsource/fonts/space-grotesk@latest/latin-700-normal.ttf',
    ],
  },
  {
    familyKey: 'jetbrains-mono',
    pdfFamily: 'IDVJetBrainsMono',
    style: 'bold',
    vfsFileName: 'JetBrainsMono-Bold.ttf',
    urls: [
      '/fonts/idv/JetBrainsMono-Bold.ttf',
      'https://cdn.jsdelivr.net/fontsource/fonts/jetbrains-mono@latest/latin-700-normal.ttf',
    ],
  },
  {
    familyKey: 'open-sans',
    pdfFamily: 'IDVOpenSans',
    style: 'normal',
    vfsFileName: 'OpenSans-Regular.ttf',
    urls: [
      '/fonts/idv/OpenSans-Regular.ttf',
      'https://cdn.jsdelivr.net/fontsource/fonts/open-sans@latest/latin-400-normal.ttf',
    ],
  },
  {
    familyKey: 'plus-jakarta-sans',
    pdfFamily: 'IDVPlusJakartaSans',
    style: 'bold',
    vfsFileName: 'PlusJakartaSans-Bold.ttf',
    urls: [
      '/fonts/idv/PlusJakartaSans-Bold.ttf',
      'https://cdn.jsdelivr.net/fontsource/fonts/plus-jakarta-sans@latest/latin-700-normal.ttf',
    ],
  },
] as const;

const fontBase64MemoryCache = new Map<string, string | null>();

function formatToMime(format: StudioExportFormat): string {
  if (format === 'webp') return 'image/webp';
  if (format === 'jpeg') return 'image/jpeg';
  return 'image/png';
}

function formatToExt(format: StudioExportFormat): string {
  return format === 'jpeg' ? 'jpg' : format;
}

async function ensureFontsReady(): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Ignora erro de fonte externa e segue exportação
    }
  }
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function isValidTrueTypeOrOpenType(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 128) return false;
  const view = new DataView(buf);
  const tag = view.getUint32(0, false);
  // 0x00010000 (TTF), 0x4F54544F ('OTTO' OpenType), 0x74727565 ('true')
  return tag === 0x00010000 || tag === 0x4f54544f || tag === 0x74727565;
}

function extractFamilyKeysForBrand(tokens?: OrgBrandTokens): string[] {
  const raw = `${tokens?.fontDisplay || ''} ${tokens?.fontBody || ''}`.toLowerCase();
  const keys = new Set<string>(['inter']);
  if (raw.includes('orbitron')) keys.add('orbitron');
  if (raw.includes('space grotesk')) keys.add('space-grotesk');
  if (raw.includes('jetbrains')) keys.add('jetbrains-mono');
  if (raw.includes('open sans')) keys.add('open-sans');
  if (raw.includes('jakarta')) keys.add('plus-jakarta-sans');
  return Array.from(keys);
}

export function matchIdvPdfFamily(fontFamilyCss?: string | null): {
  registeredPdfFamily: string;
  fallbackPdfFamily: 'helvetica' | 'courier' | 'times';
} {
  const raw = String(fontFamilyCss || '').toLowerCase();
  if (raw.includes('orbitron')) {
    return { registeredPdfFamily: 'IDVOrbitron', fallbackPdfFamily: 'helvetica' };
  }
  if (raw.includes('space grotesk')) {
    return { registeredPdfFamily: 'IDVSpaceGrotesk', fallbackPdfFamily: 'helvetica' };
  }
  if (raw.includes('jetbrains') || raw.includes('mono') || raw.includes('courier')) {
    return { registeredPdfFamily: 'IDVJetBrainsMono', fallbackPdfFamily: 'courier' };
  }
  if (raw.includes('open sans')) {
    return { registeredPdfFamily: 'IDVOpenSans', fallbackPdfFamily: 'helvetica' };
  }
  if (raw.includes('jakarta')) {
    return { registeredPdfFamily: 'IDVPlusJakartaSans', fallbackPdfFamily: 'helvetica' };
  }
  if (raw.includes('serif') && !raw.includes('sans')) {
    return { registeredPdfFamily: 'times', fallbackPdfFamily: 'times' };
  }
  return { registeredPdfFamily: 'IDVInter', fallbackPdfFamily: 'helvetica' };
}

/**
 * Registra fontes TTF da Identidade Visual da organização no VFS do jsPDF (`addFileToVFS`/`addFont`).
 * Nunca lança erro caso esteja offline; retorna os estilos efetivamente registrados.
 */
export async function registerOrgIdvFontsInPdf(
  pdfDoc: PdfVfsFontTarget,
  tokens?: OrgBrandTokens,
  options?: {
    fetcher?: (url: string) => Promise<ArrayBuffer | null>;
  }
): Promise<Set<string>> {
  const targetKeys = new Set(extractFamilyKeysForBrand(tokens));
  const registered = new Set<string>();

  const defaultFetcher = async (url: string): Promise<ArrayBuffer | null> => {
    if (typeof fetch !== 'function') return null;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) return null;
      return await res.arrayBuffer();
    } catch {
      return null;
    }
  };
  const fetchBytes = options?.fetcher || defaultFetcher;

  for (const spec of IDV_TTF_FONT_REGISTRY) {
    if (!targetKeys.has(spec.familyKey)) continue;

    let base64 = fontBase64MemoryCache.get(spec.vfsFileName);
    if (base64 === undefined) {
      let resolved: string | null = null;
      for (const url of spec.urls) {
        const buf = await fetchBytes(url);
        if (buf && isValidTrueTypeOrOpenType(buf)) {
          resolved = arrayBufferToBase64(buf);
          break;
        }
      }
      fontBase64MemoryCache.set(spec.vfsFileName, resolved);
      base64 = resolved;
    }

    if (base64) {
      try {
        pdfDoc.addFileToVFS(spec.vfsFileName, base64);
        pdfDoc.addFont(spec.vfsFileName, spec.pdfFamily, spec.style);
        registered.add(`${spec.pdfFamily}:${spec.style}`);
      } catch {
        // Fallback automático para fontes padrão PDF
      }
    }
  }

  return registered;
}

function hexToRgbTuple(hex?: string | null): [number, number, number] {
  const clean = String(hex || '').trim().replace('#', '');
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [255, 255, 255];
}

function blockScaleForPdf(kind: BlockKind): number {
  if (kind === 'h1') return 1.55;
  if (kind === 'h2') return 1.32;
  if (kind === 'h3') return 1.16;
  return 1;
}

/**
 * Regra V3-Q13: rasteriza camada de texto apenas quando há brilho neon pesado (`glowIntensity > 0.9`)
 * e a camada possui efeito luminoso ativo (título, tags [r:]/[b:]/etc., *destaque* ou shadowBlur alto).
 */
export function shouldRasterizeTextLayerNeonGlow(
  layer: StudioTextLayer,
  tokens?: OrgBrandTokens
): boolean {
  const glow = tokens?.glowIntensity ?? 0;
  if (glow <= 0.9) return false;
  const txt = layer.text || '';
  const hasColoredTagsOrAccent =
    IDV_TAG_DETECTION_RE.test(txt) || IDV_ACCENT_DETECTION_RE.test(txt);
  const isGlowingTitle = layer.textKind === 'title' && !layer.color;
  const hasHeavyShadow = (layer.shadowBlur ?? 0) >= 12;
  return hasColoredTagsOrAccent || isGlowingTitle || hasHeavyShadow;
}

function renderLatexHighResDataUrl(
  latex: string,
  fontSizePx: number,
  color: string,
  scale = 4
): { dataUrl: string; widthPx: number; heightPx: number } | null {
  if (typeof document === 'undefined') return null;
  const probe = document.createElement('canvas');
  const probeCtx = probe.getContext('2d');
  if (!probeCtx) return null;

  const metrics = layoutLatexFormula(probeCtx, latex, fontSizePx);
  const pad = Math.max(8, Math.round(fontSizePx * 0.25));
  const logicalW = Math.max(24, Math.ceil(metrics.width + pad * 2));
  const logicalH = Math.max(24, Math.ceil(metrics.ascent + metrics.descent + pad * 2));

  const off = document.createElement('canvas');
  off.width = Math.min(2048, Math.round(logicalW * scale));
  off.height = Math.min(2048, Math.round(logicalH * scale));
  const ctx = off.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, off.width, off.height);
  ctx.scale(scale, scale);
  renderLatexFormula(ctx, latex, pad, pad + metrics.ascent, fontSizePx, color, 'left');

  return {
    dataUrl: off.toDataURL('image/png'),
    widthPx: logicalW,
    heightPx: logicalH,
  };
}

function getEffectiveSlideExportSize(
  slide: StudioSlide,
  aspectRatio: AspectRatioKey,
  scale: number,
  formatMeta?: StudioCanvasFormatMeta | null,
  projectType?: StudioProjectType | string | null
) {
  const resolved = resolveCanvasDimensions(
    slide.aspectRatio || aspectRatio,
    slide.formatMeta || formatMeta,
    projectType
  );
  const desiredW = Math.round(resolved.exportWidth * scale);
  const desiredH = Math.round(resolved.exportHeight * scale);
  const maxSide = Math.max(desiredW, desiredH);
  const clampRatio =
    maxSide > MAX_RASTER_EXPORT_SIDE_PX ? MAX_RASTER_EXPORT_SIDE_PX / maxSide : 1;

  return {
    resolved,
    pixelW: Math.max(120, Math.round(desiredW * clampRatio)),
    pixelH: Math.max(120, Math.round(desiredH * clampRatio)),
  };
}

function renderSlideIntoOffscreen(
  off: HTMLCanvasElement,
  slide: StudioSlide,
  aspectRatio: AspectRatioKey,
  scale: number,
  format: StudioExportFormat,
  tokens?: OrgBrandTokens,
  options?: {
    formatMeta?: StudioCanvasFormatMeta | null;
    projectType?: StudioProjectType | string | null;
    skipLayerIds?: ReadonlySet<string>;
    skipBrandBadge?: boolean;
  }
): boolean {
  const { resolved, pixelW, pixelH } = getEffectiveSlideExportSize(
    slide,
    aspectRatio,
    scale,
    options?.formatMeta,
    options?.projectType
  );
  off.width = pixelW;
  off.height = pixelH;
  const ctx = off.getContext('2d');
  if (!ctx) return false;

  ctx.clearRect(0, 0, off.width, off.height);
  if (format === 'jpeg') {
    ctx.fillStyle = slide.backgroundColor || '#0A0D14';
    ctx.fillRect(0, 0, off.width, off.height);
  }

  ctx.save();
  const scaleX = off.width / Math.max(1, resolved.editWidth);
  const scaleY = off.height / Math.max(1, resolved.editHeight);
  if (scaleX !== 1 || scaleY !== 1) {
    ctx.scale(scaleX, scaleY);
  }
  renderSlideToCanvas(ctx, slide, resolved.editWidth, resolved.editHeight, tokens, {
    skipLayerIds: options?.skipLayerIds,
    skipBrandBadge: options?.skipBrandBadge,
  });
  ctx.restore();
  return true;
}

export async function exportSlideToBlob(
  slide: StudioSlide,
  aspectRatio: AspectRatioKey,
  options: {
    format?: StudioExportFormat;
    quality?: number;
    scale?: number;
    tokens?: OrgBrandTokens;
    reusableCanvas?: HTMLCanvasElement;
    formatMeta?: StudioCanvasFormatMeta | null;
    projectType?: StudioProjectType | string | null;
  } = {}
): Promise<Blob | null> {
  await ensureFontsReady();
  await preloadSlideAssets(slide);
  const format = options.format ?? 'png';
  const scale = options.scale ?? 1;
  const quality = Math.max(0.6, Math.min(1, options.quality ?? 0.92));
  const off = options.reusableCanvas ?? document.createElement('canvas');

  const ok = renderSlideIntoOffscreen(off, slide, aspectRatio, scale, format, options.tokens, {
    formatMeta: options.formatMeta,
    projectType: options.projectType,
  });
  if (!ok) return null;

  const mime = formatToMime(format);
  return new Promise<Blob | null>((resolve) => {
    off.toBlob((blob) => resolve(blob), mime, format === 'png' ? undefined : quality);
  });
}

export async function exportSingleSlideDownload(
  slide: StudioSlide,
  slideIndex: number,
  aspectRatio: AspectRatioKey,
  options: {
    orgSlug: string;
    format: StudioExportFormat;
    quality: number;
    scale: 1 | 2;
    tokens?: OrgBrandTokens;
    formatMeta?: StudioCanvasFormatMeta | null;
    projectType?: StudioProjectType | string | null;
  }
): Promise<void> {
  const blob = await exportSlideToBlob(slide, aspectRatio, options);
  if (!blob) {
    throw new Error(
      'Não foi possível renderizar o slide (verifique CORS das imagens ou reduza a escala para 1x).'
    );
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const ext = formatToExt(options.format);
  a.href = url;
  a.download = `${options.orgSlug}-slide-${String(slideIndex + 1).padStart(2, '0')}-${options.scale}x.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

export async function exportCarouselToZip(
  slides: StudioSlide[],
  aspectRatio: AspectRatioKey,
  options: {
    orgSlug: string;
    format: StudioExportFormat;
    quality: number;
    scale: 1 | 2;
    tokens?: OrgBrandTokens;
    formatMeta?: StudioCanvasFormatMeta | null;
    projectType?: StudioProjectType | string | null;
    onProgress?: (current: number, total: number) => void;
  }
): Promise<void> {
  await ensureFontsReady();
  const reusableCanvas = document.createElement('canvas');
  const files: Record<string, Uint8Array> = {};
  const ext = formatToExt(options.format);

  for (let i = 0; i < slides.length; i++) {
    options.onProgress?.(i + 1, slides.length);
    await new Promise((r) => setTimeout(r, 0));

    const blob = await exportSlideToBlob(slides[i], aspectRatio, {
      format: options.format,
      quality: options.quality,
      scale: options.scale,
      tokens: options.tokens,
      reusableCanvas,
      formatMeta: options.formatMeta,
      projectType: options.projectType,
    });
    if (!blob) {
      reusableCanvas.width = 0;
      reusableCanvas.height = 0;
      throw new Error(
        `Falha ao gerar o slide ${i + 1} (verifique CORS ou tente resolução 1x).`
      );
    }

    const buf = await blob.arrayBuffer();
    const filename = `${options.orgSlug}-slide-${String(i + 1).padStart(2, '0')}.${ext}`;
    files[filename] = new Uint8Array(buf);
  }

  reusableCanvas.width = 0;
  reusableCanvas.height = 0;

  const zipped = zipSync(files, { level: 6 });
  const zipBuffer = zipped.buffer.slice(
    zipped.byteOffset,
    zipped.byteOffset + zipped.byteLength
  ) as ArrayBuffer;
  const zipBlob = new Blob([zipBuffer], { type: 'application/zip' });
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${options.orgSlug}-carrossel-${options.scale}x.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

export function exportSlideToPngDataUrl(
  slide: StudioSlide,
  aspectRatio: AspectRatioKey,
  scale = 1,
  tokens?: OrgBrandTokens,
  options?: {
    formatMeta?: StudioCanvasFormatMeta | null;
    projectType?: StudioProjectType | string | null;
    skipLayerIds?: ReadonlySet<string>;
    skipBrandBadge?: boolean;
  }
): string {
  const off = document.createElement('canvas');
  const ok = renderSlideIntoOffscreen(off, slide, aspectRatio, scale, 'png', tokens, options);
  if (!ok) return '';
  return off.toDataURL('image/png', 0.95);
}

function drawVectorTextLayerOnPdfPage(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  doc: any,
  layer: StudioTextLayer,
  slide: StudioSlide,
  dims: ReturnType<typeof resolveCanvasDimensions>,
  registeredFonts: Set<string>,
  tokens?: OrgBrandTokens
): void {
  const mmPerEditPxX = dims.pageMmWidth / Math.max(1, dims.editWidth);
  const mmPerEditPxY = dims.pageMmHeight / Math.max(1, dims.editHeight);

  const boxLeftMm = layer.x * dims.pageMmWidth;
  const boxTopMm = layer.y * dims.pageMmHeight;
  const boxWidthMm = layer.width * dims.pageMmWidth;
  const boxHeightMm = layer.height * dims.pageMmHeight;
  const boxCenterMm = boxLeftMm + boxWidthMm / 2;
  const boxRightMm = boxLeftMm + boxWidthMm;

  if (layer.pillBgOpacity && layer.pillBgOpacity > 0) {
    const [pr, pg, pb] = hexToRgbTuple(layer.pillBgColor || '#1F9FCF');
    doc.setFillColor(pr, pg, pb);
    const padX = 12 * mmPerEditPxX;
    const padY = 8 * mmPerEditPxY;
    const radiusMm = 18 * mmPerEditPxX;
    doc.roundedRect(
      boxLeftMm - padX,
      boxTopMm - padY,
      boxWidthMm + padX * 2,
      boxHeightMm + padY * 2,
      radiusMm,
      radiusMm,
      'F'
    );
  }

  let processed = (layer.text || '')
    .replace(/\{TITULO\}/g, slide.title || '')
    .replace(/\{ORG\}/g, tokens?.displayName || tokens?.badgeTag || '');
  if (layer.uppercase) processed = processed.toUpperCase();
  processed = processed.replace(/\{([A-Z0-9_]+)\}/g, '[y:{$1}]');
  if (!processed.trim()) return;

  const isTitle = layer.textKind === 'title';
  const defaultColorHex =
    layer.color || (isTitle ? '#ffffff' : tokens?.textPrimary || '#ffffff');
  const accentHex = tokens?.accents?.[0] || tokens?.secondaryColor || '#ffcc00';
  const lineHeightMult = layer.lineHeight || 1.24;

  const selectPdfFont = (familyCss: string | undefined, bold: boolean, italic: boolean) => {
    const matched = matchIdvPdfFamily(familyCss);
    const styleKey: 'normal' | 'bold' | 'italic' | 'bolditalic' =
      bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal';
    if (registeredFonts.has(`${matched.registeredPdfFamily}:${styleKey}`)) {
      doc.setFont(matched.registeredPdfFamily, styleKey);
      return;
    }
    if (bold && registeredFonts.has(`${matched.registeredPdfFamily}:bold`)) {
      doc.setFont(matched.registeredPdfFamily, 'bold');
      return;
    }
    if (registeredFonts.has(`${matched.registeredPdfFamily}:normal`)) {
      doc.setFont(matched.registeredPdfFamily, 'normal');
      return;
    }
    doc.setFont(matched.fallbackPdfFamily, styleKey);
  };

  interface PdfRunToken {
    kind: 'word' | 'code' | 'latex';
    text: string;
    colorHex: string;
    bold: boolean;
    italic: boolean;
    strike: boolean;
    fontSizePt: number;
    fontCss: string;
    widthMm: number;
    mathImg?: { dataUrl: string; widthMm: number; heightMm: number } | null;
  }

  const normalizedMultiLine = processed.replace(/\$\$([\s\S]*?)\$\$/g, (_, eq: string) => {
    const single = eq.replace(/\s*\n+\s*/g, ' ').trim();
    return `\n$$${single}$$\n`;
  });
  const paragraphs = normalizedMultiLine.split('\n');

  type PreparedPdfLine =
    | { kind: 'empty'; advanceMm: number }
    | { kind: 'math_block'; dataUrl: string; widthMm: number; heightMm: number; advanceMm: number }
    | {
        kind: 'line';
        blockKind: BlockKind;
        indentMm: number;
        runs: PdfRunToken[];
        totalWidthMm: number;
        spaceWidthMm: number;
        lineHeightMm: number;
        fontSizePt: number;
      };

  const prepared: PreparedPdfLine[] = [];
  let totalContentHeightMm = 0;

  for (const para of paragraphs) {
    const block = parseMarkdownBlockLine(para);
    const scaleFactor = blockScaleForPdf(block.blockKind);
    const effPx = Math.max(8, layer.fontSize * scaleFactor);
    const effMm = effPx * mmPerEditPxY;
    const effPt = effMm * PT_PER_MM;

    if (block.blockKind === 'math_block') {
      const rendered = renderLatexHighResDataUrl(
        block.content,
        effPx * 1.15,
        defaultColorHex,
        4
      );
      if (rendered) {
        const wMm = rendered.widthPx * mmPerEditPxX;
        const hMm = rendered.heightPx * mmPerEditPxY;
        const adv = Math.max(effMm * lineHeightMult, hMm + effMm * 0.25);
        prepared.push({
          kind: 'math_block',
          dataUrl: rendered.dataUrl,
          widthMm: wMm,
          heightMm: hMm,
          advanceMm: adv,
        });
        totalContentHeightMm += adv;
      }
      continue;
    }

    const lineContent = block.prefixLabel ? `${block.prefixLabel} ${block.content}` : block.content;
    const spans = tokenizeMarkdownAndLatexLine(lineContent);
    if (spans.length === 0) {
      const adv = effMm * lineHeightMult * 0.6;
      prepared.push({ kind: 'empty', advanceMm: adv });
      totalContentHeightMm += adv;
      continue;
    }

    const heading = block.blockKind === 'h1' || block.blockKind === 'h2' || block.blockKind === 'h3';
    const baseFamily =
      layer.fontFamily ||
      (isTitle || heading ? tokens?.fontDisplay : tokens?.fontBody) ||
      'Inter, sans-serif';

    const runs: PdfRunToken[] = [];
    for (const span of spans) {
      if (span.kind === 'latex' || span.kind === 'latex_block') {
        const mathImg = renderLatexHighResDataUrl(span.text, effPx, defaultColorHex, 4);
        const wMm = mathImg ? mathImg.widthPx * mmPerEditPxX : 12;
        const hMm = mathImg ? mathImg.heightPx * mmPerEditPxY : effMm;
        runs.push({
          kind: 'latex',
          text: span.text,
          colorHex: defaultColorHex,
          bold: false,
          italic: false,
          strike: false,
          fontSizePt: effPt,
          fontCss: baseFamily,
          widthMm: wMm,
          mathImg: mathImg ? { dataUrl: mathImg.dataUrl, widthMm: wMm, heightMm: hMm } : null,
        });
        continue;
      }

      if (span.kind === 'code') {
        const codePt = effPt * 0.88;
        doc.setFont('courier', 'bold');
        doc.setFontSize(codePt);
        const wMm = doc.getTextWidth(span.text) + effMm * 0.4;
        runs.push({
          kind: 'code',
          text: span.text,
          colorHex: defaultColorHex,
          bold: true,
          italic: false,
          strike: false,
          fontSizePt: codePt,
          fontCss: 'JetBrains Mono, monospace',
          widthMm: wMm,
        });
        continue;
      }

      const words = (isTitle && tokens?.uppercaseTitles ? span.text.toUpperCase() : span.text)
        .split(/\s+/)
        .filter(Boolean);
      const bold = layer.bold !== undefined ? layer.bold : isTitle || heading || Boolean(span.bold) || Boolean(span.colorCode);
      const italic = layer.italic !== undefined ? layer.italic : Boolean(span.italic);
      const strike = Boolean(span.strike);
      const tricolorPalette =
        tokens?.accents && tokens.accents.length >= 3
          ? tokens.accents.slice(0, 3)
          : [
              tokens?.primaryColor || '#ff1e1e',
              tokens?.secondaryColor || '#0066ff',
              tokens?.tertiaryColor || '#00ff44',
            ];
      const hasExplicitColor = Boolean(span.colorCode && PDF_TAG_COLOR_MAP[span.colorCode]) || Boolean(span.isAccent && !span.italic);
      const explicitHex =
        span.colorCode && PDF_TAG_COLOR_MAP[span.colorCode]
          ? PDF_TAG_COLOR_MAP[span.colorCode]
          : span.isAccent && !span.italic
            ? accentHex
            : defaultColorHex;

      selectPdfFont(baseFamily, bold, italic);
      doc.setFontSize(effPt);

      for (const word of words) {
        const widthMm = doc.getTextWidth(word);
        const colorHex = !hasExplicitColor && layer.tricolorAuto
          ? tricolorPalette[runs.filter((r) => r.kind === 'word').length % tricolorPalette.length]
          : explicitHex;
        runs.push({
          kind: 'word',
          text: word,
          colorHex,
          bold,
          italic,
          strike,
          fontSizePt: effPt,
          fontCss: baseFamily,
          widthMm,
        });
      }
    }

    if (runs.length === 0) {
      const adv = effMm * lineHeightMult * 0.6;
      prepared.push({ kind: 'empty', advanceMm: adv });
      totalContentHeightMm += adv;
      continue;
    }

    selectPdfFont(baseFamily, Boolean(layer.bold), Boolean(layer.italic));
    doc.setFontSize(effPt);
    const spaceWidthMm = Math.max(1.2, doc.getTextWidth(' '));
    const indentMm = block.blockKind === 'quote' ? effMm * 0.7 : 0;
    const availWidthMm = Math.max(15, boxWidthMm - indentMm);
    const lineHeightMm = effMm * lineHeightMult;

    let currentLine: PdfRunToken[] = [];
    let currentWidthMm = 0;

    for (const run of runs) {
      const added = currentLine.length === 0 ? run.widthMm : spaceWidthMm + run.widthMm;
      if (currentLine.length > 0 && currentWidthMm + added > availWidthMm) {
        prepared.push({
          kind: 'line',
          blockKind: block.blockKind,
          indentMm,
          runs: currentLine,
          totalWidthMm: currentWidthMm,
          spaceWidthMm,
          lineHeightMm,
          fontSizePt: effPt,
        });
        totalContentHeightMm += lineHeightMm;
        currentLine = [run];
        currentWidthMm = run.widthMm;
      } else {
        currentLine.push(run);
        currentWidthMm += added;
      }
    }
    if (currentLine.length > 0) {
      prepared.push({
        kind: 'line',
        blockKind: block.blockKind,
        indentMm,
        runs: currentLine,
        totalWidthMm: currentWidthMm,
        spaceWidthMm,
        lineHeightMm,
        fontSizePt: effPt,
      });
      totalContentHeightMm += lineHeightMm;
    }
  }

  const verticalOffsetMm =
    boxHeightMm > totalContentHeightMm ? (boxHeightMm - totalContentHeightMm) / 2 : 0;
  let cursorY = boxTopMm + verticalOffsetMm;

  for (const entry of prepared) {
    if (entry.kind === 'empty') {
      cursorY += entry.advanceMm;
      continue;
    }

    if (entry.kind === 'math_block') {
      const drawX = boxCenterMm - entry.widthMm / 2;
      doc.addImage(entry.dataUrl, 'PNG', drawX, cursorY, entry.widthMm, entry.heightMm);
      cursorY += entry.advanceMm;
      continue;
    }

    const baselineY = cursorY + entry.lineHeightMm * 0.76;
    const align = layer.align || 'center';
    let cursorX = boxCenterMm - entry.totalWidthMm / 2;
    if (align === 'left') cursorX = boxLeftMm + entry.indentMm;
    if (align === 'right') cursorX = boxRightMm - entry.totalWidthMm;

    if (entry.blockKind === 'quote') {
      const [qr, qg, qb] = hexToRgbTuple(tokens?.primaryColor || '#FFCC00');
      doc.setFillColor(qr, qg, qb);
      doc.rect(boxLeftMm, cursorY, Math.max(0.8, 4 * mmPerEditPxX), entry.lineHeightMm * 0.9, 'F');
    }

    for (const run of entry.runs) {
      if (run.kind === 'latex' && run.mathImg) {
        const imgY = baselineY - run.mathImg.heightMm * 0.75;
        doc.addImage(
          run.mathImg.dataUrl,
          'PNG',
          cursorX,
          imgY,
          run.mathImg.widthMm,
          run.mathImg.heightMm
        );
      } else {
        selectPdfFont(run.fontCss, run.bold, run.italic);
        doc.setFontSize(run.fontSizePt);
        const [r, g, b] = hexToRgbTuple(run.colorHex);
        doc.setTextColor(r, g, b);
        doc.text(run.text, cursorX, baselineY);
        if (run.strike) {
          doc.setDrawColor(r, g, b);
          doc.setLineWidth(Math.max(0.25, run.fontSizePt * 0.02));
          const strikeY = baselineY - entry.lineHeightMm * 0.25;
          doc.line(cursorX, strikeY, cursorX + run.widthMm, strikeY);
        }
      }
      cursorX += run.widthMm + entry.spaceWidthMm;
    }

    cursorY += entry.lineHeightMm;
  }
}

/**
 * Exportação em PDF Híbrido `jspdf` (`V3-Q13`):
 * - Registra fontes IDV TTF no VFS (`addFileToVFS`/`addFont`)
 * - Desenha texto com tokenizador `[r:...]`/`[b:...]` como vetor selecionável e colorido
 * - Renderiza KaTeX em alta resolução (`4x`) e mantém fallback raster apenas para brilho neon pesado (`glowIntensity > 0.9`)
 * - Exclui integralmente guias visuais de sangria e dobra Trifold
 */
export async function exportCarouselToPdf(
  slides: StudioSlide[],
  aspectRatio: AspectRatioKey,
  tokens?: OrgBrandTokens,
  options?: {
    formatMeta?: StudioCanvasFormatMeta | null;
    projectType?: StudioProjectType | string | null;
  }
): Promise<void> {
  await ensureFontsReady();
  const jspdfMod = await import('jspdf');
  const jsPDF = jspdfMod.jsPDF ?? (jspdfMod as unknown as { default: typeof jspdfMod.jsPDF }).default;

  const firstDims = resolveCanvasDimensions(
    slides[0]?.aspectRatio || aspectRatio,
    slides[0]?.formatMeta || options?.formatMeta,
    options?.projectType
  );
  const slidesToExport = firstDims.isSinglePageOnly ? slides.slice(0, 1) : slides;
  const firstOrientation = firstDims.pageMmWidth >= firstDims.pageMmHeight ? 'l' : 'p';

  const doc = new jsPDF({
    orientation: firstOrientation,
    unit: 'mm',
    format: [firstDims.pageMmWidth, firstDims.pageMmHeight],
    compress: true,
  });

  const registeredFonts = await registerOrgIdvFontsInPdf(doc, tokens);

  for (let i = 0; i < slidesToExport.length; i++) {
    const slide = slidesToExport[i];
    const dims = resolveCanvasDimensions(
      slide.aspectRatio || aspectRatio,
      slide.formatMeta || options?.formatMeta,
      options?.projectType
    );
    const orientation = dims.pageMmWidth >= dims.pageMmHeight ? 'l' : 'p';

    if (i > 0) {
      doc.addPage([dims.pageMmWidth, dims.pageMmHeight], orientation);
    }

    await preloadSlideAssets(slide);

    const hiddenFolderIds = new Set(
      (slide.folders || []).filter((f) => !f.visible).map((f) => f.id)
    );
    const vectorTextLayers: StudioTextLayer[] = [];
    const highResMathLayers: StudioMathLayer[] = [];
    const skipLayerIds = new Set<string>();

    for (const layer of slide.layers) {
      if (!layer.visible) continue;
      if (layer.folderId && hiddenFolderIds.has(layer.folderId)) continue;
      if (layer.type === 'text') {
        const textLayer = layer as StudioTextLayer;
        if (!shouldRasterizeTextLayerNeonGlow(textLayer, tokens)) {
          vectorTextLayers.push(textLayer);
          skipLayerIds.add(layer.id);
        }
      } else if (layer.type === 'math') {
        highResMathLayers.push(layer as StudioMathLayer);
        skipLayerIds.add(layer.id);
      }
    }

    // Camada base raster (fundo + fotos + formas + desenhos + textos com glow neon > 0.9)
    const bgDataUrl = exportSlideToPngDataUrl(slide, aspectRatio, 2, tokens, {
      formatMeta: options?.formatMeta,
      projectType: options?.projectType,
      skipLayerIds,
      skipBrandBadge: true,
    });
    if (bgDataUrl) {
      doc.addImage(bgDataUrl, 'PNG', 0, 0, dims.pageMmWidth, dims.pageMmHeight, undefined, 'FAST');
    }

    // Textos vetoriais selecionáveis e coloridos ([r:...], [b:...], etc.)
    for (const textLayer of vectorTextLayers) {
      drawVectorTextLayerOnPdfPage(doc, textLayer, slide, dims, registeredFonts, tokens);
    }

    // Camadas matemáticas KaTeX em alta resolução (4x)
    const mmPerEditPxX = dims.pageMmWidth / Math.max(1, dims.editWidth);
    const mmPerEditPxY = dims.pageMmHeight / Math.max(1, dims.editHeight);
    for (const mathLayer of highResMathLayers) {
      const boxH = mathLayer.height * dims.editHeight;
      const fontSizePx = Math.max(16, Math.round(boxH * 0.48));
      const rendered = renderLatexHighResDataUrl(
        mathLayer.latex || 'E = mc^2',
        fontSizePx,
        mathLayer.color || '#ffffff',
        4
      );
      if (rendered) {
        const wMm = Math.min(mathLayer.width * dims.pageMmWidth, rendered.widthPx * mmPerEditPxX);
        const hMm = Math.min(mathLayer.height * dims.pageMmHeight, rendered.heightPx * mmPerEditPxY);
        const drawX = (mathLayer.x + mathLayer.width / 2) * dims.pageMmWidth - wMm / 2;
        const drawY = (mathLayer.y + mathLayer.height / 2) * dims.pageMmHeight - hMm / 2;
        doc.addImage(rendered.dataUrl, 'PNG', drawX, drawY, wMm, hMm);
      }
    }

    // Selo vetorial da marca no rodapé (quando ativo)
    if (slide.showBrandBadge && tokens) {
      const badgeText = slide.brandBadgeText || tokens.badgeTag || '';
      if (badgeText) {
        const matched = matchIdvPdfFamily(tokens.fontDisplay);
        if (registeredFonts.has(`${matched.registeredPdfFamily}:bold`)) {
          doc.setFont(matched.registeredPdfFamily, 'bold');
        } else {
          doc.setFont(matched.fallbackPdfFamily, 'bold');
        }
        const badgePt = 22 * mmPerEditPxY * PT_PER_MM;
        doc.setFontSize(badgePt);
        const [mr, mg, mb] = hexToRgbTuple(tokens.textMuted || '#94a3b8');
        doc.setTextColor(mr, mg, mb);
        doc.text(
          badgeText,
          dims.pageMmWidth / 2,
          dims.pageMmHeight - 52 * mmPerEditPxY,
          { align: 'center' }
        );
      }
    }
  }

  doc.save(`studio-${firstDims.aspectRatio}-${Date.now()}.pdf`);
}

export function generatePostCaptionAndAlt(
  slides: StudioSlide[],
  orgSlug: string,
  tokens: OrgBrandTokens
): { caption: string; altText: string } {
  const firstSlide = slides[0];
  const textLayers = firstSlide?.layers.filter((l) => l.type === 'text') || [];
  const mainTitle =
    textLayers[0] && 'text' in textLayers[0]
      ? (textLayers[0] as StudioTextLayer).text
      : tokens.defaultPostTitle;
  const caption =
    `${mainTitle}\n\n` +
    `Post oficial da equipe ${tokens.displayName}.\n\n` +
    `Acompanhe as nossas novidades, atividades científicas e divulgações acadêmicas.\n\n` +
    `#${orgSlug} #LabDiv #IFUSP #Física #Ciência #UniversidadeDeSãoPaulo`;
  const altText =
    `Imagem informativa da organização ${tokens.displayName} com o título: "${mainTitle}". ` +
    `Contém ${slides.length} tela(s) na paleta oficial (${tokens.badgeTag}).`;
  return { caption, altText };
}

export async function saveToOrgVaultAction(
  type: 'prontos' | 'modelos',
  orgSlug: string,
  payload: { title: string; slides: StudioSlide[]; aspectRatio: AspectRatioKey; previewDataUrl: string },
  scope: 'personal' | 'org' = 'org',
  options?: { projectId?: string | null; isOverride?: boolean; overrideReason?: string; saveVaultFn?: (input: Record<string, unknown>) => Promise<{ ok: boolean; path?: string; resolvedPath?: string; edgeOffline?: boolean; status?: number; error?: string }> }
): Promise<{
  ok: boolean;
  path?: string;
  resolvedPath?: string;
  edgeOffline?: boolean;
  status?: number;
  error?: string;
}> {
  try {
    const targetFolder =
      scope === 'personal' || orgSlug === 'personal'
        ? `studio/${type}`
        : `/orgs/${orgSlug}/studio/${type}`;
    const payloadBody = {
      targetFolder,
      fileName: `${type === 'modelos' ? 'modelo' : 'post'}-${Date.now()}.json`,
      orgSlug: scope === 'personal' ? 'personal' : orgSlug,
      scope,
      payload,
      projectId: options?.projectId || undefined,
      isOverride: options?.isOverride || undefined,
      overrideReason: options?.overrideReason || undefined,
    };
    if (options?.saveVaultFn) {
      return await options.saveVaultFn(payloadBody);
    }
    const res = await fetch('/api/studio/vault-save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadBody),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        edgeOffline: Boolean(data.edgeOffline || res.status === 503),
        error: data.error || `Falha ao salvar no cofre (${res.status}).`,
      };
    }
    return { ok: true, path: data.path, resolvedPath: data.resolvedPath };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 503,
      edgeOffline: true,
      error: err instanceof Error ? err.message : 'Falha de rede ao salvar no cofre.',
    };
  }
}
