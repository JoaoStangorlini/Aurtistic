// Este programa é um software livre (Licença AGPLv3)

export type NotebookExportFormat = 'pdf' | 'markdown' | 'txt';

export type NotebookExportThemeId =
  | 'editorial_light'
  | 'night_minimal'
  | 'lined_notebook'
  | 'institutional_report'
  | 'aurtistic_dynamic'
  | 'org_dynamic';

export interface NotebookExportTag {
  name: string;
  color?: string;
}

export interface NotebookExportLink {
  type: 'task' | 'project';
  label: string;
}

export interface NotebookExportAttachment {
  name: string;
  size?: number;
  path?: string;
}

export interface NotebookExportEntry {
  id: string;
  title: string;
  content: string;
  entryDate: string;
  authorName?: string;
  dimensions?: string[];
  tags?: NotebookExportTag[];
  links?: NotebookExportLink[];
  attachments?: NotebookExportAttachment[];
}

export interface NotebookExportPayload {
  notebookTitle: string;
  notebookDescription?: string;
  scopeLabel: string;
  organizationName?: string;
  orgAccentColor?: string;
  entries: NotebookExportEntry[];
}

export interface NotebookCustomColors {
  background?: string;
  surface?: string;
  text?: string;
  muted?: string;
  accent?: string;
  border?: string;
}

export interface NotebookExportOptions {
  themeId: NotebookExportThemeId;
  includeCover: boolean;
  includeDate: boolean;
  includeDimensions: boolean;
  includeTags: boolean;
  includeLinks: boolean;
  includeAttachments: boolean;
  customColors?: NotebookCustomColors;
}

export interface NotebookThemePalette {
  id: NotebookExportThemeId;
  background: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  onAccent: string;
  border: string;
  lineColor?: string;
  contrastRatio: number;
  accentContrastRatio: number;
}

export interface NotebookExportThemeMeta {
  id: NotebookExportThemeId;
  label: string;
  description: string;
  requiresOrgScope?: boolean;
  previewColors: {
    bg: string;
    surface: string;
    text: string;
    accent: string;
    lined?: boolean;
  };
}

export const DEFAULT_NOTEBOOK_EXPORT_OPTIONS: NotebookExportOptions = {
  themeId: 'editorial_light',
  includeCover: true,
  includeDate: true,
  includeDimensions: true,
  includeTags: true,
  includeLinks: true,
  includeAttachments: true,
};

export const NOTEBOOK_EXPORT_THEMES: readonly NotebookExportThemeMeta[] = [
  {
    id: 'editorial_light',
    label: 'Editorial Claro',
    description: 'Papel claro de alto contraste, tipografia limpa e leitura confortável.',
    previewColors: {
      bg: '#FAF8F5',
      surface: '#FFFFFF',
      text: '#1C1917',
      accent: '#B45309',
    },
  },
  {
    id: 'night_minimal',
    label: 'Noturno Minimal',
    description: 'Fundo escuro fosco com contraste suave para leitura noturna.',
    previewColors: {
      bg: '#0F172A',
      surface: '#1E293B',
      text: '#F1F5F9',
      accent: '#38BDF8',
    },
  },
  {
    id: 'lined_notebook',
    label: 'Caderno Pautado',
    description: 'Folha pautada clássica com linhas horizontais sutis e margem lateral.',
    previewColors: {
      bg: '#FFFDF7',
      surface: '#FFFBEB',
      text: '#1E293B',
      accent: '#DC2626',
      lined: true,
    },
  },
  {
    id: 'institutional_report',
    label: 'Relatório Institucional',
    description: 'Layout estruturado em azul-marinho e cinza para prestação de contas.',
    previewColors: {
      bg: '#FFFFFF',
      surface: '#F1F5F9',
      text: '#0F172A',
      accent: '#1D4ED8',
    },
  },
  {
    id: 'aurtistic_dynamic',
    label: 'Tema Dinâmico do Aurtistic',
    description: 'Adapta-se às cores do tema ativo no Aurtistic com contraste WCAG AA.',
    previewColors: {
      bg: '#0B1120',
      surface: '#162033',
      text: '#F8FAFC',
      accent: '#6366F1',
    },
  },
  {
    id: 'org_dynamic',
    label: 'Tema Dinâmico da Organização',
    description: 'Usa a cor de destaque da organização com contraste WCAG AA garantido.',
    requiresOrgScope: true,
    previewColors: {
      bg: '#F8FAFC',
      surface: '#FFFFFF',
      text: '#0F172A',
      accent: '#2563EB',
    },
  },
];

