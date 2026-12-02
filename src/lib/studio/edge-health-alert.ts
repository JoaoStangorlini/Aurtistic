// Este programa é um software livre (Licença AGPLv3)
// Lógica pura de transição de estado e cooldown anti-spam para `edge_health_alert_state` (V3-Q1).

export type EdgeHealthStatus = 'online' | 'offline' | 'degraded';

export interface EdgeHealthAlertRow {
  service_key: string;
  status: EdgeHealthStatus;
  consecutive_failures: number;
  last_checked_at: string | null;
  last_online_at: string | null;
  last_offline_at: string | null;
  last_alert_sent_at: string | null;
  last_recovery_sent_at: string | null;
  cooldown_minutes: number;
  last_error_message: string | null;
  last_http_status: number | null;
}

export interface EdgeHealthTransitionDecision {
  nextStatus: EdgeHealthStatus;
  nextConsecutiveFailures: number;
  shouldSendOfflineEmail: boolean;
  shouldSendRecoveryEmail: boolean;
  cooldownActive: boolean;
  remainingCooldownSeconds: number;
}

/**
 * Avalia se deve disparar alerta de queda (respeitando `cooldown_minutes` no Postgres)
 * ou notificação de retorno online após queda previamente alertada.
 */
export function evaluateEdgeHealthTransition(params: {
  previous: Partial<EdgeHealthAlertRow> | null | undefined;
  isEdgeOnline: boolean;
  nowMs?: number;
}): EdgeHealthTransitionDecision {
  const nowMs = params.nowMs ?? Date.now();
  const prev = params.previous || {};
  const prevStatus: EdgeHealthStatus =
    prev.status === 'offline' || prev.status === 'degraded' ? prev.status : 'online';
  const prevFailures = Math.max(0, Number(prev.consecutive_failures) || 0);
  const cooldownMinutes = Math.min(Math.max(Number(prev.cooldown_minutes) || 20, 1), 1440);
  const cooldownMs = cooldownMinutes * 60 * 1000;

  if (!params.isEdgeOnline) {
    const lastAlertMs = prev.last_alert_sent_at ? Date.parse(prev.last_alert_sent_at) : NaN;
    const hasValidAlertTs = Number.isFinite(lastAlertMs);
    const elapsedMs = hasValidAlertTs ? Math.max(0, nowMs - lastAlertMs) : Infinity;
    const cooldownActive = hasValidAlertTs && elapsedMs < cooldownMs;
    const remainingCooldownSeconds = cooldownActive
      ? Math.ceil((cooldownMs - elapsedMs) / 1000)
      : 0;

    return {
      nextStatus: 'offline',
      nextConsecutiveFailures: prevFailures + 1,
      shouldSendOfflineEmail: !cooldownActive,
      shouldSendRecoveryEmail: false,
      cooldownActive,
      remainingCooldownSeconds,
    };
  }

  // Edge respondeu OK no /health
  const lastAlertMs = prev.last_alert_sent_at ? Date.parse(prev.last_alert_sent_at) : NaN;
  const lastRecoveryMs = prev.last_recovery_sent_at ? Date.parse(prev.last_recovery_sent_at) : NaN;
  const hadUnrecoveredAlert =
    Number.isFinite(lastAlertMs) && (!Number.isFinite(lastRecoveryMs) || lastAlertMs > lastRecoveryMs);
  const shouldSendRecoveryEmail = prevStatus !== 'online' && hadUnrecoveredAlert;

  return {
    nextStatus: 'online',
    nextConsecutiveFailures: 0,
    shouldSendOfflineEmail: false,
    shouldSendRecoveryEmail,
    cooldownActive: false,
    remainingCooldownSeconds: 0,
  };
}
