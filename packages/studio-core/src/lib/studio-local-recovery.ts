// Este programa é um software livre (Licença AGPLv3)
// ARQUIVO: src/lib/studio/studio-local-recovery.ts
// Autosave & Recovery local cifrado (V3-Q14):
// - IndexedDB dedicado `aurtistic_studio_recovery_v1` com 3 stores: `keys`, `snapshots`, `edge_sync_queue`.
// - `CryptoKey` AES-GCM 256-bit com `extractable: false` persistida via structured clone na store `keys`
//   (sobrevive a crash/reload do navegador sem jamais expor os bytes brutos da chave).
// - Snapshots e fila offline escopados por `(userId, projectId)` com AAD vinculado ao escopo.
// - Wipe total obrigatório (`wipeAllStudioLocalRecovery`) conectado ao logout e troca de conta.

export const STUDIO_RECOVERY_DB_NAME = 'aurtistic_studio_recovery_v1';
export const STUDIO_RECOVERY_DB_VERSION = 1;

export const STUDIO_RECOVERY_STORES = {
  KEYS: 'keys',
  SNAPSHOTS: 'snapshots',
  EDGE_SYNC_QUEUE: 'edge_sync_queue',
} as const;

export type StudioRecoverySnapshotKind =
  | 'methodology'
  | 'document'
  | 'canvas'
  | 'video_timeline'
  | 'hub_post';

export interface StudioRecoveryDeps {
  indexedDB?: IDBFactory;
  crypto?: Crypto;
}

export interface StudioRecoveryKeyRecord {
  keyId: string;
  userId: string;
  cryptoKey: CryptoKey;
  algorithm: 'AES-GCM';
  keyLength: 256;
  createdAt: number;
  updatedAt: number;
}

export interface StudioEncryptedSnapshotRecord {
  snapshotKey: string;
  userId: string;
  projectId: string;
  kind: StudioRecoverySnapshotKind;
  keyId: string;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  baseVersion: number | null;
  updatedAt: number;
  schemaVersion: 1;
}

export interface StudioRecoverySnapshot<T = unknown> {
  snapshotKey: string;
  userId: string;
  projectId: string;
  kind: StudioRecoverySnapshotKind;
  payload: T;
  baseVersion: number | null;
  updatedAt: number;
}

export interface StudioEncryptedEdgeSyncRecord {
  jobId: string;
  userId: string;
  projectId: string;
  action: string;
  keyId: string;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  attempts: number;
  nextRetryAt: number;
  createdAt: number;
  updatedAt: number;
  lastError: string | null;
  schemaVersion: 1;
}

export interface StudioEdgeSyncJob<T = unknown> {
  jobId: string;
  userId: string;
  projectId: string;
  action: string;
  payload: T;
  attempts: number;
  nextRetryAt: number;
  createdAt: number;
  updatedAt: number;
  lastError: string | null;
}

export interface StudioBinaryVoiceMetadata {
  relativePath: string;
  fileName: string;
  mimeType: string;
  byteLength: number;
  durationSec: number;
  clipId?: string;
  trackId?: string;
  orgSlug?: string;
}

export interface StudioEncryptedBinaryEdgeSyncRecord {
  jobId: string;
  userId: string;
  projectId: string;
  action: 'upload_voice_audio';
  payloadKind: 'binary_voice_v1';
  keyId: string;
  metadataIv: Uint8Array;
  metadataCiphertext: ArrayBuffer;
  audioIv: Uint8Array;
  audioCiphertext: ArrayBuffer;
  byteLength: number;
  attempts: number;
  nextRetryAt: number;
  createdAt: number;
  updatedAt: number;
  lastError: string | null;
  schemaVersion: 1;
}

export interface StudioBinaryVoiceJob {
  jobId: string;
  userId: string;
  projectId: string;
  action: 'upload_voice_audio';
  metadata: StudioBinaryVoiceMetadata;
  audioBytes: ArrayBuffer;
  attempts: number;
  nextRetryAt: number;
  createdAt: number;
  updatedAt: number;
  lastError: string | null;
}

export class StudioRecoveryQuotaError extends Error {
  readonly code = 'QUOTA_EXCEEDED' as const;
  constructor(message = 'Espaço local do navegador esgotado ao gravar recuperação/áudio offline.') {
    super(message);
    this.name = 'StudioRecoveryQuotaError';
  }
}

export function isStudioRecoveryQuotaError(err: unknown): boolean {
  if (err instanceof StudioRecoveryQuotaError) return true;
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  if (e.code === 22 || e.code === 1014) return true;
  return typeof e.message === 'string' && /quota/i.test(e.message);
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** Rastreia conexões abertas para fechamento imediato no wipe/logout sem `onblocked`. */
const activeDatabases = new Set<IDBDatabase>();

function resolveIndexedDB(deps?: StudioRecoveryDeps): IDBFactory | null {
  if (deps?.indexedDB) return deps.indexedDB;
  if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
    return globalThis.indexedDB;
  }
  return null;
}

function resolveCrypto(deps?: StudioRecoveryDeps): Crypto | null {
  if (deps?.crypto) return deps.crypto;
  if (typeof globalThis !== 'undefined' && 'crypto' in globalThis && globalThis.crypto) {
    return globalThis.crypto;
  }
  return null;
}

export function buildRecoveryKeyId(userId: string): string {
  const cleanUser = String(userId || '').trim();
  if (!cleanUser) {
    throw new Error('userId obrigatório para escopo de chave do recovery.');
  }
  return `user:${cleanUser}`;
}

export function buildRecoverySnapshotKey(
  userId: string,
  projectId: string,
  kind: StudioRecoverySnapshotKind
): string {
  const cleanUser = String(userId || '').trim();
  const cleanProject = String(projectId || '').trim();
  if (!cleanUser || !cleanProject) {
    throw new Error('userId e projectId são obrigatórios para escopo do snapshot.');
  }
  return `${cleanUser}::${cleanProject}::${kind}`;
}

