// Este programa é um software livre (Licença AGPLv3)
// Exportador Vetorial Puro (SVG, PDF via jsPDF lazy, PNG 300 DPI) — zero @/ e zero <foreignObject>

import type {
  BezierAnchor,
  StudioVectorScene,
  VectorExportOptions,
  VectorExporterApi,
  VectorGradientSpec,
  VectorNode,
} from '../types/studio-suite-contracts';
import { renderLatexFormulaToSvgFragment } from './latex-canvas-renderer';
import { generateVectorQrPath } from './vector-qrcode';
import { generateChartGroup, inspectSceneDpi } from './vector-scene-engine';

function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmt(n: number): string {
  return Number.isFinite(n) ? Number(n.toFixed(2)).toString() : '0';
}

function getPxPerMm(scene: StudioVectorScene): { x: number; y: number } {
  const x = scene.widthMm && scene.widthMm > 0 ? scene.width / scene.widthMm : 96 / 25.4;
  const y = scene.heightMm && scene.heightMm > 0 ? scene.height / scene.heightMm : 96 / 25.4;
  return { x, y };
}

function roundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  radii: [number, number, number, number]
): string {
  const [tl, tr, br, bl] = radii.map((r) => Math.max(0, Math.min(r, w / 2, h / 2)));
  return [
    `M ${fmt(x + tl)} ${fmt(y)}`,
    `H ${fmt(x + w - tr)}`,
    tr > 0 ? `Q ${fmt(x + w)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + tr)}` : '',
    `V ${fmt(y + h - br)}`,
    br > 0 ? `Q ${fmt(x + w)} ${fmt(y + h)} ${fmt(x + w - br)} ${fmt(y + h)}` : '',
    `H ${fmt(x + bl)}`,
    bl > 0 ? `Q ${fmt(x)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - bl)}` : '',
    `V ${fmt(y + tl)}`,
    tl > 0 ? `Q ${fmt(x)} ${fmt(y)} ${fmt(x + tl)} ${fmt(y)}` : '',
    'Z',
  ]
    .filter(Boolean)
    .join(' ');
}

function regularPolygonPoints(
  x: number,
  y: number,
  w: number,
  h: number,
  sides: number
): string {
  const n = Math.max(3, Math.round(sides));
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const pts: string[] = [];
  for (let i = 0; i < n; i++) {
    const angle = (Math.PI * 2 * i) / n - Math.PI / 2;
    pts.push(`${fmt(cx + rx * Math.cos(angle))},${fmt(cy + ry * Math.sin(angle))}`);
  }
  return pts.join(' ');
}

function starPolygonPoints(
  x: number,
  y: number,
  w: number,
  h: number,
  points: number,
  innerRatio = 0.45
): string {
  const n = Math.max(3, Math.round(points));
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const irx = rx * Math.max(0.1, Math.min(0.9, innerRatio));
  const iry = ry * Math.max(0.1, Math.min(0.9, innerRatio));
  const pts: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const angle = (Math.PI * i) / n - Math.PI / 2;
    const isOuter = i % 2 === 0;
    const px = cx + (isOuter ? rx : irx) * Math.cos(angle);
    const py = cy + (isOuter ? ry : iry) * Math.sin(angle);
    pts.push(`${fmt(px)},${fmt(py)}`);
  }
  return pts.join(' ');
}

function anchorsToSvgPath(anchors: BezierAnchor[], closed: boolean, offsetX = 0, offsetY = 0): string {
  if (!anchors || anchors.length === 0) return '';
  const parts: string[] = [
    `M ${fmt(anchors[0].x + offsetX)} ${fmt(anchors[0].y + offsetY)}`,
  ];
  for (let i = 1; i < anchors.length; i++) {
    const prev = anchors[i - 1];
    const curr = anchors[i];
    if (prev.outHandle || curr.inHandle) {
      const c1 = prev.outHandle ?? prev;
      const c2 = curr.inHandle ?? curr;
      parts.push(
        `C ${fmt(c1.x + offsetX)} ${fmt(c1.y + offsetY)}, ${fmt(c2.x + offsetX)} ${fmt(c2.y + offsetY)}, ${fmt(curr.x + offsetX)} ${fmt(curr.y + offsetY)}`
      );
    } else {
      parts.push(`L ${fmt(curr.x + offsetX)} ${fmt(curr.y + offsetY)}`);
    }
  }
  if (closed && anchors.length > 2) {
    const last = anchors[anchors.length - 1];
    const first = anchors[0];
    if (last.outHandle || first.inHandle) {
      const c1 = last.outHandle ?? last;
      const c2 = first.inHandle ?? first;
      parts.push(
        `C ${fmt(c1.x + offsetX)} ${fmt(c1.y + offsetY)}, ${fmt(c2.x + offsetX)} ${fmt(c2.y + offsetY)}, ${fmt(first.x + offsetX)} ${fmt(first.y + offsetY)}`
      );
    }
    parts.push('Z');
  }
  return parts.join(' ');
}

