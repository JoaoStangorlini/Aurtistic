// Este programa é um software livre (Licença AGPLv3)

import type {
  FinanceAccount,
  FinanceRecurringRule,
  FinanceTransaction,
} from './finance-types';

const MS_PER_DAY = 86_400_000;

interface ParsedISODate {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

function parseISODate(iso: string): ParsedISODate {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return { year: y, month: m, day: d };
}

function formatISODate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function toUTCMs(iso: string): number {
  const { year, month, day } = parseISODate(iso);
  return Date.UTC(year, month - 1, day);
}

function fromUTCMs(ms: number): string {
  const d = new Date(ms);
  return formatISODate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/**
 * Adiciona `monthsToAdd` meses a uma data ISO (YYYY-MM-DD) aplicando clamping
 * de fim de mês (ex.: 31/01 + 1 mês -> 28/02 ou 29/02).
 */
export function addMonthsClamped(isoDate: string, monthsToAdd: number): string {
  const { year, month, day } = parseISODate(isoDate);
  const totalMonths = year * 12 + (month - 1) + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = getDaysInMonth(targetYear, targetMonth);
  return formatISODate(targetYear, targetMonth, Math.min(day, maxDay));
}

/**
 * Projeta todas as datas de ocorrência (YYYY-MM-DD) de uma regra de recorrência
 * dentro do intervalo fechado [fromDate, toDate], respeitando start_date, end_date
 * e clamping de fim de mês para regras mensais/anuais.
 */
export function projectRecurringDates(
  rule: Pick<
    FinanceRecurringRule,
    'frequency' | 'day_of_month' | 'start_date' | 'end_date' | 'is_active'
  >,
  fromDate: string,
  toDate: string
): string[] {
  if (!rule.is_active) return [];

  const effectiveEnd =
    rule.end_date && rule.end_date < toDate ? rule.end_date : toDate;

  if (effectiveEnd < rule.start_date || effectiveEnd < fromDate) {
    return [];
  }

  const start = parseISODate(rule.start_date);
  const from = parseISODate(fromDate);
  const end = parseISODate(effectiveEnd);
  const results: string[] = [];

  if (rule.frequency === 'weekly' || rule.frequency === 'biweekly') {
    const stepDays = rule.frequency === 'weekly' ? 7 : 14;
    const stepMs = stepDays * MS_PER_DAY;
    const startMs = toUTCMs(rule.start_date);
    const fromMs = toUTCMs(fromDate);
    const endMs = toUTCMs(effectiveEnd);

    let cursorMs = startMs;
    if (cursorMs < fromMs) {
      const steps = Math.ceil((fromMs - cursorMs) / stepMs);
      cursorMs += steps * stepMs;
    }

    while (cursorMs <= endMs) {
      results.push(fromUTCMs(cursorMs));
      cursorMs += stepMs;
    }

    return results;
  }

  if (rule.frequency === 'monthly') {
    const targetDay = rule.day_of_month ?? start.day;
    const startMonthIdx = start.year * 12 + (start.month - 1);
    const fromMonthIdx = from.year * 12 + (from.month - 1);
    const endMonthIdx = end.year * 12 + (end.month - 1);

    const firstIdx = Math.max(startMonthIdx, fromMonthIdx);
    for (let idx = firstIdx; idx <= endMonthIdx; idx++) {
      const year = Math.floor(idx / 12);
      const month = (idx % 12) + 1;
      const clampedDay = Math.min(targetDay, getDaysInMonth(year, month));
      const candidate = formatISODate(year, month, clampedDay);
      if (
        candidate >= rule.start_date &&
        candidate >= fromDate &&
        candidate <= effectiveEnd
      ) {
        results.push(candidate);
      }
    }

    return results;
  }

  // yearly
  const targetMonth = start.month;
  const targetDay = rule.day_of_month ?? start.day;
  const firstYear = Math.max(start.year, from.year);

  for (let year = firstYear; year <= end.year; year++) {
    const clampedDay = Math.min(targetDay, getDaysInMonth(year, targetMonth));
    const candidate = formatISODate(year, targetMonth, clampedDay);
    if (
      candidate >= rule.start_date &&
      candidate >= fromDate &&
      candidate <= effectiveEnd
    ) {
      results.push(candidate);
    }
  }

  return results;
}

/**
 * Divide `totalCents` em `totalInstallments` parcelas inteiras em centavos,
 * absorvendo o resto (`totalCents % totalInstallments`) na 1ª parcela.
 */
export function splitInstallmentCents(
  totalCents: number,
  totalInstallments: number
): number[] {
  if (!Number.isInteger(totalInstallments) || totalInstallments < 1) {
    throw new Error('totalInstallments deve ser um inteiro >= 1.');
  }
  if (!Number.isInteger(totalCents) || totalCents <= 0) {
    throw new Error('totalCents deve ser um inteiro > 0.');
  }

  const base = Math.floor(totalCents / totalInstallments);
  const remainder = totalCents % totalInstallments;

  const parts: number[] = [];
  for (let i = 0; i < totalInstallments; i++) {
    parts.push(i === 0 ? base + remainder : base);
  }
  return parts;
}

/**
 * Calcula o saldo dinâmico atual de uma conta:
 * initial_balance_cents + receitas liquidadas - despesas liquidadas
 * + transferências liquidadas recebidas - transferências liquidadas enviadas.
 */
export function computeAccountBalanceCents(
  account: Pick<FinanceAccount, 'id' | 'initial_balance_cents'>,
  transactions: Array<
    Pick<
      FinanceTransaction,
      'account_id' | 'destination_account_id' | 'kind' | 'amount_cents' | 'status'
    >
  >
): number {
  let balance = account.initial_balance_cents;

  for (const tx of transactions) {
    if (tx.status !== 'settled') continue;

    if (tx.kind === 'income' && tx.account_id === account.id) {
      balance += tx.amount_cents;
    } else if (tx.kind === 'expense' && tx.account_id === account.id) {
      balance -= tx.amount_cents;
    } else if (tx.kind === 'transfer') {
      if (tx.account_id === account.id) {
        balance -= tx.amount_cents;
      }
      if (tx.destination_account_id === account.id) {
        balance += tx.amount_cents;
      }
    }
  }

  return balance;
}

/**
 * Calcula o saldo global somando o saldo dinâmico de todas as contas não arquivadas.
 */
export function computeGlobalBalanceCents(
  accounts: Array<Pick<FinanceAccount, 'id' | 'initial_balance_cents' | 'is_archived'>>,
  transactions: Array<
    Pick<
      FinanceTransaction,
      'account_id' | 'destination_account_id' | 'kind' | 'amount_cents' | 'status'
    >
  >
): number {
  let total = 0;
  for (const account of accounts) {
    if (account.is_archived) continue;
    total += computeAccountBalanceCents(account, transactions);
  }
  return total;
}
