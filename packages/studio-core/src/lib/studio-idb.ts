// Este programa é um software livre (Licença AGPLv3)
import type {
  StudioDraft,
  StudioEditorType,
  StudioImageLayer,
  StudioVersionSummary,
} from '../components/types';

const DB_NAME = 'aurtistic_studio_v4';
const DB_VERSION = 3;
const STORE_NAME = 'draft_slots';
const VERSIONS_STORE = 'draft_versions';

export interface StudioIdbDeps {
  indexedDB?: IDBFactory;
  fetchFn?: typeof fetch;
}

type StoredStudioDraft = StudioDraft & { userId?: string; compositeKey?: string };

export interface StoredStudioVersion extends StudioVersionSummary {
  compositeProjectKey: string;
  userId?: string;
  draft: StudioDraft;
}

export function buildStorageKey(
  scopeKey: string | undefined,
  draftId: number | string,
  userId?: string | null,
  editorType?: StudioEditorType | null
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
      // Migração v2 -> v3 não-destrutiva: preserva draft_slots e adiciona store isolada de versões
      if (oldVersion < 3 && !db.objectStoreNames.contains(VERSIONS_STORE)) {
        const vStore = db.createObjectStore(VERSIONS_STORE, { keyPath: 'id' });
        vStore.createIndex('by_project', 'compositeProjectKey', { unique: false });
        vStore.createIndex('by_scope', 'scopeKey', { unique: false });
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
          const cleanMasks = Array.isArray(img.masks)
            ? img.masks.map((m) => {
                if (m.vaultRelativePath || m.assetId) {
                  return {
                    ...m,
                    resolvedUrl: undefined,
                    localMaskDataUrl: m.vaultRelativePath ? undefined : m.localMaskDataUrl,
                  };
                }
                return { ...m, resolvedUrl: undefined };
              })
            : undefined;
          const rel = img.vaultRef?.relativePath || img.vaultRelativePath;
          if (rel && (img.src.startsWith('blob:') || img.src.includes('ticket='))) {
            return { ...img, vaultRelativePath: rel, src: rel, resolvedUrl: undefined, masks: cleanMasks };
          }
          // Nunca persistir blob: efêmera sem referência do Cofre (quebra após reload)
          if (img.src.startsWith('blob:')) {
            return { ...img, src: rel || '', resolvedUrl: undefined, masks: cleanMasks };
          }
          if (cleanMasks) {
            return { ...img, masks: cleanMasks };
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
    const effectiveEditorType = draft.editorType || undefined;
    const effectiveEntityId = draft.draftId || draft.id || draft.slotIndex;
    const storageKey =
      draft.storageKey && (!effectiveUserId || draft.storageKey.startsWith(`u:${effectiveUserId}::`))
        ? draft.storageKey
        : buildStorageKey(effectiveScope, effectiveEntityId, effectiveUserId || undefined, effectiveEditorType);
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

export async function saveVersionToIdb(
  version: StoredStudioVersion,
  deps?: StudioIdbDeps
): Promise<void> {
  try {
    const db = await openDb(deps?.indexedDB);
    const sanitized: StoredStudioVersion = {
      ...version,
      draft: sanitizeDraftForStorage(version.draft),
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(VERSIONS_STORE, 'readwrite');
      const store = tx.objectStore(VERSIONS_STORE);
      const req = store.put(sanitized);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('[StudioIDB] Falha ao salvar versão no IndexedDB:', err);
  }
}

export async function listVersionsFromIdb(
  compositeProjectKey: string,
  userId?: string | null,
  deps?: StudioIdbDeps
): Promise<StoredStudioVersion[]> {
  try {
    const db = await openDb(deps?.indexedDB);
    const cleanUserId = typeof userId === 'string' ? userId.trim() : '';
    return new Promise((resolve, reject) => {
      const tx = db.transaction(VERSIONS_STORE, 'readonly');
      const store = tx.objectStore(VERSIONS_STORE);
      const idx = store.index('by_project');
      const req = idx.getAll(compositeProjectKey);
      req.onsuccess = () => {
        let rows = (req.result as StoredStudioVersion[]) || [];
        rows = rows.filter((r) => r.compositeProjectKey === compositeProjectKey);
        if (cleanUserId) {
          rows = rows.filter((r) => !r.userId || r.userId === cleanUserId);
        }
        rows.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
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

