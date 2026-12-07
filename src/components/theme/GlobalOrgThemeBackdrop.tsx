// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useTheme } from './ThemeProvider';
import { MatrixCodeRain } from '@/components/organizacoes/MatrixCodeRain';

const AUTH_PREFIXES = [
  '/labdiv',
  '/show-da-fisica',
  '/hackerspace',
  '/organizacoes',
  '/servidor',
  '/curriculo',
  '/resumo',
  '/galeria',
  '/configuracoes-avancadas',
  '/configurar-notificacoes',
  '/configurar-widget',
  '/exportar-importar',
  '/relatar-bug',
  '/aurtistic',
];

function isPublicShowcaseRoute(pathname: string): boolean {
  if (!pathname) return false;
  if (
    pathname.startsWith('/portfolio/') ||
    pathname.startsWith('/s/') ||
    pathname.startsWith('/convite/') ||
    pathname.startsWith('/embed/') ||
    pathname === '/login' ||
    pathname === '/divulgacao' ||
    pathname === '/privacy-policy' ||
    pathname === '/delete-account'
  ) {
    return true;
  }
  if (pathname === '/' || pathname === '/portfolio') return false;
  if (AUTH_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return false;
  }
  return true;
}

export function GlobalOrgThemeBackdrop() {
  const pathname = usePathname();
  const { effectivePalette, resolvedMode, isStudioActive } = useTheme();
  const [mounted, setMounted] = useState(false);
  const isLight = resolvedMode === 'light';

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const doc = document.documentElement;
    if (isPublicShowcaseRoute(pathname)) {
      doc.removeAttribute('data-org-backdrop');
    } else {
      doc.setAttribute('data-org-backdrop', effectivePalette);
    }
  }, [pathname, effectivePalette]);

  if (!mounted || isPublicShowcaseRoute(pathname)) return null;

  if (effectivePalette === 'hs') {
    return (
      <MatrixCodeRain
        opacity={isLight ? 0.14 : 0.36}
        speed={40}
        paused={isStudioActive}
      />
    );
  }

  if (effectivePalette === 'show-da-fisica') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 select-none z-0"
        style={{
          background: isLight
            ? 'radial-gradient(circle at 15% 20%, rgba(220, 38, 38, 0.09) 0%, transparent 48%), radial-gradient(circle at 50% 50%, rgba(5, 150, 105, 0.07) 0%, transparent 48%), radial-gradient(circle at 85% 80%, rgba(0, 47, 254, 0.10) 0%, transparent 48%)'
            : 'radial-gradient(circle at 15% 20%, rgba(225, 29, 72, 0.14) 0%, transparent 45%), radial-gradient(circle at 50% 50%, rgba(0, 230, 118, 0.10) 0%, transparent 48%), radial-gradient(circle at 85% 80%, rgba(0, 212, 255, 0.16) 0%, transparent 45%)',
        }}
      >
        <div
          style={{
            backgroundImage: "url('/bg-show.svg')",
            backgroundSize: '360px 360px',
            backgroundRepeat: 'repeat',
            opacity: isLight ? 0.20 : 0.28,
          }}
          className="absolute inset-0"
        />
      </div>
    );
  }

  if (effectivePalette === 'labdiv') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 select-none z-0"
        style={{
          background: isLight
            ? 'radial-gradient(circle at 12% 18%, rgba(200, 30, 30, 0.12) 0%, transparent 46%), radial-gradient(circle at 52% 48%, rgba(245, 184, 0, 0.14) 0%, transparent 48%), radial-gradient(circle at 88% 82%, rgba(15, 71, 128, 0.14) 0%, transparent 46%)'
            : 'radial-gradient(circle at 12% 18%, rgba(241, 67, 67, 0.18) 0%, transparent 48%), radial-gradient(circle at 52% 48%, rgba(255, 204, 0, 0.14) 0%, transparent 50%), radial-gradient(circle at 88% 82%, rgba(31, 159, 207, 0.22) 0%, transparent 48%)',
        }}
      />
    );
  }

  return null;
}
