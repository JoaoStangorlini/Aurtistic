// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import {
  computeLineDiff,
  buildSplitDiffRows,
  applyLineSuggestion,
  checkThreeWayMergeable,
} from '../src/lib/studio/text-diff.ts';

console.log('================================================================');
console.log('TESTES: MOTOR DE DIFF LCS, SPLIT ROWS & 3-WAY MERGE (M5.1 / G4)');
console.log('================================================================\n');

// 1. computeLineDiff básico
{
  const oldText = 'Linha 1\nLinha 2\nLinha 3';
  const newText = 'Linha 1\nLinha 2 editada\nLinha 3\nLinha 4';
  const ops = computeLineDiff(oldText, newText);
  assert.equal(ops.filter((o) => o.type === 'eq').length, 2);
  assert.equal(ops.filter((o) => o.type === 'del').length, 1);
  assert.equal(ops.filter((o) => o.type === 'add').length, 2);
  console.log('✔ computeLineDiff detecta igualdades, deleções e adições corretamente.');
}

// 2. buildSplitDiffRows
{
  const ops = computeLineDiff('A\nB\nC', 'A\nB2\nC');
  const rows = buildSplitDiffRows(ops);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].left?.text, 'B');
  assert.equal(rows[1].right?.text, 'B2');
  console.log('✔ buildSplitDiffRows pareia blocos alterados lado a lado.');
}

// 3. applyLineSuggestion
{
  const src = 'Título\nParágrafo antigo 1\nParágrafo antigo 2\nRodapé';
  const updated = applyLineSuggestion(src, 2, 3, 'Parágrafo novo');
  assert.equal(updated, 'Título\nParágrafo novo\nRodapé');
  console.log('✔ applyLineSuggestion substitui intervalo de linhas 1-based inclusivo.');
}

// 4. Garantia 4: 3-way merge baseado em LCS com deslocamento de linhas (sem conflito)
{
  const base = ['Introdução', 'Corpo A', 'Corpo B', 'Conclusão'].join('\n');
  // Main insere 2 linhas no topo, deslocando todas as linhas abaixo
  const main = ['Título Novo', 'Subtítulo', 'Introdução', 'Corpo A', 'Corpo B', 'Conclusão'].join('\n');
  // Branch edita "Conclusão" sem saber das 2 linhas inseridas na main
  const branch = ['Introdução', 'Corpo A', 'Corpo B', 'Conclusão revisada com CTA'].join('\n');

  const res = checkThreeWayMergeable(base, main, branch);
  assert.equal(res.hasConflict, false, 'Não deve haver conflito quando hunks não se sobrepõem mesmo com shift de linhas');
  assert.equal(res.conflictCount, 0);
  assert.equal(
    res.mergedText,
    ['Título Novo', 'Subtítulo', 'Introdução', 'Corpo A', 'Corpo B', 'Conclusão revisada com CTA'].join('\n')
  );
  console.log('✔ checkThreeWayMergeable (LCS) mescla edições deslocadas sem falso conflito.');
}

// 5. 3-way merge com conflito real na mesma região
{
  const base = ['Introdução', 'Dados: 10%', 'Conclusão'].join('\n');
  const main = ['Introdução', 'Dados: 15% (IBGE)', 'Conclusão'].join('\n');
  const branch = ['Introdução', 'Dados: 20% (USP)', 'Conclusão'].join('\n');

  const res = checkThreeWayMergeable(base, main, branch);
  assert.equal(res.hasConflict, true);
  assert.ok(res.conflictCount >= 1);
  assert.ok(res.mergedText.includes('<<<<<<< main (atual)'));
  assert.ok(res.mergedText.includes('>>>>>>> branch'));
  console.log('✔ checkThreeWayMergeable sinaliza conflito explícito quando ambos alteram o mesmo trecho.');
}

console.log('\n✅ Todos os testes do motor de diff passaram!');
