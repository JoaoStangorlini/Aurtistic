// Este programa é um software livre (Licença AGPLv3)
import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { verifyHubSsoTicket } from '@/lib/hub-sso';
import { resolveHubSharedSecret } from '@/lib/studio/hub-post-bridge';
import { resolveEdgeHmacSecret } from '@/lib/edge-ticket';
import { isUuid } from '@/lib/validators';
import { resolveLinkedAurtisticUser } from '@/lib/hub-user-resolution';
import {
  HUB_PARTNERSHIP_PERSONAL_QUOTA_BYTES,
  type Partnership10GbStatus,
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

async function resolveOrProvisionUserByEmail(
  admin: SupabaseClient,
  opts: { email: string; hubUserId?: string | null; fullName?: string | null; aurtisticUserId?: string | null }
): Promise<{ id: string; email: string; emailConfirmed: boolean } | null> {
  const resolved = await resolveLinkedAurtisticUser(admin, {
    aurtisticUserId: opts.aurtisticUserId || null,
    hubUserId: opts.hubUserId || null,
    email: opts.email,
  });
  if (resolved) {
    return {
      id: resolved.userId,
      email: resolved.email,
      emailConfirmed: resolved.emailConfirmed,
    };
  }

  const targetEmail = opts.email.toLowerCase().trim();
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: targetEmail,
    email_confirm: true,
    user_metadata: {
      full_name: opts.fullName || targetEmail.split('@')[0],
      ...(opts.hubUserId ? { hub_user_id: opts.hubUserId } : {}),
    },
  });
  if (createErr || !created?.user) return null;
  return {
    id: created.user.id,
    email: (created.user.email || targetEmail).toLowerCase().trim(),
    emailConfirmed: true,
  };
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const body = (rawBody ? JSON.parse(rawBody) : {}) as {
      ticket?: string;
      ssoTicket?: string;
      hubUserId?: string;
      email?: string;
      fullName?: string;
      aurtisticUserId?: string;
      emailVerified?: boolean;
    };

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json(
        { ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY indisponível.' },
        { status: 503 }
      );
    }

    let userId = '';
    let userEmail = '';
    let hubUserId = typeof body.hubUserId === 'string' ? body.hubUserId.trim() : '';
    let emailVerified = false;

    const s2sOk = verifyS2SRequest(req, rawBody);
    const rawTicket =
      (req.headers.get('x-hub-sso-ticket') || body.ticket || body.ssoTicket || '').trim();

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
        return NextResponse.json({ ok: false, error: 'Ticket SSO inválido ou expirado.' }, { status: 401 });
      }
      const candidateEmail = (ssoPayload?.email || body.email || '').trim().toLowerCase();
      if (!candidateEmail || !candidateEmail.includes('@')) {
        return NextResponse.json(
          { ok: false, error: 'E-mail válido obrigatório para resgatar a parceria de 10 GB.' },
          { status: 400 }
        );
      }
      if (body.emailVerified === false) {
        return NextResponse.json(
          { ok: false, error: 'É necessário confirmar seu e-mail antes de ativar os 10 GB.' },
          { status: 403 }
        );
      }
      hubUserId = String(ssoPayload?.hubUserId || hubUserId || '').trim();
      const resolved = await resolveOrProvisionUserByEmail(admin, {
        email: candidateEmail,
        hubUserId: hubUserId || null,
        fullName: ssoPayload?.fullName || body.fullName || null,
        aurtisticUserId: body.aurtisticUserId || null,
      });
      if (!resolved) {
        return NextResponse.json({ ok: false, error: 'Falha ao localizar ou provisionar usuário.' }, { status: 500 });
      }
      userId = resolved.id;
      userEmail = resolved.email;
      emailVerified = resolved.emailConfirmed;
    } else {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user || !user.email) {
        return NextResponse.json({ ok: false, error: 'Não autenticado.' }, { status: 401 });
      }
      userId = user.id;
      userEmail = user.email.toLowerCase().trim();
      emailVerified = Boolean(user.email_confirmed_at);
      hubUserId = String(user.user_metadata?.hub_user_id || hubUserId || '').trim();
    }

    if (!emailVerified) {
      return NextResponse.json(
        { ok: false, error: 'Verifique seu endereço de e-mail antes de resgatar os 10 GB gratuitos.' },
        { status: 403 }
      );
    }

    const { data: existingProfile } = await admin
      .from('user_storage_profiles')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    const currentPrefs =
      existingProfile?.preferences && typeof existingProfile.preferences === 'object'
        ? (existingProfile.preferences as Record<string, unknown>)
        : {};

    // Verifica limite de 1 resgate por hub_user_id / email (impedindo duplicação em contas secundárias)
    if (currentPrefs.partnership_source !== 'hub_labdiv_v1') {
      if (hubUserId) {
        const { data: dupHub } = await admin
          .from('user_storage_profiles')
          .select('user_id')
          .neq('user_id', userId)
          .filter('preferences->>partnership_source', 'eq', 'hub_labdiv_v1')
          .filter('preferences->>partnership_hub_user_id', 'eq', hubUserId)
          .limit(1);
        if (dupHub && dupHub.length > 0) {
          return NextResponse.json(
            { ok: false, error: 'A cota de parceria de 10 GB já foi resgatada para esta conta do HUB.' },
            { status: 409 }
          );
        }
      }
      const { data: dupEmail } = await admin
        .from('user_storage_profiles')
        .select('user_id')
        .neq('user_id', userId)
        .filter('preferences->>partnership_source', 'eq', 'hub_labdiv_v1')
        .filter('preferences->>partnership_email', 'eq', userEmail)
        .limit(1);
      if (dupEmail && dupEmail.length > 0) {
        return NextResponse.json(
          { ok: false, error: 'A cota de parceria de 10 GB já foi resgatada para este e-mail.' },
          { status: 409 }
        );
      }
    }

    const currentQuota = Number(existingProfile?.quota_limit_bytes || 0);
    const nextQuota = Math.max(currentQuota, HUB_PARTNERSHIP_PERSONAL_QUOTA_BYTES);
    const alreadyClaimed =
      currentPrefs.partnership_source === 'hub_labdiv_v1' &&
      existingProfile?.approval_status === 'approved';

    const nextApprovalStatus =
      existingProfile?.approval_status === 'suspended' ? 'suspended' : 'approved';

    if (nextApprovalStatus === 'suspended') {
      return NextResponse.json(
        { ok: false, error: 'Conta de armazenamento suspensa.' },
        { status: 403 }
      );
    }

    const nextPrefs = {
      ...currentPrefs,
      partnership_source: 'hub_labdiv_v1',
      partnership_claimed_at:
        typeof currentPrefs.partnership_claimed_at === 'string'
          ? currentPrefs.partnership_claimed_at
          : new Date().toISOString(),
      partnership_email: userEmail,
      ...(hubUserId ? { partnership_hub_user_id: hubUserId } : {}),
    };

    const { error: upsertErr } = await admin.from('user_storage_profiles').upsert(
      {
        user_id: userId,
        root_folder_slug: existingProfile?.root_folder_slug || userId,
        public_slug:
          existingProfile?.public_slug || `criativo-${userId.slice(0, 6).toLowerCase()}`,
        storage_role: existingProfile?.storage_role || 'member',
        approval_status: 'approved',
        approved_at: existingProfile?.approved_at || new Date().toISOString(),
        quota_limit_bytes: nextQuota,
        preferences: nextPrefs,
      },
      { onConflict: 'user_id' }
    );

    if (upsertErr) {
      return NextResponse.json({ ok: false, error: upsertErr.message }, { status: 500 });
    }

    const statusPayload: Partnership10GbStatus = {
      eligible: true,
      claimed: true,
      quotaBytes: nextQuota,
      approvalStatus: 'approved',
    };

    return NextResponse.json({
      ok: true,
      alreadyClaimed,
      ...statusPayload,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro interno ao resgatar cota.' },
      { status: 500 }
    );
  }
}
