// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  ORG_DRIVE_PATHS,
  ORG_DRIVE_CANONICAL_FOLDERS,
  ORG_DRIVE_P7A_PROTECTED_FOLDERS,
  normalizeOrgDrivePath,
  isSafeOrgDrivePath,
  buildSubteamDrivePath,
  buildStudioProjectDrivePath,
  getDefaultDeliveryFolderForProjectType,
  isP7AProtectedDrivePath,
  resolveVirtualShortcutPath,
} from '../src/lib/studio/org-drive-paths.ts';

import {
  ESSENTIAL_METHODOLOGY_DIMENSIONS,
  RECOMMENDED_METHODOLOGY_DIMENSIONS,
  ALL_BUILTIN_METHODOLOGY_DIMENSIONS,
  REFERENCE_METHODOLOGY_DIMENSION,
  STANDARD_SUGGESTION_METHODOLOGY_DIMENSIONS,
  validateMethodologyDimensionKey,
  slugifyMethodologyDimensionKey,
  createEmptyMethodologyDocument,
  parseProjectMethodology,
  serializeLegacyMethodologyFields,
  computeMethodologyCompleteness,
  generatePublicProposalMarkdown,
} from '../src/lib/studio/methodology-schema.ts';

import {
  HUB_CHANNELS,
  HUB_MEDIA_BLOCK_TYPES,
  HUB_PEDAGOGICAL_BLOCK_TYPES,
  HUB_ALL_BLOCK_TYPES,
  HUB_BLOCK_CATALOG,
  createHubBlock,
  isHubBlockContentEmpty,
  buildHubBlocksFromMethodology,
  mergeMethodologyIntoHubBlocks,
  buildPedagogicalSuggestions,
  stripStudioBlockMeta,
} from '../src/lib/studio/hub-methodology-kit.ts';

console.log('======================================================================');
console.log('TESTES M1B: ORG_DRIVE_PATHS, METHODOLOGY SCHEMA & HUB METHODOLOGY KIT');
console.log('======================================================================\n');

// ---------------------------------------------------------------------------
// 1. ORG_DRIVE_PATHS — Alinhamento 100% com Migration 21
// ---------------------------------------------------------------------------
{
  const mig21Sql = fs.readFileSync(
    path.resolve('supabase/migrations/newsqls/21_studio_formats_methodology_and_org_drive.sql'),
    'utf8'
  );

  assert.equal(ORG_DRIVE_CANONICAL_FOLDERS.length, 15, 'Devem existir exatamente 15 pastas canônicas.');
  for (const folder of ORG_DRIVE_CANONICAL_FOLDERS) {
    assert.ok(
      mig21Sql.includes(`'${folder}'`),
      `Pasta canônica "${folder}" precisa existir em provision_org_drive_folders() na Migration 21.`
    );
  }

  // Subequipes imutáveis por UUID
  const subteamPath = buildSubteamDrivePath('subteam_1234', 'roteiros/v1');
  assert.equal(subteamPath, 'Equipes/subteam_1234/roteiros/v1');
  assert.throws(() => buildSubteamDrivePath('../hack'), /inválido/i);

  // Projeto Studio
  const projPath = buildStudioProjectDrivePath('Óptica & Arco-Íris!', 'A1B2C3D4-5555-6666', 'wip');
  assert.equal(projPath, '3 - Comunicação/Projetos Studio/optica-arco-iris-a1b2c3d4/wip');

  // Destinos padrão por project_type
  assert.equal(getDefaultDeliveryFolderForProjectType('insta_carrossel'), ORG_DRIVE_PATHS.COMM_INSTAGRAM);
  assert.equal(getDefaultDeliveryFolderForProjectType('poster'), ORG_DRIVE_PATHS.COMM_POSTERS_FLYERS);
  assert.equal(getDefaultDeliveryFolderForProjectType('video'), ORG_DRIVE_PATHS.COMM_VIDEOS);
  assert.equal(getDefaultDeliveryFolderForProjectType('latex'), ORG_DRIVE_PATHS.COMM_SCRIPTS_PROPOSALS);
  assert.equal(getDefaultDeliveryFolderForProjectType('post_hub'), ORG_DRIVE_PATHS.STUDIO_READY);

  // Trava P7-A direta
  for (const p of ORG_DRIVE_P7A_PROTECTED_FOLDERS) {
    assert.equal(isP7AProtectedDrivePath(p), true, `"${p}" deve ser protegido por P7-A.`);
    assert.equal(isP7AProtectedDrivePath(`${p}/entrega_final.png`), true);
  }
  assert.equal(
    isP7AProtectedDrivePath('3 - Comunicação/Vídeos/brutos/take01.mp4'),
    false,
    'Vídeos/brutos deve permanecer livre antes da aprovação final.'
  );
  assert.equal(isP7AProtectedDrivePath('studio/modelos/capa.json'), false);
  assert.equal(isP7AProtectedDrivePath('Equipes/abc-123/rascunho.png'), false);
  assert.equal(isP7AProtectedDrivePath('3 - Comunicação/Projetos Studio/teste-1234/wip/a.png'), false);

  // Segurança de path
  assert.equal(isSafeOrgDrivePath('../segredo'), false);
  assert.equal(isSafeOrgDrivePath('/absoluto/teste'), false);
  assert.equal(isSafeOrgDrivePath('3 - Comunicação/Instagram/post.png'), true);
  assert.equal(normalizeOrgDrivePath('3 - Comunicação\\Instagram//post.png/'), '3 - Comunicação/Instagram/post.png');

  console.log('✔ ORG_DRIVE_PATHS alinhado 100% à Migration 21 + regras P7-A (/brutos livre).');
}

