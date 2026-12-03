// Este programa é um software livre (Licença AGPLv3)
'use server';

import { revalidatePath } from 'next/cache';
import { diffLines } from 'diff';
import { createClient } from '@/utils/supabase/server';
import { computeCapabilitiesForProject } from './studio-projects-actions';
import { applyLineSuggestion } from '@/lib/studio/text-diff';
import {
  generatePublicProposalMarkdown,
  parseProjectMethodology,
  type StudioMethodologyDimensionDefinition,
} from '@/lib/studio/methodology-schema';
import {
  buildSimpleAutoBranchName,
  evaluateProposalSync,
  type ProposalSyncEvaluation,
} from '@/lib/studio/proposta-sync';
import { buildDefaultLatexTemplate } from '@/lib/studio/latex-document';
import { syncStudioBranchVaultMirror } from '@/lib/studio/studio-vault-mirror';
import type {
  StudioDocumentBranch,
  StudioDocumentCommit,
  StudioDocumentKind,
  StudioMethodologyDimensionRow,
  StudioProject,
  StudioProjectComment,
  StudioProjectDocument,
} from '@/types/studio-projects';

export async function createProjectDocumentAction(input: {
  projectId: string;
  filePath: string;
  docKind?: StudioDocumentKind;
  initialContent?: string;
}): Promise<{ ok: boolean; status?: number; error?: string; document?: StudioProjectDocument }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('phase, project_type, title')
      .eq('id', input.projectId)
      .maybeSingle();

    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };
    if (proj.phase === 'aprovado') {
      return { ok: false, status: 423, error: '423 Locked: reabra o projeto para criar novos arquivos.' };
    }

    let cleanPath = input.filePath.trim().replace(/[^a-zA-Z0-9._/-]/g, '-');
    if (!cleanPath) return { ok: false, status: 400, error: 'Nome de arquivo inválido.' };

    const isLatex = proj.project_type === 'latex';
    if (isLatex) {
      const lower = cleanPath.toLowerCase();
      if (
        !lower.endsWith('.tex') &&
        !lower.endsWith('.bib') &&
        !lower.endsWith('.cls') &&
        !lower.endsWith('.sty') &&
        !lower.endsWith('.md')
      ) {
        cleanPath += '.tex';
      }
    } else if (!cleanPath.endsWith('.md')) {
      cleanPath += '.md';
    }

    let defaultContent = `# ${cleanPath}\n\n`;
    if (isLatex) {
      const lower = cleanPath.toLowerCase();
      if (lower === 'main.tex') {
        defaultContent = buildDefaultLatexTemplate(proj.title || 'Material Científico');
      } else if (lower.endsWith('.bib')) {
        defaultContent =
          '% Referências bibliográficas (BibTeX)\n@article{exemplo2025,\n  author = {Autor Exemplo},\n  title = {Título da referência},\n  year = {2025}\n}\n';
      } else if (lower.endsWith('.tex')) {
        defaultContent = `% ${cleanPath}\n\\section{Nova seção}\nEscreva o conteúdo desta seção aqui.\n`;
      }
    }

    const content = input.initialContent ?? defaultContent;
    const { data: docRow, error: docErr } = await supabase
      .from('studio_project_documents')
      .insert({
        project_id: input.projectId,
        file_path: cleanPath,
        doc_kind: input.docKind || 'notas',
        created_by: user.id,
      })
      .select('*')
      .single();

    if (docErr || !docRow) {
      return { ok: false, status: 400, error: docErr?.message || 'Erro ao criar arquivo.' };
    }

    const { data: brRow } = await supabase
      .from('studio_document_branches')
      .insert({
        document_id: docRow.id,
        project_id: input.projectId,
        branch_name: 'main',
        is_main: true,
        current_content: content,
        current_version: 1,
        status: 'open',
        created_by: user.id,
      })
      .select('id')
      .single();

    if (brRow?.id) {
      const { data: cRow } = await supabase
        .from('studio_document_commits')
        .insert({
          document_id: docRow.id,
          branch_id: brRow.id,
          version_number: 1,
          content,
          commit_message: 'Criação do arquivo',
          author_id: user.id,
          approval_status: 'auto_accepted',
        })
        .select('id')
        .single();

      if (cRow?.id) {
        await supabase
          .from('studio_document_branches')
          .update({ base_commit_id: cRow.id, head_commit_id: cRow.id })
          .eq('id', brRow.id);
      }
    }

    revalidatePath('/labdiv');
    return { ok: true, document: docRow as StudioProjectDocument };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao criar arquivo.' };
  }
}

export async function deleteProjectDocumentAction(
  documentId: string
): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: doc } = await supabase
      .from('studio_project_documents')
      .select('id, project_id, studio_projects!inner(phase)')
      .eq('id', documentId)
      .maybeSingle();

    if (!doc) return { ok: false, status: 404, error: 'Arquivo não encontrado.' };
    const phase = (doc as any).studio_projects?.phase;
    if (phase === 'aprovado') {
      return { ok: false, status: 423, error: '423 Locked: reabra o projeto para excluir arquivos.' };
    }

    const { error } = await supabase.from('studio_project_documents').delete().eq('id', documentId);
    if (error) return { ok: false, error: error.message };
    revalidatePath('/labdiv');
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao excluir arquivo.' };
  }
}

