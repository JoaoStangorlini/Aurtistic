// Este programa é um software livre (Licença AGPLv3)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  compareNaturalNames,
  parseSortableDateMs,
  sortVaultFiles,
} from '../../src/lib/vault-sorting.ts';

const require = createRequire(import.meta.url);
const { isPathIgnoredByPortignoreChain } = require('../../servidor/portignore.js');

test('Natural Sort ordena nomes numéricos e datas EXIF de forma determinística', () => {
  assert.ok(compareNaturalNames('IMG_2.jpg', 'IMG_10.jpg') < 0);
  assert.ok(compareNaturalNames('foto 1.jpg', 'foto 10.jpg') < 0);

  const sortedByName = sortVaultFiles(
    [
      { name: 'IMG_10.jpg' },
      { name: 'IMG_2.jpg' },
      { name: 'IMG_1.jpg' },
      { name: 'IMG_100.jpg' },
    ],
    { field: 'name', direction: 'asc' }
  );
  assert.deepEqual(
    sortedByName.map((f) => f.name),
    ['IMG_1.jpg', 'IMG_2.jpg', 'IMG_10.jpg', 'IMG_100.jpg']
  );

  assert.equal(
    parseSortableDateMs('2026:04:11 14:30:00'),
    new Date('2026-04-11T14:30:00').getTime()
  );

  const sortedByDate = sortVaultFiles(
    [
      { name: 'b.jpg', modifiedAt: '2026:04:11 15:00:00' },
      { name: 'a.jpg', modifiedAt: '2026:04:11 09:00:00' },
    ],
    { field: 'date', direction: 'asc' }
  );
  assert.deepEqual(
    sortedByDate.map((f) => f.name),
    ['a.jpg', 'b.jpg']
  );
});

test('Isolamento de prefixo similar e .portignore em links de compartilhamento', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aurtistic-wave0-'));
  try {
    const eventoDir = path.join(tmpRoot, 'Evento');
    const evento2Dir = path.join(tmpRoot, 'Evento 2');
    const hiddenRawDir = path.join(eventoDir, 'raw');
    fs.mkdirSync(hiddenRawDir, { recursive: true });
    fs.mkdirSync(evento2Dir, { recursive: true });

    fs.writeFileSync(path.join(eventoDir, '.portignore'), 'raw/\nsecret.jpg\n', 'utf8');
    fs.writeFileSync(path.join(eventoDir, 'publica.jpg'), 'ok', 'utf8');
    fs.writeFileSync(path.join(eventoDir, 'secret.jpg'), 'secret', 'utf8');
    fs.writeFileSync(path.join(hiddenRawDir, 'raw_01.cr2'), 'raw', 'utf8');
    fs.writeFileSync(path.join(evento2Dir, 'vizinha.jpg'), 'other', 'utf8');

    const isAllowedPrefix = (prefix: string, rel: string) => {
      const p = prefix.toLowerCase();
      const r = rel.toLowerCase();
      return r === p || r.startsWith(`${p}/`);
    };

    assert.equal(isAllowedPrefix('Evento', 'Evento/publica.jpg'), true);
    assert.equal(isAllowedPrefix('Evento', 'Evento 2/vizinha.jpg'), false);

    assert.equal(isPathIgnoredByPortignoreChain(tmpRoot, 'Evento/publica.jpg', false), false);
    assert.equal(isPathIgnoredByPortignoreChain(tmpRoot, 'Evento/secret.jpg', false), true);
    assert.equal(isPathIgnoredByPortignoreChain(tmpRoot, 'Evento/raw/raw_01.cr2', false), true);
    assert.equal(isPathIgnoredByPortignoreChain(tmpRoot, 'Evento/.portignore', false), true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('servidor/server.js e migration 40 garantem bloqueio de fallback e .portignore em share/public_media', () => {
  const serverSource = fs.readFileSync(path.join(process.cwd(), 'servidor/server.js'), 'utf8');
  assert.match(serverSource, /strictCanonicalOnly\s*=\s*Boolean\(options\?\.strictCanonicalOnly\)/);
  assert.match(serverSource, /isPublicOrShare\s*=\s*req\.tenant\.purpose\s*===\s*'share'\s*\|\|\s*req\.tenant\.purpose\s*===\s*'public_media'/);
  assert.match(serverSource, /isTenantEntryPortignored\(req\.tenant\.userRoot,\s*cleanRel,\s*isDir\)/);

  const migration40 = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/newsqls/40_wave0_user_files_portignore.sql'),
    'utf8'
  );
  assert.match(migration40, /ADD COLUMN IF NOT EXISTS is_portignored BOOLEAN NOT NULL DEFAULT false/);
  assert.match(migration40, /COALESCE\(ufi\.is_portignored,\s*false\)\s*=\s*false/);
});