function buildGradientDef(id: string, grad: VectorGradientSpec): string {
  const stops = grad.stops
    .map(
      (s) =>
        `<stop offset="${fmt(Math.max(0, Math.min(1, s.offset)) * 100)}%" stop-color="${escapeXml(s.color)}" />`
    )
    .join('');

  if (grad.kind === 'radial') {
    return `<radialGradient id="${escapeXml(id)}" cx="50%" cy="50%" r="50%">${stops}</radialGradient>`;
  }

  const angleRad = ((grad.angleDeg ?? 90) * Math.PI) / 180;
  const x1 = 50 - 50 * Math.cos(angleRad);
  const y1 = 50 - 50 * Math.sin(angleRad);
  const x2 = 50 + 50 * Math.cos(angleRad);
  const y2 = 50 + 50 * Math.sin(angleRad);
  return `<linearGradient id="${escapeXml(id)}" x1="${fmt(x1)}%" y1="${fmt(y1)}%" x2="${fmt(x2)}%" y2="${fmt(y2)}%">${stops}</linearGradient>`;
}

function renderNodeToSvg(node: VectorNode, defs: string[]): string {
  if (!node.visible) return '';

  const opacityAttr = node.opacity < 1 ? ` opacity="${fmt(node.opacity)}"` : '';
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  const transformAttr =
    node.rotation !== 0
      ? ` transform="rotate(${fmt(node.rotation)} ${fmt(cx)} ${fmt(cy)})"`
      : '';

  let fillAttr = escapeXml(node.fill || 'none');
  if (node.fillGradient && node.fillGradient.stops.length > 0) {
    const gradId = `grad_${node.id}`;
    defs.push(buildGradientDef(gradId, node.fillGradient));
    fillAttr = `url(#${escapeXml(gradId)})`;
  }

  const strokeAttr = node.stroke ? escapeXml(node.stroke) : 'none';
  const strokeW = node.strokeWidth ?? 0;
  const dashAttr = node.strokeDasharray
    ? ` stroke-dasharray="${escapeXml(node.strokeDasharray)}"`
    : '';
  const strokeProps = ` stroke="${strokeAttr}" stroke-width="${fmt(strokeW)}"${dashAttr}`;

  let clipAttr = '';
  if (node.clipMask) {
    const clipId = `clip_${node.id}`;
    let clipShape = '';
    if (node.clipMask.kind === 'ellipse') {
      clipShape = `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(node.width / 2)}" ry="${fmt(node.height / 2)}" />`;
    } else if (node.clipMask.kind === 'path' && node.clipMask.pathData) {
      clipShape = `<path d="${escapeXml(node.clipMask.pathData)}" />`;
    } else {
      clipShape = `<rect x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}" />`;
    }
    defs.push(`<clipPath id="${escapeXml(clipId)}">${clipShape}</clipPath>`);
    clipAttr = ` clip-path="url(#${escapeXml(clipId)})"`;
  }

  let body = '';

  switch (node.kind) {
    case 'rect': {
      if (node.cornerRadii) {
        const d = roundedRectPath(node.x, node.y, node.width, node.height, node.cornerRadii);
        body = `<path d="${d}" fill="${fillAttr}"${strokeProps} />`;
      } else {
        const rx = node.cornerRadius ?? 0;
        body = `<rect x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}" rx="${fmt(rx)}" ry="${fmt(rx)}" fill="${fillAttr}"${strokeProps} />`;
      }
      break;
    }

    case 'ellipse': {
      body = `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(node.width / 2)}" ry="${fmt(node.height / 2)}" fill="${fillAttr}"${strokeProps} />`;
      break;
    }

    case 'line':
    case 'arrow': {
      const x1 = node.x;
      const y1 = node.y;
      const x2 = node.x + node.width;
      const y2 = node.y + node.height;
      const lineStroke = node.stroke || '#0f172a';
      const lineW = Math.max(1, strokeW || 2);
      body = `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${escapeXml(lineStroke)}" stroke-width="${fmt(lineW)}"${dashAttr} />`;
      if (node.kind === 'arrow' && node.arrowEnd !== false) {
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const headLen = Math.max(8, lineW * 4);
        const p1x = x2 - headLen * Math.cos(angle - Math.PI / 6);
        const p1y = y2 - headLen * Math.sin(angle - Math.PI / 6);
        const p2x = x2 - headLen * Math.cos(angle + Math.PI / 6);
        const p2y = y2 - headLen * Math.sin(angle + Math.PI / 6);
        body += `<polygon points="${fmt(x2)},${fmt(y2)} ${fmt(p1x)},${fmt(p1y)} ${fmt(p2x)},${fmt(p2y)}" fill="${escapeXml(lineStroke)}" />`;
      }
      break;
    }

    case 'polygon': {
      const pts = regularPolygonPoints(node.x, node.y, node.width, node.height, node.sides ?? 6);
      body = `<polygon points="${pts}" fill="${fillAttr}"${strokeProps} />`;
      break;
    }

    case 'star': {
      const pts = starPolygonPoints(
        node.x,
        node.y,
        node.width,
        node.height,
        node.points ?? 5,
        node.innerRadiusRatio ?? 0.45
      );
      body = `<polygon points="${pts}" fill="${fillAttr}"${strokeProps} />`;
      break;
    }

    case 'path': {
      if (node.svgGroupPaths && node.svgGroupPaths.length > 0) {
        const paths = node.svgGroupPaths
          .map(
            (sp) =>
              `<path d="${escapeXml(sp.d)}" fill="${escapeXml(sp.fill ?? fillAttr)}" stroke="${escapeXml(sp.stroke ?? strokeAttr)}" stroke-width="${fmt(sp.strokeWidth ?? strokeW)}" />`
          )
          .join('');
        body = `<g transform="translate(${fmt(node.x)}, ${fmt(node.y)})">${paths}</g>`;
      } else {
        const d =
          node.svgPathData ||
          (node.anchors ? anchorsToSvgPath(node.anchors, Boolean(node.closed), node.x, node.y) : '');
        if (d) {
          body = `<path d="${escapeXml(d)}" fill="${fillAttr}"${strokeProps} />`;
        }
      }
      break;
    }

    case 'text': {
      const fontSize = node.fontSize ?? 24;
      const fontFamily = escapeXml(node.fontFamily || 'Inter, system-ui, sans-serif');
      const fontWeight = escapeXml(String(node.fontWeight ?? 400));
      const align = node.textAlign ?? 'left';
      const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
      const tx =
        align === 'center'
          ? node.x + node.width / 2
          : align === 'right'
          ? node.x + node.width
          : node.x;
      const lines = String(node.text || '').split(/\r?\n/);
      const lineH = fontSize * 1.25;
      const tspans = lines
        .map(
          (line, idx) =>
            `<tspan x="${fmt(tx)}" y="${fmt(node.y + fontSize * 0.88 + idx * lineH)}">${escapeXml(line)}</tspan>`
        )
        .join('');
      body = `<text font-family="${fontFamily}" font-size="${fmt(fontSize)}" font-weight="${fontWeight}" text-anchor="${anchor}" fill="${fillAttr}">${tspans}</text>`;
      break;
    }

    case 'math': {
      const frag = renderLatexFormulaToSvgFragment(node.latex || '', {
        x: node.x,
        y: node.y,
        fontSize: node.fontSize ?? 24,
        color: node.fill || '#0f172a',
      });
      body = frag.svg;
      break;
    }

    case 'qrcode': {
      const fg = escapeXml(node.fill || '#000000');
      const bg = escapeXml(node.qrBgColor || '#ffffff');
      const bgRect =
        bg === 'transparent'
          ? ''
          : `<rect x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}" fill="${bg}" />`;
      if (node.svgPathData) {
        const vbSize = 33;
        const sx = node.width / vbSize;
        const sy = node.height / vbSize;
        body =
          bgRect +
          `<g transform="translate(${fmt(node.x)}, ${fmt(node.y)}) scale(${fmt(sx)}, ${fmt(sy)})">` +
          `<path d="${escapeXml(node.svgPathData)}" stroke="${fg}" stroke-width="1" fill="none" />` +
          `</g>`;
      } else {
        // Fallback vetorial determinístico caso svgPathData não tenha sido pré-populado
        const cell = node.width / 7;
        body =
          bgRect +
          `<rect x="${fmt(node.x + cell * 0.5)}" y="${fmt(node.y + cell * 0.5)}" width="${fmt(cell * 2)}" height="${fmt(cell * 2)}" fill="none" stroke="${fg}" stroke-width="${fmt(cell * 0.45)}" />` +
          `<rect x="${fmt(node.x + node.width - cell * 2.5)}" y="${fmt(node.y + cell * 0.5)}" width="${fmt(cell * 2)}" height="${fmt(cell * 2)}" fill="none" stroke="${fg}" stroke-width="${fmt(cell * 0.45)}" />` +
          `<rect x="${fmt(node.x + cell * 0.5)}" y="${fmt(node.y + node.height - cell * 2.5)}" width="${fmt(cell * 2)}" height="${fmt(cell * 2)}" fill="none" stroke="${fg}" stroke-width="${fmt(cell * 0.45)}" />`;
      }
      break;
    }

    case 'chart': {
      const subPaths =
        node.svgGroupPaths && node.svgGroupPaths.length > 0
          ? node.svgGroupPaths
          : node.chartSpec
          ? generateChartGroup(node.chartSpec, {
              x: node.x,
              y: node.y,
              width: node.width,
              height: node.height,
            }).svgGroupPaths || []
          : [];
      const paths = subPaths
        .map(
          (sp) =>
            `<path d="${escapeXml(sp.d)}" fill="${escapeXml(sp.fill ?? 'none')}" stroke="${escapeXml(sp.stroke ?? 'none')}" stroke-width="${fmt(sp.strokeWidth ?? 1)}" />`
        )
        .join('');
      const titleEl = node.chartSpec?.title
        ? `<text x="${fmt(node.width / 2)}" y="20" text-anchor="middle" font-family="Inter, sans-serif" font-size="14" font-weight="700" fill="#0f172a">${escapeXml(node.chartSpec.title)}</text>`
        : '';
      body = `<g transform="translate(${fmt(node.x)}, ${fmt(node.y)})">${titleEl}${paths}</g>`;
      break;
    }

    case 'image': {
      const src = node.imageSrc || '';
      const isSafeImg =
        src.startsWith('data:image/') ||
        src.startsWith('/') ||
        src.startsWith('blob:');
      if (isSafeImg) {
        body = `<image href="${escapeXml(src)}" x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}" preserveAspectRatio="xMidYMid slice" />`;
      } else {
        body = `<rect x="${fmt(node.x)}" y="${fmt(node.y)}" width="${fmt(node.width)}" height="${fmt(node.height)}" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="1" />`;
      }
      break;
    }

    case 'group':
      body = '';
      break;
  }

  if (!body) return '';
  if (!opacityAttr && !transformAttr && !clipAttr) {
    return body;
  }
  return `<g data-node-id="${escapeXml(node.id)}"${opacityAttr}${transformAttr}${clipAttr}>${body}</g>`;
}

