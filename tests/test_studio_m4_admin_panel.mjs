#!/usr/bin/env node
// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import {
  ALL_BUILTIN_METHODOLOGY_DIMENSIONS,
  slugifyMethodologyDimensionKey,
  validateMethodologyDimensionKey,
} from '../src/lib/studio/methodology-schema.ts';
import { ORG_DRIVE_PATHS } from '../src/lib/studio/org-drive-paths.ts';

const ROOT_DIR = process.cwd();
const UUID_LITERAL_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;

function readProjectFile(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function runTests() {
  // 1. Auditoria de cards aninhados e dark hardcoded nos escopos studio e admin
  for (const scope of ['studio', 'admin']) {
    const auditOutput = execFileSync(
      'node',
      ['scripts/audit-card-nesting.mjs', `--scope=${scope}`, '--fail-on-error'],
      { cwd: ROOT_DIR, encoding: 'utf8' }
    );
    assert.match(auditOutput, /Fundos dark hardcoded fora de canvas\/darkroom: 0/);
    assert.match(auditOutput, /Cards aninhados \(card dentro de card\): 0/);
  }
  console.log('✔ Auditoria de cards/contraste passou (0 violações em studio e admin).');

  // 2. Zero cores hex hardcoded, zero alert/prompt/confirm e zero UUID hardcoded nos arquivos do M4
  const M4_STRICT_FILES = [
    'src/app/(dashboard)/admin/page.tsx',
    'src/app/(dashboard)/admin/actions.ts',
    'src/components/admin/UnifiedAdminPanelClient.tsx',
    'src/components/organizacoes/OrganizationHierarchyPanel.tsx',
  ];

  for (const file of M4_STRICT_FILES) {
    const src = readProjectFile(file);
    const uuidMatches = src.match(UUID_LITERAL_RE) || [];
    assert.equal(
      uuidMatches.length,
      0,
      `${file} não pode conter UUID hardcoded (encontrado: ${uuidMatches.join(', ')})`
    );
    assert.doesNotMatch(
      src,
      /\b(?:window\.)?(?:alert|prompt|confirm)\s*\(/,
      `${file} não pode chamar alert/prompt/confirm`
    );
  }

  for (const uiFile of [
    'src/app/(dashboard)/admin/page.tsx',
    'src/components/admin/UnifiedAdminPanelClient.tsx',
    'src/components/organizacoes/OrganizationHierarchyPanel.tsx',
  ]) {
    const src = readProjectFile(uiFile);
    const hexMatches = src.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    assert.equal(
      hexMatches.length,
      0,
      `${uiFile} não pode conter cores hex hardcoded (encontrado: ${hexMatches.join(', ')})`
    );
  }
  console.log('✔ Zero hex hardcoded, zero alert/prompt/confirm e zero UUID hardcoded nos arquivos M4.');

  // 3. Entrada Painel Administrativo em AurtisticNavbar + rota privada em Navbar.tsx
  const navbarWrapperSrc = readProjectFile('src/components/Navbar.tsx');
  assert.match(navbarWrapperSrc, /'\/admin'/);

  const aurtisticNavbarSrc = readProjectFile('src/components/dashboard/AurtisticNavbar.tsx');
  assert.match(aurtisticNavbarSrc, /getAdminPanelAccessAction/);
  assert.match(aurtisticNavbarSrc, /adminAccess\.hasAccess/);
  assert.match(aurtisticNavbarSrc, /href="\/admin"/);
  assert.match(aurtisticNavbarSrc, /Painel Administrativo/);
  console.log('✔ Entrada Painel Administrativo (/admin) condicionada ao acesso de admin/owner/global.');

  // 4. Reuso direto de OrganizationHierarchyPanel sem duplicação em UnifiedAdminPanelClient
  const adminClientSrc = readProjectFile('src/components/admin/UnifiedAdminPanelClient.tsx');
  assert.match(
    adminClientSrc,
    /from '@\/components\/organizacoes\/OrganizationHierarchyPanel'/
  );
  assert.match(adminClientSrc, /<OrganizationHierarchyPanel\b/);
  assert.doesNotMatch(adminClientSrc, /upsertOrganizationRoleAction/);
  assert.doesNotMatch(adminClientSrc, /transferOrganizationOwnershipAction/);
  console.log('✔ Aba Organização de /admin reutiliza OrganizationHierarchyPanel diretamente.');

  // 5. Transferência segura ao excluir subequipe (V3-Q6) via RPC transfer_subteam_assets_and_delete
  const hierarchyActionsSrc = readProjectFile('src/app/(dashboard)/organizacoes/hierarchy-actions.ts');
  assert.match(hierarchyActionsSrc, /export async function transferSubteamAssetsAndDeleteAction/);
  assert.match(hierarchyActionsSrc, /transfer_subteam_assets_and_delete/);
  assert.match(hierarchyActionsSrc, /is_platform_global_admin/);
  assert.doesNotMatch(hierarchyActionsSrc, UUID_LITERAL_RE);

  const hierarchyPanelSrc = readProjectFile('src/components/organizacoes/OrganizationHierarchyPanel.tsx');
  assert.match(hierarchyPanelSrc, /transferSubteamAssetsAndDeleteAction/);
  assert.match(hierarchyPanelSrc, /ORG_DRIVE_PATHS/);
  assert.match(hierarchyPanelSrc, /Selecione a subequipe de destino/);
  assert.match(hierarchyPanelSrc, /Selecione a pasta da organização/);
  assert.match(hierarchyPanelSrc, /display_name_snapshot/);
  assert.match(hierarchyPanelSrc, /Nenhum arquivo físico será apagado/);
  assert.doesNotMatch(hierarchyPanelSrc, /subteams\[0\]/);
  console.log('✔ Diálogo inline V3-Q6 exige destino explícito e preserva arquivos com display_name_snapshot.');

  // 6. Curadoria separada Org vs Global e validação server-side is_platform_global_admin()
  const adminActionsSrc = readProjectFile('src/app/(dashboard)/admin/actions.ts');
  assert.match(adminActionsSrc, /rpc\('is_platform_global_admin'\)/);
  assert.match(adminActionsSrc, /app_platform_admins/);
  assert.match(adminActionsSrc, /export async function reviewOrgMethodologyDimensionAction/);
  assert.match(adminActionsSrc, /export async function promoteDimensionToGlobalAction/);
  assert.match(adminActionsSrc, /export async function reviewGlobalDimensionDecisionAction/);
  assert.match(adminActionsSrc, /export async function createGlobalMethodologyDimensionAction/);
  assert.match(adminActionsSrc, /org_approval_status:\s*'not_applicable'/);

  // Garante que reviewOrgMethodologyDimensionAction nunca altera global_approval_status
  const orgReviewMatch = adminActionsSrc.match(
    /export async function reviewOrgMethodologyDimensionAction[\s\S]*?\n\}\n/
  );
  assert.ok(orgReviewMatch, 'reviewOrgMethodologyDimensionAction deve existir');
  assert.doesNotMatch(
    orgReviewMatch[0],
    /global_approval_status\s*:/,
    'reviewOrgMethodologyDimensionAction não pode alterar global_approval_status'
  );
  console.log('✔ Curadoria Org vs. Global isolada e blindada server-side.');

  // 7. Validação funcional de chaves de dimensão e destinos de Drive
  const customKey = slugifyMethodologyDimensionKey('Acessibilidade Sensorial & Libras');
  assert.equal(validateMethodologyDimensionKey(customKey), true);
  assert.equal(
    ALL_BUILTIN_METHODOLOGY_DIMENSIONS.some((d) => d.dimensionKey === customKey),
    false
  );
  assert.equal(ORG_DRIVE_PATHS.TEAM_ROOT, '1 - Equipe');
  assert.equal(ORG_DRIVE_PATHS.COMM_STUDIO_PROJECTS, '3 - Comunicação/Projetos Studio');
  console.log('✔ Contratos compartilhados de metodologia e ORG_DRIVE_PATHS validados.');

  console.log('\n✅ Todos os testes do Módulo M4 passaram!');
}

runTests();
