// Este programa é um software livre (Licença AGPLv3)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addMonthsClamped,
  computeAccountBalanceCents,
  computeGlobalBalanceCents,
  projectRecurringDates,
  splitInstallmentCents,
} from '../../src/lib/finance/recurring-projector.ts';

test('addMonthsClamped & projectRecurringDates: clamping para dias 29/30/31', () => {
  assert.equal(addMonthsClamped('2025-01-31', 1), '2025-02-28');
  assert.equal(addMonthsClamped('2024-01-31', 1), '2024-02-29'); // ano bissexto
  assert.equal(addMonthsClamped('2025-01-31', 3), '2025-04-30');

  const dates31 = projectRecurringDates(
    {
      frequency: 'monthly',
      day_of_month: 31,
      start_date: '2025-01-31',
      end_date: null,
      is_active: true,
    },
    '2025-01-01',
    '2025-05-31',
  );

  assert.deepEqual(dates31, [
    '2025-01-31',
    '2025-02-28',
    '2025-03-31',
    '2025-04-30',
    '2025-05-31',
  ]);

  const leapFeb29 = projectRecurringDates(
    {
      frequency: 'yearly',
      day_of_month: 29,
      start_date: '2024-02-29',
      end_date: null,
      is_active: true,
    },
    '2024-01-01',
    '2026-12-31',
  );

  assert.deepEqual(leapFeb29, ['2024-02-29', '2025-02-28', '2026-02-28']);
});

test('splitInstallmentCents: absorve resto de centavos na 1ª parcela', () => {
  assert.deepEqual(splitInstallmentCents(1000, 3), [334, 333, 333]);
  assert.deepEqual(splitInstallmentCents(10000, 3), [3334, 3333, 3333]);
  assert.deepEqual(splitInstallmentCents(200, 2), [100, 100]);
  assert.deepEqual(splitInstallmentCents(10, 4), [4, 2, 2, 2]);

  assert.throws(() => splitInstallmentCents(100, 0));
  assert.throws(() => splitInstallmentCents(0, 2));
});

test('computeAccountBalanceCents & computeGlobalBalanceCents: considera apenas settled e contas ativas', () => {
  const accounts = [
    { id: 'acc-1', initial_balance_cents: 10000, is_archived: false },
    { id: 'acc-2', initial_balance_cents: 5000, is_archived: false },
    { id: 'acc-arch', initial_balance_cents: 99999, is_archived: true },
  ];

  const txs = [
    { account_id: 'acc-1', destination_account_id: null, kind: 'income' as const, amount_cents: 2500, status: 'settled' as const },
    { account_id: 'acc-1', destination_account_id: null, kind: 'expense' as const, amount_cents: 1000, status: 'settled' as const },
    { account_id: 'acc-1', destination_account_id: 'acc-2', kind: 'transfer' as const, amount_cents: 1500, status: 'settled' as const },
    { account_id: 'acc-1', destination_account_id: null, kind: 'expense' as const, amount_cents: 5000, status: 'pending' as const },
  ];

  assert.equal(computeAccountBalanceCents(accounts[0], txs), 10000);
  assert.equal(computeAccountBalanceCents(accounts[1], txs), 6500);
  assert.equal(computeGlobalBalanceCents(accounts, txs), 16500);
});