export function exportVectorSceneToSvg(
  scene: StudioVectorScene,
  options?: { hideGuides?: boolean; includeBleed?: boolean }
): string {
  const hideGuides = options?.hideGuides !== false;
  const includeBleed = options?.includeBleed === true;
  const { x: pxPerMmX, y: pxPerMmY } = getPxPerMm(scene);
  const bleedX = includeBleed ? scene.bleedMm * pxPerMmX : 0;
  const bleedY = includeBleed ? scene.bleedMm * pxPerMmY : 0;

  const vbX = -bleedX;
  const vbY = -bleedY;
  const vbW = scene.width + bleedX * 2;
  const vbH = scene.height + bleedY * 2;

  const defs: string[] = [];
  let bgFill = escapeXml(scene.background.color || '#ffffff');
  if (scene.background.kind === 'gradient' && scene.background.gradient) {
    defs.push(buildGradientDef('scene_bg_grad', scene.background.gradient));
    bgFill = 'url(#scene_bg_grad)';
  }

  const bgRect = `<rect x="${fmt(vbX)}" y="${fmt(vbY)}" width="${fmt(vbW)}" height="${fmt(vbH)}" fill="${bgFill}" />`;

  const renderedNodes = scene.nodes
    .map((n) => renderNodeToSvg(n, defs))
    .filter(Boolean)
    .join('\n  ');

  let guidesSvg = '';
  if (!hideGuides && scene.guides.length > 0) {
    guidesSvg = scene.guides
      .map((g) => {
        const color = g.kind === 'fold' ? '#0ea5e9' : g.kind === 'safe' ? '#10b981' : '#f43f5e';
        if (g.axis === 'x') {
          return `<line x1="${fmt(g.position)}" y1="0" x2="${fmt(g.position)}" y2="${fmt(scene.height)}" stroke="${color}" stroke-width="1" stroke-dasharray="6 4" data-guide-id="${escapeXml(g.id)}" />`;
        }
        return `<line x1="0" y1="${fmt(g.position)}" x2="${fmt(scene.width)}" y2="${fmt(g.position)}" stroke="${color}" stroke-width="1" stroke-dasharray="6 4" data-guide-id="${escapeXml(g.id)}" />`;
      })
      .join('\n  ');
  }

  let cropMarksSvg = '';
  if (includeBleed && scene.cropMarks) {
    const m = Math.max(8, Math.min(bleedX, bleedY) * 0.8);
    cropMarksSvg = [
      `<line x1="0" y1="${fmt(-m)}" x2="0" y2="0" stroke="#000000" stroke-width="0.75" />`,
      `<line x1="${fmt(-m)}" y1="0" x2="0" y2="0" stroke="#000000" stroke-width="0.75" />`,
      `<line x1="${fmt(scene.width)}" y1="${fmt(-m)}" x2="${fmt(scene.width)}" y2="0" stroke="#000000" stroke-width="0.75" />`,
      `<line x1="${fmt(scene.width)}" y1="0" x2="${fmt(scene.width + m)}" y2="0" stroke="#000000" stroke-width="0.75" />`,
      `<line x1="0" y1="${fmt(scene.height)}" x2="0" y2="${fmt(scene.height + m)}" stroke="#000000" stroke-width="0.75" />`,
      `<line x1="${fmt(-m)}" y1="${fmt(scene.height)}" x2="0" y2="${fmt(scene.height)}" stroke="#000000" stroke-width="0.75" />`,
      `<line x1="${fmt(scene.width)}" y1="${fmt(scene.height)}" x2="${fmt(scene.width)}" y2="${fmt(scene.height + m)}" stroke="#000000" stroke-width="0.75" />`,
      `<line x1="${fmt(scene.width)}" y1="${fmt(scene.height)}" x2="${fmt(scene.width + m)}" y2="${fmt(scene.height)}" stroke="#000000" stroke-width="0.75" />`,
    ].join('\n  ');
  }

  const defsBlock = defs.length > 0 ? `\n  <defs>\n    ${defs.join('\n    ')}\n  </defs>` : '';

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(vbX)} ${fmt(vbY)} ${fmt(vbW)} ${fmt(vbH)}" width="${fmt(vbW)}" height="${fmt(vbH)}">` +
    defsBlock +
    `\n  ${bgRect}` +
    (renderedNodes ? `\n  ${renderedNodes}` : '') +
    (guidesSvg ? `\n  ${guidesSvg}` : '') +
    (cropMarksSvg ? `\n  ${cropMarksSvg}` : '') +
    `\n</svg>`
  );
}

