// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  type ReactNode,
} from 'react';
import {
  type ThemeMode,
  type ResolvedThemeMode,
  type ThemePaletteId,
  THEME_STORAGE_KEY,
  THEME_PALETTES,
  getPaletteIconHref,
} from '@/lib/theme-config';
import {
  type PlatformThemePreferences,
  type ThemeAppearanceMode,
  type ThemeDensityMode,
  type ThemeModuleVisibility,
  type RawPlatformThemeInput,
  DEFAULT_PLATFORM_THEME_PREFERENCES,
  normalizePlatformThemePreferences,
} from '@/types/theme-preferences';
import { updateThemePreferencesAction } from '@/app/(dashboard)/actions';
import NextTopLoader from 'nextjs-toploader';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

interface ThemeContextType {
  mode: ThemeMode;
  appearance: ThemeAppearanceMode;
  palette: ThemePaletteId;
  density: ThemeDensityMode;
  reducedMotion: boolean;
  modules: ThemeModuleVisibility;
  preferences: PlatformThemePreferences;
  effectivePalette: ThemePaletteId;
  activeOrgPalette: ThemePaletteId | null;
  setActiveOrgPalette: (palette: ThemePaletteId | null) => void;
  overrideOrgTheme: boolean;
  setOverrideOrgTheme: (override: boolean) => void;
  isStudioActive: boolean;
  setIsStudioActive: (active: boolean) => void;
  resolvedMode: ResolvedThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  setThemePalette: (palette: ThemePaletteId) => void;
  setThemeDensity: (density: ThemeDensityMode) => void;
  setReducedMotion: (reduced: boolean) => void;
  setModuleVisibility: (module: keyof ThemeModuleVisibility, visible: boolean) => void;
  setThemeModules: (modules: Partial<ThemeModuleVisibility>) => void;
  paletteDef: (typeof THEME_PALETTES)[ThemePaletteId];
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

function getCookieValue(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function getInitialPreferences(): PlatformThemePreferences {
  if (typeof window === 'undefined') {
    return DEFAULT_PLATFORM_THEME_PREFERENCES;
  }
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw) {
      return normalizePlatformThemePreferences(JSON.parse(raw) as RawPlatformThemeInput);
    }
  } catch {}

  const ckMode = getCookieValue('aurtistic_mode');
  const ckPalette = getCookieValue('aurtistic_palette');
  const ckOverride = getCookieValue('aurtistic_override_org');
  const ckDensity = getCookieValue('aurtistic_density');
  const ckReducedMotion = getCookieValue('aurtistic_reduced_motion');
  const doc = document.documentElement;
  const attrPalette = doc.getAttribute('data-theme-palette');
  const attrDensity = doc.getAttribute('data-theme-density');

  return normalizePlatformThemePreferences({
    appearance: (ckMode as ThemeAppearanceMode) || undefined,
    palette: (ckPalette || attrPalette) as ThemePaletteId | undefined,
    overrideOrgTheme: ckOverride === '1',
    density: (ckDensity || attrDensity) as ThemeDensityMode | undefined,
    reducedMotion: ckReducedMotion === '1',
  });
}

