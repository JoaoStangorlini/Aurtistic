#!/usr/bin/env node
// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const HUB_EMBED_FRAME = '/home/stangorlini/HUB LabDiv/src/components/aurtistic/AurtisticOrgEmbedFrame.tsx';

function readProjectFile(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

const M2_UI_FILES = [
  'packages/studio-core/src/components/StudioModeContext.tsx',
  'packages/studio-core/src/components/StudioLauncherView.tsx',
  'packages/studio-core/src/components/StudioProjectStagePicker.tsx',
  'packages/studio-core/src/components/StudioProjectShellView.tsx',
  'packages/studio-core/src/components/StudioOrgProjectsHub.tsx',
  'packages/studio-core/src/components/OrganizationPostStudio.tsx',
  'src/components/organizacoes/studio/OrganizationPostStudio.tsx',
  'src/components/embed/EmbedAuthBridge.tsx',
];

function runTests() {
  // 1. Auditoria de cards aninhados e dark hardcoded no escopo Studio
  const auditOutput = execFileSync(
    'node',
    ['scripts/audit-card-nesting.mjs', '--scope=studio', '--fail-on-error'],
    { cwd: ROOT_DIR, encoding: 'utf8' }
  );
  assert.match(auditOutput, /\[scope=studio\]/, 'audit-card-nesting.mjs deve aceitar --scope=studio');
  assert.match(
    auditOutput,
    /Fundos dark hardcoded fora de canvas\/darkroom: 0/,
    'Studio deve ter 0 fundos dark hardcoded'
  );
  assert.match(
    auditOutput,
    /Cards aninhados \(card dentro de card\): 0/,
    'Studio deve ter 0 cards aninhados'
  );

  const auditSrc = readProjectFile('scripts/audit-card-nesting.mjs');
  assert.match(auditSrc, /--fail-on-error/, 'audit-card-nesting deve suportar --fail-on-error');
  assert.match(auditSrc, /process\.exit\(1\)/, '--fail-on-error deve sair com código 1 em violações');

  // 2. Zero cores hex hardcoded e zero diálogos nativos (alert/prompt/confirm) nos arquivos M2
  for (const file of M2_UI_FILES) {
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

  // 3. StudioModeContext + OrganizationPostStudio (estado preservado na alternância + wrapper studio-core)
  const modeCtxSrc = readProjectFile('packages/studio-core/src/components/StudioModeContext.tsx');
  assert.match(modeCtxSrc, /defaultMode = 'simple'/, 'Modo padrão deve ser simple');
  assert.match(modeCtxSrc, /STUDIO_UX_MODE_STORAGE_KEY/, 'Modo deve persistir em localStorage');
  assert.match(modeCtxSrc, /Modo Simples/);
  assert.match(modeCtxSrc, /Modo Complexo/);
  for (const typeKey of [
    'post',
    'roteiro',
    'campanha',
    'proposta',
    'insta_imagem',
    'insta_carrossel',
    'poster',
    'panfleto',
    'post_hub',
    'video',
    'latex',
  ]) {
    assert.match(
      modeCtxSrc,
      new RegExp(`\\b${typeKey}\\b\\s*:`),
      `STUDIO_PROJECT_TYPE_LABELS deve mapear ${typeKey}`
    );
  }

  const orgStudioCoreSrc = readProjectFile('packages/studio-core/src/components/OrganizationPostStudio.tsx');
  assert.ok(
    orgStudioCoreSrc.indexOf('<StudioModeProvider>') < orgStudioCoreSrc.indexOf('<StudioProvider'),
    'StudioModeProvider deve envolver StudioProvider no core para preservar estado ao alternar modo'
  );
  const orgStudioWrapperSrc = readProjectFile('src/components/organizacoes/studio/OrganizationPostStudio.tsx');
  assert.match(orgStudioWrapperSrc, /from '@aurtistic\/studio-core'/);
  assert.match(orgStudioWrapperSrc, /<AurtisticStudioAdapterProvider/);
  assert.match(orgStudioWrapperSrc, /<CoreOrganizationPostStudio/);

  // 4. StudioLauncherView: Modo Simples guiado (Criar / Continuar), empty state e isolamento D10 scope="personal"
  const launcherSrc = readProjectFile('packages/studio-core/src/components/StudioLauncherView.tsx');
  assert.match(launcherSrc, /Planejar ideia/);
  assert.match(launcherSrc, /Criar material \/ modelo/);
  assert.match(launcherSrc, /Continuar/);
  assert.match(launcherSrc, /Nenhum material em andamento ainda/);
  assert.match(launcherSrc, /ESPAÇO PESSOAL ISOLADO/);
  assert.match(launcherSrc, /isPersonal\s*\?\s*\(/);
  assert.match(launcherSrc, /!isPersonal && organizationId/);

  // 5. Cofre Pessoal travado no scope="personal" (D10)
  const vaultSrc = readProjectFile('packages/studio-core/src/components/StudioVaultBrowserModal.tsx');
  assert.match(vaultSrc, /isPersonalLocked/, 'StudioVaultBrowserModal deve travar aba org quando personal');
  assert.match(vaultSrc, /visibleTabs\s*=\s*isPersonalLocked\s*\?\s*tabs\.filter/, 'Deve ocultar Cofre da Organização no escopo pessoal');
  for (const caller of [
    'packages/studio-core/src/components/StudioElementsGallery.tsx',
    'packages/studio-core/src/components/StudioImagePanel.tsx',
  ]) {
    const callerSrc = readProjectFile(caller);
    assert.match(callerSrc, /scope=\{scope\}/, `${caller} deve repassar scope para StudioVaultBrowserModal`);
  }

  // 6. StagePicker + Shell + Actions: 4 etapas <-> 5 fases, trava aprovado, derivados e banner V3-Q8
  const pickerSrc = readProjectFile('packages/studio-core/src/components/StudioProjectStagePicker.tsx');
  assert.match(pickerSrc, /isLockedApproved/, 'StagePicker deve bloquear transições em aprovado');
  assert.match(pickerSrc, /hasParentMethodologyUpdate/, 'StagePicker deve exibir banner V3-Q8 quando pai mudar');
  assert.match(pickerSrc, /\+ Derivar novo formato/);

  const actionsSrc = readProjectFile('src/app/(dashboard)/organizacoes/studio-projects-actions.ts');
  assert.match(actionsSrc, /parentProject\?:/);
  assert.match(actionsSrc, /derivedProjects\?:/);
  assert.match(actionsSrc, /parentProjectId\?:/);
  assert.match(actionsSrc, /derivedFromMethodologyVersion\?:/);

  // 7. Sincronia HUB_THEME_SYNC + Allowlist + Wipe de recovery no iframe
  const bridgeSrc = readProjectFile('src/components/embed/EmbedAuthBridge.tsx');
  assert.match(bridgeSrc, /HUB_THEME_SYNC/);
  assert.match(bridgeSrc, /isAllowedHubOrigin\(event\.origin\)/);
  assert.match(bridgeSrc, /wipeAllStudioLocalRecovery\(\)/);
  assert.match(bridgeSrc, /wipeUserStudioLocalRecovery\(/);
  assert.match(bridgeSrc, /SIGNED_OUT/);

  if (fs.existsSync(HUB_EMBED_FRAME)) {
    const hubFrameSrc = fs.readFileSync(HUB_EMBED_FRAME, 'utf8');
    assert.match(hubFrameSrc, /type:\s*'HUB_THEME_SYNC'/);
    assert.match(hubFrameSrc, /MutationObserver/);
    assert.match(hubFrameSrc, /event\.origin !== expectedAurtisticOrigin/);
  }

  console.log('✓ M2 UX, Modo Simples/Complexo, UI Plana, Isolamento Pessoal D10 e HUB_THEME_SYNC validados.');
}

runTests();