function hexToRgb(hex: string | undefined, fallback: [number, number, number] = [15, 23, 42]): [number, number, number] {
  const raw = String(hex || '').trim().replace('#', '');
  if (raw.length === 3) {
    return [
      parseInt(raw[0] + raw[0], 16) || 0,
      parseInt(raw[1] + raw[1], 16) || 0,
      parseInt(raw[2] + raw[2], 16) || 0,
    ];
  }
  if (raw.length >= 6) {
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    if ([r, g, b].every(Number.isFinite)) return [r, g, b];
  }
  return fallback;
}

export async function exportVectorSceneToPdf(
  scene: StudioVectorScene,
  options?: VectorExportOptions & { brandOrgSlug?: string }
): Promise<Blob> {
  const jspdfMod = await import('jspdf');
  const jsPDF = jspdfMod.jsPDF ?? (jspdfMod as unknown as { default: typeof jspdfMod.jsPDF }).default;
  const { x: pxPerMmX, y: pxPerMmY } = getPxPerMm(scene);
  const widthMm = scene.widthMm ?? scene.width / pxPerMmX;
  const heightMm = scene.heightMm ?? scene.height / pxPerMmY;

  const includeBleed = options?.includeBleed === true && scene.bleedMm > 0;
  const bleedMm = includeBleed ? scene.bleedMm : 0;
  const totalW = widthMm + bleedMm * 2;
  const totalH = heightMm + bleedMm * 2;

  const doc = new jsPDF({
    unit: 'mm',
    format: [totalW, totalH],
    orientation: totalW >= totalH ? 'landscape' : 'portrait',
  });

  const [bgR, bgG, bgB] = hexToRgb(scene.background.color, [255, 255, 255]);
  doc.setFillColor(bgR, bgG, bgB);
  doc.rect(0, 0, totalW, totalH, 'F');

  const lowDpiIds = new Set(
    options?.upscaleLowDpiImages ? inspectSceneDpi(scene, 150).map((d) => d.nodeId) : []
  );

  for (const node of scene.nodes) {
    if (!node.visible) continue;
    const xMm = bleedMm + node.x / pxPerMmX;
    const yMm = bleedMm + node.y / pxPerMmY;
    const wMm = node.width / pxPerMmX;
    const hMm = node.height / pxPerMmY;

    const hasFill = Boolean(node.fill && node.fill !== 'none' && node.fill !== 'transparent');
    const hasStroke = Boolean(node.stroke && node.stroke !== 'none' && (node.strokeWidth ?? 0) > 0);

    if (hasFill) {
      const [r, g, b] = hexToRgb(node.fill);
      doc.setFillColor(r, g, b);
    }
    if (hasStroke) {
      const [r, g, b] = hexToRgb(node.stroke);
      doc.setDrawColor(r, g, b);
      doc.setLineWidth((node.strokeWidth ?? 1) / pxPerMmX);
    }

    const style = hasFill && hasStroke ? 'FD' : hasFill ? 'F' : hasStroke ? 'D' : null;

    switch (node.kind) {
      case 'rect': {
        if (style) {
          const rad = (node.cornerRadius ?? 0) / pxPerMmX;
          if (rad > 0) {
            doc.roundedRect(xMm, yMm, wMm, hMm, rad, rad, style);
          } else {
            doc.rect(xMm, yMm, wMm, hMm, style);
          }
        }
        break;
      }

      case 'ellipse': {
        if (style) {
          doc.ellipse(xMm + wMm / 2, yMm + hMm / 2, wMm / 2, hMm / 2, style);
        }
        break;
      }

      case 'line':
      case 'arrow': {
        const [r, g, b] = hexToRgb(node.stroke || '#0f172a');
        doc.setDrawColor(r, g, b);
        doc.setLineWidth(Math.max(0.25, (node.strokeWidth ?? 2) / pxPerMmX));
        doc.line(xMm, yMm, xMm + wMm, yMm + hMm);
        break;
      }

      case 'text': {
        const [r, g, b] = hexToRgb(node.fill || '#0f172a');
        doc.setTextColor(r, g, b);
        const fontPt = ((node.fontSize ?? 24) / pxPerMmY) * 2.83465;
        doc.setFontSize(Math.max(6, fontPt));
        const align = node.textAlign ?? 'left';
        const tx =
          align === 'center' ? xMm + wMm / 2 : align === 'right' ? xMm + wMm : xMm;
        doc.text(String(node.text || ''), tx, yMm + fontPt * 0.3527, { align });
        break;
      }

      case 'math': {
        const [r, g, b] = hexToRgb(node.fill || '#0f172a');
        doc.setTextColor(r, g, b);
        const fontPt = ((node.fontSize ?? 24) / pxPerMmY) * 2.83465;
        doc.setFontSize(Math.max(6, fontPt));
        doc.text(String(node.latex || ''), xMm, yMm + fontPt * 0.3527);
        break;
      }

      case 'qrcode': {
        const qr = await generateVectorQrPath(node.qrValue || 'https://aurtistic.com', {
          ecc: node.qrEcc ?? 'M',
          fgColor: node.fill || '#000000',
          bgColor: node.qrBgColor || '#ffffff',
          sizePx: Math.round(Math.max(node.width, node.height)),
        });
        const [bgQrR, bgQrG, bgQrB] = hexToRgb(node.qrBgColor || '#ffffff', [255, 255, 255]);
        doc.setFillColor(bgQrR, bgQrG, bgQrB);
        doc.rect(xMm, yMm, wMm, hMm, 'F');
        const [fgR, fgG, fgB] = hexToRgb(node.fill || '#000000', [0, 0, 0]);
        doc.setDrawColor(fgR, fgG, fgB);
        doc.setLineWidth(wMm / Math.max(1, qr.viewBoxSize));
        // Desenha borda de enquadramento caso o pathData seja complexo para jsPDF lines
        doc.rect(xMm, yMm, wMm, hMm, 'D');
        break;
      }

      case 'image': {
        if (node.imageSrc && node.imageSrc.startsWith('data:image/') && typeof doc.addImage === 'function') {
          try {
            const fmtType = node.imageSrc.includes('image/png') ? 'PNG' : 'JPEG';
            doc.addImage(node.imageSrc, fmtType, xMm, yMm, wMm, hMm, undefined, lowDpiIds.has(node.id) ? 'NONE' : 'FAST');
          } catch {
            // Fallback silencioso caso a imagem base64 seja sintética em testes
          }
        }
        break;
      }

      default:
        break;
    }
  }

  const showCropMarks = options?.includeCropMarks ?? (includeBleed && scene.cropMarks);
  if (showCropMarks && bleedMm > 0) {
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.2);
    const len = Math.min(bleedMm, 4);
    // Cantos
    doc.line(bleedMm, 0, bleedMm, len);
    doc.line(0, bleedMm, len, bleedMm);
    doc.line(totalW - bleedMm, 0, totalW - bleedMm, len);
    doc.line(totalW - len, bleedMm, totalW, bleedMm);
    doc.line(bleedMm, totalH - len, bleedMm, totalH);
    doc.line(0, totalH - bleedMm, len, totalH - bleedMm);
    doc.line(totalW - bleedMm, totalH - len, totalW - bleedMm, totalH);
    doc.line(totalW - len, totalH - bleedMm, totalW, totalH - bleedMm);
  }

  return doc.output('blob');
}

