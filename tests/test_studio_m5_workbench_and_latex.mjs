// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import {
  buildSimpleAutoBranchName,
  buildSyncProposalBranchName,
  evaluateProposalSync,
  getPendingDecisionsSummary,
  isLatexFilePath,
  isLatexProject,
} from '../src/lib/studio/proposta-sync.ts';
import {
  LATEX_BEGINNER_SNIPPETS,
  buildDefaultLatexTemplate,
  buildOverleafZipBytes,
  parseLatexDocumentToBlocks,
  sanitizeArchiveRelativePath,
  tokenizeLatexInline,
} from '../src/lib/studio/latex-document.ts';

console.log('================================================================');
console.log('TESTES M5: PROPOSTA UNIFICADA (T9), MODO SIMPLES & OVERLEAF LATEX');
console.log('================================================================\n');

// 1. T9 — Unificação de proposta.md sem sobrescrita destrutiva
{
  const created = evaluateProposalSync({
    existingMainContent: null,
    existingMainVersion: 0,
    existingCommitsCount: 0,
    hasCommentsOnDoc: false,
    generatedContent: '# Projeto Teste\n\n## Objetivos & Metodologia Científica',
    projectPhase: 'elaboracao',
    canDirectEditMain: true,
    methodologyVersion: 1,
  });
  assert.equal(created.status, 'safe_direct_create');

  const noop = evaluateProposalSync({
    existingMainContent: '# Projeto Teste\r\n\r\n## Resumo\r\nTexto igual   \n',
    existingMainVersion: 1,
    existingCommitsCount: 1,
    hasCommentsOnDoc: false,
    generatedContent: '# Projeto Teste\n\n## Resumo\nTexto igual',
    projectPhase: 'elaboracao',
    canDirectEditMain: true,
    methodologyVersion: 2,
  });
  assert.equal(noop.status, 'noop');

  const untouchedScaffold = evaluateProposalSync({
    existingMainContent:
      '# Projeto\n\n## Objetivos\nDescreva os objetivos principais aqui.\n\n## Metodologia Proposta\nDescreva a metodologia de execução.',
    existingMainVersion: 1,
    existingCommitsCount: 1,
    hasCommentsOnDoc: false,
    generatedContent: '# Projeto\n\n## Objetivos & Metodologia Científica\n### Objetivo 1: Explicar inércia',
    projectPhase: 'elaboracao',
    canDirectEditMain: true,
    methodologyVersion: 2,
  });
  assert.equal(untouchedScaffold.status, 'safe_direct_update');

  const manualEdits = evaluateProposalSync({
    existingMainContent: '# Projeto\n\nParágrafo revisado manualmente pela equipe.',
    existingMainVersion: 2,
    existingCommitsCount: 2,
    hasCommentsOnDoc: false,
    generatedContent: '# Projeto\n\n## Objetivos & Metodologia Científica\nTexto gerado',
    projectPhase: 'elaboracao',
    canDirectEditMain: true,
    methodologyVersion: 3,
  });
  assert.equal(manualEdits.status, 'needs_protection');
  assert.equal(manualEdits.hasManualEditsOrComments, true);
  assert.equal(manualEdits.canConfirmDirectOverwrite, true);
  assert.ok(manualEdits.reasons.includes('manual_edits'));
  assert.equal(manualEdits.suggestedBranchName, 'sync/proposta-v3');

  const commentedDoc = evaluateProposalSync({
    existingMainContent:
      '# Projeto\n\n## Objetivos\nDescreva os objetivos principais aqui.\n\n## Metodologia Proposta\nDescreva a metodologia de execução.',
    existingMainVersion: 1,
    existingCommitsCount: 1,
    hasCommentsOnDoc: true,
    generatedContent: '# Projeto\n\nConteúdo atualizado',
    projectPhase: 'elaboracao',
    canDirectEditMain: false,
    existingBranchNames: ['main', 'sync/proposta-v2'],
    methodologyVersion: 2,
  });
  assert.equal(commentedDoc.status, 'needs_protection');
  assert.equal(commentedDoc.canConfirmDirectOverwrite, false);
  assert.ok(commentedDoc.reasons.includes('has_comments'));
  assert.ok(commentedDoc.reasons.includes('main_protected'));
  assert.equal(commentedDoc.suggestedBranchName, 'sync/proposta-v2-2');

  assert.equal(
    buildSyncProposalBranchName(4, ['sync/proposta-v4', 'sync/proposta-v4-2']),
    'sync/proposta-v4-3'
  );
  console.log('✔ T9: evaluateProposalSync protege edições manuais, comentários, main protegida e evita colisão de branches.');
}

