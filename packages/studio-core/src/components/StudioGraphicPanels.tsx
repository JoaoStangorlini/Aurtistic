// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  StudioVectorScene,
  VectorAlignDirection,
  VectorBackgroundSpec,
  VectorChartSpec,
  VectorClippingMask,
  VectorDistributeAxis,
  VectorNode,
  VectorPreflightReport,
  VectorSceneEngineApi,
} from '../types/studio-suite-contracts';
import { vectorSceneEngine } from '../lib/vector-scene-engine';
import { generateVectorQrPath } from '../lib/vector-qrcode';
import {
  useOptionalStudioHostAdapter,
  type StudioGalleryMediaItem,
} from '../host-adapter';
import { StudioLatexFormulaBox } from './StudioLatexFormulaBox';

export type StudioGraphicPanelTab =
  | 'layers'
  | 'properties'
  | 'insert'
  | 'assets'
  | 'preflight';

export interface StudioGraphicPanelsProps {
  scene: StudioVectorScene;
  selectedIds: string[];
  onSelectionChange: (ids: string[]) => void;
  onSceneChange: (scene: StudioVectorScene, opts: { commit: boolean }) => void;
  activeTab: StudioGraphicPanelTab;
  onTabChange: (tab: StudioGraphicPanelTab) => void;
  readOnly?: boolean;
  projectId?: string;
  brandColors?: { primary: string; secondary: string; bg?: string; text?: string };
  engine?: VectorSceneEngineApi;
  preflightReport?: VectorPreflightReport;
  onOpenExportModal?: () => void;
  editingMathNodeId?: string | null;
  onCloseMathEditor?: () => void;
}

const FONT_FAMILIES = [
  'Inter, system-ui, sans-serif',
  'Georgia, serif',
  'JetBrains Mono, monospace',
  'Arial, Helvetica, sans-serif',
  'Times New Roman, serif',
];

const BUILTIN_ICONS: Array<{ id: string; label: string; d: string }> = [
  {
    id: 'check',
    label: 'Check',
    d: 'M20 6L9 17L4 12',
  },
  {
    id: 'spark',
    label: 'Estrela Guia',
    d: 'M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2Z',
  },
  {
    id: 'arrow-right',
    label: 'Seta Direita',
    d: 'M5 12H19M13 6L19 12L13 18',
  },
  {
    id: 'shield',
    label: 'Escudo',
    d: 'M12 3L20 6V12C20 16.5 16.5 20 12 21.5C7.5 20 4 16.5 4 12V6L12 3Z',
  },
  {
    id: 'bolt',
    label: 'Raio',
    d: 'M13 2L4 14H11L10 22L20 10H13L13 2Z',
  },
  {
    id: 'pin',
    label: 'Local',
    d: 'M12 21C12 21 18 14.5 18 10A6 6 0 1 0 6 10C6 14.5 12 21 12 21Z',
  },
];

const PANEL_TABS: Array<{ id: StudioGraphicPanelTab; label: string }> = [
  { id: 'layers', label: 'Camadas' },
  { id: 'properties', label: 'Props' },
  { id: 'insert', label: 'Inserir' },
  { id: 'assets', label: 'Ativos' },
  { id: 'preflight', label: 'Preflight' },
];

