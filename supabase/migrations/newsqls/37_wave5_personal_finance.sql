-- Este programa é um software livre (Licença AGPLv3)
-- Wave 5A: Controle Financeiro Pessoal (100% privado por usuário, sem organization_id)

-- ============================================================================
-- 1. TABELAS PRINCIPAIS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.finance_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0 AND length(trim(name)) <= 120),
  type TEXT NOT NULL CHECK (type IN ('checking', 'savings', 'credit_card', 'cash', 'investment', 'other')),
  initial_balance_cents BIGINT NOT NULL DEFAULT 0,
  credit_limit_cents BIGINT CHECK (credit_limit_cents IS NULL OR credit_limit_cents >= 0),
  closing_day INTEGER CHECK (closing_day IS NULL OR (closing_day >= 1 AND closing_day <= 31)),
  due_day INTEGER CHECK (due_day IS NULL OR (due_day >= 1 AND due_day <= 31)),
  color TEXT NOT NULL DEFAULT '#3B82F6',
  icon TEXT NOT NULL DEFAULT 'account_balance',
  is_archived BOOLEAN NOT NULL DEFAULT false,
  dimensao TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_finance_accounts_user
  ON public.finance_accounts (user_id, is_archived, created_at);

CREATE INDEX IF NOT EXISTS idx_finance_accounts_user_dimensao
  ON public.finance_accounts (user_id, dimensao)
  WHERE dimensao IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.finance_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0 AND length(trim(name)) <= 80),
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
  color TEXT NOT NULL DEFAULT '#64748B',
  icon TEXT NOT NULL DEFAULT 'category',
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_finance_categories_user_kind
  ON public.finance_categories (user_id, kind, name);

CREATE TABLE IF NOT EXISTS public.finance_recurring_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.finance_accounts(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.finance_categories(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0 AND length(trim(title)) <= 200),
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'biweekly', 'monthly', 'yearly')),
  day_of_month INTEGER CHECK (day_of_month IS NULL OR (day_of_month >= 1 AND day_of_month <= 31)),
  start_date DATE NOT NULL,
  end_date DATE CHECK (end_date IS NULL OR end_date >= start_date),
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_generated_date DATE,
  notes TEXT,
  dimensao TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_finance_recurring_user_active
  ON public.finance_recurring_rules (user_id, is_active, start_date);

