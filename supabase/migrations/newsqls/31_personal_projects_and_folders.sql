-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- Migration 31: Projetos Pessoais, Pastas (studio_project_folders) e
--               Auditoria em Cascata de RLS para Isolamento Pessoal vs Org
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Tabela studio_project_folders (escopo pessoal e organização)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.studio_project_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  parent_folder_id UUID REFERENCES public.studio_project_folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  dimensao TEXT,
  vault_relative_path TEXT,
  vault_sync_status TEXT NOT NULL DEFAULT 'synced' CHECK (vault_sync_status IN ('synced', 'pending', 'error')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT chk_studio_folder_name_nonempty CHECK (length(trim(name)) > 0)
);

CREATE INDEX IF NOT EXISTS idx_studio_project_folders_org_parent
  ON public.studio_project_folders (organization_id, parent_folder_id, name);

CREATE INDEX IF NOT EXISTS idx_studio_project_folders_owner_parent
  ON public.studio_project_folders (owner_user_id, parent_folder_id, name)
  WHERE organization_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_studio_project_folders_dimensao
  ON public.studio_project_folders (dimensao);

ALTER TABLE public.studio_project_folders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "studio_folders_select" ON public.studio_project_folders;
CREATE POLICY "studio_folders_select"
  ON public.studio_project_folders
  FOR SELECT
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND (public.is_platform_global_admin() OR public.is_org_member(organization_id))
    )
  );

DROP POLICY IF EXISTS "studio_folders_insert" ON public.studio_project_folders;
CREATE POLICY "studio_folders_insert"
  ON public.studio_project_folders
  FOR INSERT
  TO authenticated
  WITH CHECK (
    owner_user_id = (SELECT auth.uid())
    AND (
      organization_id IS NULL
      OR public.is_platform_global_admin()
      OR public.is_org_member(organization_id)
    )
  );

DROP POLICY IF EXISTS "studio_folders_update" ON public.studio_project_folders;
CREATE POLICY "studio_folders_update"
  ON public.studio_project_folders
  FOR UPDATE
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND (public.is_platform_global_admin() OR public.is_org_member(organization_id))
    )
  )
  WITH CHECK (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND (public.is_platform_global_admin() OR public.is_org_member(organization_id))
    )
  );

DROP POLICY IF EXISTS "studio_folders_delete" ON public.studio_project_folders;
CREATE POLICY "studio_folders_delete"
  ON public.studio_project_folders
  FOR DELETE
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_platform_global_admin()
        OR public.is_org_admin(organization_id)
        OR owner_user_id = (SELECT auth.uid())
      )
    )
  );

-- ============================================================================
-- 2. Evolução de public.studio_projects (organization_id nullable + Cofre)
-- ============================================================================
ALTER TABLE public.studio_projects
  ALTER COLUMN organization_id DROP NOT NULL;

ALTER TABLE public.studio_projects
  DROP CONSTRAINT IF EXISTS chk_studio_projects_owner_or_org;

ALTER TABLE public.studio_projects
  ADD CONSTRAINT chk_studio_projects_owner_or_org
  CHECK (organization_id IS NOT NULL OR created_by IS NOT NULL);

ALTER TABLE public.studio_projects
  ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES public.studio_project_folders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS vault_relative_path TEXT,
  ADD COLUMN IF NOT EXISTS vault_sync_status TEXT NOT NULL DEFAULT 'synced'
    CHECK (vault_sync_status IN ('synced', 'pending', 'error'));

CREATE INDEX IF NOT EXISTS idx_studio_projects_folder
  ON public.studio_projects (folder_id);

CREATE INDEX IF NOT EXISTS idx_studio_projects_personal_owner
  ON public.studio_projects (created_by, updated_at DESC)
  WHERE organization_id IS NULL;

