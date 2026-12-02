// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/utils/supabase/client';
import { useTheme } from '@/components/theme/ThemeProvider';
import { ORG_PALETTE_IDS, type ThemeMode, type ThemePaletteId } from '@/lib/theme-config';
import { normalizeOrgBrandSlug } from '@/lib/org-brand-tokens';
import {
  wipeAllStudioLocalRecovery,
  wipeUserStudioLocalRecovery,
} from '@/lib/studio/studio-local-recovery';
import { flushUserDraftsToCloudBeforeLogout } from '@/lib/studio/studio-idb';
import { clearAllUserClientCaches } from '@/lib/client-cache-cleanup';

interface EmbedAuthBridgeProps {
  ticket?: string | null;
  orgSlug?: string | null;
  hasServerUser: boolean;
  children: React.ReactNode;
}

const STATIC_ALLOWED_HUB_ORIGINS = new Set([
  'https://hub-lab-div.vercel.app',
  'https://hublabdiv.com.br',
  'https://www.hublabdiv.com.br',
  'https://aurtistic.vercel.app',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
]);

export function isAllowedHubOrigin(origin: string): boolean {
  if (!origin) return false;
  if (STATIC_ALLOWED_HUB_ORIGINS.has(origin)) return true;

  const configuredHub = process.env.NEXT_PUBLIC_HUB_URL;
  if (configuredHub) {
    try {
      if (new URL(configuredHub).origin === origin) return true;
    } catch {}
  }

  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.hublabdiv.com.br')) {
      return true;
    }
    if (
      parsed.protocol === 'http:' &&
      /^[a-z0-9-]+\.localhost$/i.test(parsed.hostname) &&
      (parsed.port === '3000' || parsed.port === '3001')
    ) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

function normalizeHubSyncMode(raw: unknown): ThemeMode | null {
  if (raw === 'light' || raw === 'dark') return raw;
  if (raw === 'system' || raw === 'auto') return 'system';
  return null;
}

/**
 * Garante autenticação híbrida + sincronia de tema/sessão dentro de iframes cross-origin:
 * 1) Troca o ticket HMAC via POST /api/auth/hub-embed (cookies Partitioned + access_token).
 * 2) Intercepta window.fetch same-origin (RSC refreshes + Next-Action) para injetar `x-supabase-auth-token`.
 * 3) Recebe `HUB_THEME_SYNC` validando `event.origin` contra allowlist.
 * 4) Executa wipe do recovery cifrado do Studio no `SIGNED_OUT` ou troca de conta.
 */
