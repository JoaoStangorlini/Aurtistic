// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  HUB_LATEX_CATALOG,
  LATEX_GREEK_AND_OPERATORS,
  loadRecentFormulas,
  recordRecentFormula,
  type RecentFormulaEntry,
} from '../lib/latex-formula-catalog';
import type { LatexDocSyntax } from '../types/studio-suite-contracts';
import { StudioKaTeXSpan } from './StudioKaTeXSpan';

export interface StudioLatexFormulaBoxProps {
  open: boolean;
  initialTex?: string;
  initialDisplayMode?: boolean;
  docSyntax?: LatexDocSyntax;
  projectId?: string;
  title?: string;
  allowDisplayToggle?: boolean;
  onInsert: (tex: string, displayMode: boolean) => void;
  onClose: () => void;
}

/**
 * Quadradinho compartilhado de fórmulas KaTeX (Etapa 2, Etapa 3 Gráfico e Vídeo):
 * - No mobile (`< lg`), ancora no topo (`fixed inset-x-2 top-2`) e acompanha `visualViewport`
 *   para nunca ser coberto pelo teclado virtual.
 * - Mantém ações e prévia KaTeX sempre acima do campo de código.
 * - Inclui as 17 fórmulas do HUB, gregas/operadores, "Usadas neste projeto" e "Copiar código".
 */
