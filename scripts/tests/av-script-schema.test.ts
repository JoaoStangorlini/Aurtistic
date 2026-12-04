// Este programa é um software livre (Licença AGPLv3)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyAvScript,
  generateOrderKeyBetween,
  mergeAvScriptThreeWay,
  type AvScriptDocument,
} from '../../packages/studio-core/src/lib/av-script-schema.ts';

function cloneDoc(doc: AvScriptDocument): AvScriptDocument {
  return JSON.parse(JSON.stringify(doc)) as AvScriptDocument;
}

test('generateOrderKeyBetween: gera chaves lexicográficas estritamente ordenadas', () => {
  const k1 = generateOrderKeyBetween(null, null);
  const k2 = generateOrderKeyBetween(k1, null);
  const mid = generateOrderKeyBetween(k1, k2);
  const before = generateOrderKeyBetween(null, k1);

  assert.ok(before < k1, `esperado ${before} < ${k1}`);
  assert.ok(k1 < mid, `esperado ${k1} < ${mid}`);
  assert.ok(mid < k2, `esperado ${mid} < ${k2}`);
});

test('mergeAvScriptThreeWay: mescla cenas simultâneas ordenando por orderKey', () => {
  const base = createEmptyAvScript('Roteiro Base');
  base.rows = [
    {
      id: 'row-1',
      orderKey: 'a0',
      sceneNumber: 1,
      cells: {
        dur: { value: '10s', durationSec: 10 },
        vis: { value: 'Plano aberto' },
      },
    },
    {
      id: 'row-2',
      orderKey: 'b0',
      sceneNumber: 2,
      cells: {
        dur: { value: '20s', durationSec: 20 },
        vis: { value: 'Plano fechado' },
      },
    },
  ];

  // Ours insere cena entre row-1 e row-2 e edita vis de row-1
  const ours = cloneDoc(base);
  const midKey = generateOrderKeyBetween('a0', 'b0');
  ours.rows.push({
    id: 'row-ours',
    orderKey: midKey,
    cells: {
      dur: { value: '5s', durationSec: 5 },
      vis: { value: 'Inserção Ours' },
    },
  });
  ours.rows[0].cells.vis = { value: 'Plano aberto atualizado' };

  // Theirs insere cena após row-2 e edita vis de row-2
  const theirs = cloneDoc(base);
  const afterKey = generateOrderKeyBetween('b0', null);
  theirs.rows.push({
    id: 'row-theirs',
    orderKey: afterKey,
    cells: {
      dur: { value: '15s', durationSec: 15 },
      vis: { value: 'Inserção Theirs' },
    },
  });
  theirs.rows[1].cells.vis = { value: 'Plano fechado atualizado' };

  const result = mergeAvScriptThreeWay(base, ours, theirs);

  assert.equal(result.hasConflicts, false);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(
    result.merged.rows.map((r) => r.id),
    ['row-1', 'row-ours', 'row-2', 'row-theirs'],
  );
  assert.deepEqual(
    result.merged.rows.map((r) => r.sceneNumber),
    [1, 2, 3, 4],
  );
  assert.equal(result.merged.rows[0].cells.vis.value, 'Plano aberto atualizado');
  assert.equal(result.merged.rows[2].cells.vis.value, 'Plano fechado atualizado');
});

test('mergeAvScriptThreeWay: detecta conflito quando ours e theirs alteram a mesma célula', () => {
  const base = createEmptyAvScript('Conflito');
  base.rows = [
    {
      id: 'row-1',
      orderKey: 'a0',
      cells: { vis: { value: 'Original' } },
    },
  ];

  const ours = cloneDoc(base);
  ours.rows[0].cells.vis = { value: 'Versão A' };

  const theirs = cloneDoc(base);
  theirs.rows[0].cells.vis = { value: 'Versão B' };

  const result = mergeAvScriptThreeWay(base, ours, theirs);

  assert.equal(result.hasConflicts, true);
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.conflicts[0], {
    rowId: 'row-1',
    colId: 'vis',
    baseValue: 'Original',
    oursValue: 'Versão A',
    theirsValue: 'Versão B',
  });
});

test('mergeAvScriptThreeWay: remove cena deletada quando o outro lado não modificou', () => {
  const base = createEmptyAvScript('Deleção');
  base.rows = [
    { id: 'r1', orderKey: 'a0', cells: { vis: { value: 'Cena 1' } } },
    { id: 'r2', orderKey: 'b0', cells: { vis: { value: 'Cena 2' } } },
  ];

  const ours = cloneDoc(base);
  ours.rows = ours.rows.filter((r) => r.id !== 'r2');

  const theirs = cloneDoc(base);

  const result = mergeAvScriptThreeWay(base, ours, theirs);
  assert.equal(result.hasConflicts, false);
  assert.deepEqual(
    result.merged.rows.map((r) => r.id),
    ['r1'],
  );
});
