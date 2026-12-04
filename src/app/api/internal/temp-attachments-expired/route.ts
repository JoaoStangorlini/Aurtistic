// Este programa é um software livre (Licença AGPLv3)
import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { resolveEdgeHmacSecret } from '@/lib/edge-ticket';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    let secret: string;
    try {
      secret = resolveEdgeHmacSecret();
    } catch {
      return NextResponse.json(
        { error: 'Secret HMAC não configurado no servidor (fail-closed).' },
        { status: 503 }
      );
    }

    const ts = String(req.headers.get('x-edge-timestamp') || '').trim();
    const sig = String(req.headers.get('x-edge-signature') || '').trim();
    const tsNum = Number(ts);
    if (!ts || !sig || Number.isNaN(tsNum) || Math.abs(Date.now() - tsNum) > 5 * 60 * 1000) {
      return NextResponse.json({ error: 'Timestamp inválido.' }, { status: 401 });
    }

    const rawBody = await req.text();
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${ts}.${rawBody}`)
      .digest('hex');

    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return NextResponse.json({ error: 'Assinatura HMAC inválida.' }, { status: 401 });
    }

    const body = JSON.parse(rawBody || '{}') as { before?: string; limit?: number };
    const parsedBefore = body.before ? new Date(body.before) : new Date();
    const beforeIso = Number.isNaN(parsedBefore.getTime())
      ? new Date().toISOString()
      : parsedBefore.toISOString();
    const limit = Math.min(200, Math.max(1, Math.floor(Number(body.limit) || 200)));

    const admin = createAdminClient();
    if (!admin) {
      return NextResponse.json({ error: 'Supabase admin client indisponível.' }, { status: 503 });
    }

    const { data, error } = await admin
      .from('user_files_index')
      .select('id, user_id, relative_path, expires_at')
      .eq('is_temp_task_attachment', true)
      .lt('expires_at', beforeIso)
      .limit(limit);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ items: data || [] });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Erro interno.' },
      { status: 500 }
    );
  }
}