function buildScopeAad(scopeTag: string): Uint8Array<ArrayBuffer> {
  const encoded = textEncoder.encode(`aurtistic:studio:recovery:v1:${scopeTag}`);
  const buffer = new ArrayBuffer(encoded.byteLength);
  const view = new Uint8Array(buffer);
  view.set(encoded);
  return view;
}

function toArrayBufferCopy(data: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (data instanceof Uint8Array) {
    const out = new ArrayBuffer(data.byteLength);
    new Uint8Array(out).set(data);
    return out;
  }
  return data.slice(0);
}

function toUint8ArrayCopy(data: ArrayBuffer | Uint8Array): Uint8Array<ArrayBuffer> {
  const buf = toArrayBufferCopy(data);
  return new Uint8Array(buf);
}

function idbRequestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erro em operação IndexedDB'));
  });
}

function idbTransactionComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Erro na transação IndexedDB'));
    tx.onabort = () => reject(tx.error || new Error('Transação IndexedDB abortada'));
  });
}

function openRecoveryDb(deps?: StudioRecoveryDeps): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const idb = resolveIndexedDB(deps);
    if (!idb) {
      reject(new Error('IndexedDB indisponível neste ambiente.'));
      return;
    }

    const req = idb.open(STUDIO_RECOVERY_DB_NAME, STUDIO_RECOVERY_DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains(STUDIO_RECOVERY_STORES.KEYS)) {
        const keyStore = db.createObjectStore(STUDIO_RECOVERY_STORES.KEYS, { keyPath: 'keyId' });
        keyStore.createIndex('by_user', 'userId', { unique: true });
      }

      if (!db.objectStoreNames.contains(STUDIO_RECOVERY_STORES.SNAPSHOTS)) {
        const snapStore = db.createObjectStore(STUDIO_RECOVERY_STORES.SNAPSHOTS, {
          keyPath: 'snapshotKey',
        });
        snapStore.createIndex('by_user', 'userId', { unique: false });
        snapStore.createIndex('by_user_project', ['userId', 'projectId'], { unique: false });
      }

      if (!db.objectStoreNames.contains(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE)) {
        const queueStore = db.createObjectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE, {
          keyPath: 'jobId',
        });
        queueStore.createIndex('by_user', 'userId', { unique: false });
        queueStore.createIndex('by_user_project', ['userId', 'projectId'], { unique: false });
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      activeDatabases.add(db);
      db.onversionchange = () => {
        activeDatabases.delete(db);
        try {
          db.close();
        } catch {}
      };
      resolve(db);
    };

    req.onerror = () => {
      reject(req.error || new Error('Falha ao abrir banco IndexedDB do recovery do Studio.'));
    };
  });
}

function closeDbQuietly(db: IDBDatabase | null): void {
  if (!db) return;
  activeDatabases.delete(db);
  try {
    db.close();
  } catch {}
}

/**
 * Obtém ou gera a `CryptoKey` AES-GCM 256-bit do usuário com `extractable: false`,
 * persistida via structured clone na store `keys` do IndexedDB para sobreviver a crash/reload.
 */
export async function getOrCreateUserRecoveryKey(
  userId: string,
  deps?: StudioRecoveryDeps
): Promise<CryptoKey> {
  const cryptoApi = resolveCrypto(deps);
  if (!cryptoApi?.subtle) {
    throw new Error('WebCrypto AES-GCM indisponível neste ambiente.');
  }

  const keyId = buildRecoveryKeyId(userId);
  const db = await openRecoveryDb(deps);

  try {
    const readTx = db.transaction(STUDIO_RECOVERY_STORES.KEYS, 'readonly');
    const existing = (await idbRequestToPromise(
      readTx.objectStore(STUDIO_RECOVERY_STORES.KEYS).get(keyId)
    )) as StudioRecoveryKeyRecord | undefined;

    if (
      existing?.cryptoKey &&
      existing.userId === userId &&
      existing.cryptoKey.extractable === false
    ) {
      return existing.cryptoKey;
    }

    // Gera chave AES-GCM 256-bit estritamente não exportável (extractable: false)
    const cryptoKey = await cryptoApi.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );

    const now = Date.now();
    const record: StudioRecoveryKeyRecord = {
      keyId,
      userId,
      cryptoKey,
      algorithm: 'AES-GCM',
      keyLength: 256,
      createdAt: now,
      updatedAt: now,
    };

    const writeTx = db.transaction(STUDIO_RECOVERY_STORES.KEYS, 'readwrite');
    writeTx.objectStore(STUDIO_RECOVERY_STORES.KEYS).put(record);
    await idbTransactionComplete(writeTx);

    return cryptoKey;
  } finally {
    closeDbQuietly(db);
  }
}

async function readExistingUserRecoveryKey(
  db: IDBDatabase,
  userId: string
): Promise<CryptoKey | null> {
  const keyId = buildRecoveryKeyId(userId);
  const tx = db.transaction(STUDIO_RECOVERY_STORES.KEYS, 'readonly');
  const existing = (await idbRequestToPromise(
    tx.objectStore(STUDIO_RECOVERY_STORES.KEYS).get(keyId)
  )) as StudioRecoveryKeyRecord | undefined;

  if (existing?.cryptoKey && existing.userId === userId && existing.cryptoKey.extractable === false) {
    return existing.cryptoKey;
  }
  return null;
}

