// Este programa é um software livre (Licença AGPLv3)
import { NextRequest, NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { createClient } from '@/utils/supabase/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { getEdgeStorageServerUrl } from '@/lib/edge-ticket';
import {
  evaluateEdgeHealthTransition,
  type EdgeHealthAlertRow,
} from '@/lib/studio/edge-health-alert';

const DEFAULT_SERVICE_KEY = 'edge_primary';
const PROBE_DEBOUNCE_MS = 45 * 1000;

interface EdgeProbeResult {
  online: boolean;
  httpStatus: number;
  errorMessage: string | null;
  checkedUrl: string | null;
}

async function probeEdgeHealthServerSide(): Promise<EdgeProbeResult> {
  const edgeBase = getEdgeStorageServerUrl();
  if (!edgeBase) {
    return {
      online: false,
      httpStatus: 503,
      errorMessage: 'EDGE_STORAGE_SERVER_URL não configurado no servidor.',
      checkedUrl: null,
    };
  }

  const healthUrl = `${edgeBase.replace(/\/+$/, '')}/health`;
  try {
    const res = await fetch(healthUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return {
        online: false,
        httpStatus: res.status || 503,
        errorMessage: `Endpoint /health respondeu HTTP ${res.status}.`,
        checkedUrl: healthUrl,
      };
    }

    const body = await res.json().catch(() => ({}));
    if (body && (body.ok === false || body.status === 'error')) {
      return {
        online: false,
        httpStatus: 503,
        errorMessage: String(body.error || 'Daemon Edge reportou status degradado.'),
        checkedUrl: healthUrl,
      };
    }

    return {
      online: true,
      httpStatus: res.status,
      errorMessage: null,
      checkedUrl: healthUrl,
    };
  } catch (err: unknown) {
    return {
      online: false,
      httpStatus: 503,
      errorMessage: err instanceof Error ? err.message : 'Timeout ou conexão recusada no Edge.',
      checkedUrl: healthUrl,
    };
  }
}

async function sendEdgeNotificationEmail(params: {
  kind: 'offline' | 'recovery';
  probe: EdgeProbeResult;
  reporterEmail: string;
  contextNote?: string;
  offlineSinceIso?: string | null;
}): Promise<{ sent: boolean; skippedReason?: string }> {
  const emailUser = process.env.EMAIL_USER;
  const emailPass = process.env.EMAIL_PASS;
  const recipient = process.env.EDGE_ALERT_TO_EMAIL || emailUser;

  if (!emailUser || !emailPass || !recipient) {
    return { sent: false, skippedReason: 'EMAIL_USER/EMAIL_PASS não configurados no ambiente.' };
  }

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: emailUser,
      pass: emailPass,
    },
  });

  const nowIso = new Date().toISOString();
  if (params.kind === 'offline') {
    await transporter.sendMail({
      from: emailUser,
      to: recipient,
      subject: '[Aurtistic CRÍTICO] Servidor Edge Offline — Reiniciar Tomada Inteligente',
      text: [
        'ALERTA DE INDISPONIBILIDADE DO COFRE EDGE (V3-Q1)',
        '',
        `Horário (UTC): ${nowIso}`,
        `Endpoint verificado (server-side): ${params.probe.checkedUrl || 'N/D'}`,
        `Status HTTP: ${params.probe.httpStatus}`,
        `Erro: ${params.probe.errorMessage || 'Sem resposta'}`,
        `Reportado durante sessão de: ${params.reporterEmail}`,
        params.contextNote ? `Contexto: ${params.contextNote}` : '',
        '',
        'Ação recomendada:',
        '1. Verifique a tomada inteligente (Smart Plug) / alimentação do servidor local Edge.',
        '2. Reinicie a tomada inteligente e aguarde ~45s para o túnel Cloudflare e o daemon `servidor/server.js` subirem.',
        '3. Os usuários continuam vendo o índice cacheado e alterações locais permanecem seguras na fila cifrada `studio_edge_sync_queue`.',
      ]
        .filter(Boolean)
        .join('\n'),
    });
    return { sent: true };
  }

  await transporter.sendMail({
    from: emailUser,
    to: recipient,
    subject: '[Aurtistic OK] Servidor Edge Voltou a Ficar Online',
    text: [
      'RECUPERAÇÃO DO COFRE EDGE (V3-Q1)',
      '',
      `Horário de retorno (UTC): ${nowIso}`,
      params.offlineSinceIso ? `Início da queda registrada (UTC): ${params.offlineSinceIso}` : '',
      `Endpoint verificado (server-side): ${params.probe.checkedUrl || 'N/D'}`,
      `Status HTTP: ${params.probe.httpStatus}`,
      '',
      'O servidor Edge voltou a responder /health normalmente e a fila `studio_edge_sync_queue` pode ser drenada.',
    ]
      .filter(Boolean)
      .join('\n'),
  });

  return { sent: true };
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ ok: false, error: 'Autenticação necessária.' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const contextNote = String(body?.context || '').trim().slice(0, 300);

    // 1. Consulta estado persistido em Postgres antes de sondar o Edge para aplicar debounce (45s)
    const admin = createAdminClient();
    let existingRow: Partial<EdgeHealthAlertRow> | null = null;
    if (admin) {
      const { data } = await admin
        .from('edge_health_alert_state')
        .select(
          'service_key, status, consecutive_failures, last_checked_at, last_online_at, last_offline_at, last_alert_sent_at, last_recovery_sent_at, cooldown_minutes, last_error_message, last_http_status'
        )
        .eq('service_key', DEFAULT_SERVICE_KEY)
        .maybeSingle();
      existingRow = (data || null) as Partial<EdgeHealthAlertRow> | null;
    }

    const nowMs = Date.now();
    const lastCheckedMs = existingRow?.last_checked_at ? Date.parse(existingRow.last_checked_at) : NaN;
    if (Number.isFinite(lastCheckedMs) && nowMs - lastCheckedMs < PROBE_DEBOUNCE_MS) {
      const cachedOnline = existingRow?.status === 'online';
      return NextResponse.json({
        ok: true,
        edgeOnline: cachedOnline,
        status: existingRow?.status || (cachedOnline ? 'online' : 'offline'),
        httpStatus: existingRow?.last_http_status ?? (cachedOnline ? 200 : 503),
        errorMessage: existingRow?.last_error_message ?? null,
        cooldownActive: true,
        debounced: true,
        emailSent: false,
        emailKind: null,
        emailSkipReason: 'Probe recente reutilizado (debounce anti-tempestade).',
        persistenceAvailable: Boolean(admin),
      });
    }

    // 2. Checagem obrigatória server-side em <EDGE_URL>/health (nunca confia apenas no cliente)
    const probe = await probeEdgeHealthServerSide();

    if (!admin) {
      return NextResponse.json({
        ok: true,
        edgeOnline: probe.online,
        httpStatus: probe.httpStatus,
        errorMessage: probe.errorMessage,
        emailSent: false,
        cooldownActive: false,
        persistenceAvailable: false,
      });
    }

    const nowIso = new Date(nowMs).toISOString();
    const prev = existingRow;
    const decision = evaluateEdgeHealthTransition({
      previous: prev,
      isEdgeOnline: probe.online,
      nowMs,
    });

    let emailSent = false;
    let emailKind: 'offline' | 'recovery' | null = null;
    let emailSkipReason: string | undefined;

    if (decision.shouldSendOfflineEmail) {
      try {
        const mailRes = await sendEdgeNotificationEmail({
          kind: 'offline',
          probe,
          reporterEmail: user.email || user.id,
          contextNote,
        });
        emailSent = mailRes.sent;
        emailKind = mailRes.sent ? 'offline' : null;
        emailSkipReason = mailRes.skippedReason;
      } catch (mailErr: unknown) {
        emailSkipReason = mailErr instanceof Error ? mailErr.message : 'Falha SMTP nodemailer';
      }
    } else if (decision.shouldSendRecoveryEmail) {
      try {
        const mailRes = await sendEdgeNotificationEmail({
          kind: 'recovery',
          probe,
          reporterEmail: user.email || user.id,
          offlineSinceIso: prev?.last_offline_at || null,
        });
        emailSent = mailRes.sent;
        emailKind = mailRes.sent ? 'recovery' : null;
        emailSkipReason = mailRes.skippedReason;
      } catch (mailErr: unknown) {
        emailSkipReason = mailErr instanceof Error ? mailErr.message : 'Falha SMTP nodemailer';
      }
    }

    await admin.from('edge_health_alert_state').upsert(
      {
        service_key: DEFAULT_SERVICE_KEY,
        status: decision.nextStatus,
        consecutive_failures: decision.nextConsecutiveFailures,
        last_checked_at: nowIso,
        last_online_at: probe.online ? nowIso : prev?.last_online_at ?? null,
        last_offline_at: !probe.online ? nowIso : prev?.last_offline_at ?? null,
        last_alert_sent_at:
          decision.shouldSendOfflineEmail && emailSent
            ? nowIso
            : prev?.last_alert_sent_at ?? null,
        last_recovery_sent_at:
          decision.shouldSendRecoveryEmail && emailSent
            ? nowIso
            : prev?.last_recovery_sent_at ?? null,
        cooldown_minutes: prev?.cooldown_minutes ?? 20,
        last_error_message: probe.errorMessage,
        last_http_status: probe.httpStatus,
        last_reported_by: user.id,
        metadata: {
          checkedUrl: probe.checkedUrl,
          contextNote: contextNote || null,
          lastEmailKind: emailKind,
          emailSkipReason: emailSkipReason || null,
        },
        updated_at: nowIso,
      },
      { onConflict: 'service_key' }
    );

    return NextResponse.json({
      ok: true,
      edgeOnline: probe.online,
      status: decision.nextStatus,
      httpStatus: probe.httpStatus,
      errorMessage: probe.errorMessage,
      cooldownActive: decision.cooldownActive,
      remainingCooldownSeconds: decision.remainingCooldownSeconds,
      emailSent,
      emailKind,
      emailSkipReason: emailSkipReason || null,
      persistenceAvailable: true,
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : 'Erro interno no health check.' },
      { status: 500 }
    );
  }
}