export async function createDocumentBranchAction(input: {
  documentId: string;
  branchName: string;
  baseBranchId?: string;
}): Promise<{ ok: boolean; error?: string; branch?: StudioDocumentBranch }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const { data: doc } = await supabase
      .from('studio_project_documents')
      .select('id, project_id')
      .eq('id', input.documentId)
      .maybeSingle();
    if (!doc) return { ok: false, error: 'Documento não encontrado.' };

    let baseBranchQuery = supabase
      .from('studio_document_branches')
      .select('*')
      .eq('document_id', input.documentId)
      .is('deleted_at', null);

    if (input.baseBranchId) {
      baseBranchQuery = baseBranchQuery.eq('id', input.baseBranchId);
    } else {
      baseBranchQuery = baseBranchQuery.eq('is_main', true);
    }

    const { data: baseBranch } = await baseBranchQuery.maybeSingle();
    if (!baseBranch) return { ok: false, error: 'Branch base não encontrada.' };

    const rawName = input.branchName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9/_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!rawName || rawName === 'main') {
      return { ok: false, error: 'Nome de branch inválido.' };
    }
    const finalName =
      rawName.startsWith('alt/') || rawName.startsWith('sync/') || rawName.startsWith('auto/')
        ? rawName
        : `alt/${rawName}`;

    // Ordem não-circular: INSERT branch (head=NULL) -> INSERT commit -> UPDATE head
    const { data: newBranch, error: brErr } = await supabase
      .from('studio_document_branches')
      .insert({
        document_id: doc.id,
        project_id: doc.project_id,
        branch_name: finalName,
        is_main: false,
        base_commit_id: baseBranch.head_commit_id || null,
        current_content: baseBranch.current_content,
        current_version: 1,
        status: 'open',
        created_by: user.id,
      })
      .select('*')
      .single();

    if (brErr || !newBranch) {
      return { ok: false, error: brErr?.message || 'Não foi possível criar a branch.' };
    }

    const { data: firstCommit } = await supabase
      .from('studio_document_commits')
      .insert({
        document_id: doc.id,
        branch_id: newBranch.id,
        parent_commit_id: baseBranch.head_commit_id || null,
        version_number: 1,
        content: baseBranch.current_content,
        commit_message: `Branch ${finalName} criada a partir de ${baseBranch.branch_name}`,
        author_id: user.id,
        approval_status: 'auto_accepted',
      })
      .select('id')
      .single();

    if (firstCommit?.id) {
      await supabase
        .from('studio_document_branches')
        .update({ head_commit_id: firstCommit.id })
        .eq('id', newBranch.id);
    }

    await syncStudioBranchVaultMirror(supabase, user.id, doc.project_id, finalName, 'upsert').catch(() => null);

    revalidatePath('/labdiv');
    return { ok: true, branch: newBranch as StudioDocumentBranch };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao criar branch.' };
  }
}

export async function commitToBranchAction(input: {
  branchId: string;
  expectedVersion: number;
  newContent: string;
  commitMessage: string;
}): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  pendingPostApproval?: boolean;
  commit?: StudioDocumentCommit;
}> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data: br } = await supabase
      .from('studio_document_branches')
      .select('*')
      .eq('id', input.branchId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!br) return { ok: false, status: 404, error: 'Branch não encontrada.' };
    if (br.status !== 'open') {
      return {
        ok: false,
        status: 423,
        error: `Branch "${br.branch_name}" (${br.status}) está bloqueada como somente leitura.`,
      };
    }

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('*')
      .eq('id', br.project_id)
      .maybeSingle();
    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };

    const caps = await computeCapabilitiesForProject(
      supabase,
      proj.organization_id,
      user.id,
      proj as StudioProject
    );

    // Garantia 2: Apenas project.phase === 'aprovado' && branch.is_main === true desvia para pending_review
    if (proj.phase === 'aprovado' && br.is_main) {
      const { data: maxVerRow } = await supabase
        .from('studio_document_commits')
        .select('version_number')
        .eq('branch_id', br.id)
        .order('version_number', { ascending: false })
        .limit(1)
        .maybeSingle();

      const nextCommitVersion = (maxVerRow?.version_number || br.current_version || 1) + 1;
      const { data: pendingCommit, error: cErr } = await supabase
        .from('studio_document_commits')
        .insert({
          document_id: br.document_id,
          branch_id: br.id,
          parent_commit_id: br.head_commit_id || null,
          version_number: nextCommitVersion,
          content: input.newContent,
          commit_message: input.commitMessage.trim() || 'Proposta de edição pós-aprovação',
          author_id: user.id,
          approval_status: 'pending_review',
        })
        .select('*')
        .single();

      if (cErr || !pendingCommit) {
        return { ok: false, status: 500, error: cErr?.message || 'Erro ao registrar commit pendente.' };
      }

      // Cria comentário público raiz na timeline (D3) sem sobrescrever a main homologada
      await supabase.from('studio_project_comments').insert({
        project_id: proj.id,
        document_id: br.document_id,
        branch_id: br.id,
        commit_id: pendingCommit.id,
        anchor_type: 'commit_review',
        body_markdown: `**Commit Pós-Aprovação:** ${pendingCommit.commit_message}`,
        status: 'open',
        author_id: user.id,
      });

      revalidatePath('/labdiv');
      return {
        ok: true,
        pendingPostApproval: true,
        commit: pendingCommit as StudioDocumentCommit,
      };
    }

    // Proteção da main na fase de Elaboração/Criação/Revisão
    if (proj.phase !== 'aprovado' && br.is_main && !caps.canDirectEditMain) {
      return {
        ok: false,
        status: 403,
        error: 'A branch main é protegida. Crie ou edite uma branch alternativa.',
      };
    }

    if (br.current_version !== input.expectedVersion) {
      return {
        ok: false,
        status: 409,
        error: `Conflito de edição: a branch já está na v${br.current_version}. Recarregue ou abra outra branch.`,
      };
    }

    const nextVersion = br.current_version + 1;
    const { data: newCommit, error: commitErr } = await supabase
      .from('studio_document_commits')
      .insert({
        document_id: br.document_id,
        branch_id: br.id,
        parent_commit_id: br.head_commit_id || null,
        version_number: nextVersion,
        content: input.newContent,
        commit_message: input.commitMessage.trim() || `Atualização v${nextVersion}`,
        author_id: user.id,
        approval_status: 'auto_accepted',
      })
      .select('*')
      .single();

    if (commitErr || !newCommit) {
      return { ok: false, status: 500, error: commitErr?.message || 'Erro ao gravar commit.' };
    }

    const { data: updatedBranch, error: upErr } = await supabase
      .from('studio_document_branches')
      .update({
        current_content: input.newContent,
        current_version: nextVersion,
        head_commit_id: newCommit.id,
        updated_at: new Date().toISOString(),
      })
      .eq('id', br.id)
      .eq('current_version', input.expectedVersion)
      .select('id')
      .maybeSingle();

    if (upErr || !updatedBranch) {
      return {
        ok: false,
        status: 409,
        error: upErr?.message || 'Conflito concorrente ao atualizar a branch.',
      };
    }

    revalidatePath('/labdiv');
    return { ok: true, commit: newCommit as StudioDocumentCommit };
  } catch (err: unknown) {
    return { ok: false, status: 500, error: err instanceof Error ? err.message : 'Erro ao commitar.' };
  }
}