async function encryptJsonPayload(
  cryptoApi: Crypto,
  cryptoKey: CryptoKey,
  payload: unknown,
  scopeTag: string
): Promise<{ iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer }> {
  const ivBuffer = new ArrayBuffer(12);
  const iv = new Uint8Array(ivBuffer);
  cryptoApi.getRandomValues(iv);

  const encoded = textEncoder.encode(JSON.stringify(payload));
  const plaintextBuffer = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(plaintextBuffer).set(encoded);

  const aad = buildScopeAad(scopeTag);
  const ciphertext = await cryptoApi.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    cryptoKey,
    plaintextBuffer
  );

  return { iv, ciphertext };
}

async function decryptJsonPayload<T>(
  cryptoApi: Crypto,
  cryptoKey: CryptoKey,
  iv: Uint8Array | ArrayBuffer,
  ciphertext: ArrayBuffer | Uint8Array,
  scopeTag: string
): Promise<T> {
  const aad = buildScopeAad(scopeTag);
  const decrypted = await cryptoApi.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toUint8ArrayCopy(iv),
      additionalData: aad,
    },
    cryptoKey,
    toArrayBufferCopy(ciphertext)
  );
  const jsonText = textDecoder.decode(new Uint8Array(decrypted));
  return JSON.parse(jsonText) as T;
}

async function encryptBinaryPayload(
  cryptoApi: Crypto,
  cryptoKey: CryptoKey,
  rawBytes: ArrayBuffer | Uint8Array,
  scopeTag: string
): Promise<{ iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer }> {
  const ivBuffer = new ArrayBuffer(12);
  const iv = new Uint8Array(ivBuffer);
  cryptoApi.getRandomValues(iv);

  const plaintextBuffer = toArrayBufferCopy(rawBytes);
  const aad = buildScopeAad(scopeTag);
  const ciphertext = await cryptoApi.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    cryptoKey,
    plaintextBuffer
  );

  return { iv, ciphertext };
}

async function decryptBinaryPayload(
  cryptoApi: Crypto,
  cryptoKey: CryptoKey,
  iv: Uint8Array | ArrayBuffer,
  ciphertext: ArrayBuffer | Uint8Array,
  scopeTag: string
): Promise<ArrayBuffer> {
  const aad = buildScopeAad(scopeTag);
  return cryptoApi.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toUint8ArrayCopy(iv),
      additionalData: aad,
    },
    cryptoKey,
    toArrayBufferCopy(ciphertext)
  );
}

/**
 * Grava um snapshot cifrado AES-GCM escopado por `(userId, projectId, kind)`.
 * Nenhum conteúdo em texto claro é persistido na store `snapshots`.
 */
export async function saveStudioRecoverySnapshot<T>(
  params: {
    userId: string;
    projectId: string;
    kind: StudioRecoverySnapshotKind;
    payload: T;
    baseVersion?: number | null;
  },
  deps?: StudioRecoveryDeps
): Promise<{ snapshotKey: string; updatedAt: number }> {
  const cryptoApi = resolveCrypto(deps);
  if (!cryptoApi?.subtle) {
    throw new Error('WebCrypto AES-GCM indisponível para salvar snapshot.');
  }

  const snapshotKey = buildRecoverySnapshotKey(params.userId, params.projectId, params.kind);
  const keyId = buildRecoveryKeyId(params.userId);
  const cryptoKey = await getOrCreateUserRecoveryKey(params.userId, deps);
  const { iv, ciphertext } = await encryptJsonPayload(
    cryptoApi,
    cryptoKey,
    params.payload,
    `snapshot:${snapshotKey}`
  );

  const updatedAt = Date.now();
  const record: StudioEncryptedSnapshotRecord = {
    snapshotKey,
    userId: params.userId,
    projectId: params.projectId,
    kind: params.kind,
    keyId,
    iv,
    ciphertext,
    baseVersion: params.baseVersion ?? null,
    updatedAt,
    schemaVersion: 1,
  };

  const db = await openRecoveryDb(deps);
  try {
    const tx = db.transaction(STUDIO_RECOVERY_STORES.SNAPSHOTS, 'readwrite');
    tx.objectStore(STUDIO_RECOVERY_STORES.SNAPSHOTS).put(record);
    await idbTransactionComplete(tx);
    return { snapshotKey, updatedAt };
  } finally {
    closeDbQuietly(db);
  }
}

/**
 * Lê e decifra um snapshot escopado por `(userId, projectId, kind)`.
 * Retorna `null` se não existir, se pertencer a outro usuário ou se a autenticação AES-GCM falhar.
 */
export async function loadStudioRecoverySnapshot<T = unknown>(
  params: {
    userId: string;
    projectId: string;
    kind: StudioRecoverySnapshotKind;
  },
  deps?: StudioRecoveryDeps
): Promise<StudioRecoverySnapshot<T> | null> {
  const cryptoApi = resolveCrypto(deps);
  if (!cryptoApi?.subtle) return null;

  const snapshotKey = buildRecoverySnapshotKey(params.userId, params.projectId, params.kind);
  const db = await openRecoveryDb(deps);
  try {
    const tx = db.transaction(STUDIO_RECOVERY_STORES.SNAPSHOTS, 'readonly');
    const record = (await idbRequestToPromise(
      tx.objectStore(STUDIO_RECOVERY_STORES.SNAPSHOTS).get(snapshotKey)
    )) as StudioEncryptedSnapshotRecord | undefined;

    if (!record || record.userId !== params.userId || record.projectId !== params.projectId) {
      return null;
    }

    const cryptoKey = await readExistingUserRecoveryKey(db, params.userId);
    if (!cryptoKey) return null;

    const payload = await decryptJsonPayload<T>(
      cryptoApi,
      cryptoKey,
      record.iv,
      record.ciphertext,
      `snapshot:${snapshotKey}`
    );

    return {
      snapshotKey: record.snapshotKey,
      userId: record.userId,
      projectId: record.projectId,
      kind: record.kind,
      payload,
      baseVersion: record.baseVersion,
      updatedAt: record.updatedAt,
    };
  } catch {
    return null;
  } finally {
    closeDbQuietly(db);
  }
}

