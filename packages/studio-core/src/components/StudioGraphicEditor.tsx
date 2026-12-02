// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  StudioVectorScene,
  VectorExporterApi,
  VectorNode,
  VectorSceneEngineApi,
  VectorUnit,
} from '../types/studio-suite-contracts';
import { vectorSceneEngine } from '../lib/vector-scene-engine';
import { vectorExporter } from '../lib/vector-exporter';
import {
  StudioGraphicArtboard,
  type StudioArtboardTool,
} from './StudioGraphicArtboard';
import {
  StudioGraphicPanels,
  type StudioGraphicPanelTab,
} from './StudioGraphicPanels';
import { useStudioKeyboard } from '../hooks/useStudioKeyboard';

export interface StudioGraphicExportResult {
  format: 'svg' | 'pdf' | 'png';
  blob?: Blob;
  svgText?: string;
  filename: string;
}

export interface StudioGraphicEditorProps {
  scene: StudioVectorScene;
  onChange: (scene: StudioVectorScene) => void;
  readOnly?: boolean;
  projectId?: string;
  brandColors?: { primary: string; secondary: string; bg?: string; text?: string };
  engine?: VectorSceneEngineApi;
  exporter?: VectorExporterApi;
  onExported?: (result: StudioGraphicExportResult) => void;
}

interface EditorPage {
  id: string;
  label: string;
  scene: StudioVectorScene;
}

