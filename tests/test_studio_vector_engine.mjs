// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function loadTsModules(tsFiles) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurt-vector-ts-'));
  fs.symlinkSync(path.join(ROOT_DIR, 'node_modules'), path.join(outDir, 'node_modules'));
  const compilerOptions = {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    skipLibCheck: true,
  };
  for (const rel of tsFiles) {
    const srcPath = path.join(ROOT_DIR, rel);
    const rawCode = fs.readFileSync(srcPath, 'utf8');
    // Garante ausência de imports '@/' em packages/studio-core/src
    assert.equal(
      /from\s+['"]@\//.test(rawCode),
      false,
      `Proibido import '@/...' em ${rel}`
    );
    const out = ts.transpileModule(rawCode, { compilerOptions, fileName: srcPath });
    const targetPath = path.join(outDir, rel.replace(/\.tsx?$/, '.js'));
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, out.outputText, 'utf8');
  }
  return {
    requireRel: (rel) => require(path.join(outDir, rel.replace(/\.tsx?$/, '.js'))),
    cleanup: () => fs.rmSync(outDir, { recursive: true, force: true }),
  };
}

const loader = loadTsModules([
  'packages/studio-core/src/types/studio-suite-contracts.ts',
  'packages/studio-core/src/lib/latex-canvas-renderer.ts',
  'packages/studio-core/src/lib/vector-qrcode.ts',
  'packages/studio-core/src/lib/vector-scene-engine.ts',
  'packages/studio-core/src/lib/vector-exporter.ts',
]);

