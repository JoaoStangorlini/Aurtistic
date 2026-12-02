// Este programa é um software livre (Licença AGPLv3)
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import {
  resolveHubBaseUrl,
  signHubS2SHeaders,
  signStudioPublishToken,
} from '@/lib/studio/hub-post-bridge';
import {
  stripStudioBlockMeta,
  type HubChannel,
  type HubContentBlock,
} from '@/lib/studio/hub-methodology-kit';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      orgSlug?: string;
      projectId?: string | null;
      hubChannel?: HubChannel;
      mode?: 'publish' | 'draft';
      draftId?: string | null;
      title?: string;
      authors?: string;
      description?: string;
      category?: string;
      languageRegister?: 'nerd_geek' | 'artistica' | 'jovem' | 'academica';
      institute?: string;
      eventYear?: string;
      tags?: string[];
      docsLink?: string;
      driveLink?: string;
      contentBlocks?: HubContentBlock[];
      imageDataUrl?: string;
      images?: string[];
      aspect?: string;
      isOverride?: boolean;
      overrideReason?: string;
    };

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    const cleanSlug = String(body.orgSlug || 'labdiv').trim();
    const isPersonal = cleanSlug.toLowerCase() === 'personal';
    let org: { id: string; slug: string } | null = null;

    if (!isPersonal) {
      const { data: orgRow } = await supabase
        .from('organizations')
        .select('id, slug')
        .ilike('slug', cleanSlug)
        .maybeSingle();

      if (!orgRow) {
        return NextResponse.json({ ok: false, error: 'Organização não encontrada.' }, { status: 404 });
      }
      org = orgRow;
    }

    const mode: 'publish' | 'draft' = body.mode === 'draft' ? 'draft' : 'publish';
    const projectId = isPersonal ? null : (body.projectId || null);
    let wasApproved = true;
    let phaseSnapshot: string | null = null;
    let currentProjectPhase: string | null = null;
    let resolvedChannel: HubChannel =
      body.hubChannel === 'arte' || body.hubChannel === 'logs' ? body.hubChannel : 'fluxo';

    if (projectId && !isPersonal && org) {
      const { data: proj } = await supabase
        .from('studio_projects')
        .select('id, organization_id, phase, hub_channel')
        .eq('id', projectId)
        .eq('organization_id', org.id)
        .maybeSingle();

      if (!proj) {
        return NextResponse.json({ ok: false, error: 'Projeto não encontrado.' }, { status: 404 });
      }
      currentProjectPhase = proj.phase;
      phaseSnapshot = proj.phase;
      wasApproved = proj.phase === 'aprovado';
      if (
        !body.hubChannel &&
        (proj.hub_channel === 'arte' || proj.hub_channel === 'logs' || proj.hub_channel === 'fluxo')
      ) {
        resolvedChannel = proj.hub_channel;
      }
    }

    const useOverride = !isPersonal && !wasApproved && Boolean(body.isOverride);
    if (!isPersonal && !wasApproved && !useOverride) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Envio ao HUB bloqueado antes da aprovação final do projeto (P7-A).',
        },
        { status: 403 }
      );
    }

    if (useOverride && String(body.overrideReason || '').trim().length < 5) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Justificativa de override obrigatória (mínimo 5 caracteres) para P7-A.',
        },
        { status: 400 }
      );
    }

    const cleanBlocks = Array.isArray(body.contentBlocks)
      ? stripStudioBlockMeta(body.contentBlocks)
      : [];

    const hasImages =
      (Array.isArray(body.images) && body.images.length > 0) || Boolean(body.imageDataUrl);
    if (!String(body.title || '').trim() || (cleanBlocks.length === 0 && !hasImages)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Título e ao menos um bloco de conteúdo ou imagem são obrigatórios.',
        },
        { status: 400 }
      );
    }

    if (projectId && !isPersonal && org) {
      const { error: logErr } = await supabase.from('studio_publish_audit_log').insert({
        project_id: projectId,
        organization_id: org.id,
        target: 'hub_feed',
        project_phase_snapshot: phaseSnapshot,
        was_approved: wasApproved,
        was_override: useOverride,
        override_reason: useOverride ? String(body.overrideReason || '').trim() : null,
        published_by: user.id,
      });
      if (logErr) {
        return NextResponse.json({ ok: false, error: logErr.message }, { status: 403 });
      }
    }

    const fullName =
      (user.user_metadata?.full_name as string) ||
      (user.user_metadata?.name as string) ||
      (user.email ? user.email.split('@')[0] : 'Membro');

    const resolvedOrgSlug = isPersonal ? 'personal' : (org?.slug || cleanSlug);
    const { token: publishToken } = signStudioPublishToken({
      sub: user.id,
      aurtistic_user_id: user.id,
      email: user.email || '',
      full_name: fullName,
      orgId: org?.id || 'personal',
      orgSlug: resolvedOrgSlug,
      org_slug: resolvedOrgSlug,
      projectId,
      hub_channel: resolvedChannel,
      target: mode === 'draft' ? 'hub_draft' : 'hub_feed',
      wasApproved,
      wasOverride: useOverride,
      overrideReason: useOverride ? String(body.overrideReason || '').trim() : null,
    });

    const hubBaseUrl = resolveHubBaseUrl();
    const forwardPayload = JSON.stringify({
      orgSlug: resolvedOrgSlug,
      projectId,
      hubChannel: resolvedChannel,
      mode,
      draftId: body.draftId || undefined,
      title: String(body.title || '').trim(),
      authors: String(body.authors || fullName).trim(),
      body: String(body.description || '').trim(),
      description: String(body.description || '').trim(),
      category: body.category,
      languageRegister: body.languageRegister,
      institute: body.institute || 'ifusp',
      eventYear: body.eventYear || String(new Date().getFullYear()),
      tags: Array.isArray(body.tags) ? body.tags : [],
      docsLink: body.docsLink || undefined,
      driveLink: body.driveLink || undefined,
      contentBlocks: cleanBlocks,
      imageDataUrl: body.imageDataUrl,
      images: body.images,
      isCarousel: Array.isArray(body.images) && body.images.length > 1,
      aspect: body.aspect || '4:5',
      publishToken,
    });

    const hubRes = await fetch(`${hubBaseUrl}/api/iniciativas/publish-studio-post`, {
      method: 'POST',
      headers: signHubS2SHeaders(forwardPayload),
      body: forwardPayload,
      signal: AbortSignal.timeout(20000),
    }).catch((err) => {
      return { ok: false, status: 502, _err: err } as unknown as Response;
    });

    const hubJson = (await hubRes.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      postId?: string;
      draftId?: string;
      status?: string;
      uploadedUrls?: string[];
      openEnviarUrl?: string;
      message?: string;
    };

    if (!hubRes.ok || !hubJson.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: hubJson.error || `Falha ao enviar para o HUB LabDiv (${hubRes.status}).`,
        },
        { status: hubRes.status || 502 }
      );
    }

    const createdId = hubJson.draftId || hubJson.postId || '';
    const openEnviarPath = createdId ? `/enviar?edit=${encodeURIComponent(createdId)}` : '/enviar';
    const openEnviarUrl = `${hubBaseUrl}${openEnviarPath}`;

    // Atualiza metadados no projeto apenas se ainda não estiver travado como 'aprovado' (trg_protect_studio_project_approval)
    if (projectId && currentProjectPhase && currentProjectPhase !== 'aprovado') {
      await supabase
        .from('studio_projects')
        .update({
          hub_channel: resolvedChannel,
          hub_post_metadata: {
            title: String(body.title || '').trim(),
            description: String(body.description || '').trim(),
            category: body.category || null,
            languageRegister: body.languageRegister || 'academica',
            institute: body.institute || 'ifusp',
            eventYear: body.eventYear || String(new Date().getFullYear()),
            tags: Array.isArray(body.tags) ? body.tags : [],
            docsLink: body.docsLink || '',
            driveLink: body.driveLink || '',
            contentBlocks: cleanBlocks,
            lastHubPostId: createdId || null,
            lastHubMode: mode,
            lastSentAt: new Date().toISOString(),
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', projectId);
    }

    return NextResponse.json({
      ok: true,
      mode,
      postId: hubJson.postId || createdId,
      draftId: hubJson.draftId || (mode === 'draft' ? createdId : undefined),
      status: hubJson.status || (mode === 'draft' ? 'draft' : 'pendente'),
      uploadedUrls: hubJson.uploadedUrls || [],
      hubUrl: hubBaseUrl,
      openEnviarUrl,
      message:
        hubJson.message ||
        (mode === 'draft'
          ? 'Rascunho salvo na sua conta do HUB LabDiv! Abra em /enviar para finalizar.'
          : 'Publicação enviada com sucesso para o HUB LabDiv!'),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