function cloneNodesWithNewIds(nodes: VectorNode[], offsetPx = 24): VectorNode[] {
  const stamp = Date.now().toString(36);
  return nodes.map((n, idx) => ({
    ...n,
    id: `node_${stamp}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
    name: `${n.name} (cópia)`,
    x: n.x + offsetPx,
    y: n.y + offsetPx,
    groupId: null,
  }));
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function StudioGraphicEditor({
  scene,
  onChange,
  readOnly = false,
  projectId,
  brandColors,
  engine = vectorSceneEngine,
  exporter = vectorExporter,
  onExported,
}: StudioGraphicEditorProps) {
  // Multi-page strip state (Frente / Verso / Trifold / Carrossel)
  const [pages, setPages] = useState<EditorPage[]>(() => [
    { id: 'page_1', label: 'Frente', scene },
  ]);
  const [activePageId, setActivePageId] = useState<string>('page_1');
  const [dragPageId, setDragPageId] = useState<string | null>(null);

  // Sync external scene changes into active page
  const lastExternalSceneRef = useRef<StudioVectorScene>(scene);
  useEffect(() => {
    if (lastExternalSceneRef.current === scene) return;
    lastExternalSceneRef.current = scene;
    setPages((prev) =>
      prev.map((p) => (p.id === activePageId ? { ...p, scene } : p))
    );
  }, [scene, activePageId]);

  // Undo / Redo history per editor session
  const [past, setPast] = useState<StudioVectorScene[]>([]);
  const [future, setFuture] = useState<StudioVectorScene[]>([]);

  // Selection & tools
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [tool, setTool] = useState<StudioArtboardTool>('select');
  const [panelTab, setPanelTab] = useState<StudioGraphicPanelTab>('insert');
  const [mobileView, setMobileView] = useState<'canvas' | 'panel'>('canvas');
  const [editingMathNodeId, setEditingMathNodeId] = useState<string | null>(null);

  // Modals: Templates & Preflight Export
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<'svg' | 'pdf' | 'png'>('pdf');
  const [exportDpi, setExportDpi] = useState<150 | 300>(300);
  const [upscaleLowDpiImages, setUpscaleLowDpiImages] = useState(true);
  const [includeBleed, setIncludeBleed] = useState(true);
  const [includeCropMarks, setIncludeCropMarks] = useState(scene.cropMarks);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  const templates = useMemo(() => engine.listTemplates(), [engine]);
  const preflight = useMemo(() => engine.runPreflight(scene, 150), [engine, scene]);
  const lowDpiIssues = useMemo(() => engine.inspectSceneDpi(scene, 150), [engine, scene]);

  const applySceneUpdate = useCallback(
    (next: StudioVectorScene, opts: { commit: boolean }) => {
      if (readOnly) return;
      if (opts.commit) {
        setPast((prev) => [...prev.slice(-49), scene]);
        setFuture([]);
      }
      lastExternalSceneRef.current = next;
      setPages((prev) =>
        prev.map((p) => (p.id === activePageId ? { ...p, scene: next } : p))
      );
      onChange(next);
    },
    [readOnly, scene, activePageId, onChange]
  );

  const handleUndo = useCallback(() => {
    if (readOnly || past.length === 0) return;
    const previous = past[past.length - 1];
    setPast((prev) => prev.slice(0, -1));
    setFuture((prev) => [scene, ...prev.slice(0, 49)]);
    lastExternalSceneRef.current = previous;
    setPages((prev) =>
      prev.map((p) => (p.id === activePageId ? { ...p, scene: previous } : p))
    );
    onChange(previous);
  }, [readOnly, past, scene, activePageId, onChange]);

  const handleRedo = useCallback(() => {
    if (readOnly || future.length === 0) return;
    const next = future[0];
    setFuture((prev) => prev.slice(1));
    setPast((prev) => [...prev.slice(-49), scene]);
    lastExternalSceneRef.current = next;
    setPages((prev) =>
      prev.map((p) => (p.id === activePageId ? { ...p, scene: next } : p))
    );
    onChange(next);
  }, [readOnly, future, scene, activePageId, onChange]);

  const handleDuplicateSelected = useCallback(() => {
    if (readOnly || selectedIds.length === 0) return;
    const targets = scene.nodes.filter((n) => selectedIds.includes(n.id));
    if (targets.length === 0) return;
    const copies = cloneNodesWithNewIds(targets, 24);
    const next: StudioVectorScene = {
      ...scene,
      nodes: [...scene.nodes, ...copies],
    };
    applySceneUpdate(next, { commit: true });
    setSelectedIds(copies.map((c) => c.id));
  }, [readOnly, selectedIds, scene, applySceneUpdate]);

  const handleDeleteSelected = useCallback(() => {
    if (readOnly || selectedIds.length === 0) return;
    const next = engine.deleteNodes(scene, selectedIds);
    applySceneUpdate(next, { commit: true });
    setSelectedIds([]);
  }, [readOnly, selectedIds, engine, scene, applySceneUpdate]);

  const prevToolBeforeSpaceRef = useRef<StudioArtboardTool>('select');

  // Atalhos centralizados padrão Adobe reaproveitados no Editor Gráfico
  useStudioKeyboard({
    selectedLayer: null,
    hasSelection: selectedIds.length > 0,
    isSelectedLocked: readOnly,
    nudgeStepPx: { x: 1, y: 1 },
    onUndo: handleUndo,
    onRedo: handleRedo,
    onDeleteLayer: () => handleDeleteSelected(),
    onDuplicateLayer: () => handleDuplicateSelected(),
    onMoveLayer: (_id, dx, dy) => {
      if (readOnly || selectedIds.length === 0) return;
      let next = scene;
      for (const id of selectedIds) {
        const node = scene.nodes.find((n) => n.id === id);
        if (node) next = engine.updateNode(next, id, { x: node.x + dx, y: node.y + dy });
      }
      applySceneUpdate(next, { commit: true });
    },
    onReorderLayer: (up) => {
      if (readOnly || selectedIds.length !== 1) return;
      const id = selectedIds[0];
      const idx = scene.nodes.findIndex((n) => n.id === id);
      if (idx === -1) return;
      const nextIdx = up ? Math.min(scene.nodes.length - 1, idx + 1) : Math.max(0, idx - 1);
      if (nextIdx === idx) return;
      const nextNodes = [...scene.nodes];
      const [moved] = nextNodes.splice(idx, 1);
      nextNodes.splice(nextIdx, 0, moved);
      applySceneUpdate({ ...scene, nodes: nextNodes }, { commit: true });
    },
    onSaveDraft: () => {},
    onClearSelection: () => setSelectedIds([]),
    onSelectAll: () => {
      setSelectedIds(scene.nodes.filter((n) => !n.locked).map((n) => n.id));
    },
    onGroupSelected: () => {
      if (readOnly || selectedIds.length < 2) return;
      applySceneUpdate(engine.groupNodes(scene, selectedIds), { commit: true });
    },
    onUngroupSelected: () => {
      if (readOnly) return;
      const firstWithGroup = scene.nodes.find((n) => selectedIds.includes(n.id) && n.groupId);
      if (firstWithGroup?.groupId) {
        applySceneUpdate(engine.ungroupNodes(scene, firstWithGroup.groupId), { commit: true });
      }
    },
    onSelectToolV: () => setTool('select'),
    onSelectToolHand: () => setTool((prev) => (prev === 'hand' ? 'select' : 'hand')),
    onToggleBrush: () => setTool((prev) => (prev === 'pen' ? 'select' : 'pen')),
    onToggleEyedropper: () => setTool((prev) => (prev === 'eyedropper' ? 'select' : 'eyedropper')),
    onTempHandStart: () => {
      prevToolBeforeSpaceRef.current = tool;
      setTool('hand');
    },
    onTempHandEnd: () => {
      setTool(prevToolBeforeSpaceRef.current);
    },
  });

  // Eyedropper callback applies color to selected nodes fill
  const handleColorPicked = useCallback(
    (color: string) => {
      if (readOnly || selectedIds.length === 0) return;
      let next = scene;
      for (const id of selectedIds) {
        next = engine.updateNode(next, id, { fill: color });
      }
      applySceneUpdate(next, { commit: true });
    },
    [readOnly, selectedIds, scene, engine, applySceneUpdate]
  );

  // Page management handlers
  const handleSelectPage = useCallback(
    (pageId: string) => {
      const target = pages.find((p) => p.id === pageId);
      if (!target) return;
      setActivePageId(pageId);
      setSelectedIds([]);
      lastExternalSceneRef.current = target.scene;
      onChange(target.scene);
    },
    [pages, onChange]
  );

  const handleAddPage = useCallback(() => {
    if (readOnly) return;
    const nextIdx = pages.length + 1;
    const defaultLabel =
      nextIdx === 2
        ? 'Verso'
        : nextIdx === 3
          ? 'Lâmina 3'
          : `Página ${nextIdx}`;
    const blank = engine.createEmptyScene({
      width: scene.width,
      height: scene.height,
      widthMm: scene.widthMm,
      heightMm: scene.heightMm,
      unit: scene.unit,
      bleedMm: scene.bleedMm,
      cropMarks: scene.cropMarks,
    });
    const newPage: EditorPage = {
      id: `page_${Date.now().toString(36)}`,
      label: defaultLabel,
      scene: blank,
    };
    setPages((prev) => [...prev, newPage]);
    setActivePageId(newPage.id);
    setSelectedIds([]);
    lastExternalSceneRef.current = blank;
    onChange(blank);
  }, [readOnly, pages.length, engine, scene, onChange]);

  const handleDuplicatePage = useCallback(
    (pageId: string) => {
      if (readOnly) return;
      const src = pages.find((p) => p.id === pageId);
      if (!src) return;
      const clonedScene: StudioVectorScene = {
        ...src.scene,
        nodes: cloneNodesWithNewIds(src.scene.nodes, 0),
        groups: [],
      };
      const newPage: EditorPage = {
        id: `page_${Date.now().toString(36)}`,
        label: `${src.label} (cópia)`,
        scene: clonedScene,
      };
      const idx = pages.findIndex((p) => p.id === pageId);
      const nextPages = [...pages];
      nextPages.splice(idx + 1, 0, newPage);
      setPages(nextPages);
      setActivePageId(newPage.id);
      setSelectedIds([]);
      lastExternalSceneRef.current = clonedScene;
      onChange(clonedScene);
    },
    [readOnly, pages, onChange]
  );

  const handleReorderPage = useCallback(
    (targetPageId: string) => {
      if (!dragPageId || dragPageId === targetPageId || readOnly) {
        setDragPageId(null);
        return;
      }
      const from = pages.findIndex((p) => p.id === dragPageId);
      const to = pages.findIndex((p) => p.id === targetPageId);
      if (from < 0 || to < 0) return;
      const reordered = [...pages];
      const [moved] = reordered.splice(from, 1);
      reordered.splice(to, 0, moved);
      setPages(reordered);
      setDragPageId(null);
    },
    [dragPageId, readOnly, pages]
  );

  const handleApplyTemplate = useCallback(
    (presetId: string) => {
      if (readOnly) return;
      const templated = engine.applyTemplate(presetId, brandColors);
      applySceneUpdate(templated, { commit: true });
      setSelectedIds([]);
      setTemplatesOpen(false);
    },
    [readOnly, engine, brandColors, applySceneUpdate]
  );

  const handleExecuteExport = useCallback(async () => {
    setExportBusy(true);
    setExportFeedback(null);
    const baseName = `arte-aurtistic-${Date.now()}`;
    try {
      if (exportFormat === 'svg') {
        const svgText = exporter.exportVectorSceneToSvg(scene, {
          hideGuides: true,
          includeBleed,
        });
        const filename = `${baseName}.svg`;
        const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
        triggerBrowserDownload(blob, filename);
        onExported?.({ format: 'svg', blob, svgText, filename });
        setExportFeedback('SVG vetorial exportado com sucesso.');
      } else if (exportFormat === 'pdf') {
        const filename = `${baseName}.pdf`;
        const blob = await exporter.exportVectorSceneToPdf(scene, {
          format: 'pdf',
          dpi: exportDpi,
          upscaleLowDpiImages,
          includeBleed,
          includeCropMarks,
          hideGuides: true,
          filename,
        });
        triggerBrowserDownload(blob, filename);
        onExported?.({ format: 'pdf', blob, filename });
        setExportFeedback(`PDF (${exportDpi} DPI) exportado com sucesso.`);
      } else {
        const filename = `${baseName}.png`;
        const blob = await exporter.exportVectorSceneToPng300Dpi(scene, {
          format: 'png',
          dpi: exportDpi,
          upscaleLowDpiImages,
          includeBleed,
          includeCropMarks,
          hideGuides: true,
          filename,
        });
        triggerBrowserDownload(blob, filename);
        onExported?.({ format: 'png', blob, filename });
        setExportFeedback(`PNG (${exportDpi} DPI) exportado com sucesso.`);
      }
    } catch {
      setExportFeedback('Erro ao exportar arquivo. Verifique os elementos da cena.');
    } finally {
      setExportBusy(false);
    }
  }, [
    exportFormat,
    exporter,
    scene,
    includeBleed,
    exportDpi,
    upscaleLowDpiImages,
    includeCropMarks,
    onExported,
  ]);

  const handleSwapLowDpiFromVault = useCallback(
    (nodeId: string) => {
      setExportModalOpen(false);
      setSelectedIds([nodeId]);
      setPanelTab('assets');
      setMobileView('panel');
    },
    []
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-surface text-[var(--text-primary)]">
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-elevated px-3 py-2 text-xs">
        {/* Left: Tools & History */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded border border-border bg-surface p-0.5">
            {(
              [
                ['select', 'Selecionar'],
                ['hand', 'Mão'],
                ['pen', 'Caneta'],
                ['eyedropper', 'Conta-gotas'],
              ] as Array<[StudioArtboardTool, string]>
            ).map(([tId, label]) => (
              <button
                key={tId}
                type="button"
                onClick={() => setTool(tId)}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                  tool === tId
                    ? 'bg-primary text-primary-foreground'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                } ${tId === 'pen' ? 'hidden md:inline-flex' : ''}`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={readOnly || past.length === 0}
              onClick={handleUndo}
              title="Desfazer (Ctrl+Z)"
              className="rounded border border-border bg-surface px-2 py-1 text-[11px] disabled:opacity-40 hover:bg-surface-elevated"
            >
              Desfazer
            </button>
            <button
              type="button"
              disabled={readOnly || future.length === 0}
              onClick={handleRedo}
              title="Refazer (Ctrl+Y)"
              className="rounded border border-border bg-surface px-2 py-1 text-[11px] disabled:opacity-40 hover:bg-surface-elevated"
            >
              Refazer
            </button>
          </div>
        </div>

        {/* Center: Unit, Bleed, Templates */}
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
            <span>Unidade</span>
            <select
              disabled={readOnly}
              value={scene.unit}
              onChange={(e) =>
                applySceneUpdate({ ...scene, unit: e.target.value as VectorUnit }, { commit: true })
              }
              className="rounded border border-border bg-surface px-1.5 py-1 text-[var(--text-primary)]"
            >
              <option value="px">px</option>
              <option value="mm">mm</option>
              <option value="cm">cm</option>
            </select>
          </label>

          <label className="hidden items-center gap-1 text-[11px] text-[var(--text-muted)] sm:flex">
            <input
              type="checkbox"
              disabled={readOnly}
              checked={scene.bleedMm > 0}
              onChange={(e) =>
                applySceneUpdate(
                  { ...scene, bleedMm: e.target.checked ? 3 : 0 },
                  { commit: true }
                )
              }
            />
            <span>Sangria 3mm</span>
          </label>

          <button
            type="button"
            disabled={readOnly}
            onClick={() => setTemplatesOpen(true)}
            className="rounded border border-border bg-surface px-2.5 py-1 text-[11px] font-medium hover:bg-surface-elevated disabled:opacity-40"
          >
            Templates
          </button>
        </div>

        {/* Right: Mobile Switcher + Exportar */}
        <div className="flex items-center gap-1.5">
          <div className="flex rounded border border-border bg-surface p-0.5 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileView('canvas')}
              className={`rounded px-2 py-1 text-[11px] ${
                mobileView === 'canvas' ? 'bg-primary text-primary-foreground' : 'text-[var(--text-muted)]'
              }`}
            >
              Prancheta
            </button>
            <button
              type="button"
              onClick={() => setMobileView('panel')}
              className={`rounded px-2 py-1 text-[11px] ${
                mobileView === 'panel' ? 'bg-primary text-primary-foreground' : 'text-[var(--text-muted)]'
              }`}
            >
              Painel
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setExportFeedback(null);
              setExportModalOpen(true);
            }}
            className="rounded bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
          >
            Exportar
          </button>
        </div>
      </header>

      {/* Main Workspace: Artboard + Panels */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={`min-w-0 flex-1 overflow-hidden ${
            mobileView === 'canvas' ? 'block' : 'hidden lg:block'
          }`}
        >
          <StudioGraphicArtboard
            scene={scene}
            selectedIds={selectedIds}
            onSelectionChange={setSelectedIds}
            onSceneChange={applySceneUpdate}
            readOnly={readOnly}
            engine={engine}
            tool={tool}
            onToolChange={setTool}
            onColorPicked={handleColorPicked}
            onEditMath={(nodeId) => {
              setEditingMathNodeId(nodeId);
              setPanelTab('insert');
            }}
            brandColors={brandColors}
          />
        </div>

        <div
          className={`w-full shrink-0 overflow-hidden lg:w-80 ${
            mobileView === 'panel' ? 'block' : 'hidden lg:block'
          }`}
        >
          <StudioGraphicPanels
            scene={scene}
            selectedIds={selectedIds}
            onSelectionChange={setSelectedIds}
            onSceneChange={applySceneUpdate}
            activeTab={panelTab}
            onTabChange={setPanelTab}
            readOnly={readOnly}
            projectId={projectId}
            brandColors={brandColors}
            engine={engine}
            preflightReport={preflight}
            onOpenExportModal={() => setExportModalOpen(true)}
            editingMathNodeId={editingMathNodeId}
            onCloseMathEditor={() => setEditingMathNodeId(null)}
          />
        </div>
      </div>

      {/* Bottom Multi-Page Strip (Frente / Verso / Trifold / Carrossel) */}
      <footer className="flex items-center gap-2 overflow-x-auto border-t border-border bg-surface-elevated px-3 py-1.5 text-xs">
        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
          Páginas
        </span>
        <div className="flex items-center gap-1.5">
          {pages.map((pg, idx) => {
            const active = pg.id === activePageId;
            return (
              <div
                key={pg.id}
                draggable={!readOnly}
                onDragStart={() => setDragPageId(pg.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleReorderPage(pg.id);
                }}
                className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] ${
                  active
                    ? 'border-primary bg-primary/10 font-medium'
                    : 'border-border bg-surface text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <button type="button" onClick={() => handleSelectPage(pg.id)}>
                  {idx + 1}. {pg.label}
                </button>
                {!readOnly && (
                  <button
                    type="button"
                    title="Duplicar página"
                    onClick={() => handleDuplicatePage(pg.id)}
                    className="ml-1 rounded px-1 text-[10px] text-[var(--text-muted)] hover:bg-surface-elevated hover:text-[var(--text-primary)]"
                  >
                    +Dup
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={handleAddPage}
            className="shrink-0 rounded border border-dashed border-border px-2 py-1 text-[11px] text-[var(--text-muted)] hover:border-primary hover:text-[var(--text-primary)]"
          >
            + Página
          </button>
        )}
      </footer>

      {/* Modal de Templates */}
      {templatesOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-lg border border-border bg-surface p-4 shadow-xl space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Escolher Template</h2>
              <button
                type="button"
                onClick={() => setTemplatesOpen(false)}
                className="rounded px-2 py-1 text-xs text-[var(--text-muted)] hover:bg-surface-elevated"
              >
                Fechar
              </button>
            </div>
            <div className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
              {templates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => handleApplyTemplate(tpl.id)}
                  className="flex flex-col items-start gap-1 rounded border border-border bg-surface-elevated/60 p-3 text-left hover:border-primary"
                >
                  <span className="text-xs font-semibold">{tpl.title}</span>
                  <span className="text-[10px] uppercase text-[var(--text-muted)]">
                    {tpl.category} · {tpl.widthMm}×{tpl.heightMm}mm
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">{tpl.description}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal Preflight 1-Clique & Exportação */}
      {exportModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-lg border border-border bg-surface p-4 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Exportar &amp; Preflight</h2>
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                className="rounded px-2 py-1 text-[var(--text-muted)] hover:bg-surface-elevated"
              >
                Fechar
              </button>
            </div>

            {/* Resumo Preflight */}
            <div className="rounded border border-border bg-surface-elevated p-2.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-medium">Verificação Preflight</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                    preflight.ok && !preflight.hasWarnings
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : 'bg-amber-500/15 text-amber-500'
                  }`}
                >
                  {preflight.lowDpiCount > 0 ? `${preflight.lowDpiCount} alerta(s) DPI` : 'Pronto'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Sangria: {scene.bleedMm} mm · Nós: {scene.nodes.length}
              </p>
            </div>

            {/* Alerta não-bloqueante < 150 DPI */}
            {lowDpiIssues.length > 0 && (
              <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-2">
                <p className="font-medium text-amber-500">
                  Aviso não-bloqueante: {lowDpiIssues.length} imagem(ns) abaixo de 150 DPI
                </p>
                <ul className="space-y-1">
                  {lowDpiIssues.map((issue) => (
                    <li
                      key={issue.nodeId}
                      className="flex items-center justify-between gap-2 text-[11px]"
                    >
                      <span className="truncate">
                        {issue.nodeName} ({Math.round(issue.effectiveDpi)} DPI)
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSwapLowDpiFromVault(issue.nodeId)}
                        className="shrink-0 rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] hover:border-primary"
                      >
                        Trocar do Cofre
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Formato e Resolução */}
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-muted)]">Formato</span>
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'svg' | 'pdf' | 'png')}
                  className="w-full rounded border border-border bg-surface px-2 py-1.5"
                >
                  <option value="pdf">PDF (Gráfica / Vetorial)</option>
                  <option value="svg">SVG (Vetorial Puro)</option>
                  <option value="png">PNG (Alta Resolução)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-muted)]">Resolução (DPI)</span>
                <select
                  disabled={exportFormat === 'svg'}
                  value={exportDpi}
                  onChange={(e) => setExportDpi(Number(e.target.value) === 150 ? 150 : 300)}
                  className="w-full rounded border border-border bg-surface px-2 py-1.5 disabled:opacity-40"
                >
                  <option value={150}>150 DPI (Web / Prova)</option>
                  <option value={300}>300 DPI (Impressão)</option>
                </select>
              </label>
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={upscaleLowDpiImages}
                  onChange={(e) => setUpscaleLowDpiImages(e.target.checked)}
                />
                <span>Elevar imagens de baixo DPI (150 → 300 DPI) na exportação</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={includeBleed}
                  onChange={(e) => setIncludeBleed(e.target.checked)}
                />
                <span>Incluir sangria ({scene.bleedMm} mm)</span>
              </label>
              {exportFormat !== 'svg' && (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={includeCropMarks}
                    onChange={(e) => setIncludeCropMarks(e.target.checked)}
                  />
                  <span>Incluir marcas de corte</span>
                </label>
              )}
            </div>

            {exportFeedback && (
              <p className="rounded border border-border bg-surface-elevated px-2.5 py-1.5 text-[11px]">
                {exportFeedback}
              </p>
            )}

            <button
              type="button"
              disabled={exportBusy}
              onClick={() => void handleExecuteExport()}
              className="w-full rounded bg-primary px-3 py-2 font-semibold text-primary-foreground disabled:opacity-40"
            >
              {exportBusy ? 'Exportando...' : `Exportar ${exportFormat.toUpperCase()} (1-Clique)`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
