// Este programa é um software livre (Licença AGPLv3)
// Serializador bidirecional Markdown GFM <-> HTML interno do StudioWordDocEditor (Wave 1 - 1A)
// Zero imports '@/'. Funciona em Browser (DOMParser) e Node.js (parser puro).

import type {
  RichDocAlign,
  RichDocCalloutKind,
  RichDocOutlineItem,
} from '../types/studio-suite-contracts';
import { renderKatexInto } from './katex-lazy';
import {
  extractLineAlignment,
  parseMarkdownBlockLine,
  tokenizeMarkdownAndLatexLine,
} from './md-latex-tokenizer';

const SAFE_RICH_URL_RE = /^(https?:\/\/|mailto:)/i;
const DANGEROUS_URL_RE = /^(javascript|data|vbscript|file):/i;
const CALLOUT_KINDS: ReadonlySet<string> = new Set([
  'NOTE',
  'TIP',
  'IMPORTANT',
  'WARNING',
  'CAUTION',
]);

export function isSafeRichUrl(rawUrl: string): boolean {
  const cleaned = String(rawUrl ?? '')
    .replace(/[\u0000-\u001f\u007f\s]+/g, '')
    .trim();
  if (!cleaned) return false;
  if (DANGEROUS_URL_RE.test(cleaned)) return false;
  return SAFE_RICH_URL_RE.test(cleaned);
}

function escapeHtmlAttr(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeHtmlEntities(value: string): string {
  return String(value ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function buildMathChipHtml(tex: string, displayMode: boolean): string {
  const cleanTex = String(tex ?? '').trim();
  const escapedAttr = escapeHtmlAttr(cleanTex);
  const escapedBody = escapeHtmlText(cleanTex);
  if (displayMode) {
    return `<div class="studio-math-chip studio-math-block" contenteditable="false" data-studio-math="${escapedAttr}" data-display-mode="true">${escapedBody}</div>`;
  }
  return `<span class="studio-math-chip" contenteditable="false" data-studio-math="${escapedAttr}" data-display-mode="false">${escapedBody}</span>`;
}

function renderInlineTextWithLinksToHtml(text: string): string {
  const linkRe = /\[([^\]]+)\]\(([^)]+)\)/g;
  let out = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = linkRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out += escapeHtmlText(text.slice(lastIndex, match.index));
    }
    const label = match[1];
    const href = match[2].trim();
    if (isSafeRichUrl(href)) {
      out += `<a href="${escapeHtmlAttr(href)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtmlText(label)}</a>`;
    } else {
      out += escapeHtmlText(label);
    }
    lastIndex = linkRe.lastIndex;
  }

  if (lastIndex < text.length) {
    out += escapeHtmlText(text.slice(lastIndex));
  }
  return out;
}

function inlineMarkdownToHtml(text: string): string {
  const tokens = tokenizeMarkdownAndLatexLine(text);
  let out = '';

  for (const tok of tokens) {
    if (tok.kind === 'latex') {
      out += buildMathChipHtml(tok.text, false);
      continue;
    }
    if (tok.kind === 'latex_block') {
      out += buildMathChipHtml(tok.text, true);
      continue;
    }
    if (tok.kind === 'code') {
      out += `<code>${escapeHtmlText(tok.text)}</code>`;
      continue;
    }

    let chunk = renderInlineTextWithLinksToHtml(tok.text);
    if (tok.highlight) chunk = `<mark>${chunk}</mark>`;
    if (tok.strike) chunk = `<del>${chunk}</del>`;
    if (tok.italic) chunk = `<em>${chunk}</em>`;
    if (tok.bold) chunk = `<strong>${chunk}</strong>`;
    out += chunk;
  }

  return out;
}

function alignAttrs(align?: RichDocAlign): string {
  if (!align || align === 'left') return '';
  return ` data-align="${align}" style="text-align: ${align};"`;
}

/**
 * Faz split de uma linha de tabela GFM preservando `\|` escapado dentro das células.
 */
export function splitGfmTableRow(rawLine: string): string[] {
  let line = rawLine.trim();
  if (line.startsWith('|')) line = line.slice(1);
  if (line.endsWith('|') && !line.endsWith('\\|')) line = line.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\' && line[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (line[i] === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += line[i];
  }
  cells.push(current.trim());
  return cells;
}

