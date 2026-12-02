// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/phase-transitions.ts
// Regras estritas de transição sequencial do Studio 2.0, restrições por papel na Fase 4,
// validação de devolução com destino + parecer obrigatório e checklist pedagógico automático.

import type {
  StudioApprovalCapabilities,
  StudioDocumentBranch,
  StudioDocumentCommit,
  StudioProject,
  StudioProjectApproval,
  StudioProjectComment,
  StudioProjectDocument,
  StudioProjectPhase,
} from '../types/studio-projects';
import {
  computeMethodologyCompleteness,
  parseProjectMethodology,
  type MethodologyCompletenessReport,
} from './methodology-schema';

export const STUDIO_SEQUENTIAL_PHASES: readonly Exclude<StudioProjectPhase, 'arquivado'>[] = [
  'sugestao',
  'elaboracao',
  'criacao',
  'revisao',
  'aprovado',
];

export const RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH = 5;

export interface PhaseTransitionValidationInput {
  currentPhase: StudioProjectPhase;
  archivedFromPhase?: Exclude<StudioProjectPhase, 'arquivado'> | null;
  targetPhase: StudioProjectPhase;
  skipPhases?: readonly string[];
  requireIdeaApproval?: boolean;
  notes?: string | null;
  capabilities: Pick<
    StudioApprovalCapabilities,
    'canApproveIdea' | 'canApproveScript' | 'canApproveCreation' | 'canApproveFinal' | 'canArchiveProject'
  >;
}

export interface PhaseTransitionValidationResult {
  ok: boolean;
  error?: string;
  resolvedTargetPhase?: StudioProjectPhase;
  direction?: 'forward' | 'backward' | 'archive' | 'unarchive';
  approvalGate?: StudioProjectApproval['gate'] | null;
  approvalDecision?: StudioProjectApproval['decision'] | null;
  resetScriptApproval?: boolean;
  resetFinalApproval?: boolean;
  markScriptApproved?: boolean;
  markFinalApproved?: boolean;
}