export async function mergeBranchIntoMainAction(input: {
  sourceBranchId: string;
  resolvedContent?: string;
  commitMessage?: string;
  forceStale?: boolean;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data: sourceBr } = await supabase
      .from('studio_document_branches')
      .select('*')
      .eq('id', input.sourceBranchId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!sourceBr) return { ok: false, status: 404, error: 'Branch de origem não encontrada.' };
    if (sourceBr.is_main) return { ok: false, status: 400, error: 'A branch já é a main.' };
    if (sourceBr.status !== 'open') {
      return { ok: false, status: 423, error: 'Esta branch não está aberta para merge.' };
    }

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('*')
      .eq('id', sourceBr.project_id)
      .maybeSingle();
    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };

    const caps = await computeCapabilitiesForProject(
      supabase,
      proj.organization_id,
      user.id,
      proj as StudioProject
    );

    if (!caps.canMergeBranches) {
      return { ok: false, status: 403, error: 'Sem permissão para mesclar branches.' };
    }

    // Garantia 2: se projeto já está aprovado, exigir gate post_approval_commit
    if (proj.phase === 'aprovado' && !caps.canApprovePostCommit) {
      return {
        ok: false,
        status: 403,
        error: 'Projeto aprovado exige alçada de aprovação pós-aprovação para mesclar na main.',
      };
    }

    const { data: mainBr } = await supabase
      .from('studio_document_branches')
      .select('*')
      .eq('document_id', sourceBr.document_id)
      .eq('is_main', true)
      .is('deleted_at', null)
      .single();

    if (
      !input.forceStale &&
      sourceBr.base_commit_id &&
      mainBr.head_commit_id &&
      sourceBr.base_commit_id !== mainBr.head_commit_id
    ) {
      return {
        ok: false,
        status: 409,
        error: 'Branch desatualizada em relação à main. Confirme o merge forçado após revisar o diff.',
      };
    }

    const finalContent = input.resolvedContent ?? sourceBr.current_content;
    const nextVersion = mainBr.current_version + 1;

    const { data: mergeCommit, error: cErr } = await supabase
      .from('studio_document_commits')
      .insert({
        document_id: sourceBr.document_id,
        branch_id: mainBr.id,
        parent_commit_id: mainBr.head_commit_id || null,
        merged_from_branch_id: sourceBr.id,
        version_number: nextVersion,
        content: finalContent,
        commit_message: input.commitMessage?.trim() || `Merge de ${sourceBr.branch_name} na main`,
        author_id: user.id,
        approval_status: proj.phase === 'aprovado' ? 'approved' : 'auto_accepted',
        reviewed_by: proj.phase === 'aprovado' ? user.id : null,
        reviewed_at: proj.phase === 'aprovado' ? new Date().toISOString() : null,
      })
      .select('id')
      .single();

    if (cErr || !mergeCommit) {
      return { ok: false, status: 500, error: cErr?.message || 'Erro ao criar commit de merge.' };
    }

    await Promise.all([
      supabase
        .from('studio_document_branches')
        .update({
          current_content: finalContent,
          current_version: nextVersion,
          head_commit_id: mergeCommit.id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', mainBr.id),
      supabase
        .from('studio_document_branches')
        .update({
          status: 'merged',
          base_commit_id: mergeCommit.id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sourceBr.id),
    ]);

    if (proj.phase === 'aprovado') {
      await supabase.from('studio_project_approvals').insert({
        project_id: proj.id,
        gate: 'post_approval_commit',
        decision: 'approved',
        decided_by: user.id,
        notes_markdown: `Merge pós-aprovação da branch ${sourceBr.branch_name}`,
        commit_snapshot_id: mergeCommit.id,
      });
    }

    await syncStudioBranchVaultMirror(supabase, user.id, proj.id, sourceBr.branch_name, 'merge').catch(() => null);

    revalidatePath('/labdiv');
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, status: 500, error: err instanceof Error ? err.message : 'Erro no merge.' };
  }
}

export async function deleteDocumentBranchAction(
  branchId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const { data: branchRow } = await supabase
      .from('studio_document_branches')
      .select('project_id, branch_name')
      .eq('id', branchId)
      .maybeSingle();

    const { error } = await supabase
      .from('studio_document_branches')
      .update({
        status: 'deleted',
        deleted_by: user.id,
        deleted_at: new Date().toISOString(),
      })
      .eq('id', branchId);

    if (error) return { ok: false, error: error.message };
    if (branchRow?.project_id && branchRow?.branch_name) {
      await syncStudioBranchVaultMirror(
        supabase,
        user.id,
        branchRow.project_id,
        branchRow.branch_name,
        'trash'
      ).catch(() => null);
    }
    revalidatePath('/labdiv');
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao excluir branch.' };
  }
}

