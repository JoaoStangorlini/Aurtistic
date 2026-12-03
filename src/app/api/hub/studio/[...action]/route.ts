// Este programa é um software livre (Licença AGPLv3)
import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { verifyHubSsoTicket, type HubSsoPayload } from '@/lib/hub-sso';
import {
  resolveHubBaseUrl,
  resolveHubSharedSecret,
  signHubS2SHeaders,
  signStudioPublishToken,
} from '@/lib/studio/hub-post-bridge';
import {
  PRIMARY_ADMIN_UUID,
  getEdgeStorageServerUrl,
  issueOrganizationVaultSession,
  issueUserStorageSession,
  resolveEdgeHmacSecret,
  signEdgeTenantTicket,
} from '@/lib/edge-ticket';
import { buildTenantStreamUrl, buildTenantThumbUrl } from '@/lib/edge-urls';
import { isAllowedStudioProxyAction } from '@/lib/studio/union-contracts';
import { listVaultFolderForUser } from '@/lib/studio/vault-folder-service';
import { computeCapabilitiesForProject } from '@/app/(dashboard)/organizacoes/studio-projects-actions';
import {
  generateCaptionMarkdownFromMethodology,
  generatePublicProposalMarkdown,
  generateScriptMarkdownFromMethodology,
  hasMeaningfulMethodology,
  parseProjectMethodology,
  type StudioMethodologyDimensionDefinition,
} from '@/lib/studio/methodology-schema';
import { syncUntouchedPhase2DocsFromIdea } from '@/lib/studio/sync-stage2-from-idea';
import { validateStudioPhaseTransition } from '@/lib/studio/phase-transitions';
import { buildDefaultLatexTemplate } from '@/lib/studio/latex-document';
import { evaluateProposalSync } from '@/lib/studio/proposta-sync';
import { sanitizeDraftForStorage } from '@/lib/studio/studio-idb';
import {
  ORG_DRIVE_PATHS,
  isSafeOrgDrivePath,
  normalizeOrgDrivePath,
  sanitizeStudioFolderSlug,
} from '@/lib/studio/org-drive-paths';
import { stripStudioBlockMeta, type HubChannel, type HubContentBlock } from '@/lib/studio/hub-methodology-kit';
import { isExcludedHubOrgSlugOrName, resolveLinkedAurtisticUser } from '@/lib/hub-user-resolution';
import { isUuid } from '@/lib/validators';
import type {
  StudioDocumentBranch,
  StudioDocumentCommit,
  StudioDocumentKind,
  StudioMethodologyDimensionRow,
  StudioProject,
  StudioProjectApproval,
  StudioProjectComment,
  StudioProjectDocument,
  StudioProjectPhase,
  StudioProjectSummary,
  StudioProjectType,
  StudioPublishAuditEntry,
} from '@/types/studio-projects';
import type { OrganizationMember, OrganizationSubteam } from '@/types/organizations';
import type { StudioDraft, StudioImageLayer } from '@/components/organizacoes/studio/types';

export const dynamic = 'force-dynamic';

const MAX_HUB_MEDIA_BYTES = 250 * 1024 * 1024;
const STUDIO_PENDING_TAG = 'studio_draft_pending';
const CLOUDINARY_FOLDER = 'assets/submissions';

type AdminSupabase = NonNullable<ReturnType<typeof createAdminClient>>;

function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function getCandidateSecrets(): string[] {
  const list = [
    process.env.HUB_SSO_SECRET,
    process.env.ADMIN_SECRET_KEY,
    process.env.EDGE_HMAC_SECRET,
    resolveHubSharedSecret(),
    resolveEdgeHmacSecret(),
  ]
    .map((s) => (s ? String(s).trim() : ''))
    .filter((s) => s.length >= 8);
  return Array.from(new Set(list));
}

function verifyS2SRequest(req: Request, rawBody: string): boolean {
  const secrets = getCandidateSecrets();
  const authHeader = req.headers.get('authorization') || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const hubSig = (req.headers.get('x-hub-signature') || '').trim();
  const ts = (req.headers.get('x-hub-sso-timestamp') || req.headers.get('x-edge-timestamp') || '').trim();
  const tsSig = (req.headers.get('x-hub-sso-signature') || req.headers.get('x-edge-signature') || '').trim();

  for (const secret of secrets) {
    if (bearer && timingSafeEqualStr(bearer, secret)) return true;
    if (hubSig) {
      const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
      if (timingSafeEqualStr(hubSig, expectedHex)) return true;
    }
    if (ts && tsSig) {
      const tsNum = Number(ts);
      const tsMs = tsNum < 1e12 ? tsNum * 1000 : tsNum;
      if (!Number.isNaN(tsMs) && Math.abs(Date.now() - tsMs) <= 5 * 60 * 1000) {
        const expectedTsHex = crypto.createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
        if (timingSafeEqualStr(tsSig, expectedTsHex)) return true;
      }
    }
  }
  return false;
}

function isBinaryOrMultipartContentType(contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('multipart/form-data')) return true;
  if (ct.includes('application/octet-stream')) return true;
  if (ct.startsWith('image/') || ct.startsWith('video/') || ct.startsWith('audio/')) return true;
  return false;
}

async function resolveHubSsoUserId(
  admin: AdminSupabase,
  req: Request,
  rawBody: string,
  body: Record<string, unknown>
): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  userId?: string;
  email?: string;
  fullName?: string;
  ssoPayload?: HubSsoPayload | null;
}> {
  const s2sOk = verifyS2SRequest(req, rawBody);
  const rawTicket = String(
    req.headers.get('x-hub-sso-ticket') || body.ticket || body.ssoTicket || ''
  ).trim();

  let ssoPayload: HubSsoPayload | null = null;
  if (rawTicket) {
    for (const secret of getCandidateSecrets()) {
      const res = verifyHubSsoTicket(rawTicket, secret);
      if (res.valid && res.payload) {
        ssoPayload = res.payload;
        break;
      }
    }
    if (!ssoPayload) {
      return { ok: false, status: 401, error: 'Ticket SSO inválido ou expirado.' };
    }
  }

  if (!s2sOk && !ssoPayload) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return { ok: false, status: 401, error: 'Autenticação S2S ou sessão necessária.' };
    }
    return {
      ok: true,
      userId: user.id,
      email: user.email || '',
      fullName: String(user.user_metadata?.full_name || user.email || ''),
      ssoPayload: null,
    };
  }

  if (ssoPayload) {
    const resolved = await resolveLinkedAurtisticUser(admin, {
      hubUserId: ssoPayload.hubUserId || null,
      email: ssoPayload.email || null,
    });
    if (resolved) {
      return {
        ok: true,
        userId: resolved.userId,
        email: resolved.email,
        fullName: ssoPayload.fullName || resolved.fullName,
        ssoPayload,
      };
    }
    return { ok: false, status: 401, error: 'Usuário do ticket SSO não vinculado no Aurtistic.' };
  }

  // S2S autenticado sem ticket: aceita aurtisticUserId explícito ou email
  const explicitUserId = typeof body.aurtisticUserId === 'string' ? body.aurtisticUserId.trim() : '';
  if (explicitUserId && isUuid(explicitUserId)) {
    const { data: userRes } = await admin.auth.admin.getUserById(explicitUserId);
    if (userRes?.user) {
      return {
        ok: true,
        userId: userRes.user.id,
        email: userRes.user.email || '',
        fullName: String(userRes.user.user_metadata?.full_name || userRes.user.email || ''),
        ssoPayload: null,
      };
    }
  }

  const bodyEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (bodyEmail) {
    const { data: listData } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const matched = listData?.users?.find((u) => u.email?.toLowerCase().trim() === bodyEmail);
    if (matched) {
      return {
        ok: true,
        userId: matched.id,
        email: matched.email || bodyEmail,
        fullName: String(matched.user_metadata?.full_name || bodyEmail),
        ssoPayload: null,
      };
    }
  }

  return { ok: false, status: 401, error: 'Identificação do usuário ausente.' };
}

