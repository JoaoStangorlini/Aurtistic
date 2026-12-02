-- Este programa é um software livre (Licença AGPLv3)
-- Teste de integridade da migration 20_org_hierarchy_and_studio_projects.sql (M7.2)
-- Executado dentro de transação com ROLLBACK ao final para não alterar dados reais.

BEGIN;

DO $$
DECLARE
  v_owner_col boolean;
  v_roles_tbl boolean;
  v_projects_tbl boolean;
  v_audit_tbl boolean;
  v_trg_sync boolean;
  v_trg_cascade boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'organizations' AND column_name = 'owner_user_id'
  ) INTO v_owner_col;
  IF NOT v_owner_col THEN
    RAISE EXCEPTION 'FALHA: organizations.owner_user_id ausente';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'organization_roles'
  ) INTO v_roles_tbl;
  IF NOT v_roles_tbl THEN
    RAISE EXCEPTION 'FALHA: tabela organization_roles ausente';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'studio_projects'
  ) INTO v_projects_tbl;
  IF NOT v_projects_tbl THEN
    RAISE EXCEPTION 'FALHA: tabela studio_projects ausente';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'studio_publish_audit_log'
  ) INTO v_audit_tbl;
  IF NOT v_audit_tbl THEN
    RAISE EXCEPTION 'FALHA: tabela studio_publish_audit_log ausente';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_01_sync_member_org_role_from_hierarchy'
  ) INTO v_trg_sync;
  IF NOT v_trg_sync THEN
    RAISE EXCEPTION 'FALHA: trigger trg_01_sync_member_org_role_from_hierarchy ausente';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgname = 'trg_cascade_role_level_to_members'
  ) INTO v_trg_cascade;
  IF NOT v_trg_cascade THEN
    RAISE EXCEPTION 'FALHA: trigger trg_cascade_role_level_to_members ausente';
  END IF;

  RAISE NOTICE 'SQL/RLS schema & trigger checks OK';
END $$;

ROLLBACK;
