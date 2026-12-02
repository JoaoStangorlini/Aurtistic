// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  STUDIO_RECOVERY_DB_NAME,
  STUDIO_RECOVERY_STORES,
  getOrCreateUserRecoveryKey,
  saveStudioRecoverySnapshot,
  loadStudioRecoverySnapshot,
  deleteStudioRecoverySnapshot,
  listUserStudioRecoverySnapshots,
  enqueueStudioEdgeSyncJob,
  listStudioEdgeSyncJobs,
  removeStudioEdgeSyncJob,
  wipeUserStudioLocalRecovery,
  wipeAllStudioLocalRecovery,
  computeExponentialBackoffMs,
  isRetryableEdgeStatus,
  fetchWithExponentialRetry,
  drainStudioEdgeSyncQueue,
  computeVirtualWindowRange,
} from '../src/lib/studio/studio-local-recovery.ts';
import {
  buildStorageKey,
  saveDraftToIdb,
  getAllDraftsFromIdb,
  flushUserDraftsToCloudBeforeLogout,
} from '../src/lib/studio/studio-idb.ts';

console.log('======================================================================');
console.log('TESTES M1B: STUDIO LOCAL RECOVERY CIFRADO (AES-GCM) & WIPE NO LOGOUT');
console.log('======================================================================\n');

/**
 * Implementação enxuta e fiel de IDBFactory em memória que aplica `structuredClone()`
 * nativo do Node 22 em todos os valores armazenados (inclusive `CryptoKey` AES-GCM
 * com `extractable: false`), permitindo simular crash/reload real sem cache em memória.
 */
function createInMemoryIndexedDB() {
  /** @type {Map<string, { version: number, stores: Map<string, { keyPath: string, indexes: Map<string, string | string[]>, data: Map<string, any> }> }>} */
  const databases = new Map();

  function makeReq(executor) {
    const req = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
      onblocked: null,
    };
    queueMicrotask(() => {
      try {
        executor(req);
      } catch (err) {
        req.error = err;
        if (typeof req.onerror === 'function') req.onerror({ target: req });
      }
    });
    return req;
  }

  function extractIndexKey(record, keyPath) {
    if (Array.isArray(keyPath)) {
      return JSON.stringify(keyPath.map((k) => record?.[k]));
    }
    return JSON.stringify(record?.[keyPath]);
  }

  function normalizeQuery(query) {
    return JSON.stringify(query);
  }

  const factory = {
    _databases: databases,
    open(name, version = 1) {
      return makeReq((req) => {
        let dbState = databases.get(name);
        const needsUpgrade = !dbState || dbState.version < version;
        if (!dbState) {
          dbState = { version, stores: new Map() };
          databases.set(name, dbState);
        }

        const dbHandle = {
          name,
          version,
          onversionchange: null,
          objectStoreNames: {
            contains(storeName) {
              return dbState.stores.has(storeName);
            },
          },
          createObjectStore(storeName, opts = {}) {
            const storeState = {
              keyPath: opts.keyPath,
              indexes: new Map(),
              data: new Map(),
            };
            dbState.stores.set(storeName, storeState);
            return {
              createIndex(indexName, keyPath) {
                storeState.indexes.set(indexName, keyPath);
              },
            };
          },
          transaction(storeNames, _mode) {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            const tx = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore(storeName) {
                if (!names.includes(storeName)) {
                  throw new Error(`Store ${storeName} fora do escopo da transação`);
                }
                const storeState = dbState.stores.get(storeName);
                if (!storeState) {
                  throw new Error(`Store ${storeName} inexistente`);
                }
                return {
                  indexNames: {
                    contains(indexName) {
                      return storeState.indexes.has(indexName);
                    },
                  },
                  get(key) {
                    return makeReq((r) => {
                      const val = storeState.data.get(String(key));
                      r.result = val !== undefined ? structuredClone(val) : undefined;
                      if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    });
                  },
                  getAll() {
                    return makeReq((r) => {
                      r.result = Array.from(storeState.data.values()).map((rec) =>
                        structuredClone(rec)
                      );
                      if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    });
                  },
                  put(value) {
                    const cloned = structuredClone(value);
                    const key = String(cloned[storeState.keyPath]);
                    storeState.data.set(key, cloned);
                    return makeReq((r) => {
                      r.result = key;
                      if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    });
                  },
                  delete(key) {
                    storeState.data.delete(String(key));
                    return makeReq((r) => {
                      r.result = undefined;
                      if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    });
                  },
                  clear() {
                    storeState.data.clear();
                    return makeReq((r) => {
                      r.result = undefined;
                      if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    });
                  },
                  index(indexName) {
                    const keyPath = storeState.indexes.get(indexName);
                    if (!keyPath) throw new Error(`Índice ${indexName} inexistente`);
                    return {
                      getAll(query) {
                        return makeReq((r) => {
                          const target = normalizeQuery(query);
                          const matches = [];
                          for (const rec of storeState.data.values()) {
                            if (extractIndexKey(rec, keyPath) === target) {
                              matches.push(structuredClone(rec));
                            }
                          }
                          r.result = matches;
                          if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                        });
                      },
                      getAllKeys(query) {
                        return makeReq((r) => {
                          const target = normalizeQuery(query);
                          const keys = [];
                          for (const [k, rec] of storeState.data.entries()) {
                            if (extractIndexKey(rec, keyPath) === target) {
                              keys.push(k);
                            }
                          }
                          r.result = keys;
                          if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                        });
                      },
                    };
                  },
                };
              },
            };
            queueMicrotask(() => {
              queueMicrotask(() => {
                if (typeof tx.oncomplete === 'function') tx.oncomplete({ target: tx });
              });
            });
            return tx;
          },
          close() {},
        };

        req.result = dbHandle;
        if (needsUpgrade && typeof req.onupgradeneeded === 'function') {
          dbState.version = version;
          req.onupgradeneeded({ target: req, oldVersion: 0, newVersion: version });
        }
        if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
      });
    },
    deleteDatabase(name) {
      return makeReq((req) => {
        databases.delete(name);
        req.result = undefined;
        if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
      });
    },
  };

  return factory;
}