export function isGfmTableSeparatorLine(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  const cells = splitGfmTableRow(trimmed);
  if (cells.length === 0) return false;
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
}

function parseTableAlignments(separatorLine: string): Array<RichDocAlign | undefined> {
  return splitGfmTableRow(separatorLine).map((cell) => {
    const c = cell.replace(/\s+/g, '');
    if (c.startsWith(':') && c.endsWith(':')) return 'center';
    if (c.endsWith(':')) return 'right';
    if (c.startsWith(':')) return 'left';
    return undefined;
  });
}

function isGfmTableRowCandidate(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  return trimmed.startsWith('|') && trimmed.length > 1;
}

/**
 * Converte Markdown GFM (+ LaTeX, ==marca-texto==, {align:...}, callouts > [!NOTE])
 * para HTML interno do StudioWordDocEditor.
 */
export function markdownToRichHtml(markdown: string): string {
  const normalized = String(markdown ?? '').replace(/\r\n/g, '\n');
  if (!normalized.trim()) return '<p><br></p>';

  const lines = normalized.split('\n');
  const htmlBlocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // 1. Bloco LaTeX multilinha: $$ ... $$
    if (trimmed.startsWith('$$')) {
      if (trimmed.endsWith('$$') && trimmed.length > 4) {
        const tex = trimmed.slice(2, -2).trim();
        htmlBlocks.push(buildMathChipHtml(tex, true));
        i += 1;
        continue;
      }
      if (trimmed === '$$' || !trimmed.slice(2).includes('$$')) {
        const buf: string[] = [];
        const firstRest = trimmed.slice(2);
        if (firstRest) buf.push(firstRest);
        let j = i + 1;
        let closed = false;
        while (j < lines.length) {
          const nextTrim = lines[j].trim();
          if (nextTrim.endsWith('$$')) {
            const beforeEnd = nextTrim.slice(0, -2);
            if (beforeEnd) buf.push(beforeEnd);
            closed = true;
            break;
          }
          buf.push(lines[j]);
          j += 1;
        }
        if (closed) {
          htmlBlocks.push(buildMathChipHtml(buf.join('\n').trim(), true));
          i = j + 1;
          continue;
        }
      }
    }

    // 2. Tabela GFM (cabeçalho + separador + linhas)
    if (
      i + 1 < lines.length &&
      isGfmTableRowCandidate(rawLine) &&
      isGfmTableSeparatorLine(lines[i + 1])
    ) {
      const headers = splitGfmTableRow(rawLine);
      const alignments = parseTableAlignments(lines[i + 1]);
      let j = i + 2;
      const bodyRows: string[][] = [];
      while (j < lines.length && isGfmTableRowCandidate(lines[j]) && !isGfmTableSeparatorLine(lines[j])) {
        bodyRows.push(splitGfmTableRow(lines[j]));
        j += 1;
      }

      const thHtml = headers
        .map((cell, colIdx) => {
          const al = alignments[colIdx];
          return `<th${alignAttrs(al)}>${inlineMarkdownToHtml(cell)}</th>`;
        })
        .join('');

      const trsHtml = bodyRows
        .map((row) => {
          const tds = headers
            .map((_, colIdx) => {
              const al = alignments[colIdx];
              const cellVal = row[colIdx] ?? '';
              return `<td${alignAttrs(al)}>${inlineMarkdownToHtml(cellVal)}</td>`;
            })
            .join('');
          return `<tr>${tds}</tr>`;
        })
        .join('');

      htmlBlocks.push(`<table><thead><tr>${thHtml}</tr></thead><tbody>${trsHtml}</tbody></table>`);
      i = j;
      continue;
    }

    const block = parseMarkdownBlockLine(rawLine);

    // 3. Callout científico (> [!NOTE] ...)
    if (block.blockKind === 'callout' && block.calloutKind) {
      const calloutLines: string[] = [];
      if (block.content) calloutLines.push(block.content);
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        if (/^>\s*/.test(nextLine) && !/^>\s*\[!/.test(nextLine)) {
          calloutLines.push(nextLine.replace(/^>\s?/, ''));
          j += 1;
        } else {
          break;
        }
      }
      const innerHtml =
        calloutLines.length > 0
          ? calloutLines.map((l) => `<p>${inlineMarkdownToHtml(l)}</p>`).join('')
          : '<p><br></p>';
      htmlBlocks.push(
        `<blockquote data-callout="${block.calloutKind}"${alignAttrs(block.align)}>${innerHtml}</blockquote>`
      );
      i = j;
      continue;
    }

    // 4. Checklist (- [ ] / - [x])
    if (block.blockKind === 'checklist') {
      const items: Array<{ checked: boolean; content: string }> = [];
      let j = i;
      while (j < lines.length) {
        const b = parseMarkdownBlockLine(lines[j]);
        if (b.blockKind !== 'checklist') break;
        items.push({ checked: Boolean(b.checked), content: b.content });
        j += 1;
      }
      const lis = items
        .map(
          (item) =>
            `<li data-checked="${item.checked ? 'true' : 'false'}"><input type="checkbox"${item.checked ? ' checked' : ''} /> <span>${inlineMarkdownToHtml(item.content)}</span></li>`
        )
        .join('');
      htmlBlocks.push(`<ul data-checklist="true">${lis}</ul>`);
      i = j;
      continue;
    }

    // 5. Lista com marcadores (- ...)
    if (block.blockKind === 'bullet') {
      const items: string[] = [];
      let j = i;
      while (j < lines.length) {
        const b = parseMarkdownBlockLine(lines[j]);
        if (b.blockKind !== 'bullet') break;
        items.push(`<li>${inlineMarkdownToHtml(b.content)}</li>`);
        j += 1;
      }
      htmlBlocks.push(`<ul>${items.join('')}</ul>`);
      i = j;
      continue;
    }

    // 6. Lista numerada (1. ...)
    if (block.blockKind === 'ordered') {
      const items: string[] = [];
      let j = i;
      while (j < lines.length) {
        const b = parseMarkdownBlockLine(lines[j]);
        if (b.blockKind !== 'ordered') break;
        items.push(`<li>${inlineMarkdownToHtml(b.content)}</li>`);
        j += 1;
      }
      htmlBlocks.push(`<ol>${items.join('')}</ol>`);
      i = j;
      continue;
    }

    // 7. Citação simples (> ...)
    if (block.blockKind === 'quote') {
      const quoteLines: string[] = [block.content];
      let j = i + 1;
      while (j < lines.length) {
        const b = parseMarkdownBlockLine(lines[j]);
        if (b.blockKind !== 'quote') break;
        quoteLines.push(b.content);
        j += 1;
      }
      const inner = quoteLines.map((l) => inlineMarkdownToHtml(l)).join('<br>');
      htmlBlocks.push(`<blockquote${alignAttrs(block.align)}>${inner}</blockquote>`);
      i = j;
      continue;
    }

    // 8. Headings e Parágrafos
    const inlineHtml = inlineMarkdownToHtml(block.content) || '<br>';
    if (block.blockKind === 'h1') {
      htmlBlocks.push(`<h1${alignAttrs(block.align)}>${inlineHtml}</h1>`);
    } else if (block.blockKind === 'h2') {
      htmlBlocks.push(`<h2${alignAttrs(block.align)}>${inlineHtml}</h2>`);
    } else if (block.blockKind === 'h3') {
      htmlBlocks.push(`<h3${alignAttrs(block.align)}>${inlineHtml}</h3>`);
    } else if (block.blockKind === 'math_block') {
      htmlBlocks.push(buildMathChipHtml(block.content, true));
    } else {
      htmlBlocks.push(`<p${alignAttrs(block.align)}>${inlineHtml}</p>`);
    }

    i += 1;
  }

  return htmlBlocks.join('') || '<p><br></p>';
}

