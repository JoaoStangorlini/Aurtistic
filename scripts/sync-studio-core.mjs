#!/usr/bin/env node
// Este programa é um software livre (Licença AGPLv3)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const AURTISTIC_ROOT = path.resolve(import.meta.dirname, '..');
const HUB_ROOT = path.resolve(
  process.env.HUB_LABDIV_ROOT || path.resolve(AURTISTIC_ROOT, '../HUB LabDiv')
);
const SOURCE_DIR = path.join(AURTISTIC_ROOT, 'packages/studio-core');
const TARGET_DIR = path.join(HUB_ROOT, 'packages/studio-core');
const LOCK_FILE_NAME = 'studio-core.lock.json';
const IGNORED_NAMES = new Set(['node_modules', '.DS_Store', '.git', LOCK_FILE_NAME]);
const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts']);

function printHelp() {
  console.log(`Uso: node scripts/sync-studio-core.mjs [--check | --help]

Sincroniza deterministicamente packages/studio-core entre Aurtistic e HUB LabDiv:
  (sem flags)  Copia packages/studio-core -> HUB LabDiv/packages/studio-core e gera studio-core.lock.json
  --check      Valida 0 imports '@/' internos e compara SHA-256 entre fonte, lock e destino HUB
  --help       Exibe esta ajuda`);
}

function collectFiles(dir, baseDir = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    if (IGNORED_NAMES.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(baseDir, fullPath).split(path.sep).join('/');
    if (entry.isDirectory()) {
      collectFiles(fullPath, baseDir, out);
    } else if (entry.isFile()) {
      out.push({ relPath, fullPath });
    }
  }
  return out;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function buildHashMap(rootDir) {
  const files = collectFiles(rootDir);
  const map = {};
  for (const item of files) {
    map[item.relPath] = sha256File(item.fullPath);
  }
  return { files, map };
}

function findForbiddenRootAliasImports(rootDir) {
  const files = collectFiles(rootDir);
  const violations = [];
  const pattern = /(?:from\s+['"]@\/|import\(\s*['"]@\/|require\(\s*['"]@\/)/;

  for (const item of files) {
    const ext = path.extname(item.fullPath);
    if (!CODE_EXTENSIONS.has(ext)) continue;
    const lines = fs.readFileSync(item.fullPath, 'utf8').split('\n');
    lines.forEach((line, idx) => {
      if (pattern.test(line)) {
        violations.push(`${item.relPath}:${idx + 1}: ${line.trim()}`);
      }
    });
  }
  return violations;
}

function removeStaleTargets(targetRoot, expectedSet) {
  if (!fs.existsSync(targetRoot)) return;
  const existing = collectFiles(targetRoot);
  for (const item of existing) {
    if (!expectedSet.has(item.relPath)) {
      fs.rmSync(item.fullPath, { force: true });
    }
  }
}

function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    printHelp();
    process.exit(0);
  }

  const isCheck = args.has('--check');

  if (!fs.existsSync(SOURCE_DIR)) {
    if (isCheck) {
      console.log('ℹ️ packages/studio-core ainda não extraído (previsto no M7); gate pré-M7 OK.');
      process.exit(0);
    }
    console.error(`❌ Diretório fonte ausente: ${SOURCE_DIR}`);
    process.exit(1);
  }

  const aliasViolations = findForbiddenRootAliasImports(SOURCE_DIR);
  if (aliasViolations.length > 0) {
    console.error('❌ Imports proibidos com "@/" detectados dentro de packages/studio-core:');
    for (const v of aliasViolations) {
      console.error(`   - ${v}`);
    }
    process.exit(1);
  }

  const { files, map: sourceMap } = buildHashMap(SOURCE_DIR);

  if (isCheck) {
    if (!fs.existsSync(TARGET_DIR)) {
      console.error(`❌ Destino HUB ausente: ${TARGET_DIR}. Rode sem --check no M8.`);
      process.exit(1);
    }
    const { map: targetMap } = buildHashMap(TARGET_DIR);
    const sourceLockPath = path.join(SOURCE_DIR, LOCK_FILE_NAME);
    const targetLockPath = path.join(TARGET_DIR, LOCK_FILE_NAME);

    if (!fs.existsSync(sourceLockPath) || !fs.existsSync(targetLockPath)) {
      console.error('❌ studio-core.lock.json ausente na origem ou destino.');
      process.exit(1);
    }

    const sourceKeys = Object.keys(sourceMap);
    const targetKeys = Object.keys(targetMap);
    if (JSON.stringify(sourceKeys) !== JSON.stringify(targetKeys)) {
      console.error('❌ Divergência na lista de arquivos entre Aurtistic e HUB packages/studio-core.');
      process.exit(1);
    }
    for (const key of sourceKeys) {
      if (sourceMap[key] !== targetMap[key]) {
        console.error(`❌ Hash divergente em ${key}`);
        process.exit(1);
      }
    }

    const lockSource = JSON.parse(fs.readFileSync(sourceLockPath, 'utf8'));
    if (JSON.stringify(lockSource.files) !== JSON.stringify(sourceMap)) {
      console.error('❌ studio-core.lock.json desatualizado em relação a packages/studio-core.');
      process.exit(1);
    }

    console.log(`✅ sync-studio-core --check OK (${sourceKeys.length} arquivos sincronizados, 0 imports "@/").`);
    process.exit(0);
  }

  fs.mkdirSync(TARGET_DIR, { recursive: true });
  const expectedSet = new Set(files.map((f) => f.relPath));
  removeStaleTargets(TARGET_DIR, expectedSet);

  for (const item of files) {
    const destPath = path.join(TARGET_DIR, item.relPath);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(item.fullPath, destPath);
  }

  const lockPayload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    fileCount: files.length,
    files: sourceMap,
  };
  const lockJson = `${JSON.stringify(lockPayload, null, 2)}\n`;
  fs.writeFileSync(path.join(SOURCE_DIR, LOCK_FILE_NAME), lockJson, 'utf8');
  fs.writeFileSync(path.join(TARGET_DIR, LOCK_FILE_NAME), lockJson, 'utf8');

  console.log(`✅ packages/studio-core sincronizado (${files.length} arquivos -> ${TARGET_DIR}).`);
}

main();
