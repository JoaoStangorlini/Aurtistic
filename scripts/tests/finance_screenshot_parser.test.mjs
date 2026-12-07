// Este programa é um software livre (Licença AGPLv3)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const src = fs.readFileSync(
  path.join(root, 'src/lib/finance/screenshot-finance-parser.ts'),
  'utf8'
);
const transpiled = ts.transpileModule(src, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
    esModuleInterop: true,
  },
}).outputText;

const mod = { exports: {} };
new Function('require', 'module', 'exports', transpiled)(
  () => {
    throw new Error('Unexpected require');
  },
  mod,
  mod.exports
);

const { parseGeminiFinanceResponse, normalizeFinanceDate, detectDuplicateFinanceTransaction } =
  mod.exports;

// 1. Date normalization infers reference year for DD/MM
assert.equal(normalizeFinanceDate('12/05', 2026, '2026-12-07'), '2026-05-12');
assert.equal(normalizeFinanceDate('2026-11-30', 2026, '2026-12-07'), '2026-11-30');

// 2. Ignores summary lines, matches account/category, flags duplicate
const accounts = [
  { id: 'acc-1', name: 'Nubank', dimensao: 'pessoal' },
  { id: 'acc-2', name: 'Banco do Brasil', dimensao: 'labdiv' },
];
const categories = [
  { id: 'cat-1', name: 'Alimentação', kind: 'expense' },
  { id: 'cat-2', name: 'Salário', kind: 'income' },
];
const existing = [
  {
    id: 'tx-1',
    account_id: 'acc-1',
    amount_cents: 4590,
    due_date: '2026-12-05',
    competence_date: '2026-12-05',
    title: 'Padaria Central',
    status: 'settled',
  },
];

const parsed = parseGeminiFinanceResponse(
  JSON.stringify({
    transactions: [
      {
        tempId: '1',
        description: 'Saldo do dia',
        amount: 1200,
        type: 'income',
        date: '05/12',
        suggestedCategoryName: '',
        suggestedAccountName: 'Nubank',
      },
      {
        tempId: '2',
        description: 'Padaria Central',
        amount: 45.9,
        type: 'expense',
        date: '05/12',
        suggestedCategoryName: 'Alimentação',
        suggestedAccountName: 'Nubank',
      },
      {
        tempId: '3',
        description: 'Bolsa CNPq',
        amount: 1500,
        type: 'income',
        date: '2026-12-01',
        suggestedCategoryName: 'Salário',
        suggestedAccountName: 'Banco do Brasil',
      },
    ],
  }),
  {
    accounts,
    categories,
    existingTransactions: existing,
    referenceYear: 2026,
    defaultAccountId: 'acc-1',
    defaultDimensao: 'pessoal',
  }
);

assert.equal(parsed.length, 2);
assert.equal(parsed[0].description, 'Padaria Central');
assert.equal(parsed[0].amountCents, 4590);
assert.equal(parsed[0].categoryId, 'cat-1');
assert.equal(parsed[0].accountId, 'acc-1');
assert.equal(parsed[0].isPossibleDuplicate, true);
assert.equal(parsed[0].selected, false);

assert.equal(parsed[1].description, 'Bolsa CNPq');
assert.equal(parsed[1].type, 'income');
assert.equal(parsed[1].accountId, 'acc-2');
assert.equal(parsed[1].dimensao, 'labdiv');
assert.equal(parsed[1].isPossibleDuplicate, false);
assert.equal(parsed[1].selected, true);

// 3. Duplicate detector ignores cancelled
const dupCancelled = detectDuplicateFinanceTransaction(
  { date: '2026-12-05', amountCents: 4590, accountId: 'acc-1' },
  [{ ...existing[0], status: 'cancelled' }]
);
assert.equal(dupCancelled.isDuplicate, false);

console.log('finance_screenshot_parser.test.mjs: ALL PASSED');
