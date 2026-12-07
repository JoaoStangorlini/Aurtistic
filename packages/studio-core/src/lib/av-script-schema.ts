// Este programa é um software livre (Licença AGPLv3)
// Schema estruturado de Roteiro A/V e motor de Three-Way Merge

export const AV_SCRIPT_SCHEMA_VERSION = 1;

export type AvScriptColumnType = 'duration' | 'visual' | 'audio' | 'notes' | 'custom';

export interface AvScriptColumn {
  id: string;
  label: string;
  type: AvScriptColumnType;
  orderKey: string;
  widthPct?: number;
}

export interface AvScriptCell {
  value: string;
  durationSec?: number | null;
  updatedAt?: string;
}

export interface AvScriptRow {
  id: string;
  orderKey: string;
  sceneNumber?: number;
  sceneName?: string;
  cells: Record<string, AvScriptCell>;
}

export interface AvScriptDocument {
  version: number;
  title: string;
  columns: AvScriptColumn[];
  rows: AvScriptRow[];
  updatedAt?: string;
}

export interface AvScriptCellConflict {
  rowId: string;
  colId: string;
  baseValue: string;
  oursValue: string;
  theirsValue: string;
}

export interface AvScriptMergeResult {
  merged: AvScriptDocument;
  conflicts: AvScriptCellConflict[];
  hasConflicts: boolean;
}

const ORDER_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

function compareOrderKey(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Gera uma chave lexicográfica estritamente entre `prev` e `next`
 * usando o alfabeto ASCII `0-9a-z` (comparação direta `<` / `>`).
 */
export function generateOrderKeyBetween(
  prev?: string | null,
  next?: string | null
): string {
  const a = (prev ?? '').trim();
  const b = (next ?? '').trim();

  if (!a && !b) return 'a0';

  if (!a && b) {
    let prefix = '';
    for (let i = 0; i < b.length; i++) {
      const idx = ORDER_ALPHABET.indexOf(b[i]);
      if (idx > 1) {
        return prefix + ORDER_ALPHABET[Math.floor(idx / 2)];
      }
      if (idx === 1) {
        return prefix + '0m';
      }
      prefix += '0';
    }
    return prefix + '0';
  }

  if (a && !b) {
    for (let i = a.length - 1; i >= 0; i--) {
      const idx = ORDER_ALPHABET.indexOf(a[i]);
      if (idx >= 0 && idx < ORDER_ALPHABET.length - 1) {
        return a.slice(0, i) + ORDER_ALPHABET[idx + 1];
      }
    }
    return a + 'm';
  }

  // Ambos presentes; garante a < b
  if (a >= b) {
    return a + 'm';
  }

  let prefix = '';
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i <= maxLen; i++) {
    if (i >= a.length) {
      const ib = i < b.length ? ORDER_ALPHABET.indexOf(b[i]) : 0;
      if (ib > 1) {
        return prefix + ORDER_ALPHABET[Math.floor(ib / 2)];
      }
      if (ib === 1) {
        return prefix + '0m';
      }
      prefix += '0';
      continue;
    }

    const ia = ORDER_ALPHABET.indexOf(a[i]);
    const ib = i < b.length ? ORDER_ALPHABET.indexOf(b[i]) : ORDER_ALPHABET.length - 1;

    if (ia === ib) {
      prefix += a[i];
      continue;
    }

    if (ib - ia > 1) {
      return prefix + ORDER_ALPHABET[Math.floor((ia + ib) / 2)];
    }

    // ib - ia === 1: mantém a[i] e gera sufixo estritamente maior que a.slice(i + 1)
    return prefix + a[i] + generateOrderKeyBetween(a.slice(i + 1), null);
  }

  return a + 'm';
}

export function createDefaultAvColumns(): AvScriptColumn[] {
  return [
    { id: 'col_duration', label: 'Tempo/Duração', type: 'duration', orderKey: 'a0', widthPct: 14 },
    { id: 'col_video', label: 'Vídeo / Imagem', type: 'visual', orderKey: 'a1', widthPct: 36 },
    { id: 'col_audio', label: 'Áudio / Locução', type: 'audio', orderKey: 'a2', widthPct: 32 },
    { id: 'col_notes', label: 'Notas / GC', type: 'notes', orderKey: 'a3', widthPct: 18 },
  ];
}

