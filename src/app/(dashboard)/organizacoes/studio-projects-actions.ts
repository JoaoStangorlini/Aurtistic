// Este programa é um software livre (Licença AGPLv3)
'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import {
  getEdgeStorageServerUrl,
  issueOrganizationVaultSession,
  signEdgeTenantTicket,
} from '@/lib/edge-ticket';
import { buildTenantStreamUrl } from '@/lib/edge-urls';
import { isSafeOrgDrivePath, normalizeOrgDrivePath } from '@/lib/studio/org-drive-paths';
import { isUuid } from '@/lib/validators';
import type { AspectRatioKey, StudioDraft, StudioSlide } from '@aurtistic/studio-core';
import { buildDefaultLatexTemplate } from '@/lib/studio/latex-document';
import {
  ALL_BUILTIN_METHODOLOGY_DIMENSIONS,
  generateCaptionMarkdownFromMethodology,
  generatePublicProposalMarkdown,
  generateScriptMarkdownFromMethodology,
  hasMeaningfulMethodology,
  parseProjectMethodology,
  serializeLegacyMethodologyFields,
  slugifyMethodologyDimensionKey,
  validateMethodologyDimensionKey,
  type StudioMethodologyDocument,
} from '@/lib/studio/methodology-schema';
import { syncUntouchedPhase2DocsFromIdea } from '@/lib/studio/sync-stage2-from-idea';
import { validateStudioPhaseTransition } from '@/lib/studio/phase-transitions';
import {
  syncStudioBranchVaultMirror,
  syncStudioFolderVaultMirror,
  syncStudioProjectVaultMirror,
  trashStudioVaultPath,
} from '@/lib/studio/studio-vault-mirror';
import type {
  StudioApprovalCapabilities,
  StudioDocumentBranch,
  StudioDocumentCommit,
  StudioDocumentKind,
  StudioHubChannel,
  StudioMethodologyDimensionRow,
  ProjectVisibility,
  StudioProject,
  StudioProjectApproval,
  StudioProjectComment,
  StudioProjectDocument,
  StudioProjectFolder,
  StudioProjectPhase,
  StudioProjectSummary,
  StudioProjectSummaryConfig,
  StudioProjectType,
  StudioPublishAuditEntry,
} from '@/types/studio-projects';
import type { OrganizationMember, OrganizationRole, OrganizationSubteam } from '@/types/organizations';

export interface StudioMaterialRequestSummary {
  id: string;
  title: string;
  description?: string | null;
  urgency: string;
  status: string;
  subteam_id?: string | null;
  linked_task_id?: string | null;
  delivery_file_path?: string | null;
  delivery_notes?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface StudioProjectParentSummary {
  id: string;
  title: string;
  project_type: StudioProjectType;
  phase: StudioProjectPhase;
  methodology_version?: number;
}

export interface StudioProjectDerivedSummary {
  id: string;
  title: string;
  project_type: StudioProjectType;
  phase: StudioProjectPhase;
  derived_from_methodology_version?: number | null;
  updated_at: string;
}

export interface StudioProjectDetailPayload {
  ok: boolean;
  error?: string;
  project?: StudioProject;
  organizationName?: string | null;
  organizationSlug?: string | null;
  parentProject?: StudioProjectParentSummary | null;
  derivedProjects?: StudioProjectDerivedSummary[];
  documents?: StudioProjectDocument[];
  branches?: StudioDocumentBranch[];
  commits?: StudioDocumentCommit[];
  comments?: StudioProjectComment[];
  approvals?: StudioProjectApproval[];
  members?: OrganizationMember[];
  subteams?: OrganizationSubteam[];
  methodologyDimensions?: StudioMethodologyDimensionRow[];
  materialRequests?: StudioMaterialRequestSummary[];
  publishAudits?: StudioPublishAuditEntry[];
  requireIdeaApproval?: boolean;
  myCapabilities?: StudioApprovalCapabilities;
}

export async function computeCapabilitiesForProject(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string | null,
  userId: string,
  project?: Pick<
    StudioProject,
    'subteam_id' | 'script_approver_member_id' | 'visual_approver_member_id' | 'phase' | 'created_by'
  > | null
): Promise<StudioApprovalCapabilities> {
  if (!orgId) {
    const isPersonalOwner = Boolean(userId && (!project || !project.created_by || project.created_by === userId));
    return {
      isOrgOwner: isPersonalOwner,
      isOrgAdmin: isPersonalOwner,
      canApproveIdea: isPersonalOwner,
      canApproveScript: isPersonalOwner,
      canApproveCreation: isPersonalOwner,
      canApproveFinal: isPersonalOwner,
      canApprovePostCommit: isPersonalOwner,
      canMergeBranches: isPersonalOwner,
      canDeleteAnyBranch: isPersonalOwner,
      canDirectEditMain: isPersonalOwner,
      canViewAllDrafts: isPersonalOwner,
      canArchiveProject: isPersonalOwner,
      canOverridePublish: false,
    };
  }
  const [orgRes, memberRes] = await Promise.all([
    supabase.from('organizations').select('owner_user_id').eq('id', orgId).maybeSingle(),
    supabase
      .from('organization_members')
      .select('id, org_role, role_id, subteam_id')
      .eq('organization_id', orgId)
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  const isOrgOwner = Boolean(orgRes.data?.owner_user_id && orgRes.data.owner_user_id === userId);
  const member = memberRes.data;
  if (!member) {
    return {
      isOrgOwner: false,
      isOrgAdmin: false,
      canApproveIdea: false,
      canApproveScript: false,
      canApproveCreation: false,
      canApproveFinal: false,
      canApprovePostCommit: false,
      canMergeBranches: false,
      canDeleteAnyBranch: false,
      canDirectEditMain: false,
      canViewAllDrafts: false,
      canArchiveProject: false,
      canOverridePublish: false,
    };
  }

  let role: Partial<OrganizationRole> | null = null;
  if (member.role_id) {
    const { data: roleRow } = await supabase
      .from('organization_roles')
      .select('*')
      .eq('id', member.role_id)
      .maybeSingle();
    role = roleRow || null;
  }

  const isOrgAdmin =
    isOrgOwner || member.org_role === 'admin' || (role?.hierarchy_level ?? 0) >= 100;

  let isSubteamLead = false;
  if (project?.subteam_id) {
    const { data: sub } = await supabase
      .from('organization_subteams')
      .select('lead_member_id')
      .eq('id', project.subteam_id)
      .maybeSingle();
    isSubteamLead = Boolean(sub?.lead_member_id && sub.lead_member_id === member.id);
  }

  const canViewAllDrafts = isOrgOwner || Boolean(role?.can_view_all_drafts);
  const canMergeBranches = isOrgAdmin || Boolean(role?.can_merge_branches);
  const canDeleteAnyBranch = isOrgAdmin || Boolean(role?.can_delete_any_branch);
  const canDirectEditMain = isOrgAdmin || Boolean(role?.can_direct_edit_main);
  const canApproveIdea = isOrgAdmin || Boolean(role?.can_approve_ideas) || isSubteamLead;

  const canApproveScript = isOrgAdmin
    ? true
    : project?.script_approver_member_id
      ? member.id === project.script_approver_member_id
      : Boolean(role?.can_approve_scripts) || isSubteamLead;

  const canApproveCreation = isOrgAdmin
    ? true
    : project?.visual_approver_member_id
      ? member.id === project.visual_approver_member_id
      : Boolean(role?.can_approve_posts) || isSubteamLead;

  const canApproveFinal = isOrgAdmin
    ? true
    : project?.visual_approver_member_id
      ? member.id === project.visual_approver_member_id
      : Boolean(role?.can_approve_posts);

  const canArchiveProject =
    isOrgAdmin ||
    (project?.phase === 'aprovado' ? canApproveFinal : isSubteamLead || canApproveFinal);

  return {
    isOrgOwner,
    isOrgAdmin,
    canApproveIdea,
    canApproveScript,
    canApproveCreation,
    canApproveFinal,
    canApprovePostCommit: canApproveFinal,
    canMergeBranches,
    canDeleteAnyBranch,
    canDirectEditMain,
    canViewAllDrafts,
    canArchiveProject,
    canOverridePublish: isOrgAdmin,
  };
}

async function seedProjectDefaultDocuments(
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string,
  userId: string,
  title: string,
  objectives: string,
  methodology: string,
  initialScript: string,
  projectType?: StudioProjectType
) {
  const parsedDoc = parseProjectMethodology({
    objectives_markdown: objectives,
    methodology_markdown: methodology,
  });
  const hasSeedIdea = hasMeaningfulMethodology(parsedDoc);
  const seedCtx = { title, projectType };

  const propostaContent = hasSeedIdea
    ? generatePublicProposalMarkdown(seedCtx, parsedDoc)
    : `# ${title}\n\n## Objetivos\n${objectives || 'Descreva os objetivos principais aqui.'}\n\n## Metodologia Proposta\n${methodology || 'Descreva a metodologia de execução.'}`;

  const roteiroContent =
    initialScript ||
    (hasSeedIdea
      ? generateScriptMarkdownFromMethodology(seedCtx, parsedDoc)
      : `# Roteiro — ${title}\n\n## Cena 1 — Abertura\n[VISUAL] Cena inicial.\n[FALA] Texto principal do roteiro.`);

  const legendaContent = hasSeedIdea
    ? generateCaptionMarkdownFromMethodology(seedCtx, parsedDoc)
    : `${title}\n\n#DivulgacaoCientifica`;

  const docsToCreate: Array<{ path: string; kind: StudioDocumentKind; content: string }> =
    projectType === 'latex'
      ? [
          {
            path: 'main.tex',
            kind: 'roteiro',
            content: initialScript || buildDefaultLatexTemplate(title),
          },
          {
            path: 'referencias.bib',
            kind: 'notas',
            content:
              '% Referências bibliográficas (BibTeX)\n@article{exemplo2025,\n  author = {Autor Exemplo},\n  title = {Exemplo de referência científica},\n  journal = {Revista Brasileira de Ensino de Física},\n  year = {2025}\n}\n',
          },
          {
            path: 'proposta.md',
            kind: 'proposta',
            content: propostaContent,
          },
        ]
      : [
          {
            path: 'proposta.md',
            kind: 'proposta',
            content: propostaContent,
          },
          {
            path: 'roteiro.md',
            kind: 'roteiro',
            content: roteiroContent,
          },
          {
            path: 'legenda.md',
            kind: 'legenda',
            content: legendaContent,
          },
        ];

  for (const item of docsToCreate) {
    const { data: docRow } = await supabase
      .from('studio_project_documents')
      .insert({
        project_id: projectId,
        file_path: item.path,
        doc_kind: item.kind,
        created_by: userId,
      })
      .select('id')
      .single();

    if (!docRow?.id) continue;

    // Ordem não-circular: INSERT branch (head_commit_id = NULL) -> INSERT commit -> UPDATE head_commit_id
    const { data: brRow } = await supabase
      .from('studio_document_branches')
      .insert({
        document_id: docRow.id,
        project_id: projectId,
        branch_name: 'main',
        is_main: true,
        current_content: item.content,
        current_version: 1,
        status: 'open',
        created_by: userId,
      })
      .select('id')
      .single();

    if (!brRow?.id) continue;

    const { data: commitRow } = await supabase
      .from('studio_document_commits')
      .insert({
        document_id: docRow.id,
        branch_id: brRow.id,
        version_number: 1,
        content: item.content,
        commit_message: 'Versão inicial do arquivo',
        author_id: userId,
        approval_status: 'auto_accepted',
      })
      .select('id')
      .single();

    if (commitRow?.id) {
      await supabase
        .from('studio_document_branches')
        .update({
          base_commit_id: commitRow.id,
          head_commit_id: commitRow.id,
        })
        .eq('id', brRow.id);
    }
  }
}

export async function listStudioProjectsByScopeAction(organizationId: string | null): Promise<{
  ok: boolean;
  error?: string;
  projects: StudioProjectSummary[];
  capabilities: StudioApprovalCapabilities;
  subteams: OrganizationSubteam[];
  members: OrganizationMember[];
}> {
  if (organizationId) {
    return listOrgStudioProjectsAction(organizationId);
  }
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return {
        ok: false,
        error: 'Sessão expirada.',
        projects: [],
        capabilities: await computeCapabilitiesForProject(supabase, null, ''),
        subteams: [],
        members: [],
      };
    }

    const [projRes, caps] = await Promise.all([
      supabase
        .from('studio_projects')
        .select('*')
        .is('organization_id', null)
        .eq('created_by', user.id)
        .order('updated_at', { ascending: false }),
      computeCapabilitiesForProject(supabase, null, user.id, null),
    ]);

    const projectsRaw = (projRes.data || []) as StudioProject[];
    const projectIds = projectsRaw.map((p) => p.id);
    const commentCountMap = new Map<string, number>();
    const branchCountMap = new Map<string, number>();

    if (projectIds.length > 0) {
      const [cmRes, brRes] = await Promise.all([
        supabase
          .from('studio_project_comments')
          .select('project_id')
          .in('project_id', projectIds)
          .eq('status', 'open'),
        supabase
          .from('studio_document_branches')
          .select('project_id')
          .in('project_id', projectIds)
          .eq('status', 'open')
          .is('deleted_at', null),
      ]);
      for (const c of cmRes.data || []) {
        commentCountMap.set(c.project_id, (commentCountMap.get(c.project_id) || 0) + 1);
      }
      for (const b of brRes.data || []) {
        branchCountMap.set(b.project_id, (branchCountMap.get(b.project_id) || 0) + 1);
      }
    }

    const projects: StudioProjectSummary[] = projectsRaw.map((p) => ({
      ...p,
      open_comments_count: commentCountMap.get(p.id) || 0,
      open_branches_count: branchCountMap.get(p.id) || 0,
      pending_commits_count: 0,
      subteam_name: null,
      subteam_color: null,
      creator_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Você',
    }));

    return { ok: true, projects, capabilities: caps, subteams: [], members: [] };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao listar projetos pessoais.',
      projects: [],
      capabilities: {
        isOrgOwner: false,
        isOrgAdmin: false,
        canApproveIdea: false,
        canApproveScript: false,
        canApproveCreation: false,
        canApproveFinal: false,
        canApprovePostCommit: false,
        canMergeBranches: false,
        canDeleteAnyBranch: false,
        canDirectEditMain: false,
        canViewAllDrafts: false,
        canArchiveProject: false,
        canOverridePublish: false,
      },
      subteams: [],
      members: [],
    };
  }
}