const mockIdb = createInMemoryIndexedDB();
const deps = { indexedDB: mockIdb, crypto: globalThis.crypto };

const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const project1 = '11111111-1111-4111-8111-111111111111';

// ---------------------------------------------------------------------------
// 1. CryptoKey AES-GCM 256-bit com extractable: false persistida por structured clone
// ---------------------------------------------------------------------------
{
  const key1 = await getOrCreateUserRecoveryKey(userA, deps);
  assert.equal(key1.type, 'secret');
  assert.equal(key1.extractable, false, 'CryptoKey DEVE ter extractable: false.');
  assert.equal(key1.algorithm.name, 'AES-GCM');
  assert.equal(key1.algorithm.length, 256);

  // Provar que exportar bytes brutos da chave é bloqueado pelo WebCrypto
  await assert.rejects(
    () => globalThis.crypto.subtle.exportKey('raw', key1),
    /not extractable|InvalidAccessError/i,
    'exportKey deve falhar porque extractable é false.'
  );

  // Simular crash/reload: reabre do IndexedDB sem estado em memória
  const keyAfterReload = await getOrCreateUserRecoveryKey(userA, deps);
  assert.equal(keyAfterReload.extractable, false);

  const dbState = mockIdb._databases.get(STUDIO_RECOVERY_DB_NAME);
  assert.ok(dbState, 'Banco aurtistic_studio_recovery_v1 deve ter sido criado.');
  assert.equal(dbState.stores.has(STUDIO_RECOVERY_STORES.KEYS), true);
  assert.equal(dbState.stores.has(STUDIO_RECOVERY_STORES.SNAPSHOTS), true);
  assert.equal(dbState.stores.has(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE), true);
  assert.equal(dbState.stores.get(STUDIO_RECOVERY_STORES.KEYS).data.size, 1);

  console.log('✔ CryptoKey AES-GCM 256-bit (extractable: false) persistida via structured clone e não exportável.');
}

