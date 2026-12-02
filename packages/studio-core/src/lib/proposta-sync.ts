// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/proposta-sync.ts
// Lógica pura da Fase 2 (M5):
// - Unificação anti-sobrescrita de `proposta.md` (T9)
// - Reuso de branch automática única no Modo Simples (`auto/rascunho-*`)
// - Isolamento estrito de sintaxe LaTeX apenas para `project_type === 'latex'`
// - Resumo de pendências críticas para o responsável sem sair do Modo Simples

import type {
  StudioApprovalCapabilities,
  StudioDocumentBranch,
  StudioDocumentCommit,
  StudioProjectDocument,
  StudioProjectPhase,
  StudioProjectType,
} from '../types/studio-projects';

export type ProposalSyncStatus =
  | 'noop'
  | 'safe_direct_create'
  | 'safe_direct_update'
  | 'needs_protection';

export type ProposalSyncProtectionReason =
  | 'has_comments'
  | 'manual_edits'
  | 'project_approved'
  | 'main_protected';

export interface ProposalSyncEvaluation {
  status: ProposalSyncStatus;
  hasChanges: boolean;
  hasManualEditsOrComments: boolean;
  canConfirmDirectOverwrite: boolean;
  reasons: ProposalSyncProtectionReason[];
  suggestedBranchName: string;
  addedLinesEstimate: number;
  removedLinesEstimate: number;
}

export interface SimpleBranchSelection {
  reuseBranchId: string | null;
  newBranchName: string;
}

export interface PendingBranchReviewItem {
  branch: StudioDocumentBranch;
  filePath: string;
  documentId: string;
}

export interface PendingPostCommitItem {
  commit: StudioDocumentCommit;
  filePath: string;
  documentId: string;
}

export interface PendingDecisionsSummary {
  pendingPostCommits: PendingPostCommitItem[];
  pendingReviewBranches: PendingBranchReviewItem[];
  totalPendingForResponsible: number;
}

export function isLatexProject(projectType?: StudioProjectType | string | null): boolean {
  return projectType === 'latex';
}

export function isLatexFilePath(filePath?: string | null): boolean {
  if (!filePath) return false;
  const lower = filePath.trim().toLowerCase();
  return (
    lower.endsWith('.tex') ||
    lower.endsWith('.bib') ||
    lower.endsWith('.cls') ||
    lower.endsWith('.sty')
  );
}

export function normalizeProposalText(text: string): string {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim();
}

/**
 * Reconhece o scaffold inicial gerado automaticamente na criação do projeto
 * (quando ainda não houve edição humana nem revisão manual).
 */
export function isInitialProposalScaffold(content: string): boolean {
  const normalized = normalizeProposalText(content);
  if (!normalized) return true;
  if (
    normalized.includes('Descreva os objetivos principais aqui.') &&
    normalized.includes('Descreva a metodologia de execução.')
  ) {
    return true;
  }
  const lines = normalized.split('\n').filter((l) => l.trim().length > 0);
  if (
    lines.length <= 5 &&
    lines[0]?.startsWith('# ') &&
    lines.some((l) => l === '## Objetivos') &&
    lines.some((l) => l === '## Metodologia Proposta' || l === '## Metodologia')
  ) {
    return true;
  }
  return false;
}

/**
 * Reconhece o scaffold genérico inicial de `roteiro.md` antes de qualquer edição humana.
 */
export function isInitialScriptScaffold(content: string): boolean {
  const normalized = normalizeProposalText(content);
  if (!normalized) return true;
  if (
    normalized.includes('[VISUAL] Cena inicial.') &&
    normalized.includes('[FALA] Texto principal do roteiro.')
  ) {
    return true;
  }
  const lines = normalized.split('\n').filter((l) => l.trim().length > 0);
  return lines.length === 1 && lines[0].startsWith('# Roteiro — ');
}

/**
 * Reconhece o scaffold genérico inicial de `legenda.md` antes de qualquer edição humana.
 */
export function isInitialCaptionScaffold(content: string): boolean {
  const normalized = normalizeProposalText(content);
  if (!normalized) return true;
  const lines = normalized.split('\n').filter((l) => l.trim().length > 0);
  return lines.length <= 2 && lines[lines.length - 1] === '#DivulgacaoCientifica';
}