export async function listOrgStudioProjectsAction(organizationId: string): Promise<{
  ok: boolean;
  error?: string;
  projects: StudioProjectSummary[];
  capabilities: StudioApprovalCapabilities;
  subteams: OrganizationSubteam[];
  members: OrganizationMember[];
}> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return {
        ok: false,
        error: 'Sessão expirada.',
        projects: [],
        capabilities: await computeCapabilitiesForProject(supabase, organizationId, ''),
        subteams: [],
        members: [],
      };
    }

    const [projRes, subRes, memRes, caps] = await Promise.all([
      supabase
        .from('studio_projects')
        .select('*')
        .eq('organization_id', organizationId)
        .order('updated_at', { ascending: false }),
      supabase
        .from('organization_subteams')
        .select('*')
        .eq('organization_id', organizationId)
        .order('name'),
      supabase
        .from('organization_members')
        .select('*')
        .eq('organization_id', organizationId)
        .order('full_name'),
      computeCapabilitiesForProject(supabase, organizationId, user.id, null),
    ]);

    const projectsRaw = (projRes.data || []) as StudioProject[];
    const subteams = (subRes.data || []) as OrganizationSubteam[];
    const members = (memRes.data || []) as OrganizationMember[];
    const subMap = new Map(subteams.map((s) => [s.id, s]));
    const memByUserMap = new Map(members.filter((m) => m.user_id).map((m) => [m.user_id!, m]));

    const projectIds = projectsRaw.map((p) => p.id);
    const commentCountMap = new Map<string, number>();
    const branchCountMap = new Map<string, number>();

    if (projectIds.length > 0) {
      const [cmRes, brRes] = await Promise.all([
        supabase
          .from('studio_project_comments')
          .select('project_id')
          .in('project_id', projectIds)
          .eq('status', 'open'),
        supabase
          .from('studio_document_branches')
          .select('project_id')
          .in('project_id', projectIds)
          .eq('status', 'open')
          .is('deleted_at', null),
      ]);
      for (const c of cmRes.data || []) {
        commentCountMap.set(c.project_id, (commentCountMap.get(c.project_id) || 0) + 1);
      }
      for (const b of brRes.data || []) {
        branchCountMap.set(b.project_id, (branchCountMap.get(b.project_id) || 0) + 1);
      }
    }

    const projects: StudioProjectSummary[] = projectsRaw.map((p) => {
      const sub = p.subteam_id ? subMap.get(p.subteam_id) : null;
      const creator = p.created_by ? memByUserMap.get(p.created_by) : null;
      return {
        ...p,
        open_comments_count: commentCountMap.get(p.id) || 0,
        open_branches_count: branchCountMap.get(p.id) || 0,
        pending_commits_count: 0,
        subteam_name: sub?.name || null,
        subteam_color: sub?.color || null,
        creator_name: creator?.full_name || null,
      };
    });

    return { ok: true, projects, capabilities: caps, subteams, members };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao listar projetos.',
      projects: [],
      capabilities: {
        isOrgOwner: false,
        isOrgAdmin: false,
        canApproveIdea: false,
        canApproveScript: false,
        canApproveCreation: false,
        canApproveFinal: false,
        canApprovePostCommit: false,
        canMergeBranches: false,
        canDeleteAnyBranch: false,
        canDirectEditMain: false,
        canViewAllDrafts: false,
        canArchiveProject: false,
        canOverridePublish: false,
      },
      subteams: [],
      members: [],
    };
  }
}

