// Este programa é um software livre (Licença AGPLv3)
import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { verifyHubSsoTicket } from '@/lib/hub-sso';
import { resolveHubSharedSecret } from '@/lib/studio/hub-post-bridge';
import {
  DEFAULT_ECOSYSTEM_ORGS_BY_ID,
  PRIMARY_ADMIN_UUID,
  computeEffectiveQuotaBytes,
  getEdgeStorageServerUrl,
  resolveEdgeHmacSecret,
  signEdgeTenantTicket,
} from '@/lib/edge-ticket';
import { buildTenantStreamUrl } from '@/lib/edge-urls';
import { isUuid } from '@/lib/validators';
import type { UserStorageProfile } from '@/types';
import {
  fetchEdgeFolderWithShortcutFallback,
  isExcludedHubOrgSlugOrName,
  listScopeVaultShortcuts,
  resolveLinkedAurtisticUser,
} from '@/lib/hub-user-resolution';
import {
  HUB_VAULT_CLOUDINARY_THRESHOLD_BYTES,
  HUB_VAULT_MAX_VIDEO_BYTES,
  type HubVaultAttachRequest,
  type HubVaultAttachResponse,
  type HubVaultDetectedBlockType,
} from '@/lib/studio/union-contracts';

export const dynamic = 'force-dynamic';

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

function verifyPinUnlockToken(
  token: string | undefined,
  userId: string,
  scope: 'personal' | 'org',
  orgSlug?: string
): string[] {
  if (!token || !token.includes('.')) return [];
  const [payloadB64, providedSig] = token.split('.');
  if (!payloadB64 || !providedSig) return [];
  const expectedSig = crypto
    .createHmac('sha256', resolveEdgeHmacSecret())
    .update(`hub_pin_unlock:${payloadB64}`)
    .digest('base64url');
  if (!timingSafeEqualStr(providedSig, expectedSig)) return [];
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      userId?: string;
      scope?: string;
      orgSlug?: string;
      unlockedPins?: string[];
      exp?: number;
    };
    if (!payload.exp || Date.now() > payload.exp) return [];
    if (payload.userId !== userId || payload.scope !== scope) return [];
    if ((payload.orgSlug || '') !== (orgSlug || '')) return [];
    return Array.isArray(payload.unlockedPins) ? payload.unlockedPins : [];
  } catch {
    return [];
  }
}

function detectBlockType(mimeType: string, fileName: string): HubVaultDetectedBlockType {
  const mime = (mimeType || '').toLowerCase();
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (['glb', 'gltf', 'obj', 'stl', 'fbx'].includes(ext) || mime.startsWith('model/')) return '3d_object';
  if (['txt', 'md'].includes(ext)) return 'text';
  return 'file_viewer';
}

async function uploadBufferToCloudinary(
  buffer: Buffer,
  fileName: string,
  mimeType: string
): Promise<{ publicId: string; secureUrl: string; posterUrl: string | null } | null> {
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) return null;

  const folder = 'hub_posts_from_vault';
  const tags = 'studio_draft_pending';
  const timestamp = Math.round(Date.now() / 1000);
  const toSign = `folder=${folder}&tags=${tags}&timestamp=${timestamp}${apiSecret}`;
  const signature = crypto.createHash('sha1').update(toSign).digest('hex');

  const form = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], { type: mimeType || 'application/octet-stream' });
  form.append('file', blob, fileName);
  form.append('api_key', apiKey);
  form.append('timestamp', String(timestamp));
  form.append('signature', signature);
  form.append('folder', folder);
  form.append('tags', tags);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(25000),
  }).catch(() => null);

  if (!res || !res.ok) return null;
  const json = (await res.json().catch(() => null)) as {
    public_id?: string;
    secure_url?: string;
    resource_type?: string;
  } | null;

  if (!json?.secure_url || !json?.public_id) return null;

  let posterUrl: string | null = null;
  if (json.resource_type === 'video') {
    posterUrl = json.secure_url
      .replace('/video/upload/', '/video/upload/so_1/')
      .replace(/\.[^.]+$/, '.jpg');
  }

  return {
    publicId: json.public_id,
    secureUrl: json.secure_url,
    posterUrl,
  };
}

