// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  LATEX_BEGINNER_SNIPPETS,
  buildOverleafZipBytes,
  parseLatexDocumentToBlocks,
  tokenizeLatexInline,
  type LatexBeginnerSnippet,
  type LatexDocumentBlock,
  type LatexSnippetCategory,
} from '../lib/latex-document';
import {
  HUB_LATEX_CATALOG,
  formatFormulaSnippetForSyntax,
  markdownToCompilableTex,
} from '../lib/latex-formula-catalog';
import {
  extractLatexSectionOutline,
  indentSelectedLines,
  parseBibEntries,
} from '../lib/latex-bib-utils';
import { useStudioHostAdapter } from '../host-adapter';
import type { StudioDocumentBranch, StudioProjectDocument } from '../types/studio-projects';
import type { LatexBibEntry, LatexDocSyntax, LatexSectionOutlineItem } from '../types/studio-suite-contracts';
import { StudioKaTeXSpan } from './StudioKaTeXSpan';
import { StudioLatexFormulaBox } from './StudioLatexFormulaBox';

interface AttachedFigure {
  id: string;
  filename: string;
  bytes: Uint8Array;
  previewUrl: string;
  isImage: boolean;
}

export interface StudioLatexDocumentEditorProps {
  projectTitle: string;
  documents: StudioProjectDocument[];
  activeDoc: StudioProjectDocument;
  activeBranch: StudioDocumentBranch;
  allBranches: StudioDocumentBranch[];
  draftText: string;
  onDraftChange: (nextText: string) => void;
  onSelectDoc: (docId: string) => void;
  onCreateLatexFile?: (filePath: string) => Promise<void>;
  onSaveDocument: () => Promise<void>;
  saveStatusLabel: string;
  isReadOnly: boolean;
  isApproved: boolean;
  isSimple: boolean;
  busy: boolean;
}

type CitationTrigger = {
  start: number;
  end: number;
  query: string;
  mode: 'at' | 'cite';
};

type FormulaBoxState = {
  open: boolean;
  mode: 'insert' | 'edit';
  initialTex: string;
  initialDisplayMode: boolean;
  editingOriginalTex?: string;
  insertAfterBlockText?: string;
};

const MARKDOWN_SNIPPETS: LatexBeginnerSnippet[] = [
  {
    id: 'md-eq-display',
    category: 'equacoes',
    label: 'Equação centralizada',
    description: 'Bloco matemático $$...$$',
    snippet: '\n$$\nE = m c^2\n$$\n',
  },
  {
    id: 'md-eq-frac',
    category: 'equacoes',
    label: 'Fração (a/b)',
    description: 'Expressão inline com fração',
    snippet: '$\\frac{a}{b}$',
  },
  {
    id: 'md-eq-sum',
    category: 'equacoes',
    label: 'Somatório',
    description: 'Soma indexada em bloco',
    snippet: '\n$$\n\\sum_{i=1}^{n} x_i\n$$\n',
  },
  {
    id: 'md-sec',
    category: 'estrutura',
    label: 'Nova seção (##)',
    description: 'Título de seção em Markdown',
    snippet: '\n## Título da Seção\nEscreva o texto desta seção aqui.\n',
  },
  {
    id: 'md-subsec',
    category: 'estrutura',
    label: 'Subseção (###)',
    description: 'Subtítulo em Markdown',
    snippet: '\n### Subtítulo\nDetalhe o ponto específico aqui.\n',
  },
  {
    id: 'md-itemize',
    category: 'estrutura',
    label: 'Lista com marcadores',
    description: 'Tópicos em Markdown',
    snippet: '\n- Primeiro ponto\n- Segundo ponto\n',
  },
  {
    id: 'md-enumerate',
    category: 'estrutura',
    label: 'Lista numerada',
    description: 'Etapas numeradas em Markdown',
    snippet: '\n1. Primeira etapa\n2. Segunda etapa\n',
  },
  {
    id: 'md-figure',
    category: 'elementos',
    label: 'Figura',
    description: 'Imagem referenciada da pasta figures/',
    snippet: '\n![Legenda explicativa da figura.](figures/figura-exemplo.png)\n',
  },
  {
    id: 'md-table',
    category: 'elementos',
    label: 'Tabela 2×2',
    description: 'Tabela Markdown simples',
    snippet: '\n| Grandeza | Unidade |\n| --- | --- |\n| Energia | Joule (J) |\n| Potência | Watt (W) |\n',
  },
  {
    id: 'md-cite',
    category: 'elementos',
    label: 'Citação [@chave]',
    description: 'Referência a entrada do arquivo .bib',
    snippet: 'Conforme apresentado na literatura [@referencia2025].',
  },
];

function parseMarkdownDocumentToBlocks(mdSource: string): {
  title?: string;
  blocks: LatexDocumentBlock[];
} {
  const lines = String(mdSource || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: LatexDocumentBlock[] = [];
  let title: string | undefined;
  let sec1 = 0;
  let sec2 = 0;
  let sec3 = 0;
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed === '$$') {
      const mathLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== '$$') {
        mathLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim() === '$$') i += 1;
      const tex = mathLines.join('\n').trim();
      if (tex) blocks.push({ kind: 'math_display', tex });
      continue;
    }

    if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
      blocks.push({ kind: 'math_display', tex: trimmed.slice(2, -2).trim() });
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3;
      const headingText = headingMatch[2].trim();
      if (level === 1 && !title) title = headingText;
      if (level === 1) {
        sec1 += 1;
        sec2 = 0;
        sec3 = 0;
        blocks.push({ kind: 'section', level: 1, numberLabel: `${sec1}`, title: headingText });
      } else if (level === 2) {
        sec2 += 1;
        sec3 = 0;
        blocks.push({ kind: 'section', level: 2, numberLabel: `${sec1}.${sec2}`, title: headingText });
      } else {
        sec3 += 1;
        blocks.push({ kind: 'section', level: 3, numberLabel: `${sec1}.${sec2}.${sec3}`, title: headingText });
      }
      i += 1;
      continue;
    }

    const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgMatch) {
      blocks.push({
        kind: 'figure',
        caption: imgMatch[1].trim() || 'Figura',
        src: imgMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push({ kind: 'quote', content: quoteLines.join(' ') });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: false, items });
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: true, items });
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('$$') &&
      !lines[i].trim().startsWith('> ') &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: 'paragraph', content: paraLines.join(' ') });
    }
  }

  return { title, blocks };
}