/**
 * Remove um snapshot específico (ex.: após sync confirmado com o Postgres).
 */
export async function deleteStudioRecoverySnapshot(
  params: {
    userId: string;
    projectId: string;
    kind: StudioRecoverySnapshotKind;
  },
  deps?: StudioRecoveryDeps
): Promise<void> {
  const snapshotKey = buildRecoverySnapshotKey(params.userId, params.projectId, params.kind);
  const db = await openRecoveryDb(deps);
  try {
    const tx = db.transaction(STUDIO_RECOVERY_STORES.SNAPSHOTS, 'readwrite');
    tx.objectStore(STUDIO_RECOVERY_STORES.SNAPSHOTS).delete(snapshotKey);
    await idbTransactionComplete(tx);
  } finally {
    closeDbQuietly(db);
  }
}

/**
 * Lista todos os snapshots decifráveis de um usuário (opcionalmente filtrados por projeto).
 */
export async function listUserStudioRecoverySnapshots<T = unknown>(
  userId: string,
  projectId?: string,
  deps?: StudioRecoveryDeps
): Promise<StudioRecoverySnapshot<T>[]> {
  const cryptoApi = resolveCrypto(deps);
  if (!cryptoApi?.subtle) return [];

  const cleanUser = String(userId || '').trim();
  if (!cleanUser) return [];

  const db = await openRecoveryDb(deps);
  try {
    const cryptoKey = await readExistingUserRecoveryKey(db, cleanUser);
    if (!cryptoKey) return [];

    const tx = db.transaction(STUDIO_RECOVERY_STORES.SNAPSHOTS, 'readonly');
    const store = tx.objectStore(STUDIO_RECOVERY_STORES.SNAPSHOTS);
    const records = (await idbRequestToPromise(
      projectId
        ? store.index('by_user_project').getAll([cleanUser, projectId])
        : store.index('by_user').getAll(cleanUser)
    )) as StudioEncryptedSnapshotRecord[];

    const out: StudioRecoverySnapshot<T>[] = [];
    for (const record of records || []) {
      if (record.userId !== cleanUser) continue;
      try {
        const payload = await decryptJsonPayload<T>(
          cryptoApi,
          cryptoKey,
          record.iv,
          record.ciphertext,
          `snapshot:${record.snapshotKey}`
        );
        out.push({
          snapshotKey: record.snapshotKey,
          userId: record.userId,
          projectId: record.projectId,
          kind: record.kind,
          payload,
          baseVersion: record.baseVersion,
          updatedAt: record.updatedAt,
        });
      } catch {
        // Ignora registro corrompido ou incompatível sem vazar erro
      }
    }

    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  } finally {
    closeDbQuietly(db);
  }
}

/**
 * Enfileira um job offline cifrado na store `edge_sync_queue` (V3-Q1 / M6).
 */