export async function reviewPostApprovalCommitAction(input: {
  commitId: string;
  decision: 'approved' | 'rejected';
  resolvedContent?: string;
  notes?: string;
}): Promise<{ ok: boolean; status?: number; code?: string; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data: commit } = await supabase
      .from('studio_document_commits')
      .select('*')
      .eq('id', input.commitId)
      .maybeSingle();

    if (!commit) return { ok: false, status: 404, error: 'Commit não encontrado.' };
    if (commit.approval_status !== 'pending_review') {
      return { ok: false, status: 400, error: 'Este commit já foi avaliado.' };
    }

    const { data: doc } = await supabase
      .from('studio_project_documents')
      .select('project_id')
      .eq('id', commit.document_id)
      .maybeSingle();

    if (!doc) return { ok: false, status: 404, error: 'Documento não encontrado.' };

    const { data: mainBr } = await supabase
      .from('studio_document_branches')
      .select('*')
      .eq('id', commit.branch_id)
      .maybeSingle();

    if (!mainBr) return { ok: false, status: 404, error: 'Branch principal não encontrada.' };

    if (input.decision === 'rejected') {
      const { error } = await supabase
        .from('studio_document_commits')
        .update({
          approval_status: 'rejected',
          reviewed_by: user.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', commit.id);

      if (error) return { ok: false, status: 403, error: error.message };

      await supabase
        .from('studio_project_comments')
        .update({ status: 'resolved', resolved_by: user.id, resolved_at: new Date().toISOString() })
        .eq('commit_id', commit.id)
        .eq('anchor_type', 'commit_review');

      await supabase.from('studio_project_approvals').insert({
        project_id: doc.project_id,
        gate: 'post_approval_commit',
        decision: 'rejected',
        decided_by: user.id,
        notes_markdown: input.notes?.trim() || 'Commit pós-aprovação rejeitado.',
        commit_snapshot_id: commit.id,
      });

      revalidatePath('/labdiv');
      return { ok: true };
    }

    // Verifica se outro commit foi aprovado antes (conflito stale)
    if (
      !input.resolvedContent &&
      commit.parent_commit_id &&
      mainBr.head_commit_id &&
      commit.parent_commit_id !== mainBr.head_commit_id
    ) {
      return {
        ok: false,
        status: 409,
        code: 'STALE_POST_APPROVAL_COMMIT',
        error: 'Outro commit pós-aprovação já alterou a main. Use o Merge Assistido para aprovar.',
      };
    }

    const finalText = input.resolvedContent ?? commit.content;
    const { error: upCommitErr } = await supabase
      .from('studio_document_commits')
      .update({
        approval_status: 'approved',
        content: finalText,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', commit.id);

    if (upCommitErr) return { ok: false, status: 403, error: upCommitErr.message };

    await supabase
      .from('studio_document_branches')
      .update({
        current_content: finalText,
        current_version: mainBr.current_version + 1,
        head_commit_id: commit.id,
        updated_at: new Date().toISOString(),
      })
      .eq('id', mainBr.id);

    await supabase
      .from('studio_project_comments')
      .update({ status: 'resolved', resolved_by: user.id, resolved_at: new Date().toISOString() })
      .eq('commit_id', commit.id)
      .eq('anchor_type', 'commit_review');

    await supabase.from('studio_project_approvals').insert({
      project_id: doc.project_id,
      gate: 'post_approval_commit',
      decision: 'approved',
      decided_by: user.id,
      notes_markdown: input.notes?.trim() || commit.commit_message,
      commit_snapshot_id: commit.id,
    });

    revalidatePath('/labdiv');
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, status: 500, error: err instanceof Error ? err.message : 'Erro ao revisar commit.' };
  }
}

export async function createProjectCommentAction(input: {
  projectId: string;
  documentId?: string | null;
  branchId?: string | null;
  parentCommentId?: string | null;
  anchorType: StudioProjectComment['anchor_type'];
  lineStart?: number | null;
  lineEnd?: number | null;
  quotedText?: string | null;
  suggestedReplacement?: string | null;
  canvasSlideId?: string | null;
  canvasX?: number | null;
  canvasY?: number | null;
  videoTimestampSec?: number | null;
  bodyMarkdown: string;
}): Promise<{ ok: boolean; error?: string; comment?: StudioProjectComment }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const cleanBody = input.bodyMarkdown.trim();
    if (!cleanBody) return { ok: false, error: 'Comentário vazio.' };

    let normalizedVideoTs: number | null = null;
    if (input.anchorType === 'video_timestamp') {
      const rawTs = Number(input.videoTimestampSec);
      if (!Number.isFinite(rawTs) || rawTs < 0) {
        return { ok: false, error: 'Informe um timestamp de vídeo válido (>= 0 segundos).' };
      }
      normalizedVideoTs = Math.round(rawTs * 100) / 100;
    } else if (input.videoTimestampSec !== undefined && input.videoTimestampSec !== null) {
      const rawTs = Number(input.videoTimestampSec);
      if (Number.isFinite(rawTs) && rawTs >= 0) {
        normalizedVideoTs = Math.round(rawTs * 100) / 100;
      }
    }

    const { data, error } = await supabase
      .from('studio_project_comments')
      .insert({
        project_id: input.projectId,
        document_id: input.documentId || null,
        branch_id: input.branchId || null,
        parent_comment_id: input.parentCommentId || null,
        anchor_type: input.anchorType,
        line_start: input.lineStart ?? null,
        line_end: input.lineEnd ?? null,
        quoted_text: input.quotedText ?? null,
        suggested_replacement: input.suggestedReplacement ?? null,
        canvas_slide_id: input.canvasSlideId ?? null,
        canvas_x: input.canvasX ?? null,
        canvas_y: input.canvasY ?? null,
        video_timestamp_sec: normalizedVideoTs,
        body_markdown: cleanBody,
        status: 'open',
        author_id: user.id,
      })
      .select('*')
      .single();

    if (error) return { ok: false, error: error.message };
    return { ok: true, comment: data as StudioProjectComment };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao comentar.' };
  }
}