try {
  const latexMod = loader.requireRel('packages/studio-core/src/lib/latex-canvas-renderer.ts');
  const qrMod = loader.requireRel('packages/studio-core/src/lib/vector-qrcode.ts');
  const engineMod = loader.requireRel('packages/studio-core/src/lib/vector-scene-engine.ts');
  const exporterMod = loader.requireRel('packages/studio-core/src/lib/vector-exporter.ts');

  const { vectorSceneEngine } = engineMod;
  const { vectorExporter } = exporterMod;

  // 1. LaTeX AST fallbacks + SVG puro sem <foreignObject>
  {
    const alignedAst = latexMod.parseLatexAst('\\begin{aligned} a &= b + c \\\\ d &= \\cancel{x} + \\boxed{y} \\end{aligned}');
    assert.equal(alignedAst.type, 'row');
    assert.equal(alignedAst.items[0].type, 'matrix');

    const textAst = latexMod.parseLatexAst('\\text{Energia Total} + \\mathbf{F} + \\mathrm{kg}');
    assert.equal(textAst.type, 'row');
    const serialized = JSON.stringify(textAst);
    assert.ok(serialized.includes('Energia Total'), 'Preserva espaços em \\text{}');

    const frag = latexMod.renderLatexFormulaToSvgFragment(
      '\\begin{align} E &= \\boxed{mc^2} + \\cancel{\\Delta} + \\text{unidades} \\end{align}',
      { x: 10, y: 20, fontSize: 22, color: '#111827' }
    );
    assert.ok(frag.width > 0 && frag.height > 0);
    assert.ok(frag.svg.includes('<text') && frag.svg.includes('<rect') && frag.svg.includes('<line'));
    assert.equal(frag.svg.includes('<foreignObject'), false);
    console.log('✓ 1. LaTeX AST fallbacks & renderLatexFormulaToSvgFragment');
  }

  // 2. QR Code vetorial real via qrcode
  {
    const qr = await qrMod.generateVectorQrPath('https://aurtistic.com/poster/123', {
      ecc: 'H',
      fgColor: '#0f172a',
      bgColor: '#ffffff',
      sizePx: 180,
    });
    assert.ok(qr.pathData.length > 20, 'pathData real gerado');
    assert.ok(qr.viewBoxSize >= 21, 'viewBoxSize válido');
    assert.ok(qr.svg.includes('<svg') && qr.svg.includes('<path'));
    assert.equal(qr.svg.includes('<foreignObject'), false);
    console.log('✓ 2. generateVectorQrPath (qrcode real)');
  }

  // 3. Scene CRUD, Grouping, Align & Distribute, Smart Guides
  {
    let scene = vectorSceneEngine.createEmptyScene({ width: 800, height: 600, widthMm: 200, heightMm: 150, bleedMm: 3 });
    const r1 = vectorSceneEngine.createNode('rect', { x: 40, y: 50, width: 100, height: 60, cornerRadii: [12, 4, 12, 4] });
    const r2 = vectorSceneEngine.createNode('ellipse', { x: 200, y: 120, width: 80, height: 80 });
    const r3 = vectorSceneEngine.createNode('star', { x: 500, y: 80, width: 90, height: 90, points: 5 });
    const r4 = vectorSceneEngine.createNode('polygon', { x: 650, y: 300, width: 70, height: 70, sides: 6 });

    scene = { ...scene, nodes: [r1, r2, r3, r4] };
    scene = vectorSceneEngine.updateNode(scene, r1.id, { fill: '#ef4444' });
    assert.equal(scene.nodes[0].fill, '#ef4444');

    scene = vectorSceneEngine.groupNodes(scene, [r1.id, r2.id], 'Bloco A');
    assert.equal(scene.groups.length, 1);
    const grpId = scene.groups[0].id;
    assert.equal(scene.nodes[0].groupId, grpId);

    scene = vectorSceneEngine.ungroupNodes(scene, grpId);
    assert.equal(scene.groups.length, 0);
    assert.equal(scene.nodes[0].groupId, null);

    scene = vectorSceneEngine.reorderNodes(scene, [r4.id, r3.id, r2.id, r1.id]);
    assert.equal(scene.nodes[0].id, r4.id);

    scene = vectorSceneEngine.alignNodes(scene, [r1.id, r2.id, r3.id], 'top');
    assert.equal(scene.nodes[1].y, scene.nodes[2].y);

    scene = vectorSceneEngine.distributeNodes(scene, [r1.id, r2.id, r3.id], 'horizontal');
    const sortedX = [r1.id, r2.id, r3.id]
      .map((id) => scene.nodes.find((n) => n.id === id))
      .sort((a, b) => a.x - b.x);
    const gap1 = sortedX[1].x - (sortedX[0].x + sortedX[0].width);
    const gap2 = sortedX[2].x - (sortedX[1].x + sortedX[1].width);
    assert.ok(Math.abs(gap1 - gap2) < 0.01, 'Distribuição horizontal uniforme');

    // Smart guides: snap para centro do canvas (400, 300)
    const movingNode = vectorSceneEngine.createNode('rect', { x: 348, y: 249, width: 100, height: 100 });
    scene = { ...scene, nodes: [...scene.nodes, movingNode] };
    const snap = vectorSceneEngine.computeSmartGuides(scene, [movingNode.id], { dx: 1, dy: 0 }, 6);
    assert.equal(snap.snappedDx, 2);
    assert.ok(snap.guides.some((g) => g.kind === 'canvas_center'));

    scene = vectorSceneEngine.deleteNodes(scene, [r4.id]);
    assert.equal(scene.nodes.some((n) => n.id === r4.id), false);
    console.log('✓ 3. Scene CRUD, Grouping, Align, Distribute & Smart Guides');
  }

  // 4. Bézier anchors & Clipping mask
  {
    let anchors = [
      { x: 0, y: 0, cornerMode: 'corner' },
      { x: 100, y: 50, cornerMode: 'corner' },
    ];
    anchors = vectorSceneEngine.addBezierAnchor(anchors, { x: 200, y: 0, cornerMode: 'corner' });
    assert.equal(anchors.length, 3);
    anchors = vectorSceneEngine.toggleBezierAnchorMode(anchors, 1);
    assert.equal(anchors[1].cornerMode, 'smooth');
    anchors = vectorSceneEngine.toggleBezierAnchorMode(anchors, 1);
    assert.equal(anchors[1].cornerMode, 'symmetric');
    anchors = vectorSceneEngine.updateBezierAnchor(anchors, 1, { y: 80 });
    assert.equal(anchors[1].y, 80);

    const bounds = vectorSceneEngine.computePathBounds(anchors);
    assert.ok(bounds.width >= 200 && bounds.height >= 80);

    let scene = vectorSceneEngine.createEmptyScene();
    const img = vectorSceneEngine.createNode('image', { x: 40, y: 40, width: 200, height: 150 });
    scene = { ...scene, nodes: [img] };
    scene = vectorSceneEngine.applyClippingMask(scene, img.id, {
      kind: 'ellipse',
      zoom: 1.2,
      panX: 0,
      panY: 0,
    });
    assert.equal(scene.nodes[0].clipMask?.kind, 'ellipse');
    console.log('✓ 4. Bézier Anchors & Clipping Mask');
  }

  // 5. importSanitizedSvg bloqueando <script>, <foreignObject>, onload=
  {
    const maliciousSvg = `
      <svg viewBox="0 0 120 120" onload="alert(1)">
        <script>alert('xss')</script>
        <foreignObject width="100" height="100"><body xmlns="http://www.w3.org/1999/xhtml"><script>evil()</script></body></foreignObject>
        <path d="M 10 10 L 110 10 L 60 110 Z" fill="#123456" onclick="steal()" />
      </svg>
    `;
    const imported = vectorSceneEngine.importSanitizedSvg(maliciousSvg, {
      overrideFill: '#ff0066',
      overrideStroke: '#000000',
    });
    assert.equal(imported.ok, true);
    assert.ok(imported.node);
    assert.equal(imported.node.width, 120);
    assert.equal(imported.node.fill, '#ff0066');
    const serialized = JSON.stringify(imported.node);
    assert.equal(serialized.includes('script'), false);
    assert.equal(serialized.includes('foreignObject'), false);
    assert.equal(serialized.includes('onload'), false);
    assert.equal(serialized.includes('onclick'), false);
    console.log('✓ 5. importSanitizedSvg (sanitização XSS + recolorização)');
  }

  // 6. Charts & Templates (incluindo Trifold com guias de dobra)
  {
    for (const chartKind of ['bar_v', 'bar_h', 'line', 'diagram']) {
      const c = vectorSceneEngine.generateChartGroup({
        chartKind,
        title: `Chart ${chartKind}`,
        labels: ['X', 'Y', 'Z'],
        values: [10, 30, 20],
      });
      assert.equal(c.kind, 'chart');
      assert.ok((c.svgGroupPaths?.length ?? 0) >= 3);
    }

    const templates = vectorSceneEngine.listTemplates();
    assert.ok(templates.length >= 6);
    const trifold = vectorSceneEngine.applyTemplate('trifold-3-paineis', {
      primary: '#111111',
      secondary: '#222222',
    });
    const foldGuides = trifold.guides.filter((g) => g.kind === 'fold');
    assert.equal(foldGuides.length, 2, 'Trifold deve ter 2 guias de dobra');
    console.log('✓ 6. generateChartGroup & listTemplates/applyTemplate (Trifold)');
  }

  // 7. inspectSceneDpi (< 150 DPI) & runPreflight
  {
    let scene = vectorSceneEngine.createEmptyScene({
      width: 794,
      height: 1123,
      widthMm: 210,
      heightMm: 297,
      bleedMm: 3,
      cropMarks: true,
    });
    // Imagem ocupando ~105mm (4.13 pol) com apenas 300px naturais -> ~73 DPI (< 150 DPI)
    const lowDpiImg = vectorSceneEngine.createNode('image', {
      name: 'Foto Baixa Res',
      x: 50,
      y: 50,
      width: 397,
      height: 300,
      naturalWidth: 300,
      naturalHeight: 220,
    });
    // Texto colado na borda (< 5mm)
    const edgeText = vectorSceneEngine.createNode('text', {
      name: 'Texto na Borda',
      x: 2,
      y: 2,
      width: 120,
      height: 24,
      text: 'Cuidado',
    });
    scene = { ...scene, nodes: [lowDpiImg, edgeText] };

    const dpiIssues = vectorSceneEngine.inspectSceneDpi(scene, 150);
    assert.equal(dpiIssues.length, 1);
    assert.ok(dpiIssues[0].effectiveDpi < 150);

    const report = vectorSceneEngine.runPreflight(scene, 150);
    assert.equal(report.bleedActive, true);
    assert.equal(report.lowDpiCount, 1);
    assert.equal(report.edgeProximityCount, 1);
    assert.equal(report.ok, false);
    console.log('✓ 7. inspectSceneDpi & runPreflight');
  }

  // 8. exportVectorSceneToSvg & exportVectorSceneToPdf
  {
    const scene = vectorSceneEngine.applyTemplate('poster-a3');
    const svgClean = vectorExporter.exportVectorSceneToSvg(scene, { hideGuides: true, includeBleed: true });
    assert.ok(svgClean.startsWith('<svg'));
    assert.equal(svgClean.includes('<foreignObject'), false, 'Zero foreignObject no SVG exportado');
    assert.ok(svgClean.includes('data-latex-formula="1"'));

    const pdfBlob = await vectorExporter.exportVectorSceneToPdf(scene, {
      format: 'pdf',
      includeBleed: true,
      includeCropMarks: true,
    });
    assert.ok(pdfBlob instanceof Blob && pdfBlob.size > 500, 'PDF Blob gerado via jsPDF');
    console.log('✓ 8. exportVectorSceneToSvg & exportVectorSceneToPdf');
  }

  console.log('\nALL VECTOR ENGINE TESTS PASSED!');
} finally {
  loader.cleanup();
}
