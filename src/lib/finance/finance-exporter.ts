// Este programa é um software livre (Licença AGPLv3)

export interface FinanceExportTransaction {
  id?: string;
  date: string;
  description: string;
  category: string;
  account?: string;
  type: 'income' | 'expense' | 'transfer' | string;
  amount: number;
  status?: string;
  notes?: string;
}

export interface FinancePdfKpi {
  label: string;
  value: string;
  accent?: 'neutral' | 'positive' | 'negative';
}

export interface FinancePdfTableColumn {
  header: string;
  widthMm: number;
  align?: 'left' | 'right' | 'center';
}

export interface FinanceTransactionsPdfPayload {
  title: string;
  subtitle?: string;
  periodLabel?: string;
  kpis: FinancePdfKpi[];
  transactions: FinanceExportTransaction[];
}

export interface FinanceSimulationPdfPayload {
  title: string;
  subtitle?: string;
  parametersSummary?: string[];
  kpis: FinancePdfKpi[];
  columns: FinancePdfTableColumn[];
  rows: Array<Array<string | number>>;
}

const CSV_SEPARATOR = ';';
const UTF8_BOM = '\uFEFF';

function formatCurrencyBrl(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(value) ? value : 0);
}

function formatNumberCsv(value: number): string {
  if (!Number.isFinite(value)) return '0,00';
  return value.toFixed(2).replace('.', ',');
}

function translateTransactionType(type: string): string {
  switch (type) {
    case 'income':
      return 'Receita';
    case 'expense':
      return 'Despesa';
    case 'transfer':
      return 'Transferência';
    default:
      return type;
  }
}

export function escapeCsvCell(
  value: string | number | boolean | null | undefined
): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  const needsQuotes =
    str.includes(CSV_SEPARATOR) ||
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r');
  if (!needsQuotes) return str;
  return `"${str.replace(/"/g, '""')}"`;
}

export function buildCsvContent(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(CSV_SEPARATOR);
  const dataLines = rows.map((row) =>
    row.map((cell) => escapeCsvCell(cell)).join(CSV_SEPARATOR)
  );
  return `${UTF8_BOM}${[headerLine, ...dataLines].join('\r\n')}`;
}

export function exportTransactionsToCsv(
  transactions: FinanceExportTransaction[]
): string {
  const headers = [
    'Data',
    'Descrição',
    'Categoria',
    'Conta',
    'Tipo',
    'Valor (R$)',
    'Status',
    'Observações',
  ];

  const rows = transactions.map((tx) => [
    tx.date,
    tx.description,
    tx.category,
    tx.account ?? '',
    translateTransactionType(tx.type),
    formatNumberCsv(tx.amount),
    tx.status ?? '',
    tx.notes ?? '',
  ]);

  return buildCsvContent(headers, rows);
}

export function exportSimulationTableToCsv(
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): string {
  const formattedRows = rows.map((row) =>
    row.map((cell) => (typeof cell === 'number' ? formatNumberCsv(cell) : cell))
  );
  return buildCsvContent(headers, formattedRows);
}