export async function resolveProjectCommentAction(
  commentId: string,
  resolved = true
): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const { error } = await supabase
      .from('studio_project_comments')
      .update({
        status: resolved ? 'resolved' : 'open',
        resolved_by: resolved ? user.id : null,
        resolved_at: resolved ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', commentId);

    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao atualizar comentário.' };
  }
}

export async function applyInlineSuggestionAction(
  commentId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: cm } = await supabase
      .from('studio_project_comments')
      .select('*')
      .eq('id', commentId)
      .maybeSingle();

    if (!cm || !cm.branch_id || !cm.line_start || cm.suggested_replacement == null) {
      return { ok: false, error: 'Sugestão inline inválida.' };
    }

    const { data: br } = await supabase
      .from('studio_document_branches')
      .select('*')
      .eq('id', cm.branch_id)
      .maybeSingle();

    if (!br) return { ok: false, error: 'Branch não encontrada.' };

    const nextContent = applyLineSuggestion(
      br.current_content,
      cm.line_start,
      cm.line_end || cm.line_start,
      cm.suggested_replacement
    );

    const res = await commitToBranchAction({
      branchId: br.id,
      expectedVersion: br.current_version,
      newContent: nextContent,
      commitMessage: `Aplicada sugestão inline na linha ${cm.line_start}`,
    });

    if (!res.ok) return { ok: false, error: res.error };

    await resolveProjectCommentAction(commentId, true);
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Erro ao aplicar sugestão.' };
  }
}

export async function ensureSimpleModeBranchAction(input: {
  documentId: string;
}): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  branch?: StudioDocumentBranch;
  reused?: boolean;
}> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data: doc } = await supabase
      .from('studio_project_documents')
      .select('id, project_id')
      .eq('id', input.documentId)
      .maybeSingle();
    if (!doc) return { ok: false, status: 404, error: 'Documento não encontrado.' };

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('*')
      .eq('id', doc.project_id)
      .maybeSingle();
    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };

    const [caps, branchesRes] = await Promise.all([
      computeCapabilitiesForProject(supabase, proj.organization_id, user.id, proj as StudioProject),
      supabase
        .from('studio_document_branches')
        .select('*')
        .eq('document_id', doc.id)
        .is('deleted_at', null),
    ]);

    const docBranches = (branchesRes.data || []) as StudioDocumentBranch[];
    const mainBr = docBranches.find((b) => b.is_main);
    if (!mainBr) {
      return { ok: false, status: 404, error: 'Versão principal do documento não encontrada.' };
    }

    if (proj.phase === 'aprovado' || caps.canDirectEditMain) {
      return { ok: true, branch: mainBr, reused: true };
    }

    const selection = buildSimpleAutoBranchName(user.id, docBranches);
    if (selection.reuseBranchId) {
      const existing = docBranches.find((b) => b.id === selection.reuseBranchId);
      if (existing) {
        return { ok: true, branch: existing, reused: true };
      }
    }

    const { data: newBranch, error: brErr } = await supabase
      .from('studio_document_branches')
      .insert({
        document_id: doc.id,
        project_id: doc.project_id,
        branch_name: selection.newBranchName,
        is_main: false,
        base_commit_id: mainBr.head_commit_id || null,
        current_content: mainBr.current_content,
        current_version: 1,
        status: 'open',
        created_by: user.id,
      })
      .select('*')
      .single();

    if (brErr || !newBranch) {
      return {
        ok: false,
        status: 500,
        error: brErr?.message || 'Não foi possível preparar sua cópia de edição.',
      };
    }

    const { data: firstCommit } = await supabase
      .from('studio_document_commits')
      .insert({
        document_id: doc.id,
        branch_id: newBranch.id,
        parent_commit_id: mainBr.head_commit_id || null,
        version_number: 1,
        content: mainBr.current_content,
        commit_message: 'Início de rascunho automático',
        author_id: user.id,
        approval_status: 'auto_accepted',
      })
      .select('id')
      .single();

    if (firstCommit?.id) {
      await supabase
        .from('studio_document_branches')
        .update({ head_commit_id: firstCommit.id })
        .eq('id', newBranch.id);
    }

    await syncStudioBranchVaultMirror(
      supabase,
      user.id,
      doc.project_id,
      selection.newBranchName,
      'upsert'
    ).catch(() => null);

    revalidatePath('/labdiv');
    return {
      ok: true,
      branch: {
        ...(newBranch as StudioDocumentBranch),
        head_commit_id: firstCommit?.id || null,
      },
      reused: false,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao preparar cópia de edição.',
    };
  }
}

export interface SyncProposalDocumentResult {
  ok: boolean;
  status?: number;
  code?: string;
  error?: string;
  modeUsed?: 'preview' | 'noop' | 'direct_created' | 'direct_updated' | 'sync_branch';
  evaluation?: ProposalSyncEvaluation;
  generatedContent?: string;
  existingMainContent?: string | null;
  existingMainVersion?: number;
  proposalDocumentId?: string | null;
  mainBranchId?: string | null;
  branch?: StudioDocumentBranch;
}

