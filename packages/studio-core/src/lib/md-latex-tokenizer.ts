// Este programa é um software livre (Licença AGPLv3)
// Tokenizador Unificado Markdown × LaTeX em Passagem Única (100% puro, zero DOM/@/)

import type { RichDocAlign, RichDocCalloutKind } from '../types/studio-suite-contracts';

export type InlineTokenKind = 'text' | 'latex' | 'latex_block' | 'code';

export interface InlineToken {
  kind: InlineTokenKind;
  text: string;
  colorCode?: string | null;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  highlight?: boolean;
  isAccent?: boolean;
}

export type BlockKind =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullet'
  | 'ordered'
  | 'checklist'
  | 'quote'
  | 'callout'
  | 'math_block';

export interface BlockLine {
  blockKind: BlockKind;
  content: string;
  prefixLabel?: string;
  align?: RichDocAlign;
  calloutKind?: RichDocCalloutKind;
  checked?: boolean;
}

const ALIGN_PREFIX_RE = /^\{align:(left|center|right|justify)\}\s*/i;
const ALIGN_SUFFIX_RE = /\s*\{align:(left|center|right|justify)\}$/i;

export function extractLineAlignment(rawLine: string): {
  line: string;
  align?: RichDocAlign;
} {
  let line = rawLine;
  let align: RichDocAlign | undefined;

  const prefixMatch = ALIGN_PREFIX_RE.exec(line);
  if (prefixMatch) {
    align = prefixMatch[1].toLowerCase() as RichDocAlign;
    line = line.slice(prefixMatch[0].length);
  } else {
    const suffixMatch = ALIGN_SUFFIX_RE.exec(line);
    if (suffixMatch) {
      align = suffixMatch[1].toLowerCase() as RichDocAlign;
      line = line.slice(0, suffixMatch.index);
    }
  }

  return { line, align };
}

export function parseMarkdownBlockLine(rawLine: string): BlockLine {
  const { line, align } = extractLineAlignment(rawLine);
  const trimmed = line.trim();

  if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length >= 4) {
    return {
      blockKind: 'math_block',
      content: trimmed.slice(2, -2).trim(),
      align,
    };
  }
  if (line.startsWith('### ')) {
    return { blockKind: 'h3', content: line.slice(4), align };
  }
  if (line.startsWith('## ')) {
    return { blockKind: 'h2', content: line.slice(3), align };
  }
  if (line.startsWith('# ')) {
    return { blockKind: 'h1', content: line.slice(2), align };
  }

  const checklistMatch = /^[-*•]\s+\[([ xX])\]\s*(.*)$/.exec(line);
  if (checklistMatch) {
    const checked = checklistMatch[1].toLowerCase() === 'x';
    return {
      blockKind: 'checklist',
      content: checklistMatch[2],
      checked,
      prefixLabel: checked ? '☑' : '☐',
      align,
    };
  }

  if (/^[-•]\s+/.test(line)) {
    return { blockKind: 'bullet', content: line.replace(/^[-•]\s+/, ''), prefixLabel: '•', align };
  }

  const ordMatch = /^(\d+\.)\s+(.*)$/.exec(line);
  if (ordMatch) {
    return { blockKind: 'ordered', content: ordMatch[2], prefixLabel: ordMatch[1], align };
  }

  const calloutMatch = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(line);
  if (calloutMatch) {
    return {
      blockKind: 'callout',
      calloutKind: calloutMatch[1].toUpperCase() as RichDocCalloutKind,
      content: calloutMatch[2],
      align,
    };
  }

  if (line.startsWith('> ') || line === '>') {
    return { blockKind: 'quote', content: line.startsWith('> ') ? line.slice(2) : '', align };
  }

  return { blockKind: 'paragraph', content: line, align };
}

function isAlnumChar(ch: string | undefined): boolean {
  return Boolean(ch && /[A-Za-z0-9]/.test(ch));
}

function isDigitChar(ch: string | undefined): boolean {
  return Boolean(ch && /[0-9]/.test(ch));
}

function isSpaceChar(ch: string | undefined): boolean {
  return Boolean(ch && /\s/.test(ch));
}

/**
 * Tenta encontrar o fechamento de `$$...$$` (suporta multilinha e `\$` escapado).
 * Retorna o índice do primeiro `$` de fechamento ou -1.
 */
function findClosingDoubleDollar(input: string, startAfterOpen: number): number {
  let i = startAfterOpen;
  while (i < input.length - 1) {
    if (input[i] === '\\') {
      i += 2;
      continue;
    }
    if (input[i] === '$' && input[i + 1] === '$') {
      return i;
    }
    i += 1;
  }
  return -1;
}

/**
 * Tenta encontrar o fechamento de `$...$` inline na mesma linha,
 * respeitando regras estritas anti-moeda:
 * - abertura proibida após [A-Za-z0-9] (ex: R$20, US$50) ou antes de espaço (ex: R$ 20, $ 10)
 * - fechamento proibido após espaço ou antes de [0-9] (ex: $10 e $20)
 */
