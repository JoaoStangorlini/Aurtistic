-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- Migration 39: Fix RLS SELECT policy on studio_projects for INSERT ... RETURNING
-- ============================================================================
-- Causa: em `INSERT INTO studio_projects ... RETURNING *` (usado pelo Supabase
-- `.insert().select().single()`), `can_view_project(id)` executa um `SELECT`
-- dentro de função SECURITY DEFINER/STABLE que ainda não enxerga a linha
-- recém-inserida no mesmo comando, retornando FALSE e gerando erro 42501.
-- Solução: avaliar inline na policy SELECT o acesso do próprio criador
-- (pessoal ou membro da org), mantendo `can_view_project(id)` para os demais.
-- ============================================================================

BEGIN;

DROP POLICY IF EXISTS "projects_select_visibility" ON public.studio_projects;
CREATE POLICY "projects_select_visibility"
  ON public.studio_projects
  FOR SELECT
  TO authenticated
  USING (
    (organization_id IS NULL AND created_by = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND created_by = (SELECT auth.uid())
      AND visibility IN ('org', 'subteam')
      AND public.is_org_member(organization_id)
    )
    OR public.can_view_project(id)
  );

COMMIT;
