-- Este programa é um software livre (Licença AGPLv3)
-- Migration: 28_studio_canvas_branches_and_revisions.sql
-- Branches de Canvas por usuário em projetos do Studio, backfill para 'main' e revisões unificadas

BEGIN;

-- 1. Tabela de branches de canvas por projeto
CREATE TABLE IF NOT EXISTS public.studio_project_canvas_branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.studio_projects(id) ON DELETE CASCADE,
  branch_name TEXT NOT NULL,
  is_main BOOLEAN NOT NULL DEFAULT false,
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  canvas_aspect_ratio TEXT NOT NULL DEFAULT '1:1',
  canvas_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  revision INT NOT NULL DEFAULT 1,
  last_saved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_studio_project_canvas_branch UNIQUE (project_id, branch_name)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_spcb_one_main_per_project
  ON public.studio_project_canvas_branches (project_id)
  WHERE is_main = true;

CREATE INDEX IF NOT EXISTS idx_spcb_project_main
  ON public.studio_project_canvas_branches (project_id, is_main);

CREATE INDEX IF NOT EXISTS idx_spcb_project_owner
  ON public.studio_project_canvas_branches (project_id, owner_user_id);

ALTER TABLE public.studio_project_canvas_branches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Members can view project canvas branches" ON public.studio_project_canvas_branches;
CREATE POLICY "Members can view project canvas branches"
  ON public.studio_project_canvas_branches
  FOR SELECT
  TO authenticated
  USING (public.can_view_project(project_id));

DROP POLICY IF EXISTS "Members can insert project canvas branches" ON public.studio_project_canvas_branches;
CREATE POLICY "Members can insert project canvas branches"
  ON public.studio_project_canvas_branches
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.can_view_project(project_id)
    AND (
      (is_main = false AND owner_user_id = auth.uid())
      OR (is_main = true AND public.is_org_admin_of_project(project_id))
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
      (is_main = false AND owner_user_id = auth.uid())
      OR (is_main = true AND (
        public.is_org_admin_of_project(project_id)
        OR EXISTS (
          SELECT 1 FROM public.studio_projects sp
          WHERE sp.id = project_id AND public.is_org_member(sp.organization_id)
        )
      ))
    )
  )
  WITH CHECK (
    public.can_view_project(project_id)
    AND (
      (is_main = false AND owner_user_id = auth.uid())
      OR (is_main = true AND (
        public.is_org_admin_of_project(project_id)
        OR EXISTS (
          SELECT 1 FROM public.studio_projects sp
          WHERE sp.id = project_id AND public.is_org_member(sp.organization_id)
        )
      ))
    )
  );

DROP POLICY IF EXISTS "Owners or org admins can delete canvas branches" ON public.studio_project_canvas_branches;
CREATE POLICY "Owners or org admins can delete canvas branches"
  ON public.studio_project_canvas_branches
  FOR DELETE
  TO authenticated
  USING (
    public.can_view_project(project_id)
    AND is_main = false
    AND (owner_user_id = auth.uid() OR public.is_org_admin_of_project(project_id))
  );

-- 2. Backfill obrigatório: criar branch 'main' para todos os projetos existentes
INSERT INTO public.studio_project_canvas_branches (
  project_id,
  branch_name,
  is_main,
  owner_user_id,
  canvas_aspect_ratio,
  canvas_payload,
  revision,
  last_saved_by,
  created_at,
  updated_at
)
SELECT
  sp.id,
  'main',
  true,
  sp.created_by,
  COALESCE(sp.canvas_aspect_ratio, '1:1'),
  COALESCE(sp.canvas_payload, '{}'::jsonb),
  GREATEST(COALESCE(sp.canvas_version, 1), 1),
  sp.created_by,
  COALESCE(sp.created_at, now()),
  COALESCE(sp.updated_at, now())
FROM public.studio_projects sp
ON CONFLICT (project_id, branch_name) DO NOTHING;

-- 3. Colunas de revisão e autor em studio_draft_versions
ALTER TABLE public.studio_draft_versions
  ADD COLUMN IF NOT EXISTS revision INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_saved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

COMMIT;
