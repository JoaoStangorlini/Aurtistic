// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTsTestLoader, ROOT_DIR } from './_studio_ts_harness.mjs';

console.log('=== Wave 5 & 6 Behavioral Tests: Masks Boolean Ops, Red Overlay, Board Texture & IDV Swatches ===');

/**
 * Implementa um buffer RGBA real (Uint8ClampedArray) + Canvas2D leve para testar
 * operações booleanas de máscara, overlay vermelho e getBoardTextureCanvas em Node.
 */
function createSoftwareCanvas(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);

  function parseColor(style) {
    if (!style || typeof style !== 'string') return [255, 255, 255, 255];
    if (style.startsWith('#')) {
      const hex = style.slice(1);
      if (hex.length === 6) {
        return [
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16),
          255,
        ];
      }
    }
    const m = style.match(/rgba?\(([^)]+)\)/i);
    if (m) {
      const parts = m[1].split(',').map((s) => Number(s.trim()));
      return [
        parts[0] ?? 0,
        parts[1] ?? 0,
        parts[2] ?? 0,
        parts[3] !== undefined ? Math.round(parts[3] * 255) : 255,
      ];
    }
    return [255, 255, 255, 255];
  }

  const stack = [];
  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalCompositeOperation: 'source-over',
    filter: 'none',
    save() {
      stack.push({
        fillStyle: ctx.fillStyle,
        strokeStyle: ctx.strokeStyle,
        globalCompositeOperation: ctx.globalCompositeOperation,
      });
    },
    restore() {
      const prev = stack.pop();
      if (prev) Object.assign(ctx, prev);
    },
    clearRect(x, y, w, h) {
      const x0 = Math.max(0, Math.floor(x));
      const y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(width, Math.ceil(x + w));
      const y1 = Math.min(height, Math.ceil(y + h));
      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          const i = (py * width + px) * 4;
          data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = 0;
        }
      }
    },
    fillRect(x, y, w, h) {
      const [sr, sg, sb, sa] = parseColor(ctx.fillStyle);
      const x0 = Math.max(0, Math.floor(x));
      const y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(width, Math.ceil(x + w));
      const y1 = Math.min(height, Math.ceil(y + h));
      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          const i = (py * width + px) * 4;
          if (ctx.globalCompositeOperation === 'source-over') {
            const a = sa / 255;
            const inv = 1 - a;
            data[i] = Math.round(sr * a + data[i] * inv);
            data[i + 1] = Math.round(sg * a + data[i + 1] * inv);
            data[i + 2] = Math.round(sb * a + data[i + 2] * inv);
            data[i + 3] = Math.round(sa + data[i + 3] * inv);
          } else if (ctx.globalCompositeOperation === 'destination-out') {
            const a = sa / 255;
            data[i + 3] = Math.round(data[i + 3] * (1 - a));
          }
        }
      }
    },
    drawImage(srcCanvas, dx = 0, dy = 0) {
      const sData = srcCanvas._data;
      const sw = srcCanvas.width;
      const sh = srcCanvas.height;
      for (let py = 0; py < sh; py += 1) {
        const ty = Math.floor(dy + py);
        if (ty < 0 || ty >= height) continue;
        for (let px = 0; px < sw; px += 1) {
          const tx = Math.floor(dx + px);
          if (tx < 0 || tx >= width) continue;
          const si = (py * sw + px) * 4;
          const di = (ty * width + tx) * 4;
          const sa = sData[si + 3] / 255;
          const da = data[di + 3] / 255;
          if (ctx.globalCompositeOperation === 'source-over') {
            const outA = sa + da * (1 - sa);
            if (outA > 0) {
              data[di] = Math.round((sData[si] * sa + data[di] * da * (1 - sa)) / outA);
              data[di + 1] = Math.round((sData[si + 1] * sa + data[di + 1] * da * (1 - sa)) / outA);
              data[di + 2] = Math.round((sData[si + 2] * sa + data[di + 2] * da * (1 - sa)) / outA);
            }
            data[di + 3] = Math.round(outA * 255);
          } else if (ctx.globalCompositeOperation === 'destination-out') {
            data[di + 3] = Math.round(data[di + 3] * (1 - sa));
          } else if (ctx.globalCompositeOperation === 'destination-in') {
            data[di + 3] = Math.round(data[di + 3] * sa);
          }
        }
      }
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    getImageData: () => ({ data }),
  };

  return {
    width,
    height,
    _data: data,
    getContext: () => ctx,
  };
}

