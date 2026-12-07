// Este programa é um software livre (Licença AGPLv3)
'use server';

import { createClient } from '@/lib/supabase/server';
import {
  DEFAULT_FINANCE_CATEGORIES,
  getMonthBounds,
  toLocalISODate,
  type AccountWithBalance,
  type BudgetWithProgress,
  type CreateAccountInput,
  type CreateCategoryInput,
  type CreateGoalInput,
  type CreateInstallmentTransactionInput,
  type CreateRecurringRuleInput,
  type CreateTransactionInput,
  type FinanceAccount,
  type FinanceBudget,
  type FinanceCategory,
  type FinanceDashboardData,
  type FinanceGoal,
  type FinanceRecurringRule,
  type FinanceSummary,
  type FinanceTransaction,
  type UpdateAccountInput,
  type UpdateCategoryInput,
  type UpdateGoalInput,
  type UpdateInstallmentGroupInput,
  type UpdateRecurringRuleInput,
  type UpdateTransactionInput,
  type UpsertBudgetInput,
} from '@/lib/finance/finance-types';
import {
  addMonthsClamped,
  computeAccountBalanceCents,
  computeGlobalBalanceCents,
  projectRecurringDates,
  splitInstallmentCents,
} from '@/lib/finance/recurring-projector';

const ACCOUNT_SELECT =
  'id, user_id, name, type, initial_balance_cents, credit_limit_cents, closing_day, due_day, color, icon, is_archived, dimensao, created_at, updated_at';

const CATEGORY_SELECT =
  'id, user_id, name, kind, color, icon, is_default, created_at, updated_at';

const RECURRING_SELECT =
  'id, user_id, account_id, category_id, title, kind, amount_cents, frequency, day_of_month, start_date, end_date, is_active, last_generated_date, notes, dimensao, created_at, updated_at';

const TRANSACTION_SELECT =
  'id, user_id, account_id, destination_account_id, category_id, recurring_rule_id, occurrence_date, installment_group_id, installment_number, installment_total, title, kind, amount_cents, competence_date, due_date, settled_at, status, notes, dimensao, linked_task_id, created_at, updated_at';

function normalizeDimensao(val?: string | null): string | null {
  const trimmed = val?.trim();
  return trimmed ? trimmed : null;
}

const BUDGET_SELECT =
  'id, user_id, category_id, month_ref, limit_cents, alert_threshold_pct, created_at, updated_at';

const GOAL_SELECT =
  'id, user_id, title, target_cents, current_cents, target_date, color, icon, status, notes, created_at, updated_at';

async function requireAuthUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { supabase, user: null as null, error: 'Sessão expirada.' };
  }
  return { supabase, user, error: null as string | null };
}

async function ensureDefaultCategories(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string
): Promise<FinanceCategory[]> {
  const { data: existing, error: fetchErr } = await supabase
    .from('finance_categories')
    .select(CATEGORY_SELECT)
    .eq('user_id', userId)
    .order('kind', { ascending: true })
    .order('name', { ascending: true });

  if (fetchErr) return [];
  if (existing && existing.length > 0) {
    return existing as FinanceCategory[];
  }

  const rowsToInsert = DEFAULT_FINANCE_CATEGORIES.map((cat) => ({
    user_id: userId,
    name: cat.name,
    kind: cat.kind,
    color: cat.color,
    icon: cat.icon,
    is_default: true,
  }));

  const { data: inserted } = await supabase
    .from('finance_categories')
    .insert(rowsToInsert)
    .select(CATEGORY_SELECT);

  return (inserted ?? []) as FinanceCategory[];
}

