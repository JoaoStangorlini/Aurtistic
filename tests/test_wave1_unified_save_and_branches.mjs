// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import { createTsTestLoader, createReactHooksRuntime } from './_studio_ts_harness.mjs';

console.log('=== Wave 1 Behavioral Tests: Unified Save, Branches, Titles & Unlimited Drafts ===');

const runtime = createReactHooksRuntime();
const loader = createTsTestLoader(
  [
    'packages/studio-core/src/hooks/useUnifiedStudioSave.ts',
    'packages/studio-core/src/components/studio-helpers.ts',
    'packages/studio-core/src/lib/studio-session-keys.ts',
    'packages/studio-core/src/lib/canvas-formats.ts',
    'packages/studio-core/src/lib/org-brand-tokens.ts',
    'packages/studio-core/src/lib/studio-idb.ts',
  ],
  {
    react: runtime.reactMock,
  }
);

try {
  const { useUnifiedStudioSave } = loader.requireModule(
    'packages/studio-core/src/hooks/useUnifiedStudioSave.ts'
  );
  const { stripColorSyntaxTags, formatSavedTime } = loader.requireModule(
    'packages/studio-core/src/components/studio-helpers.ts'
  );
  const {
    cleanCanvasTextForTitle,
    generateStudioDraftId,
  } = loader.requireModule('packages/studio-core/src/lib/studio-session-keys.ts');
  const { buildStorageKey } = loader.requireModule(
    'packages/studio-core/src/lib/studio-idb.ts'
  );

  // Helper para criar slide mínimo válido
  const makeSlides = (label) => [
    {
      id: 'slide-1',
      aspectRatio: '1:1',
      backgroundColor: '#000000',
      layers: [{ id: 'l1', type: 'text', text: label }],
    },
  ];

  // =========================================================================
  // 1. 5 edições rápidas concorrentes -> 0 erros 409 falsos + fila sequencial
  // =========================================================================
  {
    let serverRevision = 1;
    let inFlightCount = 0;
    let maxConcurrent = 0;
    let false409Count = 0;
    const savedPayloads = [];

    const hookPropsBase = {
      enabled: true,
      mode: 'project',
      projectId: 'proj-1',
      branchId: 'branch-1',
      scopeKey: 'org:labdiv',
      draftId: null,
      currentUserId: 'user-a',
      aspectRatio: '1:1',
      initialRevision: 1,
      debounceMs: 5,
      onSave: async (payload) => {
        inFlightCount += 1;
        maxConcurrent = Math.max(maxConcurrent, inFlightCount);
        await new Promise((r) => setTimeout(r, 15));
        inFlightCount -= 1;

        if (payload.expectedRevision !== serverRevision) {
          false409Count += 1;
          return {
            ok: false,
            status: 409,
            conflict: true,
            revision: serverRevision,
            lastSavedBy: 'user-a',
          };
        }
        serverRevision += 1;
        savedPayloads.push(payload);
        return {
          ok: true,
          status: 200,
          revision: serverRevision,
          updatedAt: new Date().toISOString(),
          lastSavedBy: 'user-a',
        };
      },
    };

    const rt = createReactHooksRuntime();
    const loaderSeq = createTsTestLoader(
      ['packages/studio-core/src/hooks/useUnifiedStudioSave.ts'],
      { react: rt.reactMock }
    );
    const { useUnifiedStudioSave: useSaveSeq } = loaderSeq.requireModule(
      'packages/studio-core/src/hooks/useUnifiedStudioSave.ts'
    );

    let hookRes = rt.render((p) => useSaveSeq(p), {
      ...hookPropsBase,
      slides: makeSlides('inicial'),
    });

    // Dispara 5 edições rápidas concorrentes com flushNow
    for (let i = 1; i <= 5; i += 1) {
      hookRes = rt.render((p) => useSaveSeq(p), {
        ...hookPropsBase,
        slides: makeSlides(`edit-${i}`),
      });
      void hookRes.flushNow();
    }

    // Aguarda drenar a fila sequencial
    await new Promise((r) => setTimeout(r, 150));

    assert.equal(maxConcurrent, 1, 'Fila sequencial deve garantir no máximo 1 flush em voo por vez');
    assert.equal(false409Count, 0, '5 edições rápidas concorrentes do mesmo usuário não podem gerar 409 falso');
    assert.ok(savedPayloads.length >= 2, 'Deve persistir edição inicial e edições coalescidas seguintes');
    assert.equal(
      savedPayloads[savedPayloads.length - 1].slides[0].layers[0].text,
      'edit-5',
      'Último payload salvo deve conter a 5ª edição'
    );
    rt.unmount();
    loaderSeq.cleanup();
    console.log('✓ 5 edições rápidas concorrentes: 0 erros 409 falsos e fila sequencial preservada');
  }

  // =========================================================================
  // 2. Troca rápida de projeto/branch com flush em voo -> snapshot congelado
  // =========================================================================
  {
    const rt = createReactHooksRuntime();
    const loaderSwap = createTsTestLoader(
      ['packages/studio-core/src/hooks/useUnifiedStudioSave.ts'],
      { react: rt.reactMock }
    );
    const { useUnifiedStudioSave: useSaveSwap } = loaderSwap.requireModule(
      'packages/studio-core/src/hooks/useUnifiedStudioSave.ts'
    );

    let resolveInFlight;
    const sentPayloads = [];
    const onSave = (payload) => {
      sentPayloads.push(payload);
      return new Promise((resolve) => {
        resolveInFlight = resolve;
      });
    };

    let res = rt.render((p) => useSaveSwap(p), {
      enabled: true,
      mode: 'project',
      projectId: 'proj-A',
      branchId: 'branch-A',
      scopeKey: 'org:labdiv',
      draftId: null,
      currentUserId: 'user-a',
      aspectRatio: '1:1',
      slides: makeSlides('conteudo-A'),
      initialRevision: 3,
      debounceMs: 5000,
      onSave,
    });

    // Edita A e inicia flush que fica em voo
    res = rt.render((p) => useSaveSwap(p), {
      enabled: true,
      mode: 'project',
      projectId: 'proj-A',
      branchId: 'branch-A',
      scopeKey: 'org:labdiv',
      draftId: null,
      currentUserId: 'user-a',
      aspectRatio: '1:1',
      slides: makeSlides('conteudo-A-editado'),
      initialRevision: 3,
      debounceMs: 5000,
      onSave,
    });
    const flushPromise = res.flushNow();

    // Troca imediatamente para Projeto B / Branch B enquanto A está em voo
    res = rt.render((p) => useSaveSwap(p), {
      enabled: true,
      mode: 'project',
      projectId: 'proj-B',
      branchId: 'branch-B',
      scopeKey: 'org:labdiv',
      draftId: null,
      currentUserId: 'user-a',
      aspectRatio: '1:1',
      slides: makeSlides('conteudo-B'),
      initialRevision: 10,
      debounceMs: 5000,
      onSave,
    });

    // Resolve o flush atrasado do Projeto A
    resolveInFlight({
      ok: true,
      status: 200,
      revision: 4,
      updatedAt: new Date().toISOString(),
      lastSavedBy: 'user-a',
    });
    await flushPromise;

    res = rt.rerender();
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].projectId, 'proj-A', 'Snapshot congelado deve preservar projectId original');
    assert.equal(sentPayloads[0].branchId, 'branch-A', 'Snapshot congelado deve preservar branchId original');
    assert.equal(res.status, 'idle', 'Resposta atrasada de A não pode sobrescrever status do Projeto B');
    rt.unmount();
    loaderSwap.cleanup();
    console.log('✓ Troca rápida de projeto/branch com flush em voo: snapshot congelado impede gravação cruzada');
  }

  // =========================================================================
  // 3. Conflito 409 real, skippedEmptyOverwrite e isHydratingRef anti-loop
  // =========================================================================
  {
    const rt = createReactHooksRuntime();
    const loader409 = createTsTestLoader(
      ['packages/studio-core/src/hooks/useUnifiedStudioSave.ts'],
      { react: rt.reactMock }
    );
    const { useUnifiedStudioSave: useSave409 } = loader409.requireModule(
      'packages/studio-core/src/hooks/useUnifiedStudioSave.ts'
    );

    let nextSaveResponse = {
      ok: false,
      status: 409,
      conflict: true,
      revision: 8,
      lastSavedBy: 'user-b', // outro usuário!
    };
    let saveCalls = 0;

    const baseOpts = {
      enabled: true,
      mode: 'project',
      projectId: 'proj-409',
      branchId: 'branch-main',
      scopeKey: 'org:labdiv',
      draftId: null,
      currentUserId: 'user-a',
      aspectRatio: '1:1',
      initialRevision: 5,
      debounceMs: 10,
      onSave: async () => {
        saveCalls += 1;
        return nextSaveResponse;
      },
      onCheckRemote: async () => ({
        revision: 9,
        updatedAt: new Date().toISOString(),
        lastSavedBy: 'user-b',
        aspectRatio: '1:1',
        slides: makeSlides('remoto-9'),
      }),
      onRemoteHydrate: () => {
        // Simula hidratação remota atualizando slides
      },
    };

    let res = rt.render((p) => useSave409(p), {
      ...baseOpts,
      slides: makeSlides('v1'),
    });
    res = rt.render((p) => useSave409(p), {
      ...baseOpts,
      slides: makeSlides('v2-conflito'),
    });

    // 3a. 409 de outro usuário -> conflict409 = true, status = 'conflict'
    await res.flushNow();
    res = rt.rerender();
    assert.equal(res.conflict409, true, '409 com lastSavedBy !== currentUserId deve ativar conflict409');
    assert.equal(res.status, 'conflict');

    // 3b. 409 skippedEmptyOverwrite -> não marca local_offline
    nextSaveResponse = {
      ok: false,
      status: 409,
      skippedEmptyOverwrite: true,
    };
    res = rt.render((p) => useSave409(p), {
      ...baseOpts,
      slides: makeSlides('v3-empty-guard'),
    });
    await res.flushNow();
    res = rt.rerender();
    assert.notEqual(res.status, 'local_offline', 'skippedEmptyOverwrite nunca pode marcar local_offline');
    assert.equal(res.hasPendingSave, false);

    // 3c. acceptRemoteVersion usa isHydratingRef para não disparar onSave em loop
    const savesBeforeHydrate = saveCalls;
    await res.acceptRemoteVersion();
    res = rt.render((p) => useSave409(p), {
      ...baseOpts,
      slides: makeSlides('remoto-9'),
    });
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(
      saveCalls,
      savesBeforeHydrate,
      'isHydratingRef deve impedir que hidratação de versão remota dispare onSave em loop'
    );

    rt.unmount();
    loader409.cleanup();
    console.log('✓ Conflito 409 real (last_saved_by !== currentUserId), skippedEmptyOverwrite e isHydratingRef verificados');
  }

  // =========================================================================
  // 4. stripColorSyntaxTags + cleanCanvasTextForTitle (módulos reais)
  // =========================================================================
  {
    assert.equal(
      stripColorSyntaxTags('[r:Física] **Quântica** [b:2026] [g:LabDiv] [y:USP]'),
      'Física Quântica 2026 LabDiv USP'
    );
    assert.equal(
      cleanCanvasTextForTitle('[r:Física] **Quântica** `E=mc^2` [y:Aula 1]'),
      'Física Quântica E=mc^2 Aula 1'
    );
    assert.equal(
      cleanCanvasTextForTitle('[b:### Título Longo com Markdown e Tags de Cor]'),
      'Título Longo com Markdown e Tags de Cor'
    );
    console.log('✓ stripColorSyntaxTags + cleanCanvasTextForTitle limpam [r:],[b:],[g:],[y:] e Markdown');
  }

  // =========================================================================
  // 5. formatSavedTime: null, undefined, "" e string inválida != "Invalid Date"
  // =========================================================================
  {
    for (const bad of [null, undefined, '', '   ', 'not-a-valid-date', NaN]) {
      const out = formatSavedTime(bad);
      assert.equal(out, null, `formatSavedTime(${String(bad)}) deve retornar null`);
      assert.notEqual(String(out), 'Invalid Date');
    }
    const valid = formatSavedTime('2026-12-03T14:05:00.000Z');
    assert.ok(typeof valid === 'string' && /^\d{2}:\d{2}$/.test(valid), `Timestamp válido deve formatar HH:MM (recebido: ${valid})`);
    console.log('✓ formatSavedTime nunca retorna "Invalid Date"');
  }

  // =========================================================================
  // 6. Rascunhos infinitos (12 rascunhos sem colisão) + limite visual de 9
  // =========================================================================
  {
    const createdDrafts = [];
    const seenIds = new Set();
    const seenStorageKeys = new Set();
    for (let i = 1; i <= 12; i += 1) {
      const draftId = generateStudioDraftId();
      assert.ok(!seenIds.has(draftId), 'draftId deve ser único entre os 12 rascunhos');
      seenIds.add(draftId);
      const storageKey = buildStorageKey('org:labdiv', i, 'user-1', draftId);
      assert.ok(!seenStorageKeys.has(storageKey), 'StorageKey deve ser única para cada rascunho');
      seenStorageKeys.add(storageKey);
      createdDrafts.push({
        id: draftId,
        draftId,
        slotIndex: i,
        updatedAt: new Date(1700000000000 + i * 1000).toISOString(),
      });
    }
    assert.equal(createdDrafts.length, 12);

    // Regra de exibição do Launcher (<= 9 sem botão "Ver todos"; > 9 exibe 9 + "Ver todos")
    const computeVisibleDrafts = (list, showAll) => {
      const sorted = [...list].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return {
        visible: showAll ? sorted : sorted.slice(0, 9),
        hasShowAllButton: sorted.length > 9,
      };
    };

    const view9 = computeVisibleDrafts(createdDrafts.slice(0, 9), false);
    assert.equal(view9.visible.length, 9);
    assert.equal(view9.hasShowAllButton, false, 'Com 9 rascunhos não deve mostrar botão Ver todos');

    const view12Collapsed = computeVisibleDrafts(createdDrafts, false);
    assert.equal(view12Collapsed.visible.length, 9, 'Com 12 rascunhos deve exibir 9 por padrão');
    assert.equal(view12Collapsed.hasShowAllButton, true, 'Com 12 rascunhos deve exibir botão Ver todos');

    const view12Expanded = computeVisibleDrafts(createdDrafts, true);
    assert.equal(view12Expanded.visible.length, 12, 'Ao expandir deve exibir todos os 12 rascunhos');
    console.log('✓ 12 rascunhos sem colisão + regra visual de 9 cards e botão Ver todos');
  }

  console.log('\n✅ WAVE 1 BEHAVIORAL TESTS PASSED (0 failures)');
} finally {
  loader.cleanup();
}
