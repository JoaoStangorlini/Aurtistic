// Este programa é um software livre (Licença AGPLv3)
// Exportador de Card Resumo em PNG (Canvas 2D nativo) e PDF (jsPDF vetorial puro)
// Sem html2canvas e sem imports de src/.

import { hexToRgb, oklchToHex, rgbToOklch } from './color-harmony';
import { generateVectorQrPath } from './vector-qrcode';

export interface SummaryCardColors {
  backgroundHex: string;
  surfaceHex: string;
  primaryHex: string;
  secondaryHex: string;
  textHex: string;
  mutedHex: string;
}

export interface SummaryCardStats {
  documentsCount?: number;
  scriptWordsCount?: number;
  avScenesCount?: number;
  avTotalDurationSec?: number;
  canvasSlidesCount?: number;
  openCommentsCount?: number;
  openBranchesCount?: number;
}

export interface SummaryCardExportInput {
  projectTitle: string;
  organizationName?: string | null;
  projectTypeLabel: string;
  phaseLabel: string;
  summary?: string | null;
  objectives?: string | null;
  targetAudience?: string | null;
  tags?: string[];
  stats?: SummaryCardStats;
  shareUrl?: string | null;
  updatedAt?: string | null;
  colors: SummaryCardColors;
}

function sanitizeHex(hex: string | undefined, fallback: string): string {
  const raw = String(hex ?? '').trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(raw)) return raw;
  return fallback;
}

function mixTintHex(baseHex: string, targetLShift: number): string {
  const [r, g, b] = hexToRgb(baseHex);
  const [L, C, H] = rgbToOklch(r, g, b);
  const nextL = Math.max(0.08, Math.min(0.96, L + targetLShift));
  return oklchToHex(nextL, Math.min(0.28, C), H);
}

function formatDuration(sec?: number): string {
  if (!sec || sec <= 0) return '00:00';
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function buildStatItems(stats?: SummaryCardStats): Array<{ label: string; value: string }> {
  if (!stats) return [];
  const items: Array<{ label: string; value: string }> = [];
  if (typeof stats.documentsCount === 'number') {
    items.push({ label: 'Docs', value: String(stats.documentsCount) });
  }
  if (typeof stats.scriptWordsCount === 'number') {
    items.push({ label: 'Palavras', value: String(stats.scriptWordsCount) });
  }
  if (typeof stats.avScenesCount === 'number') {
    const dur = stats.avTotalDurationSec ? ` · ${formatDuration(stats.avTotalDurationSec)}` : '';
    items.push({ label: 'Cenas A/V', value: `${stats.avScenesCount}${dur}` });
  }
  if (typeof stats.canvasSlidesCount === 'number') {
    items.push({ label: 'Slides', value: String(stats.canvasSlidesCount) });
  }
  if (typeof stats.openBranchesCount === 'number') {
    items.push({ label: 'Branches', value: String(stats.openBranchesCount) });
  }
  if (typeof stats.openCommentsCount === 'number') {
    items.push({ label: 'Comentários', value: String(stats.openCommentsCount) });
  }
  return items;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.length > 0) {
    const last = lines[maxLines - 1];
    if (ctx.measureText(last + '…').width <= maxWidth) {
      lines[maxLines - 1] = last;
    }
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

async function svgToImage(svg: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return null;
  }
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = (err) => reject(err);
      el.src = url;
    });
    return img;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Exporta o Card Resumo do Projeto em PNG usando Canvas 2D nativo.
 */