async function materializeRecurringRules(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  userId: string,
  rules: FinanceRecurringRule[],
  upToDate: string
): Promise<void> {
  const activeRules = rules.filter((r) => r.is_active && r.start_date <= upToDate);
  if (activeRules.length === 0) return;

  const ruleIds = activeRules.map((r) => r.id);

  // Busca ocorrências já materializadas para evitar conflito no índice único parcial
  const { data: existingOccurrences } = await supabase
    .from('finance_transactions')
    .select('recurring_rule_id, occurrence_date')
    .eq('user_id', userId)
    .in('recurring_rule_id', ruleIds)
    .not('occurrence_date', 'is', null);

  const existingSet = new Set<string>();
  for (const row of existingOccurrences ?? []) {
    if (row.recurring_rule_id && row.occurrence_date) {
      existingSet.add(`${row.recurring_rule_id}::${row.occurrence_date}`);
    }
  }

  const toInsert: Array<{
    user_id: string;
    account_id: string;
    category_id: string | null;
    recurring_rule_id: string;
    occurrence_date: string;
    title: string;
    kind: 'income' | 'expense';
    amount_cents: number;
    competence_date: string;
    due_date: string;
    status: 'pending';
    notes: string | null;
    dimensao: string | null;
  }> = [];

  const ruleMaxDateUpdates: Array<{ id: string; maxDate: string }> = [];

  for (const rule of activeRules) {
    const projected = projectRecurringDates(rule, rule.start_date, upToDate);
    if (projected.length === 0) continue;

    let maxProjected = rule.last_generated_date ?? '';
    for (const occDate of projected) {
      if (occDate > maxProjected) maxProjected = occDate;
      const key = `${rule.id}::${occDate}`;
      if (existingSet.has(key)) continue;

      existingSet.add(key);
      toInsert.push({
        user_id: userId,
        account_id: rule.account_id,
        category_id: rule.category_id,
        recurring_rule_id: rule.id,
        occurrence_date: occDate,
        title: rule.title,
        kind: rule.kind,
        amount_cents: rule.amount_cents,
        competence_date: occDate,
        due_date: occDate,
        status: 'pending',
        notes: rule.notes,
        dimensao: rule.dimensao ?? null,
      });
    }

    if (maxProjected && (!rule.last_generated_date || maxProjected > rule.last_generated_date)) {
      ruleMaxDateUpdates.push({ id: rule.id, maxDate: maxProjected });
    }
  }

  if (toInsert.length > 0) {
    const { error: insertErr } = await supabase
      .from('finance_transactions')
      .insert(toInsert);

    // Se houver corrida simultânea (23505), insere individualmente ignorando duplicatas
    if (insertErr && insertErr.code === '23505') {
      for (const row of toInsert) {
        await supabase.from('finance_transactions').insert(row);
      }
    }
  }

  if (ruleMaxDateUpdates.length > 0) {
    await Promise.all(
      ruleMaxDateUpdates.map((upd) =>
        supabase
          .from('finance_recurring_rules')
          .update({ last_generated_date: upd.maxDate })
          .eq('id', upd.id)
          .eq('user_id', userId)
      )
    );
  }
}