export async function getStudioProjectDetailAction(
  projectId: string
): Promise<StudioProjectDetailPayload> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const { data: proj, error } = await supabase
      .from('studio_projects')
      .select('*')
      .eq('id', projectId)
      .maybeSingle();

    if (error || !proj) return { ok: false, error: 'Projeto não encontrado.' };

    await syncUntouchedPhase2DocsFromIdea(supabase, proj as StudioProject, user.id).catch(() => false);

    const isPersonalProject = !proj.organization_id;
    const [orgRes, docsRes, branchesRes, commitsRes, commentsRes, approvalsRes, membersRes, subteamsRes, caps] =
      await Promise.all([
        isPersonalProject
          ? Promise.resolve({ data: null })
          : supabase
              .from('organizations')
              .select('require_idea_approval, name, slug')
              .eq('id', proj.organization_id)
              .maybeSingle(),
        supabase
          .from('studio_project_documents')
          .select('*')
          .eq('project_id', projectId)
          .order('created_at', { ascending: true }),
        supabase
          .from('studio_document_branches')
          .select('*')
          .eq('project_id', projectId)
          .is('deleted_at', null)
          .order('is_main', { ascending: false })
          .order('created_at', { ascending: true }),
        supabase
          .from('studio_document_commits')
          .select('*, studio_project_documents!inner(project_id)')
          .eq('studio_project_documents.project_id', projectId)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('studio_project_comments')
          .select('*')
          .eq('project_id', projectId)
          .order('created_at', { ascending: false }),
        supabase
          .from('studio_project_approvals')
          .select('*')
          .eq('project_id', projectId)
          .order('created_at', { ascending: false }),
        isPersonalProject
          ? Promise.resolve({ data: [] })
          : supabase
              .from('organization_members')
              .select('*')
              .eq('organization_id', proj.organization_id)
              .order('full_name'),
        isPersonalProject
          ? Promise.resolve({ data: [] })
          : supabase
              .from('organization_subteams')
              .select('*')
              .eq('organization_id', proj.organization_id)
              .order('name'),
        computeCapabilitiesForProject(supabase, proj.organization_id ?? null, user.id, proj as StudioProject),
      ]);

    const members = (membersRes.data || []) as OrganizationMember[];
    const memberByUid = new Map(members.filter((m) => m.user_id).map((m) => [m.user_id!, m]));

    const branches = ((branchesRes.data || []) as StudioDocumentBranch[]).map((b) => ({
      ...b,
      author_name: b.created_by ? memberByUid.get(b.created_by)?.full_name || 'Membro' : 'Membro',
    }));

    const commits = ((commitsRes.data || []) as any[]).map((c) => ({
      id: c.id,
      document_id: c.document_id,
      branch_id: c.branch_id,
      parent_commit_id: c.parent_commit_id,
      merged_from_branch_id: c.merged_from_branch_id,
      version_number: c.version_number,
      content: c.content,
      commit_message: c.commit_message,
      author_id: c.author_id,
      author_name: c.author_id ? memberByUid.get(c.author_id)?.full_name || 'Membro' : 'Membro',
      approval_status: c.approval_status,
      reviewed_by: c.reviewed_by,
      reviewed_at: c.reviewed_at,
      created_at: c.created_at,
    })) as StudioDocumentCommit[];

    const comments = ((commentsRes.data || []) as StudioProjectComment[]).map((cm) => ({
      ...cm,
      author_name: cm.author_id ? memberByUid.get(cm.author_id)?.full_name || 'Membro' : 'Membro',
    }));

    const approvals = ((approvalsRes.data || []) as StudioProjectApproval[]).map((ap) => ({
      ...ap,
      decider_name: memberByUid.get(ap.decided_by)?.full_name || 'Responsável',
    }));

    // Busca resiliente de projeto pai e derivados (retrocompatível se Migration 21 ainda não estiver aplicada)
    let parentProject: StudioProjectParentSummary | null = null;
    let derivedProjects: StudioProjectDerivedSummary[] = [];

    const parentId = (proj as StudioProject).parent_project_id;
    if (parentId) {
      try {
        const { data: parentRow } = await supabase
          .from('studio_projects')
          .select('id, title, project_type, phase, methodology_version')
          .eq('id', parentId)
          .maybeSingle();
        if (parentRow) {
          parentProject = parentRow as StudioProjectParentSummary;
        }
      } catch {
        parentProject = null;
      }
    }

    try {
      const { data: derivedRows, error: derivedErr } = await supabase
        .from('studio_projects')
        .select('id, title, project_type, phase, derived_from_methodology_version, updated_at')
        .eq('parent_project_id', projectId)
        .order('created_at', { ascending: false });
      if (!derivedErr && Array.isArray(derivedRows)) {
        derivedProjects = derivedRows as StudioProjectDerivedSummary[];
      }
    } catch {
      derivedProjects = [];
    }

    // Busca resiliente de dimensões personalizadas da org/plataforma e pedidos de material (Migration 21)
    let methodologyDimensions: StudioMethodologyDimensionRow[] = [];
    try {
      const dimQuery = supabase
        .from('studio_methodology_dimensions')
        .select('*')
        .eq('is_active', true)
        .order('display_order', { ascending: true });
      const { data: dimRows, error: dimErr } = proj.organization_id
        ? await dimQuery.or(`organization_id.is.null,organization_id.eq.${proj.organization_id}`)
        : await dimQuery.is('organization_id', null);
      if (!dimErr && Array.isArray(dimRows)) {
        methodologyDimensions = dimRows as StudioMethodologyDimensionRow[];
      }
    } catch {
      methodologyDimensions = [];
    }

    let materialRequests: StudioMaterialRequestSummary[] = [];
    if (proj.organization_id) {
      try {
        const { data: reqRows, error: reqErr } = await supabase
          .from('organization_requests')
          .select(
            'id, title, description, urgency, status, subteam_id, linked_task_id, delivery_file_path, delivery_notes, created_at, updated_at'
          )
          .eq('organization_id', proj.organization_id)
          .eq('studio_project_id', projectId)
          .order('created_at', { ascending: false })
          .limit(50);
        if (!reqErr && Array.isArray(reqRows)) {
          materialRequests = reqRows as StudioMaterialRequestSummary[];
        }
      } catch {
        materialRequests = [];
      }
    }

    let publishAudits: StudioPublishAuditEntry[] = [];
    try {
      const { data: auditRows, error: auditErr } = await supabase
        .from('studio_publish_audit_log')
        .select('*')
        .eq('project_id', projectId)
        .order('created_at', { ascending: false })
        .limit(20);
      if (!auditErr && Array.isArray(auditRows)) {
        publishAudits = auditRows as StudioPublishAuditEntry[];
      }
    } catch {
      publishAudits = [];
    }

    return {
      ok: true,
      project: proj as StudioProject,
      organizationName: (orgRes.data as { name?: string | null } | null)?.name || null,
      organizationSlug: (orgRes.data as { slug?: string | null } | null)?.slug || null,
      parentProject,
      derivedProjects,
      documents: (docsRes.data || []) as StudioProjectDocument[],
      branches,
      commits,
      comments,
      approvals,
      members,
      subteams: (subteamsRes.data || []) as OrganizationSubteam[],
      methodologyDimensions,
      materialRequests,
      publishAudits,
      requireIdeaApproval: Boolean(orgRes.data?.require_idea_approval),
      myCapabilities: caps,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao carregar projeto.',
    };
  }
}