// 2. Branch automática única por usuário/documento no Modo Simples
{
  const first = buildSimpleAutoBranchName('user-1234-abcd', [
    { id: 'b1', branch_name: 'main', status: 'open', is_main: true, created_by: 'owner' },
    { id: 'b2', branch_name: 'auto/rascunho-other', status: 'open', is_main: false, created_by: 'other-user' },
  ]);
  assert.equal(first.reuseBranchId, null);
  assert.equal(first.newBranchName, 'auto/rascunho-user1234');

  const reused = buildSimpleAutoBranchName('user-1234-abcd', [
    { id: 'b1', branch_name: 'main', status: 'open', is_main: true, created_by: 'owner' },
    { id: 'b3', branch_name: 'auto/rascunho-user1234', status: 'open', is_main: false, created_by: 'user-1234-abcd' },
  ]);
  assert.equal(reused.reuseBranchId, 'b3');
  assert.equal(reused.newBranchName, 'auto/rascunho-user1234');

  const afterMerged = buildSimpleAutoBranchName('user-1234-abcd', [
    { id: 'b3', branch_name: 'auto/rascunho-user1234', status: 'merged', is_main: false, created_by: 'user-1234-abcd' },
  ]);
  assert.equal(afterMerged.reuseBranchId, null);
  assert.equal(afterMerged.newBranchName, 'auto/rascunho-user1234-2');
  console.log('✔ Modo Simples reutiliza 1 única branch aberta por usuário/documento.');
}

// 3. Pendências críticas para o responsável sem abrir Modo Complexo
{
  const summary = getPendingDecisionsSummary({
    documents: [
      { id: 'd1', project_id: 'p1', file_path: 'roteiro.md', doc_kind: 'roteiro', created_at: '', updated_at: '' },
      { id: 'd2', project_id: 'p1', file_path: 'proposta.md', doc_kind: 'proposta', created_at: '', updated_at: '' },
    ],
    branches: [
      { id: 'b1', document_id: 'd1', project_id: 'p1', branch_name: 'main', is_main: true, current_content: '', current_version: 1, status: 'open', created_at: '', updated_at: '' },
      { id: 'b2', document_id: 'd1', project_id: 'p1', branch_name: 'auto/rascunho-alice', is_main: false, current_content: 'novo', current_version: 2, status: 'open', created_at: '', updated_at: '' },
      { id: 'b3', document_id: 'd2', project_id: 'p1', branch_name: 'sync/proposta-v2', is_main: false, current_content: 'sync', current_version: 1, status: 'open', created_at: '', updated_at: '' },
    ],
    commits: [
      { id: 'c1', document_id: 'd1', branch_id: 'b1', version_number: 2, content: 'ajuste', commit_message: 'Corrigir unidade SI', approval_status: 'pending_review', created_at: '' },
    ],
    capabilities: {
      isOrgOwner: false,
      isOrgAdmin: false,
      canApproveIdea: false,
      canApproveScript: true,
      canApproveCreation: false,
      canApproveFinal: false,
      canApprovePostCommit: true,
      canMergeBranches: true,
      canDeleteAnyBranch: false,
      canDirectEditMain: true,
      canViewAllDrafts: true,
      canArchiveProject: false,
      canOverridePublish: false,
    },
  });
  assert.equal(summary.pendingReviewBranches.length, 2);
  assert.equal(summary.pendingPostCommits.length, 1);
  assert.equal(summary.totalPendingForResponsible, 3);
  console.log('✔ Pendências críticas (branches abertas + commits D3) agregadas para exibição no Modo Simples.');
}

