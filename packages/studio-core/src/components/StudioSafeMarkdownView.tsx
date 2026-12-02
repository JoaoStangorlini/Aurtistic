// Este programa é um software livre (Licença AGPLv3)
'use client';

import React from 'react';
import type { RichDocAlign, RichDocCalloutKind } from '../types/studio-suite-contracts';
import {
  parseMarkdownBlockLine,
  tokenizeMarkdownAndLatexLine,
  type InlineToken,
} from '../lib/md-latex-tokenizer';
import {
  isGfmTableSeparatorLine,
  isSafeRichUrl,
  splitGfmTableRow,
} from '../lib/rich-doc-serializer';
import { StudioKaTeXSpan } from './StudioKaTeXSpan';

export interface StudioSafeMarkdownViewProps {
  markdown: string;
  className?: string;
  /** Quando false (padrão), não interpreta nem exibe badges/blocos de sintaxe LaTeX. */
  enableLatex?: boolean;
}

const CALLOUT_STYLES: Record<
  RichDocCalloutKind,
  { label: string; badge: string; containerClass: string }
> = {
  NOTE: {
    label: 'Nota',
    badge: 'i',
    containerClass:
      'border-sky-500/40 bg-sky-500/10 text-text-primary [&_strong]:text-sky-700 dark:[&_strong]:text-sky-300',
  },
  TIP: {
    label: 'Dica',
    badge: '✦',
    containerClass:
      'border-emerald-500/40 bg-emerald-500/10 text-text-primary [&_strong]:text-emerald-700 dark:[&_strong]:text-emerald-300',
  },
  IMPORTANT: {
    label: 'Importante',
    badge: '!',
    containerClass:
      'border-violet-500/40 bg-violet-500/10 text-text-primary [&_strong]:text-violet-700 dark:[&_strong]:text-violet-300',
  },
  WARNING: {
    label: 'Aviso',
    badge: '▲',
    containerClass:
      'border-amber-500/40 bg-amber-500/10 text-text-primary [&_strong]:text-amber-700 dark:[&_strong]:text-amber-300',
  },
  CAUTION: {
    label: 'Cuidado',
    badge: '✕',
    containerClass:
      'border-rose-500/40 bg-rose-500/10 text-text-primary [&_strong]:text-rose-700 dark:[&_strong]:text-rose-300',
  },
};

function alignClass(align?: RichDocAlign): string {
  if (align === 'center') return 'text-center';
  if (align === 'right') return 'text-right';
  if (align === 'justify') return 'text-justify';
  return '';
}

