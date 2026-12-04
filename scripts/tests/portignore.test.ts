// Este programa é um software livre (Licença AGPLv3)
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parsePortignoreRules,
  isPathIgnoredByPortignoreChain,
  toggleEntryInPortignoreContent,
} = require('../../servidor/portignore.js');

test('parsePortignoreRules ignora comentários # e linhas vazias', () => {
  const rules = parsePortignoreRules(`
# Comentário inicial
raw/

  # Outro comentário
*.tmp
!keep.tmp
`);
  assert.equal(rules.length, 3);
  assert.equal(rules[0].pattern, 'raw');
  assert.equal(rules[0].dirOnly, true);
  assert.equal(rules[1].pattern, '*.tmp');
  assert.equal(rules[2].isNegated, true);
});

test('isPathIgnoredByPortignoreChain bloqueia .portignore e herda regras de ancestrais', () => {
  const root = '/fake/portfolio';
  const mockFiles: Record<string, string> = {
    [path.join(root, '.portignore')]: 'raw/\n*.cr2\n',
    [path.join(root, 'Casamento', '.portignore')]: 'selecao_interna/\n!destaque.cr2\n',
  };
  const reader = (p: string) => mockFiles[p] ?? null;

  assert.equal(isPathIgnoredByPortignoreChain(root, '.portignore', false, reader), true);
  assert.equal(isPathIgnoredByPortignoreChain(root, 'Casamento/.portignore', false, reader), true);
  assert.equal(isPathIgnoredByPortignoreChain(root, 'Casamento/raw', true, reader), true);
  assert.equal(isPathIgnoredByPortignoreChain(root, 'Casamento/raw/foto1.jpg', false, reader), true);
  assert.equal(isPathIgnoredByPortignoreChain(root, 'Casamento/selecao_interna/a.jpg', false, reader), true);
  assert.equal(isPathIgnoredByPortignoreChain(root, 'Casamento/foto.cr2', false, reader), true);
  assert.equal(isPathIgnoredByPortignoreChain(root, 'Casamento/destaque.cr2', false, reader), false);
  assert.equal(isPathIgnoredByPortignoreChain(root, 'Casamento/final.jpg', false, reader), false);
});

test('toggleEntryInPortignoreContent evita duplicatas e preserva comentários #', () => {
  const initial = '# Pasta de RAWs\nraw/\n';
  const addedOnce = toggleEntryInPortignoreContent(initial, 'backup', true);
  assert.equal(addedOnce, '# Pasta de RAWs\nraw/\nbackup/\n');

  const addedTwice = toggleEntryInPortignoreContent(addedOnce, 'backup', true);
  assert.equal(addedTwice, '# Pasta de RAWs\nraw/\nbackup/\n');

  const removed = toggleEntryInPortignoreContent(addedTwice, 'backup', false);
  assert.equal(removed, '# Pasta de RAWs\nraw/\n');
});