export async function syncProposalDocumentAction(input: {
  projectId: string;
  mode: 'preview' | 'create_branch' | 'apply_direct';
  expectedMainVersion?: number;
  resolvedContent?: string;
  commitMessage?: string;
  confirmedWithDiff?: boolean;
}): Promise<SyncProposalDocumentResult> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('*')
      .eq('id', input.projectId)
      .maybeSingle();
    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };

    const project = proj as StudioProject;

    const [orgRes, subteamRes, dimsRes, docsRes, caps] = await Promise.all([
      supabase
        .from('organizations')
        .select('name')
        .eq('id', project.organization_id)
        .maybeSingle(),
      project.subteam_id
        ? supabase
            .from('organization_subteams')
            .select('name')
            .eq('id', project.subteam_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      supabase
        .from('studio_methodology_dimensions')
        .select('*')
        .or(`organization_id.is.null,organization_id.eq.${project.organization_id}`)
        .eq('is_active', true)
        .order('display_order', { ascending: true }),
      supabase
        .from('studio_project_documents')
        .select('*')
        .eq('project_id', project.id),
      computeCapabilitiesForProject(supabase, project.organization_id || '', user.id, project),
    ]);

    const extraDimensionCatalog: StudioMethodologyDimensionDefinition[] = (
      (dimsRes.data || []) as StudioMethodologyDimensionRow[]
    ).map((r) => ({
      dimensionKey: r.dimension_key,
      label: r.label,
      shortLabel: r.label,
      description: r.description || '',
      promptQuestion: r.prompt_question || '',
      placeholder: r.placeholder || '',
      tier: r.tier,
      displayOrder: r.display_order,
    }));

    const methodologyDoc = parseProjectMethodology({
      methodology_json: project.methodology_json,
      objectives_markdown: project.objectives_markdown,
      methodology_markdown: project.methodology_markdown,
      target_audience: project.target_audience,
      summary: project.summary,
    });

    const generatedContent = generatePublicProposalMarkdown(
      {
        title: project.title,
        projectType: project.project_type,
        hubChannel: project.hub_channel || null,
        organizationName: orgRes.data?.name || null,
        subteamName: subteamRes.data?.name || null,
        methodologyVersion:
          typeof project.methodology_version === 'number' ? project.methodology_version : 1,
        extraDimensionCatalog,
      },
      methodologyDoc
    );

    const docs = (docsRes.data || []) as StudioProjectDocument[];
    const proposalDoc =
      docs.find((d) => d.doc_kind === 'proposta') ||
      docs.find((d) => d.file_path.toLowerCase() === 'proposta.md') ||
      null;

    let docBranches: StudioDocumentBranch[] = [];
    let mainBranch: StudioDocumentBranch | null = null;
    let commitsCount = 0;
    let hasCommentsOnDoc = false;

    if (proposalDoc) {
      const [brRes, commentsRes] = await Promise.all([
        supabase
          .from('studio_document_branches')
          .select('*')
          .eq('document_id', proposalDoc.id)
          .is('deleted_at', null),
        supabase
          .from('studio_project_comments')
          .select('id', { count: 'exact', head: true })
          .eq('document_id', proposalDoc.id),
      ]);
      docBranches = (brRes.data || []) as StudioDocumentBranch[];
      mainBranch = docBranches.find((b) => b.is_main) || null;
      hasCommentsOnDoc = (commentsRes.count || 0) > 0;

      if (mainBranch) {
        const { count } = await supabase
          .from('studio_document_commits')
          .select('id', { count: 'exact', head: true })
          .eq('branch_id', mainBranch.id);
        commitsCount = count || 0;
      }
    }

    const evaluation = evaluateProposalSync({
      existingMainContent: mainBranch ? mainBranch.current_content : null,
      existingMainVersion: mainBranch ? mainBranch.current_version : 0,
      existingCommitsCount: commitsCount,
      hasCommentsOnDoc,
      generatedContent,
      projectPhase: project.phase,
      canDirectEditMain: caps.canDirectEditMain,
      existingBranchNames: docBranches.map((b) => b.branch_name),
      methodologyVersion:
        typeof project.methodology_version === 'number' ? project.methodology_version : 1,
    });

    if (input.mode === 'preview') {
      return {
        ok: true,
        modeUsed: 'preview',
        evaluation,
        generatedContent,
        existingMainContent: mainBranch ? mainBranch.current_content : null,
        existingMainVersion: mainBranch ? mainBranch.current_version : 0,
        proposalDocumentId: proposalDoc?.id || null,
        mainBranchId: mainBranch?.id || null,
      };
    }

    if (input.mode === 'create_branch') {
      if (!proposalDoc || !mainBranch) {
        if (project.phase === 'aprovado') {
          return {
            ok: false,
            status: 423,
            error: 'Material aprovado: reabra o projeto para criar proposta.md inicial.',
          };
        }
        const created = await createProjectDocumentAction({
          projectId: project.id,
          filePath: 'proposta.md',
          docKind: 'proposta',
          initialContent: generatedContent,
        });
        if (!created.ok) {
          return { ok: false, status: created.status || 400, error: created.error };
        }
        return {
          ok: true,
          modeUsed: 'direct_created',
          evaluation,
          generatedContent,
          proposalDocumentId: created.document?.id || null,
        };
      }

      const branchName = evaluation.suggestedBranchName;
      const { data: newBranch, error: brErr } = await supabase
        .from('studio_document_branches')
        .insert({
          document_id: proposalDoc.id,
          project_id: project.id,
          branch_name: branchName,
          is_main: false,
          base_commit_id: mainBranch.head_commit_id || null,
          current_content: generatedContent,
          current_version: 1,
          status: 'open',
          created_by: user.id,
        })
        .select('*')
        .single();

      if (brErr || !newBranch) {
        return {
          ok: false,
          status: 500,
          error: brErr?.message || 'Erro ao criar versão de atualização da proposta.',
        };
      }

      const ver = typeof project.methodology_version === 'number' ? project.methodology_version : 1;
      const { data: firstCommit } = await supabase
        .from('studio_document_commits')
        .insert({
          document_id: proposalDoc.id,
          branch_id: newBranch.id,
          parent_commit_id: mainBranch.head_commit_id || null,
          version_number: 1,
          content: generatedContent,
          commit_message:
            input.commitMessage?.trim() ||
            `Sincronização com planejamento da Etapa 1 (metodologia v${ver})`,
          author_id: user.id,
          approval_status: 'auto_accepted',
        })
        .select('id')
        .single();

      if (firstCommit?.id) {
        await supabase
          .from('studio_document_branches')
          .update({ head_commit_id: firstCommit.id })
          .eq('id', newBranch.id);
      }

      revalidatePath('/labdiv');
      return {
        ok: true,
        modeUsed: 'sync_branch',
        evaluation,
        generatedContent,
        existingMainContent: mainBranch.current_content,
        existingMainVersion: mainBranch.current_version,
        proposalDocumentId: proposalDoc.id,
        mainBranchId: mainBranch.id,
        branch: newBranch as StudioDocumentBranch,
      };
    }

    // mode === 'apply_direct'
    if (evaluation.status === 'noop') {
      return {
        ok: true,
        modeUsed: 'noop',
        evaluation,
        generatedContent,
        existingMainContent: mainBranch?.current_content ?? null,
        existingMainVersion: mainBranch?.current_version ?? 0,
        proposalDocumentId: proposalDoc?.id || null,
        mainBranchId: mainBranch?.id || null,
      };
    }

    if (evaluation.status === 'safe_direct_create' || !proposalDoc || !mainBranch) {
      if (project.phase === 'aprovado') {
        return {
          ok: false,
          status: 423,
          error: 'Material aprovado e protegido contra criação direta.',
        };
      }
      const created = await createProjectDocumentAction({
        projectId: project.id,
        filePath: 'proposta.md',
        docKind: 'proposta',
        initialContent: input.resolvedContent ?? generatedContent,
      });
      if (!created.ok) {
        return { ok: false, status: created.status || 400, error: created.error };
      }
      return {
        ok: true,
        modeUsed: 'direct_created',
        evaluation,
        generatedContent,
        proposalDocumentId: created.document?.id || null,
      };
    }

    if (evaluation.status === 'needs_protection') {
      if (!caps.canDirectEditMain || project.phase === 'aprovado') {
        return {
          ok: false,
          status: 409,
          code: 'PROPOSAL_SYNC_BRANCH_REQUIRED',
          error:
            'A versão oficial de proposta.md é protegida. Crie uma versão de atualização para revisão.',
          evaluation,
          generatedContent,
          existingMainContent: mainBranch.current_content,
          existingMainVersion: mainBranch.current_version,
          proposalDocumentId: proposalDoc.id,
          mainBranchId: mainBranch.id,
        };
      }
      if (!input.confirmedWithDiff) {
        return {
          ok: false,
          status: 409,
          code: 'PROPOSAL_MANUAL_EDITS_DETECTED',
          error:
            'proposta.md já possui edições ou comentários. Revise o comparativo antes de substituir ou gere uma nova versão.',
          evaluation,
          generatedContent,
          existingMainContent: mainBranch.current_content,
          existingMainVersion: mainBranch.current_version,
          proposalDocumentId: proposalDoc.id,
          mainBranchId: mainBranch.id,
        };
      }
    }

    const expectedVersion =
      typeof input.expectedMainVersion === 'number'
        ? input.expectedMainVersion
        : mainBranch.current_version;

    const ver = typeof project.methodology_version === 'number' ? project.methodology_version : 1;
    const commitRes = await commitToBranchAction({
      branchId: mainBranch.id,
      expectedVersion,
      newContent: input.resolvedContent ?? generatedContent,
      commitMessage:
        input.commitMessage?.trim() ||
        `Atualização de proposta.md com planejamento da Etapa 1 (v${ver})`,
    });

    if (!commitRes.ok) {
      return {
        ok: false,
        status: commitRes.status || 409,
        error: commitRes.error || 'Conflito ao atualizar proposta.md.',
        evaluation,
        generatedContent,
        existingMainContent: mainBranch.current_content,
        existingMainVersion: mainBranch.current_version,
        proposalDocumentId: proposalDoc.id,
        mainBranchId: mainBranch.id,
      };
    }

    return {
      ok: true,
      modeUsed: 'direct_updated',
      evaluation,
      generatedContent,
      existingMainContent: mainBranch.current_content,
      existingMainVersion: mainBranch.current_version + 1,
      proposalDocumentId: proposalDoc.id,
      mainBranchId: mainBranch.id,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao sincronizar proposta.md.',
    };
  }
}