function writeThemeCookies(prefs: PlatformThemePreferences) {
  try {
    document.cookie = `aurtistic_palette=${encodeURIComponent(prefs.palette)}; path=/; max-age=31536000; SameSite=Lax`;
    document.cookie = `aurtistic_mode=${encodeURIComponent(prefs.appearance)}; path=/; max-age=31536000; SameSite=Lax`;
    document.cookie = `aurtistic_override_org=${prefs.overrideOrgTheme ? '1' : '0'}; path=/; max-age=31536000; SameSite=Lax`;
    document.cookie = `aurtistic_density=${encodeURIComponent(prefs.density)}; path=/; max-age=31536000; SameSite=Lax`;
    document.cookie = `aurtistic_reduced_motion=${prefs.reducedMotion ? '1' : '0'}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {}
}

function resolveSystemLuminance(): ResolvedThemeMode {
  if (typeof window === 'undefined') return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({
  children,
  initialTheme,
}: {
  children: ReactNode;
  initialTheme?: RawPlatformThemeInput;
}) {
  const [preferences, setPreferences] = useState<PlatformThemePreferences>(() => {
    const fromStorage = getInitialPreferences();
    const normalizedInit = initialTheme ? normalizePlatformThemePreferences(initialTheme) : undefined;
    const storageTs = fromStorage.updatedAt ? Date.parse(fromStorage.updatedAt) : 0;
    const initTs = normalizedInit?.updatedAt ? Date.parse(normalizedInit.updatedAt) : 0;
    const preferInitial = Boolean(normalizedInit && initTs > storageTs);
    if (preferInitial && normalizedInit) {
      return normalizedInit;
    }
    return normalizedInit
      ? normalizePlatformThemePreferences({
          ...normalizedInit,
          ...fromStorage,
          modules: {
            ...normalizedInit.modules,
            ...fromStorage.modules,
          },
        })
      : fromStorage;
  });

  const [activeOrgPalette, setActiveOrgPalette] = useState<ThemePaletteId | null>(null);
  const [isStudioActive, setIsStudioActive] = useState(false);

  const [systemLuminance, setSystemLuminance] = useState<ResolvedThemeMode>(() =>
    resolveSystemLuminance()
  );

  // Escuta alterações de prefers-color-scheme no SO/Dispositivo e sync multi-aba
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => {
      setSystemLuminance(e.matches ? 'dark' : 'light');
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY || !e.newValue) return;
      try {
        setPreferences(normalizePlatformThemePreferences(JSON.parse(e.newValue) as RawPlatformThemeInput));
      } catch {}
    };
    mql.addEventListener('change', onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      mql.removeEventListener('change', onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const resolvedMode: ResolvedThemeMode =
    preferences.appearance === 'system' ? systemLuminance : preferences.appearance;

  const rawEffectivePalette =
    activeOrgPalette && !preferences.overrideOrgTheme
      ? activeOrgPalette
      : preferences.palette;
  const effectivePalette: ThemePaletteId =
    rawEffectivePalette && THEME_PALETTES[rawEffectivePalette]
      ? rawEffectivePalette
      : 'purple-gold';

  const paletteDef = THEME_PALETTES[effectivePalette] || THEME_PALETTES['purple-gold'];

  // Aplica atributos no DOM e meta tag theme-color
  useEffect(() => {
    const doc = document.documentElement;
    doc.setAttribute('data-theme-mode', resolvedMode);
    doc.setAttribute('data-theme-palette', effectivePalette);
    doc.setAttribute('data-override-org', preferences.overrideOrgTheme ? '1' : '0');
    doc.setAttribute('data-theme-density', preferences.density);
    doc.setAttribute('data-reduced-motion', preferences.reducedMotion ? 'true' : 'false');
    doc.style.colorScheme = resolvedMode;

    // Atualiza a meta tag de cor da barra do navegador / PWA a partir do token CSS ativo
    let metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (!metaThemeColor) {
      metaThemeColor = document.createElement('meta');
      metaThemeColor.setAttribute('name', 'theme-color');
      document.head.appendChild(metaThemeColor);
    }
    const computedBg = getComputedStyle(doc).getPropertyValue('--bg-app').trim();
    const themeBg = computedBg || (resolvedMode === 'light' ? '#F4F5F8' : '#121212');
    metaThemeColor.setAttribute('content', themeBg);

    // Atualiza dinamicamente o Favicon, Apple Touch Icon e Manifest da aba com base na paleta efetiva
    const iconHref = getPaletteIconHref(effectivePalette);
    const iconRels = ['icon', 'shortcut icon', 'apple-touch-icon'];
    iconRels.forEach((rel) => {
      let linkEl = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
      if (linkEl) {
        linkEl.href = iconHref;
      } else {
        linkEl = document.createElement('link');
        linkEl.rel = rel;
        linkEl.href = iconHref;
        document.head.appendChild(linkEl);
      }
    });

    // Atualiza dinamicamente o Web App Manifest
    const manifestHref = `/api/manifest?palette=${effectivePalette}&mode=${resolvedMode}`;
    let manifestEl = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (manifestEl) {
      manifestEl.href = manifestHref;
    } else {
      manifestEl = document.createElement('link');
      manifestEl.rel = 'manifest';
      manifestEl.href = manifestHref;
      document.head.appendChild(manifestEl);
    }

    // Sincroniza cookies leves para renderização SSR Zero-FOUC
    writeThemeCookies(preferences);
  }, [resolvedMode, effectivePalette, preferences]);

  // Persistência em storage e sincronização assíncrona com Supabase
  const persistPreferences = useCallback((next: PlatformThemePreferences) => {
    const withTs: PlatformThemePreferences = { ...next, updatedAt: new Date().toISOString() };
    try {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(withTs));
      writeThemeCookies(withTs);
    } catch {}

    if (Capacitor.isNativePlatform()) {
      Preferences.set({
        key: THEME_STORAGE_KEY,
        value: JSON.stringify(withTs),
      }).catch(() => {});
    }

    // Persiste no Supabase user_profiles.features_config.theme silenciosamente
    void updateThemePreferencesAction(withTs);
  }, []);

  const updatePreferences = useCallback(
    (updater: (prev: PlatformThemePreferences) => PlatformThemePreferences) => {
      setPreferences((prev) => {
        const next = updater(prev);
        persistPreferences(next);
        return next;
      });
    },
    [persistPreferences]
  );

  const setThemeMode = useCallback(
    (mode: ThemeMode) => {
      updatePreferences((prev) => ({ ...prev, appearance: mode }));
    },
    [updatePreferences]
  );

  const setThemePalette = useCallback(
    (palette: ThemePaletteId) => {
      const safePalette: ThemePaletteId = THEME_PALETTES[palette] ? palette : 'purple-gold';
      updatePreferences((prev) => ({
        ...prev,
        palette: safePalette,
        // Se estiver dentro de uma organização/dimensão e escolher uma paleta principal,
        // ativa o "Forçar tema" para não travar a interface no tema da organização.
        ...(activeOrgPalette && !['labdiv', 'show-da-fisica', 'hs'].includes(safePalette)
          ? { overrideOrgTheme: true }
          : {}),
      }));
    },
    [updatePreferences, activeOrgPalette]
  );

  const setOverrideOrgTheme = useCallback(
    (overrideOrgTheme: boolean) => {
      updatePreferences((prev) => ({ ...prev, overrideOrgTheme }));
    },
    [updatePreferences]
  );

  const setThemeDensity = useCallback(
    (density: ThemeDensityMode) => {
      updatePreferences((prev) => ({ ...prev, density }));
    },
    [updatePreferences]
  );

  const setReducedMotion = useCallback(
    (reducedMotion: boolean) => {
      updatePreferences((prev) => ({ ...prev, reducedMotion }));
    },
    [updatePreferences]
  );

  const setModuleVisibility = useCallback(
    (module: keyof ThemeModuleVisibility, visible: boolean) => {
      updatePreferences((prev) => {
        const nextModules: ThemeModuleVisibility = {
          ...prev.modules,
          [module]: visible,
        };
        if (
          !nextModules.tasks &&
          !nextModules.selfCare &&
          !nextModules.finances &&
          !nextModules.notebooks
        ) {
          return prev;
        }
        return {
          ...prev,
          modules: nextModules,
        };
      });
    },
    [updatePreferences]
  );

  const setThemeModules = useCallback(
    (modules: Partial<ThemeModuleVisibility>) => {
      updatePreferences((prev) => {
        const nextModules: ThemeModuleVisibility = {
          ...prev.modules,
          ...modules,
        };
        if (
          !nextModules.tasks &&
          !nextModules.selfCare &&
          !nextModules.finances &&
          !nextModules.notebooks
        ) {
          nextModules.tasks = true;
        }
        return {
          ...prev,
          modules: nextModules,
        };
      });
    },
    [updatePreferences]
  );

  const contextValue = useMemo(
    () => ({
      mode: preferences.appearance,
      appearance: preferences.appearance,
      palette: preferences.palette,
      density: preferences.density,
      reducedMotion: preferences.reducedMotion,
      modules: preferences.modules,
      preferences,
      effectivePalette,
      activeOrgPalette,
      setActiveOrgPalette,
      overrideOrgTheme: preferences.overrideOrgTheme,
      setOverrideOrgTheme,
      isStudioActive,
      setIsStudioActive,
      resolvedMode,
      setThemeMode,
      setThemePalette,
      setThemeDensity,
      setReducedMotion,
      setModuleVisibility,
      setThemeModules,
      paletteDef,
    }),
    [
      preferences,
      effectivePalette,
      activeOrgPalette,
      isStudioActive,
      resolvedMode,
      setThemeMode,
      setThemePalette,
      setOverrideOrgTheme,
      setThemeDensity,
      setReducedMotion,
      setModuleVisibility,
      setThemeModules,
      paletteDef,
    ]
  );

  return <ThemeContext.Provider value={contextValue}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      mode: DEFAULT_PLATFORM_THEME_PREFERENCES.appearance as ThemeMode,
      appearance: DEFAULT_PLATFORM_THEME_PREFERENCES.appearance,
      palette: DEFAULT_PLATFORM_THEME_PREFERENCES.palette,
      density: DEFAULT_PLATFORM_THEME_PREFERENCES.density,
      reducedMotion: DEFAULT_PLATFORM_THEME_PREFERENCES.reducedMotion,
      modules: DEFAULT_PLATFORM_THEME_PREFERENCES.modules,
      preferences: DEFAULT_PLATFORM_THEME_PREFERENCES,
      effectivePalette: DEFAULT_PLATFORM_THEME_PREFERENCES.palette,
      activeOrgPalette: null as ThemePaletteId | null,
      setActiveOrgPalette: () => {},
      overrideOrgTheme: DEFAULT_PLATFORM_THEME_PREFERENCES.overrideOrgTheme,
      setOverrideOrgTheme: () => {},
      isStudioActive: false,
      setIsStudioActive: () => {},
      resolvedMode: 'dark' as ResolvedThemeMode,
      setThemeMode: () => {},
      setThemePalette: () => {},
      setThemeDensity: () => {},
      setReducedMotion: () => {},
      setModuleVisibility: () => {},
      setThemeModules: () => {},
      paletteDef: THEME_PALETTES[DEFAULT_PLATFORM_THEME_PREFERENCES.palette],
    };
  }
  return ctx;
}

/**
 * TopLoader temático sincronizado com a cor de destaque secundária da paleta atual
 */
export function ThemedTopLoader() {
  const { paletteDef, resolvedMode } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) return null;

  const accentColor =
    resolvedMode === 'light' ? paletteDef.secondary.light : paletteDef.secondary.dark;

  return (
    <NextTopLoader
      color={accentColor}
      height={3}
      showSpinner={false}
      shadow={`0 0 10px ${accentColor},0 0 5px ${accentColor}`}
    />
  );
}

