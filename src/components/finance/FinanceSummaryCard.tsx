// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import dynamic from 'next/dynamic';

const ImportFinanceScreenshotModal = dynamic(
  () =>
    import('./ImportFinanceScreenshotModal').then(
      (mod) => mod.ImportFinanceScreenshotModal
    ),
  { ssr: false }
);
import {
  createFinanceAccountAction,
  createFinanceGoalAction,
  createFinanceTransactionAction,
  createInstallmentTransactionsAction,
  createRecurringRuleAction,
  deleteFinanceAccountAction,
  deleteFinanceBudgetAction,
  deleteFinanceGoalAction,
  deleteFinanceTransactionAction,
  deleteInstallmentGroupAction,
  deleteRecurringRuleAction,
  getFinanceDashboardDataAction,
  settleFinanceTransactionAction,
  updateFinanceAccountAction,
  updateFinanceGoalAction,
  updateFinanceTransactionAction,
  updateRecurringRuleAction,
  upsertFinanceBudgetAction,
} from '@/app/(dashboard)/finance-actions';
import {
  formatCentsBRL,
  getMonthBounds,
  parseBRLToCents,
  toLocalISODate,
  type AccountWithBalance,
  type BudgetWithProgress,
  type FinanceAccountType,
  type FinanceCategory,
  type FinanceDashboardData,
  type FinanceGoal,
  type FinanceGoalStatus,
  type FinanceRecurringFrequency,
  type FinanceRecurringKind,
  type FinanceRecurringRule,
  type FinanceTransaction,
  type FinanceTransactionKind,
  type FinanceTransactionStatus,
} from '@/lib/finance/finance-types';
import {
  addMonthsClamped,
  splitInstallmentCents,
} from '@/lib/finance/recurring-projector';
import type { FinanceExportTransaction } from '@/lib/finance/finance-exporter';
import {
  mergeDimensionsWithOrganizations,
  normalizeDimensionKey,
  type MergedDimensionOption,
} from '@/lib/dimensions-helper';

const FinanceSimulatorsPanel = lazy(() => import('./FinanceSimulatorsPanel'));

type InternalTab = 'transactions' | 'accounts' | 'planning' | 'simulators';

interface FinanceSummaryCardProps {
  className?: string;
  initialMonthRef?: string;
  dimensionOptions?: MergedDimensionOption[];
}

const ACCOUNT_TYPE_LABELS: Record<FinanceAccountType, string> = {
  checking: 'Conta Corrente',
  savings: 'Poupança',
  credit_card: 'Cartão de Crédito',
  cash: 'Dinheiro',
  investment: 'Investimento',
  other: 'Outra',
};

const ACCOUNT_TYPE_ICONS: Record<FinanceAccountType, string> = {
  checking: 'account_balance',
  savings: 'savings',
  credit_card: 'credit_card',
  cash: 'payments',
  investment: 'trending_up',
  other: 'wallet',
};

const FREQUENCY_LABELS: Record<FinanceRecurringFrequency, string> = {
  weekly: 'Semanal',
  biweekly: 'Quinzenal',
  monthly: 'Mensal',
  yearly: 'Anual',
};

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function formatMonthLabel(monthRef: string): string {
  const [y, m] = monthRef.split('-').map(Number);
  const name = MONTH_NAMES_PT[(m ?? 1) - 1] ?? '';
  return `${name} ${y}`;
}