// 4. Isolamento LaTeX + Parser + .zip Overleaf via fflate
{
  assert.equal(isLatexProject('latex'), true);
  assert.equal(isLatexProject('post'), false);
  assert.equal(isLatexProject('roteiro'), false);
  assert.equal(isLatexFilePath('main.tex'), true);
  assert.equal(isLatexFilePath('referencias.bib'), true);
  assert.equal(isLatexFilePath('roteiro.md'), false);

  assert.ok(LATEX_BEGINNER_SNIPPETS.some((s) => s.category === 'equacoes'));
  assert.ok(LATEX_BEGINNER_SNIPPETS.some((s) => s.category === 'estrutura'));
  assert.ok(LATEX_BEGINNER_SNIPPETS.some((s) => s.category === 'elementos'));

  const tex = buildDefaultLatexTemplate('Óptica Geométrica');
  const parsed = parseLatexDocumentToBlocks(tex);
  assert.equal(parsed.title, 'Óptica Geométrica');
  assert.ok(parsed.blocks.some((b) => b.kind === 'title_block'));
  assert.ok(parsed.blocks.some((b) => b.kind === 'abstract'));
  assert.ok(parsed.blocks.some((b) => b.kind === 'section' && b.numberLabel === '1'));
  assert.ok(parsed.blocks.some((b) => b.kind === 'math_display'));
  assert.ok(parsed.blocks.some((b) => b.kind === 'list'));

  const inline = tokenizeLatexInline('A energia é $E = mc^2$ com \\textbf{destaque} ~\\cite{ref2025}.');
  assert.ok(inline.some((t) => t.kind === 'inline_math' && t.tex === 'E = mc^2'));
  assert.ok(inline.some((t) => t.kind === 'bold' && t.text === 'destaque'));
  assert.ok(inline.some((t) => t.kind === 'cite' && t.key === 'ref2025'));

  assert.equal(sanitizeArchiveRelativePath('../../etc/passwd'), 'etc/passwd');

  const zipBytes = buildOverleafZipBytes({
    files: [
      { path: 'main.tex', content: tex },
      { path: 'referencias.bib', content: '@article{ref2025, title={Teste}}' },
    ],
    figures: [{ filename: '../../figura teste.png', bytes: new Uint8Array([137, 80, 78, 71]) }],
    projectTitle: 'Óptica',
  });
  const unzipped = unzipSync(zipBytes);
  assert.ok(unzipped['main.tex']);
  assert.ok(unzipped['referencias.bib']);
  assert.ok(unzipped['figures/figura-teste.png']);
  assert.ok(strFromU8(unzipped['main.tex']).includes('\\documentclass'));
  console.log('✔ Parser LaTeX, snippets guiados e pacote .zip compilável (fflate) validados.');
}

// 5. Auditorias estáticas de segurança, isolamento LaTeX, SSR, Electron IPC e UX1–UX4
{
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

  const mdView = read('packages/studio-core/src/components/StudioSafeMarkdownView.tsx');
  assert.ok(mdView.includes('enableLatex = false'), 'StudioSafeMarkdownView deve desativar LaTeX por padrão');

  const workbench = read('packages/studio-core/src/components/StudioScriptWorkbench.tsx');
  assert.ok(!workbench.includes('Markdown + LaTeX'), 'Nunca exibir "Markdown + LaTeX" em projetos comuns');
  assert.ok(workbench.includes('enableLatex={false}'), 'Markdown padrão deve renderizar com enableLatex={false}');

  const latexWrapper = read('packages/studio-core/src/components/StudioLatexDocumentEditor.tsx');
  assert.ok(latexWrapper.includes('next/dynamic'));
  assert.ok(latexWrapper.includes('ssr: false'));

  const latexInner = read('packages/studio-core/src/components/StudioLatexDocumentEditorInner.tsx');
  const katexLazy = read('packages/studio-core/src/lib/katex-lazy.ts');
  assert.ok(katexLazy.includes('trust: false'));
  assert.ok(katexLazy.includes('throwOnError: false'));
  assert.ok(!latexInner.includes('dangerouslySetInnerHTML'));
  assert.ok(latexInner.includes('Arquivos') && latexInner.includes('Sumário'));

  const ipcMain = read('desktop/src/main/ipc.ts');
  const preload = read('desktop/src/preload/index.ts');
  const bridge = read('src/lib/native-bridge.ts');
  const globalsCss = read('src/app/globals.css');
  assert.ok(ipcMain.includes('printToPDF') && ipcMain.includes('aurtistic:printLatexPdf'));
  assert.ok(preload.includes('printLatexPdf'));
  assert.ok(bridge.includes('exportDesktopPdfA4'));
  assert.ok(globalsCss.includes('@media print') && globalsCss.includes('size: A4'));

  const uiFiles = [
    'packages/studio-core/src/components/StudioScriptWorkbench.tsx',
    'packages/studio-core/src/components/StudioLatexDocumentEditor.tsx',
    'packages/studio-core/src/components/StudioLatexDocumentEditorInner.tsx',
    'packages/studio-core/src/components/StudioSafeMarkdownView.tsx',
    'packages/studio-core/src/components/StudioBranchCompareModal.tsx',
    'packages/studio-core/src/components/StudioPostApprovalCommitCard.tsx',
    'packages/studio-core/src/components/StudioRevisionHistoryDrawer.tsx',
  ];

  for (const rel of uiFiles) {
    const content = read(rel);
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(content), `Hex hardcoded encontrado em ${rel}`);
    assert.ok(!/\b(window\.)?(alert|confirm|prompt)\s*\(/.test(content), `Diálogo nativo encontrado em ${rel}`);
  }
  console.log('✔ Auditoria estática OK: next/dynamic ssr:false, katex trust:false, Electron printToPDF, 0 hex, 0 diálogos nativos.');
}

console.log('\n✅ Todos os testes do Módulo M5 passaram!');
