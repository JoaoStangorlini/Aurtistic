// Este programa é um software livre (Licença AGPLv3)
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { computeCapabilitiesForProject } from '@/app/(dashboard)/organizacoes/studio-projects-actions';
import { signStudioPublishToken } from '@/lib/studio/hub-post-bridge';
import type { StudioHubChannel, StudioProject } from '@/types/studio-projects';

/**
 * Valida autorização server-side para envio ao HUB LabDiv (P7-A) e emite
 * publishToken HMAC de 5 minutos verificável pelo HUB receptor (`V3-Q3`).
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const {
      projectId,
      orgSlug,
      hubChannel,
      targetMode,
      isOverride,
      overrideReason,
    } = body as {
      projectId?: string | null;
      orgSlug?: string;
      hubChannel?: StudioHubChannel;
      targetMode?: 'publish' | 'draft';
      isOverride?: boolean;
      overrideReason?: string;
    };

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });

    const cleanSlug = String(orgSlug || '').trim();
    const { data: org } = await supabase
      .from('organizations')
      .select('id, slug, owner_user_id')
      .ilike('slug', cleanSlug)
      .maybeSingle();

    if (!org) {
      return NextResponse.json({ ok: false, error: 'Organização não encontrada.' }, { status: 404 });
    }

    let wasApproved = true;
    let phaseSnapshot: string | null = null;
    let projectRow: Pick<
      StudioProject,
      'subteam_id' | 'script_approver_member_id' | 'visual_approver_member_id' | 'phase'
    > | null = null;
    let resolvedChannel: StudioHubChannel =
      hubChannel === 'arte' || hubChannel === 'logs' ? hubChannel : 'fluxo';

    if (projectId) {
      const { data: proj } = await supabase
        .from('studio_projects')
        .select('id, organization_id, phase, hub_channel, subteam_id, script_approver_member_id, visual_approver_member_id')
        .eq('id', projectId)
        .eq('organization_id', org.id)
        .maybeSingle();

      if (!proj) {
        return NextResponse.json({ ok: false, error: 'Projeto não encontrado.' }, { status: 404 });
      }
      projectRow = proj as Pick<
        StudioProject,
        'subteam_id' | 'script_approver_member_id' | 'visual_approver_member_id' | 'phase'
      >;
      phaseSnapshot = proj.phase;
      wasApproved = proj.phase === 'aprovado';
      if (!hubChannel && (proj.hub_channel === 'arte' || proj.hub_channel === 'logs' || proj.hub_channel === 'fluxo')) {
        resolvedChannel = proj.hub_channel;
      }
    }

    const useOverride = !wasApproved && Boolean(isOverride);
    if (!wasApproved && !useOverride) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Publicação ao HUB bloqueada antes da aprovação final do projeto (P7-A).',
        },
        { status: 403 }
      );
    }

    if (useOverride) {
      const caps = await computeCapabilitiesForProject(supabase, org.id, user.id, projectRow);
      if (!caps.canOverridePublish) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Override Auditado P7-A é restrito a Owner ou Admin da organização.',
          },
          { status: 403 }
        );
      }
      if (String(overrideReason || '').trim().length < 5) {
        return NextResponse.json(
          {
            ok: false,
            error: 'Justificativa de override obrigatória (mínimo 5 caracteres) para P7-A.',
          },
          { status: 400 }
        );
      }
    }

    const { error: logErr } = await supabase.from('studio_publish_audit_log').insert({
      project_id: projectId || null,
      organization_id: org.id,
      target: 'hub_feed',
      project_phase_snapshot: phaseSnapshot,
      was_approved: wasApproved,
      was_override: useOverride,
      override_reason: useOverride ? String(overrideReason || '').trim() : null,
      published_by: user.id,
    });

    if (logErr) {
      return NextResponse.json({ ok: false, error: logErr.message }, { status: 403 });
    }

    const fullName =
      (user.user_metadata?.full_name as string) ||
      (user.user_metadata?.name as string) ||
      (user.email ? user.email.split('@')[0] : 'Membro');

    const { token: publishToken, exp } = signStudioPublishToken({
      sub: user.id,
      aurtistic_user_id: user.id,
      email: user.email || '',
      full_name: fullName,
      orgId: org.id,
      orgSlug: org.slug || cleanSlug,
      org_slug: org.slug || cleanSlug,
      projectId: projectId || null,
      hub_channel: resolvedChannel,
      target: targetMode === 'draft' ? 'hub_draft' : 'hub_feed',
      wasApproved,
      wasOverride: useOverride,
      overrideReason: useOverride ? String(overrideReason || '').trim() : null,
    });

    return NextResponse.json({ ok: true, publishToken, exp });
  } catch (err: unknown) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
