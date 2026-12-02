// Este programa é um software livre (Licença AGPLv3)
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { sanitizeDraftForStorage } from '@/lib/studio/studio-idb';
import {
  PRIMARY_ADMIN_UUID,
  issueUserStorageSession,
  issueOrganizationVaultSession,
  getEdgeStorageServerUrl,
} from '@/lib/edge-ticket';
import { ORG_DRIVE_PATHS } from '@/lib/studio/org-drive-paths';

type EditorType = 'imagem' | 'grafica' | 'video';

function normalizeEditorType(raw: unknown): EditorType | null {
  if (raw === 'imagem' || raw === 'grafica' || raw === 'video') return raw;
  return null;
}

function sanitizeKeyPart(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_.-]/g, '_')
    .slice(0, 120);
}

async function resolveScope(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  scopeParam: string | null,
  orgSlug: string
): Promise<
  | { ok: true; isPersonal: boolean; orgId: string | null; scopeKey: string }
  | { ok: false; status: number; error: string }
> {
  const isPersonal = scopeParam === 'personal' || (!orgSlug && scopeParam !== 'org');
  if (isPersonal) {
    return { ok: true, isPersonal: true, orgId: null, scopeKey: `personal:${userId}` };
  }

  const cleanSlug = orgSlug.trim();
  if (!cleanSlug) {
    return { ok: false, status: 400, error: 'Organização não informada.' };
  }

  const { data: org } = await supabase
    .from('organizations')
    .select('id')
    .ilike('slug', cleanSlug)
    .maybeSingle();

  if (!org?.id) {
    return { ok: false, status: 404, error: 'Organização não encontrada.' };
  }

  if (userId !== PRIMARY_ADMIN_UUID) {
    const { data: memberRow } = await supabase
      .from('organization_members')
      .select('id')
      .eq('organization_id', org.id)
      .eq('user_id', userId)
      .maybeSingle();
    if (!memberRow) {
      return { ok: false, status: 403, error: 'Sem permissão' };
    }
  }

  return { ok: true, isPersonal: false, orgId: org.id, scopeKey: `org:${org.id}` };
}

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const scopeParam = sp.get('scope');
    const orgSlug = sp.get('orgSlug') || sp.get('org') || '';
    const projectId = sanitizeKeyPart(sp.get('projectId') || sp.get('draftId'));
    const editorType = normalizeEditorType(sp.get('editorType'));
    const versionId = sp.get('versionId')?.trim() || '';
    const limit = Math.min(50, Math.max(1, Number(sp.get('limit')) || 20));
    const offset = Math.max(0, Number(sp.get('offset')) || 0);

    if (!projectId || !editorType) {
      return NextResponse.json(
        { ok: false, error: 'projectId e editorType são obrigatórios para consultar Versões.' },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, versions: [] }, { status: 401 });

    const scopeRes = await resolveScope(supabase, user.id, scopeParam, orgSlug);
    if (!scopeRes.ok) {
      return NextResponse.json({ ok: false, error: scopeRes.error }, { status: scopeRes.status });
    }

    // Busca unitária de payload para restaurar/comparar uma versão específica (com trava estrita de isolamento)
    if (versionId) {
      const { data: row, error } = await supabase
        .from('studio_project_versions')
        .select('id, user_id, scope_key, editor_type, project_id, title, aspect_ratio, draft_payload, created_at, label, source')
        .eq('id', versionId)
        .eq('scope_key', scopeRes.scopeKey)
        .eq('editor_type', editorType)
        .eq('project_id', projectId)
        .maybeSingle();

      if (error) {
        return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      }
      if (!row) {
        return NextResponse.json(
          { ok: false, error: 'Versão não encontrada para este projeto/editor.' },
          { status: 404 }
        );
      }

      return NextResponse.json({
        ok: true,
        version: {
          id: row.id,
          projectId: row.project_id,
          editorType: row.editor_type,
          scopeKey: row.scope_key,
          title: row.title,
          aspectRatio: row.aspect_ratio,
          createdAt: row.created_at,
          label: row.label || undefined,
          source: row.source || 'manual',
          draft: row.draft_payload,
        },
      });
    }

    // Listagem leve (resumo sem baixar draft_payload completo)
    const { data: rows, error } = await supabase
      .from('studio_project_versions')
      .select('id, project_id, editor_type, scope_key, title, aspect_ratio, slides_count, created_at, label, source')
      .eq('scope_key', scopeRes.scopeKey)
      .eq('editor_type', editorType)
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      // Fallback gracioso caso migration 27 ainda não tenha sido aplicada no banco
      if (error.code === '42P01' || error.message?.includes('studio_project_versions')) {
        return NextResponse.json({ ok: true, versions: [], tablePending: true });
      }
      return NextResponse.json({ ok: false, versions: [], error: error.message }, { status: 500 });
    }

    const versions = (rows || [])
      .filter((r: any) => r.project_id === projectId && r.editor_type === editorType && r.scope_key === scopeRes.scopeKey)
      .map((r: any) => ({
        id: r.id,
        projectId: r.project_id,
        editorType: r.editor_type,
        scopeKey: r.scope_key,
        title: r.title,
        aspectRatio: r.aspect_ratio,
        slidesCount: r.slides_count ?? 1,
        createdAt: r.created_at,
        label: r.label || undefined,
        source: r.source || 'manual',
      }));

    return NextResponse.json({ ok: true, versions });
  } catch {
    return NextResponse.json({ ok: false, versions: [] }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const scopeParam = typeof body.scope === 'string' ? body.scope : null;
    const orgSlug = String(body.orgSlug || '');
    const projectId = sanitizeKeyPart(body.projectId || body.draft?.draftId || body.draft?.id);
    const editorType = normalizeEditorType(body.editorType || body.draft?.editorType);
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 120) : undefined;
    const source = body.source === 'autosave' || body.source === 'restore' ? body.source : 'manual';

    if (!projectId || !editorType || !body.draft) {
      return NextResponse.json(
        { ok: false, error: 'projectId, editorType e draft são obrigatórios.' },
        { status: 400 }
      );
    }

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false }, { status: 401 });

    const scopeRes = await resolveScope(supabase, user.id, scopeParam, orgSlug);
    if (!scopeRes.ok) {
      return NextResponse.json({ ok: false, error: scopeRes.error }, { status: scopeRes.status });
    }

    const cleanDraft = sanitizeDraftForStorage({
      ...body.draft,
      draftId: projectId,
      editorType,
      scopeKey: scopeRes.scopeKey,
    });
    const slidesCount = Array.isArray(cleanDraft.slides) ? cleanDraft.slides.length : 1;
    const title = String(label || cleanDraft.title || 'Versão sem título').trim();
    const createdAt = new Date().toISOString();

    const { data: inserted, error } = await supabase
      .from('studio_project_versions')
      .insert({
        user_id: user.id,
        org_id: scopeRes.orgId,
        scope_key: scopeRes.scopeKey,
        editor_type: editorType,
        project_id: projectId,
        title,
        aspect_ratio: cleanDraft.aspectRatio || '1:1',
        slides_count: slidesCount,
        label: label || null,
        source,
        draft_payload: cleanDraft,
        created_at: createdAt,
      })
      .select('id, project_id, editor_type, scope_key, title, aspect_ratio, slides_count, created_at, label, source')
      .single();

    // Espelho no Cofre isolado por projeto/editorType
    void (async () => {
      try {
        const serverUrl = getEdgeStorageServerUrl();
        if (!serverUrl) return;
        let ticket = '';
        if (scopeRes.isPersonal) {
          const userSession = await issueUserStorageSession(supabase, user.id);
          ticket = userSession.vaultTicket.ticket;
        } else if (scopeRes.orgId) {
          const orgSession = await issueOrganizationVaultSession(supabase, user.id, scopeRes.orgId);
          if (!orgSession.canWriteOrgVault) return;
          ticket = orgSession.vaultTicket.ticket;
        }
        if (!ticket) return;

        const versionId = inserted?.id || `v-${Date.now()}`;
        const folderPath = `${ORG_DRIVE_PATHS.STUDIO_DRAFTS}/versoes/${editorType}/${projectId}`;
        const fileName = `${versionId}.studio.json`;
        const jsonBlob = new Blob(
          [JSON.stringify({ id: versionId, projectId, editorType, scopeKey: scopeRes.scopeKey, title, createdAt, draft: cleanDraft })],
          { type: 'application/json' }
        );
        const formData = new FormData();
        formData.append('file', jsonBlob, fileName);
        formData.append('folderPath', folderPath);

        await fetch(`${serverUrl}/api/tenant/upload`, {
          method: 'POST',
          headers: { 'x-tenant-ticket': ticket },
          body: formData,
          signal: AbortSignal.timeout(8000),
        });
      } catch {
        // Cofre offline não bloqueia salvamento de versão
      }
    })();

    if (error) {
      if (error.code === '42P01' || error.message?.includes('studio_project_versions')) {
        return NextResponse.json({
          ok: true,
          tablePending: true,
          version: {
            id: `local-${Date.now()}`,
            projectId,
            editorType,
            scopeKey: scopeRes.scopeKey,
            title,
            aspectRatio: cleanDraft.aspectRatio || '1:1',
            slidesCount,
            createdAt,
            label,
            source,
          },
        });
      }
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      version: {
        id: inserted.id,
        projectId: inserted.project_id,
        editorType: inserted.editor_type,
        scopeKey: inserted.scope_key,
        title: inserted.title,
        aspectRatio: inserted.aspect_ratio,
        slidesCount: inserted.slides_count,
        createdAt: inserted.created_at,
        label: inserted.label || undefined,
        source: inserted.source,
      },
    });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
