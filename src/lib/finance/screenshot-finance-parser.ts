// Este programa é um software livre (Licença AGPLv3)
import type {
  FinanceAccount,
  FinanceCategory,
  FinanceTransaction,
  FinanceTransactionKind,
} from './finance-types';

export interface ParsedFinanceScreenshotItem {
  tempId: string;
  description: string;
  amountCents: number;
  type: FinanceTransactionKind;
  date: string;
  accountId: string;
  destinationAccountId: string | null;
  categoryId: string | null;
  dimensao: string;
  selected: boolean;
  isPossibleDuplicate: boolean;
  duplicateReason?: string;
}

export const GEMINI_FINANCE_SCREENSHOT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    transactions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          tempId: { type: 'STRING' },
          description: { type: 'STRING' },
          amount: { type: 'NUMBER' },
          type: {
            type: 'STRING',
            enum: ['income', 'expense', 'transfer'],
          },
          date: { type: 'STRING' },
          suggestedCategoryName: { type: 'STRING' },
          suggestedAccountName: { type: 'STRING' },
        },
        required: [
          'tempId',
          'description',
          'amount',
          'type',
          'date',
          'suggestedCategoryName',
          'suggestedAccountName',
        ],
      },
    },
  },
  required: ['transactions'],
} as const;

function stripJsonCodeFences(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return trimmed;
}

export function normalizeFinanceDate(raw: unknown, referenceYear: number, fallbackDate: string): string {
  if (typeof raw !== 'string') return fallbackDate;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const brFull = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (brFull) {
    const day = brFull[1].padStart(2, '0');
    const month = brFull[2].padStart(2, '0');
    const yearRaw = brFull[3].length === 2 ? `20${brFull[3]}` : brFull[3];
    return `${yearRaw}-${month}-${day}`;
  }

  const dayMonth = s.match(/^(\d{1,2})[\/\-](\d{1,2})$/);
  if (dayMonth) {
    const day = dayMonth[1].padStart(2, '0');
    const month = dayMonth[2].padStart(2, '0');
    return `${referenceYear}-${month}-${day}`;
  }

  return fallbackDate;
}

export function normalizeFinanceKind(raw: unknown): FinanceTransactionKind {
  if (typeof raw !== 'string') return 'expense';
  const v = raw.trim().toLowerCase();
  if (v === 'income' || v === 'receita' || v === 'entrada' || v === 'credito' || v === 'crédito') {
    return 'income';
  }
  if (v === 'transfer' || v === 'transferencia' || v === 'transferência') {
    return 'transfer';
  }
  return 'expense';
}

function matchByName<T extends { id: string; name: string }>(
  rawName: unknown,
  items: T[]
): T | undefined {
  if (typeof rawName !== 'string' || items.length === 0) return undefined;
  const target = rawName.trim().toLowerCase();
  if (!target) return undefined;

  return (
    items.find((item) => item.name.trim().toLowerCase() === target) ||
    items.find((item) => {
      const n = item.name.trim().toLowerCase();
      return n.includes(target) || target.includes(n);
    })
  );
}

export function detectDuplicateFinanceTransaction(
  candidate: { date: string; amountCents: number; accountId: string },
  existingTransactions: Pick<
    FinanceTransaction,
    'id' | 'account_id' | 'amount_cents' | 'due_date' | 'competence_date' | 'title' | 'status'
  >[]
): { isDuplicate: boolean; reason?: string } {
  if (!candidate.accountId || candidate.amountCents <= 0) {
    return { isDuplicate: false };
  }

  const match = existingTransactions.find((tx) => {
    if (tx.status === 'cancelled') return false;
    if (tx.account_id !== candidate.accountId) return false;
    if (tx.amount_cents !== candidate.amountCents) return false;
    return tx.due_date === candidate.date || tx.competence_date === candidate.date;
  });

  if (!match) return { isDuplicate: false };
  return {
    isDuplicate: true,
    reason: `Possível duplicidade: já existe "${match.title}" com mesmo valor em ${candidate.date}.`,
  };
}