// ---------------------------------------------------------------------------
// 2. resolveVirtualShortcutPath() — Anti-loop (profundidade máx. 1) pré-P7-A
// ---------------------------------------------------------------------------
{
  const orgA = '11111111-1111-1111-1111-111111111111';
  const shortcuts = [
    {
      organization_id: orgA,
      relative_path: 'Equipes/sub-optica/atalho-insta',
      is_virtual_shortcut: true,
      shortcut_target_path: '3 - Comunicação/Instagram',
      shortcut_target_org_id: orgA,
      display_name_snapshot: 'Instagram Oficial',
    },
    {
      organization_id: orgA,
      relative_path: 'Equipes/sub-optica/atalho-brutos',
      is_virtual_shortcut: true,
      shortcut_target_path: '3 - Comunicação/Vídeos/brutos',
      shortcut_target_org_id: orgA,
      display_name_snapshot: 'Vídeos Brutos',
    },
    {
      organization_id: orgA,
      relative_path: 'Equipes/sub-optica/atalho-cadeia',
      is_virtual_shortcut: true,
      shortcut_target_path: 'Equipes/sub-optica/atalho-insta/sub',
      shortcut_target_org_id: orgA,
      display_name_snapshot: 'Cadeia Proibida',
    },
    {
      organization_id: orgA,
      relative_path: 'Equipes/sub-optica/atalho-self',
      is_virtual_shortcut: true,
      shortcut_target_path: 'Equipes/sub-optica/atalho-self/subpasta',
      shortcut_target_org_id: orgA,
      display_name_snapshot: 'Self Loop',
    },
  ];

  // 2.1 Atalho em pasta livre apontando para pasta oficial protegida -> EXIGE P7-A!
  const resProtected = resolveVirtualShortcutPath(
    'Equipes/sub-optica/atalho-insta/campanha_laser.png',
    shortcuts,
    { currentOrgId: orgA }
  );
  assert.equal(resProtected.ok, true);
  if (resProtected.ok) {
    assert.equal(resProtected.wasShortcut, true);
    assert.equal(resProtected.depth, 1);
    assert.equal(resProtected.resolvedPath, '3 - Comunicação/Instagram/campanha_laser.png');
    assert.equal(
      resProtected.requiresP7AApproval,
      true,
      'Atalho que resolve para 3 - Comunicação/Instagram precisa ativar trava P7-A.'
    );
    assert.equal(resProtected.auditTarget, 'org_drive_entrega');
  }

  // 2.2 Atalho apontando para Vídeos/brutos -> livre de P7-A
  const resRaw = resolveVirtualShortcutPath(
    'Equipes/sub-optica/atalho-brutos/take_02.mp4',
    shortcuts,
    { currentOrgId: orgA }
  );
  assert.equal(resRaw.ok, true);
  if (resRaw.ok) {
    assert.equal(resRaw.wasShortcut, true);
    assert.equal(resRaw.resolvedPath, '3 - Comunicação/Vídeos/brutos/take_02.mp4');
    assert.equal(resRaw.requiresP7AApproval, false);
  }

  // 2.3 Proteção contra cadeia de atalhos (profundidade > 1)
  const resChain = resolveVirtualShortcutPath(
    'Equipes/sub-optica/atalho-cadeia/arquivo.png',
    shortcuts,
    { currentOrgId: orgA }
  );
  assert.equal(resChain.ok, false);
  if (!resChain.ok) {
    assert.equal(resChain.errorCode, 'SHORTCUT_CHAIN_EXCEEDED');
  }

  // 2.4 Proteção contra self-loop / pai-filho
  const resLoop = resolveVirtualShortcutPath(
    'Equipes/sub-optica/atalho-self/a.png',
    shortcuts,
    { currentOrgId: orgA }
  );
  assert.equal(resLoop.ok, false);
  if (!resLoop.ok) {
    assert.equal(resLoop.errorCode, 'SHORTCUT_LOOP_DETECTED');
  }

  // 2.5 Path traversal bloqueado
  const resBad = resolveVirtualShortcutPath('Equipes/../../etc/passwd', shortcuts, { currentOrgId: orgA });
  assert.equal(resBad.ok, false);
  if (!resBad.ok) {
    assert.equal(resBad.errorCode, 'INVALID_PATH');
  }

  console.log('✔ resolveVirtualShortcutPath() anti-loop (profundidade máx. 1) e trava pré-P7-A validados.');
}

