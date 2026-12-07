// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const root = process.cwd();

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(root, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(
    (id) => {
      if (mocks[id]) return mocks[id];
      throw new Error(`Unexpected require: ${id}`);
    },
    mod,
    mod.exports
  );
  return mod.exports;
}

const themeConfig = loadTsModule('src/lib/theme-config.ts');
const themePrefs = loadTsModule('src/types/theme-preferences.ts', {
  '@/lib/theme-config': themeConfig,
});

// 1. normalizePlatformThemePreferences: defaults, legacy mode, invalid values, modules merge
{
  const def = themePrefs.normalizePlatformThemePreferences(null);
  assert.equal(def.version, 1);
  assert.equal(def.appearance, 'system');
  assert.equal(def.palette, 'purple-gold');
  assert.equal(def.density, 'comfortable');
  assert.equal(def.reducedMotion, false);
  assert.equal(def.modules.finances, true);

  const legacy = themePrefs.normalizePlatformThemePreferences({
    mode: 'light',
    palette: 'labdiv',
    density: 'compact',
    reducedMotion: true,
    modules: { finances: false },
    updated_at: '2026-12-06T12:00:00Z',
  });
  assert.equal(legacy.appearance, 'light');
  assert.equal(legacy.palette, 'labdiv');
  assert.equal(legacy.density, 'compact');
  assert.equal(legacy.reducedMotion, true);
  assert.equal(legacy.modules.finances, false);
  assert.equal(legacy.modules.tasks, true);
  assert.equal(legacy.updatedAt, '2026-12-06T12:00:00Z');

  const invalid = themePrefs.normalizePlatformThemePreferences({
    appearance: 'neon',
    palette: 'invalid-pal',
    density: 'huge',
  });
  assert.equal(invalid.appearance, 'system');
  assert.equal(invalid.palette, 'purple-gold');
  assert.equal(invalid.density, 'comfortable');
}

// 2. getPaletteIconHref: org palettes & standard palettes
{
  assert.equal(themeConfig.getPaletteIconHref('labdiv'), '/icons/icon-cyan-amber.png');
  assert.equal(themeConfig.getPaletteIconHref('show-da-fisica'), '/icons/icon-blue-red.png');
  assert.equal(themeConfig.getPaletteIconHref('hs'), '/icons/icon-emerald-violet.png');
  assert.equal(themeConfig.getPaletteIconHref('purple-gold'), '/icons/icon-purple-gold.png');
}

// 3. buildThemeInitScript: synchronous pre-paint DOM attributes from localStorage & cookies
{
  const script = themeConfig.buildThemeInitScript();
  const attrs = {};
  const docEl = {
    style: {},
    setAttribute(k, v) {
      attrs[k] = v;
    },
  };
  const ctx = {
    localStorage: {
      getItem: () =>
        JSON.stringify({
          version: 1,
          appearance: 'light',
          palette: 'cyan-amber',
          density: 'spacious',
          overrideOrgTheme: true,
          reducedMotion: true,
        }),
    },
    document: {
      cookie: '',
      documentElement: docEl,
    },
    window: {
      matchMedia: () => ({ matches: true }),
    },
  };
  vm.runInNewContext(script, ctx);
  assert.equal(attrs['data-theme-mode'], 'light');
  assert.equal(attrs['data-theme-palette'], 'cyan-amber');
  assert.equal(attrs['data-override-org'], '1');
  assert.equal(attrs['data-theme-density'], 'spacious');
  assert.equal(attrs['data-reduced-motion'], 'true');
  assert.equal(docEl.style.colorScheme, 'light');

  // Cookie fallback when localStorage is empty
  const attrsCookie = {};
  const ctxCookie = {
    localStorage: { getItem: () => null },
    document: {
      cookie:
        'aurtistic_mode=dark; aurtistic_palette=emerald-violet; aurtistic_density=compact; aurtistic_reduced_motion=1; aurtistic_override_org=0',
      documentElement: {
        style: {},
        setAttribute(k, v) {
          attrsCookie[k] = v;
        },
      },
    },
    window: { matchMedia: () => ({ matches: false }) },
  };
  vm.runInNewContext(script, ctxCookie);
  assert.equal(attrsCookie['data-theme-mode'], 'dark');
  assert.equal(attrsCookie['data-theme-palette'], 'emerald-violet');
  assert.equal(attrsCookie['data-theme-density'], 'compact');
  assert.equal(attrsCookie['data-reduced-motion'], 'true');
  assert.equal(attrsCookie['data-override-org'], '0');
}

// 4. Wave 4 UserVaultWorkspace checks
{
  const vaultSrc = fs.readFileSync(
    path.join(root, 'src/components/servidor/UserVaultWorkspace.tsx'),
    'utf8'
  );
  assert.ok(
    vaultSrc.includes("const finalNewPath = mutation.item?.relativePath || check.newPath;") &&
      vaultSrc.includes("newPath: finalNewPath,"),
    'cascadeFolderUpdateAction must receive finalNewPath from server mutation'
  );
  assert.ok(
    vaultSrc.includes("border-dashed border-[var(--accent-primary)]"),
    'Cut folder highlight must use var(--accent-primary)'
  );
  assert.ok(
    !vaultSrc.includes("border-dashed border-amber-500"),
    'Cut folder highlight must not hardcode border-amber-500'
  );
}

console.log('✅ wave5_theme_preferences.test.mjs: all assertions passed');