function formatShortDateBR(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate;
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function centsToInputValue(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

interface FinanceTransactionRowProps {
  tx: FinanceTransaction;
  category?: FinanceCategory;
  account?: AccountWithBalance;
  destAccount?: AccountWithBalance;
  busy: boolean;
  onToggleSettle: (tx: FinanceTransaction) => void;
  onEdit: (tx: FinanceTransaction) => void;
  onDelete: (tx: FinanceTransaction) => void;
}

const FinanceTransactionRow = React.memo(function FinanceTransactionRow({
  tx,
  category,
  account,
  destAccount,
  busy,
  onToggleSettle,
  onEdit,
  onDelete,
}: FinanceTransactionRowProps) {
  const isSettled = tx.status === 'settled';

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs transition-colors hover:bg-surface/60">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          disabled={busy || tx.status === 'cancelled'}
          onClick={() => onToggleSettle(tx)}
          title={isSettled ? 'Marcar como pendente' : 'Liquidar lançamento'}
          className={`flex h-9 w-9 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-full border transition-colors ${
            isSettled
              ? 'border-emerald-500 bg-emerald-500 text-white'
              : 'border-border-subtle bg-surface text-fg-secondary hover:border-emerald-500'
          }`}
        >
          <span className="material-symbols-outlined text-[14px]">
            {isSettled ? 'check' : 'schedule'}
          </span>
        </button>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate font-medium text-fg">
              {tx.title}
            </span>
            {tx.installment_number && tx.installment_total && (
              <span className="rounded-md bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-500">
                {tx.installment_number}/{tx.installment_total}
              </span>
            )}
            {tx.recurring_rule_id && (
              <span className="inline-flex items-center gap-0.5 rounded-md bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-purple-500">
                <span className="material-symbols-outlined text-[11px]">
                  repeat
                </span>
                Recorrente
              </span>
            )}
            {tx.dimensao && (
              <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-fg-secondary">
                {tx.dimensao}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-fg-secondary">
            <span>Venc: {formatShortDateBR(tx.due_date)}</span>
            {category && <span>• {category.name}</span>}
            {account && (
              <span>
                • {account.name}
                {destAccount ? ` → ${destAccount.name}` : ''}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span
          className={`font-semibold ${
            tx.kind === 'income'
              ? 'text-emerald-500'
              : tx.kind === 'expense'
                ? 'text-rose-500'
                : 'text-sky-500'
          }`}
        >
          {tx.kind === 'income' ? '+' : tx.kind === 'expense' ? '-' : ''}
          {formatCentsBRL(tx.amount_cents)}
        </span>

        <button
          type="button"
          onClick={() => onEdit(tx)}
          className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-fg"
          aria-label="Editar lançamento"
        >
          <span className="material-symbols-outlined text-[16px]">edit</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDelete(tx)}
          className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-red-500"
          aria-label="Excluir lançamento"
        >
          <span className="material-symbols-outlined text-[16px]">delete</span>
        </button>
      </div>
    </div>
  );
});

export default function FinanceSummaryCard({
  className = '',
  initialMonthRef,
  dimensionOptions,
}: FinanceSummaryCardProps) {
  const [monthRef, setMonthRef] = useState<string>(
    () => getMonthBounds(initialMonthRef).monthRef
  );
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<InternalTab>('transactions');
  const [data, setData] = useState<FinanceDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filtros de lançamentos
  const [filterKind, setFilterKind] = useState<'all' | FinanceTransactionKind>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'pending' | 'settled'>('all');
  const [filterDimension, setFilterDimension] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Modal de Lançamento (criar / editar)
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [importScreenshotOpen, setImportScreenshotOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<FinanceTransaction | null>(null);
  const [txKind, setTxKind] = useState<FinanceTransactionKind>('expense');
  const [txTitle, setTxTitle] = useState('');
  const [txAmountInput, setTxAmountInput] = useState('');
  const [txAccountId, setTxAccountId] = useState('');
  const [txDestAccountId, setTxDestAccountId] = useState('');
  const [txCategoryId, setTxCategoryId] = useState('');
  const [txDueDate, setTxDueDate] = useState(() => toLocalISODate());
  const [txCompetenceDate, setTxCompetenceDate] = useState(() => toLocalISODate());
  const [txSettled, setTxSettled] = useState(false);
  const [txNotes, setTxNotes] = useState('');
  const [txDimensao, setTxDimensao] = useState('');
  const [txIsInstallment, setTxIsInstallment] = useState(false);
  const [txInstallmentTotal, setTxInstallmentTotal] = useState(2);

  // Modal de Conta (criar / editar)
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [editingAcc, setEditingAcc] = useState<AccountWithBalance | null>(null);
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<FinanceAccountType>('checking');
  const [accInitialBalance, setAccInitialBalance] = useState('0,00');
  const [accCreditLimit, setAccCreditLimit] = useState('');
  const [accClosingDay, setAccClosingDay] = useState('');
  const [accDueDay, setAccDueDay] = useState('');
  const [accColor, setAccColor] = useState('#3B82F6');
  const [accDimensao, setAccDimensao] = useState('');
  const [showArchivedAccounts, setShowArchivedAccounts] = useState(false);

  // Modal de Recorrência
  const [recModalOpen, setRecModalOpen] = useState(false);
  const [editingRec, setEditingRec] = useState<FinanceRecurringRule | null>(null);
  const [recTitle, setRecTitle] = useState('');
  const [recKind, setRecKind] = useState<FinanceRecurringKind>('expense');
  const [recAmount, setRecAmount] = useState('');
  const [recAccountId, setRecAccountId] = useState('');
  const [recCategoryId, setRecCategoryId] = useState('');
  const [recFrequency, setRecFrequency] = useState<FinanceRecurringFrequency>('monthly');
  const [recDayOfMonth, setRecDayOfMonth] = useState('5');
  const [recStartDate, setRecStartDate] = useState(() => toLocalISODate());
  const [recEndDate, setRecEndDate] = useState('');
  const [recDimensao, setRecDimensao] = useState('');

  // Modal de Orçamento
  const [budgetModalOpen, setBudgetModalOpen] = useState(false);
  const [budgetCategoryId, setBudgetCategoryId] = useState('');
  const [budgetLimit, setBudgetLimit] = useState('');
  const [budgetAlertPct, setBudgetAlertPct] = useState(80);

  // Modal de Meta
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<FinanceGoal | null>(null);
  const [goalTitle, setGoalTitle] = useState('');
  const [goalTarget, setGoalTarget] = useState('');
  const [goalCurrent, setGoalCurrent] = useState('0,00');
  const [goalTargetDate, setGoalTargetDate] = useState('');
  const [goalColor, setGoalColor] = useState('#10B981');
  const [goalContributeValues, setGoalContributeValues] = useState<Record<string, string>>({});

  const loadDashboard = useCallback(async (targetMonth: string) => {
    setLoading(true);
    setErrorMsg(null);
    const res = await getFinanceDashboardDataAction(targetMonth);
    if (!res.ok || !res.data) {
      const raw = (res.error ?? '').trim();
      const lower = raw.toLowerCase();
      const isMissingTable =
        lower.includes('schema cache') ||
        lower.includes('42p01') ||
        lower.includes('does not exist') ||
        lower.includes('relation "') ||
        lower.includes('could not find the table');
      setErrorMsg(
        isMissingTable
          ? 'O módulo financeiro aguarda a aplicação da migration no Supabase (37_wave5_personal_finance.sql).'
          : raw || 'Erro ao carregar dados financeiros.'
      );
    } else {
      setData(res.data);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadDashboard(monthRef);
  }, [monthRef, loadDashboard]);

  const activeAccounts = useMemo(
    () => (data?.accounts ?? []).filter((a) => !a.is_archived),
    [data]
  );

  const visibleAccounts = useMemo(
    () =>
      showArchivedAccounts
        ? data?.accounts ?? []
        : (data?.accounts ?? []).filter((a) => !a.is_archived),
    [data, showArchivedAccounts]
  );

  const accountMap = useMemo(
    () => new Map((data?.accounts ?? []).map((a) => [a.id, a])),
    [data]
  );

  const categoryMap = useMemo(
    () => new Map((data?.categories ?? []).map((c) => [c.id, c])),
    [data]
  );

  const availableDimensions = useMemo(() => {
    const baseOpts =
      dimensionOptions && dimensionOptions.length > 0
        ? dimensionOptions.map((d) => ({ value: d.value, label: d.label, color: d.color }))
        : ['Pessoal', 'Trabalho', 'Estudos', 'Saúde'];
    const fromData = new Set<string>();
    for (const acc of data?.accounts ?? []) {
      if (acc.dimensao?.trim()) fromData.add(acc.dimensao.trim());
    }
    for (const tx of data?.transactions ?? []) {
      if (tx.dimensao?.trim()) fromData.add(tx.dimensao.trim());
    }
    for (const rule of data?.recurringRules ?? []) {
      if (rule.dimensao?.trim()) fromData.add(rule.dimensao.trim());
    }
    return mergeDimensionsWithOrganizations([...baseOpts, ...Array.from(fromData)], null);
  }, [dimensionOptions, data]);

  const filteredTransactions = useMemo(() => {
    const txs = data?.transactions ?? [];
    const term = searchTerm.trim().toLowerCase();
    const dimKey = filterDimension !== 'all' ? normalizeDimensionKey(filterDimension) : '';
    return txs.filter((tx) => {
      if (filterKind !== 'all' && tx.kind !== filterKind) return false;
      if (filterStatus !== 'all' && tx.status !== filterStatus) return false;
      if (dimKey && normalizeDimensionKey(tx.dimensao ?? '') !== dimKey) return false;
      if (term) {
        const catName = tx.category_id ? categoryMap.get(tx.category_id)?.name ?? '' : '';
        const accName = accountMap.get(tx.account_id)?.name ?? '';
        const haystack = `${tx.title} ${catName} ${accName} ${tx.dimensao ?? ''}`.toLowerCase();
        if (!haystack.includes(term)) return false;
      }
      return true;
    });
  }, [data, filterKind, filterStatus, filterDimension, searchTerm, categoryMap, accountMap]);

  // Saúde agregada dos orçamentos do mês
  const budgetHealth = useMemo(() => {
    const budgets = data?.budgets ?? [];
    if (budgets.length === 0) {
      return {
        hasBudgets: false,
        totalLimit: 0,
        totalSpent: 0,
        pct: 0,
        alertCount: 0,
        exceededCount: 0,
      };
    }
    let totalLimit = 0;
    let totalSpent = 0;
    let alertCount = 0;
    let exceededCount = 0;
    for (const b of budgets) {
      totalLimit += b.limit_cents;
      totalSpent += b.spent_cents;
      if (b.is_exceeded) exceededCount += 1;
      else if (b.is_alert) alertCount += 1;
    }
    const pct = totalLimit > 0 ? Math.round((totalSpent / totalLimit) * 100) : 0;
    return {
      hasBudgets: true,
      totalLimit,
      totalSpent,
      pct,
      alertCount,
      exceededCount,
    };
  }, [data]);

  // Preview de parcelamento com resto na 1ª parcela
  const installmentPreview = useMemo(() => {
    if (!txIsInstallment || editingTx || txKind === 'transfer') return null;
    const totalCents = parseBRLToCents(txAmountInput);
    if (!totalCents || totalCents <= 0 || txInstallmentTotal < 2 || txInstallmentTotal > 120) {
      return null;
    }
    try {
      const parts = splitInstallmentCents(totalCents, txInstallmentTotal);
      return {
        firstCents: parts[0],
        otherCents: parts[1],
        hasRemainder: parts[0] !== parts[1],
        totalCount: parts.length,
      };
    } catch {
      return null;
    }
  }, [txIsInstallment, editingTx, txKind, txAmountInput, txInstallmentTotal]);

  const handleShiftMonth = (delta: number) => {
    setMonthRef((prev) => addMonthsClamped(prev, delta).slice(0, 7) + '-01');
  };

  const openNewTxModal = (presetKind: FinanceTransactionKind = 'expense') => {
    setEditingTx(null);
    setTxKind(presetKind);
    setTxTitle('');
    setTxAmountInput('');
    const defaultAcc = activeAccounts[0]?.id ?? '';
    setTxAccountId(defaultAcc);
    setTxDestAccountId(activeAccounts[1]?.id ?? '');
    const defaultCat = (data?.categories ?? []).find((c) => c.kind === presetKind)?.id ?? '';
    setTxCategoryId(defaultCat);
    const today = toLocalISODate();
    setTxDueDate(today);
    setTxCompetenceDate(today);
    setTxSettled(false);
    setTxNotes('');
    setTxDimensao(activeAccounts[0]?.dimensao ?? (filterDimension !== 'all' ? filterDimension : ''));
    setTxIsInstallment(false);
    setTxInstallmentTotal(2);
    setTxModalOpen(true);
  };

  const openEditTxModal = useCallback((tx: FinanceTransaction) => {
    setEditingTx(tx);
    setTxKind(tx.kind);
    setTxTitle(tx.title);
    setTxAmountInput(centsToInputValue(tx.amount_cents));
    setTxAccountId(tx.account_id);
    setTxDestAccountId(tx.destination_account_id ?? '');
    setTxCategoryId(tx.category_id ?? '');
    setTxDueDate(tx.due_date);
    setTxCompetenceDate(tx.competence_date);
    setTxSettled(tx.status === 'settled');
    setTxNotes(tx.notes ?? '');
    setTxDimensao(tx.dimensao ?? '');
    setTxIsInstallment(false);
    setTxModalOpen(true);
  }, []);

  const handleSaveTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountCents = parseBRLToCents(txAmountInput);
    if (!amountCents || amountCents <= 0) {
      setErrorMsg('Informe um valor válido maior que zero.');
      return;
    }
    if (!txAccountId) {
      setErrorMsg('Crie ou selecione uma conta antes de lançar.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);

    if (editingTx) {
      const res = await updateFinanceTransactionAction(editingTx.id, {
        account_id: txAccountId,
        destination_account_id: txKind === 'transfer' ? txDestAccountId || null : null,
        category_id: txKind === 'transfer' ? null : txCategoryId || null,
        title: txTitle.trim(),
        kind: txKind,
        amount_cents: amountCents,
        competence_date: txCompetenceDate,
        due_date: txDueDate,
        status: txSettled ? 'settled' : 'pending',
        notes: txNotes.trim() || null,
        dimensao: txDimensao.trim() || null,
      });
      setBusy(false);
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Erro ao atualizar lançamento.');
        return;
      }
    } else if (txIsInstallment && txKind !== 'transfer') {
      const res = await createInstallmentTransactionsAction({
        account_id: txAccountId,
        category_id: txCategoryId || null,
        title: txTitle.trim(),
        kind: txKind,
        total_amount_cents: amountCents,
        installment_total: txInstallmentTotal,
        first_due_date: txDueDate,
        competence_date: txCompetenceDate,
        first_settled: txSettled,
        notes: txNotes.trim() || null,
        dimensao: txDimensao.trim() || null,
      });
      setBusy(false);
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Erro ao criar parcelamento.');
        return;
      }
    } else {
      const res = await createFinanceTransactionAction({
        account_id: txAccountId,
        destination_account_id: txKind === 'transfer' ? txDestAccountId || null : null,
        category_id: txKind === 'transfer' ? null : txCategoryId || null,
        title: txTitle.trim(),
        kind: txKind,
        amount_cents: amountCents,
        competence_date: txCompetenceDate,
        due_date: txDueDate,
        status: txSettled ? 'settled' : 'pending',
        notes: txNotes.trim() || null,
        dimensao: txDimensao.trim() || null,
      });
      setBusy(false);
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Erro ao criar lançamento.');
        return;
      }
    }

    setTxModalOpen(false);
    await loadDashboard(monthRef);
  };

  const handleToggleSettle = useCallback(async (tx: FinanceTransaction) => {
    if (tx.status === 'cancelled') return;
    setBusy(true);
    const res = await settleFinanceTransactionAction(tx.id, tx.status !== 'settled');
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao alterar status.');
      return;
    }
    await loadDashboard(monthRef);
  }, [loadDashboard, monthRef]);

  const handleDeleteTx = useCallback(async (tx: FinanceTransaction) => {
    setBusy(true);
    const res = await deleteFinanceTransactionAction(tx.id);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao excluir lançamento.');
      return;
    }
    await loadDashboard(monthRef);
  }, [loadDashboard, monthRef]);

  const handleDeleteInstallmentGroup = async (groupId: string) => {
    setBusy(true);
    const res = await deleteInstallmentGroupAction(groupId, true);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao excluir parcelas pendentes.');
      return;
    }
    setTxModalOpen(false);
    await loadDashboard(monthRef);
  };

  const buildExportRows = (): FinanceExportTransaction[] =>
    filteredTransactions.map((tx) => ({
      id: tx.id,
      date: formatShortDateBR(tx.due_date),
      description: tx.title,
      category: tx.category_id ? categoryMap.get(tx.category_id)?.name ?? 'Sem categoria' : 'Sem categoria',
      account: accountMap.get(tx.account_id)?.name ?? '-',
      type: tx.kind,
      amount: tx.amount_cents / 100,
      status: tx.status === 'settled' ? 'Liquidado' : tx.status === 'pending' ? 'Pendente' : 'Cancelado',
      notes: tx.notes ?? '',
    }));

  const handleExportCsv = async () => {
    const { exportTransactionsToCsv, downloadCsvFile } = await import(
      '@/lib/finance/finance-exporter'
    );
    const csv = exportTransactionsToCsv(buildExportRows());
    downloadCsvFile(`aurtistic-financas-${monthRef.slice(0, 7)}.csv`, csv);
  };

  const handleExportPdf = async () => {
    if (!data) return;
    const { downloadTransactionsPdf } = await import('@/lib/finance/finance-exporter');
    await downloadTransactionsPdf(
      {
        title: 'Relatório Financeiro Pessoal',
        periodLabel: formatMonthLabel(monthRef),
        kpis: [
          {
            label: 'Saldo Atual',
            value: formatCentsBRL(data.summary.total_balance_cents),
            accent: data.summary.total_balance_cents >= 0 ? 'positive' : 'negative',
          },
          {
            label: 'Receitas (Mês)',
            value: formatCentsBRL(
              data.summary.month_income_settled_cents + data.summary.month_income_pending_cents
            ),
            accent: 'positive',
          },
          {
            label: 'Despesas (Mês)',
            value: formatCentsBRL(
              data.summary.month_expense_settled_cents + data.summary.month_expense_pending_cents
            ),
            accent: 'negative',
          },
          {
            label: 'Resultado Previsto',
            value: formatCentsBRL(data.summary.month_net_projected_cents),
            accent: data.summary.month_net_projected_cents >= 0 ? 'positive' : 'negative',
          },
        ],
        transactions: buildExportRows(),
      },
      `aurtistic-financas-${monthRef.slice(0, 7)}.pdf`
    );
  };

  // Contas CRUD
  const openNewAccModal = () => {
    setEditingAcc(null);
    setAccName('');
    setAccType('checking');
    setAccInitialBalance('0,00');
    setAccCreditLimit('');
    setAccClosingDay('');
    setAccDueDay('');
    setAccColor('#3B82F6');
    setAccDimensao('');
    setAccModalOpen(true);
  };

  const openEditAccModal = (acc: AccountWithBalance) => {
    setEditingAcc(acc);
    setAccName(acc.name);
    setAccType(acc.type);
    setAccInitialBalance(centsToInputValue(acc.initial_balance_cents));
    setAccCreditLimit(acc.credit_limit_cents ? centsToInputValue(acc.credit_limit_cents) : '');
    setAccClosingDay(acc.closing_day ? String(acc.closing_day) : '');
    setAccDueDay(acc.due_day ? String(acc.due_day) : '');
    setAccColor(acc.color);
    setAccDimensao(acc.dimensao ?? '');
    setAccModalOpen(true);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const initialCents = parseBRLToCents(accInitialBalance) ?? 0;
    const creditLimitCents = accCreditLimit.trim() ? parseBRLToCents(accCreditLimit) : null;
    const closingDay = accClosingDay.trim() ? Number.parseInt(accClosingDay, 10) : null;
    const dueDay = accDueDay.trim() ? Number.parseInt(accDueDay, 10) : null;

    setBusy(true);
    setErrorMsg(null);
    const payload = {
      name: accName.trim(),
      type: accType,
      initial_balance_cents: initialCents,
      credit_limit_cents: accType === 'credit_card' ? creditLimitCents : null,
      closing_day: accType === 'credit_card' ? closingDay : null,
      due_day: accType === 'credit_card' ? dueDay : null,
      color: accColor,
      icon: ACCOUNT_TYPE_ICONS[accType],
      dimensao: accDimensao.trim() || null,
    };

    const res = editingAcc
      ? await updateFinanceAccountAction(editingAcc.id, payload)
      : await createFinanceAccountAction(payload);

    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao salvar conta.');
      return;
    }
    setAccModalOpen(false);
    await loadDashboard(monthRef);
  };

  const handleToggleArchiveAccount = async (acc: AccountWithBalance) => {
    setBusy(true);
    const res = await updateFinanceAccountAction(acc.id, { is_archived: !acc.is_archived });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao arquivar conta.');
      return;
    }
    await loadDashboard(monthRef);
  };

  const handleDeleteAccount = async (acc: AccountWithBalance) => {
    setBusy(true);
    const res = await deleteFinanceAccountAction(acc.id);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao excluir conta.');
      return;
    }
    await loadDashboard(monthRef);
  };

  // Recorrências CRUD
  const openNewRecModal = () => {
    setEditingRec(null);
    setRecTitle('');
    setRecKind('expense');
    setRecAmount('');
    setRecAccountId(activeAccounts[0]?.id ?? '');
    setRecCategoryId((data?.categories ?? []).find((c) => c.kind === 'expense')?.id ?? '');
    setRecFrequency('monthly');
    setRecDayOfMonth('5');
    setRecStartDate(toLocalISODate());
    setRecEndDate('');
    setRecDimensao('');
    setRecModalOpen(true);
  };

  const openEditRecModal = (rule: FinanceRecurringRule) => {
    setEditingRec(rule);
    setRecTitle(rule.title);
    setRecKind(rule.kind);
    setRecAmount(centsToInputValue(rule.amount_cents));
    setRecAccountId(rule.account_id);
    setRecCategoryId(rule.category_id ?? '');
    setRecFrequency(rule.frequency);
    setRecDayOfMonth(rule.day_of_month ? String(rule.day_of_month) : '');
    setRecStartDate(rule.start_date);
    setRecEndDate(rule.end_date ?? '');
    setRecDimensao(rule.dimensao ?? '');
    setRecModalOpen(true);
  };

  const handleSaveRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    const amountCents = parseBRLToCents(recAmount);
    if (!amountCents || amountCents <= 0) {
      setErrorMsg('Informe um valor válido para a recorrência.');
      return;
    }
    if (!recAccountId) {
      setErrorMsg('Selecione uma conta para a recorrência.');
      return;
    }
    setBusy(true);
    const payload = {
      account_id: recAccountId,
      category_id: recCategoryId || null,
      title: recTitle.trim(),
      kind: recKind,
      amount_cents: amountCents,
      frequency: recFrequency,
      day_of_month:
        recFrequency === 'monthly' || recFrequency === 'yearly'
          ? Number.parseInt(recDayOfMonth, 10) || 1
          : null,
      start_date: recStartDate,
      end_date: recEndDate.trim() || null,
      dimensao: recDimensao.trim() || null,
    };
    const res = editingRec
      ? await updateRecurringRuleAction(editingRec.id, payload)
      : await createRecurringRuleAction(payload);

    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao salvar recorrência.');
      return;
    }
    setRecModalOpen(false);
    await loadDashboard(monthRef);
  };

  const handleToggleRecurringActive = async (rule: FinanceRecurringRule) => {
    setBusy(true);
    const res = await updateRecurringRuleAction(rule.id, { is_active: !rule.is_active });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao alternar recorrência.');
      return;
    }
    await loadDashboard(monthRef);
  };

  const handleDeleteRecurring = async (ruleId: string) => {
    setBusy(true);
    const res = await deleteRecurringRuleAction(ruleId);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao excluir recorrência.');
      return;
    }
    await loadDashboard(monthRef);
  };

  // Orçamentos CRUD
  const openBudgetModal = (existing?: BudgetWithProgress) => {
    if (existing) {
      setBudgetCategoryId(existing.category_id);
      setBudgetLimit(centsToInputValue(existing.limit_cents));
      setBudgetAlertPct(existing.alert_threshold_pct);
    } else {
      const expenseCats = (data?.categories ?? []).filter((c) => c.kind === 'expense');
      setBudgetCategoryId(expenseCats[0]?.id ?? '');
      setBudgetLimit('');
      setBudgetAlertPct(80);
    }
    setBudgetModalOpen(true);
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const limitCents = parseBRLToCents(budgetLimit);
    if (!limitCents || limitCents <= 0 || !budgetCategoryId) {
      setErrorMsg('Informe categoria e limite válido.');
      return;
    }
    setBusy(true);
    const res = await upsertFinanceBudgetAction({
      category_id: budgetCategoryId,
      month_ref: monthRef,
      limit_cents: limitCents,
      alert_threshold_pct: budgetAlertPct,
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao salvar orçamento.');
      return;
    }
    setBudgetModalOpen(false);
    await loadDashboard(monthRef);
  };

  const handleDeleteBudget = async (id: string) => {
    setBusy(true);
    const res = await deleteFinanceBudgetAction(id);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao excluir orçamento.');
      return;
    }
    await loadDashboard(monthRef);
  };

  // Metas CRUD & Aporte rápido
  const openNewGoalModal = () => {
    setEditingGoal(null);
    setGoalTitle('');
    setGoalTarget('');
    setGoalCurrent('0,00');
    setGoalTargetDate('');
    setGoalColor('#10B981');
    setGoalModalOpen(true);
  };

  const openEditGoalModal = (goal: FinanceGoal) => {
    setEditingGoal(goal);
    setGoalTitle(goal.title);
    setGoalTarget(centsToInputValue(goal.target_cents));
    setGoalCurrent(centsToInputValue(goal.current_cents));
    setGoalTargetDate(goal.target_date ?? '');
    setGoalColor(goal.color);
    setGoalModalOpen(true);
  };

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetCents = parseBRLToCents(goalTarget);
    const currentCents = parseBRLToCents(goalCurrent) ?? 0;
    if (!targetCents || targetCents <= 0) {
      setErrorMsg('Informe um valor alvo válido.');
      return;
    }
    setBusy(true);
    const status: FinanceGoalStatus =
      currentCents >= targetCents ? 'completed' : editingGoal?.status ?? 'active';
    const payload = {
      title: goalTitle.trim(),
      target_cents: targetCents,
      current_cents: currentCents,
      target_date: goalTargetDate.trim() || null,
      color: goalColor,
      status,
    };
    const res = editingGoal
      ? await updateFinanceGoalAction(editingGoal.id, payload)
      : await createFinanceGoalAction(payload);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao salvar meta.');
      return;
    }
    setGoalModalOpen(false);
    await loadDashboard(monthRef);
  };

  const handleContributeGoal = async (goal: FinanceGoal, addCents: number) => {
    if (addCents <= 0) return;
    setBusy(true);
    const nextCents = goal.current_cents + addCents;
    const nextStatus: FinanceGoalStatus =
      nextCents >= goal.target_cents ? 'completed' : 'active';
    const res = await updateFinanceGoalAction(goal.id, {
      current_cents: nextCents,
      status: nextStatus,
    });
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao registrar aporte na meta.');
      return;
    }
    setGoalContributeValues((prev) => ({ ...prev, [goal.id]: '' }));
    await loadDashboard(monthRef);
  };

  const handleDeleteGoal = async (id: string) => {
    setBusy(true);
    const res = await deleteFinanceGoalAction(id);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error ?? 'Erro ao excluir meta.');
      return;
    }
    await loadDashboard(monthRef);
  };

  const summary = data?.summary;
  const totalPendingCents =
    (summary?.month_income_pending_cents ?? 0) - (summary?.month_expense_pending_cents ?? 0);

  return (
    <section
      aria-label="Controle Financeiro Pessoal"
      className={`rounded-2xl border border-border-subtle bg-surface p-4 shadow-sm transition-all ${className}`}
    >
      {/* Cabeçalho compacto + Ações rápidas */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className="flex h-9 w-9 items-center justify-center rounded-xl"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--on-accent-primary)',
            }}
          >
            <span className="material-symbols-outlined text-[20px]">account_balance_wallet</span>
          </div>
          <div>
            <h2 className="text-sm font-semibold text-fg">Finanças Pessoais</h2>
            <p className="text-xs text-fg-secondary">
              {formatMonthLabel(monthRef)}
              {summary && summary.overdue_count > 0 && (
                <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-500">
                  <span className="material-symbols-outlined text-[13px]">warning</span>
                  {summary.overdue_count} em atraso ({formatCentsBRL(summary.overdue_cents)})
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportScreenshotOpen(true)}
            className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-app px-3 py-1.5 text-xs font-semibold text-fg transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] cursor-pointer"
          >
            <span className="material-symbols-outlined text-[16px]">add_photo_alternate</span>
            Importar de print
          </button>
          <button
            type="button"
            onClick={() => openNewTxModal('expense')}
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium shadow-sm transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--on-accent-primary)',
            }}
          >
            <span className="material-symbols-outlined text-[16px]">add</span>
            Novo Lançamento
          </button>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:bg-surface"
            aria-expanded={expanded}
          >
            <span>{expanded ? 'Retrair' : 'Expandir'}</span>
            <span className="material-symbols-outlined text-[16px]">
              {expanded ? 'expand_less' : 'expand_more'}
            </span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="mt-3 flex items-center justify-between rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="ml-2 text-red-500 hover:opacity-75"
            aria-label="Fechar aviso"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}

      {/* Indicadores do Modo Retraído (sempre visíveis como resumo) */}
      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-xl border border-border-subtle bg-app p-2.5">
          <div className="flex items-center justify-between text-[11px] text-fg-secondary">
            <span>Saldo Atual</span>
            <span className="material-symbols-outlined text-[15px]">account_balance</span>
          </div>
          <p
            className={`mt-1 text-sm font-bold ${
              (summary?.total_balance_cents ?? 0) >= 0 ? 'text-fg' : 'text-red-500'
            }`}
          >
            {loading && !summary ? '...' : formatCentsBRL(summary?.total_balance_cents ?? 0)}
          </p>
        </div>

        <div className="rounded-xl border border-border-subtle bg-app p-2.5">
          <div className="flex items-center justify-between text-[11px] text-fg-secondary">
            <span>Receitas (Mês)</span>
            <span className="material-symbols-outlined text-[15px] text-emerald-500">
              arrow_downward
            </span>
          </div>
          <p className="mt-1 text-sm font-bold text-emerald-500">
            {loading && !summary
              ? '...'
              : formatCentsBRL(summary?.month_income_settled_cents ?? 0)}
          </p>
          {summary && summary.month_income_pending_cents > 0 && (
            <p className="text-[10px] text-fg-secondary">
              +{formatCentsBRL(summary.month_income_pending_cents)} a receber
            </p>
          )}
        </div>

        <div className="rounded-xl border border-border-subtle bg-app p-2.5">
          <div className="flex items-center justify-between text-[11px] text-fg-secondary">
            <span>Despesas (Mês)</span>
            <span className="material-symbols-outlined text-[15px] text-rose-500">
              arrow_upward
            </span>
          </div>
          <p className="mt-1 text-sm font-bold text-rose-500">
            {loading && !summary
              ? '...'
              : formatCentsBRL(summary?.month_expense_settled_cents ?? 0)}
          </p>
          {summary && summary.month_expense_pending_cents > 0 && (
            <p className="text-[10px] text-fg-secondary">
              +{formatCentsBRL(summary.month_expense_pending_cents)} a pagar
            </p>
          )}
        </div>

        <div className="rounded-xl border border-border-subtle bg-app p-2.5">
          <div className="flex items-center justify-between text-[11px] text-fg-secondary">
            <span>Pendente (Líquido)</span>
            <span className="material-symbols-outlined text-[15px]">schedule</span>
          </div>
          <p
            className={`mt-1 text-sm font-bold ${
              totalPendingCents >= 0 ? 'text-fg' : 'text-amber-500'
            }`}
          >
            {loading && !summary ? '...' : formatCentsBRL(totalPendingCents)}
          </p>
          <p className="text-[10px] text-fg-secondary">
            Previsto: {formatCentsBRL(summary?.month_net_projected_cents ?? 0)}
          </p>
        </div>
      </div>

      {/* Barra visual de saúde do orçamento do mês */}
      <div className="mt-3 rounded-xl border border-border-subtle bg-app p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="material-symbols-outlined text-[16px] text-fg-secondary">
              donut_large
            </span>
            <span className="font-medium text-fg">Saúde do Orçamento</span>
            {budgetHealth.exceededCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-500">
                <span className="material-symbols-outlined text-[12px]">error</span>
                {budgetHealth.exceededCount} estourado(s)
              </span>
            )}
            {budgetHealth.alertCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-500">
                <span className="material-symbols-outlined text-[12px]">notifications_active</span>
                {budgetHealth.alertCount} em alerta
              </span>
            )}
          </div>
          {budgetHealth.hasBudgets ? (
            <span className="text-[11px] text-fg-secondary">
              {formatCentsBRL(budgetHealth.totalSpent)} / {formatCentsBRL(budgetHealth.totalLimit)}{' '}
              ({budgetHealth.pct}%)
            </span>
          ) : (
            <span className="text-[11px] text-fg-secondary">
              Nenhum orçamento definido para {formatMonthLabel(monthRef)}
            </span>
          )}
        </div>
        {budgetHealth.hasBudgets && (
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface">
            <div
              className={`h-full rounded-full transition-all ${
                budgetHealth.exceededCount > 0
                  ? 'bg-red-500'
                  : budgetHealth.alertCount > 0
                    ? 'bg-amber-500'
                    : 'bg-emerald-500'
              }`}
              style={{ width: `${Math.min(100, Math.max(2, budgetHealth.pct))}%` }}
            />
          </div>
        )}
      </div>

      {/* Modo Expandido Completo */}
      {expanded && (
        <div className="mt-4 border-t border-border-subtle pt-4">
          {/* Navegação de mês + Abas internas */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 rounded-xl border border-border-subtle bg-app p-1">
              <button
                type="button"
                onClick={() => handleShiftMonth(-1)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-secondary hover:bg-surface hover:text-fg"
                aria-label="Mês anterior"
              >
                <span className="material-symbols-outlined text-[18px]">chevron_left</span>
              </button>
              <span className="min-w-[120px] text-center text-xs font-semibold text-fg">
                {formatMonthLabel(monthRef)}
              </span>
              <button
                type="button"
                onClick={() => handleShiftMonth(1)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-secondary hover:bg-surface hover:text-fg"
                aria-label="Próximo mês"
              >
                <span className="material-symbols-outlined text-[18px]">chevron_right</span>
              </button>
              <button
                type="button"
                onClick={() => setMonthRef(getMonthBounds().monthRef)}
                className="rounded-lg px-2 py-1 text-[11px] font-medium text-fg-secondary hover:bg-surface hover:text-fg"
              >
                Hoje
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border-subtle bg-app p-1">
              {(
                [
                  { id: 'transactions', label: 'Lançamentos', icon: 'receipt_long' },
                  { id: 'accounts', label: 'Contas & Cartões', icon: 'credit_card' },
                  { id: 'planning', label: 'Recorrências, Orçamentos & Metas', icon: 'tune' },
                  { id: 'simulators', label: 'Simuladores', icon: 'calculate' },
                ] as const
              ).map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      isActive ? 'shadow-sm' : 'text-fg-secondary hover:text-fg'
                    }`}
                    style={
                      isActive
                        ? {
                            backgroundColor: 'var(--accent-primary)',
                            color: 'var(--on-accent-primary)',
                          }
                        : undefined
                    }
                  >
                    <span className="material-symbols-outlined text-[15px]">{tab.icon}</span>
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ABA 1: LANÇAMENTOS */}
          {activeTab === 'transactions' && (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={filterKind}
                    onChange={(e) =>
                      setFilterKind(e.target.value as 'all' | FinanceTransactionKind)
                    }
                    className="rounded-xl border border-border-subtle bg-app px-2.5 py-1.5 text-xs text-fg"
                    aria-label="Filtrar por tipo"
                  >
                    <option value="all">Todos os tipos</option>
                    <option value="income">Receitas</option>
                    <option value="expense">Despesas</option>
                    <option value="transfer">Transferências</option>
                  </select>

                  <select
                    value={filterStatus}
                    onChange={(e) =>
                      setFilterStatus(e.target.value as 'all' | 'pending' | 'settled')
                    }
                    className="rounded-xl border border-border-subtle bg-app px-2.5 py-1.5 text-xs text-fg"
                    aria-label="Filtrar por status"
                  >
                    <option value="all">Todos os status</option>
                    <option value="pending">Pendentes</option>
                    <option value="settled">Liquidados</option>
                  </select>

                  <select
                    value={filterDimension}
                    onChange={(e) => setFilterDimension(e.target.value)}
                    className="rounded-xl border border-border-subtle bg-app px-2.5 py-1.5 text-xs text-fg"
                    aria-label="Filtrar por dimensão"
                  >
                    <option value="all">Todas as dimensões</option>
                    {availableDimensions.map((dim) => (
                      <option key={dim.label} value={dim.label}>
                        {dim.label}
                      </option>
                    ))}
                  </select>

                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Buscar título, categoria..."
                    className="rounded-xl border border-border-subtle bg-app px-3 py-1.5 text-xs text-fg placeholder:text-fg-secondary"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    disabled={filteredTransactions.length === 0}
                    className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-app px-2.5 py-1.5 text-xs font-medium text-fg hover:bg-surface disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[15px]">download</span>
                    Exportar CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPdf()}
                    disabled={filteredTransactions.length === 0}
                    className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-app px-2.5 py-1.5 text-xs font-medium text-fg hover:bg-surface disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[15px]">picture_as_pdf</span>
                    Exportar PDF
                  </button>
                </div>
              </div>

              {filteredTransactions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-subtle bg-app p-6 text-center text-xs text-fg-secondary">
                  Nenhum lançamento encontrado para os filtros selecionados.
                </div>
              ) : (
                <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-app">
                  {filteredTransactions.map((tx) => (
                    <FinanceTransactionRow
                      key={tx.id}
                      tx={tx}
                      category={tx.category_id ? categoryMap.get(tx.category_id) : undefined}
                      account={accountMap.get(tx.account_id)}
                      destAccount={
                        tx.destination_account_id
                          ? accountMap.get(tx.destination_account_id)
                          : undefined
                      }
                      busy={busy}
                      onToggleSettle={handleToggleSettle}
                      onEdit={openEditTxModal}
                      onDelete={handleDeleteTx}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ABA 2: CONTAS & CARTÕES */}
          {activeTab === 'accounts' && (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-fg-secondary">
                  <input
                    type="checkbox"
                    checked={showArchivedAccounts}
                    onChange={(e) => setShowArchivedAccounts(e.target.checked)}
                    className="rounded border-border-subtle"
                  />
                  Mostrar contas arquivadas
                </label>
                <button
                  type="button"
                  onClick={openNewAccModal}
                  className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--on-accent-primary)',
                  }}
                >
                  <span className="material-symbols-outlined text-[15px]">add</span>
                  Nova Conta / Cartão
                </button>
              </div>

              {visibleAccounts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-subtle bg-app p-6 text-center text-xs text-fg-secondary">
                  Nenhuma conta cadastrada. Crie sua primeira conta ou cartão de crédito.
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      className={`rounded-xl border border-border-subtle bg-app p-3 ${
                        acc.is_archived ? 'opacity-60' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-white"
                            style={{ backgroundColor: acc.color }}
                          >
                            <span className="material-symbols-outlined text-[18px]">
                              {ACCOUNT_TYPE_ICONS[acc.type]}
                            </span>
                          </span>
                          <div>
                            <h3 className="text-xs font-semibold text-fg">{acc.name}</h3>
                            <p className="text-[11px] text-fg-secondary">
                              {ACCOUNT_TYPE_LABELS[acc.type]}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditAccModal(acc)}
                            className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-fg"
                            aria-label="Editar conta"
                          >
                            <span className="material-symbols-outlined text-[15px]">edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleArchiveAccount(acc)}
                            className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-fg"
                            aria-label={acc.is_archived ? 'Desarquivar' : 'Arquivar'}
                            title={acc.is_archived ? 'Desarquivar' : 'Arquivar'}
                          >
                            <span className="material-symbols-outlined text-[15px]">
                              {acc.is_archived ? 'unarchive' : 'archive'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteAccount(acc)}
                            className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-red-500"
                            aria-label="Excluir conta"
                          >
                            <span className="material-symbols-outlined text-[15px]">delete</span>
                          </button>
                        </div>
                      </div>

                      <div className="mt-3">
                        <p className="text-[11px] text-fg-secondary">Saldo dinâmico</p>
                        <p
                          className={`text-base font-bold ${
                            acc.current_balance_cents >= 0 ? 'text-fg' : 'text-red-500'
                          }`}
                        >
                          {formatCentsBRL(acc.current_balance_cents)}
                        </p>
                      </div>

                      {acc.type === 'credit_card' && (
                        <div className="mt-2 space-y-0.5 border-t border-border-subtle pt-2 text-[11px] text-fg-secondary">
                          {acc.credit_limit_cents !== null && (
                            <p>Limite: {formatCentsBRL(acc.credit_limit_cents)}</p>
                          )}
                          {(acc.closing_day || acc.due_day) && (
                            <p>
                              Fecha dia {acc.closing_day ?? '-'} • Vence dia {acc.due_day ?? '-'}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ABA 3: RECORRÊNCIAS, ORÇAMENTOS & METAS */}
          {activeTab === 'planning' && (
            <div className="mt-4 space-y-5">
              {/* Recorrências */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-secondary">
                    Regras Recorrentes
                  </h3>
                  <button
                    type="button"
                    onClick={openNewRecModal}
                    className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-app px-2.5 py-1 text-xs font-medium text-fg hover:bg-surface"
                  >
                    <span className="material-symbols-outlined text-[15px]">add</span>
                    Nova Recorrência
                  </button>
                </div>

                {(data?.recurringRules ?? []).length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border-subtle bg-app p-4 text-center text-xs text-fg-secondary">
                    Nenhuma regra recorrente cadastrada.
                  </p>
                ) : (
                  <div className="divide-y divide-border-subtle rounded-xl border border-border-subtle bg-app">
                    {(data?.recurringRules ?? []).map((rule) => (
                      <div
                        key={rule.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-fg">{rule.title}</span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                rule.is_active
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'bg-surface text-fg-secondary'
                              }`}
                            >
                              {rule.is_active ? 'Ativa' : 'Pausada'}
                            </span>
                          </div>
                          <p className="text-[11px] text-fg-secondary">
                            {FREQUENCY_LABELS[rule.frequency]} •{' '}
                            {accountMap.get(rule.account_id)?.name ?? 'Conta'} • Início:{' '}
                            {formatShortDateBR(rule.start_date)}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className={`font-semibold ${
                              rule.kind === 'income' ? 'text-emerald-500' : 'text-rose-500'
                            }`}
                          >
                            {formatCentsBRL(rule.amount_cents)}
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleRecurringActive(rule)}
                            className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-fg"
                            title={rule.is_active ? 'Pausar' : 'Ativar'}
                          >
                            <span className="material-symbols-outlined text-[16px]">
                              {rule.is_active ? 'pause_circle' : 'play_circle'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditRecModal(rule)}
                            className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-fg"
                            aria-label="Editar recorrência"
                          >
                            <span className="material-symbols-outlined text-[16px]">edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteRecurring(rule.id)}
                            className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-red-500"
                            aria-label="Excluir recorrência"
                          >
                            <span className="material-symbols-outlined text-[16px]">delete</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Orçamentos Mensais */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-secondary">
                    Orçamentos de {formatMonthLabel(monthRef)}
                  </h3>
                  <button
                    type="button"
                    onClick={() => openBudgetModal()}
                    className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-app px-2.5 py-1 text-xs font-medium text-fg hover:bg-surface"
                  >
                    <span className="material-symbols-outlined text-[15px]">add</span>
                    Definir Orçamento
                  </button>
                </div>

                {(data?.budgets ?? []).length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border-subtle bg-app p-4 text-center text-xs text-fg-secondary">
                    Nenhum orçamento definido para este mês.
                  </p>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {(data?.budgets ?? []).map((b) => (
                      <div
                        key={b.id}
                        className="rounded-xl border border-border-subtle bg-app p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-fg">{b.category_name}</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openBudgetModal(b)}
                              className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-fg"
                              aria-label="Editar orçamento"
                            >
                              <span className="material-symbols-outlined text-[15px]">edit</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDeleteBudget(b.id)}
                              className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-red-500"
                              aria-label="Excluir orçamento"
                            >
                              <span className="material-symbols-outlined text-[15px]">delete</span>
                            </button>
                          </div>
                        </div>

                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-fg-secondary">
                          <span>
                            {formatCentsBRL(b.spent_cents)} / {formatCentsBRL(b.limit_cents)}
                          </span>
                          <span
                            className={`font-semibold ${
                              b.is_exceeded
                                ? 'text-red-500'
                                : b.is_alert
                                  ? 'text-amber-500'
                                  : 'text-emerald-500'
                            }`}
                          >
                            {b.usage_pct}%
                          </span>
                        </div>

                        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface">
                          <div
                            className={`h-full rounded-full ${
                              b.is_exceeded
                                ? 'bg-red-500'
                                : b.is_alert
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                            }`}
                            style={{ width: `${Math.min(100, b.usage_pct)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Metas Financeiras */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-secondary">
                    Metas Financeiras
                  </h3>
                  <button
                    type="button"
                    onClick={openNewGoalModal}
                    className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-app px-2.5 py-1 text-xs font-medium text-fg hover:bg-surface"
                  >
                    <span className="material-symbols-outlined text-[15px]">add</span>
                    Nova Meta
                  </button>
                </div>

                {(data?.goals ?? []).length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border-subtle bg-app p-4 text-center text-xs text-fg-secondary">
                    Nenhuma meta cadastrada.
                  </p>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {(data?.goals ?? []).map((goal) => {
                      const pct =
                        goal.target_cents > 0
                          ? Math.min(100, Math.round((goal.current_cents / goal.target_cents) * 100))
                          : 0;
                      const customVal = goalContributeValues[goal.id] ?? '';

                      return (
                        <div
                          key={goal.id}
                          className="rounded-xl border border-border-subtle bg-app p-3 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h4 className="font-semibold text-fg">{goal.title}</h4>
                              <p className="text-[11px] text-fg-secondary">
                                {formatCentsBRL(goal.current_cents)} de{' '}
                                {formatCentsBRL(goal.target_cents)} ({pct}%)
                              </p>
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditGoalModal(goal)}
                                className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-fg"
                                aria-label="Editar meta"
                              >
                                <span className="material-symbols-outlined text-[15px]">edit</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDeleteGoal(goal.id)}
                                className="rounded-lg p-1 text-fg-secondary hover:bg-surface hover:text-red-500"
                                aria-label="Excluir meta"
                              >
                                <span className="material-symbols-outlined text-[15px]">delete</span>
                              </button>
                            </div>
                          </div>

                          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${pct}%`,
                                backgroundColor: goal.color || 'var(--accent-primary)',
                              }}
                            />
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleContributeGoal(goal, 5000)}
                              className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-fg hover:opacity-80"
                            >
                              +R$ 50
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleContributeGoal(goal, 10000)}
                              className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-fg hover:opacity-80"
                            >
                              +R$ 100
                            </button>
                            <div className="flex flex-1 items-center gap-1">
                              <input
                                type="text"
                                value={customVal}
                                onChange={(e) =>
                                  setGoalContributeValues((prev) => ({
                                    ...prev,
                                    [goal.id]: e.target.value,
                                  }))
                                }
                                placeholder="Outro R$"
                                className="w-20 rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] text-fg"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  const addCents = parseBRLToCents(customVal);
                                  if (addCents && addCents > 0) {
                                    void handleContributeGoal(goal, addCents);
                                  }
                                }}
                                className="rounded-lg px-2 py-1 text-[11px] font-medium"
                                style={{
                                  backgroundColor: 'var(--accent-primary)',
                                  color: 'var(--on-accent-primary)',
                                }}
                              >
                                Aportar
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ABA 4: SIMULADORES */}
          {activeTab === 'simulators' && (
            <div className="mt-4">
              <Suspense
                fallback={
                  <div className="rounded-xl border border-border-subtle bg-app p-6 text-center text-xs text-fg-secondary">
                    Carregando simuladores financeiros...
                  </div>
                }
              >
                <FinanceSimulatorsPanel />
              </Suspense>
            </div>
          )}
        </div>
      )}

      {/* MODAL: LANÇAMENTO */}
      {importScreenshotOpen && (
        <ImportFinanceScreenshotModal
          isOpen={importScreenshotOpen}
          onClose={() => setImportScreenshotOpen(false)}
          accounts={data?.accounts ?? []}
          categories={data?.categories ?? []}
          existingTransactions={data?.transactions ?? []}
          dimensions={dimensionOptions ?? []}
          defaultDimensao={filterDimension !== 'all' ? filterDimension : 'pessoal'}
          onImported={() => loadDashboard(monthRef)}
        />
      )}

      {txModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveTransaction}
            className="w-full max-w-md space-y-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-fg">
                {editingTx ? 'Editar Lançamento' : 'Novo Lançamento'}
              </h3>
              <button
                type="button"
                onClick={() => setTxModalOpen(false)}
                className="rounded-lg p-1 text-fg-secondary hover:text-fg"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-app p-1">
              {(['expense', 'income', 'transfer'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTxKind(k)}
                  className={`rounded-lg py-1.5 text-xs font-medium ${
                    txKind === k ? 'shadow-sm' : 'text-fg-secondary'
                  }`}
                  style={
                    txKind === k
                      ? {
                          backgroundColor: 'var(--accent-primary)',
                          color: 'var(--on-accent-primary)',
                        }
                      : undefined
                  }
                >
                  {k === 'expense' ? 'Despesa' : k === 'income' ? 'Receita' : 'Transferência'}
                </button>
              ))}
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="mb-1 block text-fg-secondary">Título</label>
                <input
                  type="text"
                  required
                  value={txTitle}
                  onChange={(e) => setTxTitle(e.target.value)}
                  placeholder="Ex.: Supermercado, Salário..."
                  className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">
                    {txIsInstallment ? 'Valor Total (R$)' : 'Valor (R$)'}
                  </label>
                  <input
                    type="text"
                    required
                    value={txAmountInput}
                    onChange={(e) => setTxAmountInput(e.target.value)}
                    placeholder="0,00"
                    className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-fg-secondary">Conta</label>
                  <select
                    required
                    value={txAccountId}
                    onChange={(e) => setTxAccountId(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  >
                    <option value="">Selecione...</option>
                    {activeAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {txKind === 'transfer' ? (
                <div>
                  <label className="mb-1 block text-fg-secondary">Conta de Destino</label>
                  <select
                    required
                    value={txDestAccountId}
                    onChange={(e) => setTxDestAccountId(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  >
                    <option value="">Selecione...</option>
                    {activeAccounts
                      .filter((a) => a.id !== txAccountId)
                      .map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name}
                        </option>
                      ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-fg-secondary">Categoria</label>
                  <select
                    value={txCategoryId}
                    onChange={(e) => setTxCategoryId(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  >
                    <option value="">Sem categoria</option>
                    {(data?.categories ?? [])
                      .filter((c) => c.kind === txKind)
                      .map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">Vencimento</label>
                  <input
                    type="date"
                    required
                    value={txDueDate}
                    onChange={(e) => setTxDueDate(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-fg-secondary">Competência</label>
                  <input
                    type="date"
                    required
                    value={txCompetenceDate}
                    onChange={(e) => setTxCompetenceDate(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  />
                </div>
              </div>

              {!editingTx && txKind !== 'transfer' && (
                <div className="rounded-xl border border-border-subtle bg-app p-2.5">
                  <label className="flex items-center gap-2 font-medium text-fg">
                    <input
                      type="checkbox"
                      checked={txIsInstallment}
                      onChange={(e) => setTxIsInstallment(e.target.checked)}
                    />
                    Parcelar lançamento
                  </label>
                  {txIsInstallment && (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <span className="text-fg-secondary">Parcelas:</span>
                        <input
                          type="number"
                          min={2}
                          max={120}
                          value={txInstallmentTotal}
                          onChange={(e) =>
                            setTxInstallmentTotal(
                              Math.max(2, Math.min(120, Number.parseInt(e.target.value, 10) || 2))
                            )
                          }
                          className="w-20 rounded-lg border border-border-subtle bg-surface px-2 py-1 text-fg"
                        />
                      </div>
                      {installmentPreview && (
                        <p className="text-[11px] text-fg-secondary">
                          1ª parcela: <strong className="text-fg">{formatCentsBRL(installmentPreview.firstCents)}</strong>
                          {installmentPreview.hasRemainder ? ' (inclui resto)' : ''} • Demais ({installmentPreview.totalCount - 1}x):{' '}
                          <strong className="text-fg">{formatCentsBRL(installmentPreview.otherCents)}</strong>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              <label className="flex items-center gap-2 text-fg">
                <input
                  type="checkbox"
                  checked={txSettled}
                  onChange={(e) => setTxSettled(e.target.checked)}
                />
                {txIsInstallment ? 'Marcar 1ª parcela como liquidada' : 'Já liquidado (pago/recebido)'}
              </label>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">Dimensão (opcional)</label>
                  <select
                    value={txDimensao}
                    onChange={(e) => setTxDimensao(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  >
                    <option value="">Sem dimensão</option>
                    {availableDimensions.map((dim) => (
                      <option key={dim.label} value={dim.label}>
                        {dim.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-fg-secondary">Observações</label>
                  <input
                    type="text"
                    value={txNotes}
                    onChange={(e) => setTxNotes(e.target.value)}
                    placeholder="Opcional"
                    className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              {editingTx?.installment_group_id ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void handleDeleteInstallmentGroup(editingTx.installment_group_id!)
                  }
                  className="rounded-xl border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-500 hover:bg-red-500/10"
                >
                  Excluir parcelas pendentes
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTxModalOpen(false)}
                  className="rounded-xl border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--on-accent-primary)',
                  }}
                >
                  {busy ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: CONTA / CARTÃO */}
      {accModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveAccount}
            className="w-full max-w-md space-y-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-fg">
                {editingAcc ? 'Editar Conta' : 'Nova Conta / Cartão'}
              </h3>
              <button
                type="button"
                onClick={() => setAccModalOpen(false)}
                className="rounded-lg p-1 text-fg-secondary hover:text-fg"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="mb-1 block text-fg-secondary">Nome</label>
                <input
                  type="text"
                  required
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  placeholder="Ex.: Nubank, Carteira..."
                  className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">Tipo</label>
                  <select
                    value={accType}
                    onChange={(e) => setAccType(e.target.value as FinanceAccountType)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  >
                    {Object.entries(ACCOUNT_TYPE_LABELS).map(([val, label]) => (
                      <option key={val} value={val}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-fg-secondary">Saldo Inicial (R$)</label>
                  <input
                    type="text"
                    value={accInitialBalance}
                    onChange={(e) => setAccInitialBalance(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                  />
                </div>
              </div>

              {accType === 'credit_card' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-fg-secondary">Limite (R$)</label>
                    <input
                      type="text"
                      value={accCreditLimit}
                      onChange={(e) => setAccCreditLimit(e.target.value)}
                      placeholder="0,00"
                      className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-fg-secondary">Fechamento</label>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={accClosingDay}
                      onChange={(e) => setAccClosingDay(e.target.value)}
                      placeholder="Dia"
                      className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-fg-secondary">Vencimento</label>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={accDueDay}
                      onChange={(e) => setAccDueDay(e.target.value)}
                      placeholder="Dia"
                      className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">Dimensão (opcional)</label>
                  <select
                    value={accDimensao}
                    onChange={(e) => setAccDimensao(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  >
                    <option value="">Sem dimensão</option>
                    {availableDimensions.map((dim) => (
                      <option key={dim.label} value={dim.label}>
                        {dim.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-fg-secondary">Cor</label>
                  <input
                    type="color"
                    value={accColor}
                    onChange={(e) => setAccColor(e.target.value)}
                    className="h-9 w-16 cursor-pointer rounded-lg border border-border-subtle bg-app p-1"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAccModalOpen(false)}
                className="rounded-xl border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--on-accent-primary)',
                }}
              >
                {busy ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: RECORRÊNCIA */}
      {recModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveRecurring}
            className="w-full max-w-md space-y-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-fg">
                {editingRec ? 'Editar Recorrência' : 'Nova Recorrência'}
              </h3>
              <button
                type="button"
                onClick={() => setRecModalOpen(false)}
                className="rounded-lg p-1 text-fg-secondary hover:text-fg"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="mb-1 block text-fg-secondary">Título</label>
                <input
                  type="text"
                  required
                  value={recTitle}
                  onChange={(e) => setRecTitle(e.target.value)}
                  className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">Tipo</label>
                  <select
                    value={recKind}
                    onChange={(e) => setRecKind(e.target.value as FinanceRecurringKind)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  >
                    <option value="expense">Despesa</option>
                    <option value="income">Receita</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-fg-secondary">Valor (R$)</label>
                  <input
                    type="text"
                    required
                    value={recAmount}
                    onChange={(e) => setRecAmount(e.target.value)}
                    placeholder="0,00"
                    className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">Conta</label>
                  <select
                    required
                    value={recAccountId}
                    onChange={(e) => setRecAccountId(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  >
                    <option value="">Selecione...</option>
                    {activeAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-fg-secondary">Categoria</label>
                  <select
                    value={recCategoryId}
                    onChange={(e) => setRecCategoryId(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  >
                    <option value="">Sem categoria</option>
                    {(data?.categories ?? [])
                      .filter((c) => c.kind === recKind)
                      .map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">Frequência</label>
                  <select
                    value={recFrequency}
                    onChange={(e) =>
                      setRecFrequency(e.target.value as FinanceRecurringFrequency)
                    }
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  >
                    {Object.entries(FREQUENCY_LABELS).map(([val, label]) => (
                      <option key={val} value={val}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                {(recFrequency === 'monthly' || recFrequency === 'yearly') && (
                  <div>
                    <label className="mb-1 block text-fg-secondary">Dia do mês</label>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={recDayOfMonth}
                      onChange={(e) => setRecDayOfMonth(e.target.value)}
                      className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">Início</label>
                  <input
                    type="date"
                    required
                    value={recStartDate}
                    onChange={(e) => setRecStartDate(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-fg-secondary">Fim (opcional)</label>
                  <input
                    type="date"
                    value={recEndDate}
                    onChange={(e) => setRecEndDate(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-fg-secondary">Dimensão (opcional)</label>
                <select
                  value={recDimensao}
                  onChange={(e) => setRecDimensao(e.target.value)}
                  className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                >
                  <option value="">Sem dimensão</option>
                  {availableDimensions.map((dim) => (
                    <option key={dim.label} value={dim.label}>
                      {dim.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRecModalOpen(false)}
                className="rounded-xl border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--on-accent-primary)',
                }}
              >
                {busy ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: ORÇAMENTO */}
      {budgetModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveBudget}
            className="w-full max-w-sm space-y-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-fg">Orçamento Mensal</h3>
              <button
                type="button"
                onClick={() => setBudgetModalOpen(false)}
                className="rounded-lg p-1 text-fg-secondary hover:text-fg"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="mb-1 block text-fg-secondary">Categoria de Despesa</label>
                <select
                  required
                  value={budgetCategoryId}
                  onChange={(e) => setBudgetCategoryId(e.target.value)}
                  className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                >
                  {(data?.categories ?? [])
                    .filter((c) => c.kind === 'expense')
                    .map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-fg-secondary">Limite (R$)</label>
                <input
                  type="text"
                  required
                  value={budgetLimit}
                  onChange={(e) => setBudgetLimit(e.target.value)}
                  placeholder="0,00"
                  className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                />
              </div>
              <div>
                <label className="mb-1 block text-fg-secondary">Alerta em (%)</label>
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={budgetAlertPct}
                  onChange={(e) =>
                    setBudgetAlertPct(
                      Math.max(10, Math.min(100, Number.parseInt(e.target.value, 10) || 80))
                    )
                  }
                  className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBudgetModalOpen(false)}
                className="rounded-xl border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--on-accent-primary)',
                }}
              >
                Salvar
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: META */}
      {goalModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveGoal}
            className="w-full max-w-sm space-y-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-fg">
                {editingGoal ? 'Editar Meta' : 'Nova Meta Financeira'}
              </h3>
              <button
                type="button"
                onClick={() => setGoalModalOpen(false)}
                className="rounded-lg p-1 text-fg-secondary hover:text-fg"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div>
                <label className="mb-1 block text-fg-secondary">Título</label>
                <input
                  type="text"
                  required
                  value={goalTitle}
                  onChange={(e) => setGoalTitle(e.target.value)}
                  placeholder="Ex.: Reserva de Emergência"
                  className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">Valor Alvo (R$)</label>
                  <input
                    type="text"
                    required
                    value={goalTarget}
                    onChange={(e) => setGoalTarget(e.target.value)}
                    placeholder="0,00"
                    className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-fg-secondary">Valor Atual (R$)</label>
                  <input
                    type="text"
                    value={goalCurrent}
                    onChange={(e) => setGoalCurrent(e.target.value)}
                    placeholder="0,00"
                    className="w-full rounded-xl border border-border-subtle bg-app px-3 py-2 text-fg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-fg-secondary">Data Alvo</label>
                  <input
                    type="date"
                    value={goalTargetDate}
                    onChange={(e) => setGoalTargetDate(e.target.value)}
                    className="w-full rounded-xl border border-border-subtle bg-app px-2.5 py-2 text-fg"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-fg-secondary">Cor</label>
                  <input
                    type="color"
                    value={goalColor}
                    onChange={(e) => setGoalColor(e.target.value)}
                    className="h-9 w-16 cursor-pointer rounded-lg border border-border-subtle bg-app p-1"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setGoalModalOpen(false)}
                className="rounded-xl border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--on-accent-primary)',
                }}
              >
                Salvar
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
