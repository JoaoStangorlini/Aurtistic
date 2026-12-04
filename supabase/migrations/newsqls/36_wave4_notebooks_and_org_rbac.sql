-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- MIGRATION 36: Wave 4 — Diários Pessoais, Cadernos Organizacionais,
--               Políticas RBAC Granulares por Organização/Caderno e
--               Extensão de workspace_tag_links para notebook_entry
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. TABELA public.notebooks (Diários Pessoais & Cadernos da Organização)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.notebooks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  owner_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  icon TEXT NOT NULL DEFAULT 'menu_book',
  color TEXT NOT NULL DEFAULT '#FFCC00',
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT chk_notebooks_scope_present CHECK (organization_id IS NOT NULL OR owner_user_id IS NOT NULL),
  CONSTRAINT chk_notebooks_title_nonempty CHECK (length(trim(title)) > 0 AND length(trim(title)) <= 120),
  CONSTRAINT chk_notebooks_slug_nonempty CHECK (length(trim(slug)) > 0 AND length(trim(slug)) <= 120)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_notebooks_personal_slug_unique
  ON public.notebooks (owner_user_id, lower(slug))
  WHERE organization_id IS NULL AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notebooks_org_slug_unique
  ON public.notebooks (organization_id, lower(slug))
  WHERE organization_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notebooks_org_active
  ON public.notebooks (organization_id, created_at ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notebooks_personal_active
  ON public.notebooks (owner_user_id, created_at ASC)
  WHERE organization_id IS NULL AND deleted_at IS NULL;

-- ============================================================================
-- 2. TABELA public.notebook_entries (Entradas / Registros de Diário & Caderno)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.notebook_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notebook_id UUID NOT NULL REFERENCES public.notebooks(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  author_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  dimension_ids TEXT[] NOT NULL DEFAULT '{}',
  linked_task_ids UUID[] NOT NULL DEFAULT '{}',
  linked_project_ids UUID[] NOT NULL DEFAULT '{}',
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  deleted_at TIMESTAMPTZ,
  CONSTRAINT chk_notebook_entries_title_nonempty CHECK (length(trim(title)) > 0 AND length(trim(title)) <= 200)
);

CREATE INDEX IF NOT EXISTS idx_notebook_entries_notebook_active
  ON public.notebook_entries (notebook_id, is_pinned DESC, entry_date DESC, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notebook_entries_org_active
  ON public.notebook_entries (organization_id, entry_date DESC, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notebook_entries_author
  ON public.notebook_entries (author_user_id);

-- Trigger BEFORE INSERT OR UPDATE OF notebook_id, organization_id, author_user_id:
-- Deriva NEW.organization_id diretamente do registro pai em public.notebooks,
-- impedindo spoofing de escopo, bypass de RLS e alteração de author_user_id.
CREATE OR REPLACE FUNCTION public.sync_notebook_entry_organization_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id UUID;
  v_deleted_at TIMESTAMPTZ;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.author_user_id := OLD.author_user_id;
  END IF;

  SELECT organization_id, deleted_at
  INTO v_org_id, v_deleted_at
  FROM public.notebooks
  WHERE id = NEW.notebook_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Notebook % não encontrado.', NEW.notebook_id;
  END IF;

  IF v_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Notebook % foi arquivado/excluído.', NEW.notebook_id;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.notebook_id IS DISTINCT FROM OLD.notebook_id AND v_org_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'Não é permitido mover uma entrada entre escopos diferentes (pessoal e organização).';
  END IF;

  NEW.organization_id := v_org_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_notebook_entry_org ON public.notebook_entries;
CREATE TRIGGER trg_sync_notebook_entry_org
  BEFORE INSERT OR UPDATE OF notebook_id, organization_id, author_user_id ON public.notebook_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_notebook_entry_organization_id();

-- Triggers BEFORE UPDATE para impedir bypass de DELETE via soft-delete (deleted_at)
CREATE OR REPLACE FUNCTION public.guard_notebook_soft_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('role', true) = 'service_role'
     OR COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role'
     OR current_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    IF OLD.organization_id IS NOT NULL AND NOT public.is_org_notebook_admin(OLD.organization_id) THEN
      RAISE EXCEPTION 'Apenas administradores podem excluir cadernos da organização.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_notebook_soft_delete ON public.notebooks;
CREATE TRIGGER trg_guard_notebook_soft_delete
  BEFORE UPDATE OF deleted_at ON public.notebooks
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_notebook_soft_delete();

CREATE OR REPLACE FUNCTION public.guard_notebook_entry_soft_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('role', true) = 'service_role'
     OR COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '') = 'service_role'
     OR current_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL THEN
    IF NOT public.can_modify_notebook_entry(OLD.notebook_id, OLD.author_user_id, 'delete') THEN
      RAISE EXCEPTION 'Sem permissão para excluir esta entrada do caderno.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_notebook_entry_soft_delete ON public.notebook_entries;
CREATE TRIGGER trg_guard_notebook_entry_soft_delete
  BEFORE UPDATE OF deleted_at ON public.notebook_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_notebook_entry_soft_delete();

-- ============================================================================
-- 3. TABELA public.organization_notebook_policies (RBAC Granular de Cadernos)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.organization_notebook_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  notebook_id UUID REFERENCES public.notebooks(id) ON DELETE CASCADE,
  create_notebook_role TEXT NOT NULL DEFAULT 'admins_only'
    CHECK (create_notebook_role IN ('admins_only', 'subteam_leads', 'all_members')),
  create_entry_role TEXT NOT NULL DEFAULT 'admins_only'
    CHECK (create_entry_role IN ('admins_only', 'subteam_leads', 'all_members')),
  edit_own_entry BOOLEAN NOT NULL DEFAULT true,
  edit_others_role TEXT NOT NULL DEFAULT 'admins_only'
    CHECK (edit_others_role IN ('admins_only', 'subteam_leads', 'never')),
  delete_others_role TEXT NOT NULL DEFAULT 'admins_only'
    CHECK (delete_others_role IN ('admins_only', 'never')),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_notebook_policies_default_unique
  ON public.organization_notebook_policies (organization_id)
  WHERE notebook_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_org_notebook_policies_notebook_unique
  ON public.organization_notebook_policies (organization_id, notebook_id)
  WHERE notebook_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_org_notebook_policies_org
  ON public.organization_notebook_policies (organization_id);

-- Guard BEFORE UPDATE para impedir troca de escopo (organization_id / owner_user_id) em notebooks
CREATE OR REPLACE FUNCTION public.guard_notebook_immutable_scope()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
    RAISE EXCEPTION 'Não é permitido alterar o escopo (organização ou proprietário) de um caderno.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_notebook_immutable_scope ON public.notebooks;
CREATE TRIGGER trg_guard_notebook_immutable_scope
  BEFORE UPDATE OF organization_id, owner_user_id ON public.notebooks
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_notebook_immutable_scope();

-- Triggers de updated_at
CREATE OR REPLACE FUNCTION public.set_notebooks_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notebooks_updated_at ON public.notebooks;
CREATE TRIGGER trg_notebooks_updated_at
  BEFORE UPDATE ON public.notebooks
  FOR EACH ROW
  EXECUTE FUNCTION public.set_notebooks_updated_at();

DROP TRIGGER IF EXISTS trg_notebook_entries_updated_at ON public.notebook_entries;
CREATE TRIGGER trg_notebook_entries_updated_at
  BEFORE UPDATE ON public.notebook_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.set_notebooks_updated_at();

DROP TRIGGER IF EXISTS trg_org_notebook_policies_updated_at ON public.organization_notebook_policies;
CREATE TRIGGER trg_org_notebook_policies_updated_at
  BEFORE UPDATE ON public.organization_notebook_policies
  FOR EACH ROW
  EXECUTE FUNCTION public.set_notebooks_updated_at();

-- ============================================================================
-- 4. FUNÇÕES SECURITY DEFINER PARA RBAC DE CADERNOS (SEM RECURSÃO RLS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_org_notebook_admin(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_org_owner(p_org_id) OR public.is_org_admin(p_org_id);
$$;

CREATE OR REPLACE FUNCTION public.is_org_subteam_lead(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_subteams s
    JOIN public.organization_members om ON om.id = s.lead_member_id
    WHERE s.organization_id = p_org_id
      AND om.organization_id = p_org_id
      AND om.user_id = (SELECT auth.uid())
      AND om.is_placeholder = false
  );
$$;

CREATE OR REPLACE FUNCTION public.can_create_org_notebook(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role_rule TEXT;
BEGIN
  IF p_org_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF public.is_org_notebook_admin(p_org_id) THEN
    RETURN TRUE;
  END IF;

  IF NOT public.is_org_member(p_org_id) THEN
    RETURN FALSE;
  END IF;

  SELECT create_notebook_role
  INTO v_role_rule
  FROM public.organization_notebook_policies
  WHERE organization_id = p_org_id
    AND notebook_id IS NULL
  LIMIT 1;

  v_role_rule := COALESCE(v_role_rule, 'admins_only');

  IF v_role_rule = 'all_members' THEN
    RETURN TRUE;
  ELSIF v_role_rule = 'subteam_leads' THEN
    RETURN public.is_org_subteam_lead(p_org_id);
  END IF;

  RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION public.can_create_notebook_entry(p_notebook_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id UUID;
  v_owner_id UUID;
  v_deleted_at TIMESTAMPTZ;
  v_role_rule TEXT;
BEGIN
  SELECT organization_id, owner_user_id, deleted_at
  INTO v_org_id, v_owner_id, v_deleted_at
  FROM public.notebooks
  WHERE id = p_notebook_id;

  IF NOT FOUND OR v_deleted_at IS NOT NULL THEN
    RETURN FALSE;
  END IF;

  IF v_org_id IS NULL THEN
    RETURN v_owner_id = (SELECT auth.uid());
  END IF;

  IF public.is_org_notebook_admin(v_org_id) THEN
    RETURN TRUE;
  END IF;

  IF NOT public.is_org_member(v_org_id) THEN
    RETURN FALSE;
  END IF;

  SELECT p.create_entry_role
  INTO v_role_rule
  FROM public.organization_notebook_policies p
  WHERE p.organization_id = v_org_id
    AND (p.notebook_id = p_notebook_id OR p.notebook_id IS NULL)
  ORDER BY (p.notebook_id IS NOT NULL) DESC
  LIMIT 1;

  v_role_rule := COALESCE(v_role_rule, 'admins_only');

  IF v_role_rule = 'all_members' THEN
    RETURN TRUE;
  ELSIF v_role_rule = 'subteam_leads' THEN
    RETURN public.is_org_subteam_lead(v_org_id);
  END IF;

  RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION public.can_modify_notebook_entry(
  p_notebook_id UUID,
  p_author_user_id UUID,
  p_action TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id UUID;
  v_owner_id UUID;
  v_edit_own BOOLEAN;
  v_edit_others TEXT;
  v_delete_others TEXT;
  v_uid UUID;
BEGIN
  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT organization_id, owner_user_id
  INTO v_org_id, v_owner_id
  FROM public.notebooks
  WHERE id = p_notebook_id;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF v_org_id IS NULL THEN
    RETURN v_owner_id = v_uid;
  END IF;

  IF NOT public.is_org_notebook_admin(v_org_id) AND NOT public.is_org_member(v_org_id) THEN
    RETURN FALSE;
  END IF;

  SELECT p.edit_own_entry, p.edit_others_role, p.delete_others_role
  INTO v_edit_own, v_edit_others, v_delete_others
  FROM public.organization_notebook_policies p
  WHERE p.organization_id = v_org_id
    AND (p.notebook_id = p_notebook_id OR p.notebook_id IS NULL)
  ORDER BY (p.notebook_id IS NOT NULL) DESC
  LIMIT 1;

  v_edit_own := COALESCE(v_edit_own, true);
  v_edit_others := COALESCE(v_edit_others, 'admins_only');
  v_delete_others := COALESCE(v_delete_others, 'admins_only');

  IF p_author_user_id = v_uid THEN
    IF public.is_org_notebook_admin(v_org_id) THEN
      RETURN TRUE;
    END IF;
    IF p_action IN ('edit', 'delete') THEN
      RETURN v_edit_own;
    END IF;
    RETURN FALSE;
  END IF;

  IF p_action = 'edit' THEN
    IF v_edit_others = 'never' THEN
      RETURN FALSE;
    ELSIF v_edit_others = 'admins_only' THEN
      RETURN public.is_org_notebook_admin(v_org_id);
    ELSIF v_edit_others = 'subteam_leads' THEN
      RETURN public.is_org_notebook_admin(v_org_id) OR public.is_org_subteam_lead(v_org_id);
    END IF;
    RETURN FALSE;
  ELSIF p_action = 'delete' THEN
    IF v_delete_others = 'never' THEN
      RETURN FALSE;
    ELSIF v_delete_others = 'admins_only' THEN
      RETURN public.is_org_notebook_admin(v_org_id);
    ELSIF v_delete_others = 'subteam_leads' THEN
      RETURN public.is_org_notebook_admin(v_org_id) OR public.is_org_subteam_lead(v_org_id);
    END IF;
    RETURN FALSE;
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.is_org_notebook_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_org_notebook_admin(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.is_org_subteam_lead(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_org_subteam_lead(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.can_create_org_notebook(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_create_org_notebook(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.can_create_notebook_entry(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_create_notebook_entry(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.can_modify_notebook_entry(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_modify_notebook_entry(UUID, UUID, TEXT) TO authenticated;

-- ============================================================================
-- 5. RLS ESTRITA: public.notebooks
-- ============================================================================
ALTER TABLE public.notebooks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notebooks_select" ON public.notebooks;
CREATE POLICY "notebooks_select"
  ON public.notebooks
  FOR SELECT
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

DROP POLICY IF EXISTS "notebooks_insert" ON public.notebooks;
CREATE POLICY "notebooks_insert"
  ON public.notebooks
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (organization_id IS NOT NULL AND public.can_create_org_notebook(organization_id))
  );

DROP POLICY IF EXISTS "notebooks_update" ON public.notebooks;
CREATE POLICY "notebooks_update"
  ON public.notebooks
  FOR UPDATE
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_org_notebook_admin(organization_id)
        OR public.can_create_org_notebook(organization_id)
      )
    )
  )
  WITH CHECK (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (
      organization_id IS NOT NULL
      AND (
        public.is_org_notebook_admin(organization_id)
        OR public.can_create_org_notebook(organization_id)
      )
    )
  );

DROP POLICY IF EXISTS "notebooks_delete" ON public.notebooks;
CREATE POLICY "notebooks_delete"
  ON public.notebooks
  FOR DELETE
  TO authenticated
  USING (
    (organization_id IS NULL AND owner_user_id = (SELECT auth.uid()))
    OR (organization_id IS NOT NULL AND public.is_org_notebook_admin(organization_id))
  );

-- ============================================================================
-- 6. RLS ESTRITA: public.notebook_entries
-- ============================================================================
ALTER TABLE public.notebook_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notebook_entries_select" ON public.notebook_entries;
CREATE POLICY "notebook_entries_select"
  ON public.notebook_entries
  FOR SELECT
  TO authenticated
  USING (
    (
      organization_id IS NULL
      AND EXISTS (
        SELECT 1
        FROM public.notebooks n
        WHERE n.id = notebook_id
          AND n.organization_id IS NULL
          AND n.owner_user_id = (SELECT auth.uid())
      )
    )
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

DROP POLICY IF EXISTS "notebook_entries_insert" ON public.notebook_entries;
CREATE POLICY "notebook_entries_insert"
  ON public.notebook_entries
  FOR INSERT
  TO authenticated
  WITH CHECK (
    author_user_id = (SELECT auth.uid())
    AND public.can_create_notebook_entry(notebook_id)
  );

DROP POLICY IF EXISTS "notebook_entries_update" ON public.notebook_entries;
CREATE POLICY "notebook_entries_update"
  ON public.notebook_entries
  FOR UPDATE
  TO authenticated
  USING (public.can_modify_notebook_entry(notebook_id, author_user_id, 'edit'))
  WITH CHECK (public.can_modify_notebook_entry(notebook_id, author_user_id, 'edit'));

DROP POLICY IF EXISTS "notebook_entries_delete" ON public.notebook_entries;
CREATE POLICY "notebook_entries_delete"
  ON public.notebook_entries
  FOR DELETE
  TO authenticated
  USING (public.can_modify_notebook_entry(notebook_id, author_user_id, 'delete'));

-- ============================================================================
-- 7. RLS ESTRITA: public.organization_notebook_policies
-- ============================================================================
ALTER TABLE public.organization_notebook_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org_notebook_policies_select" ON public.organization_notebook_policies;
CREATE POLICY "org_notebook_policies_select"
  ON public.organization_notebook_policies
  FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS "org_notebook_policies_insert" ON public.organization_notebook_policies;
CREATE POLICY "org_notebook_policies_insert"
  ON public.organization_notebook_policies
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_org_notebook_admin(organization_id));

DROP POLICY IF EXISTS "org_notebook_policies_update" ON public.organization_notebook_policies;
CREATE POLICY "org_notebook_policies_update"
  ON public.organization_notebook_policies
  FOR UPDATE
  TO authenticated
  USING (public.is_org_notebook_admin(organization_id))
  WITH CHECK (public.is_org_notebook_admin(organization_id));

DROP POLICY IF EXISTS "org_notebook_policies_delete" ON public.organization_notebook_policies;
CREATE POLICY "org_notebook_policies_delete"
  ON public.organization_notebook_policies
  FOR DELETE
  TO authenticated
  USING (public.is_org_notebook_admin(organization_id));

-- ============================================================================
-- 8. ATUALIZAR CHECK DE entity_type EM public.workspace_tag_links
-- ============================================================================
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.workspace_tag_links'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%entity_type%'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.workspace_tag_links DROP CONSTRAINT IF EXISTS %I',
      v_constraint_name
    );
  END LOOP;
END $$;

ALTER TABLE public.workspace_tag_links
  ADD CONSTRAINT chk_workspace_tag_links_entity_type
  CHECK (entity_type IN ('task', 'project', 'folder', 'vault_entry', 'notebook_entry'));

COMMIT;