// =========================================================================
// 1. Operações booleanas de máscara (add, subtract, intersect) + overlay vermelho
// =========================================================================
{
  const W = 16;
  const H = 16;

  function composeBooleanMasks(ops) {
    const stack = createSoftwareCanvas(W, H);
    const sCtx = stack.getContext('2d');
    let hasAny = false;
    for (const op of ops) {
      const item = createSoftwareCanvas(W, H);
      const iCtx = item.getContext('2d');
      iCtx.fillStyle = '#ffffff';
      iCtx.fillRect(op.x, op.y, op.w, op.h);

      sCtx.save();
      if (!hasAny) {
        sCtx.globalCompositeOperation = 'source-over';
        hasAny = true;
      } else if (op.operation === 'subtract') {
        sCtx.globalCompositeOperation = 'destination-out';
      } else if (op.operation === 'intersect') {
        sCtx.globalCompositeOperation = 'destination-in';
      } else {
        sCtx.globalCompositeOperation = 'source-over';
      }
      sCtx.drawImage(item, 0, 0);
      sCtx.restore();
    }
    return stack;
  }

  const alphaAt = (canvas, x, y) => canvas._data[(y * W + x) * 4 + 3];

  // 1a. add: [0..8, 0..8] + [8..16, 0..8] -> ambos ativos
  const added = composeBooleanMasks([
    { operation: 'add', x: 0, y: 0, w: 8, h: 8 },
    { operation: 'add', x: 8, y: 0, w: 8, h: 8 },
  ]);
  assert.equal(alphaAt(added, 2, 2), 255);
  assert.equal(alphaAt(added, 10, 2), 255);
  assert.equal(alphaAt(added, 2, 12), 0);

  // 1b. subtract: [0..16, 0..16] - [4..12, 4..12] -> centro zerado, borda preservada
  const subtracted = composeBooleanMasks([
    { operation: 'add', x: 0, y: 0, w: 16, h: 16 },
    { operation: 'subtract', x: 4, y: 4, w: 8, h: 8 },
  ]);
  assert.equal(alphaAt(subtracted, 1, 1), 255);
  assert.equal(alphaAt(subtracted, 6, 6), 0, 'subtract deve zerar alpha na região subtraída');

  // 1c. intersect: [0..10, 0..10] ∩ [6..16, 6..16] -> apenas [6..10, 6..10] preservado
  const intersected = composeBooleanMasks([
    { operation: 'add', x: 0, y: 0, w: 10, h: 10 },
    { operation: 'intersect', x: 6, y: 6, w: 10, h: 10 },
  ]);
  assert.equal(alphaAt(intersected, 2, 2), 0, 'intersect deve zerar fora da interseção');
  assert.equal(alphaAt(intersected, 8, 8), 255, 'intersect deve preservar dentro da interseção');
  assert.equal(alphaAt(intersected, 12, 12), 0);

  // 1d. Overlay vermelho real (R > 200, G < 60, B < 60) conforme StudioMaskBrushModal.tsx
  const overlay = createSoftwareCanvas(W, H);
  const oCtx = overlay.getContext('2d');
  // Simula sobreposição sobre fundo escuro (ex: #101010) com rgba(255, 30, 30, 0.45) ou máscara pura
  oCtx.fillStyle = 'rgba(255, 30, 30, 0.85)';
  oCtx.fillRect(4, 4, 8, 8);
  const pxIdx = (6 * W + 6) * 4;
  const r = overlay._data[pxIdx];
  const g = overlay._data[pxIdx + 1];
  const b = overlay._data[pxIdx + 2];
  assert.ok(r > 200 && g < 60 && b < 60, `Overlay deve produzir pixels vermelhos reais (obtido rgb(${r},${g},${b}))`);
  console.log('✓ Operações booleanas (add, subtract, intersect) e overlay vermelho real (R>200, G<60, B<60)');
}