export async function exportSummaryCardPng(input: SummaryCardExportInput): Promise<Blob> {
  if (typeof document === 'undefined') {
    throw new Error('exportSummaryCardPng requer ambiente de navegador (Canvas 2D).');
  }

  const width = 1200;
  const height = 740;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto Canvas 2D indisponível.');
  }

  const bgHex = sanitizeHex(input.colors.backgroundHex, '#0f0b1a');
  const surfaceHex = sanitizeHex(input.colors.surfaceHex, '#19132b');
  const primaryHex = sanitizeHex(input.colors.primaryHex, '#8b5cf6');
  const secondaryHex = sanitizeHex(input.colors.secondaryHex, '#eab308');
  const textHex = sanitizeHex(input.colors.textHex, '#f8fafc');
  const mutedHex = sanitizeHex(input.colors.mutedHex, '#94a3b8');
  const chipBgHex = mixTintHex(surfaceHex, 0.06);

  // Fundo externo
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, width, height);

  // Card principal
  const pad = 36;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;
  drawRoundedRect(ctx, pad, pad, cardW, cardH, 24);
  ctx.fillStyle = surfaceHex;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = mixTintHex(surfaceHex, 0.14);
  ctx.stroke();

  // Barra lateral / superior de destaque da marca
  drawRoundedRect(ctx, pad, pad, cardW, 12, 8);
  ctx.fillStyle = primaryHex;
  ctx.fill();

  const innerX = pad + 40;
  const innerRight = width - pad - 40;
  const contentWidth = innerRight - innerX;
  let y = pad + 56;

  // Organização
  if (input.organizationName) {
    ctx.fillStyle = secondaryHex;
    ctx.font = '600 16px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText(input.organizationName.toUpperCase(), innerX, y);
    y += 30;
  }

  // Badges de tipo e fase
  const badges = [input.projectTypeLabel, input.phaseLabel].filter(Boolean);
  let badgeX = innerX;
  ctx.font = '600 14px Inter, system-ui, -apple-system, sans-serif';
  for (const badge of badges) {
    const textW = ctx.measureText(badge).width;
    const pillW = textW + 26;
    drawRoundedRect(ctx, badgeX, y - 16, pillW, 28, 14);
    ctx.fillStyle = chipBgHex;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = primaryHex;
    ctx.stroke();
    ctx.fillStyle = textHex;
    ctx.fillText(badge, badgeX + 13, y + 3);
    badgeX += pillW + 10;
  }
  y += 40;

  // Título do projeto
  ctx.fillStyle = textHex;
  ctx.font = '700 34px Inter, system-ui, -apple-system, sans-serif';
  const titleLines = wrapCanvasText(ctx, input.projectTitle || 'Projeto sem título', contentWidth, 2);
  for (const line of titleLines) {
    ctx.fillText(line, innerX, y);
    y += 42;
  }
  y += 8;

  // Resumo e Objetivos
  const qrReserveW = input.shareUrl ? 170 : 0;
  const textColWidth = contentWidth - qrReserveW;

  if (input.summary) {
    ctx.fillStyle = mutedHex;
    ctx.font = '600 13px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText('RESUMO', innerX, y);
    y += 22;
    ctx.fillStyle = textHex;
    ctx.font = '400 18px Inter, system-ui, -apple-system, sans-serif';
    const summaryLines = wrapCanvasText(ctx, input.summary, textColWidth, 4);
    for (const line of summaryLines) {
      ctx.fillText(line, innerX, y);
      y += 26;
    }
    y += 14;
  }

  if (input.objectives) {
    ctx.fillStyle = mutedHex;
    ctx.font = '600 13px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText('OBJETIVOS', innerX, y);
    y += 22;
    ctx.fillStyle = textHex;
    ctx.font = '400 16px Inter, system-ui, -apple-system, sans-serif';
    const objLines = wrapCanvasText(ctx, input.objectives, textColWidth, 4);
    for (const line of objLines) {
      ctx.fillText(line, innerX, y);
      y += 24;
    }
    y += 14;
  }

  // Estatísticas
  const statItems = buildStatItems(input.stats);
  if (statItems.length > 0) {
    const statsY = Math.max(y + 8, height - pad - 150);
    let sx = innerX;
    for (const item of statItems.slice(0, 5)) {
      const boxW = 152;
      const boxH = 62;
      drawRoundedRect(ctx, sx, statsY, boxW, boxH, 12);
      ctx.fillStyle = chipBgHex;
      ctx.fill();
      ctx.fillStyle = mutedHex;
      ctx.font = '600 12px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillText(item.label.toUpperCase(), sx + 14, statsY + 22);
      ctx.fillStyle = textHex;
      ctx.font = '700 18px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillText(item.value, sx + 14, statsY + 46);
      sx += boxW + 12;
    }
  }

  // QR Code / URL de compartilhamento
  if (input.shareUrl) {
    try {
      const qr = await generateVectorQrPath(input.shareUrl, {
        fgColor: textHex,
        bgColor: surfaceHex,
        sizePx: 132,
      });
      const qrImg = await svgToImage(qr.svg);
      const qrX = innerRight - 136;
      const qrY = pad + 130;
      if (qrImg) {
        drawRoundedRect(ctx, qrX - 8, qrY - 8, 148, 148, 12);
        ctx.fillStyle = chipBgHex;
        ctx.fill();
        ctx.drawImage(qrImg, qrX, qrY, 132, 132);
      }
    } catch {
      // Ignora falha de QR sem quebrar exportação
    }
  }

  // Rodapé
  const footerY = height - pad - 24;
  ctx.fillStyle = mutedHex;
  ctx.font = '400 13px Inter, system-ui, -apple-system, sans-serif';
  const footerLeft = input.shareUrl
    ? `Compartilhamento: ${input.shareUrl}`
    : 'Aurtistic Studio — Card Resumo';
  ctx.fillText(footerLeft, innerX, footerY);

  if (input.updatedAt) {
    const dateLabel = `Atualizado: ${input.updatedAt.slice(0, 10)}`;
    const dateW = ctx.measureText(dateLabel).width;
    ctx.fillText(dateLabel, innerRight - dateW, footerY);
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Falha ao gerar PNG do Card Resumo.'));
    }, 'image/png');
  });
}

/**
 * Exporta o Card Resumo do Projeto em PDF vetorial puro usando `jspdf`.
 */