export function validateStudioPhaseTransition(
  input: PhaseTransitionValidationInput
): PhaseTransitionValidationResult {
  const { currentPhase, targetPhase, capabilities } = input;
  const skipPhases = Array.isArray(input.skipPhases) ? input.skipPhases : [];
  const cleanNotes = String(input.notes || '').trim();

  if (currentPhase === targetPhase && currentPhase !== 'arquivado') {
    return { ok: false, error: 'O projeto já se encontra nesta fase.' };
  }

  // 1. Arquivamento / Desarquivamento
  if (targetPhase === 'arquivado') {
    if (!capabilities.canArchiveProject) {
      return { ok: false, error: 'Sem permissão para arquivar este projeto.' };
    }
    return { ok: true, resolvedTargetPhase: 'arquivado', direction: 'archive' };
  }

  if (currentPhase === 'arquivado') {
    if (!capabilities.canArchiveProject) {
      return { ok: false, error: 'Sem permissão para desarquivar este projeto.' };
    }
    const restorePhase = input.archivedFromPhase || targetPhase || 'sugestao';
    return { ok: true, resolvedTargetPhase: restorePhase, direction: 'unarchive' };
  }

  // 2. Reabertura a partir de 'aprovado'
  if (currentPhase === 'aprovado') {
    if (!capabilities.canApproveFinal) {
      return {
        ok: false,
        error: 'Apenas o responsável final/Owner pode reabrir um projeto aprovado.',
      };
    }
    if (!['revisao', 'criacao', 'elaboracao'].includes(targetPhase)) {
      return {
        ok: false,
        error: 'Reabertura permitida apenas para Revisão, Criação ou Elaboração.',
      };
    }
    if (cleanNotes.length < RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH) {
      return {
        ok: false,
        error: `Informe um parecer obrigatório (mín. ${RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH} caracteres) para devolver o projeto.`,
      };
    }
    return {
      ok: true,
      resolvedTargetPhase: targetPhase,
      direction: 'backward',
      approvalGate: 'final',
      approvalDecision: 'changes_requested',
      resetFinalApproval: true,
      resetScriptApproval: targetPhase === 'elaboracao',
    };
  }

  // 3. Transições sequenciais para frente
  if (currentPhase === 'sugestao') {
    if (targetPhase !== 'elaboracao') {
      return {
        ok: false,
        error: 'Transição sequencial estrita: da Sugestão só é possível avançar para Elaboração.',
      };
    }
    if (input.requireIdeaApproval && !capabilities.canApproveIdea) {
      return {
        ok: false,
        error: 'Esta organização exige aprovação da ideia antes de avançar para Elaboração.',
      };
    }
    return {
      ok: true,
      resolvedTargetPhase: 'elaboracao',
      direction: 'forward',
      approvalGate: input.requireIdeaApproval ? 'sugestao' : null,
      approvalDecision: input.requireIdeaApproval ? 'approved' : null,
    };
  }

  if (currentPhase === 'elaboracao') {
    const canSkipCreation = skipPhases.includes('criacao');
    const isValidForward =
      targetPhase === 'criacao' || (targetPhase === 'revisao' && canSkipCreation);

    if (!isValidForward) {
      return {
        ok: false,
        error:
          targetPhase === 'sugestao'
            ? 'Use a edição da Fase 1 sem regredir de Elaboração para Sugestão.'
            : 'Transição sequencial estrita: aprove o roteiro em Elaboração para avançar para Criação.',
      };
    }
    if (!capabilities.canApproveScript) {
      return {
        ok: false,
        error: 'Apenas o responsável pelo roteiro pode aprovar e liberar a próxima fase (elaboração → criação).',
      };
    }
    return {
      ok: true,
      resolvedTargetPhase: targetPhase,
      direction: 'forward',
      approvalGate: 'roteiro',
      approvalDecision: 'approved',
      markScriptApproved: true,
    };
  }

  if (currentPhase === 'criacao') {
    if (targetPhase === 'revisao') {
      return {
        ok: true,
        resolvedTargetPhase: 'revisao',
        direction: 'forward',
      };
    }
    if (targetPhase === 'elaboracao') {
      if (!capabilities.canApproveScript && !capabilities.canApproveCreation && !capabilities.canApproveFinal) {
        return {
          ok: false,
          error: 'Sem alçada para devolver o projeto para Elaboração.',
        };
      }
      if (cleanNotes.length < RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH) {
        return {
          ok: false,
          error: `Informe um parecer obrigatório (mín. ${RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH} caracteres) ao devolver para ajustes.`,
        };
      }
      return {
        ok: true,
        resolvedTargetPhase: 'elaboracao',
        direction: 'backward',
        approvalGate: 'final',
        approvalDecision: 'changes_requested',
        resetScriptApproval: true,
      };
    }
    return {
      ok: false,
      error: 'Transição sequencial estrita: da Criação avance primeiro para Revisão antes de homologar.',
    };
  }

  if (currentPhase === 'revisao') {
    if (targetPhase === 'aprovado') {
      if (!capabilities.canApproveFinal) {
        return {
          ok: false,
          error: 'Apenas o responsável autorizado pode homologar o projeto final (revisão → aprovado).',
        };
      }
      return {
        ok: true,
        resolvedTargetPhase: 'aprovado',
        direction: 'forward',
        approvalGate: 'final',
        approvalDecision: 'approved',
        markFinalApproved: true,
      };
    }

    if (targetPhase === 'criacao' || targetPhase === 'elaboracao') {
      if (!capabilities.canApproveFinal && !capabilities.canApproveCreation) {
        return {
          ok: false,
          error: 'Apenas papéis revisores podem devolver o projeto para ajustes.',
        };
      }
      if (cleanNotes.length < RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH) {
        return {
          ok: false,
          error: `Parecer obrigatório (mín. ${RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH} caracteres) ao devolver para ajustes.`,
        };
      }
      return {
        ok: true,
        resolvedTargetPhase: targetPhase,
        direction: 'backward',
        approvalGate: 'final',
        approvalDecision: 'changes_requested',
        resetScriptApproval: targetPhase === 'elaboracao',
      };
    }

    return {
      ok: false,
      error: 'Destino inválido a partir da Revisão: homologue para Aprovado ou devolva para Criação/Elaboração.',
    };
  }

  return { ok: false, error: 'Transição de fase não permitida.' };
}

export interface PedagogicalChecklistItem {
  id: string;
  label: string;
  passed: boolean;
  severity: 'required' | 'recommended';
  detail: string;
}

export interface StudioReviewChecklistReport {
  methodology: MethodologyCompletenessReport;
  items: PedagogicalChecklistItem[];
  readyCount: number;
  totalCount: number;
  openCommentsCount: number;
  openVideoTimestampCommentsCount: number;
  openBranchesCount: number;
  pendingCommitsCount: number;
}

/**
 * Gera o checklist pedagógico e editorial automático para a Fase 4 (`StudioReviewApprovalView`).
 */