// ============================================================================
// PARSER HTML LEVE E SEGURO (FUNCIONA EM BROWSER E NODE.JS SEM DEPENDÊNCIAS)
// ============================================================================

interface SimpleHtmlNode {
  type: 'element' | 'text';
  tag?: string;
  attrs?: Record<string, string>;
  text?: string;
  children?: SimpleHtmlNode[];
}

const VOID_TAGS = new Set([
  'br',
  'hr',
  'img',
  'input',
  'meta',
  'link',
  'col',
  'wbr',
]);

const STRIP_WITH_CONTENT_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'noscript',
  'svg',
]);

function parseHtmlAttrs(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(attrString)) !== null) {
    const name = match[1].toLowerCase();
    // Bloqueia qualquer event handler on*
    if (name.startsWith('on')) continue;
    const rawVal = match[2] ?? match[3] ?? match[4] ?? '';
    const val = decodeHtmlEntities(rawVal);
    // Remove atributos de sessão do Google Docs
    if (name === 'id' && /^docs-internal-guid/i.test(val)) continue;
    attrs[name] = val;
  }
  return attrs;
}

function parseSimpleHtmlTree(rawHtml: string): SimpleHtmlNode {
  // Remove comentários HTML e tags perigosas com conteúdo
  const cleaned = String(rawHtml ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|iframe|object|embed|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  const root: SimpleHtmlNode = { type: 'element', tag: 'root', attrs: {}, children: [] };
  const stack: SimpleHtmlNode[] = [root];

  const tagRe = /<\/?([a-zA-Z0-9]+)([^>]*)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      const txt = decodeHtmlEntities(cleaned.slice(lastIndex, match.index));
      if (txt) {
        stack[stack.length - 1].children!.push({ type: 'text', text: txt });
      }
    }

    const fullTag = match[0];
    const tagName = match[1].toLowerCase();
    const attrPart = match[2] || '';
    const isClosing = fullTag.startsWith('</');
    const isSelfClosing = fullTag.endsWith('/>') || VOID_TAGS.has(tagName);

    if (STRIP_WITH_CONTENT_TAGS.has(tagName)) {
      lastIndex = tagRe.lastIndex;
      continue;
    }

    if (isClosing) {
      for (let k = stack.length - 1; k >= 1; k -= 1) {
        if (stack[k].tag === tagName) {
          stack.length = k;
          break;
        }
      }
    } else {
      const node: SimpleHtmlNode = {
        type: 'element',
        tag: tagName,
        attrs: parseHtmlAttrs(attrPart),
        children: [],
      };
      stack[stack.length - 1].children!.push(node);
      if (!isSelfClosing) {
        stack.push(node);
      }
    }

    lastIndex = tagRe.lastIndex;
  }

  if (lastIndex < cleaned.length) {
    const txt = decodeHtmlEntities(cleaned.slice(lastIndex));
    if (txt) {
      stack[stack.length - 1].children!.push({ type: 'text', text: txt });
    }
  }

  return root;
}

