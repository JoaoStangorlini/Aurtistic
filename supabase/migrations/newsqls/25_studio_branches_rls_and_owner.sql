-- Este programa é um software livre (Licença AGPLv3)
-- Migration 25: Branch-per-User no Studio (owner_user_id, assigned_to_member_id, branch_description e RLS)

-- 1. Função helper: verifica se o usuário autenticado é admin/owner da org do projeto (ou platform global admin)
CREATE OR REPLACE FUNCTION public.is_org_admin_of_project(p_project_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_org_id UUID;
BEGIN
  IF v_uid IS NULL OR p_project_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF public.is_platform_global_admin() THEN
    RETURN TRUE;
  END IF;

  SELECT organization_id INTO v_org_id
  FROM public.studio_projects
  WHERE id = p_project_id;

  IF v_org_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organizations o
    WHERE o.id = v_org_id
      AND o.owner_user_id = v_uid
  ) THEN
    RETURN TRUE;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.organization_members om
    LEFT JOIN public.organization_roles r ON r.id = om.role_id
    WHERE om.organization_id = v_org_id
      AND om.user_id = v_uid
      AND om.is_placeholder = false
      AND (
        om.org_role = 'admin'
        OR COALESCE(r.can_manage_hierarchy, false) = true
        OR COALESCE(r.hierarchy_level, 0) >= 100
      )
  ) THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.is_org_admin_of_project(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_org_admin_of_project(UUID) TO authenticated;

-- 2. Novas colunas em public.studio_document_branches
ALTER TABLE public.studio_document_branches
  ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_to_member_id UUID REFERENCES public.organization_members(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS branch_description TEXT DEFAULT NULL;

-- 3. Índice parcial único: no máximo 1 branch pessoal aberta por usuário por documento
CREATE UNIQUE INDEX IF NOT EXISTS uq_sdb_owner_per_document
  ON public.studio_document_branches (document_id, owner_user_id)
  WHERE owner_user_id IS NOT NULL
    AND is_main = false
    AND status = 'open'
    AND deleted_at IS NULL;

-- 4. Remover policies permissivas antigas (FOR ALL) para evitar OR = TRUE
DROP POLICY IF EXISTS "Org members access studio branches" ON public.studio_document_branches;
DROP POLICY IF EXISTS "Org members access studio commits" ON public.studio_document_commits;

-- 5. Policies explícitas para public.studio_document_branches
DROP POLICY IF EXISTS "Org members select studio branches" ON public.studio_document_branches;
CREATE POLICY "Org members select studio branches"
  ON public.studio_document_branches
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_document_branches.project_id
        AND public.is_org_member(p.organization_id)
    )
  );

DROP POLICY IF EXISTS "Org members insert own or admin studio branches" ON public.studio_document_branches;
CREATE POLICY "Org members insert own or admin studio branches"
  ON public.studio_document_branches
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_document_branches.project_id
        AND public.is_org_member(p.organization_id)
    )
    AND (
      public.is_org_admin_of_project(studio_document_branches.project_id)
      OR (
        studio_document_branches.is_main = false
        AND studio_document_branches.owner_user_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "Org members update own or admin studio branches" ON public.studio_document_branches;
CREATE POLICY "Org members update own or admin studio branches"
  ON public.studio_document_branches
  FOR UPDATE
  TO authenticated
  USING (
    public.is_org_admin_of_project(studio_document_branches.project_id)
    OR (
      studio_document_branches.is_main = false
      AND studio_document_branches.owner_user_id = auth.uid()
    )
  )
  WITH CHECK (
    public.is_org_admin_of_project(studio_document_branches.project_id)
    OR (
      studio_document_branches.is_main = false
      AND studio_document_branches.owner_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Org admins delete studio branches" ON public.studio_document_branches;
CREATE POLICY "Org admins delete studio branches"
  ON public.studio_document_branches
  FOR DELETE
  TO authenticated
  USING (
    public.is_org_admin_of_project(studio_document_branches.project_id)
  );

-- 6. Policies explícitas para public.studio_document_commits
DROP POLICY IF EXISTS "Org members select studio commits" ON public.studio_document_commits;
CREATE POLICY "Org members select studio commits"
  ON public.studio_document_commits
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR EXISTS (
      SELECT 1
      FROM public.studio_document_branches b
      JOIN public.studio_projects p ON p.id = b.project_id
      WHERE b.id = studio_document_commits.branch_id
        AND public.is_org_member(p.organization_id)
    )
  );

DROP POLICY IF EXISTS "Org members insert commits on own branch or admin" ON public.studio_document_commits;
CREATE POLICY "Org members insert commits on own branch or admin"
  ON public.studio_document_commits
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.studio_document_branches b
      WHERE b.id = studio_document_commits.branch_id
        AND (
          public.is_org_admin_of_project(b.project_id)
          OR (
            b.is_main = false
            AND b.owner_user_id = auth.uid()
            AND b.status = 'open'
            AND b.deleted_at IS NULL
          )
        )
    )
  );