export function StudioLatexFormulaBox({
  open,
  initialTex = '',
  initialDisplayMode = false,
  docSyntax = 'markdown',
  projectId,
  title = 'Inserir Fórmula (LaTeX)',
  allowDisplayToggle = true,
  onInsert,
  onClose,
}: StudioLatexFormulaBoxProps) {
  const [texInput, setTexInput] = useState(initialTex);
  const [displayMode, setDisplayMode] = useState(initialDisplayMode);
  const [activeCatalogTab, setActiveCatalogTab] = useState<'hub' | 'symbols' | 'recent'>('hub');
  const [recentList, setRecentList] = useState<RecentFormulaEntry[]>([]);
  const [copied, setCopied] = useState(false);
  const [viewportMaxPx, setViewportMaxPx] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setTexInput(initialTex || '');
    setDisplayMode(Boolean(initialDisplayMode));
    setRecentList(loadRecentFormulas(projectId));
    setCopied(false);
  }, [open, initialTex, initialDisplayMode, projectId]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) return;

    const syncViewport = () => {
      if (window.innerWidth < 1024) {
        setViewportMaxPx(Math.max(240, Math.floor(vv.height - 16)));
      } else {
        setViewportMaxPx(null);
      }
    };

    syncViewport();
    vv.addEventListener('resize', syncViewport);
    vv.addEventListener('scroll', syncViewport, { passive: true });
    window.addEventListener('resize', syncViewport);
    return () => {
      vv.removeEventListener('resize', syncViewport);
      vv.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
    };
  }, [open]);

  const previewTex = useMemo(() => {
    const clean = texInput
      .trim()
      .replace(/^\$\$\s*|\s*\$\$$/g, '')
      .replace(/^\$\s*|\s*\$$/g, '');
    return clean || 'E = mc^2';
  }, [texInput]);

  if (!open) return null;

  const handleApply = () => {
    const clean = texInput
      .trim()
      .replace(/^\$\$\s*|\s*\$\$$/g, '')
      .replace(/^\$\s*|\s*\$$/g, '');
    if (!clean) return;
    const updated = recordRecentFormula(clean, undefined, projectId);
    setRecentList(updated);
    onInsert(clean, displayMode);
  };

  const handleCopyCode = async () => {
    const raw = texInput.trim();
    if (!raw || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(raw);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard indisponível no contexto
    }
  };

  const appendSnippet = (snippet: string, suggestedDisplay = false) => {
    setTexInput((prev) => (prev ? `${prev} ${snippet}` : snippet));
    if (suggestedDisplay && allowDisplayToggle) {
      setDisplayMode(true);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-start lg:items-center justify-center p-2 lg:p-4"
      data-studio-precision="true"
      data-no-magnetic="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={viewportMaxPx ? { maxHeight: `${viewportMaxPx}px` } : undefined}
        className="fixed inset-x-2 top-2 lg:static w-auto lg:w-full lg:max-w-xl max-h-[calc(100dvh-1rem)] flex flex-col rounded-2xl border border-border-strong bg-surface text-text-primary shadow-2xl overflow-hidden"
      >
        {/* Cabeçalho + Ações fixas no topo (visíveis mesmo com teclado aberto no mobile) */}
        <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-border-subtle bg-elevated shrink-0">
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold text-text-primary truncate">{title}</h3>
            <p className="text-[11px] text-text-muted truncate">
              Sintaxe: {docSyntax === 'latex' ? 'LaTeX puro' : 'Markdown ($...$ / $$...$$)'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleCopyCode}
              disabled={!texInput.trim()}
              className="px-2.5 py-1.5 rounded-lg border border-border-subtle bg-surface hover:bg-surface-hover text-[11px] font-semibold text-text-secondary disabled:opacity-40 cursor-pointer"
            >
              {copied ? 'Copiado!' : 'Copiar código'}
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={!texInput.trim()}
              className="px-3 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-on-accent-primary text-xs font-bold disabled:opacity-40 cursor-pointer"
            >
              Inserir
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar caixa de fórmula"
              className="px-2 py-1.5 rounded-lg border border-border-subtle hover:bg-surface-hover text-xs font-bold text-text-secondary cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="p-3 overflow-y-auto space-y-2.5">
          {/* Prévia KaTeX ao vivo sempre acima do teclado */}
          <div className="rounded-xl border border-border-subtle bg-app px-3 py-2.5 min-h-[52px] flex items-center justify-center overflow-x-auto">
            <StudioKaTeXSpan tex={previewTex} displayMode={displayMode} className="text-text-primary" />
          </div>

          {/* Campo de código TeX + alternância Inline / Destaque */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="studio-latex-formula-input" className="text-[11px] font-semibold text-text-secondary">
                Código LaTeX
              </label>
              {allowDisplayToggle && (
                <div className="flex items-center gap-1 rounded-lg border border-border-subtle bg-elevated p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setDisplayMode(false)}
                    className={`px-2 py-0.5 rounded-md font-semibold cursor-pointer ${
                      !displayMode ? 'bg-accent-primary text-on-accent-primary' : 'text-text-secondary'
                    }`}
                  >
                    Na linha ($...$)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayMode(true)}
                    className={`px-2 py-0.5 rounded-md font-semibold cursor-pointer ${
                      displayMode ? 'bg-accent-primary text-on-accent-primary' : 'text-text-secondary'
                    }`}
                  >
                    Bloco central ($$...$$)
                  </button>
                </div>
              )}
            </div>
            <textarea
              id="studio-latex-formula-input"
              value={texInput}
              onChange={(e) => setTexInput(e.target.value)}
              rows={2}
              spellCheck={false}
              placeholder="Ex.: \frac{d\vec{p}}{dt} = \vec{F}"
              className="w-full rounded-xl border border-border-strong bg-app px-3 py-2 font-mono text-xs text-text-primary focus:outline-none focus:ring-2 focus:ring-accent-primary resize-y"
            />
          </div>

          {/* Abas: 17 Fórmulas HUB | Gregas & Operadores | Usadas neste projeto */}
          <div className="flex items-center gap-1 border-b border-border-subtle pb-1.5">
            <button
              type="button"
              onClick={() => setActiveCatalogTab('hub')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                activeCatalogTab === 'hub'
                  ? 'bg-accent-primary text-on-accent-primary'
                  : 'text-text-secondary hover:bg-surface-hover'
              }`}
            >
              Fórmulas ({HUB_LATEX_CATALOG.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveCatalogTab('symbols')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                activeCatalogTab === 'symbols'
                  ? 'bg-accent-primary text-on-accent-primary'
                  : 'text-text-secondary hover:bg-surface-hover'
              }`}
            >
              Gregas & Símbolos
            </button>
            <button
              type="button"
              onClick={() => setActiveCatalogTab('recent')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                activeCatalogTab === 'recent'
                  ? 'bg-accent-primary text-on-accent-primary'
                  : 'text-text-secondary hover:bg-surface-hover'
              }`}
            >
              Usadas neste projeto ({recentList.length})
            </button>
          </div>

          {activeCatalogTab === 'hub' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {HUB_LATEX_CATALOG.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => appendSnippet(item.formula, Boolean(item.displayMode))}
                  className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border border-border-subtle bg-elevated hover:bg-surface-hover text-left cursor-pointer"
                >
                  <span className="text-[11px] font-semibold text-text-primary truncate">{item.label}</span>
                  <span className="text-[11px] font-mono text-accent-primary-text shrink-0">{item.display}</span>
                </button>
              ))}
            </div>
          )}

          {activeCatalogTab === 'symbols' && (
            <div className="flex flex-wrap gap-1.5">
              {LATEX_GREEK_AND_OPERATORS.map((sym) => (
                <button
                  key={sym.tex}
                  type="button"
                  title={`${sym.label} (${sym.tex})`}
                  onClick={() => appendSnippet(sym.tex)}
                  className="px-2.5 py-1.5 rounded-lg border border-border-subtle bg-elevated hover:bg-surface-hover text-xs font-semibold text-text-primary cursor-pointer"
                >
                  {sym.symbol}
                </button>
              ))}
            </div>
          )}

          {activeCatalogTab === 'recent' && (
            recentList.length === 0 ? (
              <p className="text-xs text-text-muted py-3 text-center">
                Nenhuma fórmula inserida ainda neste projeto durante esta sessão.
              </p>
            ) : (
              <div className="space-y-1.5">
                {recentList.map((entry) => (
                  <button
                    key={entry.tex}
                    type="button"
                    onClick={() => setTexInput(entry.tex)}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-border-subtle bg-elevated hover:bg-surface-hover text-left cursor-pointer"
                  >
                    <StudioKaTeXSpan tex={entry.tex} className="text-xs text-text-primary" />
                    <span className="text-[10px] font-mono text-text-muted truncate max-w-[140px]">
                      {entry.tex}
                    </span>
                  </button>
                ))}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