function getNodeAlign(node: SimpleHtmlNode): RichDocAlign | undefined {
  const attrs = node.attrs || {};
  const dataAlign = attrs['data-align']?.toLowerCase();
  if (
    dataAlign === 'left' ||
    dataAlign === 'center' ||
    dataAlign === 'right' ||
    dataAlign === 'justify'
  ) {
    return dataAlign;
  }
  const style = attrs.style || '';
  const m = /text-align\s*:\s*(left|center|right|justify)/i.exec(style);
  if (m) {
    return m[1].toLowerCase() as RichDocAlign;
  }
  return undefined;
}

function withAlignPrefix(line: string, align?: RichDocAlign): string {
  if (!align || align === 'left') return line;
  return `{align:${align}} ${line}`;
}

function isGoogleDocsWrapperBold(node: SimpleHtmlNode): boolean {
  if (node.tag !== 'b') return false;
  const style = (node.attrs?.style || '').toLowerCase();
  if (/font-weight\s*:\s*normal/.test(style)) return true;
  if (!node.attrs?.id && style.includes('font-weight:normal')) return true;
  return false;
}

function serializeInlineNodeToMarkdown(node: SimpleHtmlNode): string {
  if (node.type === 'text') {
    return (node.text || '').replace(/\u00a0/g, ' ');
  }

  const tag = node.tag || '';
  const attrs = node.attrs || {};

  // Chip matemático KaTeX
  if (attrs['data-studio-math'] !== undefined) {
    const tex = attrs['data-studio-math'].trim();
    const isDisplay = attrs['data-display-mode'] === 'true';
    if (!tex) return '';
    return isDisplay ? `$$\n${tex}\n$$` : `$${tex}$`;
  }

  if (tag === 'br') return '\n';
  if (tag === 'input') return '';

  const inner = (node.children || []).map(serializeInlineNodeToMarkdown).join('');

  if (tag === 'strong' || (tag === 'b' && !isGoogleDocsWrapperBold(node))) {
    const trimmed = inner.trim();
    return trimmed ? `**${trimmed}**` : '';
  }
  if (tag === 'em' || tag === 'i') {
    const trimmed = inner.trim();
    return trimmed ? `*${trimmed}*` : '';
  }
  if (tag === 'del' || tag === 's' || tag === 'strike') {
    const trimmed = inner.trim();
    return trimmed ? `~~${trimmed}~~` : '';
  }
  if (tag === 'mark') {
    const trimmed = inner.trim();
    return trimmed ? `==${trimmed}==` : '';
  }
  if (tag === 'code') {
    const trimmed = inner.trim();
    return trimmed ? `\`${trimmed}\`` : '';
  }
  if (tag === 'a') {
    const href = (attrs.href || '').trim();
    const label = inner.trim() || href;
    if (href && isSafeRichUrl(href)) {
      return `[${label}](${href})`;
    }
    return label;
  }

  return inner;
}

