// Este programa é um software livre (Licença AGPLv3)
import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { resolveHubSharedSecret } from '@/lib/studio/hub-post-bridge';
import { getEdgeStorageServerUrl, resolveEdgeHmacSecret } from '@/lib/edge-ticket';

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
      return NextResponse.json({ ok: false, error: 'Não autorizado.' }, { status: 401 });
    }

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ ok: false, error: 'Admin client indisponível.' }, { status: 503 });
    }

    const nowIso = new Date().toISOString();
    const { data: expiredRows, error: queryErr } = await admin
      .from('hub_cc_published_assets')
      .select('id, storage_kind')
      .eq('status', 'draft_staged')
      .lt('staged_expires_at', nowIso);

    if (queryErr) {
      return NextResponse.json({ ok: false, error: queryErr.message }, { status: 500 });
    }

    const expiredIds = (expiredRows || []).map((r) => String(r.id));
    const edgeAssetIds = (expiredRows || [])
      .filter((r) => r.storage_kind === 'edge_permanent')
      .map((r) => String(r.id));

    let edgeDeletedCount = 0;
    const serverUrl = getEdgeStorageServerUrl();
    try {
      const edgeRes = await fetch(`${serverUrl}/api/internal/hub-cc/cleanup-expired`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-secret': resolveEdgeHmacSecret(),
        },
        body: JSON.stringify({
          assetIds: edgeAssetIds,
          maxAgeDays: 14,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (edgeRes.ok) {
        const edgeJson = (await edgeRes.json().catch(() => ({}))) as { deletedCount?: number };
        edgeDeletedCount = Number(edgeJson.deletedCount || 0);
      }
    } catch {
      // Continua limpeza no banco mesmo se Edge estiver offline
    }

    if (expiredIds.length > 0) {
      const { error: updErr } = await admin
        .from('hub_cc_published_assets')
        .update({ status: 'expired_orphan' })
        .in('id', expiredIds);

      if (updErr) {
        return NextResponse.json({ ok: false, error: updErr.message }, { status: 500 });
      }
    }

    return NextResponse.json({
      ok: true,
      expiredCount: expiredIds.length,
      edgeDeletedCount,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro interno na limpeza.' },
      { status: 500 }
    );
  }
}
