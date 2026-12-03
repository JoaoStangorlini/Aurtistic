// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTsTestLoader, createReactHooksRuntime, ROOT_DIR } from './_studio_ts_harness.mjs';

console.log('=== Wave 5 Behavioral & Structural Tests: Overflow Menu, Horizontal Submenu & Workspace Layout ===');

// 1. Ausência total de StudioFanMenu e enableDesktopFanMenu
{
  assert.equal(
    fs.existsSync(path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioFanMenu.tsx')),
    false,
    'StudioFanMenu.tsx deve estar deletado'
  );
  const ws = fs.readFileSync(path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioWorkspaceView.tsx'), 'utf8');
  const hook = fs.readFileSync(path.join(ROOT_DIR, 'packages/studio-core/src/hooks/useStudioWorkspaceLayout.ts'), 'utf8');
  assert.equal(ws.includes('StudioFanMenu'), false, 'StudioWorkspaceView não deve referenciar StudioFanMenu');
  assert.equal(ws.includes('enableDesktopFanMenu'), false, 'StudioWorkspaceView não deve referenciar enableDesktopFanMenu');
  assert.equal(hook.includes('enableDesktopFanMenu'), false, 'useStudioWorkspaceLayout não deve ter enableDesktopFanMenu');
  assert.ok(ws.includes('DesignerHorizontalSubmenu'), 'StudioWorkspaceView deve usar DesignerHorizontalSubmenu');
  console.log('✓ Remoção completa de StudioFanMenu e substituição por DesignerHorizontalSubmenu');
}

// 2. Causa raiz do Menu Overflow (⋮): mobileMoreRef deve conter tanto o botão quanto o popover
{
  const ws = fs.readFileSync(path.join(ROOT_DIR, 'packages/studio-core/src/components/StudioWorkspaceView.tsx'), 'utf8');
  const refStart = ws.indexOf('<div ref={mobileMoreRef}');
  const popoverStart = ws.indexOf('{mobileMoreOpen && (', refStart);
  assert.ok(refStart > 0 && popoverStart > refStart, 'mobileMoreOpen deve estar dentro do container mobileMoreRef');
  const between = ws.slice(refStart, popoverStart);
  // Apenas o botão more_vert fecha sua própria div/tag antes do popover; o wrapper ref={mobileMoreRef} permanece aberto
  const divOpens = (between.match(/<div\b/g) || []).length;
  const divCloses = (between.match(/<\/div>/g) || []).length;
  assert.equal(divOpens - divCloses, 1, 'mobileMoreRef não pode fechar antes do popover mobileMoreOpen');

  for (const label of [
    'Proporção & Orientação',
    'Snap',
    'Original/Dividir',
    'Guias',
    'Roteiro',
    'Pins',
    'Histórico / Versões',
    'Simulador IG',
    'Mover / Copiar / Duplicar',
    'Preferências do Workspace',
  ]) {
    assert.ok(ws.includes(label), `Menu ⋮ deve conter ação: ${label}`);
  }
  console.log('✓ Menu Overflow (⋮) com mobileMoreRef envolvendo botão + popover e todas as ações');
}

// 3. Persistência em localStorage, toolbarAnchor, painéis laterais e resetToDefault
{
  const storage = new Map();
  const prevWin = globalThis.window;
  globalThis.window = {
    innerWidth: 1440,
    innerHeight: 900,
    matchMedia: () => ({ matches: false }),
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
  };

  const rt1 = createReactHooksRuntime();
  const loader = createTsTestLoader(
    ['packages/studio-core/src/hooks/useStudioWorkspaceLayout.ts'],
    { react: rt1.reactMock }
  );
  try {
    const { useStudioWorkspaceLayout } = loader.requireModule(
      'packages/studio-core/src/hooks/useStudioWorkspaceLayout.ts'
    );

    let s = rt1.render((uid) => useStudioWorkspaceLayout(uid), 'wave5-user');
    s = rt1.rerender('wave5-user');

    s.setToolbarAnchor('right');
    s = rt1.rerender('wave5-user');
    assert.equal(s.toolbarAnchor, 'right');
    assert.equal(s.stageBounds.right, 288 + 56);

    s.toggleLeftPanel(false);
    s = rt1.rerender('wave5-user');
    assert.equal(s.leftPanelOpen, false);
    assert.equal(s.stageBounds.left, 0);
    rt1.unmount();

    // Simula F5 (nova montagem lendo localStorage)
    const rt2 = createReactHooksRuntime();
    const loader2 = createTsTestLoader(
      ['packages/studio-core/src/hooks/useStudioWorkspaceLayout.ts'],
      { react: rt2.reactMock }
    );
    const { useStudioWorkspaceLayout: useLayoutReloaded } = loader2.requireModule(
      'packages/studio-core/src/hooks/useStudioWorkspaceLayout.ts'
    );
    let s2 = rt2.render((uid) => useLayoutReloaded(uid), 'wave5-user');
    s2 = rt2.rerender('wave5-user');
    assert.equal(s2.toolbarAnchor, 'right', 'toolbarAnchor deve persistir após F5');
    assert.equal(s2.leftPanelOpen, false, 'leftPanelOpen deve persistir após F5');

    s2.resetToDefault();
    s2 = rt2.rerender('wave5-user');
    assert.equal(s2.toolbarAnchor, 'left');
    assert.equal(s2.preset, 'dual-studio');
    assert.equal(s2.leftPanelOpen, true);
    assert.equal(s2.rightPanelOpen, true);

    rt2.unmount();
    loader2.cleanup();
  } finally {
    loader.cleanup();
    globalThis.window = prevWin;
  }
  console.log('✓ toolbarAnchor, painéis laterais, stageBounds, persistência F5 e resetToDefault');
}

// 4. Blindagem UUID na Migration 32
{
  const mig32 = fs.readFileSync(
    path.join(ROOT_DIR, 'supabase/migrations/newsqls/32_workspace_tags_and_search.sql'),
    'utf8'
  );
  assert.ok(mig32.includes('can_view_tagged_project('), 'Migration 32 deve usar can_view_tagged_project');
  assert.equal(
    mig32.includes('public.can_view_project(entity_id::uuid)'),
    false,
    'Policy RLS não deve fazer cast direto entity_id::uuid'
  );
  console.log('✓ Migration 32 blindada com can_view_tagged_project');
}

console.log('\n✅ WAVE 5 TESTS PASSED (0 failures)');
