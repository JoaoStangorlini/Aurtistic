// Este programa é um software livre (Licença AGPLv3)
// Catálogo unificado das 17 fórmulas do HUB + gregas/operadores + conversor Markdown -> LaTeX compilável
// + persistência de fórmulas recentes por projeto/sessão.
// Zero imports '@/'.

import type { LatexDocSyntax } from '../types/studio-suite-contracts';

export interface LatexCatalogFormula {
  id: string;
  label: string;
  formula: string;
  display: string;
  displayMode?: boolean;
  category: 'algebra' | 'calculo' | 'fisica' | 'estrutura';
}

/**
 * Piso mínimo obrigatório: 17 fórmulas exatas portadas de `HUB LabDiv/.../TextBlock.tsx`.
 */
export const HUB_LATEX_CATALOG: LatexCatalogFormula[] = [
  { id: 'frac', label: 'Fração', formula: '\\frac{a}{b}', display: 'a/b', category: 'algebra' },
  { id: 'sqrt', label: 'Raiz Quadrada', formula: '\\sqrt{x}', display: '√x', category: 'algebra' },
  { id: 'pow', label: 'Expoente', formula: 'x^{n}', display: 'xⁿ', category: 'algebra' },
  { id: 'sub', label: 'Subscrito', formula: 'x_{i}', display: 'xᵢ', category: 'algebra' },
  { id: 'int', label: 'Integral', formula: '\\int_{a}^{b} f(x) \\, dx', display: '∫ f(x)dx', category: 'calculo' },
  { id: 'sum', label: 'Somatório', formula: '\\sum_{i=1}^{n} x_i', display: 'Σ xᵢ', category: 'calculo' },
  { id: 'prod', label: 'Produtório', formula: '\\prod_{i=1}^{n} x_i', display: 'Π xᵢ', category: 'calculo' },
  { id: 'lim', label: 'Limite', formula: '\\lim_{x \\to \\infty} f(x)', display: 'lim f(x)', category: 'calculo' },
  { id: 'partial', label: 'Derivada Parcial', formula: '\\frac{\\partial f}{\\partial x}', display: '∂f/∂x', category: 'calculo' },
  { id: 'vec', label: 'Vetor', formula: '\\vec{v}', display: 'v⃗', category: 'fisica' },
  { id: 'matrix', label: 'Matriz 2×2', formula: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', display: '(a b; c d)', category: 'algebra' },
  { id: 'einstein', label: 'E = mc²', formula: 'E = mc^2', display: 'E=mc²', category: 'fisica' },
  { id: 'schrodinger', label: 'Eq. de Schrödinger', formula: 'i\\hbar \\frac{\\partial}{\\partial t}\\Psi = \\hat{H}\\Psi', display: 'iℏ∂Ψ/∂t', category: 'fisica' },
  { id: 'newton', label: 'Lei de Newton', formula: 'F = m \\cdot a', display: 'F=ma', category: 'fisica' },
  { id: 'euler', label: 'Eq. de Euler', formula: 'e^{i\\pi} + 1 = 0', display: 'eⁱᵖ+1=0', category: 'algebra' },
  { id: 'trig', label: 'Seno / Cosseno', formula: '\\sin^2\\theta + \\cos^2\\theta = 1', display: 'sin²+cos²=1', category: 'algebra' },
  { id: 'display_block', label: 'Bloco Display', formula: 'E = mc^2', display: '$$…$$', displayMode: true, category: 'estrutura' },
];

export interface LatexQuickSymbol {
  label: string;
  tex: string;
  symbol: string;
}

export const LATEX_GREEK_AND_OPERATORS: LatexQuickSymbol[] = [
  { label: 'Alfa', tex: '\\alpha', symbol: 'α' },
  { label: 'Beta', tex: '\\beta', symbol: 'β' },
  { label: 'Gama', tex: '\\gamma', symbol: 'γ' },
  { label: 'Delta', tex: '\\Delta', symbol: 'Δ' },
  { label: 'Teta', tex: '\\theta', symbol: 'θ' },
  { label: 'Lambda', tex: '\\lambda', symbol: 'λ' },
  { label: 'Mi', tex: '\\mu', symbol: 'μ' },
  { label: 'Pi', tex: '\\pi', symbol: 'π' },
  { label: 'Sigma', tex: '\\sigma', symbol: 'σ' },
  { label: 'Ômega', tex: '\\Omega', symbol: 'Ω' },
  { label: 'Psi', tex: '\\Psi', symbol: 'Ψ' },
  { label: 'Phi', tex: '\\varphi', symbol: 'φ' },
  { label: 'Nabla', tex: '\\nabla', symbol: '∇' },
  { label: 'ℏ', tex: '\\hbar', symbol: 'ℏ' },
  { label: 'Infinito', tex: '\\infty', symbol: '∞' },
  { label: 'Aprox.', tex: '\\approx', symbol: '≈' },
  { label: 'Diferente', tex: '\\neq', symbol: '≠' },
  { label: 'Menor/igual', tex: '\\leq', symbol: '≤' },
  { label: 'Maior/igual', tex: '\\geq', symbol: '≥' },
  { label: 'Mais/menos', tex: '\\pm', symbol: '±' },
  { label: 'Seta', tex: '\\rightarrow', symbol: '→' },
  { label: 'Produto escalar', tex: '\\cdot', symbol: '·' },
  { label: 'Produto vetorial', tex: '\\times', symbol: '×' },
  { label: 'Equivalente', tex: '\\equiv', symbol: '≡' },
];

/**
 * Formata uma expressão TeX bruta de acordo com a sintaxe ativa do documento.
 */
export function formatFormulaSnippetForSyntax(
  rawTex: string,
  docSyntax: LatexDocSyntax,
  displayMode = false
): string {
  const clean = String(rawTex || '')
    .trim()
    .replace(/^\$\$\s*|\s*\$\$$/g, '')
    .replace(/^\$\s*|\s*\$$/g, '');

  if (!clean) return '';

  if (docSyntax === 'latex') {
    return displayMode ? `\n\\[\n  ${clean}\n\\]\n` : `$${clean}$`;
  }
  return displayMode ? `\n$$\n${clean}\n$$\n` : `$${clean}$`;
}

function escapeLatexPlainText(text: string): string {
  return text
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([&%#_{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

function convertMarkdownInlineToTex(line: string): string {
  // Preserva trechos matemáticos $...$ sem escapar backslashes internos
  const parts = line.split(/(\$[^$\n]+\$)/g);
  return parts
    .map((part) => {
      if (part.startsWith('$') && part.endsWith('$') && part.length >= 2) {
        return part;
      }
      let out = escapeLatexPlainText(part);
      out = out.replace(/\*\*([^*]+)\*\*/g, '\\textbf{$1}');
      out = out.replace(/\*([^*]+)\*/g, '\\textit{$1}');
      out = out.replace(/==([^=]+)==/g, '\\textbf{$1}');
      out = out.replace(/`([^`]+)`/g, '\\texttt{$1}');
      return out;
    })
    .join('');
}

/**
 * Converte um documento Markdown (Etapa 2) para `.tex` compilável (export Overleaf .zip).
 */
export function markdownToCompilableTex(
  markdown: string,
  title = 'Material Científico',
  author = 'Equipe de Divulgação Científica'
): string {
  const safeTitle = escapeLatexPlainText(String(title || 'Material Científico').trim());
  const safeAuthor = escapeLatexPlainText(String(author || 'Equipe de Divulgação Científica').trim());

  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const bodyOut: string[] = [];
  let inDisplayMath = false;
  let inItemize = false;
  let inEnumerate = false;

  const closeLists = () => {
    if (inItemize) {
      bodyOut.push('\\end{itemize}');
      inItemize = false;
    }
    if (inEnumerate) {
      bodyOut.push('\\end{enumerate}');
      inEnumerate = false;
    }
  };

  for (const rawLine of lines) {
    const cleanLine = rawLine.replace(/^\{align:(?:left|center|right|justify)\}/, '');
    const trimmed = cleanLine.trim();

    if (trimmed === '$$') {
      closeLists();
      bodyOut.push(inDisplayMath ? '\\]' : '\\[');
      inDisplayMath = !inDisplayMath;
      continue;
    }

    if (inDisplayMath) {
      bodyOut.push(cleanLine);
      continue;
    }

    if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
      closeLists();
      bodyOut.push(`\\[\n  ${trimmed.slice(2, -2).trim()}\n\\]`);
      continue;
    }

    if (!trimmed) {
      closeLists();
      bodyOut.push('');
      continue;
    }

    if (trimmed.startsWith('### ')) {
      closeLists();
      bodyOut.push(`\\subsubsection{${convertMarkdownInlineToTex(trimmed.slice(4))}}`);
      continue;
    }
    if (trimmed.startsWith('## ')) {
      closeLists();
      bodyOut.push(`\\subsection{${convertMarkdownInlineToTex(trimmed.slice(3))}}`);
      continue;
    }
    if (trimmed.startsWith('# ')) {
      closeLists();
      bodyOut.push(`\\section{${convertMarkdownInlineToTex(trimmed.slice(2))}}`);
      continue;
    }

    const ulMatch = trimmed.match(/^[-*]\s+(?:\[( |x|X)\]\s+)?(.*)$/);
    if (ulMatch) {
      if (inEnumerate) {
        bodyOut.push('\\end{enumerate}');
        inEnumerate = false;
      }
      if (!inItemize) {
        bodyOut.push('\\begin{itemize}');
        inItemize = true;
      }
      const prefix = ulMatch[1] ? (ulMatch[1].toLowerCase() === 'x' ? '[x] ' : '[ ] ') : '';
      bodyOut.push(`  \\item ${prefix}${convertMarkdownInlineToTex(ulMatch[2])}`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.*)$/);
    if (olMatch) {
      if (inItemize) {
        bodyOut.push('\\end{itemize}');
        inItemize = false;
      }
      if (!inEnumerate) {
        bodyOut.push('\\begin{enumerate}');
        inEnumerate = true;
      }
      bodyOut.push(`  \\item ${convertMarkdownInlineToTex(olMatch[1])}`);
      continue;
    }

    if (trimmed.startsWith('> ')) {
      closeLists();
      bodyOut.push(`\\begin{quote}\n${convertMarkdownInlineToTex(trimmed.slice(2))}\n\\end{quote}`);
      continue;
    }

    closeLists();
    bodyOut.push(convertMarkdownInlineToTex(cleanLine));
  }

  closeLists();
  if (inDisplayMath) bodyOut.push('\\]');

  return [
    '\\documentclass[12pt,a4paper]{article}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage[brazil]{babel}',
    '\\usepackage{amsmath,amssymb,amsfonts}',
    '\\usepackage{graphicx}',
    '\\usepackage{hyperref}',
    '',
    `\\title{${safeTitle}}`,
    `\\author{${safeAuthor}}`,
    '\\date{\\today}',
    '',
    '\\begin{document}',
    '\\maketitle',
    '',
    ...bodyOut,
    '',
    '\\end{document}',
    '',
  ].join('\n');
}

// ============================================================================
// FÓRMULAS RECENTES DA SESSÃO (Reaproveitamento entre Etapa 2 <-> Etapa 3)
// ============================================================================

const RECENT_FORMULAS_KEY_PREFIX = 'aurtistic_studio_recent_formulas_v1';
const MAX_RECENT_FORMULAS = 12;

export interface RecentFormulaEntry {
  tex: string;
  label?: string;
  usedAt: number;
}

function buildRecentKey(projectId?: string): string {
  const cleanId = String(projectId || 'global').trim() || 'global';
  return `${RECENT_FORMULAS_KEY_PREFIX}:${cleanId}`;
}

export function loadRecentFormulas(projectId?: string): RecentFormulaEntry[] {
  if (typeof window === 'undefined' || !window.sessionStorage) return [];
  try {
    const raw = window.sessionStorage.getItem(buildRecentKey(projectId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.tex === 'string' && item.tex.trim().length > 0)
      .slice(0, MAX_RECENT_FORMULAS);
  } catch {
    return [];
  }
}

export function recordRecentFormula(
  tex: string,
  label?: string,
  projectId?: string
): RecentFormulaEntry[] {
  const cleanTex = String(tex || '').trim();
  if (!cleanTex) return loadRecentFormulas(projectId);

  const existing = loadRecentFormulas(projectId).filter((item) => item.tex !== cleanTex);
  const next: RecentFormulaEntry[] = [
    { tex: cleanTex, label: label || undefined, usedAt: Date.now() },
    ...existing,
  ].slice(0, MAX_RECENT_FORMULAS);

  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(buildRecentKey(projectId), JSON.stringify(next));
    } catch {
      // Ignora caso sessionStorage esteja indisponível/cheio
    }
  }
  return next;
}