-- ============================================================================
-- 3. Atualização de funções SECURITY DEFINER para suportar projetos pessoais
-- ============================================================================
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

  SELECT organization_id, subteam_id, visibility, created_by
  INTO v_org_id, v_subteam_id, v_visibility, v_created_by
  FROM public.studio_projects
  WHERE id = p_project_id;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  -- Projeto pessoal: estritamente isolado ao dono
  IF v_org_id IS NULL THEN
    RETURN v_created_by IS NOT NULL AND v_created_by = v_uid;
  END IF;

  -- Projeto de organização: platform global admin ou membro conforme visibilidade
  IF public.is_platform_global_admin() THEN
    RETURN TRUE;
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

CREATE OR REPLACE FUNCTION public.can_approve_studio_gate(
  p_project_id UUID,
  p_gate TEXT,
  p_user_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_proj public.studio_projects%ROWTYPE;
  v_member public.organization_members%ROWTYPE;
  v_role public.organization_roles%ROWTYPE;
  v_org_owner UUID;
  v_is_subteam_lead BOOLEAN := false;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  IF current_setting('role', true) <> 'service_role'
     AND COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') <> 'service_role'
     AND (SELECT auth.uid()) IS NOT NULL
     AND p_user_id IS DISTINCT FROM (SELECT auth.uid()) THEN
    RETURN false;
  END IF;

  SELECT * INTO v_proj FROM public.studio_projects WHERE id = p_project_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Projeto pessoal: somente o dono pode aprovar/reabrir gates
  IF v_proj.organization_id IS NULL THEN
    RETURN v_proj.created_by IS NOT NULL AND v_proj.created_by = p_user_id;
  END IF;

  SELECT * INTO v_member
  FROM public.organization_members
  WHERE organization_id = v_proj.organization_id
    AND user_id = p_user_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT owner_user_id INTO v_org_owner
  FROM public.organizations
  WHERE id = v_proj.organization_id;

  IF v_member.role_id IS NOT NULL THEN
    SELECT * INTO v_role FROM public.organization_roles WHERE id = v_member.role_id;
  END IF;

  IF (v_org_owner IS NOT NULL AND v_org_owner = p_user_id)
     OR v_member.org_role = 'admin'
     OR COALESCE(v_role.hierarchy_level, 0) >= 100 THEN
    RETURN true;
  END IF;

  IF p_gate = 'roteiro' AND v_proj.script_approver_member_id IS NOT NULL THEN
    RETURN v_member.id = v_proj.script_approver_member_id;
  END IF;

  IF p_gate IN ('criacao', 'final', 'post_approval_commit') AND v_proj.visual_approver_member_id IS NOT NULL THEN
    RETURN v_member.id = v_proj.visual_approver_member_id;
  END IF;

  IF v_proj.subteam_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.organization_subteams s
      WHERE s.id = v_proj.subteam_id
        AND s.lead_member_id = v_member.id
    ) INTO v_is_subteam_lead;
  END IF;

  IF p_gate = 'sugestao' THEN
    RETURN COALESCE(v_role.can_approve_ideas, false) OR v_is_subteam_lead;
  ELSIF p_gate = 'roteiro' THEN
    RETURN COALESCE(v_role.can_approve_scripts, false) OR v_is_subteam_lead;
  ELSIF p_gate = 'criacao' THEN
    RETURN COALESCE(v_role.can_approve_posts, false) OR v_is_subteam_lead;
  ELSIF p_gate IN ('final', 'post_approval_commit') THEN
    RETURN COALESCE(v_role.can_approve_posts, false);
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.can_manage_studio_branch(
  p_branch_id UUID,
  p_action TEXT,
  p_user_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_br public.studio_document_branches%ROWTYPE;
  v_proj public.studio_projects%ROWTYPE;
  v_member public.organization_members%ROWTYPE;
  v_role public.organization_roles%ROWTYPE;
  v_org_owner UUID;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  IF current_setting('role', true) <> 'service_role'
     AND COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') <> 'service_role'
     AND (SELECT auth.uid()) IS NOT NULL
     AND p_user_id IS DISTINCT FROM (SELECT auth.uid()) THEN
    RETURN false;
  END IF;

  SELECT * INTO v_br FROM public.studio_document_branches WHERE id = p_branch_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF p_action = 'delete' AND v_br.is_main THEN
    RETURN false;
  END IF;

  SELECT * INTO v_proj FROM public.studio_projects WHERE id = v_br.project_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_proj.organization_id IS NULL THEN
    IF p_action IN ('merge', 'delete') THEN
      RETURN v_proj.created_by IS NOT NULL AND v_proj.created_by = p_user_id;
    END IF;
    RETURN false;
  END IF;

  SELECT * INTO v_member FROM public.organization_members WHERE organization_id = v_proj.organization_id AND user_id = p_user_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT owner_user_id INTO v_org_owner FROM public.organizations WHERE id = v_proj.organization_id;
  IF v_member.role_id IS NOT NULL THEN
    SELECT * INTO v_role FROM public.organization_roles WHERE id = v_member.role_id;
  END IF;

  IF (v_org_owner IS NOT NULL AND v_org_owner = p_user_id)
     OR v_member.org_role = 'admin'
     OR COALESCE(v_role.hierarchy_level, 0) >= 100 THEN
    RETURN true;
  END IF;

  IF p_action = 'merge' THEN
    RETURN COALESCE(v_role.can_merge_branches, false);
  ELSIF p_action = 'delete' THEN
    RETURN COALESCE(v_role.can_delete_any_branch, false)
      OR (v_br.created_by = p_user_id AND v_br.status = 'open');
  END IF;

  RETURN false;
END;
$$;

-- ============================================================================
-- 4. Auditoria em cascata de RLS em studio_projects e tabelas filhas
-- ============================================================================

-- 4.1 studio_projects (inclui isolamento da policy global admin da Migration 24)
DROP POLICY IF EXISTS "Platform global admins read all studio_projects" ON public.studio_projects;
CREATE POLICY "Platform global admins read all studio_projects"
  ON public.studio_projects
  FOR SELECT
  TO authenticated
  USING (organization_id IS NOT NULL AND public.is_platform_global_admin());

DROP POLICY IF EXISTS "projects_insert_org_member" ON public.studio_projects;
CREATE POLICY "projects_insert_org_member"
  ON public.studio_projects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (organization_id IS NULL AND created_by = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND (public.is_platform_global_admin() OR public.is_org_member(organization_id))
    )
  );