export function buildStudioReviewChecklist(params: {
  project: Pick<
    StudioProject,
    | 'project_type'
    | 'script_approved_at'
    | 'methodology_json'
    | 'objectives_markdown'
    | 'methodology_markdown'
    | 'target_audience'
    | 'summary'
    | 'video_timeline_payload'
  >;
  documents: readonly StudioProjectDocument[];
  branches: readonly StudioDocumentBranch[];
  commits: readonly StudioDocumentCommit[];
  comments: readonly StudioProjectComment[];
}): StudioReviewChecklistReport {
  const { project, documents, branches, commits, comments } = params;
  const docModel = parseProjectMethodology({
    methodology_json: project.methodology_json,
    objectives_markdown: project.objectives_markdown,
    methodology_markdown: project.methodology_markdown,
    target_audience: project.target_audience,
    summary: project.summary,
  });
  const methodology = computeMethodologyCompleteness(docModel);

  const openCommentsCount = comments.filter((c) => c.status === 'open').length;
  const openVideoTimestampCommentsCount = comments.filter(
    (c) => c.status === 'open' && c.anchor_type === 'video_timestamp'
  ).length;
  const openBranchesCount = branches.filter((b) => !b.is_main && b.status === 'open').length;
  const pendingCommitsCount = commits.filter((c) => c.approval_status === 'pending_review').length;

  const hasProposalDoc = documents.some((d) => d.doc_kind === 'proposta');
  const hasScriptDoc = documents.some((d) => d.doc_kind === 'roteiro');
  const glossaryCount = docModel.objectives.reduce(
    (acc, obj) => acc + (Array.isArray(obj.glossaryTerms) ? obj.glossaryTerms.length : 0),
    0
  );

  const items: PedagogicalChecklistItem[] = [
    {
      id: 'methodology_essentials',
      label: 'Dimensões essenciais da metodologia',
      passed: methodology.totalObjectives > 0 && !methodology.hasSoftWarningQ7,
      severity: 'recommended',
      detail:
        methodology.totalObjectives === 0
          ? 'Nenhum objetivo pedagógico estruturado.'
          : `${methodology.completedObjectivesCount}/${methodology.totalObjectives} objetivo(s) com Como, Formato e Recursos (${methodology.essentialCoveragePercent}%).`,
    },
    {
      id: 'methodology_recommended',
      label: 'Dimensões recomendadas (meta 6)',
      passed: methodology.recommendedFilledUnique >= 3,
      severity: 'recommended',
      detail: `${methodology.recommendedFilledUnique}/${methodology.recommendedTarget} dimensões contextuais preenchidas (${methodology.recommendedCoveragePercent}%).`,
    },
    {
      id: 'script_approved',
      label: 'Roteiro / Texto aprovado',
      passed: Boolean(project.script_approved_at),
      severity: 'required',
      detail: project.script_approved_at
        ? 'Roteiro aprovado na transição Elaboração → Criação.'
        : hasScriptDoc
          ? 'Roteiro ainda sem carimbo formal de aprovação.'
          : 'Nenhum documento de roteiro vinculado.',
    },
    {
      id: 'proposal_synced',
      label: 'Proposta & documentos base',
      passed: hasProposalDoc && openBranchesCount === 0,
      severity: 'recommended',
      detail:
        openBranchesCount > 0
          ? `${openBranchesCount} branch(es) aberta(s) aguardando merge.`
          : hasProposalDoc
            ? 'proposta.md presente e sem branches pendentes.'
            : 'proposta.md ainda não encontrada.',
    },
    {
      id: 'review_comments',
      label: 'Comentários e timestamps resolvidos',
      passed: openCommentsCount === 0 && pendingCommitsCount === 0,
      severity: 'required',
      detail:
        openCommentsCount === 0 && pendingCommitsCount === 0
          ? 'Zero pendências de revisão abertas.'
          : `${openCommentsCount} comentário(s) aberto(s) (${openVideoTimestampCommentsCount} em vídeo) e ${pendingCommitsCount} commit(s) pendente(s).`,
    },
  ];

  if (project.project_type === 'video' || project.video_timeline_payload) {
    const timelineObj = (project.video_timeline_payload || {}) as Record<string, unknown>;
    const cuesCount = Array.isArray(timelineObj.subtitles)
      ? timelineObj.subtitles.length
      : Array.isArray(timelineObj.transcriptCues)
        ? timelineObj.transcriptCues.length
        : 0;
    items.push({
      id: 'video_subtitles_glossary',
      label: 'Legenda / Transcrição PT-BR científica',
      passed: cuesCount > 0,
      severity: 'recommended',
      detail:
        cuesCount > 0
          ? `${cuesCount} segmento(s) na timeline${glossaryCount > 0 ? ` • ${glossaryCount} termo(s) no glossário` : ''}.`
          : `Importe .srt/.vtt ou transcreva o áudio${glossaryCount > 0 ? ` (${glossaryCount} termo(s) no glossário para conferência)` : ''}.`,
    });
  }

  const readyCount = items.filter((i) => i.passed).length;

  return {
    methodology,
    items,
    readyCount,
    totalCount: items.length,
    openCommentsCount,
    openVideoTimestampCommentsCount,
    openBranchesCount,
    pendingCommitsCount,
  };
}
