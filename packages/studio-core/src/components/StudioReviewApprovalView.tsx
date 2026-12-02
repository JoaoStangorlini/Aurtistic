// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useMemo, useState } from 'react';
import type {
  StudioApprovalCapabilities,
  StudioDocumentBranch,
  StudioDocumentCommit,
  StudioProject,
  StudioProjectComment,
  StudioProjectDocument,
  StudioProjectPhase,
  StudioPublishAuditEntry,
} from '../types/studio-projects';
import { StudioCanvasPinOverlay } from './StudioCanvasPinOverlay';
import { StudioVideoTranscriptionPanel } from './StudioVideoTranscriptionPanel';
import { useStudioMode } from './StudioModeContext';
import { useStudioHostAdapter } from '../host-adapter';
import {
  buildStudioReviewChecklist,
  RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH,
  STUDIO_SEQUENTIAL_PHASES,
} from '../lib/phase-transitions';
import { extractGlossaryTermsFromMethodology } from '../lib/ptbr-scientific-diff';
import {
  formatCompactTimestamp,
  parseSubtitleTimestamp,
  type TranscriptCue,
} from '../lib/video-transcription-worker';

export interface StudioReviewApprovalViewProps {
  project: StudioProject;
  documents: StudioProjectDocument[];
  branches: StudioDocumentBranch[];
  commits: StudioDocumentCommit[];
  comments: StudioProjectComment[];
  capabilities: StudioApprovalCapabilities;
  orgSlug?: string;
  publishAudits?: StudioPublishAuditEntry[];
  onTransitionPhase: (target: StudioProjectPhase, notes?: string) => Promise<void>;
  onOpenPublish: () => void;
  onRefresh: () => Promise<void>;
}

const PHASE_LABELS: Record<Exclude<StudioProjectPhase, 'arquivado'>, string> = {
  sugestao: '1. Sugestão',
  elaboracao: '2. Elaboração',
  criacao: '3. Criação',
  revisao: '4. Revisão',
  aprovado: '5. Aprovado',
};

function extractInitialTranscriptCues(project: StudioProject): TranscriptCue[] {
  const payload = (project.video_timeline_payload || {}) as Record<string, unknown>;
  const raw = Array.isArray(payload.subtitles)
    ? payload.subtitles
    : Array.isArray(payload.transcriptCues)
      ? payload.transcriptCues
      : [];
  return raw
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const text = String(obj.text || '').trim();
      if (!text) return null;
      const startSec = Number(obj.startSec ?? 0);
      const endSec = Number(obj.endSec ?? startSec + 3);
      return {
        id: String(obj.id || `cue-${idx + 1}`),
        startSec: Number.isFinite(startSec) && startSec >= 0 ? startSec : 0,
        endSec: Number.isFinite(endSec) && endSec > startSec ? endSec : startSec + 3,
        text,
      } satisfies TranscriptCue;
    })
    .filter((c): c is TranscriptCue => c !== null);
}