export async function createStudioProjectAction(input: {
  organizationId: string | null;
  folderId?: string | null;
  title: string;
  dimensao?: string | null;
  projectType?: StudioProjectType;
  initialPhase?: Extract<StudioProjectPhase, 'sugestao' | 'elaboracao' | 'criacao'>;
  subteamId?: string | null;
  visibility?: ProjectVisibility;
  scriptApproverMemberId?: string | null;
  visualApproverMemberId?: string | null;
  objectivesMarkdown?: string;
  methodologyMarkdown?: string;
  initialScript?: string;
  aspectRatio?: AspectRatioKey;
  slides?: StudioSlide[];
  sourceRequestId?: string | null;
  linkedTaskId?: string | null;
  linkedGoalId?: string | null;
  parentProjectId?: string | null;
  derivedFromMethodologyVersion?: number | null;
}): Promise<{ ok: boolean; error?: string; project?: StudioProject }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const cleanTitle = input.title.trim();
    if (!cleanTitle) return { ok: false, error: 'Título do projeto é obrigatório.' };

    let ownerMemberId: string | null = null;
    if (input.organizationId) {
      const { data: myMember } = await supabase
        .from('organization_members')
        .select('id')
        .eq('organization_id', input.organizationId)
        .eq('user_id', user.id)
        .maybeSingle();

      if (!myMember) {
        return { ok: false, error: 'Sem permissão para criar projeto nesta organização.' };
      }
      ownerMemberId = myMember.id;
    }

    const visibility: ProjectVisibility = input.visibility || 'org';
    if (visibility === 'subteam' && !input.subteamId) {
      return { ok: false, error: 'Selecione uma subequipe quando a visibilidade for por subequipe.' };
    }

    const insertPayload: Record<string, unknown> = {
      organization_id: input.organizationId ?? null,
      folder_id: input.folderId || null,
      subteam_id: input.subteamId || null,
      dimensao: input.dimensao?.trim() || null,
      visibility,
      created_by: user.id,
      owner_member_id: ownerMemberId,
      script_approver_member_id: input.scriptApproverMemberId || null,
      visual_approver_member_id: input.visualApproverMemberId || null,
      title: cleanTitle,
      project_type: input.projectType || 'post',
      phase: input.initialPhase || 'sugestao',
      objectives_markdown: input.objectivesMarkdown?.trim() || '',
      methodology_markdown: input.methodologyMarkdown?.trim() || '',
      canvas_aspect_ratio: input.aspectRatio || '1:1',
      canvas_payload: { slides: input.slides || [] },
      source_request_id: input.sourceRequestId || null,
      linked_task_id: input.linkedTaskId || null,
      linked_goal_id: input.linkedGoalId || null,
    };

    if (input.parentProjectId) {
      insertPayload.parent_project_id = input.parentProjectId;
      if (typeof input.derivedFromMethodologyVersion === 'number') {
        insertPayload.derived_from_methodology_version = input.derivedFromMethodologyVersion;
      }
    }

    const { data: created, error } = await supabase
      .from('studio_projects')
      .insert(insertPayload)
      .select('*')
      .single();

    if (error || !created) {
      return { ok: false, error: error?.message || 'Erro ao criar projeto.' };
    }

    await seedProjectDefaultDocuments(
      supabase,
      created.id,
      user.id,
      cleanTitle,
      input.objectivesMarkdown || '',
      input.methodologyMarkdown || '',
      input.initialScript || '',
      input.projectType
    );

    const mirrorRes = await syncStudioProjectVaultMirror(supabase, user.id, created.id).catch(() => null);
    await syncStudioBranchVaultMirror(supabase, user.id, created.id, 'main', 'upsert').catch(() => null);

    revalidatePath('/labdiv');
    revalidatePath('/studio');
    return {
      ok: true,
      project: {
        ...(created as StudioProject),
        vault_relative_path: mirrorRes?.vaultRelativePath ?? created.vault_relative_path ?? null,
        vault_sync_status: mirrorRes?.vaultSyncStatus ?? created.vault_sync_status ?? 'pending',
      },
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao criar projeto.',
    };
  }
}

export async function createStudioProjectFromDraftAction(input: {
  organizationId: string;
  orgSlug: string;
  draft: StudioDraft;
  title: string;
  projectType: StudioProjectType;
  initialPhase: Extract<StudioProjectPhase, 'sugestao' | 'elaboracao' | 'criacao'>;
  subteamId: string | null;
  scriptApproverMemberId: string | null;
  visualApproverMemberId: string | null;
  objectivesMarkdown: string;
  methodologyMarkdown: string;
  initialScript: string;
  releaseDraftSlot: boolean;
}): Promise<{ ok: boolean; error?: string; project?: StudioProject }> {
  const res = await createStudioProjectAction({
    organizationId: input.organizationId,
    title: input.title,
    projectType: input.projectType,
    initialPhase: input.initialPhase,
    subteamId: input.subteamId,
    scriptApproverMemberId: input.scriptApproverMemberId,
    visualApproverMemberId: input.visualApproverMemberId,
    objectivesMarkdown: input.objectivesMarkdown,
    methodologyMarkdown: input.methodologyMarkdown,
    initialScript: input.initialScript,
    aspectRatio: input.draft.aspectRatio,
    slides: input.draft.slides,
  });

  if (!res.ok || !res.project) return res;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // M3.2: copia assets pessoais referenciados nos slides para a pasta do projeto na organização
  if (user && input.draft.slides?.length) {
    try {
      const serverUrl = getEdgeStorageServerUrl();
      const orgSession = await issueOrganizationVaultSession(supabase, user.id, input.organizationId);
      if (orgSession.canWriteOrgVault) {
        const targetFolder = `orgs/${input.orgSlug}/studio/projetos/${res.project.id}`;
        let changed = false;
        const copiedSlides: StudioSlide[] = await Promise.all(
          input.draft.slides.map(async (slide) => ({
            ...slide,
            layers: await Promise.all(
              (slide.layers || []).map(async (layer) => {
                if (layer.type !== 'image' || !layer.vaultRelativePath) return layer;
                const sk = layer.vaultRelativePath.replace(/^\/+/, '');
                if (sk.startsWith('orgs/') || sk.startsWith('http') || sk.startsWith('data:')) {
                  return layer;
                }
                try {
                  const readTicket = signEdgeTenantTicket({
                    userId: user.id,
                    scopeType: 'user',
                    role: 'member',
                    purpose: 'public_media',
                    allowedPaths: [sk],
                    readOnly: true,
                    allowDownload: true,
                    ttlMs: 5 * 60 * 1000,
                  });
                  const fileRes = await fetch(
                    `${serverUrl}/api/tenant/stream?path=${encodeURIComponent(sk)}&ticket=${encodeURIComponent(readTicket.ticket)}`
                  );
                  if (!fileRes.ok) return layer;
                  const blob = await fileRes.blob();
                  const fileName = sk.split('/').pop() || `asset-${Date.now()}.png`;
                  const form = new FormData();
                  form.append('file', blob, fileName);
                  form.append('folderPath', targetFolder);
                  const upRes = await fetch(`${serverUrl}/api/tenant/upload`, {
                    method: 'POST',
                    headers: { 'x-tenant-ticket': orgSession.vaultTicket.ticket },
                    body: form,
                  });
                  if (!upRes.ok) return layer;
                  const nextKey = `${targetFolder}/${fileName}`;
                  await supabase.from('user_files_index').upsert(
                    {
                      user_id: user.id,
                      organization_id: input.organizationId,
                      relative_path: nextKey,
                      filename: fileName,
                      mime_type: blob.type || 'image/png',
                      size_bytes: blob.size,
                      is_directory: false,
                      visibility: 'org',
                      has_pin: false,
                    },
                    { onConflict: 'vault_scope_key,relative_path' }
                  );
                  changed = true;
                  return {
                    ...layer,
                    vaultRelativePath: nextKey,
                    vaultRef: layer.vaultRef
                      ? { ...layer.vaultRef, scope: 'org' as const, relativePath: nextKey, orgSlug: input.orgSlug }
                      : undefined,
                  };
                } catch {
                  return layer;
                }
              })
            ),
          }))
        );

        if (changed) {
          await supabase
            .from('studio_projects')
            .update({
              canvas_payload: {
                slides: copiedSlides,
                updatedAt: new Date().toISOString(),
              },
            })
            .eq('id', res.project.id);
          res.project = {
            ...res.project,
            canvas_payload: {
              slides: copiedSlides,
              updatedAt: new Date().toISOString(),
            },
          };
        }
      }
    } catch {
      // Falha não-bloqueante na cópia de assets pessoais
    }
  }

  // D8: libera slot por padrão (em cascata remove studio_draft_feedback, sem vazar para o projeto público)
  if (input.releaseDraftSlot && user) {
    await supabase
      .from('studio_draft_versions')
      .delete()
      .eq('user_id', user.id)
      .eq('scope_key', `org:${input.organizationId}`)
      .eq('slot_index', input.draft.slotIndex);
  }

  return res;
}

