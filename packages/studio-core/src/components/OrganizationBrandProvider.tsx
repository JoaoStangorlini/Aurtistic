// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { createContext, useContext, useLayoutEffect, useMemo } from 'react';
import {
  resolveOrgBrandTokens,
  resolvePersonalStudioTokens,
  type OrgBrandTokens,
} from '../lib/org-brand-tokens';
import { useOptionalStudioHostAdapter, useStudioHostAdapter } from '../host-adapter';

interface OrganizationBrandContextValue {
  tokens: OrgBrandTokens;
}

const OrganizationBrandContext = createContext<OrganizationBrandContextValue | null>(null);

export function useOrganizationBrand(): OrganizationBrandContextValue {
  const local = useContext(OrganizationBrandContext);
  const adapter = useOptionalStudioHostAdapter();
  if (local) return local;
  if (adapter?.brand?.tokens) return { tokens: adapter.brand.tokens };
  return { tokens: resolveOrgBrandTokens('labdiv') };
}

export interface OrganizationBrandProviderProps {
  orgSlug?: string | null;
  brandConfig?: Record<string, unknown> | null;
  children: React.ReactNode;
  className?: string;
  neutral?: boolean;
}

export function OrganizationBrandProvider({
  orgSlug,
  brandConfig,
  children,
  className = '',
  neutral = false,
}: OrganizationBrandProviderProps) {
  const adapter = useStudioHostAdapter();
  const { setActiveOrgPalette, overrideOrgTheme, resolvedMode, isStudioActive, paletteDef } = adapter.theme;
  const isLight = resolvedMode === 'light';
  const userPrimary = paletteDef?.preview?.primary;
  const userSecondary = paletteDef?.preview?.secondary;

  const baseTokens = useMemo(() => {
    if (neutral) {
      const accents = [userPrimary, userSecondary].filter((c): c is string => Boolean(c));
      return resolvePersonalStudioTokens(accents.length > 0 ? accents : undefined, resolvedMode);
    }
    if (orgSlug === 'personal') {
      return resolvePersonalStudioTokens(undefined, resolvedMode);
    }
    return resolveOrgBrandTokens(orgSlug, brandConfig);
  }, [neutral, userPrimary, userSecondary, orgSlug, brandConfig, resolvedMode]);

  const tokens = useMemo<OrgBrandTokens>(() => {
    if (neutral || !isLight) return baseTokens;
    const lightMap: Record<string, { bgApp: string; bgSurface: string; primaryColor?: string }> = {
      'show-da-fisica': { bgApp: '#F8FAFC', bgSurface: '#FFFFFF', primaryColor: '#DC2626' },
      hs: { bgApp: '#F2FBF6', bgSurface: '#FFFFFF', primaryColor: '#059669' },
      labdiv: { bgApp: '#F8FAFC', bgSurface: '#FFFFFF', primaryColor: '#C81E1E' },
    };
    const override = lightMap[baseTokens.themeId] || lightMap.labdiv;
    return {
      ...baseTokens,
      bgApp: override.bgApp,
      bgSurface: override.bgSurface,
      textPrimary: '#0F172A',
      textMuted: '#475569',
      primaryColor: override.primaryColor || baseTokens.primaryColor,
    };
  }, [baseTokens, isLight, neutral]);

  useLayoutEffect(() => {
    setActiveOrgPalette?.(neutral || tokens.themeId === 'personal' ? null : tokens.themeId);
    return () => {
      setActiveOrgPalette?.(null);
    };
  }, [neutral, tokens.themeId, setActiveOrgPalette]);

  const studioFlexStyle = isStudioActive
    ? ({ flex: '1 1 0%', minHeight: 0, display: 'flex', flexDirection: 'column' } as React.CSSProperties)
    : undefined;

  return (
    <OrganizationBrandContext.Provider value={{ tokens }}>
      <div
        data-org-brand={overrideOrgTheme || neutral ? undefined : tokens.themeId}
        data-theme-mode={resolvedMode}
        style={studioFlexStyle}
        className={`relative overflow-x-hidden transition-colors duration-300 ${
          isStudioActive ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'min-h-full'
        } ${className}`}
      >
        <div
          style={studioFlexStyle}
          className={isStudioActive ? 'relative z-10 flex-1 min-h-0 flex flex-col overflow-hidden' : 'relative z-10'}
        >
          {children}
        </div>
      </div>
    </OrganizationBrandContext.Provider>
  );
}
