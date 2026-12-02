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
import { buildTenantThumbUrl } from '@/lib/edge-urls';
import { checkPinRateLimit, recordPinFailure, resetPinAttempts } from '@/lib/pin-rate-limit';
import { isUuid } from '@/lib/validators';
import type { UserStorageProfile } from '@/types';
import {
  fetchEdgeFolderWithShortcutFallback,
  isExcludedHubOrgSlugOrName,
  listScopeVaultShortcuts,
  resolveLinkedAurtisticUser,
} from '@/lib/hub-user-resolution';
import {
  HUB_ORG_DEFAULT_QUOTA_BYTES,
  HUB_PARTNERSHIP_PERSONAL_QUOTA_BYTES,
  type HubVaultBrowseRequest,
  type HubVaultBrowseResponse,
  type HubVaultFileEntry,
  type HubVaultFolderEntry,
  type HubVaultScopeOption,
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

function signPinUnlockToken(
  userId: string,
  scope: 'personal' | 'org',
  orgSlug: string | undefined,
  unlockedPins: string[]
): string {
  const payload = {
    userId,
    scope,
    orgSlug: orgSlug || '',
    unlockedPins: Array.from(new Set(unlockedPins)).slice(0, 20),
    exp: Date.now() + 15 * 60 * 1000,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', resolveEdgeHmacSecret())
    .update(`hub_pin_unlock:${payloadB64}`)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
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

function matchesMimeGroup(mimeType: string, filename: string, group?: string): boolean {
  if (!group || group === 'all') return true;
  const mime = (mimeType || '').toLowerCase();
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  if (group === 'image') return mime.startsWith('image/');
  if (group === 'video') return mime.startsWith('video/');
  if (group === 'audio') return mime.startsWith('audio/');
  if (group === 'pdf') return mime === 'application/pdf' || ext === 'pdf';
  if (group === '3d') return ['glb', 'gltf', 'obj', 'stl', 'fbx'].includes(ext) || mime.startsWith('model/');
  if (group === 'document') {
    return (
      mime.startsWith('text/') ||
      mime.includes('document') ||
      mime.includes('sheet') ||
      mime.includes('presentation') ||
      ['txt', 'md', 'csv', 'json', 'doc', 'docx', 'odt', 'rtf'].includes(ext)
    );
  }
  return true;
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const body = (rawBody ? JSON.parse(rawBody) : {}) as HubVaultBrowseRequest & {
      ticket?: string;
      ssoTicket?: string;
      email?: string;
      hubUserId?: string;
      aurtisticUserId?: string;
    };

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json<HubVaultBrowseResponse>(
        { ok: false, scopes: [], breadcrumbs: [], folders: [], files: [], error: 'Admin client indisponível.' },
        { status: 503 }
      );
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
        return NextResponse.json<HubVaultBrowseResponse>(
          { ok: false, scopes: [], breadcrumbs: [], folders: [], files: [], error: 'Ticket SSO inválido.' },
          { status: 401 }
        );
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
          hubUserId: ssoPayload?.hubUserId || body.hubUserId || null,
          email: ssoPayload?.email || body.email || null,
        });
        if (resolved) {
          userId = resolved.userId;
        } else if (!ssoPayload?.hubUserId && !(ssoPayload?.email || body.email || '').trim()) {
          return NextResponse.json<HubVaultBrowseResponse>(
            { ok: false, scopes: [], breadcrumbs: [], folders: [], files: [], error: 'Identificação do usuário ausente.' },
            { status: 400 }
          );
        }
      }
    } else {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        return NextResponse.json<HubVaultBrowseResponse>(
          { ok: false, scopes: [], breadcrumbs: [], folders: [], files: [], error: 'Não autenticado.' },
          { status: 401 }
        );
      }
      userId = user.id;
    }

    if (!userId) {
      return NextResponse.json<HubVaultBrowseResponse>({
        ok: true,
        needsPartnershipClaim: true,
        offerQuotaGb: 10,
        scopes: [
          {
            scope: 'personal',
            label: 'Cofre Pessoal (10 GB Grátis)',
            hasAccess: false,
            quotaBytes: HUB_PARTNERSHIP_PERSONAL_QUOTA_BYTES,
            usedBytes: 0,
          },
        ],
        breadcrumbs: [{ label: 'Cofre Pessoal', relPath: '' }],
        folders: [],
        files: [],
      });
    }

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
    const personalQuota = profile
      ? computeEffectiveQuotaBytes(profile).effectiveQuotaBytes
      : HUB_PARTNERSHIP_PERSONAL_QUOTA_BYTES;

    const scopes: HubVaultScopeOption[] = [
      {
        scope: 'personal',
        label: 'Meu Cofre Pessoal',
        hasAccess: isPersonalApproved,
        quotaBytes: isPersonalApproved ? personalQuota : HUB_PARTNERSHIP_PERSONAL_QUOTA_BYTES,
        usedBytes: Number(profile?.used_bytes || 0),
      },
    ];

    // Resolve organizações permitidas
    const { data: memberRows } = await admin
      .from('organization_members')
      .select('organization_id, organization:organizations(id, slug, name, storage_quota_bytes, storage_used_bytes)')
      .eq('user_id', userId);

    const orgBySlug = new Map<
      string,
      { id: string; slug: string; name: string; quotaBytes: number; usedBytes: number }
    >();

    for (const row of memberRows || []) {
      const orgRaw = row.organization as
        | { id?: string; slug?: string; name?: string; storage_quota_bytes?: number; storage_used_bytes?: number }
        | Array<{ id?: string; slug?: string; name?: string; storage_quota_bytes?: number; storage_used_bytes?: number }>
        | null;
      const orgObj = Array.isArray(orgRaw) ? orgRaw[0] : orgRaw;
      const fallback = DEFAULT_ECOSYSTEM_ORGS_BY_ID[String(row.organization_id || '')];
      const slug = (orgObj?.slug || fallback?.slug || '').toLowerCase();
      const orgName = orgObj?.name || fallback?.name || slug;
      if (!slug || isExcludedHubOrgSlugOrName(slug, orgName)) continue;
      const rawQuota = Number(orgObj?.storage_quota_bytes || fallback?.storage_quota_bytes || HUB_ORG_DEFAULT_QUOTA_BYTES);
      const effectiveOrgQuota = rawQuota === 53687091200 ? HUB_ORG_DEFAULT_QUOTA_BYTES : rawQuota;
      orgBySlug.set(slug, {
        id: orgObj?.id || fallback?.id || String(row.organization_id),
        slug,
        name: orgName,
        quotaBytes: effectiveOrgQuota,
        usedBytes: Number(orgObj?.storage_used_bytes || 0),
      });
    }

    if (isHubAdmin || profile?.storage_role === 'admin' || userId === PRIMARY_ADMIN_UUID) {
      for (const def of Object.values(DEFAULT_ECOSYSTEM_ORGS_BY_ID)) {
        if (isExcludedHubOrgSlugOrName(def.slug, def.name)) continue;
        if (!orgBySlug.has(def.slug)) {
          orgBySlug.set(def.slug, {
            id: def.id,
            slug: def.slug,
            name: def.name,
            quotaBytes: def.storage_quota_bytes,
            usedBytes: def.storage_used_bytes,
          });
        }
      }
    } else if (ticketOrgs.length > 0) {
      for (const def of Object.values(DEFAULT_ECOSYSTEM_ORGS_BY_ID)) {
        if (isExcludedHubOrgSlugOrName(def.slug, def.name)) continue;
        if (ticketOrgs.includes(def.slug) && !orgBySlug.has(def.slug)) {
          orgBySlug.set(def.slug, {
            id: def.id,
            slug: def.slug,
            name: def.name,
            quotaBytes: def.storage_quota_bytes,
            usedBytes: def.storage_used_bytes,
          });
        }
      }
    }

    for (const org of orgBySlug.values()) {
      scopes.push({
        scope: 'org',
        orgSlug: org.slug,
        label: org.name,
        hasAccess: true,
        quotaBytes: org.quotaBytes,
        usedBytes: org.usedBytes,
      });
    }

    const scope: 'personal' | 'org' = body.scope === 'org' ? 'org' : 'personal';
    const cleanOrgSlug = scope === 'org' ? String(body.orgSlug || '').trim().toLowerCase() : undefined;
    const cleanRelPath = String(body.relPath || '')
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .trim();

    if (scope === 'personal' && !isPersonalApproved) {
      return NextResponse.json<HubVaultBrowseResponse>({
        ok: true,
        needsPartnershipClaim: true,
        offerQuotaGb: 10,
        scopes,
        breadcrumbs: [{ label: 'Meu Cofre Pessoal', relPath: '' }],
        folders: [],
        files: [],
      });
    }

    const selectedOrg =
      scope === 'org' && cleanOrgSlug && !isExcludedHubOrgSlugOrName(cleanOrgSlug)
        ? orgBySlug.get(cleanOrgSlug)
        : undefined;
    if (scope === 'org' && !selectedOrg) {
      return NextResponse.json<HubVaultBrowseResponse>(
        { ok: false, scopes, breadcrumbs: [], folders: [], files: [], error: 'Sem acesso ao cofre desta organização.' },
        { status: 403 }
      );
    }

    const unlockedPins = verifyPinUnlockToken(body.pinUnlockToken, userId, scope, cleanOrgSlug);
    let issuedPinUnlockToken = body.pinUnlockToken;
    const allowedOrgSlugs = Array.from(orgBySlug.keys());
    const serverUrl = getEdgeStorageServerUrl();
    const effectiveRole: 'admin' | 'member' =
      isHubAdmin || profile?.storage_role === 'admin' || userId === PRIMARY_ADMIN_UUID ? 'admin' : 'member';
    const scopeQuotaBytes = selectedOrg ? selectedOrg.quotaBytes : personalQuota;
    const scopeUsedBytes = selectedOrg ? selectedOrg.usedBytes : Number(profile?.used_bytes || 0);

    const makeTicket = (pins: string[]) =>
      signEdgeTenantTicket({
        userId,
        role: effectiveRole,
        purpose: 'vault',
        scopeType: scope === 'org' ? 'org' : 'user',
        organizationId: selectedOrg?.id,
        orgSlug: selectedOrg?.slug,
        allowedOrgSlugs,
        quotaLimitBytes: scopeQuotaBytes,
        usedBytes: scopeUsedBytes,
        readOnly: true,
        unlockedPins: pins,
        ttlMs: 5 * 60 * 1000,
      }).ticket;

    let edgeTicket = makeTicket(unlockedPins);

    const shortcuts = await listScopeVaultShortcuts(admin, {
      scope,
      organizationId: selectedOrg?.id || null,
      orgSlug: selectedOrg?.slug || null,
      userId,
    });

    if (typeof body.pin === 'string' && body.pin.trim() && cleanRelPath) {
      const rateKey = `hub_browse:${userId}:${scope}:${cleanOrgSlug || ''}:${cleanRelPath}`;
      const limitCheck = checkPinRateLimit(rateKey);
      if (!limitCheck.allowed) {
        return NextResponse.json<HubVaultBrowseResponse>(
          {
            ok: false,
            pinRequired: true,
            scopes,
            breadcrumbs: [],
            folders: [],
            files: [],
            error: `Muitas tentativas incorretas. Aguarde ${limitCheck.waitSeconds || 60}s.`,
          },
          { status: 429 }
        );
      }

      const verifyRes = await fetch(`${serverUrl}/api/tenant/pin/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tenant-ticket': edgeTicket,
        },
        body: JSON.stringify({ folderPath: cleanRelPath, pin: body.pin.trim() }),
        signal: AbortSignal.timeout(8000),
      });

      const verifyJson = (await verifyRes.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (!verifyRes.ok || !verifyJson.success) {
        const failInfo = recordPinFailure(rateKey);
        return NextResponse.json<HubVaultBrowseResponse>(
          {
            ok: false,
            pinRequired: true,
            scopes,
            breadcrumbs: [],
            folders: [],
            files: [],
            error: failInfo.locked
              ? `Bloqueado temporariamente por ${failInfo.waitSeconds}s.`
              : verifyJson.error || 'PIN incorreto.',
          },
          { status: verifyRes.status === 429 ? 429 : 403 }
        );
      }

      resetPinAttempts(rateKey);
      if (!unlockedPins.includes(cleanRelPath)) {
        unlockedPins.push(cleanRelPath);
      }
      issuedPinUnlockToken = signPinUnlockToken(userId, scope, cleanOrgSlug, unlockedPins);
      edgeTicket = makeTicket(unlockedPins);
    }

    const edgeRes = await fetchEdgeFolderWithShortcutFallback({
      serverUrl,
      cleanRelPath,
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

    if (!edgeRes.ok || !edgeRes.data) {
      return NextResponse.json<HubVaultBrowseResponse>(
        {
          ok: false,
          scopes,
          breadcrumbs: [],
          folders: [],
          files: [],
          error: edgeRes.data?.error || 'Falha ao listar cofre no Edge.',
        },
        { status: edgeRes.status || 502 }
      );
    }

    const listData = edgeRes.data;
    if (typeof listData.total_used_bytes === 'number' && listData.total_used_bytes >= 0) {
      for (const s of scopes) {
        if (s.scope === scope && (scope === 'personal' || s.orgSlug === selectedOrg?.slug)) {
          s.usedBytes = Math.max(s.usedBytes, Math.floor(listData.total_used_bytes));
        }
      }
    }

    const rootLabel = selectedOrg ? selectedOrg.name : 'Meu Cofre Pessoal';
    const pathSegments = cleanRelPath ? cleanRelPath.split('/').filter(Boolean) : [];
    const breadcrumbs = edgeRes.logicalToPhysicalPrefix
      ? [
          { label: rootLabel, relPath: '' },
          ...pathSegments.map((seg, idx) => ({
            label: seg,
            relPath: pathSegments.slice(0, idx + 1).join('/'),
          })),
        ]
      : (listData.breadcrumbs || []).map((b, idx) => ({
          label: idx === 0 ? rootLabel : b.name,
          relPath: b.path,
        }));

    if (listData.isLocked) {
      return NextResponse.json<HubVaultBrowseResponse>({
        ok: true,
        pinRequired: true,
        ...(issuedPinUnlockToken ? { pinUnlockToken: issuedPinUnlockToken } : {}),
        scopes,
        breadcrumbs,
        folders: [],
        files: [],
      });
    }

    // Cruza arquivos com publicações CC BY 4.0 ativas
    const ccOwnerId = edgeRes.targetUserId || userId;
    const { data: ccRows } = await admin
      .from('hub_cc_published_assets')
      .select('source_rel_path')
      .eq('owner_user_id', ccOwnerId)
      .eq('status', 'published_cc');

    const publishedCcSet = new Set((ccRows || []).map((r) => String(r.source_rel_path || '')));

    const diskFolders: HubVaultFolderEntry[] = (listData.folders || []).map((f) => ({
      name: f.name,
      relPath: edgeRes.logicalToPhysicalPrefix
        ? cleanRelPath
          ? `${cleanRelPath}/${f.name}`
          : f.name
        : f.relativePath,
      hasPin: Boolean(f.hasPin),
      isLocked: Boolean(f.isLocked),
      ...(typeof f.childCount === 'number' ? { itemCount: f.childCount } : {}),
    }));

    const existingFolderNames = new Set(diskFolders.map((f) => f.name.toLowerCase()));
    const cleanRelLower = cleanRelPath.toLowerCase();
    for (const sc of shortcuts) {
      const slashIdx = sc.relativePath.lastIndexOf('/');
      const parentDir = slashIdx === -1 ? '' : sc.relativePath.slice(0, slashIdx);
      if (parentDir.toLowerCase() !== cleanRelLower) continue;
      if (existingFolderNames.has(sc.name.toLowerCase())) continue;
      existingFolderNames.add(sc.name.toLowerCase());
      diskFolders.unshift({
        name: sc.name,
        relPath: sc.relativePath,
        hasPin: false,
        isLocked: false,
      });
    }

    const files: HubVaultFileEntry[] = (listData.files || [])
      .filter((f) => matchesMimeGroup(f.mimeType || '', f.name, body.filterMimeGroup))
      .map((f) => {
        const mime = f.mimeType || 'application/octet-stream';
        const isImg = mime.startsWith('image/');
        const logicalRelPath = edgeRes.logicalToPhysicalPrefix
          ? cleanRelPath
            ? `${cleanRelPath}/${f.name}`
            : f.name
          : f.relativePath;
        return {
          name: f.name,
          relPath: logicalRelPath,
          mimeType: mime,
          sizeBytes: Number(f.sizeBytes || 0),
          updatedAt: f.modifiedAt,
          thumbUrl: isImg
            ? buildTenantThumbUrl(f.relativePath, edgeRes.targetTicket, { serverUrl, width: 320 })
            : null,
          hasPin: Boolean(f.hasPin),
          isPublishedCc: publishedCcSet.has(logicalRelPath) || publishedCcSet.has(f.relativePath),
        };
      });

    return NextResponse.json<HubVaultBrowseResponse>({
      ok: true,
      pinRequired: false,
      ...(issuedPinUnlockToken ? { pinUnlockToken: issuedPinUnlockToken } : {}),
      scopes,
      breadcrumbs,
      folders: diskFolders,
      files,
    });
  } catch (err: unknown) {
    return NextResponse.json<HubVaultBrowseResponse>(
      {
        ok: false,
        scopes: [],
        breadcrumbs: [],
        folders: [],
        files: [],
        error: err instanceof Error ? err.message : 'Erro interno ao navegar no cofre.',
      },
      { status: 500 }
    );
  }
}