export function EmbedAuthBridge({
  ticket,
  orgSlug,
  hasServerUser,
  children,
}: EmbedAuthBridgeProps) {
  const router = useRouter();
  const { mode, setThemeMode, setActiveOrgPalette } = useTheme();
  const [ready, setReady] = useState(hasServerUser || !ticket);
  const [authError, setAuthError] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const inFlightTicketRef = useRef<string | null>(null);
  const exchangedTicketsRef = useRef<Set<string>>(new Set());
  const activeUserIdRef = useRef<string | null>(null);
  const currentThemeModeRef = useRef<ThemeMode>(mode);

  useEffect(() => {
    currentThemeModeRef.current = mode;
  }, [mode]);

  // Intercepta fetch same-origin para injetar token de sessão partition-safe
  useEffect(() => {
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const token = tokenRef.current;
      if (!token) return origFetch(input, init);

      try {
        const rawUrl =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        const resolvedUrl = new URL(rawUrl, window.location.origin);
        if (resolvedUrl.origin !== window.location.origin) {
          return origFetch(input, init);
        }

        const headers = new Headers(
          init?.headers || (input instanceof Request ? input.headers : undefined)
        );
        if (!headers.has('x-supabase-auth-token')) {
          headers.set('x-supabase-auth-token', token);
        }
        return origFetch(input, { ...(init || {}), headers });
      } catch {
        return origFetch(input, init);
      }
    };

    return () => {
      window.fetch = origFetch;
    };
  }, []);

  // Wipe de recovery cifrado do Studio no SIGNED_OUT e na troca de usuário dentro do iframe
  useEffect(() => {
    const supabase = createClient();

    supabase.auth
      .getUser()
      .then(({ data }) => {
        if (data?.user?.id) {
          activeUserIdRef.current = data.user.id;
        }
      })
      .catch(() => {});

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (session?.user?.id) {
        const nextUserId = session.user.id;
        if (activeUserIdRef.current && activeUserIdRef.current !== nextUserId) {
          void flushUserDraftsToCloudBeforeLogout(activeUserIdRef.current);
          void wipeUserStudioLocalRecovery(activeUserIdRef.current);
        }
        activeUserIdRef.current = nextUserId;
      } else if (event === 'SIGNED_OUT') {
        void flushUserDraftsToCloudBeforeLogout(activeUserIdRef.current);
        tokenRef.current = null;
        activeUserIdRef.current = null;
        void wipeAllStudioLocalRecovery();
        void clearAllUserClientCaches();
      }
    });

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, []);

  // Sincronia ao vivo de tema e organização enviada pelo HUB LabDiv (HUB_THEME_SYNC)
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isAllowedHubOrigin(event.origin)) return;
      const payload = event.data;
      if (!payload || typeof payload !== 'object') return;
      if (payload.type !== 'HUB_THEME_SYNC') return;

      const syncedMode = normalizeHubSyncMode(payload.mode);
      if (syncedMode && syncedMode !== currentThemeModeRef.current) {
        currentThemeModeRef.current = syncedMode;
        setThemeMode(syncedMode);
      }

      if (typeof payload.orgSlug === 'string' && payload.orgSlug.trim()) {
        const normalizedSlug = normalizeOrgBrandSlug(payload.orgSlug) as ThemePaletteId;
        if (ORG_PALETTE_IDS.includes(normalizedSlug)) {
          setActiveOrgPalette(normalizedSlug);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [setThemeMode, setActiveOrgPalette]);

  // Troca ticket HMAC por sessão Supabase no embed
  useEffect(() => {
    if (!ticket) return;
    if (exchangedTicketsRef.current.has(ticket)) return;
    if (inFlightTicketRef.current === ticket) return;
    inFlightTicketRef.current = ticket;
    let cancelled = false;

    fetch('/api/auth/hub-embed', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket, orgSlug }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        exchangedTicketsRef.current.add(ticket);
        inFlightTicketRef.current = null;
        if (data?.ok) {
          if (data.access_token) tokenRef.current = data.access_token;
          const nextUserId =
            typeof data.user?.id === 'string'
              ? data.user.id
              : typeof data.userId === 'string'
                ? data.userId
                : null;
          if (nextUserId) {
            if (activeUserIdRef.current && activeUserIdRef.current !== nextUserId) {
              void flushUserDraftsToCloudBeforeLogout(activeUserIdRef.current);
              void wipeUserStudioLocalRecovery(activeUserIdRef.current);
            }
            activeUserIdRef.current = nextUserId;
          }
          setReady(true);
          if (!hasServerUser) {
            router.refresh();
          }
        } else {
          setAuthError(data?.error || 'Falha na autenticação do embed.');
          setReady(true);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          inFlightTicketRef.current = null;
          setAuthError(err instanceof Error ? err.message : 'Erro de rede no embed.');
          setReady(true);
        }
      });

    return () => {
      cancelled = true;
      inFlightTicketRef.current = null;
    };
  }, [ticket, orgSlug, hasServerUser, router]);

  // Notifica o host pai (HUB LabDiv) quando o embed estiver pronto e autenticado
  useEffect(() => {
    if (ready && typeof window !== 'undefined' && window.parent && window.parent !== window) {
      let targetOrigin = '*';
      if (document.referrer) {
        try {
          const refOrigin = new URL(document.referrer).origin;
          if (isAllowedHubOrigin(refOrigin)) {
            targetOrigin = refOrigin;
          }
        } catch {}
      }
      if (targetOrigin !== '*') {
        window.parent.postMessage(
          {
            type: 'AURTISTIC_EMBED_READY',
            org: orgSlug || null,
          },
          targetOrigin
        );
      }
    }
  }, [ready, orgSlug]);

  if (!ready) {
    return (
      <div className="min-h-[320px] flex items-center justify-center text-xs text-fg-secondary font-mono">
        Autenticando sessão segura no Aurtistic...
      </div>
    );
  }

  return (
    <>
      {authError && (
        <div className="m-3 p-3 rounded-lg border border-amber-500/40 bg-surface text-fg text-xs">
          Aviso de autenticação embed: {authError}
        </div>
      )}
      {children}
    </>
  );
}
