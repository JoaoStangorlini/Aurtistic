-- Este programa é um software livre (Licença AGPLv3)
-- Wave 7: Índices compostos e parciais validados via EXPLAIN ANALYZE para eliminar Seq Scans em user_files_index e tasks

CREATE INDEX IF NOT EXISTS idx_ufi_user_created
  ON public.user_files_index (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ufi_org_created
  ON public.user_files_index (organization_id, created_at DESC)
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ufi_shortcuts_partial
  ON public.user_files_index (user_id, organization_id)
  WHERE mime_type = 'inode/directory+shortcut' OR relative_path ILIKE '%.shortcut.json';

CREATE INDEX IF NOT EXISTS idx_tasks_org_non_personal_created
  ON public.tasks (organization_id, created_at DESC)
  WHERE is_personal IS NOT TRUE AND organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_dimensao_non_personal_created
  ON public.tasks (dimensao, created_at DESC)
  WHERE is_personal IS NOT TRUE AND dimensao IS NOT NULL;
