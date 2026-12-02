// Este programa é um software livre (Licença AGPLv3)
import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import {
  getEdgeStorageServerUrl,
  issueOrganizationVaultSession,
  issueUserStorageSession,
} from '@/lib/edge-ticket';
import { resolveHubBaseUrl, signHubS2SHeaders } from '@/lib/studio/hub-post-bridge';
import { ORG_DRIVE_PATHS, sanitizeStudioFolderSlug } from '@/lib/studio/org-drive-paths';

const MAX_HUB_MEDIA_BYTES = 250 * 1024 * 1024; // 250 MB (V3-Q4)
const STUDIO_PENDING_TAG = 'studio_draft_pending';
const CLOUDINARY_FOLDER = 'assets/submissions';

function signCloudinaryLocally(params: {
  folder: string;
  tags: string;
  timestamp: number;
}) {
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) return null;

  // Cloudinary requer parâmetros em ordem alfabética concatenados com apiSecret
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

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = body.action === 'register_mirror' ? 'register_mirror' : 'sign';
    const orgSlug = String(body.orgSlug || '').trim();
    const projectId = typeof body.projectId === 'string' && body.projectId ? body.projectId : null;

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    let orgId: string | null = null;
    let resolvedSlug = orgSlug;
    let edgeTicket = '';

    if (orgSlug && orgSlug !== 'personal') {
      const { data: org } = await supabase
        .from('organizations')
        .select('id, slug')
        .ilike('slug', orgSlug)
        .maybeSingle();

      if (!org) {
        return NextResponse.json({ ok: false, error: 'Organização não encontrada.' }, { status: 404 });
      }
      orgId = org.id;
      resolvedSlug = org.slug;

      const orgSession = await issueOrganizationVaultSession(supabase, user.id, org.id);
      if (!orgSession.canWriteOrgVault) {
        return NextResponse.json(
          { ok: false, error: 'Sem permissão de gravação no cofre da organização.' },
          { status: 403 }
        );
      }
      edgeTicket = orgSession.vaultTicket.ticket;
    } else {
      const userSession = await issueUserStorageSession(supabase, user.id);
      edgeTicket = userSession.vaultTicket.ticket;
    }

    if (action === 'sign') {
      const fileSize = Number(body.fileSize || 0);
      if (fileSize > MAX_HUB_MEDIA_BYTES) {
        return NextResponse.json(
          { ok: false, error: 'Arquivo excede o limite máximo de 250 MB para envio ao HUB.' },
          { status: 413 }
        );
      }

      const rawResourceType = String(body.resourceType || 'auto');
      const resourceType = ['image', 'video', 'raw', 'auto'].includes(rawResourceType)
        ? rawResourceType
        : 'auto';
      const timestamp = Math.round(Date.now() / 1000);

      let cloudinaryCreds = signCloudinaryLocally({
        folder: CLOUDINARY_FOLDER,
        tags: STUDIO_PENDING_TAG,
        timestamp,
      });

      if (!cloudinaryCreds) {
        const hubPayload = JSON.stringify({
          action: 'sign',
          folder: CLOUDINARY_FOLDER,
          tags: STUDIO_PENDING_TAG,
          timestamp,
          resourceType,
          email: user.email || '',
          aurtisticUserId: user.id,
          orgSlug: resolvedSlug,
        });

        const hubRes = await fetch(
          `${resolveHubBaseUrl()}/api/iniciativas/studio-media-mirror`,
          {
            method: 'POST',
            headers: signHubS2SHeaders(hubPayload),
            body: hubPayload,
            signal: AbortSignal.timeout(10000),
          }
        ).catch(() => null);

        if (!hubRes || !hubRes.ok) {
          const errJson = hubRes ? await hubRes.json().catch(() => ({})) : {};
          return NextResponse.json(
            {
              ok: false,
              error:
                (errJson as { error?: string }).error ||
                'Falha ao obter assinatura Cloudinary no HUB LabDiv.',
            },
            { status: hubRes?.status || 502 }
          );
        }

        const hubJson = (await hubRes.json().catch(() => ({}))) as {
          ok?: boolean;
          cloudName?: string;
          apiKey?: string;
          signature?: string;
          timestamp?: number;
          folder?: string;
          tags?: string;
        };

        if (!hubJson.cloudName || !hubJson.apiKey || !hubJson.signature) {
          return NextResponse.json(
            { ok: false, error: 'Resposta incompleta de assinatura Cloudinary do HUB.' },
            { status: 502 }
          );
        }

        cloudinaryCreds = {
          cloudName: hubJson.cloudName,
          apiKey: hubJson.apiKey,
          signature: hubJson.signature,
          timestamp: hubJson.timestamp || timestamp,
          folder: hubJson.folder || CLOUDINARY_FOLDER,
          tags: hubJson.tags || STUDIO_PENDING_TAG,
        };
      }

      const projectSlug = projectId ? sanitizeStudioFolderSlug(projectId, 'avulso') : 'avulso';
      const edgeFolderPath = `${ORG_DRIVE_PATHS.COMM_STUDIO_PROJECTS}/hub-media/${projectSlug}`;

      return NextResponse.json({
        ok: true,
        cloudinary: {
          ...cloudinaryCreds,
          resourceType,
          uploadUrl: `https://api.cloudinary.com/v1_1/${cloudinaryCreds.cloudName}/${resourceType}/upload`,
        },
        edge: {
          serverUrl: getEdgeStorageServerUrl(),
          ticket: edgeTicket,
          folderPath: edgeFolderPath,
        },
      });
    }

    // action === 'register_mirror'
    const primaryUrl = String(body.primaryUrl || '').trim();
    const primaryProvider =
      body.primaryProvider === 'firestick' || body.primaryProvider === 'supabase'
        ? body.primaryProvider
        : 'cloudinary';
    const backupUrl = typeof body.backupUrl === 'string' && body.backupUrl.trim()
      ? body.backupUrl.trim()
      : null;
    const firestickFilename =
      typeof body.firestickFilename === 'string' && body.firestickFilename.trim()
        ? body.firestickFilename.trim()
        : null;
    const mimeType =
      typeof body.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim() : null;
    const sizeBytes =
      typeof body.sizeBytes === 'number' && Number.isFinite(body.sizeBytes)
        ? Math.max(0, Math.round(body.sizeBytes))
        : null;
    const edgeRelativePath =
      typeof body.edgeRelativePath === 'string' && body.edgeRelativePath.trim()
        ? body.edgeRelativePath.trim().replace(/^\/+/, '')
        : null;
    const fileName =
      typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim()
        : edgeRelativePath?.split('/').pop() || 'hub-media.bin';

    if (!primaryUrl) {
      return NextResponse.json({ ok: false, error: 'primaryUrl obrigatório.' }, { status: 400 });
    }

    // Indexa cópia local no Edge do Aurtistic (quando o upload chunked concluiu)
    if (edgeRelativePath && sizeBytes !== null) {
      try {
        await supabase.from('user_files_index').upsert(
          {
            user_id: user.id,
            organization_id: orgId,
            relative_path: edgeRelativePath,
            filename: fileName,
            display_name_snapshot: fileName,
            mime_type: mimeType || 'application/octet-stream',
            size_bytes: sizeBytes,
            is_directory: false,
            album: 'HUB Media',
            category: 'Mídias HUB',
            visibility: orgId ? 'org' : 'private',
            has_pin: false,
          },
          { onConflict: 'vault_scope_key,relative_path' }
        );
      } catch {
        // Melhor esforço: não bloqueia registro do espelho no HUB
      }
    }

    const mirrorPayload = JSON.stringify({
      action: 'register_mirror',
      primaryUrl,
      primaryProvider,
      backupUrl,
      firestickFilename,
      mimeType,
      sizeBytes,
      email: user.email || '',
      aurtisticUserId: user.id,
      orgSlug: resolvedSlug,
    });

    const mirrorRes = await fetch(
      `${resolveHubBaseUrl()}/api/iniciativas/studio-media-mirror`,
      {
        method: 'POST',
        headers: signHubS2SHeaders(mirrorPayload),
        body: mirrorPayload,
        signal: AbortSignal.timeout(10000),
      }
    ).catch(() => null);

    if (!mirrorRes || !mirrorRes.ok) {
      const errJson = mirrorRes ? await mirrorRes.json().catch(() => ({})) : {};
      return NextResponse.json({
        ok: true,
        mirrorSynced: false,
        warning:
          (errJson as { error?: string }).error ||
          'Mídia enviada, mas espelho no HUB será sincronizado posteriormente.',
      });
    }

    const mirrorJson = (await mirrorRes.json().catch(() => ({}))) as {
      ok?: boolean;
      mirrorStatus?: string;
    };

    return NextResponse.json({
      ok: true,
      mirrorSynced: Boolean(mirrorJson.ok),
      mirrorStatus: mirrorJson.mirrorStatus || (backupUrl ? 'synced' : 'pending'),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro interno' },
      { status: 500 }
    );
  }
}
