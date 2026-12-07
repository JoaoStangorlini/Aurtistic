// Este programa é um software livre (Licença AGPLv3)
/**
 * Criptografia local WebCrypto (AES-256-GCM) para dados sensíveis de Cuidados (LGPD local).
 * Chave não-exportável persistida em IndexedDB; migra texto plano legado para `care:enc:v1:`.
 */

export const CARE_ENC_PREFIX = 'care:enc:v1:';
const IDB_NAME = 'aurtistic_care_keystore_v1';
const IDB_STORE = 'keys';
const IDB_KEY_ID = 'care_aes_gcm_key_v1';

let memoryFallbackKeyPromise: Promise<CryptoKey> | null = null;

function toBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64url');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(str, 'base64url'));
  }
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('[care-crypto] WebCrypto subtle indisponível neste ambiente.');
  }
  return subtle;
}

export async function generateCareKey(extractable = false): Promise<CryptoKey> {
  return getSubtle().generateKey(
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt']
  );
}

function openKeystoreDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getOrCreateDeviceCareKey(): Promise<CryptoKey> {
  if (typeof indexedDB === 'undefined') {
    if (!memoryFallbackKeyPromise) {
      memoryFallbackKeyPromise = generateCareKey(false);
    }
    return memoryFallbackKeyPromise;
  }

  try {
    const db = await openKeystoreDb();
    const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(IDB_KEY_ID);
      getReq.onsuccess = () => resolve(getReq.result as CryptoKey | undefined);
      getReq.onerror = () => reject(getReq.error);
    });

    if (existing) {
      db.close();
      return existing;
    }

    const freshKey = await generateCareKey(false);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const putReq = store.put(freshKey, IDB_KEY_ID);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    });
    db.close();
    return freshKey;
  } catch {
    if (!memoryFallbackKeyPromise) {
      memoryFallbackKeyPromise = generateCareKey(false);
    }
    return memoryFallbackKeyPromise;
  }
}

export function isEncryptedCarePayload(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && raw.startsWith(CARE_ENC_PREFIX);
}

export async function encryptCarePayload(
  data: unknown,
  overrideKey?: CryptoKey
): Promise<string> {
  const key = overrideKey ?? (await getOrCreateDeviceCareKey());
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const encryptedBuf = await getSubtle().encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    encoded as BufferSource
  );
  const cipherBytes = new Uint8Array(encryptedBuf);
  return `${CARE_ENC_PREFIX}${toBase64Url(iv)}:${toBase64Url(cipherBytes)}`;
}

export async function decryptCarePayload<T = unknown>(
  raw: string,
  overrideKey?: CryptoKey
): Promise<{ data: T; migratedFromPlaintext: boolean }> {
  if (!isEncryptedCarePayload(raw)) {
    const parsed = JSON.parse(raw) as T;
    return { data: parsed, migratedFromPlaintext: true };
  }

  const key = overrideKey ?? (await getOrCreateDeviceCareKey());
  const rest = raw.slice(CARE_ENC_PREFIX.length);
  const colonIdx = rest.indexOf(':');
  if (colonIdx <= 0) {
    throw new Error('[care-crypto] Formato care:enc:v1 inválido.');
  }

  const iv = fromBase64Url(rest.slice(0, colonIdx));
  const cipherBytes = fromBase64Url(rest.slice(colonIdx + 1));
  if (iv.length !== 12) {
    throw new Error('[care-crypto] IV inválido em care:enc:v1.');
  }

  const plainBuf = await getSubtle().decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    cipherBytes as BufferSource
  );
  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as T;
  return { data: parsed, migratedFromPlaintext: false };
}
