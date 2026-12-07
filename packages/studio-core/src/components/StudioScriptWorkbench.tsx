// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type {
  StudioApprovalCapabilities,
  StudioDocumentBranch,
  StudioDocumentCommit,
  StudioProject,
  StudioProjectComment,
  StudioProjectDocument,
} from '../types/studio-projects';
import { useStudioMode } from './StudioModeContext';
import { StudioSafeMarkdownView } from './StudioSafeMarkdownView';
import { StudioPostApprovalCommitCard } from './StudioPostApprovalCommitCard';
import { StudioLatexDocumentEditor } from './StudioLatexDocumentEditor';
import { StudioEngineErrorBoundary } from './StudioEngineErrorBoundary';

const StudioBranchCompareModal = dynamic(
  () => import('./StudioBranchCompareModal').then((m) => m.StudioBranchCompareModal),
  { ssr: false }
);

const StudioRevisionHistoryDrawer = dynamic(
  () => import('./StudioRevisionHistoryDrawer').then((m) => m.StudioRevisionHistoryDrawer),
  { ssr: false }
);

const StudioAvScriptEditor = dynamic(
  () => import('./StudioAvScriptEditor').then((m) => m.StudioAvScriptEditor),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-[260px] flex items-center justify-center text-xs font-mono text-fg-muted animate-pulse">
        Carregando editor de roteiro A/V...
      </div>
    ),
  }
);

const StudioWordDocEditor = dynamic(
  () => import('./StudioWordDocEditor').then((m) => m.StudioWordDocEditor),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-[260px] flex items-center justify-center text-xs font-mono text-fg-muted animate-pulse">
        Carregando editor de texto rico...
      </div>
    ),
  }
);
import {
  useStudioHostAdapter,
  type SyncProposalDocumentResult,
} from '../host-adapter';
import {
  deleteStudioRecoverySnapshot,
  loadStudioRecoverySnapshot,
  saveStudioRecoverySnapshot,
  type StudioRecoverySnapshot,
} from '../lib/studio-local-recovery';
import {
  getPendingDecisionsSummary,
  isInitialCaptionScaffold,
  isInitialScriptScaffold,
  isLatexFilePath,
  isLatexProject,
  normalizeProposalText,
} from '../lib/proposta-sync';
import {
  generateCaptionMarkdownFromMethodology,
  generateScriptMarkdownFromMethodology,
  hasMeaningfulMethodology,
  parseProjectMethodology,
} from '../lib/methodology-schema';
import { computeLineDiff } from '../lib/text-diff';
import { createEmptyAvScript, serializeAvScriptContent } from '../lib/av-script-schema';

export interface StudioScriptWorkbenchProps {
  project: StudioProject;
  documents: StudioProjectDocument[];
  branches: StudioDocumentBranch[];
  commits: StudioDocumentCommit[];
  comments: StudioProjectComment[];
  capabilities: StudioApprovalCapabilities;
  currentUserId?: string;
  activeDocId?: string;
  onSelectDoc?: (docId: string) => void;
  onRefresh: () => Promise<void>;
}

interface DocumentRecoveryPayload {
  documentId: string;
  branchId: string;
  filePath: string;
  content: string;
}

