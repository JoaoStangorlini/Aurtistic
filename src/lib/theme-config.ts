// Este programa é um software livre (Licença AGPLv3)

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedThemeMode = 'light' | 'dark';
export type ThemePaletteId =
  | 'purple-gold'
  | 'blue-red'
  | 'pink-green'
  | 'cyan-amber'
  | 'emerald-violet'
  | 'labdiv'
  | 'show-da-fisica'
  | 'hs';

export interface ThemePreferences {
  mode: ThemeMode;
  palette: ThemePaletteId;
  overrideOrgTheme?: boolean;
  updatedAt?: string;
}

export interface PaletteDefinition {
  id: ThemePaletteId;
  name: string;
  primary: {
    dark: string;
    light: string;
    onDark: string;
    onLight: string;
  };
  secondary: {
    dark: string;
    light: string;
    textLight: string;
    onDark: string;
    onLight: string;
  };
  preview: {
    primary: string;
    secondary: string;
  };
}

export const THEME_STORAGE_KEY = 'aurtistic_theme_v1';

export const DEFAULT_THEME_PREFERENCES: ThemePreferences = {
  mode: 'system',
  palette: 'purple-gold',
  overrideOrgTheme: false,
};

export const THEME_PALETTES: Record<ThemePaletteId, PaletteDefinition> = {
  'purple-gold': {
    id: 'purple-gold',
    name: 'Roxo & Dourado',
    primary: {
      dark: '#9D4EDD',
      light: '#7B2CBF',
      onDark: '#FFFFFF',
      onLight: '#FFFFFF',
    },
    secondary: {
      dark: '#FFCC00',
      light: '#F5B800',
      textLight: '#9A6B00',
      onDark: '#121212',
      onLight: '#121212',
    },
    preview: {
      primary: '#9D4EDD',
      secondary: '#FFCC00',
    },
  },
  'blue-red': {
    id: 'blue-red',
    name: 'Azul & Vermelho',
    primary: {
      dark: '#2563EB',
      light: '#1D4ED8',
      onDark: '#FFFFFF',
      onLight: '#FFFFFF',
    },
    secondary: {
      dark: '#E11D48',
      light: '#BE123C',
      textLight: '#BE123C',
      onDark: '#FFFFFF',
      onLight: '#FFFFFF',
    },
    preview: {
      primary: '#2563EB',
      secondary: '#E11D48',
    },
  },
  'pink-green': {
    id: 'pink-green',
    name: 'Rosa & Verde',
    primary: {
      dark: '#DB2777',
      light: '#BE185D',
      onDark: '#FFFFFF',
      onLight: '#FFFFFF',
    },
    secondary: {
      dark: '#10B981',
      light: '#10B981',
      textLight: '#047857',
      onDark: '#06281E',
      onLight: '#06281E',
    },
    preview: {
      primary: '#DB2777',
      secondary: '#10B981',
    },
  },
  'cyan-amber': {
    id: 'cyan-amber',
    name: 'Ciano & Âmbar',
    primary: {
      dark: '#06B6D4',
      light: '#0E7490',
      onDark: '#06262D',
      onLight: '#FFFFFF',
    },
    secondary: {
      dark: '#F59E0B',
      light: '#D97706',
      textLight: '#B45309',
      onDark: '#121212',
      onLight: '#121212',
    },
    preview: {
      primary: '#06B6D4',
      secondary: '#F59E0B',
    },
  },
  'emerald-violet': {
    id: 'emerald-violet',
    name: 'Esmeralda & Violeta',
    primary: {
      dark: '#10B981',
      light: '#047857',
      onDark: '#06281E',
      onLight: '#FFFFFF',
    },
    secondary: {
      dark: '#7C3AED',
      light: '#6D28D9',
      textLight: '#6D28D9',
      onDark: '#FFFFFF',
      onLight: '#FFFFFF',
    },
    preview: {
      primary: '#10B981',
      secondary: '#7C3AED',
    },
  },
  labdiv: {
    id: 'labdiv',
    name: 'LabDiv (IFUSP)',
    primary: {
      dark: '#F14343',
      light: '#C81E1E',
      onDark: '#140505',
      onLight: '#FFFFFF',
    },
    secondary: {
      dark: '#FFCC00',
      light: '#F5B800',
      textLight: '#9A6B00',
      onDark: '#121212',
      onLight: '#121212',
    },
    preview: {
      primary: '#F14343',
      secondary: '#1F9FCF',
    },
  },
  'show-da-fisica': {
    id: 'show-da-fisica',
    name: 'Show de Física',
    primary: {
      dark: '#E11D48',
      light: '#DC2626',
      onDark: '#FFFFFF',
      onLight: '#FFFFFF',
    },
    secondary: {
      dark: '#00E676',
      light: '#059669',
      textLight: '#047857',
      onDark: '#040714',
      onLight: '#FFFFFF',
    },
    preview: {
      primary: '#E11D48',
      secondary: '#00E676',
    },
  },
  hs: {
    id: 'hs',
    name: 'HUB Studio (HS)',
    primary: {
      dark: '#00FF66',
      light: '#059669',
      onDark: '#041A0E',
      onLight: '#FFFFFF',
    },
    secondary: {
      dark: '#10B981',
      light: '#10B981',
      textLight: '#047857',
      onDark: '#041A0E',
      onLight: '#FFFFFF',
    },
    preview: {
      primary: '#00FF66',
      secondary: '#059669',
    },
  },
};