// ---------------------------------------------------------------------------
// 2. Snapshot cifrado sem plaintext + sobrevivência a reload + IV fresco
// ---------------------------------------------------------------------------
{
  const secretPayload = {
    title: 'Experimento Secreto de Supercondutividade',
    objectives: [{ id: 'o1', title: 'Demonstrar Efeito Meissner' }],
    notes: 'Rascunho privado antes da revisão científica',
  };

  const saved1 = await saveStudioRecoverySnapshot(
    {
      userId: userA,
      projectId: project1,
      kind: 'methodology',
      payload: secretPayload,
      baseVersion: 4,
    },
    deps
  );

  // Inspecionar diretamente a store `snapshots` para provar 0 plaintext armazenado
  const rawSnapStore = mockIdb._databases
    .get(STUDIO_RECOVERY_DB_NAME)
    .stores.get(STUDIO_RECOVERY_STORES.SNAPSHOTS);
  const rawRecord = rawSnapStore.data.get(saved1.snapshotKey);
  assert.ok(rawRecord, 'Registro cifrado deve existir na store snapshots.');
  assert.equal('payload' in rawRecord, false, 'Nenhum campo payload em texto claro pode existir.');
  assert.equal(rawRecord.iv.byteLength, 12, 'IV AES-GCM deve ter 12 bytes.');
  assert.ok(rawRecord.ciphertext.byteLength > 16, 'Ciphertext deve conter dados + tag GCM.');

  const rawCipherString = Buffer.from(rawRecord.ciphertext).toString('utf8');
  assert.equal(rawCipherString.includes('Meissner'), false, 'Texto claro não pode aparecer no ciphertext.');
  assert.equal(rawCipherString.includes('Supercondutividade'), false);

  const ivFirstHex = Buffer.from(rawRecord.iv).toString('hex');

  // Regravar gera IV diferente (sem reuso de nonce)
  await saveStudioRecoverySnapshot(
    {
      userId: userA,
      projectId: project1,
      kind: 'methodology',
      payload: secretPayload,
      baseVersion: 4,
    },
    deps
  );
  const rawRecord2 = rawSnapStore.data.get(saved1.snapshotKey);
  const ivSecondHex = Buffer.from(rawRecord2.iv).toString('hex');
  assert.notEqual(ivFirstHex, ivSecondHex, 'Cada gravação AES-GCM deve gerar IV aleatório novo.');

  // Carregar após "crash/reload"
  const loaded = await loadStudioRecoverySnapshot(
    { userId: userA, projectId: project1, kind: 'methodology' },
    deps
  );
  assert.ok(loaded, 'Snapshot deve ser recuperado e decifrado após reload.');
  assert.deepEqual(loaded.payload, secretPayload);
  assert.equal(loaded.baseVersion, 4);

  console.log('✔ Snapshot salvo cifrado (0 plaintext, IV único) e recuperado integralmente após reload.');
}