// ---------------------------------------------------------------------------
// Utilitários de Cor e Contraste WCAG 2.1
// ---------------------------------------------------------------------------

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function normalizeHexColor(hex: string, fallback: string): string {
  const clean = hex.trim();
  const match3 = /^#([0-9a-f]{3})$/i.exec(clean);
  if (match3) {
    const [r, g, b] = match3[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const match6 = /^#([0-9a-f]{6})$/i.exec(clean);
  if (match6) {
    return `#${match6[1]}`.toUpperCase();
  }
  return fallback.toUpperCase();
}

export function normalizeCssColorToHex(input: string | undefined, fallback: string): string {
  if (!input || !input.trim()) return normalizeHexColor(fallback, '#0F172A');
  const trimmed = input.trim();

  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) {
    return normalizeHexColor(trimmed, fallback);
  }

  const rgbMatch = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(trimmed);
  if (rgbMatch) {
    const r = clampByte(Number(rgbMatch[1])).toString(16).padStart(2, '0');
    const g = clampByte(Number(rgbMatch[2])).toString(16).padStart(2, '0');
    const b = clampByte(Number(rgbMatch[3])).toString(16).padStart(2, '0');
    return `#${r}${g}${b}`.toUpperCase();
  }

  // Converte oklch(), hsl(), color-mix() no browser via Canvas 2D sem depender de DOM layout
  if (typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#000000';
        ctx.fillStyle = trimmed;
        const resolved = ctx.fillStyle;
        if (typeof resolved === 'string') {
          if (/^#([0-9a-f]{6})$/i.test(resolved)) {
            return resolved.toUpperCase();
          }
          const parsedRgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(resolved);
          if (parsedRgb) {
            const r = clampByte(Number(parsedRgb[1])).toString(16).padStart(2, '0');
            const g = clampByte(Number(parsedRgb[2])).toString(16).padStart(2, '0');
            const b = clampByte(Number(parsedRgb[3])).toString(16).padStart(2, '0');
            return `#${r}${g}${b}`.toUpperCase();
          }
        }
        // Fallback pixel read se ctx.fillStyle ainda devolver oklch em algum motor
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillRect(0, 0, 1, 1);
        const pixel = ctx.getImageData(0, 0, 1, 1).data;
        if (pixel[3] > 0) {
          const r = pixel[0].toString(16).padStart(2, '0');
          const g = pixel[1].toString(16).padStart(2, '0');
          const b = pixel[2].toString(16).padStart(2, '0');
          return `#${r}${g}${b}`.toUpperCase();
        }
      }
    } catch {
      return normalizeHexColor(fallback, '#0F172A');
    }
  }

  return normalizeHexColor(fallback, '#0F172A');
}