export const ORG_PALETTE_IDS: ThemePaletteId[] = ['labdiv', 'show-da-fisica', 'hs'];

export const PALETTE_LIST = Object.values(THEME_PALETTES).filter(
  (p) => !ORG_PALETTE_IDS.includes(p.id)
);

export const ORG_PALETTE_LIST = ORG_PALETTE_IDS.map((id) => THEME_PALETTES[id]);

const ORG_FAVICON_MAP: Record<string, string> = {
  labdiv: '/icons/icon-cyan-amber.png',
  'show-da-fisica': '/icons/icon-blue-red.png',
  hs: '/icons/icon-emerald-violet.png',
  hackerspace: '/icons/icon-emerald-violet.png',
};

export function getPaletteIconHref(palette: ThemePaletteId | string): string {
  return ORG_FAVICON_MAP[palette] || `/icons/icon-${palette || 'purple-gold'}.png`;
}

/**
 * Script inline síncrono para execução no <head> antes do primeiro paint.
 * Lê a preferência salva em localStorage (PlatformThemePreferences ou legado) ou cookies,
 * aplicando data-theme-mode, data-theme-palette, data-override-org, data-theme-density e data-reduced-motion.
 * Previne Hydration Mismatch e elimina 100% do FOUC (Flash of Unstyled Content).
 */
export function buildThemeInitScript(): string {
  return `(function(){try{var k='${THEME_STORAGE_KEY}';var raw=localStorage.getItem(k);var p=null;if(raw){try{p=JSON.parse(raw)}catch(e){}}var gc=function(n){var m=document.cookie.match(new RegExp('(?:^|; )'+n+'=([^;]*)'));return m?decodeURIComponent(m[1]):''};var m=(p&&(p.appearance||p.mode))||(gc('aurtistic_mode'))||'system';var pal=(p&&p.palette)||(gc('aurtistic_palette'))||'purple-gold';var cov=gc('aurtistic_override_org');var ov=(p&&typeof p.overrideOrgTheme==='boolean')?p.overrideOrgTheme:(cov==='1');var den=(p&&p.density)||(gc('aurtistic_density'))||'comfortable';var crm=gc('aurtistic_reduced_motion');var rm=(p&&typeof p.reducedMotion==='boolean')?p.reducedMotion:(crm==='1');var valid=['purple-gold','blue-red','pink-green','cyan-amber','emerald-violet','labdiv','show-da-fisica','hs'];if(valid.indexOf(pal)===-1)pal='purple-gold';if(den!=='compact'&&den!=='comfortable'&&den!=='spacious')den='comfortable';var res=m;if(m==='system'){var mql=window.matchMedia('(prefers-color-scheme: dark)');res=mql.matches?'dark':'light'}else if(m!=='dark'&&m!=='light'){res='dark'}var d=document.documentElement;d.setAttribute('data-theme-mode',res);d.setAttribute('data-theme-palette',pal);d.setAttribute('data-override-org',ov?'1':'0');d.setAttribute('data-theme-density',den);d.setAttribute('data-reduced-motion',rm?'true':'false');d.style.colorScheme=res}catch(e){}})();`;
}
