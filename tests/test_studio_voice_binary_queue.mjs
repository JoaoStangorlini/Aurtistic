// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';

import {
  STUDIO_RECOVERY_DB_NAME,
  STUDIO_RECOVERY_STORES,
  StudioRecoveryQuotaError,
  isStudioRecoveryQuotaError,
  enqueueStudioVoiceBinaryJob,
  listStudioVoiceBinaryJobs,
  rehydrateVoiceJobBlob,
  drainStudioVoiceBinaryQueue,
  listStudioEdgeSyncJobs,
  wipeUserStudioLocalRecovery,
  wipeAllStudioLocalRecovery,
} from '../packages/studio-core/src/lib/studio-local-recovery.ts';

console.log('======================================================================');
console.log('TESTES WAVE 0: FILA BINÁRIA DE VOZ (BLOB/ARRAYBUFFER, ZERO BASE64, QUOTA)');
console.log('======================================================================\n');

function createInMemoryIndexedDB({ simulateQuotaOnPut = false } = {}) {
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

  const factory = {
    _databases: databases,
    _simulateQuotaOnPut: simulateQuotaOnPut,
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
          transaction(storeNames) {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            let abortedWithError = null;
            const tx = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore(storeName) {
                if (!names.includes(storeName)) {
                  throw new Error(`Store ${storeName} fora da transação`);
                }
                const storeState = dbState.stores.get(storeName);
                return {
                  get(key) {
                    return makeReq((r) => {
                      const val = storeState.data.get(String(key));
                      r.result = val !== undefined ? structuredClone(val) : undefined;
                      if (typeof r.onsuccess === 'function') r.onsuccess({ target: r });
                    });
                  },
                  put(value) {
                    if (
                      factory._simulateQuotaOnPut &&
                      storeName === STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE
                    ) {
                      abortedWithError = new DOMException('Quota exceeded', 'QuotaExceededError');
                      tx.error = abortedWithError;
                      return makeReq((r) => {
                        r.error = abortedWithError;
                        if (typeof r.onerror === 'function') r.onerror({ target: r });
                      });
                    }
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
                    return {
                      getAll(query) {
                        return makeReq((r) => {
                          const target = JSON.stringify(query);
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
                          const target = JSON.stringify(query);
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
                if (abortedWithError) {
                  if (typeof tx.onerror === 'function') tx.onerror({ target: tx });
                } else if (typeof tx.oncomplete === 'function') {
                  tx.oncomplete({ target: tx });
                }
              });
            });
            return tx;
          },
          close() {},
        };

        req.result = dbHandle;
        if (needsUpgrade && typeof req.onupgradeneeded === 'function') {
          req.onupgradeneeded({ target: req });
        }
        if (typeof req.onsuccess === 'function') {
          req.onsuccess({ target: req });
        }
      });
    },
    deleteDatabase(name) {
      return makeReq((req) => {
        databases.delete(name);
        if (typeof req.onsuccess === 'function') req.onsuccess({ target: req });
      });
    },
  };

  return factory;
}

const deps = {
  indexedDB: createInMemoryIndexedDB(),
  crypto: globalThis.crypto,
};

// 1. Enfileira Blob binário real (Ogg/WebM simulado) sem base64
const rawBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x99, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81]);
const audioBlob = new Blob([rawBytes], { type: 'audio/webm;codecs=opus' });

const job1 = await enqueueStudioVoiceBinaryJob(
  {
    userId: 'user-a',
    projectId: 'proj-1',
    audioData: audioBlob,
    metadata: {
      relativePath: '03-Comunicacao/Videos/Brutos/locucoes/voz-1.webm',
      fileName: 'voz-1.webm',
      mimeType: 'audio/webm;codecs=opus',
      durationSec: 4.5,
      clipId: 'voice-clip-1',
      trackId: 'A1',
      orgSlug: 'labdiv',
    },
  },
  deps
);

assert.equal(job1.metadata.byteLength, rawBytes.byteLength);
assert.ok(job1.audioBytes instanceof ArrayBuffer);
assert.deepEqual(new Uint8Array(job1.audioBytes), rawBytes);

