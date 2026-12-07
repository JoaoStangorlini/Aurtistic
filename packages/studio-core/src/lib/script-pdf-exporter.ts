// Este programa é um software livre (Licença AGPLv3)
'use client';

import {
  computeTotalDurationSeconds,
  type AvScriptDocument,
} from './av-script-schema';

export interface ExportTextScriptPdfInput {
  title: string;
  docKind?: string;
  content: string;
  projectTitle?: string;
  updatedAt?: string | null;
}

export interface ExportAvScriptPdfInput {
  title: string;
  doc: AvScriptDocument;
  projectTitle?: string;
  updatedAt?: string | null;
}

function formatDurationBadge(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDateLabel(raw?: string | null): string {
  if (!raw) return new Date().toLocaleDateString('pt-BR');
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? new Date().toLocaleDateString('pt-BR') : d.toLocaleDateString('pt-BR');
}

export async function exportTextScriptPdf(input: ExportTextScriptPdfInput): Promise<Blob> {
  const jspdfMod = await import('jspdf');
  const jsPDF = jspdfMod.jsPDF ?? (jspdfMod as unknown as { default: typeof jspdfMod.jsPDF }).default;
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 44;
  const maxTextWidth = pageWidth - marginX * 2;
  let y = 46;

  // Header
  pdf.setFillColor(24, 24, 27);
  pdf.rect(0, 0, pageWidth, 72, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(14);
  pdf.text(input.title || 'Roteiro', marginX, 32, { maxWidth: maxTextWidth });

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(200, 200, 210);
  const subtitleParts = [
    input.projectTitle ? `Projeto: ${input.projectTitle}` : null,
    input.docKind ? `Tipo: ${input.docKind}` : null,
    `Atualizado: ${formatDateLabel(input.updatedAt)}`,
  ].filter(Boolean);
  pdf.text(subtitleParts.join('  •  '), marginX, 52, { maxWidth: maxTextWidth });

  y = 98;
  pdf.setTextColor(24, 24, 27);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10.5);

  const paragraphs = (input.content || '(Documento vazio)').split(/\r?\n/);
  for (const para of paragraphs) {
    const trimmed = para.trimEnd();
    if (!trimmed) {
      y += 10;
      if (y > pageHeight - 48) {
        pdf.addPage();
        y = 48;
      }
      continue;
    }
    const lines = pdf.splitTextToSize(trimmed, maxTextWidth) as string[];
    for (const line of lines) {
      if (y > pageHeight - 48) {
        pdf.addPage();
        y = 48;
      }
      pdf.text(line, marginX, y);
      y += 15;
    }
  }

  return pdf.output('blob');
}

export async function exportAvScriptPdf(input: ExportAvScriptPdfInput): Promise<Blob> {
  const jspdfMod = await import('jspdf');
  const jsPDF = jspdfMod.jsPDF ?? (jspdfMod as unknown as { default: typeof jspdfMod.jsPDF }).default;
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 36;
  const tableWidth = pageWidth - marginX * 2;

  const cols = [...input.doc.columns].sort((a, b) => a.orderKey.localeCompare(b.orderKey));
  const rows = [...input.doc.rows].sort((a, b) => a.orderKey.localeCompare(b.orderKey));
  const totalDuration = computeTotalDurationSeconds(input.doc);

  const drawPageHeader = () => {
    pdf.setFillColor(24, 24, 27);
    pdf.rect(0, 0, pageWidth, 58, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(13);
    pdf.text(input.title || input.doc.title || 'Roteiro A/V', marginX, 26, { maxWidth: tableWidth - 140 });

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(200, 200, 210);
    const meta = [
      input.projectTitle ? `Projeto: ${input.projectTitle}` : null,
      `${rows.length} cena(s)`,
      `Duração total: ${formatDurationBadge(totalDuration)}`,
      `Data: ${formatDateLabel(input.updatedAt)}`,
    ]
      .filter(Boolean)
      .join('  •  ');
    pdf.text(meta, marginX, 44, { maxWidth: tableWidth });
  };

  // Larguras proporcionais por tipo de coluna
  const hasSceneNames = rows.some((r) => Boolean(r.sceneName?.trim()));
  const sceneColWidth = hasSceneNames ? 88 : 42;
  const remainingWidth = Math.max(200, tableWidth - sceneColWidth);
  const rawWeights = cols.map((c) => (c.type === 'duration' ? 0.7 : c.type === 'notes' ? 1.0 : 1.4));
  const totalWeight = rawWeights.reduce((acc, w) => acc + w, 0) || 1;
  const colWidths = cols.map((_, idx) => (remainingWidth * rawWeights[idx]) / totalWeight);

  const drawTableHeader = (startY: number): number => {
    const headerH = 24;
    pdf.setFillColor(244, 244, 245);
    pdf.setDrawColor(212, 212, 216);
    pdf.rect(marginX, startY, tableWidth, headerH, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(39, 39, 42);
    pdf.text('Cena', marginX + 6, startY + 15);

    let x = marginX + sceneColWidth;
    cols.forEach((col, idx) => {
      pdf.line(x, startY, x, startY + headerH);
      pdf.text(col.label, x + 6, startY + 15, { maxWidth: colWidths[idx] - 12 });
      x += colWidths[idx];
    });
    return startY + headerH;
  };

  drawPageHeader();
  let y = drawTableHeader(74);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);

  rows.forEach((row, rowIdx) => {
    const sceneNameTrimmed = row.sceneName?.trim() || '';
    const sceneNameLines = sceneNameTrimmed
      ? (pdf.splitTextToSize(sceneNameTrimmed, Math.max(30, sceneColWidth - 12)) as string[])
      : [];
    const cellLinesPerCol = cols.map((col, idx) => {
      const raw = row.cells[col.id]?.value ?? '';
      return pdf.splitTextToSize(raw || '—', Math.max(30, colWidths[idx] - 12)) as string[];
    });
    const maxLines = Math.max(1 + sceneNameLines.length, ...cellLinesPerCol.map((lines) => lines.length));
    const rowHeight = Math.max(24, maxLines * 11 + 12);

    if (y + rowHeight > pageHeight - 34) {
      pdf.addPage();
      drawPageHeader();
      y = drawTableHeader(74);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.5);
    }

    pdf.setDrawColor(228, 228, 231);
    pdf.setFillColor(rowIdx % 2 === 0 ? 255 : 250, rowIdx % 2 === 0 ? 255 : 250, rowIdx % 2 === 0 ? 255 : 252);
    pdf.rect(marginX, y, tableWidth, rowHeight, 'FD');

    pdf.setTextColor(82, 82, 91);
    pdf.setFont('helvetica', 'bold');
    pdf.text(`#${rowIdx + 1}`, marginX + 6, y + 14);
    if (sceneNameLines.length > 0) {
      pdf.setFont('helvetica', 'normal');
      pdf.setTextColor(63, 63, 70);
      sceneNameLines.forEach((line, lineIdx) => {
        pdf.text(line, marginX + 6, y + 25 + lineIdx * 11);
      });
    }
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(24, 24, 27);

    let x = marginX + sceneColWidth;
    cols.forEach((_, idx) => {
      pdf.line(x, y, x, y + rowHeight);
      const lines = cellLinesPerCol[idx];
      lines.forEach((line, lineIdx) => {
        pdf.text(line, x + 6, y + 14 + lineIdx * 11);
      });
      x += colWidths[idx];
    });

    y += rowHeight;
  });

  return pdf.output('blob');
}
