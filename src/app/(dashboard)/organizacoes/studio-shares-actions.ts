// Este programa é um software livre (Licença AGPLv3)
'use server';

import { randomBytes } from 'node:crypto';
import { createClient } from '@/utils/supabase/server';
import { isUuid } from '@/lib/validators';
import type {
  StudioCommentAnchorType,
  StudioDocumentBranch,
  StudioDocumentCommit,
  StudioDocumentKind,
  StudioProjectComment,
  StudioProjectSummaryConfig,
} from '@/types/studio-projects';

export type StudioSharePermissionLevel = 'read' | 'comment' | 'write';
export type StudioShareAllowedPart = 'summary' | 'script' | 'script_av' | 'canvas' | 'video';

const VALID_PERMISSION_LEVELS: readonly StudioSharePermissionLevel[] = ['read', 'comment', 'write'];
const VALID_ALLOWED_PARTS: readonly StudioShareAllowedPart[] = [
  'summary',
  'script',
  'script_av',
  'canvas',
  'video',
];

export interface StudioProjectShare {
  id: string;
  project_id: string;
  token: string;
  created_by: string;
  permission_level: StudioSharePermissionLevel;
  allowed_parts: StudioShareAllowedPart[];
  expires_at?: string | null;
  revoked_at?: string | null;
  label?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicShareDocumentEntry {
  id: string;
  project_id: string;
  file_path: string;
  doc_kind: StudioDocumentKind;
  created_at: string;
  updated_at: string;
  main_branch: {
    id: string;
    branch_name: string;
    current_content: string;
    current_version: number;
    head_commit_id?: string | null;
    updated_at: string;
  } | null;
}

export interface PublicProjectSharePayload {
  ok: boolean;
  error?: string;
  share?: {
    id: string;
    permission_level: StudioSharePermissionLevel;
    allowed_parts: StudioShareAllowedPart[];
    label?: string | null;
    expires_at?: string | null;
    created_at: string;
  };
  project?: {
    id: string;
    title: string;
    project_type: string;
    phase: string;
    updated_at: string;
    summary?: string | null;
    summary_config?: StudioProjectSummaryConfig | null;
    objectives_markdown?: string;
    methodology_markdown?: string;
    target_audience?: string | null;
    tags?: string[];
    canvas_aspect_ratio?: string;
    canvas_payload?: Record<string, unknown>;
    canvas_version?: number;
    video_timeline_payload?: Record<string, unknown> | null;
    video_timeline_version?: number;
  };
  documents?: PublicShareDocumentEntry[];
  comments?: StudioProjectComment[];
  guest_branches?: Array<{
    id: string;
    document_id: string;
    project_id: string;
    branch_name: string;
    current_content: string;
    current_version: number;
    head_commit_id?: string | null;
    status: string;
    updated_at: string;
  }>;
}

function normalizeAllowedParts(parts: unknown): StudioShareAllowedPart[] {
  if (!Array.isArray(parts)) return [];
  const validSet = new Set<string>(VALID_ALLOWED_PARTS);
  const unique = new Set<StudioShareAllowedPart>();
  for (const item of parts) {
    if (typeof item === 'string' && validSet.has(item)) {
      unique.add(item as StudioShareAllowedPart);
    }
  }
  return Array.from(unique);
}

export async function createStudioProjectShareAction(input: {
  projectId: string;
  permissionLevel: StudioSharePermissionLevel;
  allowedParts: StudioShareAllowedPart[];
  expiresAt?: string | null;
  label?: string | null;
}): Promise<{ ok: boolean; status?: number; error?: string; share?: StudioProjectShare }> {
  try {
    if (!isUuid(input.projectId)) {
      return { ok: false, status: 400, error: 'ID de projeto inválido.' };
    }
    if (!VALID_PERMISSION_LEVELS.includes(input.permissionLevel)) {
      return { ok: false, status: 400, error: 'Nível de permissão inválido.' };
    }
    const cleanParts = normalizeAllowedParts(input.allowedParts);
    if (cleanParts.length === 0) {
      return { ok: false, status: 400, error: 'Selecione ao menos uma parte do projeto para compartilhar.' };
    }

    let cleanExpiresAt: string | null = null;
    if (input.expiresAt) {
      const parsed = new Date(input.expiresAt);
      if (Number.isNaN(parsed.getTime())) {
        return { ok: false, status: 400, error: 'Data de expiração inválida.' };
      }
      cleanExpiresAt = parsed.toISOString();
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const token = randomBytes(24).toString('base64url');
    const cleanLabel = input.label ? input.label.trim().slice(0, 120) || null : null;

    const { data, error } = await supabase
      .from('studio_project_shares')
      .insert({
        project_id: input.projectId,
        token,
        created_by: user.id,
        permission_level: input.permissionLevel,
        allowed_parts: cleanParts,
        expires_at: cleanExpiresAt,
        label: cleanLabel,
      })
      .select('*')
      .single();

    if (error || !data) {
      return { ok: false, status: 400, error: error?.message || 'Erro ao criar link de compartilhamento.' };
    }

    return { ok: true, share: data as StudioProjectShare };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao criar link de compartilhamento.',
    };
  }
}

export async function listStudioProjectSharesAction(
  projectId: string
): Promise<{ ok: boolean; status?: number; error?: string; shares?: StudioProjectShare[] }> {
  try {
    if (!isUuid(projectId)) {
      return { ok: false, status: 400, error: 'ID de projeto inválido.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data, error } = await supabase
      .from('studio_project_shares')
      .select('*')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false });

    if (error) {
      return { ok: false, status: 400, error: error.message };
    }

    return { ok: true, shares: (data || []) as StudioProjectShare[] };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao listar compartilhamentos.',
    };
  }
}