function renderMarkdownInlineNodes(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const re =
    /(\$(?!\$)([^$\n]+?)\$)|(\*\*([^*]+)\*\*)|(\*([^*]+)\*)|(`([^`]+)`)|(\[@([a-zA-Z0-9_:-]+)\])/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        <React.Fragment key={`${keyPrefix}-t-${idx++}`}>
          {text.slice(lastIndex, match.index)}
        </React.Fragment>
      );
    }
    const key = `${keyPrefix}-m-${idx++}`;
    if (match[1]) {
      nodes.push(<StudioKaTeXSpan key={key} tex={match[2].trim()} displayMode={false} />);
    } else if (match[3]) {
      nodes.push(<strong key={key}>{match[4]}</strong>);
    } else if (match[5]) {
      nodes.push(<em key={key}>{match[6]}</em>);
    } else if (match[7]) {
      nodes.push(
        <code
          key={key}
          className="px-1 py-0.5 rounded bg-neutral-100 text-neutral-800 font-mono text-[11px]"
        >
          {match[8]}
        </code>
      );
    } else if (match[9]) {
      nodes.push(
        <span key={key} className="text-sky-700 font-semibold">
          [{match[10]}]
        </span>
      );
    }
    lastIndex = re.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(
      <React.Fragment key={`${keyPrefix}-end-${idx}`}>{text.slice(lastIndex)}</React.Fragment>
    );
  }
  return nodes;
}

function renderInlineNodes(
  text: string,
  docSyntax: LatexDocSyntax,
  keyPrefix: string
): React.ReactNode[] {
  if (docSyntax === 'markdown') {
    return renderMarkdownInlineNodes(text, keyPrefix);
  }
  const tokens = tokenizeLatexInline(text);
  return tokens.map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (tok.kind === 'inline_math') {
      return <StudioKaTeXSpan key={key} tex={tok.tex} displayMode={false} />;
    }
    if (tok.kind === 'bold') {
      return <strong key={key}>{tok.text}</strong>;
    }
    if (tok.kind === 'italic') {
      return <em key={key}>{tok.text}</em>;
    }
    if (tok.kind === 'code') {
      return (
        <code
          key={key}
          className="px-1 py-0.5 rounded bg-neutral-100 text-neutral-800 font-mono text-[11px]"
        >
          {tok.text}
        </code>
      );
    }
    if (tok.kind === 'cite') {
      return (
        <span key={key} className="text-sky-700 font-semibold">
          [{tok.key}]
        </span>
      );
    }
    if (tok.kind === 'ref') {
      return (
        <span key={key} className="text-indigo-700 font-semibold">
          ({tok.key})
        </span>
      );
    }
    return <React.Fragment key={key}>{tok.text}</React.Fragment>;
  });
}

function slugifyFilename(title: string): string {
  return (
    String(title || 'documento-latex')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'documento-latex'
  );
}

function getBlockPlainSnippet(blk: LatexDocumentBlock): string {
  if (blk.kind === 'section') return blk.title;
  if (blk.kind === 'paragraph' || blk.kind === 'abstract' || blk.kind === 'quote') return blk.content;
  if (blk.kind === 'math_display') return blk.tex;
  if (blk.kind === 'list') return blk.items.join('\n');
  if (blk.kind === 'figure') return blk.caption;
  return '';
}

export default function StudioLatexDocumentEditorInner({
  projectTitle,
  documents,
  activeDoc,
  activeBranch,
  allBranches,
  draftText,
  onDraftChange,
  onSelectDoc,
  onCreateLatexFile,
  onSaveDocument,
  saveStatusLabel,
  isReadOnly,
  isApproved,
  isSimple,
  busy,
}: StudioLatexDocumentEditorProps) {
  const isEditingLocked = isReadOnly || isApproved;
  const lowerPath = activeDoc.file_path.toLowerCase();
  const isBibFile = lowerPath.endsWith('.bib');
  const docSyntax: LatexDocSyntax =
    lowerPath.endsWith('.tex') || isBibFile ? 'latex' : 'markdown';

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileView, setMobileView] = useState<'sheet' | 'code'>('sheet');
  const [mobileFilesOpen, setMobileFilesOpen] = useState(false);
  const [selectedMobileBlockIdx, setSelectedMobileBlockIdx] = useState<number | null>(null);
  const [inlineEditBlockIdx, setInlineEditBlockIdx] = useState<number | null>(null);
  const [inlineEditValue, setInlineEditValue] = useState('');

  const [snippetCategory, setSnippetCategory] = useState<LatexSnippetCategory>('equacoes');
  const [newLatexFile, setNewLatexFile] = useState('');
  const [figures, setFigures] = useState<AttachedFigure[]>([]);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [citationTrigger, setCitationTrigger] = useState<CitationTrigger | null>(null);
  const [formulaBoxState, setFormulaBoxState] = useState<FormulaBoxState>({
    open: false,
    mode: 'insert',
    initialTex: '',
    initialDisplayMode: false,
  });

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const a4SheetRef = useRef<HTMLDivElement | null>(null);
  const figuresRef = useRef<AttachedFigure[]>([]);

  useEffect(() => {
    figuresRef.current = figures;
  }, [figures]);

  useEffect(() => {
    return () => {
      for (const f of figuresRef.current) {
        try {
          URL.revokeObjectURL(f.previewUrl);
        } catch {}
      }
    };
  }, []);

  const adapter = useStudioHostAdapter();

  const parsedDoc = useMemo(() => {
    if (docSyntax === 'markdown') {
      const mdParsed = parseMarkdownDocumentToBlocks(draftText);
      return {
        title: mdParsed.title || projectTitle,
        author: undefined,
        date: undefined,
        blocks: mdParsed.blocks,
      };
    }
    return parseLatexDocumentToBlocks(draftText);
  }, [draftText, docSyntax, projectTitle]);

  const outlineItems = useMemo(
    () => extractLatexSectionOutline(draftText, docSyntax),
    [draftText, docSyntax]
  );

  const lineCount = useMemo(() => {
    const count = draftText.split('\n').length;
    return Math.max(1, count);
  }, [draftText]);

  const bibEntries = useMemo<LatexBibEntry[]>(() => {
    const allEntries: LatexBibEntry[] = [];
    for (const doc of documents) {
      if (!doc.file_path.toLowerCase().endsWith('.bib')) continue;
      const content =
        doc.id === activeDoc.id
          ? draftText
          : allBranches.find((b) => b.document_id === doc.id && b.is_main)?.current_content || '';
      allEntries.push(...parseBibEntries(content));
    }
    return allEntries;
  }, [documents, activeDoc.id, draftText, allBranches]);

  const filteredBibEntries = useMemo(() => {
    if (!citationTrigger) return [];
    const q = citationTrigger.query.toLowerCase().trim();
    if (!q) return bibEntries.slice(0, 8);
    return bibEntries
      .filter(
        (entry) =>
          entry.key.toLowerCase().includes(q) ||
          (entry.title || '').toLowerCase().includes(q) ||
          (entry.author || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [bibEntries, citationTrigger]);

  const activeSnippets = useMemo(() => {
    const source = docSyntax === 'markdown' ? MARKDOWN_SNIPPETS : LATEX_BEGINNER_SNIPPETS;
    return source.filter((s) => s.category === snippetCategory);
  }, [docSyntax, snippetCategory]);

  const figureByName = useMemo(() => {
    const map = new Map<string, AttachedFigure>();
    for (const fig of figures) {
      map.set(fig.filename.toLowerCase(), fig);
      map.set(`figures/${fig.filename.toLowerCase()}`, fig);
    }
    return map;
  }, [figures]);

  const syncGutterScroll = () => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const detectCitationTrigger = (value: string, cursorPos: number | null) => {
    if (isEditingLocked || isBibFile || cursorPos === null) {
      setCitationTrigger(null);
      return;
    }
    const before = value.slice(0, cursorPos);
    const citeMatch = /\\cite\{([a-zA-Z0-9_:-]*)$/.exec(before);
    if (citeMatch) {
      setCitationTrigger({
        start: cursorPos - citeMatch[0].length,
        end: cursorPos,
        query: citeMatch[1],
        mode: 'cite',
      });
      return;
    }
    const atMatch = /(?:^|\s)@([a-zA-Z0-9_:-]*)$/.exec(before);
    if (atMatch) {
      const fullAt = `@${atMatch[1]}`;
      setCitationTrigger({
        start: cursorPos - fullAt.length,
        end: cursorPos,
        query: atMatch[1],
        mode: 'at',
      });
      return;
    }
    setCitationTrigger(null);
  };

  const applyCitationEntry = (entry: LatexBibEntry) => {
    if (isEditingLocked || !citationTrigger) return;
    const replacement = docSyntax === 'latex' ? `\\cite{${entry.key}}` : `[@${entry.key}]`;
    const nextText =
      draftText.slice(0, citationTrigger.start) +
      replacement +
      draftText.slice(citationTrigger.end);
    onDraftChange(nextText);
    const nextCursor = citationTrigger.start + replacement.length;
    setCitationTrigger(null);
    setTimeout(() => {
      try {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
      } catch {}
    }, 0);
  };

  const insertTextAtCursor = (snippetText: string) => {
    if (isEditingLocked) return;
    const textarea = textareaRef.current;
    if (!textarea) {
      onDraftChange(`${draftText}${snippetText}`);
      return;
    }
    const start = textarea.selectionStart ?? draftText.length;
    const end = textarea.selectionEnd ?? draftText.length;
    const nextValue = draftText.slice(0, start) + snippetText + draftText.slice(end);
    onDraftChange(nextValue);
    setTimeout(() => {
      try {
        textarea.focus();
        const cursor = start + snippetText.length;
        textarea.setSelectionRange(cursor, cursor);
      } catch {}
    }, 0);
  };

  const insertSnippet = (snippet: LatexBeginnerSnippet) => {
    insertTextAtCursor(snippet.snippet);
  };

  const handleEditorChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (isEditingLocked) return;
    const nextVal = e.target.value;
    onDraftChange(nextVal);
    detectCitationTrigger(nextVal, e.target.selectionStart);
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && citationTrigger) {
      e.preventDefault();
      setCitationTrigger(null);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (isEditingLocked) return;
      const textarea = e.currentTarget;
      const start = textarea.selectionStart ?? 0;
      const end = textarea.selectionEnd ?? 0;
      const res = indentSelectedLines(draftText, start, end, e.shiftKey);
      onDraftChange(res.text);
      setTimeout(() => {
        try {
          textarea.focus();
          textarea.setSelectionRange(res.selStart, res.selEnd);
        } catch {}
      }, 0);
    }
  };

  const jumpToOutlineItem = (item: LatexSectionOutlineItem) => {
    const textarea = textareaRef.current;
    if (textarea) {
      const lines = draftText.split('\n');
      let offset = 0;
      for (let i = 0; i < Math.min(item.lineNumber - 1, lines.length); i += 1) {
        offset += lines[i].length + 1;
      }
      const targetScroll = Math.max(0, (item.lineNumber - 1) * 24 - 48);
      textarea.scrollTop = targetScroll;
      if (gutterRef.current) gutterRef.current.scrollTop = targetScroll;
      try {
        textarea.focus();
        textarea.setSelectionRange(offset, offset);
      } catch {}
    }

    if (a4SheetRef.current) {
      const targetEl = a4SheetRef.current.querySelector(
        `[data-outline-title="${CSS.escape(item.title)}"]`
      );
      if (targetEl && typeof targetEl.scrollIntoView === 'function') {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const handleFormulaBoxInsert = (tex: string, displayMode: boolean) => {
    if (isEditingLocked) return;

    if (formulaBoxState.mode === 'edit' && formulaBoxState.editingOriginalTex) {
      const orig = formulaBoxState.editingOriginalTex;
      if (draftText.includes(orig)) {
        onDraftChange(draftText.replace(orig, tex));
        setFormulaBoxState((s) => ({ ...s, open: false }));
        return;
      }
    }

    const formatted = formatFormulaSnippetForSyntax(tex, docSyntax, displayMode);
    if (formulaBoxState.insertAfterBlockText && draftText.includes(formulaBoxState.insertAfterBlockText)) {
      const idx = draftText.indexOf(formulaBoxState.insertAfterBlockText);
      const insertPos = idx + formulaBoxState.insertAfterBlockText.length;
      const nextText =
        draftText.slice(0, insertPos) + `\n${formatted}` + draftText.slice(insertPos);
      onDraftChange(nextText);
    } else {
      insertTextAtCursor(formatted);
    }
    setFormulaBoxState((s) => ({ ...s, open: false }));
  };

  const handleSaveInlineBlockEdit = (blk: LatexDocumentBlock) => {
    if (isEditingLocked) return;
    const orig = getBlockPlainSnippet(blk);
    if (orig && draftText.includes(orig)) {
      onDraftChange(draftText.replace(orig, inlineEditValue));
    }
    setInlineEditBlockIdx(null);
    setInlineEditValue('');
  };

  const handleAttachFigures = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isEditingLocked) return;
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const loaded: AttachedFigure[] = [];
    for (const file of Array.from(fileList)) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '-');
      const buf = new Uint8Array(await file.arrayBuffer());
      const isImage = file.type.startsWith('image/');
      const previewUrl = isImage ? URL.createObjectURL(file) : '';
      loaded.push({
        id: `${safeName}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        filename: safeName,
        bytes: buf,
        previewUrl,
        isImage,
      });
    }
    setFigures((prev) => [...prev, ...loaded]);
    setExportNotice(`${loaded.length} figura(s) anexada(s) para o pacote Overleaf.`);
    e.target.value = '';
  };

  const handleRemoveFigure = (figId: string) => {
    if (isEditingLocked) return;
    setFigures((prev) => {
      const target = prev.find((f) => f.id === figId);
      if (target?.previewUrl) {
        try {
          URL.revokeObjectURL(target.previewUrl);
        } catch {}
      }
      return prev.filter((f) => f.id !== figId);
    });
  };

  const handleCreateFileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isEditingLocked || !onCreateLatexFile || !newLatexFile.trim()) return;
    await onCreateLatexFile(newLatexFile.trim());
    setNewLatexFile('');
  };

  const handleExportPdfA4 = async () => {
    setExportNotice(null);
    const slug = slugifyFilename(parsedDoc.title || projectTitle);
    const desktopRes = await adapter.platform.exportDesktopPdfA4(`${slug}.pdf`);
    if (desktopRes.supported) {
      if (desktopRes.ok && desktopRes.filePath) {
        setExportNotice(`PDF A4 vetorial salvo em: ${desktopRes.filePath}`);
      } else if (!desktopRes.canceled) {
        setExportNotice(desktopRes.error || 'Não foi possível salvar o PDF A4.');
      }
      return;
    }

    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    document.body.dataset.studioLatexPrint = 'true';
    const cleanup = () => {
      delete document.body.dataset.studioLatexPrint;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1500);
    }, 50);
  };

  const handleDownloadOverleafZip = () => {
    const slug = slugifyFilename(parsedDoc.title || projectTitle);
    let convertedFromMarkdown = false;

    const filesForZip = documents.map((doc) => {
      const rawContent =
        doc.id === activeDoc.id
          ? draftText
          : allBranches.find((b) => b.document_id === doc.id && b.is_main)?.current_content || '';

      if (doc.file_path.toLowerCase().endsWith('.md')) {
        convertedFromMarkdown = true;
        return {
          path: doc.file_path,
          content: rawContent,
        };
      }
      return {
        path: doc.file_path,
        content: rawContent,
      };
    });

    const hasExplicitTex = filesForZip.some((f) => f.path.toLowerCase().endsWith('.tex'));
    const fallbackTex =
      docSyntax === 'markdown'
        ? markdownToCompilableTex(draftText, parsedDoc.title || projectTitle)
        : draftText;

    if (!hasExplicitTex && docSyntax === 'markdown') {
      convertedFromMarkdown = true;
    }

    const zipBytes = buildOverleafZipBytes({
      files: filesForZip,
      figures: figures.map((f) => ({ filename: f.filename, bytes: f.bytes })),
      activeContentFallback: fallbackTex,
      projectTitle: parsedDoc.title || projectTitle,
    });

    const zipBuffer = new Uint8Array(zipBytes).buffer;
    const blob = new Blob([zipBuffer], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug}-overleaf.zip`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    setExportNotice(
      convertedFromMarkdown
        ? `Pacote ${slug}-overleaf.zip gerado: arquivo Markdown convertido automaticamente para main.tex compilável.`
        : `Pacote ${slug}-overleaf.zip gerado com main.tex e figuras.`
    );
  };

  return (
    <div data-studio-precision="true" className="space-y-3 text-xs">
      {/* Cabeçalho de ações */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-border-subtle">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-bold text-fg">
            {isSimple ? 'Editor Científico (LaTeX)' : `Editor LaTeX — ${activeDoc.file_path}`}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-surface border border-border-subtle font-mono text-[10px] text-fg-secondary">
            {isBibFile ? '.bib' : docSyntax === 'latex' ? '.tex' : '.md'}
          </span>
          <span className="text-[11px] font-mono text-fg-muted">{saveStatusLabel}</span>
          {isEditingLocked && (
            <span className="px-2 py-0.5 rounded-full bg-surface border border-border-subtle text-[10px] font-semibold text-fg-secondary">
              Somente leitura
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="hidden lg:inline-flex px-2.5 py-1.5 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg hover:bg-surface font-semibold cursor-pointer"
          >
            {sidebarOpen ? 'Ocultar painel' : 'Arquivos e Sumário'}
          </button>
          {!isBibFile && (
            <button
              type="button"
              disabled={isEditingLocked}
              onClick={() =>
                setFormulaBoxState({
                  open: true,
                  mode: 'insert',
                  initialTex: '',
                  initialDisplayMode: false,
                })
              }
              className="hidden lg:inline-flex px-2.5 py-1.5 rounded-lg border border-border-subtle text-fg hover:bg-surface font-semibold cursor-pointer disabled:opacity-45"
            >
              fx Fórmula
            </button>
          )}
          <button
            type="button"
            disabled={busy || isEditingLocked}
            onClick={() => void onSaveDocument()}
            className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-45"
          >
            {isApproved ? 'Aprovado' : 'Salvar alterações'}
          </button>
          <button
            type="button"
            onClick={() => void handleExportPdfA4()}
            className="px-2.5 py-1.5 rounded-lg border border-border-subtle text-fg hover:bg-surface font-semibold cursor-pointer"
          >
            PDF A4
          </button>
          <button
            type="button"
            onClick={handleDownloadOverleafZip}
            className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
          >
            Baixar .zip
          </button>
        </div>
      </div>

      {exportNotice && (
        <div className="p-2.5 rounded-xl bg-surface border border-border-subtle text-fg flex items-center justify-between gap-2">
          <span>{exportNotice}</span>
          <button
            type="button"
            onClick={() => setExportNotice(null)}
            className="text-fg-muted hover:text-fg underline cursor-pointer shrink-0"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Mobile (< lg): Barrinha superior horizontal de fórmulas rápidas + alternância discreta para código */}
      <div className="lg:hidden space-y-2">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setMobileFilesOpen((v) => !v)}
            className="shrink-0 px-2.5 py-1.5 rounded-lg border border-border-subtle bg-surface text-fg font-semibold cursor-pointer"
          >
            {mobileFilesOpen ? 'Fechar arquivos' : 'Arquivos'}
          </button>
          {mobileView === 'sheet' && !isBibFile && (
            <>
              <button
                type="button"
                disabled={isEditingLocked}
                onClick={() =>
                  setFormulaBoxState({
                    open: true,
                    mode: 'insert',
                    initialTex: '',
                    initialDisplayMode: false,
                  })
                }
                className="shrink-0 px-2.5 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-45"
              >
                + Fórmula
              </button>
              {HUB_LATEX_CATALOG.slice(0, 8).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={isEditingLocked}
                  onClick={() =>
                    insertTextAtCursor(
                      formatFormulaSnippetForSyntax(item.formula, docSyntax, Boolean(item.displayMode))
                    )
                  }
                  className="shrink-0 px-2 py-1.5 rounded-lg border border-border-subtle bg-app text-fg font-mono text-[11px] cursor-pointer disabled:opacity-45"
                  title={item.label}
                >
                  {item.display}
                </button>
              ))}
            </>
          )}
          <button
            type="button"
            onClick={() => setMobileView((v) => (v === 'sheet' ? 'code' : 'sheet'))}
            className="shrink-0 ml-auto px-2.5 py-1.5 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg font-semibold cursor-pointer"
          >
            {mobileView === 'sheet' ? 'Ver código completo' : 'Voltar para a folha'}
          </button>
        </div>
      </div>

      {/* Grade Overleaf 2 Telas no desktop (lg+) + Sidebar retrátil */}
      <div
        className={`grid grid-cols-1 gap-3 items-start ${
          sidebarOpen
            ? 'lg:grid-cols-[230px_minmax(0,1fr)_minmax(0,1fr)]'
            : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
        }`}
      >
        {/* Sidebar: Arquivos, Sumário clicável e Figuras */}
        <aside
          className={`${mobileFilesOpen ? 'block' : 'hidden'} ${
            sidebarOpen ? 'lg:block' : 'lg:hidden'
          } space-y-3 border-b lg:border-b-0 lg:border-r border-border-subtle pb-3 lg:pb-0 lg:pr-3`}
        >
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
              Arquivos do documento
            </div>
            <div className="space-y-1">
              {documents.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => {
                    onSelectDoc(doc.id);
                    setMobileFilesOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg border font-mono truncate cursor-pointer ${
                    doc.id === activeDoc.id
                      ? 'border-accent-primary bg-surface text-fg font-bold'
                      : 'border-border-subtle text-fg-muted hover:text-fg'
                  }`}
                >
                  {doc.file_path}
                </button>
              ))}
            </div>

            {onCreateLatexFile && !isEditingLocked && (
              <form onSubmit={handleCreateFileSubmit} className="flex gap-1 pt-1">
                <input
                  type="text"
                  value={newLatexFile}
                  onChange={(e) => setNewLatexFile(e.target.value)}
                  placeholder="secao.tex"
                  className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-app border border-border-subtle text-fg"
                />
                <button
                  type="submit"
                  disabled={busy || !newLatexFile.trim()}
                  className="px-2 py-1 rounded-lg border border-border-subtle font-bold text-fg cursor-pointer disabled:opacity-40"
                >
                  +
                </button>
              </form>
            )}
          </div>

          {/* Sumário clicável */}
          {!isBibFile && (
            <div className="pt-2 border-t border-border-subtle space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
                Sumário
              </div>
              {outlineItems.length === 0 ? (
                <p className="text-[11px] text-fg-muted">
                  Nenhuma seção detectada ainda.
                </p>
              ) : (
                <div className="space-y-0.5 max-h-48 overflow-y-auto">
                  {outlineItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => jumpToOutlineItem(item)}
                      className={`w-full text-left py-1 pr-2 rounded hover:bg-surface text-fg-secondary hover:text-fg truncate cursor-pointer flex items-center justify-between gap-1 ${
                        item.level === 1 ? 'pl-1.5 font-semibold' : item.level === 2 ? 'pl-4' : 'pl-6 text-[11px]'
                      }`}
                    >
                      <span className="truncate">{item.title}</span>
                      <span className="font-mono text-[10px] text-fg-muted shrink-0">
                        L{item.lineNumber}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Figuras */}
          <div className="pt-2 border-t border-border-subtle space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-fg-secondary">
              Figuras (pasta figures/)
            </div>
            <label
              className={`block px-2.5 py-1.5 rounded-lg border border-dashed border-border-subtle text-center text-fg-secondary hover:text-fg ${
                isEditingLocked ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
              }`}
            >
              + Anexar imagem
              <input
                type="file"
                accept="image/*,.pdf"
                multiple
                disabled={isEditingLocked}
                onChange={(e) => void handleAttachFigures(e)}
                className="sr-only"
              />
            </label>
            {figures.length === 0 ? (
              <p className="text-[11px] text-fg-muted">
                As imagens anexadas aqui entram automaticamente na pasta figures/ do .zip.
              </p>
            ) : (
              <div className="space-y-1">
                {figures.map((fig) => (
                  <div
                    key={fig.id}
                    className="flex items-center justify-between gap-1 px-2 py-1 rounded-lg border border-border-subtle text-[11px]"
                  >
                    <button
                      type="button"
                      disabled={isEditingLocked}
                      onClick={() =>
                        insertSnippet({
                          id: fig.id,
                          category: 'elementos',
                          label: fig.filename,
                          description: '',
                          snippet:
                            docSyntax === 'markdown'
                              ? `\n![Legenda da figura](figures/${fig.filename})\n`
                              : `\n\\begin{figure}[h]\n  \\centering\n  \\includegraphics[width=0.75\\linewidth]{figures/${fig.filename}}\n  \\caption{Legenda da figura.}\n\\end{figure}\n`,
                        })
                      }
                      className="truncate text-left font-mono text-[var(--accent-primary-text)] hover:underline cursor-pointer disabled:opacity-45"
                      title="Inserir figura no cursor"
                    >
                      {fig.filename}
                    </button>
                    <button
                      type="button"
                      disabled={isEditingLocked}
                      onClick={() => handleRemoveFigure(fig.id)}
                      className="text-rose-700 dark:text-rose-300 font-bold cursor-pointer shrink-0 disabled:opacity-45"
                      aria-label={`Remover ${fig.filename}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* Coluna Esquerda (Desktop lg+) / Modo Código Completo (Mobile) */}
        <section
          className={`${mobileView === 'code' ? 'block' : 'hidden'} lg:block space-y-2 relative`}
        >
          {!isBibFile && (
            <div className="space-y-1.5 pb-2 border-b border-border-subtle">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-fg-secondary">
                  {docSyntax === 'markdown' ? 'Blocos Markdown' : 'Inserir bloco guiado'}
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'equacoes', label: 'Equações' },
                      { id: 'estrutura', label: 'Estrutura' },
                      { id: 'elementos', label: 'Elementos' },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSnippetCategory(cat.id)}
                      className={`px-2 py-0.5 rounded-md border text-[11px] cursor-pointer ${
                        snippetCategory === cat.id
                          ? 'border-accent-primary bg-surface text-fg font-bold'
                          : 'border-border-subtle text-fg-muted hover:text-fg'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {activeSnippets.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isEditingLocked}
                    title={item.description}
                    onClick={() => insertSnippet(item)}
                    className="px-2 py-1 rounded-lg border border-border-subtle bg-app hover:bg-surface text-fg text-[11px] cursor-pointer disabled:opacity-45"
                  >
                    + {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Popover de autocomplete de citação @chave / \cite{ */}
          {citationTrigger && !isEditingLocked && !isBibFile && (
            <div className="p-2 rounded-xl border border-border-subtle bg-surface shadow-md space-y-1">
              <div className="flex items-center justify-between text-[11px] text-fg-secondary">
                <span className="font-bold">
                  Citações (.bib) {citationTrigger.query ? `— "${citationTrigger.query}"` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setCitationTrigger(null)}
                  className="text-fg-muted hover:text-fg underline cursor-pointer"
                >
                  Fechar
                </button>
              </div>
              {filteredBibEntries.length === 0 ? (
                <p className="text-[11px] text-fg-muted">
                  Nenhuma entrada .bib encontrada para esta chave.
                </p>
              ) : (
                <div className="max-h-40 overflow-y-auto space-y-1">
                  {filteredBibEntries.map((entry) => (
                    <button
                      key={entry.key}
                      type="button"
                      onClick={() => applyCitationEntry(entry)}
                      className="w-full text-left px-2 py-1.5 rounded-lg border border-border-subtle bg-app hover:bg-surface cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-fg">{entry.key}</span>
                        <span className="text-[10px] text-fg-muted">
                          {entry.entryType}{entry.year ? ` • ${entry.year}` : ''}
                        </span>
                      </div>
                      {(entry.title || entry.author) && (
                        <div className="text-[11px] text-fg-secondary truncate">
                          {entry.title || ''}{entry.author ? ` — ${entry.author}` : ''}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Editor monoespaçado com gutter numérico sincronizado 1:1 */}
          <div className="flex rounded-xl bg-app border border-border-subtle overflow-hidden focus-within:border-accent-primary">
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="w-11 shrink-0 select-none text-right pr-2 py-3 font-mono text-xs leading-6 text-fg-muted bg-surface border-r border-border-subtle overflow-hidden h-[460px]"
            >
              {Array.from({ length: lineCount }, (_, idx) => (
                <div key={idx}>{idx + 1}</div>
              ))}
            </div>
            <textarea
              ref={textareaRef}
              wrap="off"
              readOnly={isEditingLocked}
              value={draftText}
              onScroll={syncGutterScroll}
              onChange={handleEditorChange}
              onKeyDown={handleEditorKeyDown}
              onClick={(e) => detectCitationTrigger(draftText, e.currentTarget.selectionStart)}
              onKeyUp={(e) => detectCitationTrigger(draftText, e.currentTarget.selectionStart)}
              placeholder={
                docSyntax === 'markdown'
                  ? 'Escreva seu documento científico em Markdown aqui...'
                  : 'Escreva seu documento LaTeX aqui...'
              }
              className="flex-1 min-w-0 h-[460px] px-3 py-3 bg-transparent font-mono text-xs leading-6 text-fg whitespace-pre overflow-x-auto overflow-y-auto resize-none focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between text-[11px] text-fg-muted">
            <span>
              {isSimple
                ? 'Edição contínua com salvamento automático (Tab indenta 2 espaços)'
                : `Branch: ${activeBranch.branch_name} (v${activeBranch.current_version})`}
            </span>
            <span className="font-mono">{draftText.length} caracteres</span>
          </div>
        </section>

        {/* Coluna Direita (Desktop lg+) / Tela Principal (Mobile < lg): Folha A4 ao vivo */}
        <section
          className={`${mobileView === 'sheet' ? 'block' : 'hidden'} lg:block space-y-2`}
        >
          <div className="flex items-center justify-between text-[11px] text-fg-muted">
            <span className="font-bold text-fg-secondary">Folha A4 ao vivo</span>
            <span>Formato página A4</span>
          </div>

          <div
            ref={a4SheetRef}
            className="studio-latex-a4-sheet rounded-lg border border-border-subtle bg-white text-neutral-900 p-6 sm:p-8 shadow-sm min-h-[460px] max-h-[680px] overflow-y-auto space-y-3 text-[13px] leading-relaxed font-serif"
          >
            {isBibFile ? (
              <pre className="font-mono text-[11px] whitespace-pre-wrap text-neutral-800">
                {draftText}
              </pre>
            ) : parsedDoc.blocks.length === 0 ? (
              <p className="text-neutral-500 italic text-xs">
                Digite um título, seção ou equação (ex.: $E = mc^2$) para ver a prévia A4 aqui.
              </p>
            ) : (
              parsedDoc.blocks.map((blk, idx) => {
                const key = `latex-blk-${idx}`;
                const isSelectedMobile = selectedMobileBlockIdx === idx;
                const isEditingThisMobile = inlineEditBlockIdx === idx;

                const wrapBlock = (node: React.ReactNode) => (
                  <div
                    key={key}
                    onClick={() => {
                      if (blk.kind === 'math_display') {
                        if (!isEditingLocked) {
                          setFormulaBoxState({
                            open: true,
                            mode: 'edit',
                            initialTex: blk.tex,
                            initialDisplayMode: true,
                            editingOriginalTex: blk.tex,
                          });
                        }
                        return;
                      }
                      setSelectedMobileBlockIdx((prev) => (prev === idx ? null : idx));
                    }}
                    className={`rounded transition-colors ${
                      isSelectedMobile ? 'ring-1 ring-sky-500/40 bg-sky-50/40 p-1 -m-1' : ''
                    } ${blk.kind === 'math_display' && !isEditingLocked ? 'cursor-pointer hover:bg-neutral-50' : ''}`}
                  >
                    {node}

                    {isSelectedMobile && !isEditingLocked && (
                      <div
                        className="lg:hidden mt-2 pt-2 border-t border-neutral-200 flex items-center gap-2 font-sans text-[11px]"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setFormulaBoxState({
                              open: true,
                              mode: 'insert',
                              initialTex: '',
                              initialDisplayMode: true,
                              insertAfterBlockText: getBlockPlainSnippet(blk),
                            })
                          }
                          className="px-2 py-1 rounded bg-sky-600 text-white font-semibold cursor-pointer"
                        >
                          Inserir abaixo deste bloco
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setInlineEditBlockIdx(idx);
                            setInlineEditValue(getBlockPlainSnippet(blk));
                          }}
                          className="px-2 py-1 rounded border border-neutral-300 text-neutral-800 font-semibold cursor-pointer"
                        >
                          Editar bloco
                        </button>
                      </div>
                    )}

                    {isEditingThisMobile && !isEditingLocked && (
                      <div
                        className="lg:hidden mt-2 space-y-1.5 font-sans text-xs"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <textarea
                          rows={3}
                          value={inlineEditValue}
                          onChange={(e) => setInlineEditValue(e.target.value)}
                          className="w-full p-2 rounded border border-neutral-300 bg-white text-neutral-900 font-mono text-xs"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveInlineBlockEdit(blk)}
                            className="px-2.5 py-1 rounded bg-sky-600 text-white font-semibold cursor-pointer"
                          >
                            Aplicar
                          </button>
                          <button
                            type="button"
                            onClick={() => setInlineEditBlockIdx(null)}
                            className="px-2.5 py-1 rounded border border-neutral-300 text-neutral-700 cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );

                if (blk.kind === 'title_block') {
                  return wrapBlock(
                    <header className="text-center border-b border-neutral-200 pb-3 mb-4">
                      <h1 className="text-lg font-bold text-neutral-900">{blk.title}</h1>
                      {blk.author && (
                        <p className="text-xs text-neutral-700 mt-1">{blk.author}</p>
                      )}
                      {blk.date && (
                        <p className="text-[11px] text-neutral-500 mt-0.5">{blk.date}</p>
                      )}
                    </header>
                  );
                }
                if (blk.kind === 'abstract') {
                  return wrapBlock(
                    <div className="px-4 py-2 bg-neutral-50 border-l-2 border-neutral-400 text-xs">
                      <div className="font-bold uppercase tracking-wider text-[10px] text-neutral-600 mb-1">
                        Resumo
                      </div>
                      <p>{renderInlineNodes(blk.content, docSyntax, key)}</p>
                    </div>
                  );
                }
                if (blk.kind === 'section') {
                  const prefix = blk.numberLabel ? `${blk.numberLabel}. ` : '';
                  if (blk.level === 1) {
                    return wrapBlock(
                      <h2 data-outline-title={blk.title} className="text-base font-bold text-neutral-900 pt-2">
                        {prefix}
                        {blk.title}
                      </h2>
                    );
                  }
                  if (blk.level === 2) {
                    return wrapBlock(
                      <h3 data-outline-title={blk.title} className="text-sm font-bold text-neutral-800 pt-1">
                        {prefix}
                        {blk.title}
                      </h3>
                    );
                  }
                  return wrapBlock(
                    <h4 data-outline-title={blk.title} className="text-xs font-bold text-neutral-800">
                      {prefix}
                      {blk.title}
                    </h4>
                  );
                }
                if (blk.kind === 'math_display') {
                  return wrapBlock(<StudioKaTeXSpan tex={blk.tex} displayMode={true} />);
                }
                if (blk.kind === 'list') {
                  const Tag = blk.ordered ? 'ol' : 'ul';
                  return wrapBlock(
                    <Tag className={`pl-6 space-y-1 ${blk.ordered ? 'list-decimal' : 'list-disc'}`}>
                      {blk.items.map((item, iIdx) => (
                        <li key={`${key}-li-${iIdx}`}>
                          {renderInlineNodes(item, docSyntax, `${key}-li-${iIdx}`)}
                        </li>
                      ))}
                    </Tag>
                  );
                }
                if (blk.kind === 'figure') {
                  const figMatch =
                    figureByName.get(blk.src.toLowerCase()) ||
                    figureByName.get((blk.src.split('/').pop() || '').toLowerCase());
                  return wrapBlock(
                    <figure className="my-3 text-center space-y-1.5">
                      {figMatch?.isImage && figMatch.previewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={figMatch.previewUrl}
                          alt={blk.caption}
                          className="max-h-56 mx-auto rounded border border-neutral-200 object-contain"
                        />
                      ) : (
                        <div className="py-5 px-3 rounded border border-dashed border-neutral-300 text-xs text-neutral-500 font-sans">
                          Figura referenciada: <span className="font-mono">{blk.src}</span>
                        </div>
                      )}
                      <figcaption className="text-xs text-neutral-600 italic">
                        {blk.caption}
                      </figcaption>
                    </figure>
                  );
                }
                if (blk.kind === 'table') {
                  return wrapBlock(
                    <div className="my-3 overflow-x-auto">
                      <table className="w-full border-collapse text-xs">
                        <tbody>
                          {blk.rows.map((row, rIdx) => (
                            <tr
                              key={`${key}-r-${rIdx}`}
                              className={
                                rIdx === 0
                                  ? 'border-y border-neutral-700 font-bold'
                                  : 'border-b border-neutral-200'
                              }
                            >
                              {row.map((cell, cIdx) => (
                                <td key={`${key}-r-${rIdx}-c-${cIdx}`} className="px-2 py-1 text-left">
                                  {renderInlineNodes(cell, docSyntax, `${key}-r-${rIdx}-c-${cIdx}`)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {blk.caption && (
                        <div className="text-center text-xs text-neutral-600 italic mt-1">
                          {blk.caption}
                        </div>
                      )}
                    </div>
                  );
                }
                if (blk.kind === 'quote') {
                  return wrapBlock(
                    <blockquote className="pl-3 border-l-2 border-neutral-300 italic text-neutral-700">
                      {renderInlineNodes(blk.content, docSyntax, key)}
                    </blockquote>
                  );
                }
                return wrapBlock(<p>{renderInlineNodes(blk.content, docSyntax, key)}</p>);
              })
            )}
          </div>
        </section>
      </div>

      {/* Quadradinho compartilhado de fórmulas KaTeX */}
      <StudioLatexFormulaBox
        open={formulaBoxState.open}
        initialTex={formulaBoxState.initialTex}
        initialDisplayMode={formulaBoxState.initialDisplayMode}
        docSyntax={docSyntax}
        projectId={activeDoc.project_id}
        title={formulaBoxState.mode === 'edit' ? 'Editar Fórmula (LaTeX)' : 'Inserir Fórmula (LaTeX)'}
        onInsert={handleFormulaBoxInsert}
        onClose={() => setFormulaBoxState((s) => ({ ...s, open: false }))}
      />
    </div>
  );
}
