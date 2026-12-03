-- Este programa é um software livre (Licença AGPLv3)
-- Migration 26: Visibilidade de Projetos por Subequipe (org | subteam | admin_only)

-- 1. Coluna visibility, constraint e índice em public.studio_projects
ALTER TABLE public.studio_projects
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'org'
  CHECK (visibility IN ('org', 'subteam', 'admin_only'));

ALTER TABLE public.studio_projects
  DROP CONSTRAINT IF EXISTS chk_subteam_visibility_needs_subteam_id;

ALTER TABLE public.studio_projects
  ADD CONSTRAINT chk_subteam_visibility_needs_subteam_id
  CHECK (visibility != 'subteam' OR subteam_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_sp_visibility_org
  ON public.studio_projects (organization_id, visibility, subteam_id);

-- 2. Função helper: verifica se o usuário autenticado pode visualizar o projeto
-- SECURITY DEFINER para evitar recursão infinita de RLS (42P17) ao ler studio_projects
CREATE OR REPLACE FUNCTION public.can_view_project(p_project_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_org_id UUID;
  v_subteam_id UUID;
  v_visibility TEXT;
  v_created_by UUID;
BEGIN
  IF v_uid IS NULL OR p_project_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF public.is_platform_global_admin() THEN
    RETURN TRUE;
  END IF;

  SELECT organization_id, subteam_id, visibility, created_by
  INTO v_org_id, v_subteam_id, v_visibility, v_created_by
  FROM public.studio_projects
  WHERE id = p_project_id;

  IF v_org_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF NOT public.is_org_member(v_org_id) THEN
    RETURN FALSE;
  END IF;

  IF v_visibility = 'org' THEN
    RETURN TRUE;
  END IF;

  IF public.is_org_admin_of_project(p_project_id) THEN
    RETURN TRUE;
  END IF;

  IF v_visibility = 'admin_only' THEN
    RETURN FALSE;
  END IF;

  IF v_visibility = 'subteam' THEN
    IF v_created_by = v_uid THEN
      RETURN TRUE;
    END IF;

    IF v_subteam_id IS NULL THEN
      RETURN FALSE;
    END IF;

    RETURN EXISTS (
      SELECT 1
      FROM public.organization_members om
      WHERE om.organization_id = v_org_id
        AND om.user_id = v_uid
        AND om.is_placeholder = false
        AND (
          om.subteam_id = v_subteam_id
          OR EXISTS (
            SELECT 1
            FROM public.organization_subteams s
            WHERE s.id = v_subteam_id
              AND s.organization_id = v_org_id
              AND s.lead_member_id = om.id
          )
        )
    );
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.can_view_project(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_project(UUID) TO authenticated;

-- 3. Substituir policy antiga FOR ALL em public.studio_projects
DROP POLICY IF EXISTS "Org members access studio projects" ON public.studio_projects;

DROP POLICY IF EXISTS "projects_select_visibility" ON public.studio_projects;
CREATE POLICY "projects_select_visibility"
  ON public.studio_projects
  FOR SELECT
  TO authenticated
  USING (public.can_view_project(id));

DROP POLICY IF EXISTS "projects_insert_org_member" ON public.studio_projects;
CREATE POLICY "projects_insert_org_member"
  ON public.studio_projects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_platform_global_admin()
    OR public.is_org_member(organization_id)
  );

DROP POLICY IF EXISTS "projects_update_visibility" ON public.studio_projects;
CREATE POLICY "projects_update_visibility"
  ON public.studio_projects
  FOR UPDATE
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR public.can_view_project(id)
  )
  WITH CHECK (
    public.is_platform_global_admin()
    OR public.is_org_member(organization_id)
  );

DROP POLICY IF EXISTS "projects_delete_admin" ON public.studio_projects;
CREATE POLICY "projects_delete_admin"
  ON public.studio_projects
  FOR DELETE
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR public.is_org_admin_of_project(id)
  );