export function StudioScriptWorkbench({
  project,
  documents,
  branches,
  commits,
  comments,
  capabilities,
  currentUserId,
  activeDocId,
  onSelectDoc,
  onRefresh,
}: StudioScriptWorkbenchProps) {
  const adapter = useStudioHostAdapter();
  const { isSimple } = useStudioMode();
  const isLatexFormat = isLatexProject(project.project_type);
  const isProjectApproved = project.phase === 'aprovado';

  const [selectedDocId, setSelectedDocId] = useState<string>(activeDocId || documents[0]?.id || '');
  const selectDoc = useCallback(
    (docId: string) => {
      setSelectedDocId(docId);
      onSelectDoc?.(docId);
    },
    [onSelectDoc]
  );

  useEffect(() => {
    if (activeDocId && documents.some((d) => d.id === activeDocId)) {
      setSelectedDocId(activeDocId);
    } else if (!documents.some((d) => d.id === selectedDocId)) {
      setSelectedDocId(documents[0]?.id || '');
    }
  }, [activeDocId, documents, selectedDocId]);

  const activeDoc = documents.find((d) => d.id === selectedDocId) || documents[0] || null;

  const docBranches = useMemo(
    () => branches.filter((b) => b.document_id === activeDoc?.id),
    [branches, activeDoc?.id]
  );
  const mainBranch = docBranches.find((b) => b.is_main) || docBranches[0] || null;

  const simplePreferredBranch = useMemo(() => {
    if (!activeDoc) return null;
    if (isProjectApproved || capabilities.canDirectEditMain) {
      return mainBranch;
    }
    const userAuto = docBranches.find(
      (b) =>
        !b.is_main &&
        b.status === 'open' &&
        b.created_by === currentUserId &&
        b.branch_name.startsWith('auto/rascunho-')
    );
    return userAuto || mainBranch;
  }, [activeDoc, isProjectApproved, capabilities.canDirectEditMain, docBranches, currentUserId, mainBranch]);

  const [selectedBranchId, setSelectedBranchId] = useState<string>('');
  const activeBranch = useMemo(() => {
    if (isSimple) {
      if (selectedBranchId) {
        const picked = docBranches.find((b) => b.id === selectedBranchId);
        if (picked) return picked;
      }
      return simplePreferredBranch;
    }
    return docBranches.find((b) => b.id === selectedBranchId) || mainBranch || null;
  }, [isSimple, selectedBranchId, docBranches, simplePreferredBranch, mainBranch]);

  const [mode, setMode] = useState<'read' | 'edit'>('read');
  const effectiveMode: 'read' | 'edit' = isSimple ? 'edit' : mode;

  const [draftText, setDraftText] = useState<string>('');
  const [commitMessage, setCommitMessage] = useState<string>('');
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [inlineLine, setInlineLine] = useState<number | null>(null);
  const [inlineCommentText, setInlineCommentText] = useState('');
  const [inlineSuggestion, setInlineSuggestion] = useState('');

  const [compareState, setCompareState] = useState<{
    filePath: string;
    mainBranch: StudioDocumentBranch;
    sourceBranch?: StudioDocumentBranch | null;
    proposedContent?: string;
    proposedLabel?: string;
    staleCommit?: StudioDocumentCommit | null;
  } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [autosaveStatus, setAutosaveStatus] = useState<'idle' | 'local' | 'saving' | 'saved' | 'conflict'>('idle');
  const [recoveryPrompt, setRecoveryPrompt] = useState<StudioRecoverySnapshot<DocumentRecoveryPayload> | null>(null);

  const [proposalSyncReview, setProposalSyncReview] = useState<SyncProposalDocumentResult | null>(null);
  const [proposalSyncMergedText, setProposalSyncMergedText] = useState('');
  const [docSyncPreview, setDocSyncPreview] = useState<{
    fileLabel: string;
    currentText: string;
    generatedText: string;
  } | null>(null);

  // Controle de versão em memória para autosave Nível 2 contínuo sem corrida de 409 próprio
  const activeBranchIdRef = useRef<string | null>(null);
  const syncedContentRef = useRef<string>('');
  const knownVersionRef = useRef<number>(1);
  const draftTextRef = useRef<string>('');
  const dirtyRef = useRef<boolean>(false);

  useEffect(() => {
    draftTextRef.current = draftText;
  }, [draftText]);

  useEffect(() => {
    if (!activeBranch) {
      activeBranchIdRef.current = null;
      syncedContentRef.current = '';
      knownVersionRef.current = 1;
      setDraftText('');
      dirtyRef.current = false;
      return;
    }

    const branchChanged = activeBranchIdRef.current !== activeBranch.id;
    const versionAdvancedFromServer =
      activeBranch.current_version > knownVersionRef.current && !dirtyRef.current;

    if (branchChanged || versionAdvancedFromServer) {
      activeBranchIdRef.current = activeBranch.id;
      syncedContentRef.current = activeBranch.current_content;
      knownVersionRef.current = activeBranch.current_version;
      setDraftText(activeBranch.current_content);
      dirtyRef.current = false;
      setAutosaveStatus('idle');
      setRecoveryPrompt(null);
    }
  }, [activeBranch]);

  // Verifica snapshot local cifrado (V3-Q14) ao abrir ou trocar de branch
  useEffect(() => {
    let cancelled = false;
    if (!currentUserId || !activeBranch) return;
    loadStudioRecoverySnapshot<DocumentRecoveryPayload>({
      userId: currentUserId,
      projectId: project.id,
      kind: 'document',
    })
      .then((snap) => {
        if (cancelled || !snap) return;
        if (
          snap.payload.branchId === activeBranch.id &&
          snap.payload.content !== activeBranch.current_content
        ) {
          setRecoveryPrompt(snap);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentUserId, project.id, activeBranch]);

  const handleDraftChange = useCallback((nextText: string) => {
    setDraftText(nextText);
    dirtyRef.current = nextText !== syncedContentRef.current;
    if (dirtyRef.current) {
      setAutosaveStatus('local');
    } else {
      setAutosaveStatus('saved');
    }
  }, []);

  const persistCurrentContent = useCallback(
    async (opts?: { explicitMessage?: string; silentRefresh?: boolean }): Promise<boolean> => {
      if (!activeDoc || !activeBranch) return false;
      const contentToSave = draftTextRef.current;

      setAutosaveStatus('saving');
      let targetBranch = activeBranch;
      let expectedVersion = knownVersionRef.current;
      let switchedToAutoBranch = false;

      if (targetBranch.is_main && !capabilities.canDirectEditMain && !isProjectApproved) {
        if (!isSimple) {
          if (adapter.docs.getOrCreatePersonalBranch) {
            const personalRes = await adapter.docs.getOrCreatePersonalBranch({
              documentId: activeDoc.id,
            });
            if (!personalRes.ok || !personalRes.branchId) {
              setAutosaveStatus('idle');
              setNotice(personalRes.error || 'Não foi possível preparar sua branch pessoal.');
              return false;
            }
            const existingPersonal = docBranches.find((b) => b.id === personalRes.branchId);
            targetBranch = existingPersonal ?? {
              ...targetBranch,
              id: personalRes.branchId,
              branch_name: personalRes.branchName || 'pessoal',
              is_main: false,
            };
            expectedVersion = targetBranch.current_version;
            switchedToAutoBranch = true;
            setNotice('Salvo na sua branch pessoal — aguardando revisão do admin');
          } else {
            setAutosaveStatus('idle');
            setNotice('A branch main é protegida. Crie ou selecione uma branch alternativa para salvar.');
            return false;
          }
        } else {
          const autoRes = await adapter.docs.ensureSimpleModeBranch({ documentId: activeDoc.id });
          if (!autoRes.ok || !autoRes.branch) {
            setAutosaveStatus('idle');
            setNotice(autoRes.error || 'Não foi possível preparar sua cópia de edição.');
            return false;
          }
          targetBranch = autoRes.branch;
          expectedVersion = autoRes.branch.current_version;
          switchedToAutoBranch = targetBranch.id !== activeBranch.id;
        }
      }

      const nextVer = expectedVersion + 1;
      const msg =
        opts?.explicitMessage?.trim() ||
        commitMessage.trim() ||
        (isSimple ? `Edição automática v${nextVer}` : `Atualização v${nextVer}`);

      const res = await adapter.docs.commit({
        branchId: targetBranch.id,
        expectedVersion,
        newContent: contentToSave,
        commitMessage: msg,
      });

      if (!res.ok) {
        if (res.status === 409) {
          setAutosaveStatus('conflict');
          setNotice(
            isSimple
              ? 'Outra pessoa salvou uma versão mais recente deste texto. Recarregue ou copie seu trecho antes de continuar.'
              : res.error || 'Conflito de versão (409).'
          );
        } else {
          setAutosaveStatus('idle');
          setNotice(res.error || 'Erro ao salvar alterações.');
        }
        return false;
      }

      if (currentUserId) {
        void deleteStudioRecoverySnapshot({
          userId: currentUserId,
          projectId: project.id,
          kind: 'document',
        }).catch(() => {});
      }

      if (res.pendingPostApproval) {
        dirtyRef.current = false;
        setAutosaveStatus('saved');
        setCommitMessage('');
        setNotice(
          isSimple
            ? 'Material já aprovado: sua sugestão de ajuste foi enviada para o responsável decidir.'
            : 'Edição pós-aprovação registrada como commit público pendente na timeline!'
        );
        await onRefresh();
        return true;
      }

      activeBranchIdRef.current = targetBranch.id;
      syncedContentRef.current = contentToSave;
      knownVersionRef.current = expectedVersion + 1;
      dirtyRef.current = draftTextRef.current !== syncedContentRef.current;
      setAutosaveStatus(dirtyRef.current ? 'local' : 'saved');
      setCommitMessage('');

      if (switchedToAutoBranch) {
        setSelectedBranchId(targetBranch.id);
      }
      if (switchedToAutoBranch || !opts?.silentRefresh) {
        await onRefresh();
      }
      return true;
    },
    [
      activeDoc,
      activeBranch,
      capabilities.canDirectEditMain,
      isProjectApproved,
      isSimple,
      commitMessage,
      currentUserId,
      project.id,
      onRefresh,
    ]
  );

  // Autosave 2 níveis: Nível 1 local cifrado (250ms) + Nível 2 Postgres (2000ms)
  useEffect(() => {
    if (!activeDoc || !activeBranch || effectiveMode !== 'edit') return;
    if (!dirtyRef.current || draftText === syncedContentRef.current) return;

    const l1Timer = setTimeout(() => {
      if (!currentUserId) return;
      void saveStudioRecoverySnapshot<DocumentRecoveryPayload>({
        userId: currentUserId,
        projectId: project.id,
        kind: 'document',
        baseVersion: knownVersionRef.current,
        payload: {
          documentId: activeDoc.id,
          branchId: activeBranch.id,
          filePath: activeDoc.file_path,
          content: draftText,
        },
      }).catch(() => {});
    }, 250);

    // Em projeto aprovado, exige clique explícito para evitar múltiplos commits pendentes D3
    const shouldAutoSyncCloud =
      !isProjectApproved &&
      activeBranch.status === 'open' &&
      (isSimple || !activeBranch.is_main || capabilities.canDirectEditMain);

    const l2Timer = shouldAutoSyncCloud
      ? setTimeout(() => {
          if (!dirtyRef.current) return;
          void persistCurrentContent({ silentRefresh: true });
        }, 2000)
      : null;

    return () => {
      clearTimeout(l1Timer);
      if (l2Timer) clearTimeout(l2Timer);
    };
  }, [
    draftText,
    activeDoc,
    activeBranch,
    effectiveMode,
    currentUserId,
    project.id,
    isProjectApproved,
    isSimple,
    capabilities.canDirectEditMain,
    persistCurrentContent,
  ]);

  const pendingSummary = useMemo(
    () =>
      getPendingDecisionsSummary({
        documents,
        branches,
        commits,
        capabilities,
      }),
    [documents, branches, commits, capabilities]
  );

  const docComments = comments.filter(
    (c) => c.document_id === activeDoc?.id && c.anchor_type !== 'commit_review'
  );

  const wordsCount = (effectiveMode === 'edit' ? draftText : activeBranch?.current_content || '').trim()
    ? (effectiveMode === 'edit' ? draftText : activeBranch?.current_content || '').trim().split(/\s+/).length
    : 0;
  const speechSeconds = Math.max(1, Math.ceil((wordsCount / 135) * 60));

  const startEditingBranch = () => {
    if (!activeBranch) return;
    syncedContentRef.current = activeBranch.current_content;
    knownVersionRef.current = activeBranch.current_version;
    setDraftText(activeBranch.current_content);
    dirtyRef.current = false;
    setCommitMessage('');
    setMode('edit');
  };

  const handleCreateFileSubmit = async (
    rawPath: string,
    docKindOverride?: StudioProjectDocument['doc_kind']
  ) => {
    const clean = rawPath.trim();
    if (!clean) return;
    const inferredKind =
      docKindOverride || (clean.toLowerCase().endsWith('.av.json') ? 'script_av' : undefined);
    setBusy(true);
    const res = await adapter.docs.create({
      projectId: project.id,
      filePath: clean,
      docKind: inferredKind,
      initialContent:
        inferredKind === 'script_av'
          ? serializeAvScriptContent(createEmptyAvScript(clean))
          : undefined,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice(res.error || 'Falha ao criar arquivo.');
      return;
    }
    setNewFileName('');
    setNewFileOpen(false);
    if (res.document) selectDoc(res.document.id);
    await onRefresh();
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDoc || !newBranchName.trim()) return;
    setBusy(true);
    const res = await adapter.docs.createBranch({
      documentId: activeDoc.id,
      branchName: newBranchName.trim(),
      baseBranchId: activeBranch?.id,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice(res.error || 'Erro ao criar branch.');
      return;
    }
    setNewBranchName('');
    if (res.branch) setSelectedBranchId(res.branch.id);
    await onRefresh();
  };

  const handleManualSave = async () => {
    setBusy(true);
    setNotice(null);
    const ok = await persistCurrentContent({ silentRefresh: false });
    setBusy(false);
    if (ok && !isSimple) {
      setMode('read');
    }
  };

  const handleDeleteBranch = async (branch: StudioDocumentBranch) => {
    setBusy(true);
    const res = await adapter.docs.deleteBranch(branch.id);
    setBusy(false);
    if (!res.ok) {
      setNotice(res.error || 'Sem permissão para excluir branch.');
      return;
    }
    if (mainBranch) setSelectedBranchId(mainBranch.id);
    await onRefresh();
  };

  const handleSubmitLineComment = async () => {
    if (!activeDoc || !activeBranch || !inlineLine || !inlineCommentText.trim()) return;
    const origLine = activeBranch.current_content.split('\n')[inlineLine - 1] || '';
    setBusy(true);
    const res = await adapter.docs.comment({
      projectId: project.id,
      documentId: activeDoc.id,
      branchId: activeBranch.id,
      anchorType: activeBranch.is_main ? 'document_line' : 'branch_line',
      lineStart: inlineLine,
      lineEnd: inlineLine,
      quotedText: origLine,
      suggestedReplacement:
        inlineSuggestion.trim() && inlineSuggestion !== origLine ? inlineSuggestion : null,
      bodyMarkdown: inlineCommentText.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setNotice(res.error || 'Erro ao enviar comentário.');
      return;
    }
    setInlineLine(null);
    setInlineCommentText('');
    setInlineSuggestion('');
    await onRefresh();
  };

  // Unificação de `proposta.md` sem sobrescrita destrutiva (T9)
  const handleCheckProposalSync = async () => {
    setBusy(true);
    setNotice(null);
    const preview = await adapter.docs.syncProposal({
      projectId: project.id,
      mode: 'preview',
    });
    setBusy(false);

    if (!preview.ok || !preview.evaluation) {
      setNotice(preview.error || 'Não foi possível verificar a proposta.');
      return;
    }

    if (preview.evaluation.status === 'noop') {
      setProposalSyncReview(null);
      setNotice('A proposta já está sincronizada com o planejamento atual da Etapa 1.');
      return;
    }

    if (
      preview.evaluation.status === 'safe_direct_create' ||
      preview.evaluation.status === 'safe_direct_update'
    ) {
      setBusy(true);
      const applied = await adapter.docs.syncProposal({
        projectId: project.id,
        mode: 'apply_direct',
        expectedMainVersion: preview.existingMainVersion,
      });
      setBusy(false);
      if (!applied.ok) {
        setNotice(applied.error || 'Não foi possível sincronizar proposta.md.');
        return;
      }
      if (applied.proposalDocumentId) {
        selectDoc(applied.proposalDocumentId);
      }
      if (preview.generatedContent) {
        syncedContentRef.current = preview.generatedContent;
        setDraftText(preview.generatedContent);
        dirtyRef.current = false;
      }
      setProposalSyncReview(null);
      setNotice('proposta.md atualizada com sucesso a partir da Etapa 1.');
      await onRefresh();
      return;
    }

    // status === 'needs_protection' -> exige escolha segura com diff
    setProposalSyncMergedText(preview.generatedContent || '');
    setProposalSyncReview(preview);
  };

  const handleCreateProposalSyncBranch = async () => {
    setBusy(true);
    const res = await adapter.docs.syncProposal({
      projectId: project.id,
      mode: 'create_branch',
    });
    setBusy(false);
    if (!res.ok) {
      setNotice(res.error || 'Erro ao criar versão de atualização da proposta.');
      return;
    }
    setProposalSyncReview(null);
    if (res.proposalDocumentId) selectDoc(res.proposalDocumentId);
    if (res.branch) setSelectedBranchId(res.branch.id);
    setNotice(
      isSimple
        ? 'Nova versão da proposta criada para revisão sem apagar o texto anterior.'
        : `Branch ${res.branch?.branch_name || 'sync/proposta'} criada sem sobrescrever a main.`
    );
    await onRefresh();
  };

  const handleConfirmProposalOverwrite = async () => {
    if (!proposalSyncReview) return;
    setBusy(true);
    const res = await adapter.docs.syncProposal({
      projectId: project.id,
      mode: 'apply_direct',
      confirmedWithDiff: true,
      expectedMainVersion: proposalSyncReview.existingMainVersion,
      resolvedContent: proposalSyncMergedText,
    });
    setBusy(false);
    if (!res.ok) {
      setNotice(res.error || 'Não foi possível aplicar a atualização na proposta.');
      return;
    }
    setProposalSyncReview(null);
    if (res.proposalDocumentId) selectDoc(res.proposalDocumentId);
    syncedContentRef.current = proposalSyncMergedText;
    setDraftText(proposalSyncMergedText);
    dirtyRef.current = false;
    setNotice('proposta.md atualizada após revisão explícita das alterações.');
    await onRefresh();
  };

  const canDeleteBranch = (b: StudioDocumentBranch) =>
    !b.is_main &&
    (capabilities.canDeleteAnyBranch || (b.created_by === currentUserId && b.status === 'open'));

  const isActiveProposal =
    activeDoc?.doc_kind === 'proposta' || activeDoc?.file_path.toLowerCase() === 'proposta.md';
  const isActiveScript =
    activeDoc?.doc_kind === 'roteiro' || activeDoc?.file_path.toLowerCase() === 'roteiro.md';
  const isActiveCaption =
    activeDoc?.doc_kind === 'legenda' || activeDoc?.file_path.toLowerCase() === 'legenda.md';
  const isActiveAvScript = activeDoc?.doc_kind === 'script_av';
  const showLatexEditor = Boolean(
    isLatexFormat && activeDoc && activeBranch && isLatexFilePath(activeDoc.file_path)
  );

  const handleSyncActiveDocFromIdea = async () => {
    if (isActiveProposal) {
      await handleCheckProposalSync();
      return;
    }
    if (!activeDoc || !activeBranch) return;
    const methodologyDoc = parseProjectMethodology(project);
    if (!hasMeaningfulMethodology(methodologyDoc)) {
      setNotice('Preencha objetivos, resumo ou público na Etapa 1 antes de gerar este texto.');
      return;
    }

    const ctx = {
      title: project.title,
      projectType: project.project_type,
      hubChannel: project.hub_channel || null,
      methodologyVersion:
        typeof project.methodology_version === 'number' ? project.methodology_version : 1,
    };

    const generated = isActiveCaption
      ? generateCaptionMarkdownFromMethodology(ctx, methodologyDoc)
      : generateScriptMarkdownFromMethodology(ctx, methodologyDoc);

    const currentText =
      effectiveMode === 'edit' ? draftTextRef.current : activeBranch.current_content;

    if (normalizeProposalText(currentText) === normalizeProposalText(generated)) {
      setNotice(`${activeDoc.file_path} já está alinhado ao planejamento da Etapa 1.`);
      return;
    }

    const isUntouched = isActiveCaption
      ? isInitialCaptionScaffold(currentText)
      : isInitialScriptScaffold(currentText);

    if (isUntouched) {
      if (!isSimple && mode !== 'edit') setMode('edit');
      handleDraftChange(generated);
      setNotice(`${activeDoc.file_path} preenchido com base na Etapa 1.`);
      return;
    }

    setDocSyncPreview({
      fileLabel: activeDoc.file_path,
      currentText,
      generatedText: generated,
    });
  };

  const saveStatusHuman =
    autosaveStatus === 'saving'
      ? 'Salvando...'
      : autosaveStatus === 'local'
        ? 'Rascunho salvo neste dispositivo'
        : autosaveStatus === 'saved'
          ? 'Tudo salvo na nuvem'
          : autosaveStatus === 'conflict'
            ? 'Conflito de versão'
            : '';

  const proposalDiffOps = useMemo(() => {
    if (!proposalSyncReview) return [];
    return computeLineDiff(
      proposalSyncReview.existingMainContent || '',
      proposalSyncReview.generatedContent || ''
    );
  }, [proposalSyncReview]);

  const [simplePreviewOpen, setSimplePreviewOpen] = useState(false);

  const showResponsibleInbox =
    (capabilities.canApprovePostCommit && pendingSummary.pendingPostCommits.length > 0) ||
    (capabilities.canMergeBranches && pendingSummary.pendingReviewBranches.length > 0);

  return (
    <div className="backdrop-card p-3 sm:p-4 space-y-3 text-xs">
      {notice && (
        <div
          role="status"
          className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200 flex justify-between items-center gap-2"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="underline cursor-pointer shrink-0 font-semibold"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Pendências críticas para o responsável visíveis no Modo Simples e Complexo */}
      {showResponsibleInbox && (
        <section className="pb-3 border-b border-border-subtle space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="font-bold text-fg">
              {isSimple
                ? `Pendências para sua aprovação (${pendingSummary.totalPendingForResponsible})`
                : `Decisões Pendentes do Responsável (${pendingSummary.totalPendingForResponsible})`}
            </h4>
            <span className="text-[11px] text-fg-muted">
              {isSimple
                ? 'Revise e aprove os ajustes enviados pela equipe sem sair desta tela.'
                : 'Branches abertas e commits pós-aprovação (D3) aguardando revisão.'}
            </span>
          </div>

          {capabilities.canMergeBranches &&
            pendingSummary.pendingReviewBranches.map((item) => {
              const targetDocMain = branches.find(
                (b) => b.document_id === item.documentId && b.is_main
              );
              if (!targetDocMain) return null;
              return (
                <div
                  key={item.branch.id}
                  className="p-2.5 rounded-xl bg-app border border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-bold text-fg">
                      {isSimple
                        ? `Alteração enviada em ${item.filePath}`
                        : `${item.filePath} • ${item.branch.branch_name}`}
                    </span>
                    <span className="block text-[11px] text-fg-muted">
                      Por {item.branch.author_name || 'Membro'}
                      {!isSimple ? ` • v${item.branch.current_version}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCompareState({
                        filePath: item.filePath,
                        mainBranch: targetDocMain,
                        sourceBranch: item.branch,
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer shrink-0"
                  >
                    {isSimple ? 'Comparar e aprovar' : 'Revisar & Merge'}
                  </button>
                </div>
              );
            })}

          {capabilities.canApprovePostCommit &&
            pendingSummary.pendingPostCommits.map((item) => {
              const targetDocMain = branches.find(
                (b) => b.document_id === item.documentId && b.is_main
              );
              if (!targetDocMain) return null;
              return (
                <StudioPostApprovalCommitCard
                  key={item.commit.id}
                  commit={item.commit}
                  filePath={item.filePath}
                  currentMainContent={targetDocMain.current_content}
                  canReview={capabilities.canApprovePostCommit}
                  isSimple={isSimple}
                  onReview={async (id, decision) => {
                    const res = await adapter.docs.reviewPostApprovalCommit({ commitId: id, decision });
                    if (res.ok) await onRefresh();
                    return res;
                  }}
                  onOpenStaleMerge={(cm) =>
                    setCompareState({
                      filePath: item.filePath,
                      mainBranch: targetDocMain,
                      proposedContent: cm.content,
                      proposedLabel: isSimple
                        ? `Sugestão de ${cm.author_name || 'membro'}`
                        : `Commit Pós-Aprovação (${cm.author_name || 'Membro'})`,
                      staleCommit: cm,
                    })
                  }
                />
              );
            })}
        </section>
      )}

      {/* Banner de recovery local pós-reload/crash (V3-Q14) */}
      {recoveryPrompt && activeBranch && (
        <div className="p-2.5 rounded-xl backdrop-card-inner border border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span className="text-fg">
            Encontramos um rascunho não salvo neste dispositivo para{' '}
            <strong className="font-mono">{activeDoc?.file_path}</strong>.
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setDraftText(recoveryPrompt.payload.content);
                dirtyRef.current = recoveryPrompt.payload.content !== syncedContentRef.current;
                setAutosaveStatus('local');
                setRecoveryPrompt(null);
              }}
              className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer"
            >
              Restaurar rascunho
            </button>
            <button
              type="button"
              onClick={() => {
                if (currentUserId) {
                  void deleteStudioRecoverySnapshot({
                    userId: currentUserId,
                    projectId: project.id,
                    kind: 'document',
                  }).catch(() => {});
                }
                setRecoveryPrompt(null);
              }}
              className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-muted hover:text-fg cursor-pointer"
            >
              Descartar
            </button>
          </div>
        </div>
      )}

      {/* Barra de Arquivos + Ações Principais */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border-subtle pb-2.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          {documents.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => {
                selectDoc(d.id);
                setSelectedBranchId('');
                setMode('read');
                setDocSyncPreview(null);
                setProposalSyncReview(null);
              }}
              className={`font-mono px-2.5 py-1 rounded-lg border cursor-pointer ${
                activeDoc?.id === d.id
                  ? 'border-accent-primary backdrop-card-inner text-fg font-bold'
                  : 'border-border-subtle text-fg-muted hover:text-fg'
              }`}
            >
              {d.file_path}
            </button>
          ))}
        </div>

        {/* No Modo Simples: no máximo 3 ações principais */}
        {isSimple ? (
          <div className="flex items-center gap-1.5 flex-wrap">
            {!showLatexEditor && activeBranch && (
              <button
                type="button"
                disabled={busy || activeBranch.status !== 'open'}
                onClick={() => void handleManualSave()}
                className="px-3 py-1 rounded-lg bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-45"
              >
                {isProjectApproved ? 'Enviar sugestão de ajuste' : 'Salvar alterações'}
              </button>
            )}
            {isActiveProposal || isActiveScript || isActiveCaption ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSyncActiveDocFromIdea()}
                className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg hover:bg-surface font-semibold cursor-pointer disabled:opacity-45"
              >
                Atualizar com planejamento
              </button>
            ) : (
              activeBranch && (
                <button
                  type="button"
                  onClick={() => setHistoryOpen(true)}
                  className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-muted hover:text-fg cursor-pointer"
                >
                  Versões anteriores
                </button>
              )
            )}
            {!isProjectApproved && !showLatexEditor && (
              <button
                type="button"
                onClick={() => setNewFileOpen((prev) => !prev)}
                className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-muted hover:text-fg cursor-pointer"
              >
                {newFileOpen ? 'Cancelar' : 'Novo texto'}
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 flex-wrap">
            {(isActiveProposal || isActiveScript || isActiveCaption) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSyncActiveDocFromIdea()}
                className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg hover:bg-surface font-semibold cursor-pointer disabled:opacity-45"
              >
                Sincronizar {activeDoc?.file_path || 'proposta.md'} (Etapa 1)
              </button>
            )}
            {!isProjectApproved && !showLatexEditor && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCreateFileSubmit(newFileName);
                }}
                className="flex items-center gap-1"
              >
                <input
                  type="text"
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  placeholder={isLatexFormat ? 'novo.tex' : 'novo.md'}
                  className="px-2 py-1 rounded-lg bg-app border border-border-subtle text-fg w-24"
                />
                <button
                  type="submit"
                  disabled={busy || !newFileName.trim()}
                  className="px-2.5 py-1 rounded-lg border border-border-subtle font-bold cursor-pointer disabled:opacity-40"
                >
                  + Arquivo
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void handleCreateFileSubmit(
                      newFileName.trim() || `roteiro-av-${documents.length + 1}.av.json`,
                      'script_av'
                    )
                  }
                  className="px-2.5 py-1 rounded-lg border border-border-subtle font-bold cursor-pointer disabled:opacity-40 hover:bg-surface"
                  title="Criar roteiro A/V tabular"
                >
                  + Roteiro A/V
                </button>
              </form>
            )}
          </div>
        )}
      </div>

      {/* Formulário inline de novo texto no Modo Simples */}
      {isSimple && newFileOpen && !isProjectApproved && !showLatexEditor && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleCreateFileSubmit(newFileName);
          }}
          className="flex items-center gap-2 pb-2 border-b border-border-subtle"
        >
          <input
            type="text"
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            placeholder={isLatexFormat ? 'Ex.: anexo.tex' : 'Ex.: notas-extras.md'}
            className="flex-1 px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
          />
          <button
            type="submit"
            disabled={busy || !newFileName.trim()}
            className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-45"
          >
            Criar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void handleCreateFileSubmit(
                newFileName.trim() || `roteiro-av-${documents.length + 1}.av.json`,
                'script_av'
              )
            }
            className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg font-bold cursor-pointer disabled:opacity-45"
          >
            + Roteiro A/V
          </button>
        </form>
      )}

      {/* Painel inline não destrutivo para sincronizar roteiro.md / legenda.md com Etapa 1 */}
      {docSyncPreview && (
        <section className="p-3 rounded-xl backdrop-card-inner border border-amber-500/40 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="font-bold text-fg">
                Atualizar {docSyncPreview.fileLabel} com Ideia e Planejamento (Etapa 1)
              </h4>
              <p className="text-[11px] text-fg-muted">
                O texto atual possui edições manuais. Escolha substituir pelo rascunho atualizado da Etapa 1 ou acrescentá-lo ao final sem apagar o que já foi escrito.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDocSyncPreview(null)}
              className="text-fg-muted hover:text-fg underline cursor-pointer shrink-0"
            >
              Cancelar
            </button>
          </div>
          <pre className="rounded-lg border border-border-subtle bg-app p-2 font-mono text-[11px] text-fg-secondary max-h-40 overflow-y-auto whitespace-pre-wrap">
            {docSyncPreview.generatedText}
          </pre>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                if (!isSimple && mode !== 'edit') setMode('edit');
                handleDraftChange(`${docSyncPreview.currentText.trim()}\n\n---\n\n${docSyncPreview.generatedText}`);
                setDocSyncPreview(null);
                setNotice(`Base da Etapa 1 acrescentada ao final de ${docSyncPreview.fileLabel}.`);
              }}
              className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer"
            >
              Acrescentar ao final
            </button>
            <button
              type="button"
              onClick={() => {
                if (!isSimple && mode !== 'edit') setMode('edit');
                handleDraftChange(docSyncPreview.generatedText);
                setDocSyncPreview(null);
                setNotice(`${docSyncPreview.fileLabel} atualizado a partir da Etapa 1.`);
              }}
              className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg hover:bg-app font-semibold cursor-pointer"
            >
              Substituir texto
            </button>
          </div>
        </section>
      )}

      {/* Painel inline anti-sobrescrita T9 para sincronização de proposta.md */}
      {proposalSyncReview && proposalSyncReview.evaluation && (
        <section className="p-3 rounded-xl backdrop-card-inner border border-amber-500/40 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="font-bold text-fg">
                {isSimple
                  ? 'Revisar atualização de proposta.md antes de salvar'
                  : 'Proteção Anti-Sobrescrita — proposta.md possui edições ou comentários'}
              </h4>
              <p className="text-[11px] text-fg-muted">
                Para nunca perder alterações da equipe, escolha criar uma versão separada de
                atualização ou revise o comparativo abaixo antes de substituir.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setProposalSyncReview(null)}
              className="text-fg-muted hover:text-fg underline cursor-pointer shrink-0"
            >
              Cancelar
            </button>
          </div>

          <div className="rounded-lg border border-border-subtle bg-app p-2 font-mono max-h-44 overflow-y-auto space-y-0.5">
            {proposalDiffOps
              .filter((op) => op.type !== 'eq')
              .slice(0, 40)
              .map((op, idx) => (
                <div
                  key={idx}
                  className={
                    op.type === 'del'
                      ? 'text-rose-800 dark:text-rose-200'
                      : 'text-emerald-800 dark:text-emerald-200'
                  }
                >
                  {op.type === 'del' ? '-' : '+'} {op.text}
                </div>
              ))}
          </div>

          {proposalSyncReview.evaluation.canConfirmDirectOverwrite && (
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-fg-secondary block">
                Texto final caso opte por atualizar diretamente (editável):
              </label>
              <textarea
                rows={5}
                value={proposalSyncMergedText}
                onChange={(e) => setProposalSyncMergedText(e.target.value)}
                className="w-full p-2.5 rounded-lg bg-app border border-border-subtle font-mono text-fg"
              />
            </div>
          )}

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreateProposalSyncBranch()}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-45"
            >
              {isSimple
                ? 'Salvar como nova versão para revisão'
                : `Criar branch ${proposalSyncReview.evaluation.suggestedBranchName}`}
            </button>
            {proposalSyncReview.evaluation.canConfirmDirectOverwrite && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmProposalOverwrite()}
                className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg hover:bg-app font-semibold cursor-pointer disabled:opacity-45"
              >
                Substituir versão oficial após revisar
              </button>
            )}
          </div>
        </section>
      )}

      {/* Barra de Branches (visível apenas no Modo Complexo) */}
      {!isSimple && activeBranch && (
        <div className="p-2.5 rounded-xl bg-app border border-border-subtle space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-fg-muted font-semibold">Branches:</span>
              {docBranches.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    setSelectedBranchId(b.id);
                    setMode('read');
                  }}
                  className={`font-mono px-2.5 py-1 rounded-lg border cursor-pointer ${
                    activeBranch.id === b.id
                      ? 'border-accent-primary backdrop-card-inner text-fg font-bold'
                      : 'border-border-subtle text-fg-muted'
                  }`}
                >
                  {b.is_main ? 'main' : b.branch_name} (v{b.current_version})
                  {b.status === 'merged' ? ' [Merged]' : ''}
                </button>
              ))}
            </div>
            <form onSubmit={handleCreateBranch} className="flex items-center gap-1">
              <input
                type="text"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                placeholder="nova-branch"
                className="px-2 py-1 rounded-lg backdrop-card-inner border border-border-subtle text-fg w-28"
              />
              <button
                type="submit"
                disabled={busy || !newBranchName.trim()}
                className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-40"
              >
                + Branch
              </button>
            </form>
          </div>

          <div className="flex items-center justify-between flex-wrap gap-2 pt-1 border-t border-border-subtle">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setMode('read')}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                  mode === 'read'
                    ? 'border-accent-primary backdrop-card-inner font-bold text-fg'
                    : 'border-border-subtle text-fg-muted'
                }`}
              >
                Leitura &amp; Comentários
              </button>
              <button
                type="button"
                disabled={activeBranch.status !== 'open'}
                onClick={startEditingBranch}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer disabled:opacity-40 ${
                  mode === 'edit'
                    ? 'border-accent-primary backdrop-card-inner font-bold text-fg'
                    : 'border-border-subtle text-fg-muted'
                }`}
              >
                Editar
              </button>
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-muted hover:text-fg cursor-pointer"
              >
                Histórico
              </button>
              {activeDoc && activeDoc.doc_kind !== 'script_av' && (
                <button
                  type="button"
                  onClick={() => {
                    const contentToExport =
                      effectiveMode === 'edit' ? draftText : activeBranch.current_content;
                    void import('../lib/script-pdf-exporter').then(({ exportTextScriptPdf }) =>
                      exportTextScriptPdf({
                        title: activeDoc.file_path || project.title,
                        docKind: activeDoc.doc_kind,
                        content: contentToExport,
                        projectTitle: project.title,
                        updatedAt: activeBranch.updated_at,
                      })
                    ).then((blob) => {
                      if (typeof URL === 'undefined' || typeof document === 'undefined') return;
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `${(activeDoc.file_path || 'roteiro').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`;
                      document.body.appendChild(a);
                      a.click();
                      document.body.removeChild(a);
                      URL.revokeObjectURL(url);
                    });
                  }}
                  className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg cursor-pointer"
                >
                  Exportar PDF
                </button>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {!activeBranch.is_main && activeBranch.status === 'open' && mainBranch && (
                <button
                  type="button"
                  onClick={() =>
                    setCompareState({
                      filePath: activeDoc?.file_path || 'documento',
                      mainBranch,
                      sourceBranch: activeBranch,
                    })
                  }
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                >
                  Diff &amp; Merge
                </button>
              )}
              {canDeleteBranch(activeBranch) && (
                <button
                  type="button"
                  onClick={() => void handleDeleteBranch(activeBranch)}
                  className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-700 dark:text-rose-300 font-bold cursor-pointer"
                >
                  Excluir Branch
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Área Principal: Overleaf LaTeX (apenas project_type === 'latex') OU Markdown padrão */}
      {showLatexEditor && activeDoc && activeBranch ? (
        <StudioEngineErrorBoundary
          engineKind="latex"
          projectId={project.id}
          userId={currentUserId}
          isSimple={isSimple}
          onRecoverSnapshot={(snap) => {
            const p = snap?.payload as Partial<DocumentRecoveryPayload> | undefined;
            if (p && typeof p.content === 'string') {
              handleDraftChange(p.content);
              setNotice('Documento recuperado do backup local cifrado.');
            }
          }}
          onResetEngine={() => void onRefresh()}
        >
          <StudioLatexDocumentEditor
            projectTitle={project.title}
            documents={documents}
            activeDoc={activeDoc}
            activeBranch={activeBranch}
            allBranches={branches}
            draftText={effectiveMode === 'edit' ? draftText : activeBranch.current_content}
            onDraftChange={(next) => {
              if (!isSimple && mode !== 'edit') setMode('edit');
              handleDraftChange(next);
            }}
            onSelectDoc={(docId) => {
              selectDoc(docId);
              setSelectedBranchId('');
            }}
            onCreateLatexFile={isProjectApproved ? undefined : handleCreateFileSubmit}
            onSaveDocument={handleManualSave}
            saveStatusLabel={saveStatusHuman}
            isReadOnly={activeBranch.status !== 'open'}
            isApproved={isProjectApproved}
            isSimple={isSimple}
            busy={busy}
          />
        </StudioEngineErrorBoundary>
      ) : activeBranch && effectiveMode === 'edit' ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-muted">
            <span className="font-bold text-fg-secondary">
              {isSimple ? 'Texto principal do material' : 'Editor de Documento (Word / Markdown GFM)'}
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono">
                {saveStatusHuman ? `${saveStatusHuman} • ` : ''}
                {wordsCount} pal • ~{speechSeconds}s fala
              </span>
              {isSimple && (
                <button
                  type="button"
                  onClick={() => setSimplePreviewOpen((v) => !v)}
                  className="px-2 py-0.5 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg font-semibold cursor-pointer"
                >
                  {simplePreviewOpen ? 'Voltar a editar' : 'Visualizar texto'}
                </button>
              )}
            </div>
          </div>

          {isSimple && simplePreviewOpen ? (
            <div className="p-3.5 rounded-xl bg-app border border-border-subtle min-h-[280px]">
              {isActiveAvScript ? (
                <Suspense
                  fallback={
                    <div className="min-h-[200px] flex items-center justify-center text-xs font-mono text-fg-muted animate-pulse">
                      Carregando roteiro A/V...
                    </div>
                  }
                >
                  <StudioAvScriptEditor
                    value={draftText}
                    onChange={() => {}}
                    readOnly={true}
                    title={activeDoc?.file_path}
                  />
                </Suspense>
              ) : (
                <StudioSafeMarkdownView markdown={draftText} enableLatex={false} />
              )}
            </div>
          ) : isActiveAvScript ? (
            <Suspense
              fallback={
                <div className="min-h-[260px] flex items-center justify-center text-xs font-mono text-fg-muted animate-pulse">
                  Carregando editor de roteiro A/V...
                </div>
              }
            >
              <StudioAvScriptEditor
                value={draftText}
                onChange={handleDraftChange}
                readOnly={activeBranch.status !== 'open'}
                title={activeDoc?.file_path}
              />
            </Suspense>
          ) : (
            <StudioEngineErrorBoundary
              engineKind="word"
              projectId={project.id}
              userId={currentUserId}
              isSimple={isSimple}
              onRecoverSnapshot={(snap) => {
                const p = snap?.payload as Partial<DocumentRecoveryPayload> | undefined;
                if (p && typeof p.content === 'string') {
                  handleDraftChange(p.content);
                  setNotice('Documento recuperado do backup local cifrado.');
                }
              }}
              onResetEngine={() => void onRefresh()}
            >
              <StudioWordDocEditor
                value={draftText}
                onChange={handleDraftChange}
                readOnly={activeBranch.status !== 'open'}
                isApproved={isProjectApproved}
                projectId={project.id}
                placeholder="Escreva aqui o texto, fala ou roteiro do seu material..."
              />
            </StudioEngineErrorBoundary>
          )}

          {!isSimple && (
            <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 min-w-0">
              <input
                type="text"
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                placeholder="Mensagem do commit (ex.: Ajustar gancho inicial)..."
                className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-app border border-border-subtle text-fg"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleManualSave()}
                className="px-4 py-2 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-50 shrink-0 max-w-full whitespace-nowrap"
              >
                {isProjectApproved && activeBranch.is_main
                  ? 'Enviar Commit Pós-Aprovação'
                  : `Salvar Commit v${activeBranch.current_version + 1}`}
              </button>
            </div>
          )}
        </div>
      ) : activeBranch && isActiveAvScript ? (
        <Suspense
          fallback={
            <div className="min-h-[260px] flex items-center justify-center text-xs font-mono text-fg-muted animate-pulse">
              Carregando roteiro A/V...
            </div>
          }
        >
          <StudioAvScriptEditor
            value={activeBranch.current_content}
            onChange={() => {}}
            readOnly={true}
            title={activeDoc?.file_path}
          />
        </Suspense>
      ) : activeBranch ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-xl border border-border-subtle bg-app p-2.5 font-mono space-y-1 max-h-96 overflow-y-auto">
            <div className="flex justify-between text-[10px] text-fg-muted border-b border-border-subtle pb-1">
              <span>{activeBranch.branch_name}</span>
              <span>
                {wordsCount} palavras • ~{speechSeconds}s fala
              </span>
            </div>
            {activeBranch.current_content.split('\n').map((line, i) => (
              <div
                key={i}
                className="group flex items-center justify-between gap-2 hover:bg-surface px-1.5 py-0.5 rounded"
              >
                <span className="whitespace-pre-wrap">
                  <span className="text-fg-muted mr-2 select-none">{i + 1}</span>
                  {line}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setInlineLine(i + 1);
                    setInlineSuggestion(line);
                  }}
                  className="opacity-0 group-hover:opacity-100 px-1.5 py-0.5 rounded bg-accent-primary text-on-accent-primary text-[10px] cursor-pointer shrink-0"
                >
                  + Comentar
                </button>
              </div>
            ))}

            {inlineLine !== null && (
              <div className="p-2.5 mt-2 rounded-xl backdrop-card-inner border border-accent-primary space-y-2">
                <div className="font-bold">Comentar / Sugerir na Linha {inlineLine}</div>
                <input
                  type="text"
                  value={inlineCommentText}
                  onChange={(e) => setInlineCommentText(e.target.value)}
                  placeholder="Seu comentário..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
                />
                <input
                  type="text"
                  value={inlineSuggestion}
                  onChange={(e) => setInlineSuggestion(e.target.value)}
                  placeholder="Sugestão de substituição (opcional)..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setInlineLine(null)}
                    className="px-2.5 py-1 rounded border border-border-subtle cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={busy || !inlineCommentText.trim()}
                    onClick={() => void handleSubmitLineComment()}
                    className="px-3 py-1 rounded bg-accent-primary text-on-accent-primary font-bold cursor-pointer"
                  >
                    Publicar
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border-subtle bg-app p-3 max-h-96 overflow-y-auto">
            <div className="text-[10px] font-bold uppercase text-fg-muted border-b border-border-subtle pb-1 mb-2">
              Preview Renderizado
            </div>
            <StudioSafeMarkdownView markdown={activeBranch.current_content} enableLatex={false} />
          </div>
        </div>
      ) : null}

      {/* Comentários e Sugestões do Arquivo */}
      {docComments.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-border-subtle">
          <h4 className="font-bold text-fg-secondary uppercase tracking-wider">
            Comentários do Arquivo ({docComments.filter((c) => c.status === 'open').length} abertos)
          </h4>
          {docComments.map((cm) => (
            <div
              key={cm.id}
              className={`p-2.5 rounded-xl bg-app border border-border-subtle space-y-1 ${
                cm.status === 'resolved' ? 'opacity-55' : ''
              }`}
            >
              <div className="flex justify-between">
                <span className="font-bold">
                  {cm.author_name} • L{cm.line_start || '?'}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await adapter.docs.resolveComment(cm.id, cm.status === 'open');
                    await onRefresh();
                  }}
                  className="underline text-fg-muted cursor-pointer"
                >
                  {cm.status === 'open' ? 'Resolver' : 'Reabrir'}
                </button>
              </div>
              <p className={cm.status === 'resolved' ? 'line-through' : ''}>{cm.body_markdown}</p>
              {cm.suggested_replacement && cm.status === 'open' && (
                <div className="flex items-center justify-between gap-2 p-2 rounded-lg backdrop-card-inner border border-border-subtle font-mono">
                  <span className="truncate text-emerald-800 dark:text-emerald-200">
                    + {cm.suggested_replacement}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await adapter.docs.applyInlineSuggestion(cm.id);
                      if (!res.ok) setNotice(res.error || 'Falha ao aplicar.');
                      await onRefresh();
                    }}
                    className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold shrink-0 cursor-pointer"
                  >
                    Aplicar Sugestão
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {compareState && (
        <StudioBranchCompareModal
          isOpen={Boolean(compareState)}
          filePath={compareState.filePath}
          mainBranch={compareState.mainBranch}
          sourceBranch={compareState.staleCommit ? null : compareState.sourceBranch}
          proposedContent={compareState.proposedContent}
          proposedLabel={compareState.proposedLabel}
          isSimple={isSimple}
          canMerge={
            compareState.staleCommit
              ? capabilities.canApprovePostCommit
              : capabilities.canMergeBranches
          }
          onClose={() => setCompareState(null)}
          onConfirmMerge={async (resolvedContent, msg) => {
            if (compareState.staleCommit) {
              const res = await adapter.docs.reviewPostApprovalCommit({
                commitId: compareState.staleCommit.id,
                decision: 'approved',
                resolvedContent,
                notes: msg,
              });
              if (res.ok) await onRefresh();
              return res;
            }
            if (!compareState.sourceBranch) return { ok: false, error: 'Versão inválida.' };
            const res = await adapter.docs.merge({
              sourceBranchId: compareState.sourceBranch.id,
              resolvedContent,
              commitMessage: msg,
            });
            if (res.ok) await onRefresh();
            return res;
          }}
        />
      )}

      <StudioRevisionHistoryDrawer
        isOpen={historyOpen}
        branch={activeBranch}
        commits={commits}
        isSimple={isSimple}
        onClose={() => setHistoryOpen(false)}
        onRestoreContent={async (content, msg) => {
          if (!activeBranch) return;
          await adapter.docs.commit({
            branchId: activeBranch.id,
            expectedVersion: knownVersionRef.current,
            newContent: content,
            commitMessage: msg,
          });
          setHistoryOpen(false);
          await onRefresh();
        }}
      />
    </div>
  );
}