export async function updateStudioProjectMetaAction(input: {
  projectId: string;
  title?: string;
  dimensao?: string | null;
  folderId?: string | null;
  summary?: string | null;
  objectivesMarkdown?: string;
  methodologyMarkdown?: string;
  methodologyJson?: StudioMethodologyDocument | Record<string, unknown>;
  expectedMethodologyVersion?: number;
  forceOverwrite?: boolean;
  hubChannel?: StudioHubChannel | null;
  targetAudience?: string | null;
  subteamId?: string | null;
  visibility?: ProjectVisibility;
  scriptApproverMemberId?: string | null;
  visualApproverMemberId?: string | null;
  skipPhases?: string[];
  linkedTaskId?: string | null;
  linkedGoalId?: string | null;
  summaryConfig?: StudioProjectSummaryConfig | null;
}): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  project?: StudioProject;
  methodologyVersion?: number;
  serverProject?: StudioProject;
}> {
  try {
    const supabase = await createClient();
    const { data: existing } = await supabase
      .from('studio_projects')
      .select('*')
      .eq('id', input.projectId)
      .maybeSingle();

    if (!existing) return { ok: false, status: 404, error: 'Projeto não encontrado.' };
    if (existing.phase === 'aprovado') {
      return {
        ok: false,
        status: 423,
        error: 'Material finalizado e protegido (423). Reabra o projeto antes de editar.',
      };
    }

    const currentVersion =
      typeof existing.methodology_version === 'number' ? existing.methodology_version : 1;

    if (
      input.expectedMethodologyVersion !== undefined &&
      !input.forceOverwrite &&
      currentVersion !== input.expectedMethodologyVersion
    ) {
      return {
        ok: false,
        status: 409,
        error: `Outra pessoa atualizou este planejamento (versão v${currentVersion}) enquanto você editava.`,
        methodologyVersion: currentVersion,
        serverProject: existing as StudioProject,
      };
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.title !== undefined) patch.title = input.title.trim();
    if (input.dimensao !== undefined) patch.dimensao = input.dimensao?.trim() || null;
    if (input.folderId !== undefined) patch.folder_id = input.folderId || null;
    if (input.objectivesMarkdown !== undefined) patch.objectives_markdown = input.objectivesMarkdown;
    if (input.methodologyMarkdown !== undefined) patch.methodology_markdown = input.methodologyMarkdown;
    if (input.targetAudience !== undefined) patch.target_audience = input.targetAudience?.trim() || null;
    if (input.summary !== undefined) patch.summary = input.summary?.trim() || null;
    if (input.hubChannel !== undefined) patch.hub_channel = input.hubChannel || null;
    if (input.subteamId !== undefined) patch.subteam_id = input.subteamId || null;
    if (input.visibility !== undefined) patch.visibility = input.visibility;
    const nextVisibility = (input.visibility ?? existing.visibility ?? 'org') as ProjectVisibility;
    const nextSubteamId = input.subteamId !== undefined ? input.subteamId : existing.subteam_id;
    if (nextVisibility === 'subteam' && !nextSubteamId) {
      return {
        ok: false,
        status: 400,
        error: 'Selecione uma subequipe quando a visibilidade for por subequipe.',
      };
    }
    if (input.scriptApproverMemberId !== undefined) {
      patch.script_approver_member_id = input.scriptApproverMemberId || null;
    }
    if (input.visualApproverMemberId !== undefined) {
      patch.visual_approver_member_id = input.visualApproverMemberId || null;
    }
    if (input.skipPhases !== undefined) {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };
      const caps = await computeCapabilitiesForProject(
        supabase,
        existing.organization_id,
        user.id,
        existing as StudioProject
      );
      if (!caps.isOrgAdmin && !caps.canApproveScript && !caps.canApproveFinal) {
        return {
          ok: false,
          status: 403,
          error: 'Sem permissão para alterar etapas opcionais (skip_phases).',
        };
      }
      patch.skip_phases = input.skipPhases.filter((p) => p === 'criacao');
    }
    if (input.linkedTaskId !== undefined) patch.linked_task_id = input.linkedTaskId || null;
    if (input.linkedGoalId !== undefined) patch.linked_goal_id = input.linkedGoalId || null;
    if (input.summaryConfig !== undefined) patch.summary_config = input.summaryConfig ?? null;

    if (input.methodologyJson !== undefined) {
      const normalizedDoc = parseProjectMethodology({
        methodology_json: input.methodologyJson,
      });
      const legacyFields = serializeLegacyMethodologyFields(normalizedDoc);
      if (input.objectivesMarkdown === undefined) {
        patch.objectives_markdown = legacyFields.objectives_markdown;
      }
      if (input.methodologyMarkdown === undefined) {
        patch.methodology_markdown = legacyFields.methodology_markdown;
      }
      if (input.targetAudience === undefined) {
        patch.target_audience = legacyFields.target_audience || null;
      }
      if (input.summary === undefined) {
        patch.summary = normalizedDoc.summary.trim() || null;
      }
      patch.methodology_json = normalizedDoc;
      patch.methodology_version = currentVersion + 1;
    }

    const runUpdate = async (updatePatch: Record<string, unknown>, useCas: boolean) => {
      let query = supabase.from('studio_projects').update(updatePatch).eq('id', input.projectId);
      if (
        useCas &&
        input.expectedMethodologyVersion !== undefined &&
        !input.forceOverwrite &&
        typeof existing.methodology_version === 'number'
      ) {
        query = query.eq('methodology_version', input.expectedMethodologyVersion);
      }
      return query.select('*').maybeSingle();
    };

    let { data, error } = await runUpdate(patch, true);

    // Fallback retrocompatível se a Migration 21 ainda não estiver aplicada no banco remoto
    if (error && (error.code === '42703' || error.message?.includes('methodology_json'))) {
      const legacyPatch = { ...patch };
      delete legacyPatch.methodology_json;
      delete legacyPatch.methodology_version;
      delete legacyPatch.hub_channel;
      const retry = await runUpdate(legacyPatch, false);
      data = retry.data;
      error = retry.error;
    }

    if (error) {
      if (error.code === 'P0423' || error.message?.includes('423')) {
        return { ok: false, status: 423, error: error.message };
      }
      return { ok: false, status: 500, error: error.message };
    }

    if (!data) {
      const { data: latest } = await supabase
        .from('studio_projects')
        .select('*')
        .eq('id', input.projectId)
        .maybeSingle();
      const latestVersion =
        typeof latest?.methodology_version === 'number' ? latest.methodology_version : currentVersion;
      return {
        ok: false,
        status: 409,
        error: 'Conflito simultâneo ao salvar planejamento. Escolha recarregar ou sobrescrever.',
        methodologyVersion: latestVersion,
        serverProject: (latest as StudioProject) || (existing as StudioProject),
      };
    }

    const updatedProject = data as StudioProject;
    const {
      data: { user: currentUser },
    } = await supabase.auth.getUser();
    const actorId = currentUser?.id || updatedProject.created_by || '';
    if (actorId) {
      await syncUntouchedPhase2DocsFromIdea(supabase, updatedProject, actorId).catch(() => false);
      if (input.title !== undefined || input.folderId !== undefined) {
        const mirrorRes = await syncStudioProjectVaultMirror(supabase, actorId, updatedProject.id).catch(() => null);
        if (mirrorRes) {
          updatedProject.vault_relative_path = mirrorRes.vaultRelativePath;
          updatedProject.vault_sync_status = mirrorRes.vaultSyncStatus;
        }
      }
    }
    return {
      ok: true,
      status: 200,
      project: updatedProject,
      methodologyVersion:
        typeof updatedProject.methodology_version === 'number'
          ? updatedProject.methodology_version
          : currentVersion + 1,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao atualizar projeto.',
    };
  }
}

export async function deleteStudioProjectAction(
  projectId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!projectId || !isUuid(projectId)) {
      return { ok: false, error: 'ID de projeto inválido.' };
    }
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const { data: existing } = await supabase
      .from('studio_projects')
      .select('id, organization_id, created_by, phase, subteam_id, script_approver_member_id, visual_approver_member_id, vault_relative_path')
      .eq('id', projectId)
      .maybeSingle();

    if (!existing) {
      return { ok: false, error: 'Projeto não encontrado.' };
    }

    const caps = await computeCapabilitiesForProject(
      supabase,
      existing.organization_id ?? null,
      user.id,
      existing as StudioProject
    );
    const canManage = caps.isOrgOwner || caps.isOrgAdmin || caps.canArchiveProject;

    if (!canManage) {
      return { ok: false, error: 'Sem permissão para excluir este projeto.' };
    }
    if (existing.phase === 'aprovado' && !caps.isOrgOwner && !caps.isOrgAdmin) {
      return {
        ok: false,
        error: 'Apenas administradores podem excluir projetos já aprovados.',
      };
    }

    if (existing.vault_relative_path) {
      await trashStudioVaultPath(
        supabase,
        user.id,
        existing.organization_id ?? null,
        existing.vault_relative_path
      ).catch(() => null);
    }

    // Executa exclusão via service_role após checar RBAC para que o cascade nas branches main
    // não seja bloqueado pelo trigger protect_main_branch_and_delete (role authenticated).
    const deleteClient = createAdminClient() ?? supabase;

    await deleteClient
      .from('studio_projects')
      .update({ parent_project_id: null })
      .eq('parent_project_id', projectId);

    const { error: delErr } = await deleteClient
      .from('studio_projects')
      .delete()
      .eq('id', projectId);

    if (delErr) {
      return { ok: false, error: delErr.message || 'Falha ao excluir projeto.' };
    }

    revalidatePath('/labdiv');
    revalidatePath('/organizacoes');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao excluir projeto.',
    };
  }
}

export async function suggestOrgMethodologyDimensionAction(input: {
  organizationId: string;
  dimensionKey?: string;
  label: string;
  description?: string;
  promptQuestion?: string;
  placeholder?: string;
}): Promise<{ ok: boolean; error?: string; dimension?: StudioMethodologyDimensionRow }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const cleanLabel = input.label.trim();
    if (!cleanLabel) {
      return { ok: false, error: 'Informe um nome para a dimensão personalizada.' };
    }

    const derivedKey =
      input.dimensionKey && validateMethodologyDimensionKey(input.dimensionKey)
        ? input.dimensionKey.trim().toLowerCase()
        : slugifyMethodologyDimensionKey(cleanLabel);

    if (!validateMethodologyDimensionKey(derivedKey)) {
      return {
        ok: false,
        error: 'Não foi possível gerar um identificador válido para esta dimensão.',
      };
    }

    const builtinCollision = ALL_BUILTIN_METHODOLOGY_DIMENSIONS.some(
      (d) => d.dimensionKey === derivedKey
    );
    if (builtinCollision) {
      return {
        ok: false,
        error: 'Este nome corresponde a uma dimensão padrão já existente.',
      };
    }

    const { data, error } = await supabase
      .from('studio_methodology_dimensions')
      .insert({
        organization_id: input.organizationId,
        dimension_key: derivedKey,
        label: cleanLabel,
        description: input.description?.trim() || '',
        prompt_question: input.promptQuestion?.trim() || '',
        placeholder: input.placeholder?.trim() || '',
        tier: 'custom',
        display_order: 100,
        is_active: true,
        org_approval_status: 'pending',
        global_approval_status: 'none',
        created_by: user.id,
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        return {
          ok: false,
          error: 'Já existe uma dimensão cadastrada com este nome na organização.',
        };
      }
      return { ok: false, error: error.message };
    }

    return { ok: true, dimension: data as StudioMethodologyDimensionRow };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao sugerir dimensão para a organização.',
    };
  }
}