CREATE INDEX IF NOT EXISTS idx_finance_recurring_user_dimensao
  ON public.finance_recurring_rules (user_id, dimensao)
  WHERE dimensao IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.finance_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.finance_accounts(id) ON DELETE CASCADE,
  destination_account_id UUID REFERENCES public.finance_accounts(id) ON DELETE SET NULL,
  category_id UUID REFERENCES public.finance_categories(id) ON DELETE SET NULL,
  recurring_rule_id UUID REFERENCES public.finance_recurring_rules(id) ON DELETE SET NULL,
  occurrence_date DATE,
  installment_group_id UUID,
  installment_number INTEGER CHECK (installment_number IS NULL OR installment_number >= 1),
  installment_total INTEGER CHECK (installment_total IS NULL OR installment_total >= 1),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0 AND length(trim(title)) <= 200),
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'transfer')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  competence_date DATE NOT NULL,
  due_date DATE NOT NULL,
  settled_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'settled', 'cancelled')),
  notes TEXT,
  dimensao TEXT,
  linked_task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT chk_finance_tx_transfer_dest CHECK (
    kind <> 'transfer' OR (destination_account_id IS NOT NULL AND destination_account_id <> account_id)
  ),
  CONSTRAINT chk_finance_tx_recurring_occurrence CHECK (
    recurring_rule_id IS NULL OR occurrence_date IS NOT NULL
  ),
  CONSTRAINT chk_finance_tx_installment_pair CHECK (
    (installment_group_id IS NULL AND installment_number IS NULL AND installment_total IS NULL)
    OR (
      installment_group_id IS NOT NULL
      AND installment_number IS NOT NULL
      AND installment_total IS NOT NULL
      AND installment_number <= installment_total
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_tx_recurring_occurrence_unique
  ON public.finance_transactions (recurring_rule_id, occurrence_date)
  WHERE recurring_rule_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_finance_tx_user_due_date
  ON public.finance_transactions (user_id, due_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_finance_tx_user_competence
  ON public.finance_transactions (user_id, competence_date DESC);

CREATE INDEX IF NOT EXISTS idx_finance_tx_user_account_status
  ON public.finance_transactions (user_id, account_id, status);

CREATE INDEX IF NOT EXISTS idx_finance_tx_installment_group
  ON public.finance_transactions (installment_group_id)
  WHERE installment_group_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_finance_tx_user_dimensao
  ON public.finance_transactions (user_id, dimensao)
  WHERE dimensao IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.finance_budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.finance_categories(id) ON DELETE CASCADE,
  month_ref DATE NOT NULL,
  limit_cents BIGINT NOT NULL CHECK (limit_cents > 0),
  alert_threshold_pct INTEGER NOT NULL DEFAULT 80 CHECK (alert_threshold_pct >= 1 AND alert_threshold_pct <= 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT chk_finance_budgets_month_first_day CHECK (EXTRACT(DAY FROM month_ref) = 1),
  CONSTRAINT uq_finance_budgets_user_cat_month UNIQUE (user_id, category_id, month_ref)
);

CREATE INDEX IF NOT EXISTS idx_finance_budgets_user_month
  ON public.finance_budgets (user_id, month_ref);

CREATE TABLE IF NOT EXISTS public.finance_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0 AND length(trim(title)) <= 160),
  target_cents BIGINT NOT NULL CHECK (target_cents > 0),
  current_cents BIGINT NOT NULL DEFAULT 0 CHECK (current_cents >= 0),
  target_date DATE,
  color TEXT NOT NULL DEFAULT '#10B981',
  icon TEXT NOT NULL DEFAULT 'flag',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'paused')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_finance_goals_user_status
  ON public.finance_goals (user_id, status, created_at);

-- ============================================================================
-- 2. TRIGGERS DE UPDATED_AT E INTEGRIDADE DE POSSE (FK OWNERSHIP)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_finance_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_finance_accounts_updated_at ON public.finance_accounts;
CREATE TRIGGER trg_finance_accounts_updated_at
  BEFORE UPDATE ON public.finance_accounts
  FOR EACH ROW EXECUTE FUNCTION public.set_finance_updated_at();

DROP TRIGGER IF EXISTS trg_finance_categories_updated_at ON public.finance_categories;
CREATE TRIGGER trg_finance_categories_updated_at
  BEFORE UPDATE ON public.finance_categories
  FOR EACH ROW EXECUTE FUNCTION public.set_finance_updated_at();

DROP TRIGGER IF EXISTS trg_finance_recurring_rules_updated_at ON public.finance_recurring_rules;
CREATE TRIGGER trg_finance_recurring_rules_updated_at
  BEFORE UPDATE ON public.finance_recurring_rules
  FOR EACH ROW EXECUTE FUNCTION public.set_finance_updated_at();

DROP TRIGGER IF EXISTS trg_finance_transactions_updated_at ON public.finance_transactions;
CREATE TRIGGER trg_finance_transactions_updated_at
  BEFORE UPDATE ON public.finance_transactions
  FOR EACH ROW EXECUTE FUNCTION public.set_finance_updated_at();

DROP TRIGGER IF EXISTS trg_finance_budgets_updated_at ON public.finance_budgets;
CREATE TRIGGER trg_finance_budgets_updated_at
  BEFORE UPDATE ON public.finance_budgets
  FOR EACH ROW EXECUTE FUNCTION public.set_finance_updated_at();

DROP TRIGGER IF EXISTS trg_finance_goals_updated_at ON public.finance_goals;
CREATE TRIGGER trg_finance_goals_updated_at
  BEFORE UPDATE ON public.finance_goals
  FOR EACH ROW EXECUTE FUNCTION public.set_finance_updated_at();

-- Integridade de posse em FKs de finance_transactions
CREATE OR REPLACE FUNCTION public.guard_finance_transaction_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.finance_accounts a
    WHERE a.id = NEW.account_id AND a.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Conta de origem não pertence ao usuário.' USING ERRCODE = '42501';
  END IF;

  IF NEW.destination_account_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.finance_accounts a
    WHERE a.id = NEW.destination_account_id AND a.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Conta de destino não pertence ao usuário.' USING ERRCODE = '42501';
  END IF;

  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.finance_categories c
    WHERE c.id = NEW.category_id AND c.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Categoria não pertence ao usuário.' USING ERRCODE = '42501';
  END IF;

  IF NEW.recurring_rule_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.finance_recurring_rules r
    WHERE r.id = NEW.recurring_rule_id AND r.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Regra de recorrência não pertence ao usuário.' USING ERRCODE = '42501';
  END IF;

  IF NEW.linked_task_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.tasks t
    WHERE t.id = NEW.linked_task_id
      AND (
        t.user_id = NEW.user_id
        OR (
          t.organization_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.organization_members om
            WHERE om.organization_id = t.organization_id
              AND om.user_id = NEW.user_id
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'Tarefa vinculada não pertence ao usuário ou a uma organização em que ele é membro.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_finance_tx_ownership ON public.finance_transactions;
CREATE TRIGGER trg_guard_finance_tx_ownership
  BEFORE INSERT OR UPDATE ON public.finance_transactions
  FOR EACH ROW EXECUTE FUNCTION public.guard_finance_transaction_ownership();

-- Integridade de posse em FKs de finance_recurring_rules
CREATE OR REPLACE FUNCTION public.guard_finance_recurring_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.finance_accounts a
    WHERE a.id = NEW.account_id AND a.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Conta da recorrência não pertence ao usuário.' USING ERRCODE = '42501';
  END IF;

  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.finance_categories c
    WHERE c.id = NEW.category_id AND c.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Categoria da recorrência não pertence ao usuário.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_finance_recurring_ownership ON public.finance_recurring_rules;
CREATE TRIGGER trg_guard_finance_recurring_ownership
  BEFORE INSERT OR UPDATE ON public.finance_recurring_rules
  FOR EACH ROW EXECUTE FUNCTION public.guard_finance_recurring_ownership();

-- Integridade de posse em FKs de finance_budgets
CREATE OR REPLACE FUNCTION public.guard_finance_budget_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.finance_categories c
    WHERE c.id = NEW.category_id AND c.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Categoria do orçamento não pertence ao usuário.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_finance_budget_ownership ON public.finance_budgets;
CREATE TRIGGER trg_guard_finance_budget_ownership
  BEFORE INSERT OR UPDATE ON public.finance_budgets
  FOR EACH ROW EXECUTE FUNCTION public.guard_finance_budget_ownership();

-- ============================================================================
-- 3. ROW LEVEL SECURITY (ESTRITAMENTE PRIVADA — SEM EXCEÇÃO GLOBAL ADMIN)
-- ============================================================================

ALTER TABLE public.finance_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_recurring_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_goals ENABLE ROW LEVEL SECURITY;

-- finance_accounts
DROP POLICY IF EXISTS finance_accounts_select_own ON public.finance_accounts;
CREATE POLICY finance_accounts_select_own ON public.finance_accounts
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_accounts_insert_own ON public.finance_accounts;
CREATE POLICY finance_accounts_insert_own ON public.finance_accounts
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_accounts_update_own ON public.finance_accounts;
CREATE POLICY finance_accounts_update_own ON public.finance_accounts
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_accounts_delete_own ON public.finance_accounts;
CREATE POLICY finance_accounts_delete_own ON public.finance_accounts
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- finance_categories
DROP POLICY IF EXISTS finance_categories_select_own ON public.finance_categories;
CREATE POLICY finance_categories_select_own ON public.finance_categories
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_categories_insert_own ON public.finance_categories;
CREATE POLICY finance_categories_insert_own ON public.finance_categories
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_categories_update_own ON public.finance_categories;
CREATE POLICY finance_categories_update_own ON public.finance_categories
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_categories_delete_own ON public.finance_categories;
CREATE POLICY finance_categories_delete_own ON public.finance_categories
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- finance_recurring_rules
DROP POLICY IF EXISTS finance_recurring_rules_select_own ON public.finance_recurring_rules;
CREATE POLICY finance_recurring_rules_select_own ON public.finance_recurring_rules
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_recurring_rules_insert_own ON public.finance_recurring_rules;
CREATE POLICY finance_recurring_rules_insert_own ON public.finance_recurring_rules
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_recurring_rules_update_own ON public.finance_recurring_rules;
CREATE POLICY finance_recurring_rules_update_own ON public.finance_recurring_rules
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_recurring_rules_delete_own ON public.finance_recurring_rules;
CREATE POLICY finance_recurring_rules_delete_own ON public.finance_recurring_rules
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- finance_transactions
DROP POLICY IF EXISTS finance_transactions_select_own ON public.finance_transactions;
CREATE POLICY finance_transactions_select_own ON public.finance_transactions
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_transactions_insert_own ON public.finance_transactions;
CREATE POLICY finance_transactions_insert_own ON public.finance_transactions
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_transactions_update_own ON public.finance_transactions;
CREATE POLICY finance_transactions_update_own ON public.finance_transactions
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_transactions_delete_own ON public.finance_transactions;
CREATE POLICY finance_transactions_delete_own ON public.finance_transactions
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- finance_budgets
DROP POLICY IF EXISTS finance_budgets_select_own ON public.finance_budgets;
CREATE POLICY finance_budgets_select_own ON public.finance_budgets
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_budgets_insert_own ON public.finance_budgets;
CREATE POLICY finance_budgets_insert_own ON public.finance_budgets
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_budgets_update_own ON public.finance_budgets;
CREATE POLICY finance_budgets_update_own ON public.finance_budgets
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_budgets_delete_own ON public.finance_budgets;
CREATE POLICY finance_budgets_delete_own ON public.finance_budgets
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- finance_goals
DROP POLICY IF EXISTS finance_goals_select_own ON public.finance_goals;
CREATE POLICY finance_goals_select_own ON public.finance_goals
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_goals_insert_own ON public.finance_goals;
CREATE POLICY finance_goals_insert_own ON public.finance_goals
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_goals_update_own ON public.finance_goals;
CREATE POLICY finance_goals_update_own ON public.finance_goals
  FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS finance_goals_delete_own ON public.finance_goals;
CREATE POLICY finance_goals_delete_own ON public.finance_goals
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));