// ---------------------------------------------------------------------------
// 3. methodology-schema.ts — 3 Essenciais + 6 Recomendadas + Retrocompat M20
// ---------------------------------------------------------------------------
{
  assert.equal(ESSENTIAL_METHODOLOGY_DIMENSIONS.length, 3);
  assert.equal(RECOMMENDED_METHODOLOGY_DIMENSIONS.length, 6);
  assert.equal(ALL_BUILTIN_METHODOLOGY_DIMENSIONS.length, 9);
  assert.equal(REFERENCE_METHODOLOGY_DIMENSION.dimensionKey, 'fontes_referencias');
  assert.equal(REFERENCE_METHODOLOGY_DIMENSION.hubBlockType, 'reference');
  assert.equal(STANDARD_SUGGESTION_METHODOLOGY_DIMENSIONS.length, 7);
  assert.equal(getDefaultDeliveryFolderForProjectType('texto'), ORG_DRIVE_PATHS.COMM_SCRIPTS_PROPOSALS);

  assert.equal(validateMethodologyDimensionKey('acessibilidade_libras'), true);
  assert.equal(validateMethodologyDimensionKey('A'), false);
  assert.equal(validateMethodologyDimensionKey('chave inválida!'), false);
  assert.equal(slugifyMethodologyDimensionKey('Acessibilidade & Libras!'), 'acessibilidade_libras');

  // 3.1 Retrocompatibilidade com projeto antigo da Migration 20 (`methodology_json = {}`)
  const legacyParsed = parseProjectMethodology({
    methodology_json: {},
    objectives_markdown: '- Explicar difração da luz\n- Relacionar com espectroscopia estelar',
    methodology_markdown:
      '### Objetivo 1: Explicar difração\nUsar laser verde e fenda dupla na bancada.\n\n### Objetivo 2: Espectroscopia\nMostrar linhas espectrais do hidrogênio.',
    target_audience: 'Ensino Médio',
    summary: 'Experimento demonstrativo sobre ondas luminosas.',
  });

  assert.equal(legacyParsed.schemaVersion, 2);
  assert.equal(legacyParsed.migratedFromLegacy, true);
  assert.equal(legacyParsed.objectives.length, 2);
  assert.equal(legacyParsed.objectives[0].title, 'Explicar difração da luz');
  assert.equal(
    legacyParsed.objectives[0].dimensions.como,
    'Usar laser verde e fenda dupla na bancada.'
  );
  assert.equal(
    legacyParsed.objectives[1].dimensions.como,
    'Mostrar linhas espectrais do hidrogênio.'
  );
  assert.equal(legacyParsed.targetAudience, 'Ensino Médio');

  // 3.2 Retrocompatibilidade quando há texto livre em methodology_markdown sem objectives_markdown
  const freeTextLegacy = parseProjectMethodology({
    methodology_json: null,
    objectives_markdown: '',
    methodology_markdown: 'Gravar demonstração prática no pátio com alunos.',
  });
  assert.equal(freeTextLegacy.objectives.length, 1);
  assert.equal(
    freeTextLegacy.objectives[0].dimensions.como,
    'Gravar demonstração prática no pátio com alunos.'
  );

  // 3.3 Aviso suave Q7 e completude
  const reportIncomplete = computeMethodologyCompleteness(legacyParsed);
  assert.equal(reportIncomplete.hasSoftWarningQ7, true);
  assert.equal(reportIncomplete.essentialsFilledTotal, 2);
  assert.equal(reportIncomplete.essentialsExpectedTotal, 6);
  assert.equal(reportIncomplete.recommendedFilledUnique, 0);

  // Completando as 3 essenciais + 4 recomendadas + customizada
  const fullDoc = createEmptyMethodologyDocument({
    targetAudience: 'Estudantes do Ensino Médio e público geral',
    languageRegister: 'jovem',
    summary: 'Como um prisma revela do que as estrelas são feitas.',
    references: ['IFUSP — Notas de Óptica Física', 'NASA — Spectroscopy 101'],
    customDimensions: [
      {
        dimensionKey: 'acessibilidade_audiodescricao',
        label: 'Audiodescrição & Contraste',
        shortLabel: 'Acessibilidade',
        description: 'Garante leitura por leitores de tela.',
        promptQuestion: 'Quais descrições visuais são necessárias?',
        placeholder: '',
        tier: 'custom',
        displayOrder: 100,
      },
    ],
    objectives: [
      {
        id: 'obj_1',
        title: 'Demonstrar a decomposição da luz branca',
        dimensions: {
          como: 'Projetar luz branca através de um prisma de vidro em sala escurecida.',
          formato: 'Carrossel 4:5 com 5 slides + vídeo curto de 30s.',
          recursos: 'Prisma de vidro, lanterna LED branca e cartolina preta.',
          contexto_historico: 'Newton (1666) demonstrou que as cores já estão na luz branca.',
          contexto_social: 'Ajuda a entender arco-íris, filtros solares e telas digitais.',
          objeto_mundo: 'A espectroscopia permite identificar gases em exoplanetas.',
          reflexao_engajamento: 'Se o Sol emitisse apenas luz azul, como veríamos uma folha verde?',
          acessibilidade_audiodescricao: 'Descrever a faixa de cores do vermelho ao violeta.',
        },
        glossaryTerms: [
          { term: 'Espectro', definition: 'Conjunto de cores ou frequências que compõem a luz.' },
        ],
        quizPrompt: {
          question: 'O que o prisma faz com a luz branca?',
          options: ['Cria novas cores', 'Separa as cores já presentes na luz'],
          correctAnswer: 1,
        },
      },
    ],
  });

  const reportComplete = computeMethodologyCompleteness(fullDoc);
  assert.equal(reportComplete.hasSoftWarningQ7, false);
  assert.equal(reportComplete.essentialCoveragePercent, 100);
  assert.equal(reportComplete.recommendedFilledUnique, 4);
  assert.equal(reportComplete.recommendedTarget, 6);
  assert.deepEqual(reportComplete.missingRecommendedUnique, [
    'contexto_politico',
    'mundo_objeto',
  ]);

  // Serialização legada preserva conteúdo
  const legacySerialized = serializeLegacyMethodologyFields(fullDoc);
  assert.ok(legacySerialized.objectives_markdown.includes('Demonstrar a decomposição da luz branca'));
  assert.ok(legacySerialized.methodology_markdown.includes('### Objetivo 1:'));

  // 3.4 Gerador unificado de proposta.md
  const proposalMd = generatePublicProposalMarkdown(
    {
      title: 'Luz Branca e Espectroscopia',
      projectType: 'insta_carrossel',
      hubChannel: 'fluxo',
      organizationName: 'Show da Física IFUSP',
      subteamName: 'Óptica',
      methodologyVersion: 3,
    },
    fullDoc
  );

  assert.ok(proposalMd.startsWith('# Luz Branca e Espectroscopia\n'));
  assert.ok(proposalMd.includes('**Organização:** Show da Física IFUSP'));
  assert.ok(proposalMd.includes('**Canal HUB:** Fluxo (Divulgação Científica)'));
  assert.ok(proposalMd.includes('### Objetivo 1: Demonstrar a decomposição da luz branca'));
  assert.ok(proposalMd.includes('**Como vamos explicar (Estratégia):**'));
  assert.ok(proposalMd.includes('**Contexto Histórico:** Newton (1666)'));
  assert.ok(proposalMd.includes('**Audiodescrição & Contraste:**'));
  assert.ok(proposalMd.includes('**Termos-chave (Glossário):**'));
  assert.ok(proposalMd.includes('**Verificação (Quiz):**'));
  assert.ok(proposalMd.includes('## Referências'));
  assert.equal(
    proposalMd.includes('Contexto Político'),
    false,
    'Dimensões vazias não devem aparecer em proposta.md.'
  );

  console.log('✔ methodology-schema.ts (3 essenciais + 6 recomendadas + retrocompat M20 + proposta.md) validado.');

  // ---------------------------------------------------------------------------
  // 4. hub-methodology-kit.ts — 22 Blocos (14 Mídia + 8 Pedagógico), Fluxo|Arte|Logs & Merge Não Destrutivo
  // ---------------------------------------------------------------------------
  assert.equal(HUB_CHANNELS.length, 3);
  assert.deepEqual(
    HUB_CHANNELS.map((c) => c.id),
    ['fluxo', 'arte', 'logs']
  );
  assert.equal(HUB_MEDIA_BLOCK_TYPES.length, 14);
  assert.equal(HUB_PEDAGOGICAL_BLOCK_TYPES.length, 8);
  assert.equal(HUB_ALL_BLOCK_TYPES.length, 22);
  assert.equal(HUB_BLOCK_CATALOG.length, 22);

  let seq = 1;
  const detId = () => `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;

  const generatedBlocks = buildHubBlocksFromMethodology(fullDoc, {
    channel: 'fluxo',
    idFactory: detId,
  });
  const generatedTypes = generatedBlocks.map((b) => b.type);

  // Deve gerar SOMENTE blocos preenchidos!
  assert.deepEqual(generatedTypes, [
    'text',
    'context_history',
    'context_social',
    'context_object_world',
    'reflection',
    'quiz',
    'glossary',
    'reference',
  ]);
  for (const blk of generatedBlocks) {
    assert.equal(isHubBlockContentEmpty(blk), false, `Bloco gerado "${blk.type}" não pode estar vazio.`);
  }
  assert.equal(generatedTypes.includes('context_political'), false);
  assert.equal(generatedTypes.includes('context_world_object'), false);

  // Merge 100% NÃO DESTRUTIVO:
  // - Bloco 'text' já editado manualmente pelo usuário -> PRESERVADO intacto!
  // - Bloco 'image' adicionado manualmente -> PRESERVADO intacto!
  // - Bloco 'context_history' existente mas VAZIO -> PREENCHIDO mantendo o mesmo ID!
  // - Demais blocos preenchidos na metodologia -> ANEXADOS ao final!
  const existingBlocks = [
    createHubBlock('text', { text: 'Texto autoral editado no /enviar — NÃO APAGAR!' }, { id: 'keep-text-1' }),
    createHubBlock('image', { url: 'https://cdn.example/prisma.jpg', caption: 'Prisma' }, { id: 'keep-img-1' }),
    createHubBlock('context_history', { text: '' }, { id: 'empty-hist-1' }),
  ];

  const merged = mergeMethodologyIntoHubBlocks(existingBlocks, fullDoc, {
    channel: 'fluxo',
    idFactory: detId,
  });

  // Ordem dos blocos existentes intacta
  assert.equal(merged.blocks[0].id, 'keep-text-1');
  assert.equal(merged.blocks[0].content.text, 'Texto autoral editado no /enviar — NÃO APAGAR!');
  assert.equal(merged.blocks[1].id, 'keep-img-1');
  assert.equal(merged.blocks[1].content.url, 'https://cdn.example/prisma.jpg');
  // Bloco vazio preenchido preservando ID
  assert.equal(merged.blocks[2].id, 'empty-hist-1');
  assert.ok(String(merged.blocks[2].content.text).includes('Newton (1666)'));

  assert.deepEqual(merged.preservedExistingTypes, ['text']);
  assert.deepEqual(merged.filledEmptyTypes, ['context_history']);
  assert.deepEqual(merged.addedTypes, [
    'context_social',
    'context_object_world',
    'reflection',
    'quiz',
    'glossary',
    'reference',
  ]);

  // Gaveta de Sugestões Pedagógicas deve mostrar apenas os faltantes (`context_political`, `context_world_object`)
  const suggestions = buildPedagogicalSuggestions(fullDoc, merged.blocks, 'fluxo');
  const suggestionTypes = suggestions.map((s) => s.blockType);
  assert.deepEqual(suggestionTypes.sort(), ['context_political', 'context_world_object']);
  const starter = suggestions[0].createStarterBlock();
  assert.equal(starter.type, suggestions[0].blockType);

  // stripStudioBlockMeta remove sourceDimensionKey
  const cleanPayload = stripStudioBlockMeta(merged.blocks);
  for (const b of cleanPayload) {
    assert.deepEqual(Object.keys(b).sort(), ['content', 'id', 'type']);
  }

  // Dimensão dedicada fontes_referencias mapeia para bloco 'reference' mesmo sem doc.references
  const refDimDoc = createEmptyMethodologyDocument({
    objectives: [
      {
        id: 'obj_ref',
        title: 'Citar fontes primárias',
        dimensions: {
          como: 'Apresentar dados experimentais.',
          formato: 'Texto / Artigo',
          recursos: 'PDF base',
          fontes_referencias: 'Einstein (1905), Annalen der Physik.',
        },
      },
    ],
  });
  const refBlocks = buildHubBlocksFromMethodology(refDimDoc, { channel: 'fluxo', idFactory: detId });
  assert.ok(refBlocks.some((b) => b.type === 'reference' && String(b.content.text).includes('Einstein (1905)')));
  const refSugs = buildPedagogicalSuggestions(refDimDoc, refBlocks, 'fluxo');
  assert.equal(refSugs.some((s) => s.blockType === 'reference'), false);

  console.log('✔ hub-methodology-kit.ts (21 blocos, Fluxo|Arte|Logs, merge não destrutivo e sugestões) validado.');
}

console.log('\n✅ Todos os testes de M1B (ORG_DRIVE_PATHS + Metodologia + Kit HUB) passaram!');
