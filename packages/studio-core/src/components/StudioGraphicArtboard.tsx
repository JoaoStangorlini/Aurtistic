// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BezierAnchor,
  StudioVectorScene,
  VectorNode,
  VectorSceneEngineApi,
  VectorSmartGuide,
  VectorUnit,
} from '../types/studio-suite-contracts';
import { vectorSceneEngine } from '../lib/vector-scene-engine';
import { StudioKaTeXSpan } from './StudioKaTeXSpan';

export type StudioArtboardTool = 'select' | 'hand' | 'pen' | 'eyedropper';

export interface StudioGraphicArtboardProps {
  scene: StudioVectorScene;
  selectedIds: string[];
  onSelectionChange: (ids: string[]) => void;
  /** `commit=false` durante o gesto (preview); `commit=true` ao soltar (entra no Undo). */
  onSceneChange: (scene: StudioVectorScene, opts: { commit: boolean }) => void;
  readOnly?: boolean;
  engine?: VectorSceneEngineApi;
  tool: StudioArtboardTool;
  onToolChange: (tool: StudioArtboardTool) => void;
  onColorPicked?: (color: string) => void;
  onEditMath?: (nodeId: string) => void;
  brandColors?: { primary: string; secondary: string; bg?: string; text?: string };
  className?: string;
}

type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const HANDLES: Record<HandleId, [number, number]> = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
};

const RULER_SIZE = 20;
const SNAP_ANGLE = 15;

interface Pt {
  x: number;
  y: number;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | {
      kind: 'move';
      ids: string[];
      start: Pt;
      base: StudioVectorScene;
      alt: boolean;
      duplicated: boolean;
      moved: boolean;
    }
  | {
      kind: 'scale';
      handle: HandleId;
      ids: string[];
      start: Pt;
      base: StudioVectorScene;
      moved: boolean;
    }
  | {
      kind: 'rotate';
      ids: string[];
      center: Pt;
      startAngle: number;
      base: StudioVectorScene;
      moved: boolean;
    }
  | { kind: 'marquee'; start: Pt; additive: boolean; baseSel: string[] }
  | { kind: 'guide'; guideId: string; axis: 'x' | 'y' }
  | { kind: 'newGuide'; axis: 'x' | 'y' }
  | { kind: 'penDrag'; index: number };

interface DraftGuide {
  id: string | null;
  axis: 'x' | 'y';
  position: number;
  inside: boolean;
}

function rotPt(x: number, y: number, deg: number): Pt {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: x * c - y * s, y: x * s + y * c };
}

function nodeCenter(n: VectorNode): Pt {
  return { x: n.x + n.width / 2, y: n.y + n.height / 2 };
}

