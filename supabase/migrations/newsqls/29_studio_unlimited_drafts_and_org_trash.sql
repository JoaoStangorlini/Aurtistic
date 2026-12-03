-- Este programa é um software livre (Licença AGPLv3)
-- Migration: 29_studio_unlimited_drafts_and_org_trash.sql
-- Rascunhos infinitos (remoção do limite de 3 slots) + Lixeira da Organização com soft-delete e RBAC estrito para hard-delete

BEGIN;

-- 1. Remover qualquer CHECK constraint em slot_index (ex: BETWEEN 1 AND 3)
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.studio_draft_versions'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%slot_index%'
  LOOP
    EXECUTE format('ALTER TABLE public.studio_draft_versions DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END $$;

-- Tornar slot_index opcional (sem reciclagem destrutiva de slots) e remover unicidade por slot_index
ALTER TABLE public.studio_draft_versions
  ALTER COLUMN slot_index DROP NOT NULL;

ALTER TABLE public.studio_draft_versions
  DROP CONSTRAINT IF EXISTS uq_studio_draft_user_scope_slot;

-- 2. Garantir draft_id preenchido e único por (user_id, scope_key, draft_id)
UPDATE public.studio_draft_versions
SET draft_id = COALESCE(NULLIF(trim(draft_id), ''), 'draft-' || id::text)
WHERE draft_id IS NULL OR trim(draft_id) = '';

ALTER TABLE public.studio_draft_versions
  ALTER COLUMN draft_id SET NOT NULL;

ALTER TABLE public.studio_draft_versions
  DROP CONSTRAINT IF EXISTS uq_studio_draft_user_scope_draft_id;

ALTER TABLE public.studio_draft_versions
  ADD CONSTRAINT uq_studio_draft_user_scope_draft_id
  UNIQUE (user_id, scope_key, draft_id);

-- 3. Colunas de Lixeira da Organização (soft-delete)
ALTER TABLE public.studio_draft_versions
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_studio_draft_org_trash
  ON public.studio_draft_versions (org_id, deleted_at, updated_at DESC)
  WHERE org_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_studio_draft_active_scope
  ON public.studio_draft_versions (user_id, scope_key, editor_type, updated_at DESC)
  WHERE deleted_at IS NULL;

-- 4. Políticas RLS granulares: membros autorizados fazem soft-delete/restore (UPDATE); apenas Admins da Org fazem hard-delete (DELETE) em rascunhos da organização
DROP POLICY IF EXISTS "Author manages own studio drafts" ON public.studio_draft_versions;
DROP POLICY IF EXISTS "Supervisors can view org member drafts" ON public.studio_draft_versions;
DROP POLICY IF EXISTS "Studio drafts select policy" ON public.studio_draft_versions;
DROP POLICY IF EXISTS "Studio drafts insert policy" ON public.studio_draft_versions;
DROP POLICY IF EXISTS "Studio drafts update policy" ON public.studio_draft_versions;
DROP POLICY IF EXISTS "Studio drafts delete policy" ON public.studio_draft_versions;

CREATE POLICY "Studio drafts select policy"
  ON public.studio_draft_versions
  FOR SELECT
  TO authenticated
  USING (
    (SELECT auth.uid()) = user_id
    OR (
      org_id IS NOT NULL
      AND (
        public.can_view_org_member_drafts(org_id)
        OR (deleted_at IS NOT NULL AND public.is_org_member(org_id))
      )
    )
  );

CREATE POLICY "Studio drafts insert policy"
  ON public.studio_draft_versions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND (org_id IS NULL OR public.is_org_member(org_id))
  );

CREATE POLICY "Studio drafts update policy"
  ON public.studio_draft_versions
  FOR UPDATE
  TO authenticated
  USING (
    (org_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      org_id IS NOT NULL
      AND (
        (SELECT auth.uid()) = user_id
        OR public.is_org_admin(org_id)
        OR (deleted_at IS NOT NULL AND public.is_org_member(org_id))
      )
    )
  )
  WITH CHECK (
    (org_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (
      org_id IS NOT NULL
      AND (
        (SELECT auth.uid()) = user_id
        OR public.is_org_admin(org_id)
        OR public.is_org_member(org_id)
      )
    )
  );

CREATE POLICY "Studio drafts delete policy"
  ON public.studio_draft_versions
  FOR DELETE
  TO authenticated
  USING (
    (org_id IS NULL AND (SELECT auth.uid()) = user_id)
    OR (org_id IS NOT NULL AND public.is_org_admin(org_id))
  );

COMMIT;