DROP POLICY IF EXISTS "projects_update_visibility" ON public.studio_projects;
CREATE POLICY "projects_update_visibility"
  ON public.studio_projects
  FOR UPDATE
  TO authenticated
  USING (public.can_view_project(id))
  WITH CHECK (
    (organization_id IS NULL AND created_by = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND (public.is_platform_global_admin() OR public.is_org_member(organization_id))
    )
  );

DROP POLICY IF EXISTS "projects_delete_admin" ON public.studio_projects;
CREATE POLICY "projects_delete_admin"
  ON public.studio_projects
  FOR DELETE
  TO authenticated
  USING (
    (organization_id IS NULL AND created_by = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND (public.is_platform_global_admin() OR public.is_org_admin_of_project(id))
    )
  );

-- 4.2 studio_project_documents
DROP POLICY IF EXISTS "documents_insert_via_project" ON public.studio_project_documents;
CREATE POLICY "documents_insert_via_project"
  ON public.studio_project_documents
  FOR INSERT
  TO authenticated
  WITH CHECK (public.can_view_project(project_id));

DROP POLICY IF EXISTS "documents_update_via_project" ON public.studio_project_documents;
CREATE POLICY "documents_update_via_project"
  ON public.studio_project_documents
  FOR UPDATE
  TO authenticated
  USING (public.can_view_project(project_id))
  WITH CHECK (public.can_view_project(project_id));

