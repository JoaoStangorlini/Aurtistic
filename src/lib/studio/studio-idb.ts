// Este programa é um software livre (Licença AGPLv3)
import type { StudioDraft, StudioImageLayer } from '@/components/organizacoes/studio/types';

const DB_NAME = 'aurtistic_studio_v4';
const DB_VERSION = 2;
const STORE_NAME = 'draft_slots';

export interface StudioIdbDeps {
  indexedDB?: IDBFactory;
  fetchFn?: typeof fetch;
}

type StoredStudioDraft = StudioDraft & { userId?: string };

export function buildStorageKey(
  scopeKey: string | undefined,
  draftId: number | string,
  userId?: string | null,
  editorType?: string | null
): string {
  const cleanScope = (scopeKey || 'personal').trim();
  const cleanUserId = typeof userId === 'string' ? userId.trim() : '';
  const baseKey = editorType
    ? `${cleanScope}:${editorType}:${draftId}`
    : `${cleanScope}:${draftId}`;
  return cleanUserId ? `u:${cleanUserId}::${baseKey}` : baseKey;
}

function openDb(idbFactory?: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const idb = idbFactory || (typeof window !== 'undefined' ? window.indexedDB : undefined);
    if (!idb) {
      return reject(new Error('IndexedDB não suportado'));
    }
    const req = idb.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion;

      if (oldVersion < 2) {
        if (db.objectStoreNames.contains(STORE_NAME)) {
          // Migração v1 -> v2: chave composta storageKey `${scopeKey}:${slotIndex}`
          db.deleteObjectStore(STORE_NAME);
        }
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'storageKey' });
        store.createIndex('by_scope', 'scopeKey', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function rehydrateDraft(draft: StudioDraft): StudioDraft {
  return {
    ...draft,
    slides: draft.slides.map((s) => ({
      ...s,
      layers: s.layers.map((l) => {
        if (l.type === 'image') {
          const img = l as StudioImageLayer;
          const rel = img.vaultRef?.relativePath || img.vaultRelativePath;
          if (rel) {
            const isPublicAsset =
              rel.startsWith('http') ||
              rel.startsWith('/galeria') ||
              rel.startsWith('/show') ||
              rel.startsWith('/Logo');
            const resolved = img.resolvedUrl || (isPublicAsset ? rel : img.src);
            return { ...img, vaultRelativePath: img.vaultRelativePath || rel, resolvedUrl: resolved, src: resolved };
          }
        }
        return l;
      }),
    })),
  };
}

export function sanitizeDraftForStorage(draft: StudioDraft): StudioDraft {
  return {
    ...draft,
    slides: (Array.isArray(draft.slides) ? draft.slides : []).map((s) => ({
      ...s,
      layers: (Array.isArray(s.layers) ? s.layers : []).map((l) => {
        if (l.type === 'image') {
          const img = l as StudioImageLayer;
          const rel = img.vaultRef?.relativePath || img.vaultRelativePath;
          if (rel && (img.src.startsWith('blob:') || img.src.includes('ticket='))) {
            return { ...img, vaultRelativePath: rel, src: rel, resolvedUrl: undefined };
          }
          if (img.src.startsWith('blob:')) {
            return { ...img, src: rel || '', resolvedUrl: undefined };
          }
        }
        return l;
      }),
    })),
  };
}

function resolveEffectiveUserId(
  userId?: string | null,
  draft?: StoredStudioDraft,
  scopeKey?: string
): string {
  if (typeof userId === 'string' && userId.trim()) return userId.trim();
  if (typeof draft?.userId === 'string' && draft.userId.trim()) return draft.userId.trim();
  if (typeof scopeKey === 'string' && scopeKey.startsWith('personal:')) {
    return scopeKey.slice('personal:'.length).trim();
  }
  return '';
}

function matchesDraftUser(draft: StoredStudioDraft, cleanUserId: string): boolean {
  if (!cleanUserId) return true;
  if (typeof draft.storageKey === 'string' && draft.storageKey.startsWith(`u:${cleanUserId}::`)) {
    return true;
  }
  if (typeof draft.userId === 'string' && draft.userId.trim() === cleanUserId) {
    return true;
  }
  if (draft.scopeKey === `personal:${cleanUserId}`) {
    return true;
  }
  return false;
}

export async function saveDraftToIdb(
  draft: StudioDraft,
  scopeKey?: string,
  userId?: string | null,
  deps?: StudioIdbDeps
): Promise<void> {
  try {
    const db = await openDb(deps?.indexedDB);
    const effectiveScope = (scopeKey || draft.scopeKey || 'personal').trim();
    const effectiveUserId = resolveEffectiveUserId(userId, draft as StoredStudioDraft, effectiveScope);
    const storageKey =
      typeof userId === 'string' && userId.trim()
        ? buildStorageKey(effectiveScope, draft.slotIndex, effectiveUserId)
        : draft.storageKey || buildStorageKey(effectiveScope, draft.slotIndex, effectiveUserId || undefined);
    const sanitized: StoredStudioDraft = {
      ...sanitizeDraftForStorage(draft),
      storageKey,
      scopeKey: effectiveScope,
      ...(effectiveUserId ? { userId: effectiveUserId } : {}),
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(sanitized);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[StudioIDB] Falha ao salvar no IndexedDB:', err);
  }
}

export async function getDraftFromIdb(
  slotOrDraftId: number | string,
  scopeKey?: string,
  userId?: string | null,
  deps?: StudioIdbDeps
): Promise<StudioDraft | null> {
  try {
    const db = await openDb(deps?.indexedDB);
    const key = buildStorageKey(scopeKey, slotOrDraftId, userId);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const d = req.result as StudioDraft | undefined;
        resolve(d ? rehydrateDraft(d) : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function getAllDraftsFromIdb(
  scopeKey?: string,
  userId?: string | null,
  deps?: StudioIdbDeps
): Promise<StudioDraft[]> {
  try {
    const db = await openDb(deps?.indexedDB);
    const cleanScope = scopeKey?.trim();
    const cleanUserId = typeof userId === 'string' ? userId.trim() : '';
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);

      if (cleanScope && store.indexNames.contains('by_scope')) {
        const idx = store.index('by_scope');
        const req = idx.getAll(cleanScope);
        req.onsuccess = () => {
          let arr = (req.result as StoredStudioDraft[]) || [];
          if (cleanUserId) {
            arr = arr.filter((d) => matchesDraftUser(d, cleanUserId));
          }
          resolve(
            arr
              .map(rehydrateDraft)
              .sort((a, b) => (Date.parse(b.updatedAt || '0') || 0) - (Date.parse(a.updatedAt || '0') || 0))
          );
        };
        req.onerror = () => reject(req.error);
      } else {
        const req = store.getAll();
        req.onsuccess = () => {
          let arr = (req.result as StoredStudioDraft[]) || [];
          if (cleanScope) {
            arr = arr.filter((d) => (d.scopeKey || 'personal') === cleanScope);
          }
          if (cleanUserId) {
            arr = arr.filter((d) => matchesDraftUser(d, cleanUserId));
          }
          resolve(
            arr
              .map(rehydrateDraft)
              .sort((a, b) => (Date.parse(b.updatedAt || '0') || 0) - (Date.parse(a.updatedAt || '0') || 0))
          );
        };
        req.onerror = () => reject(req.error);
      }
    });
  } catch {
    return [];
  }
}

export async function deleteDraftFromIdb(
  slotOrDraftId: number | string,
  scopeKey?: string,
  userId?: string | null,
  deps?: StudioIdbDeps,
  storageKeyOverride?: string
): Promise<void> {
  try {
    const db = await openDb(deps?.indexedDB);
    const key = storageKeyOverride || buildStorageKey(scopeKey, slotOrDraftId, userId);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {}
}

/**
 * Envia rascunhos locais particionados por `userId` para a nuvem (`/api/studio/drafts`)
 * em melhor esforço antes do logout, preservando o armazenamento local em `aurtistic_studio_v4`.
 */
export async function flushUserDraftsToCloudBeforeLogout(
  userId?: string | null,
  deps?: StudioIdbDeps
): Promise<{ flushed: number }> {
  const cleanUserId = typeof userId === 'string' ? userId.trim() : '';
  if (!cleanUserId) {
    return { flushed: 0 };
  }

  const fetchImpl = deps?.fetchFn || (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) {
    return { flushed: 0 };
  }

  try {
    const db = await openDb(deps?.indexedDB);
    const allDrafts = await new Promise<StoredStudioDraft[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as StoredStudioDraft[]) || []);
      req.onerror = () => reject(req.error);
    });

    const userDrafts = allDrafts.filter((d) => matchesDraftUser(d, cleanUserId));
    if (userDrafts.length === 0) {
      return { flushed: 0 };
    }

    let flushed = 0;
    await Promise.allSettled(
      userDrafts.map(async (draft) => {
        const isPersonal =
          draft.scope === 'personal' ||
          !draft.scopeKey ||
          draft.scopeKey.startsWith('personal');
        const derivedOrgSlug =
          draft.orgSlug ||
          (draft.scopeKey?.startsWith('org:') ? draft.scopeKey.slice(4) : undefined);

        const res = await fetchImpl('/api/studio/drafts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: AbortSignal.timeout(2500),
          body: JSON.stringify({
            slotIndex: draft.slotIndex,
            orgSlug: isPersonal ? 'personal' : derivedOrgSlug || '',
            scope: isPersonal ? 'personal' : 'org',
            draft: sanitizeDraftForStorage(draft),
          }),
        });
        if (res.ok) {
          flushed += 1;
        }
      })
    );

    return { flushed };
  } catch {
    return { flushed: 0 };
  }
}

