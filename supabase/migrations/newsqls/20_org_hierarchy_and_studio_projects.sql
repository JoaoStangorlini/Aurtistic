-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- MIGRATION 20: Hierarquia Organizacional, Owner Transferível, Supervisão de
-- Rascunhos, Projetos Colaborativos do Studio, Branches e Trava de Publicação
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. OWNER MÁXIMO TRANSFERÍVEL & CONFIGURAÇÃO DE GATE DE IDEIA EM ORGANIZATIONS
-- ============================================================================

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ownership_transferred_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS require_idea_approval BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_organizations_owner_user_id
  ON public.organizations (owner_user_id);

CREATE INDEX IF NOT EXISTS idx_organizations_created_by
  ON public.organizations (created_by);

CREATE TABLE IF NOT EXISTS public.organization_ownership_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  previous_owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  new_owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  transferred_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_org_ownership_audit_org
  ON public.organization_ownership_audit (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_org_ownership_audit_prev_owner
  ON public.organization_ownership_audit (previous_owner_user_id);
CREATE INDEX IF NOT EXISTS idx_org_ownership_audit_new_owner
  ON public.organization_ownership_audit (new_owner_user_id);

ALTER TABLE public.organization_ownership_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Org members can view ownership audit" ON public.organization_ownership_audit;
CREATE POLICY "Org members can view ownership audit"
  ON public.organization_ownership_audit
  FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

-- Backfill 100% dinâmico de owner_user_id (sem UUID hardcoded)
UPDATE public.organizations o
SET owner_user_id = COALESCE(
  (
    SELECT u.id
    FROM auth.users u
    WHERE u.id = o.created_by
  ),
  (
    SELECT om.user_id
    FROM public.organization_members om
    JOIN auth.users u ON u.id = om.user_id
    WHERE om.organization_id = o.id
      AND om.org_role = 'admin'
      AND om.is_placeholder = false
    ORDER BY om.created_at ASC, om.id ASC
    LIMIT 1
  ),
  (
    SELECT om.user_id
    FROM public.organization_members om
    JOIN auth.users u ON u.id = om.user_id
    WHERE om.organization_id = o.id
      AND om.is_placeholder = false
    ORDER BY om.created_at ASC, om.id ASC
    LIMIT 1
  )
)
WHERE o.owner_user_id IS NULL;

-- ============================================================================
-- 2. CARGOS HIERÁRQUICOS (organization_roles) & LIDERANÇA DE SUBEQUIPES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.organization_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  color TEXT NOT NULL DEFAULT '#9D4EDD',
  hierarchy_level INT NOT NULL CHECK (hierarchy_level BETWEEN 1 AND 100),
  can_manage_hierarchy BOOLEAN NOT NULL DEFAULT false,
  can_view_all_drafts BOOLEAN NOT NULL DEFAULT false,
  can_approve_ideas BOOLEAN NOT NULL DEFAULT false,
  can_approve_scripts BOOLEAN NOT NULL DEFAULT false,
  can_approve_posts BOOLEAN NOT NULL DEFAULT false,
  can_merge_branches BOOLEAN NOT NULL DEFAULT false,
  can_delete_any_branch BOOLEAN NOT NULL DEFAULT false,
  can_direct_edit_main BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT uq_org_roles_org_slug UNIQUE (organization_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_org_roles_org_level
  ON public.organization_roles (organization_id, hierarchy_level DESC);

ALTER TABLE public.organization_roles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Org members can view organization roles" ON public.organization_roles;
CREATE POLICY "Org members can view organization roles"
  ON public.organization_roles
  FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

-- Expansão de organization_members e organization_subteams (sem reports_to_member_id na V2)
ALTER TABLE public.organization_members
  ADD COLUMN IF NOT EXISTS role_id UUID REFERENCES public.organization_roles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS custom_title TEXT;

CREATE INDEX IF NOT EXISTS idx_org_members_role_id
  ON public.organization_members (role_id);

ALTER TABLE public.organization_subteams
  ADD COLUMN IF NOT EXISTS lead_member_id UUID REFERENCES public.organization_members(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_org_subteams_lead_member
  ON public.organization_subteams (lead_member_id);

-- Função helper para seedar os 5 cargos padrão em qualquer organização
CREATE OR REPLACE FUNCTION public.seed_default_organization_roles(p_org_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.organization_roles (
    organization_id, slug, name, description, color, hierarchy_level,
    can_manage_hierarchy, can_view_all_drafts, can_approve_ideas,
    can_approve_scripts, can_approve_posts, can_merge_branches,
    can_delete_any_branch, can_direct_edit_main
  ) VALUES
    (
      p_org_id, 'director', 'Diretor / Admin',
      'Alçada máxima administrativa e aprovação de todos os entregáveis.',
      '#FFCC00', 100,
      true, true, true, true, true, true, true, true
    ),
    (
      p_org_id, 'area_lead', 'Responsável de Área',
      'Lidera subequipe, aprova ideias/roteiros e gerencia branches.',
      '#06B6D4', 70,
      false, false, true, true, false, true, true, false
    ),
    (
      p_org_id, 'reviewer', 'Revisor / Editor',
      'Revisa textos, compara opções e realiza merge de branches.',
      '#10B981', 50,
      false, false, false, false, false, true, false, false
    ),
    (
      p_org_id, 'member', 'Membro',
      'Cria rascunhos, projetos, branches alternativas e comentários.',
      '#9D4EDD', 20,
      false, false, false, false, false, false, false, false
    ),
    (
      p_org_id, 'guest', 'Convidado',
      'Visualiza projetos da organização e participa com comentários.',
      '#64748B', 10,
      false, false, false, false, false, false, false, false
    )
  ON CONFLICT (organization_id, slug) DO NOTHING;
END;
$$;

-- Seed retrocompatível para todas as organizações existentes
DO $$
DECLARE
  v_org RECORD;
BEGIN
  FOR v_org IN SELECT id FROM public.organizations LOOP
    PERFORM public.seed_default_organization_roles(v_org.id);
  END LOOP;
END $$;

-- Backfill de role_id em organization_members existentes
UPDATE public.organization_members om
SET role_id = r.id
FROM public.organization_roles r
WHERE r.organization_id = om.organization_id
  AND om.role_id IS NULL
  AND r.slug = CASE
    WHEN om.org_role = 'admin' THEN 'director'
    WHEN om.org_role = 'guest' THEN 'guest'
    ELSE 'member'
  END;

-- ============================================================================
-- 3. FUNÇÕES DE SEGURANÇA & PRECEDÊNCIA (SECURITY DEFINER + (select auth.uid()))
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_org_owner(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organizations o
    WHERE o.id = p_org_id
      AND o.owner_user_id = (SELECT auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_org_hierarchy(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organizations o
    WHERE o.id = p_org_id
      AND o.owner_user_id = (SELECT auth.uid())
  ) OR EXISTS (
    SELECT 1
    FROM public.organization_members om
    LEFT JOIN public.organization_roles r ON r.id = om.role_id
    WHERE om.organization_id = p_org_id
      AND om.user_id = (SELECT auth.uid())
      AND (
        om.org_role = 'admin'
        OR COALESCE(r.can_manage_hierarchy, false) = true
        OR COALESCE(r.hierarchy_level, 0) >= 100
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_view_org_member_drafts(p_org_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organizations o
    WHERE o.id = p_org_id
      AND o.owner_user_id = (SELECT auth.uid())
  ) OR EXISTS (
    SELECT 1
    FROM public.organization_members om
    JOIN public.organization_roles r ON r.id = om.role_id
    WHERE om.organization_id = p_org_id
      AND om.user_id = (SELECT auth.uid())
      AND r.can_view_all_drafts = true
  );
$$;

-- Políticas de escrita em organization_roles (agora que can_manage_org_hierarchy existe)
DROP POLICY IF EXISTS "Hierarchy managers can manage organization roles" ON public.organization_roles;
CREATE POLICY "Hierarchy managers can manage organization roles"
  ON public.organization_roles
  FOR ALL
  TO authenticated
  USING (public.can_manage_org_hierarchy(organization_id))
  WITH CHECK (public.can_manage_org_hierarchy(organization_id));

-- ============================================================================
-- 4. TRIGGERS DE SINCRONIZAÇÃO org_role, PROTEÇÃO DE OWNER & AUTO-SUCESSÃO
-- ============================================================================

-- Trigger 01 (ordem alfabética antes de trg_protect_org_member_privileges):
-- Sincroniza org_role <-> role_id automaticamente no Postgres
CREATE OR REPLACE FUNCTION public.sync_member_org_role_from_hierarchy()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_level INT;
  v_org_owner UUID;
  v_fallback_role_id UUID;
BEGIN
  SELECT owner_user_id INTO v_org_owner
  FROM public.organizations
  WHERE id = NEW.organization_id;

  -- Owner vigente sempre é admin
  IF NEW.user_id IS NOT NULL AND v_org_owner IS NOT NULL AND NEW.user_id = v_org_owner THEN
    NEW.org_role := 'admin';
    IF NEW.role_id IS NULL THEN
      SELECT id INTO NEW.role_id
      FROM public.organization_roles
      WHERE organization_id = NEW.organization_id AND slug = 'director'
      LIMIT 1;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.role_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.role_id IS DISTINCT FROM OLD.role_id) THEN
    SELECT hierarchy_level INTO v_level
    FROM public.organization_roles
    WHERE id = NEW.role_id AND organization_id = NEW.organization_id;

    IF v_level IS NOT NULL THEN
      IF v_level >= 100 THEN
        NEW.org_role := 'admin';
      ELSIF v_level <= 10 THEN
        NEW.org_role := 'guest';
      ELSE
        NEW.org_role := 'member';
      END IF;
    END IF;
  ELSIF NEW.role_id IS NULL THEN
    SELECT id INTO v_fallback_role_id
    FROM public.organization_roles
    WHERE organization_id = NEW.organization_id
      AND slug = CASE
        WHEN NEW.org_role = 'admin' THEN 'director'
        WHEN NEW.org_role = 'guest' THEN 'guest'
        ELSE 'member'
      END
    LIMIT 1;

    IF v_fallback_role_id IS NOT NULL THEN
      NEW.role_id := v_fallback_role_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_01_sync_member_org_role_from_hierarchy ON public.organization_members;
CREATE TRIGGER trg_01_sync_member_org_role_from_hierarchy
  BEFORE INSERT OR UPDATE OF role_id, org_role ON public.organization_members
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_member_org_role_from_hierarchy();

-- Proteção estrita de privilégios de membros e proteção ao Owner atual
CREATE OR REPLACE FUNCTION public.protect_org_member_privileges()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
  v_org_owner UUID;
BEGIN
  SELECT owner_user_id INTO v_org_owner
  FROM public.organizations
  WHERE id = OLD.organization_id;

  -- Impede rebaixamento do Owner atual (exceto via RPC/service_role ou quando owner mudou)
  IF v_org_owner IS NOT NULL
     AND OLD.user_id IS NOT NULL
     AND OLD.user_id = v_org_owner
     AND NEW.org_role IS DISTINCT FROM 'admin'
     AND current_setting('role', true) <> 'service_role'
     AND v_jwt_role <> 'service_role'
     AND current_setting('app.internal_ownership_transfer', true) <> '1' THEN
    RAISE EXCEPTION 'O Responsável Máximo da organização não pode ser rebaixado antes de transferir a titularidade.';
  END IF;

  IF current_setting('role', true) = 'service_role'
     OR v_jwt_role = 'service_role'
     OR (SELECT auth.uid()) IS NULL
     OR (current_setting('app.internal_role_cascade', true) = '1' AND pg_trigger_depth() > 1)
     OR (current_setting('app.internal_ownership_transfer', true) = '1' AND pg_trigger_depth() > 1)
     OR public.is_org_owner(OLD.organization_id)
     OR public.can_manage_org_hierarchy(OLD.organization_id)
     OR public.is_org_admin(OLD.organization_id) THEN
    RETURN NEW;
  END IF;

  IF NEW.org_role IS DISTINCT FROM OLD.org_role
     OR NEW.role_id IS DISTINCT FROM OLD.role_id
     OR NEW.can_upload_org_vault IS DISTINCT FROM OLD.can_upload_org_vault
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Sem permissão para alterar privilégios, cargo ou vínculo de membro da organização.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_org_member_privileges ON public.organization_members;
CREATE TRIGGER trg_protect_org_member_privileges
  BEFORE UPDATE ON public.organization_members
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_org_member_privileges();

-- Cascata automática quando o hierarchy_level de um cargo é alterado
CREATE OR REPLACE FUNCTION public.cascade_role_level_to_members()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_owner UUID;
BEGIN
  IF NEW.hierarchy_level IS NOT DISTINCT FROM OLD.hierarchy_level THEN
    RETURN NEW;
  END IF;

  SELECT owner_user_id INTO v_org_owner
  FROM public.organizations
  WHERE id = NEW.organization_id;

  PERFORM set_config('app.internal_role_cascade', '1', true);

  UPDATE public.organization_members om
  SET org_role = CASE
    WHEN v_org_owner IS NOT NULL AND om.user_id = v_org_owner THEN 'admin'
    WHEN NEW.hierarchy_level >= 100 THEN 'admin'
    WHEN NEW.hierarchy_level <= 10 THEN 'guest'
    ELSE 'member'
  END
  WHERE om.role_id = NEW.id;

  PERFORM set_config('app.internal_role_cascade', '0', true);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cascade_role_level_to_members ON public.organization_roles;
CREATE TRIGGER trg_cascade_role_level_to_members
  AFTER UPDATE OF hierarchy_level ON public.organization_roles
  FOR EACH ROW
  EXECUTE FUNCTION public.cascade_role_level_to_members();

-- Impede remoção direta do membro que é Owner atual enquanto sua conta auth.users existir
CREATE OR REPLACE FUNCTION public.protect_org_owner_member_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
  v_org_owner UUID;
BEGIN
  IF current_setting('role', true) = 'service_role' OR v_jwt_role = 'service_role' THEN
    RETURN OLD;
  END IF;

  SELECT owner_user_id INTO v_org_owner
  FROM public.organizations
  WHERE id = OLD.organization_id;

  IF v_org_owner IS NOT NULL
     AND OLD.user_id IS NOT NULL
     AND OLD.user_id = v_org_owner
     AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.user_id) THEN
    RAISE EXCEPTION 'Transfira a titularidade da organização antes de remover o Responsável Máximo.';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_org_owner_member_delete ON public.organization_members;
CREATE TRIGGER trg_protect_org_owner_member_delete
  BEFORE DELETE ON public.organization_members
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_org_owner_member_delete();

-- Auto-sucessão segura se a conta do Owner for excluída no auth.users (ON DELETE SET NULL)
-- Garantia 3: filtra explicitamente user_id IS NOT NULL AND user_id <> OLD.owner_user_id
CREATE OR REPLACE FUNCTION public.handle_org_owner_auto_succession()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_successor_user_id UUID;
  v_director_role_id UUID;
BEGIN
  IF OLD.owner_user_id IS NOT NULL AND NEW.owner_user_id IS NULL THEN
    SELECT om.user_id INTO v_successor_user_id
    FROM public.organization_members om
    LEFT JOIN public.organization_roles r ON r.id = om.role_id
    JOIN auth.users u ON u.id = om.user_id
    WHERE om.organization_id = NEW.id
      AND om.user_id IS NOT NULL
      AND om.user_id <> OLD.owner_user_id
      AND om.is_placeholder = false
    ORDER BY
      COALESCE(r.hierarchy_level, CASE WHEN om.org_role = 'admin' THEN 100 WHEN om.org_role = 'guest' THEN 10 ELSE 20 END) DESC,
      om.created_at ASC,
      om.id ASC
    LIMIT 1;

    IF v_successor_user_id IS NOT NULL THEN
      SELECT id INTO v_director_role_id
      FROM public.organization_roles
      WHERE organization_id = NEW.id AND slug = 'director'
      LIMIT 1;

      PERFORM set_config('app.internal_ownership_transfer', '1', true);

      UPDATE public.organizations
      SET
        owner_user_id = v_successor_user_id,
        ownership_transferred_at = timezone('utc'::text, now())
      WHERE id = NEW.id;

      UPDATE public.organization_members
      SET
        org_role = 'admin',
        role_id = COALESCE(v_director_role_id, role_id)
      WHERE organization_id = NEW.id
        AND user_id = v_successor_user_id;

      INSERT INTO public.organization_ownership_audit (
        organization_id, previous_owner_user_id, new_owner_user_id, transferred_by, reason
      ) VALUES (
        NEW.id, OLD.owner_user_id, v_successor_user_id, NULL, 'auto_succession_on_owner_delete'
      );

      PERFORM set_config('app.internal_ownership_transfer', '0', true);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_succession_on_owner_delete ON public.organizations;
CREATE TRIGGER trg_auto_succession_on_owner_delete
  AFTER UPDATE OF owner_user_id ON public.organizations
  FOR EACH ROW
  WHEN (OLD.owner_user_id IS NOT NULL AND NEW.owner_user_id IS NULL AND pg_trigger_depth() <= 1)
  EXECUTE FUNCTION public.handle_org_owner_auto_succession();

-- Atualiza create_new_organization para definir owner_user_id + cargos padrão
CREATE OR REPLACE FUNCTION public.create_new_organization(
  p_name TEXT,
  p_slug TEXT DEFAULT NULL,
  p_description TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := (SELECT auth.uid());
  v_clean_name TEXT := trim(COALESCE(p_name, ''));
  v_clean_slug TEXT := lower(trim(COALESCE(p_slug, '')));
  v_org public.organizations%ROWTYPE;
  v_user_name TEXT;
  v_user_email TEXT;
  v_director_role_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Autenticação necessária para criar organização.';
  END IF;
  IF v_clean_name = '' THEN
    RAISE EXCEPTION 'Nome da organização é obrigatório.';
  END IF;
  IF v_clean_slug = '' THEN
    v_clean_slug := lower(regexp_replace(v_clean_name, '[^a-zA-Z0-9]+', '-', 'g'));
  END IF;
  v_clean_slug := trim(both '-' from v_clean_slug);

  INSERT INTO public.organizations (
    name, slug, description, created_by, owner_user_id, storage_quota_bytes, storage_used_bytes, storage_policy
  ) VALUES (
    v_clean_name, v_clean_slug, p_description, v_user_id, v_user_id, 53687091200, 0, 'admin_or_permitted'
  )
  RETURNING * INTO v_org;

  PERFORM public.seed_default_organization_roles(v_org.id);

  SELECT id INTO v_director_role_id
  FROM public.organization_roles
  WHERE organization_id = v_org.id AND slug = 'director'
  LIMIT 1;

  SELECT COALESCE(raw_user_meta_data->>'full_name', email), email
  INTO v_user_name, v_user_email
  FROM auth.users WHERE id = v_user_id;

  INSERT INTO public.organization_members (
    organization_id, user_id, full_name, email, org_role, role_id, can_upload_org_vault, cognitive_capacity
  ) VALUES (
    v_org.id, v_user_id, COALESCE(v_user_name, 'Owner'), v_user_email, 'admin', v_director_role_id, true, 'normal'
  );

  INSERT INTO public.organization_subteams (organization_id, name, color)
  VALUES
    (v_org.id, 'Coordenação', '#9D4EDD'),
    (v_org.id, 'Comunicação', '#06B6D4'),
    (v_org.id, 'Pesquisa', '#10B981')
  ON CONFLICT (organization_id, name) DO NOTHING;

  INSERT INTO public.organization_ownership_audit (
    organization_id, previous_owner_user_id, new_owner_user_id, transferred_by, reason
  ) VALUES (
    v_org.id, NULL, v_user_id, v_user_id, 'organization_created'
  );

  RETURN to_jsonb(v_org);
END;
$$;

-- RPC de Transferência de Titularidade (Owner -> novo membro ativo; antigo Owner -> Diretor Nv. 100)
CREATE OR REPLACE FUNCTION public.transfer_organization_ownership(
  p_org_id UUID,
  p_new_owner_member_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := (SELECT auth.uid());
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
  v_org public.organizations%ROWTYPE;
  v_target public.organization_members%ROWTYPE;
  v_director_role_id UUID;
  v_now TIMESTAMPTZ := timezone('utc'::text, now());
BEGIN
  SELECT * INTO v_org FROM public.organizations WHERE id = p_org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Organização não encontrada.';
  END IF;

  IF NOT (
    current_setting('role', true) = 'service_role'
    OR v_jwt_role = 'service_role'
    OR (v_caller_id IS NOT NULL AND v_org.owner_user_id = v_caller_id)
    OR (v_org.owner_user_id IS NULL AND public.is_org_admin(p_org_id))
  ) THEN
    RAISE EXCEPTION 'Somente o Responsável Máximo atual pode transferir a titularidade da organização.';
  END IF;

  SELECT * INTO v_target
  FROM public.organization_members
  WHERE id = p_new_owner_member_id
    AND organization_id = p_org_id;

  IF NOT FOUND OR v_target.user_id IS NULL OR v_target.is_placeholder THEN
    RAISE EXCEPTION 'O destinatário deve ser um membro ativo com conta vinculada nesta organização.';
  END IF;

  IF v_org.owner_user_id IS NOT NULL AND v_target.user_id = v_org.owner_user_id THEN
    RAISE EXCEPTION 'Este membro já é o Responsável Máximo atual.';
  END IF;

  PERFORM public.seed_default_organization_roles(p_org_id);
  SELECT id INTO v_director_role_id
  FROM public.organization_roles
  WHERE organization_id = p_org_id AND slug = 'director'
  LIMIT 1;

  PERFORM set_config('app.internal_ownership_transfer', '1', true);

  UPDATE public.organizations
  SET
    owner_user_id = v_target.user_id,
    ownership_transferred_at = v_now,
    updated_at = v_now
  WHERE id = p_org_id;

  -- Promove novo Owner para admin/director
  UPDATE public.organization_members
  SET
    org_role = 'admin',
    role_id = COALESCE(v_director_role_id, role_id),
    updated_at = v_now
  WHERE id = v_target.id;

  -- Antigo Owner passa automaticamente para Diretor/Admin (Nv. 100) (P5-A)
  IF v_org.owner_user_id IS NOT NULL THEN
    UPDATE public.organization_members
    SET
      org_role = 'admin',
      role_id = COALESCE(v_director_role_id, role_id),
      updated_at = v_now
    WHERE organization_id = p_org_id
      AND user_id = v_org.owner_user_id;
  END IF;

  INSERT INTO public.organization_ownership_audit (
    organization_id, previous_owner_user_id, new_owner_user_id, transferred_by, reason
  ) VALUES (
    p_org_id, v_org.owner_user_id, v_target.user_id, v_caller_id, NULLIF(trim(COALESCE(p_reason, '')), '')
  );

  PERFORM set_config('app.internal_ownership_transfer', '0', true);

  RETURN jsonb_build_object(
    'ok', true,
    'organization_id', p_org_id,
    'previous_owner_user_id', v_org.owner_user_id,
    'new_owner_user_id', v_target.user_id,
    'transferred_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.transfer_organization_ownership(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transfer_organization_ownership(UUID, UUID, TEXT) TO authenticated, service_role;

-- ============================================================================
-- 5. RASCUNHOS PRÉ-ENVIO (3 SLOTS POR ORG) & FEEDBACK PRIVADO ISOLADO
-- ============================================================================

ALTER TABLE public.studio_draft_versions
  ADD COLUMN IF NOT EXISTS draft_kind TEXT NOT NULL DEFAULT 'visual'
  CHECK (draft_kind IN ('visual', 'project'));

-- Remove policy aberta antiga para membros comuns e garante idempotência
DROP POLICY IF EXISTS "Org members can view org drafts" ON public.studio_draft_versions;
DROP POLICY IF EXISTS "Usuários gerenciam seus próprios rascunhos de studio" ON public.studio_draft_versions;
DROP POLICY IF EXISTS "Author manages own studio drafts" ON public.studio_draft_versions;
DROP POLICY IF EXISTS "Supervisors can view org member drafts" ON public.studio_draft_versions;

CREATE POLICY "Author manages own studio drafts"
  ON public.studio_draft_versions
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "Supervisors can view org member drafts"
  ON public.studio_draft_versions
  FOR SELECT
  TO authenticated
  USING (
    org_id IS NOT NULL
    AND public.can_view_org_member_drafts(org_id)
  );

CREATE TABLE IF NOT EXISTS public.studio_draft_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_id UUID NOT NULL REFERENCES public.studio_draft_versions(id) ON DELETE CASCADE,
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  body_markdown TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_studio_draft_feedback_draft
  ON public.studio_draft_feedback (draft_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_studio_draft_feedback_org
  ON public.studio_draft_feedback (organization_id);
CREATE INDEX IF NOT EXISTS idx_studio_draft_feedback_author
  ON public.studio_draft_feedback (author_id);

ALTER TABLE public.studio_draft_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Author and supervisors read draft feedback" ON public.studio_draft_feedback;
CREATE POLICY "Author and supervisors read draft feedback"
  ON public.studio_draft_feedback
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.studio_draft_versions d
      WHERE d.id = studio_draft_feedback.draft_id
        AND d.user_id = (SELECT auth.uid())
    )
    OR public.can_view_org_member_drafts(organization_id)
  );

DROP POLICY IF EXISTS "Supervisors create draft feedback" ON public.studio_draft_feedback;
CREATE POLICY "Supervisors create draft feedback"
  ON public.studio_draft_feedback
  FOR INSERT
  TO authenticated
  WITH CHECK (
    author_id = (SELECT auth.uid())
    AND public.can_view_org_member_drafts(organization_id)
  );

DROP POLICY IF EXISTS "Draft author marks feedback read" ON public.studio_draft_feedback;
CREATE POLICY "Draft author marks feedback read"
  ON public.studio_draft_feedback
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.studio_draft_versions d
      WHERE d.id = studio_draft_feedback.draft_id
        AND d.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.studio_draft_versions d
      WHERE d.id = studio_draft_feedback.draft_id
        AND d.user_id = (SELECT auth.uid())
    )
  );

-- ============================================================================
-- 6. PROJETOS DO STUDIO, DOCUMENTOS, BRANCHES, COMMITS, COMENTÁRIOS & LOGS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.studio_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  subteam_id UUID REFERENCES public.organization_subteams(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  owner_member_id UUID REFERENCES public.organization_members(id) ON DELETE SET NULL,
  script_approver_member_id UUID REFERENCES public.organization_members(id) ON DELETE SET NULL,
  visual_approver_member_id UUID REFERENCES public.organization_members(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  summary TEXT,
  project_type TEXT NOT NULL DEFAULT 'post' CHECK (project_type IN ('post', 'roteiro', 'campanha', 'proposta')),
  phase TEXT NOT NULL DEFAULT 'sugestao' CHECK (phase IN ('sugestao', 'elaboracao', 'criacao', 'revisao', 'aprovado', 'arquivado')),
  archived_from_phase TEXT CHECK (archived_from_phase IN ('sugestao', 'elaboracao', 'criacao', 'revisao', 'aprovado')),
  skip_phases TEXT[] NOT NULL DEFAULT '{}'::text[],
  objectives_markdown TEXT NOT NULL DEFAULT '',
  methodology_markdown TEXT NOT NULL DEFAULT '',
  target_audience TEXT,
  tags TEXT[] NOT NULL DEFAULT '{}'::text[],
  canvas_aspect_ratio TEXT NOT NULL DEFAULT '1:1',
  canvas_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  canvas_version INT NOT NULL DEFAULT 1,
  script_approved_at TIMESTAMPTZ,
  script_approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  final_approved_at TIMESTAMPTZ,
  final_approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  linked_task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  linked_goal_id UUID REFERENCES public.organization_goals(id) ON DELETE SET NULL,
  source_request_id UUID REFERENCES public.organization_requests(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_studio_projects_org_phase
  ON public.studio_projects (organization_id, phase, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_studio_projects_subteam
  ON public.studio_projects (subteam_id);
CREATE INDEX IF NOT EXISTS idx_studio_projects_created_by
  ON public.studio_projects (created_by);
CREATE INDEX IF NOT EXISTS idx_studio_projects_owner_member
  ON public.studio_projects (owner_member_id);
CREATE INDEX IF NOT EXISTS idx_studio_projects_script_approver
  ON public.studio_projects (script_approver_member_id);
CREATE INDEX IF NOT EXISTS idx_studio_projects_visual_approver
  ON public.studio_projects (visual_approver_member_id);
CREATE INDEX IF NOT EXISTS idx_studio_projects_linked_task
  ON public.studio_projects (linked_task_id);
CREATE INDEX IF NOT EXISTS idx_studio_projects_linked_goal
  ON public.studio_projects (linked_goal_id);
CREATE INDEX IF NOT EXISTS idx_studio_projects_source_req
  ON public.studio_projects (source_request_id);

-- Documentos (sem FK circular main_branch_id)
CREATE TABLE IF NOT EXISTS public.studio_project_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.studio_projects(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  doc_kind TEXT NOT NULL DEFAULT 'roteiro' CHECK (doc_kind IN ('proposta', 'roteiro', 'legenda', 'notas')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT uq_studio_doc_project_path UNIQUE (project_id, file_path)
);

CREATE INDEX IF NOT EXISTS idx_studio_project_docs_project
  ON public.studio_project_documents (project_id);
CREATE INDEX IF NOT EXISTS idx_studio_project_docs_created_by
  ON public.studio_project_documents (created_by);

-- Branches (1 main por documento via índice parcial; FKs de commit são NULLABLE + DEFERRABLE)
CREATE TABLE IF NOT EXISTS public.studio_document_branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.studio_project_documents(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.studio_projects(id) ON DELETE CASCADE,
  branch_name TEXT NOT NULL,
  is_main BOOLEAN NOT NULL DEFAULT false,
  base_commit_id UUID,
  head_commit_id UUID,
  current_content TEXT NOT NULL DEFAULT '',
  current_version INT NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'merged', 'archived', 'deleted')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_doc_single_main_branch
  ON public.studio_document_branches (document_id)
  WHERE is_main = true AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_doc_branch_name_active
  ON public.studio_document_branches (document_id, branch_name)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_studio_branches_document
  ON public.studio_document_branches (document_id, status);
CREATE INDEX IF NOT EXISTS idx_studio_branches_project
  ON public.studio_document_branches (project_id);
CREATE INDEX IF NOT EXISTS idx_studio_branches_created_by
  ON public.studio_document_branches (created_by);

-- Commits imutáveis (sem FK circular public_comment_id)
CREATE TABLE IF NOT EXISTS public.studio_document_commits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.studio_project_documents(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.studio_document_branches(id) ON DELETE CASCADE,
  parent_commit_id UUID REFERENCES public.studio_document_commits(id) ON DELETE SET NULL,
  merged_from_branch_id UUID REFERENCES public.studio_document_branches(id) ON DELETE SET NULL,
  version_number INT NOT NULL,
  content TEXT NOT NULL,
  commit_message TEXT NOT NULL,
  author_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approval_status TEXT NOT NULL DEFAULT 'auto_accepted' CHECK (approval_status IN ('auto_accepted', 'pending_review', 'approved', 'rejected')),
  reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT uq_studio_commit_branch_version UNIQUE (branch_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_studio_commits_document
  ON public.studio_document_commits (document_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_studio_commits_branch
  ON public.studio_document_commits (branch_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_studio_commits_author
  ON public.studio_document_commits (author_id);
CREATE INDEX IF NOT EXISTS idx_studio_commits_pending
  ON public.studio_document_commits (approval_status)
  WHERE approval_status = 'pending_review';

-- Adiciona FKs DEFERRABLE INITIALLY DEFERRED de branches para commits
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_studio_branch_base_commit'
  ) THEN
    ALTER TABLE public.studio_document_branches
      ADD CONSTRAINT fk_studio_branch_base_commit
      FOREIGN KEY (base_commit_id) REFERENCES public.studio_document_commits(id)
      ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_studio_branch_head_commit'
  ) THEN
    ALTER TABLE public.studio_document_branches
      ADD CONSTRAINT fk_studio_branch_head_commit
      FOREIGN KEY (head_commit_id) REFERENCES public.studio_document_commits(id)
      ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_studio_branches_base_commit
  ON public.studio_document_branches (base_commit_id);
CREATE INDEX IF NOT EXISTS idx_studio_branches_head_commit
  ON public.studio_document_branches (head_commit_id);

-- Comentários, Sugestões Inline, Pins no Canvas & Reviews de Commits Pós-Aprovação
CREATE TABLE IF NOT EXISTS public.studio_project_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.studio_projects(id) ON DELETE CASCADE,
  document_id UUID REFERENCES public.studio_project_documents(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.studio_document_branches(id) ON DELETE CASCADE,
  commit_id UUID REFERENCES public.studio_document_commits(id) ON DELETE CASCADE,
  parent_comment_id UUID REFERENCES public.studio_project_comments(id) ON DELETE CASCADE,
  anchor_type TEXT NOT NULL CHECK (anchor_type IN ('project', 'document_line', 'branch_line', 'commit_review', 'canvas_pin')),
  line_start INT,
  line_end INT,
  quoted_text TEXT,
  suggested_replacement TEXT,
  canvas_slide_id TEXT,
  canvas_x REAL,
  canvas_y REAL,
  body_markdown TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  author_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_commit_review_comment
  ON public.studio_project_comments (commit_id)
  WHERE anchor_type = 'commit_review' AND commit_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_studio_comments_project
  ON public.studio_project_comments (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_studio_comments_document
  ON public.studio_project_comments (document_id);
CREATE INDEX IF NOT EXISTS idx_studio_comments_branch
  ON public.studio_project_comments (branch_id);
CREATE INDEX IF NOT EXISTS idx_studio_comments_commit
  ON public.studio_project_comments (commit_id);
CREATE INDEX IF NOT EXISTS idx_studio_comments_parent
  ON public.studio_project_comments (parent_comment_id);
CREATE INDEX IF NOT EXISTS idx_studio_comments_author
  ON public.studio_project_comments (author_id);

-- Registro auditável de homologações por gate
CREATE TABLE IF NOT EXISTS public.studio_project_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.studio_projects(id) ON DELETE CASCADE,
  gate TEXT NOT NULL CHECK (gate IN ('sugestao', 'roteiro', 'criacao', 'final', 'post_approval_commit')),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'changes_requested', 'rejected')),
  decided_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  approver_role_snapshot TEXT,
  notes_markdown TEXT,
  commit_snapshot_id UUID REFERENCES public.studio_document_commits(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_studio_approvals_project
  ON public.studio_project_approvals (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_studio_approvals_decided_by
  ON public.studio_project_approvals (decided_by);

-- Auditoria de Publicações & Overrides (P7-A)
CREATE TABLE IF NOT EXISTS public.studio_publish_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID REFERENCES public.studio_projects(id) ON DELETE SET NULL,
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  target TEXT NOT NULL CHECK (target IN ('org_vault_prontos', 'org_vault_modelos', 'hub_feed')),
  project_phase_snapshot TEXT,
  was_approved BOOLEAN NOT NULL,
  was_override BOOLEAN NOT NULL DEFAULT false,
  override_reason TEXT,
  published_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  vault_relative_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_studio_publish_audit_org
  ON public.studio_publish_audit_log (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_studio_publish_audit_project
  ON public.studio_publish_audit_log (project_id);
CREATE INDEX IF NOT EXISTS idx_studio_publish_audit_user
  ON public.studio_publish_audit_log (published_by);

-- ============================================================================
-- 7. FUNÇÕES DE ALÇADA & TRIGGERS DE BLINDAGEM DO STUDIO
-- ============================================================================

-- Matriz exata de precedência (Seção 3.4 do Plano V2)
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

  -- Impede enumeração de permissões de terceiros via RPC por usuários authenticated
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

  -- Topo absoluto: Owner ou Admin (Nv. 100)
  IF (v_org_owner IS NOT NULL AND v_org_owner = p_user_id)
     OR v_member.org_role = 'admin'
     OR COALESCE(v_role.hierarchy_level, 0) >= 100 THEN
    RETURN true;
  END IF;

  -- Aprovador específico designado no projeto substitui fallback genérico
  IF p_gate = 'roteiro' AND v_proj.script_approver_member_id IS NOT NULL THEN
    RETURN v_member.id = v_proj.script_approver_member_id;
  END IF;

  IF p_gate IN ('criacao', 'final', 'post_approval_commit') AND v_proj.visual_approver_member_id IS NOT NULL THEN
    RETURN v_member.id = v_proj.visual_approver_member_id;
  END IF;

  -- Fallback por Subequipe e Cargo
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

  -- Impede enumeração de permissões de terceiros via RPC por usuários authenticated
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

-- Trigger de proteção da máquina de estados e aprovações em studio_projects
CREATE OR REPLACE FUNCTION public.protect_studio_project_approval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
BEGIN
  IF current_setting('role', true) = 'service_role' OR v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  -- Bloqueia edição visual do Canvas quando projeto já está aprovado (exceto ao reabrir)
  IF OLD.phase = 'aprovado' AND NEW.phase = 'aprovado' THEN
    IF NEW.canvas_payload IS DISTINCT FROM OLD.canvas_payload
       OR NEW.canvas_aspect_ratio IS DISTINCT FROM OLD.canvas_aspect_ratio
       OR NEW.canvas_version IS DISTINCT FROM OLD.canvas_version THEN
      RAISE EXCEPTION 'Canvas travado após aprovação final. Reabra o projeto para editar slides.';
    END IF;
  END IF;

  -- Protege selo de roteiro
  IF NEW.script_approved_at IS NOT NULL AND OLD.script_approved_at IS NULL THEN
    IF NOT public.can_approve_studio_gate(NEW.id, 'roteiro') THEN
      RAISE EXCEPTION 'Sem alçada hierárquica para aprovar o roteiro deste projeto.';
    END IF;
  END IF;

  -- Protege aprovação final
  IF (NEW.phase = 'aprovado' AND OLD.phase <> 'aprovado')
     OR (NEW.final_approved_at IS NOT NULL AND OLD.final_approved_at IS NULL) THEN
    IF NOT public.can_approve_studio_gate(NEW.id, 'final') THEN
      RAISE EXCEPTION 'Apenas o responsável autorizado pode homologar o projeto final.';
    END IF;
    IF NEW.final_approved_at IS NULL THEN
      NEW.final_approved_at := timezone('utc'::text, now());
    END IF;
    IF NEW.final_approved_by IS NULL THEN
      NEW.final_approved_by := (SELECT auth.uid());
    END IF;
  END IF;

  -- Reabrir projeto aprovado exige alçada final e reseta final_approved_*
  IF OLD.phase = 'aprovado' AND NEW.phase IN ('revisao', 'criacao', 'elaboracao', 'sugestao') THEN
    IF NOT public.can_approve_studio_gate(NEW.id, 'final') THEN
      RAISE EXCEPTION 'Sem alçada para reabrir projeto já aprovado.';
    END IF;
    NEW.final_approved_at := NULL;
    NEW.final_approved_by := NULL;
  END IF;

  -- Regressão para elaboracao reseta script_approved_* automaticamente
  IF NEW.phase = 'elaboracao' AND OLD.phase IN ('criacao', 'revisao', 'aprovado') THEN
    NEW.script_approved_at := NULL;
    NEW.script_approved_by := NULL;
  END IF;

  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_studio_project_approval ON public.studio_projects;
CREATE TRIGGER trg_protect_studio_project_approval
  BEFORE UPDATE ON public.studio_projects
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_studio_project_approval();

-- Trigger protegendo inserção de aprovações formais
CREATE OR REPLACE FUNCTION public.protect_studio_approval_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
BEGIN
  IF current_setting('role', true) = 'service_role' OR v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.decision IN ('approved', 'rejected', 'changes_requested') THEN
    IF NOT public.can_approve_studio_gate(NEW.project_id, NEW.gate, NEW.decided_by) THEN
      RAISE EXCEPTION 'Sem alçada hierárquica para registrar decisão no gate %.', NEW.gate;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_studio_approval_insert ON public.studio_project_approvals;
CREATE TRIGGER trg_protect_studio_approval_insert
  BEFORE INSERT ON public.studio_project_approvals
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_studio_approval_insert();

-- Trigger garantindo que branch não-open (merged/archived/deleted) é somente leitura
CREATE OR REPLACE FUNCTION public.protect_non_open_branch_writes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status TEXT;
BEGIN
  IF TG_TABLE_NAME = 'studio_document_commits' THEN
    SELECT status INTO v_status FROM public.studio_document_branches WHERE id = NEW.branch_id;
    IF v_status IS DISTINCT FROM 'open' THEN
      RAISE EXCEPTION 'Não é permitido criar commits em branch com status % (somente leitura).', COALESCE(v_status, 'desconhecido');
    END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'studio_document_branches' THEN
    IF OLD.status <> 'open' AND NEW.current_content IS DISTINCT FROM OLD.current_content THEN
      RAISE EXCEPTION 'Branch % está bloqueada como somente leitura.', OLD.status;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_non_open_branch_commits ON public.studio_document_commits;
CREATE TRIGGER trg_protect_non_open_branch_commits
  BEFORE INSERT ON public.studio_document_commits
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_non_open_branch_writes();

DROP TRIGGER IF EXISTS trg_protect_non_open_branch_updates ON public.studio_document_branches;
CREATE TRIGGER trg_protect_non_open_branch_updates
  BEFORE UPDATE OF current_content ON public.studio_document_branches
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_non_open_branch_writes();

-- Trigger protegendo branch main e exclusão lógica
CREATE OR REPLACE FUNCTION public.protect_main_branch_and_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
BEGIN
  IF current_setting('role', true) = 'service_role' OR v_jwt_role = 'service_role' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.is_main THEN
      RAISE EXCEPTION 'A branch principal main não pode ser excluída.';
    END IF;
    IF NOT public.can_manage_studio_branch(OLD.id, 'delete') THEN
      RAISE EXCEPTION 'Sem permissão para excluir esta branch.';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.is_main IS DISTINCT FROM OLD.is_main THEN
    RAISE EXCEPTION 'Não é permitido alterar a propriedade is_main de uma branch.';
  END IF;

  IF (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL)
     OR (NEW.status = 'deleted' AND OLD.status <> 'deleted') THEN
    IF OLD.is_main THEN
      RAISE EXCEPTION 'A branch principal main não pode ser excluída.';
    END IF;
    IF NOT public.can_manage_studio_branch(OLD.id, 'delete') THEN
      RAISE EXCEPTION 'Sem permissão para excluir esta branch.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_main_branch_and_delete ON public.studio_document_branches;
CREATE TRIGGER trg_protect_main_branch_and_delete
  BEFORE UPDATE OR DELETE ON public.studio_document_branches
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_main_branch_and_delete();

-- Trigger protegendo aprovação/rejeição de commits pós-aprovação
CREATE OR REPLACE FUNCTION public.protect_commit_approval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_project_id UUID;
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
BEGIN
  IF current_setting('role', true) = 'service_role' OR v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.approval_status IS DISTINCT FROM OLD.approval_status
     AND NEW.approval_status IN ('approved', 'rejected') THEN
    SELECT project_id INTO v_project_id
    FROM public.studio_project_documents
    WHERE id = NEW.document_id;

    IF NOT public.can_approve_studio_gate(v_project_id, 'post_approval_commit') THEN
      RAISE EXCEPTION 'Apenas o responsável autorizado pode aprovar ou rejeitar commits pós-aprovação.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_commit_approval ON public.studio_document_commits;
CREATE TRIGGER trg_protect_commit_approval
  BEFORE UPDATE OF approval_status ON public.studio_document_commits
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_commit_approval();

-- Trigger protegendo overrides de publicação P7-A
CREATE OR REPLACE FUNCTION public.protect_studio_publish_override()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
BEGIN
  IF current_setting('role', true) = 'service_role' OR v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF NEW.was_override = true OR NEW.was_approved = false THEN
    IF NOT (public.is_org_owner(NEW.organization_id) OR public.is_org_admin(NEW.organization_id)) THEN
      RAISE EXCEPTION 'Publicação antes da aprovação é restrita a Owner/Admin da organização.';
    END IF;
    IF length(trim(COALESCE(NEW.override_reason, ''))) < 5 THEN
      RAISE EXCEPTION 'Override de publicação exige justificativa com ao menos 5 caracteres.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_studio_publish_override ON public.studio_publish_audit_log;
CREATE TRIGGER trg_protect_studio_publish_override
  BEFORE INSERT ON public.studio_publish_audit_log
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_studio_publish_override();

-- ============================================================================
-- 8. POLÍTICAS RLS DE PROJETOS, DOCUMENTOS, BRANCHES, COMMITS, COMENTÁRIOS & LOG
-- ============================================================================

ALTER TABLE public.studio_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_project_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_document_branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_document_commits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_project_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_project_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_publish_audit_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Org members access studio projects" ON public.studio_projects;
CREATE POLICY "Org members access studio projects"
  ON public.studio_projects
  FOR ALL
  TO authenticated
  USING (public.is_org_member(organization_id))
  WITH CHECK (public.is_org_member(organization_id));

DROP POLICY IF EXISTS "Org members access studio project documents" ON public.studio_project_documents;
CREATE POLICY "Org members access studio project documents"
  ON public.studio_project_documents
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_project_documents.project_id
        AND public.is_org_member(p.organization_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_project_documents.project_id
        AND public.is_org_member(p.organization_id)
    )
  );

DROP POLICY IF EXISTS "Org members access studio branches" ON public.studio_document_branches;
CREATE POLICY "Org members access studio branches"
  ON public.studio_document_branches
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_document_branches.project_id
        AND public.is_org_member(p.organization_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_document_branches.project_id
        AND public.is_org_member(p.organization_id)
    )
  );

DROP POLICY IF EXISTS "Org members access studio commits" ON public.studio_document_commits;
CREATE POLICY "Org members access studio commits"
  ON public.studio_document_commits
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.studio_project_documents d
      JOIN public.studio_projects p ON p.id = d.project_id
      WHERE d.id = studio_document_commits.document_id
        AND public.is_org_member(p.organization_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.studio_project_documents d
      JOIN public.studio_projects p ON p.id = d.project_id
      WHERE d.id = studio_document_commits.document_id
        AND public.is_org_member(p.organization_id)
    )
  );

DROP POLICY IF EXISTS "Org members access studio comments" ON public.studio_project_comments;
CREATE POLICY "Org members access studio comments"
  ON public.studio_project_comments
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_project_comments.project_id
        AND public.is_org_member(p.organization_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_project_comments.project_id
        AND public.is_org_member(p.organization_id)
    )
  );

DROP POLICY IF EXISTS "Org members read and authorized insert approvals" ON public.studio_project_approvals;
DROP POLICY IF EXISTS "Org members read approvals" ON public.studio_project_approvals;
CREATE POLICY "Org members read approvals"
  ON public.studio_project_approvals
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_project_approvals.project_id
        AND public.is_org_member(p.organization_id)
    )
  );

DROP POLICY IF EXISTS "Authorized insert approvals" ON public.studio_project_approvals;
CREATE POLICY "Authorized insert approvals"
  ON public.studio_project_approvals
  FOR INSERT
  TO authenticated
  WITH CHECK (
    decided_by = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = studio_project_approvals.project_id
        AND public.is_org_member(p.organization_id)
    )
  );

DROP POLICY IF EXISTS "Org members read publish audit log" ON public.studio_publish_audit_log;
CREATE POLICY "Org members read publish audit log"
  ON public.studio_publish_audit_log
  FOR SELECT
  TO authenticated
  USING (public.is_org_member(organization_id));

DROP POLICY IF EXISTS "Org members insert publish audit log" ON public.studio_publish_audit_log;
CREATE POLICY "Org members insert publish audit log"
  ON public.studio_publish_audit_log
  FOR INSERT
  TO authenticated
  WITH CHECK (
    published_by = (SELECT auth.uid())
    AND public.is_org_member(organization_id)
  );

COMMIT;
