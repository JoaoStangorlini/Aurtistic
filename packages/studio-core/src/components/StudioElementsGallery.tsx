// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useMemo, useState } from 'react';
import { useStudio } from './StudioContext';
import { useOrganizationBrand } from './OrganizationBrandProvider';
import { getOrgQuickSwatches } from '../lib/org-brand-tokens';
import type { StudioShapeLayer, StudioShapeType, StudioTextLayer } from './types';
import { StudioProColorPicker } from './StudioProColorPicker';
import { StudioVaultBrowserModal, type VaultBrowserSelectedItem } from './StudioVaultBrowserModal';
import { StudioLiveSlider } from './StudioLiveSlider';
import { StudioHelpTooltip } from './StudioHelpTooltip';

type ElementsSubTab = 'shapes' | 'stickers' | 'badges' | 'qr';

const ELEMENTS_SUBTABS: { id: ElementsSubTab; label: string; icon: string; helpKey: string }[] = [
  { id: 'shapes', label: 'Formas', icon: 'category', helpKey: 'elements.shapes' },
  { id: 'stickers', label: 'Símbolos', icon: 'science', helpKey: 'elements.stickers' },
  { id: 'badges', label: 'Tags', icon: 'sell', helpKey: 'elements.badges' },
  { id: 'qr', label: 'Frame & Borda', icon: 'filter_frames', helpKey: 'elements.qr' },
];

const QUICK_TAGS = ['AO VIVO', 'NOVO EVENTO', 'INSCRIÇÕES ABERTAS', 'ENTRADA GRATUITA', 'IFUSP', 'CIÊNCIA NA PRÁTICA'];

const SCIENTIFIC_SYMBOLS = ['∑', '∫', '∇', '⊕', 'ħ', 'λ', 'π', 'Δ', 'α', 'β', 'γ', 'Ω', 'μ', 'σ', '≈', '≠', '±', '∞'];