export async function getFinanceDashboardDataAction(
  monthRef?: string
): Promise<{ ok: boolean; data?: FinanceDashboardData; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const bounds = getMonthBounds(monthRef);
  const today = toLocalISODate();

  const [categories, accountsRes, rulesRes, budgetsRes, goalsRes] = await Promise.all([
    ensureDefaultCategories(supabase, user.id),
    supabase
      .from('finance_accounts')
      .select(ACCOUNT_SELECT)
      .eq('user_id', user.id)
      .order('is_archived', { ascending: true })
      .order('created_at', { ascending: true }),
    supabase
      .from('finance_recurring_rules')
      .select(RECURRING_SELECT)
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('finance_budgets')
      .select(BUDGET_SELECT)
      .eq('user_id', user.id)
      .eq('month_ref', bounds.monthRef),
    supabase
      .from('finance_goals')
      .select(GOAL_SELECT)
      .eq('user_id', user.id)
      .order('status', { ascending: true })
      .order('created_at', { ascending: false }),
  ]);

  if (accountsRes.error) {
    return { ok: false, error: accountsRes.error.message };
  }

  const recurringRules = (rulesRes.data ?? []) as FinanceRecurringRule[];

  // Materializa recorrências até o fim do mês visualizado (ou hoje, o que for maior)
  const materializeUntil = bounds.endDate > today ? bounds.endDate : today;
  await materializeRecurringRules(supabase, user.id, recurringRules, materializeUntil);

  // Busca transações após materialização para refletir tudo no saldo e no mês
  const { data: txData, error: txErr } = await supabase
    .from('finance_transactions')
    .select(TRANSACTION_SELECT)
    .eq('user_id', user.id)
    .order('due_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (txErr) {
    return { ok: false, error: txErr.message };
  }

  const accounts = (accountsRes.data ?? []) as FinanceAccount[];
  const allTransactions = (txData ?? []) as FinanceTransaction[];
  const rawBudgets = (budgetsRes.data ?? []) as FinanceBudget[];
  const goals = (goalsRes.data ?? []) as FinanceGoal[];

  const monthTransactions = allTransactions.filter(
    (tx) =>
      (tx.due_date >= bounds.startDate && tx.due_date <= bounds.endDate) ||
      (tx.competence_date >= bounds.startDate && tx.competence_date <= bounds.endDate)
  );

  const accountsWithBalance: AccountWithBalance[] = accounts.map((acc) => {
    const current_balance_cents = computeAccountBalanceCents(acc, allTransactions);
    let pending_income_cents = 0;
    let pending_expense_cents = 0;

    for (const tx of monthTransactions) {
      if (tx.status !== 'pending' || tx.account_id !== acc.id) continue;
      if (tx.kind === 'income') pending_income_cents += tx.amount_cents;
      if (tx.kind === 'expense') pending_expense_cents += tx.amount_cents;
    }

    return {
      ...acc,
      current_balance_cents,
      pending_income_cents,
      pending_expense_cents,
    };
  });

  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  const budgetsWithProgress: BudgetWithProgress[] = rawBudgets.map((b) => {
    const cat = categoryMap.get(b.category_id);
    let spent_cents = 0;
    for (const tx of allTransactions) {
      if (
        tx.kind === 'expense' &&
        tx.status !== 'cancelled' &&
        tx.category_id === b.category_id &&
        tx.competence_date >= bounds.startDate &&
        tx.competence_date <= bounds.endDate
      ) {
        spent_cents += tx.amount_cents;
      }
    }
    const remaining_cents = b.limit_cents - spent_cents;
    const usage_pct = b.limit_cents > 0 ? Math.round((spent_cents / b.limit_cents) * 100) : 0;

    return {
      ...b,
      category_name: cat?.name ?? 'Categoria',
      category_color: cat?.color ?? '#64748B',
      category_icon: cat?.icon ?? 'category',
      spent_cents,
      remaining_cents,
      usage_pct,
      is_alert: usage_pct >= b.alert_threshold_pct,
      is_exceeded: spent_cents > b.limit_cents,
    };
  });

  let month_income_settled_cents = 0;
  let month_income_pending_cents = 0;
  let month_expense_settled_cents = 0;
  let month_expense_pending_cents = 0;

  for (const tx of monthTransactions) {
    if (tx.status === 'cancelled' || tx.kind === 'transfer') continue;
    if (tx.kind === 'income') {
      if (tx.status === 'settled') month_income_settled_cents += tx.amount_cents;
      else if (tx.status === 'pending') month_income_pending_cents += tx.amount_cents;
    } else if (tx.kind === 'expense') {
      if (tx.status === 'settled') month_expense_settled_cents += tx.amount_cents;
      else if (tx.status === 'pending') month_expense_pending_cents += tx.amount_cents;
    }
  }

  let overdue_count = 0;
  let overdue_cents = 0;
  for (const tx of allTransactions) {
    if (tx.status === 'pending' && tx.kind === 'expense' && tx.due_date < today) {
      overdue_count += 1;
      overdue_cents += tx.amount_cents;
    }
  }

  const summary: FinanceSummary = {
    month_ref: bounds.monthRef,
    total_balance_cents: computeGlobalBalanceCents(accounts, allTransactions),
    month_income_settled_cents,
    month_income_pending_cents,
    month_expense_settled_cents,
    month_expense_pending_cents,
    month_net_settled_cents: month_income_settled_cents - month_expense_settled_cents,
    month_net_projected_cents:
      month_income_settled_cents +
      month_income_pending_cents -
      (month_expense_settled_cents + month_expense_pending_cents),
    overdue_count,
    overdue_cents,
  };

  return {
    ok: true,
    data: {
      monthRef: bounds.monthRef,
      summary,
      accounts: accountsWithBalance,
      categories,
      transactions: monthTransactions,
      recurringRules,
      budgets: budgetsWithProgress,
      goals,
    },
  };
}

// ============================================================================
// CONTAS (finance_accounts)
// ============================================================================

export async function createFinanceAccountAction(
  input: CreateAccountInput
): Promise<{ ok: boolean; account?: FinanceAccount; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const name = input.name.trim();
  if (!name) return { ok: false, error: 'Nome da conta é obrigatório.' };

  const { data, error } = await supabase
    .from('finance_accounts')
    .insert({
      user_id: user.id,
      name,
      type: input.type,
      initial_balance_cents: Math.trunc(input.initial_balance_cents ?? 0),
      credit_limit_cents: input.credit_limit_cents ?? null,
      closing_day: input.closing_day ?? null,
      due_day: input.due_day ?? null,
      color: input.color ?? '#3B82F6',
      icon: input.icon ?? 'account_balance',
      dimensao: normalizeDimensao(input.dimensao),
    })
    .select(ACCOUNT_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, account: data as FinanceAccount };
}

