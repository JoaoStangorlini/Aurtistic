// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { useStudioHostAdapter } from '../host-adapter';
import type {
  StudioCommentAnchorType,
  StudioProjectComment,
  StudioPublicShareDocument,
  StudioPublicShareGuestBranch,
  StudioPublicSharePayload,
  StudioSharePart,
} from '../types/studio-projects';
import { StudioSafeMarkdownView } from './StudioSafeMarkdownView';

const StudioAvScriptEditor = React.lazy(() =>
  import('./StudioAvScriptEditor').then((m) => ({ default: m.StudioAvScriptEditor }))
);

export interface StudioProjectPreviewViewProps {
  token: string;
  payload: StudioPublicSharePayload;
  isAuthenticated?: boolean;
  currentUserId?: string | null;
  onRequestLogin?: () => void;
  onRefresh?: () => Promise<void>;
}

const PART_LABELS: Record<StudioSharePart, string> = {
  summary: 'Resumo',
  script: 'Roteiro / Textos',
  script_av: 'Roteiro A/V',
  canvas: 'Canvas',
  video: 'Vídeo',
};

function resolveInitialDocContent(
  doc: StudioPublicShareDocument,
  guestBranches: StudioPublicShareGuestBranch[],
  allBranches: StudioPublicSharePayload['branches'],
  currentUserId?: string | null
): { content: string; branchId: string | null; version: number; isGuestBranch: boolean } {
  const expectedName = currentUserId ? `shared/${currentUserId}` : null;
  const guestBranch =
    (expectedName
      ? guestBranches.find((b) => b.document_id === doc.id && b.branch_name === expectedName)
      : undefined) ||
    guestBranches.find(
      (b) => b.document_id === doc.id && b.branch_name.startsWith('shared/')
    );

  if (guestBranch) {
    return {
      content: guestBranch.current_content ?? '',
      branchId: guestBranch.id,
      version: guestBranch.current_version ?? 1,
      isGuestBranch: true,
    };
  }

  if (doc.main_branch) {
    return {
      content: doc.main_branch.current_content ?? '',
      branchId: doc.main_branch.id,
      version: doc.main_branch.current_version ?? 1,
      isGuestBranch: false,
    };
  }

  const fallbackBranch = (allBranches ?? []).find(
    (b) => b.document_id === doc.id && b.is_main
  ) || (allBranches ?? []).find((b) => b.document_id === doc.id);

  return {
    content: fallbackBranch?.current_content ?? '',
    branchId: fallbackBranch?.id ?? null,
    version: fallbackBranch?.current_version ?? 1,
    isGuestBranch: false,
  };
}