export function buildSyncProposalBranchName(
  methodologyVersion?: number,
  existingBranchNames: string[] = []
): string {
  const ver = typeof methodologyVersion === 'number' && methodologyVersion >= 1 ? methodologyVersion : 1;
  const base = `sync/proposta-v${ver}`;
  const used = new Set(existingBranchNames.map((n) => n.trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`.toLowerCase())) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

export function buildSimpleAutoBranchName(
  userId: string,
  existingBranches: Array<{
    id: string;
    branch_name: string;
    status: string;
    created_by?: string | null;
    is_main?: boolean;
  }>
): SimpleBranchSelection {
  const reusable = existingBranches.find(
    (b) =>
      !b.is_main &&
      b.status === 'open' &&
      b.created_by === userId &&
      b.branch_name.startsWith('auto/rascunho-')
  );
  if (reusable) {
    return {
      reuseBranchId: reusable.id,
      newBranchName: reusable.branch_name,
    };
  }

  const shortUser =
    String(userId || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 8) || 'autor';
  const base = `auto/rascunho-${shortUser}`;
  const used = new Set(
    existingBranches
      .filter((b) => b.status !== 'deleted')
      .map((b) => b.branch_name.trim().toLowerCase())
  );

  if (!used.has(base)) {
    return { reuseBranchId: null, newBranchName: base };
  }
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  return { reuseBranchId: null, newBranchName: `${base}-${suffix}` };
}

function estimateLineChanges(oldText: string, newText: string): { added: number; removed: number } {
  const oldLines = normalizeProposalText(oldText)
    .split('\n')
    .filter((l) => l.length > 0);
  const newLines = normalizeProposalText(newText)
    .split('\n')
    .filter((l) => l.length > 0);

  const oldCounts = new Map<string, number>();
  for (const l of oldLines) oldCounts.set(l, (oldCounts.get(l) || 0) + 1);

  const newCounts = new Map<string, number>();
  for (const l of newLines) newCounts.set(l, (newCounts.get(l) || 0) + 1);

  let removed = 0;
  for (const [line, count] of oldCounts.entries()) {
    const kept = Math.min(count, newCounts.get(line) || 0);
    removed += count - kept;
  }

  let added = 0;
  for (const [line, count] of newCounts.entries()) {
    const kept = Math.min(count, oldCounts.get(line) || 0);
    added += count - kept;
  }

  return { added, removed };
}

/**
 * Avalia se a sincronização de `proposta.md` a partir da Etapa 1 pode ser aplicada direto
 * ou exige proteção (branch `sync/proposta-*` / confirmação explícita após diff).
 */
export function evaluateProposalSync(input: {
  existingMainContent: string | null;
  existingMainVersion: number;
  existingCommitsCount: number;
  hasCommentsOnDoc: boolean;
  generatedContent: string;
  projectPhase: StudioProjectPhase;
  canDirectEditMain: boolean;
  existingBranchNames?: string[];
  methodologyVersion?: number;
}): ProposalSyncEvaluation {
  const suggestedBranchName = buildSyncProposalBranchName(
    input.methodologyVersion,
    input.existingBranchNames || []
  );

  if (input.existingMainContent === null) {
    const generatedLines = normalizeProposalText(input.generatedContent)
      .split('\n')
      .filter(Boolean).length;
    return {
      status: input.projectPhase === 'aprovado' ? 'needs_protection' : 'safe_direct_create',
      hasChanges: true,
      hasManualEditsOrComments: false,
      canConfirmDirectOverwrite: input.canDirectEditMain && input.projectPhase !== 'aprovado',
      reasons: input.projectPhase === 'aprovado' ? ['project_approved'] : [],
      suggestedBranchName,
      addedLinesEstimate: generatedLines,
      removedLinesEstimate: 0,
    };
  }

  const normalizedExisting = normalizeProposalText(input.existingMainContent);
  const normalizedGenerated = normalizeProposalText(input.generatedContent);

  if (normalizedExisting === normalizedGenerated) {
    return {
      status: 'noop',
      hasChanges: false,
      hasManualEditsOrComments:
        input.hasCommentsOnDoc ||
        input.existingMainVersion > 1 ||
        input.existingCommitsCount > 1 ||
        (normalizedExisting.length > 0 && !isInitialProposalScaffold(input.existingMainContent)),
      canConfirmDirectOverwrite: false,
      reasons: [],
      suggestedBranchName,
      addedLinesEstimate: 0,
      removedLinesEstimate: 0,
    };
  }

  const hasManualEdits =
    input.existingMainVersion > 1 ||
    input.existingCommitsCount > 1 ||
    (normalizedExisting.length > 0 && !isInitialProposalScaffold(input.existingMainContent));

  const hasManualEditsOrComments = Boolean(input.hasCommentsOnDoc || hasManualEdits);
  const reasons: ProposalSyncProtectionReason[] = [];

  if (input.hasCommentsOnDoc) reasons.push('has_comments');
  if (hasManualEdits) reasons.push('manual_edits');
  if (input.projectPhase === 'aprovado') reasons.push('project_approved');
  if (!input.canDirectEditMain) reasons.push('main_protected');

  const { added, removed } = estimateLineChanges(input.existingMainContent, input.generatedContent);

  if (reasons.length > 0) {
    return {
      status: 'needs_protection',
      hasChanges: true,
      hasManualEditsOrComments,
      canConfirmDirectOverwrite: input.canDirectEditMain && input.projectPhase !== 'aprovado',
      reasons,
      suggestedBranchName,
      addedLinesEstimate: added,
      removedLinesEstimate: removed,
    };
  }

  return {
    status: 'safe_direct_update',
    hasChanges: true,
    hasManualEditsOrComments: false,
    canConfirmDirectOverwrite: true,
    reasons: [],
    suggestedBranchName,
    addedLinesEstimate: added,
    removedLinesEstimate: removed,
  };
}

export function getPendingDecisionsSummary(input: {
  documents: StudioProjectDocument[];
  branches: StudioDocumentBranch[];
  commits: StudioDocumentCommit[];
  capabilities: StudioApprovalCapabilities;
}): PendingDecisionsSummary {
  const docPathById = new Map<string, string>();
  for (const d of input.documents) {
    docPathById.set(d.id, d.file_path);
  }

  const pendingPostCommits: PendingPostCommitItem[] = input.commits
    .filter((c) => c.approval_status === 'pending_review')
    .map((commit) => ({
      commit,
      documentId: commit.document_id,
      filePath: docPathById.get(commit.document_id) || 'documento',
    }));

  const pendingReviewBranches: PendingBranchReviewItem[] = input.branches
    .filter((b) => !b.is_main && b.status === 'open')
    .map((branch) => ({
      branch,
      documentId: branch.document_id,
      filePath: docPathById.get(branch.document_id) || 'documento',
    }));

  const postCount = input.capabilities.canApprovePostCommit ? pendingPostCommits.length : 0;
  const branchCount = input.capabilities.canMergeBranches ? pendingReviewBranches.length : 0;

  return {
    pendingPostCommits,
    pendingReviewBranches,
    totalPendingForResponsible: postCount + branchCount,
  };
}