function escapeTableCellMarkdown(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim();
}

function serializeTableToMarkdown(tableNode: SimpleHtmlNode): string {
  const rows: Array<{ isHeader: boolean; cells: Array<{ text: string; align?: RichDocAlign }> }> = [];

  const collectRows = (node: SimpleHtmlNode, inThead: boolean) => {
    for (const child of node.children || []) {
      if (child.type !== 'element') continue;
      if (child.tag === 'thead') {
        collectRows(child, true);
      } else if (child.tag === 'tbody' || child.tag === 'tfoot') {
        collectRows(child, false);
      } else if (child.tag === 'tr') {
        const cells: Array<{ text: string; align?: RichDocAlign }> = [];
        let rowHasTh = inThead;
        for (const cell of child.children || []) {
          if (cell.type === 'element' && (cell.tag === 'th' || cell.tag === 'td')) {
            if (cell.tag === 'th') rowHasTh = true;
            const raw = (cell.children || []).map(serializeInlineNodeToMarkdown).join('');
            cells.push({
              text: escapeTableCellMarkdown(raw),
              align: getNodeAlign(cell),
            });
          }
        }
        if (cells.length > 0) {
          rows.push({ isHeader: rowHasTh, cells });
        }
      }
    }
  };

  collectRows(tableNode, false);
  if (rows.length === 0) return '';

  const colCount = Math.max(...rows.map((r) => r.cells.length));
  const headerRow = rows[0];
  const bodyRows = rows.slice(1);

  const formatRow = (cells: Array<{ text: string }>) => {
    const padded = Array.from({ length: colCount }, (_, idx) => cells[idx]?.text || '');
    return `| ${padded.join(' | ')} |`;
  };

  const sepCells = Array.from({ length: colCount }, (_, idx) => {
    const al = headerRow.cells[idx]?.align;
    if (al === 'center') return ':---:';
    if (al === 'right') return '---:';
    if (al === 'left') return ':---';
    return '---';
  });

  const out = [formatRow(headerRow.cells), `| ${sepCells.join(' | ')} |`];
  for (const row of bodyRows) {
    out.push(formatRow(row.cells));
  }
  return out.join('\n');
}