export async function enqueueStudioEdgeSyncJob<T>(
  params: {
    userId: string;
    projectId: string;
    action: string;
    payload: T;
    jobId?: string;
    nextRetryAt?: number;
  },
  deps?: StudioRecoveryDeps
): Promise<StudioEdgeSyncJob<T>> {
  const cryptoApi = resolveCrypto(deps);
  if (!cryptoApi?.subtle) {
    throw new Error('WebCrypto AES-GCM indisponível para enfileirar job offline.');
  }

  const cleanUser = String(params.userId || '').trim();
  const cleanProject = String(params.projectId || '').trim();
  if (!cleanUser || !cleanProject) {
    throw new Error('userId e projectId são obrigatórios para enfileirar job offline.');
  }

  const jobId =
    params.jobId ||
    (typeof cryptoApi.randomUUID === 'function'
      ? cryptoApi.randomUUID()
      : `job_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);

  const keyId = buildRecoveryKeyId(cleanUser);
  const cryptoKey = await getOrCreateUserRecoveryKey(cleanUser, deps);
  const { iv, ciphertext } = await encryptJsonPayload(
    cryptoApi,
    cryptoKey,
    params.payload,
    `edge_job:${cleanUser}:${cleanProject}:${jobId}`
  );

  const now = Date.now();
  const nextRetryAt = params.nextRetryAt ?? now;

  const record: StudioEncryptedEdgeSyncRecord = {
    jobId,
    userId: cleanUser,
    projectId: cleanProject,
    action: params.action,
    keyId,
    iv,
    ciphertext,
    attempts: 0,
    nextRetryAt,
    createdAt: now,
    updatedAt: now,
    lastError: null,
    schemaVersion: 1,
  };

  const db = await openRecoveryDb(deps);
  try {
    const tx = db.transaction(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE, 'readwrite');
    tx.objectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE).put(record);
    await idbTransactionComplete(tx);

    return {
      jobId,
      userId: cleanUser,
      projectId: cleanProject,
      action: params.action,
      payload: params.payload,
      attempts: 0,
      nextRetryAt,
      createdAt: now,
      updatedAt: now,
      lastError: null,
    };
  } finally {
    closeDbQuietly(db);
  }
}

/**
 * Lista e decifra jobs pendentes na fila `edge_sync_queue` para um usuário.
 */
export async function listStudioEdgeSyncJobs<T = unknown>(
  userId: string,
  deps?: StudioRecoveryDeps
): Promise<StudioEdgeSyncJob<T>[]> {
  const cryptoApi = resolveCrypto(deps);
  if (!cryptoApi?.subtle) return [];

  const cleanUser = String(userId || '').trim();
  if (!cleanUser) return [];

  const db = await openRecoveryDb(deps);
  try {
    const cryptoKey = await readExistingUserRecoveryKey(db, cleanUser);
    if (!cryptoKey) return [];

    const tx = db.transaction(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE, 'readonly');
    const records = (await idbRequestToPromise(
      tx.objectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE).index('by_user').getAll(cleanUser)
    )) as StudioEncryptedEdgeSyncRecord[];

    const out: StudioEdgeSyncJob<T>[] = [];
    for (const rec of records || []) {
      if (rec.userId !== cleanUser) continue;
      if ((rec as unknown as { payloadKind?: string }).payloadKind === 'binary_voice_v1') continue;
      try {
        const payload = await decryptJsonPayload<T>(
          cryptoApi,
          cryptoKey,
          rec.iv,
          rec.ciphertext,
          `edge_job:${rec.userId}:${rec.projectId}:${rec.jobId}`
        );
        out.push({
          jobId: rec.jobId,
          userId: rec.userId,
          projectId: rec.projectId,
          action: rec.action,
          payload,
          attempts: rec.attempts,
          nextRetryAt: rec.nextRetryAt,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          lastError: rec.lastError,
        });
      } catch {
        // Ignora job indecifrável
      }
    }

    return out.sort((a, b) => a.createdAt - b.createdAt);
  } finally {
    closeDbQuietly(db);
  }
}

export async function removeStudioEdgeSyncJob(
  jobId: string,
  deps?: StudioRecoveryDeps
): Promise<void> {
  const db = await openRecoveryDb(deps);
  try {
    const tx = db.transaction(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE, 'readwrite');
    tx.objectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE).delete(jobId);
    await idbTransactionComplete(tx);
  } finally {
    closeDbQuietly(db);
  }
}

async function extractBinaryAudioBuffer(audioData: Blob | ArrayBuffer | Uint8Array): Promise<ArrayBuffer> {
  if (audioData instanceof ArrayBuffer) {
    return audioData.slice(0);
  }
  if (audioData instanceof Uint8Array) {
    return toArrayBufferCopy(audioData);
  }
  if (typeof Blob !== 'undefined' && audioData instanceof Blob) {
    return audioData.arrayBuffer();
  }
  if (audioData && typeof (audioData as { arrayBuffer?: () => Promise<ArrayBuffer> }).arrayBuffer === 'function') {
    return (audioData as { arrayBuffer: () => Promise<ArrayBuffer> }).arrayBuffer();
  }
  throw new Error('Formato de áudio binário inválido para fila offline.');
}

/**
 * Enfileira uma gravação de voz (`Blob` / `ArrayBuffer` / `Uint8Array`) cifrada em AES-GCM
 * diretamente em bytes binários na store `edge_sync_queue` (zero `base64` em RAM).
 * Particionada estritamente por `userId`, com tratamento explícito de `QuotaExceededError`.
 */
export async function enqueueStudioVoiceBinaryJob(
  params: {
    userId: string;
    projectId: string;
    audioData: Blob | ArrayBuffer | Uint8Array;
    metadata: Omit<StudioBinaryVoiceMetadata, 'byteLength'>;
    jobId?: string;
    nextRetryAt?: number;
  },
  deps?: StudioRecoveryDeps
): Promise<StudioBinaryVoiceJob> {
  const cryptoApi = resolveCrypto(deps);
  if (!cryptoApi?.subtle) {
    throw new Error('WebCrypto AES-GCM indisponível para enfileirar áudio offline.');
  }

  const cleanUser = String(params.userId || '').trim();
  const cleanProject = String(params.projectId || '').trim();
  if (!cleanUser || !cleanProject) {
    throw new Error('userId e projectId são obrigatórios para enfileirar áudio offline.');
  }

  const audioBytes = await extractBinaryAudioBuffer(params.audioData);
  const metadata: StudioBinaryVoiceMetadata = {
    ...params.metadata,
    byteLength: audioBytes.byteLength,
  };

  const jobId =
    params.jobId ||
    (typeof cryptoApi.randomUUID === 'function'
      ? cryptoApi.randomUUID()
      : `voice_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);

  const keyId = buildRecoveryKeyId(cleanUser);
  const cryptoKey = await getOrCreateUserRecoveryKey(cleanUser, deps);
  const aadMetaTag = `voice_meta:${cleanUser}:${cleanProject}:${jobId}`;
  const aadAudioTag = `voice_bytes:${cleanUser}:${cleanProject}:${jobId}`;

  const [{ iv: metadataIv, ciphertext: metadataCiphertext }, { iv: audioIv, ciphertext: audioCiphertext }] =
    await Promise.all([
      encryptJsonPayload(cryptoApi, cryptoKey, metadata, aadMetaTag),
      encryptBinaryPayload(cryptoApi, cryptoKey, audioBytes, aadAudioTag),
    ]);

  const now = Date.now();
  const nextRetryAt = params.nextRetryAt ?? now;

  const record: StudioEncryptedBinaryEdgeSyncRecord = {
    jobId,
    userId: cleanUser,
    projectId: cleanProject,
    action: 'upload_voice_audio',
    payloadKind: 'binary_voice_v1',
    keyId,
    metadataIv,
    metadataCiphertext,
    audioIv,
    audioCiphertext,
    byteLength: audioBytes.byteLength,
    attempts: 0,
    nextRetryAt,
    createdAt: now,
    updatedAt: now,
    lastError: null,
    schemaVersion: 1,
  };

  const db = await openRecoveryDb(deps);
  try {
    const tx = db.transaction(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE, 'readwrite');
    tx.objectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE).put(record);
    await idbTransactionComplete(tx);

    return {
      jobId,
      userId: cleanUser,
      projectId: cleanProject,
      action: 'upload_voice_audio',
      metadata,
      audioBytes,
      attempts: 0,
      nextRetryAt,
      createdAt: now,
      updatedAt: now,
      lastError: null,
    };
  } catch (err) {
    if (isStudioRecoveryQuotaError(err)) {
      throw new StudioRecoveryQuotaError(
        `Espaço local insuficiente para armazenar gravação de voz offline (${Math.ceil(audioBytes.byteLength / 1024)} KB).`
      );
    }
    throw err;
  } finally {
    closeDbQuietly(db);
  }
}