// ============================================================================
// Wave D — Branch-per-User, Diff, Merge Sync, Revert e Responsável
// ============================================================================

export async function getOrCreatePersonalBranchAction(input: {
  documentId: string;
}): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  branchId?: string;
  branchName?: string;
  created?: boolean;
}> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data: existing } = await supabase
      .from('studio_document_branches')
      .select('id, name')
      .eq('document_id', input.documentId)
      .eq('owner_user_id', user.id)
      .eq('is_main', false)
      .eq('status', 'open')
      .is('deleted_at', null)
      .maybeSingle();

    if (existing) {
      return {
        ok: true,
        branchId: String(existing.id),
        branchName: String(existing.name),
        created: false,
      };
    }

    const { data: mainBr } = await supabase
      .from('studio_document_branches')
      .select('id, project_id, current_content, current_version, head_commit_id')
      .eq('document_id', input.documentId)
      .eq('is_main', true)
      .is('deleted_at', null)
      .maybeSingle();

    if (!mainBr) {
      return { ok: false, status: 404, error: 'Branch main não encontrada para este documento.' };
    }

    const emailPrefix = (user.email ?? 'usuario').split('@')[0].replace(/[^a-zA-Z0-9_-]/g, '-');
    const branchName = `pessoal-${emailPrefix}-${user.id.slice(0, 6)}`;

    const { data: inserted, error } = await supabase
      .from('studio_document_branches')
      .insert({
        document_id: input.documentId,
        project_id: mainBr.project_id,
        name: branchName,
        is_main: false,
        status: 'open',
        owner_user_id: user.id,
        created_by: user.id,
        base_commit_id: mainBr.head_commit_id,
        head_commit_id: mainBr.head_commit_id,
        current_content: mainBr.current_content ?? '',
        current_version: mainBr.current_version ?? 1,
      })
      .select('id, name')
      .single();

    if (error || !inserted) {
      return { ok: false, status: 400, error: error?.message || 'Erro ao criar branch pessoal.' };
    }

    await syncStudioBranchVaultMirror(
      supabase,
      user.id,
      mainBr.project_id,
      String(inserted.name || branchName),
      'upsert'
    ).catch(() => null);

    revalidatePath('/organizacoes');
    return {
      ok: true,
      branchId: String(inserted.id),
      branchName: String(inserted.name),
      created: true,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao obter branch pessoal.',
    };
  }
}

