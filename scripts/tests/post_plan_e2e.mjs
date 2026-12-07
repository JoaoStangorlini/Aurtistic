// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

const PORT = Number(process.env.E2E_PORT || 3098);
const BASE_URL = process.env.E2E_BASE_URL || `http://127.0.0.1:${PORT}`;
const CHROMIUM_PATH = process.env.CHROMIUM_PATH || undefined;

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 1024, height: 768 },
  { name: 'mobile', width: 390, height: 844 },
];
const THEMES = ['light', 'dark'];

async function waitForServer(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/login`, { redirect: 'manual' });
      if (res.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timeout aguardando servidor em ${url}`);
}

async function mintTestSessionCookies() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !serviceKey || !anonKey) {
    throw new Error('Variáveis Supabase ausentes em .env.local para E2E.');
  }
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: usersData, error: listErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 5 });
  if (listErr || !usersData?.users?.length) {
    throw new Error(`Falha ao listar usuário E2E: ${listErr?.message}`);
  }
  const testUser = usersData.users.find((u) => u.email) || usersData.users[0];
  const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email: testUser.email,
  });
  if (linkErr || !linkData?.properties?.hashed_token) {
    throw new Error(`Falha ao gerar magiclink E2E: ${linkErr?.message}`);
  }
  const client = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: otpData, error: otpErr } = await client.auth.verifyOtp({
    token_hash: linkData.properties.hashed_token,
    type: 'magiclink',
  });
  if (otpErr || !otpData?.session) {
    throw new Error(`Falha ao verificar OTP E2E: ${otpErr?.message}`);
  }
  const ref = new URL(supabaseUrl).hostname.split('.')[0];
  const cookieName = `sb-${ref}-auth-token`;
  const encoded = `base64-${Buffer.from(JSON.stringify(otpData.session), 'utf8').toString('base64url')}`;
  const CHUNK_SIZE = 3180;
  const cookies = [];
  if (encoded.length <= CHUNK_SIZE) {
    cookies.push({ name: cookieName, value: encoded, domain: '127.0.0.1', path: '/' });
  } else {
    for (let i = 0, idx = 0; i < encoded.length; i += CHUNK_SIZE, idx++) {
      cookies.push({
        name: `${cookieName}.${idx}`,
        value: encoded.slice(i, i + CHUNK_SIZE),
        domain: '127.0.0.1',
        path: '/',
      });
    }
  }
  return { cookies, userId: testUser.id };
}

async function run() {
  if (CHROMIUM_PATH && !fs.existsSync(CHROMIUM_PATH)) {
    throw new Error(`Chromium não encontrado em ${CHROMIUM_PATH}`);
  }

  let serverProc = null;
  if (!process.env.E2E_BASE_URL) {
    const hasBuild = fs.existsSync(path.join(process.cwd(), '.next', 'BUILD_ID'));
    const cmd = hasBuild ? ['next', 'start', '-p', String(PORT)] : ['next', 'dev', '-p', String(PORT)];
    serverProc = spawn('npx', cmd, { stdio: 'ignore', env: process.env });
    await waitForServer(BASE_URL);
  }

  const browser = await chromium.launch({
    headless: true,
    ...(CHROMIUM_PATH ? { executablePath: CHROMIUM_PATH } : {}),
  });

  try {
    const { cookies } = await mintTestSessionCookies();

    for (const theme of THEMES) {
      for (const vp of VIEWPORTS) {
        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
        });
        await context.addCookies([
          ...cookies,
          { name: 'aurtistic_mode', value: theme, domain: '127.0.0.1', path: '/' },
          { name: 'aurtistic_palette', value: 'labdiv', domain: '127.0.0.1', path: '/' },
          { name: 'aurtistic_override_org', value: '0', domain: '127.0.0.1', path: '/' },
        ]);

        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
        page.on('console', (msg) => {
          if (msg.type() === 'error') {
            const text = msg.text();
            if (!text.includes('404') && !text.includes('Failed to load resource')) {
              errors.push(`console.error: ${text}`);
            }
          }
        });

        await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForSelector('[data-tour="profile-menu-trigger"]', { timeout: 20000 });

        // 1. Open avatar dropdown, verify NO "Meus Arquivos", NO "Densidade", NO inline "Módulos" buttons
        await page.click('[data-tour="profile-menu-trigger"]');
        await page.waitForSelector('text=Personalizar Módulos', { timeout: 10000 });
        const dropdownText = await page.locator('header').innerText();
        assert.ok(!dropdownText.includes('Meus Arquivos'), `${theme}/${vp.name}: Meus Arquivos must be absent`);
        assert.ok(!dropdownText.includes('Densidade'), `${theme}/${vp.name}: Densidade must be absent from dropdown`);

        // 2. Switch from dimension theme (labdiv) -> main theme (Roxo & Dourado) and verify menu remains interactive
        await page.click('button[aria-label="Selecionar tema Roxo & Dourado"]');
        await page.waitForFunction(
          () => document.documentElement.getAttribute('data-theme-palette') === 'purple-gold',
          { timeout: 5000 }
        );
        // Verify another click in menu still works (not locked!)
        await page.click('button[aria-label="Selecionar tema Azul & Vermelho"]');
        await page.waitForFunction(
          () => document.documentElement.getAttribute('data-theme-palette') === 'blue-red',
          { timeout: 5000 }
        );

        // 3. Open Personalizar Módulos -> Tema & Aparência -> toggle "Forçar tema"
        await page.click('text=Personalizar Módulos');
        await page.waitForSelector('text=Tema & Aparência', { timeout: 10000 });
        await page.click('text=Tema & Aparência');
        const forceSwitch = page.locator('button[role="switch"][aria-label="Forçar tema"]');
        await forceSwitch.waitFor({ timeout: 5000 });
        const beforeChecked = await forceSwitch.getAttribute('aria-checked');
        await forceSwitch.click();
        const afterChecked = await forceSwitch.getAttribute('aria-checked');
        assert.notEqual(beforeChecked, afterChecked, `${theme}/${vp.name}: Forçar tema switch must toggle`);

        // Save & hard reload
        await page.click('text=Salvar Preferências');
        await page.waitForSelector('text=Salvar Preferências', { state: 'detached', timeout: 10000 });
        await page.waitForTimeout(300);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('[data-tour="profile-menu-trigger"]', { timeout: 20000 });
        const persistedAttr = await page.evaluate(() =>
          document.documentElement.getAttribute('data-override-org')
        );
        assert.equal(
          persistedAttr,
          afterChecked === 'true' ? '1' : '0',
          `${theme}/${vp.name}: Forçar tema must persist across reload`
        );

        assert.equal(
          errors.length,
          0,
          `${theme}/${vp.name} runtime/hydration errors:\n${errors.join('\n')}`
        );

        await context.close();
      }
    }

    console.log('post_plan_e2e.mjs: ALL 6 MATRIX RUNS PASSED (light/dark x 1440/1024/390)');
  } finally {
    await browser.close().catch(() => {});
    if (serverProc) {
      serverProc.kill('SIGTERM');
    }
  }
}

run().catch((err) => {
  console.error('❌ post_plan_e2e failed:', err);
  process.exit(1);
});