// ---------------------------------------------------------------------------
// 3. Isolamento por (userId, projectId) + proteção contra tampering / troca de AAD
// ---------------------------------------------------------------------------
{
  // Usuário B não consegue ler snapshot do usuário A
  const crossRead = await loadStudioRecoverySnapshot(
    { userId: userB, projectId: project1, kind: 'methodology' },
    deps
  );
  assert.equal(crossRead, null, 'Usuário B não pode ler snapshot de usuário A.');

  // Salvar snapshot próprio para usuário B no mesmo projectId
  await saveStudioRecoverySnapshot(
    {
      userId: userB,
      projectId: project1,
      kind: 'methodology',
      payload: { secret: 'Dados exclusivos de B' },
      baseVersion: 1,
    },
    deps
  );

  const listA = await listUserStudioRecoverySnapshots(userA, project1, deps);
  const listB = await listUserStudioRecoverySnapshots(userB, project1, deps);
  assert.equal(listA.length, 1);
  assert.equal(listB.length, 1);
  assert.equal(listB[0].payload.secret, 'Dados exclusivos de B');

  // Simular adulteração (bit flip) no ciphertext de B -> AES-GCM deve rejeitar e retornar null
  const snapStore = mockIdb._databases
    .get(STUDIO_RECOVERY_DB_NAME)
    .stores.get(STUDIO_RECOVERY_STORES.SNAPSHOTS);
  const keyB = listB[0].snapshotKey;
  const tampered = structuredClone(snapStore.data.get(keyB));
  const bytes = new Uint8Array(tampered.ciphertext);
  bytes[0] ^= 0xff;
  snapStore.data.set(keyB, tampered);

  const afterTamper = await loadStudioRecoverySnapshot(
    { userId: userB, projectId: project1, kind: 'methodology' },
    deps
  );
  assert.equal(afterTamper, null, 'Ciphertext adulterado deve ser rejeitado pela tag AES-GCM.');

  // Delete de snapshot específico
  await deleteStudioRecoverySnapshot({ userId: userB, projectId: project1, kind: 'methodology' }, deps);

  console.log('✔ Isolamento por (userId, projectId) e detecção de adulteração AES-GCM validados.');
}

// ---------------------------------------------------------------------------
// 4. Fila offline `edge_sync_queue` cifrada + wipe por usuário + wipe total no logout
// ---------------------------------------------------------------------------
{
  const jobA = await enqueueStudioEdgeSyncJob(
    {
      userId: userA,
      projectId: project1,
      action: 'upload_wip_asset',
      payload: { targetFolder: '3 - Comunicação/Projetos Studio/teste/wip', fileName: 'slide1.png' },
    },
    deps
  );

  const jobB = await enqueueStudioEdgeSyncJob(
    {
      userId: userB,
      projectId: project1,
      action: 'sync_drive_index',
      payload: { relativePath: 'Equipes/sub-1/notas.md' },
    },
    deps
  );

  const jobsA = await listStudioEdgeSyncJobs(userA, deps);
  const jobsB = await listStudioEdgeSyncJobs(userB, deps);
  assert.equal(jobsA.length, 1);
  assert.equal(jobsA[0].jobId, jobA.jobId);
  assert.equal(jobsA[0].payload.fileName, 'slide1.png');
  assert.equal(jobsB.length, 1);
  assert.equal(jobsB[0].jobId, jobB.jobId);

  // Wipe seletivo do usuário A (troca de conta) não apaga job de B
  await wipeUserStudioLocalRecovery(userA, deps);
  assert.equal(
    await loadStudioRecoverySnapshot({ userId: userA, projectId: project1, kind: 'methodology' }, deps),
    null
  );
  assert.equal((await listStudioEdgeSyncJobs(userA, deps)).length, 0);
  assert.equal((await listStudioEdgeSyncJobs(userB, deps)).length, 1);

  // Remove job individual e re-adiciona antes do wipe total
  await removeStudioEdgeSyncJob(jobB.jobId, deps);
  assert.equal((await listStudioEdgeSyncJobs(userB, deps)).length, 0);

  await saveStudioRecoverySnapshot(
    {
      userId: userB,
      projectId: project1,
      kind: 'document',
      payload: { content: 'Roteiro confidencial' },
    },
    deps
  );

  // WIPE TOTAL NO LOGOUT
  await wipeAllStudioLocalRecovery(deps);
  assert.equal(
    mockIdb._databases.has(STUDIO_RECOVERY_DB_NAME),
    false,
    'wipeAllStudioLocalRecovery() deve excluir o banco aurtistic_studio_recovery_v1.'
  );

  // Releitura após wipe retorna null
  const postWipe = await loadStudioRecoverySnapshot(
    { userId: userB, projectId: project1, kind: 'document' },
    deps
  );
  assert.equal(postWipe, null);

  console.log('✔ Fila edge_sync_queue cifrada, wipe por usuário e wipeAllStudioLocalRecovery() validados.');
}