DROP POLICY IF EXISTS "documents_delete_admin" ON public.studio_project_documents;
CREATE POLICY "documents_delete_admin"
  ON public.studio_project_documents
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_project_documents.project_id
        AND (
          (p.organization_id IS NULL AND p.created_by = (SELECT auth.uid()))
          OR (
            p.organization_id IS NOT NULL
            AND (public.is_platform_global_admin() OR public.is_org_admin_of_project(p.id))
          )
        )
    )
  );

-- 4.3 studio_document_branches
DROP POLICY IF EXISTS "Org members insert own or admin studio branches" ON public.studio_document_branches;
CREATE POLICY "Org members insert own or admin studio branches"
  ON public.studio_document_branches
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_document_branches.project_id
        AND (
          (p.organization_id IS NULL AND p.created_by = (SELECT auth.uid()))
          OR (
            p.organization_id IS NOT NULL
            AND public.is_org_member(p.organization_id)
            AND (
              public.is_org_admin_of_project(p.id)
              OR (
                studio_document_branches.is_main = false
                AND studio_document_branches.owner_user_id = (SELECT auth.uid())
              )
            )
          )
        )
    )
  );

DROP POLICY IF EXISTS "Org members update own or admin studio branches" ON public.studio_document_branches;
CREATE POLICY "Org members update own or admin studio branches"
  ON public.studio_document_branches
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_document_branches.project_id
        AND (
          (p.organization_id IS NULL AND p.created_by = (SELECT auth.uid()))
          OR (
            p.organization_id IS NOT NULL
            AND (
              public.is_org_admin_of_project(p.id)
              OR (
                studio_document_branches.is_main = false
                AND studio_document_branches.owner_user_id = (SELECT auth.uid())
              )
            )
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_document_branches.project_id
        AND (
          (p.organization_id IS NULL AND p.created_by = (SELECT auth.uid()))
          OR (
            p.organization_id IS NOT NULL
            AND (
              public.is_org_admin_of_project(p.id)
              OR (
                studio_document_branches.is_main = false
                AND studio_document_branches.owner_user_id = (SELECT auth.uid())
              )
            )
          )
        )
    )
  );

DROP POLICY IF EXISTS "Org admins delete studio branches" ON public.studio_document_branches;
CREATE POLICY "Org admins delete studio branches"
  ON public.studio_document_branches
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_document_branches.project_id
        AND (
          (p.organization_id IS NULL AND p.created_by = (SELECT auth.uid()))
          OR (p.organization_id IS NOT NULL AND public.is_org_admin_of_project(p.id))
        )
    )
  );

-- 4.4 studio_document_commits
DROP POLICY IF EXISTS "Org members insert commits on own branch or admin" ON public.studio_document_commits;
CREATE POLICY "Org members insert commits on own branch or admin"
  ON public.studio_document_commits
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.studio_document_branches b
      JOIN public.studio_projects p ON p.id = b.project_id
      WHERE b.id = studio_document_commits.branch_id
        AND (
          (p.organization_id IS NULL AND p.created_by = (SELECT auth.uid()))
          OR (
            p.organization_id IS NOT NULL
            AND (
              public.is_org_admin_of_project(p.id)
              OR (
                b.is_main = false
                AND b.owner_user_id = (SELECT auth.uid())
                AND b.status = 'open'
                AND b.deleted_at IS NULL
              )
            )
          )
        )
    )
  );

-- 4.5 studio_project_canvas_branches
DROP POLICY IF EXISTS "Members can insert project canvas branches" ON public.studio_project_canvas_branches;
CREATE POLICY "Members can insert project canvas branches"
  ON public.studio_project_canvas_branches
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.can_view_project(project_id)
    AND (
      (is_main = false AND owner_user_id = (SELECT auth.uid()))
      OR (
        is_main = true
        AND (
          public.is_org_admin_of_project(project_id)
          OR EXISTS (
            SELECT 1 FROM public.studio_projects sp
            WHERE sp.id = project_id
              AND sp.organization_id IS NULL
              AND sp.created_by = (SELECT auth.uid())
          )
        )
      )
    )
  );

