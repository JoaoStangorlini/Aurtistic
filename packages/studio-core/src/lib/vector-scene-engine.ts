// Este programa é um software livre (Licença AGPLv3)
// Motor Vetorial Puro da Suíte Criativa V4 (zero dependências de DOM/@/)

import type {
  BezierAnchor,
  StudioVectorScene,
  VectorAlignDirection,
  VectorChartSpec,
  VectorClippingMask,
  VectorDistributeAxis,
  VectorDpiIssue,
  VectorGroup,
  VectorGuideLine,
  VectorNode,
  VectorNodeKind,
  VectorPreflightCheck,
  VectorPreflightReport,
  VectorSceneEngineApi,
  VectorSmartGuide,
  VectorSvgSubPath,
  VectorTemplatePreset,
  VectorUnit,
} from '../types/studio-suite-contracts';

let idCounter = 0;

function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

function clampOpacity(val: number | undefined): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 1;
  return Math.max(0, Math.min(1, val));
}

function getPxPerMm(scene: StudioVectorScene): { x: number; y: number } {
  const pxPerMmX =
    scene.widthMm && scene.widthMm > 0 ? scene.width / scene.widthMm : 96 / 25.4;
  const pxPerMmY =
    scene.heightMm && scene.heightMm > 0 ? scene.height / scene.heightMm : 96 / 25.4;
  return { x: pxPerMmX, y: pxPerMmY };
}

export function createEmptyScene(opts?: {
  width?: number;
  height?: number;
  widthMm?: number;
  heightMm?: number;
  unit?: VectorUnit;
  bleedMm?: number;
  cropMarks?: boolean;
}): StudioVectorScene {
  const widthMm = opts?.widthMm ?? 210;
  const heightMm = opts?.heightMm ?? 297;
  const width = opts?.width ?? Math.round((widthMm / 25.4) * 96);
  const height = opts?.height ?? Math.round((heightMm / 25.4) * 96);

  return {
    schemaVersion: 1,
    unit: opts?.unit ?? 'mm',
    width,
    height,
    widthMm,
    heightMm,
    bleedMm: opts?.bleedMm ?? 3,
    cropMarks: opts?.cropMarks ?? false,
    background: {
      kind: 'solid',
      color: '#ffffff',
    },
    nodes: [],
    groups: [],
    guides: [],
  };
}

export function createNode(
  kind: VectorNodeKind,
  overrides?: Partial<VectorNode>
): VectorNode {
  const base: VectorNode = {
    id: overrides?.id || nextId(kind),
    kind,
    name: overrides?.name || `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`,
    x: overrides?.x ?? 80,
    y: overrides?.y ?? 80,
    width: 160,
    height: 100,
    rotation: overrides?.rotation ?? 0,
    opacity: clampOpacity(overrides?.opacity),
    visible: overrides?.visible ?? true,
    locked: overrides?.locked ?? false,
  };

  switch (kind) {
    case 'rect':
      Object.assign(base, {
        width: 180,
        height: 110,
        fill: '#2563eb',
        stroke: '#1e3a8a',
        strokeWidth: 0,
        cornerRadius: 0,
      });
      break;
    case 'ellipse':
      Object.assign(base, {
        width: 120,
        height: 120,
        fill: '#7c3aed',
        stroke: '#4c1d95',
        strokeWidth: 0,
      });
      break;
    case 'line':
      Object.assign(base, {
        width: 180,
        height: 0,
        stroke: '#0f172a',
        strokeWidth: 2,
      });
      break;
    case 'arrow':
      Object.assign(base, {
        width: 180,
        height: 0,
        stroke: '#0f172a',
        strokeWidth: 2,
        arrowStart: false,
        arrowEnd: true,
      });
      break;
    case 'polygon':
      Object.assign(base, {
        width: 120,
        height: 120,
        sides: 6,
        fill: '#10b981',
        stroke: '#065f46',
        strokeWidth: 0,
      });
      break;
    case 'star':
      Object.assign(base, {
        width: 130,
        height: 130,
        points: 5,
        innerRadiusRatio: 0.45,
        fill: '#f59e0b',
        stroke: '#b45309',
        strokeWidth: 0,
      });
      break;
    case 'path':
      Object.assign(base, {
        width: 160,
        height: 100,
        fill: 'none',
        stroke: '#0f172a',
        strokeWidth: 2,
        closed: false,
        anchors: [
          { x: 0, y: 80, cornerMode: 'smooth' as const },
          { x: 80, y: 0, cornerMode: 'smooth' as const },
          { x: 160, y: 80, cornerMode: 'smooth' as const },
        ],
      });
      break;
    case 'text':
      Object.assign(base, {
        width: 260,
        height: 48,
        text: 'Novo Texto',
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: 24,
        fontWeight: 600,
        textAlign: 'left' as const,
        fill: '#0f172a',
      });
      break;
    case 'math':
      Object.assign(base, {
        width: 220,
        height: 64,
        latex: 'E = mc^2',
        fontSize: 28,
        fill: '#0f172a',
      });
      break;
    case 'qrcode':
      Object.assign(base, {
        width: 120,
        height: 120,
        qrValue: 'https://aurtistic.com',
        qrEcc: 'M' as const,
        fill: '#000000',
        qrBgColor: '#ffffff',
      });
      break;
    case 'image':
      Object.assign(base, {
        width: 240,
        height: 180,
        fill: 'transparent',
      });
      break;
    case 'group':
      Object.assign(base, {
        width: 200,
        height: 200,
        fill: 'none',
      });
      break;
    case 'chart':
      Object.assign(base, {
        width: 360,
        height: 240,
        chartSpec: {
          chartKind: 'bar_v' as const,
          title: 'Distribuição',
          labels: ['A', 'B', 'C'],
          values: [40, 75, 55],
          showValues: true,
          showGrid: true,
        },
      });
      break;
  }

  return {
    ...base,
    ...overrides,
    id: overrides?.id || base.id,
    kind,
    opacity: clampOpacity(overrides?.opacity ?? base.opacity),
  };
}