function nodesBounds(nodes: VectorNode[]): Box | null {
  if (nodes.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    const c = nodeCenter(n);
    const corners = [
      [-n.width / 2, -n.height / 2],
      [n.width / 2, -n.height / 2],
      [n.width / 2, n.height / 2],
      [-n.width / 2, n.height / 2],
    ];
    for (const [cx, cy] of corners) {
      const p = rotPt(cx, cy, n.rotation);
      minX = Math.min(minX, c.x + p.x);
      maxX = Math.max(maxX, c.x + p.x);
      minY = Math.min(minY, c.y + p.y);
      maxY = Math.max(maxY, c.y + p.y);
    }
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function anchorsToPath(anchors: BezierAnchor[], closed: boolean, ox = 0, oy = 0): string {
  if (anchors.length === 0) return '';
  const parts = [`M ${fmt(anchors[0].x + ox)} ${fmt(anchors[0].y + oy)}`];
  const seg = (prev: BezierAnchor, curr: BezierAnchor) => {
    if (prev.outHandle || curr.inHandle) {
      const c1 = prev.outHandle ?? prev;
      const c2 = curr.inHandle ?? curr;
      parts.push(
        `C ${fmt(c1.x + ox)} ${fmt(c1.y + oy)}, ${fmt(c2.x + ox)} ${fmt(c2.y + oy)}, ${fmt(curr.x + ox)} ${fmt(curr.y + oy)}`
      );
    } else {
      parts.push(`L ${fmt(curr.x + ox)} ${fmt(curr.y + oy)}`);
    }
  };
  for (let i = 1; i < anchors.length; i++) seg(anchors[i - 1], anchors[i]);
  if (closed && anchors.length > 2) {
    seg(anchors[anchors.length - 1], anchors[0]);
    parts.push('Z');
  }
  return parts.join(' ');
}

function polygonPoints(n: VectorNode): string {
  const sides = Math.max(3, Math.round(n.sides ?? 6));
  const cx = n.x + n.width / 2;
  const cy = n.y + n.height / 2;
  const pts: string[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (2 * Math.PI * i) / sides - Math.PI / 2;
    pts.push(`${fmt(cx + (n.width / 2) * Math.cos(a))},${fmt(cy + (n.height / 2) * Math.sin(a))}`);
  }
  return pts.join(' ');
}

function starPoints(n: VectorNode): string {
  const k = Math.max(3, Math.round(n.points ?? 5));
  const inner = Math.max(0.1, Math.min(0.9, n.innerRadiusRatio ?? 0.45));
  const cx = n.x + n.width / 2;
  const cy = n.y + n.height / 2;
  const pts: string[] = [];
  for (let i = 0; i < k * 2; i++) {
    const a = (Math.PI * i) / k - Math.PI / 2;
    const f = i % 2 === 0 ? 1 : inner;
    pts.push(`${fmt(cx + (n.width / 2) * f * Math.cos(a))},${fmt(cy + (n.height / 2) * f * Math.sin(a))}`);
  }
  return pts.join(' ');
}

function roundedRectPath(x: number, y: number, w: number, h: number, r: [number, number, number, number]): string {
  const [tl, tr, br, bl] = r.map((v) => Math.max(0, Math.min(v, Math.min(w, h) / 2))) as [number, number, number, number];
  return `M ${x + tl} ${y} H ${x + w - tr} Q ${x + w} ${y} ${x + w} ${y + tr} V ${y + h - br} Q ${x + w} ${y + h} ${x + w - br} ${y + h} H ${x + bl} Q ${x} ${y + h} ${x} ${y + h - bl} V ${y + tl} Q ${x} ${y} ${x + tl} ${y} Z`;
}

function isSafeImageSrc(src: string): boolean {
  return /^(data:image\/|blob:|\/|https?:\/\/)/i.test(src);
}

function pxPerMmOf(scene: StudioVectorScene): number {
  if (scene.widthMm && scene.widthMm > 0) return scene.width / scene.widthMm;
  return 96 / 25.4;
}

function unitFactor(scene: StudioVectorScene, unit: VectorUnit): number {
  if (unit === 'px') return 1;
  const mm = pxPerMmOf(scene);
  return unit === 'mm' ? mm : mm * 10;
}

function niceStep(minUnits: number): number {
  const steps = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
  return steps.find((s) => s >= minUnits) ?? 10000;
}

/** Patch ao redimensionar um nó para a nova caixa (escala texto, âncoras e gráficos). */
function boxPatch(
  b: VectorNode,
  box: Box,
  engine: VectorSceneEngineApi,
  handleVertical: boolean
): Partial<VectorNode> {
  const patch: Partial<VectorNode> = { x: box.x, y: box.y, width: box.width, height: box.height };
  const sx = b.width > 0 ? box.width / b.width : 1;
  const sy = b.height > 0 ? box.height / b.height : 1;
  if ((b.kind === 'text' || b.kind === 'math') && b.fontSize) {
    patch.fontSize = Math.max(4, Math.round(b.fontSize * (handleVertical ? sy : sx) * 10) / 10);
  }
  if (b.kind === 'path' && b.anchors && !b.svgGroupPaths?.length && !b.svgPathData) {
    const sc = (p: Pt) => ({ x: p.x * sx, y: p.y * sy });
    patch.anchors = b.anchors.map((a) => ({
      ...a,
      ...sc(a),
      inHandle: a.inHandle ? sc(a.inHandle) : a.inHandle,
      outHandle: a.outHandle ? sc(a.outHandle) : a.outHandle,
    }));
  }
  if (b.kind === 'chart' && b.chartSpec) {
    const regen = engine.generateChartGroup(b.chartSpec, {
      x: 0,
      y: 0,
      width: box.width,
      height: box.height,
    });
    patch.svgGroupPaths = regen.svgGroupPaths;
  }
  return patch;
}

function patchNodes(scene: StudioVectorScene, patches: Map<string, Partial<VectorNode>>): StudioVectorScene {
  return {
    ...scene,
    nodes: scene.nodes.map((n) => {
      const p = patches.get(n.id);
      return p ? { ...n, ...p, id: n.id } : n;
    }),
  };
}

function lockedIds(scene: StudioVectorScene): Set<string> {
  const s = new Set<string>();
  for (const g of scene.groups) {
    if (g.locked) g.nodeIds.forEach((id) => s.add(id));
  }
  return s;
}

function hiddenIds(scene: StudioVectorScene): Set<string> {
  const s = new Set<string>();
  for (const g of scene.groups) {
    if (g.hidden) g.nodeIds.forEach((id) => s.add(id));
  }
  return s;
}

interface EyeDropperLike {
  open: () => Promise<{ sRGBHex: string }>;
}

function getEyeDropperCtor(): (new () => EyeDropperLike) | null {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { EyeDropper?: new () => EyeDropperLike }).EyeDropper;
  return ctor ?? null;
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function StudioGraphicArtboard({
  scene,
  selectedIds,
  onSelectionChange,
  onSceneChange,
  readOnly = false,
  engine = vectorSceneEngine,
  tool,
  onToolChange,
  onColorPicked,
  onEditMath,
  brandColors,
  className = '',
}: StudioGraphicArtboardProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const vpRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const lastSceneRef = useRef<StudioVectorScene>(scene);
  const spaceRef = useRef(false);
  const fittedRef = useRef(false);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState({ x: 24, y: 24, zoom: 1 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [unit, setUnit] = useState<VectorUnit>(scene.unit);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [smartGuides, setSmartGuides] = useState<VectorSmartGuide[]>([]);
  const [draftGuide, setDraftGuide] = useState<DraftGuide | null>(null);
  const [penAnchors, setPenAnchors] = useState<BezierAnchor[]>([]);
  const [penCursor, setPenCursor] = useState<Pt | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [isMd, setIsMd] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  lastSceneRef.current = scene;

  const locked = useMemo(() => lockedIds(scene), [scene]);
  const hidden = useMemo(() => hiddenIds(scene), [scene]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedNodes = useMemo(
    () => scene.nodes.filter((n) => selectedSet.has(n.id)),
    [scene.nodes, selectedSet]
  );
  const effectiveTool: StudioArtboardTool = tool === 'pen' && !isMd ? 'select' : tool;

  // ---- viewport -----------------------------------------------------------
  useEffect(() => {
    const el = vpRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) setSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const update = () => setIsMd(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const fit = useCallback(() => {
    if (size.w <= 0 || size.h <= 0) return;
    const pad = 32;
    const z = Math.max(0.05, Math.min((size.w - pad) / scene.width, (size.h - pad) / scene.height, 4));
    setView({ zoom: z, x: (size.w - scene.width * z) / 2, y: (size.h - scene.height * z) / 2 });
  }, [size.w, size.h, scene.width, scene.height]);

  useEffect(() => {
    if (!fittedRef.current && size.w > 0 && size.h > 0) {
      fittedRef.current = true;
      fit();
    }
  }, [size.w, size.h, fit]);

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    setView((v) => {
      const z = Math.max(0.05, Math.min(16, v.zoom * factor));
      const k = z / v.zoom;
      return { zoom: z, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  }, []);

  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        zoomAt(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - rect.left, e.clientY - rect.top);
      } else {
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e.target)) {
        if (rootRef.current?.contains(document.activeElement) || rootRef.current?.matches(':hover')) {
          e.preventDefault();
          spaceRef.current = true;
          setSpaceDown(true);
        }
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceRef.current = false;
        setSpaceDown(false);
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const toScene = useCallback(
    (clientX: number, clientY: number): Pt => {
      const rect = vpRef.current?.getBoundingClientRect();
      const left = rect?.left ?? 0;
      const top = rect?.top ?? 0;
      return { x: (clientX - left - view.x) / view.zoom, y: (clientY - top - view.y) / view.zoom };
    },
    [view]
  );

  const insideViewport = useCallback((clientX: number, clientY: number): boolean => {
    const rect = vpRef.current?.getBoundingClientRect();
    if (!rect) return false;
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  }, []);

  // ---- pen tool -----------------------------------------------------------
  const finishPen = useCallback(
    (closed: boolean) => {
      if (penAnchors.length < 2) {
        setPenAnchors([]);
        setPenCursor(null);
        if (penAnchors.length === 1) setNotice('Um path precisa de ao menos 2 vértices.');
        return;
      }
      const b = engine.computePathBounds(penAnchors);
      const local = penAnchors.map((a) => ({
        ...a,
        x: a.x - b.minX,
        y: a.y - b.minY,
        inHandle: a.inHandle ? { x: a.inHandle.x - b.minX, y: a.inHandle.y - b.minY } : a.inHandle,
        outHandle: a.outHandle ? { x: a.outHandle.x - b.minX, y: a.outHandle.y - b.minY } : a.outHandle,
      }));
      const node = engine.createNode('path', {
        name: closed ? 'Path fechado' : 'Path',
        x: b.minX,
        y: b.minY,
        width: b.width,
        height: b.height,
        anchors: local,
        closed,
        fill: closed ? (brandColors?.primary ?? 'none') : 'none',
        ...(brandColors?.secondary ? { stroke: brandColors.secondary } : {}),
      });
      onSceneChange({ ...lastSceneRef.current, nodes: [...lastSceneRef.current.nodes, node] }, { commit: true });
      onSelectionChange([node.id]);
      setPenAnchors([]);
      setPenCursor(null);
      onToolChange('select');
    },
    [penAnchors, engine, brandColors, onSceneChange, onSelectionChange, onToolChange]
  );

  useEffect(() => {
    if (effectiveTool !== 'pen' && penAnchors.length > 0) {
      setPenAnchors([]);
      setPenCursor(null);
    }
  }, [effectiveTool, penAnchors.length]);

  // ---- eyedropper ---------------------------------------------------------
  const sampleCanvasColor = useCallback(
    async (p: Pt): Promise<string | null> => {
      const svg = svgRef.current;
      if (!svg) return null;
      try {
        const clone = svg.cloneNode(true) as SVGSVGElement;
        clone.querySelectorAll('[data-chrome="true"]').forEach((el) => el.remove());
        clone.querySelectorAll('foreignObject').forEach((el) => el.remove());
        const content = clone.querySelector('[data-artboard-content="true"]');
        content?.setAttribute('transform', 'translate(0 0) scale(1)');
        clone.setAttribute('width', String(scene.width));
        clone.setAttribute('height', String(scene.height));
        clone.setAttribute('viewBox', `0 0 ${scene.width} ${scene.height}`);
        clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        const xml = new XMLSerializer().serializeToString(clone);
        const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('sample-load'));
          img.src = url;
        });
        const canvas = document.createElement('canvas');
        canvas.width = scene.width;
        canvas.height = scene.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          return null;
        }
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        const d = ctx.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data;
        if (d[3] === 0) return null;
        return toHex(d[0], d[1], d[2]);
      } catch {
        return null;
      }
    },
    [scene.width, scene.height]
  );

  const geometricSample = useCallback(
    (p: Pt): string | null => {
      for (let i = scene.nodes.length - 1; i >= 0; i--) {
        const n = scene.nodes[i];
        if (!n.visible || hidden.has(n.id)) continue;
        const c = nodeCenter(n);
        const local = rotPt(p.x - c.x, p.y - c.y, -n.rotation);
        if (Math.abs(local.x) <= n.width / 2 && Math.abs(local.y) <= n.height / 2) {
          const color = n.fill && n.fill !== 'none' && n.fill !== 'transparent' ? n.fill : n.stroke;
          if (color && color !== 'none') return color;
        }
      }
      return scene.background.color;
    },
    [scene.nodes, scene.background.color, hidden]
  );

  const runEyedropper = useCallback(async () => {
    const Ctor = getEyeDropperCtor();
    if (!Ctor) {
      onToolChange('eyedropper');
      setNotice('Clique na prancheta para amostrar uma cor.');
      return;
    }
    try {
      const res = await new Ctor().open();
      onColorPicked?.(res.sRGBHex);
    } catch {
      // usuário cancelou o seletor nativo
    }
  }, [onColorPicked, onToolChange]);

  // ---- pointer handling ---------------------------------------------------
  const commitGesture = (g: Gesture) => {
    if ('moved' in g && g.moved) {
      onSceneChange(lastSceneRef.current, { commit: true });
    }
  };

  const targetRole = (e: React.PointerEvent): { role: string; id: string; handle: string } => {
    const el = (e.target as Element).closest('[data-role]') as HTMLElement | SVGElement | null;
    return {
      role: el?.getAttribute('data-role') ?? '',
      id: el?.getAttribute('data-id') ?? '',
      handle: el?.getAttribute('data-handle') ?? '',
    };
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    rootRef.current?.focus({ preventScroll: true });
    const pt = toScene(e.clientX, e.clientY);
    const t = targetRole(e);
    const svg = e.currentTarget;

    if (editingTextId) return;

    // Pan: botão do meio, Espaço ou ferramenta Mão
    if (e.button === 1 || spaceRef.current || effectiveTool === 'hand') {
      gestureRef.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
      svg.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;

    if (effectiveTool === 'eyedropper') {
      void (async () => {
        const sampled = (await sampleCanvasColor(pt)) ?? geometricSample(pt);
        if (sampled) onColorPicked?.(sampled);
        onToolChange('select');
      })();
      return;
    }

    if (readOnly) {
      if (t.role === 'node') onSelectionChange([t.id]);
      return;
    }

    if (effectiveTool === 'pen') {
      const first = penAnchors[0];
      if (first && penAnchors.length >= 3 && Math.hypot(pt.x - first.x, pt.y - first.y) < 10 / view.zoom) {
        finishPen(true);
        return;
      }
      setPenAnchors((prev) => [...prev, { x: pt.x, y: pt.y, cornerMode: 'corner' }]);
      gestureRef.current = { kind: 'penDrag', index: penAnchors.length };
      svg.setPointerCapture(e.pointerId);
      return;
    }

    // Guias existentes
    if (t.role === 'guide') {
      const g = scene.guides.find((x) => x.id === t.id);
      if (g && !g.locked && (g.kind === undefined || g.kind === 'user')) {
        gestureRef.current = { kind: 'guide', guideId: g.id, axis: g.axis };
        setDraftGuide({ id: g.id, axis: g.axis, position: g.position, inside: true });
        svg.setPointerCapture(e.pointerId);
      }
      return;
    }

    // Alças
    if (t.role === 'handle' && selectedNodes.length > 0) {
      const ids = selectedNodes.map((n) => n.id);
      if (t.handle === 'rotate') {
        const bounds = selectedNodes.length === 1 ? nodeCenter(selectedNodes[0]) : (() => {
          const b = nodesBounds(selectedNodes);
          return b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : pt;
        })();
        gestureRef.current = {
          kind: 'rotate',
          ids,
          center: bounds,
          startAngle: (Math.atan2(pt.y - bounds.y, pt.x - bounds.x) * 180) / Math.PI,
          base: scene,
          moved: false,
        };
      } else {
        gestureRef.current = {
          kind: 'scale',
          handle: t.handle as HandleId,
          ids,
          start: pt,
          base: scene,
          moved: false,
        };
      }
      svg.setPointerCapture(e.pointerId);
      return;
    }

    // Nós
    if (t.role === 'node') {
      const node = scene.nodes.find((n) => n.id === t.id);
      if (!node || node.locked || locked.has(node.id)) {
        if (!e.shiftKey) onSelectionChange([]);
        return;
      }
      const groupMembers = node.groupId
        ? scene.nodes.filter((n) => n.groupId === node.groupId).map((n) => n.id)
        : [node.id];
      let nextSel: string[];
      if (e.shiftKey) {
        const allIn = groupMembers.every((id) => selectedSet.has(id));
        nextSel = allIn
          ? selectedIds.filter((id) => !groupMembers.includes(id))
          : Array.from(new Set([...selectedIds, ...groupMembers]));
      } else if (selectedSet.has(node.id)) {
        nextSel = selectedIds;
      } else {
        nextSel = groupMembers;
      }
      onSelectionChange(nextSel);
      if (e.shiftKey && !nextSel.includes(node.id)) return;
      gestureRef.current = {
        kind: 'move',
        ids: nextSel,
        start: pt,
        base: scene,
        alt: e.altKey,
        duplicated: false,
        moved: false,
      };
      svg.setPointerCapture(e.pointerId);
      return;
    }

    // Fundo: marquee
    gestureRef.current = { kind: 'marquee', start: pt, additive: e.shiftKey, baseSel: selectedIds };
    if (!e.shiftKey) onSelectionChange([]);
    svg.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = toScene(e.clientX, e.clientY);
    const g = gestureRef.current;
    if (effectiveTool === 'pen' && !g) {
      setPenCursor(pt);
      return;
    }
    if (!g) return;

    if (g.kind === 'pan') {
      setView((v) => ({ ...v, x: g.vx + (e.clientX - g.sx), y: g.vy + (e.clientY - g.sy) }));
      return;
    }

    if (g.kind === 'penDrag') {
      setPenCursor(pt);
      setPenAnchors((prev) => {
        const a = prev[g.index];
        if (!a || Math.hypot(pt.x - a.x, pt.y - a.y) < 3 / view.zoom) return prev;
        return prev.map((p, i) =>
          i === g.index
            ? {
                ...p,
                cornerMode: 'smooth' as const,
                outHandle: { x: pt.x, y: pt.y },
                inHandle: { x: 2 * p.x - pt.x, y: 2 * p.y - pt.y },
              }
            : p
        );
      });
      return;
    }

    if (g.kind === 'guide') {
      const pos = g.axis === 'x' ? pt.x : pt.y;
      setDraftGuide({ id: g.guideId, axis: g.axis, position: pos, inside: insideViewport(e.clientX, e.clientY) });
      return;
    }

    if (g.kind === 'newGuide') {
      const pos = g.axis === 'x' ? pt.x : pt.y;
      setDraftGuide({ id: null, axis: g.axis, position: pos, inside: insideViewport(e.clientX, e.clientY) });
      return;
    }

    if (g.kind === 'marquee') {
      const box: Box = {
        x: Math.min(g.start.x, pt.x),
        y: Math.min(g.start.y, pt.y),
        width: Math.abs(pt.x - g.start.x),
        height: Math.abs(pt.y - g.start.y),
      };
      setMarquee(box);
      const hit = scene.nodes
        .filter((n) => n.visible && !n.locked && !locked.has(n.id) && !hidden.has(n.id))
        .filter((n) => {
          const b = nodesBounds([n]);
          return (
            !!b &&
            b.x <= box.x + box.width &&
            b.x + b.width >= box.x &&
            b.y <= box.y + box.height &&
            b.y + b.height >= box.y
          );
        })
        .map((n) => n.id);
      onSelectionChange(g.additive ? Array.from(new Set([...g.baseSel, ...hit])) : hit);
      return;
    }

    if (g.kind === 'move') {
      let dx = pt.x - g.start.x;
      let dy = pt.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) * view.zoom < 3) return;
      let base = g.base;
      let ids = g.ids;
      if (g.alt && !g.duplicated) {
        const clones = g.ids
          .map((id) => base.nodes.find((n) => n.id === id))
          .filter((n): n is VectorNode => !!n)
          .map((n) => engine.createNode(n.kind, { ...n, id: undefined, groupId: null, name: `${n.name} cópia` }));
        base = { ...base, nodes: [...base.nodes, ...clones] };
        ids = clones.map((c) => c.id);
        g.base = base;
        g.ids = ids;
        g.duplicated = true;
        onSelectionChange(ids);
      }
      if (e.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      let guides: VectorSmartGuide[] = [];
      if (!e.shiftKey) {
        const snap = engine.computeSmartGuides(base, ids, { dx, dy }, 6 / view.zoom);
        dx = snap.snappedDx;
        dy = snap.snappedDy;
        guides = snap.guides;
      }
      setSmartGuides(guides);
      const patches = new Map<string, Partial<VectorNode>>();
      for (const id of ids) {
        const n = base.nodes.find((x) => x.id === id);
        if (n) patches.set(id, { x: n.x + dx, y: n.y + dy });
      }
      g.moved = true;
      const next = patchNodes(base, patches);
      lastSceneRef.current = next;
      onSceneChange(next, { commit: false });
      return;
    }

    if (g.kind === 'rotate') {
      const ang = (Math.atan2(pt.y - g.center.y, pt.x - g.center.x) * 180) / Math.PI;
      let delta = ang - g.startAngle;
      if (e.shiftKey) {
        if (g.ids.length === 1) {
          const n = g.base.nodes.find((x) => x.id === g.ids[0]);
          const target = Math.round(((n?.rotation ?? 0) + delta) / SNAP_ANGLE) * SNAP_ANGLE;
          delta = target - (n?.rotation ?? 0);
        } else {
          delta = Math.round(delta / SNAP_ANGLE) * SNAP_ANGLE;
        }
      }
      const patches = new Map<string, Partial<VectorNode>>();
      for (const id of g.ids) {
        const n = g.base.nodes.find((x) => x.id === id);
        if (!n) continue;
        const c = nodeCenter(n);
        const o = rotPt(c.x - g.center.x, c.y - g.center.y, delta);
        const nc = { x: g.center.x + o.x, y: g.center.y + o.y };
        patches.set(id, {
          x: nc.x - n.width / 2,
          y: nc.y - n.height / 2,
          rotation: Math.round((n.rotation + delta) * 100) / 100,
        });
      }
      g.moved = true;
      const next = patchNodes(g.base, patches);
      lastSceneRef.current = next;
      onSceneChange(next, { commit: false });
      return;
    }

    if (g.kind === 'scale') {
      const [hx, hy] = HANDLES[g.handle];
      const patches = new Map<string, Partial<VectorNode>>();
      const dxs = pt.x - g.start.x;
      const dys = pt.y - g.start.y;
      if (g.ids.length === 1) {
        const b = g.base.nodes.find((x) => x.id === g.ids[0]);
        if (!b) return;
        const d = rotPt(dxs, dys, -b.rotation);
        let w2 = Math.max(1, b.width + hx * d.x);
        let h2 = b.height === 0 ? 0 : Math.max(1, b.height + hy * d.y);
        if (e.shiftKey && b.width > 0 && b.height > 0) {
          const s =
            hx !== 0 && hy !== 0 ? Math.max(w2 / b.width, h2 / b.height) : hx !== 0 ? w2 / b.width : h2 / b.height;
          w2 = b.width * s;
          h2 = b.height * s;
        }
        const c = nodeCenter(b);
        const aLocal = rotPt((-hx * b.width) / 2, (-hy * b.height) / 2, b.rotation);
        const anchor = { x: c.x + aLocal.x, y: c.y + aLocal.y };
        const nLocal = rotPt((-hx * w2) / 2, (-hy * h2) / 2, b.rotation);
        const c2 = { x: anchor.x - nLocal.x, y: anchor.y - nLocal.y };
        patches.set(b.id, boxPatch(b, { x: c2.x - w2 / 2, y: c2.y - h2 / 2, width: w2, height: h2 }, engine, hy !== 0));
      } else {
        const nodes = g.ids.map((id) => g.base.nodes.find((x) => x.id === id)).filter((n): n is VectorNode => !!n);
        const B = nodesBounds(nodes);
        if (!B) return;
        let sx = hx !== 0 && B.width > 0 ? Math.max(4, B.width + hx * dxs) / B.width : 1;
        let sy = hy !== 0 && B.height > 0 ? Math.max(4, B.height + hy * dys) / B.height : 1;
        if (e.shiftKey) {
          const s = hx !== 0 && hy !== 0 ? Math.max(sx, sy) : hx !== 0 ? sx : sy;
          sx = s;
          sy = s;
        }
        const ox = hx === -1 ? B.x + B.width : B.x;
        const oy = hy === -1 ? B.y + B.height : B.y;
        for (const n of nodes) {
          patches.set(
            n.id,
            boxPatch(
              n,
              {
                x: ox + (n.x - ox) * sx,
                y: oy + (n.y - oy) * sy,
                width: n.width * sx,
                height: n.height * sy,
              },
              engine,
              hy !== 0
            )
          );
        }
      }
      g.moved = true;
      const next = patchNodes(g.base, patches);
      lastSceneRef.current = next;
      onSceneChange(next, { commit: false });
    }
  };

  const endGesture = (e: React.PointerEvent<SVGSVGElement>) => {
    const g = gestureRef.current;
    gestureRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setSmartGuides([]);
    setMarquee(null);
    if (!g) return;
    if (g.kind === 'guide' || g.kind === 'newGuide') {
      finishGuide(g, e.clientX, e.clientY);
      return;
    }
    commitGesture(g);
  };

  const finishGuide = (g: Gesture, clientX: number, clientY: number) => {
    if (g.kind !== 'guide' && g.kind !== 'newGuide') return;
    const pt = toScene(clientX, clientY);
    const pos = Math.round((g.axis === 'x' ? pt.x : pt.y) * 100) / 100;
    const limit = g.axis === 'x' ? scene.width : scene.height;
    const valid = insideViewport(clientX, clientY) && pos >= 0 && pos <= limit;
    setDraftGuide(null);
    const current = lastSceneRef.current;
    if (g.kind === 'guide') {
      if (!valid) {
        onSceneChange({ ...current, guides: current.guides.filter((x) => x.id !== g.guideId) }, { commit: true });
      } else {
        onSceneChange(
          { ...current, guides: current.guides.map((x) => (x.id === g.guideId ? { ...x, position: pos } : x)) },
          { commit: true }
        );
      }
    } else if (valid && !readOnly) {
      const id = `guide_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
      onSceneChange(
        { ...current, guides: [...current.guides, { id, axis: g.axis, position: pos, kind: 'user' }] },
        { commit: true }
      );
    }
  };

  const onRulerDown = (axis: 'x' | 'y') => (e: React.PointerEvent<HTMLDivElement>) => {
    if (readOnly) return;
    e.preventDefault();
    gestureRef.current = { kind: 'newGuide', axis };
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toScene(e.clientX, e.clientY);
    setDraftGuide({ id: null, axis, position: axis === 'x' ? pt.x : pt.y, inside: false });
  };

  const onRulerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.kind !== 'newGuide') return;
    const pt = toScene(e.clientX, e.clientY);
    setDraftGuide({
      id: null,
      axis: g.axis,
      position: g.axis === 'x' ? pt.x : pt.y,
      inside: insideViewport(e.clientX, e.clientY),
    });
  };

  const onRulerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    gestureRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (g) finishGuide(g, e.clientX, e.clientY);
  };

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (readOnly) return;
    if (effectiveTool === 'pen') {
      // O 2º clique do duplo-clique já criou um vértice duplicado: descarta-o.
      setPenAnchors((prev) => prev.slice(0, Math.max(0, prev.length - 1)));
      window.setTimeout(() => finishPen(false), 0);
      return;
    }
    const el = (e.target as Element).closest('[data-role="node"]');
    const id = el?.getAttribute('data-id');
    const node = id ? scene.nodes.find((n) => n.id === id) : undefined;
    if (!node || node.locked) return;
    if (node.kind === 'text') {
      setEditingTextId(node.id);
      setTextDraft(node.text ?? '');
    } else if (node.kind === 'math') {
      onEditMath?.(node.id);
    }
  };

  const commitText = () => {
    if (!editingTextId) return;
    const id = editingTextId;
    setEditingTextId(null);
    const current = lastSceneRef.current;
    const node = current.nodes.find((n) => n.id === id);
    if (node && node.text !== textDraft) {
      onSceneChange(engine.updateNode(current, id, { text: textDraft }), { commit: true });
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') return;
    if (effectiveTool === 'pen' && penAnchors.length > 0) {
      if (e.key === 'Enter') {
        e.preventDefault();
        finishPen(false);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setPenAnchors([]);
        setPenCursor(null);
        return;
      }
    }
    if (readOnly || selectedNodes.length === 0) return;
    const step = e.shiftKey ? 10 : 1;
    const dir: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const d = dir[e.key];
    if (!d) return;
    e.preventDefault();
    const patches = new Map<string, Partial<VectorNode>>();
    for (const n of selectedNodes) patches.set(n.id, { x: n.x + d[0], y: n.y + d[1] });
    onSceneChange(patchNodes(scene, patches), { commit: true });
  };

  // ---- renderers ----------------------------------------------------------
  const bgId = 'studio-art-bg';
  const renderBackground = () => {
    const bg = scene.background;
    const secondary = bg.secondaryColor ?? bg.color;
    const grad = bg.gradient ?? {
      kind: 'linear' as const,
      angleDeg: 90,
      stops: [
        { offset: 0, color: bg.color },
        { offset: 1, color: secondary },
      ],
    };
    const ang = ((grad.angleDeg ?? 90) * Math.PI) / 180;
    return (
      <>
        <defs>
          {bg.kind === 'gradient' &&
            (grad.kind === 'radial' ? (
              <radialGradient id={bgId} cx="50%" cy="50%" r="50%">
                {grad.stops.map((s, i) => (
                  <stop key={i} offset={`${s.offset * 100}%`} stopColor={s.color} />
                ))}
              </radialGradient>
            ) : (
              <linearGradient
                id={bgId}
                x1={`${50 - 50 * Math.cos(ang)}%`}
                y1={`${50 - 50 * Math.sin(ang)}%`}
                x2={`${50 + 50 * Math.cos(ang)}%`}
                y2={`${50 + 50 * Math.sin(ang)}%`}
              >
                {grad.stops.map((s, i) => (
                  <stop key={i} offset={`${s.offset * 100}%`} stopColor={s.color} />
                ))}
              </linearGradient>
            ))}
          {(bg.kind === 'pattern' || bg.kind === 'paper') && (
            <pattern id={`${bgId}-pat`} width="24" height="24" patternUnits="userSpaceOnUse">
              {bg.kind === 'paper' || bg.patternType === 'grid' ? (
                <path d="M 24 0 L 0 0 0 24" fill="none" stroke={secondary} strokeWidth="0.6" opacity={bg.kind === 'paper' ? 0.15 : 0.6} />
              ) : bg.patternType === 'lines' ? (
                <path d="M 0 12 L 24 12" fill="none" stroke={secondary} strokeWidth="0.8" opacity="0.6" />
              ) : (
                <circle cx="12" cy="12" r="1.4" fill={secondary} opacity="0.7" />
              )}
            </pattern>
          )}
        </defs>
        <rect
          x={0}
          y={0}
          width={scene.width}
          height={scene.height}
          fill={bg.kind === 'gradient' ? `url(#${bgId})` : bg.color}
        />
        {(bg.kind === 'pattern' || bg.kind === 'paper') && (
          <rect x={0} y={0} width={scene.width} height={scene.height} fill={`url(#${bgId}-pat)`} pointerEvents="none" />
        )}
      </>
    );
  };

  const renderNodeBody = (n: VectorNode): React.ReactNode => {
    const fill = n.fillGradient ? 'none' : n.fill ?? 'none';
    const common = {
      fill,
      stroke: n.stroke ?? 'none',
      strokeWidth: n.strokeWidth ?? 0,
      strokeDasharray: n.strokeDasharray,
    };
    const cx = n.x + n.width / 2;
    const cy = n.y + n.height / 2;
    switch (n.kind) {
      case 'rect':
        return n.cornerRadii ? (
          <path d={roundedRectPath(n.x, n.y, n.width, n.height, n.cornerRadii)} {...common} />
        ) : (
          <rect x={n.x} y={n.y} width={n.width} height={n.height} rx={n.cornerRadius ?? 0} ry={n.cornerRadius ?? 0} {...common} />
        );
      case 'ellipse':
        return <ellipse cx={cx} cy={cy} rx={n.width / 2} ry={n.height / 2} {...common} />;
      case 'line':
      case 'arrow': {
        const x2 = n.x + n.width;
        const y2 = n.y + n.height;
        const w = Math.max(1, n.strokeWidth || 2);
        const ang = Math.atan2(y2 - n.y, x2 - n.x);
        const head = Math.max(8, w * 4);
        const tip = (px: number, py: number, a: number) =>
          `${fmt(px)},${fmt(py)} ${fmt(px - head * Math.cos(a - Math.PI / 6))},${fmt(py - head * Math.sin(a - Math.PI / 6))} ${fmt(px - head * Math.cos(a + Math.PI / 6))},${fmt(py - head * Math.sin(a + Math.PI / 6))}`;
        const stroke = n.stroke ?? 'currentColor';
        return (
          <g>
            <line x1={n.x} y1={n.y} x2={x2} y2={y2} stroke={stroke} strokeWidth={w} strokeDasharray={n.strokeDasharray} />
            {n.kind === 'arrow' && n.arrowEnd !== false && <polygon points={tip(x2, y2, ang)} fill={stroke} />}
            {n.kind === 'arrow' && n.arrowStart && <polygon points={tip(n.x, n.y, ang + Math.PI)} fill={stroke} />}
          </g>
        );
      }
      case 'polygon':
        return <polygon points={polygonPoints(n)} {...common} />;
      case 'star':
        return <polygon points={starPoints(n)} {...common} />;
      case 'path': {
        if (n.svgGroupPaths && n.svgGroupPaths.length > 0) {
          return (
            <g transform={`translate(${n.x} ${n.y})`}>
              {n.svgGroupPaths.map((sp, i) => (
                <path
                  key={i}
                  d={sp.d}
                  fill={sp.fill ?? fill}
                  stroke={sp.stroke ?? n.stroke ?? 'none'}
                  strokeWidth={sp.strokeWidth ?? n.strokeWidth ?? 0}
                />
              ))}
            </g>
          );
        }
        const d = n.svgPathData || (n.anchors ? anchorsToPath(n.anchors, Boolean(n.closed), n.x, n.y) : '');
        return d ? <path d={d} {...common} /> : null;
      }
      case 'text': {
        if (editingTextId === n.id) return null;
        const fs = n.fontSize ?? 24;
        const align = n.textAlign ?? 'left';
        const tx = align === 'center' ? n.x + n.width / 2 : align === 'right' ? n.x + n.width : n.x;
        const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
        return (
          <text
            fontFamily={n.fontFamily || 'Inter, system-ui, sans-serif'}
            fontSize={fs}
            fontWeight={n.fontWeight ?? 400}
            textAnchor={anchor}
            fill={n.fill ?? 'currentColor'}
          >
            {String(n.text ?? '')
              .split(/\r?\n/)
              .map((line, i) => (
                <tspan key={i} x={tx} y={n.y + fs * 0.88 + i * fs * 1.25}>
                  {line}
                </tspan>
              ))}
          </text>
        );
      }
      case 'math':
        return (
          <foreignObject x={n.x} y={n.y} width={Math.max(n.width, 8)} height={Math.max(n.height, 8)} pointerEvents="none">
            <div
              style={{ fontSize: n.fontSize ?? 24, color: n.fill ?? 'currentColor', width: '100%', height: '100%', overflow: 'hidden' }}
            >
              <StudioKaTeXSpan tex={n.latex ?? ''} />
            </div>
          </foreignObject>
        );
      case 'qrcode': {
        const fg = n.fill ?? 'currentColor';
        return (
          <g>
            {n.qrBgColor !== 'transparent' && (
              <rect x={n.x} y={n.y} width={n.width} height={n.height} fill={n.qrBgColor ?? 'none'} />
            )}
            {n.svgPathData ? (
              <g transform={`translate(${n.x} ${n.y}) scale(${n.width / 33} ${n.height / 33})`}>
                <path d={n.svgPathData} stroke={fg} strokeWidth={1} fill="none" />
              </g>
            ) : (
              <rect
                x={n.x + n.width * 0.1}
                y={n.y + n.height * 0.1}
                width={n.width * 0.8}
                height={n.height * 0.8}
                fill="none"
                stroke={fg}
                strokeDasharray="4 3"
              />
            )}
          </g>
        );
      }
      case 'chart': {
        const sub =
          n.svgGroupPaths && n.svgGroupPaths.length > 0
            ? n.svgGroupPaths
            : n.chartSpec
              ? (engine.generateChartGroup(n.chartSpec, { x: 0, y: 0, width: n.width, height: n.height }).svgGroupPaths ?? [])
              : [];
        return (
          <g transform={`translate(${n.x} ${n.y})`}>
            {n.chartSpec?.title && (
              <text x={n.width / 2} y={20} textAnchor="middle" fontSize={14} fontWeight={700} fill="currentColor">
                {n.chartSpec.title}
              </text>
            )}
            {sub.map((sp, i) => (
              <path key={i} d={sp.d} fill={sp.fill ?? 'none'} stroke={sp.stroke ?? 'none'} strokeWidth={sp.strokeWidth ?? 1} />
            ))}
          </g>
        );
      }
      case 'image': {
        const src = n.imageSrc ?? '';
        const clipId = `studio-art-clip-${n.id}`;
        return isSafeImageSrc(src) ? (
          <g>
            {n.clipMask && (
              <defs>
                <clipPath id={clipId}>
                  {n.clipMask.kind === 'ellipse' ? (
                    <ellipse cx={cx} cy={cy} rx={n.width / 2} ry={n.height / 2} />
                  ) : n.clipMask.kind === 'path' && n.clipMask.pathData ? (
                    <path d={n.clipMask.pathData} />
                  ) : (
                    <rect x={n.x} y={n.y} width={n.width} height={n.height} />
                  )}
                </clipPath>
              </defs>
            )}
            <image
              href={src}
              x={n.x}
              y={n.y}
              width={n.width}
              height={n.height}
              preserveAspectRatio="xMidYMid slice"
              clipPath={n.clipMask ? `url(#${clipId})` : undefined}
            />
          </g>
        ) : (
          <rect x={n.x} y={n.y} width={n.width} height={n.height} fill="none" stroke="currentColor" strokeDasharray="4 3" opacity={0.5} />
        );
      }
      default:
        return null;
    }
  };

  const renderNode = (n: VectorNode) => {
    if (!n.visible || hidden.has(n.id)) return null;
    const c = nodeCenter(n);
    const pad = n.kind === 'line' || n.kind === 'arrow' ? 8 / view.zoom : 0;
    const lineBox =
      n.kind === 'line' || n.kind === 'arrow'
        ? { x: Math.min(n.x, n.x + n.width) - pad, y: Math.min(n.y, n.y + n.height) - pad, w: Math.abs(n.width) + pad * 2, h: Math.abs(n.height) + pad * 2 }
        : { x: n.x, y: n.y, w: n.width, h: n.height };
    return (
      <g
        key={n.id}
        data-role="node"
        data-id={n.id}
        opacity={n.opacity}
        transform={n.rotation ? `rotate(${n.rotation} ${c.x} ${c.y})` : undefined}
        style={{ cursor: readOnly || n.locked || locked.has(n.id) ? 'default' : 'move' }}
      >
        {n.fillGradient && (
          <defs>
            <linearGradient id={`studio-art-g-${n.id}`}>
              {n.fillGradient.stops.map((s, i) => (
                <stop key={i} offset={`${s.offset * 100}%`} stopColor={s.color} />
              ))}
            </linearGradient>
          </defs>
        )}
        {n.fillGradient ? (
          <g style={{ fill: `url(#studio-art-g-${n.id})` }}>{renderNodeBody({ ...n, fill: `url(#studio-art-g-${n.id})`, fillGradient: undefined })}</g>
        ) : (
          renderNodeBody(n)
        )}
        <rect x={lineBox.x} y={lineBox.y} width={lineBox.w} height={lineBox.h} fill="transparent" />
      </g>
    );
  };

  const hs = 10 / view.zoom;
  const renderSelection = () => {
    if (readOnly || selectedNodes.length === 0 || effectiveTool === 'pen') return null;
    const single = selectedNodes.length === 1 ? selectedNodes[0] : null;
    const bounds = nodesBounds(selectedNodes);
    if (!bounds) return null;
    const frame: Box = single ? { x: single.x, y: single.y, width: single.width, height: single.height } : bounds;
    const c = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
    const isLine = !!single && (single.kind === 'line' || single.kind === 'arrow');
    const noScale = !!single && (single.kind === 'path' && !!single.svgGroupPaths?.length);
    const ids = (Object.keys(HANDLES) as HandleId[]).filter((h) => (isLine ? h === 'e' || h === 'w' : true));
    const pos = (h: HandleId): Pt => {
      const [hx, hy] = HANDLES[h];
      return { x: frame.x + ((hx + 1) / 2) * frame.width, y: frame.y + ((hy + 1) / 2) * frame.height };
    };
    return (
      <g
        data-chrome="true"
        transform={single && single.rotation ? `rotate(${single.rotation} ${c.x} ${c.y})` : undefined}
      >
        <rect
          x={frame.x}
          y={frame.y}
          width={frame.width}
          height={frame.height}
          fill="none"
          style={{ stroke: 'var(--accent-primary)' }}
          strokeWidth={1 / view.zoom}
          pointerEvents="none"
        />
        {!noScale &&
          ids.map((h) => {
            const p = pos(h);
            return (
              <rect
                key={h}
                data-role="handle"
                data-handle={h}
                x={p.x - hs / 2}
                y={p.y - hs / 2}
                width={hs}
                height={hs}
                className="fill-surface"
                style={{ stroke: 'var(--accent-primary)', cursor: `${h}-resize` }}
                strokeWidth={1.5 / view.zoom}
              />
            );
          })}
        <line
          x1={c.x}
          y1={frame.y}
          x2={c.x}
          y2={frame.y - 24 / view.zoom}
          style={{ stroke: 'var(--accent-primary)' }}
          strokeWidth={1 / view.zoom}
          pointerEvents="none"
        />
        <circle
          data-role="handle"
          data-handle="rotate"
          cx={c.x}
          cy={frame.y - 24 / view.zoom}
          r={hs * 0.6}
          className="fill-surface"
          style={{ stroke: 'var(--accent-primary)', cursor: 'grab' }}
          strokeWidth={1.5 / view.zoom}
        />
      </g>
    );
  };

  // ---- rulers -------------------------------------------------------------
  const renderRuler = (axis: 'x' | 'y') => {
    const horizontal = axis === 'x';
    const len = horizontal ? size.w : size.h;
    const factor = unitFactor(scene, unit);
    const screenPerUnit = view.zoom * factor;
    const step = niceStep(48 / Math.max(screenPerUnit, 0.0001));
    const origin = horizontal ? view.x : view.y;
    const startUnit = Math.floor((0 - origin) / screenPerUnit / step) * step;
    const endUnit = Math.ceil((len - origin) / screenPerUnit / step) * step;
    const ticks: React.ReactNode[] = [];
    for (let u = startUnit; u <= endUnit; u += step) {
      const s = origin + u * screenPerUnit;
      ticks.push(
        horizontal ? (
          <g key={u}>
            <line x1={s} y1={RULER_SIZE - 8} x2={s} y2={RULER_SIZE} stroke="currentColor" strokeWidth={1} />
            <text x={s + 3} y={10} fontSize={9} fill="currentColor">
              {Math.round(u * 100) / 100}
            </text>
          </g>
        ) : (
          <g key={u}>
            <line x1={RULER_SIZE - 8} y1={s} x2={RULER_SIZE} y2={s} stroke="currentColor" strokeWidth={1} />
            <text x={2} y={s - 3} fontSize={9} fill="currentColor">
              {Math.round(u * 100) / 100}
            </text>
          </g>
        )
      );
    }
    return (
      <div
        data-ruler={axis}
        onPointerDown={onRulerDown(axis === 'x' ? 'y' : 'x')}
        onPointerMove={onRulerMove}
        onPointerUp={onRulerUp}
        className="absolute select-none overflow-hidden border-border bg-surface text-[var(--text-muted)]"
        style={
          horizontal
            ? { left: RULER_SIZE, top: 0, right: 0, height: RULER_SIZE, borderBottomWidth: 1, cursor: 'row-resize', touchAction: 'none' }
            : { left: 0, top: RULER_SIZE, bottom: 0, width: RULER_SIZE, borderRightWidth: 1, cursor: 'col-resize', touchAction: 'none' }
        }
        aria-label={horizontal ? 'Régua horizontal: arraste para criar guia' : 'Régua vertical: arraste para criar guia'}
      >
        <svg width={horizontal ? size.w : RULER_SIZE} height={horizontal ? RULER_SIZE : size.h} pointerEvents="none">
          {ticks}
        </svg>
      </div>
    );
  };

  const toolBtn = (id: StudioArtboardTool, label: string, onClick?: () => void, disabled = false) => (
    <button
      key={id}
      type="button"
      disabled={disabled}
      onClick={onClick ?? (() => onToolChange(id))}
      aria-pressed={effectiveTool === id}
      className={`rounded border border-border px-2 py-1 text-xs transition-colors disabled:opacity-40 ${
        effectiveTool === id ? 'bg-accent-primary text-[var(--accent-primary-text)]' : 'bg-surface hover:bg-surface-hover'
      }`}
    >
      {label}
    </button>
  );

  const cursor = spaceDown || effectiveTool === 'hand' ? 'grab' : effectiveTool === 'pen' ? 'crosshair' : effectiveTool === 'eyedropper' ? 'copy' : 'default';

  const penPath = useMemo(() => {
    if (penAnchors.length === 0) return '';
    const pts = penCursor && gestureRef.current?.kind !== 'penDrag' ? [...penAnchors, { x: penCursor.x, y: penCursor.y } as BezierAnchor] : penAnchors;
    return anchorsToPath(pts, false);
  }, [penAnchors, penCursor]);

  const editingNode = editingTextId ? scene.nodes.find((n) => n.id === editingTextId) : null;
  const bleedPx = scene.bleedMm * pxPerMmOf(scene);

  return (
    <div
      ref={rootRef}
      data-studio-precision="true"
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={`relative flex h-full min-h-[280px] w-full flex-col overflow-hidden rounded-lg border border-border bg-surface-hover text-[var(--text-primary)] outline-none ${className}`}
    >
      <div className="flex flex-wrap items-center gap-1 border-b border-border bg-surface p-1" role="toolbar" aria-label="Ferramentas da prancheta">
        {toolBtn('select', 'Selecionar')}
        {toolBtn('hand', 'Mão (Espaço)')}
        {isMd && toolBtn('pen', 'Pen (Bézier)', undefined, readOnly)}
        {toolBtn('eyedropper', 'Conta-gotas', () => void runEyedropper(), readOnly)}
        <span className="mx-1 h-4 w-px bg-border" />
        <button type="button" className="rounded border border-border bg-surface px-2 py-1 text-xs hover:bg-surface-hover" onClick={() => zoomAt(1.2, size.w / 2, size.h / 2)} aria-label="Aproximar">
          +
        </button>
        <button type="button" className="rounded border border-border bg-surface px-2 py-1 text-xs hover:bg-surface-hover" onClick={() => zoomAt(1 / 1.2, size.w / 2, size.h / 2)} aria-label="Afastar">
          −
        </button>
        <button type="button" className="rounded border border-border bg-surface px-2 py-1 text-xs hover:bg-surface-hover" onClick={fit}>
          Ajustar
        </button>
        <button
          type="button"
          className="rounded border border-border bg-surface px-2 py-1 text-xs hover:bg-surface-hover"
          onClick={() => setView((v) => ({ ...v, zoom: 1, x: (size.w - scene.width) / 2, y: (size.h - scene.height) / 2 }))}
        >
          {Math.round(view.zoom * 100)}%
        </button>
        <label className="ml-auto flex items-center gap-1 text-xs text-[var(--text-secondary)]">
          Régua
          <select
            value={unit}
            onChange={(e) => setUnit(e.target.value as VectorUnit)}
            className="rounded border border-border bg-surface px-1 py-0.5 text-xs"
            aria-label="Unidade das réguas"
          >
            <option value="px">px</option>
            <option value="mm">mm</option>
            <option value="cm">cm</option>
          </select>
        </label>
        {!isMd && (
          <span className="w-full text-[10px] text-[var(--text-muted)]">
            Pen Tool disponível em telas maiores (md+). Aqui: mover, escalar, texto e cor.
          </span>
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        <div className="absolute left-0 top-0 z-10 border-b border-r border-border bg-surface" style={{ width: RULER_SIZE, height: RULER_SIZE }} />
        {renderRuler('x')}
        {renderRuler('y')}
        <div
          ref={vpRef}
          className="absolute overflow-hidden"
          style={{ left: RULER_SIZE, top: RULER_SIZE, right: 0, bottom: 0, cursor }}
        >
          <svg
            ref={svgRef}
            width="100%"
            height="100%"
            xmlns="http://www.w3.org/2000/svg"
            style={{ touchAction: 'none', display: 'block' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endGesture}
            onPointerCancel={endGesture}
            onDoubleClick={onDoubleClick}
            role="application"
            aria-label="Prancheta gráfica vetorial"
          >
            <g data-artboard-content="true" transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>
              {bleedPx > 0 && (
                <rect
                  data-chrome="true"
                  x={-bleedPx}
                  y={-bleedPx}
                  width={scene.width + bleedPx * 2}
                  height={scene.height + bleedPx * 2}
                  fill="none"
                  style={{ stroke: 'var(--accent-secondary)' }}
                  strokeWidth={1 / view.zoom}
                  strokeDasharray={`${4 / view.zoom} ${3 / view.zoom}`}
                  pointerEvents="none"
                />
              )}
              {renderBackground()}
              <g style={{ color: 'var(--text-primary)' }}>{scene.nodes.map(renderNode)}</g>

              <g data-chrome="true">
                {scene.guides.map((g) => {
                  const dragging = draftGuide?.id === g.id;
                  const pos = dragging && draftGuide ? draftGuide.position : g.position;
                  const x1 = g.axis === 'x' ? pos : -10000;
                  const x2 = g.axis === 'x' ? pos : 10000;
                  const y1 = g.axis === 'y' ? pos : -10000;
                  const y2 = g.axis === 'y' ? pos : 10000;
                  const draggable = !g.locked && (g.kind === undefined || g.kind === 'user');
                  return (
                    <g key={g.id}>
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        style={{ stroke: g.kind === 'fold' ? 'var(--accent-secondary)' : 'var(--accent-primary)', opacity: dragging && draftGuide && !draftGuide.inside ? 0.3 : 0.8 }}
                        strokeWidth={1 / view.zoom}
                        strokeDasharray={g.kind === 'user' || g.kind === undefined ? undefined : `${6 / view.zoom} ${4 / view.zoom}`}
                        pointerEvents="none"
                      />
                      {draggable && !readOnly && (
                        <line
                          data-role="guide"
                          data-id={g.id}
                          x1={x1}
                          y1={y1}
                          x2={x2}
                          y2={y2}
                          stroke="transparent"
                          strokeWidth={8 / view.zoom}
                          style={{ cursor: g.axis === 'x' ? 'col-resize' : 'row-resize' }}
                        />
                      )}
                    </g>
                  );
                })}
                {draftGuide && draftGuide.id === null && (
                  <line
                    x1={draftGuide.axis === 'x' ? draftGuide.position : -10000}
                    x2={draftGuide.axis === 'x' ? draftGuide.position : 10000}
                    y1={draftGuide.axis === 'y' ? draftGuide.position : -10000}
                    y2={draftGuide.axis === 'y' ? draftGuide.position : 10000}
                    style={{ stroke: 'var(--accent-primary)', opacity: draftGuide.inside ? 0.8 : 0.3 }}
                    strokeWidth={1 / view.zoom}
                    pointerEvents="none"
                  />
                )}
                {smartGuides.map((sg, i) => (
                  <line
                    key={`sg-${i}`}
                    x1={sg.axis === 'x' ? sg.position : -10000}
                    x2={sg.axis === 'x' ? sg.position : 10000}
                    y1={sg.axis === 'y' ? sg.position : -10000}
                    y2={sg.axis === 'y' ? sg.position : 10000}
                    style={{ stroke: 'var(--accent-secondary)' }}
                    strokeWidth={1 / view.zoom}
                    pointerEvents="none"
                  />
                ))}
                {renderSelection()}
                {marquee && (
                  <rect
                    x={marquee.x}
                    y={marquee.y}
                    width={marquee.width}
                    height={marquee.height}
                    style={{ stroke: 'var(--accent-primary)', fill: 'var(--accent-primary)', fillOpacity: 0.08 }}
                    strokeWidth={1 / view.zoom}
                    strokeDasharray={`${4 / view.zoom} ${3 / view.zoom}`}
                    pointerEvents="none"
                  />
                )}
                {penAnchors.length > 0 && (
                  <g pointerEvents="none">
                    <path d={penPath} fill="none" style={{ stroke: 'var(--accent-primary)' }} strokeWidth={2 / view.zoom} />
                    {penAnchors.map((a, i) => (
                      <g key={i}>
                        {a.outHandle && (
                          <>
                            <line x1={a.inHandle?.x ?? a.x} y1={a.inHandle?.y ?? a.y} x2={a.outHandle.x} y2={a.outHandle.y} style={{ stroke: 'var(--accent-secondary)' }} strokeWidth={1 / view.zoom} />
                            <circle cx={a.outHandle.x} cy={a.outHandle.y} r={3 / view.zoom} style={{ fill: 'var(--accent-secondary)' }} />
                            {a.inHandle && <circle cx={a.inHandle.x} cy={a.inHandle.y} r={3 / view.zoom} style={{ fill: 'var(--accent-secondary)' }} />}
                          </>
                        )}
                        <rect
                          x={a.x - 4 / view.zoom}
                          y={a.y - 4 / view.zoom}
                          width={8 / view.zoom}
                          height={8 / view.zoom}
                          className={i === 0 && penAnchors.length >= 3 ? 'fill-accent-primary' : 'fill-surface'}
                          style={{ stroke: 'var(--accent-primary)' }}
                          strokeWidth={1.5 / view.zoom}
                        />
                      </g>
                    ))}
                  </g>
                )}
              </g>

              {editingNode && (
                <foreignObject x={editingNode.x} y={editingNode.y} width={Math.max(editingNode.width, 80)} height={Math.max(editingNode.height, 40)} data-chrome="true">
                  <textarea
                    autoFocus
                    value={textDraft}
                    onChange={(e) => setTextDraft(e.target.value)}
                    onBlur={commitText}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setEditingTextId(null);
                      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        commitText();
                      }
                      e.stopPropagation();
                    }}
                    aria-label="Editar texto"
                    className="h-full w-full resize-none border border-border bg-transparent p-0 outline-none"
                    style={{
                      fontFamily: editingNode.fontFamily,
                      fontSize: editingNode.fontSize,
                      fontWeight: editingNode.fontWeight,
                      textAlign: editingNode.textAlign,
                      color: editingNode.fill,
                      lineHeight: 1.25,
                    }}
                  />
                </foreignObject>
              )}
            </g>
          </svg>

          {effectiveTool === 'pen' && penAnchors.length > 0 && (
            <div className="absolute bottom-2 left-2 flex gap-1 rounded border border-border bg-surface p-1 text-xs shadow">
              <button type="button" className="rounded bg-accent-primary px-2 py-1 text-[var(--accent-primary-text)]" onClick={() => finishPen(false)}>
                Concluir (Enter)
              </button>
              {penAnchors.length >= 3 && (
                <button type="button" className="rounded border border-border px-2 py-1 hover:bg-surface-hover" onClick={() => finishPen(true)}>
                  Fechar path
                </button>
              )}
              <button
                type="button"
                className="rounded border border-border px-2 py-1 hover:bg-surface-hover"
                onClick={() => {
                  setPenAnchors([]);
                  setPenCursor(null);
                }}
              >
                Cancelar (Esc)
              </button>
            </div>
          )}
          {notice && (
            <div role="status" className="absolute right-2 top-2 rounded border border-border bg-surface px-2 py-1 text-xs text-[var(--text-secondary)] shadow">
              {notice}
            </div>
          )}
          <div className="pointer-events-none absolute bottom-1 right-2 hidden text-[10px] text-[var(--text-muted)] md:block">
            Shift: 15° / proporção · Alt: duplicar · Espaço: pan · Ctrl+Roda: zoom
          </div>
        </div>
      </div>
    </div>
  );
}
