// Este programa é um software livre (Licença AGPLv3)

export type FinanceAccountType =
  | 'checking'
  | 'savings'
  | 'credit_card'
  | 'cash'
  | 'investment'
  | 'other';

export type FinanceCategoryKind = 'income' | 'expense' | 'transfer';

export type FinanceRecurringKind = 'income' | 'expense';

export type FinanceRecurringFrequency = 'weekly' | 'biweekly' | 'monthly' | 'yearly';

export type FinanceTransactionKind = 'income' | 'expense' | 'transfer';

export type FinanceTransactionStatus = 'pending' | 'settled' | 'cancelled';

export type FinanceGoalStatus = 'active' | 'completed' | 'paused';

export interface FinanceAccount {
  id: string;
  user_id: string;
  name: string;
  type: FinanceAccountType;
  initial_balance_cents: number;
  credit_limit_cents: number | null;
  closing_day: number | null;
  due_day: number | null;
  color: string;
  icon: string;
  is_archived: boolean;
  dimensao: string | null;
  created_at: string;
  updated_at: string;
}

export interface FinanceCategory {
  id: string;
  user_id: string;
  name: string;
  kind: FinanceCategoryKind;
  color: string;
  icon: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface FinanceRecurringRule {
  id: string;
  user_id: string;
  account_id: string;
  category_id: string | null;
  title: string;
  kind: FinanceRecurringKind;
  amount_cents: number;
  frequency: FinanceRecurringFrequency;
  day_of_month: number | null;
  start_date: string;
  end_date: string | null;
  is_active: boolean;
  last_generated_date: string | null;
  notes: string | null;
  dimensao: string | null;
  created_at: string;
  updated_at: string;
}

export interface FinanceTransaction {
  id: string;
  user_id: string;
  account_id: string;
  destination_account_id: string | null;
  category_id: string | null;
  recurring_rule_id: string | null;
  occurrence_date: string | null;
  installment_group_id: string | null;
  installment_number: number | null;
  installment_total: number | null;
  title: string;
  kind: FinanceTransactionKind;
  amount_cents: number;
  competence_date: string;
  due_date: string;
  settled_at: string | null;
  status: FinanceTransactionStatus;
  notes: string | null;
  dimensao: string | null;
  linked_task_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface FinanceBudget {
  id: string;
  user_id: string;
  category_id: string;
  month_ref: string;
  limit_cents: number;
  alert_threshold_pct: number;
  created_at: string;
  updated_at: string;
}

export interface FinanceGoal {
  id: string;
  user_id: string;
  title: string;
  target_cents: number;
  current_cents: number;
  target_date: string | null;
  color: string;
  icon: string;
  status: FinanceGoalStatus;
  notes: string | null;
  dimensao: string | null;
  created_at: string;
  updated_at: string;
}

export interface AccountWithBalance extends FinanceAccount {
  current_balance_cents: number;
  pending_income_cents: number;
  pending_expense_cents: number;
}

export interface BudgetWithProgress extends FinanceBudget {
  category_name: string;
  category_color: string;
  category_icon: string;
  spent_cents: number;
  remaining_cents: number;
  usage_pct: number;
  is_alert: boolean;
  is_exceeded: boolean;
}

export interface FinanceSummary {
  month_ref: string;
  total_balance_cents: number;
  month_income_settled_cents: number;
  month_income_pending_cents: number;
  month_expense_settled_cents: number;
  month_expense_pending_cents: number;
  month_net_settled_cents: number;
  month_net_projected_cents: number;
  overdue_count: number;
  overdue_cents: number;
}

export interface FinanceDashboardData {
  monthRef: string;
  summary: FinanceSummary;
  accounts: AccountWithBalance[];
  categories: FinanceCategory[];
  transactions: FinanceTransaction[];
  recurringRules: FinanceRecurringRule[];
  budgets: BudgetWithProgress[];
  goals: FinanceGoal[];
}

export interface CreateAccountInput {
  name: string;
  type: FinanceAccountType;
  initial_balance_cents?: number;
  credit_limit_cents?: number | null;
  closing_day?: number | null;
  due_day?: number | null;
  color?: string;
  icon?: string;
  dimensao?: string | null;
}

export interface UpdateAccountInput extends Partial<CreateAccountInput> {
  is_archived?: boolean;
}

export interface CreateCategoryInput {
  name: string;
  kind: FinanceCategoryKind;
  color?: string;
  icon?: string;
  dimensao?: string | null;
}

export type UpdateCategoryInput = Partial<CreateCategoryInput>;

export interface CreateTransactionInput {
  account_id: string;
  destination_account_id?: string | null;
  category_id?: string | null;
  title: string;
  kind: FinanceTransactionKind;
  amount_cents: number;
  competence_date: string;
  due_date: string;
  status?: FinanceTransactionStatus;
  settled_at?: string | null;
  notes?: string | null;
  dimensao?: string | null;
  linked_task_id?: string | null;
}

export interface UpdateTransactionInput {
  account_id?: string;
  destination_account_id?: string | null;
  category_id?: string | null;
  title?: string;
  kind?: FinanceTransactionKind;
  amount_cents?: number;
  competence_date?: string;
  due_date?: string;
  status?: FinanceTransactionStatus;
  settled_at?: string | null;
  notes?: string | null;
  dimensao?: string | null;
  linked_task_id?: string | null;
}

export interface CreateInstallmentTransactionInput {
  account_id: string;
  category_id?: string | null;
  title: string;
  kind: 'income' | 'expense';
  total_amount_cents: number;
  installment_total: number;
  first_due_date: string;
  competence_date?: string;
  first_settled?: boolean;
  notes?: string | null;
  dimensao?: string | null;
  linked_task_id?: string | null;
}

export interface UpdateInstallmentGroupInput {
  installment_group_id: string;
  account_id?: string;
  category_id?: string | null;
  title?: string;
  total_amount_cents?: number;
  installment_total?: number;
  first_due_date?: string;
  notes?: string | null;
  dimensao?: string | null;
}

export interface CreateRecurringRuleInput {
  account_id: string;
  category_id?: string | null;
  title: string;
  kind: FinanceRecurringKind;
  amount_cents: number;
  frequency: FinanceRecurringFrequency;
  day_of_month?: number | null;
  start_date: string;
  end_date?: string | null;
  is_active?: boolean;
  notes?: string | null;
  dimensao?: string | null;
}

export type UpdateRecurringRuleInput = Partial<CreateRecurringRuleInput>;

export interface UpsertBudgetInput {
  category_id: string;
  month_ref: string;
  limit_cents: number;
  alert_threshold_pct?: number;
}

export interface CreateGoalInput {
  title: string;
  target_cents: number;
  current_cents?: number;
  target_date?: string | null;
  color?: string;
  icon?: string;
  status?: FinanceGoalStatus;
  notes?: string | null;
}

export type UpdateGoalInput = Partial<CreateGoalInput>;

export const DEFAULT_FINANCE_CATEGORIES: Array<{
  name: string;
  kind: FinanceCategoryKind;
  color: string;
  icon: string;
}> = [
  { name: 'Salário', kind: 'income', color: '#10B981', icon: 'payments' },
  { name: 'Freelance', kind: 'income', color: '#059669', icon: 'work' },
  { name: 'Rendimentos', kind: 'income', color: '#14B8A6', icon: 'trending_up' },
  { name: 'Outras Receitas', kind: 'income', color: '#22C55E', icon: 'add_circle' },
  { name: 'Moradia', kind: 'expense', color: '#EF4444', icon: 'home' },
  { name: 'Alimentação', kind: 'expense', color: '#F97316', icon: 'restaurant' },
  { name: 'Transporte', kind: 'expense', color: '#3B82F6', icon: 'directions_car' },
  { name: 'Saúde', kind: 'expense', color: '#EC4899', icon: 'medical_services' },
  { name: 'Educação', kind: 'expense', color: '#8B5CF6', icon: 'school' },
  { name: 'Lazer', kind: 'expense', color: '#A855F7', icon: 'sports_esports' },
  { name: 'Assinaturas', kind: 'expense', color: '#6366F1', icon: 'subscriptions' },
  { name: 'Cartão de Crédito', kind: 'expense', color: '#F59E0B', icon: 'credit_card' },
  { name: 'Outras Despesas', kind: 'expense', color: '#64748B', icon: 'receipt_long' },
  { name: 'Transferência', kind: 'transfer', color: '#0EA5E9', icon: 'swap_horiz' },
];

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

export function formatCentsBRL(cents: number): string {
  const safeCents = Number.isFinite(cents) ? cents : 0;
  return brlFormatter.format(safeCents / 100);
}

export function parseBRLToCents(raw: string): number | null {
  const cleaned = raw
    .replace(/\s+/g, '')
    .replace(/R\$/gi, '')
    .trim();

  if (!cleaned) return null;

  const isNegative = cleaned.startsWith('-');
  const unsigned = cleaned.replace(/^[+-]/, '');

  let normalized = unsigned;
  if (unsigned.includes(',')) {
    // Formato pt-BR: 1.234,56 -> 1234.56
    normalized = unsigned.replace(/\./g, '').replace(',', '.');
  } else {
    // Formato com ponto decimal ou apenas dígitos
    const dotParts = unsigned.split('.');
    if (dotParts.length > 2) {
      normalized = unsigned.replace(/\./g, '');
    }
  }

  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    return null;
  }

  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) return null;

  const cents = Math.round(parsed * 100);
  return isNegative ? -cents : cents;
}

export function toLocalISODate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getMonthBounds(monthRef?: string): {
  monthRef: string;
  startDate: string;
  endDate: string;
} {
  let year: number;
  let month: number; // 1..12

  if (monthRef && /^\d{4}-\d{2}(-\d{2})?$/.test(monthRef)) {
    const [y, m] = monthRef.split('-').map(Number);
    year = y;
    month = Math.min(12, Math.max(1, m));
  } else {
    const now = new Date();
    year = now.getFullYear();
    month = now.getMonth() + 1;
  }

  const monthStr = String(month).padStart(2, '0');
  const daysInMonth = new Date(year, month, 0).getDate();

  return {
    monthRef: `${year}-${monthStr}-01`,
    startDate: `${year}-${monthStr}-01`,
    endDate: `${year}-${monthStr}-${String(daysInMonth).padStart(2, '0')}`,
  };
}
