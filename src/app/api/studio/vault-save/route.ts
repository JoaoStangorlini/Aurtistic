// Este programa é um software livre (Licença AGPLv3)
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { issueUserStorageSession, issueOrganizationVaultSession, getEdgeStorageServerUrl } from '@/lib/edge-ticket';
import {
  ORG_DRIVE_PATHS,
  isSafeOrgDrivePath,
  normalizeOrgDrivePath,
  resolveVirtualShortcutPath,
  type VirtualShortcutRecord,
} from '@/lib/studio/org-drive-paths';

function sanitizeFileName(raw: unknown): string {
  const base = String(raw || '')
    .replace(/[\x00-\x1f<>:"/\\|?*]+/g, '_')
    .trim();
  if (!base || base === '.' || base === '..') return '';
  return base.slice(0, 180);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const {
      targetFolder: rawFolder,
      fileName: rawFileName,
      orgSlug,
      scope,
      payload,
      projectId,
      isOverride,
      overrideReason,
      queuedJobId,
    } = body as Record<string, any>;

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });

    const cleanFileName = sanitizeFileName(rawFileName);
    if (!cleanFileName) {
      return NextResponse.json({ ok: false, error: 'Nome de arquivo inválido.' }, { status: 400 });
    }

    const isPersonal = scope === 'personal' || (!orgSlug && scope !== 'org');
    let orgId: string | null = null;
    let effectiveTargetFolder = String(rawFolder || '')
      .trim()
      .replace(/^\/+|\/+$/g, '')
      .replace(/^orgs\/[^/]+\/?/, '');

    if (!effectiveTargetFolder) {
      effectiveTargetFolder = String(rawFolder || '').includes('modelo')
        ? ORG_DRIVE_PATHS.STUDIO_TEMPLATES
        : ORG_DRIVE_PATHS.STUDIO_READY;
    }

    if (!isSafeOrgDrivePath(effectiveTargetFolder)) {
      return NextResponse.json(
        { ok: false, error: 'Caminho de pasta inválido ou inseguro para o Drive.' },
        { status: 400 }
      );
    }
    effectiveTargetFolder = normalizeOrgDrivePath(effectiveTargetFolder);

    let physicalTargetFolder = effectiveTargetFolder;
    let wasShortcut = false;
    let ticket = '';

    if (isPersonal) {
      const userSession = await issueUserStorageSession(supabase, user.id);
      ticket = userSession.vaultTicket.ticket;
    } else {
      const { data: org } = await supabase
        .from('organizations')
        .select('id')
        .ilike('slug', String(orgSlug || '').trim())
        .maybeSingle();
      if (!org) {
        return NextResponse.json({ ok: false, error: 'Organização não encontrada.' }, { status: 404 });
      }
      orgId = org.id;
      const orgSession = await issueOrganizationVaultSession(supabase, user.id, org.id);
      if (!orgSession.canWriteOrgVault) {
        return NextResponse.json(
          { ok: false, error: 'Sem permissão de gravação no cofre da organização.' },
          { status: 403 }
        );
      }
      ticket = orgSession.vaultTicket.ticket;

      // 1. Resolve atalhos virtuais (V3-Q7) ANTES da trava P7-A
      const { data: shortcutRows } = await supabase
        .from('user_files_index')
        .select(
          'relative_path, organization_id, is_virtual_shortcut, shortcut_target_path, shortcut_target_org_id, display_name_snapshot'
        )
        .eq('organization_id', org.id)
        .eq('is_virtual_shortcut', true);

      const resolved = resolveVirtualShortcutPath(
        effectiveTargetFolder,
        (shortcutRows || []) as VirtualShortcutRecord[],
        { currentOrgId: org.id, maxDepth: 1 }
      );

      if (!resolved.ok) {
        return NextResponse.json(
          { ok: false, error: resolved.error, errorCode: resolved.errorCode },
          { status: 400 }
        );
      }

      if (resolved.resolvedOrgId && resolved.resolvedOrgId !== org.id) {
        return NextResponse.json(
          { ok: false, error: 'Gravação cruzada entre organizações via atalho virtual não permitida.' },
          { status: 403 }
        );
      }

      physicalTargetFolder = resolved.resolvedPath;
      wasShortcut = resolved.wasShortcut;

      // 2. Trava server-side P7-A unificada sobre o caminho FÍSICO resolvido
      // Protegidos: ROTEIROS_OFICIAL, INSTAGRAM_OFICIAL, POSTERS_OFICIAL, raiz VIDEOS_OFICIAL, studio/prontos
      // Livres: PROJETOS_WIP, VIDEOS_OFICIAL/brutos, studio/modelos, 1 - Equipe, 2 - Administração, Equipes/*
      if (resolved.requiresP7AApproval && projectId) {
        const { data: proj } = await supabase
          .from('studio_projects')
          .select('phase')
          .eq('id', projectId)
          .eq('organization_id', org.id)
          .maybeSingle();

        if (!proj) {
          return NextResponse.json(
            { ok: false, error: 'Projeto do Studio não encontrado nesta organização.' },
            { status: 404 }
          );
        }

        const targetRelFilePath = `${physicalTargetFolder}/${cleanFileName}`;
        if (proj.phase !== 'aprovado') {
          if (!isOverride) {
            return NextResponse.json(
              {
                ok: false,
                error: `Publicação em "${physicalTargetFolder}" bloqueada antes da aprovação final (P7-A).`,
              },
              { status: 403 }
            );
          }

          const cleanReason = String(overrideReason || '').trim();
          if (cleanReason.length < 5) {
            return NextResponse.json(
              {
                ok: false,
                error: 'Justificativa de override obrigatória (mínimo 5 caracteres) para P7-A.',
              },
              { status: 400 }
            );
          }

          const { error: auditErr } = await supabase.from('studio_publish_audit_log').insert({
            project_id: projectId,
            organization_id: org.id,
            target: resolved.auditTarget,
            project_phase_snapshot: proj.phase,
            was_approved: false,
            was_override: true,
            override_reason: cleanReason,
            published_by: user.id,
            vault_relative_path: targetRelFilePath,
          });
          if (auditErr) {
            return NextResponse.json({ ok: false, error: auditErr.message }, { status: 403 });
          }
        } else {
          await supabase.from('studio_publish_audit_log').insert({
            project_id: projectId,
            organization_id: org.id,
            target: resolved.auditTarget,
            project_phase_snapshot: proj.phase,
            was_approved: true,
            was_override: false,
            published_by: user.id,
            vault_relative_path: targetRelFilePath,
          });
        }
      }
    }

    const isModelo = physicalTargetFolder.includes('modelos');
    const category = isModelo ? 'Modelos Studio' : 'Artes Prontas';
    const album = 'Studio';

    const serverUrl = getEdgeStorageServerUrl();
    if (!ticket || !serverUrl) {
      return NextResponse.json(
        { ok: false, edgeOffline: true, error: 'Servidor de armazenamento ou ticket indisponível.' },
        { status: 503 }
      );
    }

    // 3. Enviar payload JSON/texto para o daemon server.js (/api/tenant/upload)
    const isTextPayload = typeof payload?.rawContent === 'string';
    const jsonStr = isTextPayload
      ? String(payload.rawContent)
      : JSON.stringify({
          title: payload?.title,
          aspectRatio: payload?.aspectRatio,
          slides: payload?.slides,
          previewDataUrl: payload?.previewDataUrl,
          orgSlug: isPersonal ? undefined : orgSlug,
          scope: isPersonal ? 'personal' : 'org',
        });
    const mimeType = isTextPayload
      ? String(payload?.mimeType || 'text/markdown;charset=utf-8')
      : 'application/json';
    const jsonBlob = new Blob([jsonStr], { type: mimeType });
    const jsonBytes = jsonBlob.size;
    const jsonRelPath = `${physicalTargetFolder}/${cleanFileName}`;

    const formData = new FormData();
    formData.append('file', jsonBlob, cleanFileName);
    formData.append('folderPath', physicalTargetFolder);

    let uploadRes: Response;
    try {
      uploadRes = await fetch(`${serverUrl}/api/tenant/upload`, {
        method: 'POST',
        headers: { 'x-tenant-ticket': ticket },
        body: formData,
        signal: AbortSignal.timeout(15000),
      });
    } catch (fetchErr: unknown) {
      const msg = fetchErr instanceof Error ? fetchErr.message : 'Edge inacessível';
      return NextResponse.json(
        {
          ok: false,
          edgeOffline: true,
          error: `Servidor Edge offline ou indisponível (${msg}).`,
        },
        { status: 503 }
      );
    }

    if (!uploadRes.ok) {
      const errJson = await uploadRes.json().catch(() => ({}));
      const isEdgeDown = uploadRes.status >= 502;
      return NextResponse.json(
        {
          ok: false,
          edgeOffline: isEdgeDown,
          error: errJson.error || `Falha no upload para o cofre (${uploadRes.status}).`,
        },
        { status: uploadRes.status }
      );
    }

    // 4. Indexa arquivo em public.user_files_index SOMENTE após sucesso no Edge
    await supabase.from('user_files_index').upsert(
      {
        user_id: user.id,
        organization_id: orgId,
        relative_path: jsonRelPath,
        filename: cleanFileName,
        display_name_snapshot: cleanFileName,
        mime_type: isTextPayload ? mimeType.split(';')[0] : 'application/json',
        size_bytes: jsonBytes,
        is_directory: false,
        album,
        category,
        visibility: isPersonal ? 'private' : 'org',
        has_pin: false,
      },
      { onConflict: 'vault_scope_key,relative_path' }
    );

    // 5. Se houver preview PNG, salva também a imagem física no server.js e indexa
    if (
      payload?.previewDataUrl &&
      typeof payload.previewDataUrl === 'string' &&
      payload.previewDataUrl.startsWith('data:image/')
    ) {
      try {
        const base64Data = payload.previewDataUrl.split(',')[1];
        if (base64Data) {
          const buffer = Buffer.from(base64Data, 'base64');
          const previewName = cleanFileName.replace(/\.json$/, '') + '.png';
          const previewRelPath = `${physicalTargetFolder}/${previewName}`;
          const previewBlob = new Blob([buffer], { type: 'image/png' });

          const previewForm = new FormData();
          previewForm.append('file', previewBlob, previewName);
          previewForm.append('folderPath', physicalTargetFolder);
          const previewRes = await fetch(`${serverUrl}/api/tenant/upload`, {
            method: 'POST',
            headers: { 'x-tenant-ticket': ticket },
            body: previewForm,
            signal: AbortSignal.timeout(15000),
          }).catch(() => null);

          if (previewRes && previewRes.ok) {
            await supabase.from('user_files_index').upsert(
              {
                user_id: user.id,
                organization_id: orgId,
                relative_path: previewRelPath,
                filename: previewName,
                display_name_snapshot: previewName,
                mime_type: 'image/png',
                size_bytes: buffer.length,
                is_directory: false,
                album,
                category,
                visibility: isPersonal ? 'private' : 'org',
                has_pin: false,
              },
              { onConflict: 'vault_scope_key,relative_path' }
            );
          }
        }
      } catch {
        // Preview secundário não invalida o salvamento principal
      }
    }

    return NextResponse.json({
      ok: true,
      path: jsonRelPath,
      resolvedPath: physicalTargetFolder,
      wasShortcut,
      queuedJobId: queuedJobId || null,
    });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: String(err?.message || 'Erro interno') }, { status: 500 });
  }
}