function serializeBlockNodesToMarkdown(nodes: SimpleHtmlNode[]): string {
  const blocks: string[] = [];

  for (const node of nodes) {
    if (node.type === 'text') {
      const txt = (node.text || '').replace(/\u00a0/g, ' ').trim();
      if (txt) blocks.push(txt);
      continue;
    }

    const tag = node.tag || '';
    const attrs = node.attrs || {};

    if (attrs['data-studio-math'] !== undefined) {
      const tex = attrs['data-studio-math'].trim();
      const isDisplay = attrs['data-display-mode'] === 'true';
      if (tex) {
        blocks.push(isDisplay ? `$$\n${tex}\n$$` : `$${tex}$`);
      }
      continue;
    }

    const align = getNodeAlign(node);

    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      const prefix = tag === 'h1' ? '# ' : tag === 'h2' ? '## ' : '### ';
      const text = (node.children || []).map(serializeInlineNodeToMarkdown).join('').trim();
      if (text) blocks.push(withAlignPrefix(`${prefix}${text}`, align));
      continue;
    }

    if (tag === 'blockquote') {
      const callout = attrs['data-callout']?.toUpperCase();
      if (callout && CALLOUT_KINDS.has(callout)) {
        const innerLines: string[] = [];
        for (const ch of node.children || []) {
          if (ch.type === 'element' && (ch.tag === 'p' || ch.tag === 'div')) {
            const lineTxt = (ch.children || []).map(serializeInlineNodeToMarkdown).join('').trim();
            if (lineTxt) innerLines.push(lineTxt);
          } else {
            const lineTxt = serializeInlineNodeToMarkdown(ch).trim();
            if (lineTxt) innerLines.push(lineTxt);
          }
        }
        if (innerLines.length === 0) {
          blocks.push(withAlignPrefix(`> [!${callout}]`, align));
        } else {
          const [first, ...rest] = innerLines;
          const lines = [withAlignPrefix(`> [!${callout}] ${first}`, align)];
          for (const r of rest) lines.push(`> ${r}`);
          blocks.push(lines.join('\n'));
        }
        continue;
      }

      const rawQuote = (node.children || []).map(serializeInlineNodeToMarkdown).join('').trim();
      if (rawQuote) {
        const quoted = rawQuote
          .split('\n')
          .map((l, idx) => (idx === 0 ? withAlignPrefix(`> ${l.trim()}`, align) : `> ${l.trim()}`))
          .join('\n');
        blocks.push(quoted);
      }
      continue;
    }

    if (tag === 'ul' || tag === 'ol') {
      const isChecklist = attrs['data-checklist'] === 'true';
      const itemLines: string[] = [];
      let orderIdx = 1;

      for (const li of node.children || []) {
        if (li.type !== 'element' || li.tag !== 'li') continue;
        const liAttrs = li.attrs || {};
        const hasCheckbox =
          isChecklist ||
          liAttrs['data-checked'] !== undefined ||
          (li.children || []).some((c) => c.type === 'element' && c.tag === 'input');

        const text = (li.children || []).map(serializeInlineNodeToMarkdown).join('').trim();

        if (hasCheckbox) {
          const inputChild = (li.children || []).find(
            (c) => c.type === 'element' && c.tag === 'input'
          );
          const checked =
            liAttrs['data-checked'] === 'true' ||
            (inputChild?.attrs && 'checked' in inputChild.attrs);
          itemLines.push(`- [${checked ? 'x' : ' '}] ${text}`);
        } else if (tag === 'ol') {
          itemLines.push(`${orderIdx}. ${text}`);
          orderIdx += 1;
        } else {
          itemLines.push(`- ${text}`);
        }
      }

      if (itemLines.length > 0) {
        blocks.push(itemLines.join('\n'));
      }
      continue;
    }

    if (tag === 'table') {
      const tableMd = serializeTableToMarkdown(node);
      if (tableMd) blocks.push(tableMd);
      continue;
    }

    if (tag === 'p' || tag === 'div') {
      // Se div só contém outros blocos, achata recursivamente
      const hasBlockChildren = (node.children || []).some(
        (c) =>
          c.type === 'element' &&
          ['p', 'div', 'h1', 'h2', 'h3', 'ul', 'ol', 'table', 'blockquote'].includes(c.tag || '')
      );
      if (tag === 'div' && hasBlockChildren) {
        const nested = serializeBlockNodesToMarkdown(node.children || []);
        if (nested) blocks.push(nested);
        continue;
      }

      const text = (node.children || [])
        .map(serializeInlineNodeToMarkdown)
        .join('')
        .replace(/\n+$/g, '')
        .trim();
      if (text) {
        blocks.push(withAlignPrefix(text, align));
      }
      continue;
    }

    const fallback = serializeInlineNodeToMarkdown(node).trim();
    if (fallback) blocks.push(fallback);
  }

  return blocks.join('\n\n').trim();
}

/**
 * Converte HTML interno do editor rico de volta para Markdown GFM limpo.
 */
export function richHtmlToMarkdown(html: string): string {
  if (!html || !html.trim()) return '';
  const tree = parseSimpleHtmlTree(html);
  return serializeBlockNodesToMarkdown(tree.children || []);
}

/**
 * Hardening XSS na colagem de HTML externo (Google Docs, Word, Web):
 * usa DOMParser (quando disponível no browser) + sanitizador estrutural,
 * removendo `docs-internal-guid*`, `script`, `style`, `on*` e URLs perigosas.
 */
