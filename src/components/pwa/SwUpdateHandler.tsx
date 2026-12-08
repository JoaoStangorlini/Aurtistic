// Este programa é um software livre (Licença AGPLv3)
'use client';

import { useEffect } from 'react';

const RELOAD_GUARD_KEY = 'aurtistic_sw_reloaded_at';
const RELOAD_COOLDOWN_MS = 15_000;

function safeReloadOnce() {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
    if (Date.now() - last < RELOAD_COOLDOWN_MS) return;
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {}
  window.location.reload();
}

async function clearRuntimeCachesAndReload() {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {}
  safeReloadOnce();
}

/**
 * Monitora atualizações do Service Worker e falhas de chunk em produção.
 * Quando um novo deploy assume o controle (controllerchange), limpa caches
 * obsoletos e recarrega a página automaticamente para evitar erros de versão.
 */
export function SwUpdateHandler() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (typeof window === 'undefined') return;

    const onWindowError = (event: ErrorEvent) => {
      const msg = event?.message || '';
      if (
        msg.includes('ChunkLoadError') ||
        msg.includes('Loading chunk') ||
        msg.includes('Failed to fetch dynamically imported module')
      ) {
        void clearRuntimeCachesAndReload();
      }
    };
    window.addEventListener('error', onWindowError);

    if (!('serviceWorker' in navigator)) {
      return () => window.removeEventListener('error', onWindowError);
    }

    let hadController = Boolean(navigator.serviceWorker.controller);

    const onControllerChange = () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      safeReloadOnce();
    };

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    const checkUpdate = () => {
      navigator.serviceWorker.getRegistration().then((reg) => {
        if (reg) {
          void reg.update().catch(() => {});
        }
      }).catch(() => {});
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') checkUpdate();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    checkUpdate();

    return () => {
      window.removeEventListener('error', onWindowError);
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return null;
}
