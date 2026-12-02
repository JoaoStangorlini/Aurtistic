// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  RichDocAlign,
  RichDocCalloutKind,
  RichDocMarginPreset,
  RichDocOutlineItem,
} from '../types/studio-suite-contracts';
import {
  buildMathChipHtml,
  countCleanWords,
  extractRichDocOutline,
  hydrateMathChipsInRoot,
  isSafeRichUrl,
  markdownToRichHtml,
  richHtmlToMarkdown,
  sanitizePastedHtmlToMarkdown,
} from '../lib/rich-doc-serializer';
import { StudioLatexFormulaBox } from './StudioLatexFormulaBox';

export interface StudioWordDocEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  readOnly?: boolean;
  isApproved?: boolean;
  placeholder?: string;
  projectId?: string;
  className?: string;
  initialMarginPreset?: RichDocMarginPreset;
  onMarginPresetChange?: (preset: RichDocMarginPreset) => void;
  onFocusModeChange?: (focused: boolean) => void;
}

interface SlashCommandItem {
  id: 'equacao' | 'tabela' | 'checklist' | 'citacao' | 'callout';
  command: string;
  label: string;
  description: string;
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  {
    id: 'equacao',
    command: '/equacao',
    label: 'Equação LaTeX',
    description: 'Inserir fórmula matemática KaTeX',
  },
  {
    id: 'tabela',
    command: '/tabela',
    label: 'Tabela GFM',
    description: 'Inserir tabela estruturada 3×3',
  },
  {
    id: 'checklist',
    command: '/checklist',
    label: 'Checklist',
    description: 'Lista de tarefas interativa',
  },
  {
    id: 'citacao',
    command: '/citacao',
    label: 'Citação',
    description: 'Bloco de citação científica',
  },
  {
    id: 'callout',
    command: '/callout',
    label: 'Callout Científico',
    description: 'Bloco destacado [!NOTE]',
  },
];

const MARGIN_CLASSES: Record<RichDocMarginPreset, string> = {
  compact: 'px-4 py-4 sm:px-6 sm:py-5',
  normal: 'px-5 py-6 sm:px-10 sm:py-8',
  wide: 'px-7 py-8 sm:px-16 sm:py-12',
  none: 'px-2 py-2 sm:px-3 sm:py-3',
};

const MARGIN_LABELS: Record<RichDocMarginPreset, string> = {
  compact: 'Compacta',
  normal: 'Padrão',
  wide: 'Ampla',
  none: 'Sem Margem',
};

const MAX_UNDO_STATES = 50;

function getBlockContainer(node: Node | null, root: HTMLElement): HTMLElement | null {
  let curr: Node | null = node;
  while (curr && curr !== root) {
    if (curr.nodeType === Node.ELEMENT_NODE) {
      const el = curr as HTMLElement;
      const tag = el.tagName.toLowerCase();
      if (['p', 'h1', 'h2', 'h3', 'blockquote', 'li', 'div'].includes(tag)) {
        return el;
      }
    }
    curr = curr.parentNode;
  }
  return null;
}

function findAdjacentMathChip(
  range: Range,
  root: HTMLElement,
  direction: 'backward' | 'forward'
): HTMLElement | null {
  if (!range.collapsed) return null;
  const container = range.startContainer;
  const offset = range.startOffset;

  if (container.nodeType === Node.TEXT_NODE) {
    const text = container.textContent || '';
    if (direction === 'backward' && offset === 0) {
      const prev = container.previousSibling;
      if (prev instanceof HTMLElement && prev.hasAttribute('data-studio-math')) {
        return prev;
      }
    }
    if (direction === 'forward' && offset === text.length) {
      const next = container.nextSibling;
      if (next instanceof HTMLElement && next.hasAttribute('data-studio-math')) {
        return next;
      }
    }
  } else if (container.nodeType === Node.ELEMENT_NODE) {
    const el = container as HTMLElement;
    if (direction === 'backward' && offset > 0) {
      const prev = el.childNodes[offset - 1];
      if (prev instanceof HTMLElement && prev.hasAttribute('data-studio-math')) {
        return prev;
      }
    }
    if (direction === 'forward' && offset < el.childNodes.length) {
      const next = el.childNodes[offset];
      if (next instanceof HTMLElement && next.hasAttribute('data-studio-math')) {
        return next;
      }
    }
  }

  // Caso esteja no início/fim de um bloco adjacente a um chip de bloco
  const block = getBlockContainer(container, root);
  if (block) {
    if (direction === 'backward' && offset === 0 && block.firstChild === container) {
      const prevBlock = block.previousElementSibling;
      if (prevBlock instanceof HTMLElement && prevBlock.hasAttribute('data-studio-math')) {
        return prevBlock;
      }
    }
    if (direction === 'forward' && block.lastChild === container) {
      const atEnd =
        container.nodeType === Node.TEXT_NODE
          ? offset === (container.textContent || '').length
          : offset === container.childNodes.length;
      if (atEnd) {
        const nextBlock = block.nextElementSibling;
        if (nextBlock instanceof HTMLElement && nextBlock.hasAttribute('data-studio-math')) {
          return nextBlock;
        }
      }
    }
  }

  return null;
}

function buildHtmlTable(rows: number, cols: number): string {
  const safeRows = Math.max(1, Math.min(12, rows));
  const safeCols = Math.max(1, Math.min(8, cols));
  const ths = Array.from({ length: safeCols }, (_, c) => `<th>Coluna ${c + 1}</th>`).join('');
  const bodyRows = Array.from({ length: safeRows }, () => {
    const tds = Array.from({ length: safeCols }, () => '<td><br></td>').join('');
    return `<tr>${tds}</tr>`;
  }).join('');
  return `<table><thead><tr>${ths}</tr></thead><tbody>${bodyRows}</tbody></table><p><br></p>`;
}

