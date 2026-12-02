#!/usr/bin/env node
// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import {
  ESSENTIAL_METHODOLOGY_DIMENSIONS,
  RECOMMENDED_METHODOLOGY_DIMENSIONS,
  createEmptyMethodologyObjective,
  createEmptyMethodologyDocument,
  parseProjectMethodology,
  serializeLegacyMethodologyFields,
  computeMethodologyCompleteness,
} from '../src/lib/studio/methodology-schema.ts';

import { buildPedagogicalSuggestions } from '../src/lib/studio/hub-methodology-kit.ts';

const ROOT_DIR = process.cwd();

function readProjectFile(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function runTests() {
  // 1. Auditoria de cards aninhados e dark hardcoded no escopo Studio
  const auditOutput = execFileSync(
    'node',
    ['scripts/audit-card-nesting.mjs', '--scope=studio', '--fail-on-error'],
    { cwd: ROOT_DIR, encoding: 'utf8' }
  );
  assert.match(auditOutput, /Fundos dark hardcoded fora de canvas\/darkroom: 0/);
  assert.match(auditOutput, /Cards aninhados \(card dentro de card\): 0/);

  // 2. Verificação estática de UX/segurança nos arquivos do M3
  const M3_UI_FILES = [
    'packages/studio-core/src/components/StudioProjectIdeaPanel.tsx',
    'packages/studio-core/src/components/StudioProjectShellView.tsx',
  ];

  for (const file of M3_UI_FILES) {
    const src = readProjectFile(file);
    const hexMatches = src.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    assert.equal(
      hexMatches.length,
      0,
      `${file} não pode conter cores hex hardcoded (encontrado: ${hexMatches.join(', ')})`
    );
    assert.doesNotMatch(
      src,
      /\b(?:window\.)?(?:alert|prompt|confirm)\s*\(/,
      `${file} não pode chamar alert/prompt/confirm`
    );
  }

  // 3. Garantias arquiteturais de reuso real em StudioProjectIdeaPanel.tsx
  const ideaSrc = readProjectFile('packages/studio-core/src/components/StudioProjectIdeaPanel.tsx');

  // Reuso dos módulos M1B, M2 e M0
  assert.match(ideaSrc, /from '\.\.\/lib\/methodology-schema'/);
  assert.match(ideaSrc, /from '\.\.\/lib\/hub-methodology-kit'/);
  assert.match(ideaSrc, /from '\.\.\/lib\/studio-local-recovery'/);
  assert.match(ideaSrc, /from '\.\/StudioVaultBrowserModal'/);
  assert.match(ideaSrc, /from '\.\/StudioModeContext'/);

  // Zero lógica legada paralela duplicada
  assert.doesNotMatch(ideaSrc, /function\s+parseMethodologyPerObjective/);
  assert.doesNotMatch(ideaSrc, /function\s+serializeObjectives/);
  assert.doesNotMatch(ideaSrc, /createOrganizationRequestAction/);

  // Acordeão exclusivo (1 objetivo aberto por vez) e dimensões
  assert.match(ideaSrc, /expandedObjectiveId/);
  assert.match(ideaSrc, /ESSENTIAL_METHODOLOGY_DIMENSIONS/);
  assert.match(ideaSrc, /RECOMMENDED_METHODOLOGY_DIMENSIONS/);
  assert.match(ideaSrc, /Sugerir para a organização/);
  assert.match(ideaSrc, /adapter\.methodology\.suggestDimension/);

  // Autosave 2 níveis (<300ms local + ~1.8s nuvem), recovery banner e tratamento 409
  assert.match(ideaSrc, /saveStudioRecoverySnapshot/);
  assert.match(ideaSrc, /loadStudioRecoverySnapshot/);
  assert.match(ideaSrc, /deleteStudioRecoverySnapshot/);
  assert.match(ideaSrc, /expectedMethodologyVersion/);
  assert.match(ideaSrc, /res\.status === 409/);
  assert.match(ideaSrc, /forceOverwrite:\s*true/);
  assert.match(ideaSrc, /Restaurar rascunho local/);
  assert.match(ideaSrc, /Recarregar versão mais recente/);
  assert.match(ideaSrc, /Sobrescrever com minhas alterações/);

  // Drive, Pedir Material inline, Aviso Q7, Comentários Etapa 1 e trava aprovado
  assert.match(ideaSrc, /Acessar Drive/);
  assert.match(ideaSrc, /Pedir Material/);
  assert.match(ideaSrc, /adapter\.methodology\.createMaterialRequest/);
  assert.match(ideaSrc, /hasSoftWarningQ7/);
  assert.match(ideaSrc, /Sugestões pedagógicas/);
  assert.match(ideaSrc, /adapter\.docs\.comment/);
  assert.match(ideaSrc, /adapter\.docs\.resolveComment/);
  assert.match(ideaSrc, /const isLocked = project\.phase === 'aprovado'/);

  // 4. ShellView conecta StudioProjectIdeaPanel com onUpdated não destrutivo e contexto completo
  const shellSrc = readProjectFile('packages/studio-core/src/components/StudioProjectShellView.tsx');
  assert.match(shellSrc, /handleProjectPatched/);
  assert.match(shellSrc, /methodologyDimensions=\{detail\.methodologyDimensions \|\| \[\]\}/);
  assert.match(shellSrc, /materialRequests=\{detail\.materialRequests \|\| \[\]\}/);
  assert.match(shellSrc, /comments=\{detail\.comments \|\| \[\]\}/);
  assert.match(shellSrc, /currentUserId=\{currentUserId\}/);

  // 5. Server actions M3 (409, 423, RPC create_studio_material_request_and_task, studio_methodology_dimensions)
  const actionsSrc = readProjectFile('src/app/(dashboard)/organizacoes/studio-projects-actions.ts');
  assert.match(actionsSrc, /export async function updateStudioProjectMetaAction/);
  assert.match(actionsSrc, /expectedMethodologyVersion\?:\s*number/);
  assert.match(actionsSrc, /status:\s*409/);
  assert.match(actionsSrc, /status:\s*423/);
  assert.match(actionsSrc, /export async function suggestOrgMethodologyDimensionAction/);
  assert.match(actionsSrc, /studio_methodology_dimensions/);
  assert.match(actionsSrc, /org_approval_status:\s*'pending'/);
  assert.match(actionsSrc, /global_approval_status:\s*'none'/);
  assert.match(actionsSrc, /export async function createStudioMaterialRequestAction/);
  assert.match(actionsSrc, /create_studio_material_request_and_task/);

  // 6. Teste funcional de fluxo do painel com contratos reais de M1B
  assert.equal(ESSENTIAL_METHODOLOGY_DIMENSIONS.length, 3);
  assert.equal(RECOMMENDED_METHODOLOGY_DIMENSIONS.length, 6);

  const emptyDoc = createEmptyMethodologyDocument();
  const emptyReport = computeMethodologyCompleteness(emptyDoc);
  assert.equal(emptyReport.hasSoftWarningQ7, true);

  const obj1 = createEmptyMethodologyObjective('Explicar refração da luz');
  obj1.dimensions.como = 'Experimento com copo de água e laser verde';
  obj1.dimensions.formato = 'Vídeo curto vertical de 45s';
  obj1.dimensions.recursos = 'Drive: prisma-lab.png';
  obj1.dimensions.contexto_historico = 'Experimentos de Newton com prismas';

  const obj2 = createEmptyMethodologyObjective('Conectar com lentes corretivas');
  obj2.dimensions.como = 'Comparar lente convergente e divergente';
  obj2.dimensions.formato = 'Carrossel com 4 quadros';
  obj2.dimensions.recursos = 'Ilustração vetorial de raios';

  const filledDoc = {
    ...emptyDoc,
    targetAudience: 'Ensino Médio',
    objectives: [obj1, obj2],
  };

  const report = computeMethodologyCompleteness(filledDoc);
  assert.equal(report.totalObjectives, 2);
  assert.equal(report.essentialsFilledTotal, 6);
  assert.equal(report.essentialsExpectedTotal, 6);
  assert.equal(report.essentialCoveragePercent, 100);
  assert.equal(report.recommendedFilledUnique, 1);
  assert.equal(report.recommendedTarget, 6);
  assert.equal(report.hasSoftWarningQ7, false);

  const suggestionsBefore = buildPedagogicalSuggestions(emptyDoc, [], 'fluxo');
  const suggestionsAfter = buildPedagogicalSuggestions(filledDoc, [], 'fluxo');
  assert.ok(
    suggestionsAfter.length < suggestionsBefore.length,
    'Preencher dimensões deve reduzir sugestões pedagógicas pendentes'
  );
  assert.equal(
    suggestionsAfter.some((s) => s.dimensionKey === 'contexto_historico'),
    false,
    'Dimensão já preenchida não deve aparecer como sugestão pendente'
  );

  const legacyFields = serializeLegacyMethodologyFields(filledDoc);
  const reparsed = parseProjectMethodology({
    methodology_json: filledDoc,
    ...legacyFields,
  });
  assert.equal(reparsed.objectives.length, 2);
  assert.equal(reparsed.objectives[0].dimensions.como, obj1.dimensions.como);

  console.log('✓ M3 Studio Methodology Panel: todos os testes passaram!');
}

runTests();