/**
 * Lista e decifra jobs binários de voz pendentes para um `userId` específico (escopo isolado).
 */
export async function listStudioVoiceBinaryJobs(
  userId: string,
  projectId?: string,
  deps?: StudioRecoveryDeps
): Promise<StudioBinaryVoiceJob[]> {
  const cryptoApi = resolveCrypto(deps);
  if (!cryptoApi?.subtle) return [];

  const cleanUser = String(userId || '').trim();
  const cleanProject = projectId ? String(projectId).trim() : null;
  if (!cleanUser) return [];

  const db = await openRecoveryDb(deps);
  try {
    const cryptoKey = await readExistingUserRecoveryKey(db, cleanUser);
    if (!cryptoKey) return [];

    const tx = db.transaction(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE, 'readonly');
    const records = (await idbRequestToPromise(
      tx.objectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE).index('by_user').getAll(cleanUser)
    )) as Array<StudioEncryptedEdgeSyncRecord | StudioEncryptedBinaryEdgeSyncRecord>;

    const out: StudioBinaryVoiceJob[] = [];
    for (const rawRec of records || []) {
      if (rawRec.userId !== cleanUser) continue;
      if ((rawRec as StudioEncryptedBinaryEdgeSyncRecord).payloadKind !== 'binary_voice_v1') continue;
      const rec = rawRec as StudioEncryptedBinaryEdgeSyncRecord;
      if (cleanProject && rec.projectId !== cleanProject) continue;

      try {
        const [metadata, audioBytes] = await Promise.all([
          decryptJsonPayload<StudioBinaryVoiceMetadata>(
            cryptoApi,
            cryptoKey,
            rec.metadataIv,
            rec.metadataCiphertext,
            `voice_meta:${rec.userId}:${rec.projectId}:${rec.jobId}`
          ),
          decryptBinaryPayload(
            cryptoApi,
            cryptoKey,
            rec.audioIv,
            rec.audioCiphertext,
            `voice_bytes:${rec.userId}:${rec.projectId}:${rec.jobId}`
          ),
        ]);

        out.push({
          jobId: rec.jobId,
          userId: rec.userId,
          projectId: rec.projectId,
          action: 'upload_voice_audio',
          metadata,
          audioBytes,
          attempts: rec.attempts,
          nextRetryAt: rec.nextRetryAt,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          lastError: rec.lastError,
        });
      } catch {
        // Ignora job indecifrável ou com escopo divergente
      }
    }

    return out.sort((a, b) => a.createdAt - b.createdAt);
  } finally {
    closeDbQuietly(db);
  }
}

export function rehydrateVoiceJobBlob(job: Pick<StudioBinaryVoiceJob, 'audioBytes' | 'metadata'>): Blob {
  return new Blob([job.audioBytes], { type: job.metadata.mimeType || 'audio/webm' });
}

export async function drainStudioVoiceBinaryQueue(input: {
  userId: string;
  projectId?: string;
  executeJob: (
    job: StudioBinaryVoiceJob
  ) => Promise<{ ok: boolean; retryable?: boolean; error?: string }>;
  forceAll?: boolean;
  nowMs?: number;
  deps?: StudioRecoveryDeps;
}): Promise<{
  syncedCount: number;
  remainingCount: number;
  hitRetryableError: boolean;
  nextRetryAt: number | null;
}> {
  const now = input.nowMs ?? Date.now();
  const scoped = await listStudioVoiceBinaryJobs(input.userId, input.projectId, input.deps);

  let syncedCount = 0;
  let hitRetryableError = false;
  let earliestNextRetry: number | null = null;

  for (const job of scoped) {
    if (!input.forceAll && job.nextRetryAt > now) {
      earliestNextRetry =
        earliestNextRetry === null ? job.nextRetryAt : Math.min(earliestNextRetry, job.nextRetryAt);
      continue;
    }

    const res = await input.executeJob(job);
    if (res.ok) {
      await removeStudioEdgeSyncJob(job.jobId, input.deps);
      syncedCount++;
      continue;
    }

    const updatedRetry = await updateStudioEdgeSyncJobRetry(
      job.jobId,
      res.error || 'Erro temporário no Edge ao enviar voz',
      { nowMs: now },
      input.deps
    );
    if (updatedRetry) {
      earliestNextRetry =
        earliestNextRetry === null
          ? updatedRetry.nextRetryAt
          : Math.min(earliestNextRetry, updatedRetry.nextRetryAt);
    }

    if (res.retryable) {
      hitRetryableError = true;
      break;
    }
  }

  const remaining = await listStudioVoiceBinaryJobs(input.userId, input.projectId, input.deps);
  for (const j of remaining) {
    if (j.nextRetryAt > now) {
      earliestNextRetry =
        earliestNextRetry === null ? j.nextRetryAt : Math.min(earliestNextRetry, j.nextRetryAt);
    }
  }

  return {
    syncedCount,
    remainingCount: remaining.length,
    hitRetryableError,
    nextRetryAt: earliestNextRetry,
  };
}

// ============================================================================
// Retry Exponencial Central (403/503/Offline), Dreno de Fila & Virtualização (M10)
// ============================================================================

export function computeExponentialBackoffMs(
  attempt: number,
  baseMs = 800,
  maxMs = 60_000
): number {
  const exp = Math.max(0, Math.min(12, Math.floor(attempt)));
  return Math.min(maxMs, Math.round(baseMs * 2 ** exp));
}

export function isRetryableEdgeStatus(status: number): boolean {
  // 403 RBAC/permissão NÃO é transitório; só faz retry de 403 se houver refresh explícito de ticket
  return status === 0 || status === 429 || status === 502 || status === 503 || status === 504;
}