export async function createStudioMaterialRequestAction(input: {
  organizationId: string;
  projectId: string;
  targetSubteamId?: string | null;
  title: string;
  description?: string | null;
  urgency?: 'low' | 'normal' | 'high' | 'urgent';
  dueDate?: string | null;
  assignedUserId?: string | null;
}): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  requestId?: string;
  taskId?: string;
}> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Sessão expirada.' };

    const cleanTitle = input.title.trim();
    if (!cleanTitle) {
      return { ok: false, status: 400, error: 'Descreva qual material precisa ser preparado.' };
    }

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('phase')
      .eq('id', input.projectId)
      .eq('organization_id', input.organizationId)
      .maybeSingle();

    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };
    if (proj.phase === 'aprovado') {
      return {
        ok: false,
        status: 423,
        error: 'Material finalizado e protegido. Reabra o projeto para solicitar novos materiais.',
      };
    }

    const { data, error } = await supabase.rpc('create_studio_material_request_and_task', {
      p_organization_id: input.organizationId,
      p_project_id: input.projectId,
      p_target_subteam_id: input.targetSubteamId || null,
      p_title: cleanTitle,
      p_description: input.description?.trim() || null,
      p_urgency: input.urgency || 'normal',
      p_due_date: input.dueDate || null,
      p_assigned_user_id: input.assignedUserId || null,
    });

    if (error) {
      return { ok: false, status: 500, error: error.message };
    }

    const payload = (data || {}) as { request_id?: string; task_id?: string };
    return {
      ok: true,
      status: 200,
      requestId: payload.request_id,
      taskId: payload.task_id,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao criar pedido de material.',
    };
  }
}

export async function transitionStudioProjectPhaseAction(input: {
  projectId: string;
  targetPhase: StudioProjectPhase;
  notes?: string;
}): Promise<{ ok: boolean; error?: string; project?: StudioProject }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('*')
      .eq('id', input.projectId)
      .maybeSingle();

    if (!proj) return { ok: false, error: 'Projeto não encontrado.' };

    const { data: org } = await supabase
      .from('organizations')
      .select('require_idea_approval')
      .eq('id', proj.organization_id)
      .maybeSingle();

    const caps = await computeCapabilitiesForProject(
      supabase,
      proj.organization_id,
      user.id,
      proj as StudioProject
    );

    const transitionCheck = validateStudioPhaseTransition({
      currentPhase: proj.phase as StudioProjectPhase,
      archivedFromPhase: (proj.archived_from_phase || null) as Exclude<StudioProjectPhase, 'arquivado'> | null,
      targetPhase: input.targetPhase,
      skipPhases: Array.isArray(proj.skip_phases) ? proj.skip_phases : [],
      requireIdeaApproval: Boolean(org?.require_idea_approval),
      notes: input.notes,
      capabilities: caps,
    });

    if (!transitionCheck.ok || !transitionCheck.resolvedTargetPhase) {
      return { ok: false, error: transitionCheck.error || 'Transição de fase não permitida.' };
    }

    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {
      phase: transitionCheck.resolvedTargetPhase,
      updated_at: now,
    };
    const approvalGate = transitionCheck.approvalGate ?? null;
    const approvalDecision = transitionCheck.approvalDecision ?? null;

    if (transitionCheck.direction === 'archive') {
      patch.archived_from_phase = proj.phase === 'arquivado' ? proj.archived_from_phase : proj.phase;
    } else if (transitionCheck.direction === 'unarchive') {
      patch.archived_from_phase = null;
    }

    if (transitionCheck.markScriptApproved) {
      patch.script_approved_at = now;
      patch.script_approved_by = user.id;
    }
    if (transitionCheck.resetScriptApproval) {
      patch.script_approved_at = null;
      patch.script_approved_by = null;
    }
    if (transitionCheck.markFinalApproved) {
      patch.final_approved_at = now;
      patch.final_approved_by = user.id;
    }
    if (transitionCheck.resetFinalApproval) {
      patch.final_approved_at = null;
      patch.final_approved_by = null;
    }

    const { data: updated, error } = await supabase
      .from('studio_projects')
      .update(patch)
      .eq('id', input.projectId)
      .select('*')
      .single();

    if (error || !updated) {
      return { ok: false, error: error?.message || 'Erro ao transicionar fase do projeto.' };
    }

    if (approvalGate && approvalDecision) {
      await supabase.from('studio_project_approvals').insert({
        project_id: input.projectId,
        gate: approvalGate,
        decision: approvalDecision,
        decided_by: user.id,
        notes_markdown: input.notes?.trim() || null,
      });
    }

    if (transitionCheck.resolvedTargetPhase === 'elaboracao') {
      await syncUntouchedPhase2DocsFromIdea(supabase, updated as StudioProject, user.id).catch(() => false);
    }

    revalidatePath('/labdiv');
    return { ok: true, project: updated as StudioProject };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao atualizar fase.',
    };
  }
}

export async function saveProjectCanvasAction(input: {
  projectId: string;
  expectedCanvasVersion: number;
  aspectRatio: AspectRatioKey;
  slides: StudioSlide[];
  forceOverwrite?: boolean;
}): Promise<{ ok: boolean; status?: number; error?: string; canvasVersion?: number }> {
  try {
    const supabase = await createClient();
    const { data: proj } = await supabase
      .from('studio_projects')
      .select('phase, canvas_version')
      .eq('id', input.projectId)
      .maybeSingle();

    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };
    if (proj.phase === 'aprovado') {
      return {
        ok: false,
        status: 423,
        error: 'Canvas travado após aprovação final. Reabra o projeto para editar slides.',
      };
    }

    if (!input.forceOverwrite && proj.canvas_version !== input.expectedCanvasVersion) {
      return {
        ok: false,
        status: 409,
        error: `Conflito de edição: o servidor já está na versão v${proj.canvas_version}.`,
        canvasVersion: proj.canvas_version,
      };
    }

    const nextVersion = proj.canvas_version + 1;
    let query = supabase
      .from('studio_projects')
      .update({
        canvas_aspect_ratio: input.aspectRatio,
        canvas_payload: { slides: input.slides, updatedAt: new Date().toISOString() },
        canvas_version: nextVersion,
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.projectId);

    if (!input.forceOverwrite) {
      query = query.eq('canvas_version', input.expectedCanvasVersion);
    }

    const { data, error } = await query.select('canvas_version').maybeSingle();
    if (error) return { ok: false, status: 500, error: error.message };
    if (!data) {
      return {
        ok: false,
        status: 409,
        error: 'Conflito simultâneo ao salvar Canvas. Tente novamente.',
      };
    }

    return { ok: true, canvasVersion: data.canvas_version };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao salvar Canvas do projeto.',
    };
  }
}

export async function saveProjectHubPostAction(input: {
  projectId: string;
  hubChannel: StudioHubChannel;
  hubPostMetadata: Record<string, unknown>;
}): Promise<{ ok: boolean; status?: number; error?: string; project?: StudioProject }> {
  try {
    const supabase = await createClient();
    const { data: proj } = await supabase
      .from('studio_projects')
      .select('id, phase')
      .eq('id', input.projectId)
      .maybeSingle();

    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };
    if (proj.phase === 'aprovado') {
      return {
        ok: false,
        status: 423,
        error: 'Material aprovado e protegido (423). Reabra o projeto antes de editar o post HUB.',
      };
    }

    const { data, error } = await supabase
      .from('studio_projects')
      .update({
        hub_channel: input.hubChannel,
        hub_post_metadata: input.hubPostMetadata,
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.projectId)
      .select('*')
      .maybeSingle();

    if (error) {
      if (error.code === 'P0423' || error.message?.includes('423')) {
        return { ok: false, status: 423, error: error.message };
      }
      return { ok: false, status: 500, error: error.message };
    }

    return { ok: true, project: data as StudioProject };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao salvar rascunho de post HUB.',
    };
  }
}