export async function updateFinanceAccountAction(
  id: string,
  input: UpdateAccountInput
): Promise<{ ok: boolean; account?: FinanceAccount; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const payload: Record<string, unknown> = {};
  if (input.name !== undefined) payload.name = input.name.trim();
  if (input.type !== undefined) payload.type = input.type;
  if (input.initial_balance_cents !== undefined) {
    payload.initial_balance_cents = Math.trunc(input.initial_balance_cents);
  }
  if (input.credit_limit_cents !== undefined) payload.credit_limit_cents = input.credit_limit_cents;
  if (input.closing_day !== undefined) payload.closing_day = input.closing_day;
  if (input.due_day !== undefined) payload.due_day = input.due_day;
  if (input.color !== undefined) payload.color = input.color;
  if (input.icon !== undefined) payload.icon = input.icon;
  if (input.is_archived !== undefined) payload.is_archived = input.is_archived;
  if (input.dimensao !== undefined) payload.dimensao = normalizeDimensao(input.dimensao);

  const { data, error } = await supabase
    .from('finance_accounts')
    .update(payload)
    .eq('id', id)
    .eq('user_id', user.id)
    .select(ACCOUNT_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, account: data as FinanceAccount };
}

export async function deleteFinanceAccountAction(
  id: string
): Promise<{ ok: boolean; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const { error } = await supabase
    .from('finance_accounts')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ============================================================================
// CATEGORIAS (finance_categories)
// ============================================================================

export async function createFinanceCategoryAction(
  input: CreateCategoryInput
): Promise<{ ok: boolean; category?: FinanceCategory; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const name = input.name.trim();
  if (!name) return { ok: false, error: 'Nome da categoria é obrigatório.' };

  const { data, error } = await supabase
    .from('finance_categories')
    .insert({
      user_id: user.id,
      name,
      kind: input.kind,
      color: input.color ?? '#64748B',
      icon: input.icon ?? 'category',
      is_default: false,
    })
    .select(CATEGORY_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, category: data as FinanceCategory };
}

export async function updateFinanceCategoryAction(
  id: string,
  input: UpdateCategoryInput
): Promise<{ ok: boolean; category?: FinanceCategory; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const payload: Record<string, unknown> = {};
  if (input.name !== undefined) payload.name = input.name.trim();
  if (input.kind !== undefined) payload.kind = input.kind;
  if (input.color !== undefined) payload.color = input.color;
  if (input.icon !== undefined) payload.icon = input.icon;

  const { data, error } = await supabase
    .from('finance_categories')
    .update(payload)
    .eq('id', id)
    .eq('user_id', user.id)
    .select(CATEGORY_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, category: data as FinanceCategory };
}

export async function deleteFinanceCategoryAction(
  id: string
): Promise<{ ok: boolean; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const { error } = await supabase
    .from('finance_categories')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ============================================================================
// TRANSAÇÕES E PARCELAMENTOS (finance_transactions)
// ============================================================================

export async function createFinanceTransactionAction(
  input: CreateTransactionInput
): Promise<{ ok: boolean; transaction?: FinanceTransaction; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const title = input.title.trim();
  if (!title) return { ok: false, error: 'Título é obrigatório.' };
  if (!Number.isInteger(input.amount_cents) || input.amount_cents <= 0) {
    return { ok: false, error: 'Valor deve ser maior que zero.' };
  }
  if (input.kind === 'transfer' && (!input.destination_account_id || input.destination_account_id === input.account_id)) {
    return { ok: false, error: 'Transferência exige conta de destino diferente da origem.' };
  }

  const status = input.status ?? 'pending';
  const settledAt =
    status === 'settled' ? input.settled_at ?? new Date().toISOString() : null;

  const { data, error } = await supabase
    .from('finance_transactions')
    .insert({
      user_id: user.id,
      account_id: input.account_id,
      destination_account_id: input.kind === 'transfer' ? input.destination_account_id : null,
      category_id: input.category_id ?? null,
      title,
      kind: input.kind,
      amount_cents: input.amount_cents,
      competence_date: input.competence_date,
      due_date: input.due_date,
      status,
      settled_at: settledAt,
      notes: input.notes ?? null,
      dimensao: normalizeDimensao(input.dimensao),
      linked_task_id: input.linked_task_id ?? null,
    })
    .select(TRANSACTION_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, transaction: data as FinanceTransaction };
}

export async function createFinanceTransactionsBatchAction(
  inputs: CreateTransactionInput[]
): Promise<{
  ok: boolean;
  transactions?: FinanceTransaction[];
  count?: number;
  error?: string;
}> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  if (!Array.isArray(inputs) || inputs.length === 0) {
    return { ok: false, error: 'Selecione ao menos um lançamento para salvar.' };
  }

  const nowIso = new Date().toISOString();
  const rows: Record<string, unknown>[] = [];

  for (const input of inputs.slice(0, 60)) {
    const title = (input.title || '').trim();
    if (!title) return { ok: false, error: 'Todos os lançamentos precisam de descrição.' };
    if (!Number.isInteger(input.amount_cents) || input.amount_cents <= 0) {
      return { ok: false, error: `Valor inválido para "${title}".` };
    }
    if (!input.account_id) {
      return { ok: false, error: `Selecione uma conta para "${title}".` };
    }
    if (
      input.kind === 'transfer' &&
      (!input.destination_account_id || input.destination_account_id === input.account_id)
    ) {
      return {
        ok: false,
        error: `Transferência "${title}" exige conta de destino diferente da origem.`,
      };
    }

    const status = input.status ?? 'settled';
    rows.push({
      user_id: user.id,
      account_id: input.account_id,
      destination_account_id: input.kind === 'transfer' ? input.destination_account_id : null,
      category_id: input.category_id ?? null,
      title,
      kind: input.kind,
      amount_cents: input.amount_cents,
      competence_date: input.competence_date,
      due_date: input.due_date,
      status,
      settled_at: status === 'settled' ? input.settled_at ?? nowIso : null,
      notes: input.notes ?? null,
      dimensao: normalizeDimensao(input.dimensao),
      linked_task_id: input.linked_task_id ?? null,
    });
  }

  const { data, error } = await supabase
    .from('finance_transactions')
    .insert(rows)
    .select(TRANSACTION_SELECT);

  if (error) return { ok: false, error: error.message };
  const created = (data ?? []) as FinanceTransaction[];
  return { ok: true, transactions: created, count: created.length };
}

export async function updateFinanceTransactionAction(
  id: string,
  input: UpdateTransactionInput
): Promise<{ ok: boolean; transaction?: FinanceTransaction; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const payload: Record<string, unknown> = {};
  if (input.account_id !== undefined) payload.account_id = input.account_id;
  if (input.destination_account_id !== undefined) {
    payload.destination_account_id = input.destination_account_id;
  }
  if (input.category_id !== undefined) payload.category_id = input.category_id;
  if (input.title !== undefined) payload.title = input.title.trim();
  if (input.kind !== undefined) payload.kind = input.kind;
  if (input.amount_cents !== undefined) {
    if (!Number.isInteger(input.amount_cents) || input.amount_cents <= 0) {
      return { ok: false, error: 'Valor deve ser maior que zero.' };
    }
    payload.amount_cents = input.amount_cents;
  }
  if (input.competence_date !== undefined) payload.competence_date = input.competence_date;
  if (input.due_date !== undefined) payload.due_date = input.due_date;
  if (input.status !== undefined) {
    payload.status = input.status;
    payload.settled_at =
      input.status === 'settled'
        ? input.settled_at ?? new Date().toISOString()
        : null;
  } else if (input.settled_at !== undefined) {
    payload.settled_at = input.settled_at;
  }
  if (input.notes !== undefined) payload.notes = input.notes;
  if (input.dimensao !== undefined) payload.dimensao = normalizeDimensao(input.dimensao);
  if (input.linked_task_id !== undefined) payload.linked_task_id = input.linked_task_id;

  const { data, error } = await supabase
    .from('finance_transactions')
    .update(payload)
    .eq('id', id)
    .eq('user_id', user.id)
    .select(TRANSACTION_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, transaction: data as FinanceTransaction };
}

export async function settleFinanceTransactionAction(
  id: string,
  settle: boolean
): Promise<{ ok: boolean; transaction?: FinanceTransaction; error?: string }> {
  return updateFinanceTransactionAction(id, {
    status: settle ? 'settled' : 'pending',
    settled_at: settle ? new Date().toISOString() : null,
  });
}

export async function deleteFinanceTransactionAction(
  id: string
): Promise<{ ok: boolean; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const { error } = await supabase
    .from('finance_transactions')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function createInstallmentTransactionsAction(
  input: CreateInstallmentTransactionInput
): Promise<{ ok: boolean; transactions?: FinanceTransaction[]; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const baseTitle = input.title.trim();
  if (!baseTitle) return { ok: false, error: 'Título é obrigatório.' };
  if (!Number.isInteger(input.installment_total) || input.installment_total < 2 || input.installment_total > 120) {
    return { ok: false, error: 'Número de parcelas deve estar entre 2 e 120.' };
  }
  if (!Number.isInteger(input.total_amount_cents) || input.total_amount_cents <= 0) {
    return { ok: false, error: 'Valor total deve ser maior que zero.' };
  }

  const parts = splitInstallmentCents(input.total_amount_cents, input.installment_total);
  const groupId = crypto.randomUUID();
  const baseCompetence = input.competence_date ?? input.first_due_date;
  const nowIso = new Date().toISOString();

  const rows = parts.map((amount_cents, idx) => {
    const num = idx + 1;
    const dueDate = addMonthsClamped(input.first_due_date, idx);
    const competenceDate = addMonthsClamped(baseCompetence, idx);
    const isSettled = idx === 0 && Boolean(input.first_settled);

    return {
      user_id: user.id,
      account_id: input.account_id,
      destination_account_id: null,
      category_id: input.category_id ?? null,
      installment_group_id: groupId,
      installment_number: num,
      installment_total: input.installment_total,
      title: `${baseTitle} (${num}/${input.installment_total})`,
      kind: input.kind,
      amount_cents,
      competence_date: competenceDate,
      due_date: dueDate,
      status: isSettled ? ('settled' as const) : ('pending' as const),
      settled_at: isSettled ? nowIso : null,
      notes: input.notes ?? null,
      dimensao: normalizeDimensao(input.dimensao),
      linked_task_id: input.linked_task_id ?? null,
    };
  });

  const { data, error } = await supabase
    .from('finance_transactions')
    .insert(rows)
    .select(TRANSACTION_SELECT);

  if (error) return { ok: false, error: error.message };
  return { ok: true, transactions: (data ?? []) as FinanceTransaction[] };
}

/**
 * Edita/reparcela um grupo de parcelas preservando integralmente parcelas já liquidadas (`settled`).
 */
export async function updateInstallmentGroupAction(
  input: UpdateInstallmentGroupInput
): Promise<{ ok: boolean; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const { data: existingRows, error: fetchErr } = await supabase
    .from('finance_transactions')
    .select(TRANSACTION_SELECT)
    .eq('user_id', user.id)
    .eq('installment_group_id', input.installment_group_id)
    .order('installment_number', { ascending: true });

  if (fetchErr) return { ok: false, error: fetchErr.message };
  const rows = (existingRows ?? []) as FinanceTransaction[];
  if (rows.length === 0) {
    return { ok: false, error: 'Grupo de parcelamento não encontrado.' };
  }

  const settledRows = rows.filter((r) => r.status === 'settled');
  const unsettledRows = rows.filter((r) => r.status !== 'settled');

  const newTotalCount = input.installment_total ?? rows[0].installment_total ?? rows.length;
  if (newTotalCount < settledRows.length) {
    return {
      ok: false,
      error: `Não é possível reduzir para ${newTotalCount} parcelas pois ${settledRows.length} já estão liquidadas.`,
    };
  }

  const currentSum = rows.reduce((sum, r) => sum + r.amount_cents, 0);
  const settledSum = settledRows.reduce((sum, r) => sum + r.amount_cents, 0);
  const targetTotalCents = input.total_amount_cents ?? currentSum;

  const remainingCount = newTotalCount - settledRows.length;
  const remainingCents = targetTotalCents - settledSum;

  if (remainingCount > 0 && remainingCents <= 0) {
    return {
      ok: false,
      error: 'Valor total deve ser maior que a soma das parcelas já liquidadas.',
    };
  }

  const template = rows[0];
  const baseTitle =
    input.title?.trim() ||
    template.title.replace(/\s*\(\d+\/\d+\)\s*$/, '').trim();
  const accountId = input.account_id ?? template.account_id;
  const categoryId =
    input.category_id !== undefined ? input.category_id : template.category_id;
  const notes = input.notes !== undefined ? input.notes : template.notes;
  const dimensao =
    input.dimensao !== undefined ? normalizeDimensao(input.dimensao) : template.dimensao;
  const firstDueDate = input.first_due_date ?? template.due_date;

  // Atualiza installment_total nas parcelas já liquidadas sem alterar valor/status/data
  if (settledRows.length > 0 && newTotalCount !== rows[0].installment_total) {
    await Promise.all(
      settledRows.map((sr, idx) =>
        supabase
          .from('finance_transactions')
          .update({
            installment_number: idx + 1,
            installment_total: newTotalCount,
          })
          .eq('id', sr.id)
          .eq('user_id', user.id)
      )
    );
  }

  // Remove parcelas não liquidadas e recria o restante com valores recalculados
  if (unsettledRows.length > 0) {
    const unsettledIds = unsettledRows.map((u) => u.id);
    const { error: delErr } = await supabase
      .from('finance_transactions')
      .delete()
      .eq('user_id', user.id)
      .in('id', unsettledIds);

    if (delErr) return { ok: false, error: delErr.message };
  }

  if (remainingCount > 0) {
    const parts = splitInstallmentCents(remainingCents, remainingCount);
    const toInsert = parts.map((amount_cents, idx) => {
      const installmentIndex = settledRows.length + idx;
      const num = installmentIndex + 1;
      const dueDate = addMonthsClamped(firstDueDate, installmentIndex);
      return {
        user_id: user.id,
        account_id: accountId,
        destination_account_id: null,
        category_id: categoryId,
        installment_group_id: input.installment_group_id,
        installment_number: num,
        installment_total: newTotalCount,
        title: `${baseTitle} (${num}/${newTotalCount})`,
        kind: template.kind,
        amount_cents,
        competence_date: dueDate,
        due_date: dueDate,
        status: 'pending' as const,
        settled_at: null,
        notes,
        dimensao,
        linked_task_id: template.linked_task_id,
      };
    });

    const { error: insErr } = await supabase
      .from('finance_transactions')
      .insert(toInsert);

    if (insErr) return { ok: false, error: insErr.message };
  }

  return { ok: true };
}

export async function deleteInstallmentGroupAction(
  installmentGroupId: string,
  onlyPending: boolean = true
): Promise<{ ok: boolean; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  let query = supabase
    .from('finance_transactions')
    .delete()
    .eq('user_id', user.id)
    .eq('installment_group_id', installmentGroupId);

  if (onlyPending) {
    query = query.neq('status', 'settled');
  }

  const { error } = await query;
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ============================================================================
// RECORRÊNCIAS (finance_recurring_rules)
// ============================================================================

export async function createRecurringRuleAction(
  input: CreateRecurringRuleInput
): Promise<{ ok: boolean; rule?: FinanceRecurringRule; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const title = input.title.trim();
  if (!title) return { ok: false, error: 'Título da recorrência é obrigatório.' };
  if (!Number.isInteger(input.amount_cents) || input.amount_cents <= 0) {
    return { ok: false, error: 'Valor deve ser maior que zero.' };
  }

  const { data, error } = await supabase
    .from('finance_recurring_rules')
    .insert({
      user_id: user.id,
      account_id: input.account_id,
      category_id: input.category_id ?? null,
      title,
      kind: input.kind,
      amount_cents: input.amount_cents,
      frequency: input.frequency,
      day_of_month: input.day_of_month ?? null,
      start_date: input.start_date,
      end_date: input.end_date ?? null,
      is_active: input.is_active ?? true,
      notes: input.notes ?? null,
      dimensao: normalizeDimensao(input.dimensao),
    })
    .select(RECURRING_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, rule: data as FinanceRecurringRule };
}

export async function updateRecurringRuleAction(
  id: string,
  input: UpdateRecurringRuleInput
): Promise<{ ok: boolean; rule?: FinanceRecurringRule; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const payload: Record<string, unknown> = {};
  if (input.account_id !== undefined) payload.account_id = input.account_id;
  if (input.category_id !== undefined) payload.category_id = input.category_id;
  if (input.title !== undefined) payload.title = input.title.trim();
  if (input.kind !== undefined) payload.kind = input.kind;
  if (input.amount_cents !== undefined) {
    if (!Number.isInteger(input.amount_cents) || input.amount_cents <= 0) {
      return { ok: false, error: 'Valor deve ser maior que zero.' };
    }
    payload.amount_cents = input.amount_cents;
  }
  if (input.frequency !== undefined) payload.frequency = input.frequency;
  if (input.day_of_month !== undefined) payload.day_of_month = input.day_of_month;
  if (input.start_date !== undefined) payload.start_date = input.start_date;
  if (input.end_date !== undefined) payload.end_date = input.end_date;
  if (input.is_active !== undefined) payload.is_active = input.is_active;
  if (input.notes !== undefined) payload.notes = input.notes;
  if (input.dimensao !== undefined) payload.dimensao = normalizeDimensao(input.dimensao);

  const { data, error } = await supabase
    .from('finance_recurring_rules')
    .update(payload)
    .eq('id', id)
    .eq('user_id', user.id)
    .select(RECURRING_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, rule: data as FinanceRecurringRule };
}

export async function deleteRecurringRuleAction(
  id: string
): Promise<{ ok: boolean; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const { error } = await supabase
    .from('finance_recurring_rules')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ============================================================================
// ORÇAMENTOS (finance_budgets)
// ============================================================================

export async function upsertFinanceBudgetAction(
  input: UpsertBudgetInput
): Promise<{ ok: boolean; budget?: FinanceBudget; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  if (!Number.isInteger(input.limit_cents) || input.limit_cents <= 0) {
    return { ok: false, error: 'Limite do orçamento deve ser maior que zero.' };
  }

  const { monthRef } = getMonthBounds(input.month_ref);

  const { data, error } = await supabase
    .from('finance_budgets')
    .upsert(
      {
        user_id: user.id,
        category_id: input.category_id,
        month_ref: monthRef,
        limit_cents: input.limit_cents,
        alert_threshold_pct: input.alert_threshold_pct ?? 80,
      },
      { onConflict: 'user_id,category_id,month_ref' }
    )
    .select(BUDGET_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, budget: data as FinanceBudget };
}

export async function deleteFinanceBudgetAction(
  id: string
): Promise<{ ok: boolean; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const { error } = await supabase
    .from('finance_budgets')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ============================================================================
// METAS FINANCEIRAS (finance_goals)
// ============================================================================

export async function createFinanceGoalAction(
  input: CreateGoalInput
): Promise<{ ok: boolean; goal?: FinanceGoal; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const title = input.title.trim();
  if (!title) return { ok: false, error: 'Título da meta é obrigatório.' };
  if (!Number.isInteger(input.target_cents) || input.target_cents <= 0) {
    return { ok: false, error: 'Valor alvo deve ser maior que zero.' };
  }

  const { data, error } = await supabase
    .from('finance_goals')
    .insert({
      user_id: user.id,
      title,
      target_cents: input.target_cents,
      current_cents: Math.max(0, Math.trunc(input.current_cents ?? 0)),
      target_date: input.target_date ?? null,
      color: input.color ?? '#10B981',
      icon: input.icon ?? 'flag',
      status: input.status ?? 'active',
      notes: input.notes ?? null,
    })
    .select(GOAL_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, goal: data as FinanceGoal };
}

export async function updateFinanceGoalAction(
  id: string,
  input: UpdateGoalInput
): Promise<{ ok: boolean; goal?: FinanceGoal; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const payload: Record<string, unknown> = {};
  if (input.title !== undefined) payload.title = input.title.trim();
  if (input.target_cents !== undefined) {
    if (!Number.isInteger(input.target_cents) || input.target_cents <= 0) {
      return { ok: false, error: 'Valor alvo deve ser maior que zero.' };
    }
    payload.target_cents = input.target_cents;
  }
  if (input.current_cents !== undefined) {
    payload.current_cents = Math.max(0, Math.trunc(input.current_cents));
  }
  if (input.target_date !== undefined) payload.target_date = input.target_date;
  if (input.color !== undefined) payload.color = input.color;
  if (input.icon !== undefined) payload.icon = input.icon;
  if (input.status !== undefined) payload.status = input.status;
  if (input.notes !== undefined) payload.notes = input.notes;

  const { data, error } = await supabase
    .from('finance_goals')
    .update(payload)
    .eq('id', id)
    .eq('user_id', user.id)
    .select(GOAL_SELECT)
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, goal: data as FinanceGoal };
}

export async function deleteFinanceGoalAction(
  id: string
): Promise<{ ok: boolean; error?: string }> {
  const { supabase, user, error: authErr } = await requireAuthUser();
  if (!user) return { ok: false, error: authErr ?? 'Não autenticado.' };

  const { error } = await supabase
    .from('finance_goals')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