export function triggerBrowserDownload(blob: Blob, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerBrowserDownload(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

// ============================================================================
// Gerador PDF Vetorial (jsPDF — sem html2canvas)
// ============================================================================

async function buildVectorReportPdf(params: {
  title: string;
  subtitle?: string;
  metaLines?: string[];
  kpis: FinancePdfKpi[];
  columns: FinancePdfTableColumn[];
  rows: Array<Array<string | number>>;
}): Promise<Blob> {
  const jspdfMod = await import('jspdf');
  const jsPDF = jspdfMod.jsPDF ?? (jspdfMod as unknown as { default: typeof jspdfMod.jsPDF }).default;
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const footerLimitY = pageHeight - 16;

  let cursorY = 16;

  // Cabeçalho principal
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 28, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(params.title, marginX, 12);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const generatedAt = new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date());
  const subtitleText = params.subtitle
    ? `${params.subtitle}  •  Gerado em ${generatedAt}`
    : `Gerado em ${generatedAt}`;
  doc.text(subtitleText, marginX, 19);

  cursorY = 35;

  // Parâmetros / Metadados opcionais
  if (params.metaLines && params.metaLines.length > 0) {
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    for (const line of params.metaLines) {
      const wrapped = doc.splitTextToSize(line, contentWidth);
      doc.text(wrapped, marginX, cursorY);
      cursorY += wrapped.length * 4.2;
    }
    cursorY += 3;
  }

  // Cards de KPI resumidos
  if (params.kpis.length > 0) {
    const maxPerRow = Math.min(4, params.kpis.length);
    const gap = 3;
    const cardWidth = (contentWidth - gap * (maxPerRow - 1)) / maxPerRow;
    const cardHeight = 16;

    for (let i = 0; i < params.kpis.length; i += maxPerRow) {
      const slice = params.kpis.slice(i, i + maxPerRow);
      slice.forEach((kpi, idx) => {
        const x = marginX + idx * (cardWidth + gap);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(x, cursorY, cardWidth, cardHeight, 1.5, 1.5, 'FD');

        doc.setTextColor(100, 116, 139);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.text(kpi.label.slice(0, 28), x + 3, cursorY + 5.5);

        if (kpi.accent === 'positive') {
          doc.setTextColor(21, 128, 61);
        } else if (kpi.accent === 'negative') {
          doc.setTextColor(185, 28, 28);
        } else {
          doc.setTextColor(15, 23, 42);
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.text(kpi.value.slice(0, 24), x + 3, cursorY + 12);
      });
      cursorY += cardHeight + 4;
    }
    cursorY += 2;
  }

  // Normaliza larguras das colunas para caber exatamente em contentWidth
  const rawTotalWidth = params.columns.reduce((acc, col) => acc + col.widthMm, 0) || 1;
  const colWidths = params.columns.map(
    (col) => (col.widthMm / rawTotalWidth) * contentWidth
  );

  const drawTableHeader = (y: number): number => {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.rect(marginX, y, contentWidth, 7.5, 'FD');

    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);

    let x = marginX;
    params.columns.forEach((col, idx) => {
      const w = colWidths[idx];
      const textX =
        col.align === 'right'
          ? x + w - 2
          : col.align === 'center'
            ? x + w / 2
            : x + 2;
      doc.text(col.header, textX, y + 5, {
        align: col.align ?? 'left',
      });
      x += w;
    });

    return y + 7.5;
  };

  cursorY = drawTableHeader(cursorY);

  const rowHeight = 6.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  params.rows.forEach((row, rowIdx) => {
    if (cursorY + rowHeight > footerLimitY) {
      doc.addPage();
      cursorY = 16;
      cursorY = drawTableHeader(cursorY);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }

    if (rowIdx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, cursorY, contentWidth, rowHeight, 'F');
    }

    doc.setDrawColor(241, 245, 249);
    doc.line(marginX, cursorY + rowHeight, marginX + contentWidth, cursorY + rowHeight);

    doc.setTextColor(30, 41, 59);
    let x = marginX;
    params.columns.forEach((col, colIdx) => {
      const w = colWidths[colIdx];
      const rawCell = row[colIdx] ?? '';
      const cellStr = String(rawCell);
      const maxChars = Math.max(4, Math.floor((w - 3) / 1.75));
      const clipped =
        cellStr.length > maxChars ? `${cellStr.slice(0, maxChars - 1)}…` : cellStr;

      const textX =
        col.align === 'right'
          ? x + w - 2
          : col.align === 'center'
            ? x + w / 2
            : x + 2;
      doc.text(clipped, textX, cursorY + 4.4, {
        align: col.align ?? 'left',
      });
      x += w;
    });

    cursorY += rowHeight;
  });

  // Numeração de páginas no rodapé
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `Aurtistic • Controle Financeiro Pessoal  —  Página ${p} de ${totalPages}`,
      pageWidth / 2,
      pageHeight - 8,
      { align: 'center' }
    );
  }

  return doc.output('blob');
}

export async function exportTransactionsToPdf(
  payload: FinanceTransactionsPdfPayload
): Promise<Blob> {
  const columns: FinancePdfTableColumn[] = [
    { header: 'Data', widthMm: 22, align: 'left' },
    { header: 'Descrição', widthMm: 60, align: 'left' },
    { header: 'Categoria', widthMm: 34, align: 'left' },
    { header: 'Conta', widthMm: 26, align: 'left' },
    { header: 'Tipo', widthMm: 20, align: 'center' },
    { header: 'Valor', widthMm: 28, align: 'right' },
  ];

  const rows = payload.transactions.map((tx) => [
    tx.date,
    tx.description,
    tx.category,
    tx.account ?? '-',
    translateTransactionType(tx.type),
    formatCurrencyBrl(tx.amount),
  ]);

  return buildVectorReportPdf({
    title: payload.title,
    subtitle: payload.subtitle ?? payload.periodLabel,
    kpis: payload.kpis,
    columns,
    rows,
  });
}

export async function exportSimulationToPdf(
  payload: FinanceSimulationPdfPayload
): Promise<Blob> {
  return buildVectorReportPdf({
    title: payload.title,
    subtitle: payload.subtitle,
    metaLines: payload.parametersSummary,
    kpis: payload.kpis,
    columns: payload.columns,
    rows: payload.rows,
  });
}

export async function downloadTransactionsPdf(
  payload: FinanceTransactionsPdfPayload,
  filename = 'relatorio-financeiro.pdf'
): Promise<void> {
  const blob = await exportTransactionsToPdf(payload);
  triggerBrowserDownload(blob, filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

export async function downloadSimulationPdf(
  payload: FinanceSimulationPdfPayload,
  filename = 'simulacao-financeira.pdf'
): Promise<void> {
  const blob = await exportSimulationToPdf(payload);
  triggerBrowserDownload(blob, filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}