// ---------------------------------------------------------------------------
// 5. Verificação estática do wiring obrigatório de logout (AurtisticNavbar + client-cache-cleanup)
// ---------------------------------------------------------------------------
{
  const navbarSrc = fs.readFileSync(
    path.resolve('src/components/dashboard/AurtisticNavbar.tsx'),
    'utf8'
  );
  const cleanupSrc = fs.readFileSync(
    path.resolve('src/lib/client-cache-cleanup.ts'),
    'utf8'
  );

  assert.ok(
    navbarSrc.includes('wipeAllStudioLocalRecovery'),
    'AurtisticNavbar.tsx precisa importar e chamar wipeAllStudioLocalRecovery().'
  );
  assert.ok(
    navbarSrc.includes('wipeUserStudioLocalRecovery'),
    'AurtisticNavbar.tsx precisa limpar recovery anterior ao trocar de conta.'
  );
  assert.ok(
    /SIGNED_OUT[\s\S]{0,240}wipeAllStudioLocalRecovery\(\)/.test(navbarSrc),
    'Listener SIGNED_OUT em AurtisticNavbar.tsx deve disparar wipeAllStudioLocalRecovery().'
  );
  assert.ok(
    /handleLogout[\s\S]{0,240}wipeAllStudioLocalRecovery\(\)/.test(navbarSrc),
    'handleLogout em AurtisticNavbar.tsx deve aguardar wipeAllStudioLocalRecovery().'
  );
  assert.ok(
    cleanupSrc.includes('wipeAllStudioLocalRecovery') && cleanupSrc.includes('STUDIO_RECOVERY_DB_NAME'),
    'client-cache-cleanup.ts deve acionar wipeAllStudioLocalRecovery() e incluir STUDIO_RECOVERY_DB_NAME.'
  );

  console.log('✔ Wiring obrigatório de wipe no logout (AurtisticNavbar.tsx + client-cache-cleanup.ts) confirmado.');
}

