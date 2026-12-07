// Este programa é um software livre (Licença AGPLv3)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  computeCascadedFolderPath,
  computeShareLinkFolderUpdates,
  validateFolderMoveTarget,
} from '../../src/lib/vault/folder-move-utils.ts';

const require = createRequire(import.meta.url);
const { isPathIgnoredByPortignoreChain } = require('../../servidor/portignore.js');

test('validateFolderMoveTarget permite movimentação válida e bloqueia ciclos e raízes padrão', () => {
  const valid = validateFolderMoveTarget('Portfolio/Ensaios/2026', 'Projetos');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.oldPath, 'Portfolio/Ensaios/2026');
    assert.equal(valid.newPath, 'Projetos/2026');
  }

  // Raízes padrão protegidas
  for (const root of ['Documentos', 'Portfolio', 'Projetos', 'Privado']) {
    const res = validateFolderMoveTarget(root, 'Projetos');
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.reason, 'protected_root');
  }

  // Mesmo diretório de origem
  const same = validateFolderMoveTarget('Portfolio/Ensaios/2026', 'Portfolio/Ensaios');
  assert.equal(same.ok, false);
  if (!same.ok) assert.equal(same.reason, 'same_location');

  // Anti-ciclo: dentro de si mesma
  const selfCycle = validateFolderMoveTarget('Portfolio/Ensaios', 'Portfolio/Ensaios');
  assert.equal(selfCycle.ok, false);
  if (!selfCycle.ok) assert.equal(selfCycle.reason, 'cycle');

  // Anti-ciclo: dentro de subpasta descendente (inclusive case-insensitive)
  const deepCycle = validateFolderMoveTarget('Portfolio/Ensaios', 'portfolio/ensaios/2026/Brutos');
  assert.equal(deepCycle.ok, false);
  if (!deepCycle.ok) assert.equal(deepCycle.reason, 'cycle');
});

test('computeShareLinkFolderUpdates atualiza folder_path exato e descendentes sem afetar irmãos', () => {
  const links = [
    { id: 'link-exact', folder_path: 'Portfolio/Ensaios' },
    { id: 'link-child', folder_path: 'Portfolio/Ensaios/Casamento/Alta' },
    { id: 'link-sibling', folder_path: 'Portfolio/Ensaios2' },
    { id: 'link-other', folder_path: 'Documentos/Contratos' },
  ];

  const updates = computeShareLinkFolderUpdates(links, 'Portfolio/Ensaios', 'Projetos/Ensaios');
  assert.deepEqual(updates, [
    { id: 'link-exact', folder_path: 'Projetos/Ensaios' },
    { id: 'link-child', folder_path: 'Projetos/Ensaios/Casamento/Alta' },
  ]);

  assert.equal(computeCascadedFolderPath('Portfolio/Ensaios', 'Portfolio/Ensaios', 'Projetos/Ensaios'), 'Projetos/Ensaios');
  assert.equal(computeCascadedFolderPath('Portfolio/Ensaios/Sub', 'Portfolio/Ensaios', 'Projetos/Ensaios'), 'Projetos/Ensaios/Sub');
  assert.equal(computeCascadedFolderPath('Portfolio/Ensaios2', 'Portfolio/Ensaios', 'Projetos/Ensaios'), null);
});

test('Movimentação de pasta para dentro/fora de árvore .portignore recalcula visibilidade dos descendentes', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wave4-portignore-'));
  try {
    fs.mkdirSync(path.join(tmpRoot, 'Ocultos', 'ClienteX'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'Publicos', 'ClienteX'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, '.portignore'), 'Ocultos/\n', 'utf8');
    fs.writeFileSync(path.join(tmpRoot, 'Ocultos', 'ClienteX', 'foto1.jpg'), 'x', 'utf8');
    fs.writeFileSync(path.join(tmpRoot, 'Publicos', 'ClienteX', 'foto1.jpg'), 'x', 'utf8');

    // Dentro da árvore ignorada por .portignore
    assert.equal(isPathIgnoredByPortignoreChain(tmpRoot, 'Ocultos/ClienteX', true), true);
    assert.equal(isPathIgnoredByPortignoreChain(tmpRoot, 'Ocultos/ClienteX/foto1.jpg', false), true);

    // Após mover para fora da árvore ignorada
    assert.equal(isPathIgnoredByPortignoreChain(tmpRoot, 'Publicos/ClienteX', true), false);
    assert.equal(isPathIgnoredByPortignoreChain(tmpRoot, 'Publicos/ClienteX/foto1.jpg', false), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