export async function revokeStudioProjectShareAction(
  shareId: string
): Promise<{ ok: boolean; status?: number; error?: string; share?: StudioProjectShare }> {
  try {
    if (!isUuid(shareId)) {
      return { ok: false, status: 400, error: 'ID de compartilhamento inválido.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const { data, error } = await supabase
      .from('studio_project_shares')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', shareId)
      .is('revoked_at', null)
      .select('*')
      .maybeSingle();

    if (error) {
      return { ok: false, status: 400, error: error.message };
    }
    if (!data) {
      return { ok: false, status: 404, error: 'Link não encontrado ou já revogado.' };
    }

    return { ok: true, share: data as StudioProjectShare };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao revogar compartilhamento.',
    };
  }
}

export async function getPublicProjectShareAction(
  token: string
): Promise<PublicProjectSharePayload> {
  try {
    const cleanToken = (token || '').trim();
    if (!cleanToken) {
      return { ok: false, error: 'Token de compartilhamento inválido.' };
    }

    const supabase = await createClient();
    const { data, error } = await supabase.rpc('get_studio_project_share_public', {
      p_token: cleanToken,
    });

    if (error) {
      return { ok: false, error: error.message };
    }

    if (!data || typeof data !== 'object') {
      return { ok: false, error: 'Resposta inválida ao carregar compartilhamento.' };
    }

    return data as PublicProjectSharePayload;
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao carregar projeto compartilhado.',
    };
  }
}

export async function addSharedProjectCommentAction(input: {
  token: string;
  part: StudioShareAllowedPart;
  body: string;
  anchorType?: Exclude<StudioCommentAnchorType, 'commit_review'>;
  anchorMeta?: Record<string, unknown>;
  documentId?: string | null;
}): Promise<{ ok: boolean; status?: number; error?: string; comment?: StudioProjectComment }> {
  try {
    const cleanToken = (input.token || '').trim();
    const cleanBody = (input.body || '').trim();
    if (!cleanToken) return { ok: false, status: 400, error: 'Token inválido.' };
    if (!cleanBody) return { ok: false, status: 400, error: 'Comentário vazio.' };
    if (!VALID_ALLOWED_PARTS.includes(input.part)) {
      return { ok: false, status: 400, error: 'Parte do projeto inválida.' };
    }
    if (input.documentId && !isUuid(input.documentId)) {
      return { ok: false, status: 400, error: 'ID de documento inválido.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Faça login para comentar.' };

    const { data, error } = await supabase.rpc('add_shared_project_comment', {
      p_token: cleanToken,
      p_part: input.part,
      p_body: cleanBody,
      p_anchor_type: input.anchorType || 'project',
      p_anchor_meta: input.anchorMeta || {},
      p_document_id: input.documentId || null,
    });

    if (error) {
      return { ok: false, status: 400, error: error.message };
    }

    const payload = data as { ok?: boolean; error?: string; comment?: StudioProjectComment } | null;
    if (!payload?.ok) {
      return { ok: false, status: 403, error: payload?.error || 'Não foi possível adicionar o comentário.' };
    }

    return { ok: true, comment: payload.comment };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao enviar comentário compartilhado.',
    };
  }
}

export async function commitSharedProjectBranchAction(input: {
  token: string;
  documentId: string;
  content: string;
  commitMessage?: string;
}): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  branch?: StudioDocumentBranch;
  commit?: StudioDocumentCommit;
}> {
  try {
    const cleanToken = (input.token || '').trim();
    if (!cleanToken) return { ok: false, status: 400, error: 'Token inválido.' };
    if (!isUuid(input.documentId)) {
      return { ok: false, status: 400, error: 'ID de documento inválido.' };
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Faça login para enviar alterações.' };

    // Anti-crash Org Vault: sessão guest nunca aciona syncVaultPathWithReconcile / vault mirror;
    // a RPC mantém vault_sync_status = 'pending'.
    const { data, error } = await supabase.rpc('commit_shared_project_branch', {
      p_token: cleanToken,
      p_document_id: input.documentId,
      p_content: input.content ?? '',
      p_commit_message: (input.commitMessage || '').trim() || 'Contribuição externa',
    });

    if (error) {
      return { ok: false, status: 400, error: error.message };
    }

    const payload = data as {
      ok?: boolean;
      error?: string;
      branch?: StudioDocumentBranch;
      commit?: StudioDocumentCommit;
    } | null;

    if (!payload?.ok) {
      return { ok: false, status: 403, error: payload?.error || 'Não foi possível salvar a contribuição.' };
    }

    return {
      ok: true,
      branch: payload.branch,
      commit: payload.commit,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao enviar contribuição.',
    };
  }
}