export function createEmptyAvScript(title = 'Roteiro A/V'): AvScriptDocument {
  const columns = createDefaultAvColumns();
  const cells: Record<string, AvScriptCell> = {};
  for (const col of columns) {
    cells[col.id] = { value: '', durationSec: col.type === 'duration' ? 0 : undefined };
  }
  return {
    version: AV_SCRIPT_SCHEMA_VERSION,
    title,
    columns,
    rows: [
      {
        id: 'row_1',
        orderKey: 'a0',
        sceneNumber: 1,
        cells,
      },
    ],
    updatedAt: new Date().toISOString(),
  };
}

function normalizeAvScriptDocument(doc: Partial<AvScriptDocument>): AvScriptDocument {
  const columns = Array.isArray(doc.columns) && doc.columns.length > 0
    ? [...doc.columns]
        .filter((c): c is AvScriptColumn => Boolean(c && typeof c.id === 'string'))
        .sort((a, b) => compareOrderKey(a.orderKey || 'a0', b.orderKey || 'a0'))
    : createDefaultAvColumns();

  const rows = Array.isArray(doc.rows)
    ? [...doc.rows]
        .filter((r): r is AvScriptRow => Boolean(r && typeof r.id === 'string'))
        .sort((a, b) => compareOrderKey(a.orderKey || 'a0', b.orderKey || 'a0'))
        .map((r, index) => ({
          id: r.id,
          orderKey: r.orderKey || generateOrderKeyBetween(index === 0 ? null : `a${index - 1}`, null),
          sceneNumber: index + 1,
          sceneName: typeof r.sceneName === 'string' && r.sceneName.trim() ? r.sceneName.trim() : undefined,
          cells: r.cells && typeof r.cells === 'object' ? { ...r.cells } : {},
        }))
    : [];

  return {
    version: typeof doc.version === 'number' ? doc.version : AV_SCRIPT_SCHEMA_VERSION,
    title: typeof doc.title === 'string' && doc.title.trim() ? doc.title.trim() : 'Roteiro A/V',
    columns,
    rows,
    updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : undefined,
  };
}

export function parseAvScriptContent(raw: string): AvScriptDocument {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return createEmptyAvScript();
  }

  try {
    const parsed = JSON.parse(trimmed) as Partial<AvScriptDocument>;
    if (parsed && typeof parsed === 'object' && (Array.isArray(parsed.columns) || Array.isArray(parsed.rows))) {
      return normalizeAvScriptDocument(parsed);
    }
  } catch {
    // Fallback para texto puro legado
  }

  const fallback = createEmptyAvScript();
  if (fallback.rows[0]) {
    fallback.rows[0].cells.col_audio = { value: trimmed };
  }
  return fallback;
}

export function serializeAvScriptContent(doc: AvScriptDocument): string {
  const normalized = normalizeAvScriptDocument(doc);
  return JSON.stringify(normalized, null, 2);
}

export function parseDurationCellSeconds(cell?: AvScriptCell | null): number {
  if (!cell) return 0;
  if (typeof cell.durationSec === 'number' && Number.isFinite(cell.durationSec) && cell.durationSec >= 0) {
    return cell.durationSec;
  }

  const raw = (cell.value ?? '').trim().toLowerCase();
  if (!raw) return 0;

  // Formato MM:SS ou HH:MM:SS
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(raw)) {
    const parts = raw.split(':').map((p) => Number(p));
    if (parts.length === 2) {
      return parts[0] * 60 + parts[1];
    }
    if (parts.length === 3) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
  }

  // Formato "15s", "15 seg", "15"
  const numMatch = raw.match(/(\d+(?:[.,]\d+)?)/);
  if (!numMatch) return 0;
  const val = Number(numMatch[1].replace(',', '.'));
  if (!Number.isFinite(val) || val < 0) return 0;
  if (raw.includes('min') || raw.endsWith('m')) {
    return Math.round(val * 60);
  }
  return Math.round(val);
}

