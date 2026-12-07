#!/usr/bin/env node
// Este programa é um software livre (Licença AGPLv3)
/**
 * Backfill idempotente de criptografia (enc:v1:) para tarefas e subtarefas em texto plano no Supabase.
 * Uso:
 *   node scripts/backfill-task-crypto.mjs --dry-run
 *   node scripts/backfill-task-crypto.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const TASK_ENC_PREFIX = 'enc:v1:';
const KEY_INFO = Buffer.from('aurtistic-tasks-aes-256-gcm-v1', 'utf8');
const KEY_SALT = Buffer.from('aurtistic-tasks-salt-v1', 'utf8');
const PAGE_SIZE = 500;

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function getDerivedKey() {
  const raw = (process.env.TASKS_ENCRYPTION_KEY ?? process.env.VAULT_MASTER_KEY ?? '').trim();
  if (!raw) {
    throw new Error(
      '[backfill-task-crypto] Chave mestra ausente: defina TASKS_ENCRYPTION_KEY ou VAULT_MASTER_KEY no .env.local ou no ambiente.'
    );
  }
  return Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(raw, 'utf8'), KEY_SALT, KEY_INFO, 32)
  );
}

function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(TASK_ENC_PREFIX);
}

function encryptText(plaintext, key) {
  if (plaintext === null || plaintext === undefined) return plaintext;
  if (plaintext === '' || isEncrypted(plaintext)) return plaintext;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${TASK_ENC_PREFIX}${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');

  loadEnvLocal();

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!supabaseUrl || !serviceKey) {
    throw new Error(
      '[backfill-task-crypto] NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórios.'
    );
  }

  const key = getDerivedKey();
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let offset = 0;
  let scanned = 0;
  let alreadyEncrypted = 0;
  let candidates = 0;
  let updated = 0;

  while (true) {
    const { data, error } = await supabase
      .from('tasks')
      .select('id, nome, descricao')
      .order('id', { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      throw new Error(`[backfill-task-crypto] Erro ao consultar tasks: ${error.message}`);
    }
    if (!data || data.length === 0) break;

    for (const row of data) {
      scanned += 1;
      const nomeNeedsEnc = typeof row.nome === 'string' && row.nome.length > 0 && !isEncrypted(row.nome);
      const descNeedsEnc =
        typeof row.descricao === 'string' && row.descricao.length > 0 && !isEncrypted(row.descricao);

      if (!nomeNeedsEnc && !descNeedsEnc) {
        alreadyEncrypted += 1;
        continue;
      }

      candidates += 1;
      if (dryRun) continue;

      const patch = {};
      if (nomeNeedsEnc) patch.nome = encryptText(row.nome, key);
      if (descNeedsEnc) patch.descricao = encryptText(row.descricao, key);

      const { error: updErr } = await supabase.from('tasks').update(patch).eq('id', row.id);
      if (updErr) {
        throw new Error(`[backfill-task-crypto] Erro ao atualizar task ${row.id}: ${updErr.message}`);
      }
      updated += 1;
    }

    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  console.log(
    JSON.stringify(
      {
        mode: dryRun ? 'dry-run' : 'apply',
        scanned,
        alreadyEncrypted,
        candidates,
        updated,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