export function StudioProjectPreviewView({
  token,
  payload,
  isAuthenticated,
  currentUserId,
  onRequestLogin,
  onRefresh,
}: StudioProjectPreviewViewProps) {
  const adapter = useStudioHostAdapter();
  const authenticated = Boolean(isAuthenticated ?? payload.is_authenticated);
  const share = payload.share;
  const project = payload.project;

  const allowedParts = useMemo<StudioSharePart[]>(
    () => share?.allowed_parts ?? [],
    [share?.allowed_parts]
  );
  const permissionLevel = share?.permission_level ?? 'read';
  const canComment = authenticated && (permissionLevel === 'comment' || permissionLevel === 'write');
  const canWriteDocs = authenticated && permissionLevel === 'write';

  const documents = useMemo(() => payload.documents ?? [], [payload.documents]);
  const guestBranches = useMemo(() => payload.guest_branches ?? [], [payload.guest_branches]);
  const comments = useMemo(() => payload.comments ?? [], [payload.comments]);

  const scriptDocs = useMemo(
    () => documents.filter((d) => d.doc_kind !== 'script_av'),
    [documents]
  );
  const avScriptDocs = useMemo(
    () => documents.filter((d) => d.doc_kind === 'script_av'),
    [documents]
  );

  const [draftsByDoc, setDraftsByDoc] = useState<Record<string, string>>({});
  const [commitMsgByDoc, setCommitMsgByDoc] = useState<Record<string, string>>({});
  const [commentTextByPart, setCommentTextByPart] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const initial: Record<string, string> = {};
    for (const doc of documents) {
      const resolved = resolveInitialDocContent(
        doc,
        guestBranches,
        payload.branches,
        currentUserId
      );
      initial[doc.id] = resolved.content;
    }
    setDraftsByDoc(initial);
  }, [documents, guestBranches, payload.branches, currentUserId]);

  if (!payload.ok || !project || !share) {
    return (
      <div className="max-w-3xl mx-auto p-6 rounded-2xl border border-rose-500/40 bg-surface text-fg text-sm">
        <h2 className="font-bold text-base">Link indisponível</h2>
        <p className="text-fg-muted mt-1">
          {payload.error || 'Este link de compartilhamento é inválido, expirou ou foi revogado.'}
        </p>
      </div>
    );
  }

  const handlePostComment = async (
    partKey: string,
    anchorType: StudioCommentAnchorType,
    documentId?: string
  ) => {
    const body = (commentTextByPart[partKey] ?? '').trim();
    if (!body || !adapter.shares?.addSharedComment) return;
    setBusyKey(`comment:${partKey}`);
    setNotice(null);
    const resolvedPart: StudioSharePart =
      partKey === 'summary'
        ? 'summary'
        : partKey === 'canvas'
          ? 'canvas'
          : partKey === 'video'
            ? 'video'
            : partKey.startsWith('av:')
              ? 'script_av'
              : 'script';
    const res = await adapter.shares.addSharedComment({
      token,
      part: resolvedPart,
      anchorType,
      documentId: documentId ?? null,
      bodyMarkdown: body,
    });
    setBusyKey(null);
    if (!res.ok) {
      setNotice(res.error || 'Falha ao publicar comentário.');
      return;
    }
    setCommentTextByPart((prev) => ({ ...prev, [partKey]: '' }));
    setNotice('Comentário publicado.');
    if (onRefresh) await onRefresh();
  };

  const handleCommitDoc = async (doc: StudioPublicShareDocument) => {
    if (!adapter.shares?.commitSharedBranch) return;
    const resolved = resolveInitialDocContent(
      doc,
      guestBranches,
      payload.branches,
      currentUserId
    );
    const newContent = draftsByDoc[doc.id] ?? resolved.content;
    const commitMessage =
      (commitMsgByDoc[doc.id] ?? '').trim() || `Edição compartilhada em ${doc.file_path}`;

    setBusyKey(`commit:${doc.id}`);
    setNotice(null);
    const res = await adapter.shares.commitSharedBranch({
      token,
      documentId: doc.id,
      branchId: resolved.isGuestBranch ? resolved.branchId : null,
      expectedVersion: resolved.version,
      newContent,
      commitMessage,
    });
    setBusyKey(null);

    if (!res.ok) {
      setNotice(res.error || 'Falha ao salvar alterações no branch compartilhado.');
      return;
    }
    setCommitMsgByDoc((prev) => ({ ...prev, [doc.id]: '' }));
    setNotice(`Alterações salvas em branch compartilhado para ${doc.file_path}.`);
    if (onRefresh) await onRefresh();
  };

  const renderCommentsSection = (
    partKey: string,
    anchorType: StudioCommentAnchorType,
    filteredComments: StudioProjectComment[],
    documentId?: string
  ) => (
    <div className="mt-3 pt-3 border-t border-border-subtle space-y-2">
      <div className="text-[11px] font-bold uppercase tracking-wider text-fg-muted">
        Comentários ({filteredComments.length})
      </div>
      {filteredComments.length > 0 && (
        <div className="space-y-1.5">
          {filteredComments.map((cm) => (
            <div
              key={cm.id}
              className="p-2.5 rounded-xl bg-app border border-border-subtle text-xs space-y-1"
            >
              <div className="flex items-center justify-between text-[11px] text-fg-muted">
                <span className="font-bold text-fg">{cm.author_name || 'Colaborador'}</span>
                <span className="font-mono">{cm.created_at.slice(0, 10)}</span>
              </div>
              <p className="text-fg whitespace-pre-wrap">{cm.body_markdown}</p>
            </div>
          ))}
        </div>
      )}

      {canComment && (
        <div className="flex gap-2">
          <input
            type="text"
            value={commentTextByPart[partKey] ?? ''}
            onChange={(e) =>
              setCommentTextByPart((prev) => ({ ...prev, [partKey]: e.target.value }))
            }
            placeholder="Escreva um comentário..."
            className="flex-1 px-3 py-1.5 rounded-xl bg-app border border-border-subtle text-xs text-fg"
          />
          <button
            type="button"
            disabled={busyKey === `comment:${partKey}` || !(commentTextByPart[partKey] ?? '').trim()}
            onClick={() => void handlePostComment(partKey, anchorType, documentId)}
            className="px-3 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary text-xs font-bold cursor-pointer disabled:opacity-45"
          >
            Comentar
          </button>
        </div>
      )}
    </div>
  );

  const canvasSlides = Array.isArray(project.canvas_payload?.slides)
    ? project.canvas_payload.slides
    : [];

  return (
    <div className="max-w-5xl mx-auto space-y-5 p-4 text-fg">
      {/* Cabeçalho do Preview */}
      <header className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            {payload.organizationName && (
              <span className="px-2.5 py-0.5 rounded-full bg-app border border-border-subtle text-[11px] font-semibold text-fg-secondary">
                {payload.organizationName}
              </span>
            )}
            <span className="px-2.5 py-0.5 rounded-full bg-app border border-border-subtle font-mono text-[11px] uppercase text-fg-muted">
              {project.project_type} • {project.phase}
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-accent-primary/15 border border-accent-primary/40 font-mono text-[11px] font-bold">
              Permissão: {permissionLevel}
            </span>
          </div>

          <div className="flex flex-wrap gap-1">
            {allowedParts.map((part) => (
              <span
                key={part}
                className="px-2 py-0.5 rounded-md bg-app border border-border-subtle text-[10px] font-mono text-fg-muted"
              >
                {PART_LABELS[part] ?? part}
              </span>
            ))}
          </div>
        </div>

        <h1 className="text-xl font-bold text-fg">{project.title}</h1>
        {share.label && (
          <p className="text-xs text-fg-muted">Link compartilhado: {share.label}</p>
        )}
      </header>

      {/* Banner de autenticação quando permissão > read */}
      {!authenticated && permissionLevel !== 'read' && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs space-y-0.5">
            <div className="font-bold text-fg">
              Modo somente leitura até autenticar
            </div>
            <div className="text-fg-secondary">
              Este link permite{' '}
              <strong>{permissionLevel === 'write' ? 'comentar e editar' : 'comentar'}</strong>.
              Faça login para desbloquear essas ações.
            </div>
          </div>
          {onRequestLogin && (
            <button
              type="button"
              onClick={onRequestLogin}
              className="px-4 py-2 rounded-xl bg-accent-primary text-on-accent-primary text-xs font-bold cursor-pointer shrink-0"
            >
              Entrar para colaborar
            </button>
          )}
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-xl border border-border-subtle bg-surface text-xs font-semibold text-fg">
          {notice}
        </div>
      )}

      {/* Parte: summary */}
      {allowedParts.includes('summary') && (() => {
        const vb = project.summary_config?.visibleBlocks;
        const showSummary = vb?.description !== false;
        const showObjectives = vb?.objectives !== false;
        const showMethodology = vb?.methodology !== false;
        const showAudience = vb?.targetAudience !== false;
        const showTags = vb?.tags !== false;
        const tags = Array.isArray(project.tags) ? project.tags.filter(Boolean) : [];
        return (
        <section className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-fg-secondary">
            Resumo do Projeto
          </h2>
          {showSummary && (
            project.summary ? (
              <p className="text-sm text-fg whitespace-pre-wrap">{project.summary}</p>
            ) : (
              <p className="text-xs text-fg-muted">Sem resumo cadastrado.</p>
            )
          )}
          {showObjectives && project.objectives_markdown && (
            <div className="pt-2 border-t border-border-subtle">
              <div className="text-xs font-bold text-fg-muted mb-1">Objetivos</div>
              <StudioSafeMarkdownView markdown={project.objectives_markdown} enableLatex={false} />
            </div>
          )}
          {showMethodology && project.methodology_markdown && (
            <div className="pt-2 border-t border-border-subtle">
              <div className="text-xs font-bold text-fg-muted mb-1">Metodologia</div>
              <StudioSafeMarkdownView markdown={project.methodology_markdown} enableLatex={false} />
            </div>
          )}
          {showAudience && project.target_audience && (
            <div className="text-xs text-fg-secondary">
              <strong>Público-alvo:</strong> {project.target_audience}
            </div>
          )}
          {showTags && tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {tags.map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded-full bg-app border border-border-subtle text-[11px] font-medium text-fg-secondary"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
          {renderCommentsSection(
            'summary',
            'project',
            comments.filter((c) => c.anchor_type === 'project')
          )}
        </section>
        );
      })()}

      {/* Parte: script */}
      {allowedParts.includes('script') && (
        <section className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-fg-secondary">
            Roteiro e Documentos ({scriptDocs.length})
          </h2>
          {scriptDocs.length === 0 ? (
            <p className="text-xs text-fg-muted">Nenhum documento de texto disponível.</p>
          ) : (
            scriptDocs.map((doc) => {
              const resolved = resolveInitialDocContent(
                doc,
                guestBranches,
                payload.branches,
                currentUserId
              );
              const currentDraft = draftsByDoc[doc.id] ?? resolved.content;
              const docComments = comments.filter((c) => c.document_id === doc.id);

              return (
                <div
                  key={doc.id}
                  className="rounded-xl border border-border-subtle bg-app p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-xs text-fg">{doc.file_path}</span>
                    {resolved.isGuestBranch && (
                      <span className="px-2 py-0.5 rounded-full bg-accent-primary/15 text-[10px] font-mono">
                        Rascunho restaurado (shared)
                      </span>
                    )}
                  </div>

                  {canWriteDocs ? (
                    <div className="space-y-2">
                      <textarea
                        rows={10}
                        value={currentDraft}
                        onChange={(e) =>
                          setDraftsByDoc((prev) => ({ ...prev, [doc.id]: e.target.value }))
                        }
                        className="w-full p-3 rounded-xl bg-surface border border-border-subtle font-mono text-xs text-fg"
                      />
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={commitMsgByDoc[doc.id] ?? ''}
                          onChange={(e) =>
                            setCommitMsgByDoc((prev) => ({ ...prev, [doc.id]: e.target.value }))
                          }
                          placeholder="Mensagem do commit..."
                          className="flex-1 px-3 py-1.5 rounded-xl bg-surface border border-border-subtle text-xs text-fg"
                        />
                        <button
                          type="button"
                          disabled={busyKey === `commit:${doc.id}`}
                          onClick={() => void handleCommitDoc(doc)}
                          className="px-4 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary text-xs font-bold cursor-pointer disabled:opacity-45"
                        >
                          {busyKey === `commit:${doc.id}`
                            ? 'Salvando...'
                            : 'Salvar no Branch Compartilhado'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-surface border border-border-subtle">
                      <StudioSafeMarkdownView markdown={resolved.content} enableLatex={false} />
                    </div>
                  )}

                  {renderCommentsSection(
                    `doc:${doc.id}`,
                    'document_line',
                    docComments,
                    doc.id
                  )}
                </div>
              );
            })
          )}
        </section>
      )}

      {/* Parte: script_av */}
      {allowedParts.includes('script_av') && (
        <section className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-4">
          <h2 className="text-sm font-bold uppercase tracking-wider text-fg-secondary">
            Roteiro A/V ({avScriptDocs.length})
          </h2>
          {avScriptDocs.length === 0 ? (
            <p className="text-xs text-fg-muted">Nenhum roteiro A/V disponível.</p>
          ) : (
            avScriptDocs.map((doc) => {
              const resolved = resolveInitialDocContent(
                doc,
                guestBranches,
                payload.branches,
                currentUserId
              );
              const currentDraft = draftsByDoc[doc.id] ?? resolved.content;
              const docComments = comments.filter((c) => c.document_id === doc.id);

              return (
                <div
                  key={doc.id}
                  className="rounded-xl border border-border-subtle bg-app p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-xs text-fg">{doc.file_path}</span>
                    {resolved.isGuestBranch && (
                      <span className="px-2 py-0.5 rounded-full bg-accent-primary/15 text-[10px] font-mono">
                        Rascunho restaurado (shared)
                      </span>
                    )}
                  </div>

                  <Suspense
                    fallback={
                      <div className="min-h-[200px] flex items-center justify-center text-xs font-mono text-fg-muted animate-pulse">
                        Carregando roteiro A/V...
                      </div>
                    }
                  >
                    <StudioAvScriptEditor
                      value={canWriteDocs ? currentDraft : resolved.content}
                      onChange={(nextVal) =>
                        setDraftsByDoc((prev) => ({ ...prev, [doc.id]: nextVal }))
                      }
                      readOnly={!canWriteDocs}
                      title={doc.file_path}
                    />
                  </Suspense>

                  {canWriteDocs && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={commitMsgByDoc[doc.id] ?? ''}
                        onChange={(e) =>
                          setCommitMsgByDoc((prev) => ({ ...prev, [doc.id]: e.target.value }))
                        }
                        placeholder="Mensagem do commit A/V..."
                        className="flex-1 px-3 py-1.5 rounded-xl bg-surface border border-border-subtle text-xs text-fg"
                      />
                      <button
                        type="button"
                        disabled={busyKey === `commit:${doc.id}`}
                        onClick={() => void handleCommitDoc(doc)}
                        className="px-4 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary text-xs font-bold cursor-pointer disabled:opacity-45"
                      >
                        {busyKey === `commit:${doc.id}`
                          ? 'Salvando...'
                          : 'Salvar Roteiro A/V'}
                      </button>
                    </div>
                  )}

                  {renderCommentsSection(
                    `av:${doc.id}`,
                    'document_line',
                    docComments,
                    doc.id
                  )}
                </div>
              );
            })
          )}
        </section>
      )}

      {/* Parte: canvas (somente leitura/comentário na V1) */}
      {allowedParts.includes('canvas') && (
        <section className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-fg-secondary">
              Canvas / Slides ({canvasSlides.length})
            </h2>
            <span className="text-[11px] font-mono text-fg-muted">
              Proporção: {project.canvas_aspect_ratio || '—'} • Somente leitura
            </span>
          </div>
          {canvasSlides.length === 0 ? (
            <p className="text-xs text-fg-muted">Nenhum slide criado no canvas.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {canvasSlides.map((slide, idx) => (
                <div
                  key={slide.id || idx}
                  className="p-3 rounded-xl border border-border-subtle bg-app text-xs space-y-1"
                >
                  <div className="font-mono font-bold text-fg-secondary">
                    {slide.title || `Slide #${idx + 1}`}
                  </div>
                  <div className="text-fg-muted">
                    {Array.isArray(slide.layers) ? `${slide.layers.length} camadas` : 'Vazio'}
                  </div>
                </div>
              ))}
            </div>
          )}
          {renderCommentsSection(
            'canvas',
            'canvas_pin',
            comments.filter((c) => c.anchor_type === 'canvas_pin')
          )}
        </section>
      )}

      {/* Parte: video (somente leitura/comentário na V1) */}
      {allowedParts.includes('video') && (
        <section className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-fg-secondary">
              Vídeo / Timeline
            </h2>
            <span className="text-[11px] font-mono text-fg-muted">Somente leitura</span>
          </div>
          {project.video_timeline_payload ? (
            <div className="p-3 rounded-xl border border-border-subtle bg-app text-xs font-mono text-fg-secondary">
              Timeline v{project.video_timeline_version ?? 1} disponível.
            </div>
          ) : (
            <p className="text-xs text-fg-muted">Nenhuma timeline de vídeo salva ainda.</p>
          )}
          {renderCommentsSection(
            'video',
            'video_timestamp',
            comments.filter((c) => c.anchor_type === 'video_timestamp')
          )}
        </section>
      )}
    </div>
  );
}
