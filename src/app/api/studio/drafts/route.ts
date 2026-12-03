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
import { rehydrateStudioDraftAction } from '@/app/(dashboard)/organizacoes/studio-actions';

async function resolveVerifiedOrgId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  orgSlug: string
): Promise<{ ok: true; orgId: string } | { ok: false; status: number; error: string }> {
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

  return { ok: true, orgId: org.id };
}

async function checkCanViewOrgDrafts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string
): Promise<boolean> {
  const { data, error } = await supabase.rpc('can_view_org_member_drafts', { p_org_id: orgId });
  if (!error) return Boolean(data);
  return false;
}

async function checkIsOrgAdmin(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  orgId: string
): Promise<boolean> {
  if (userId === PRIMARY_ADMIN_UUID) return true;
  const { data, error } = await supabase.rpc('is_org_admin', { p_org_id: orgId });
  if (!error) return Boolean(data);
  return false;
}

export async function GET(req: NextRequest) {
  try {
    const scopeParam = req.nextUrl.searchParams.get('scope');
    const orgSlug = req.nextUrl.searchParams.get('orgSlug') || req.nextUrl.searchParams.get('org') || '';
    const mode = req.nextUrl.searchParams.get('mode') || '';
    const isPersonal = scopeParam === 'personal' || (!orgSlug && scopeParam !== 'org');

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ drafts: [] }, { status: 401 });

    // Modo Lixeira: lista rascunhos na lixeira (soft-deleted) do escopo
    if (mode === 'trash') {
      let trashQuery = supabase
        .from('studio_draft_versions')
        .select('id, user_id, draft_id, slot_index, title, aspect_ratio, draft_kind, draft_payload, updated_at, deleted_at, deleted_by, scope_key')
        .not('deleted_at', 'is', null)
        .order('deleted_at', { ascending: false });

      let isOrgAdmin = isPersonal;
      if (isPersonal) {
        trashQuery = trashQuery.eq('user_id', user.id).eq('scope_key', `personal:${user.id}`);
      } else {
        const orgCheck = await resolveVerifiedOrgId(supabase, user.id, orgSlug);
        if (!orgCheck.ok) {
          return NextResponse.json({ drafts: [], error: orgCheck.error }, { status: orgCheck.status });
        }
        isOrgAdmin = await checkIsOrgAdmin(supabase, user.id, orgCheck.orgId);
        trashQuery = trashQuery.eq('org_id', orgCheck.orgId);
      }

      const { data: trashRows, error: trashErr } = await trashQuery;
      if (trashErr) {
        return NextResponse.json({ drafts: [], isOrgAdmin, error: trashErr.message }, { status: 500 });
      }
      const trashDrafts = (trashRows || []).map((r: any) => {
        const payload = typeof r.draft_payload === 'string' ? JSON.parse(r.draft_payload) : (r.draft_payload || {});
        const draftId = r.draft_id || payload.draftId || payload.id || `draft-slot-${r.slot_index ?? r.id}`;
        return {
          ...payload,
          id: payload.id || draftId,
          draftId,
          dbId: r.id,
          slotIndex: r.slot_index ?? 1,
          draftKind: r.draft_kind || payload.draftKind || 'visual',
          title: r.title || payload.title || 'Rascunho',
          aspectRatio: r.aspect_ratio || payload.aspectRatio || '1:1',
          slides: Array.isArray(payload.slides) ? payload.slides : [],
          updatedAt: r.updated_at,
          deletedAt: r.deleted_at,
          deletedBy: r.deleted_by,
          authorUserId: r.user_id,
        };
      });
      return NextResponse.json({ drafts: trashDrafts, isOrgAdmin });
    }

    // Modo Supervisão: lista rascunhos de todos os membros da organização (somente leitura)
    if (mode === 'supervisor' && !isPersonal) {
      const orgCheck = await resolveVerifiedOrgId(supabase, user.id, orgSlug);
      if (!orgCheck.ok) {
        return NextResponse.json({ drafts: [], error: orgCheck.error }, { status: orgCheck.status });
      }
      const allowed = await checkCanViewOrgDrafts(supabase, orgCheck.orgId);
      if (!allowed) {
        return NextResponse.json({ drafts: [], error: 'Supervisão restrita ao responsável.' }, { status: 403 });
      }

      const [draftsRes, membersRes] = await Promise.all([
        supabase
          .from('studio_draft_versions')
          .select('id, user_id, draft_id, slot_index, title, aspect_ratio, draft_kind, draft_payload, updated_at')
          .eq('org_id', orgCheck.orgId)
          .is('deleted_at', null)
          .neq('user_id', user.id)
          .order('updated_at', { ascending: false }),
        supabase
          .from('organization_members')
          .select('user_id, full_name, avatar_url, org_role')
          .eq('organization_id', orgCheck.orgId),
      ]);

      const memberMap = new Map((membersRes.data || []).map((m: any) => [m.user_id, m]));
      const rawRows = draftsRes.data || [];
      const draftIds = rawRows.map((r: any) => r.id).filter(Boolean);

      const feedbackByDraft = new Map<string, any[]>();
      if (draftIds.length > 0) {
        const { data: fbRows } = await supabase
          .from('studio_draft_feedback')
          .select('id, draft_id, author_id, body_markdown, read_at, created_at')
          .in('draft_id', draftIds)
          .order('created_at', { ascending: false });

        for (const fb of fbRows || []) {
          const list = feedbackByDraft.get(fb.draft_id) || [];
          const authorM = memberMap.get(fb.author_id);
          list.push({ ...fb, author_name: authorM?.full_name || 'Responsável' });
          feedbackByDraft.set(fb.draft_id, list);
        }
      }

      const supervised = await Promise.all(
        rawRows.map(async (r: any) => {
          const payload = typeof r.draft_payload === 'string' ? JSON.parse(r.draft_payload) : (r.draft_payload || {});
          const baseDraft = {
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
          const rehydrated = await rehydrateStudioDraftAction(baseDraft, orgSlug, orgCheck.orgId, {
            supervisorMode: true,
            draftOwnerUserId: r.user_id,
          });
          const author = memberMap.get(r.user_id);
          return {
            ...rehydrated.draft,
            authorUserId: r.user_id,
            authorName: author?.full_name || 'Membro',
            authorAvatarUrl: author?.avatar_url || null,
            feedbacks: feedbackByDraft.get(r.id) || [],
          };
        })
      );

      return NextResponse.json({ drafts: supervised });
    }

    let query = supabase
      .from('studio_draft_versions')
      .select('id, draft_id, slot_index, title, aspect_ratio, draft_kind, draft_payload, updated_at, revision, last_saved_by, scope_key')
      .eq('user_id', user.id)
      .is('deleted_at', null)
      .order('updated_at', { ascending: false });

    if (isPersonal) {
      query = query.eq('scope_key', `personal:${user.id}`);
    } else {
      const orgCheck = await resolveVerifiedOrgId(supabase, user.id, orgSlug);
      if (!orgCheck.ok) {
        return NextResponse.json({ drafts: [], error: orgCheck.error }, { status: orgCheck.status });
      }
      query = query.eq('scope_key', `org:${orgCheck.orgId}`);
    }

    const { data, error } = await query;
    if (error) {
      if (!isPersonal && (error.code === '42703' || error.message?.includes('scope_key') || error.message?.includes('draft_kind'))) {
        const orgCheck = await resolveVerifiedOrgId(supabase, user.id, orgSlug);
        if (orgCheck.ok) {
          const fallbackRes = await supabase
            .from('studio_draft_versions')
            .select('id, slot_index, title, aspect_ratio, draft_payload, updated_at')
            .eq('user_id', user.id)
            .eq('org_id', orgCheck.orgId)
            .order('slot_index');
          const drafts = (fallbackRes.data || []).map((r: any) => {
            const payload = typeof r.draft_payload === 'string' ? JSON.parse(r.draft_payload) : (r.draft_payload || {});
            return {
              ...payload,
              dbId: r.id,
              slotIndex: r.slot_index,
              title: r.title || payload.title || `Rascunho ${r.slot_index}`,
              aspectRatio: r.aspect_ratio || payload.aspectRatio || '1:1',
              slides: Array.isArray(payload.slides) ? payload.slides : [],
              updatedAt: r.updated_at,
            };
          });
          return NextResponse.json({ drafts });
        }
      }
      return NextResponse.json({ drafts: [] });
    }

    const rows = data || [];
    const unreadMap = new Map<string, number>();
    const feedbackMap = new Map<string, any[]>();
    const draftIds = rows.map((r: any) => r.id).filter(Boolean);
    if (!isPersonal && draftIds.length > 0) {
      const { data: fbRows } = await supabase
        .from('studio_draft_feedback')
        .select('id, draft_id, author_id, body_markdown, read_at, created_at')
        .in('draft_id', draftIds)
        .order('created_at', { ascending: false });
      for (const fb of fbRows || []) {
        const list = feedbackMap.get(fb.draft_id) || [];
        list.push(fb);
        feedbackMap.set(fb.draft_id, list);
        if (!fb.read_at) {
          unreadMap.set(fb.draft_id, (unreadMap.get(fb.draft_id) || 0) + 1);
        }
      }
    }

    const drafts = rows.map((r: any) => {
      const payload = typeof r.draft_payload === 'string' ? JSON.parse(r.draft_payload) : (r.draft_payload || {});
      const editorType =
        payload.editorType ||
        payload.editorMode ||
        (r.aspect_ratio === 'a4' || r.aspect_ratio === 'a3' || r.aspect_ratio === 'panfleto' || r.aspect_ratio === 'custom'
          ? 'grafica'
          : 'imagem');
      const draftId = r.draft_id || payload.draftId || payload.id || `draft-slot-${r.slot_index ?? r.id}`;
      return {
        ...payload,
        id: payload.id || draftId,
        draftId,
        dbId: r.id,
        slotIndex: r.slot_index,
        editorType,
        draftKind: r.draft_kind || payload.draftKind || 'visual',
        title: r.title || payload.title || `Rascunho ${r.slot_index}`,
        isCustomTitle: Boolean(payload.isCustomTitle),
        draftStatus: payload.draftStatus === 'published' ? 'published' : 'draft',
        aspectRatio: r.aspect_ratio || payload.aspectRatio || '1:1',
        slides: Array.isArray(payload.slides) ? payload.slides : [],
        updatedAt: r.updated_at,
        revision: typeof r.revision === 'number' ? r.revision : 1,
        lastSavedBy: r.last_saved_by || r.user_id,
        unreadFeedbackCount: unreadMap.get(r.id) || 0,
        feedbacks: feedbackMap.get(r.id) || [],
      };
    });
    return NextResponse.json({ drafts });
  } catch {
    return NextResponse.json({ drafts: [] }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { slotIndex, orgSlug, scope, draft, force, editorMode, expectedRevision } = await req.json();
    const slotNum = Number.isInteger(Number(slotIndex)) && Number(slotIndex) >= 1 ? Number(slotIndex) : 1;

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false }, { status: 401 });

    const isPersonal = scope === 'personal' || (!orgSlug && scope !== 'org');
    let orgId: string | null = null;
    let scopeKey = `personal:${user.id}`;

    if (!isPersonal) {
      const orgCheck = await resolveVerifiedOrgId(supabase, user.id, String(orgSlug || ''));
      if (!orgCheck.ok) {
        return NextResponse.json({ ok: false, error: orgCheck.error }, { status: orgCheck.status });
      }
      orgId = orgCheck.orgId;
      scopeKey = `org:${orgCheck.orgId}`;
    }

    const cleanDraft = sanitizeDraftForStorage(draft);
    const draftKind = cleanDraft.draftKind === 'project' ? 'project' : 'visual';
    const editorType =
      cleanDraft.editorType ||
      (editorMode === 'grafica' || editorMode === 'video' || editorMode === 'imagem' ? editorMode : 'imagem');
    const draftId = String(cleanDraft.draftId || cleanDraft.id || `draft-slot-${slotNum}`)
      .trim()
      .replace(/[^a-zA-Z0-9_.-]/g, '_')
      .slice(0, 120);
    const clientUpdatedMs = cleanDraft.updatedAt ? Date.parse(cleanDraft.updatedAt) : NaN;

    const hasIncomingContent =
      Array.isArray(cleanDraft.slides) &&
      cleanDraft.slides.some(
        (s: any) =>
          (Array.isArray(s?.layers) && s.layers.length > 0) ||
          (s?.vectorScene && Array.isArray(s.vectorScene.nodes) && s.vectorScene.nodes.length > 0) ||
          Boolean(s?.backgroundImageUrl || s?.backgroundGradient)
      );

    // Proteção contra race conditions & Empty-State Guard:
    // não sobrescreve versão mais recente nem arte não-vazia com payload vazio
    let currentRevision = 1;
    if (!force) {
      const { data: existingRow } = await supabase
        .from('studio_draft_versions')
        .select('updated_at, draft_payload, revision, last_saved_by')
        .eq('user_id', user.id)
        .eq('scope_key', scopeKey)
        .eq('draft_id', draftId)
        .maybeSingle();

      if (typeof existingRow?.revision === 'number') {
        currentRevision = existingRow.revision;
      }

      if (
        typeof expectedRevision === 'number' &&
        typeof existingRow?.revision === 'number' &&
        existingRow.revision !== expectedRevision &&
        existingRow.last_saved_by &&
        existingRow.last_saved_by !== user.id
      ) {
        return NextResponse.json(
          {
            ok: false,
            conflict: true,
            revision: existingRow.revision,
            lastSavedBy: existingRow.last_saved_by,
            updatedAt: existingRow.updated_at,
            error: `Conflito de revisão: servidor na v${existingRow.revision}.`,
          },
          { status: 409 }
        );
      }

      if (existingRow?.updated_at && Number.isFinite(clientUpdatedMs)) {
        const serverMs = Date.parse(existingRow.updated_at);
        if (Number.isFinite(serverMs) && serverMs - clientUpdatedMs > 1500) {
          return NextResponse.json({ ok: true, skippedStale: true, updatedAt: existingRow.updated_at });
        }
      }

      if (existingRow?.draft_payload && !hasIncomingContent) {
        const prevPayload =
          typeof existingRow.draft_payload === 'string'
            ? JSON.parse(existingRow.draft_payload)
            : existingRow.draft_payload;
        const hadPrevContent =
          Array.isArray(prevPayload?.slides) &&
          prevPayload.slides.some(
            (s: any) =>
              (Array.isArray(s?.layers) && s.layers.length > 0) ||
              (s?.vectorScene && Array.isArray(s.vectorScene.nodes) && s.vectorScene.nodes.length > 0) ||
              Boolean(s?.backgroundImageUrl || s?.backgroundGradient)
          );
        if (hadPrevContent) {
          return NextResponse.json(
            { ok: false, skippedEmptyOverwrite: true, error: 'Proteção ativa: bloqueado overwrite vazio sobre arte salva.' },
            { status: 409 }
          );
        }
      }
    }

    const savedAtIso = new Date().toISOString();
    const enrichedPayload = {
      ...cleanDraft,
      id: cleanDraft.id || draftId,
      draftId,
      editorType,
      editorMode: editorMode || editorType,
      isCustomTitle: Boolean(cleanDraft.isCustomTitle),
      draftStatus: cleanDraft.draftStatus === 'published' ? 'published' : 'draft',
      updatedAt: savedAtIso,
    };
    const nextRevision = currentRevision + 1;
    const { error } = await supabase.from('studio_draft_versions').upsert({
      user_id: user.id,
      org_id: orgId,
      scope_key: scopeKey,
      draft_id: draftId,
      slot_index: slotNum,
      draft_kind: draftKind,
      title: cleanDraft.title || `Rascunho ${slotNum}`,
      aspect_ratio: cleanDraft.aspectRatio || '1:1',
      draft_payload: enrichedPayload,
      revision: nextRevision,
      last_saved_by: user.id,
      deleted_at: null,
      deleted_by: null,
      updated_at: savedAtIso,
    }, { onConflict: 'user_id,scope_key,draft_id' });

    if (error) {
      if (orgId && (error.code === '42703' || error.message?.includes('scope_key') || error.message?.includes('draft_kind'))) {
        const { error: fbErr } = await supabase.from('studio_draft_versions').upsert({
          user_id: user.id,
          org_id: orgId,
          slot_index: slotNum,
          title: cleanDraft.title || `Rascunho ${slotNum}`,
          aspect_ratio: cleanDraft.aspectRatio || '1:1',
          draft_payload: cleanDraft,
          updated_at: savedAtIso,
        }, { onConflict: 'user_id,org_id,slot_index' });
        if (fbErr) return NextResponse.json({ ok: false, error: fbErr.message }, { status: 500 });
        return NextResponse.json({
      ok: true,
      updatedAt: savedAtIso,
      revision: nextRevision,
      lastSavedBy: user.id,
    });
      }
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    // Espelho best-effort no Cofre (pasta studio/rascunhos) para visibilidade e recuperação
    void (async () => {
      try {
        const serverUrl = getEdgeStorageServerUrl();
        if (!serverUrl) return;
        let ticket = '';
        if (isPersonal) {
          const userSession = await issueUserStorageSession(supabase, user.id);
          ticket = userSession.vaultTicket.ticket;
        } else if (orgId) {
          const orgSession = await issueOrganizationVaultSession(supabase, user.id, orgId);
          if (!orgSession.canWriteOrgVault) return;
          ticket = orgSession.vaultTicket.ticket;
        }
        if (!ticket) return;

        const fileName = `rascunho-${editorType}-${draftId}.studio.json`;
        const folderPath = ORG_DRIVE_PATHS.STUDIO_DRAFTS;
        const jsonBlob = new Blob(
          [JSON.stringify({ slotIndex: slotNum, draftId, editorType, scope: isPersonal ? 'personal' : 'org', orgSlug, editorMode, updatedAt: savedAtIso, draft: enrichedPayload })],
          { type: 'application/json' }
        );
        const formData = new FormData();
        formData.append('file', jsonBlob, fileName);
        formData.append('folderPath', folderPath);

        const uploadRes = await fetch(`${serverUrl}/api/tenant/upload`, {
          method: 'POST',
          headers: { 'x-tenant-ticket': ticket },
          body: formData,
          signal: AbortSignal.timeout(8000),
        });
        if (uploadRes.ok) {
          await supabase.from('user_files_index').upsert({
            user_id: user.id,
            organization_id: orgId,
            relative_path: `${folderPath}/${fileName}`,
            file_name: fileName,
            mime_type: 'application/json',
            file_size: jsonBlob.size,
            category: 'Rascunhos Studio',
            album: 'Studio',
            updated_at: savedAtIso,
          }, { onConflict: orgId ? 'organization_id,relative_path' : 'user_id,relative_path' });
        }
      } catch {
        // Cofre Edge offline não deve falhar o auto-save principal
      }
    })();

    return NextResponse.json({
      ok: true,
      updatedAt: savedAtIso,
      revision: nextRevision,
      lastSavedBy: user.id,
    });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });

    if (body.action === 'rename' && body.title && (body.draftId || body.slotIndex)) {
      const nextTitle = String(body.title).trim().slice(0, 120);
      if (!nextTitle) {
        return NextResponse.json({ ok: false, error: 'Título inválido.' }, { status: 400 });
      }
      const scopeParam = typeof body.scope === 'string' ? body.scope : null;
      const orgSlug = String(body.orgSlug || '');
      const isPersonal = scopeParam === 'personal' || (!orgSlug && scopeParam !== 'org');
      let scopeKey = `personal:${user.id}`;
      if (!isPersonal) {
        const orgCheck = await resolveVerifiedOrgId(supabase, user.id, orgSlug);
        if (!orgCheck.ok) {
          return NextResponse.json({ ok: false, error: orgCheck.error }, { status: orgCheck.status });
        }
        scopeKey = `org:${orgCheck.orgId}`;
      }
      let q = supabase
        .from('studio_draft_versions')
        .update({ title: nextTitle, updated_at: new Date().toISOString() })
        .eq('user_id', user.id)
        .eq('scope_key', scopeKey);
      if (body.draftId && typeof body.draftId === 'string' && /^[0-9a-f-]{36}$/i.test(body.draftId)) {
        q = q.eq('id', body.draftId);
      } else if (body.slotIndex) {
        q = q.eq('slot_index', Number(body.slotIndex));
      }
      const { error } = await q;
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      return NextResponse.json({ ok: true, title: nextTitle });
    }

    if (body.action === 'mark_read' && body.draftId) {
      const { error } = await supabase
        .from('studio_draft_feedback')
        .update({ read_at: new Date().toISOString() })
        .eq('draft_id', body.draftId)
        .is('read_at', null);
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'send_feedback' && body.draftId && body.orgSlug && body.message) {
      const orgCheck = await resolveVerifiedOrgId(supabase, user.id, String(body.orgSlug));
      if (!orgCheck.ok) {
        return NextResponse.json({ ok: false, error: orgCheck.error }, { status: orgCheck.status });
      }
      const allowed = await checkCanViewOrgDrafts(supabase, orgCheck.orgId);
      if (!allowed) {
        return NextResponse.json({ ok: false, error: 'Sem permissão de supervisão.' }, { status: 403 });
      }
      const { data, error } = await supabase
        .from('studio_draft_feedback')
        .insert({
          draft_id: body.draftId,
          organization_id: orgCheck.orgId,
          author_id: user.id,
          body_markdown: String(body.message).trim(),
        })
        .select('id, draft_id, author_id, body_markdown, read_at, created_at')
        .single();
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      return NextResponse.json({ ok: true, feedback: data });
    }

    if (body.action === 'move_to_trash' && (body.draftId || body.slotIndex)) {
      const scopeParam = typeof body.scope === 'string' ? body.scope : null;
      const orgSlug = String(body.orgSlug || '');
      const isPersonal = scopeParam === 'personal' || (!orgSlug && scopeParam !== 'org');
      let scopeKey = `personal:${user.id}`;
      if (!isPersonal) {
        const orgCheck = await resolveVerifiedOrgId(supabase, user.id, orgSlug);
        if (!orgCheck.ok) {
          return NextResponse.json({ ok: false, error: orgCheck.error }, { status: orgCheck.status });
        }
        scopeKey = `org:${orgCheck.orgId}`;
      }
      let q = supabase
        .from('studio_draft_versions')
        .update({ deleted_at: new Date().toISOString(), deleted_by: user.id })
        .eq('scope_key', scopeKey);
      if (isPersonal) {
        q = q.eq('user_id', user.id);
      }
      if (body.draftId && typeof body.draftId === 'string') {
        if (/^[0-9a-f-]{36}$/i.test(body.draftId)) {
          q = q.or(`id.eq.${body.draftId},draft_id.eq.${body.draftId}`);
        } else {
          q = q.eq('draft_id', body.draftId);
        }
      } else if (body.slotIndex) {
        q = q.eq('user_id', user.id).eq('slot_index', Number(body.slotIndex));
      }
      const { error } = await q;
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      return NextResponse.json({ ok: true });
    }

    if (body.action === 'restore' && body.draftId) {
      const scopeParam = typeof body.scope === 'string' ? body.scope : null;
      const orgSlug = String(body.orgSlug || '');
      const isPersonal = scopeParam === 'personal' || (!orgSlug && scopeParam !== 'org');
      let scopeKey = `personal:${user.id}`;
      if (!isPersonal) {
        const orgCheck = await resolveVerifiedOrgId(supabase, user.id, orgSlug);
        if (!orgCheck.ok) {
          return NextResponse.json({ ok: false, error: orgCheck.error }, { status: orgCheck.status });
        }
        scopeKey = `org:${orgCheck.orgId}`;
      }
      let q = supabase
        .from('studio_draft_versions')
        .update({ deleted_at: null, deleted_by: null, updated_at: new Date().toISOString() })
        .eq('scope_key', scopeKey);
      if (isPersonal) {
        q = q.eq('user_id', user.id);
      }
      if (/^[0-9a-f-]{36}$/i.test(String(body.draftId))) {
        q = q.or(`id.eq.${body.draftId},draft_id.eq.${body.draftId}`);
      } else {
        q = q.eq('draft_id', String(body.draftId));
      }
      const { error } = await q;
      if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: false, error: 'Ação inválida.' }, { status: 400 });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const draftIdParam = req.nextUrl.searchParams.get('draftId');
    const slotParam = req.nextUrl.searchParams.get('slotIndex') || req.nextUrl.searchParams.get('slot');
    const orgSlug = req.nextUrl.searchParams.get('orgSlug') || req.nextUrl.searchParams.get('org') || '';
    const scopeParam = req.nextUrl.searchParams.get('scope');
    const isPersonal = scopeParam === 'personal' || (!orgSlug && scopeParam !== 'org');

    if (!draftIdParam && !slotParam) {
      return NextResponse.json({ ok: false, error: 'Rascunho não informado' }, { status: 400 });
    }

    const slotIndex = slotParam ? Number.parseInt(slotParam, 10) : null;
    if (slotParam && (!slotIndex || !Number.isInteger(slotIndex) || slotIndex < 1)) {
      return NextResponse.json({ ok: false, error: 'Slot inválido' }, { status: 400 });
    }

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false }, { status: 401 });

    let deleteQuery = supabase.from('studio_draft_versions').delete();

    if (isPersonal) {
      deleteQuery = deleteQuery.eq('user_id', user.id).eq('scope_key', `personal:${user.id}`);
    } else {
      const orgCheck = await resolveVerifiedOrgId(supabase, user.id, orgSlug);
      if (!orgCheck.ok) {
        return NextResponse.json({ ok: false, error: orgCheck.error }, { status: orgCheck.status });
      }
      // RBAC estrito: apenas administradores da organização podem executar hard-delete na Lixeira da Org
      const isOrgAdmin = await checkIsOrgAdmin(supabase, user.id, orgCheck.orgId);
      if (!isOrgAdmin) {
        return NextResponse.json(
          { ok: false, error: 'Apenas administradores da organização podem excluir rascunhos definitivamente.' },
          { status: 403 }
        );
      }
      deleteQuery = deleteQuery.eq('scope_key', `org:${orgCheck.orgId}`);
    }

    if (draftIdParam) {
      if (/^[0-9a-f-]{36}$/i.test(draftIdParam)) {
        deleteQuery = deleteQuery.or(`id.eq.${draftIdParam},draft_id.eq.${draftIdParam}`);
      } else {
        deleteQuery = deleteQuery.eq('draft_id', draftIdParam);
      }
    } else if (slotIndex !== null) {
      deleteQuery = deleteQuery.eq('slot_index', slotIndex);
    }

    const { error } = await deleteQuery;
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