function renderSafeTextWithLinks(text: string, keyPrefix: string): React.ReactNode {
  const linkRe = /\[([^\]]+)\]\(([^)]+)\)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = linkRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const label = match[1];
    const href = match[2].trim();
    if (isSafeRichUrl(href)) {
      parts.push(
        <a
          key={`${keyPrefix}-lnk-${match.index}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="text-accent-primary underline hover:opacity-80"
        >
          {label}
        </a>
      );
    } else {
      parts.push(`${label} (${href})`);
    }
    lastIndex = linkRe.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts.length > 0 ? parts : text;
}

function renderInlineTokens(
  tokens: InlineToken[],
  lineKey: string,
  enableLatex: boolean
): React.ReactNode[] {
  return tokens.map((tok, idx) => {
    const key = `${lineKey}-t-${idx}`;
    if (tok.kind === 'latex' || tok.kind === 'latex_block') {
      if (!enableLatex) {
        const delimiter = tok.kind === 'latex_block' ? '$$' : '$';
        return <React.Fragment key={key}>{`${delimiter}${tok.text}${delimiter}`}</React.Fragment>;
      }
      return (
        <StudioKaTeXSpan
          key={key}
          tex={tok.text}
          displayMode={tok.kind === 'latex_block'}
          className="px-1 py-0.5 mx-0.5 rounded bg-surface border border-border-subtle"
        />
      );
    }
    if (tok.kind === 'code') {
      return (
        <code
          key={key}
          className="px-1.5 py-0.5 rounded bg-surface border border-border-subtle font-mono text-[11px]"
        >
          {tok.text}
        </code>
      );
    }

    let node: React.ReactNode = renderSafeTextWithLinks(tok.text, key);
    if (tok.highlight) {
      node = (
        <mark
          key={`${key}-m`}
          className="px-1 py-0.5 rounded bg-amber-300/40 dark:bg-amber-400/25 text-fg"
        >
          {node}
        </mark>
      );
    }
    if (tok.bold) node = <strong key={`${key}-b`}>{node}</strong>;
    if (tok.italic) node = <em key={`${key}-i`}>{node}</em>;
    if (tok.strike) node = <del key={`${key}-s`}>{node}</del>;
    return <React.Fragment key={key}>{node}</React.Fragment>;
  });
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

/**
 * Renderizador seguro de Markdown em JSX puro (ZERO dangerouslySetInnerHTML).
 * Sintaxe matemática só é interpretada quando `enableLatex={true}` via `StudioKaTeXSpan` lazy.
 */
export function StudioSafeMarkdownView({
  markdown,
  className = '',
  enableLatex = false,
}: StudioSafeMarkdownViewProps) {
  const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
  const renderedBlocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const key = `md-line-${i}`;
    const trimmed = rawLine.trim();

    if (!trimmed) {
      renderedBlocks.push(<div key={key} className="h-2" />);
      i += 1;
      continue;
    }

    // 1. Bloco LaTeX multilinha $$ ... $$
    if (trimmed.startsWith('$$') && (trimmed === '$$' || !trimmed.slice(2).includes('$$'))) {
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
        const tex = buf.join('\n').trim();
        if (enableLatex) {
          renderedBlocks.push(
            <div
              key={key}
              className="p-2.5 my-1 rounded-xl bg-surface border border-border-subtle overflow-x-auto"
            >
              <StudioKaTeXSpan tex={tex} displayMode />
            </div>
          );
        } else {
          renderedBlocks.push(
            <pre
              key={key}
              className="p-2 rounded-lg bg-surface border border-border-subtle font-mono text-[11px] whitespace-pre-wrap"
            >
              {`$$\n${tex}\n$$`}
            </pre>
          );
        }
        i = j + 1;
        continue;
      }
    }

    // 2. Tabela GFM
    if (
      i + 1 < lines.length &&
      trimmed.startsWith('|') &&
      isGfmTableSeparatorLine(lines[i + 1])
    ) {
      const headers = splitGfmTableRow(rawLine);
      const alignments = parseTableAlignments(lines[i + 1]);
      let j = i + 2;
      const bodyRows: string[][] = [];
      while (j < lines.length && lines[j].trim().startsWith('|') && !isGfmTableSeparatorLine(lines[j])) {
        bodyRows.push(splitGfmTableRow(lines[j]));
        j += 1;
      }

      renderedBlocks.push(
        <div key={key} className="overflow-x-auto my-2 rounded-lg border border-border-subtle">
          <table className="w-full border-collapse text-xs">
            <thead className="bg-elevated">
              <tr>
                {headers.map((cell, cIdx) => (
                  <th
                    key={`${key}-th-${cIdx}`}
                    className={`px-2.5 py-1.5 font-semibold border-b border-border-subtle text-left ${alignClass(alignments[cIdx])}`}
                  >
                    {renderInlineTokens(
                      tokenizeMarkdownAndLatexLine(cell),
                      `${key}-th-${cIdx}`,
                      enableLatex
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, rIdx) => (
                <tr key={`${key}-tr-${rIdx}`} className="border-b border-border-subtle last:border-b-0">
                  {headers.map((_, cIdx) => (
                    <td
                      key={`${key}-td-${rIdx}-${cIdx}`}
                      className={`px-2.5 py-1.5 ${alignClass(alignments[cIdx])}`}
                    >
                      {renderInlineTokens(
                        tokenizeMarkdownAndLatexLine(row[cIdx] ?? ''),
                        `${key}-td-${rIdx}-${cIdx}`,
                        enableLatex
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      i = j;
      continue;
    }

    const block = parseMarkdownBlockLine(rawLine);
    const alignmentCls = alignClass(block.align);

    // 3. Callout científico (> [!NOTE] ...)
    if (block.blockKind === 'callout' && block.calloutKind) {
      const spec = CALLOUT_STYLES[block.calloutKind];
      const extraLines: string[] = [];
      if (block.content) extraLines.push(block.content);
      let j = i + 1;
      while (j < lines.length && /^>\s*/.test(lines[j]) && !/^>\s*\[!/.test(lines[j])) {
        extraLines.push(lines[j].replace(/^>\s?/, ''));
        j += 1;
      }

      renderedBlocks.push(
        <div
          key={key}
          className={`my-1.5 rounded-xl border-l-4 border px-3 py-2 text-xs ${spec.containerClass} ${alignmentCls}`}
        >
          <div className="flex items-center gap-1.5 font-bold mb-1">
            <span className="inline-flex items-center justify-center w-4 h-4 rounded-full border border-current text-[10px]">
              {spec.badge}
            </span>
            <span>{spec.label}</span>
          </div>
          <div className="space-y-1">
            {extraLines.map((l, lIdx) => (
              <p key={`${key}-cl-${lIdx}`}>
                {renderInlineTokens(tokenizeMarkdownAndLatexLine(l), `${key}-cl-${lIdx}`, enableLatex)}
              </p>
            ))}
          </div>
        </div>
      );
      i = j;
      continue;
    }

    const effectiveContent =
      !enableLatex && block.blockKind === 'math_block' ? rawLine : block.content;
    const tokens = tokenizeMarkdownAndLatexLine(effectiveContent);

    if (enableLatex && block.blockKind === 'math_block') {
      renderedBlocks.push(
        <div
          key={key}
          className={`p-2.5 my-1 rounded-xl bg-surface border border-border-subtle overflow-x-auto ${alignmentCls}`}
        >
          <StudioKaTeXSpan tex={block.content} displayMode />
        </div>
      );
      i += 1;
      continue;
    }

    if (block.blockKind === 'h1') {
      renderedBlocks.push(
        <h2 key={key} className={`text-base font-black text-fg mt-2 ${alignmentCls}`}>
          {renderInlineTokens(tokens, key, enableLatex)}
        </h2>
      );
      i += 1;
      continue;
    }
    if (block.blockKind === 'h2') {
      renderedBlocks.push(
        <h3 key={key} className={`text-sm font-bold text-fg mt-1.5 ${alignmentCls}`}>
          {renderInlineTokens(tokens, key, enableLatex)}
        </h3>
      );
      i += 1;
      continue;
    }
    if (block.blockKind === 'h3') {
      renderedBlocks.push(
        <h4
          key={key}
          className={`text-xs font-bold uppercase tracking-wider text-fg-secondary mt-1 ${alignmentCls}`}
        >
          {renderInlineTokens(tokens, key, enableLatex)}
        </h4>
      );
      i += 1;
      continue;
    }
    if (block.blockKind === 'quote') {
      renderedBlocks.push(
        <blockquote
          key={key}
          className={`pl-3 border-l-2 border-accent-primary text-fg-secondary italic ${alignmentCls}`}
        >
          {renderInlineTokens(tokens, key, enableLatex)}
        </blockquote>
      );
      i += 1;
      continue;
    }
    if (block.blockKind === 'checklist') {
      renderedBlocks.push(
        <div key={key} className={`flex items-start gap-2 pl-2 ${alignmentCls}`}>
          <input
            type="checkbox"
            checked={Boolean(block.checked)}
            readOnly
            aria-label={block.checked ? 'Concluído' : 'Pendente'}
            className="mt-0.5 rounded border-border-strong accent-accent-primary pointer-events-none"
          />
          <span className={`flex-1 ${block.checked ? 'line-through text-text-muted' : ''}`}>
            {renderInlineTokens(tokens, key, enableLatex)}
          </span>
        </div>
      );
      i += 1;
      continue;
    }
    if (block.blockKind === 'bullet' || block.blockKind === 'ordered') {
      renderedBlocks.push(
        <div key={key} className={`flex gap-2 pl-2 ${alignmentCls}`}>
          <span className="font-mono text-fg-muted shrink-0">{block.prefixLabel}</span>
          <span className="flex-1">{renderInlineTokens(tokens, key, enableLatex)}</span>
        </div>
      );
      i += 1;
      continue;
    }

    renderedBlocks.push(
      <p key={key} className={alignmentCls}>
        {renderInlineTokens(tokens, key, enableLatex)}
      </p>
    );
    i += 1;
  }

  return <div className={`space-y-1.5 text-xs text-fg leading-relaxed ${className}`}>{renderedBlocks}</div>;
}