export function StudioGraphicPanels({
  scene,
  selectedIds,
  onSelectionChange,
  onSceneChange,
  activeTab,
  onTabChange,
  readOnly = false,
  projectId,
  brandColors,
  engine = vectorSceneEngine,
  preflightReport,
  onOpenExportModal,
  editingMathNodeId,
  onCloseMathEditor,
}: StudioGraphicPanelsProps) {
  const adapter = useOptionalStudioHostAdapter();
  const svgFileInputRef = useRef<HTMLInputElement | null>(null);

  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [dragLayerId, setDragLayerId] = useState<string | null>(null);
  const [dragOverLayerId, setDragOverLayerId] = useState<string | null>(null);

  // Formula box modal state
  const [formulaModalOpen, setFormulaModalOpen] = useState(false);
  const [formulaInitialTex, setFormulaInitialTex] = useState('E = mc^2');

  // QR generator state
  const [qrInput, setQrInput] = useState('https://aurtistic.com');
  const [qrEcc, setQrEcc] = useState<'L' | 'M' | 'Q' | 'H'>('M');
  const [qrBusy, setQrBusy] = useState(false);

  // Chart generator state
  const [chartKind, setChartKind] = useState<VectorChartSpec['chartKind']>('bar_v');
  const [chartTitle, setChartTitle] = useState('Indicadores');

  // Vault assets state
  const [vaultItems, setVaultItems] = useState<StudioGalleryMediaItem[]>([]);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const selectedNodes = useMemo(
    () => scene.nodes.filter((n) => selectedIds.includes(n.id)),
    [scene.nodes, selectedIds]
  );
  const primaryNode = selectedNodes.length === 1 ? selectedNodes[0] : null;

  const computedPreflight = useMemo(
    () => preflightReport ?? engine.runPreflight(scene, 150),
    [preflightReport, engine, scene]
  );

  // Open formula modal when Artboard triggers math edit
  useEffect(() => {
    if (!editingMathNodeId) return;
    const node = scene.nodes.find((n) => n.id === editingMathNodeId && n.kind === 'math');
    if (node) {
      setFormulaInitialTex(node.latex ?? 'E = mc^2');
      setFormulaModalOpen(true);
    }
  }, [editingMathNodeId, scene.nodes]);

  const loadVaultAssets = useCallback(async () => {
    if (!adapter?.vault?.getGalleryMedia) return;
    setVaultLoading(true);
    setVaultError(null);
    try {
      const res = await adapter.vault.getGalleryMedia({
        orgSlug: adapter.brand?.orgSlug ?? undefined,
        includePersonal: true,
      });
      if (res.ok) {
        setVaultItems(res.items ?? []);
      } else {
        setVaultError(res.error ?? 'Não foi possível carregar mídia do Cofre.');
      }
    } catch {
      setVaultError('Falha ao consultar o Cofre.');
    } finally {
      setVaultLoading(false);
    }
  }, [adapter]);

  useEffect(() => {
    if (activeTab === 'assets' && vaultItems.length === 0 && !vaultLoading && adapter?.vault?.getGalleryMedia) {
      void loadVaultAssets();
    }
  }, [activeTab, vaultItems.length, vaultLoading, adapter, loadVaultAssets]);

  const commitScene = useCallback(
    (next: StudioVectorScene) => {
      if (readOnly) return;
      onSceneChange(next, { commit: true });
    },
    [onSceneChange, readOnly]
  );

  const previewScene = useCallback(
    (next: StudioVectorScene) => {
      if (readOnly) return;
      onSceneChange(next, { commit: false });
    },
    [onSceneChange, readOnly]
  );

  const updatePrimaryNode = useCallback(
    (patch: Partial<VectorNode>, commit = true) => {
      if (!primaryNode || readOnly) return;
      const next = engine.updateNode(scene, primaryNode.id, patch);
      onSceneChange(next, { commit });
    },
    [primaryNode, readOnly, engine, scene, onSceneChange]
  );

  const handleAddNode = useCallback(
    (node: VectorNode) => {
      if (readOnly) return;
      const next: StudioVectorScene = {
        ...scene,
        nodes: [...scene.nodes, node],
      };
      commitScene(next);
      onSelectionChange([node.id]);
    },
    [readOnly, scene, commitScene, onSelectionChange]
  );

  const handleInsertShape = useCallback(
    (kind: 'rect' | 'ellipse' | 'line' | 'arrow' | 'polygon' | 'star' | 'text') => {
      const cx = Math.round(scene.width * 0.35);
      const cy = Math.round(scene.height * 0.35);
      const fill = brandColors?.primary ?? '#2563eb';
      const stroke = brandColors?.text ?? '#0f172a';
      const node = engine.createNode(kind, {
        x: cx,
        y: cy,
        fill: kind === 'line' || kind === 'arrow' ? 'transparent' : fill,
        stroke: kind === 'text' ? undefined : stroke,
        strokeWidth: kind === 'line' || kind === 'arrow' ? 3 : kind === 'text' ? 0 : 1,
        ...(kind === 'text' ? { fill: brandColors?.text ?? '#0f172a', text: 'Novo Texto' } : {}),
      });
      handleAddNode(node);
    },
    [scene.width, scene.height, brandColors, engine, handleAddNode]
  );

  const handleInsertFormula = useCallback(
    (tex: string) => {
      if (editingMathNodeId) {
        const next = engine.updateNode(scene, editingMathNodeId, { latex: tex });
        commitScene(next);
        onCloseMathEditor?.();
      } else {
        const node = engine.createNode('math', {
          x: Math.round(scene.width * 0.3),
          y: Math.round(scene.height * 0.35),
          latex: tex,
          fill: brandColors?.text ?? '#0f172a',
        });
        handleAddNode(node);
      }
      setFormulaModalOpen(false);
    },
    [editingMathNodeId, engine, scene, commitScene, onCloseMathEditor, brandColors, handleAddNode]
  );

  const handleInsertQr = useCallback(async () => {
    if (readOnly) return;
    setQrBusy(true);
    setStatusMessage(null);
    try {
      const fg = brandColors?.text ?? '#0f172a';
      const qr = await generateVectorQrPath(qrInput, {
        ecc: qrEcc,
        fgColor: fg,
        bgColor: 'transparent',
        sizePx: 180,
      });
      const node = engine.createNode('qrcode', {
        x: Math.round(scene.width * 0.35),
        y: Math.round(scene.height * 0.35),
        width: 180,
        height: 180,
        qrValue: qrInput,
        qrEcc,
        qrBgColor: 'transparent',
        fill: fg,
        svgPathData: qr.pathData,
      });
      handleAddNode(node);
    } catch {
      setStatusMessage('Falha ao gerar QR Code vetorial.');
    } finally {
      setQrBusy(false);
    }
  }, [readOnly, brandColors, qrInput, qrEcc, engine, scene.width, scene.height, handleAddNode]);

  const handleInsertChart = useCallback(() => {
    const palette = [
      brandColors?.primary ?? '#2563eb',
      brandColors?.secondary ?? '#7c3aed',
      '#059669',
      '#d97706',
    ];
    const spec: VectorChartSpec = {
      chartKind,
      title: chartTitle.trim() || 'Gráfico',
      labels: ['Q1', 'Q2', 'Q3', 'Q4'],
      values: [42, 68, 54, 89],
      colors: palette,
      showValues: true,
      showGrid: true,
    };
    const node = engine.generateChartGroup(spec, {
      x: Math.round(scene.width * 0.2),
      y: Math.round(scene.height * 0.25),
      width: 340,
      height: 220,
      palette,
    });
    handleAddNode(node);
  }, [brandColors, chartKind, chartTitle, engine, scene.width, scene.height, handleAddNode]);

  const handleImportSvgFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || readOnly) return;
      try {
        const text = await file.text();
        const res = engine.importSanitizedSvg(text);
        if (res.ok && res.node) {
          handleAddNode({
            ...res.node,
            name: file.name.replace(/\.svg$/i, '') || res.node.name,
            x: Math.round(scene.width * 0.3),
            y: Math.round(scene.height * 0.3),
          });
          setStatusMessage('SVG importado como camada vetorial.');
        } else {
          setStatusMessage(res.error ?? 'SVG inválido ou não suportado.');
        }
      } catch {
        setStatusMessage('Não foi possível ler o arquivo SVG.');
      }
    },
    [readOnly, engine, handleAddNode, scene.width, scene.height]
  );

  const handleInsertBuiltinIcon = useCallback(
    (icon: { id: string; label: string; d: string }) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${icon.d}" fill="none" stroke="currentColor" stroke-width="2" /></svg>`;
      const res = engine.importSanitizedSvg(svg, {
        overrideStroke: brandColors?.primary ?? '#2563eb',
      });
      if (res.ok && res.node) {
        handleAddNode({
          ...res.node,
          name: `Ícone: ${icon.label}`,
          x: Math.round(scene.width * 0.4),
          y: Math.round(scene.height * 0.4),
          width: 96,
          height: 96,
        });
      }
    },
    [engine, brandColors, handleAddNode, scene.width, scene.height]
  );

  const handleInsertVaultMedia = useCallback(
    (item: StudioGalleryMediaItem, replaceSelected = false) => {
      if (readOnly) return;
      const src = item.streamUrl || item.thumbUrl;
      const displayName = item.label || item.fileName || 'Imagem do Cofre';
      if (replaceSelected && primaryNode?.kind === 'image') {
        updatePrimaryNode({
          imageSrc: src,
          naturalWidth: 2400,
          naturalHeight: 1600,
          vaultRef: {
            relativePath: item.relativePath || src,
            scopeType: item.source === 'org_vault' || item.source === 'org' || item.source === 'org_acervo' ? 'org' : 'user',
            fileName: item.fileName,
          },
        });
        setStatusMessage(`Imagem "${displayName}" aplicada em alta resolução.`);
        return;
      }
      const node = engine.createNode('image', {
        name: displayName,
        x: Math.round(scene.width * 0.25),
        y: Math.round(scene.height * 0.25),
        width: 320,
        height: 220,
        imageSrc: src,
        naturalWidth: 1800,
        naturalHeight: 1200,
        vaultRef: {
          relativePath: item.relativePath || src,
          scopeType: item.source === 'org_vault' || item.source === 'org' || item.source === 'org_acervo' ? 'org' : 'user',
          fileName: item.fileName,
        },
      });
      handleAddNode(node);
    },
    [readOnly, primaryNode, updatePrimaryNode, engine, scene.width, scene.height, handleAddNode]
  );

  // Layers ordered top-most first for visual clarity
  const layersTopDown = useMemo(() => [...scene.nodes].reverse(), [scene.nodes]);

  const handleLayerDrop = useCallback(
    (targetNodeId: string) => {
      if (!dragLayerId || dragLayerId === targetNodeId || readOnly) {
        setDragLayerId(null);
        setDragOverLayerId(null);
        return;
      }
      const currentTopDown = [...scene.nodes].reverse().map((n) => n.id);
      const fromIdx = currentTopDown.indexOf(dragLayerId);
      const toIdx = currentTopDown.indexOf(targetNodeId);
      if (fromIdx < 0 || toIdx < 0) return;
      const reorderedTopDown = [...currentTopDown];
      const [moved] = reorderedTopDown.splice(fromIdx, 1);
      reorderedTopDown.splice(toIdx, 0, moved);
      const next = engine.reorderNodes(scene, [...reorderedTopDown].reverse());
      commitScene(next);
      setDragLayerId(null);
      setDragOverLayerId(null);
    },
    [dragLayerId, readOnly, scene, engine, commitScene]
  );

  const commitRename = useCallback(
    (nodeId: string) => {
      const trimmed = renameDraft.trim();
      setRenamingNodeId(null);
      if (!trimmed || readOnly) return;
      commitScene(engine.updateNode(scene, nodeId, { name: trimmed }));
    },
    [renameDraft, readOnly, commitScene, engine, scene]
  );

  const handleAlign = useCallback(
    (dir: VectorAlignDirection) => {
      if (selectedIds.length === 0 || readOnly) return;
      commitScene(engine.alignNodes(scene, selectedIds, dir));
    },
    [selectedIds, readOnly, commitScene, engine, scene]
  );

  const handleDistribute = useCallback(
    (axis: VectorDistributeAxis) => {
      if (selectedIds.length < 3 || readOnly) return;
      commitScene(engine.distributeNodes(scene, selectedIds, axis));
    },
    [selectedIds, readOnly, commitScene, engine, scene]
  );

  const handleBackgroundChange = useCallback(
    (patch: Partial<VectorBackgroundSpec>) => {
      if (readOnly) return;
      commitScene({
        ...scene,
        background: { ...scene.background, ...patch },
      });
    },
    [readOnly, commitScene, scene]
  );

  const handleQrNodeRegenerate = useCallback(
    async (node: VectorNode, nextValue: string, nextEcc: 'L' | 'M' | 'Q' | 'H', nextBg: string) => {
      if (readOnly) return;
      try {
        const res = await generateVectorQrPath(nextValue, {
          ecc: nextEcc,
          fgColor: node.fill ?? '#0f172a',
          bgColor: nextBg,
          sizePx: Math.max(64, Math.round(node.width)),
        });
        updatePrimaryNode({
          qrValue: nextValue,
          qrEcc: nextEcc,
          qrBgColor: nextBg,
          svgPathData: res.pathData,
        });
      } catch {
        setStatusMessage('Erro ao atualizar QR Code.');
      }
    },
    [readOnly, updatePrimaryNode]
  );

  const orgLogoUrl = useMemo(() => {
    const cfg = adapter?.brand?.brandConfig as Record<string, unknown> | null | undefined;
    if (!cfg) return null;
    const raw = cfg.logoUrl ?? cfg.logo_url ?? cfg.primaryLogoUrl;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  }, [adapter?.brand?.brandConfig]);

  return (
    <aside className="flex h-full w-full flex-col border-l border-border bg-surface text-xs text-[var(--text-primary)]">
      {/* Tabs */}
      <div className="grid grid-cols-5 border-b border-border bg-surface-elevated">
        {PANEL_TABS.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={`relative px-1.5 py-2 text-[11px] font-medium transition-colors ${
                active
                  ? 'border-b-2 border-primary text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
              {t.id === 'preflight' && (computedPreflight.lowDpiCount > 0 || !computedPreflight.ok) && (
                <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-amber-500" />
              )}
            </button>
          );
        })}
      </div>

      {statusMessage && (
        <div className="flex items-center justify-between border-b border-border bg-surface-elevated px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="ml-2 text-[var(--text-primary)] hover:underline"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* ================= CAMADAS ================= */}
        {activeTab === 'layers' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                Camadas ({scene.nodes.length})
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={readOnly || selectedIds.length < 2}
                  onClick={() => commitScene(engine.groupNodes(scene, selectedIds))}
                  className="rounded border border-border px-2 py-0.5 text-[11px] disabled:opacity-40 hover:bg-surface-elevated"
                >
                  Agrupar
                </button>
                {primaryNode?.groupId && (
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() => {
                      if (primaryNode.groupId) {
                        commitScene(engine.ungroupNodes(scene, primaryNode.groupId));
                      }
                    }}
                    className="rounded border border-border px-2 py-0.5 text-[11px] disabled:opacity-40 hover:bg-surface-elevated"
                  >
                    Desagrupar
                  </button>
                )}
              </div>
            </div>

            {layersTopDown.length === 0 ? (
              <p className="rounded border border-dashed border-border p-3 text-center text-[var(--text-muted)]">
                Nenhuma camada ainda. Use a aba Inserir para adicionar elementos.
              </p>
            ) : (
              <ul className="space-y-1">
                {layersTopDown.map((node) => {
                  const isSel = selectedIds.includes(node.id);
                  const isRenaming = renamingNodeId === node.id;
                  const isDragTarget = dragOverLayerId === node.id && dragLayerId !== node.id;
                  return (
                    <li
                      key={node.id}
                      draggable={!readOnly && !isRenaming}
                      onDragStart={() => setDragLayerId(node.id)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverLayerId(node.id);
                      }}
                      onDragLeave={() => setDragOverLayerId(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleLayerDrop(node.id);
                      }}
                      onClick={(e) => {
                        if (e.shiftKey) {
                          onSelectionChange(
                            isSel
                              ? selectedIds.filter((id) => id !== node.id)
                              : [...selectedIds, node.id]
                          );
                        } else {
                          onSelectionChange([node.id]);
                        }
                      }}
                      onDoubleClick={() => {
                        if (readOnly) return;
                        setRenamingNodeId(node.id);
                        setRenameDraft(node.name);
                      }}
                      className={`flex items-center justify-between gap-2 rounded border px-2 py-1.5 cursor-pointer transition-colors ${
                        isSel
                          ? 'border-primary bg-primary/10'
                          : 'border-border bg-surface-elevated/50 hover:bg-surface-elevated'
                      } ${isDragTarget ? 'ring-2 ring-primary' : ''}`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span className="shrink-0 rounded bg-surface px-1 py-0.5 text-[9px] uppercase text-[var(--text-muted)] border border-border">
                          {node.kind}
                        </span>
                        {isRenaming ? (
                          <input
                            type="text"
                            autoFocus
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={() => commitRename(node.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(node.id);
                              if (e.key === 'Escape') setRenamingNodeId(null);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="w-full rounded border border-primary bg-surface px-1 py-0.5 text-xs outline-none"
                          />
                        ) : (
                          <span
                            className={`truncate ${!node.visible ? 'opacity-40 line-through' : ''}`}
                            title="Duplo clique para renomear"
                          >
                            {node.name}
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={readOnly}
                          title={node.visible ? 'Ocultar camada' : 'Mostrar camada'}
                          onClick={() =>
                            commitScene(engine.updateNode(scene, node.id, { visible: !node.visible }))
                          }
                          className="rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-surface hover:text-[var(--text-primary)]"
                        >
                          {node.visible ? 'Vis' : 'Ocu'}
                        </button>
                        <button
                          type="button"
                          disabled={readOnly}
                          title={node.locked ? 'Desbloquear camada' : 'Bloquear camada'}
                          onClick={() =>
                            commitScene(engine.updateNode(scene, node.id, { locked: !node.locked }))
                          }
                          className={`rounded px-1.5 py-0.5 text-[10px] hover:bg-surface ${
                            node.locked ? 'text-amber-500 font-semibold' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {node.locked ? 'Lock' : 'Liv'}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Grupos existentes */}
            {scene.groups.length > 0 && (
              <div className="space-y-1.5 border-t border-border pt-2">
                <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                  Grupos ({scene.groups.length})
                </span>
                {scene.groups.map((grp) => (
                  <div
                    key={grp.id}
                    className="flex items-center justify-between rounded border border-border bg-surface-elevated/40 px-2 py-1"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectionChange(grp.nodeIds)}
                      className="truncate text-left hover:underline"
                    >
                      {grp.name} ({grp.nodeIds.length})
                    </button>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => commitScene(engine.ungroupNodes(scene, grp.id))}
                      className="rounded border border-border px-1.5 py-0.5 text-[10px] hover:bg-surface"
                    >
                      Desfazer
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Máscara de recorte rápida quando imagem selecionada */}
            {primaryNode?.kind === 'image' && (
              <div className="space-y-2 border-t border-border pt-2">
                <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                  Máscara de Recorte (Imagem)
                </span>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() =>
                      commitScene(
                        engine.applyClippingMask(scene, primaryNode.id, {
                          kind: 'rect',
                          zoom: 1,
                          panX: 0,
                          panY: 0,
                        })
                      )
                    }
                    className="rounded border border-border px-2 py-1 text-[11px] hover:bg-surface-elevated"
                  >
                    Retângulo
                  </button>
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() =>
                      commitScene(
                        engine.applyClippingMask(scene, primaryNode.id, {
                          kind: 'ellipse',
                          zoom: 1,
                          panX: 0,
                          panY: 0,
                        })
                      )
                    }
                    className="rounded border border-border px-2 py-1 text-[11px] hover:bg-surface-elevated"
                  >
                    Elipse
                  </button>
                  <button
                    type="button"
                    disabled={readOnly || !primaryNode.clipMask}
                    onClick={() => commitScene(engine.applyClippingMask(scene, primaryNode.id, null))}
                    className="rounded border border-border px-2 py-1 text-[11px] disabled:opacity-40 hover:bg-surface-elevated"
                  >
                    Limpar
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= PROPRIEDADES ================= */}
        {activeTab === 'properties' && (
          <div className="space-y-4">
            {/* Alinhar e Distribuir */}
            <div className="space-y-1.5">
              <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                Alinhar e Distribuir
              </span>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ['left', 'Esq'],
                    ['center_h', 'Centro H'],
                    ['right', 'Dir'],
                    ['top', 'Topo'],
                    ['center_v', 'Centro V'],
                    ['bottom', 'Base'],
                  ] as Array<[VectorAlignDirection, string]>
                ).map(([dir, label]) => (
                  <button
                    key={dir}
                    type="button"
                    disabled={readOnly || selectedIds.length === 0}
                    onClick={() => handleAlign(dir)}
                    className="rounded border border-border bg-surface-elevated/60 px-2 py-1 text-[11px] disabled:opacity-40 hover:bg-surface-elevated"
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  disabled={readOnly || selectedIds.length < 3}
                  onClick={() => handleDistribute('horizontal')}
                  className="rounded border border-border bg-surface-elevated/60 px-2 py-1 text-[11px] disabled:opacity-40 hover:bg-surface-elevated"
                >
                  Distribuir H
                </button>
                <button
                  type="button"
                  disabled={readOnly || selectedIds.length < 3}
                  onClick={() => handleDistribute('vertical')}
                  className="rounded border border-border bg-surface-elevated/60 px-2 py-1 text-[11px] disabled:opacity-40 hover:bg-surface-elevated"
                >
                  Distribuir V
                </button>
              </div>
            </div>

            {/* Propriedades do Nó Selecionado */}
            {primaryNode ? (
              <div className="space-y-3 border-t border-border pt-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                    Nó: {primaryNode.name}
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)]">{primaryNode.kind}</span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[var(--text-muted)]">X</span>
                    <input
                      type="number"
                      disabled={readOnly}
                      value={Math.round(primaryNode.x)}
                      onChange={(e) => updatePrimaryNode({ x: Number(e.target.value) || 0 })}
                      className="w-full rounded border border-border bg-surface px-2 py-1"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[var(--text-muted)]">Y</span>
                    <input
                      type="number"
                      disabled={readOnly}
                      value={Math.round(primaryNode.y)}
                      onChange={(e) => updatePrimaryNode({ y: Number(e.target.value) || 0 })}
                      className="w-full rounded border border-border bg-surface px-2 py-1"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[var(--text-muted)]">Largura</span>
                    <input
                      type="number"
                      min={1}
                      disabled={readOnly}
                      value={Math.round(primaryNode.width)}
                      onChange={(e) => updatePrimaryNode({ width: Math.max(1, Number(e.target.value) || 1) })}
                      className="w-full rounded border border-border bg-surface px-2 py-1"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[var(--text-muted)]">Altura</span>
                    <input
                      type="number"
                      min={1}
                      disabled={readOnly}
                      value={Math.round(primaryNode.height)}
                      onChange={(e) => updatePrimaryNode({ height: Math.max(1, Number(e.target.value) || 1) })}
                      className="w-full rounded border border-border bg-surface px-2 py-1"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[var(--text-muted)]">Rotação (°)</span>
                    <input
                      type="number"
                      disabled={readOnly}
                      value={Math.round(primaryNode.rotation)}
                      onChange={(e) => updatePrimaryNode({ rotation: Number(e.target.value) || 0 })}
                      className="w-full rounded border border-border bg-surface px-2 py-1"
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span className="text-[10px] text-[var(--text-muted)]">Opacidade</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      disabled={readOnly}
                      value={primaryNode.opacity}
                      onChange={(e) => updatePrimaryNode({ opacity: Number(e.target.value) }, false)}
                      onMouseUp={() => commitScene(scene)}
                      className="w-full"
                    />
                  </label>
                </div>

                {/* Fill e Stroke */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <span className="text-[10px] text-[var(--text-muted)]">Preenchimento</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        disabled={readOnly}
                        value={primaryNode.fill && primaryNode.fill !== 'transparent' ? primaryNode.fill : (brandColors?.primary ?? '#2563eb')}
                        onChange={(e) => updatePrimaryNode({ fill: e.target.value })}
                        className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5"
                      />
                      <button
                        type="button"
                        disabled={readOnly}
                        onClick={() => updatePrimaryNode({ fill: 'transparent' })}
                        className="rounded border border-border px-1.5 py-1 text-[10px] hover:bg-surface-elevated"
                      >
                        Nenhum
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10px] text-[var(--text-muted)]">Borda (Stroke)</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        disabled={readOnly}
                        value={primaryNode.stroke && primaryNode.stroke !== 'transparent' ? primaryNode.stroke : (brandColors?.text ?? '#0f172a')}
                        onChange={(e) => updatePrimaryNode({ stroke: e.target.value })}
                        className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5"
                      />
                      <input
                        type="number"
                        min={0}
                        max={40}
                        disabled={readOnly}
                        value={primaryNode.strokeWidth ?? 0}
                        onChange={(e) => updatePrimaryNode({ strokeWidth: Math.max(0, Number(e.target.value) || 0) })}
                        className="w-12 rounded border border-border bg-surface px-1.5 py-1"
                        title="Espessura"
                      />
                    </div>
                  </div>
                </div>

                {/* Específicos por tipo */}
                {primaryNode.kind === 'rect' && (
                  <label className="block space-y-0.5">
                    <span className="text-[10px] text-[var(--text-muted)]">Raio da Borda (px)</span>
                    <input
                      type="number"
                      min={0}
                      disabled={readOnly}
                      value={primaryNode.cornerRadius ?? 0}
                      onChange={(e) => updatePrimaryNode({ cornerRadius: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full rounded border border-border bg-surface px-2 py-1"
                    />
                  </label>
                )}

                {primaryNode.kind === 'polygon' && (
                  <label className="block space-y-0.5">
                    <span className="text-[10px] text-[var(--text-muted)]">Lados</span>
                    <input
                      type="number"
                      min={3}
                      max={24}
                      disabled={readOnly}
                      value={primaryNode.sides ?? 6}
                      onChange={(e) =>
                        updatePrimaryNode({ sides: Math.min(24, Math.max(3, Number(e.target.value) || 3)) })
                      }
                      className="w-full rounded border border-border bg-surface px-2 py-1"
                    />
                  </label>
                )}

                {primaryNode.kind === 'star' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-[var(--text-muted)]">Pontas</span>
                      <input
                        type="number"
                        min={3}
                        max={24}
                        disabled={readOnly}
                        value={primaryNode.points ?? 5}
                        onChange={(e) =>
                          updatePrimaryNode({ points: Math.min(24, Math.max(3, Number(e.target.value) || 5)) })
                        }
                        className="w-full rounded border border-border bg-surface px-2 py-1"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-[var(--text-muted)]">Raio Interno</span>
                      <input
                        type="number"
                        min={0.1}
                        max={0.95}
                        step={0.05}
                        disabled={readOnly}
                        value={primaryNode.innerRadiusRatio ?? 0.45}
                        onChange={(e) =>
                          updatePrimaryNode({
                            innerRadiusRatio: Math.min(0.95, Math.max(0.1, Number(e.target.value) || 0.45)),
                          })
                        }
                        className="w-full rounded border border-border bg-surface px-2 py-1"
                      />
                    </label>
                  </div>
                )}

                {primaryNode.kind === 'text' && (
                  <div className="space-y-2">
                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-[var(--text-muted)]">Texto</span>
                      <textarea
                        rows={3}
                        disabled={readOnly}
                        value={primaryNode.text ?? ''}
                        onChange={(e) => updatePrimaryNode({ text: e.target.value })}
                        className="w-full rounded border border-border bg-surface px-2 py-1"
                      />
                    </label>
                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-[var(--text-muted)]">Fonte</span>
                      <select
                        disabled={readOnly}
                        value={primaryNode.fontFamily ?? FONT_FAMILIES[0]}
                        onChange={(e) => updatePrimaryNode({ fontFamily: e.target.value })}
                        className="w-full rounded border border-border bg-surface px-2 py-1"
                      >
                        {FONT_FAMILIES.map((f) => (
                          <option key={f} value={f}>
                            {f.split(',')[0]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-[var(--text-muted)]">Tamanho</span>
                        <input
                          type="number"
                          min={6}
                          max={240}
                          disabled={readOnly}
                          value={primaryNode.fontSize ?? 28}
                          onChange={(e) =>
                            updatePrimaryNode({ fontSize: Math.max(6, Number(e.target.value) || 16) })
                          }
                          className="w-full rounded border border-border bg-surface px-2 py-1"
                        />
                      </label>
                      <label className="space-y-0.5">
                        <span className="text-[10px] text-[var(--text-muted)]">Alinhamento</span>
                        <select
                          disabled={readOnly}
                          value={primaryNode.textAlign ?? 'left'}
                          onChange={(e) =>
                            updatePrimaryNode({ textAlign: e.target.value as 'left' | 'center' | 'right' })
                          }
                          className="w-full rounded border border-border bg-surface px-2 py-1"
                        >
                          <option value="left">Esquerda</option>
                          <option value="center">Centro</option>
                          <option value="right">Direita</option>
                        </select>
                      </label>
                    </div>
                  </div>
                )}

                {primaryNode.kind === 'math' && (
                  <div className="space-y-2">
                    <span className="text-[10px] text-[var(--text-muted)]">Fórmula LaTeX</span>
                    <div className="rounded border border-border bg-surface-elevated p-2 font-mono text-[11px]">
                      {primaryNode.latex ?? ''}
                    </div>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => {
                        setFormulaInitialTex(primaryNode.latex ?? 'E = mc^2');
                        setFormulaModalOpen(true);
                      }}
                      className="w-full rounded bg-primary px-2 py-1.5 font-medium text-primary-foreground"
                    >
                      Editar Fórmula (KaTeX)
                    </button>
                  </div>
                )}

                {primaryNode.kind === 'qrcode' && (
                  <div className="space-y-2">
                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-[var(--text-muted)]">Conteúdo / URL</span>
                      <input
                        type="text"
                        disabled={readOnly}
                        value={primaryNode.qrValue ?? ''}
                        onChange={(e) =>
                          void handleQrNodeRegenerate(
                            primaryNode,
                            e.target.value,
                            primaryNode.qrEcc ?? 'M',
                            primaryNode.qrBgColor ?? 'transparent'
                          )
                        }
                        className="w-full rounded border border-border bg-surface px-2 py-1"
                      />
                    </label>
                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-[var(--text-muted)]">Correção de Erro</span>
                      <select
                        disabled={readOnly}
                        value={primaryNode.qrEcc ?? 'M'}
                        onChange={(e) =>
                          void handleQrNodeRegenerate(
                            primaryNode,
                            primaryNode.qrValue ?? 'https://aurtistic.com',
                            e.target.value as 'L' | 'M' | 'Q' | 'H',
                            primaryNode.qrBgColor ?? 'transparent'
                          )
                        }
                        className="w-full rounded border border-border bg-surface px-2 py-1"
                      >
                        <option value="L">L (7%)</option>
                        <option value="M">M (15%)</option>
                        <option value="Q">Q (25%)</option>
                        <option value="H">H (30%)</option>
                      </select>
                    </label>
                  </div>
                )}
              </div>
            ) : (
              <div className="border-t border-border pt-3 text-[var(--text-muted)]">
                {selectedNodes.length > 1
                  ? `${selectedNodes.length} nós selecionados. Use Alinhar/Distribuir acima.`
                  : 'Selecione um elemento na prancheta para editar suas propriedades.'}
              </div>
            )}

            {/* Fundo Editável da Página */}
            <div className="space-y-2 border-t border-border pt-3">
              <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                Fundo da Página
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  disabled={readOnly}
                  value={scene.background.kind}
                  onChange={(e) => {
                    const kind = e.target.value as VectorBackgroundSpec['kind'];
                    handleBackgroundChange({
                      kind,
                      gradient:
                        kind === 'gradient' && !scene.background.gradient
                          ? {
                              kind: 'linear',
                              angleDeg: 135,
                              stops: [
                                { offset: 0, color: scene.background.color },
                                { offset: 1, color: scene.background.secondaryColor ?? brandColors?.primary ?? '#e2e8f0' },
                              ],
                            }
                          : scene.background.gradient,
                    });
                  }}
                  className="rounded border border-border bg-surface px-2 py-1"
                >
                  <option value="solid">Sólido</option>
                  <option value="gradient">Gradiente</option>
                  <option value="pattern">Padrão</option>
                  <option value="paper">Papel</option>
                </select>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    disabled={readOnly}
                    value={scene.background.color || '#ffffff'}
                    onChange={(e) => handleBackgroundChange({ color: e.target.value })}
                    className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5"
                    title="Cor principal do fundo"
                  />
                  {(scene.background.kind === 'gradient' || scene.background.kind === 'pattern') && (
                    <input
                      type="color"
                      disabled={readOnly}
                      value={scene.background.secondaryColor ?? '#cbd5e1'}
                      onChange={(e) => {
                        const sec = e.target.value;
                        handleBackgroundChange({
                          secondaryColor: sec,
                          gradient: scene.background.gradient
                            ? {
                                ...scene.background.gradient,
                                stops: [
                                  scene.background.gradient.stops[0] ?? { offset: 0, color: scene.background.color },
                                  { offset: 1, color: sec },
                                ],
                              }
                            : undefined,
                        });
                      }}
                      className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5"
                      title="Cor secundária"
                    />
                  )}
                </div>
              </div>
              {scene.background.kind === 'pattern' && (
                <select
                  disabled={readOnly}
                  value={scene.background.patternType ?? 'grid'}
                  onChange={(e) =>
                    handleBackgroundChange({
                      patternType: e.target.value as 'grid' | 'dots' | 'lines',
                    })
                  }
                  className="w-full rounded border border-border bg-surface px-2 py-1"
                >
                  <option value="grid">Grade</option>
                  <option value="dots">Pontos</option>
                  <option value="lines">Linhas</option>
                </select>
              )}
            </div>
          </div>
        )}

        {/* ================= INSERIR ================= */}
        {activeTab === 'insert' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                Formas e Texto
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['rect', 'Retângulo'],
                    ['ellipse', 'Elipse'],
                    ['line', 'Linha'],
                    ['arrow', 'Seta'],
                    ['polygon', 'Polígono'],
                    ['star', 'Estrela'],
                    ['text', 'Texto'],
                  ] as const
                ).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    disabled={readOnly}
                    onClick={() => handleInsertShape(kind)}
                    className="rounded border border-border bg-surface-elevated/60 px-2 py-1.5 text-left hover:bg-surface-elevated disabled:opacity-40"
                  >
                    + {label}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => {
                    setFormulaInitialTex('\\sum_{i=1}^n x_i');
                    setFormulaModalOpen(true);
                  }}
                  className="rounded border border-border bg-surface-elevated/60 px-2 py-1.5 text-left hover:bg-surface-elevated disabled:opacity-40"
                >
                  + Fórmula (LaTeX)
                </button>
              </div>
            </div>

            {/* QR Code Vetorial */}
            <div className="space-y-1.5 border-t border-border pt-3">
              <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                QR Code Vetorial
              </span>
              <input
                type="text"
                disabled={readOnly}
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
                placeholder="https://..."
                className="w-full rounded border border-border bg-surface px-2 py-1"
              />
              <div className="flex items-center gap-1.5">
                <select
                  disabled={readOnly}
                  value={qrEcc}
                  onChange={(e) => setQrEcc(e.target.value as 'L' | 'M' | 'Q' | 'H')}
                  className="rounded border border-border bg-surface px-2 py-1"
                >
                  <option value="L">ECC L</option>
                  <option value="M">ECC M</option>
                  <option value="Q">ECC Q</option>
                  <option value="H">ECC H</option>
                </select>
                <button
                  type="button"
                  disabled={readOnly || qrBusy}
                  onClick={() => void handleInsertQr()}
                  className="flex-1 rounded bg-primary px-2 py-1 font-medium text-primary-foreground disabled:opacity-40"
                >
                  {qrBusy ? 'Gerando...' : 'Inserir QR Code'}
                </button>
              </div>
            </div>

            {/* Gráfico Vetorial */}
            <div className="space-y-1.5 border-t border-border pt-3">
              <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                Gráfico / Diagrama Vetorial
              </span>
              <input
                type="text"
                disabled={readOnly}
                value={chartTitle}
                onChange={(e) => setChartTitle(e.target.value)}
                placeholder="Título do gráfico"
                className="w-full rounded border border-border bg-surface px-2 py-1"
              />
              <div className="flex items-center gap-1.5">
                <select
                  disabled={readOnly}
                  value={chartKind}
                  onChange={(e) => setChartKind(e.target.value as VectorChartSpec['chartKind'])}
                  className="rounded border border-border bg-surface px-2 py-1"
                >
                  <option value="bar_v">Barras Verticais</option>
                  <option value="bar_h">Barras Horizontais</option>
                  <option value="line">Linha</option>
                  <option value="diagram">Diagrama</option>
                </select>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={handleInsertChart}
                  className="flex-1 rounded border border-border bg-surface-elevated px-2 py-1 font-medium hover:bg-surface disabled:opacity-40"
                >
                  Inserir Gráfico
                </button>
              </div>
            </div>

            {/* Importar SVG */}
            <div className="space-y-1.5 border-t border-border pt-3">
              <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                Importar SVG Sanitizado
              </span>
              <input
                ref={svgFileInputRef}
                type="file"
                accept=".svg,image/svg+xml"
                onChange={(e) => void handleImportSvgFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={readOnly}
                onClick={() => svgFileInputRef.current?.click()}
                className="w-full rounded border border-dashed border-border px-2 py-2 text-center hover:bg-surface-elevated disabled:opacity-40"
              >
                Selecionar arquivo .svg
              </button>
            </div>
          </div>
        )}

        {/* ================= ATIVOS ================= */}
        {activeTab === 'assets' && (
          <div className="space-y-4">
            {/* Logos / Marca da Org */}
            <div className="space-y-1.5">
              <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                Identidade da Organização
              </span>
              {orgLogoUrl ? (
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => {
                    const node = engine.createNode('image', {
                      name: 'Logo da Organização',
                      x: 40,
                      y: 40,
                      width: 180,
                      height: 80,
                      imageSrc: orgLogoUrl,
                      naturalWidth: 1200,
                      naturalHeight: 600,
                    });
                    handleAddNode(node);
                  }}
                  className="flex w-full items-center gap-2 rounded border border-border bg-surface-elevated p-2 hover:border-primary"
                >
                  <img src={orgLogoUrl} alt="Logo" className="h-8 w-8 object-contain" />
                  <span>Inserir Logo da Org</span>
                </button>
              ) : (
                <p className="text-[11px] text-[var(--text-muted)]">
                  Cores da marca aplicadas automaticamente nos novos elementos.
                </p>
              )}
            </div>

            {/* Ícones Vetoriais */}
            <div className="space-y-1.5 border-t border-border pt-3">
              <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                Ícones Vetoriais
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {BUILTIN_ICONS.map((ic) => (
                  <button
                    key={ic.id}
                    type="button"
                    disabled={readOnly}
                    onClick={() => handleInsertBuiltinIcon(ic)}
                    className="flex flex-col items-center gap-1 rounded border border-border bg-surface-elevated/50 p-2 hover:bg-surface-elevated disabled:opacity-40"
                  >
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2}>
                      <path d={ic.d} />
                    </svg>
                    <span className="truncate text-[10px]">{ic.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Mídia do Cofre */}
            <div className="space-y-2 border-t border-border pt-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold uppercase tracking-wide text-[10px] text-[var(--text-muted)]">
                  Mídia do Cofre
                </span>
                <button
                  type="button"
                  onClick={() => void loadVaultAssets()}
                  disabled={vaultLoading}
                  className="text-[11px] text-primary hover:underline"
                >
                  {vaultLoading ? 'Carregando...' : 'Atualizar'}
                </button>
              </div>
              {vaultError && <p className="text-[11px] text-amber-500">{vaultError}</p>}
              {!adapter?.vault?.getGalleryMedia ? (
                <p className="text-[11px] text-[var(--text-muted)]">
                  Adaptador do Cofre indisponível neste contexto.
                </p>
              ) : vaultItems.length === 0 && !vaultLoading ? (
                <p className="text-[11px] text-[var(--text-muted)]">
                  Nenhuma mídia encontrada no Cofre.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-1.5">
                  {vaultItems.slice(0, 12).map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col gap-1 rounded border border-border bg-surface-elevated/40 p-1.5"
                    >
                      <div className="h-16 w-full overflow-hidden rounded bg-surface">
                        <img
                          src={item.thumbUrl || item.streamUrl}
                          alt={item.label || item.fileName}
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <span className="truncate text-[10px]">{item.label || item.fileName}</span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => handleInsertVaultMedia(item, false)}
                          className="flex-1 rounded border border-border px-1 py-0.5 text-[10px] hover:bg-surface"
                        >
                          Inserir
                        </button>
                        {primaryNode?.kind === 'image' && (
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => handleInsertVaultMedia(item, true)}
                            className="rounded bg-primary px-1.5 py-0.5 text-[10px] text-primary-foreground"
                            title="Trocar imagem selecionada pela original do Cofre"
                          >
                            Trocar
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================= PREFLIGHT / DPI ================= */}
        {activeTab === 'preflight' && (
          <div className="space-y-3">
            <div className="rounded border border-border bg-surface-elevated p-2.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Status de Preflight</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                    computedPreflight.ok && !computedPreflight.hasWarnings
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : computedPreflight.ok
                        ? 'bg-amber-500/15 text-amber-500'
                        : 'bg-red-500/15 text-red-500'
                  }`}
                >
                  {computedPreflight.ok
                    ? computedPreflight.hasWarnings
                      ? 'Atenção'
                      : 'Aprovado'
                    : 'Pendências'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Sangria: {computedPreflight.bleedActive ? `${scene.bleedMm} mm ativa` : 'desativada'} ·{' '}
                Imagens &lt; 150 DPI: {computedPreflight.lowDpiCount}
              </p>
            </div>

            {computedPreflight.lowDpiCount > 0 && (
              <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px]">
                <p className="font-medium text-amber-500">
                  Alerta não-bloqueante: {computedPreflight.lowDpiCount} imagem(ns) abaixo de 150 DPI.
                </p>
                <p className="mt-1 text-[var(--text-muted)]">
                  Você pode elevar para 300 DPI na exportação ou trocar pela original na aba Ativos.
                </p>
              </div>
            )}

            <ul className="space-y-1.5">
              {computedPreflight.checks.map((chk) => (
                <li
                  key={chk.id}
                  className="rounded border border-border bg-surface-elevated/40 p-2 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{chk.label}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${
                        chk.status === 'pass'
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : chk.status === 'warn'
                            ? 'bg-amber-500/15 text-amber-500'
                            : 'bg-red-500/15 text-red-500'
                      }`}
                    >
                      {chk.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">{chk.detail}</p>
                  {chk.nodeId && (
                    <button
                      type="button"
                      onClick={() => onSelectionChange([chk.nodeId!])}
                      className="text-[10px] text-primary hover:underline"
                    >
                      Selecionar elemento
                    </button>
                  )}
                </li>
              ))}
            </ul>

            {onOpenExportModal && (
              <button
                type="button"
                onClick={onOpenExportModal}
                className="w-full rounded bg-primary px-3 py-2 font-medium text-primary-foreground"
              >
                Exportar com Preflight
              </button>
            )}
          </div>
        )}
      </div>

      {/* Modal compartilhado de Fórmula LaTeX */}
      <StudioLatexFormulaBox
        open={formulaModalOpen}
        initialTex={formulaInitialTex}
        projectId={projectId}
        allowDisplayToggle={false}
        onInsert={(tex) => handleInsertFormula(tex)}
        onClose={() => {
          setFormulaModalOpen(false);
          onCloseMathEditor?.();
        }}
      />
    </aside>
  );
}