// ---------------------------------------------------------------------------
// 6. Testes M10: Retry Exponencial (403/503/offline), Dreno de Fila & Virtualização
// ---------------------------------------------------------------------------
{
  assert.equal(computeExponentialBackoffMs(0, 500, 10_000), 500);
  assert.equal(computeExponentialBackoffMs(1, 500, 10_000), 1000);
  assert.equal(computeExponentialBackoffMs(2, 500, 10_000), 2000);
  assert.equal(computeExponentialBackoffMs(10, 500, 10_000), 10_000);

  assert.equal(isRetryableEdgeStatus(403), false);
  assert.equal(isRetryableEdgeStatus(503), true);
  assert.equal(isRetryableEdgeStatus(0), true);
  assert.equal(isRetryableEdgeStatus(400), false);

  // 403 RBAC definitivo falha rápido sem retry loop
  let rbacAttempts = 0;
  const rbacRes = await fetchWithExponentialRetry(
    'https://edge.local/rbac',
    undefined,
    {
      maxRetries: 3,
      baseDelayMs: 10,
      sleepFn: async () => {},
      fetchFn: async () => {
        rbacAttempts++;
        return new Response('forbidden', { status: 403 });
      },
    }
  );
  assert.equal(rbacRes.status, 403);
  assert.equal(rbacAttempts, 1);

  // 403 com renovação explícita de ticket Edge + 503 transitório fazem retry com backoff
  let attempts = 0;
  let refreshedTicket = false;
  const retryRes = await fetchWithExponentialRetry(
    'https://edge.local/test',
    undefined,
    {
      maxRetries: 3,
      baseDelayMs: 10,
      retryOn403: true,
      onBeforeRetry: ({ status }) => {
        if (status === 403) refreshedTicket = true;
      },
      sleepFn: async () => {},
      fetchFn: async () => {
        attempts++;
        if (attempts === 1) return new Response('ticket expired', { status: 403 });
        if (attempts === 2) return new Response('unavailable', { status: 503 });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    }
  );
  assert.equal(retryRes.status, 200);
  assert.equal(attempts, 3);
  assert.equal(refreshedTicket, true);

  const mockIdb = createInMemoryIndexedDB();
  const deps = { indexedDB: mockIdb, crypto: globalThis.crypto.webcrypto || globalThis.crypto };
  const job1 = await enqueueStudioEdgeSyncJob(
    { userId: 'u_m10', projectId: 'p_m10', action: 'mkdir', payload: { folderName: 'A' } },
    deps
  );
  const job2 = await enqueueStudioEdgeSyncJob(
    { userId: 'u_m10', projectId: 'p_m10', action: 'mkdir', payload: { folderName: 'B' } },
    deps
  );

  const baseNow = Date.now() + 1000;
  // Primeira tentativa: job1 ok, job2 retorna 503 retryable -> backoff agendado
  const d1 = await drainStudioEdgeSyncQueue({
    userId: 'u_m10',
    nowMs: baseNow,
    deps,
    executeJob: async (j) =>
      j.jobId === job1.jobId ? { ok: true } : { ok: false, retryable: true, error: '503' },
  });
  assert.equal(d1.syncedCount, 1);
  assert.equal(d1.remainingCount, 1);
  assert.equal(d1.hitRetryableError, true);
  assert.ok(d1.nextRetryAt !== null && d1.nextRetryAt > baseNow);

  // Antes do nextRetryAt não drena (respeita backoff); com forceAll ou após nextRetryAt drena
  const dWait = await drainStudioEdgeSyncQueue({
    userId: 'u_m10',
    nowMs: baseNow + 100,
    deps,
    executeJob: async () => ({ ok: true }),
  });
  assert.equal(dWait.syncedCount, 0);
  assert.equal(dWait.remainingCount, 1);

  const d2 = await drainStudioEdgeSyncQueue({
    userId: 'u_m10',
    nowMs: d1.nextRetryAt + 100,
    deps,
    executeJob: async (j) => {
      assert.equal(j.jobId, job2.jobId);
      return { ok: true };
    },
  });
  assert.equal(d2.syncedCount, 1);
  assert.equal(d2.remainingCount, 0);

  const win = computeVirtualWindowRange(500, 54, 1080, 324, 4);
  assert.ok(win.startIndex > 0);
  assert.ok(win.endIndex < 500);
  assert.equal(win.totalHeightPx, 500 * 54);
  assert.ok(win.topPaddingPx > 0);
  assert.ok(win.bottomPaddingPx > 0);

  console.log('✔ M10: Retry exponencial (403/503), dreno automático com backoff e virtualização validados.');
}

// ---------------------------------------------------------------------------
// 7. Conciliação Q8 vs V3-Q14: Particionamento por userId + flushUserDraftsToCloudBeforeLogout
// ---------------------------------------------------------------------------
{
  // Particionamento determinístico de chave em studio-idb.ts (compatível com fallback sem userId)
  assert.equal(buildStorageKey('personal:user-123', 1), 'personal:user-123:1');
  assert.equal(buildStorageKey('org:labdiv', 1), 'org:labdiv:1');
  assert.equal(buildStorageKey('org:labdiv', 1, 'user-A'), 'u:user-A::org:labdiv:1');
  assert.equal(buildStorageKey('org:labdiv', 1, 'user-B'), 'u:user-B::org:labdiv:1');
  assert.notEqual(
    buildStorageKey('org:labdiv', 1, 'user-A'),
    buildStorageKey('org:labdiv', 1, 'user-B')
  );

  // Flush best-effort apenas dos rascunhos do userId ativo, preservando IDB local particionado
  const mockIdb = createInMemoryIndexedDB();
  const baseDraft = {
    id: 'draft-slot-1',
    slotIndex: 1,
    title: 'Rascunho User A',
    aspectRatio: '4:5',
    updatedAt: new Date().toISOString(),
    slides: [],
    scope: 'org',
    orgSlug: 'labdiv',
    scopeKey: 'org:labdiv',
  };
  await saveDraftToIdb(baseDraft, 'org:labdiv', 'user-A', { indexedDB: mockIdb });
  await saveDraftToIdb(
    { ...baseDraft, title: 'Rascunho User B' },
    'org:labdiv',
    'user-B',
    { indexedDB: mockIdb }
  );

  const flushedPayloads = [];
  const flushRes = await flushUserDraftsToCloudBeforeLogout('user-A', {
    indexedDB: mockIdb,
    fetchFn: async (url, init) => {
      assert.equal(url, '/api/studio/drafts');
      assert.equal(init?.method, 'POST');
      flushedPayloads.push(JSON.parse(String(init?.body || '{}')));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });

  assert.equal(flushRes.flushed, 1);
  assert.equal(flushedPayloads.length, 1);
  assert.equal(flushedPayloads[0].draft?.title, 'Rascunho User A');

  // Rascunhos locais particionados por userId permanecem preservados em studio-idb após o flush
  const remainingA = await getAllDraftsFromIdb('org:labdiv', 'user-A', { indexedDB: mockIdb });
  const remainingB = await getAllDraftsFromIdb('org:labdiv', 'user-B', { indexedDB: mockIdb });
  assert.equal(remainingA.length, 1);
  assert.equal(remainingA[0].title, 'Rascunho User A');
  assert.equal(remainingB.length, 1);
  assert.equal(remainingB[0].title, 'Rascunho User B');

  // Asserções estáticas em studio-idb.ts, AurtisticNavbar.tsx e EmbedAuthBridge.tsx
  const idbSrc = fs.readFileSync(path.resolve('src/lib/studio/studio-idb.ts'), 'utf8');
  const navbarSrc = fs.readFileSync(path.resolve('src/components/dashboard/AurtisticNavbar.tsx'), 'utf8');
  const embedBridgeSrc = fs.readFileSync(path.resolve('src/components/embed/EmbedAuthBridge.tsx'), 'utf8');

  assert.ok(
    idbSrc.includes('u:${cleanUserId}::') && idbSrc.includes('flushUserDraftsToCloudBeforeLogout'),
    'studio-idb.ts deve particionar chaves com prefixo u:${userId}:: e exportar flushUserDraftsToCloudBeforeLogout().'
  );
  assert.ok(
    idbSrc.includes('AbortSignal.timeout(2500)') && idbSrc.includes('/api/studio/drafts'),
    'flushUserDraftsToCloudBeforeLogout deve usar AbortSignal.timeout(2500) e /api/studio/drafts.'
  );
  assert.ok(
    navbarSrc.includes('flushUserDraftsToCloudBeforeLogout') &&
      /handleLogout[\s\S]{0,240}flushUserDraftsToCloudBeforeLogout\(activeUserIdRef\.current\)/.test(navbarSrc) &&
      /SIGNED_OUT[\s\S]{0,240}flushUserDraftsToCloudBeforeLogout\(activeUserIdRef\.current\)/.test(navbarSrc),
    'AurtisticNavbar.tsx deve acionar flushUserDraftsToCloudBeforeLogout(activeUserIdRef.current) no handleLogout e SIGNED_OUT.'
  );
  assert.ok(
    embedBridgeSrc.includes('flushUserDraftsToCloudBeforeLogout') &&
      embedBridgeSrc.includes('wipeAllStudioLocalRecovery') &&
      /SIGNED_OUT[\s\S]{0,240}flushUserDraftsToCloudBeforeLogout\(activeUserIdRef\.current\)/.test(embedBridgeSrc),
    'EmbedAuthBridge.tsx deve acionar flushUserDraftsToCloudBeforeLogout(activeUserIdRef.current) no SIGNED_OUT e manter wipeAllStudioLocalRecovery().'
  );

  console.log('✔ Q8 × V3-Q14: Particionamento por userId e flush best-effort antes do logout validados.');
}

console.log('\n✅ Todos os testes de M1B (Studio Local Recovery AES-GCM + Wipe Logout) passaram!');
