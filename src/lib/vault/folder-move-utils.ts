// Este programa é um software livre (Licença AGPLv3)

export const DEFAULT_ROOT_VAULT_FOLDERS = [
  'Documentos',
  'Portfolio',
  'Projetos',
  'Privado',
] as const;

export function normalizeVaultRelPath(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

export type FolderMoveValidationResult =
  | {
      ok: true;
      oldPath: string;
      newPath: string;
      folderName: string;
    }
  | {
      ok: false;
      reason: 'invalid_source' | 'protected_root' | 'same_location' | 'cycle';
      error: string;
    };

/**
 * Valida movimentação (Recortar + Colar) de pasta com regra anti-ciclo:
 * - Bloqueia pastas raiz padrão
 * - Bloqueia colar no mesmo diretório de origem
 * - Bloqueia colar dentro da própria pasta ou de qualquer subpasta descendente
 */
export function validateFolderMoveTarget(
  sourceFolderPath: string,
  destinationParentPath: string
): FolderMoveValidationResult {
  const oldPath = normalizeVaultRelPath(sourceFolderPath);
  const destParent = normalizeVaultRelPath(destinationParentPath);

  if (!oldPath) {
    return { ok: false, reason: 'invalid_source', error: 'Pasta de origem inválida.' };
  }

  if ((DEFAULT_ROOT_VAULT_FOLDERS as readonly string[]).includes(oldPath)) {
    return {
      ok: false,
      reason: 'protected_root',
      error: 'As 4 pastas raiz padrão não podem ser movidas.',
    };
  }

  const folderName = oldPath.split('/').pop() || oldPath;
  const newPath = destParent ? `${destParent}/${folderName}` : folderName;

  const oldLower = oldPath.toLowerCase();
  const destLower = destParent.toLowerCase();
  const newLower = newPath.toLowerCase();

  if (destLower === oldLower || destLower.startsWith(`${oldLower}/`) || newLower.startsWith(`${oldLower}/`)) {
    return {
      ok: false,
      reason: 'cycle',
      error: 'Não é possível mover uma pasta para dentro de si mesma ou de uma subpasta descendente.',
    };
  }

  if (newLower === oldLower) {
    return {
      ok: false,
      reason: 'same_location',
      error: 'A pasta já está neste diretório.',
    };
  }

  return { ok: true, oldPath, newPath, folderName };
}

/**
 * Recalcula um caminho armazenado (ex.: pinned_folders ou share_links.folder_path)
 * após movimentação ou renomeação de uma pasta ancestral.
 */
export function computeCascadedFolderPath(
  currentPath: string,
  oldPath: string,
  newPath: string
): string | null {
  const cur = normalizeVaultRelPath(currentPath);
  const oldP = normalizeVaultRelPath(oldPath);
  const newP = normalizeVaultRelPath(newPath);
  if (!cur || !oldP || !newP) return null;

  if (cur === oldP) return newP;
  if (cur.startsWith(`${oldP}/`)) {
    return `${newP}/${cur.slice(oldP.length + 1)}`;
  }
  return null;
}

export interface ShareLinkPathRecord {
  id: string;
  folder_path: string;
}

export function computeShareLinkFolderUpdates(
  links: ShareLinkPathRecord[],
  oldPath: string,
  newPath: string
): ShareLinkPathRecord[] {
  const updates: ShareLinkPathRecord[] = [];
  for (const link of links) {
    const nextPath = computeCascadedFolderPath(link.folder_path, oldPath, newPath);
    if (nextPath && nextPath !== link.folder_path) {
      updates.push({ id: link.id, folder_path: nextPath });
    }
  }
  return updates;
}