export function StudioReviewApprovalView({
  project,
  documents,
  branches,
  commits,
  comments,
  capabilities,
  orgSlug,
  publishAudits = [],
  onTransitionPhase,
  onOpenPublish,
  onRefresh,
}: StudioReviewApprovalViewProps) {
  const adapter = useStudioHostAdapter();
  const { isSimple } = useStudioMode();
  const [reqOpen, setReqOpen] = useState(false);
  const [reqTarget, setReqTarget] = useState<'criacao' | 'elaboracao'>('criacao');
  const [reqNotes, setReqNotes] = useState('');
  const [pinMode, setPinMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Comentários por timestamp de vídeo (`video_timestamp_sec`)
  const [tsInput, setTsInput] = useState('00:00');
  const [tsCommentBody, setTsCommentBody] = useState('');
  const [tsSubmitting, setTsSubmitting] = useState(false);

  // Transcrição & Diff Científico PT-BR
  const [showTranscription, setShowTranscription] = useState(
    project.project_type === 'video' || Boolean(project.video_timeline_payload)
  );

  // Override Auditado P7-A (Modo Complexo)
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideBusy, setOverrideBusy] = useState(false);

  const slides = project.canvas_payload?.slides || [];
  const activeSlide = slides[0] || null;
  const slidePins = comments.filter(
    (c) => c.anchor_type === 'canvas_pin' && (!activeSlide || c.canvas_slide_id === activeSlide.id)
  );

  const videoTimestampComments = useMemo(
    () =>
      comments
        .filter((c) => c.anchor_type === 'video_timestamp')
        .sort((a, b) => (a.video_timestamp_sec ?? 0) - (b.video_timestamp_sec ?? 0)),
    [comments]
  );

  const checklist = useMemo(
    () =>
      buildStudioReviewChecklist({
        project,
        documents,
        branches,
        commits,
        comments,
      }),
    [project, documents, branches, commits, comments]
  );

  const roteiroMarkdown = useMemo(() => {
    const scriptDoc = documents.find((d) => d.doc_kind === 'roteiro') || documents[0];
    if (!scriptDoc) return '';
    const mainBranch = branches.find(
      (b) => b.document_id === scriptDoc.id && b.is_main && b.status !== 'deleted'
    );
    return mainBranch?.current_content || '';
  }, [documents, branches]);

  const glossaryTerms = useMemo(
    () => extractGlossaryTermsFromMethodology(project.methodology_json),
    [project.methodology_json]
  );

  const initialTranscriptCues = useMemo(() => extractInitialTranscriptCues(project), [project]);

  const isApproved = project.phase === 'aprovado';
  const canReturnForAdjustments = capabilities.canApproveFinal || capabilities.canApproveCreation;
  const currentSeqIdx = STUDIO_SEQUENTIAL_PHASES.indexOf(
    project.phase === 'arquivado' ? project.archived_from_phase || 'sugestao' : project.phase
  );

  const handleRequestChanges = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    if (reqNotes.trim().length < RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH) {
      setActionError(
        `Informe um parecer obrigatório com pelo menos ${RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH} caracteres.`
      );
      return;
    }
    setBusy(true);
    await onTransitionPhase(reqTarget, reqNotes.trim());
    setBusy(false);
    setReqOpen(false);
    setReqNotes('');
  };

  const handleAddTimestampComment = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    const parsedSec = parseSubtitleTimestamp(tsInput);
    if (parsedSec === null) {
      setActionError('Timestamp inválido. Use MM:SS (ex.: 01:24) ou segundos (ex.: 84.5).');
      return;
    }
    if (!tsCommentBody.trim()) {
      setActionError('Escreva o comentário para o timestamp informado.');
      return;
    }
    setTsSubmitting(true);
    const res = await adapter.docs.comment({
      projectId: project.id,
      anchorType: 'video_timestamp',
      videoTimestampSec: parsedSec,
      bodyMarkdown: tsCommentBody.trim(),
    });
    setTsSubmitting(false);
    if (!res.ok) {
      setActionError(res.error || 'Não foi possível registrar o comentário no timestamp.');
      return;
    }
    setTsCommentBody('');
    await onRefresh();
  };

  const handleCreateCommentFromCue = async (sec: number, suggestedBody?: string) => {
    setTsInput(formatCompactTimestamp(sec));
    if (suggestedBody) setTsCommentBody(suggestedBody);
    setActionSuccess(`Timestamp ${formatCompactTimestamp(sec)} preenchido no formulário de revisão.`);
  };

  const handleAuditedOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);
    if (!orgSlug) {
      setActionError('Organização não identificada para registrar override auditado P7-A.');
      return;
    }
    if (overrideReason.trim().length < 5) {
      setActionError('A justificativa do Override Auditado P7-A exige no mínimo 5 caracteres.');
      return;
    }
    setOverrideBusy(true);
    try {
      const data = await adapter.hubBridge.authorizePublish({
        projectId: project.id,
        orgSlug,
        isOverride: true,
        overrideReason: overrideReason.trim(),
      });
      if (!data.ok) {
        setActionError(data.error || 'Não foi possível registrar o Override Auditado P7-A.');
      } else {
        setOverrideReason('');
        setActionSuccess('Override Auditado P7-A registrado em studio_publish_audit_log.');
        await onRefresh();
      }
    } finally {
      setOverrideBusy(false);
    }
  };

  const requiredMissingCount = checklist.items.filter(
    (item) => item.severity === 'required' && !item.passed
  ).length;

  return (
    <div className="backdrop-card p-3 sm:p-4 space-y-3.5 text-xs">
      <div className="flex items-center justify-between border-b border-border-subtle pb-2.5 flex-wrap gap-2">
        <div>
          <h3 className="text-sm sm:text-base font-black text-fg">
            {isApproved
              ? isSimple
                ? 'Material Aprovado e Protegido'
                : 'Fase 5 — Projeto Homologado (Trava P7-A)'
              : isSimple
                ? 'Revisar e Publicar'
                : 'Fase 4 — Revisão & Homologação'}
          </h3>
          <p className="text-[11px] text-fg-muted">
            {isSimple
              ? `${checklist.openCommentsCount} comentário(s) aberto(s) • ${
                  requiredMissingCount === 0
                    ? 'Tudo pronto para revisão e publicação'
                    : `${requiredMissingCount} pendência(s) obrigatória(s)`
                }`
              : `${documents.length} documento(s) • ${slides.length} slide(s) • ${checklist.openCommentsCount} comentário(s) aberto(s) • Checklist ${checklist.readyCount}/${checklist.totalCount}`}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {!isSimple && !isApproved && activeSlide && (
            <button
              type="button"
              onClick={() => setPinMode((v) => !v)}
              className={`px-3 py-1.5 rounded-xl border font-bold cursor-pointer ${
                pinMode
                  ? 'border-accent-secondary bg-elevated text-[var(--accent-secondary-text)]'
                  : 'border-border-subtle text-fg-secondary hover:text-fg'
              }`}
            >
              {pinMode ? '📌 Modo Pin Ativo (Clique no slide)' : '📌 Adicionar Pin'}
            </button>
          )}
          {!isSimple && (
            <button
              type="button"
              onClick={() => setShowTranscription((v) => !v)}
              className="px-3 py-1.5 rounded-xl border border-border-subtle text-fg-secondary hover:text-fg font-semibold cursor-pointer"
            >
              {showTranscription ? 'Ocultar transcrição PT-BR' : 'Transcrição PT-BR & Glossário'}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenPublish}
            className="px-3.5 py-1.5 rounded-xl bg-accent-secondary text-on-accent-secondary font-bold cursor-pointer"
          >
            Central de Publicação
          </button>
        </div>
      </div>

      {/* Trilha Sequencial Estrita (Modo Complexo) */}
      {!isSimple && (
        <div className="flex flex-wrap items-center gap-1.5 py-0.5">
          {STUDIO_SEQUENTIAL_PHASES.map((phaseKey, idx) => {
            const done = idx < currentSeqIdx || (phaseKey === 'aprovado' && isApproved);
            const active = project.phase === phaseKey;
            return (
              <React.Fragment key={phaseKey}>
                <span
                  className={`px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                    done
                      ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : active
                        ? 'border-accent-primary bg-accent-primary text-on-accent-primary'
                        : 'border-border-subtle text-fg-muted'
                  }`}
                >
                  {PHASE_LABELS[phaseKey]}
                </span>
                {idx < STUDIO_SEQUENTIAL_PHASES.length - 1 && (
                  <span className="text-fg-muted">→</span>
                )}
              </React.Fragment>
            );
          })}
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="p-2.5 rounded-lg bg-app border border-rose-500/40 text-rose-700 dark:text-rose-300 font-semibold"
        >
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div
          role="status"
          className="p-2.5 rounded-lg bg-app border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-semibold"
        >
          {actionSuccess}
        </div>
      )}

      {/* Checklist: no Modo Simples exibe só resumo/pendências obrigatórias; no Complexo exibe checklist completo */}
      {isSimple ? (
        <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl bg-app">
          <div className="px-3 py-2 flex items-center justify-between gap-2">
            <span className="font-bold text-fg">
              {requiredMissingCount === 0
                ? '✓ Requisitos essenciais atendidos'
                : `Pendências antes de aprovar (${requiredMissingCount})`}
            </span>
            <span className="text-[11px] text-fg-muted">
              {checklist.readyCount}/{checklist.totalCount} verificados
            </span>
          </div>
          {checklist.items
            .filter((item) => !item.passed && item.severity === 'required')
            .map((item) => (
              <div key={item.id} className="px-3 py-2 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-semibold text-fg block">{item.label}</span>
                  <span className="text-[11px] text-fg-muted block">{item.detail}</span>
                </div>
                <span className="shrink-0 px-2 py-0.5 rounded-md border border-rose-500/40 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                  Pendente
                </span>
              </div>
            ))}
        </div>
      ) : (
        <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl bg-app">
          <div className="px-3 py-2 flex items-center justify-between gap-2">
            <span className="font-bold text-fg">
              Checklist Pedagógico Automático ({checklist.readyCount}/{checklist.totalCount})
            </span>
            <span className="text-[11px] text-fg-muted">
              Essenciais {checklist.methodology.essentialCoveragePercent}% • Recomendadas{' '}
              {checklist.methodology.recommendedFilledUnique}/{checklist.methodology.recommendedTarget}
            </span>
          </div>
          {checklist.items.map((item) => (
            <div key={item.id} className="px-3 py-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold text-fg block">{item.label}</span>
                <span className="text-[11px] text-fg-muted block">{item.detail}</span>
              </div>
              <span
                className={`shrink-0 px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                  item.passed
                    ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                    : item.severity === 'required'
                      ? 'border-rose-500/40 text-rose-700 dark:text-rose-300'
                      : 'border-amber-500/40 text-amber-700 dark:text-amber-300'
                }`}
              >
                {item.passed ? '✓ OK' : item.severity === 'required' ? 'Obrigatório' : 'Recomendado'}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Área de Slide + Pins (no Modo Simples exibe apenas se houver slide ou pins abertos) */}
      {activeSlide && (!isSimple || slidePins.length > 0) && (
        <div className="relative rounded-2xl border border-border-subtle bg-app p-4 min-h-[180px] flex flex-col justify-between overflow-hidden">
          <div className="text-[11px] font-mono text-fg-muted">
            Slide 1 de {slides.length} • {activeSlide.title}
          </div>
          <div className="py-5 text-center text-fg-secondary">
            Pré-visualização do Slide ({project.canvas_aspect_ratio}) • {activeSlide.layers.length} camada(s)
          </div>
          <StudioCanvasPinOverlay
            pins={slidePins}
            pinModeActive={!isSimple && pinMode}
            onAddPin={async (x, y, text) => {
              await adapter.docs.comment({
                projectId: project.id,
                anchorType: 'canvas_pin',
                canvasSlideId: activeSlide.id,
                canvasX: x,
                canvasY: y,
                bodyMarkdown: text,
              });
              setPinMode(false);
              await onRefresh();
            }}
            onResolvePin={async (id, resolved) => {
              await adapter.docs.resolveComment(id, resolved);
              await onRefresh();
            }}
          />
        </div>
      )}

      {/* Transcrição PT-BR Científica & Comparador Fuzzy (Modo Complexo) */}
      {!isSimple && showTranscription && (
        <StudioVideoTranscriptionPanel
          initialCues={initialTranscriptCues}
          roteiroMarkdown={roteiroMarkdown}
          glossaryTerms={glossaryTerms}
          readOnly={isApproved}
          onCreateTimestampComment={handleCreateCommentFromCue}
        />
      )}

      {/* Comentários por Timestamp de Vídeo (apenas Modo Complexo ou projetos do tipo vídeo) */}
      {(!isSimple || project.project_type === 'video' || videoTimestampComments.length > 0) && (
        <div className="border-t border-border-subtle pt-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-bold text-fg">
              Comentários por Timestamp ({videoTimestampComments.length})
            </h4>
            {!isSimple && (
              <span className="text-[11px] text-fg-muted">Âncora precisa em segundos no vídeo</span>
            )}
          </div>

          {!isApproved && (
            <form onSubmit={handleAddTimestampComment} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={tsInput}
                onChange={(e) => setTsInput(e.target.value)}
                placeholder="MM:SS"
                aria-label="Timestamp do vídeo"
                className="w-24 px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle font-mono text-fg"
              />
              <input
                type="text"
                value={tsCommentBody}
                onChange={(e) => setTsCommentBody(e.target.value)}
                placeholder="Nota ou ajuste neste ponto do vídeo..."
                className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
              />
              <button
                type="submit"
                disabled={tsSubmitting}
                className="px-3 py-1.5 rounded-lg bg-accent-secondary text-on-accent-secondary font-bold cursor-pointer disabled:opacity-50"
              >
                {tsSubmitting ? 'Salvando...' : 'Comentar'}
              </button>
            </form>
          )}

          {videoTimestampComments.length > 0 && (
            <div className="divide-y divide-border-subtle border border-border-subtle rounded-xl bg-app">
              {videoTimestampComments.map((cm) => (
                <div key={cm.id} className="p-2.5 flex items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-border-subtle text-[var(--accent-primary-text)] font-bold">
                        {formatCompactTimestamp(cm.video_timestamp_sec ?? 0)}
                      </span>
                      <span className="font-semibold text-fg">{cm.author_name || 'Membro'}</span>
                      <span
                        className={`text-[10px] font-bold ${
                          cm.status === 'resolved'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {cm.status === 'resolved' ? 'Resolvido' : 'Aberto'}
                      </span>
                    </div>
                    <p className="text-fg-secondary">{cm.body_markdown}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await adapter.docs.resolveComment(cm.id, cm.status !== 'resolved');
                      await onRefresh();
                    }}
                    className="px-2 py-1 rounded-lg border border-border-subtle text-[10px] font-semibold text-fg-secondary hover:text-fg cursor-pointer shrink-0"
                  >
                    {cm.status === 'resolved' ? 'Reabrir' : 'Resolver'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Controles Sequenciais & Restrição por Papel */}
      {project.phase !== 'revisao' && !isApproved && (
        <div className="p-3 rounded-xl bg-app border border-border-subtle flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <span className="font-bold text-fg block">
              Fluxo sequencial estrito: projeto na fase &quot;{PHASE_LABELS[project.phase === 'arquivado' ? 'sugestao' : project.phase]}&quot;
            </span>
            <span className="text-[11px] text-fg-muted block">
              A homologação final exige passar sequencialmente por Sugestão → Elaboração → Criação → Revisão.
            </span>
          </div>
          {project.phase === 'elaboracao' && (
            <button
              type="button"
              disabled={!capabilities.canApproveScript || busy}
              onClick={async () => {
                setBusy(true);
                await onTransitionPhase(
                  project.skip_phases.includes('criacao') ? 'revisao' : 'criacao'
                );
                setBusy(false);
              }}
              className="px-3 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-45"
            >
              {capabilities.canApproveScript
                ? 'Aprovar Roteiro (Elaboração → Criação)'
                : 'Apenas revisor de roteiro libera Elaboração → Criação'}
            </button>
          )}
          {project.phase === 'criacao' && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await onTransitionPhase('revisao');
                setBusy(false);
              }}
              className="px-3 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-45"
            >
              Enviar para Revisão (Criação → Revisão)
            </button>
          )}
        </div>
      )}

      {project.phase === 'revisao' && (
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border-subtle">
          {capabilities.canApproveFinal ? (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await onTransitionPhase('aprovado');
                setBusy(false);
              }}
              className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-bold cursor-pointer disabled:opacity-50"
            >
              ✓ Homologar Projeto Final (Revisão → Aprovado)
            </button>
          ) : (
            <span className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg-muted">
              Homologação final restrita a revisores autorizados (revisão → aprovado).
            </span>
          )}

          {canReturnForAdjustments ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setReqOpen((v) => !v)}
              className="px-4 py-2 rounded-xl border border-amber-500/40 text-amber-700 dark:text-amber-300 font-bold cursor-pointer"
            >
              Devolver para Ajustes
            </button>
          ) : (
            <span className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg-muted">
              Devolução para ajustes restrita a revisores.
            </span>
          )}
        </div>
      )}

      {isApproved && capabilities.canApproveFinal && (
        <div className="flex flex-wrap gap-2 pt-2 border-t border-border-subtle">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onTransitionPhase('revisao', 'Projeto reaberto para ajustes.');
              setBusy(false);
            }}
            className="px-4 py-2 rounded-xl border border-border-subtle text-fg-secondary hover:text-fg font-bold cursor-pointer"
          >
            Reabrir Projeto para Ajustes
          </button>
        </div>
      )}

      {reqOpen && canReturnForAdjustments && (
        <form
          onSubmit={handleRequestChanges}
          className="p-3.5 rounded-xl bg-app border border-amber-500/40 space-y-2.5"
        >
          <div className="font-bold text-amber-700 dark:text-amber-300">
            Devolver para Ajustes (Parecer Obrigatório)
          </div>
          <select
            value={reqTarget}
            onChange={(e) => setReqTarget(e.target.value as 'criacao' | 'elaboracao')}
            className="w-full px-3 py-2 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
          >
            <option value="criacao">3. Criação Visual (mantém aprovação do roteiro)</option>
            <option value="elaboracao">2. Elaboração de Texto (reseta aprovação do roteiro)</option>
          </select>
          <textarea
            rows={2}
            value={reqNotes}
            onChange={(e) => setReqNotes(e.target.value)}
            placeholder="Descreva os ajustes obrigatórios (mín. 5 caracteres)..."
            className="w-full p-2.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setReqOpen(false)}
              className="px-3 py-1.5 rounded-lg border border-border-subtle cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy || reqNotes.trim().length < RETURN_FOR_ADJUSTMENTS_MIN_NOTES_LENGTH}
              className="px-3.5 py-1.5 rounded-lg bg-amber-500 text-black font-bold cursor-pointer disabled:opacity-45"
            >
              Confirmar Devolução
            </button>
          </div>
        </form>
      )}

      {/* Override Auditado P7-A (somente Modo Complexo + Admin/Owner antes da aprovação) */}
      {!isSimple && !isApproved && capabilities.canOverridePublish && (
        <form
          onSubmit={handleAuditedOverride}
          className="p-3 rounded-xl bg-app border border-border-subtle space-y-2"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="font-bold text-fg">
              Override Auditado P7-A (Modo Complexo — Owner/Admin)
            </span>
            <span className="text-[10px] font-mono text-fg-muted">
              studio_publish_audit_log
            </span>
          </div>
          <p className="text-[11px] text-fg-muted">
            Registra justificativa formal auditada no Postgres quando houver necessidade excepcional de pré-publicação antes da homologação final.
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Justificativa obrigatória do override P7-A (mín. 5 caracteres)..."
              className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
            />
            <button
              type="submit"
              disabled={overrideBusy || overrideReason.trim().length < 5}
              className="px-3 py-1.5 rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 font-bold cursor-pointer disabled:opacity-45"
            >
              {overrideBusy ? 'Registrando...' : 'Registrar Override P7-A'}
            </button>
          </div>
          {publishAudits.length > 0 && (
            <div className="pt-2 border-t border-border-subtle space-y-1">
              <span className="text-[10px] font-bold uppercase text-fg-muted block">
                Últimos registros de auditoria P7-A ({publishAudits.length})
              </span>
              {publishAudits.slice(0, 4).map((audit) => (
                <div key={audit.id} className="text-[11px] text-fg-secondary flex justify-between gap-2">
                  <span>
                    {audit.was_override ? 'Override' : 'Publicação'} ({audit.target})
                    {audit.override_reason ? ` — "${audit.override_reason}"` : ''}
                  </span>
                  <span className="font-mono text-[10px] text-fg-muted shrink-0">
                    {audit.project_phase_snapshot || '—'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </form>
      )}
    </div>
  );
}