export async function saveProjectVideoTimelineAction(input: {
  projectId: string;
  expectedVideoVersion: number;
  timelinePayload: Record<string, unknown>;
  forceOverwrite?: boolean;
}): Promise<{ ok: boolean; status?: number; error?: string; videoTimelineVersion?: number }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Autenticação necessária.' };

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('phase, video_timeline_version')
      .eq('id', input.projectId)
      .maybeSingle();

    if (!proj) return { ok: false, status: 404, error: 'Projeto não encontrado.' };
    if (proj.phase === 'aprovado') {
      return {
        ok: false,
        status: 423,
        error: 'Timeline de vídeo travada após aprovação final (P7-A). Reabra o projeto para editar.',
      };
    }

    const currentVersion = Number(proj.video_timeline_version ?? 1);
    if (!input.forceOverwrite && currentVersion !== input.expectedVideoVersion) {
      return {
        ok: false,
        status: 409,
        error: `Conflito de edição: a timeline no servidor já está na versão v${currentVersion}.`,
        videoTimelineVersion: currentVersion,
      };
    }

    const nextVersion = currentVersion + 1;
    let query = supabase
      .from('studio_projects')
      .update({
        video_timeline_payload: input.timelinePayload,
        video_timeline_version: nextVersion,
        updated_at: new Date().toISOString(),
      })
      .eq('id', input.projectId);

    if (!input.forceOverwrite) {
      query = query.eq('video_timeline_version', input.expectedVideoVersion);
    }

    const { data, error } = await query.select('video_timeline_version').maybeSingle();
    if (error) return { ok: false, status: 500, error: error.message };
    if (!data) {
      return {
        ok: false,
        status: 409,
        error: 'Conflito simultâneo ao salvar timeline de vídeo. Tente novamente.',
      };
    }

    return { ok: true, videoTimelineVersion: Number(data.video_timeline_version ?? nextVersion) };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao salvar timeline de vídeo.',
    };
  }
}

export async function issueVideoProjectMediaSessionAction(input: {
  organizationId: string;
  clipPaths?: string[];
}): Promise<{
  ok: boolean;
  serverUrl?: string;
  writeTicket?: string;
  writeExpiresAt?: number;
  canWriteOrgVault?: boolean;
  refreshedStreams?: Record<string, { streamUrl: string; expiresAt: number }>;
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Autenticação necessária.' };

    const orgSession = await issueOrganizationVaultSession(supabase, user.id, input.organizationId);
    const serverUrl = orgSession.serverUrl || getEdgeStorageServerUrl();
    const refreshedStreams: Record<string, { streamUrl: string; expiresAt: number }> = {};

    const uniquePaths = Array.from(
      new Set(
        (input.clipPaths || [])
          .map((p) => normalizeOrgDrivePath(p))
          .filter((p) => Boolean(p) && isSafeOrgDrivePath(p))
      )
    ).slice(0, 40);

    for (const relPath of uniquePaths) {
      const signed = signEdgeTenantTicket({
        userId: user.id,
        scopeType: 'org',
        orgSlug: orgSession.orgSlug,
        organizationId: input.organizationId,
        role: 'member',
        purpose: 'share',
        allowedPaths: [relPath],
        readOnly: true,
        allowDownload: true,
        ttlMs: 4 * 60 * 60 * 1000,
      });
      refreshedStreams[relPath] = {
        streamUrl: buildTenantStreamUrl(relPath, signed.ticket, {
          serverUrl,
          download: false,
        }),
        expiresAt: signed.expiresAt,
      };
    }

    return {
      ok: true,
      serverUrl,
      writeTicket: orgSession.vaultTicket.ticket,
      writeExpiresAt: orgSession.vaultTicket.expiresAt,
      canWriteOrgVault: orgSession.canWriteOrgVault,
      refreshedStreams,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao emitir sessão de mídia de vídeo.',
    };
  }
}

export interface StudioCanvasBranchRow {
  id: string;
  project_id: string;
  branch_name: string;
  is_main: boolean;
  owner_user_id: string | null;
  canvas_aspect_ratio: AspectRatioKey;
  canvas_payload: { slides?: StudioSlide[]; updatedAt?: string };
  revision: number;
  last_saved_by: string | null;
  updated_at: string;
}

export async function listCanvasBranchesAction(projectId: string): Promise<{
  ok: boolean;
  branches: StudioCanvasBranchRow[];
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('studio_project_canvas_branches')
      .select('id, project_id, branch_name, is_main, owner_user_id, canvas_aspect_ratio, canvas_payload, revision, last_saved_by, updated_at')
      .eq('project_id', projectId)
      .order('is_main', { ascending: false })
      .order('updated_at', { ascending: false });

    if (error) {
      return { ok: false, branches: [], error: error.message };
    }
    return { ok: true, branches: (data || []) as StudioCanvasBranchRow[] };
  } catch (err: unknown) {
    return {
      ok: false,
      branches: [],
      error: err instanceof Error ? err.message : 'Erro ao listar branches de canvas.',
    };
  }
}

export async function createPersonalCanvasBranchAction(projectId: string): Promise<{
  ok: boolean;
  branch?: StudioCanvasBranchRow;
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Não autenticado.' };

    // Verifica se já existe branch pessoal deste usuário
    const { data: existing } = await supabase
      .from('studio_project_canvas_branches')
      .select('id, project_id, branch_name, is_main, owner_user_id, canvas_aspect_ratio, canvas_payload, revision, last_saved_by, updated_at')
      .eq('project_id', projectId)
      .eq('owner_user_id', user.id)
      .eq('is_main', false)
      .maybeSingle();

    if (existing) {
      return { ok: true, branch: existing as StudioCanvasBranchRow };
    }

    // Busca main para clonar estado inicial
    const { data: mainBranch } = await supabase
      .from('studio_project_canvas_branches')
      .select('canvas_aspect_ratio, canvas_payload')
      .eq('project_id', projectId)
      .eq('is_main', true)
      .maybeSingle();

    const { data: proj } = await supabase
      .from('studio_projects')
      .select('canvas_aspect_ratio, canvas_payload')
      .eq('id', projectId)
      .maybeSingle();

    const rawHandle = (user.email?.split('@')[0] || user.id.slice(0, 8)).replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
    const branchName = `user/${rawHandle || user.id.slice(0, 8)}`;

    const { data: created, error } = await supabase
      .from('studio_project_canvas_branches')
      .insert({
        project_id: projectId,
        branch_name: branchName,
        is_main: false,
        owner_user_id: user.id,
        canvas_aspect_ratio: mainBranch?.canvas_aspect_ratio || proj?.canvas_aspect_ratio || '1:1',
        canvas_payload: mainBranch?.canvas_payload || proj?.canvas_payload || { slides: [] },
        revision: 1,
        last_saved_by: user.id,
      })
      .select('id, project_id, branch_name, is_main, owner_user_id, canvas_aspect_ratio, canvas_payload, revision, last_saved_by, updated_at')
      .single();

    if (error) return { ok: false, error: error.message };
    await syncStudioBranchVaultMirror(supabase, user.id, projectId, branchName, 'upsert').catch(() => null);
    return { ok: true, branch: created as StudioCanvasBranchRow };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao criar branch pessoal.',
    };
  }
}

export async function saveCanvasBranchAction(input: {
  projectId: string;
  branchId: string;
  expectedRevision: number;
  aspectRatio: AspectRatioKey;
  slides: StudioSlide[];
  forceOverwrite?: boolean;
}): Promise<{
  ok: boolean;
  status?: number;
  revision?: number;
  updatedAt?: string;
  lastSavedBy?: string | null;
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false, status: 401, error: 'Não autenticado.' };

    const { data: branch } = await supabase
      .from('studio_project_canvas_branches')
      .select('id, is_main, revision, last_saved_by')
      .eq('id', input.branchId)
      .eq('project_id', input.projectId)
      .maybeSingle();

    if (!branch) return { ok: false, status: 404, error: 'Branch de canvas não encontrada.' };

    if (!input.forceOverwrite && branch.revision !== input.expectedRevision) {
      return {
        ok: false,
        status: 409,
        revision: branch.revision,
        lastSavedBy: branch.last_saved_by,
        error: `Conflito de revisão: servidor na v${branch.revision}.`,
      };
    }

    const nextRevision = (branch.revision || 1) + 1;
    const nowIso = new Date().toISOString();
    let query = supabase
      .from('studio_project_canvas_branches')
      .update({
        canvas_aspect_ratio: input.aspectRatio,
        canvas_payload: { slides: input.slides, updatedAt: nowIso },
        revision: nextRevision,
        last_saved_by: user.id,
        updated_at: nowIso,
      })
      .eq('id', input.branchId)
      .eq('project_id', input.projectId);

    if (!input.forceOverwrite) {
      query = query.eq('revision', input.expectedRevision);
    }

    const { data: updated, error } = await query.select('revision, updated_at, last_saved_by').maybeSingle();
    if (error) return { ok: false, status: 500, error: error.message };
    if (!updated) {
      return { ok: false, status: 409, error: 'Conflito simultâneo ao salvar branch.' };
    }

    // Se salvou na main, mantém studio_projects sincronizado
    if (branch.is_main) {
      await supabase
        .from('studio_projects')
        .update({
          canvas_aspect_ratio: input.aspectRatio,
          canvas_payload: { slides: input.slides, updatedAt: nowIso },
          canvas_version: updated.revision,
          updated_at: nowIso,
        })
        .eq('id', input.projectId);
    }

    return {
      ok: true,
      revision: updated.revision,
      updatedAt: updated.updated_at,
      lastSavedBy: updated.last_saved_by,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 500,
      error: err instanceof Error ? err.message : 'Erro ao salvar branch de canvas.',
    };
  }
}

