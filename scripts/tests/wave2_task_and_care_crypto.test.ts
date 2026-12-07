// Este programa é um software livre (Licença AGPLv3)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TASK_ENC_PREFIX,
  getTaskMasterKey,
  encryptTaskText,
  decryptTaskText,
  encryptTaskFields,
  decryptTaskList,
} from '../../src/lib/task-crypto.ts';
import {
  CARE_ENC_PREFIX,
  generateCareKey,
  encryptCarePayload,
  decryptCarePayload,
} from '../../src/lib/care-crypto.ts';

const TEST_MASTER_KEY = 'test-master-key-wave2-aurtistic-2026';

test('task-crypto: fail-fast quando TASKS_ENCRYPTION_KEY e VAULT_MASTER_KEY estão ausentes', () => {
  const prevTasksKey = process.env.TASKS_ENCRYPTION_KEY;
  const prevVaultKey = process.env.VAULT_MASTER_KEY;
  delete process.env.TASKS_ENCRYPTION_KEY;
  delete process.env.VAULT_MASTER_KEY;
  try {
    assert.throws(() => getTaskMasterKey(), /Chave mestra ausente/);
    assert.throws(() => encryptTaskText('Segredo'), /Chave mestra ausente/);
  } finally {
    if (prevTasksKey !== undefined) process.env.TASKS_ENCRYPTION_KEY = prevTasksKey;
    if (prevVaultKey !== undefined) process.env.VAULT_MASTER_KEY = prevVaultKey;
  }
});

test('task-crypto: cifragem enc:v1 idempotente, round-trip UTF-8 e compatibilidade com texto plano legado', () => {
  const plain = 'Consulta médica — Ação urgente 🧠';
  const cipher = encryptTaskText(plain, TEST_MASTER_KEY);
  assert.ok(cipher && cipher.startsWith(TASK_ENC_PREFIX));
  assert.notEqual(cipher, plain);

  // Idempotência: não cifra duas vezes
  assert.equal(encryptTaskText(cipher, TEST_MASTER_KEY), cipher);

  // Round-trip
  assert.equal(decryptTaskText(cipher, TEST_MASTER_KEY), plain);

  // Texto plano legado preservado
  assert.equal(decryptTaskText('Tarefa legada sem prefixo', TEST_MASTER_KEY), 'Tarefa legada sem prefixo');
});

test('task-crypto: rejeita payload enc:v1 adulterado e cifra/decifra tarefa-mãe + subtarefa', () => {
  const cipher = encryptTaskText('Subtarefa sigilosa', TEST_MASTER_KEY)!;
  const parts = cipher.split(':');
  // Adultera o ciphertext
  parts[4] = parts[4].slice(0, -2) + 'AA';
  const tampered = parts.join(':');
  assert.throws(() => decryptTaskText(tampered, TEST_MASTER_KEY));

  const parent = encryptTaskFields(
    { id: '1', nome: 'Projeto Confidencial', descricao: 'Detalhes internos' },
    TEST_MASTER_KEY
  );
  const subtask = encryptTaskFields(
    { id: '2', parent_id: '1', nome: 'Subtarefa Privada', descricao: null },
    TEST_MASTER_KEY
  );

  assert.ok(parent.nome?.startsWith(TASK_ENC_PREFIX));
  assert.ok(parent.descricao?.startsWith(TASK_ENC_PREFIX));
  assert.ok(subtask.nome?.startsWith(TASK_ENC_PREFIX));
  assert.equal(subtask.descricao, null);

  const decrypted = decryptTaskList([parent, subtask], TEST_MASTER_KEY);
  assert.equal(decrypted[0].nome, 'Projeto Confidencial');
  assert.equal(decrypted[0].descricao, 'Detalhes internos');
  assert.equal(decrypted[1].nome, 'Subtarefa Privada');
});

test('care-crypto: WebCrypto AES-256-GCM round-trip, migração limpa de texto plano e rejeição de adulteração', async () => {
  const key = await generateCareKey(false);
  const sample = [
    {
      id: 'c1',
      type: 'consulta',
      title: 'Oftalmologista',
      professionalOrLab: 'Hospital das Clínicas',
      createdAt: '2026-12-06T00:00:00.000Z',
    },
  ];

  // Migração de legado em texto plano
  const legacyRaw = JSON.stringify(sample);
  const migrated = await decryptCarePayload<typeof sample>(legacyRaw, key);
  assert.equal(migrated.migratedFromPlaintext, true);
  assert.deepEqual(migrated.data, sample);

  // Cifragem WebCrypto
  const encrypted = await encryptCarePayload(sample, key);
  assert.ok(encrypted.startsWith(CARE_ENC_PREFIX));

  const decoded = await decryptCarePayload<typeof sample>(encrypted, key);
  assert.equal(decoded.migratedFromPlaintext, false);
  assert.deepEqual(decoded.data, sample);

  // Rejeita payload adulterado
  const tampered = encrypted.slice(0, -3) + 'xyz';
  await assert.rejects(() => decryptCarePayload(tampered, key));
});