-- 4. Propagar visibilidade para public.studio_project_documents (remove FOR ALL antiga)
DROP POLICY IF EXISTS "Org members access studio project documents" ON public.studio_project_documents;

DROP POLICY IF EXISTS "documents_visibility_via_project" ON public.studio_project_documents;
CREATE POLICY "documents_visibility_via_project"
  ON public.studio_project_documents
  FOR SELECT
  TO authenticated
  USING (public.can_view_project(project_id));

DROP POLICY IF EXISTS "documents_insert_via_project" ON public.studio_project_documents;
CREATE POLICY "documents_insert_via_project"
  ON public.studio_project_documents
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_platform_global_admin()
    OR public.can_view_project(project_id)
  );

DROP POLICY IF EXISTS "documents_update_via_project" ON public.studio_project_documents;
CREATE POLICY "documents_update_via_project"
  ON public.studio_project_documents
  FOR UPDATE
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR public.can_view_project(project_id)
  )
  WITH CHECK (
    public.is_platform_global_admin()
    OR public.can_view_project(project_id)
  );

DROP POLICY IF EXISTS "documents_delete_admin" ON public.studio_project_documents;
CREATE POLICY "documents_delete_admin"
  ON public.studio_project_documents
  FOR DELETE
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR public.is_org_admin_of_project(project_id)
  );

-- 5. Propagar visibilidade SELECT para public.studio_document_branches (preserva INSERT/UPDATE/DELETE da Migration 25)
DROP POLICY IF EXISTS "Org members select studio branches" ON public.studio_document_branches;
DROP POLICY IF EXISTS "branches_visibility_via_project" ON public.studio_document_branches;
CREATE POLICY "branches_visibility_via_project"
  ON public.studio_document_branches
  FOR SELECT
  TO authenticated
  USING (public.can_view_project(project_id));

-- 6. Propagar visibilidade SELECT para public.studio_document_commits (preserva INSERT da Migration 25; sem coluna project_id)
DROP POLICY IF EXISTS "Org members select studio commits" ON public.studio_document_commits;
DROP POLICY IF EXISTS "commits_visibility_via_project" ON public.studio_document_commits;
CREATE POLICY "commits_visibility_via_project"
  ON public.studio_document_commits
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.studio_document_branches b
      WHERE b.id = studio_document_commits.branch_id
        AND public.can_view_project(b.project_id)
    )
  );

-- 7. Propagar visibilidade para public.studio_project_comments (coluna real: author_id)
DROP POLICY IF EXISTS "Org members access studio comments" ON public.studio_project_comments;

DROP POLICY IF EXISTS "comments_visibility_via_project" ON public.studio_project_comments;
CREATE POLICY "comments_visibility_via_project"
  ON public.studio_project_comments
  FOR SELECT
  TO authenticated
  USING (public.can_view_project(project_id));

DROP POLICY IF EXISTS "comments_insert_via_project" ON public.studio_project_comments;
CREATE POLICY "comments_insert_via_project"
  ON public.studio_project_comments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_platform_global_admin()
    OR public.can_view_project(project_id)
  );

DROP POLICY IF EXISTS "comments_update_via_project" ON public.studio_project_comments;
CREATE POLICY "comments_update_via_project"
  ON public.studio_project_comments
  FOR UPDATE
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR public.is_org_admin_of_project(project_id)
    OR (author_id = auth.uid() AND public.can_view_project(project_id))
  )
  WITH CHECK (
    public.is_platform_global_admin()
    OR public.is_org_admin_of_project(project_id)
    OR (author_id = auth.uid() AND public.can_view_project(project_id))
  );

DROP POLICY IF EXISTS "comments_delete_via_project" ON public.studio_project_comments;
CREATE POLICY "comments_delete_via_project"
  ON public.studio_project_comments
  FOR DELETE
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR public.is_org_admin_of_project(project_id)
    OR author_id = auth.uid()
  );