export async function mergeCanvasBranchToMainAction(input: {
  projectId: string;
  branchId: string;
}): Promise<{ ok: boolean; revision?: number; error?: string }> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Não autenticado.' };

    const { data: source } = await supabase
      .from('studio_project_canvas_branches')
      .select('branch_name, canvas_aspect_ratio, canvas_payload')
      .eq('id', input.branchId)
      .eq('project_id', input.projectId)
      .maybeSingle();

    if (!source) return { ok: false, error: 'Branch de origem não encontrada.' };

    const { data: mainBranch } = await supabase
      .from('studio_project_canvas_branches')
      .select('id, revision')
      .eq('project_id', input.projectId)
      .eq('is_main', true)
      .maybeSingle();

    const nowIso = new Date().toISOString();
    const nextRevision = (mainBranch?.revision || 1) + 1;

    if (mainBranch) {
      const { error } = await supabase
        .from('studio_project_canvas_branches')
        .update({
          canvas_aspect_ratio: source.canvas_aspect_ratio,
          canvas_payload: source.canvas_payload,
          revision: nextRevision,
          last_saved_by: user.id,
          updated_at: nowIso,
        })
        .eq('id', mainBranch.id);
      if (error) return { ok: false, error: error.message };
    }

    await supabase
      .from('studio_projects')
      .update({
        canvas_aspect_ratio: source.canvas_aspect_ratio,
        canvas_payload: source.canvas_payload,
        canvas_version: nextRevision,
        updated_at: nowIso,
      })
      .eq('id', input.projectId);

    await syncStudioBranchVaultMirror(
      supabase,
      user.id,
      input.projectId,
      source.branch_name || 'main',
      'merge'
    ).catch(() => null);

    revalidatePath('/organizacoes');
    return { ok: true, revision: nextRevision };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao mesclar branch na main.',
    };
  }
}

// ============================================================================
// Pastas do Studio (Pessoal e Organização) + Espelhamento no Cofre
// ============================================================================

export async function listStudioFoldersAction(organizationId: string | null): Promise<{
  ok: boolean;
  folders: StudioProjectFolder[];
  error?: string;
}> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, folders: [], error: 'Sessão expirada.' };

    let query = supabase
      .from('studio_project_folders')
      .select('*')
      .order('name', { ascending: true });

    if (organizationId) {
      query = query.eq('organization_id', organizationId);
    } else {
      query = query.is('organization_id', null).eq('owner_user_id', user.id);
    }

    const { data, error } = await query;
    if (error) return { ok: false, folders: [], error: error.message };
    return { ok: true, folders: (data || []) as StudioProjectFolder[] };
  } catch (err: unknown) {
    return {
      ok: false,
      folders: [],
      error: err instanceof Error ? err.message : 'Erro ao listar pastas.',
    };
  }
}

export async function createStudioFolderAction(input: {
  organizationId: string | null;
  name: string;
  parentFolderId?: string | null;
  dimensao?: string | null;
}): Promise<{ ok: boolean; folder?: StudioProjectFolder; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const cleanName = input.name.trim();
    if (!cleanName) return { ok: false, error: 'Nome da pasta é obrigatório.' };

    const { data: created, error } = await supabase
      .from('studio_project_folders')
      .insert({
        organization_id: input.organizationId ?? null,
        owner_user_id: user.id,
        parent_folder_id: input.parentFolderId || null,
        name: cleanName,
        dimensao: input.dimensao?.trim() || null,
        vault_sync_status: 'pending',
      })
      .select('*')
      .single();

    if (error || !created) {
      return { ok: false, error: error?.message || 'Erro ao criar pasta.' };
    }

    const mirrorRes = await syncStudioFolderVaultMirror(supabase, user.id, created.id).catch(() => null);

    revalidatePath('/studio');
    revalidatePath('/organizacoes');
    return {
      ok: true,
      folder: {
        ...(created as StudioProjectFolder),
        vault_relative_path: mirrorRes?.vaultRelativePath ?? created.vault_relative_path ?? null,
        vault_sync_status: mirrorRes?.vaultSyncStatus ?? created.vault_sync_status ?? 'pending',
      },
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao criar pasta.',
    };
  }
}

export async function updateStudioFolderAction(input: {
  folderId: string;
  name?: string;
  parentFolderId?: string | null;
  dimensao?: string | null;
}): Promise<{ ok: boolean; folder?: StudioProjectFolder; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    if (input.parentFolderId && input.parentFolderId === input.folderId) {
      return { ok: false, error: 'Uma pasta não pode ser movida para dentro de si mesma.' };
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.name !== undefined) {
      const trimmed = input.name.trim();
      if (!trimmed) return { ok: false, error: 'Nome da pasta não pode ficar vazio.' };
      patch.name = trimmed;
    }
    if (input.parentFolderId !== undefined) patch.parent_folder_id = input.parentFolderId || null;
    if (input.dimensao !== undefined) patch.dimensao = input.dimensao?.trim() || null;

    const { data: updated, error } = await supabase
      .from('studio_project_folders')
      .update(patch)
      .eq('id', input.folderId)
      .select('*')
      .single();

    if (error || !updated) {
      return { ok: false, error: error?.message || 'Erro ao atualizar pasta.' };
    }

    const folderObj = updated as StudioProjectFolder;
    if (input.name !== undefined || input.parentFolderId !== undefined) {
      const mirrorRes = await syncStudioFolderVaultMirror(supabase, user.id, folderObj.id).catch(() => null);
      if (mirrorRes) {
        folderObj.vault_relative_path = mirrorRes.vaultRelativePath;
        folderObj.vault_sync_status = mirrorRes.vaultSyncStatus;
      }
      // Atualiza caminhos dos projetos diretamente nesta pasta no banco
      const { data: childProjects } = await supabase
        .from('studio_projects')
        .select('id')
        .eq('folder_id', folderObj.id);
      for (const cp of childProjects || []) {
        await syncStudioProjectVaultMirror(supabase, user.id, cp.id).catch(() => null);
      }
    }

    revalidatePath('/studio');
    revalidatePath('/organizacoes');
    return { ok: true, folder: folderObj };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao atualizar pasta.',
    };
  }
}

export async function deleteStudioFolderAction(
  folderId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: 'Sessão expirada.' };

    const { data: existing } = await supabase
      .from('studio_project_folders')
      .select('id, organization_id, vault_relative_path')
      .eq('id', folderId)
      .maybeSingle();

    if (!existing) return { ok: false, error: 'Pasta não encontrada.' };

    // Não-destrutivo: move para .trash/ no Cofre
    if (existing.vault_relative_path) {
      await trashStudioVaultPath(
        supabase,
        user.id,
        existing.organization_id ?? null,
        existing.vault_relative_path
      ).catch(() => null);
    }

    const { error } = await supabase
      .from('studio_project_folders')
      .delete()
      .eq('id', folderId);

    if (error) return { ok: false, error: error.message };

    revalidatePath('/studio');
    revalidatePath('/organizacoes');
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao excluir pasta.',
    };
  }
}

export async function moveStudioProjectToFolderAction(input: {
  projectId: string;
  folderId: string | null;
}): Promise<{ ok: boolean; project?: StudioProject; error?: string }> {
  const res = await updateStudioProjectMetaAction({
    projectId: input.projectId,
    folderId: input.folderId,
  });
  return { ok: res.ok, project: res.project, error: res.error };
}

export async function reconcilePendingStudioVaultAction(
  organizationId: string | null
): Promise<{ ok: boolean; reconciledFolders: number; reconciledProjects: number }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, reconciledFolders: 0, reconciledProjects: 0 };

  let fQuery = supabase
    .from('studio_project_folders')
    .select('id')
    .eq('vault_sync_status', 'pending');
  let pQuery = supabase
    .from('studio_projects')
    .select('id')
    .eq('vault_sync_status', 'pending');

  if (organizationId) {
    fQuery = fQuery.eq('organization_id', organizationId);
    pQuery = pQuery.eq('organization_id', organizationId);
  } else {
    fQuery = fQuery.is('organization_id', null).eq('owner_user_id', user.id);
    pQuery = pQuery.is('organization_id', null).eq('created_by', user.id);
  }

  const [fRes, pRes] = await Promise.all([fQuery, pQuery]);
  let reconciledFolders = 0;
  let reconciledProjects = 0;

  for (const f of fRes.data || []) {
    const r = await syncStudioFolderVaultMirror(supabase, user.id, f.id).catch(() => null);
    if (r?.vaultSyncStatus === 'synced') reconciledFolders++;
  }
  for (const p of pRes.data || []) {
    const r = await syncStudioProjectVaultMirror(supabase, user.id, p.id).catch(() => null);
    if (r?.vaultSyncStatus === 'synced') reconciledProjects++;
  }

  return { ok: true, reconciledFolders, reconciledProjects };
}