// Confirma que no banco IDB está salvo como ArrayBuffer cifrado (zero string base64)
const dbState = deps.indexedDB._databases.get(STUDIO_RECOVERY_DB_NAME);
const queueStore = dbState.stores.get(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE);
const storedRec = queueStore.data.get(job1.jobId);
assert.equal(storedRec.payloadKind, 'binary_voice_v1');
assert.ok(storedRec.audioCiphertext instanceof ArrayBuffer);
assert.equal(typeof storedRec.audioCiphertext, 'object');
assert.equal(storedRec.byteLength, rawBytes.byteLength);

// 2. Particionamento por userId: user-b não vê nem decifra jobs de user-a
const jobsUserB = await listStudioVoiceBinaryJobs('user-b', undefined, deps);
assert.equal(jobsUserB.length, 0);

const jobsUserA = await listStudioVoiceBinaryJobs('user-a', 'proj-1', deps);
assert.equal(jobsUserA.length, 1);
assert.equal(jobsUserA[0].jobId, job1.jobId);
assert.deepEqual(new Uint8Array(jobsUserA[0].audioBytes), rawBytes);

// listStudioEdgeSyncJobs JSON padrão ignora jobs binários sem falhar
const jsonJobsUserA = await listStudioEdgeSyncJobs('user-a', deps);
assert.equal(jsonJobsUserA.length, 0);

// 3. Reidratação de Blob intacta
const rehydrated = rehydrateVoiceJobBlob(jobsUserA[0]);
assert.equal(rehydrated.type, 'audio/webm;codecs=opus');
assert.deepEqual(new Uint8Array(await rehydrated.arrayBuffer()), rawBytes);

// 4. Dreno com erro 503 transitório e depois sucesso
const retryRes = await drainStudioVoiceBinaryQueue({
  userId: 'user-a',
  projectId: 'proj-1',
  nowMs: Date.now() + 10_000,
  executeJob: async () => ({ ok: false, retryable: true, error: 'Edge 503 offline' }),
  deps,
});
assert.equal(retryRes.syncedCount, 0);
assert.equal(retryRes.remainingCount, 1);
assert.equal(retryRes.hitRetryableError, true);

const okRes = await drainStudioVoiceBinaryQueue({
  userId: 'user-a',
  projectId: 'proj-1',
  forceAll: true,
  executeJob: async (j) => {
    assert.equal(j.metadata.fileName, 'voz-1.webm');
    assert.deepEqual(new Uint8Array(j.audioBytes), rawBytes);
    return { ok: true };
  },
  deps,
});
assert.equal(okRes.syncedCount, 1);
assert.equal(okRes.remainingCount, 0);

// 5. Tratamento explícito de QuotaExceededError
deps.indexedDB._simulateQuotaOnPut = true;
await assert.rejects(
  () =>
    enqueueStudioVoiceBinaryJob(
      {
        userId: 'user-a',
        projectId: 'proj-1',
        audioData: new ArrayBuffer(64),
        metadata: {
          relativePath: 'locucoes/voz-quota.webm',
          fileName: 'voz-quota.webm',
          mimeType: 'audio/webm',
          durationSec: 2,
        },
      },
      deps
    ),
  (err) => {
    assert.ok(err instanceof StudioRecoveryQuotaError);
    assert.equal(err.code, 'QUOTA_EXCEEDED');
    assert.equal(isStudioRecoveryQuotaError(err), true);
    return true;
  }
);
deps.indexedDB._simulateQuotaOnPut = false;

// 6. Wipe por usuário e wipe total
await enqueueStudioVoiceBinaryJob(
  {
    userId: 'user-a',
    projectId: 'proj-1',
    audioData: new ArrayBuffer(16),
    metadata: {
      relativePath: 'locucoes/voz-wipe.webm',
      fileName: 'voz-wipe.webm',
      mimeType: 'audio/webm',
      durationSec: 1,
    },
  },
  deps
);
await wipeUserStudioLocalRecovery('user-a', deps);
assert.equal((await listStudioVoiceBinaryJobs('user-a', undefined, deps)).length, 0);
await wipeAllStudioLocalRecovery(deps);

console.log('✅ Fila binária de voz (Blob/ArrayBuffer, zero base64, userId scope, QuotaExceededError e wipe) OK!');
