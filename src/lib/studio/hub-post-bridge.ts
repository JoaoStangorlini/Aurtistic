// Este programa é um software livre (Licença AGPLv3)
import crypto from 'node:crypto';
import { resolveEdgeHmacSecret } from '@/lib/edge-ticket';

export function resolveHubBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_HUB_URL ||
    process.env.HUB_URL ||
    'http://localhost:3001'
  ).replace(/\/+$/, '');
}

export function resolveHubSharedSecret(): string {
  const hubSecret = process.env.HUB_SSO_SECRET || process.env.ADMIN_SECRET_KEY;
  if (hubSecret && hubSecret.trim().length >= 8) {
    return hubSecret.trim();
  }
  return resolveEdgeHmacSecret();
}

export function signHubS2SHeaders(rawBody: string): Record<string, string> {
  const secret = resolveHubSharedSecret();
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${rawBody}`)
    .digest('hex');

  return {
    'Content-Type': 'application/json',
    'x-hub-sso-timestamp': ts,
    'x-hub-sso-signature': sig,
  };
}

export interface StudioPublishTokenPayload {
  sub: string;
  aurtistic_user_id: string;
  email: string;
  full_name: string;
  orgId: string;
  orgSlug: string;
  org_slug: string;
  projectId: string | null;
  hub_channel: 'fluxo' | 'arte' | 'logs';
  target: 'hub_feed' | 'hub_draft';
  wasApproved: boolean;
  wasOverride: boolean;
  overrideReason?: string | null;
  nonce: string;
  iat: number;
  exp: number;
}

export function signStudioPublishToken(
  input: Omit<StudioPublishTokenPayload, 'nonce' | 'iat' | 'exp'>,
  ttlMs: number = 5 * 60 * 1000
): { token: string; exp: number; payload: StudioPublishTokenPayload } {
  const now = Date.now();
  const exp = now + ttlMs;
  const payload: StudioPublishTokenPayload = {
    ...input,
    nonce: crypto.randomBytes(12).toString('hex'),
    iat: Math.floor(now / 1000),
    exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const secret = resolveHubSharedSecret();
  const sig = crypto
    .createHmac('sha256', secret)
    .update(payloadB64)
    .digest('base64url');

  return {
    token: `${payloadB64}.${sig}`,
    exp,
    payload,
  };
}