export function computeTotalDurationSeconds(doc: AvScriptDocument): number {
  const durationCols = doc.columns.filter((c) => c.type === 'duration');
  if (durationCols.length === 0) return 0;

  let total = 0;
  for (const row of doc.rows) {
    for (const col of durationCols) {
      total += parseDurationCellSeconds(row.cells[col.id]);
    }
  }
  return total;
}

function formatDurationBadge(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = Math.round(totalSec % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function avScriptToMarkdown(doc: AvScriptDocument): string {
  const normalized = normalizeAvScriptDocument(doc);
  const totalSec = computeTotalDurationSeconds(normalized);

  const lines: string[] = [
    `# ${normalized.title}`,
    '',
    `> Cenas: ${normalized.rows.length} | Duração total estimada: ${formatDurationBadge(totalSec)} (${totalSec}s)`,
    '',
  ];

  const headers = ['Cena', ...normalized.columns.map((c) => c.label.replace(/\|/g, '\\|'))];
  lines.push(`| ${headers.join(' | ')} |`);
  lines.push(`| ${headers.map(() => '---').join(' | ')} |`);

  normalized.rows.forEach((row, idx) => {
    const sceneLabel = row.sceneName
      ? `${idx + 1} — ${row.sceneName.replace(/\|/g, '\\|')}`
      : String(idx + 1);
    const rowValues = [
      sceneLabel,
      ...normalized.columns.map((col) => {
        const val = row.cells[col.id]?.value ?? '';
        return val.replace(/\r?\n/g, '<br/>').replace(/\|/g, '\\|');
      }),
    ];
    lines.push(`| ${rowValues.join(' | ')} |`);
  });

  return lines.join('\n');
}

function mergeColumnsThreeWay(
  baseCols: AvScriptColumn[],
  oursCols: AvScriptColumn[],
  theirsCols: AvScriptColumn[]
): AvScriptColumn[] {
  const baseMap = new Map(baseCols.map((c) => [c.id, c]));
  const oursMap = new Map(oursCols.map((c) => [c.id, c]));
  const theirsMap = new Map(theirsCols.map((c) => [c.id, c]));
  const allIds = new Set([...baseMap.keys(), ...oursMap.keys(), ...theirsMap.keys()]);

  const merged: AvScriptColumn[] = [];
  for (const id of allIds) {
    const b = baseMap.get(id);
    const o = oursMap.get(id);
    const t = theirsMap.get(id);

    if (!o && !t) continue;
    if (b && !o && t && JSON.stringify(b) === JSON.stringify(t)) continue; // deletado em ours
    if (b && !t && o && JSON.stringify(b) === JSON.stringify(o)) continue; // deletado em theirs

    if (!o && t) {
      merged.push(t);
      continue;
    }
    if (o && !t) {
      merged.push(o);
      continue;
    }
    if (o && t) {
      const baseJson = b ? JSON.stringify(b) : '';
      const oursJson = JSON.stringify(o);
      const theirsJson = JSON.stringify(t);
      if (oursJson === baseJson && theirsJson !== baseJson) {
        merged.push(t);
      } else {
        merged.push(o);
      }
    }
  }

  return merged.sort((a, b) => compareOrderKey(a.orderKey, b.orderKey));
}

function rowContentSignature(row: AvScriptRow): string {
  return JSON.stringify({ orderKey: row.orderKey, sceneName: row.sceneName ?? '', cells: row.cells });
}

/**
 * Three-way merge estruturado para Roteiro A/V:
 * - Colunas mescladas por `id` + `orderKey` lexicográfico
 * - Linhas/cenas mescladas por `id` + `orderKey` lexicográfico
 * - Células mescladas por chave `(rowId, colId)`, reportando conflito quando
 *   `ours` e `theirs` alteram a mesma célula de forma divergente em relação a `base`.
 */
export function mergeAvScriptThreeWay(
  base: AvScriptDocument,
  ours: AvScriptDocument,
  theirs: AvScriptDocument
): AvScriptMergeResult {
  const mergedColumns = mergeColumnsThreeWay(base.columns, ours.columns, theirs.columns);

  const baseRows = new Map(base.rows.map((r) => [r.id, r]));
  const oursRows = new Map(ours.rows.map((r) => [r.id, r]));
  const theirsRows = new Map(theirs.rows.map((r) => [r.id, r]));
  const allRowIds = new Set([...baseRows.keys(), ...oursRows.keys(), ...theirsRows.keys()]);

  const conflicts: AvScriptCellConflict[] = [];
  const mergedRows: AvScriptRow[] = [];

  for (const rowId of allRowIds) {
    const b = baseRows.get(rowId);
    const o = oursRows.get(rowId);
    const t = theirsRows.get(rowId);

    if (!o && !t) continue;
    // Deleção limpa quando o outro lado não modificou
    if (b && !o && t && rowContentSignature(b) === rowContentSignature(t)) continue;
    if (b && !t && o && rowContentSignature(b) === rowContentSignature(o)) continue;

    if (!o && t) {
      mergedRows.push({ ...t, cells: { ...t.cells } });
      continue;
    }
    if (o && !t) {
      mergedRows.push({ ...o, cells: { ...o.cells } });
      continue;
    }

    // Presente em ambos (o && t)
    if (o && t) {
      const orderKey =
        b && o.orderKey === b.orderKey && t.orderKey !== b.orderKey
          ? t.orderKey
          : o.orderKey;

      const colIds = new Set<string>([
        ...mergedColumns.map((c) => c.id),
        ...Object.keys(b?.cells ?? {}),
        ...Object.keys(o.cells ?? {}),
        ...Object.keys(t.cells ?? {}),
      ]);

      const mergedCells: Record<string, AvScriptCell> = {};
      for (const colId of colIds) {
        const bc = b?.cells?.[colId];
        const oc = o.cells?.[colId];
        const tc = t.cells?.[colId];

        const baseVal = bc?.value ?? '';
        const oursVal = oc?.value ?? '';
        const theirsVal = tc?.value ?? '';

        if (oursVal === theirsVal) {
          if (oc || tc) {
            mergedCells[colId] = oc ?? tc!;
          }
        } else if (oursVal === baseVal) {
          if (tc) {
            mergedCells[colId] = tc;
          }
        } else if (theirsVal === baseVal) {
          if (oc) {
            mergedCells[colId] = oc;
          }
        } else {
          conflicts.push({
            rowId,
            colId,
            baseValue: baseVal,
            oursValue: oursVal,
            theirsValue: theirsVal,
          });
          if (oc) {
            mergedCells[colId] = oc;
          }
        }
      }

      const baseSceneName = b?.sceneName ?? '';
      const oursSceneName = o.sceneName ?? '';
      const theirsSceneName = t.sceneName ?? '';
      const mergedSceneName =
        oursSceneName === theirsSceneName
          ? oursSceneName
          : oursSceneName === baseSceneName
            ? theirsSceneName
            : theirsSceneName === baseSceneName
              ? oursSceneName
              : oursSceneName;

      mergedRows.push({
        id: rowId,
        orderKey,
        ...(mergedSceneName ? { sceneName: mergedSceneName } : {}),
        cells: mergedCells,
      });
    }
  }

  mergedRows.sort((a, b) => compareOrderKey(a.orderKey, b.orderKey));
  const numberedRows = mergedRows.map((r, idx) => ({ ...r, sceneNumber: idx + 1 }));

  const title =
    ours.title !== base.title
      ? ours.title
      : theirs.title !== base.title
        ? theirs.title
        : ours.title || base.title;

  return {
    merged: {
      version: AV_SCRIPT_SCHEMA_VERSION,
      title,
      columns: mergedColumns,
      rows: numberedRows,
      updatedAt: new Date().toISOString(),
    },
    conflicts,
    hasConflicts: conflicts.length > 0,
  };
}