export interface StudioBranchDiffHunk {
  value: string;
  added?: boolean;
  removed?: boolean;
}

export async function getBranchDiffAction(input: {
  branchId: string;
}): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  outdated?: boolean;
  branchBaseCommitId?: string | null;
  mainHeadCommitId?: string | null;
  hunks?: StudioBranchDiffHunk[];
}> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data: branch } = await supabase
      .from('studio_document_branches')
      .select('id, document_id, base_commit_id, current_content')
      .eq('id', input.branchId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!branch) return { ok: false, status: 404, error: 'Branch não encontrada.' };

    const { data: mainBr } = await supabase
      .from('studio_document_branches')
      .select('id, head_commit_id, current_content')
      .eq('document_id', branch.document_id)
      .eq('is_main', true)
      .is('deleted_at', null)
      .maybeSingle();

    if (!mainBr) return { ok: false, status: 404, error: 'Branch main não encontrada.' };

    const changes = diffLines(mainBr.current_content ?? '', branch.current_content ?? '');
    const hunks: StudioBranchDiffHunk[] = changes.map((c) => ({
      value: c.value,
      added: Boolean(c.added),
      removed: Boolean(c.removed),
    }));

    return {
      ok: true,
      outdated: Boolean(
        branch.base_commit_id &&
          mainBr.head_commit_id &&
          branch.base_commit_id !== mainBr.head_commit_id
      ),
      branchBaseCommitId: branch.base_commit_id ?? null,
      mainHeadCommitId: mainBr.head_commit_id ?? null,
      hunks,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao calcular diff da branch.',
    };
  }
}

export async function revertMainToCommitAction(input: {
  documentId: string;
  commitId: string;
  reason?: string;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data: targetCommit } = await supabase
      .from('studio_document_commits')
      .select('id, project_id, content_snapshot, message')
      .eq('id', input.commitId)
      .maybeSingle();

    if (!targetCommit) return { ok: false, status: 404, error: 'Commit alvo não encontrado.' };

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('*')
      .eq('id', targetCommit.project_id)
      .maybeSingle();
    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };

    const caps = await computeCapabilitiesForProject(
      supabase,
      proj.organization_id,
      user.id,
      proj as StudioProject
    );
    if (!caps.canMergeBranches && !caps.canDirectEditMain) {
      return { ok: false, status: 403, error: 'Sem permissão para reverter a branch main.' };
    }

    const { data: mainBr } = await supabase
      .from('studio_document_branches')
      .select('id, current_version, head_commit_id')
      .eq('document_id', input.documentId)
      .eq('is_main', true)
      .is('deleted_at', null)
      .maybeSingle();

    if (!mainBr) return { ok: false, status: 404, error: 'Branch main não encontrada.' };

    const nextVersion = (mainBr.current_version ?? 0) + 1;
    const { data: revertCommit, error: commitErr } = await supabase
      .from('studio_document_commits')
      .insert({
        document_id: input.documentId,
        branch_id: mainBr.id,
        project_id: targetCommit.project_id,
        author_id: user.id,
        content_snapshot: targetCommit.content_snapshot ?? '',
        version_number: nextVersion,
        message: `Revert para commit ${input.commitId.slice(0, 8)}`,
        parent_commit_id: mainBr.head_commit_id,
      })
      .select('id')
      .single();

    if (commitErr || !revertCommit) {
      return { ok: false, status: 400, error: commitErr?.message || 'Erro ao criar commit de revert.' };
    }

    await supabase
      .from('studio_document_branches')
      .update({
        current_content: targetCommit.content_snapshot ?? '',
        current_version: nextVersion,
        head_commit_id: revertCommit.id,
        updated_at: new Date().toISOString(),
      })
      .eq('id', mainBr.id);

    const reasonText = (input.reason ?? '').trim();
    await supabase.from('studio_project_comments').insert({
      project_id: targetCommit.project_id,
      author_user_id: user.id,
      content: reasonText
        ? `[revert] Branch main revertida para o commit ${input.commitId.slice(0, 8)}. Motivo: ${reasonText}`
        : `[revert] Branch main revertida para o commit ${input.commitId.slice(0, 8)}.`,
    });

    revalidatePath('/organizacoes');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao reverter branch main.',
    };
  }
}

export async function assignBranchResponsibleAction(input: {
  branchId: string;
  assignedToMemberId: string | null;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data: branch } = await supabase
      .from('studio_document_branches')
      .select('id, project_id')
      .eq('id', input.branchId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!branch) return { ok: false, status: 404, error: 'Branch não encontrada.' };

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('*')
      .eq('id', branch.project_id)
      .maybeSingle();
    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };

    const caps = await computeCapabilitiesForProject(
      supabase,
      proj.organization_id,
      user.id,
      proj as StudioProject
    );
    if (!caps.canMergeBranches) {
      return { ok: false, status: 403, error: 'Sem permissão para atribuir responsável à branch.' };
    }

    const { error } = await supabase
      .from('studio_document_branches')
      .update({
        assigned_to_member_id: input.assignedToMemberId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.branchId);

    if (error) return { ok: false, status: 400, error: error.message };

    revalidatePath('/organizacoes');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao atribuir responsável da branch.',
    };
  }
}