function errorResponse(status: number, error: string) {
  return NextResponse.json<HubVaultAttachResponse>(
    {
      ok: false,
      storageKind: 'edge_permanent',
      status: 'draft_staged',
      url: '',
      previewUrl: '',
      mimeType: 'application/octet-stream',
      fileName: '',
      sizeBytes: 0,
      detectedBlockType: 'file_viewer',
      error,
    },
    { status }
  );
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const body = (rawBody ? JSON.parse(rawBody) : {}) as HubVaultAttachRequest & {
      ticket?: string;
      ssoTicket?: string;
      email?: string;
      aurtisticUserId?: string;
    };

    const cleanRelPath = String(body.relPath || '')
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .trim();
    if (!cleanRelPath) {
      return errorResponse(400, 'relPath obrigatório.');
    }

    const admin = createAdminClient();
    if (!admin) {
      return errorResponse(503, 'SUPABASE_SERVICE_ROLE_KEY indisponível.');
    }

    let userId = '';
    let ticketOrgs: string[] = [];
    let isHubAdmin = false;

    const s2sOk = verifyS2SRequest(req, rawBody);
    const rawTicket = (req.headers.get('x-hub-sso-ticket') || body.ticket || body.ssoTicket || '').trim();
    let ssoPayload: ReturnType<typeof verifyHubSsoTicket>['payload'] | null = null;
    if (rawTicket) {
      for (const secret of getCandidateSecrets()) {
        const res = verifyHubSsoTicket(rawTicket, secret);
        if (res.valid && res.payload) {
          ssoPayload = res.payload;
          break;
        }
      }
    }

    if (s2sOk || ssoPayload) {
      if (rawTicket && !ssoPayload) {
        return errorResponse(401, 'Ticket SSO inválido.');
      }
      if (ssoPayload) {
        ticketOrgs = Array.isArray(ssoPayload.organizations)
          ? ssoPayload.organizations.map((s) => String(s).trim().toLowerCase())
          : [];
        isHubAdmin = ssoPayload.role === 'admin' || ssoPayload.role === 'moderator';
      }
      if (body.aurtisticUserId && isUuid(body.aurtisticUserId)) {
        userId = body.aurtisticUserId;
      } else {
        const resolved = await resolveLinkedAurtisticUser(admin, {
          aurtisticUserId: body.aurtisticUserId || null,
          hubUserId: ssoPayload?.hubUserId || null,
          email: ssoPayload?.email || body.email || null,
        });
        if (resolved) {
          userId = resolved.userId;
        } else if (!(ssoPayload?.email || body.email || '').trim() && !ssoPayload?.hubUserId) {
          return errorResponse(400, 'Usuário não identificado.');
        }
      }
    } else {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return errorResponse(401, 'Não autenticado.');
      userId = user.id;
    }

    if (!userId) return errorResponse(404, 'Usuário não encontrado no Aurtistic.');

    const scope: 'personal' | 'org' = body.scope === 'org' ? 'org' : 'personal';
    const cleanOrgSlug = scope === 'org' ? String(body.orgSlug || '').trim().toLowerCase() : undefined;

    const { data: profileRow } = await admin
      .from('user_storage_profiles')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    const profile = profileRow as UserStorageProfile | null;
    const isPersonalApproved = Boolean(
      userId === PRIMARY_ADMIN_UUID ||
        (profile && (profile.storage_role === 'admin' || profile.approval_status === 'approved'))
    );

    if (scope === 'personal' && !isPersonalApproved) {
      return errorResponse(403, 'Cofre pessoal não ativado. Resgate os 10 GB da parceria primeiro.');
    }

    const { data: memberRows } = await admin
      .from('organization_members')
      .select('organization_id, organization:organizations(id, slug, storage_quota_bytes, storage_used_bytes)')
      .eq('user_id', userId);

    const allowedOrgMap = new Map<string, { id: string; slug: string; quotaBytes: number; usedBytes: number }>();
    for (const row of memberRows || []) {
      const orgRaw = row.organization as
        | { id?: string; slug?: string; name?: string; storage_quota_bytes?: number; storage_used_bytes?: number }
        | Array<{ id?: string; slug?: string; name?: string; storage_quota_bytes?: number; storage_used_bytes?: number }>
        | null;
      const orgObj = Array.isArray(orgRaw) ? orgRaw[0] : orgRaw;
      const fallback = DEFAULT_ECOSYSTEM_ORGS_BY_ID[String(row.organization_id || '')];
      const slug = (orgObj?.slug || fallback?.slug || '').toLowerCase();
      if (slug && !isExcludedHubOrgSlugOrName(slug, orgObj?.name || fallback?.name)) {
        const rawQuota = Number(orgObj?.storage_quota_bytes || fallback?.storage_quota_bytes || 25 * 1024 ** 3);
        allowedOrgMap.set(slug, {
          id: orgObj?.id || fallback?.id || String(row.organization_id),
          slug,
          quotaBytes: rawQuota === 53687091200 ? 25 * 1024 ** 3 : rawQuota,
          usedBytes: Number(orgObj?.storage_used_bytes || 0),
        });
      }
    }
    for (const def of Object.values(DEFAULT_ECOSYSTEM_ORGS_BY_ID)) {
      if (isExcludedHubOrgSlugOrName(def.slug, def.name)) continue;
      if (
        (isHubAdmin || profile?.storage_role === 'admin' || userId === PRIMARY_ADMIN_UUID || ticketOrgs.includes(def.slug)) &&
        !allowedOrgMap.has(def.slug)
      ) {
        allowedOrgMap.set(def.slug, {
          id: def.id,
          slug: def.slug,
          quotaBytes: def.storage_quota_bytes,
          usedBytes: def.storage_used_bytes,
        });
      }
    }

    const selectedOrg =
      scope === 'org' && cleanOrgSlug && !isExcludedHubOrgSlugOrName(cleanOrgSlug)
        ? allowedOrgMap.get(cleanOrgSlug)
        : undefined;
    if (scope === 'org' && !selectedOrg) {
      return errorResponse(403, 'Sem acesso ao cofre desta organização.');
    }

    const unlockedPins = verifyPinUnlockToken(body.pinUnlockToken, userId, scope, cleanOrgSlug);
    const serverUrl = getEdgeStorageServerUrl();
    const effectiveRole: 'admin' | 'member' =
      isHubAdmin || profile?.storage_role === 'admin' || userId === PRIMARY_ADMIN_UUID ? 'admin' : 'member';
    const personalQuota = profile ? computeEffectiveQuotaBytes(profile).effectiveQuotaBytes : 0;
    const allowedOrgSlugs = Array.from(allowedOrgMap.keys());
    const scopeQuotaBytes = selectedOrg ? selectedOrg.quotaBytes : personalQuota;
    const scopeUsedBytes = selectedOrg ? selectedOrg.usedBytes : Number(profile?.used_bytes || 0);

    // Consulta metadados do arquivo (com resolução de atalhos/Portfolio fallback) e proteção de PIN na pasta pai
    const parts = cleanRelPath.split('/');
    const fileName = parts[parts.length - 1] || 'arquivo';
    const parentFolder = parts.slice(0, -1).join('/');

    const shortcuts = await listScopeVaultShortcuts(admin, {
      scope,
      organizationId: selectedOrg?.id || null,
      orgSlug: selectedOrg?.slug || null,
      userId,
    });

    const edgeListResult = await fetchEdgeFolderWithShortcutFallback({
      serverUrl,
      cleanRelPath: parentFolder,
      shortcuts,
      defaultUserId: userId,
      defaultScope: scope,
      defaultRole: effectiveRole,
      defaultOrgId: selectedOrg?.id,
      defaultOrgSlug: selectedOrg?.slug,
      allowedOrgSlugs,
      quotaLimitBytes: scopeQuotaBytes,
      usedBytes: scopeUsedBytes,
      unlockedPins,
    });

    if (!edgeListResult.ok || !edgeListResult.data) {
      return errorResponse(edgeListResult.status || 404, 'Não foi possível localizar o arquivo no cofre.');
    }

    const listData = edgeListResult.data;
    if (listData.isLocked) {
      return errorResponse(403, 'Pasta protegida por PIN. Desbloqueie no navegador de arquivos antes de anexar.');
    }

    const targetEdgeTicket = edgeListResult.targetTicket;
    const physicalRelPath = edgeListResult.logicalToPhysicalPrefix
      ? [edgeListResult.logicalToPhysicalPrefix.physical, fileName].filter(Boolean).join('/')
      : cleanRelPath;

    const normNfc = (v: string) => String(v || '').normalize('NFC');
    const matchedFile = (listData.files || []).find(
      (f) =>
        normNfc(f.relativePath) === normNfc(physicalRelPath) ||
        normNfc(f.relativePath) === normNfc(cleanRelPath) ||
        normNfc(f.name) === normNfc(fileName)
    );
    if (!matchedFile) {
      return errorResponse(404, 'Arquivo não encontrado no caminho informado.');
    }

    if (matchedFile.hasPin) {
      const normalizedClean = cleanRelPath.replace(/^\/+|\/+$/g, '');
      const hasValidUnlockPrefix = unlockedPins.some((pinPrefix) => {
        const cleanPrefix = String(pinPrefix || '').replace(/^\/+|\/+$/g, '');
        if (!cleanPrefix) return true; // root unlock
        return normalizedClean === cleanPrefix || normalizedClean.startsWith(`${cleanPrefix}/`);
      });
      if (!hasValidUnlockPrefix) {
        return errorResponse(403, 'Token de desbloqueio de PIN inválido ou insuficiente para este caminho.');
      }
    }

    const mimeType = matchedFile.mimeType || 'application/octet-stream';
    const sizeBytes = Number(matchedFile.sizeBytes || 0);
    const detectedBlockType = detectBlockType(mimeType, fileName);

    if (detectedBlockType === 'video' && sizeBytes > HUB_VAULT_MAX_VIDEO_BYTES) {
      return errorResponse(413, 'Vídeo excede o limite máximo de 500 MB para publicação no HUB.');
    }

    const ccAssetId = crypto.randomUUID();
    let storageKind: 'cloudinary' | 'edge_permanent' = 'edge_permanent';
    let url = '';
    let previewUrl = '';
    let posterUrl: string | null = null;
    let cloudinaryPublicId: string | null = null;
    let stagedRelPath: string | null = null;

    if (sizeBytes <= HUB_VAULT_CLOUDINARY_THRESHOLD_BYTES) {
      const hasCloudinaryCreds = Boolean(
        process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME &&
          process.env.CLOUDINARY_API_KEY &&
          process.env.CLOUDINARY_API_SECRET
      );
      if (hasCloudinaryCreds) {
        const streamRes = await fetch(
          `${serverUrl}/api/tenant/stream?path=${encodeURIComponent(matchedFile.relativePath || physicalRelPath)}`,
          {
            method: 'GET',
            headers: { 'x-tenant-ticket': targetEdgeTicket },
            signal: AbortSignal.timeout(20000),
          }
        ).catch(() => null);

        if (streamRes && streamRes.ok) {
          const arrBuf = await streamRes.arrayBuffer();
          const cldResult = await uploadBufferToCloudinary(Buffer.from(arrBuf), fileName, mimeType);
          if (cldResult) {
            storageKind = 'cloudinary';
            cloudinaryPublicId = cldResult.publicId;
            url = cldResult.secureUrl;
            previewUrl = cldResult.secureUrl;
            posterUrl = cldResult.posterUrl;
          }
        }
      }
    }

    if (!url) {
      const stageScopeType = edgeListResult.targetScopeType;
      const stageUserId = edgeListResult.targetUserId;
      const stageOrgSlug = edgeListResult.targetOrgSlug;
      const stageRes = await fetch(`${serverUrl}/api/internal/hub-cc/stage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-secret': resolveEdgeHmacSecret(),
        },
        body: JSON.stringify({
          tenantSlug: stageScopeType === 'org' && stageOrgSlug ? `org:${stageOrgSlug}` : stageUserId,
          scopeType: stageScopeType === 'org' ? 'org' : 'personal',
          ...(stageScopeType === 'org' && stageOrgSlug ? { orgSlug: stageOrgSlug } : {}),
          role: edgeListResult.targetRole,
          allowedOrgSlugs,
          relPath: matchedFile.relativePath || physicalRelPath,
          assetId: ccAssetId,
          fileName,
        }),
        signal: AbortSignal.timeout(30000),
      });

      const stageRawText = await stageRes.text().catch(() => '');
      let stageJson: {
        ok?: boolean;
        stagedRelPath?: string;
        fileName?: string;
        previewToken?: string;
        error?: string;
      } = {};
      try {
        if (stageRawText && stageRawText.trim().startsWith('{')) {
          stageJson = JSON.parse(stageRawText) as typeof stageJson;
        }
      } catch {
        // HTML 404 do Express legado (servidor Edge anterior ao endpoint /api/internal/hub-cc/stage)
      }

      if (!stageRes.ok || !stageJson.ok || !stageJson.previewToken) {
        const isLegacyEdgeMissingRoute =
          stageRes.status === 404 && !stageJson.error && /Cannot POST/i.test(stageRawText);

        if (isLegacyEdgeMissingRoute) {
          const resolvedEdgeRel = matchedFile.relativePath || physicalRelPath;
          const publicTicket = signEdgeTenantTicket({
            userId: stageUserId,
            role: edgeListResult.targetRole,
            purpose: 'public_media',
            scopeType: stageScopeType,
            organizationId: stageScopeType === 'org' ? selectedOrg?.id : undefined,
            orgSlug: stageScopeType === 'org' ? stageOrgSlug : undefined,
            allowedOrgSlugs,
            allowedPaths: [resolvedEdgeRel],
            readOnly: true,
            allowDownload: true,
            ttlMs: 12 * 60 * 60 * 1000,
          }).ticket;
          storageKind = 'edge_permanent';
          stagedRelPath = null;
          previewUrl = buildTenantStreamUrl(resolvedEdgeRel, publicTicket, { serverUrl });
          url = previewUrl;
        } else {
          return errorResponse(stageRes.status || 502, stageJson.error || 'Falha ao preparar arquivo em staging.');
        }
      } else {
        storageKind = 'edge_permanent';
        stagedRelPath = stageJson.stagedRelPath || `${ccAssetId}/${stageJson.fileName || fileName}`;
        const stagedFileName = stageJson.fileName || fileName;
        previewUrl = `${serverUrl}/api/internal/hub-cc/stage-preview/${ccAssetId}/${encodeURIComponent(stagedFileName)}?token=${encodeURIComponent(stageJson.previewToken)}`;
        url = previewUrl;
      }
    }

    const { error: insertErr } = await admin.from('hub_cc_published_assets').insert({
      id: ccAssetId,
      owner_user_id: userId,
      organization_id: selectedOrg?.id || null,
      source_rel_path: cleanRelPath,
      filename: fileName,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      storage_kind: storageKind,
      status: 'draft_staged',
      preview_url: previewUrl,
      public_url: storageKind === 'cloudinary' ? url : null,
      edge_cc_rel_path: stagedRelPath,
      cloudinary_public_id: cloudinaryPublicId,
      pin_protected_source: Boolean(matchedFile.hasPin || unlockedPins.length > 0),
    });

    if (insertErr) {
      return errorResponse(500, insertErr.message);
    }

    return NextResponse.json<HubVaultAttachResponse>({
      ok: true,
      storageKind,
      status: 'draft_staged',
      url,
      previewUrl,
      posterUrl,
      mimeType,
      fileName,
      sizeBytes,
      detectedBlockType,
      ccAssetId,
    });
  } catch (err: unknown) {
    return errorResponse(500, err instanceof Error ? err.message : 'Erro interno ao anexar arquivo.');
  }
}