export function StudioWordDocEditor({
  value,
  onChange,
  readOnly = false,
  isApproved = false,
  placeholder = 'Comece a escrever seu documento ou digite / para comandos...',
  projectId,
  className = '',
  initialMarginPreset = 'normal',
  onMarginPresetChange,
  onFocusModeChange,
}: StudioWordDocEditorProps) {
  const isLocked = Boolean(readOnly || isApproved);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const isComposingRef = useRef(false);
  const lastSyncedMarkdownRef = useRef<string>(value || '');
  const historyRef = useRef<string[]>([value || '']);
  const historyIdxRef = useRef<number>(0);
  const editingChipRef = useRef<HTMLElement | null>(null);

  const [marginPreset, setMarginPreset] = useState<RichDocMarginPreset>(initialMarginPreset);
  const [focusMode, setFocusMode] = useState(false);
  const [showOutline, setShowOutline] = useState(false);
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [findFeedback, setFindFeedback] = useState('');

  // Popovers da Toolbar
  const [formulaBoxOpen, setFormulaBoxOpen] = useState(false);
  const [formulaInitialTex, setFormulaInitialTex] = useState('');
  const [formulaInitialDisplay, setFormulaInitialDisplay] = useState(false);

  const [tablePopoverOpen, setTablePopoverOpen] = useState(false);
  const [hoverTableSize, setHoverTableSize] = useState<{ rows: number; cols: number }>({
    rows: 3,
    cols: 3,
  });
  const [customTableRows, setCustomTableRows] = useState(3);
  const [customTableCols, setCustomTableCols] = useState(3);

  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [linkError, setLinkError] = useState('');

  const [mobileInsertOpen, setMobileInsertOpen] = useState(false);

  // Slash Commands
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashFilter, setSlashFilter] = useState('');
  const [slashIndex, setSlashIndex] = useState(0);

  // Undo/Redo state indicators
  const [historyMeta, setHistoryMeta] = useState({ canUndo: false, canRedo: false });

  const outlineItems = useMemo<RichDocOutlineItem[]>(
    () => extractRichDocOutline(value || ''),
    [value]
  );
  const wordCount = useMemo(() => countCleanWords(value || ''), [value]);

  const filteredSlashCommands = useMemo(() => {
    const q = slashFilter.trim().toLowerCase();
    if (!q) return SLASH_COMMANDS;
    return SLASH_COMMANDS.filter(
      (item) =>
        item.command.toLowerCase().includes(q) ||
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    );
  }, [slashFilter]);

  const refreshHistoryMeta = useCallback(() => {
    setHistoryMeta({
      canUndo: historyIdxRef.current > 0,
      canRedo: historyIdxRef.current < historyRef.current.length - 1,
    });
  }, []);

  const pushHistory = useCallback(
    (md: string) => {
      const current = historyRef.current[historyIdxRef.current];
      if (current === md) return;
      const nextStack = historyRef.current.slice(0, historyIdxRef.current + 1);
      nextStack.push(md);
      if (nextStack.length > MAX_UNDO_STATES) {
        nextStack.shift();
      }
      historyRef.current = nextStack;
      historyIdxRef.current = nextStack.length - 1;
      refreshHistoryMeta();
    },
    [refreshHistoryMeta]
  );

  const applyHtmlToEditor = useCallback((markdown: string) => {
    const root = editorRef.current;
    if (!root) return;
    root.innerHTML = markdownToRichHtml(markdown);
    void hydrateMathChipsInRoot(root);
  }, []);

  // Hidratação inicial e sincronização externa sem gerar falso dirty
  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    const incoming = value || '';
    if (incoming !== lastSyncedMarkdownRef.current || root.innerHTML === '') {
      lastSyncedMarkdownRef.current = incoming;
      applyHtmlToEditor(incoming);
    }
  }, [value, applyHtmlToEditor]);

  // Preservação da seleção ao interagir com toolbar
  useEffect(() => {
    const handleSelectionChange = () => {
      const root = editorRef.current;
      if (!root) return;
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (root.contains(range.commonAncestorContainer)) {
        savedRangeRef.current = range.cloneRange();
      }
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, []);

  const restoreSelection = useCallback(() => {
    const root = editorRef.current;
    if (!root) return;
    root.focus();
    const sel = window.getSelection();
    if (!sel) return;
    if (savedRangeRef.current && root.contains(savedRangeRef.current.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    }
  }, []);

  const syncFromDom = useCallback(() => {
    const root = editorRef.current;
    if (!root || isLocked) return;
    const nextMd = richHtmlToMarkdown(root.innerHTML);
    if (nextMd !== lastSyncedMarkdownRef.current) {
      lastSyncedMarkdownRef.current = nextMd;
      pushHistory(nextMd);
      onChange(nextMd);
    }
  }, [isLocked, onChange, pushHistory]);

  const handleUndo = useCallback(() => {
    if (isLocked || historyIdxRef.current <= 0) return;
    historyIdxRef.current -= 1;
    const targetMd = historyRef.current[historyIdxRef.current] ?? '';
    lastSyncedMarkdownRef.current = targetMd;
    applyHtmlToEditor(targetMd);
    onChange(targetMd);
    refreshHistoryMeta();
  }, [isLocked, applyHtmlToEditor, onChange, refreshHistoryMeta]);

  const handleRedo = useCallback(() => {
    if (isLocked || historyIdxRef.current >= historyRef.current.length - 1) return;
    historyIdxRef.current += 1;
    const targetMd = historyRef.current[historyIdxRef.current] ?? '';
    lastSyncedMarkdownRef.current = targetMd;
    applyHtmlToEditor(targetMd);
    onChange(targetMd);
    refreshHistoryMeta();
  }, [isLocked, applyHtmlToEditor, onChange, refreshHistoryMeta]);

  const insertHtmlAtSelection = useCallback(
    (html: string) => {
      if (isLocked) return;
      restoreSelection();
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) {
        if (editorRef.current) {
          editorRef.current.insertAdjacentHTML('beforeend', html);
          void hydrateMathChipsInRoot(editorRef.current);
          syncFromDom();
        }
        return;
      }

      const range = sel.getRangeAt(0);
      range.deleteContents();
      const temp = document.createElement('div');
      temp.innerHTML = html;
      const frag = document.createDocumentFragment();
      let lastNode: Node | null = null;
      while (temp.firstChild) {
        lastNode = temp.firstChild;
        frag.appendChild(lastNode);
      }
      range.insertNode(frag);

      if (lastNode) {
        const nextRange = document.createRange();
        nextRange.setStartAfter(lastNode);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        savedRangeRef.current = nextRange.cloneRange();
      }

      if (editorRef.current) {
        void hydrateMathChipsInRoot(editorRef.current);
      }
      syncFromDom();
    },
    [isLocked, restoreSelection, syncFromDom]
  );

  const applyInlineTag = useCallback(
    (tag: 'strong' | 'em' | 'del' | 'mark' | 'code') => {
      if (isLocked) return;
      restoreSelection();
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);

      if (tag === 'strong' || tag === 'em' || tag === 'del') {
        const cmd = tag === 'strong' ? 'bold' : tag === 'em' ? 'italic' : 'strikeThrough';
        document.execCommand(cmd, false);
        syncFromDom();
        return;
      }

      const selectedText = range.toString();
      if (!selectedText) return;
      const el = document.createElement(tag);
      el.textContent = selectedText;
      range.deleteContents();
      range.insertNode(el);

      const nextRange = document.createRange();
      nextRange.setStartAfter(el);
      nextRange.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nextRange);
      savedRangeRef.current = nextRange.cloneRange();
      syncFromDom();
    },
    [isLocked, restoreSelection, syncFromDom]
  );

  const applyBlockFormat = useCallback(
    (kind: 'p' | 'h1' | 'h2' | 'h3' | 'blockquote' | RichDocCalloutKind) => {
      if (isLocked) return;
      restoreSelection();
      if (kind === 'p' || kind === 'h1' || kind === 'h2' || kind === 'h3' || kind === 'blockquote') {
        document.execCommand('formatBlock', false, `<${kind}>`);
        syncFromDom();
        return;
      }
      insertHtmlAtSelection(
        `<blockquote data-callout="${kind}"><p>Escreva sua nota científica aqui...</p></blockquote><p><br></p>`
      );
    },
    [isLocked, restoreSelection, syncFromDom, insertHtmlAtSelection]
  );

  const applyAlignment = useCallback(
    (align: RichDocAlign) => {
      if (isLocked || !editorRef.current) return;
      restoreSelection();
      const sel = window.getSelection();
      const block = getBlockContainer(sel?.anchorNode || null, editorRef.current);
      if (block) {
        if (align === 'left') {
          block.removeAttribute('data-align');
          block.style.textAlign = '';
        } else {
          block.setAttribute('data-align', align);
          block.style.textAlign = align;
        }
        syncFromDom();
      }
    },
    [isLocked, restoreSelection, syncFromDom]
  );

  const insertChecklistItem = useCallback(() => {
    insertHtmlAtSelection(
      '<ul data-checklist="true"><li data-checked="false"><input type="checkbox" /> <span>Nova tarefa</span></li></ul><p><br></p>'
    );
  }, [insertHtmlAtSelection]);

  const removeTrailingSlashText = useCallback(() => {
    const root = editorRef.current;
    if (!root) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.textContent || '';
      const before = txt.slice(0, range.startOffset);
      const match = /(^|\s)(\/[a-zA-Z0-9_-]*)$/.exec(before);
      if (match) {
        const slashStart = before.length - match[2].length;
        const nextTxt = txt.slice(0, slashStart) + txt.slice(range.startOffset);
        node.textContent = nextTxt;
        const nextRange = document.createRange();
        nextRange.setStart(node, slashStart);
        nextRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nextRange);
        savedRangeRef.current = nextRange.cloneRange();
      }
    }
  }, []);

  const executeSlashCommand = useCallback(
    (cmdId: SlashCommandItem['id']) => {
      setSlashOpen(false);
      setSlashFilter('');
      removeTrailingSlashText();

      if (cmdId === 'equacao') {
        editingChipRef.current = null;
        setFormulaInitialTex('');
        setFormulaInitialDisplay(false);
        setFormulaBoxOpen(true);
      } else if (cmdId === 'tabela') {
        insertHtmlAtSelection(buildHtmlTable(3, 3));
      } else if (cmdId === 'checklist') {
        insertChecklistItem();
      } else if (cmdId === 'citacao') {
        applyBlockFormat('blockquote');
      } else if (cmdId === 'callout') {
        applyBlockFormat('NOTE');
      }
    },
    [removeTrailingSlashText, insertHtmlAtSelection, insertChecklistItem, applyBlockFormat]
  );

  const detectSlashTrigger = useCallback(() => {
    if (isLocked) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      setSlashOpen(false);
      return;
    }
    const node = sel.anchorNode;
    if (!node || node.nodeType !== Node.TEXT_NODE) {
      setSlashOpen(false);
      return;
    }
    const before = (node.textContent || '').slice(0, sel.anchorOffset);
    const match = /(?:^|\s)\/([a-zA-Z0-9_-]*)$/.exec(before);
    if (match) {
      setSlashFilter(match[1] || '');
      setSlashIndex(0);
      setSlashOpen(true);
    } else {
      setSlashOpen(false);
    }
  }, [isLocked]);

  const handleEditorInput = useCallback(() => {
    if (isComposingRef.current || isLocked) return;
    detectSlashTrigger();
    syncFromDom();
  }, [isLocked, detectSlashTrigger, syncFromDom]);

  const handleTableKeyNavigation = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>, cell: HTMLTableCellElement): boolean => {
      const table = cell.closest('table');
      if (!table) return false;

      const allCells = Array.from(table.querySelectorAll<HTMLTableCellElement>('th, td'));
      const currentIdx = allCells.indexOf(cell);
      if (currentIdx === -1) return false;

      if (e.key === 'Tab') {
        e.preventDefault();
        const nextIdx = e.shiftKey ? currentIdx - 1 : currentIdx + 1;
        if (nextIdx >= 0 && nextIdx < allCells.length) {
          const target = allCells[nextIdx];
          const range = document.createRange();
          range.selectNodeContents(target);
          range.collapse(true);
          const sel = window.getSelection();
          sel?.removeAllRanges();
          sel?.addRange(range);
          return true;
        }
        if (!e.shiftKey && currentIdx === allCells.length - 1) {
          const tbody = table.querySelector('tbody') || table;
          const colCount = cell.parentElement?.children.length || 1;
          const tr = document.createElement('tr');
          for (let c = 0; c < colCount; c += 1) {
            const td = document.createElement('td');
            td.innerHTML = '<br>';
            tr.appendChild(td);
          }
          tbody.appendChild(tr);
          const firstNew = tr.querySelector('td');
          if (firstNew) {
            const range = document.createRange();
            range.setStart(firstNew, 0);
            range.collapse(true);
            const sel = window.getSelection();
            sel?.removeAllRanges();
            sel?.addRange(range);
          }
          syncFromDom();
          return true;
        }
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const row = cell.parentElement as HTMLTableRowElement | null;
        const colIdx = row ? Array.from(row.children).indexOf(cell) : 0;
        const allRows = Array.from(table.querySelectorAll('tr'));
        const rowIdx = row ? allRows.indexOf(row) : -1;
        if (rowIdx >= 0 && rowIdx + 1 < allRows.length) {
          const nextCell = allRows[rowIdx + 1].children[colIdx] as HTMLElement | undefined;
          if (nextCell) {
            const range = document.createRange();
            range.setStart(nextCell, 0);
            range.collapse(true);
            const sel = window.getSelection();
            sel?.removeAllRanges();
            sel?.addRange(range);
          }
        }
        return true;
      }

      return false;
    },
    [syncFromDom]
  );

  const handleEditorKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (isLocked) return;

      // Atalhos globais do editor
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFindBar(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setShowFindBar(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      // Navegação do menu Slash Commands
      if (slashOpen && filteredSlashCommands.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSlashIndex((prev) => (prev + 1) % filteredSlashCommands.length);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSlashIndex((prev) => (prev - 1 + filteredSlashCommands.length) % filteredSlashCommands.length);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          executeSlashCommand(filteredSlashCommands[slashIndex].id);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          setSlashOpen(false);
          return;
        }
      }

      const root = editorRef.current;
      const sel = window.getSelection();
      if (!root || !sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);

      // Navegação em tabela
      const anchorEl =
        range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as HTMLElement)
          : range.startContainer.parentElement;
      const tableCell = anchorEl?.closest('td, th') as HTMLTableCellElement | null;
      if (tableCell && root.contains(tableCell)) {
        if (handleTableKeyNavigation(e, tableCell)) return;
      }

      // Exclusão atômica de chips [data-studio-math]
      if (e.key === 'Backspace' || e.key === 'Delete') {
        const chip = findAdjacentMathChip(
          range,
          root,
          e.key === 'Backspace' ? 'backward' : 'forward'
        );
        if (chip) {
          e.preventDefault();
          chip.remove();
          syncFromDom();
          return;
        }
      }

      // Enter saindo de título (H1-H3) cria parágrafo limpo abaixo
      if (e.key === 'Enter' && !e.shiftKey) {
        const block = getBlockContainer(range.startContainer, root);
        if (block && ['h1', 'h2', 'h3'].includes(block.tagName.toLowerCase())) {
          const testRange = document.createRange();
          testRange.selectNodeContents(block);
          testRange.setStart(range.endContainer, range.endOffset);
          if (testRange.toString().length === 0) {
            e.preventDefault();
            const p = document.createElement('p');
            p.innerHTML = '<br>';
            block.insertAdjacentElement('afterend', p);
            const nextRange = document.createRange();
            nextRange.setStart(p, 0);
            nextRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(nextRange);
            savedRangeRef.current = nextRange.cloneRange();
            syncFromDom();
          }
        }
      }
    },
    [
      isLocked,
      handleUndo,
      handleRedo,
      slashOpen,
      filteredSlashCommands,
      slashIndex,
      executeSlashCommand,
      handleTableKeyNavigation,
      syncFromDom,
    ]
  );

  const handleEditorPaste = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      if (isLocked) {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      const html = e.clipboardData.getData('text/html');
      const plain = e.clipboardData.getData('text/plain');

      if (html && html.trim()) {
        const cleanMd = sanitizePastedHtmlToMarkdown(html);
        if (cleanMd) {
          insertHtmlAtSelection(markdownToRichHtml(cleanMd));
          return;
        }
      }
      if (plain) {
        document.execCommand('insertText', false, plain);
        syncFromDom();
      }
    },
    [isLocked, insertHtmlAtSelection, syncFromDom]
  );

  const handleEditorClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (isLocked) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Toggle de checkbox em checklist
      if (target instanceof HTMLInputElement && target.type === 'checkbox') {
        const li = target.closest('li');
        if (li) {
          li.setAttribute('data-checked', target.checked ? 'true' : 'false');
          syncFromDom();
        }
        return;
      }

      // Edição de chip matemático ao clicar
      const chip = target.closest('[data-studio-math]') as HTMLElement | null;
      if (chip) {
        editingChipRef.current = chip;
        setFormulaInitialTex(chip.getAttribute('data-studio-math') || '');
        setFormulaInitialDisplay(chip.getAttribute('data-display-mode') === 'true');
        setFormulaBoxOpen(true);
      }
    },
    [isLocked, syncFromDom]
  );

  const handleFormulaInsert = useCallback(
    (tex: string, displayMode: boolean) => {
      setFormulaBoxOpen(false);
      if (editingChipRef.current && editorRef.current?.contains(editingChipRef.current)) {
        const wrapper = document.createElement('div');
        wrapper.innerHTML = buildMathChipHtml(tex, displayMode);
        const newChip = wrapper.firstElementChild;
        if (newChip) {
          editingChipRef.current.replaceWith(newChip);
          editingChipRef.current = null;
          if (editorRef.current) {
            void hydrateMathChipsInRoot(editorRef.current);
          }
          syncFromDom();
          return;
        }
      }
      editingChipRef.current = null;
      insertHtmlAtSelection(buildMathChipHtml(tex, displayMode));
    },
    [insertHtmlAtSelection, syncFromDom]
  );

  const handleInsertLink = useCallback(() => {
    const cleanUrl = linkUrl.trim();
    if (!isSafeRichUrl(cleanUrl)) {
      setLinkError('Use apenas URLs seguras (https://, http:// ou mailto:).');
      return;
    }
    const label = linkLabel.trim() || cleanUrl;
    const escapedUrl = cleanUrl.replace(/"/g, '&quot;');
    const escapedLabel = label.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    insertHtmlAtSelection(
      `<a href="${escapedUrl}" target="_blank" rel="noopener noreferrer nofollow">${escapedLabel}</a>`
    );
    setLinkPopoverOpen(false);
    setLinkUrl('');
    setLinkLabel('');
    setLinkError('');
  }, [linkUrl, linkLabel, insertHtmlAtSelection]);

  const handleMarginChange = useCallback(
    (preset: RichDocMarginPreset) => {
      setMarginPreset(preset);
      onMarginPresetChange?.(preset);
    },
    [onMarginPresetChange]
  );

  const toggleFocusMode = useCallback(() => {
    setFocusMode((prev) => {
      const next = !prev;
      onFocusModeChange?.(next);
      return next;
    });
  }, [onFocusModeChange]);

  const scrollToOutlineItem = useCallback((item: RichDocOutlineItem) => {
    const root = editorRef.current;
    if (!root) return;
    const headings = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3'));
    const target = headings.find((h) => (h.textContent || '').trim() === item.text);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  const handleReplaceAll = useCallback(() => {
    if (isLocked || !findQuery) return;
    const current = value || '';
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'g');
    const matches = current.match(re);
    if (!matches || matches.length === 0) {
      setFindFeedback('Nenhuma ocorrência encontrada.');
      return;
    }
    const updated = current.replace(re, replaceQuery);
    lastSyncedMarkdownRef.current = updated;
    applyHtmlToEditor(updated);
    pushHistory(updated);
    onChange(updated);
    setFindFeedback(`${matches.length} substituição(ões) aplicada(s).`);
  }, [isLocked, findQuery, replaceQuery, value, applyHtmlToEditor, pushHistory, onChange]);

  const findMatchCount = useMemo(() => {
    if (!findQuery) return 0;
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return ((value || '').match(new RegExp(escaped, 'gi')) || []).length;
  }, [value, findQuery]);

  return (
    <div
      data-studio-precision="true"
      className={`flex flex-col rounded-2xl border border-border-subtle bg-app text-text-primary overflow-hidden ${
        focusMode ? 'fixed inset-0 z-40 rounded-none border-0' : 'relative'
      } ${className}`}
    >
      {/* Toolbar principal responsiva */}
      <div className="flex items-center justify-between gap-2 px-2.5 py-2 border-b border-border-subtle bg-elevated shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 flex-1">
          {/* Undo / Redo */}
          <button
            type="button"
            disabled={isLocked || !historyMeta.canUndo}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleUndo}
            title="Desfazer (Ctrl+Z)"
            aria-label="Desfazer"
            className="px-2 py-1 rounded-lg text-xs font-semibold border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 shrink-0 cursor-pointer"
          >
            ↶
          </button>
          <button
            type="button"
            disabled={isLocked || !historyMeta.canRedo}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleRedo}
            title="Refazer (Ctrl+Y)"
            aria-label="Refazer"
            className="px-2 py-1 rounded-lg text-xs font-semibold border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 shrink-0 cursor-pointer"
          >
            ↷
          </button>

          <span className="h-4 w-px bg-border-subtle mx-0.5 shrink-0" />

          {/* Estilo de Bloco */}
          <select
            aria-label="Estilo de parágrafo"
            disabled={isLocked}
            defaultValue="p"
            onChange={(e) => {
              const val = e.target.value as 'p' | 'h1' | 'h2' | 'h3' | 'blockquote' | RichDocCalloutKind;
              applyBlockFormat(val);
              e.target.value = 'p';
            }}
            className="px-2 py-1 rounded-lg text-xs font-medium border border-border-subtle bg-surface text-text-primary disabled:opacity-40 shrink-0"
          >
            <option value="p">Parágrafo</option>
            <option value="h1">Título 1</option>
            <option value="h2">Título 2</option>
            <option value="h3">Título 3</option>
            <option value="blockquote">Citação</option>
            <option value="NOTE">Callout Nota</option>
            <option value="TIP">Callout Dica</option>
            <option value="WARNING">Callout Aviso</option>
          </select>

          {/* Formatação Inline */}
          <button
            type="button"
            disabled={isLocked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyInlineTag('strong')}
            title="Negrito"
            className="px-2 py-1 rounded-lg text-xs font-black border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 shrink-0 cursor-pointer"
          >
            B
          </button>
          <button
            type="button"
            disabled={isLocked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyInlineTag('em')}
            title="Itálico"
            className="px-2 py-1 rounded-lg text-xs italic font-serif border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 shrink-0 cursor-pointer"
          >
            I
          </button>
          <button
            type="button"
            disabled={isLocked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyInlineTag('del')}
            title="Tachado"
            className="px-2 py-1 rounded-lg text-xs line-through border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 shrink-0 cursor-pointer"
          >
            S
          </button>
          <button
            type="button"
            disabled={isLocked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyInlineTag('mark')}
            title="Marca-texto (==...==)"
            className="px-2 py-1 rounded-lg text-xs font-semibold border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 shrink-0 cursor-pointer"
          >
            ==
          </button>
          <button
            type="button"
            disabled={isLocked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyInlineTag('code')}
            title="Código inline"
            className="px-2 py-1 rounded-lg text-xs font-mono border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 shrink-0 cursor-pointer"
          >
            {'</>'}
          </button>

          {/* Grupo Desktop Expandido (alinhamento, listas, tabela, link, margens) */}
          <div className="hidden sm:flex items-center gap-1 shrink-0">
            <span className="h-4 w-px bg-border-subtle mx-0.5" />

            {(['left', 'center', 'right', 'justify'] as RichDocAlign[]).map((al) => (
              <button
                key={al}
                type="button"
                disabled={isLocked}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyAlignment(al)}
                title={`Alinhar: ${al}`}
                className="px-1.5 py-1 rounded-lg text-[11px] font-semibold border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 cursor-pointer"
              >
                {al === 'left' ? '≡L' : al === 'center' ? '≡C' : al === 'right' ? '≡R' : '≡J'}
              </button>
            ))}

            <span className="h-4 w-px bg-border-subtle mx-0.5" />

            <button
              type="button"
              disabled={isLocked}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                restoreSelection();
                document.execCommand('insertUnorderedList');
                syncFromDom();
              }}
              title="Lista com marcadores"
              className="px-2 py-1 rounded-lg text-xs border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 cursor-pointer"
            >
              • Lista
            </button>
            <button
              type="button"
              disabled={isLocked}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                restoreSelection();
                document.execCommand('insertOrderedList');
                syncFromDom();
              }}
              title="Lista numerada"
              className="px-2 py-1 rounded-lg text-xs border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 cursor-pointer"
            >
              1. Lista
            </button>
            <button
              type="button"
              disabled={isLocked}
              onMouseDown={(e) => e.preventDefault()}
              onClick={insertChecklistItem}
              title="Checklist"
              className="px-2 py-1 rounded-lg text-xs border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 cursor-pointer"
            >
              ☑
            </button>

            <span className="h-4 w-px bg-border-subtle mx-0.5" />

            <button
              type="button"
              disabled={isLocked}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setTablePopoverOpen((v) => !v);
                setLinkPopoverOpen(false);
              }}
              title="Inserir tabela"
              className="px-2 py-1 rounded-lg text-xs font-semibold border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 cursor-pointer"
            >
              ⊞ Tabela
            </button>
            <button
              type="button"
              disabled={isLocked}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setLinkPopoverOpen((v) => !v);
                setTablePopoverOpen(false);
              }}
              title="Inserir link seguro"
              className="px-2 py-1 rounded-lg text-xs font-semibold border border-border-subtle bg-surface hover:bg-surface-hover disabled:opacity-40 cursor-pointer"
            >
              🔗 Link
            </button>
            <button
              type="button"
              disabled={isLocked}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                editingChipRef.current = null;
                setFormulaInitialTex('');
                setFormulaInitialDisplay(false);
                setFormulaBoxOpen(true);
              }}
              title="Inserir fórmula LaTeX"
              className="px-2.5 py-1 rounded-lg text-xs font-bold bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover disabled:opacity-40 cursor-pointer"
            >
              + Fórmula Σ
            </button>

            <span className="h-4 w-px bg-border-subtle mx-0.5" />

            <select
              aria-label="Margem da folha"
              value={marginPreset}
              onChange={(e) => handleMarginChange(e.target.value as RichDocMarginPreset)}
              className="px-2 py-1 rounded-lg text-[11px] font-medium border border-border-subtle bg-surface text-text-secondary"
            >
              {(Object.keys(MARGIN_LABELS) as RichDocMarginPreset[]).map((preset) => (
                <option key={preset} value={preset}>
                  Margem: {MARGIN_LABELS[preset]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Ações direitas (Mobile + Inserir, Sumário, Localizar, Modo Foco) */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={isLocked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMobileInsertOpen((v) => !v)}
            className="sm:hidden px-2.5 py-1 rounded-lg text-xs font-bold bg-accent-primary text-on-accent-primary disabled:opacity-40 cursor-pointer"
          >
            + Inserir
          </button>
          <button
            type="button"
            onClick={() => setShowOutline((v) => !v)}
            title="Sumário (H1–H3)"
            className={`px-2 py-1 rounded-lg text-xs font-semibold border border-border-subtle cursor-pointer ${
              showOutline ? 'bg-accent-primary text-on-accent-primary' : 'bg-surface hover:bg-surface-hover'
            }`}
          >
            ☰
          </button>
          <button
            type="button"
            onClick={() => setShowFindBar((v) => !v)}
            title="Localizar e Substituir (Ctrl+F)"
            className={`px-2 py-1 rounded-lg text-xs font-semibold border border-border-subtle cursor-pointer ${
              showFindBar ? 'bg-accent-primary text-on-accent-primary' : 'bg-surface hover:bg-surface-hover'
            }`}
          >
            🔍
          </button>
          <button
            type="button"
            onClick={toggleFocusMode}
            title={focusMode ? 'Sair do Modo Foco' : 'Modo Foco / Tela Cheia'}
            className={`px-2 py-1 rounded-lg text-xs font-semibold border border-border-subtle cursor-pointer ${
              focusMode ? 'bg-accent-primary text-on-accent-primary' : 'bg-surface hover:bg-surface-hover'
            }`}
          >
            ⛶
          </button>
        </div>
      </div>

      {/* Popover Mobile + Inserir */}
      {mobileInsertOpen && !isLocked && (
        <div className="sm:hidden flex flex-wrap gap-1.5 px-3 py-2 border-b border-border-subtle bg-surface">
          <button
            type="button"
            onClick={() => {
              setMobileInsertOpen(false);
              setFormulaBoxOpen(true);
            }}
            className="px-2.5 py-1 rounded-lg text-xs font-bold bg-accent-primary text-on-accent-primary"
          >
            + Fórmula Σ
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileInsertOpen(false);
              insertHtmlAtSelection(buildHtmlTable(3, 3));
            }}
            className="px-2.5 py-1 rounded-lg text-xs border border-border-subtle bg-elevated"
          >
            ⊞ Tabela 3×3
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileInsertOpen(false);
              insertChecklistItem();
            }}
            className="px-2.5 py-1 rounded-lg text-xs border border-border-subtle bg-elevated"
          >
            ☑ Checklist
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileInsertOpen(false);
              setLinkPopoverOpen(true);
            }}
            className="px-2.5 py-1 rounded-lg text-xs border border-border-subtle bg-elevated"
          >
            🔗 Link
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileInsertOpen(false);
              applyBlockFormat('NOTE');
            }}
            className="px-2.5 py-1 rounded-lg text-xs border border-border-subtle bg-elevated"
          >
            Callout Nota
          </button>
        </div>
      )}

      {/* Popover Grade de Tabela 5×5 + Stepper */}
      {tablePopoverOpen && !isLocked && (
        <div className="px-3 py-2.5 border-b border-border-subtle bg-surface flex flex-wrap items-center gap-4">
          <div>
            <div className="text-[11px] font-semibold text-text-secondary mb-1">
              Grade rápida ({hoverTableSize.rows}×{hoverTableSize.cols})
            </div>
            <div className="grid grid-cols-5 gap-1 w-fit">
              {Array.from({ length: 25 }, (_, idx) => {
                const r = Math.floor(idx / 5) + 1;
                const c = (idx % 5) + 1;
                const active = r <= hoverTableSize.rows && c <= hoverTableSize.cols;
                return (
                  <button
                    key={`grid-${r}-${c}`}
                    type="button"
                    onMouseEnter={() => setHoverTableSize({ rows: r, cols: c })}
                    onClick={() => {
                      insertHtmlAtSelection(buildHtmlTable(r, c));
                      setTablePopoverOpen(false);
                    }}
                    aria-label={`Inserir tabela ${r} por ${c}`}
                    className={`w-4 h-4 rounded border cursor-pointer ${
                      active
                        ? 'bg-accent-primary border-accent-primary'
                        : 'bg-elevated border-border-subtle'
                    }`}
                  />
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <label className="flex items-center gap-1">
              <span>Linhas</span>
              <input
                type="number"
                min={1}
                max={12}
                value={customTableRows}
                onChange={(e) => setCustomTableRows(Number(e.target.value) || 1)}
                className="w-12 px-1.5 py-1 rounded border border-border-subtle bg-elevated text-center"
              />
            </label>
            <label className="flex items-center gap-1">
              <span>Colunas</span>
              <input
                type="number"
                min={1}
                max={8}
                value={customTableCols}
                onChange={(e) => setCustomTableCols(Number(e.target.value) || 1)}
                className="w-12 px-1.5 py-1 rounded border border-border-subtle bg-elevated text-center"
              />
            </label>
            <button
              type="button"
              onClick={() => {
                insertHtmlAtSelection(buildHtmlTable(customTableRows, customTableCols));
                setTablePopoverOpen(false);
              }}
              className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer"
            >
              Inserir
            </button>
          </div>
        </div>
      )}

      {/* Popover Inline de Link */}
      {linkPopoverOpen && !isLocked && (
        <div className="px-3 py-2 border-b border-border-subtle bg-surface flex flex-wrap items-center gap-2 text-xs">
          <input
            type="url"
            value={linkUrl}
            onChange={(e) => {
              setLinkUrl(e.target.value);
              setLinkError('');
            }}
            placeholder="https://exemplo.org"
            className="flex-1 min-w-[180px] px-2.5 py-1 rounded-lg border border-border-subtle bg-elevated"
          />
          <input
            type="text"
            value={linkLabel}
            onChange={(e) => setLinkLabel(e.target.value)}
            placeholder="Texto do link (opcional)"
            className="w-44 px-2.5 py-1 rounded-lg border border-border-subtle bg-elevated"
          />
          <button
            type="button"
            onClick={handleInsertLink}
            className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer"
          >
            Aplicar
          </button>
          <button
            type="button"
            onClick={() => setLinkPopoverOpen(false)}
            className="px-2 py-1 rounded-lg border border-border-subtle bg-elevated cursor-pointer"
          >
            Cancelar
          </button>
          {linkError && <span className="w-full text-[11px] text-rose-500">{linkError}</span>}
        </div>
      )}

      {/* Barra Inline Localizar e Substituir */}
      {showFindBar && (
        <div className="px-3 py-2 border-b border-border-subtle bg-surface flex flex-wrap items-center gap-2 text-xs">
          <input
            type="text"
            value={findQuery}
            onChange={(e) => {
              setFindQuery(e.target.value);
              setFindFeedback('');
            }}
            placeholder="Localizar..."
            className="w-40 sm:w-52 px-2.5 py-1 rounded-lg border border-border-subtle bg-elevated"
          />
          <input
            type="text"
            disabled={isLocked}
            value={replaceQuery}
            onChange={(e) => setReplaceQuery(e.target.value)}
            placeholder="Substituir por..."
            className="w-40 sm:w-52 px-2.5 py-1 rounded-lg border border-border-subtle bg-elevated disabled:opacity-40"
          />
          <span className="text-[11px] text-text-muted">
            {findQuery ? `${findMatchCount} ocorrência(s)` : ''}
          </span>
          <button
            type="button"
            disabled={isLocked || !findQuery}
            onClick={handleReplaceAll}
            className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-semibold disabled:opacity-40 cursor-pointer"
          >
            Substituir tudo
          </button>
          <button
            type="button"
            onClick={() => setShowFindBar(false)}
            className="px-2 py-1 rounded-lg border border-border-subtle bg-elevated ml-auto cursor-pointer"
          >
            ✕
          </button>
          {findFeedback && <span className="w-full text-[11px] text-text-secondary">{findFeedback}</span>}
        </div>
      )}

      {/* Área Principal: Sumário + Folha */}
      <div className="flex flex-1 min-h-0 relative overflow-hidden">
        {/* Sidebar Sumário Desktop / Drawer Mobile */}
        {showOutline && (
          <aside className="w-56 shrink-0 border-r border-border-subtle bg-elevated p-3 overflow-y-auto absolute md:static inset-y-0 left-0 z-20 shadow-lg md:shadow-none">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                Sumário
              </span>
              <button
                type="button"
                onClick={() => setShowOutline(false)}
                className="md:hidden text-xs text-text-muted px-1"
              >
                ✕
              </button>
            </div>
            {outlineItems.length === 0 ? (
              <p className="text-xs text-text-muted">Adicione títulos H1–H3 para navegar.</p>
            ) : (
              <ul className="space-y-1">
                {outlineItems.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => scrollToOutlineItem(item)}
                      className={`w-full text-left text-xs py-1 px-2 rounded-lg hover:bg-surface-hover truncate cursor-pointer ${
                        item.level === 1
                          ? 'font-bold text-text-primary'
                          : item.level === 2
                          ? 'pl-4 font-medium text-text-secondary'
                          : 'pl-6 text-text-muted'
                      }`}
                    >
                      {item.text}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}

        {/* Viewport da Folha Word/Docs */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-6 bg-app relative">
          <div className="mx-auto max-w-3xl">
            {isLocked && (
              <div className="mb-2 px-3 py-1 rounded-lg border border-border-subtle bg-elevated text-[11px] font-semibold text-text-secondary flex items-center justify-between">
                <span>
                  {isApproved
                    ? 'Documento aprovado — edição travada'
                    : 'Modo somente leitura'}
                </span>
              </div>
            )}

            <div
              ref={editorRef}
              role="textbox"
              aria-multiline="true"
              aria-label="Editor de documento rico"
              aria-readonly={isLocked}
              data-placeholder={placeholder}
              contentEditable={!isLocked}
              suppressContentEditableWarning
              onInput={handleEditorInput}
              onKeyDown={handleEditorKeyDown}
              onPaste={handleEditorPaste}
              onClick={handleEditorClick}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
                handleEditorInput();
              }}
              className={`studio-doc-sheet rounded-xl min-h-[380px] outline-none text-sm leading-relaxed space-y-2 ${MARGIN_CLASSES[marginPreset]} [&_h1]:text-2xl [&_h1]:font-black [&_h1]:mt-3 [&_h2]:text-xl [&_h2]:font-bold [&_h2]:mt-2.5 [&_h3]:text-base [&_h3]:font-bold [&_h3]:mt-2 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_ul[data-checklist='true']]:list-none [&_ul[data-checklist='true']]:pl-1 [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-border-subtle [&_th]:bg-elevated [&_th]:px-2.5 [&_th]:py-1.5 [&_td]:border [&_td]:border-border-subtle [&_td]:px-2.5 [&_td]:py-1.5 [&_a]:text-accent-primary [&_a]:underline [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-elevated [&_code]:font-mono [&_code]:text-xs`}
            />
          </div>

          {/* Menu Flutuante Slash Commands (/) */}
          {slashOpen && !isLocked && filteredSlashCommands.length > 0 && (
            <div
              role="listbox"
              aria-label="Comandos rápidos"
              className="fixed sm:absolute bottom-14 left-4 right-4 sm:right-auto sm:left-10 sm:w-72 z-30 rounded-xl border border-border-strong bg-surface shadow-2xl p-1.5 space-y-0.5"
            >
              <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-text-muted">
                Comandos rápidos
              </div>
              {filteredSlashCommands.map((cmd, idx) => (
                <button
                  key={cmd.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => executeSlashCommand(cmd.id)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs cursor-pointer ${
                    idx === slashIndex
                      ? 'bg-accent-primary text-on-accent-primary'
                      : 'hover:bg-surface-hover text-text-primary'
                  }`}
                >
                  <div>
                    <div className="font-semibold">{cmd.label}</div>
                    <div className="text-[10px] opacity-80">{cmd.description}</div>
                  </div>
                  <span className="font-mono text-[10px] opacity-80">{cmd.command}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Rodapé com contagem de palavras limpa */}
      <div className="flex items-center justify-between px-3 py-1.5 border-t border-border-subtle bg-elevated text-[11px] text-text-muted shrink-0">
        <span>{wordCount} palavra(s)</span>
        <span className="hidden sm:inline">Digite / para inserir • Ctrl+F localizar • Tab navega tabela</span>
      </div>

      {/* Modal compartilhado de Fórmulas KaTeX */}
      <StudioLatexFormulaBox
        open={formulaBoxOpen}
        initialTex={formulaInitialTex}
        initialDisplayMode={formulaInitialDisplay}
        docSyntax="markdown"
        projectId={projectId}
        onInsert={handleFormulaInsert}
        onClose={() => {
          editingChipRef.current = null;
          setFormulaBoxOpen(false);
        }}
      />
    </div>
  );
}
