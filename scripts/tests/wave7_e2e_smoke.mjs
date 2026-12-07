// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });

const PORT = Number(process.env.E2E_PORT || 3099);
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
    } catch {
      // server booting
    }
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

  // Usa o usuário primário de testes/desenvolvimento já existente
  const { data: usersData, error: listErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 5 });
  if (listErr || !usersData?.users?.length) {
    throw new Error(`Falha ao listar usuário para E2E: ${listErr?.message || 'nenhum usuário'}`);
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
  const sessionJson = JSON.stringify(otpData.session);
  const encoded = `base64-${Buffer.from(sessionJson, 'utf8').toString('base64url')}`;

  // Divide em chunks de 3180 chars caso exceda limite de cookie único (padrão @supabase/ssr)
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
    serverProc = spawn('npm', ['run', 'start', '--', '-p', String(PORT), '-H', '127.0.0.1'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
      env: { ...process.env, NODE_ENV: 'production' },
    });
  }

  let browser;
  try {
    await waitForServer(BASE_URL);
    const { cookies: authCookies, userId } = await mintTestSessionCookies();

    browser = await chromium.launch({
      ...(CHROMIUM_PATH ? { executablePath: CHROMIUM_PATH } : {}),
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    for (const theme of THEMES) {
      for (const vp of VIEWPORTS) {
        const label = `[${theme} | ${vp.name} ${vp.width}px]`;
        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          colorScheme: theme,
        });

        await context.addCookies([
          ...authCookies,
          { name: 'aurtistic_mode', value: theme, domain: '127.0.0.1', path: '/' },
        ]);

        const page = await context.newPage();
        const consoleErrors = [];
        const pageErrors = [];
        const hydrationWarnings = [];

        page.on('console', (msg) => {
          const text = msg.text();
          if (msg.type() === 'error') {
            // Ignora erros de rede externos esperados em ambiente offline/local (ex: edge/rates)
            if (!text.includes('storage.hublabdiv.com.br') && !text.includes('ERR_NAME_NOT_RESOLVED')) {
              consoleErrors.push(text);
            }
          }
          if (/hydration|did not match|hydrated/i.test(text)) {
            hydrationWarnings.push(text);
          }
        });
        page.on('pageerror', (err) => pageErrors.push(err.message));

        // 1. Home (/) — Navbar, Avatar, Botão Criar, Subtarefas com ›, Olho de Privacidade, Switch de Guias
        await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForSelector('header, nav', { timeout: 15000 });
        await page.waitForTimeout(800);

        // Valida tema aplicado
        const appliedThemeMode = await page.evaluate(() => document.documentElement.getAttribute('data-theme-mode'));
        assert.equal(appliedThemeMode, theme, `${label} data-theme-mode deve ser ${theme}`);

        // Navbar sem corte do avatar
        const avatarBox = await page.evaluate(() => {
          const target =
            document.querySelector('[data-tour="profile-menu-trigger"]') ||
            Array.from(document.querySelectorAll('header button, nav button')).find(
              (el) => el.getBoundingClientRect().width > 0 && el.querySelector('img')
            );
          if (!target) return null;
          const r = target.getBoundingClientRect();
          return { x: r.x, right: r.right, width: r.width, height: r.height, vw: window.innerWidth };
        });
        assert.ok(avatarBox && avatarBox.width > 0, `${label} Avatar/botão de conta na navbar deve estar visível`);
        assert.ok(avatarBox.right <= avatarBox.vw + 1, `${label} Avatar da navbar não pode estar cortado à direita (${avatarBox.right} > ${avatarBox.vw})`);

        // Botão Criar visível
        const criarBtn = page.locator('button:has-text("Criar")').first();
        await criarBtn.waitFor({ state: 'visible', timeout: 10000 });
        const criarBox = await criarBtn.boundingBox();
        assert.ok(criarBox && criarBox.width > 20 && criarBox.height > 20, `${label} Botão Criar deve estar visível`);

        // Subtarefas com › (chevron_right / expand_more)
        const hasChevron = await page.evaluate(() => {
          const spans = Array.from(document.querySelectorAll('span.material-symbols-outlined'));
          return spans.some((s) => s.textContent?.trim() === 'chevron_right' || s.textContent?.trim() === 'expand_more');
        });
        assert.equal(hasChevron, true, `${label} Indicador de subtarefas (chevron_right/expand_more) deve estar presente`);

        // Olho de privacidade
        const privacyBtn = page.locator('button[title*="Olho de Privacidade"], button[title*="Ocultar títulos"]').first();
        await privacyBtn.waitFor({ state: 'visible', timeout: 10000 });
        const initialText = (await privacyBtn.innerText()).trim();
        await privacyBtn.click();
        await page.waitForTimeout(150);
        const toggledText = (await privacyBtn.innerText()).trim();
        assert.notEqual(toggledText, initialText, `${label} Olho de privacidade deve alternar estado`);
        await privacyBtn.click(); // restaura

        // Switch de guias sem loading bloqueante (Finanças <-> Home <-> Anotações)
        const financasTab = page.locator('button:has-text("Finanças")').first();
        if (await financasTab.isVisible()) {
          await financasTab.click();
          await page.waitForTimeout(250);
          const homeTab = page.locator('button:has-text("Home"), button:has-text("Tarefas")').first();
          await homeTab.click();
          await page.waitForTimeout(250);
        }

        // 2. Editor /designer sem colapso + Banner "Continuar de onde parou"
        await page.evaluate((uid) => {
          const payload = JSON.stringify({
            stage: 'editor',
            projectId: 'smoke-project-1',
            editorType: 'imagem',
            updatedAt: Date.now(),
          });
          localStorage.setItem(`studio_session_v1:${uid}:personal:${uid}`, payload);
          localStorage.setItem(`studio_session_v1:${uid}:personal`, payload);
          localStorage.setItem('studio_session_v1:anon:personal', payload);
        }, userId);
        await page.goto(`${BASE_URL}/designer`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page
          .locator('[aria-label="Continuar de onde parou"]')
          .or(page.getByText('Continuar de onde parou'))
          .first()
          .waitFor({ state: 'visible', timeout: 15000 });
        await page.waitForTimeout(400);

        const designerMetrics = await page.evaluate(() => {
          const main = document.querySelector('main') || document.body;
          const r = main.getBoundingClientRect();
          return {
            height: r.height,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            hasContinueBanner: document.body.innerText.includes('Continuar de onde parou'),
          };
        });
        assert.ok(designerMetrics.height > 200, `${label} /designer não pode colapsar (height=${designerMetrics.height})`);
        assert.ok(
          designerMetrics.scrollWidth <= designerMetrics.innerWidth + 4,
          `${label} /designer sem overflow horizontal (${designerMetrics.scrollWidth} vs ${designerMetrics.innerWidth})`
        );
        assert.equal(designerMetrics.hasContinueBanner, true, `${label} Banner "Continuar de onde parou" deve renderizar no Studio`);

        assert.deepEqual(pageErrors, [], `${label} Sem pageErrors: ${pageErrors.join(' | ')}`);
        assert.deepEqual(hydrationWarnings, [], `${label} Sem hydration warnings: ${hydrationWarnings.join(' | ')}`);
        assert.deepEqual(consoleErrors, [], `${label} Sem console errors: ${consoleErrors.join(' | ')}`);

        console.log(`✅ PASS ${label}`);
        await context.close();
      }
    }

    console.log('\n🎉 Suíte E2E Wave 7 (3 viewports × 2 temas) concluída com 0 erros!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && serverProc.pid) {
      try {
        process.kill(-serverProc.pid, 'SIGKILL');
      } catch {
        serverProc.kill('SIGKILL');
      }
    }
  }
}

run().catch((err) => {
  console.error('❌ FALHA E2E Wave 7:', err);
  process.exit(1);
});
