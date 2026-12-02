// Este programa é um software livre (Licença AGPLv3)
import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { resolveHubSharedSecret } from '@/lib/studio/hub-post-bridge';
import { getEdgeStorageServerUrl, resolveEdgeHmacSecret } from '@/lib/edge-ticket';
import type {
  HubCcPromoteRequest,
  HubCcPromoteResponse,
  HubCcPromoteResultItem,
} from '@/lib/studio/union-contracts';

export const dynamic = 'force-dynamic';

function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function verifyS2SRequest(req: Request, rawBody: string): boolean {
  const secrets = Array.from(
    new Set(
      [
        process.env.HUB_SSO_SECRET,
        process.env.ADMIN_SECRET_KEY,
        process.env.EDGE_HMAC_SECRET,
        resolveHubSharedSecret(),
        resolveEdgeHmacSecret(),
      ]
        .map((s) => (s ? String(s).trim() : ''))
        .filter((s) => s.length >= 8)
    )
  );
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

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    if (!verifyS2SRequest(req, rawBody)) {
      return NextResponse.json<HubCcPromoteResponse>(
        { ok: false, promoted: [], urlMap: {}, errors: [{ ccAssetId: '*', error: 'Não autorizado.' }] },
        { status: 401 }
      );
    }

    const body = (rawBody ? JSON.parse(rawBody) : {}) as HubCcPromoteRequest;
    const assetIds = Array.isArray(body.assetIds)
      ? Array.from(new Set(body.assetIds.map((id) => String(id || '').trim()).filter(Boolean)))
      : [];

    if (assetIds.length === 0) {
      return NextResponse.json<HubCcPromoteResponse>({ ok: true, promoted: [], urlMap: {} });
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json<HubCcPromoteResponse>(
        { ok: false, promoted: [], urlMap: {}, errors: [{ ccAssetId: '*', error: 'Admin client indisponível.' }] },
        { status: 503 }
      );
    }

    const { data: assets, error: fetchErr } = await admin
      .from('hub_cc_published_assets')
      .select('*')
      .in('id', assetIds);

    if (fetchErr) {
      return NextResponse.json<HubCcPromoteResponse>(
        { ok: false, promoted: [], urlMap: {}, errors: [{ ccAssetId: '*', error: fetchErr.message }] },
        { status: 500 }
      );
    }

    const serverUrl = getEdgeStorageServerUrl();
    const internalSecret = resolveEdgeHmacSecret();
    const nowIso = new Date().toISOString();

    const promoted: HubCcPromoteResultItem[] = [];
    const urlMap: Record<string, string> = {};
    const errors: Array<{ ccAssetId: string; error: string }> = [];

    for (const asset of assets || []) {
      try {
        let publicUrl = String(asset.public_url || '');
        let nextEdgeRelPath = asset.edge_cc_rel_path as string | null;

        if (asset.status === 'published_cc' && publicUrl) {
          if (body.hubPostId && !asset.hub_post_id) {
            await admin
              .from('hub_cc_published_assets')
              .update({ hub_post_id: body.hubPostId })
              .eq('id', asset.id);
          }
        } else if (asset.storage_kind === 'edge_permanent') {
          const edgeRes = await fetch(`${serverUrl}/api/internal/hub-cc/promote`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-internal-secret': internalSecret,
            },
            body: JSON.stringify({
              assetId: asset.id,
              fileName: asset.filename,
              stagedRelPath: asset.edge_cc_rel_path || undefined,
            }),
            signal: AbortSignal.timeout(20000),
          });
          const edgeJson = (await edgeRes.json().catch(() => ({}))) as {
            ok?: boolean;
            publicPath?: string;
            error?: string;
          };
          if (!edgeRes.ok || !edgeJson.ok || !edgeJson.publicPath) {
            errors.push({
              ccAssetId: asset.id,
              error: edgeJson.error || 'Falha ao promover ativo no Edge Server.',
            });
            continue;
          }
          nextEdgeRelPath = edgeJson.publicPath;
          publicUrl = `${serverUrl}${edgeJson.publicPath}`;
        } else {
          // cloudinary
          publicUrl = String(asset.public_url || asset.preview_url || '');
          if (!publicUrl) {
            errors.push({ ccAssetId: asset.id, error: 'URL pública ausente para ativo Cloudinary.' });
            continue;
          }
        }

        const { error: updErr } = await admin
          .from('hub_cc_published_assets')
          .update({
            status: 'published_cc',
            public_url: publicUrl,
            edge_cc_rel_path: nextEdgeRelPath,
            hub_post_id: body.hubPostId || asset.hub_post_id || null,
            published_at: asset.published_at || nowIso,
          })
          .eq('id', asset.id);

        if (updErr) {
          errors.push({ ccAssetId: asset.id, error: updErr.message });
          continue;
        }

        // Registra vínculo permanente CC BY 4.0 em user_files_index.ecosystem_links
        try {
          let indexQuery = admin
            .from('user_files_index')
            .select('id, ecosystem_links')
            .eq('user_id', asset.owner_user_id)
            .eq('relative_path', asset.source_rel_path);

          if (asset.organization_id) {
            indexQuery = indexQuery.eq('organization_id', asset.organization_id);
          } else {
            indexQuery = indexQuery.is('organization_id', null);
          }

          const { data: existingIdx } = await indexQuery.maybeSingle();
          const currentLinks =
            existingIdx?.ecosystem_links && typeof existingIdx.ecosystem_links === 'object'
              ? (existingIdx.ecosystem_links as Record<string, unknown>)
              : {};

          const nextLinks = {
            ...currentLinks,
            hub_cc_published: true,
            hub_cc_asset_id: asset.id,
            hub_cc_post_id: body.hubPostId || asset.hub_post_id || null,
            hub_cc_public_url: publicUrl,
            hub_cc_published_at: asset.published_at || nowIso,
          };

          if (existingIdx?.id) {
            await admin
              .from('user_files_index')
              .update({ ecosystem_links: nextLinks })
              .eq('id', existingIdx.id);
          } else {
            await admin.from('user_files_index').insert({
              user_id: asset.owner_user_id,
              organization_id: asset.organization_id || null,
              relative_path: asset.source_rel_path,
              filename: asset.filename,
              mime_type: asset.mime_type || 'application/octet-stream',
              size_bytes: Number(asset.size_bytes || 0),
              is_directory: false,
              ecosystem_links: nextLinks,
            });
          }
        } catch {
          // Melhor esforço no índice local
        }

        promoted.push({
          ccAssetId: asset.id,
          storageKind: asset.storage_kind,
          status: 'published_cc',
          publicUrl,
          ...(asset.preview_url ? { previewUrl: asset.preview_url } : {}),
        });
        urlMap[asset.id] = publicUrl;
        if (asset.preview_url) {
          urlMap[asset.preview_url] = publicUrl;
        }
      } catch (itemErr: unknown) {
        errors.push({
          ccAssetId: asset.id,
          error: itemErr instanceof Error ? itemErr.message : 'Erro ao promover ativo.',
        });
      }
    }

    return NextResponse.json<HubCcPromoteResponse>({
      ok: errors.length === 0 || promoted.length > 0,
      promoted,
      urlMap,
      ...(errors.length > 0 ? { errors } : {}),
    });
  } catch (err: unknown) {
    return NextResponse.json<HubCcPromoteResponse>(
      {
        ok: false,
        promoted: [],
        urlMap: {},
        errors: [{ ccAssetId: '*', error: err instanceof Error ? err.message : 'Erro interno.' }],
      },
      { status: 500 }
    );
  }
}