export function sanitizePastedHtmlToMarkdown(html: string): string {
  if (!html || !html.trim()) return '';

  let sanitizedInput = html;

  if (typeof DOMParser !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, 'text/html');
      const dangerousTags = doc.querySelectorAll(
        'script, style, iframe, object, embed, noscript, svg, meta, link'
      );
      dangerousTags.forEach((el) => el.remove());

      const allElements = doc.body.querySelectorAll('*');
      allElements.forEach((el) => {
        const attrsToRemove: string[] = [];
        for (let i = 0; i < el.attributes.length; i += 1) {
          const attr = el.attributes[i];
          const name = attr.name.toLowerCase();
          if (name.startsWith('on')) {
            attrsToRemove.push(attr.name);
          } else if (name === 'id' && /^docs-internal-guid/i.test(attr.value)) {
            attrsToRemove.push(attr.name);
          } else if (name === 'href' && !isSafeRichUrl(attr.value)) {
            attrsToRemove.push(attr.name);
          }
        }
        attrsToRemove.forEach((name) => el.removeAttribute(name));
      });

      sanitizedInput = doc.body.innerHTML;
    } catch {
      sanitizedInput = html;
    }
  }

  return richHtmlToMarkdown(sanitizedInput);
}

/**
 * Hidrata imperativamente todos os chips `[data-studio-math]` dentro de `rootEl`
 * usando `renderKatexInto` (zero `createRoot`, zero `dangerouslySetInnerHTML`).
 */
export async function hydrateMathChipsInRoot(rootEl: HTMLElement | null): Promise<void> {
  if (!rootEl) return;
  const chips = rootEl.querySelectorAll<HTMLElement>('[data-studio-math]');
  const tasks: Array<Promise<boolean>> = [];

  chips.forEach((chip) => {
    const tex = chip.getAttribute('data-studio-math') || '';
    const displayMode = chip.getAttribute('data-display-mode') === 'true';
    const prevHydrated = chip.getAttribute('data-hydrated-tex');
    if (prevHydrated === tex && chip.querySelector('.katex')) {
      return;
    }
    chip.setAttribute('data-hydrated-tex', tex);
    tasks.push(renderKatexInto(chip, tex, displayMode));
  });

  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

/**
 * Extrai sumário/outline (H1–H3) de um documento Markdown, ignorando blocos $$...$$ e cercas ```.
 */
export function extractRichDocOutline(markdown: string): RichDocOutlineItem[] {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const outline: RichDocOutlineItem[] = [];
  let inMathBlock = false;
  let inCodeFence = false;
  let offset = 0;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('```')) {
      inCodeFence = !inCodeFence;
      offset += rawLine.length + 1;
      continue;
    }
    if (inCodeFence) {
      offset += rawLine.length + 1;
      continue;
    }

    if (trimmed === '$$') {
      inMathBlock = !inMathBlock;
      offset += rawLine.length + 1;
      continue;
    }
    if (inMathBlock) {
      offset += rawLine.length + 1;
      continue;
    }

    const { line } = extractLineAlignment(rawLine);
    const match = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (match) {
      const level = match[1].length as 1 | 2 | 3;
      const cleanText = match[2]
        .replace(/(\*\*|__|~~|==|`)/g, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim();
      if (cleanText) {
        outline.push({
          id: `outline-${idx}-${level}`,
          level,
          text: cleanText,
          lineIndex: idx,
          offset,
        });
      }
    }

    offset += rawLine.length + 1;
  }

  return outline;
}

/**
 * Conta palavras limpas do documento, ignorando sintaxe de marcação
 * (`{align:...}`, `==`, `> [!NOTE]`, `$$`, separadores de tabela, checklists).
 */
export function countCleanWords(markdown: string): number {
  const clean = String(markdown ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\{align:(?:left|center|right|justify)\}/gi, ' ')
    .replace(/>\s*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gi, ' ')
    .replace(/\$\$/g, ' ')
    .replace(/==/g, ' ')
    .replace(/~~/g, ' ')
    .replace(/\*\*|__/g, ' ')
    .replace(/^\s*#{1,6}\s+/gm, ' ')
    .replace(/^\s*[-*•]\s+\[[ xX]\]\s+/gm, ' ')
    .replace(/^\s*[-*•>]\s+/gm, ' ')
    .replace(/^\s*\d+\.\s+/gm, ' ')
    .replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/gm, ' ')
    .replace(/\\\|/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/[`*_]/g, ' ')
    .trim();

  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}