export async function fetchWithExponentialRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  options?: {
    maxRetries?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
    retryOn403?: boolean;
    onBeforeRetry?: (ctx: { status: number; attempt: number }) => Promise<boolean | void> | boolean | void;
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
    sleepFn?: (ms: number) => Promise<void>;
  }
): Promise<Response> {
  const maxRetries = options?.maxRetries ?? 3;
  const baseDelayMs = options?.baseDelayMs ?? 600;
  const maxDelayMs = options?.maxDelayMs ?? 15_000;
  const fetchImpl = options?.fetchFn ?? fetch;
  const sleepImpl =
    options?.sleepFn ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let lastResponse: Response | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options?.signal?.aborted) {
      throw new Error('Requisição cancelada.');
    }
    try {
      const res = await fetchImpl(input, { ...init, signal: options?.signal ?? init?.signal });
      const canRetry403 = res.status === 403 && Boolean(options?.retryOn403);
      const shouldRetry = !res.ok && (isRetryableEdgeStatus(res.status) || canRetry403);
      if (!shouldRetry || attempt === maxRetries) {
        return res;
      }
      if (options?.onBeforeRetry) {
        const proceed = await options.onBeforeRetry({ status: res.status, attempt });
        if (proceed === false) return res;
      }
      lastResponse = res;
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      lastError = err;
      if (attempt === maxRetries) throw err;
      if (options?.onBeforeRetry) {
        const proceed = await options.onBeforeRetry({ status: 0, attempt });
        if (proceed === false) throw err;
      }
    }
    const waitMs = computeExponentialBackoffMs(attempt, baseDelayMs, maxDelayMs);
    await sleepImpl(waitMs);
  }

  if (lastResponse) return lastResponse;
  throw lastError instanceof Error ? lastError : new Error('Falha de rede após retries exponenciais.');
}

export async function updateStudioEdgeSyncJobRetry(
  jobId: string,
  errorMessage: string,
  options?: { baseDelayMs?: number; maxDelayMs?: number; nowMs?: number },
  deps?: StudioRecoveryDeps
): Promise<{ attempts: number; nextRetryAt: number } | null> {
  const idb = resolveIndexedDB(deps);
  if (!idb || !jobId) return null;

  const db = await openRecoveryDb(deps);
  try {
    const readTx = db.transaction(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE, 'readonly');
    const existing = (await idbRequestToPromise(
      readTx.objectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE).get(jobId)
    )) as StudioEncryptedEdgeSyncRecord | undefined;
    if (!existing) return null;

    const now = options?.nowMs ?? Date.now();
    const nextAttempts = (existing.attempts || 0) + 1;
    const delayMs = computeExponentialBackoffMs(
      nextAttempts - 1,
      options?.baseDelayMs ?? 1500,
      options?.maxDelayMs ?? 60_000
    );
    const nextRetryAt = now + delayMs;
    const updated: StudioEncryptedEdgeSyncRecord = {
      ...existing,
      attempts: nextAttempts,
      nextRetryAt,
      updatedAt: now,
      lastError: String(errorMessage || 'Edge indisponível').slice(0, 300),
    };

    const writeTx = db.transaction(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE, 'readwrite');
    writeTx.objectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE).put(updated);
    await idbTransactionComplete(writeTx);
    return { attempts: nextAttempts, nextRetryAt };
  } finally {
    closeDbQuietly(db);
  }
}

export async function drainStudioEdgeSyncQueue<T = unknown>(input: {
  userId: string;
  filterJob?: (job: StudioEdgeSyncJob<T>) => boolean;
  executeJob: (
    job: StudioEdgeSyncJob<T>
  ) => Promise<{ ok: boolean; retryable?: boolean; error?: string }>;
  forceAll?: boolean;
  nowMs?: number;
  deps?: StudioRecoveryDeps;
}): Promise<{
  syncedCount: number;
  remainingCount: number;
  hitRetryableError: boolean;
  nextRetryAt: number | null;
}> {
  const now = input.nowMs ?? Date.now();
  const allJobs = await listStudioEdgeSyncJobs<T>(input.userId, input.deps);
  const scoped = input.filterJob ? allJobs.filter(input.filterJob) : allJobs;

  let syncedCount = 0;
  let hitRetryableError = false;
  let earliestNextRetry: number | null = null;

  for (const job of scoped) {
    if (!input.forceAll && job.nextRetryAt > now) {
      earliestNextRetry =
        earliestNextRetry === null ? job.nextRetryAt : Math.min(earliestNextRetry, job.nextRetryAt);
      continue;
    }

    const res = await input.executeJob(job);
    if (res.ok) {
      await removeStudioEdgeSyncJob(job.jobId, input.deps);
      syncedCount++;
      continue;
    }

    const updatedRetry = await updateStudioEdgeSyncJobRetry(
      job.jobId,
      res.error || 'Erro temporário no Edge',
      { nowMs: now },
      input.deps
    );
    if (updatedRetry) {
      earliestNextRetry =
        earliestNextRetry === null
          ? updatedRetry.nextRetryAt
          : Math.min(earliestNextRetry, updatedRetry.nextRetryAt);
    }

    if (res.retryable) {
      hitRetryableError = true;
      break;
    }
  }

  const remaining = await listStudioEdgeSyncJobs<T>(input.userId, input.deps);
  const remainingScoped = input.filterJob ? remaining.filter(input.filterJob) : remaining;
  for (const j of remainingScoped) {
    if (j.nextRetryAt > now) {
      earliestNextRetry =
        earliestNextRetry === null ? j.nextRetryAt : Math.min(earliestNextRetry, j.nextRetryAt);
    }
  }

  return {
    syncedCount,
    remainingCount: remainingScoped.length,
    hitRetryableError,
    nextRetryAt: earliestNextRetry,
  };
}

