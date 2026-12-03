-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- Migration 32: Sistema Unificado de Tags (workspace_tags & workspace_tag_links)
--               com Isolamento RBAC/RLS por Escopo (Pessoal vs Organização)
--               e Respeito a can_view_project para Busca Global (Ctrl+K)
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Tabela public.workspace_tags
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.workspace_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#FFCC00',
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT chk_workspace_tag_name_nonempty CHECK (length(trim(name)) > 0 AND length(trim(name)) <= 64),
  CONSTRAINT chk_workspace_tag_slug_nonempty CHECK (length(trim(slug)) > 0 AND length(trim(slug)) <= 64)
);

-- Unicidade case-insensitive por escopo (Pessoal vs Organização)
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_tags_personal_unique
  ON public.workspace_tags (owner_user_id, lower(slug))
  WHERE organization_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_tags_org_unique
  ON public.workspace_tags (organization_id, lower(slug))
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_workspace_tags_scope
  ON public.workspace_tags (organization_id, owner_user_id, lower(name));

-- ============================================================================
-- 2. Tabela public.workspace_tag_links
--    entity_id é TEXT NOT NULL para suportar UUIDs (task, project, folder)
--    e chaves canônicas escopadas do Cofre (personal:<path> | org:<orgId>:<path>)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.workspace_tag_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tag_id UUID NOT NULL REFERENCES public.workspace_tags(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('task', 'project', 'folder', 'vault_entry')),
  entity_id TEXT NOT NULL,
  entity_label TEXT,
  entity_path TEXT,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT chk_workspace_tag_link_entity_id_nonempty CHECK (length(trim(entity_id)) > 0),
  CONSTRAINT uq_workspace_tag_link UNIQUE (tag_id, entity_type, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_tag_links_entity
  ON public.workspace_tag_links (entity_type, entity_id);

CREATE INDEX IF NOT EXISTS idx_workspace_tag_links_tag
  ON public.workspace_tag_links (tag_id);

CREATE INDEX IF NOT EXISTS idx_workspace_tag_links_scope
  ON public.workspace_tag_links (organization_id, owner_user_id);

-- ============================================================================
-- 3. Trigger de updated_at em workspace_tags
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_workspace_tags_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_workspace_tags_updated_at ON public.workspace_tags;
CREATE TRIGGER trg_workspace_tags_updated_at
  BEFORE UPDATE ON public.workspace_tags
  FOR EACH ROW
  EXECUTE FUNCTION public.set_workspace_tags_updated_at();

-- ============================================================================
-- 4. RLS Estrita em public.workspace_tags
-- ============================================================================
ALTER TABLE public.workspace_tags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workspace_tags_select" ON public.workspace_tags;
CREATE POLICY "workspace_tags_select"
  ON public.workspace_tags
  FOR SELECT
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

DROP POLICY IF EXISTS "workspace_tags_insert" ON public.workspace_tags;
CREATE POLICY "workspace_tags_insert"
  ON public.workspace_tags
  FOR INSERT
  TO authenticated
  WITH CHECK (
    owner_user_id = (SELECT auth.uid())
    AND (
      organization_id IS NULL
      OR public.is_org_member(organization_id)
    )
  );

DROP POLICY IF EXISTS "workspace_tags_update" ON public.workspace_tags;
CREATE POLICY "workspace_tags_update"
  ON public.workspace_tags
  FOR UPDATE
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  )
  WITH CHECK (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

DROP POLICY IF EXISTS "workspace_tags_delete" ON public.workspace_tags;
CREATE POLICY "workspace_tags_delete"
  ON public.workspace_tags
  FOR DELETE
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

-- ============================================================================
-- 5. Função auxiliar segura para cast UUID + RLS Estrita em workspace_tag_links
--    Evita erro de planner ao avaliar entity_id::uuid em linhas não-projeto
-- ============================================================================
CREATE OR REPLACE FUNCTION public.can_view_tagged_project(
  p_entity_type TEXT,
  p_entity_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_project_id UUID;
BEGIN
  IF p_entity_type <> 'project' THEN
    RETURN TRUE;
  END IF;

  IF p_entity_id IS NULL OR p_entity_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN FALSE;
  END IF;

  v_project_id := p_entity_id::UUID;
  RETURN public.can_view_project(v_project_id);
EXCEPTION
  WHEN invalid_text_representation THEN
    RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.can_view_tagged_project(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_tagged_project(TEXT, TEXT) TO authenticated;

ALTER TABLE public.workspace_tag_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workspace_tag_links_select" ON public.workspace_tag_links;
CREATE POLICY "workspace_tag_links_select"
  ON public.workspace_tag_links
  FOR SELECT
  TO authenticated
  USING (
    (
      (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
      OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
    )
    AND public.can_view_tagged_project(entity_type, entity_id)
  );

DROP POLICY IF EXISTS "workspace_tag_links_insert" ON public.workspace_tag_links;
CREATE POLICY "workspace_tag_links_insert"
  ON public.workspace_tag_links
  FOR INSERT
  TO authenticated
  WITH CHECK (
    owner_user_id = (SELECT auth.uid())
    AND (
      organization_id IS NULL
      OR public.is_org_member(organization_id)
    )
    AND EXISTS (
      SELECT 1
      FROM public.workspace_tags wt
      WHERE wt.id = tag_id
        AND wt.organization_id IS NOT DISTINCT FROM workspace_tag_links.organization_id
        AND (
          wt.organization_id IS NOT NULL
          OR wt.owner_user_id = (SELECT auth.uid())
        )
    )
  );

DROP POLICY IF EXISTS "workspace_tag_links_update" ON public.workspace_tag_links;
CREATE POLICY "workspace_tag_links_update"
  ON public.workspace_tag_links
  FOR UPDATE
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  )
  WITH CHECK (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

DROP POLICY IF EXISTS "workspace_tag_links_delete" ON public.workspace_tag_links;
CREATE POLICY "workspace_tag_links_delete"
  ON public.workspace_tag_links
  FOR DELETE
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

COMMIT;
