// Este programa é um software livre (Licença AGPLv3)
import crypto from 'node:crypto';

export const TASK_ENC_PREFIX = 'enc:v1:';
const KEY_INFO = Buffer.from('aurtistic-tasks-aes-256-gcm-v1', 'utf8');
const KEY_SALT = Buffer.from('aurtistic-tasks-salt-v1', 'utf8');

let cachedRawKey: string | null = null;
let cachedDerivedKey: Buffer | null = null;

/**
 * Resolve e valida a chave mestra de criptografia de tarefas (fail-fast).
 * Lança erro explícito se TASKS_ENCRYPTION_KEY e VAULT_MASTER_KEY estiverem ausentes.
 */
export function getTaskMasterKey(overrideRawKey?: string): Buffer {
  const raw = (
    overrideRawKey ??
    process.env.TASKS_ENCRYPTION_KEY ??
    process.env.VAULT_MASTER_KEY ??
    ''
  ).trim();

  if (!raw) {
    throw new Error(
      '[task-crypto] Chave mestra ausente: defina TASKS_ENCRYPTION_KEY ou VAULT_MASTER_KEY no ambiente.'
    );
  }

  if (!overrideRawKey && cachedRawKey === raw && cachedDerivedKey) {
    return cachedDerivedKey;
  }

  const derived = Buffer.from(
    crypto.hkdfSync('sha256', Buffer.from(raw, 'utf8'), KEY_SALT, KEY_INFO, 32)
  );

  if (!overrideRawKey) {
    cachedRawKey = raw;
    cachedDerivedKey = derived;
  }
  return derived;
}

export function isEncryptedTaskValue(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(TASK_ENC_PREFIX);
}

/**
 * Cifra um texto com AES-256-GCM no formato `enc:v1:<iv>:<tag>:<ciphertext>`.
 * Idempotente: valores já cifrados com `enc:v1:` são retornados intactos.
 */
export function encryptTaskText(
  plaintext: string | null | undefined,
  overrideRawKey?: string
): string | null {
  if (plaintext === null || plaintext === undefined) return null;
  if (plaintext === '') return '';
  if (isEncryptedTaskValue(plaintext)) return plaintext;

  const key = getTaskMasterKey(overrideRawKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${TASK_ENC_PREFIX}${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

/**
 * Decifra um valor `enc:v1:...`. Valores em texto plano legado são preservados.
 * Lança erro se a chave mestra estiver ausente ou se o payload `enc:v1:` estiver adulterado/inválido.
 */
export function decryptTaskText(
  value: string | null | undefined,
  overrideRawKey?: string
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  if (!isEncryptedTaskValue(value)) return value;

  const key = getTaskMasterKey(overrideRawKey);
  const rest = value.slice(TASK_ENC_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 3) {
    throw new Error('[task-crypto] Formato enc:v1 inválido.');
  }

  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, 'base64url');
  const authTag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(dataB64, 'base64url');

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('[task-crypto] IV ou AuthTag inválido em enc:v1.');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Cifra os campos sensíveis (`nome`, `descricao`) de uma tarefa ou subtarefa antes de persistir.
 */
export function encryptTaskFields<T extends { nome?: string | null; descricao?: string | null }>(
  task: T,
  overrideRawKey?: string
): T {
  const next = { ...task };
  if (typeof next.nome === 'string' && next.nome.length > 0) {
    next.nome = encryptTaskText(next.nome, overrideRawKey) as T['nome'];
  }
  if (typeof next.descricao === 'string' && next.descricao.length > 0) {
    next.descricao = encryptTaskText(next.descricao, overrideRawKey) as T['descricao'];
  }
  return next;
}

/**
 * Decifra os campos sensíveis (`nome`, `descricao`) de uma tarefa ou subtarefa após leitura do banco.
 * Faz fail-fast se a chave mestra estiver ausente.
 */
export function decryptTaskFields<T extends { nome?: string | null; descricao?: string | null }>(
  task: T,
  overrideRawKey?: string
): T {
  // Garante fail-fast mesmo quando a linha é legada (sem enc:v1:)
  getTaskMasterKey(overrideRawKey);

  const next = { ...task };
  if (typeof next.nome === 'string' && isEncryptedTaskValue(next.nome)) {
    try {
      next.nome = decryptTaskText(next.nome, overrideRawKey) as T['nome'];
    } catch (err) {
      console.error('[task-crypto] Falha ao decifrar nome da tarefa:', err);
    }
  }
  if (typeof next.descricao === 'string' && isEncryptedTaskValue(next.descricao)) {
    try {
      next.descricao = decryptTaskText(next.descricao, overrideRawKey) as T['descricao'];
    } catch (err) {
      console.error('[task-crypto] Falha ao decifrar descricao da tarefa:', err);
    }
  }
  return next;
}

export function decryptTaskList<T extends { nome?: string | null; descricao?: string | null }>(
  tasks: T[] | null | undefined,
  overrideRawKey?: string
): T[] {
  getTaskMasterKey(overrideRawKey);
  if (!Array.isArray(tasks) || tasks.length === 0) return [];
  return tasks.map((t) => decryptTaskFields(t, overrideRawKey));
}
