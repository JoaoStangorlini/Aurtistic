// Este programa é um software livre (Licença AGPLv3)
import type { ThemePaletteId } from '@/lib/theme-config';

export type ThemeAppearanceMode = 'light' | 'system' | 'dark';
export type ThemeDensityMode = 'compact' | 'comfortable' | 'spacious';

export interface ThemeModuleVisibility {
  tasks: boolean;
  selfCare: boolean;
  finances: boolean;
  notebooks: boolean;
  studio: boolean;
}

export const VALID_THEME_PALETTES: readonly ThemePaletteId[] = [
  'purple-gold',
  'blue-red',
  'pink-green',
  'cyan-amber',
  'emerald-violet',
  'labdiv',
  'show-da-fisica',
  'hs',
] as const;

export const THEME_DENSITY_OPTIONS: ReadonlyArray<{
  id: ThemeDensityMode;
  label: string;
  icon: string;
}> = [
  { id: 'compact', label: 'Compacto', icon: 'density_small' },
  { id: 'comfortable', label: 'Confortável', icon: 'density_medium' },
  { id: 'spacious', label: 'Espaçoso', icon: 'density_large' },
];

export interface PlatformThemePreferences {
  version: 1;
  appearance: ThemeAppearanceMode;
  palette: ThemePaletteId;
  density: ThemeDensityMode;
  overrideOrgTheme: boolean;
  reducedMotion: boolean;
  modules: ThemeModuleVisibility;
  updatedAt?: string;
}

export const DEFAULT_PLATFORM_THEME_PREFERENCES: PlatformThemePreferences = {
  version: 1,
  appearance: 'system',
  palette: 'purple-gold',
  density: 'comfortable',
  overrideOrgTheme: false,
  reducedMotion: false,
  modules: {
    tasks: true,
    selfCare: true,
    finances: true,
    notebooks: true,
    studio: true,
  },
};

export type RawPlatformThemeInput = Partial<PlatformThemePreferences> & {
  mode?: string;
  updated_at?: string;
};

export function normalizePlatformThemePreferences(
  raw: RawPlatformThemeInput | null | undefined
): PlatformThemePreferences {
  if (!raw || typeof raw !== 'object') return DEFAULT_PLATFORM_THEME_PREFERENCES;
  const rawAppearance = raw.appearance ?? raw.mode;
  const appearance: ThemeAppearanceMode =
    rawAppearance === 'light' || rawAppearance === 'dark' || rawAppearance === 'system'
      ? rawAppearance
      : DEFAULT_PLATFORM_THEME_PREFERENCES.appearance;
  const palette: ThemePaletteId =
    typeof raw.palette === 'string' && (VALID_THEME_PALETTES as readonly string[]).includes(raw.palette)
      ? (raw.palette as ThemePaletteId)
      : DEFAULT_PLATFORM_THEME_PREFERENCES.palette;
  const density: ThemeDensityMode =
    raw.density === 'compact' || raw.density === 'comfortable' || raw.density === 'spacious'
      ? raw.density
      : DEFAULT_PLATFORM_THEME_PREFERENCES.density;
  const rawModules = raw.modules && typeof raw.modules === 'object' ? raw.modules : undefined;
  const updatedAt =
    typeof raw.updatedAt === 'string'
      ? raw.updatedAt
      : typeof raw.updated_at === 'string'
        ? raw.updated_at
        : undefined;

  const modules: ThemeModuleVisibility = {
    tasks: typeof rawModules?.tasks === 'boolean' ? rawModules.tasks : DEFAULT_PLATFORM_THEME_PREFERENCES.modules.tasks,
    selfCare: typeof rawModules?.selfCare === 'boolean' ? rawModules.selfCare : DEFAULT_PLATFORM_THEME_PREFERENCES.modules.selfCare,
    finances: typeof rawModules?.finances === 'boolean' ? rawModules.finances : DEFAULT_PLATFORM_THEME_PREFERENCES.modules.finances,
    notebooks: typeof rawModules?.notebooks === 'boolean' ? rawModules.notebooks : DEFAULT_PLATFORM_THEME_PREFERENCES.modules.notebooks,
    studio: typeof rawModules?.studio === 'boolean' ? rawModules.studio : DEFAULT_PLATFORM_THEME_PREFERENCES.modules.studio,
  };
  if (!modules.tasks && !modules.selfCare && !modules.finances && !modules.notebooks) {
    modules.tasks = true;
  }

  return {
    version: 1,
    appearance,
    palette,
    density,
    overrideOrgTheme: Boolean(raw.overrideOrgTheme),
    reducedMotion: Boolean(raw.reducedMotion),
    modules,
    ...(updatedAt ? { updatedAt } : {}),
  };
}