export interface VirtualWindowRange {
  startIndex: number;
  endIndex: number;
  topPaddingPx: number;
  bottomPaddingPx: number;
  totalHeightPx: number;
}

export function computeVirtualWindowRange(
  totalItems: number,
  itemHeightPx: number,
  scrollTopPx: number,
  viewportHeightPx: number,
  overscan = 6
): VirtualWindowRange {
  const safeTotal = Math.max(0, Math.floor(totalItems));
  const safeHeight = Math.max(1, itemHeightPx);
  const totalHeightPx = safeTotal * safeHeight;
  if (safeTotal === 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      topPaddingPx: 0,
      bottomPaddingPx: 0,
      totalHeightPx: 0,
    };
  }
  const safeScroll = Math.max(0, scrollTopPx);
  const safeViewport = Math.max(safeHeight, viewportHeightPx);
  const rawStart = Math.floor(safeScroll / safeHeight) - overscan;
  const rawEnd = Math.ceil((safeScroll + safeViewport) / safeHeight) + overscan;
  const startIndex = Math.max(0, Math.min(safeTotal - 1, rawStart));
  const endIndex = Math.max(startIndex + 1, Math.min(safeTotal, rawEnd));
  return {
    startIndex,
    endIndex,
    topPaddingPx: startIndex * safeHeight,
    bottomPaddingPx: Math.max(0, (safeTotal - endIndex) * safeHeight),
    totalHeightPx,
  };
}

/**
 * Limpa exclusivamente a chave, snapshots e fila offline de um `userId` específico (troca de conta).
 */
export async function wipeUserStudioLocalRecovery(
  userId: string,
  deps?: StudioRecoveryDeps
): Promise<void> {
  const idb = resolveIndexedDB(deps);
  const cleanUser = String(userId || '').trim();
  if (!idb || !cleanUser) return;

  let db: IDBDatabase | null = null;
  try {
    db = await openRecoveryDb(deps);

    // 1. Coleta chaves em transação readonly (evita auto-commit / TransactionInactiveError entre awaits)
    const readTx = db.transaction(
      [STUDIO_RECOVERY_STORES.SNAPSHOTS, STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE],
      'readonly'
    );
    const [snapKeys, jobKeys] = await Promise.all([
      idbRequestToPromise(
        readTx.objectStore(STUDIO_RECOVERY_STORES.SNAPSHOTS).index('by_user').getAllKeys(cleanUser)
      ) as Promise<IDBValidKey[]>,
      idbRequestToPromise(
        readTx
          .objectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE)
          .index('by_user')
          .getAllKeys(cleanUser)
      ) as Promise<IDBValidKey[]>,
    ]);

    // 2. Executa todas as deleções sincronamente em uma única transação readwrite
    const writeTx = db.transaction(
      [
        STUDIO_RECOVERY_STORES.KEYS,
        STUDIO_RECOVERY_STORES.SNAPSHOTS,
        STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE,
      ],
      'readwrite'
    );
    const done = idbTransactionComplete(writeTx);

    writeTx.objectStore(STUDIO_RECOVERY_STORES.KEYS).delete(buildRecoveryKeyId(cleanUser));

    const snapStore = writeTx.objectStore(STUDIO_RECOVERY_STORES.SNAPSHOTS);
    for (const k of snapKeys || []) {
      snapStore.delete(k);
    }

    const queueStore = writeTx.objectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE);
    for (const k of jobKeys || []) {
      queueStore.delete(k);
    }

    await done;
  } catch (e) {
    console.warn('[StudioRecovery] Falha ao limpar dados de recovery do usuário:', e);
  } finally {
    closeDbQuietly(db);
  }
}

/**
 * WIPE TOTAL OBRIGATÓRIO no logout / troca de conta (V3-Q14 — proteção em PCs compartilhados):
 * 1. Limpa explicitamente as 3 stores (`keys`, `snapshots`, `edge_sync_queue`);
 * 2. Fecha todas as conexões abertas;
 * 3. Exclui o banco IndexedDB `aurtistic_studio_recovery_v1`.
 */
export async function wipeAllStudioLocalRecovery(deps?: StudioRecoveryDeps): Promise<void> {
  const idb = resolveIndexedDB(deps);
  if (!idb) return;

  // 1. Limpa explicitamente todas as stores antes de deletar o banco
  let db: IDBDatabase | null = null;
  try {
    db = await openRecoveryDb(deps);
    const tx = db.transaction(
      [
        STUDIO_RECOVERY_STORES.KEYS,
        STUDIO_RECOVERY_STORES.SNAPSHOTS,
        STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE,
      ],
      'readwrite'
    );
    tx.objectStore(STUDIO_RECOVERY_STORES.KEYS).clear();
    tx.objectStore(STUDIO_RECOVERY_STORES.SNAPSHOTS).clear();
    tx.objectStore(STUDIO_RECOVERY_STORES.EDGE_SYNC_QUEUE).clear();
    await idbTransactionComplete(tx);
  } catch {
    // Segue para deleteDatabase mesmo se o banco não puder ser aberto
  } finally {
    closeDbQuietly(db);
  }

  // 2. Fecha quaisquer conexões remanescentes para evitar onblocked
  for (const openHandle of Array.from(activeDatabases)) {
    closeDbQuietly(openHandle);
  }

  // 3. Remove o banco por completo com timeout de segurança (nunca trava o logout)
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };

    const timer = setTimeout(done, 1500);

    try {
      const req = idb.deleteDatabase(STUDIO_RECOVERY_DB_NAME);
      req.onsuccess = () => {
        clearTimeout(timer);
        done();
      };
      req.onerror = () => {
        clearTimeout(timer);
        done();
      };
      req.onblocked = () => {
        clearTimeout(timer);
        done();
      };
    } catch {
      clearTimeout(timer);
      done();
    }
  });
}