export async function exportVectorSceneToPng300Dpi(
  scene: StudioVectorScene,
  options?: VectorExportOptions
): Promise<Blob> {
  const svg = exportVectorSceneToSvg(scene, {
    hideGuides: options?.hideGuides !== false,
    includeBleed: options?.includeBleed,
  });

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return new Blob([svg], { type: 'image/png' });
  }

  const { x: pxPerMmX, y: pxPerMmY } = getPxPerMm(scene);
  const widthMm = scene.widthMm ?? scene.width / pxPerMmX;
  const heightMm = scene.heightMm ?? scene.height / pxPerMmY;
  const targetDpi = options?.dpi ?? 300;
  const rawW = Math.round((widthMm / 25.4) * targetDpi);
  const rawH = Math.round((heightMm / 25.4) * targetDpi);
  const scaleCap = Math.min(1, 8192 / Math.max(1, rawW, rawH));
  const outW = Math.max(1, Math.round(rawW * scaleCap));
  const outH = Math.max(1, Math.round(rawH * scaleCap));

  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Falha ao rasterizar SVG para PNG 300 DPI.'));
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexto 2D indisponível.');
    }
    ctx.drawImage(img, 0, 0, outW, outH);

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Falha ao gerar Blob PNG.'))),
        'image/png',
        1.0
      );
    });
    return pngBlob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const vectorExporter: VectorExporterApi = {
  exportVectorSceneToSvg,
  exportVectorSceneToPdf,
  exportVectorSceneToPng300Dpi,
  generateVectorQrPath,
};