export function updateNode(
  scene: StudioVectorScene,
  nodeId: string,
  patch: Partial<VectorNode>
): StudioVectorScene {
  return {
    ...scene,
    nodes: scene.nodes.map((node) =>
      node.id === nodeId
        ? {
            ...node,
            ...patch,
            id: node.id,
            opacity:
              patch.opacity !== undefined
                ? clampOpacity(patch.opacity)
                : node.opacity,
          }
        : node
    ),
  };
}

export function deleteNodes(
  scene: StudioVectorScene,
  nodeIds: string[]
): StudioVectorScene {
  const removeSet = new Set(nodeIds);
  const nextNodes = scene.nodes.filter((n) => !removeSet.has(n.id));
  const nextGroups = scene.groups
    .map((g) => ({
      ...g,
      nodeIds: g.nodeIds.filter((id) => !removeSet.has(id)),
    }))
    .filter((g) => g.nodeIds.length > 0);

  return {
    ...scene,
    nodes: nextNodes,
    groups: nextGroups,
  };
}

export function reorderNodes(
  scene: StudioVectorScene,
  orderedNodeIds: string[]
): StudioVectorScene {
  const byId = new Map(scene.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const reordered: VectorNode[] = [];

  for (const id of orderedNodeIds) {
    const node = byId.get(id);
    if (node && !seen.has(id)) {
      reordered.push(node);
      seen.add(id);
    }
  }
  for (const node of scene.nodes) {
    if (!seen.has(node.id)) {
      reordered.push(node);
    }
  }

  return {
    ...scene,
    nodes: reordered,
  };
}

export function groupNodes(
  scene: StudioVectorScene,
  nodeIds: string[],
  groupName?: string
): StudioVectorScene {
  const targetSet = new Set(nodeIds);
  const validIds = scene.nodes
    .filter((n) => targetSet.has(n.id))
    .map((n) => n.id);
  if (validIds.length === 0) return scene;

  const groupId = nextId('grp');
  const group: VectorGroup = {
    id: groupId,
    name: groupName?.trim() || `Grupo ${scene.groups.length + 1}`,
    nodeIds: validIds,
  };

  const validSet = new Set(validIds);
  return {
    ...scene,
    nodes: scene.nodes.map((n) =>
      validSet.has(n.id) ? { ...n, groupId } : n
    ),
    groups: [...scene.groups, group],
  };
}

export function ungroupNodes(
  scene: StudioVectorScene,
  groupId: string
): StudioVectorScene {
  const targetGroup = scene.groups.find((g) => g.id === groupId);
  if (!targetGroup) return scene;
  const memberSet = new Set(targetGroup.nodeIds);

  return {
    ...scene,
    nodes: scene.nodes.map((n) =>
      n.groupId === groupId || memberSet.has(n.id)
        ? { ...n, groupId: null }
        : n
    ),
    groups: scene.groups.filter((g) => g.id !== groupId),
  };
}

export function alignNodes(
  scene: StudioVectorScene,
  nodeIds: string[],
  direction: VectorAlignDirection
): StudioVectorScene {
  const targetSet = new Set(nodeIds);
  const selected = scene.nodes.filter((n) => targetSet.has(n.id));
  if (selected.length === 0) return scene;

  const refMinX =
    selected.length === 1
      ? 0
      : Math.min(...selected.map((n) => n.x));
  const refMaxX =
    selected.length === 1
      ? scene.width
      : Math.max(...selected.map((n) => n.x + n.width));
  const refMinY =
    selected.length === 1
      ? 0
      : Math.min(...selected.map((n) => n.y));
  const refMaxY =
    selected.length === 1
      ? scene.height
      : Math.max(...selected.map((n) => n.y + n.height));

  const refCenterX = (refMinX + refMaxX) / 2;
  const refCenterY = (refMinY + refMaxY) / 2;

  return {
    ...scene,
    nodes: scene.nodes.map((node) => {
      if (!targetSet.has(node.id)) return node;
      switch (direction) {
        case 'left':
          return { ...node, x: refMinX };
        case 'center_h':
          return { ...node, x: refCenterX - node.width / 2 };
        case 'right':
          return { ...node, x: refMaxX - node.width };
        case 'top':
          return { ...node, y: refMinY };
        case 'center_v':
          return { ...node, y: refCenterY - node.height / 2 };
        case 'bottom':
          return { ...node, y: refMaxY - node.height };
      }
    }),
  };
}

export function distributeNodes(
  scene: StudioVectorScene,
  nodeIds: string[],
  axis: VectorDistributeAxis
): StudioVectorScene {
  const targetSet = new Set(nodeIds);
  const selected = scene.nodes.filter((n) => targetSet.has(n.id));
  if (selected.length < 3) return scene;

  const sorted = [...selected].sort((a, b) =>
    axis === 'horizontal' ? a.x - b.x : a.y - b.y
  );

  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  const updates = new Map<string, { x?: number; y?: number }>();

  if (axis === 'horizontal') {
    const totalSpan = last.x + last.width - first.x;
    const sumWidths = sorted.reduce((acc, n) => acc + n.width, 0);
    const gap = (totalSpan - sumWidths) / (sorted.length - 1);
    let cursor = first.x + first.width + gap;
    for (let i = 1; i < sorted.length - 1; i++) {
      updates.set(sorted[i].id, { x: cursor });
      cursor += sorted[i].width + gap;
    }
  } else {
    const totalSpan = last.y + last.height - first.y;
    const sumHeights = sorted.reduce((acc, n) => acc + n.height, 0);
    const gap = (totalSpan - sumHeights) / (sorted.length - 1);
    let cursor = first.y + first.height + gap;
    for (let i = 1; i < sorted.length - 1; i++) {
      updates.set(sorted[i].id, { y: cursor });
      cursor += sorted[i].height + gap;
    }
  }

  return {
    ...scene,
    nodes: scene.nodes.map((node) => {
      const patch = updates.get(node.id);
      return patch ? { ...node, ...patch } : node;
    }),
  };
}

export function computeSmartGuides(
  scene: StudioVectorScene,
  movingNodeIds: string[],
  candidateDelta: { dx: number; dy: number },
  tolerancePx = 6
): { snappedDx: number; snappedDy: number; guides: VectorSmartGuide[] } {
  const movingSet = new Set(movingNodeIds);
  const moving = scene.nodes.filter((n) => movingSet.has(n.id));
  if (moving.length === 0) {
    return { snappedDx: candidateDelta.dx, snappedDy: candidateDelta.dy, guides: [] };
  }

  const minX = Math.min(...moving.map((n) => n.x)) + candidateDelta.dx;
  const maxX = Math.max(...moving.map((n) => n.x + n.width)) + candidateDelta.dx;
  const centerX = (minX + maxX) / 2;

  const minY = Math.min(...moving.map((n) => n.y)) + candidateDelta.dy;
  const maxY = Math.max(...moving.map((n) => n.y + n.height)) + candidateDelta.dy;
  const centerY = (minY + maxY) / 2;

  const xTargets: Array<{ pos: number; kind: VectorSmartGuide['kind'] }> = [
    { pos: scene.width / 2, kind: 'canvas_center' },
  ];
  const yTargets: Array<{ pos: number; kind: VectorSmartGuide['kind'] }> = [
    { pos: scene.height / 2, kind: 'canvas_center' },
  ];

  for (const guide of scene.guides) {
    const kind: VectorSmartGuide['kind'] = guide.kind === 'fold' ? 'fold' : 'edge';
    if (guide.axis === 'x') xTargets.push({ pos: guide.position, kind });
    else yTargets.push({ pos: guide.position, kind });
  }

  for (const other of scene.nodes) {
    if (movingSet.has(other.id) || !other.visible) continue;
    xTargets.push({ pos: other.x, kind: 'edge' });
    xTargets.push({ pos: other.x + other.width / 2, kind: 'center' });
    xTargets.push({ pos: other.x + other.width, kind: 'edge' });

    yTargets.push({ pos: other.y, kind: 'edge' });
    yTargets.push({ pos: other.y + other.height / 2, kind: 'center' });
    yTargets.push({ pos: other.y + other.height, kind: 'edge' });
  }

  let bestXDiff = tolerancePx + 0.001;
  let bestXSnap = 0;
  let bestXGuide: VectorSmartGuide | null = null;
  for (const candidate of [minX, centerX, maxX]) {
    for (const target of xTargets) {
      const diff = target.pos - candidate;
      if (Math.abs(diff) < Math.abs(bestXDiff)) {
        bestXDiff = diff;
        bestXSnap = diff;
        bestXGuide = { axis: 'x', position: target.pos, kind: target.kind };
      }
    }
  }

  let bestYDiff = tolerancePx + 0.001;
  let bestYSnap = 0;
  let bestYGuide: VectorSmartGuide | null = null;
  for (const candidate of [minY, centerY, maxY]) {
    for (const target of yTargets) {
      const diff = target.pos - candidate;
      if (Math.abs(diff) < Math.abs(bestYDiff)) {
        bestYDiff = diff;
        bestYSnap = diff;
        bestYGuide = { axis: 'y', position: target.pos, kind: target.kind };
      }
    }
  }

  const guides: VectorSmartGuide[] = [];
  if (bestXGuide && Math.abs(bestXDiff) <= tolerancePx) guides.push(bestXGuide);
  if (bestYGuide && Math.abs(bestYDiff) <= tolerancePx) guides.push(bestYGuide);

  return {
    snappedDx: bestXGuide ? candidateDelta.dx + bestXSnap : candidateDelta.dx,
    snappedDy: bestYGuide ? candidateDelta.dy + bestYSnap : candidateDelta.dy,
    guides,
  };
}

export function addBezierAnchor(
  anchors: BezierAnchor[],
  anchor: BezierAnchor,
  insertIndex?: number
): BezierAnchor[] {
  const next = [...anchors];
  if (
    typeof insertIndex === 'number' &&
    insertIndex >= 0 &&
    insertIndex <= next.length
  ) {
    next.splice(insertIndex, 0, anchor);
  } else {
    next.push(anchor);
  }
  return next;
}

export function updateBezierAnchor(
  anchors: BezierAnchor[],
  index: number,
  patch: Partial<BezierAnchor>
): BezierAnchor[] {
  if (index < 0 || index >= anchors.length) return anchors;
  return anchors.map((a, i) => (i === index ? { ...a, ...patch } : a));
}

export function toggleBezierAnchorMode(
  anchors: BezierAnchor[],
  index: number
): BezierAnchor[] {
  if (index < 0 || index >= anchors.length) return anchors;
  const current = anchors[index];
  const prevMode = current.cornerMode ?? 'corner';
  const nextMode: BezierAnchor['cornerMode'] =
    prevMode === 'corner'
      ? 'smooth'
      : prevMode === 'smooth'
      ? 'symmetric'
      : 'corner';

  let inHandle = current.inHandle ?? null;
  let outHandle = current.outHandle ?? null;

  if (nextMode === 'corner') {
    inHandle = null;
    outHandle = null;
  } else if (nextMode === 'smooth') {
    if (!inHandle && !outHandle) {
      inHandle = { x: current.x - 24, y: current.y };
      outHandle = { x: current.x + 24, y: current.y };
    }
  } else if (nextMode === 'symmetric') {
    const outDx = outHandle ? outHandle.x - current.x : 24;
    const outDy = outHandle ? outHandle.y - current.y : 0;
    outHandle = { x: current.x + outDx, y: current.y + outDy };
    inHandle = { x: current.x - outDx, y: current.y - outDy };
  }

  return anchors.map((a, i) =>
    i === index ? { ...a, cornerMode: nextMode, inHandle, outHandle } : a
  );
}

export function computePathBounds(anchors: BezierAnchor[]): {
  minX: number;
  minY: number;
  width: number;
  height: number;
} {
  if (!anchors || anchors.length === 0) {
    return { minX: 0, minY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includePt = (pt?: { x: number; y: number } | null) => {
    if (!pt) return;
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  };

  for (const a of anchors) {
    includePt(a);
    includePt(a.inHandle);
    includePt(a.outHandle);
  }

  return {
    minX,
    minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

export function applyClippingMask(
  scene: StudioVectorScene,
  imageNodeId: string,
  mask: VectorClippingMask | null
): StudioVectorScene {
  return {
    ...scene,
    nodes: scene.nodes.map((node) =>
      node.id === imageNodeId
        ? { ...node, clipMask: mask ?? undefined }
        : node
    ),
  };
}

function parseSvgAttr(tag: string, attrName: string): string | undefined {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(tag);
  return m ? (m[1] ?? m[2]) : undefined;
}

function isUnsafeSvgValue(val: string | undefined): boolean {
  if (!val) return false;
  const v = val.trim().toLowerCase();
  return (
    v.includes('javascript:') ||
    v.includes('vbscript:') ||
    v.includes('data:text/html') ||
    /https?:\/\//i.test(v)
  );
}

/**
 * Parser defensivo de SVG: remove <script>, <foreignObject>, atributos on*,
 * javascript: e URLs externas, extraindo viewBox + <path d="..."> com recolorização.
 */
export function importSanitizedSvg(
  svgText: string,
  options?: { overrideFill?: string; overrideStroke?: string }
): { ok: boolean; node?: VectorNode; error?: string } {
  const raw = String(svgText || '');
  if (!/<svg[\s>]/i.test(raw)) {
    return { ok: false, error: 'Conteúdo não contém elemento <svg> válido.' };
  }

  // Sanitização defensiva estrita
  let cleaned = raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<script[^>]*\/\s*>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<foreignObject[^>]*\/\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/url\(\s*['"]?\s*https?:\/\/[^)]+\)/gi, 'none');

  const svgTagMatch = /<svg\b[^>]*>/i.exec(cleaned);
  const svgTag = svgTagMatch ? svgTagMatch[0] : '';

  let width = 200;
  let height = 200;
  const vbRaw = parseSvgAttr(svgTag, 'viewBox');
  if (vbRaw) {
    const parts = vbRaw
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
      width = parts[2];
      height = parts[3];
    }
  } else {
    const wAttr = parseFloat(parseSvgAttr(svgTag, 'width') || '');
    const hAttr = parseFloat(parseSvgAttr(svgTag, 'height') || '');
    if (Number.isFinite(wAttr) && wAttr > 0) width = wAttr;
    if (Number.isFinite(hAttr) && hAttr > 0) height = hAttr;
  }

  const subPaths: VectorSvgSubPath[] = [];

  const pathTags = cleaned.match(/<path\b[^>]*>/gi) || [];
  for (const tag of pathTags) {
    const d = parseSvgAttr(tag, 'd');
    if (!d || isUnsafeSvgValue(d)) continue;
    const rawFill = parseSvgAttr(tag, 'fill');
    const rawStroke = parseSvgAttr(tag, 'stroke');
    const rawStrokeW = parseFloat(parseSvgAttr(tag, 'stroke-width') || '');

    subPaths.push({
      d: d.trim(),
      fill:
        options?.overrideFill ??
        (!isUnsafeSvgValue(rawFill) ? rawFill : undefined) ??
        '#0f172a',
      stroke:
        options?.overrideStroke ??
        (!isUnsafeSvgValue(rawStroke) ? rawStroke : undefined),
      strokeWidth: Number.isFinite(rawStrokeW) ? rawStrokeW : undefined,
    });
  }

  // Converte primitivas básicas (<rect>, <circle>) para path caso não haja <path>
  const rectTags = cleaned.match(/<rect\b[^>]*>/gi) || [];
  for (const tag of rectTags) {
    const rx = parseFloat(parseSvgAttr(tag, 'x') || '0') || 0;
    const ry = parseFloat(parseSvgAttr(tag, 'y') || '0') || 0;
    const rw = parseFloat(parseSvgAttr(tag, 'width') || '0') || 0;
    const rh = parseFloat(parseSvgAttr(tag, 'height') || '0') || 0;
    if (rw <= 0 || rh <= 0) continue;
    const d = `M ${rx} ${ry} H ${rx + rw} V ${ry + rh} H ${rx} Z`;
    const rawFill = parseSvgAttr(tag, 'fill');
    const rawStroke = parseSvgAttr(tag, 'stroke');
    subPaths.push({
      d,
      fill: options?.overrideFill ?? (!isUnsafeSvgValue(rawFill) ? rawFill : '#0f172a'),
      stroke: options?.overrideStroke ?? (!isUnsafeSvgValue(rawStroke) ? rawStroke : undefined),
    });
  }

  const circleTags = cleaned.match(/<circle\b[^>]*>/gi) || [];
  for (const tag of circleTags) {
    const cx = parseFloat(parseSvgAttr(tag, 'cx') || '0') || 0;
    const cy = parseFloat(parseSvgAttr(tag, 'cy') || '0') || 0;
    const r = parseFloat(parseSvgAttr(tag, 'r') || '0') || 0;
    if (r <= 0) continue;
    const d = `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
    const rawFill = parseSvgAttr(tag, 'fill');
    const rawStroke = parseSvgAttr(tag, 'stroke');
    subPaths.push({
      d,
      fill: options?.overrideFill ?? (!isUnsafeSvgValue(rawFill) ? rawFill : '#0f172a'),
      stroke: options?.overrideStroke ?? (!isUnsafeSvgValue(rawStroke) ? rawStroke : undefined),
    });
  }

  if (subPaths.length === 0) {
    return { ok: false, error: 'Nenhum caminho vetorial seguro (<path>) encontrado no SVG.' };
  }

  const node = createNode('path', {
    name: 'SVG Importado',
    x: 60,
    y: 60,
    width,
    height,
    fill: options?.overrideFill ?? subPaths[0].fill ?? '#0f172a',
    stroke: options?.overrideStroke ?? subPaths[0].stroke ?? 'none',
    strokeWidth: subPaths[0].strokeWidth ?? 0,
    svgPathData: subPaths[0].d,
    svgGroupPaths: subPaths,
  });

  return { ok: true, node };
}

export function generateChartGroup(
  spec: VectorChartSpec,
  options?: { x?: number; y?: number; width?: number; height?: number; palette?: string[] }
): VectorNode {
  const x = options?.x ?? 80;
  const y = options?.y ?? 80;
  const width = Math.max(120, options?.width ?? 360);
  const height = Math.max(100, options?.height ?? 240);
  const palette = options?.palette ?? spec.colors ?? [
    '#2563eb',
    '#10b981',
    '#f59e0b',
    '#8b5cf6',
    '#ef4444',
  ];

  const padL = 36;
  const padR = 16;
  const padT = spec.title ? 34 : 18;
  const padB = 30;
  const plotW = Math.max(40, width - padL - padR);
  const plotH = Math.max(40, height - padT - padB);

  const values = spec.values.length > 0 ? spec.values : [10, 20, 30];
  const maxVal = Math.max(1, ...values.map((v) => Math.abs(v)));
  const subPaths: VectorSvgSubPath[] = [];

  // Moldura sutil e eixos
  if (spec.showGrid !== false) {
    for (let i = 0; i <= 4; i++) {
      const gy = padT + (plotH * i) / 4;
      subPaths.push({
        d: `M ${padL} ${gy.toFixed(1)} H ${(padL + plotW).toFixed(1)}`,
        fill: 'none',
        stroke: '#e2e8f0',
        strokeWidth: 1,
      });
    }
  }

  subPaths.push({
    d: `M ${padL} ${padT} V ${padT + plotH} H ${padL + plotW}`,
    fill: 'none',
    stroke: '#475569',
    strokeWidth: 1.5,
  });

  if (spec.chartKind === 'bar_v') {
    const slotW = plotW / values.length;
    const barW = Math.max(6, slotW * 0.62);
    values.forEach((val, idx) => {
      const bh = (Math.max(0, val) / maxVal) * plotH;
      const bx = padL + idx * slotW + (slotW - barW) / 2;
      const by = padT + plotH - bh;
      subPaths.push({
        d: `M ${bx.toFixed(1)} ${by.toFixed(1)} H ${(bx + barW).toFixed(1)} V ${(by + bh).toFixed(1)} H ${bx.toFixed(1)} Z`,
        fill: palette[idx % palette.length],
        stroke: 'none',
      });
    });
  } else if (spec.chartKind === 'bar_h') {
    const slotH = plotH / values.length;
    const barH = Math.max(6, slotH * 0.62);
    values.forEach((val, idx) => {
      const bw = (Math.max(0, val) / maxVal) * plotW;
      const bx = padL;
      const by = padT + idx * slotH + (slotH - barH) / 2;
      subPaths.push({
        d: `M ${bx.toFixed(1)} ${by.toFixed(1)} H ${(bx + bw).toFixed(1)} V ${(by + barH).toFixed(1)} H ${bx.toFixed(1)} Z`,
        fill: palette[idx % palette.length],
        stroke: 'none',
      });
    });
  } else if (spec.chartKind === 'line') {
    const stepX = values.length > 1 ? plotW / (values.length - 1) : plotW;
    const pts = values.map((val, idx) => ({
      px: padL + idx * stepX,
      py: padT + plotH - (Math.max(0, val) / maxVal) * plotH,
    }));
    const lineD = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.px.toFixed(1)} ${p.py.toFixed(1)}`)
      .join(' ');
    subPaths.push({
      d: lineD,
      fill: 'none',
      stroke: palette[0],
      strokeWidth: 2.5,
    });
    pts.forEach((p) => {
      const r = 4;
      subPaths.push({
        d: `M ${p.px - r} ${p.py} A ${r} ${r} 0 1 0 ${p.px + r} ${p.py} A ${r} ${r} 0 1 0 ${p.px - r} ${p.py} Z`,
        fill: palette[0],
        stroke: '#ffffff',
        strokeWidth: 1.5,
      });
    });
  } else {
    // 'diagram': blocos conectados em fluxo horizontal
    const count = Math.max(2, values.length);
    const boxW = Math.min(90, (plotW - (count - 1) * 20) / count);
    const boxH = Math.min(54, plotH * 0.45);
    const cy = padT + plotH / 2;
    const gap = count > 1 ? (plotW - count * boxW) / (count - 1) : 0;
    for (let i = 0; i < count; i++) {
      const bx = padL + i * (boxW + gap);
      const by = cy - boxH / 2;
      subPaths.push({
        d: `M ${bx.toFixed(1)} ${by.toFixed(1)} H ${(bx + boxW).toFixed(1)} V ${(by + boxH).toFixed(1)} H ${bx.toFixed(1)} Z`,
        fill: palette[i % palette.length],
        stroke: '#0f172a',
        strokeWidth: 1,
      });
      if (i < count - 1) {
        const sx = bx + boxW;
        const ex = sx + gap;
        subPaths.push({
          d: `M ${sx.toFixed(1)} ${cy.toFixed(1)} H ${ex.toFixed(1)}`,
          fill: 'none',
          stroke: '#334155',
          strokeWidth: 1.8,
        });
      }
    }
  }

  return createNode('chart', {
    name: spec.title || `Gráfico (${spec.chartKind})`,
    x,
    y,
    width,
    height,
    chartSpec: spec,
    svgGroupPaths: subPaths,
  });
}

const TEMPLATES: VectorTemplatePreset[] = [
  {
    id: 'poster-a3',
    title: 'Pôster Científico A3',
    formatKey: 'A3',
    category: 'poster',
    width: 1123,
    height: 1587,
    widthMm: 297,
    heightMm: 420,
    bleedMm: 3,
    cropMarks: true,
    description: 'Pôster acadêmico A3 vertical com cabeçalho, área de gráficos, fórmula e QR Code.',
    buildScene(brandColors) {
      const primary = brandColors?.primary ?? '#1e3a8a';
      const secondary = brandColors?.secondary ?? '#0ea5e9';
      const bg = brandColors?.bg ?? '#ffffff';
      const text = brandColors?.text ?? '#0f172a';
      const scene = createEmptyScene({
        width: 1123,
        height: 1587,
        widthMm: 297,
        heightMm: 420,
        unit: 'mm',
        bleedMm: 3,
        cropMarks: true,
      });
      scene.activeTemplateId = 'poster-a3';
      scene.background = { kind: 'solid', color: bg };
      scene.nodes = [
        createNode('rect', {
          name: 'Cabeçalho',
          x: 40,
          y: 40,
          width: 1043,
          height: 220,
          fill: primary,
          cornerRadius: 16,
        }),
        createNode('text', {
          name: 'Título do Pôster',
          x: 76,
          y: 86,
          width: 960,
          height: 64,
          text: 'Título do Projeto Científico',
          fontSize: 44,
          fontWeight: 700,
          fill: '#ffffff',
        }),
        createNode('text', {
          name: 'Subtítulo / Autores',
          x: 76,
          y: 165,
          width: 960,
          height: 40,
          text: 'Autores · Instituição · Laboratório',
          fontSize: 22,
          fontWeight: 400,
          fill: '#e2e8f0',
        }),
        createNode('math', {
          name: 'Equação Principal',
          x: 76,
          y: 320,
          width: 480,
          height: 90,
          latex: '\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}',
          fontSize: 32,
          fill: text,
        }),
        generateChartGroup(
          {
            chartKind: 'bar_v',
            title: 'Resultados Experimentais',
            labels: ['Controle', 'Amostra A', 'Amostra B'],
            values: [42, 78, 91],
            colors: [primary, secondary, '#10b981'],
          },
          { x: 76, y: 460, width: 970, height: 420 }
        ),
        createNode('qrcode', {
          name: 'QR Code Artigo',
          x: 890,
          y: 1360,
          width: 150,
          height: 150,
          qrValue: 'https://aurtistic.com',
          fill: text,
        }),
      ];
      return scene;
    },
  },
  {
    id: 'poster-a4',
    title: 'Pôster A4',
    formatKey: 'A4',
    category: 'poster',
    width: 794,
    height: 1123,
    widthMm: 210,
    heightMm: 297,
    bleedMm: 3,
    cropMarks: true,
    description: 'Pôster compacto A4 pronto para impressão com sangria de 3mm.',
    buildScene(brandColors) {
      const primary = brandColors?.primary ?? '#0f172a';
      const secondary = brandColors?.secondary ?? '#3b82f6';
      const bg = brandColors?.bg ?? '#ffffff';
      const text = brandColors?.text ?? '#0f172a';
      const scene = createEmptyScene({
        width: 794,
        height: 1123,
        widthMm: 210,
        heightMm: 297,
        unit: 'mm',
        bleedMm: 3,
        cropMarks: true,
      });
      scene.activeTemplateId = 'poster-a4';
      scene.background = { kind: 'solid', color: bg };
      scene.nodes = [
        createNode('rect', {
          name: 'Faixa Superior',
          x: 36,
          y: 36,
          width: 722,
          height: 150,
          fill: primary,
          cornerRadius: 12,
        }),
        createNode('text', {
          name: 'Título A4',
          x: 64,
          y: 72,
          width: 660,
          height: 48,
          text: 'Apresentação A4',
          fontSize: 34,
          fontWeight: 700,
          fill: '#ffffff',
        }),
        createNode('rect', {
          name: 'Destaque',
          x: 36,
          y: 220,
          width: 722,
          height: 6,
          fill: secondary,
        }),
        createNode('text', {
          name: 'Resumo',
          x: 48,
          y: 260,
          width: 690,
          height: 120,
          text: 'Resumo executivo e objetivos principais do trabalho.',
          fontSize: 20,
          fontWeight: 400,
          fill: text,
        }),
      ];
      return scene;
    },
  },
  {
    id: 'panfleto-frente-verso',
    title: 'Panfleto Frente/Verso (A5)',
    formatKey: 'A5',
    category: 'panfleto',
    width: 559,
    height: 794,
    widthMm: 148,
    heightMm: 210,
    bleedMm: 3,
    cropMarks: true,
    description: 'Panfleto A5 com divisão visual Frente / Verso e área de contato.',
    buildScene(brandColors) {
      const primary = brandColors?.primary ?? '#7c3aed';
      const secondary = brandColors?.secondary ?? '#ec4899';
      const bg = brandColors?.bg ?? '#ffffff';
      const text = brandColors?.text ?? '#1e293b';
      const scene = createEmptyScene({
        width: 559,
        height: 794,
        widthMm: 148,
        heightMm: 210,
        unit: 'mm',
        bleedMm: 3,
        cropMarks: true,
      });
      scene.activeTemplateId = 'panfleto-frente-verso';
      scene.background = { kind: 'solid', color: bg };
      scene.guides = [
        { id: 'guide_fv_mid', axis: 'y', position: 397, kind: 'safe', locked: true },
      ];
      scene.nodes = [
        createNode('rect', {
          name: 'Bloco Frente',
          x: 28,
          y: 28,
          width: 503,
          height: 160,
          fill: primary,
          cornerRadius: 10,
        }),
        createNode('text', {
          name: 'Chamada Frente',
          x: 48,
          y: 68,
          width: 460,
          height: 44,
          text: 'Divulgação Científica',
          fontSize: 30,
          fontWeight: 700,
          fill: '#ffffff',
        }),
        createNode('rect', {
          name: 'Divisor Verso',
          x: 28,
          y: 420,
          width: 503,
          height: 4,
          fill: secondary,
        }),
        createNode('text', {
          name: 'Informações Verso',
          x: 40,
          y: 455,
          width: 340,
          height: 120,
          text: 'Verso: Programação, local e contatos.',
          fontSize: 18,
          fontWeight: 500,
          fill: text,
        }),
        createNode('qrcode', {
          name: 'QR Inscrição',
          x: 400,
          y: 620,
          width: 110,
          height: 110,
          qrValue: 'https://aurtistic.com',
          fill: text,
        }),
      ];
      return scene;
    },
  },
  {
    id: 'trifold-3-paineis',
    title: 'Folder Trifold 3 Painéis',
    formatKey: 'A4_LANDSCAPE',
    category: 'trifold',
    width: 1123,
    height: 794,
    widthMm: 297,
    heightMm: 210,
    bleedMm: 3,
    cropMarks: true,
    description: 'Folder A4 paisagem com 3 painéis e 2 guias de dobra (kind: fold).',
    buildScene(brandColors) {
      const primary = brandColors?.primary ?? '#0d9488';
      const secondary = brandColors?.secondary ?? '#14b8a6';
      const bg = brandColors?.bg ?? '#ffffff';
      const text = brandColors?.text ?? '#0f172a';
      const scene = createEmptyScene({
        width: 1123,
        height: 794,
        widthMm: 297,
        heightMm: 210,
        unit: 'mm',
        bleedMm: 3,
        cropMarks: true,
      });
      scene.activeTemplateId = 'trifold-3-paineis';
      scene.background = { kind: 'solid', color: bg };
      const fold1 = Math.round(1123 / 3);
      const fold2 = Math.round((1123 * 2) / 3);
      scene.guides = [
        { id: 'fold_1', axis: 'x', position: fold1, kind: 'fold', locked: true },
        { id: 'fold_2', axis: 'x', position: fold2, kind: 'fold', locked: true },
      ];
      scene.nodes = [
        createNode('rect', {
          name: 'Painel 1 — Cabeçalho',
          x: 32,
          y: 36,
          width: fold1 - 64,
          height: 120,
          fill: primary,
          cornerRadius: 8,
        }),
        createNode('text', {
          name: 'Painel 1 — Título',
          x: 48,
          y: 72,
          width: fold1 - 96,
          height: 44,
          text: 'Introdução',
          fontSize: 26,
          fontWeight: 700,
          fill: '#ffffff',
        }),
        createNode('text', {
          name: 'Painel 2 — Conteúdo',
          x: fold1 + 36,
          y: 64,
          width: fold1 - 72,
          height: 60,
          text: 'Metodologia & Dados',
          fontSize: 24,
          fontWeight: 700,
          fill: primary,
        }),
        createNode('rect', {
          name: 'Painel 3 — Destaque',
          x: fold2 + 32,
          y: 36,
          width: fold1 - 64,
          height: 120,
          fill: secondary,
          cornerRadius: 8,
        }),
        createNode('text', {
          name: 'Painel 3 — Contato',
          x: fold2 + 48,
          y: 72,
          width: fold1 - 96,
          height: 44,
          text: 'Capa / Contato',
          fontSize: 26,
          fontWeight: 700,
          fill: text,
        }),
      ];
      return scene;
    },
  },
  {
    id: 'cartaz-a3',
    title: 'Cartaz de Evento',
    formatKey: 'CARTAZ_320x450',
    category: 'cartaz',
    width: 1209,
    height: 1701,
    widthMm: 320,
    heightMm: 450,
    bleedMm: 3,
    cropMarks: true,
    description: 'Cartaz de alto impacto visual com tipografia grande e sangria 3mm.',
    buildScene(brandColors) {
      const primary = brandColors?.primary ?? '#dc2626';
      const secondary = brandColors?.secondary ?? '#f59e0b';
      const bg = brandColors?.bg ?? '#0f172a';
      const scene = createEmptyScene({
        width: 1209,
        height: 1701,
        widthMm: 320,
        heightMm: 450,
        unit: 'mm',
        bleedMm: 3,
        cropMarks: true,
      });
      scene.activeTemplateId = 'cartaz-a3';
      scene.background = { kind: 'solid', color: bg };
      scene.nodes = [
        createNode('ellipse', {
          name: 'Orbe Decorativo',
          x: 780,
          y: 120,
          width: 340,
          height: 340,
          fill: secondary,
          opacity: 0.85,
        }),
        createNode('rect', {
          name: 'Faixa Evento',
          x: 64,
          y: 180,
          width: 1080,
          height: 180,
          fill: primary,
          cornerRadius: 16,
        }),
        createNode('text', {
          name: 'Título Cartaz',
          x: 96,
          y: 230,
          width: 1000,
          height: 70,
          text: 'SEMANA DE CIÊNCIA & ARTE',
          fontSize: 52,
          fontWeight: 800,
          fill: '#ffffff',
        }),
      ];
      return scene;
    },
  },
  {
    id: 'carrossel-1080',
    title: 'Carrossel Social 1:1',
    formatKey: 'SQUARE_1080',
    category: 'carrossel',
    width: 1080,
    height: 1080,
    widthMm: 285.75,
    heightMm: 285.75,
    bleedMm: 0,
    cropMarks: false,
    description: 'Card quadrado 1080x1080px para carrosséis digitais.',
    buildScene(brandColors) {
      const primary = brandColors?.primary ?? '#4f46e5';
      const secondary = brandColors?.secondary ?? '#06b6d4';
      const bg = brandColors?.bg ?? '#f8fafc';
      const text = brandColors?.text ?? '#0f172a';
      const scene = createEmptyScene({
        width: 1080,
        height: 1080,
        widthMm: 285.75,
        heightMm: 285.75,
        unit: 'px',
        bleedMm: 0,
        cropMarks: false,
      });
      scene.activeTemplateId = 'carrossel-1080';
      scene.background = { kind: 'solid', color: bg };
      scene.nodes = [
        createNode('rect', {
          name: 'Barra Lateral',
          x: 48,
          y: 48,
          width: 16,
          height: 984,
          fill: primary,
          cornerRadius: 8,
        }),
        createNode('text', {
          name: 'Slide Título',
          x: 100,
          y: 120,
          width: 880,
          height: 80,
          text: '01 · Conceito Principal',
          fontSize: 48,
          fontWeight: 700,
          fill: text,
        }),
        createNode('rect', {
          name: 'Badge',
          x: 100,
          y: 230,
          width: 240,
          height: 44,
          fill: secondary,
          cornerRadius: 22,
        }),
      ];
      return scene;
    },
  },
];

export function listTemplates(): VectorTemplatePreset[] {
  return TEMPLATES;
}

export function applyTemplate(
  presetId: string,
  brandColors?: { primary: string; secondary: string; bg?: string; text?: string }
): StudioVectorScene {
  const preset = TEMPLATES.find((t) => t.id === presetId);
  if (!preset) {
    throw new Error(`Template não encontrado: ${presetId}`);
  }
  return preset.buildScene(brandColors);
}

export function inspectSceneDpi(
  scene: StudioVectorScene,
  minDpi = 150
): VectorDpiIssue[] {
  const { x: pxPerMmX, y: pxPerMmY } = getPxPerMm(scene);
  const issues: VectorDpiIssue[] = [];

  for (const node of scene.nodes) {
    if (node.kind !== 'image' || !node.visible) continue;
    if (!node.naturalWidth || !node.naturalHeight || node.width <= 0 || node.height <= 0) {
      continue;
    }
    const widthInches = node.width / pxPerMmX / 25.4;
    const heightInches = node.height / pxPerMmY / 25.4;
    if (widthInches <= 0 || heightInches <= 0) continue;

    const dpiX = node.naturalWidth / widthInches;
    const dpiY = node.naturalHeight / heightInches;
    const effectiveDpi = Math.round(Math.min(dpiX, dpiY));

    if (effectiveDpi < minDpi) {
      issues.push({
        nodeId: node.id,
        nodeName: node.name,
        effectiveDpi,
        requiredDpi: minDpi,
        naturalWidth: node.naturalWidth,
        naturalHeight: node.naturalHeight,
      });
    }
  }

  return issues;
}

export function runPreflight(
  scene: StudioVectorScene,
  minDpi = 150
): VectorPreflightReport {
  const checks: VectorPreflightCheck[] = [];
  const bleedActive = scene.bleedMm >= 3;

  checks.push({
    id: 'bleed-3mm',
    label: 'Sangria de impressão (3mm)',
    status: bleedActive ? 'pass' : 'warn',
    detail: bleedActive
      ? `Sangria configurada em ${scene.bleedMm}mm.`
      : `Sangria atual (${scene.bleedMm}mm) é inferior ao recomendado de 3mm.`,
  });

  const dpiIssues = inspectSceneDpi(scene, minDpi);
  if (dpiIssues.length === 0) {
    checks.push({
      id: 'image-dpi',
      label: `Resolução de imagens (>= ${minDpi} DPI)`,
      status: 'pass',
      detail: 'Todas as imagens possuem resolução adequada para impressão.',
    });
  } else {
    for (const issue of dpiIssues) {
      checks.push({
        id: `dpi-${issue.nodeId}`,
        label: `Baixa resolução: ${issue.nodeName}`,
        status: issue.effectiveDpi < 96 ? 'fail' : 'warn',
        detail: `${issue.effectiveDpi} DPI efetivo (mínimo recomendado: ${issue.requiredDpi} DPI).`,
        nodeId: issue.nodeId,
      });
    }
  }

  const { x: pxPerMmX, y: pxPerMmY } = getPxPerMm(scene);
  const safeMarginX = 5 * pxPerMmX;
  const safeMarginY = 5 * pxPerMmY;
  const criticalKinds = new Set<VectorNodeKind>(['text', 'math', 'qrcode']);
  const foldGuides = scene.guides.filter((g) => g.kind === 'fold');

  let edgeProximityCount = 0;
  for (const node of scene.nodes) {
    if (!node.visible || !criticalKinds.has(node.kind)) continue;

    const nearLeft = node.x < safeMarginX;
    const nearRight = node.x + node.width > scene.width - safeMarginX;
    const nearTop = node.y < safeMarginY;
    const nearBottom = node.y + node.height > scene.height - safeMarginY;

    let nearFold = false;
    for (const fg of foldGuides) {
      if (fg.axis === 'x') {
        const distLeft = Math.abs(node.x - fg.position);
        const distRight = Math.abs(node.x + node.width - fg.position);
        const crosses = node.x < fg.position && node.x + node.width > fg.position;
        if (crosses || distLeft < safeMarginX || distRight < safeMarginX) {
          nearFold = true;
          break;
        }
      } else {
        const distTop = Math.abs(node.y - fg.position);
        const distBot = Math.abs(node.y + node.height - fg.position);
        const crosses = node.y < fg.position && node.y + node.height > fg.position;
        if (crosses || distTop < safeMarginY || distBot < safeMarginY) {
          nearFold = true;
          break;
        }
      }
    }

    if (nearLeft || nearRight || nearTop || nearBottom || nearFold) {
      edgeProximityCount += 1;
      checks.push({
        id: `safe-zone-${node.id}`,
        label: `Zona de corte/dobra: ${node.name}`,
        status: 'warn',
        detail: nearFold
          ? 'Elemento crítico a menos de 5mm de uma linha de dobra.'
          : 'Elemento crítico a menos de 5mm da borda de corte.',
        nodeId: node.id,
      });
    }
  }

  if (edgeProximityCount === 0) {
    checks.push({
      id: 'safe-zone',
      label: 'Margem de segurança (5mm)',
      status: 'pass',
      detail: 'Nenhum texto, fórmula ou QR Code está na zona de corte/dobra.',
    });
  }

  const hasErrors = checks.some((c) => c.status === 'fail');
  const hasWarnings = checks.some((c) => c.status === 'warn');

  return {
    ok: !hasErrors && !hasWarnings,
    hasWarnings,
    bleedActive,
    lowDpiCount: dpiIssues.length,
    edgeProximityCount,
    checks,
  };
}

export const vectorSceneEngine: VectorSceneEngineApi = {
  createEmptyScene,
  createNode,
  updateNode,
  deleteNodes,
  reorderNodes,
  groupNodes,
  ungroupNodes,
  alignNodes,
  distributeNodes,
  computeSmartGuides,
  addBezierAnchor,
  updateBezierAnchor,
  toggleBezierAnchorMode,
  computePathBounds,
  applyClippingMask,
  importSanitizedSvg,
  generateChartGroup,
  listTemplates,
  applyTemplate,
  inspectSceneDpi,
  runPreflight,
};
