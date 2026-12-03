// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Verifica que StudioFanMenu exporta computeFanItemPositions e não usa overflow-y-auto
const fanMenuSrc = fs.readFileSync(
  path.resolve('packages/studio-core/src/components/StudioFanMenu.tsx'),
  'utf8',
);
assert.ok(fanMenuSrc.includes('export function computeFanItemPositions'), 'computeFanItemPositions deve ser exportada');
assert.ok(!fanMenuSrc.includes('overflow-y-auto'), 'StudioFanMenu não deve ter scroll interno');
assert.ok(fanMenuSrc.includes('motion-reduce:transition-none'), 'StudioFanMenu deve respeitar prefers-reduced-motion');

// Verifica que StudioTextPanel tem aba Fórmulas dedicada
const textPanelSrc = fs.readFileSync(
  path.resolve('packages/studio-core/src/components/StudioTextPanel.tsx'),
  'utf8',
);
assert.ok(textPanelSrc.includes("'formulas'"), 'StudioTextPanel deve ter subTab formulas');
assert.ok(textPanelSrc.includes("subTab === 'formulas'"), 'StudioTextPanel deve renderizar conteúdo de formulas');

// Verifica que StudioCanvasStage tem auto-offset visualViewport
const stageSrc = fs.readFileSync(
  path.resolve('packages/studio-core/src/components/StudioCanvasStage.tsx'),
  'utf8',
);
assert.ok(stageSrc.includes('window.visualViewport'), 'StudioCanvasStage deve usar window.visualViewport');
assert.ok(stageSrc.includes('keyboardOffsetY'), 'StudioCanvasStage deve aplicar keyboardOffsetY');

console.log('✅ wave4_fan_menu.test.mjs passou!');