export async function exportSummaryCardPdf(input: SummaryCardExportInput): Promise<Blob> {
  const jspdfMod = await import('jspdf');
  const jsPDF = jspdfMod.jsPDF ?? (jspdfMod as unknown as { default: typeof jspdfMod.jsPDF }).default;
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();

  const bgHex = sanitizeHex(input.colors.backgroundHex, '#0f0b1a');
  const surfaceHex = sanitizeHex(input.colors.surfaceHex, '#19132b');
  const primaryHex = sanitizeHex(input.colors.primaryHex, '#8b5cf6');
  const secondaryHex = sanitizeHex(input.colors.secondaryHex, '#eab308');
  const textHex = sanitizeHex(input.colors.textHex, '#f8fafc');
  const mutedHex = sanitizeHex(input.colors.mutedHex, '#94a3b8');
  const chipBgHex = mixTintHex(surfaceHex, 0.06);

  const [bgR, bgG, bgB] = hexToRgb(bgHex);
  const [sfR, sfG, sfB] = hexToRgb(surfaceHex);
  const [prR, prG, prB] = hexToRgb(primaryHex);
  const [scR, scG, scB] = hexToRgb(secondaryHex);
  const [txR, txG, txB] = hexToRgb(textHex);
  const [mtR, mtG, mtB] = hexToRgb(mutedHex);
  const [chR, chG, chB] = hexToRgb(chipBgHex);

  // Fundo externo
  doc.setFillColor(bgR, bgG, bgB);
  doc.rect(0, 0, pageW, pageH, 'F');

  // Card principal
  const pad = 28;
  const cardW = pageW - pad * 2;
  const cardH = pageH - pad * 2;
  doc.setFillColor(sfR, sfG, sfB);
  doc.roundedRect(pad, pad, cardW, cardH, 16, 16, 'F');

  // Barra superior de destaque da marca
  doc.setFillColor(prR, prG, prB);
  doc.roundedRect(pad, pad, cardW, 10, 6, 6, 'F');

  const innerX = pad + 32;
  const contentW = cardW - 64;
  let y = pad + 44;

  // Organização
  if (input.organizationName) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(scR, scG, scB);
    doc.text(input.organizationName.toUpperCase(), innerX, y);
    y += 22;
  }

  // Badges
  const badges = [input.projectTypeLabel, input.phaseLabel].filter(Boolean);
  let bx = innerX;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  for (const badge of badges) {
    const bw = doc.getTextWidth(badge) + 20;
    doc.setFillColor(chR, chG, chB);
    doc.setDrawColor(prR, prG, prB);
    doc.roundedRect(bx, y - 12, bw, 20, 10, 10, 'FD');
    doc.setTextColor(txR, txG, txB);
    doc.text(badge, bx + 10, y + 1);
    bx += bw + 8;
  }
  y += 30;

  // Título
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(txR, txG, txB);
  const titleLines = doc.splitTextToSize(input.projectTitle || 'Projeto sem título', contentW) as string[];
  doc.text(titleLines.slice(0, 2), innerX, y);
  y += Math.min(2, titleLines.length) * 26 + 10;

  // Resumo
  if (input.summary) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(mtR, mtG, mtB);
    doc.text('RESUMO', innerX, y);
    y += 15;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(12);
    doc.setTextColor(txR, txG, txB);
    const sLines = doc.splitTextToSize(input.summary, contentW) as string[];
    doc.text(sLines.slice(0, 5), innerX, y);
    y += Math.min(5, sLines.length) * 16 + 14;
  }

  // Objetivos
  if (input.objectives) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(mtR, mtG, mtB);
    doc.text('OBJETIVOS', innerX, y);
    y += 15;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(txR, txG, txB);
    const oLines = doc.splitTextToSize(input.objectives, contentW) as string[];
    doc.text(oLines.slice(0, 5), innerX, y);
    y += Math.min(5, oLines.length) * 15 + 14;
  }

  // Estatísticas em cards vetoriais
  const statItems = buildStatItems(input.stats);
  if (statItems.length > 0) {
    const sy = Math.max(y + 6, pageH - pad - 115);
    let sx = innerX;
    const boxW = 128;
    const boxH = 48;
    for (const item of statItems.slice(0, 5)) {
      doc.setFillColor(chR, chG, chB);
      doc.roundedRect(sx, sy, boxW, boxH, 8, 8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(mtR, mtG, mtB);
      doc.text(item.label.toUpperCase(), sx + 10, sy + 17);
      doc.setFontSize(13);
      doc.setTextColor(txR, txG, txB);
      doc.text(item.value, sx + 10, sy + 36);
      sx += boxW + 10;
    }
  }

  // Rodapé vetorial
  const footerY = pageH - pad - 20;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(mtR, mtG, mtB);
  const footerLeft = input.shareUrl
    ? `Compartilhamento: ${input.shareUrl}`
    : 'Aurtistic Studio — Card Resumo';
  doc.text(footerLeft, innerX, footerY);

  if (input.updatedAt) {
    const dateLabel = `Atualizado: ${input.updatedAt.slice(0, 10)}`;
    const dateW = doc.getTextWidth(dateLabel);
    doc.text(dateLabel, pageW - pad - 32 - dateW, footerY);
  }

  return doc.output('blob');
}