function findClosingInlineDollar(input: string, openIndex: number): number {
  const prevChar = openIndex > 0 ? input[openIndex - 1] : undefined;
  const nextChar = openIndex + 1 < input.length ? input[openIndex + 1] : undefined;

  if (isAlnumChar(prevChar) || !nextChar || isSpaceChar(nextChar) || nextChar === '$') {
    return -1;
  }

  let i = openIndex + 1;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '\n' || ch === '\r') {
      return -1;
    }
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '$') {
      if (input[i + 1] === '$') {
        return -1;
      }
      const beforeClose = input[i - 1];
      const afterClose = i + 1 < input.length ? input[i + 1] : undefined;
      if (!isSpaceChar(beforeClose) && !isDigitChar(afterClose) && i > openIndex + 1) {
        return i;
      }
      // Mesmo que não feche aqui, continua? Não — em Markdown/LaTeX um `$` ambíguo no meio
      // como `$10 e $20` não deve capturar além do segundo cifrão se for moeda.
      return -1;
    }
    i += 1;
  }
  return -1;
}

interface ProtectedSegment {
  kind: 'text' | 'latex' | 'latex_block' | 'code';
  text: string;
}

/**
 * Passagem 1: protege `\$`, `$$...$$` (multilinha), `$...$` (anti-moeda) e `` `...` ``.
 */
function extractProtectedSegments(input: string): ProtectedSegment[] {
  const segments: ProtectedSegment[] = [];
  let textBuf = '';
  let i = 0;

  const flushText = () => {
    if (textBuf.length > 0) {
      segments.push({ kind: 'text', text: textBuf });
      textBuf = '';
    }
  };

  while (i < input.length) {
    const ch = input[i];

    // 1. Cifrão escapado: \$
    if (ch === '\\' && input[i + 1] === '$') {
      textBuf += '$';
      i += 2;
      continue;
    }

    // 2. Bloco $$...$$ (suporta multilinha)
    if (ch === '$' && input[i + 1] === '$') {
      const closeIdx = findClosingDoubleDollar(input, i + 2);
      if (closeIdx !== -1) {
        const inner = input.slice(i + 2, closeIdx).trim();
        if (inner.length > 0) {
          flushText();
          segments.push({ kind: 'latex_block', text: inner });
          i = closeIdx + 2;
          continue;
        }
      }
      textBuf += '$$';
      i += 2;
      continue;
    }

    // 3. Inline $...$ (estritamente imune a moeda)
    if (ch === '$') {
      const closeIdx = findClosingInlineDollar(input, i);
      if (closeIdx !== -1) {
        const inner = input.slice(i + 1, closeIdx).trim();
        if (inner.length > 0) {
          flushText();
          segments.push({ kind: 'latex', text: inner });
          i = closeIdx + 1;
          continue;
        }
      }
      textBuf += '$';
      i += 1;
      continue;
    }

    // 4. Código inline `...`
    if (ch === '`') {
      const closeTick = input.indexOf('`', i + 1);
      if (closeTick !== -1 && !input.slice(i + 1, closeTick).includes('\n')) {
        const codeContent = input.slice(i + 1, closeTick);
        if (codeContent.length > 0) {
          flushText();
          segments.push({ kind: 'code', text: codeContent });
          i = closeTick + 1;
          continue;
        }
      }
      textBuf += '`';
      i += 1;
      continue;
    }

    textBuf += ch;
    i += 1;
  }

  flushText();
  return segments;
}

/**
 * Passagem 2 sobre segmentos de texto plano: aplica **negrito**, *itálico*, _itálico_,
 * ~~tachado~~, ==marca-texto== e tags IDV [r:...].
 */
function tokenizePlainTextStyles(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const styleRegex =
    /(\[(r|b|g|y|c|p|w):([^\]]+)\])|(\*\*([^*\n]+)\*\*)|(~~([^~\n]+)~~)|(==([^=\n]+)==)|(\*([^*\n]+)\*)|(_([^_\n]+)_)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = styleRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'text', text: text.slice(lastIndex, match.index) });
    }

    if (match[1]) {
      tokens.push({ kind: 'text', text: match[3], colorCode: match[2], isAccent: true });
    } else if (match[4]) {
      tokens.push({ kind: 'text', text: match[5], bold: true });
    } else if (match[6]) {
      tokens.push({ kind: 'text', text: match[7], strike: true });
    } else if (match[8]) {
      tokens.push({ kind: 'text', text: match[9], highlight: true });
    } else if (match[10]) {
      tokens.push({ kind: 'text', text: match[11], italic: true, isAccent: true });
    } else if (match[12]) {
      tokens.push({ kind: 'text', text: match[13], italic: true });
    }

    lastIndex = styleRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push({ kind: 'text', text: text.slice(lastIndex) });
  }

  return tokens;
}

/**
 * Passagem única lógica: extrai $$/$/`código` ANTES de aplicar regras de Markdown
 * (**negrito**, *itálico*, _itálico_, ~~tachado~~, ==marca-texto==) e tags IDV [r:...],
 * evitando que $x_i * y_j$ dispare itálico e protegendo valores monetários (R$ 20, US$50, $10 e $20).
 */
export function tokenizeMarkdownAndLatexLine(input: string): InlineToken[] {
  if (!input) return [];
  const protectedSegments = extractProtectedSegments(input);
  const tokens: InlineToken[] = [];

  for (const seg of protectedSegments) {
    if (seg.kind === 'text') {
      tokens.push(...tokenizePlainTextStyles(seg.text));
    } else {
      tokens.push({ kind: seg.kind, text: seg.text });
    }
  }

  return tokens;
}