export function hexToRgb(hex: string): [number, number, number] {
  const safe = normalizeHexColor(hex, '#000000');
  return [
    parseInt(safe.slice(1, 3), 16),
    parseInt(safe.slice(3, 5), 16),
    parseInt(safe.slice(5, 7), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${clampByte(r).toString(16).padStart(2, '0')}${clampByte(g).toString(16).padStart(2, '0')}${clampByte(b).toString(16).padStart(2, '0')}`.toUpperCase();
}

export function getRelativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function getWcagContrastRatio(hexA: string, hexB: string): number {
  const l1 = getRelativeLuminance(hexA);
  const l2 = getRelativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const t = Math.max(0, Math.min(1, weightB));
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

export function ensureWcagContrast(
  fgHex: string,
  bgHex: string,
  minRatio = 4.5
): string {
  const safeBg = normalizeHexColor(bgHex, '#FFFFFF');
  const safeFg = normalizeHexColor(fgHex, '#0F172A');
  if (getWcagContrastRatio(safeFg, safeBg) >= minRatio) {
    return safeFg;
  }

  const bgLum = getRelativeLuminance(safeBg);
  const targetExtreme = bgLum > 0.4 ? '#0B0F19' : '#FFFFFF';

  for (let step = 1; step <= 20; step++) {
    const candidate = mixHex(safeFg, targetExtreme, step / 20);
    if (getWcagContrastRatio(candidate, safeBg) >= minRatio) {
      return candidate;
    }
  }

  return targetExtreme;
}

function pickAccessibleOnAccent(accentHex: string): string {
  const whiteContrast = getWcagContrastRatio('#FFFFFF', accentHex);
  const darkContrast = getWcagContrastRatio('#0F172A', accentHex);
  return whiteContrast >= darkContrast ? '#FFFFFF' : '#0F172A';
}

function readAurtisticCssVars(): NotebookCustomColors {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {};
  }
  try {
    const styles = getComputedStyle(document.documentElement);
    const read = (varName: string, fallback: string) =>
      normalizeCssColorToHex(styles.getPropertyValue(varName), fallback);

    return {
      background: read('--bg-app', '#0F172A'),
      surface: read('--bg-surface', '#1E293B'),
      text: read('--text-primary', '#F8FAFC'),
      muted: read('--text-muted', '#94A3B8'),
      accent: read('--accent-primary', '#6366F1'),
      border: read('--border-subtle', '#334155'),
    };
  } catch {
    return {};
  }
}

export function resolveNotebookThemePalette(
  themeId: NotebookExportThemeId,
  options?: {
    orgAccentColor?: string;
    orgName?: string;
    customColors?: NotebookCustomColors;
  }
): NotebookThemePalette {
  let background = '#FAF8F5';
  let surface = '#FFFFFF';
  let text = '#1C1917';
  let muted = '#57534E';
  let accent = '#B45309';
  let border = '#E7E5E4';
  let lineColor: string | undefined;

  switch (themeId) {
    case 'editorial_light':
      background = '#FAF8F5';
      surface = '#FFFFFF';
      text = '#1C1917';
      muted = '#57534E';
      accent = '#B45309';
      border = '#E7E5E4';
      break;

    case 'night_minimal':
      background = '#0F172A';
      surface = '#1E293B';
      text = '#F1F5F9';
      muted = '#94A3B8';
      accent = '#38BDF8';
      border = '#334155';
      break;

    case 'lined_notebook':
      background = '#FFFDF7';
      surface = '#FFFBEB';
      text = '#1E293B';
      muted = '#475569';
      accent = '#DC2626';
      border = '#E2E8F0';
      lineColor = '#CBD5E1';
      break;

    case 'institutional_report':
      background = '#FFFFFF';
      surface = '#F1F5F9';
      text = '#0F172A';
      muted = '#475569';
      accent = '#1D4ED8';
      border = '#CBD5E1';
      break;

    case 'aurtistic_dynamic': {
      const cssVars = readAurtisticCssVars();
      const custom = options?.customColors;
      background = normalizeCssColorToHex(custom?.background || cssVars.background, '#0F172A');
      surface = normalizeCssColorToHex(custom?.surface || cssVars.surface, '#1E293B');
      text = normalizeCssColorToHex(custom?.text || cssVars.text, '#F8FAFC');
      muted = normalizeCssColorToHex(custom?.muted || cssVars.muted, '#94A3B8');
      accent = normalizeCssColorToHex(custom?.accent || cssVars.accent, '#6366F1');
      border = normalizeCssColorToHex(custom?.border || cssVars.border, '#334155');
      break;
    }

    case 'org_dynamic': {
      const rawOrgAccent = normalizeCssColorToHex(options?.orgAccentColor, '#2563EB');
      accent = rawOrgAccent;
      background = mixHex('#FFFFFF', rawOrgAccent, 0.04);
      surface = '#FFFFFF';
      text = '#0F172A';
      muted = '#475569';
      border = mixHex('#CBD5E1', rawOrgAccent, 0.18);
      break;
    }
  }

  const verifiedText = ensureWcagContrast(text, background, 4.5);
  const verifiedSurfaceText = ensureWcagContrast(verifiedText, surface, 4.5);
  const verifiedMuted = ensureWcagContrast(muted, background, 4.5);
  const onAccent = pickAccessibleOnAccent(accent);

  return {
    id: themeId,
    background,
    surface,
    text: verifiedSurfaceText,
    muted: verifiedMuted,
    accent,
    onAccent,
    border,
    lineColor,
    contrastRatio: getWcagContrastRatio(verifiedSurfaceText, background),
    accentContrastRatio: getWcagContrastRatio(onAccent, accent),
  };
}

// ---------------------------------------------------------------------------
// Formatação de Dados
// ---------------------------------------------------------------------------

function formatEntryDate(rawDate: string): string {
  if (!rawDate) return '';
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return rawDate;
  return parsed.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function stripMarkdownSyntax(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/_(.+?)_/g, '$1')
    .replace(/`{1,3}([^`]+)`{1,3}/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^\s*>\s?/gm, '')
    .trim();
}

function sanitizeFileName(name: string): string {
  const normalized = (name || 'caderno-aurtistic')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || 'caderno-aurtistic';
}

// ---------------------------------------------------------------------------
// Geradores Markdown e Texto Puro
// ---------------------------------------------------------------------------

export function generateNotebookMarkdown(
  payload: NotebookExportPayload,
  options: NotebookExportOptions
): string {
  const lines: string[] = [];

  if (options.includeCover) {
    lines.push(`# ${payload.notebookTitle || 'Caderno sem título'}`);
    lines.push('');
    lines.push(`> **Escopo:** ${payload.scopeLabel}`);
    if (payload.organizationName) {
      lines.push(`> **Organização:** ${payload.organizationName}`);
    }
    lines.push(`> **Registros:** ${payload.entries.length}`);
    lines.push(`> **Exportado em:** ${new Date().toLocaleDateString('pt-BR')}`);
    if (payload.notebookDescription?.trim()) {
      lines.push('');
      lines.push(payload.notebookDescription.trim());
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  payload.entries.forEach((entry, index) => {
    lines.push(`## ${entry.title?.trim() || `Registro #${index + 1}`}`);
    lines.push('');

    const metaParts: string[] = [];
    if (options.includeDate && entry.entryDate) {
      const dateStr = formatEntryDate(entry.entryDate);
      metaParts.push(entry.authorName ? `**Data:** ${dateStr} • **Autor:** ${entry.authorName}` : `**Data:** ${dateStr}`);
    } else if (entry.authorName) {
      metaParts.push(`**Autor:** ${entry.authorName}`);
    }

    if (options.includeDimensions && entry.dimensions && entry.dimensions.length > 0) {
      metaParts.push(`**Dimensões:** ${entry.dimensions.join(', ')}`);
    }

    if (options.includeTags && entry.tags && entry.tags.length > 0) {
      metaParts.push(`**Tags:** ${entry.tags.map((t) => `\`#${t.name}\``).join(' ')}`);
    }

    if (metaParts.length > 0) {
      lines.push(...metaParts);
      lines.push('');
    }

    lines.push(entry.content?.trim() || '_Sem conteúdo._');
    lines.push('');

    if (options.includeLinks && entry.links && entry.links.length > 0) {
      lines.push('**Vínculos:**');
      entry.links.forEach((link) => {
        const prefix = link.type === 'task' ? 'Tarefa' : 'Projeto';
        lines.push(`- [${prefix}] ${link.label}`);
      });
      lines.push('');
    }

    if (options.includeAttachments && entry.attachments && entry.attachments.length > 0) {
      lines.push('**Anexos:**');
      entry.attachments.forEach((att) => {
        const sizeLabel = att.size ? ` (${formatBytes(att.size)})` : '';
        lines.push(`- ${att.name}${sizeLabel}`);
      });
      lines.push('');
    }

    if (index < payload.entries.length - 1) {
      lines.push('---');
      lines.push('');
    }
  });

  if (payload.entries.length === 0) {
    lines.push('_Nenhum registro encontrado neste caderno._');
  }

  return lines.join('\n').trim() + '\n';
}

export function generateNotebookPlainText(
  payload: NotebookExportPayload,
  options: NotebookExportOptions
): string {
  const lines: string[] = [];

  if (options.includeCover) {
    const title = (payload.notebookTitle || 'Caderno sem título').toUpperCase();
    lines.push(title);
    lines.push('='.repeat(Math.min(60, Math.max(12, title.length))));
    lines.push(`Escopo: ${payload.scopeLabel}`);
    if (payload.organizationName) {
      lines.push(`Organização: ${payload.organizationName}`);
    }
    lines.push(`Registros: ${payload.entries.length}`);
    lines.push(`Exportado em: ${new Date().toLocaleDateString('pt-BR')}`);
    if (payload.notebookDescription?.trim()) {
      lines.push('');
      lines.push(stripMarkdownSyntax(payload.notebookDescription));
    }
    lines.push('');
    lines.push('------------------------------------------------------------');
    lines.push('');
  }

  payload.entries.forEach((entry, index) => {
    const entryTitle = entry.title?.trim() || `Registro #${index + 1}`;
    lines.push(`${index + 1}. ${entryTitle}`);
    lines.push('-'.repeat(Math.min(50, entryTitle.length + 4)));

    if (options.includeDate && entry.entryDate) {
      const dateStr = formatEntryDate(entry.entryDate);
      lines.push(entry.authorName ? `Data: ${dateStr} | Autor: ${entry.authorName}` : `Data: ${dateStr}`);
    } else if (entry.authorName) {
      lines.push(`Autor: ${entry.authorName}`);
    }

    if (options.includeDimensions && entry.dimensions && entry.dimensions.length > 0) {
      lines.push(`Dimensões: ${entry.dimensions.join(', ')}`);
    }

    if (options.includeTags && entry.tags && entry.tags.length > 0) {
      lines.push(`Tags: ${entry.tags.map((t) => `#${t.name}`).join(', ')}`);
    }

    lines.push('');
    lines.push(stripMarkdownSyntax(entry.content || 'Sem conteúdo.'));
    lines.push('');

    if (options.includeLinks && entry.links && entry.links.length > 0) {
      lines.push('Vínculos:');
      entry.links.forEach((link) => {
        const prefix = link.type === 'task' ? 'Tarefa' : 'Projeto';
        lines.push(`  - [${prefix}] ${link.label}`);
      });
      lines.push('');
    }

    if (options.includeAttachments && entry.attachments && entry.attachments.length > 0) {
      lines.push('Anexos:');
      entry.attachments.forEach((att) => {
        const sizeLabel = att.size ? ` (${formatBytes(att.size)})` : '';
        lines.push(`  - ${att.name}${sizeLabel}`);
      });
      lines.push('');
    }

    if (index < payload.entries.length - 1) {
      lines.push('------------------------------------------------------------');
      lines.push('');
    }
  });

  if (payload.entries.length === 0) {
    lines.push('Nenhum registro encontrado neste caderno.');
  }

  return lines.join('\n').trim() + '\n';
}

// ---------------------------------------------------------------------------
// Gerador PDF Vetorial (jsPDF)
// ---------------------------------------------------------------------------

export async function generateNotebookPdfBlob(
  payload: NotebookExportPayload,
  options: NotebookExportOptions
): Promise<Blob> {
  const jspdfMod = await import('jspdf');
  const jsPDF = jspdfMod.jsPDF ?? (jspdfMod as unknown as { default: typeof jspdfMod.jsPDF }).default;
  const palette = resolveNotebookThemePalette(options.themeId, {
    orgAccentColor: payload.orgAccentColor,
    orgName: payload.organizationName,
    customColors: options.customColors,
  });

  const doc = new jsPDF({
    orientation: 'p',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = options.themeId === 'lined_notebook' ? 22 : 18;
  const marginTop = 20;
  const marginBottom = 18;
  const contentW = pageW - marginX - 16;

  const setFillHex = (hex: string) => {
    const [r, g, b] = hexToRgb(hex);
    doc.setFillColor(r, g, b);
  };

  const setTextHex = (hex: string) => {
    const [r, g, b] = hexToRgb(hex);
    doc.setTextColor(r, g, b);
  };

  const setDrawHex = (hex: string) => {
    const [r, g, b] = hexToRgb(hex);
    doc.setDrawColor(r, g, b);
  };

  const paintPageBackground = (isCoverPage: boolean) => {
    setFillHex(palette.background);
    doc.rect(0, 0, pageW, pageH, 'F');

    if (options.themeId === 'lined_notebook' && !isCoverPage) {
      // Margem vertical clássica de caderno pautado
      setDrawHex(palette.accent);
      doc.setLineWidth(0.35);
      doc.line(marginX - 4, 0, marginX - 4, pageH);

      // Pautas horizontais sutis
      setDrawHex(palette.lineColor || palette.border);
      doc.setLineWidth(0.2);
      const lineSpacing = 7;
      for (let y = marginTop + 4; y <= pageH - marginBottom; y += lineSpacing) {
        doc.line(marginX - 4, y, pageW - 14, y);
      }
    }

    if (options.themeId === 'institutional_report' && !isCoverPage) {
      setFillHex(palette.accent);
      doc.rect(0, 0, pageW, 3.5, 'F');
    }
  };

  let cursorY = marginTop;

  const ensureSpace = (neededHeight: number) => {
    if (cursorY + neededHeight > pageH - marginBottom) {
      doc.addPage('a4', 'p');
      paintPageBackground(false);
      cursorY = marginTop;
    }
  };

  // Capa opcional
  if (options.includeCover) {
    paintPageBackground(true);

    // Faixa de acento vertical ou topo
    setFillHex(palette.accent);
    if (options.themeId === 'institutional_report') {
      doc.rect(0, 0, pageW, 34, 'F');
      setTextHex(palette.onAccent);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text(payload.scopeLabel.toUpperCase(), marginX, 16);
      if (payload.organizationName) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.5);
        doc.text(payload.organizationName, marginX, 23);
      }
    } else {
      doc.rect(0, 0, 7, pageH, 'F');
    }

    const titleStartY = options.themeId === 'institutional_report' ? 62 : 76;

    if (options.themeId !== 'institutional_report') {
      setTextHex(palette.accent);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text(payload.scopeLabel.toUpperCase(), marginX, titleStartY - 12);
    }

    setTextHex(palette.text);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(26);
    const titleLines: string[] = doc.splitTextToSize(
      payload.notebookTitle || 'Caderno sem título',
      contentW
    );
    doc.text(titleLines, marginX, titleStartY);

    let coverY = titleStartY + titleLines.length * 10.5 + 4;

    if (payload.notebookDescription?.trim()) {
      setTextHex(palette.muted);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(12);
      const descLines: string[] = doc.splitTextToSize(
        stripMarkdownSyntax(payload.notebookDescription),
        contentW
      );
      doc.text(descLines, marginX, coverY);
      coverY += descLines.length * 6 + 8;
    }

    // Cartão de metadados da capa
    setFillHex(palette.surface);
    setDrawHex(palette.border);
    doc.setLineWidth(0.3);
    doc.roundedRect(marginX, coverY + 4, contentW, 28, 2, 2, 'FD');

    setTextHex(palette.text);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(`Registros incluídos: ${payload.entries.length}`, marginX + 6, coverY + 14);

    setTextHex(palette.muted);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    const exportedText = `Exportado em ${new Date().toLocaleDateString('pt-BR')} • Aurtistic`;
    doc.text(exportedText, marginX + 6, coverY + 22);

    doc.addPage('a4', 'p');
    paintPageBackground(false);
    cursorY = marginTop;
  } else {
    paintPageBackground(false);
    // Cabeçalho compacto quando sem capa
    setTextHex(palette.accent);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(payload.scopeLabel.toUpperCase(), marginX, cursorY);
    cursorY += 6;

    setTextHex(palette.text);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    const headerTitleLines: string[] = doc.splitTextToSize(
      payload.notebookTitle || 'Caderno sem título',
      contentW
    );
    doc.text(headerTitleLines, marginX, cursorY);
    cursorY += headerTitleLines.length * 7 + 4;

    setDrawHex(palette.border);
    doc.setLineWidth(0.35);
    doc.line(marginX, cursorY, pageW - 16, cursorY);
    cursorY += 8;
  }

  if (payload.entries.length === 0) {
    setTextHex(palette.muted);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(11);
    doc.text('Nenhum registro encontrado neste caderno.', marginX, cursorY);
  }

  payload.entries.forEach((entry, index) => {
    ensureSpace(22);

    // Marcador de entrada
    setFillHex(palette.accent);
    doc.rect(marginX, cursorY - 3.5, 2.2, 5.2, 'F');

    setTextHex(palette.text);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    const entryTitleLines: string[] = doc.splitTextToSize(
      entry.title?.trim() || `Registro #${index + 1}`,
      contentW - 5
    );
    doc.text(entryTitleLines, marginX + 4.5, cursorY);
    cursorY += entryTitleLines.length * 5.8 + 1.5;

    // Linha de data / autor / dimensões
    const metaSegments: string[] = [];
    if (options.includeDate && entry.entryDate) {
      metaSegments.push(formatEntryDate(entry.entryDate));
    }
    if (entry.authorName) {
      metaSegments.push(entry.authorName);
    }
    if (options.includeDimensions && entry.dimensions && entry.dimensions.length > 0) {
      metaSegments.push(`Dimensões: ${entry.dimensions.join(', ')}`);
    }

    if (metaSegments.length > 0) {
      ensureSpace(6);
      setTextHex(palette.muted);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const metaLines: string[] = doc.splitTextToSize(metaSegments.join('  •  '), contentW);
      doc.text(metaLines, marginX, cursorY);
      cursorY += metaLines.length * 4.5 + 1.5;
    }

    // Tags
    if (options.includeTags && entry.tags && entry.tags.length > 0) {
      ensureSpace(7);
      setTextHex(palette.accent);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      const tagText = entry.tags.map((t) => `#${t.name}`).join('   ');
      const tagLines: string[] = doc.splitTextToSize(tagText, contentW);
      doc.text(tagLines, marginX, cursorY);
      cursorY += tagLines.length * 4.2 + 2;
    }

    cursorY += 1.5;

    // Conteúdo com quebra linha a linha para suportar textos longos entre páginas
    const cleanBody = stripMarkdownSyntax(entry.content || 'Sem conteúdo.');
    const paragraphs = cleanBody.split(/\n{2,}/);

    setTextHex(palette.text);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    const lineHeight = options.themeId === 'lined_notebook' ? 7 : 5.4;

    paragraphs.forEach((paragraph) => {
      const wrappedLines: string[] = doc.splitTextToSize(paragraph.trim(), contentW);
      wrappedLines.forEach((line) => {
        ensureSpace(lineHeight + 1);
        doc.text(line, marginX, cursorY);
        cursorY += lineHeight;
      });
      cursorY += 2.5;
    });

    // Vínculos
    if (options.includeLinks && entry.links && entry.links.length > 0) {
      ensureSpace(10);
      setTextHex(palette.muted);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.text('Vínculos:', marginX, cursorY);
      cursorY += 4.5;

      doc.setFont('helvetica', 'normal');
      entry.links.forEach((link) => {
        ensureSpace(5);
        const prefix = link.type === 'task' ? 'Tarefa' : 'Projeto';
        const linkLines: string[] = doc.splitTextToSize(`• [${prefix}] ${link.label}`, contentW - 4);
        doc.text(linkLines, marginX + 2, cursorY);
        cursorY += linkLines.length * 4.4;
      });
      cursorY += 2;
    }

    // Anexos
    if (options.includeAttachments && entry.attachments && entry.attachments.length > 0) {
      ensureSpace(10);
      setTextHex(palette.muted);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.text('Anexos:', marginX, cursorY);
      cursorY += 4.5;

      doc.setFont('helvetica', 'normal');
      entry.attachments.forEach((att) => {
        ensureSpace(5);
        const sizeLabel = att.size ? ` (${formatBytes(att.size)})` : '';
        const attLines: string[] = doc.splitTextToSize(`• ${att.name}${sizeLabel}`, contentW - 4);
        doc.text(attLines, marginX + 2, cursorY);
        cursorY += attLines.length * 4.4;
      });
      cursorY += 2;
    }

    // Separador entre registros
    if (index < payload.entries.length - 1) {
      cursorY += 3;
      ensureSpace(8);
      setDrawHex(palette.border);
      doc.setLineWidth(0.25);
      doc.line(marginX, cursorY, pageW - 16, cursorY);
      cursorY += 7;
    }
  });

  // Numeração de páginas no rodapé
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    if (options.includeCover && p === 1) continue;
    setTextHex(palette.muted);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(payload.notebookTitle || 'Aurtistic', marginX, pageH - 8);
    doc.text(`Página ${p} de ${totalPages}`, pageW - 16, pageH - 8, { align: 'right' });
  }

  return doc.output('blob');
}

// ---------------------------------------------------------------------------
// Disparo de Download
// ---------------------------------------------------------------------------

function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('Download disponível apenas no navegador.');
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportNotebook(
  payload: NotebookExportPayload,
  format: NotebookExportFormat,
  options: NotebookExportOptions
): Promise<void> {
  const baseName = sanitizeFileName(payload.notebookTitle);

  if (format === 'pdf') {
    const blob = await generateNotebookPdfBlob(payload, options);
    triggerBlobDownload(blob, `${baseName}.pdf`);
    return;
  }

  if (format === 'markdown') {
    const content = generateNotebookMarkdown(payload, options);
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    triggerBlobDownload(blob, `${baseName}.md`);
    return;
  }

  const content = generateNotebookPlainText(payload, options);
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  triggerBlobDownload(blob, `${baseName}.txt`);
}