export function StudioElementsGallery() {
  const {
    addLayer,
    selectedLayer,
    updateLayer,
    orgSlug,
    organizationId,
    scope,
    commitHistorySnapshot,
    slides,
    beginGestureSnapshot,
    commitGestureSnapshot,
    fitTextIntoShape,
    setEditingTextLayerId,
  } = useStudio();
  const isPersonal = scope === 'personal' || !organizationId;
  const { tokens } = useOrganizationBrand();
  const [styleMode, setStyleMode] = useState<'idv' | 'neutral'>('idv');
  const [subTab, setSubTab] = useState<ElementsSubTab>('shapes');
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [showBorderPicker, setShowBorderPicker] = useState(false);

  const selectedShape = selectedLayer?.type === 'shape' ? (selectedLayer as StudioShapeLayer) : null;

  const activeColor = styleMode === 'idv' ? tokens.primaryColor : '#ffffff';
  const activeSecondary = styleMode === 'idv' ? tokens.secondaryColor : '#FFCC00';
  const quickSwatches = useMemo(() => getOrgQuickSwatches(tokens), [tokens]);
  const [boardVariant, setBoardVariant] = useState<'blackboard' | 'whiteboard'>('whiteboard');

  const whiteboardIdvBorders = useMemo(() => {
    const idvColors = quickSwatches
      .map((s) => s.hex)
      .filter((hex) => hex !== '#FFFFFF' && hex !== '#000000');
    return idvColors.slice(0, 3);
  }, [quickSwatches]);

  const handleAddBoard = (border: string | string[], label: string, variant: 'blackboard' | 'whiteboard' = boardVariant) => {
    const isGrad = Array.isArray(border);
    const layer: StudioShapeLayer = {
      id: `shape-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      type: 'shape',
      name: label,
      shapeType: 'board',
      boardVariant: variant,
      fillColor: variant === 'blackboard' ? '#11181C' : '#FAFAFA',
      strokeColor: isGrad ? border[0] : border,
      strokeWidth: 4,
      borderRadius: 24,
      ...(isGrad ? { borderGradient: border } : {}),
      shadowBlur: 24,
      shadowColor: 'rgba(0, 0, 0, 0.35)',
      visible: true,
      locked: false,
      opacity: 1,
      x: 0.14,
      y: 0.33,
      width: 0.72,
      height: 0.34,
      rotation: 0,
    };
    addLayer(layer);
  };

  const handleAddShape = (
    shapeType: StudioShapeType,
    name: string,
    opts?: { width?: number; height?: number; fillColor?: string; strokeColor?: string; strokeWidth?: number; opacity?: number; borderRadius?: number }
  ) => {
    const isLineOrArrow = shapeType.includes('arrow') || shapeType === 'line' || shapeType === 'divider' || shapeType === 'science-wave';
    const isAtom = shapeType === 'science-atom';
    const isWide = shapeType === 'ig-bar' || shapeType === 'carousel-swipe' || shapeType === 'highlighter-stroke' || shapeType === 'pill';
    const layer: StudioShapeLayer = {
      id: `shape-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      type: 'shape',
      name,
      shapeType,
      fillColor: opts?.fillColor ?? (isAtom ? 'transparent' : activeColor),
      strokeColor: opts?.strokeColor ?? activeSecondary,
      strokeWidth: opts?.strokeWidth ?? (isLineOrArrow || isAtom ? 5 : 0),
      borderRadius: opts?.borderRadius,
      visible: true,
      locked: false,
      opacity: opts?.opacity ?? 1,
      x: isWide ? 0.25 : 0.35,
      y: 0.35,
      width: opts?.width ?? (isLineOrArrow || isWide ? 0.42 : 0.26),
      height: opts?.height ?? (isLineOrArrow ? 0.08 : isWide ? 0.1 : 0.26),
      rotation: 0,
    };
    addLayer(layer);
  };

  const handleAddSymbol = (sym: string) => {
    const layer: StudioTextLayer = {
      id: `sym-${Date.now()}`,
      type: 'text',
      name: `Símbolo ${sym}`,
      text: sym,
      fontFamily: 'serif',
      fontSize: 72,
      color: activeColor,
      align: 'center',
      bold: true,
      italic: true,
      lineHeight: 1,
      letterSpacing: 0,
      visible: true,
      locked: false,
      opacity: 1,
      x: 0.4,
      y: 0.4,
      width: 0.2,
      height: 0.2,
      rotation: 0,
    };
    addLayer(layer);
  };

  return (
    <div className="space-y-4 p-3.5 rounded-2xl bg-surface border border-border-subtle text-xs text-fg">
      {/* Seletor de Modo */}
      <div className="flex items-center justify-between border-b border-border-subtle pb-2">
        <span className="font-bold text-fg uppercase tracking-wider text-[11px] flex items-center gap-1.5">
          <span className="material-symbols-outlined text-[16px] text-amber-500">category</span>
          <span>Galeria de Elementos</span>
        </span>
        <div className="flex items-center gap-1 bg-surface-hover p-0.5 rounded-lg border border-border-subtle text-[10px] font-bold">
          <button
            type="button"
            onClick={() => setStyleMode('idv')}
            className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
              styleMode === 'idv' ? 'bg-[#FFCC00] text-black shadow-xs' : 'text-fg-muted hover:text-fg'
            }`}
          >
            Na IDV
          </button>
          <button
            type="button"
            onClick={() => setStyleMode('neutral')}
            className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
              styleMode === 'neutral' ? 'bg-[#FFCC00] text-black shadow-xs' : 'text-fg-muted hover:text-fg'
            }`}
          >
            Neutro
          </button>
        </div>
      </div>

      {/* 4 Subperfis Enxutos (sticky no topo ao rolar) */}
      <div className="sticky top-0 z-10 bg-surface/95 backdrop-blur-md pt-0.5 pb-1 -mx-1 px-1 flex items-center gap-1 overflow-x-auto no-scrollbar">
        {ELEMENTS_SUBTABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer shrink-0 ${
              subTab === t.id
                ? 'bg-[#FFCC00] text-black shadow-xs'
                : 'bg-surface-hover/60 text-fg-secondary hover:text-fg border border-border-subtle'
            }`}
          >
            <span className="material-symbols-outlined text-[14px]">{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* Formas, Cards Lousa Branca, Setas, Instagram & Carrossel */}
      {subTab === 'shapes' && (
      <div className="space-y-3.5">
        {/* Elemento Quadro (Lousa Escura & Whiteboard) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider">
              Quadro (Lousa &amp; Branco)
            </label>
            <div className="flex items-center gap-0.5 rounded-lg border border-border-subtle bg-surface p-0.5 text-[9px] font-bold">
              <button
                type="button"
                onClick={() => setBoardVariant('whiteboard')}
                className={`px-1.5 py-0.5 rounded cursor-pointer ${
                  boardVariant === 'whiteboard' ? 'bg-[#FFCC00] text-black' : 'text-fg-muted'
                }`}
              >
                Branco
              </button>
              <button
                type="button"
                onClick={() => setBoardVariant('blackboard')}
                className={`px-1.5 py-0.5 rounded cursor-pointer ${
                  boardVariant === 'blackboard' ? 'bg-[#FFCC00] text-black' : 'text-fg-muted'
                }`}
              >
                Ardósia
              </button>
            </div>
          </div>
          <div className="grid grid-cols-4 gap-2 text-[10px] font-bold text-center">
            {whiteboardIdvBorders.map((hex, i) => (
              <button
                key={hex}
                type="button"
                onClick={() => handleAddBoard(hex, `Quadro ${boardVariant === 'blackboard' ? 'Ardósia' : 'Branco'} IDV ${i + 1}`, boardVariant)}
                title={`Quadro ${boardVariant === 'blackboard' ? 'Ardósia' : 'Branco'} • Borda ${hex}`}
                className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <svg className="w-7 h-7" viewBox="0 0 28 28">
                  <rect
                    x="3"
                    y="5"
                    width="22"
                    height="18"
                    rx="4"
                    fill={boardVariant === 'blackboard' ? '#11181C' : '#FAFAFA'}
                    stroke={hex}
                    strokeWidth="2.5"
                  />
                  <line x1="7" y1="11" x2="18" y2="11" stroke={boardVariant === 'blackboard' ? '#E2E8F0' : '#334155'} strokeWidth="1.6" strokeLinecap="round" />
                  <line x1="7" y1="15.5" x2="21" y2="15.5" stroke={boardVariant === 'blackboard' ? '#94A3B8' : '#94A3B8'} strokeWidth="1.4" strokeLinecap="round" />
                </svg>
                <span className="truncate">IDV {i + 1}</span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => handleAddBoard(['#FF1E56', '#00D4FF', '#00FF66'], `Quadro ${boardVariant === 'blackboard' ? 'Ardósia' : 'Branco'} Degradê`, boardVariant)}
              title="Quadro • Degradê Vermelho → Azul → Verde"
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-7 h-7" viewBox="0 0 28 28">
                <defs>
                  <linearGradient id="lousa-show-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#FF1E56" />
                    <stop offset="50%" stopColor="#00D4FF" />
                    <stop offset="100%" stopColor="#00FF66" />
                  </linearGradient>
                </defs>
                <rect
                  x="3"
                  y="5"
                  width="22"
                  height="18"
                  rx="4"
                  fill={boardVariant === 'blackboard' ? '#11181C' : '#FAFAFA'}
                  stroke="url(#lousa-show-grad)"
                  strokeWidth="2.6"
                />
                <line x1="7" y1="11" x2="18" y2="11" stroke={boardVariant === 'blackboard' ? '#E2E8F0' : '#0F172A'} strokeWidth="1.6" strokeLinecap="round" />
                <line x1="7" y1="15.5" x2="21" y2="15.5" stroke="#64748B" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
              <span className="truncate">Degradê</span>
            </button>
          </div>
        </div>

        {/* Formas Geométricas & Destaques */}
        <div>
          <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider flex items-center gap-1.5 mb-1.5">
            <span>Formas & Destaques</span>
            <StudioHelpTooltip helpKey="elements.shapes" />
          </label>
          <div className="grid grid-cols-4 gap-2 text-[10px] font-bold text-center">
            <button
              type="button"
              onClick={() => handleAddShape('rectangle', 'Retângulo')}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-amber-500" viewBox="0 0 24 24">
                <rect x="3" y="5" width="18" height="14" rx="2" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="2" />
              </svg>
              <span className="truncate">Retângulo</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('pill', 'Pílula')}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-sky-400" viewBox="0 0 24 24">
                <rect x="2" y="7" width="20" height="10" rx="5" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="2" />
              </svg>
              <span className="truncate">Pílula</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('circle', 'Círculo')}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-blue-500" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="2" />
              </svg>
              <span className="truncate">Círculo</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('ring', 'Anel', { strokeWidth: 8 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-cyan-400" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="3" />
              </svg>
              <span className="truncate">Anel</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('triangle', 'Triângulo')}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-emerald-500" viewBox="0 0 24 24">
                <polygon points="12,3 22,21 2,21" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="2" />
              </svg>
              <span className="truncate">Triângulo</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('hexagon', 'Hexágono')}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-purple-500" viewBox="0 0 24 24">
                <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="2" />
              </svg>
              <span className="truncate">Hexágono</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('speech-bubble', 'Balão de Fala', { borderRadius: 18 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-indigo-400" viewBox="0 0 24 24">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              </svg>
              <span className="truncate">Balão</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('highlighter-stroke', 'Marca-Texto', { fillColor: '#FFE600', opacity: 0.72, height: 0.06 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-yellow-400" viewBox="0 0 24 24">
                <rect x="2" y="8" width="20" height="8" rx="3" transform="rotate(-4 12 12)" fill="currentColor" fillOpacity="0.7" />
              </svg>
              <span className="truncate">Marca-Texto</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('badge-sparkle', 'Brilho', { width: 0.14, height: 0.14, fillColor: '#FFE600' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-amber-400" viewBox="0 0 24 24">
                <path d="M12 2 Q13.2 10.8 22 12 Q13.2 13.2 12 22 Q10.8 13.2 2 12 Q10.8 10.8 12 2 Z" fill="currentColor" />
              </svg>
              <span className="truncate">Brilho</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('badge-check', 'Check', { width: 0.14, height: 0.14, fillColor: '#10B981', strokeColor: '#FFFFFF' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-emerald-500" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="2" />
                <polyline points="8,12 11,15 16,9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="truncate">Check</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('badge-alert', 'Alerta', { width: 0.15, height: 0.14, fillColor: '#F59E0B', strokeColor: '#040714' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-amber-500" viewBox="0 0 24 24">
                <polygon points="12,3 22,20 2,20" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                <line x1="12" y1="9" x2="12" y2="14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                <circle cx="12" cy="17" r="1" fill="currentColor" />
              </svg>
              <span className="truncate">Alerta</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('divider', 'Divisor', { height: 0.05 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-slate-400" viewBox="0 0 24 24">
                <line x1="2" y1="12" x2="9" y2="12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                <polygon points="12,9 15,12 12,15 9,12" fill="currentColor" />
                <line x1="15" y1="12" x2="22" y2="12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <span className="truncate">Divisor</span>
            </button>
          </div>
        </div>

        {/* Setas Vetoriais Limpas */}
        <div>
          <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider block mb-1.5">
            Setas & Linhas
          </label>
          <div className="grid grid-cols-4 gap-2 text-[10px] font-bold text-center">
            <button
              type="button"
              onClick={() => handleAddShape('arrow-thin', 'Seta Fina', { strokeWidth: 4 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-amber-500" viewBox="0 0 24 24">
                <line x1="3" y1="12" x2="18" y2="12" stroke="currentColor" strokeWidth="1.8" />
                <polygon points="21,12 15,8 16.5,12 15,16" fill="currentColor" />
              </svg>
              <span className="truncate">Fina</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('arrow-thick', 'Seta Grossa', { strokeWidth: 10 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-amber-500" viewBox="0 0 24 24">
                <line x1="3" y1="12" x2="16" y2="12" stroke="currentColor" strokeWidth="3.8" />
                <polygon points="21,12 13,6.5 15,12 13,17.5" fill="currentColor" />
              </svg>
              <span className="truncate">Grossa</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('arrow-round', 'Seta Redonda', { strokeWidth: 6 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-amber-500" viewBox="0 0 24 24">
                <line x1="4" y1="12" x2="17" y2="12" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
                <polygon points="21,12 14,7.5 15.8,12 14,16.5" fill="currentColor" />
              </svg>
              <span className="truncate">Redonda</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('arrow-curved', 'Seta Curva', { strokeWidth: 5, height: 0.16 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-cyan-500" viewBox="0 0 24 24">
                <path d="M4,19 Q10,5 18,9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                <polygon points="21,10.5 14.5,6.5 16,10 14,13" fill="currentColor" />
              </svg>
              <span className="truncate">Curva</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('arrow-double', 'Seta Dupla', { strokeWidth: 5 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-pink-500" viewBox="0 0 24 24">
                <line x1="6" y1="12" x2="18" y2="12" stroke="currentColor" strokeWidth="2.4" />
                <polygon points="3,12 9,8 7.5,12 9,16" fill="currentColor" />
                <polygon points="21,12 15,8 16.5,12 15,16" fill="currentColor" />
              </svg>
              <span className="truncate">Dupla</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('arrow-dashed', 'Seta Tracejada', { strokeWidth: 5 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-emerald-400" viewBox="0 0 24 24">
                <line x1="3" y1="12" x2="16" y2="12" stroke="currentColor" strokeWidth="2.4" strokeDasharray="3 2.5" />
                <polygon points="21,12 15,8 16.5,12 15,16" fill="currentColor" />
              </svg>
              <span className="truncate">Tracejada</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('line', 'Linha', { strokeWidth: 5, height: 0.04 })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-fg-secondary" viewBox="0 0 24 24">
                <line x1="3" y1="12" x2="21" y2="12" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
              </svg>
              <span className="truncate">Linha</span>
            </button>
          </div>
        </div>

        {/* Instagram / Engajamento */}
        <div>
          <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider block mb-1.5">
            Instagram / Engajamento
          </label>
          <div className="grid grid-cols-3 gap-2 text-[10px] font-bold text-center">
            <button
              type="button"
              onClick={() => handleAddShape('ig-like', 'Curtir (Contorno)', { width: 0.12, height: 0.12, fillColor: '#FFFFFF' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-rose-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20.5s-9-5.7-9-11.7A5.2 5.2 0 0 1 8.2 3.5c1.8 0 3.2 1 3.8 2.2.6-1.2 2-2.2 3.8-2.2A5.2 5.2 0 0 1 21 8.8c0 6-9 11.7-9 11.7z" />
              </svg>
              <span className="truncate">Curtir</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('ig-like-filled', 'Curtir (Cheio)', { width: 0.12, height: 0.12, fillColor: '#FF1E56' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-rose-500" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 20.5s-9-5.7-9-11.7A5.2 5.2 0 0 1 8.2 3.5c1.8 0 3.2 1 3.8 2.2.6-1.2 2-2.2 3.8-2.2A5.2 5.2 0 0 1 21 8.8c0 6-9 11.7-9 11.7z" />
              </svg>
              <span className="truncate">Curtido</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('ig-comment', 'Comentar', { width: 0.12, height: 0.12, fillColor: '#FFFFFF' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-sky-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.6 8.6 0 0 1-3.8-.9L3.5 20.5l1.4-5.2A8.5 8.5 0 1 1 21 11.5z" />
              </svg>
              <span className="truncate">Comentar</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('ig-send', 'Enviar', { width: 0.12, height: 0.12, fillColor: '#FFFFFF' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="21 3.5 3 10.5 10.5 13.5 13.5 21 21 3.5" />
                <line x1="21" y1="3.5" x2="10.5" y2="13.5" />
              </svg>
              <span className="truncate">Enviar</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('ig-save', 'Salvar', { width: 0.12, height: 0.12, fillColor: '#FFFFFF' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="5.5 3.5 18.5 3.5 18.5 20.5 12 15.8 5.5 20.5" />
              </svg>
              <span className="truncate">Salvar</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('ig-bar', 'Barra Interação', { width: 0.6, height: 0.08, fillColor: '#FFFFFF' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-fg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5.5 15s-3-2-3-4a1.8 1.8 0 0 1 3-1.3A1.8 1.8 0 0 1 8.5 11c0 2-3 4-3 4z" />
                <circle cx="12" cy="12" r="2.2" />
                <polygon points="18 9.5 21.5 9.5 21.5 15 19.8 13.7 18 15" />
              </svg>
              <span className="truncate">Barra IG</span>
            </button>
          </div>
        </div>

        {/* Carrossel ("Próxima imagem") */}
        <div>
          <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider block mb-1.5">
            Carrossel (&ldquo;Próxima imagem&rdquo;)
          </label>
          <div className="grid grid-cols-3 gap-2 text-[10px] font-bold text-center">
            <button
              type="button"
              onClick={() => handleAddShape('carousel-chevron', 'Avançar Chevron', { width: 0.1, height: 0.1, fillColor: '#FFFFFF' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-fg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 6 16 12 9 18" />
              </svg>
              <span className="truncate">Chevron</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('carousel-pill', 'Botão Avançar', { width: 0.11, height: 0.11, fillColor: activeColor, strokeColor: '#040714' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-cyan-400" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="9.5" fill="currentColor" />
                <polyline points="10 8 15 12 10 16" fill="none" stroke="#040714" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="truncate">Círculo →</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('carousel-swipe', 'Badge Arrasta', { width: 0.28, height: 0.07, fillColor: activeColor, strokeColor: '#040714' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-7 h-6 text-amber-400" viewBox="0 0 28 24">
                <rect x="2" y="6" width="24" height="12" rx="6" fill="currentColor" />
                <text x="14" y="14" textAnchor="middle" fontSize="6" fontWeight="800" fill="#040714">Arrasta →</text>
              </svg>
              <span className="truncate">Arrasta →</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('carousel-double', 'Setas Duplas', { width: 0.12, height: 0.1, fillColor: '#FFFFFF' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-fg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="6 7 11 12 6 17" />
                <polyline points="13 7 18 12 13 17" />
              </svg>
              <span className="truncate">Dupla »</span>
            </button>

            <button
              type="button"
              onClick={() => handleAddShape('carousel-dots', 'Bolinhas Carrossel', { width: 0.16, height: 0.05, fillColor: '#FFFFFF' })}
              className="p-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            >
              <svg className="w-6 h-6 text-fg" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="6" cy="12" r="2.6" />
                <circle cx="12" cy="12" r="2.1" fillOpacity="0.45" />
                <circle cx="18" cy="12" r="2.1" fillOpacity="0.45" />
              </svg>
              <span className="truncate">• • •</span>
            </button>
          </div>
        </div>
      </div>
      )}

      {subTab === 'stickers' && (
      <div className="space-y-3">
        <div>
        <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider flex items-center gap-1.5 mb-1.5">
          <span>Ciência & Física (Átomos, Ondas e Lentes)</span>
          <StudioHelpTooltip helpKey="elements.stickers" />
        </label>
        <div className="grid grid-cols-3 gap-2 text-[10px] font-bold text-center">
          <button
            type="button"
            onClick={() => handleAddShape('science-atom', 'Átomo Orbital')}
            className="p-2.5 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
            title="Átomo com órbitas eletrônicas para encaixar foto ou palco"
          >
            <svg className="w-8 h-8 text-[#00D4FF]" viewBox="0 0 32 32">
              <circle cx="16" cy="16" r="3" fill="#FF1E56" />
              <ellipse cx="16" cy="16" rx="14" ry="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" transform="rotate(30 16 16)" />
              <ellipse cx="16" cy="16" rx="14" ry="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" transform="rotate(-30 16 16)" />
              <ellipse cx="16" cy="16" rx="14" ry="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" transform="rotate(90 16 16)" />
            </svg>
            <span>⚛️ Átomo</span>
          </button>

          <button
            type="button"
            onClick={() => handleAddShape('science-wave', 'Onda Senoidal')}
            className="p-2.5 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <svg className="w-8 h-8 text-[#00FF66]" viewBox="0 0 32 32">
              <path d="M2,16 Q6,6 10,16 T18,16 T26,16 T30,16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
            <span>〰️ Onda</span>
          </button>

          <button
            type="button"
            onClick={() => handleAddShape('science-lens', 'Lente Óptica')}
            className="p-2.5 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] hover:bg-surface-hover transition-all flex flex-col items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <svg className="w-8 h-8 text-[#FFE600]" viewBox="0 0 32 32">
              <path d="M12,4 Q20,16 12,28 Q4,16 12,4 Z" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="2" />
            </svg>
            <span>🔍 Lente</span>
          </button>
        </div>
      </div>

      {/* Símbolos e Letras Gregas */}
      <div>
        <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider block mb-1.5">
          Símbolos & Notação Científica
        </label>
        <div className="grid grid-cols-6 gap-1.5">
          {SCIENTIFIC_SYMBOLS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => handleAddSymbol(s)}
              className="h-8 rounded-lg border border-border-subtle bg-surface-hover/50 hover:border-[#FFCC00] hover:bg-surface-hover text-sm font-serif font-bold text-fg flex items-center justify-center cursor-pointer transition-all shadow-2xs"
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* Submenus 16 & 17: Foto Dentro da Forma (Frame Clip) + Borda + Zoom/Pan Interno */}
      </div>
      )}

      {subTab === 'badges' && (
        <div className="space-y-2.5">
          <label className="text-[10px] font-bold text-fg-muted uppercase tracking-wider flex items-center gap-1.5">
            <span>Etiquetas & Tags Rápidas</span>
            <StudioHelpTooltip helpKey="elements.badges" />
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {QUICK_TAGS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() =>
                  addLayer({
                    id: `tag-${Date.now()}`,
                    type: 'text',
                    name: `Tag ${tag}`,
                    textKind: 'callout',
                    text: tag,
                    fontFamily: tokens.fontDisplay,
                    fontSize: 22,
                    color: '#ffffff',
                    align: 'center',
                    bold: true,
                    italic: false,
                    uppercase: true,
                    lineHeight: 1.1,
                    letterSpacing: 1,
                    pillBgColor: activeColor,
                    pillBgOpacity: 95,
                    visible: true,
                    locked: false,
                    opacity: 1,
                    x: 0.25,
                    y: 0.12,
                    width: 0.5,
                    height: 0.08,
                    rotation: 0,
                  })
                }
                className="px-2.5 py-2 rounded-xl bg-surface-hover/60 border border-border-subtle hover:border-[#FFCC00] text-[10px] font-black tracking-wide text-fg truncate cursor-pointer"
              >
                {tag}
              </button>
            ))}
          </div>
        </div>
      )}

      {subTab === 'qr' && !selectedShape && (
        <div className="p-4 rounded-xl border border-dashed border-border-subtle text-center text-[11px] text-fg-muted space-y-1">
          <div className="flex items-center justify-center gap-1 font-bold text-fg-secondary">
            <span>Frame Clip & Contorno de Forma</span>
            <StudioHelpTooltip helpKey="elements.qr" />
          </div>
          <p>Adicione ou selecione uma forma na aba &ldquo;Formas&rdquo; para encaixar uma foto dentro dela ou ajustar a borda.</p>
        </div>
      )}

      {subTab === 'qr' && selectedShape && (
        <div className="pt-3 border-t border-border-subtle space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-amber-500">
              Frame & Borda ({selectedShape.name})
            </span>
            {selectedShape.frameClip && (
              <button
                type="button"
                onClick={() => {
                  commitHistorySnapshot(slides, 'Remover foto encaixada');
                  updateLayer(selectedShape.id, { frameClip: undefined });
                }}
                className="text-[10px] text-red-500 hover:underline font-bold cursor-pointer"
              >
                Remover Foto
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsVaultOpen(true)}
            className="w-full py-2 px-3 rounded-xl bg-[#FFCC00] text-black font-bold text-xs hover:bg-[#FFD633] flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">add_photo_alternate</span>
            <span>{selectedShape.frameClip ? 'Trocar Foto Encaixada' : 'Encaixar Foto nesta Forma'}</span>
          </button>

          {!selectedShape.attachedTextId && (
            <button
              type="button"
              onClick={() => {
                const tid = fitTextIntoShape(selectedShape.id);
                if (tid) setEditingTextLayerId(tid);
              }}
              className="w-full py-1.5 px-3 rounded-xl bg-surface-hover border border-border-subtle hover:border-[#FFCC00] text-fg font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[15px]">text_fields</span>
              <span>Adicionar Texto Dentro</span>
            </button>
          )}

          {/* Raio da Borda e Opacidade */}
          {['rectangle', 'whiteboard-card', 'board', 'callout', 'speech-bubble'].includes(selectedShape.shapeType) && (() => {
            const maxR = Math.max(16, Math.round(Math.min(selectedShape.width * 1080, selectedShape.height * 1080) / 2));
            const curR = Math.round(selectedShape.borderRadius ?? (selectedShape.shapeType === 'whiteboard-card' || selectedShape.shapeType === 'board' ? 24 : 0));
            return (
              <div className="p-2.5 rounded-xl bg-surface-hover/40 border border-border-subtle space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-fg-secondary">Raio da Borda</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={maxR}
                      value={curR}
                      onChange={(e) => updateLayer(selectedShape.id, { borderRadius: Math.max(0, Math.min(maxR, Number(e.target.value) || 0)) })}
                      className="w-12 px-1.5 py-0.5 rounded bg-surface border border-border-subtle text-right font-mono text-[10px]"
                    />
                    <span className="text-[10px] text-fg-muted">px</span>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={maxR}
                  value={curR}
                  onPointerDown={() => beginGestureSnapshot()}
                  onChange={(e) => updateLayer(selectedShape.id, { borderRadius: Number(e.target.value) })}
                  onPointerUp={() => commitGestureSnapshot('Raio da borda')}
                  className="w-full h-1.5 accent-[#FFCC00] cursor-pointer"
                />
                <div className="flex items-center gap-1">
                  {[
                    { label: '0', val: 0 },
                    { label: '8', val: 8 },
                    { label: '16', val: 16 },
                    { label: '32', val: 32 },
                    { label: 'Máx', val: maxR },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        commitHistorySnapshot(slides, 'Preset raio da borda');
                        updateLayer(selectedShape.id, { borderRadius: p.val });
                      }}
                      className={`flex-1 py-0.5 rounded text-[9px] font-bold border cursor-pointer ${
                        curR === p.val
                          ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                          : 'bg-surface border-border-subtle text-fg-secondary hover:border-[#FFCC00]'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          {/* Opacidade + Cor Rápida IDV */}
          <div className="p-2.5 rounded-xl bg-surface-hover/40 border border-border-subtle space-y-2">
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-bold text-fg-secondary">Opacidade</span>
              <span className="font-mono font-bold text-fg">{Math.round((selectedShape.opacity ?? 1) * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round((selectedShape.opacity ?? 1) * 100)}
              onPointerDown={() => beginGestureSnapshot()}
              onChange={(e) => updateLayer(selectedShape.id, { opacity: Number(e.target.value) / 100 })}
              onPointerUp={() => commitGestureSnapshot('Opacidade da forma')}
              className="w-full h-1.5 accent-[#FFCC00] cursor-pointer"
            />
            <div className="flex items-center gap-1 flex-wrap pt-1">
              {quickSwatches.map((s) => (
                <button
                  key={s.hex}
                  type="button"
                  title={`${s.label} (${s.hex})`}
                  onClick={() => {
                    commitHistorySnapshot(slides, 'Cor da forma');
                    updateLayer(selectedShape.id, { fillColor: s.hex });
                  }}
                  className={`w-5 h-5 rounded-md border cursor-pointer ${
                    (selectedShape.fillColor || '').toLowerCase() === s.hex.toLowerCase()
                      ? 'ring-2 ring-[#FFCC00] border-black'
                      : 'border-white/25'
                  }`}
                  style={{ backgroundColor: s.hex }}
                />
              ))}
              <label
                title="Seletor livre"
                className="w-5 h-5 rounded-md border border-border-subtle bg-surface flex items-center justify-center cursor-pointer overflow-hidden"
              >
                <input
                  type="color"
                  value={selectedShape.fillColor || '#ffffff'}
                  onChange={(e) => updateLayer(selectedShape.id, { fillColor: e.target.value })}
                  className="w-6 h-6 border-0 p-0 cursor-pointer bg-transparent"
                />
              </label>
            </div>
          </div>

          {/* Grossura do Contorno (0..40px) e Cor da Borda (HSV Pro) */}
          <div className="p-2.5 rounded-xl bg-surface-hover/40 border border-border-subtle space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold text-fg-secondary">
                Grossura Borda: {selectedShape.strokeWidth ?? 0}px
              </span>
              <button
                type="button"
                onClick={() => setShowBorderPicker((v) => !v)}
                className="flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-surface border border-border-subtle text-[10px] font-bold cursor-pointer"
              >
                <span
                  className="w-3 h-3 rounded-full border border-border-subtle"
                  style={{ backgroundColor: selectedShape.strokeColor || '#FFCC00' }}
                />
                <span>Cor da Borda</span>
              </button>
            </div>
            <StudioLiveSlider
              id="shape-stroke-width"
              label="Espessura da Borda"
              value={selectedShape.strokeWidth ?? 0}
              min={0}
              max={40}
              unit="px"
              onChange={(val) => updateLayer(selectedShape.id, { strokeWidth: val })}
            />
            {showBorderPicker && (
              <StudioProColorPicker
                color={selectedShape.strokeColor || '#FFCC00'}
                onChange={(hex) => updateLayer(selectedShape.id, { strokeColor: hex, borderGradient: undefined })}
                label="Cor do Contorno da Forma"
                brandSwatches={quickSwatches.map((s) => s.hex)}
              />
            )}
          </div>

          {/* Ajuste Interno no Frame (Zoom + Pan X/Y) */}
          {selectedShape.frameClip && (
            <div className="p-2.5 rounded-xl bg-surface-hover/40 border border-border-subtle space-y-2">
              <span className="text-[10px] font-bold text-fg-muted uppercase block">
                Ajuste Interno no Frame
              </span>
              <StudioLiveSlider
                id="shape-frame-zoom"
                label="Zoom Interno"
                value={Number(selectedShape.frameClip.zoom.toFixed(2))}
                min={1}
                max={3}
                step={0.05}
                unit="x"
                onChange={(val) =>
                  updateLayer(selectedShape.id, {
                    frameClip: { ...selectedShape.frameClip!, zoom: val },
                  })
                }
              />
              <div className="grid grid-cols-2 gap-2">
                <StudioLiveSlider
                  id="shape-frame-pan-x"
                  label="Pan X (%)"
                  value={Math.round(selectedShape.frameClip.panX * 100)}
                  min={-50}
                  max={50}
                  step={2}
                  unit="%"
                  onChange={(val) =>
                    updateLayer(selectedShape.id, {
                      frameClip: { ...selectedShape.frameClip!, panX: Number((val / 100).toFixed(2)) },
                    })
                  }
                />
                <StudioLiveSlider
                  id="shape-frame-pan-y"
                  label="Pan Y (%)"
                  value={Math.round(selectedShape.frameClip.panY * 100)}
                  min={-50}
                  max={50}
                  step={2}
                  unit="%"
                  onChange={(val) =>
                    updateLayer(selectedShape.id, {
                      frameClip: { ...selectedShape.frameClip!, panY: Number((val / 100).toFixed(2)) },
                    })
                  }
                />
              </div>
            </div>
          )}
        </div>
      )}

      <StudioVaultBrowserModal
        isOpen={isVaultOpen}
        onClose={() => setIsVaultOpen(false)}
        onUploadClick={() => setIsVaultOpen(false)}
        scope={scope}
        orgSlug={isPersonal ? undefined : (orgSlug || tokens.themeId)}
        organizationId={isPersonal ? undefined : (organizationId || undefined)}
        orgDisplayName={isPersonal ? 'Cofre Pessoal' : (tokens.displayName || tokens.themeId?.toUpperCase() || 'Org')}
        onSelect={(item: VaultBrowserSelectedItem) => {
          if (selectedShape) {
            updateLayer(selectedShape.id, {
              frameClip: {
                src: item.streamUrl,
                resolvedUrl: item.streamUrl,
                zoom: 1,
                panX: 0,
                panY: 0,
              },
            });
          }
          setIsVaultOpen(false);
        }}
      />
    </div>
  );
}