export function parseGeminiFinanceResponse(
  raw: unknown,
  opts: {
    accounts: Pick<FinanceAccount, 'id' | 'name' | 'dimensao'>[];
    categories: Pick<FinanceCategory, 'id' | 'name' | 'kind'>[];
    existingTransactions: Pick<
      FinanceTransaction,
      'id' | 'account_id' | 'amount_cents' | 'due_date' | 'competence_date' | 'title' | 'status'
    >[];
    referenceYear?: number;
    fallbackDate?: string;
    defaultAccountId?: string;
    defaultDimensao?: string;
  }
): ParsedFinanceScreenshotItem[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const cleaned = stripJsonCodeFences(raw);
    if (!cleaned) return [];
    parsed = JSON.parse(cleaned);
  }

  const rawItems: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { transactions?: unknown }).transactions)
      ? ((parsed as { transactions: unknown[] }).transactions)
      : [];

  const referenceYear = opts.referenceYear ?? new Date().getFullYear();
  const fallbackDate = opts.fallbackDate ?? new Date().toISOString().slice(0, 10);
  const fallbackAccountId = opts.defaultAccountId || opts.accounts[0]?.id || '';
  const seenTempIds = new Set<string>();
  const results: ParsedFinanceScreenshotItem[] = [];

  for (let idx = 0; idx < rawItems.length; idx += 1) {
    const item = rawItems[idx];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;

    const description =
      typeof rec.description === 'string' ? rec.description.trim().slice(0, 180) : '';
    if (!description) continue;

    // Ignora linhas de resumo/saldo caso o modelo tenha deixado escapar
    if (/^(saldo\s+(do\s+dia|anterior|atual|final)|limite\s+dispon[ií]vel|total\s+da\s+fatura)/i.test(description)) {
      continue;
    }

    const numericAmount =
      typeof rec.amount === 'number'
        ? Math.abs(rec.amount)
        : typeof rec.amount === 'string'
          ? Math.abs(Number(rec.amount.replace(',', '.')))
          : 0;
    const amountCents = Math.round(numericAmount * 100);
    if (!Number.isFinite(amountCents) || amountCents <= 0) continue;

    const type = normalizeFinanceKind(rec.type);
    const date = normalizeFinanceDate(rec.date, referenceYear, fallbackDate);

    const matchedAccount = matchByName(rec.suggestedAccountName, opts.accounts);
    const accountId = matchedAccount?.id || fallbackAccountId;

    const compatibleCategories = opts.categories.filter((c) => c.kind === type);
    const matchedCategory =
      matchByName(rec.suggestedCategoryName, compatibleCategories) ||
      matchByName(rec.suggestedCategoryName, opts.categories);

    let tempId =
      typeof rec.tempId === 'string' && rec.tempId.trim()
        ? rec.tempId.trim().slice(0, 24)
        : `ft-${idx + 1}`;
    while (seenTempIds.has(tempId)) {
      tempId = `${tempId}-${idx + 1}`;
    }
    seenTempIds.add(tempId);

    const dup = detectDuplicateFinanceTransaction(
      { date, amountCents, accountId },
      opts.existingTransactions
    );

    const destinationAccountId =
      type === 'transfer'
        ? opts.accounts.find((a) => a.id !== accountId)?.id ?? null
        : null;

    results.push({
      tempId,
      description,
      amountCents,
      type,
      date,
      accountId,
      destinationAccountId,
      categoryId: matchedCategory?.id ?? compatibleCategories[0]?.id ?? null,
      dimensao: matchedAccount?.dimensao || opts.defaultDimensao || 'pessoal',
      selected: !dup.isDuplicate,
      isPossibleDuplicate: dup.isDuplicate,
      duplicateReason: dup.reason,
    });
  }

  return results;
}