DROP POLICY IF EXISTS "Members can update own or main canvas branches" ON public.studio_project_canvas_branches;
CREATE POLICY "Members can update own or main canvas branches"
  ON public.studio_project_canvas_branches
  FOR UPDATE
  TO authenticated
  USING (
    public.can_view_project(project_id)
    AND (
      (is_main = false AND owner_user_id = (SELECT auth.uid()))
      OR (
        is_main = true
        AND (
          public.is_org_admin_of_project(project_id)
          OR EXISTS (
            SELECT 1 FROM public.studio_projects sp
            WHERE sp.id = project_id
              AND (
                (sp.organization_id IS NULL AND sp.created_by = (SELECT auth.uid()))
                OR (sp.organization_id IS NOT NULL AND public.is_org_member(sp.organization_id))
              )
          )
        )
      )
    )
  )
  WITH CHECK (
    public.can_view_project(project_id)
    AND (
      (is_main = false AND owner_user_id = (SELECT auth.uid()))
      OR (
        is_main = true
        AND (
          public.is_org_admin_of_project(project_id)
          OR EXISTS (
            SELECT 1 FROM public.studio_projects sp
            WHERE sp.id = project_id
              AND (
                (sp.organization_id IS NULL AND sp.created_by = (SELECT auth.uid()))
                OR (sp.organization_id IS NOT NULL AND public.is_org_member(sp.organization_id))
              )
          )
        )
      )
    )
  );

-- 4.6 studio_project_comments
DROP POLICY IF EXISTS "comments_insert_via_project" ON public.studio_project_comments;
CREATE POLICY "comments_insert_via_project"
  ON public.studio_project_comments
  FOR INSERT
  TO authenticated
  WITH CHECK (public.can_view_project(project_id));

DROP POLICY IF EXISTS "comments_update_via_project" ON public.studio_project_comments;
CREATE POLICY "comments_update_via_project"
  ON public.studio_project_comments
  FOR UPDATE
  TO authenticated
  USING (
    public.can_view_project(project_id)
    AND (
      author_id = (SELECT auth.uid())
      OR public.is_org_admin_of_project(project_id)
      OR EXISTS (
        SELECT 1 FROM public.studio_projects sp
        WHERE sp.id = project_id AND sp.organization_id IS NULL AND sp.created_by = (SELECT auth.uid())
      )
    )
  )
  WITH CHECK (
    public.can_view_project(project_id)
    AND (
      author_id = (SELECT auth.uid())
      OR public.is_org_admin_of_project(project_id)
      OR EXISTS (
        SELECT 1 FROM public.studio_projects sp
        WHERE sp.id = project_id AND sp.organization_id IS NULL AND sp.created_by = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "comments_delete_via_project" ON public.studio_project_comments;
CREATE POLICY "comments_delete_via_project"
  ON public.studio_project_comments
  FOR DELETE
  TO authenticated
  USING (
    author_id = (SELECT auth.uid())
    OR public.is_org_admin_of_project(project_id)
    OR EXISTS (
      SELECT 1 FROM public.studio_projects sp
      WHERE sp.id = project_id AND sp.organization_id IS NULL AND sp.created_by = (SELECT auth.uid())
    )
  );

-- 4.7 studio_project_approvals
DROP POLICY IF EXISTS "Org members read approvals" ON public.studio_project_approvals;
CREATE POLICY "Org members read approvals"
  ON public.studio_project_approvals
  FOR SELECT
  TO authenticated
  USING (public.can_view_project(project_id));

DROP POLICY IF EXISTS "Authorized insert approvals" ON public.studio_project_approvals;
CREATE POLICY "Authorized insert approvals"
  ON public.studio_project_approvals
  FOR INSERT
  TO authenticated
  WITH CHECK (
    decided_by = (SELECT auth.uid())
    AND public.can_view_project(project_id)
  );

COMMIT;
