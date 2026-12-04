-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- MIGRATION 38: Wave 6 — Índices Compostos e Parciais de Performance
--               Auditoria sobre migrations 01, 06, 09, 16, 21, 30, 32, 36 e 37
--               (sem duplicação de índices existentes)
-- ============================================================================

BEGIN;

-- 1. Tarefas (public.tasks)
-- Cobre listagem pessoal ordenada por created_at DESC (src/app/page.tsx, /aurtistic)
CREATE INDEX IF NOT EXISTS idx_tasks_user_created
  ON public.tasks (user_id, created_at DESC);

-- Cobre listagem organizacional filtrada por status e ordenada por created_at DESC
CREATE INDEX IF NOT EXISTS idx_tasks_org_status_created
  ON public.tasks (organization_id, status, created_at DESC)
  WHERE organization_id IS NOT NULL;

-- Cobre listagem por dimensão (ex.: HUB / LabDiv em src/app/page.tsx)
CREATE INDEX IF NOT EXISTS idx_tasks_dimensao_created
  ON public.tasks (dimensao, created_at DESC)
  WHERE dimensao IS NOT NULL;

-- Cobre hierarquia organizacional (parent_id + ordem_manual)
CREATE INDEX IF NOT EXISTS idx_tasks_org_parent_order
  ON public.tasks (organization_id, parent_id, ordem_manual, created_at DESC)
  WHERE organization_id IS NOT NULL;

-- 2. Eventos da Agenda (public.events)
-- Cobre listagem pessoal ordenada por created_at DESC (src/app/page.tsx)
CREATE INDEX IF NOT EXISTS idx_events_user_created
  ON public.events (user_id, created_at DESC);

-- 3. Anexos de Tarefas no Cofre (public.user_files_index)
-- Complementa idx_user_files_primary_task (01_) para filtro OR com linked_task_ids <> '{}'
CREATE INDEX IF NOT EXISTS idx_user_files_user_linked_tasks_array
  ON public.user_files_index (user_id)
  WHERE linked_task_ids <> '{}'::uuid[];

-- 4. Tags Unificadas (public.workspace_tag_links)
-- Cobre getEntityTagsAction e listEntityTagsBatchAction por escopo org/pessoal + entidade
CREATE INDEX IF NOT EXISTS idx_workspace_tag_links_org_entity
  ON public.workspace_tag_links (organization_id, entity_type, entity_id)
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_workspace_tag_links_personal_entity
  ON public.workspace_tag_links (owner_user_id, entity_type, entity_id)
  WHERE organization_id IS NULL;

-- 5. Cadernos / Entradas (public.notebook_entries)
-- Cobre filtro .contains('dimension_ids', [dimensionId]) em listNotebookEntriesAction
CREATE INDEX IF NOT EXISTS idx_notebook_entries_dimension_ids_gin
  ON public.notebook_entries USING GIN (dimension_ids)
  WHERE deleted_at IS NULL;

-- 6. Financeiro Pessoal (public.finance_transactions)
-- Cobre consultas de pendências/vencidos por usuário sem varrer lançamentos liquidados
CREATE INDEX IF NOT EXISTS idx_finance_tx_user_pending_due
  ON public.finance_transactions (user_id, due_date)
  WHERE status = 'pending';

-- Cobre FK linked_task_id (ON DELETE SET NULL e lookup por tarefa)
CREATE INDEX IF NOT EXISTS idx_finance_tx_linked_task
  ON public.finance_transactions (linked_task_id)
  WHERE linked_task_id IS NOT NULL;

COMMIT;