async function assertOrgMember(
  admin: AdminSupabase,
  orgId: string,
  userId: string
): Promise<{ ok: boolean; isOwner?: boolean }> {
  if (!orgId || !userId) return { ok: false };
  if (userId === PRIMARY_ADMIN_UUID) return { ok: true, isOwner: true };

  const [orgRes, memRes] = await Promise.all([
    admin.from('organizations').select('owner_user_id').eq('id', orgId).maybeSingle(),
    admin
      .from('organization_members')
      .select('id')
      .eq('organization_id', orgId)
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  const isOwner = Boolean(orgRes.data?.owner_user_id && orgRes.data.owner_user_id === userId);
  if (isOwner || memRes.data?.id) {
    return { ok: true, isOwner };
  }
  return { ok: false };
}

async function resolveOrgIdFromInput(
  admin: AdminSupabase,
  input: Record<string, unknown>
): Promise<{ id: string; slug: string; name: string } | null> {
  const orgId = typeof input.organizationId === 'string' ? input.organizationId.trim() : '';
  const orgSlug = typeof input.orgSlug === 'string' ? input.orgSlug.trim() : '';
  if (orgId && isUuid(orgId)) {
    const { data } = await admin
      .from('organizations')
      .select('id, slug, name')
      .eq('id', orgId)
      .maybeSingle();
    if (data && !isExcludedHubOrgSlugOrName(data.slug, data.name)) return data;
  }
  if (orgSlug && orgSlug.toLowerCase() !== 'personal' && !isExcludedHubOrgSlugOrName(orgSlug)) {
    const { data } = await admin
      .from('organizations')
      .select('id, slug, name')
      .ilike('slug', orgSlug)
      .maybeSingle();
    if (data && !isExcludedHubOrgSlugOrName(data.slug, data.name)) return data;
  }
  return null;
}

function signCloudinaryLocally(params: { folder: string; tags: string; timestamp: number }) {
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) return null;

  const toSign = `folder=${params.folder}&tags=${params.tags}&timestamp=${params.timestamp}${apiSecret}`;
  const signature = crypto.createHash('sha1').update(toSign).digest('hex');

  return {
    cloudName,
    apiKey,
    signature,
    timestamp: params.timestamp,
    folder: params.folder,
    tags: params.tags,
  };
}

export async function POST(
  req: Request,
  context: { params: Promise<{ action: string[] }> }
) {
  const contentType = req.headers.get('content-type') || '';
  if (isBinaryOrMultipartContentType(contentType)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'Uploads binários ou multipart/form-data não são aceitos no proxy JSON. Envie direto para Edge/Cloudinary.',
      },
      { status: 415 }
    );
  }

  const { action } = await context.params;
  const actionKey = Array.isArray(action) ? action.join('.') : '';
  if (!isAllowedStudioProxyAction(actionKey)) {
    return NextResponse.json(
      { ok: false, error: `Ação "${actionKey}" fora da allowlist do Studio Proxy.` },
      { status: 403 }
    );
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json(
      { ok: false, error: 'Admin client indisponível no servidor.' },
      { status: 503 }
    );
  }

  const rawBody = await req.text();
  let body: Record<string, unknown> = {};
  if (rawBody) {
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ ok: false, error: 'Payload JSON inválido.' }, { status: 400 });
    }
  }

  const auth = await resolveHubSsoUserId(admin, req, rawBody, body);
  if (!auth.ok || !auth.userId) {
    return NextResponse.json({ ok: false, error: auth.error || 'Unauthorized' }, { status: auth.status || 401 });
  }

  const userId = auth.userId;
  const userEmail = auth.email || '';
  const userFullName = auth.fullName || userEmail || 'Membro';

  // Helper de capabilities compatível com computeCapabilitiesForProject
  const capsClient = admin as unknown as Parameters<typeof computeCapabilitiesForProject>[0];

  try {
    switch (actionKey) {
      case 'projects.list': {
        const org = await resolveOrgIdFromInput(admin, {
          organizationId: body.organizationId || body.orgId,
          orgSlug: body.orgSlug,
        });
        const orgId = org?.id || String(body.organizationId || body.orgId || '').trim();
        if (!orgId || !isUuid(orgId)) {
          return NextResponse.json({ ok: false, error: 'organizationId ou orgSlug válido obrigatório.', projects: [] }, { status: 400 });
        }
        const memberCheck = await assertOrgMember(admin, orgId, userId);
        if (!memberCheck.ok) {
          return NextResponse.json({ ok: false, error: 'Sem permissão nesta organização.', projects: [] }, { status: 403 });
        }

        const [projRes, subRes, memRes, caps] = await Promise.all([
          admin
            .from('studio_projects')
            .select('*')
            .eq('organization_id', orgId)
            .order('updated_at', { ascending: false }),
          admin.from('organization_subteams').select('*').eq('organization_id', orgId).order('name'),
          admin.from('organization_members').select('*').eq('organization_id', orgId).order('full_name'),
          computeCapabilitiesForProject(capsClient, orgId, userId, null),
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
            admin
              .from('studio_project_comments')
              .select('project_id')
              .in('project_id', projectIds)
              .eq('status', 'open'),
            admin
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

        return NextResponse.json({
          ok: true,
          organizationId: orgId,
          orgSlug: org?.slug || null,
          projects,
          capabilities: caps,
          subteams,
          members,
        });
      }

      case 'projects.get': {
        const projectId = String(body.projectId || '').trim();
        if (!projectId) return NextResponse.json({ ok: false, error: 'projectId obrigatório.' }, { status: 400 });

        const { data: proj } = await admin
          .from('studio_projects')
          .select('*')
          .eq('id', projectId)
          .maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, error: 'Projeto não encontrado.' }, { status: 404 });

        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) {
          return NextResponse.json({ ok: false, error: 'Sem permissão neste projeto.' }, { status: 403 });
        }

        await syncUntouchedPhase2DocsFromIdea(capsClient, proj as StudioProject, userId).catch(() => false);

        const [orgRes, docsRes, branchesRes, commitsRes, commentsRes, approvalsRes, membersRes, subteamsRes, caps] =
          await Promise.all([
            admin.from('organizations').select('require_idea_approval, name, slug').eq('id', proj.organization_id).maybeSingle(),
            admin.from('studio_project_documents').select('*').eq('project_id', projectId).order('created_at', { ascending: true }),
            admin.from('studio_document_branches').select('*').eq('project_id', projectId).is('deleted_at', null).order('is_main', { ascending: false }).order('created_at', { ascending: true }),
            admin.from('studio_document_commits').select('*, studio_project_documents!inner(project_id)').eq('studio_project_documents.project_id', projectId).order('created_at', { ascending: false }).limit(100),
            admin.from('studio_project_comments').select('*').eq('project_id', projectId).order('created_at', { ascending: false }),
            admin.from('studio_project_approvals').select('*').eq('project_id', projectId).order('created_at', { ascending: false }),
            admin.from('organization_members').select('*').eq('organization_id', proj.organization_id).order('full_name'),
            admin.from('organization_subteams').select('*').eq('organization_id', proj.organization_id).order('name'),
            computeCapabilitiesForProject(capsClient, proj.organization_id, userId, proj as StudioProject),
          ]);

        const members = (membersRes.data || []) as OrganizationMember[];
        const memberByUid = new Map(members.filter((m) => m.user_id).map((m) => [m.user_id!, m]));
        const branches = ((branchesRes.data || []) as StudioDocumentBranch[]).map((b) => ({
          ...b,
          author_name: b.created_by ? memberByUid.get(b.created_by)?.full_name || 'Membro' : 'Membro',
        }));
        const commits = ((commitsRes.data || []) as Array<Record<string, unknown>>).map((c) => ({
          id: c.id,
          document_id: c.document_id,
          branch_id: c.branch_id,
          parent_commit_id: c.parent_commit_id,
          merged_from_branch_id: c.merged_from_branch_id,
          version_number: c.version_number,
          content: c.content,
          commit_message: c.commit_message,
          author_id: c.author_id,
          author_name: c.author_id ? memberByUid.get(String(c.author_id))?.full_name || 'Membro' : 'Membro',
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

        const { data: dimRows } = await admin
          .from('studio_methodology_dimensions')
          .select('*')
          .or(`organization_id.is.null,organization_id.eq.${proj.organization_id}`)
          .eq('is_active', true)
          .order('display_order', { ascending: true });

        const { data: reqRows } = await admin
          .from('organization_requests')
          .select('id, title, description, urgency, status, subteam_id, linked_task_id, delivery_file_path, delivery_notes, created_at, updated_at')
          .eq('organization_id', proj.organization_id)
          .eq('studio_project_id', projectId)
          .order('created_at', { ascending: false })
          .limit(50);

        const { data: auditRows } = await admin
          .from('studio_publish_audit_log')
          .select('*')
          .eq('project_id', projectId)
          .order('created_at', { ascending: false })
          .limit(20);

        return NextResponse.json({
          ok: true,
          project: proj,
          organizationName: orgRes.data?.name || null,
          organizationSlug: orgRes.data?.slug || null,
          parentProject: null,
          derivedProjects: [],
          documents: (docsRes.data || []) as StudioProjectDocument[],
          branches,
          commits,
          comments,
          approvals,
          members,
          subteams: (subteamsRes.data || []) as OrganizationSubteam[],
          methodologyDimensions: (dimRows || []) as StudioMethodologyDimensionRow[],
          materialRequests: reqRows || [],
          publishAudits: (auditRows || []) as StudioPublishAuditEntry[],
          requireIdeaApproval: Boolean(orgRes.data?.require_idea_approval),
          myCapabilities: caps,
        });
      }

      case 'projects.create': {
        const org = await resolveOrgIdFromInput(admin, body);
        const organizationId = org?.id || String(body.organizationId || '').trim();
        const cleanTitle = String(body.title || '').trim();
        if (!organizationId || !isUuid(organizationId) || !cleanTitle) {
          return NextResponse.json({ ok: false, error: 'organizationId (ou orgSlug) e title são obrigatórios.' }, { status: 400 });
        }
        const memberCheck = await assertOrgMember(admin, organizationId, userId);
        if (!memberCheck.ok) {
          return NextResponse.json({ ok: false, error: 'Sem permissão nesta organização.' }, { status: 403 });
        }

        const { data: myMember } = await admin
          .from('organization_members')
          .select('id')
          .eq('organization_id', organizationId)
          .eq('user_id', userId)
          .maybeSingle();

        const projectType = (body.projectType || 'post') as StudioProjectType;
        const initialPhase = (body.initialPhase || 'sugestao') as StudioProjectPhase;
        const objectives = String(body.objectivesMarkdown || '').trim();
        const methodology = String(body.methodologyMarkdown || '').trim();
        const initialScript = String(body.initialScript || '').trim();

        const { data: proj, error } = await admin
          .from('studio_projects')
          .insert({
            organization_id: organizationId,
            subteam_id: (body.subteamId as string) || null,
            created_by: userId,
            owner_member_id: myMember?.id || null,
            script_approver_member_id: (body.scriptApproverMemberId as string) || null,
            visual_approver_member_id: (body.visualApproverMemberId as string) || null,
            title: cleanTitle,
            project_type: projectType,
            phase: initialPhase,
            objectives_markdown: objectives,
            methodology_markdown: methodology,
            canvas_aspect_ratio: body.aspectRatio || '1:1',
            canvas_payload: { slides: Array.isArray(body.slides) ? body.slides : [] },
            parent_project_id: (body.parentProjectId as string) || null,
            derived_from_methodology_version: (body.derivedFromMethodologyVersion as number) ?? null,
          })
          .select('*')
          .single();

        if (error || !proj) {
          return NextResponse.json({ ok: false, error: error?.message || 'Erro ao criar projeto.' }, { status: 400 });
        }

        const parsedSeedDoc = parseProjectMethodology({
          objectives_markdown: objectives,
          methodology_markdown: methodology,
        });
        const hasSeedIdea = hasMeaningfulMethodology(parsedSeedDoc);
        const seedCtx = { title: cleanTitle, projectType };
        const propostaSeed = hasSeedIdea
          ? generatePublicProposalMarkdown(seedCtx, parsedSeedDoc)
          : `# ${cleanTitle}\n\n## Objetivos\n${objectives || 'Descreva os objetivos principais aqui.'}\n\n## Metodologia Proposta\n${methodology || 'Descreva a metodologia de execução.'}`;
        const roteiroSeed =
          initialScript ||
          (hasSeedIdea
            ? generateScriptMarkdownFromMethodology(seedCtx, parsedSeedDoc)
            : `# Roteiro — ${cleanTitle}\n\n## Cena 1 — Abertura\n[VISUAL] Cena inicial.\n[FALA] Texto principal do roteiro.`);
        const legendaSeed = hasSeedIdea
          ? generateCaptionMarkdownFromMethodology(seedCtx, parsedSeedDoc)
          : `${cleanTitle}\n\n#DivulgacaoCientifica`;

        const docsToCreate: Array<{ path: string; kind: StudioDocumentKind; content: string }> =
          projectType === 'latex'
            ? [
                { path: 'main.tex', kind: 'roteiro', content: initialScript || buildDefaultLatexTemplate(cleanTitle) },
                { path: 'proposta.md', kind: 'proposta', content: propostaSeed },
              ]
            : [
                { path: 'proposta.md', kind: 'proposta', content: propostaSeed },
                { path: 'roteiro.md', kind: 'roteiro', content: roteiroSeed },
                { path: 'legenda.md', kind: 'legenda', content: legendaSeed },
              ];

        for (const item of docsToCreate) {
          const { data: docRow } = await admin
            .from('studio_project_documents')
            .insert({ project_id: proj.id, file_path: item.path, doc_kind: item.kind, created_by: userId })
            .select('id')
            .single();
          if (!docRow?.id) continue;
          const { data: brRow } = await admin
            .from('studio_document_branches')
            .insert({
              document_id: docRow.id,
              project_id: proj.id,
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
          const { data: cRow } = await admin
            .from('studio_document_commits')
            .insert({
              document_id: docRow.id,
              branch_id: brRow.id,
              version_number: 1,
              content: item.content,
              commit_message: 'Versão inicial',
              author_id: userId,
              approval_status: 'auto_accepted',
            })
            .select('id')
            .single();
          if (cRow?.id) {
            await admin
              .from('studio_document_branches')
              .update({ base_commit_id: cRow.id, head_commit_id: cRow.id })
              .eq('id', brRow.id);
          }
        }

        return NextResponse.json({ ok: true, project: proj });
      }

      case 'projects.updateMeta': {
        const projectId = String(body.projectId || '').trim();
        if (!projectId) return NextResponse.json({ ok: false, error: 'projectId obrigatório.' }, { status: 400 });

        const { data: existing } = await admin
          .from('studio_projects')
          .select('*')
          .eq('id', projectId)
          .maybeSingle();
        if (!existing) return NextResponse.json({ ok: false, status: 404, error: 'Projeto não encontrado.' }, { status: 404 });

        const memberCheck = await assertOrgMember(admin, existing.organization_id, userId);
        if (!memberCheck.ok) {
          return NextResponse.json({ ok: false, error: 'Sem permissão neste projeto.' }, { status: 403 });
        }
        if (existing.phase === 'aprovado') {
          return NextResponse.json({ ok: false, status: 423, error: 'Material finalizado e protegido (423).' }, { status: 423 });
        }

        const currentVersion = typeof existing.methodology_version === 'number' ? existing.methodology_version : 1;
        if (
          body.expectedMethodologyVersion !== undefined &&
          !body.forceOverwrite &&
          currentVersion !== Number(body.expectedMethodologyVersion)
        ) {
          return NextResponse.json(
            { ok: false, status: 409, error: `Conflito de versão (v${currentVersion}).`, methodologyVersion: currentVersion, serverProject: existing },
            { status: 409 }
          );
        }

        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (typeof body.title === 'string') patch.title = body.title.trim();
        if (body.objectivesMarkdown !== undefined) patch.objectives_markdown = body.objectivesMarkdown;
        if (body.methodologyMarkdown !== undefined) patch.methodology_markdown = body.methodologyMarkdown;
        if (body.targetAudience !== undefined) patch.target_audience = body.targetAudience ? String(body.targetAudience).trim() : null;
        if (body.summary !== undefined) patch.summary = body.summary ? String(body.summary).trim() : null;
        if (body.hubChannel !== undefined) patch.hub_channel = body.hubChannel || null;
        if (body.subteamId !== undefined) patch.subteam_id = body.subteamId || null;
        if (body.scriptApproverMemberId !== undefined) patch.script_approver_member_id = body.scriptApproverMemberId || null;
        if (body.visualApproverMemberId !== undefined) patch.visual_approver_member_id = body.visualApproverMemberId || null;
        if (body.methodologyJson !== undefined) {
          patch.methodology_json = body.methodologyJson;
          patch.methodology_version = currentVersion + 1;
        }

        const { data: updated, error } = await admin
          .from('studio_projects')
          .update(patch)
          .eq('id', projectId)
          .select('*')
          .single();

        if (error || !updated) {
          return NextResponse.json({ ok: false, error: error?.message || 'Erro ao atualizar projeto.' }, { status: 400 });
        }
        await syncUntouchedPhase2DocsFromIdea(capsClient, updated as StudioProject, userId).catch(() => false);
        return NextResponse.json({ ok: true, project: updated, methodologyVersion: updated.methodology_version });
      }

      case 'projects.transitionPhase': {
        const projectId = String(body.projectId || '').trim();
        const targetPhase = (body.targetPhase || body.nextPhase) as StudioProjectPhase;
        if (!projectId || !targetPhase) {
          return NextResponse.json({ ok: false, error: 'projectId e targetPhase obrigatórios.' }, { status: 400 });
        }

        const { data: proj } = await admin
          .from('studio_projects')
          .select('*')
          .eq('id', projectId)
          .maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, error: 'Projeto não encontrado.' }, { status: 404 });

        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) {
          return NextResponse.json({ ok: false, error: 'Sem permissão neste projeto.' }, { status: 403 });
        }

        const [{ data: org }, caps] = await Promise.all([
          admin.from('organizations').select('require_idea_approval').eq('id', proj.organization_id).maybeSingle(),
          computeCapabilitiesForProject(capsClient, proj.organization_id, userId, proj as StudioProject),
        ]);

        const transitionCheck = validateStudioPhaseTransition({
          currentPhase: proj.phase as StudioProjectPhase,
          archivedFromPhase: (proj.archived_from_phase || null) as Exclude<StudioProjectPhase, 'arquivado'> | null,
          targetPhase,
          skipPhases: Array.isArray(proj.skip_phases) ? proj.skip_phases : [],
          requireIdeaApproval: Boolean(org?.require_idea_approval),
          notes: typeof body.notes === 'string' ? body.notes : undefined,
          capabilities: caps,
        });

        if (!transitionCheck.ok || !transitionCheck.resolvedTargetPhase) {
          return NextResponse.json({ ok: false, error: transitionCheck.error || 'Transição não permitida.' }, { status: 403 });
        }

        const now = new Date().toISOString();
        const patch: Record<string, unknown> = { phase: transitionCheck.resolvedTargetPhase, updated_at: now };
        if (transitionCheck.direction === 'archive') {
          patch.archived_from_phase = proj.phase === 'arquivado' ? proj.archived_from_phase : proj.phase;
        } else if (transitionCheck.direction === 'unarchive') {
          patch.archived_from_phase = null;
        }
        if (transitionCheck.markScriptApproved) {
          patch.script_approved_at = now;
          patch.script_approved_by = userId;
        }
        if (transitionCheck.resetScriptApproval) {
          patch.script_approved_at = null;
          patch.script_approved_by = null;
        }
        if (transitionCheck.markFinalApproved) {
          patch.final_approved_at = now;
          patch.final_approved_by = userId;
        }
        if (transitionCheck.resetFinalApproval) {
          patch.final_approved_at = null;
          patch.final_approved_by = null;
        }

        const { data: updated, error } = await admin
          .from('studio_projects')
          .update(patch)
          .eq('id', projectId)
          .select('*')
          .single();

        if (error || !updated) {
          return NextResponse.json({ ok: false, error: error?.message || 'Erro ao transicionar fase.' }, { status: 400 });
        }

        if (transitionCheck.approvalGate && transitionCheck.approvalDecision) {
          await admin.from('studio_project_approvals').insert({
            project_id: projectId,
            gate: transitionCheck.approvalGate,
            decision: transitionCheck.approvalDecision,
            decided_by: userId,
            notes_markdown: typeof body.notes === 'string' ? body.notes.trim() || null : null,
          });
        }

        if (transitionCheck.resolvedTargetPhase === 'elaboracao') {
          await syncUntouchedPhase2DocsFromIdea(capsClient, updated as StudioProject, userId).catch(() => false);
        }

        return NextResponse.json({ ok: true, project: updated });
      }

      case 'projects.delete': {
        const projectId = String(body.projectId || '').trim();
        if (!projectId || !isUuid(projectId)) {
          return NextResponse.json({ ok: false, error: 'projectId inválido.' }, { status: 400 });
        }

        const { data: proj } = await admin
          .from('studio_projects')
          .select('id, organization_id, created_by, phase, subteam_id, script_approver_member_id, visual_approver_member_id')
          .eq('id', projectId)
          .maybeSingle();

        if (!proj) {
          return NextResponse.json({ ok: false, error: 'Projeto não encontrado.' }, { status: 404 });
        }

        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) {
          return NextResponse.json({ ok: false, error: 'Sem permissão nesta organização.' }, { status: 403 });
        }

        const caps = await computeCapabilitiesForProject(
          admin as unknown as Awaited<ReturnType<typeof createClient>>,
          proj.organization_id,
          userId,
          proj as StudioProject
        );
        const canDelete =
          userId === PRIMARY_ADMIN_UUID ||
          caps.isOrgOwner ||
          caps.isOrgAdmin ||
          caps.canArchiveProject;

        if (!canDelete) {
          return NextResponse.json({ ok: false, error: 'Sem permissão para excluir este projeto.' }, { status: 403 });
        }
        if (proj.phase === 'aprovado' && userId !== PRIMARY_ADMIN_UUID && !caps.isOrgOwner && !caps.isOrgAdmin) {
          return NextResponse.json(
            { ok: false, error: 'Apenas administradores podem excluir projetos já aprovados.' },
            { status: 403 }
          );
        }

        await admin
          .from('studio_projects')
          .update({ parent_project_id: null })
          .eq('parent_project_id', projectId);

        const { error: delErr } = await admin.from('studio_projects').delete().eq('id', projectId);
        if (delErr) {
          return NextResponse.json({ ok: false, error: delErr.message || 'Falha ao excluir projeto.' }, { status: 400 });
        }

        return NextResponse.json({ ok: true });
      }

      case 'projects.saveCanvas': {
        const projectId = String(body.projectId || '').trim();
        const { data: proj } = await admin
          .from('studio_projects')
          .select('organization_id, phase, canvas_version')
          .eq('id', projectId)
          .maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, status: 404, error: 'Projeto não encontrado.' }, { status: 404 });

        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });
        if (proj.phase === 'aprovado') {
          return NextResponse.json({ ok: false, status: 423, error: 'Canvas travado após aprovação final.' }, { status: 423 });
        }

        const expectedVer = Number(body.expectedCanvasVersion ?? proj.canvas_version);
        if (!body.forceOverwrite && proj.canvas_version !== expectedVer) {
          return NextResponse.json(
            { ok: false, status: 409, error: `Conflito de edição (v${proj.canvas_version}).`, canvasVersion: proj.canvas_version },
            { status: 409 }
          );
        }

        const nextVersion = proj.canvas_version + 1;
        const { data, error } = await admin
          .from('studio_projects')
          .update({
            canvas_aspect_ratio: body.aspectRatio || '1:1',
            canvas_payload: { slides: Array.isArray(body.slides) ? body.slides : [], updatedAt: new Date().toISOString() },
            canvas_version: nextVersion,
            updated_at: new Date().toISOString(),
          })
          .eq('id', projectId)
          .select('canvas_version')
          .maybeSingle();

        if (error || !data) {
          return NextResponse.json({ ok: false, status: 500, error: error?.message || 'Erro ao salvar Canvas.' }, { status: 500 });
        }
        return NextResponse.json({ ok: true, canvasVersion: data.canvas_version });
      }

      case 'projects.saveHubPost': {
        const projectId = String(body.projectId || '').trim();
        const { data: proj } = await admin
          .from('studio_projects')
          .select('id, organization_id, phase')
          .eq('id', projectId)
          .maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, status: 404, error: 'Projeto não encontrado.' }, { status: 404 });

        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });
        if (proj.phase === 'aprovado') {
          return NextResponse.json({ ok: false, status: 423, error: 'Material aprovado e protegido (423).' }, { status: 423 });
        }

        const { data, error } = await admin
          .from('studio_projects')
          .update({
            hub_channel: body.hubChannel || 'fluxo',
            hub_post_metadata: body.hubPostMetadata || {},
            updated_at: new Date().toISOString(),
          })
          .eq('id', projectId)
          .select('*')
          .maybeSingle();
        if (error) return NextResponse.json({ ok: false, status: 500, error: error.message }, { status: 500 });
        return NextResponse.json({ ok: true, project: data });
      }

      case 'projects.saveVideoTimeline': {
        const projectId = String(body.projectId || '').trim();
        const { data: proj } = await admin
          .from('studio_projects')
          .select('organization_id, phase, video_timeline_version')
          .eq('id', projectId)
          .maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, status: 404, error: 'Projeto não encontrado.' }, { status: 404 });

        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });
        if (proj.phase === 'aprovado') {
          return NextResponse.json({ ok: false, status: 423, error: 'Timeline travada após aprovação final (P7-A).' }, { status: 423 });
        }

        const currentVer = Number(proj.video_timeline_version ?? 1);
        const expectedVer = Number(body.expectedVideoVersion ?? currentVer);
        if (!body.forceOverwrite && currentVer !== expectedVer) {
          return NextResponse.json(
            { ok: false, status: 409, error: `Conflito de edição (v${currentVer}).`, videoTimelineVersion: currentVer },
            { status: 409 }
          );
        }

        const nextVer = currentVer + 1;
        const { data, error } = await admin
          .from('studio_projects')
          .update({
            video_timeline_payload: body.timelinePayload || {},
            video_timeline_version: nextVer,
            updated_at: new Date().toISOString(),
          })
          .eq('id', projectId)
          .select('video_timeline_version')
          .maybeSingle();
        if (error || !data) {
          return NextResponse.json({ ok: false, status: 500, error: error?.message || 'Erro ao salvar timeline.' }, { status: 500 });
        }
        return NextResponse.json({ ok: true, videoTimelineVersion: Number(data.video_timeline_version ?? nextVer) });
      }

      case 'projects.issueMediaSession': {
        const org = await resolveOrgIdFromInput(admin, body);
        const organizationId = org?.id || String(body.organizationId || '').trim();
        if (!organizationId || !isUuid(organizationId)) {
          return NextResponse.json({ ok: false, error: 'organizationId ou orgSlug obrigatório.' }, { status: 400 });
        }
        const memberCheck = await assertOrgMember(admin, organizationId, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });

        const orgSession = await issueOrganizationVaultSession(capsClient, userId, organizationId);
        const serverUrl = orgSession.serverUrl || getEdgeStorageServerUrl();
        const refreshedStreams: Record<string, { streamUrl: string; expiresAt: number }> = {};

        const clipPaths = Array.isArray(body.clipPaths) ? (body.clipPaths as string[]) : [];
        const uniquePaths = Array.from(
          new Set(clipPaths.map((p) => normalizeOrgDrivePath(p)).filter((p) => Boolean(p) && isSafeOrgDrivePath(p)))
        ).slice(0, 40);

        for (const relPath of uniquePaths) {
          const signed = signEdgeTenantTicket({
            userId,
            scopeType: 'org',
            orgSlug: orgSession.orgSlug,
            organizationId,
            role: 'member',
            purpose: 'share',
            allowedPaths: [relPath],
            readOnly: true,
            allowDownload: true,
            ttlMs: 4 * 60 * 60 * 1000,
          });
          refreshedStreams[relPath] = {
            streamUrl: buildTenantStreamUrl(relPath, signed.ticket, { serverUrl, download: false }),
            expiresAt: signed.expiresAt,
          };
        }

        return NextResponse.json({
          ok: true,
          serverUrl,
          writeTicket: orgSession.vaultTicket.ticket,
          writeExpiresAt: orgSession.vaultTicket.expiresAt,
          canWriteOrgVault: orgSession.canWriteOrgVault,
          refreshedStreams,
        });
      }

      case 'docs.create': {
        const projectId = String(body.projectId || '').trim();
        const { data: proj } = await admin
          .from('studio_projects')
          .select('organization_id, phase, project_type, title')
          .eq('id', projectId)
          .maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, status: 404, error: 'Projeto não encontrado.' }, { status: 404 });

        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });
        if (proj.phase === 'aprovado') {
          return NextResponse.json({ ok: false, status: 423, error: '423 Locked.' }, { status: 423 });
        }

        let cleanPath = String(body.filePath || '').trim().replace(/[^a-zA-Z0-9._/-]/g, '-');
        if (!cleanPath) return NextResponse.json({ ok: false, status: 400, error: 'Nome inválido.' }, { status: 400 });
        if (proj.project_type !== 'latex' && !cleanPath.endsWith('.md')) cleanPath += '.md';

        const content = typeof body.initialContent === 'string' ? body.initialContent : `# ${cleanPath}\n\n`;
        const { data: docRow, error: docErr } = await admin
          .from('studio_project_documents')
          .insert({
            project_id: projectId,
            file_path: cleanPath,
            doc_kind: (body.docKind as StudioDocumentKind) || 'notas',
            created_by: userId,
          })
          .select('*')
          .single();
        if (docErr || !docRow) {
          return NextResponse.json({ ok: false, status: 400, error: docErr?.message || 'Erro ao criar documento.' }, { status: 400 });
        }

        const { data: brRow } = await admin
          .from('studio_document_branches')
          .insert({
            document_id: docRow.id,
            project_id: projectId,
            branch_name: 'main',
            is_main: true,
            current_content: content,
            current_version: 1,
            status: 'open',
            created_by: userId,
          })
          .select('id')
          .single();
        if (brRow?.id) {
          const { data: cRow } = await admin
            .from('studio_document_commits')
            .insert({
              document_id: docRow.id,
              branch_id: brRow.id,
              version_number: 1,
              content,
              commit_message: 'Criação do arquivo',
              author_id: userId,
              approval_status: 'auto_accepted',
            })
            .select('id')
            .single();
          if (cRow?.id) {
            await admin
              .from('studio_document_branches')
              .update({ base_commit_id: cRow.id, head_commit_id: cRow.id })
              .eq('id', brRow.id);
          }
        }
        return NextResponse.json({ ok: true, document: docRow });
      }

      case 'docs.delete': {
        const documentId = String(body.documentId || body.docId || '').trim();
        const { data: doc } = await admin
          .from('studio_project_documents')
          .select('id, project_id')
          .eq('id', documentId)
          .maybeSingle();
        if (!doc) return NextResponse.json({ ok: false, error: 'Documento não encontrado.' }, { status: 404 });

        const { data: proj } = await admin
          .from('studio_projects')
          .select('organization_id, phase')
          .eq('id', doc.project_id)
          .maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, error: 'Projeto não encontrado.' }, { status: 404 });

        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });
        if (proj.phase === 'aprovado') return NextResponse.json({ ok: false, status: 423, error: '423 Locked.' }, { status: 423 });

        const { error } = await admin.from('studio_project_documents').delete().eq('id', documentId);
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true });
      }

      case 'docs.createBranch': {
        const documentId = String(body.documentId || '').trim();
        const { data: doc } = await admin
          .from('studio_project_documents')
          .select('id, project_id')
          .eq('id', documentId)
          .maybeSingle();
        if (!doc) return NextResponse.json({ ok: false, error: 'Documento não encontrado.' }, { status: 404 });

        const { data: proj } = await admin
          .from('studio_projects')
          .select('organization_id')
          .eq('id', doc.project_id)
          .maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, error: 'Projeto não encontrado.' }, { status: 404 });
        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });

        let baseQ = admin.from('studio_document_branches').select('*').eq('document_id', documentId).is('deleted_at', null);
        baseQ = body.baseBranchId ? baseQ.eq('id', String(body.baseBranchId)) : baseQ.eq('is_main', true);
        const { data: baseBranch } = await baseQ.maybeSingle();
        if (!baseBranch) return NextResponse.json({ ok: false, error: 'Branch base não encontrada.' }, { status: 404 });

        const rawName = String(body.branchName || '').trim().toLowerCase().replace(/[^a-z0-9/_-]+/g, '-').replace(/^-+|-+$/g, '');
        if (!rawName || rawName === 'main') return NextResponse.json({ ok: false, error: 'Nome de branch inválido.' }, { status: 400 });
        const finalName = rawName.startsWith('alt/') || rawName.startsWith('sync/') || rawName.startsWith('auto/') ? rawName : `alt/${rawName}`;

        const { data: newBranch, error: brErr } = await admin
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
            created_by: userId,
          })
          .select('*')
          .single();
        if (brErr || !newBranch) return NextResponse.json({ ok: false, error: brErr?.message || 'Erro ao criar branch.' }, { status: 400 });

        const { data: firstCommit } = await admin
          .from('studio_document_commits')
          .insert({
            document_id: doc.id,
            branch_id: newBranch.id,
            parent_commit_id: baseBranch.head_commit_id || null,
            version_number: 1,
            content: baseBranch.current_content,
            commit_message: `Branch ${finalName} criada`,
            author_id: userId,
            approval_status: 'auto_accepted',
          })
          .select('id')
          .single();
        if (firstCommit?.id) {
          await admin.from('studio_document_branches').update({ head_commit_id: firstCommit.id }).eq('id', newBranch.id);
        }
        return NextResponse.json({ ok: true, branch: newBranch });
      }

      case 'docs.commit': {
        const branchId = String(body.branchId || '').trim();
        const { data: br } = await admin
          .from('studio_document_branches')
          .select('*')
          .eq('id', branchId)
          .is('deleted_at', null)
          .maybeSingle();
        if (!br) return NextResponse.json({ ok: false, status: 404, error: 'Branch não encontrada.' }, { status: 404 });
        if (br.status !== 'open') return NextResponse.json({ ok: false, status: 423, error: 'Branch bloqueada.' }, { status: 423 });

        const { data: proj } = await admin.from('studio_projects').select('*').eq('id', br.project_id).maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, status: 404, error: 'Projeto não encontrado.' }, { status: 404 });
        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, status: 403, error: 'Sem permissão.' }, { status: 403 });

        const caps = await computeCapabilitiesForProject(capsClient, proj.organization_id, userId, proj as StudioProject);
        const newContent = String(body.newContent ?? body.content ?? '');
        const commitMessage = String(body.commitMessage || '').trim() || 'Atualização';

        if (proj.phase === 'aprovado' && br.is_main) {
          const { data: pendingCommit, error: cErr } = await admin
            .from('studio_document_commits')
            .insert({
              document_id: br.document_id,
              branch_id: br.id,
              parent_commit_id: br.head_commit_id || null,
              version_number: (br.current_version || 1) + 1,
              content: newContent,
              commit_message: commitMessage,
              author_id: userId,
              approval_status: 'pending_review',
            })
            .select('*')
            .single();
          if (cErr || !pendingCommit) {
            return NextResponse.json({ ok: false, status: 500, error: cErr?.message || 'Erro no commit.' }, { status: 500 });
          }
          await admin.from('studio_project_comments').insert({
            project_id: proj.id,
            document_id: br.document_id,
            branch_id: br.id,
            commit_id: pendingCommit.id,
            anchor_type: 'commit_review',
            body_markdown: `**Commit Pós-Aprovação:** ${pendingCommit.commit_message}`,
            status: 'open',
            author_id: userId,
          });
          return NextResponse.json({ ok: true, pendingPostApproval: true, commit: pendingCommit });
        }

        if (proj.phase !== 'aprovado' && br.is_main && !caps.canDirectEditMain) {
          return NextResponse.json({ ok: false, status: 403, error: 'A branch main é protegida.' }, { status: 403 });
        }

        const expectedVersion = Number(body.expectedVersion ?? br.current_version);
        if (br.current_version !== expectedVersion) {
          return NextResponse.json({ ok: false, status: 409, error: `Conflito v${br.current_version}` }, { status: 409 });
        }

        const nextVersion = br.current_version + 1;
        const { data: newCommit, error: commitErr } = await admin
          .from('studio_document_commits')
          .insert({
            document_id: br.document_id,
            branch_id: br.id,
            parent_commit_id: br.head_commit_id || null,
            version_number: nextVersion,
            content: newContent,
            commit_message: commitMessage,
            author_id: userId,
            approval_status: 'auto_accepted',
          })
          .select('*')
          .single();
        if (commitErr || !newCommit) {
          return NextResponse.json({ ok: false, status: 500, error: commitErr?.message || 'Erro ao gravar commit.' }, { status: 500 });
        }

        const { data: updatedBr } = await admin
          .from('studio_document_branches')
          .update({
            current_content: newContent,
            current_version: nextVersion,
            head_commit_id: newCommit.id,
            updated_at: new Date().toISOString(),
          })
          .eq('id', br.id)
          .eq('current_version', expectedVersion)
          .select('id')
          .maybeSingle();
        if (!updatedBr) return NextResponse.json({ ok: false, status: 409, error: 'Conflito concorrente.' }, { status: 409 });
        return NextResponse.json({ ok: true, commit: newCommit });
      }

      case 'docs.merge': {
        const sourceBranchId = String(body.sourceBranchId || '').trim();
        const { data: sourceBr } = await admin
          .from('studio_document_branches')
          .select('*')
          .eq('id', sourceBranchId)
          .is('deleted_at', null)
          .maybeSingle();
        if (!sourceBr) return NextResponse.json({ ok: false, status: 404, error: 'Branch não encontrada.' }, { status: 404 });
        if (sourceBr.is_main || sourceBr.status !== 'open') {
          return NextResponse.json({ ok: false, status: 400, error: 'Branch inválida para merge.' }, { status: 400 });
        }

        const { data: proj } = await admin.from('studio_projects').select('*').eq('id', sourceBr.project_id).maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, status: 404, error: 'Projeto não encontrado.' }, { status: 404 });
        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, status: 403, error: 'Sem permissão.' }, { status: 403 });

        const caps = await computeCapabilitiesForProject(capsClient, proj.organization_id, userId, proj as StudioProject);
        if (!caps.canMergeBranches || (proj.phase === 'aprovado' && !caps.canApprovePostCommit)) {
          return NextResponse.json({ ok: false, status: 403, error: 'Sem permissão de merge.' }, { status: 403 });
        }

        const { data: mainBr } = await admin
          .from('studio_document_branches')
          .select('*')
          .eq('document_id', sourceBr.document_id)
          .eq('is_main', true)
          .is('deleted_at', null)
          .single();
        if (!mainBr) return NextResponse.json({ ok: false, status: 404, error: 'Main não encontrada.' }, { status: 404 });

        const finalContent = typeof body.resolvedContent === 'string' ? body.resolvedContent : sourceBr.current_content;
        const nextVersion = mainBr.current_version + 1;
        const { data: mergeCommit, error: cErr } = await admin
          .from('studio_document_commits')
          .insert({
            document_id: sourceBr.document_id,
            branch_id: mainBr.id,
            parent_commit_id: mainBr.head_commit_id || null,
            merged_from_branch_id: sourceBr.id,
            version_number: nextVersion,
            content: finalContent,
            commit_message: String(body.commitMessage || `Merge de ${sourceBr.branch_name}`).trim(),
            author_id: userId,
            approval_status: proj.phase === 'aprovado' ? 'approved' : 'auto_accepted',
            reviewed_by: proj.phase === 'aprovado' ? userId : null,
            reviewed_at: proj.phase === 'aprovado' ? new Date().toISOString() : null,
          })
          .select('*')
          .single();
        if (cErr || !mergeCommit) {
          return NextResponse.json({ ok: false, status: 500, error: cErr?.message || 'Erro no merge.' }, { status: 500 });
        }

        await Promise.all([
          admin
            .from('studio_document_branches')
            .update({ current_content: finalContent, current_version: nextVersion, head_commit_id: mergeCommit.id, updated_at: new Date().toISOString() })
            .eq('id', mainBr.id),
          admin
            .from('studio_document_branches')
            .update({ status: 'merged', updated_at: new Date().toISOString() })
            .eq('id', sourceBr.id),
        ]);
        return NextResponse.json({ ok: true, commit: mergeCommit });
      }

      case 'docs.comment': {
        const projectId = String(body.projectId || '').trim();
        const { data: proj } = await admin.from('studio_projects').select('organization_id').eq('id', projectId).maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, error: 'Projeto não encontrado.' }, { status: 404 });
        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });

        const cleanBody = String(body.bodyMarkdown || '').trim();
        if (!cleanBody) return NextResponse.json({ ok: false, error: 'Comentário vazio.' }, { status: 400 });

        const { data, error } = await admin
          .from('studio_project_comments')
          .insert({
            project_id: projectId,
            document_id: (body.documentId as string) || null,
            branch_id: (body.branchId as string) || null,
            parent_comment_id: (body.parentCommentId as string) || null,
            anchor_type: (body.anchorType as string) || 'project',
            line_start: body.lineStart ?? null,
            line_end: body.lineEnd ?? null,
            quoted_text: body.quotedText ?? null,
            suggested_replacement: body.suggestedReplacement ?? null,
            canvas_slide_id: (body.canvasSlideId as string) || null,
            canvas_x: body.canvasX ?? null,
            canvas_y: body.canvasY ?? null,
            video_timestamp_sec: body.videoTimestampSec ?? null,
            body_markdown: cleanBody,
            status: 'open',
            author_id: userId,
          })
          .select('*')
          .single();
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true, comment: data });
      }

      case 'docs.resolveComment': {
        const commentId = String(body.commentId || '').trim();
        const { data: cm } = await admin.from('studio_project_comments').select('project_id').eq('id', commentId).maybeSingle();
        if (!cm) return NextResponse.json({ ok: false, error: 'Comentário não encontrado.' }, { status: 404 });
        const { data: proj } = await admin.from('studio_projects').select('organization_id').eq('id', cm.project_id).maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, error: 'Projeto não encontrado.' }, { status: 404 });
        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });

        const resolved = body.resolved !== false;
        const { error } = await admin
          .from('studio_project_comments')
          .update({
            status: resolved ? 'resolved' : 'open',
            resolved_by: resolved ? userId : null,
            resolved_at: resolved ? new Date().toISOString() : null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', commentId);
        if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
        return NextResponse.json({ ok: true });
      }

      case 'docs.syncProposal': {
        const projectId = String(body.projectId || '').trim();
        const { data: proj } = await admin.from('studio_projects').select('*').eq('id', projectId).maybeSingle();
        if (!proj) return NextResponse.json({ ok: false, status: 404, error: 'Projeto não encontrado.' }, { status: 404 });
        const memberCheck = await assertOrgMember(admin, proj.organization_id, userId);
        if (!memberCheck.ok) return NextResponse.json({ ok: false, status: 403, error: 'Sem permissão.' }, { status: 403 });

        const project = proj as StudioProject;
        const [orgRes, subteamRes, dimsRes, docsRes, caps] = await Promise.all([
          admin.from('organizations').select('name').eq('id', project.organization_id).maybeSingle(),
          project.subteam_id
            ? admin.from('organization_subteams').select('name').eq('id', project.subteam_id).maybeSingle()
            : Promise.resolve({ data: null }),
          admin.from('studio_methodology_dimensions').select('*').or(`organization_id.is.null,organization_id.eq.${project.organization_id}`).eq('is_active', true).order('display_order', { ascending: true }),
          admin.from('studio_project_documents').select('*').eq('project_id', project.id),
          computeCapabilitiesForProject(capsClient, project.organization_id || '', userId, project),
        ]);

        const extraDimensionCatalog: StudioMethodologyDimensionDefinition[] = ((dimsRes.data || []) as StudioMethodologyDimensionRow[]).map((r) => ({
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
            methodologyVersion: typeof project.methodology_version === 'number' ? project.methodology_version : 1,
            extraDimensionCatalog,
          },
          methodologyDoc
        );
        const docs = (docsRes.data || []) as StudioProjectDocument[];
        const proposalDoc = docs.find((d) => d.doc_kind === 'proposta') || docs.find((d) => d.file_path.toLowerCase() === 'proposta.md') || null;
        let docBranches: StudioDocumentBranch[] = [];
        let mainBranch: StudioDocumentBranch | null = null;
        let commitsCount = 0;
        let hasCommentsOnDoc = false;
        if (proposalDoc) {
          const [brRes, cmRes] = await Promise.all([
            admin.from('studio_document_branches').select('*').eq('document_id', proposalDoc.id).is('deleted_at', null),
            admin.from('studio_project_comments').select('id', { count: 'exact', head: true }).eq('document_id', proposalDoc.id),
          ]);
          docBranches = (brRes.data || []) as StudioDocumentBranch[];
          mainBranch = docBranches.find((b) => b.is_main) || null;
          hasCommentsOnDoc = (cmRes.count || 0) > 0;
          if (mainBranch) {
            const { count } = await admin.from('studio_document_commits').select('id', { count: 'exact', head: true }).eq('branch_id', mainBranch.id);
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
          methodologyVersion: typeof project.methodology_version === 'number' ? project.methodology_version : 1,
        });
        const syncMode = String(body.mode || 'preview');
        if (syncMode === 'preview') {
          return NextResponse.json({
            ok: true,
            modeUsed: 'preview',
            evaluation,
            generatedContent,
            existingMainContent: mainBranch ? mainBranch.current_content : null,
            existingMainVersion: mainBranch ? mainBranch.current_version : 0,
            proposalDocumentId: proposalDoc?.id || null,
            mainBranchId: mainBranch?.id || null,
          });
        }

        if (syncMode === 'create_branch') {
          if (!proposalDoc || !mainBranch) {
            return NextResponse.json({ ok: false, status: 400, error: 'proposta.md não encontrado.' }, { status: 400 });
          }
          const branchName = evaluation.suggestedBranchName;
          const { data: newBranch, error: brErr } = await admin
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
              created_by: userId,
            })
            .select('*')
            .single();

          if (brErr || !newBranch) {
            return NextResponse.json({ ok: false, error: brErr?.message || 'Erro ao criar branch de proposta.' }, { status: 400 });
          }

          const ver = typeof project.methodology_version === 'number' ? project.methodology_version : 1;
          const { data: firstCommit } = await admin
            .from('studio_document_commits')
            .insert({
              document_id: proposalDoc.id,
              branch_id: newBranch.id,
              parent_commit_id: mainBranch.head_commit_id || null,
              version_number: 1,
              content: generatedContent,
              commit_message:
                (typeof body.commitMessage === 'string' && body.commitMessage.trim()) ||
                `Sincronização com planejamento da Etapa 1 (metodologia v${ver})`,
              author_id: userId,
              approval_status: 'auto_accepted',
            })
            .select('id')
            .single();

          if (firstCommit?.id) {
            await admin
              .from('studio_document_branches')
              .update({ head_commit_id: firstCommit.id })
              .eq('id', newBranch.id);
          }

          return NextResponse.json({
            ok: true,
            modeUsed: 'sync_branch',
            evaluation,
            generatedContent,
            existingMainContent: mainBranch.current_content,
            existingMainVersion: mainBranch.current_version,
            proposalDocumentId: proposalDoc.id,
            mainBranchId: mainBranch.id,
            branch: newBranch,
          });
        }

        // syncMode === 'apply_direct'
        if (evaluation.status === 'noop') {
          return NextResponse.json({
            ok: true,
            modeUsed: 'noop',
            evaluation,
            generatedContent,
            existingMainContent: mainBranch?.current_content ?? null,
            existingMainVersion: mainBranch?.current_version ?? 0,
            proposalDocumentId: proposalDoc?.id || null,
            mainBranchId: mainBranch?.id || null,
          });
        }

        if (!proposalDoc || !mainBranch) {
          return NextResponse.json({ ok: false, status: 400, error: 'proposta.md não encontrado.' }, { status: 400 });
        }

        if (evaluation.status === 'needs_protection') {
          if (!caps.canDirectEditMain || project.phase === 'aprovado') {
            return NextResponse.json(
              {
                ok: false,
                status: 409,
                code: 'PROPOSAL_SYNC_BRANCH_REQUIRED',
                error: 'A versão oficial de proposta.md é protegida. Crie uma versão de atualização para revisão.',
                evaluation,
                generatedContent,
                existingMainContent: mainBranch.current_content,
                existingMainVersion: mainBranch.current_version,
                proposalDocumentId: proposalDoc.id,
                mainBranchId: mainBranch.id,
              },
              { status: 409 }
            );
          }
          if (!body.confirmedWithDiff) {
            return NextResponse.json(
              {
                ok: false,
                status: 409,
                code: 'PROPOSAL_MANUAL_EDITS_DETECTED',
                error: 'proposta.md já possui edições ou comentários. Revise antes de substituir.',
                evaluation,
                generatedContent,
                existingMainContent: mainBranch.current_content,
                existingMainVersion: mainBranch.current_version,
                proposalDocumentId: proposalDoc.id,
                mainBranchId: mainBranch.id,
              },
              { status: 409 }
            );
          }
        }

        const resolvedText =
          typeof body.resolvedContent === 'string' ? body.resolvedContent : generatedContent;
        const ver = typeof project.methodology_version === 'number' ? project.methodology_version : 1;
        const nextVer = mainBranch.current_version + 1;
        const { data: cRow } = await admin
          .from('studio_document_commits')
          .insert({
            document_id: proposalDoc.id,
            branch_id: mainBranch.id,
            parent_commit_id: mainBranch.head_commit_id || null,
            version_number: nextVer,
            content: resolvedText,
            commit_message:
              (typeof body.commitMessage === 'string' && body.commitMessage.trim()) ||
              `Atualização de proposta.md a partir da Etapa 1 (metodologia v${ver})`,
            author_id: userId,
            approval_status: 'auto_accepted',
          })
          .select('id')
          .single();

        await admin
          .from('studio_document_branches')
          .update({
            current_content: resolvedText,
            current_version: nextVer,
            head_commit_id: cRow?.id || mainBranch.head_commit_id || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', mainBranch.id);

        return NextResponse.json({
          ok: true,
          modeUsed: 'direct_updated',
          evaluation,
          generatedContent: resolvedText,
          proposalDocumentId: proposalDoc.id,
          mainBranchId: mainBranch.id,
        });
      }

      case 'drafts.list': {
        const scope = body.scope === 'personal' ? 'personal' : 'org';
        const org = scope === 'org' ? await resolveOrgIdFromInput(admin, body) : null;
        if (scope === 'org') {
          if (!org) return NextResponse.json({ ok: true, drafts: [] });
          const memberCheck = await assertOrgMember(admin, org.id, userId);
          if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.', drafts: [] }, { status: 403 });
        }

        let query = admin
          .from('studio_draft_versions')
          .select('id, slot_index, title, aspect_ratio, draft_kind, draft_payload, updated_at')
          .eq('user_id', userId)
          .order('slot_index', { ascending: true });

        query = scope === 'personal' ? query.is('org_id', null) : query.eq('org_id', org!.id);
        const { data: rows } = await query;
        const drafts = (rows || []).map((r) => {
          const payload = typeof r.draft_payload === 'string' ? JSON.parse(r.draft_payload) : (r.draft_payload || {});
          return {
            ...payload,
            id: payload.id || r.id,
            dbId: r.id,
            slotIndex: r.slot_index,
            draftKind: r.draft_kind || payload.draftKind || 'visual',
            title: r.title || payload.title || `Rascunho ${r.slot_index}`,
            aspectRatio: r.aspect_ratio || payload.aspectRatio || '1:1',
            slides: Array.isArray(payload.slides) ? payload.slides : [],
            updatedAt: r.updated_at,
          };
        });
        return NextResponse.json({ ok: true, drafts });
      }

      case 'drafts.save': {
        const draft = (body.draft || body) as StudioDraft;
        const slotIndex = Number(body.slotIndex || draft?.slotIndex || 1);
        const scope = body.scope === 'personal' || draft?.scope === 'personal' ? 'personal' : 'org';
        const org = scope === 'org' ? await resolveOrgIdFromInput(admin, body) : null;
        if (scope === 'org') {
          if (!org) return NextResponse.json({ ok: false, error: 'Organização não encontrada.' }, { status: 404 });
          const memberCheck = await assertOrgMember(admin, org.id, userId);
          if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });
        }

        const sanitized = sanitizeDraftForStorage(draft);
        const upsertRow = {
          user_id: userId,
          org_id: scope === 'personal' ? null : org!.id,
          slot_index: slotIndex,
          title: sanitized.title || `Rascunho ${slotIndex}`,
          aspect_ratio: sanitized.aspectRatio || '1:1',
          draft_kind: sanitized.draftKind || 'visual',
          draft_payload: sanitized,
          updated_at: new Date().toISOString(),
        };

        // Busca registro existente para atualizar ou inserir
        let existingQ = admin
          .from('studio_draft_versions')
          .select('id')
          .eq('user_id', userId)
          .eq('slot_index', slotIndex);
        existingQ = scope === 'personal' ? existingQ.is('org_id', null) : existingQ.eq('org_id', org!.id);
        const { data: existing } = await existingQ.maybeSingle();

        if (existing?.id) {
          await admin.from('studio_draft_versions').update(upsertRow).eq('id', existing.id);
        } else {
          await admin.from('studio_draft_versions').insert(upsertRow);
        }

        return NextResponse.json({ ok: true, draft: sanitized });
      }

      case 'drafts.delete': {
        const slotIndex = Number(body.slotIndex || 0);
        const scope = body.scope === 'personal' ? 'personal' : 'org';
        const org = scope === 'org' ? await resolveOrgIdFromInput(admin, body) : null;
        if (scope === 'org' && org) {
          const memberCheck = await assertOrgMember(admin, org.id, userId);
          if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });
        }

        let delQ = admin
          .from('studio_draft_versions')
          .delete()
          .eq('user_id', userId)
          .eq('slot_index', slotIndex);
        delQ = scope === 'personal' ? delQ.is('org_id', null) : org ? delQ.eq('org_id', org.id) : delQ;
        await delQ;
        return NextResponse.json({ ok: true });
      }

      case 'drafts.rehydrate': {
        const draft = (body.draft || {}) as StudioDraft;
        const org = await resolveOrgIdFromInput(admin, body);
        if (org) {
          const memberCheck = await assertOrgMember(admin, org.id, userId);
          if (!memberCheck.ok) return NextResponse.json({ ok: false, draft }, { status: 403 });
        }

        const rehydratedSlides = (draft.slides || []).map((slide) => ({
          ...slide,
          layers: (slide.layers || []).map((layer) => {
            if (layer.type !== 'image') return layer;
            const img = layer as StudioImageLayer;
            const relPath = img.vaultRef?.relativePath || img.vaultRelativePath;
            if (!relPath) return img;
            if (relPath.startsWith('http') || relPath.startsWith('/galeria') || relPath.startsWith('/show') || relPath.startsWith('/Logo')) {
              return { ...img, resolvedUrl: relPath, src: relPath };
            }
            const scopeType = img.vaultRef?.scopeType === 'user' ? 'user' : 'org';
            const signed = signEdgeTenantTicket({
              userId,
              scopeType,
              orgSlug: scopeType === 'org' ? (img.vaultRef?.orgSlug || org?.slug) : undefined,
              organizationId: scopeType === 'org' ? (img.vaultRef?.organizationId || org?.id) : undefined,
              role: 'member',
              purpose: 'public_media',
              allowedPaths: [relPath],
              readOnly: true,
              allowDownload: true,
              ttlMs: 24 * 60 * 60 * 1000,
            });
            const streamUrl = buildTenantStreamUrl(relPath, signed.ticket);
            return { ...img, resolvedUrl: streamUrl, src: streamUrl };
          }),
        }));

        return NextResponse.json({ ok: true, draft: { ...draft, slides: rehydratedSlides } });
      }

      case 'vault.listFolder': {
        const scopeType = body.scopeType === 'user' ? 'user' : 'org';
        const folder = String(body.folder || '').trim().replace(/^\/+|\/+$/g, '');
        let orgSlug = typeof body.orgSlug === 'string' ? body.orgSlug : undefined;
        let organizationId = typeof body.organizationId === 'string' ? body.organizationId : undefined;
        if (scopeType === 'org' && !organizationId) {
          const org = await resolveOrgIdFromInput(admin, body);
          if (org) {
            organizationId = org.id;
            orgSlug = org.slug;
          }
        }
        const result = await listVaultFolderForUser(admin, userId, {
          folder,
          scopeType,
          orgSlug,
          organizationId,
        });
        return NextResponse.json(result, {
          status: result.ok ? 200 : (result.httpStatus || 500),
        });
      }

      case 'vault.getGalleryMedia': {
        const org = await resolveOrgIdFromInput(admin, body);
        if (org) {
          const memberCheck = await assertOrgMember(admin, org.id, userId);
          if (!memberCheck.ok) return NextResponse.json({ ok: false, items: [], error: 'Sem permissão.' }, { status: 403 });
        }
        const limit = Math.min(80, Math.max(12, Number(body.limit || 48)));
        let q = admin
          .from('user_files_index')
          .select('id, user_id, organization_id, filename, relative_path, mime_type')
          .eq('is_directory', false)
          .or('mime_type.ilike.image/%,filename.ilike.%.jpg,filename.ilike.%.jpeg,filename.ilike.%.png,filename.ilike.%.webp')
          .order('created_at', { ascending: false })
          .limit(limit);
        q = org ? q.or(`organization_id.eq.${org.id},user_id.eq.${userId}`) : q.eq('user_id', userId);
        const { data: rows } = await q;
        const items = (rows || [])
          .filter((r) => Boolean(r.relative_path))
          .map((r) => {
            const isOrgVault = Boolean(org && r.organization_id === org.id);
            const signed = signEdgeTenantTicket({
              userId: r.user_id || userId,
              scopeType: isOrgVault ? 'org' : 'user',
              orgSlug: isOrgVault ? org?.slug : undefined,
              organizationId: isOrgVault ? org?.id : undefined,
              role: 'member',
              purpose: 'public_media',
              allowedPaths: [r.relative_path],
              readOnly: true,
              allowDownload: true,
              ttlMs: 2 * 60 * 60 * 1000,
            });
            return {
              id: r.id,
              fileName: r.filename,
              relativePath: r.relative_path,
              thumbUrl: buildTenantThumbUrl(r.relative_path, signed.ticket),
              streamUrl: buildTenantStreamUrl(r.relative_path, signed.ticket),
              source: isOrgVault ? 'org_vault' : 'personal',
            };
          });
        return NextResponse.json({ ok: true, items });
      }

      case 'hub.publishToHub': {
        const cleanSlug = String(body.orgSlug || 'labdiv').trim();
        const isPersonal = cleanSlug.toLowerCase() === 'personal';
        const org = isPersonal ? null : await resolveOrgIdFromInput(admin, { orgSlug: cleanSlug });
        if (!isPersonal && !org) {
          return NextResponse.json({ ok: false, error: 'Organização não encontrada.' }, { status: 404 });
        }
        if (org) {
          const memberCheck = await assertOrgMember(admin, org.id, userId);
          if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });
        }

        const projectId = isPersonal ? null : ((body.projectId as string) || null);
        let wasApproved = true;
        let resolvedChannel: HubChannel = body.hubChannel === 'arte' || body.hubChannel === 'logs' ? body.hubChannel : 'fluxo';

        if (projectId && org) {
          const { data: proj } = await admin
            .from('studio_projects')
            .select('id, organization_id, phase, hub_channel')
            .eq('id', projectId)
            .eq('organization_id', org.id)
            .maybeSingle();
          if (!proj) return NextResponse.json({ ok: false, error: 'Projeto não encontrado.' }, { status: 404 });
          wasApproved = proj.phase === 'aprovado';
          if (!body.hubChannel && (proj.hub_channel === 'arte' || proj.hub_channel === 'logs' || proj.hub_channel === 'fluxo')) {
            resolvedChannel = proj.hub_channel;
          }
        }

        const useOverride = !isPersonal && !wasApproved && Boolean(body.isOverride);
        if (!isPersonal && !wasApproved && !useOverride) {
          return NextResponse.json({ ok: false, error: 'Envio ao HUB bloqueado antes da aprovação final (P7-A).' }, { status: 403 });
        }
        if (useOverride && String(body.overrideReason || '').trim().length < 5) {
          return NextResponse.json({ ok: false, error: 'Justificativa de override obrigatória (P7-A).' }, { status: 400 });
        }

        const mode = body.mode === 'draft' ? 'draft' : 'publish';
        const { token: publishToken } = signStudioPublishToken({
          sub: userId,
          aurtistic_user_id: userId,
          email: userEmail,
          full_name: userFullName,
          orgId: org?.id || 'personal',
          orgSlug: isPersonal ? 'personal' : org!.slug,
          org_slug: isPersonal ? 'personal' : org!.slug,
          projectId,
          hub_channel: resolvedChannel,
          target: mode === 'draft' ? 'hub_draft' : 'hub_feed',
          wasApproved,
          wasOverride: useOverride,
          overrideReason: useOverride ? String(body.overrideReason || '').trim() : null,
        });

        const cleanBlocks = Array.isArray(body.contentBlocks) ? stripStudioBlockMeta(body.contentBlocks as HubContentBlock[]) : [];
        const rawPayload = JSON.stringify({
          ...body,
          orgSlug: isPersonal ? 'personal' : org!.slug,
          hubChannel: resolvedChannel,
          contentBlocks: cleanBlocks,
          publishToken,
          aurtisticUserId: userId,
          email: userEmail,
          fullName: userFullName,
        });

        const hubRes = await fetch(`${resolveHubBaseUrl()}/api/iniciativas/studio-publish`, {
          method: 'POST',
          headers: signHubS2SHeaders(rawPayload),
          body: rawPayload,
        });
        const hubData = await hubRes.json().catch(() => ({}));
        return NextResponse.json(hubData, { status: hubRes.status });
      }

      case 'hub.getMediaSignature': {
        const subAction = body.action === 'register_mirror' ? 'register_mirror' : 'sign';
        const orgSlug = String(body.orgSlug || '').trim();
        const org = orgSlug && orgSlug !== 'personal' ? await resolveOrgIdFromInput(admin, { orgSlug }) : null;
        let edgeTicket = '';
        let resolvedSlug = orgSlug || 'personal';

        if (org) {
          const memberCheck = await assertOrgMember(admin, org.id, userId);
          if (!memberCheck.ok) return NextResponse.json({ ok: false, error: 'Sem permissão.' }, { status: 403 });
          const orgSession = await issueOrganizationVaultSession(capsClient, userId, org.id);
          if (!orgSession.canWriteOrgVault) {
            return NextResponse.json({ ok: false, error: 'Sem permissão de gravação no cofre da organização.' }, { status: 403 });
          }
          edgeTicket = orgSession.vaultTicket.ticket;
          resolvedSlug = org.slug;
        } else {
          const userSession = await issueUserStorageSession(capsClient, userId);
          edgeTicket = userSession.vaultTicket.ticket;
        }

        if (subAction === 'sign') {
          const fileSize = Number(body.fileSize || 0);
          if (fileSize > MAX_HUB_MEDIA_BYTES) {
            return NextResponse.json({ ok: false, error: 'Arquivo excede o limite de 250 MB.' }, { status: 413 });
          }
          const resourceType = ['image', 'video', 'raw', 'auto'].includes(String(body.resourceType || 'auto'))
            ? String(body.resourceType || 'auto')
            : 'auto';
          const timestamp = Math.round(Date.now() / 1000);
          let cloudinaryCreds = signCloudinaryLocally({ folder: CLOUDINARY_FOLDER, tags: STUDIO_PENDING_TAG, timestamp });

          if (!cloudinaryCreds) {
            const hubPayload = JSON.stringify({
              action: 'sign',
              folder: CLOUDINARY_FOLDER,
              tags: STUDIO_PENDING_TAG,
              timestamp,
              resourceType,
              email: userEmail,
              aurtisticUserId: userId,
              orgSlug: resolvedSlug,
            });
            const hubRes = await fetch(`${resolveHubBaseUrl()}/api/iniciativas/studio-media-mirror`, {
              method: 'POST',
              headers: signHubS2SHeaders(hubPayload),
              body: hubPayload,
            });
            const hubJson = await hubRes.json().catch(() => ({}));
            if (hubRes.ok && hubJson.cloudinary) cloudinaryCreds = hubJson.cloudinary;
          }

          if (!cloudinaryCreds) {
            return NextResponse.json({ ok: false, error: 'Credenciais Cloudinary indisponíveis.' }, { status: 503 });
          }

          const folderPath = org
            ? `${ORG_DRIVE_PATHS.COMM_STUDIO_PROJECTS}/${sanitizeStudioFolderSlug(String(body.projectId || 'geral'))}`
            : 'studio/hub-media';

          return NextResponse.json({
            ok: true,
            cloudinary: {
              ...cloudinaryCreds,
              uploadUrl: `https://api.cloudinary.com/v1_1/${cloudinaryCreds.cloudName}/${resourceType}/upload`,
            },
            edge: {
              serverUrl: getEdgeStorageServerUrl(),
              ticket: edgeTicket,
              folderPath,
            },
          });
        }

        const regPayload = JSON.stringify({
          action: 'register_mirror',
          orgSlug: resolvedSlug,
          projectId: body.projectId || null,
          primaryUrl: body.primaryUrl,
          primaryProvider: body.primaryProvider || 'cloudinary',
          backupUrl: body.backupUrl || null,
          firestickFilename: body.firestickFilename || body.fileName || null,
          mimeType: body.mimeType || 'application/octet-stream',
          sizeBytes: Number(body.sizeBytes || 0),
          email: userEmail,
          aurtisticUserId: userId,
        });
        const hubRes = await fetch(`${resolveHubBaseUrl()}/api/iniciativas/studio-media-mirror`, {
          method: 'POST',
          headers: signHubS2SHeaders(regPayload),
          body: regPayload,
        });
        const hubData = await hubRes.json().catch(() => ({}));
        return NextResponse.json(hubData, { status: hubRes.status });
      }

      default:
        return NextResponse.json({ ok: false, error: `Ação não implementada: ${actionKey}` }, { status: 403 });
    }
  } catch (err: unknown) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro interno no Studio Proxy.' },
      { status: 500 }
    );
  }
}
