// Este programa é um software livre (Licença AGPLv3)
// Motor puro de Diff LCS, Split View, Sugestões Inline e 3-Way Merge baseado em LCS

export interface DiffOp {
  type: 'eq' | 'del' | 'add';
  text: string;
  oldLineNo: number | null;
  newLineNo: number | null;
}

export interface SplitDiffRow {
  left: DiffOp | null;
  right: DiffOp | null;
}

export interface ThreeWayMergeResult {
  hasConflict: boolean;
  conflictCount: number;
  mergedText: string;
}

/**
 * Calcula diff linha a linha usando Programação Dinâmica (LCS).
 */
export function computeLineDiff(oldText: string, newText: string): DiffOp[] {
  const oldLines = oldText.split('\n');
  const newLines = newText.split('\n');
  const m = oldLines.length;
  const n = newLines.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  let oldNo = 1;
  let newNo = 1;

  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ type: 'eq', text: oldLines[i], oldLineNo: oldNo++, newLineNo: newNo++ });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', text: oldLines[i], oldLineNo: oldNo++, newLineNo: null });
      i++;
    } else {
      ops.push({ type: 'add', text: newLines[j], oldLineNo: null, newLineNo: newNo++ });
      j++;
    }
  }

  while (i < m) {
    ops.push({ type: 'del', text: oldLines[i++], oldLineNo: oldNo++, newLineNo: null });
  }
  while (j < n) {
    ops.push({ type: 'add', text: newLines[j++], oldLineNo: null, newLineNo: newNo++ });
  }

  return ops;
}

/**
 * Converte operações de diff em linhas pareadas para visualização Split (Lado a Lado).
 */