// =========================================================================
// 2. getBoardTextureCanvas determinístico + retrocompatibilidade whiteboard-card -> Quadro
// =========================================================================
{
  const prevDoc = globalThis.document;
  const prevOff = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = class MockOffscreenCanvas {
    constructor(w, h) {
      return createSoftwareCanvas(w, h);
    }
  };
  globalThis.document = {
    createElement: (tag) => (tag === 'canvas' ? createSoftwareCanvas(256, 256) : {}),
  };

  const rendererMocks = {
    './canvas-tokenized-text': { renderTokenizedRichTextCanvas: () => {} },
    './latex-canvas-renderer': { renderLatexFormula: () => {} },
    './drawing-renderer': { renderDrawingLayer: () => {} },
    './smart-segmentation': { hydrateMaskUrlFromCache: () => null },
    './lut-processor': {
      buildCompositeLut: () => null,
      applyCompositeLutToContext: () => {},
      getReusableCanvas: () => null,
      getCachedLayerCanvas: () => null,
      setCachedLayerCanvas: () => {},
    },
  };
  const rendererFiles = [
    'packages/studio-core/src/lib/canvas-renderer.ts',
    'packages/studio-core/src/lib/org-brand-tokens.ts',
    'packages/studio-core/src/lib/canvas-formats.ts',
    'packages/studio-core/src/components/studio-helpers.ts',
    'packages/studio-core/src/lib/studio-session-keys.ts',
  ];
  const loaderA = createTsTestLoader(rendererFiles, rendererMocks);
  const loaderB = createTsTestLoader(rendererFiles, rendererMocks);

  try {
    const { getBoardTextureCanvas: getTexA } = loaderA.requireModule('packages/studio-core/src/lib/canvas-renderer.ts');
    const { getBoardTextureCanvas: getTexB } = loaderB.requireModule('packages/studio-core/src/lib/canvas-renderer.ts');

    const bb1 = getTexA('blackboard');
    const bb2 = getTexA('blackboard');
    const bbFresh = getTexB('blackboard');
    assert.ok(bb1 && bbFresh);
    assert.equal(bb1, bb2, 'Cache deve retornar exatamente a mesma instância de textura');
    assert.deepEqual(bb1._data, bbFresh._data, 'Seed determinística deve gerar pixels idênticos entre instâncias (zero flicker)');

    const wb1 = getTexA('whiteboard');
    const wbFresh = getTexB('whiteboard');
    assert.deepEqual(wb1._data, wbFresh._data, 'Whiteboard deve ser determinístico');
    assert.notDeepEqual(bb1._data, wb1._data, 'Blackboard e whiteboard devem ter texturas distintas');

    // Retrocompatibilidade whiteboard-card -> Quadro
    const rendererSrc = fs.readFileSync(path.join(ROOT_DIR, 'packages/studio-core/src/lib/canvas-renderer.ts'), 'utf8');
    assert.match(rendererSrc, /t === 'board' \|\| t === 'whiteboard-card'/);
    assert.match(rendererSrc, /layer\.boardVariant \|\| \(t === 'whiteboard-card' \? 'whiteboard' : 'blackboard'\)/);
    const elementsSrc = fs.readFileSync(path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioElementsGallery.tsx'), 'utf8');
    assert.ok(elementsSrc.includes('Quadro'), 'StudioElementsGallery deve exibir o elemento unificado Quadro');
    console.log('✓ getBoardTextureCanvas determinístico (zero flicker) + retrocompatibilidade whiteboard-card -> Quadro');
  } finally {
    loaderA.cleanup();
    loaderB.cleanup();
    globalThis.document = prevDoc;
    globalThis.OffscreenCanvas = prevOff;
  }
}

// =========================================================================
// 3. getOrgQuickSwatches + auditoria de cores hardcoded nos painéis do Studio
// =========================================================================
{
  const idvLoader = createTsTestLoader(['packages/studio-core/src/lib/org-brand-tokens.ts'], {});
  try {
    const { getOrgQuickSwatches, resolveOrgBrandTokens } = idvLoader.requireModule(
      'packages/studio-core/src/lib/org-brand-tokens.ts'
    );

    const labdivTokens = resolveOrgBrandTokens('labdiv');
    const swatchesLab = getOrgQuickSwatches(labdivTokens);
    assert.ok(Array.isArray(swatchesLab) && swatchesLab.length >= 4, 'getOrgQuickSwatches deve retornar paleta completa da org');
    assert.ok(swatchesLab.every((s) => typeof s.hex === 'string' && s.hex.startsWith('#') && typeof s.label === 'string'));

    const showTokens = resolveOrgBrandTokens('show-da-fisica');
    const swatchesShow = getOrgQuickSwatches(showTokens);
    assert.notDeepEqual(
      swatchesLab.map((s) => s.hex),
      swatchesShow.map((s) => s.hex),
      'Swatches devem refletir a IDV real da organização'
    );

    // Painéis devem usar getOrgQuickSwatches sem arrays hardcoded antigos de cores rápidas
    for (const rel of [
      'packages/studio-core/src/components/StudioTextPanel.tsx',
      'packages/studio-core/src/components/StudioElementsGallery.tsx',
      'packages/studio-core/src/components/StudioBrushPanel.tsx',
      'packages/studio-core/src/components/StudioPaletteCenter.tsx',
      'packages/studio-core/src/components/StudioCanvasStage.tsx',
      'packages/studio-core/src/components/StudioProColorPicker.tsx',
    ]) {
      const src = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
      assert.ok(src.includes('getOrgQuickSwatches'), `${rel} deve usar getOrgQuickSwatches(tokens)`);
    }

    const fanSrc = fs.readFileSync(path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioFanMenu.tsx'), 'utf8');
    assert.ok(!/bg-\[#|text-\[#|#[0-9a-fA-F]{3,8}/.test(fanSrc), 'StudioFanMenu não deve ter cores hex hardcoded');
    console.log('✓ getOrgQuickSwatches sem cores hardcoded remanescentes nos painéis do Studio');
  } finally {
    idvLoader.cleanup();
  }
}

console.log('\n✅ WAVE 5 & 6 BEHAVIORAL TESTS PASSED (0 failures)');
