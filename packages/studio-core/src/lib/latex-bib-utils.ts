// Este programa é um software livre (Licença AGPLv3)
// Utilitários puros para documentos LaTeX/BibTeX e Markdown científico:
// - Parser de entradas .bib (parseBibEntries)
// - Extrator de sumário de seções .tex e .md (extractLatexSectionOutline)
// - Indentação / desindentação de linhas com 2 espaços (indentSelectedLines)
// Zero imports '@/'.

import type {
  LatexBibEntry,
  LatexDocSyntax,
  LatexSectionOutlineItem,
} from '../types/studio-suite-contracts';

function stripOuterBracesOrQuotes(raw: string): string {
  let value = raw.trim();
  if (
    (value.startsWith('{') && value.endsWith('}')) ||
    (value.startsWith('"') && value.endsWith('"'))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value.replace(/\s+/g, ' ').trim();
}

function parseBibFields(body: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let i = 0;
  const len = body.length;

  while (i < len) {
    while (i < len && /[\s,]/.test(body[i])) i += 1;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && /[a-zA-Z0-9_-]/.test(body[i])) i += 1;
    const fieldName = body.slice(nameStart, i).toLowerCase();
    if (!fieldName) {
      i += 1;
      continue;
    }

    while (i < len && /\s/.test(body[i])) i += 1;
    if (body[i] !== '=') {
      while (i < len && body[i] !== ',') i += 1;
      continue;
    }
    i += 1; // pula '='
    while (i < len && /\s/.test(body[i])) i += 1;

    let rawValue = '';
    if (body[i] === '{') {
      let depth = 0;
      const valStart = i;
      while (i < len) {
        if (body[i] === '{') depth += 1;
        else if (body[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        i += 1;
      }
      rawValue = body.slice(valStart, i);
    } else if (body[i] === '"') {
      const valStart = i;
      i += 1;
      while (i < len) {
        if (body[i] === '"' && body[i - 1] !== '\\') {
          i += 1;
          break;
        }
        i += 1;
      }
      rawValue = body.slice(valStart, i);
    } else {
      const valStart = i;
      while (i < len && body[i] !== ',' && body[i] !== '}') i += 1;
      rawValue = body.slice(valStart, i);
    }

    fields[fieldName] = stripOuterBracesOrQuotes(rawValue);
  }

  return fields;
}

/**
 * Extrai entradas bibliográficas de um conteúdo `.bib` (`@article{chave,...}`, `@book{...}`, etc.).
 */
export function parseBibEntries(bibContent: string): LatexBibEntry[] {
  const source = String(bibContent || '');
  const entries: LatexBibEntry[] = [];
  const headerRe = /@([a-zA-Z]+)\s*\{\s*([^,\s{}]+)\s*,/g;

  let match: RegExpExecArray | null;
  while ((match = headerRe.exec(source)) !== null) {
    const entryType = match[1].toLowerCase();
    if (entryType === 'comment' || entryType === 'preamble' || entryType === 'string') {
      continue;
    }

    const key = match[2].trim();
    const openBraceIdx = source.indexOf('{', match.index);
    if (openBraceIdx === -1) continue;

    let depth = 0;
    let endIdx = source.length;
    for (let i = openBraceIdx; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }

    const raw = source.slice(match.index, endIdx);
    const bodyStart = match.index + match[0].length;
    const body = source.slice(bodyStart, Math.max(bodyStart, endIdx - 1));
    const fields = parseBibFields(body);

    entries.push({
      key,
      entryType,
      title: fields.title || undefined,
      author: fields.author || undefined,
      year: fields.year || undefined,
      raw,
    });

    headerRe.lastIndex = endIdx;
  }

  return entries;
}

function stripLineComment(line: string): string {
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '%') {
      return line.slice(0, i);
    }
  }
  return line;
}

/**
 * Extrai o sumário clicável de seções (`\section`, `\subsection`, `\subsubsection` ou `#`, `##`, `###`).
 */
export function extractLatexSectionOutline(
  content: string,
  docSyntax: LatexDocSyntax
): LatexSectionOutlineItem[] {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');
  const outline: LatexSectionOutlineItem[] = [];
  let inCodeFence = false;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNumber = idx + 1;
    const rawLine = lines[idx];

    if (docSyntax === 'markdown') {
      const trimmed = rawLine.trim();
      if (trimmed.startsWith('```')) {
        inCodeFence = !inCodeFence;
        continue;
      }
      if (inCodeFence) continue;

      const mdMatch = /^(#{1,3})\s+(.+?)\s*#*$/.exec(trimmed);
      if (mdMatch) {
        const level = mdMatch[1].length as 1 | 2 | 3;
        const title = mdMatch[2].trim();
        if (title) {
          outline.push({
            id: `sec-${lineNumber}-${outline.length}`,
            level,
            title,
            lineNumber,
          });
        }
      }
      continue;
    }

    const cleanLine = stripLineComment(rawLine);
    const texRe = /\\((?:sub){0,2}section)\*?\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;
    let texMatch: RegExpExecArray | null;
    while ((texMatch = texRe.exec(cleanLine)) !== null) {
      const cmd = texMatch[1];
      const title = texMatch[2].trim();
      if (!title) continue;

      const level: 1 | 2 | 3 =
        cmd === 'subsubsection' ? 3 : cmd === 'subsection' ? 2 : 1;

      outline.push({
        id: `sec-${lineNumber}-${outline.length}`,
        level,
        title,
        lineNumber,
      });
    }
  }

  return outline;
}

/**
 * Indenta (2 espaços) ou desindenta (`outdent = true`) as linhas selecionadas para suporte a Tab / Shift+Tab.
 */
export function indentSelectedLines(
  text: string,
  selStart: number,
  selEnd: number,
  outdent = false
): { text: string; selStart: number; selEnd: number } {
  const source = String(text || '');
  const len = source.length;
  const start = Math.max(0, Math.min(selStart, len));
  const end = Math.max(start, Math.min(selEnd, len));

  if (!outdent && start === end) {
    const nextText = `${source.slice(0, start)}  ${source.slice(end)}`;
    return {
      text: nextText,
      selStart: start + 2,
      selEnd: start + 2,
    };
  }

  const lineStartIdx = source.lastIndexOf('\n', Math.max(0, start - 1));
  const blockStart = lineStartIdx === -1 ? 0 : lineStartIdx + 1;

  const effectiveEnd = end > start && source[end - 1] === '\n' ? end - 1 : end;
  const nextNewline = source.indexOf('\n', effectiveEnd);
  const blockEnd = nextNewline === -1 ? len : nextNewline;

  const block = source.slice(blockStart, blockEnd);
  const lines = block.split('\n');

  if (!outdent) {
    const indented = lines.map((line) => `  ${line}`).join('\n');
    const nextText = `${source.slice(0, blockStart)}${indented}${source.slice(blockEnd)}`;
    return {
      text: nextText,
      selStart: start + 2,
      selEnd: end + 2 * lines.length,
    };
  }

  let removedFirst = 0;
  let removedTotal = 0;
  const outdentedLines = lines.map((line, idx) => {
    let removed = 0;
    let nextLine = line;
    if (line.startsWith('  ')) {
      nextLine = line.slice(2);
      removed = 2;
    } else if (line.startsWith(' ') || line.startsWith('\t')) {
      nextLine = line.slice(1);
      removed = 1;
    }
    if (idx === 0) removedFirst = removed;
    removedTotal += removed;
    return nextLine;
  });

  const outdented = outdentedLines.join('\n');
  const nextText = `${source.slice(0, blockStart)}${outdented}${source.slice(blockEnd)}`;
  const nextSelStart = Math.max(blockStart, start - removedFirst);
  const nextSelEnd = Math.max(nextSelStart, end - removedTotal);

  return {
    text: nextText,
    selStart: nextSelStart,
    selEnd: nextSelEnd,
  };
}