export function buildSplitDiffRows(ops: DiffOp[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let k = 0;

  while (k < ops.length) {
    if (ops[k].type === 'eq') {
      rows.push({ left: ops[k], right: ops[k] });
      k++;
    } else {
      const dels: DiffOp[] = [];
      const adds: DiffOp[] = [];
      while (k < ops.length && ops[k].type === 'del') dels.push(ops[k++]);
      while (k < ops.length && ops[k].type === 'add') adds.push(ops[k++]);
      const maxLen = Math.max(dels.length, adds.length);
      for (let r = 0; r < maxLen; r++) {
        rows.push({ left: dels[r] || null, right: adds[r] || null });
      }
    }
  }

  return rows;
}

/**
 * Aplica substituição de um intervalo de linhas (1-based, inclusivo).
 */
export function applyLineSuggestion(
  content: string,
  lineStart: number,
  lineEnd: number,
  replacement: string
): string {
  const lines = content.split('\n');
  const startIdx = Math.max(0, lineStart - 1);
  const endIdx = Math.min(lines.length, Math.max(lineStart, lineEnd));
  const repLines = replacement.split('\n');
  const next = [...lines.slice(0, startIdx), ...repLines, ...lines.slice(endIdx)];
  return next.join('\n');
}

interface HunkEdit {
  baseStart: number; // 0-based inclusive
  baseEnd: number;   // 0-based exclusive
  replacement: string[];
}

function extractEditsFromBase(baseText: string, targetText: string): HunkEdit[] {
  const ops = computeLineDiff(baseText, targetText);
  const edits: HunkEdit[] = [];
  let basePos = 0;
  let k = 0;

  while (k < ops.length) {
    if (ops[k].type === 'eq') {
      basePos++;
      k++;
      continue;
    }

    const start = basePos;
    const replacement: string[] = [];
    while (k < ops.length && ops[k].type !== 'eq') {
      if (ops[k].type === 'del') {
        basePos++;
      } else {
        replacement.push(ops[k].text);
      }
      k++;
    }
    edits.push({ baseStart: start, baseEnd: basePos, replacement });
  }

  return edits;
}

/**
 * 3-Way Merge baseado em LCS real (Garantia 4):
 * Extrai hunks de edição (base -> main) e (base -> branch) via LCS,
 * mescla automaticamente hunks não sobrepostos (mesmo com inserções/deleções
 * que deslocam números de linha) e marca conflitos apenas quando ambos alteram
 * a mesma região do texto base.
 */
export function checkThreeWayMergeable(
  baseText: string,
  mainText: string,
  branchText: string
): ThreeWayMergeResult {
  if (mainText === branchText) {
    return { hasConflict: false, conflictCount: 0, mergedText: mainText };
  }
  if (mainText === baseText) {
    return { hasConflict: false, conflictCount: 0, mergedText: branchText };
  }
  if (branchText === baseText) {
    return { hasConflict: false, conflictCount: 0, mergedText: mainText };
  }

  const baseLines = baseText.split('\n');
  const mainEdits = extractEditsFromBase(baseText, mainText);
  const branchEdits = extractEditsFromBase(baseText, branchText);

  const out: string[] = [];
  let cursor = 0;
  let mi = 0;
  let bi = 0;
  let conflictCount = 0;

  const overlaps = (a: HunkEdit, b: HunkEdit): boolean => {
    if (a.baseStart === a.baseEnd && b.baseStart === b.baseEnd) {
      return a.baseStart === b.baseStart;
    }
    if (a.baseStart === a.baseEnd) {
      return a.baseStart >= b.baseStart && a.baseStart <= b.baseEnd;
    }
    if (b.baseStart === b.baseEnd) {
      return b.baseStart >= a.baseStart && b.baseStart <= a.baseEnd;
    }
    return a.baseStart < b.baseEnd && b.baseStart < a.baseEnd;
  };

  while (mi < mainEdits.length || bi < branchEdits.length) {
    const me = mainEdits[mi];
    const be = branchEdits[bi];

    if (me && (!be || (me.baseEnd <= be.baseStart && !overlaps(me, be)))) {
      while (cursor < me.baseStart) out.push(baseLines[cursor++]);
      out.push(...me.replacement);
      cursor = me.baseEnd;
      mi++;
    } else if (be && (!me || (be.baseEnd <= me.baseStart && !overlaps(me, be)))) {
      while (cursor < be.baseStart) out.push(baseLines[cursor++]);
      out.push(...be.replacement);
      cursor = be.baseEnd;
      bi++;
    } else if (me && be) {
      // Região sobreposta
      const regionStart = Math.min(me.baseStart, be.baseStart);
      let regionEnd = Math.max(me.baseEnd, be.baseEnd);
      const mainRep = [...me.replacement];
      const branchRep = [...be.replacement];
      mi++;
      bi++;

      // Consome hunks encadeados que também sobreponham
      while (
        (mi < mainEdits.length && mainEdits[mi].baseStart <= regionEnd) ||
        (bi < branchEdits.length && branchEdits[bi].baseStart <= regionEnd)
      ) {
        if (mi < mainEdits.length && mainEdits[mi].baseStart <= regionEnd) {
          const nextM = mainEdits[mi++];
          for (let p = regionEnd; p < nextM.baseStart; p++) mainRep.push(baseLines[p]);
          mainRep.push(...nextM.replacement);
          regionEnd = Math.max(regionEnd, nextM.baseEnd);
        }
        if (bi < branchEdits.length && branchEdits[bi].baseStart <= regionEnd) {
          const nextB = branchEdits[bi++];
          for (let p = regionEnd; p < nextB.baseStart; p++) branchRep.push(baseLines[p]);
          branchRep.push(...nextB.replacement);
          regionEnd = Math.max(regionEnd, nextB.baseEnd);
        }
      }

      while (cursor < regionStart) out.push(baseLines[cursor++]);

      if (mainRep.join('\n') === branchRep.join('\n')) {
        out.push(...mainRep);
      } else {
        conflictCount++;
        out.push('<<<<<<< main (atual)');
        out.push(...mainRep);
        out.push('=======');
        out.push(...branchRep);
        out.push('>>>>>>> branch');
      }
      cursor = regionEnd;
    }
  }

  while (cursor < baseLines.length) {
    out.push(baseLines[cursor++]);
  }

  return {
    hasConflict: conflictCount > 0,
    conflictCount,
    mergedText: out.join('\n'),
  };
}
