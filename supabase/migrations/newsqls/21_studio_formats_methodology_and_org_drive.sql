-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- MIGRATION 21: HUB Studio 2.0 — Formatos, Metodologia, Hierarquia de Projetos,
--               Atalhos Virtuais Anti-Loop, Pedidos Cross-Subequipe,
--               Transferência Segura de Subequipes & Cooldown de Alerta Edge
-- Pré-requisito: Migration 20 (20_org_hierarchy_and_studio_projects.sql)
-- Nota: public.media_storage_mirrors já existe no Postgres do HUB LabDiv e
--       propositalmente NÃO é recriada nesta migration.
-- Garantia de segurança: ZERO UUID hardcoded em toda esta migration.
-- ============================================================================

-- ============================================================================
-- 1. ADMINISTRADORES GLOBAIS DA PLATAFORMA (ZERO UUID HARDCODED)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.app_platform_admins (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'global_admin'
    CHECK (role IN ('global_admin', 'super_admin')),
  granted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.app_platform_admins ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_platform_global_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.app_platform_admins apa
    WHERE apa.user_id = (SELECT auth.uid())
  );
$$;

DROP POLICY IF EXISTS "Platform admins read own or all admin rows" ON public.app_platform_admins;
CREATE POLICY "Platform admins read own or all admin rows"
  ON public.app_platform_admins
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.is_platform_global_admin()
  );

-- Nenhuma policy de INSERT/UPDATE/DELETE para authenticated:
-- concessão e revogação de admin global ocorrem apenas via service_role / SQL operacional.

GRANT EXECUTE ON FUNCTION public.is_platform_global_admin() TO authenticated, service_role;

-- ============================================================================
-- 2. DROP & RECRIAÇÃO DINÂMICA DE CHECK CONSTRAINTS DA MIGRATION 20
-- ============================================================================

-- 2.1 studio_projects.project_type (preserva legados + formatos Studio 2.0)
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'studio_projects'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ~* '\mproject_type\M'
  LOOP
    EXECUTE format('ALTER TABLE public.studio_projects DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.studio_projects
  ADD CONSTRAINT chk_studio_projects_project_type
  CHECK (
    project_type IN (
      'post',
      'roteiro',
      'campanha',
      'proposta',
      'texto',
      'insta_imagem',
      'insta_carrossel',
      'poster',
      'panfleto',
      'post_hub',
      'video',
      'latex'
    )
  );

-- 2.2 studio_project_comments.anchor_type (+ 'video_timestamp') & video_timestamp_sec
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'studio_project_comments'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ~* '\manchor_type\M'
  LOOP
    EXECUTE format('ALTER TABLE public.studio_project_comments DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.studio_project_comments
  ADD CONSTRAINT chk_studio_project_comments_anchor_type
  CHECK (
    anchor_type IN (
      'project',
      'document_line',
      'branch_line',
      'commit_review',
      'canvas_pin',
      'video_timestamp'
    )
  );

ALTER TABLE public.studio_project_comments
  ADD COLUMN IF NOT EXISTS video_timestamp_sec DOUBLE PRECISION;

ALTER TABLE public.studio_project_comments
  DROP CONSTRAINT IF EXISTS chk_studio_project_comments_video_ts;
ALTER TABLE public.studio_project_comments
  ADD CONSTRAINT chk_studio_project_comments_video_ts
  CHECK (video_timestamp_sec IS NULL OR video_timestamp_sec >= 0);

CREATE INDEX IF NOT EXISTS idx_studio_comments_video_ts
  ON public.studio_project_comments (project_id, video_timestamp_sec)
  WHERE anchor_type = 'video_timestamp' AND video_timestamp_sec IS NOT NULL;

-- 2.3 studio_publish_audit_log.target (+ 'org_drive_entrega')
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'studio_publish_audit_log'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ~* '\mtarget\M'
  LOOP
    EXECUTE format('ALTER TABLE public.studio_publish_audit_log DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.studio_publish_audit_log
  ADD CONSTRAINT chk_studio_publish_audit_log_target
  CHECK (
    target IN (
      'org_vault_prontos',
      'org_vault_modelos',
      'hub_feed',
      'org_drive_entrega'
    )
  );

-- ============================================================================
-- 3. EXPANSÃO DE public.studio_projects (HIERARQUIA, METODOLOGIA, VÍDEO & HUB)
-- ============================================================================

ALTER TABLE public.studio_projects
  ADD COLUMN IF NOT EXISTS parent_project_id UUID REFERENCES public.studio_projects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS derived_from_methodology_version INT,
  ADD COLUMN IF NOT EXISTS methodology_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS methodology_version INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS drive_folder_path TEXT,
  ADD COLUMN IF NOT EXISTS video_timeline_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS video_timeline_version INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS hub_post_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS hub_channel TEXT;

ALTER TABLE public.studio_projects
  DROP CONSTRAINT IF EXISTS chk_studio_projects_methodology_json_obj,
  DROP CONSTRAINT IF EXISTS chk_studio_projects_methodology_version_pos,
  DROP CONSTRAINT IF EXISTS chk_studio_projects_derived_meth_version_pos,
  DROP CONSTRAINT IF EXISTS chk_studio_projects_video_payload_obj,
  DROP CONSTRAINT IF EXISTS chk_studio_projects_video_version_pos,
  DROP CONSTRAINT IF EXISTS chk_studio_projects_hub_metadata_obj,
  DROP CONSTRAINT IF EXISTS chk_studio_projects_hub_channel,
  DROP CONSTRAINT IF EXISTS chk_studio_projects_drive_folder_safe,
  DROP CONSTRAINT IF EXISTS chk_studio_projects_no_self_parent;

ALTER TABLE public.studio_projects
  ADD CONSTRAINT chk_studio_projects_methodology_json_obj
    CHECK (jsonb_typeof(methodology_json) = 'object'),
  ADD CONSTRAINT chk_studio_projects_methodology_version_pos
    CHECK (methodology_version >= 1),
  ADD CONSTRAINT chk_studio_projects_derived_meth_version_pos
    CHECK (derived_from_methodology_version IS NULL OR derived_from_methodology_version >= 1),
  ADD CONSTRAINT chk_studio_projects_video_payload_obj
    CHECK (jsonb_typeof(video_timeline_payload) = 'object'),
  ADD CONSTRAINT chk_studio_projects_video_version_pos
    CHECK (video_timeline_version >= 1),
  ADD CONSTRAINT chk_studio_projects_hub_metadata_obj
    CHECK (jsonb_typeof(hub_post_metadata) = 'object'),
  ADD CONSTRAINT chk_studio_projects_hub_channel
    CHECK (hub_channel IS NULL OR hub_channel IN ('fluxo', 'arte', 'logs')),
  ADD CONSTRAINT chk_studio_projects_drive_folder_safe
    CHECK (
      drive_folder_path IS NULL
      OR (
        length(trim(drive_folder_path)) > 0
        AND left(drive_folder_path, 1) <> '/'
        AND position('..' IN drive_folder_path) = 0
      )
    ),
  ADD CONSTRAINT chk_studio_projects_no_self_parent
    CHECK (parent_project_id IS NULL OR parent_project_id <> id);

CREATE INDEX IF NOT EXISTS idx_studio_projects_parent
  ON public.studio_projects (parent_project_id)
  WHERE parent_project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_studio_projects_hub_channel
  ON public.studio_projects (organization_id, hub_channel)
  WHERE hub_channel IS NOT NULL;

-- 3.1 Trigger anti-ciclo (WITH RECURSIVE) e mesma-org em parent_project_id
CREATE OR REPLACE FUNCTION public.validate_studio_project_parent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_org_id UUID;
  v_parent_meth_version INT;
  v_cycle_detected BOOLEAN := false;
  v_max_depth_exceeded BOOLEAN := false;
BEGIN
  -- Impede mover organização de um projeto pai deixando filhos em outra organização
  IF TG_OP = 'UPDATE' AND NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    IF EXISTS (
      SELECT 1
      FROM public.studio_projects child
      WHERE child.parent_project_id = NEW.id
        AND child.organization_id <> NEW.organization_id
    ) THEN
      RAISE EXCEPTION 'Não é possível alterar organization_id de projeto que possui projetos derivados na organização anterior.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.parent_project_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.parent_project_id = NEW.id THEN
    RAISE EXCEPTION 'Um projeto não pode referenciar a si mesmo como parent_project_id.'
      USING ERRCODE = '23514';
  END IF;

  SELECT p.organization_id, p.methodology_version
  INTO v_parent_org_id, v_parent_meth_version
  FROM public.studio_projects p
  WHERE p.id = NEW.parent_project_id;

  IF v_parent_org_id IS NULL THEN
    RAISE EXCEPTION 'Projeto pai informado não existe.'
      USING ERRCODE = '23503';
  END IF;

  IF v_parent_org_id <> NEW.organization_id THEN
    RAISE EXCEPTION 'Projeto pai deve pertencer à mesma organização do projeto derivado.'
      USING ERRCODE = '23514';
  END IF;

  -- Verifica ciclo transitivo via WITH RECURSIVE subindo a árvore de ancestrais
  WITH RECURSIVE ancestors(id, parent_id, depth, visited) AS (
    SELECT
      p.id,
      p.parent_project_id,
      1,
      ARRAY[p.id]
    FROM public.studio_projects p
    WHERE p.id = NEW.parent_project_id
    UNION ALL
    SELECT
      parent.id,
      parent.parent_project_id,
      a.depth + 1,
      a.visited || parent.id
    FROM ancestors a
    JOIN public.studio_projects parent ON parent.id = a.parent_id
    WHERE a.parent_id IS NOT NULL
      AND a.depth < 64
      AND NOT (parent.id = ANY(a.visited))
  )
  SELECT
    EXISTS (SELECT 1 FROM ancestors WHERE id = NEW.id OR parent_id = NEW.id),
    EXISTS (SELECT 1 FROM ancestors WHERE depth >= 64)
  INTO v_cycle_detected, v_max_depth_exceeded;

  IF v_cycle_detected THEN
    RAISE EXCEPTION 'Ciclo detectado na hierarquia parent_project_id de studio_projects.'
      USING ERRCODE = '23514';
  END IF;

  IF v_max_depth_exceeded THEN
    RAISE EXCEPTION 'Profundidade máxima da hierarquia parent_project_id excedida (limite 64 níveis).'
      USING ERRCODE = '23514';
  END IF;

  -- Snapshot automático da versão da metodologia do pai quando derivado na criação
  IF TG_OP = 'INSERT' AND NEW.derived_from_methodology_version IS NULL THEN
    NEW.derived_from_methodology_version := v_parent_meth_version;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_studio_project_parent ON public.studio_projects;
CREATE TRIGGER trg_validate_studio_project_parent
  BEFORE INSERT OR UPDATE OF parent_project_id, organization_id ON public.studio_projects
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_studio_project_parent();

-- 3.2 Extensão da trava 423 (Migration 20) em trg_protect_studio_project_approval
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

  -- Bloqueia mutações de conteúdo, JSONs estruturais e hierarquia quando projeto está aprovado (423 Locked)
  IF OLD.phase = 'aprovado' AND NEW.phase = 'aprovado' THEN
    IF NEW.canvas_payload IS DISTINCT FROM OLD.canvas_payload
       OR NEW.canvas_aspect_ratio IS DISTINCT FROM OLD.canvas_aspect_ratio
       OR NEW.canvas_version IS DISTINCT FROM OLD.canvas_version
       OR NEW.methodology_json IS DISTINCT FROM OLD.methodology_json
       OR NEW.methodology_version IS DISTINCT FROM OLD.methodology_version
       OR NEW.objectives_markdown IS DISTINCT FROM OLD.objectives_markdown
       OR NEW.methodology_markdown IS DISTINCT FROM OLD.methodology_markdown
       OR NEW.video_timeline_payload IS DISTINCT FROM OLD.video_timeline_payload
       OR NEW.video_timeline_version IS DISTINCT FROM OLD.video_timeline_version
       OR NEW.hub_post_metadata IS DISTINCT FROM OLD.hub_post_metadata
       OR NEW.hub_channel IS DISTINCT FROM OLD.hub_channel
       OR NEW.parent_project_id IS DISTINCT FROM OLD.parent_project_id
       OR NEW.derived_from_methodology_version IS DISTINCT FROM OLD.derived_from_methodology_version
       OR NEW.drive_folder_path IS DISTINCT FROM OLD.drive_folder_path THEN
      RAISE EXCEPTION 'Projeto aprovado está travado (423 Locked). Reabra o projeto para editar slides, metodologia, vídeo, post HUB ou hierarquia.'
        USING ERRCODE = 'P0423';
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

-- ============================================================================
-- 4. CATÁLOGO DE DIMENSÕES METODOLÓGICAS (2 ÍNDICES PARCIAIS + STATUS SEPARADOS)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.studio_methodology_dimensions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  dimension_key TEXT NOT NULL
    CHECK (dimension_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  label TEXT NOT NULL
    CHECK (length(trim(label)) > 0),
  description TEXT NOT NULL DEFAULT '',
  prompt_question TEXT NOT NULL DEFAULT '',
  placeholder TEXT NOT NULL DEFAULT '',
  tier TEXT NOT NULL DEFAULT 'custom'
    CHECK (tier IN ('essential', 'recommended', 'custom')),
  display_order INT NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT true,
  -- Status estritamente separados: aprovação local da organização vs. curadoria global da plataforma
  org_approval_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (org_approval_status IN ('pending', 'approved', 'rejected', 'not_applicable')),
  org_reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  org_reviewed_at TIMESTAMPTZ,
  org_review_notes TEXT,
  global_approval_status TEXT NOT NULL DEFAULT 'none'
    CHECK (global_approval_status IN ('none', 'requested', 'approved', 'rejected')),
  global_reviewed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  global_reviewed_at TIMESTAMPTZ,
  global_review_notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT chk_methodology_dim_global_org_status CHECK (
    (organization_id IS NULL AND org_approval_status = 'not_applicable')
    OR
    (organization_id IS NOT NULL AND org_approval_status <> 'not_applicable')
  )
);

-- 2 índices parciais únicos (evita colisão NULL no UNIQUE padrão do Postgres)
CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_methodology_dimensions_global_key
  ON public.studio_methodology_dimensions (lower(dimension_key))
  WHERE organization_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_studio_methodology_dimensions_org_key
  ON public.studio_methodology_dimensions (organization_id, lower(dimension_key))
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_studio_methodology_dims_org_status
  ON public.studio_methodology_dimensions (organization_id, org_approval_status, display_order)
  WHERE organization_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_studio_methodology_dims_global_status
  ON public.studio_methodology_dimensions (global_approval_status, display_order);

-- Trigger de blindagem de curadoria Org vs. Global (zero auto-aprovação)
CREATE OR REPLACE FUNCTION public.protect_methodology_dimension_approval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
  v_uid UUID := (SELECT auth.uid());
  v_is_global_admin BOOLEAN;
  v_is_org_admin BOOLEAN;
BEGIN
  IF current_setting('role', true) = 'service_role' OR v_jwt_role = 'service_role' THEN
    IF TG_OP = 'UPDATE' THEN
      NEW.updated_at := timezone('utc'::text, now());
    END IF;
    RETURN NEW;
  END IF;

  v_is_global_admin := public.is_platform_global_admin();
  v_is_org_admin := CASE
    WHEN NEW.organization_id IS NOT NULL THEN public.can_manage_org_hierarchy(NEW.organization_id)
    ELSE false
  END;

  -- Dimensões globais (organization_id IS NULL) são exclusivas de platform global admin
  IF NEW.organization_id IS NULL THEN
    IF NOT v_is_global_admin THEN
      RAISE EXCEPTION 'Apenas administradores globais da plataforma podem criar ou alterar dimensões globais.'
        USING ERRCODE = '42501';
    END IF;
    NEW.org_approval_status := 'not_applicable';
    IF NEW.global_approval_status IN ('approved', 'rejected') THEN
      NEW.global_reviewed_by := COALESCE(NEW.global_reviewed_by, v_uid);
      NEW.global_reviewed_at := COALESCE(NEW.global_reviewed_at, timezone('utc'::text, now()));
    END IF;
    IF TG_OP = 'UPDATE' THEN
      NEW.updated_at := timezone('utc'::text, now());
    END IF;
    RETURN NEW;
  END IF;

  -- Dimensões organizacionais (organization_id IS NOT NULL)
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := COALESCE(NEW.created_by, v_uid);

    -- Membro comum só pode sugerir como pending / none
    IF NOT v_is_org_admin AND NOT v_is_global_admin THEN
      IF NEW.org_approval_status <> 'pending' THEN
        RAISE EXCEPTION 'Apenas administradores da organização podem aprovar ou rejeitar dimensões organizacionais.'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.global_approval_status <> 'none' THEN
        RAISE EXCEPTION 'Apenas administradores da organização podem solicitar promoção global de uma dimensão.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    -- Aprovação/rejeição global exige is_platform_global_admin()
    IF NEW.global_approval_status IN ('approved', 'rejected') AND NOT v_is_global_admin THEN
      RAISE EXCEPTION 'Apenas administradores globais da plataforma podem aprovar ou rejeitar dimensões globalmente.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.org_approval_status IN ('approved', 'rejected') THEN
      NEW.org_reviewed_by := COALESCE(NEW.org_reviewed_by, v_uid);
      NEW.org_reviewed_at := COALESCE(NEW.org_reviewed_at, timezone('utc'::text, now()));
    END IF;
    IF NEW.global_approval_status IN ('approved', 'rejected') THEN
      NEW.global_reviewed_by := COALESCE(NEW.global_reviewed_by, v_uid);
      NEW.global_reviewed_at := COALESCE(NEW.global_reviewed_at, timezone('utc'::text, now()));
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    -- Impede mover dimensão entre organizações ou para global sem privilégio global
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id AND NOT v_is_global_admin THEN
      RAISE EXCEPTION 'Não é permitido alterar a organização proprietária de uma dimensão.'
        USING ERRCODE = '42501';
    END IF;

    -- Mudança de org_approval_status exige admin da org ou global admin
    IF NEW.org_approval_status IS DISTINCT FROM OLD.org_approval_status THEN
      IF NOT v_is_org_admin AND NOT v_is_global_admin THEN
        RAISE EXCEPTION 'Apenas administradores da organização podem alterar org_approval_status.'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.org_approval_status IN ('approved', 'rejected') THEN
        NEW.org_reviewed_by := v_uid;
        NEW.org_reviewed_at := timezone('utc'::text, now());
      END IF;
    END IF;

    -- Mudança de global_approval_status:
    -- 'requested' permitido para admin da org (desde que org_approval_status = 'approved') ou global admin
    -- 'approved'/'rejected' permitido EXCLUSIVAMENTE para global admin
    IF NEW.global_approval_status IS DISTINCT FROM OLD.global_approval_status THEN
      IF NEW.global_approval_status IN ('approved', 'rejected') THEN
        IF NOT v_is_global_admin THEN
          RAISE EXCEPTION 'Apenas administradores globais da plataforma podem aprovar ou rejeitar global_approval_status.'
            USING ERRCODE = '42501';
        END IF;
        NEW.global_reviewed_by := v_uid;
        NEW.global_reviewed_at := timezone('utc'::text, now());
      ELSIF NEW.global_approval_status = 'requested' THEN
        IF NOT v_is_org_admin AND NOT v_is_global_admin THEN
          RAISE EXCEPTION 'Apenas administradores da organização podem solicitar curadoria global.'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.org_approval_status <> 'approved' THEN
          RAISE EXCEPTION 'Uma dimensão precisa estar aprovada na organização antes de solicitar aprovação global.'
            USING ERRCODE = '23514';
        END IF;
      ELSIF NEW.global_approval_status = 'none' AND NOT v_is_org_admin AND NOT v_is_global_admin THEN
        RAISE EXCEPTION 'Sem permissão para alterar global_approval_status.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    NEW.updated_at := timezone('utc'::text, now());
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_methodology_dimension_approval ON public.studio_methodology_dimensions;
CREATE TRIGGER trg_protect_methodology_dimension_approval
  BEFORE INSERT OR UPDATE ON public.studio_methodology_dimensions
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_methodology_dimension_approval();

ALTER TABLE public.studio_methodology_dimensions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read methodology dimensions" ON public.studio_methodology_dimensions;
CREATE POLICY "Read methodology dimensions"
  ON public.studio_methodology_dimensions
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR (organization_id IS NULL AND global_approval_status = 'approved' AND is_active = true)
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

DROP POLICY IF EXISTS "Insert methodology dimensions" ON public.studio_methodology_dimensions;
CREATE POLICY "Insert methodology dimensions"
  ON public.studio_methodology_dimensions
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_platform_global_admin()
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );

DROP POLICY IF EXISTS "Update methodology dimensions" ON public.studio_methodology_dimensions;
CREATE POLICY "Update methodology dimensions"
  ON public.studio_methodology_dimensions
  FOR UPDATE
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR (organization_id IS NOT NULL AND public.can_manage_org_hierarchy(organization_id))
    OR (
      organization_id IS NOT NULL
      AND created_by = (SELECT auth.uid())
      AND org_approval_status = 'pending'
    )
  )
  WITH CHECK (
    public.is_platform_global_admin()
    OR (organization_id IS NOT NULL AND public.can_manage_org_hierarchy(organization_id))
    OR (
      organization_id IS NOT NULL
      AND created_by = (SELECT auth.uid())
      AND org_approval_status = 'pending'
    )
  );

DROP POLICY IF EXISTS "Delete methodology dimensions" ON public.studio_methodology_dimensions;
CREATE POLICY "Delete methodology dimensions"
  ON public.studio_methodology_dimensions
  FOR DELETE
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR (organization_id IS NOT NULL AND public.can_manage_org_hierarchy(organization_id))
  );

-- ============================================================================
-- 5. ATALHOS VIRTUAIS & DISPLAY NAME SNAPSHOT EM user_files_index (V3-Q6/V3-Q7)
-- ============================================================================

ALTER TABLE public.user_files_index
  ADD COLUMN IF NOT EXISTS is_virtual_shortcut BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS shortcut_target_path TEXT,
  ADD COLUMN IF NOT EXISTS shortcut_target_org_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS display_name_snapshot TEXT;

ALTER TABLE public.user_files_index
  DROP CONSTRAINT IF EXISTS chk_user_files_virtual_shortcut_fields,
  DROP CONSTRAINT IF EXISTS chk_user_files_virtual_shortcut_no_self_loop;

ALTER TABLE public.user_files_index
  ADD CONSTRAINT chk_user_files_virtual_shortcut_fields
  CHECK (
    (
      is_virtual_shortcut = false
      AND shortcut_target_path IS NULL
      AND shortcut_target_org_id IS NULL
    )
    OR
    (
      is_virtual_shortcut = true
      AND shortcut_target_path IS NOT NULL
      AND length(trim(shortcut_target_path)) > 0
      AND left(trim(shortcut_target_path), 1) <> '/'
      AND position('..' IN shortcut_target_path) = 0
    )
  );

ALTER TABLE public.user_files_index
  ADD CONSTRAINT chk_user_files_virtual_shortcut_no_self_loop
  CHECK (
    NOT (
      is_virtual_shortcut = true
      AND (
        (shortcut_target_org_id IS NULL AND organization_id IS NULL)
        OR (COALESCE(shortcut_target_org_id, organization_id) = organization_id)
      )
      AND (
        lower(trim(both '/' FROM shortcut_target_path)) = lower(trim(both '/' FROM relative_path))
        OR lower(trim(both '/' FROM relative_path)) LIKE lower(trim(both '/' FROM shortcut_target_path)) || '/%'
        OR lower(trim(both '/' FROM shortcut_target_path)) LIKE lower(trim(both '/' FROM relative_path)) || '/%'
      )
    )
  );

CREATE INDEX IF NOT EXISTS idx_user_files_virtual_shortcuts
  ON public.user_files_index (organization_id, relative_path)
  WHERE is_virtual_shortcut = true;

CREATE INDEX IF NOT EXISTS idx_user_files_shortcut_target
  ON public.user_files_index (shortcut_target_org_id, shortcut_target_path)
  WHERE is_virtual_shortcut = true;

-- Trigger anti-loop transitivo (impede cadeia atalho -> atalho e cross-org sem acesso)
CREATE OR REPLACE FUNCTION public.prevent_virtual_shortcut_loops()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
  v_target_org_id UUID;
  v_clean_rel TEXT;
  v_clean_target TEXT;
BEGIN
  IF NEW.is_virtual_shortcut IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  v_clean_rel := trim(both '/' FROM COALESCE(NEW.relative_path, ''));
  v_clean_target := trim(both '/' FROM COALESCE(NEW.shortcut_target_path, ''));
  NEW.shortcut_target_path := v_clean_target;

  v_target_org_id := COALESCE(NEW.shortcut_target_org_id, NEW.organization_id);

  -- Segurança cross-org: não permite criar atalho apontando para outra org sem ser membro dela
  IF current_setting('role', true) <> 'service_role' AND v_jwt_role <> 'service_role' THEN
    IF v_target_org_id IS NOT NULL
       AND v_target_org_id IS DISTINCT FROM NEW.organization_id
       AND NOT public.is_org_member(v_target_org_id) THEN
      RAISE EXCEPTION 'Sem permissão para criar atalho virtual apontando para outra organização.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Proíbe apontar para outro atalho virtual (ou filho de outro atalho virtual) no escopo de destino
  IF EXISTS (
    SELECT 1
    FROM public.user_files_index u
    WHERE u.id IS DISTINCT FROM NEW.id
      AND u.is_virtual_shortcut = true
      AND u.organization_id IS NOT DISTINCT FROM v_target_org_id
      AND (
        v_target_org_id IS NOT NULL
        OR u.user_id = NEW.user_id
      )
      AND (
        lower(trim(both '/' FROM u.relative_path)) = lower(v_clean_target)
        OR lower(v_clean_target) LIKE lower(trim(both '/' FROM u.relative_path)) || '/%'
      )
  ) THEN
    RAISE EXCEPTION 'Atalho virtual não pode apontar para outro atalho virtual (proteção anti-loop).'
      USING ERRCODE = '23514';
  END IF;

  -- Proíbe converter em atalho virtual um caminho que já é destino de outro atalho virtual
  IF EXISTS (
    SELECT 1
    FROM public.user_files_index u
    WHERE u.id IS DISTINCT FROM NEW.id
      AND u.is_virtual_shortcut = true
      AND COALESCE(u.shortcut_target_org_id, u.organization_id) IS NOT DISTINCT FROM NEW.organization_id
      AND (
        NEW.organization_id IS NOT NULL
        OR u.user_id = NEW.user_id
      )
      AND (
        lower(trim(both '/' FROM u.shortcut_target_path)) = lower(v_clean_rel)
        OR lower(trim(both '/' FROM u.shortcut_target_path)) LIKE lower(v_clean_rel) || '/%'
      )
  ) THEN
    RAISE EXCEPTION 'Este caminho já é destino de um atalho virtual e não pode ser convertido em atalho (proteção anti-loop).'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_virtual_shortcut_loops ON public.user_files_index;
CREATE TRIGGER trg_prevent_virtual_shortcut_loops
  BEFORE INSERT OR UPDATE OF is_virtual_shortcut, shortcut_target_path, shortcut_target_org_id, relative_path, organization_id
  ON public.user_files_index
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_virtual_shortcut_loops();

-- ============================================================================
-- 6. PEDIDOS DE MATERIAL CROSS-SUBEQUIPE (V3-Q9) & SYNC AUTOMÁTICO COM TASKS
-- ============================================================================

ALTER TABLE public.organization_requests
  ADD COLUMN IF NOT EXISTS studio_project_id UUID REFERENCES public.studio_projects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS linked_task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS request_kind TEXT NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS delivery_file_path TEXT,
  ADD COLUMN IF NOT EXISTS delivery_notes TEXT,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resolved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.organization_requests
  DROP CONSTRAINT IF EXISTS chk_organization_requests_kind;
ALTER TABLE public.organization_requests
  ADD CONSTRAINT chk_organization_requests_kind
  CHECK (request_kind IN ('general', 'studio_material', 'asset_delivery', 'review'));

CREATE INDEX IF NOT EXISTS idx_org_requests_studio_project
  ON public.organization_requests (studio_project_id)
  WHERE studio_project_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_org_requests_linked_task
  ON public.organization_requests (linked_task_id)
  WHERE linked_task_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_org_requests_subteam
  ON public.organization_requests (subteam_id)
  WHERE subteam_id IS NOT NULL;

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS source_request_id UUID REFERENCES public.organization_requests(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS delivery_file_path TEXT;

CREATE INDEX IF NOT EXISTS idx_tasks_source_request
  ON public.tasks (source_request_id)
  WHERE source_request_id IS NOT NULL;

-- 6.1 RPC SECURITY DEFINER: cria pedido em organization_requests + tarefa em tasks
CREATE OR REPLACE FUNCTION public.create_studio_material_request_and_task(
  p_organization_id UUID,
  p_project_id UUID,
  p_target_subteam_id UUID,
  p_title TEXT,
  p_description TEXT DEFAULT NULL,
  p_urgency TEXT DEFAULT 'normal',
  p_due_date TIMESTAMPTZ DEFAULT NULL,
  p_assigned_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
  v_clean_title TEXT := trim(COALESCE(p_title, ''));
  v_clean_urgency TEXT := lower(trim(COALESCE(p_urgency, 'normal')));
  v_task_priority TEXT;
  v_request_id UUID;
  v_task_id UUID;
  v_task_owner_user_id UUID;
BEGIN
  IF current_setting('role', true) <> 'service_role' AND v_jwt_role <> 'service_role' THEN
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Autenticação obrigatória para solicitar material.'
        USING ERRCODE = '42501';
    END IF;
    IF NOT public.is_org_member(p_organization_id) THEN
      RAISE EXCEPTION 'Acesso negado: usuário não pertence à organização informada.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_clean_title = '' THEN
    RAISE EXCEPTION 'Título do pedido de material é obrigatório.'
      USING ERRCODE = '22023';
  END IF;

  IF v_clean_urgency NOT IN ('low', 'normal', 'high', 'urgent') THEN
    RAISE EXCEPTION 'Urgência inválida: use low, normal, high ou urgent.'
      USING ERRCODE = '22023';
  END IF;

  IF p_project_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.studio_projects sp
      WHERE sp.id = p_project_id AND sp.organization_id = p_organization_id
    ) THEN
      RAISE EXCEPTION 'Projeto do Studio não pertence à organização informada.'
        USING ERRCODE = '23503';
    END IF;
  END IF;

  IF p_target_subteam_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.organization_subteams st
      WHERE st.id = p_target_subteam_id AND st.organization_id = p_organization_id
    ) THEN
      RAISE EXCEPTION 'Subequipe de destino não pertence à organização informada.'
        USING ERRCODE = '23503';
    END IF;
  END IF;

  v_task_priority := CASE v_clean_urgency
    WHEN 'urgent' THEN 'Urgente'
    WHEN 'high' THEN 'Alta'
    WHEN 'low' THEN 'Baixa'
    ELSE 'Média'
  END;

  v_task_owner_user_id := COALESCE(
    p_assigned_user_id,
    v_uid,
    (SELECT o.owner_user_id FROM public.organizations o WHERE o.id = p_organization_id),
    (SELECT om.user_id FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id IS NOT NULL LIMIT 1)
  );

  INSERT INTO public.organization_requests (
    organization_id,
    title,
    description,
    urgency,
    status,
    subteam_id,
    requested_by,
    assigned_to,
    studio_project_id,
    request_kind
  ) VALUES (
    p_organization_id,
    v_clean_title,
    NULLIF(trim(COALESCE(p_description, '')), ''),
    v_clean_urgency,
    'open',
    p_target_subteam_id,
    v_uid,
    p_assigned_user_id,
    p_project_id,
    'studio_material'
  )
  RETURNING id INTO v_request_id;

  INSERT INTO public.tasks (
    nome,
    descricao,
    status,
    prioridade,
    categoria,
    prazo,
    user_id,
    organization_id,
    subteam_id,
    assigned_subteam_ids,
    is_personal,
    source_request_id
  ) VALUES (
    v_clean_title,
    NULLIF(trim(COALESCE(p_description, '')), ''),
    'não iniciada',
    v_task_priority,
    'Material Studio',
    p_due_date,
    v_task_owner_user_id,
    p_organization_id,
    p_target_subteam_id,
    CASE WHEN p_target_subteam_id IS NOT NULL THEN ARRAY[p_target_subteam_id] ELSE '{}'::uuid[] END,
    false,
    v_request_id
  )
  RETURNING id INTO v_task_id;

  UPDATE public.organization_requests
  SET linked_task_id = v_task_id,
      updated_at = timezone('utc'::text, now())
  WHERE id = v_request_id;

  RETURN jsonb_build_object(
    'request_id', v_request_id,
    'task_id', v_task_id,
    'organization_id', p_organization_id,
    'project_id', p_project_id,
    'target_subteam_id', p_target_subteam_id,
    'status', 'open'
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_studio_material_request_and_task(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID
) TO authenticated, service_role;

-- 6.2 Trigger AFTER UPDATE OF status (e delivery_file_path) em tasks -> organization_requests
CREATE OR REPLACE FUNCTION public.sync_task_status_to_org_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm_status TEXT := lower(trim(COALESCE(NEW.status, '')));
  v_req_status TEXT;
  v_attachment_path TEXT;
  v_uid UUID := (SELECT auth.uid());
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.delivery_file_path IS NOT DISTINCT FROM OLD.delivery_file_path THEN
    RETURN NEW;
  END IF;

  -- Só atua se existir demanda vinculada a esta tarefa
  IF NEW.source_request_id IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.organization_requests r WHERE r.linked_task_id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  v_attachment_path := NULLIF(trim(COALESCE(NEW.delivery_file_path, '')), '');

  -- Fallback: se nenhum delivery_file_path foi passado na task, busca último arquivo anexado no cofre
  IF v_attachment_path IS NULL THEN
    SELECT u.relative_path
    INTO v_attachment_path
    FROM public.user_files_index u
    WHERE u.organization_id IS NOT DISTINCT FROM NEW.organization_id
      AND (u.linked_task_id = NEW.id OR NEW.id = ANY(u.linked_task_ids))
    ORDER BY u.updated_at DESC
    LIMIT 1;
  END IF;

  IF v_norm_status IN (
    'concluído', 'concluido', 'concluída', 'concluida',
    'completa', 'completo', 'done', 'feito', 'feita',
    'finalizada', 'finalizado', 'resolved'
  ) THEN
    v_req_status := 'resolved';
  ELSIF v_norm_status IN (
    'em andamento', 'em revisão', 'em revisao',
    'in_progress', 'in_review', 'revisão', 'revisao', 'falta testar'
  ) THEN
    v_req_status := 'in_review';
  ELSIF v_norm_status IN (
    'cancelada', 'cancelado', 'cancelled', 'closed', 'fechada', 'fechado'
  ) THEN
    v_req_status := 'closed';
  ELSE
    v_req_status := 'open';
  END IF;

  UPDATE public.organization_requests r
  SET
    status = v_req_status,
    delivery_file_path = COALESCE(v_attachment_path, r.delivery_file_path),
    resolved_at = CASE
      WHEN v_req_status = 'resolved' THEN COALESCE(r.resolved_at, timezone('utc'::text, now()))
      WHEN v_req_status = 'open' THEN NULL
      ELSE r.resolved_at
    END,
    resolved_by = CASE
      WHEN v_req_status = 'resolved' THEN COALESCE(v_uid, r.resolved_by)
      WHEN v_req_status = 'open' THEN NULL
      ELSE r.resolved_by
    END,
    updated_at = timezone('utc'::text, now())
  WHERE r.linked_task_id = NEW.id
     OR (NEW.source_request_id IS NOT NULL AND r.id = NEW.source_request_id);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_task_status_to_org_request ON public.tasks;
CREATE TRIGGER trg_sync_task_status_to_org_request
  AFTER UPDATE OF status, delivery_file_path ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_task_status_to_org_request();

-- ============================================================================
-- 7. PROVISIONAMENTO DO DRIVE DA ORGANIZAÇÃO (user_id NOT NULL)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.provision_org_drive_folders(
  p_organization_id UUID,
  p_actor_user_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
  v_uid UUID := (SELECT auth.uid());
  v_effective_user_id UUID;
  v_folder TEXT;
  v_filename TEXT;
  v_subteam RECORD;
  v_provisioned_count INT := 0;
  v_subteams_count INT := 0;
  v_canonical_folders TEXT[] := ARRAY[
    '1 - Equipe',
    '2 - Administração',
    '2 - Administração/Reposição de Materiais',
    '3 - Comunicação',
    '3 - Comunicação/Roteiros & Propostas',
    '3 - Comunicação/Instagram',
    '3 - Comunicação/Posters & Panfletos',
    '3 - Comunicação/Vídeos',
    '3 - Comunicação/Vídeos/brutos',
    '3 - Comunicação/Projetos Studio',
    '3 - Comunicação/Banco de Músicas & Áudio',
    'Equipes',
    'studio',
    'studio/prontos',
    'studio/modelos'
  ];
BEGIN
  IF current_setting('role', true) <> 'service_role' AND v_jwt_role <> 'service_role' THEN
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Autenticação necessária para provisionar pastas do Drive.'
        USING ERRCODE = '42501';
    END IF;
    IF NOT (
      public.can_write_org_vault(p_organization_id)
      OR public.can_manage_org_hierarchy(p_organization_id)
      OR public.is_platform_global_admin()
    ) THEN
      RAISE EXCEPTION 'Sem permissão para provisionar pastas do Drive desta organização.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_organization_id) THEN
    RAISE EXCEPTION 'Organização informada não existe.'
      USING ERRCODE = '23503';
  END IF;

  -- Garante user_id NOT NULL em user_files_index
  v_effective_user_id := COALESCE(
    v_uid,
    p_actor_user_id,
    (SELECT o.owner_user_id FROM public.organizations o WHERE o.id = p_organization_id),
    (SELECT o.created_by FROM public.organizations o WHERE o.id = p_organization_id),
    (
      SELECT om.user_id
      FROM public.organization_members om
      WHERE om.organization_id = p_organization_id
        AND om.user_id IS NOT NULL
      ORDER BY (om.org_role = 'admin') DESC, om.created_at ASC
      LIMIT 1
    )
  );

  IF v_effective_user_id IS NULL THEN
    RAISE EXCEPTION 'Não foi possível resolver um user_id válido (NOT NULL) para provisionar pastas da organização.'
      USING ERRCODE = '23502';
  END IF;

  FOREACH v_folder IN ARRAY v_canonical_folders LOOP
    v_filename := regexp_replace(v_folder, '^.*/', '');
    INSERT INTO public.user_files_index (
      user_id,
      organization_id,
      relative_path,
      filename,
      mime_type,
      size_bytes,
      is_directory,
      display_name_snapshot
    ) VALUES (
      v_effective_user_id,
      p_organization_id,
      v_folder,
      v_filename,
      'inode/directory',
      0,
      true,
      v_filename
    )
    ON CONFLICT (vault_scope_key, relative_path) DO UPDATE
      SET is_directory = true,
          display_name_snapshot = COALESCE(public.user_files_index.display_name_snapshot, EXCLUDED.display_name_snapshot),
          updated_at = timezone('utc'::text, now());

    v_provisioned_count := v_provisioned_count + 1;
  END LOOP;

  -- Pastas físicas imutáveis por subequipe: Equipes/<subteam_id> com nome legível em display_name_snapshot
  FOR v_subteam IN
    SELECT id, name
    FROM public.organization_subteams
    WHERE organization_id = p_organization_id
    ORDER BY created_at ASC
  LOOP
    INSERT INTO public.user_files_index (
      user_id,
      organization_id,
      relative_path,
      filename,
      mime_type,
      size_bytes,
      is_directory,
      title,
      display_name_snapshot
    ) VALUES (
      v_effective_user_id,
      p_organization_id,
      'Equipes/' || v_subteam.id::text,
      v_subteam.id::text,
      'inode/directory',
      0,
      true,
      v_subteam.name,
      v_subteam.name
    )
    ON CONFLICT (vault_scope_key, relative_path) DO UPDATE
      SET is_directory = true,
          title = EXCLUDED.title,
          display_name_snapshot = EXCLUDED.display_name_snapshot,
          updated_at = timezone('utc'::text, now());

    v_subteams_count := v_subteams_count + 1;
    v_provisioned_count := v_provisioned_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'organization_id', p_organization_id,
    'actor_user_id', v_effective_user_id,
    'provisioned_count', v_provisioned_count,
    'subteams_count', v_subteams_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.provision_org_drive_folders(UUID, UUID)
  TO authenticated, service_role;

-- ============================================================================
-- 8. EXCLUSÃO SEGURA DE SUBEQUIPE COM TRANSFERÊNCIA DE ATIVOS (V3-Q6)
--    Regra: NUNCA apagar arquivos; transferir tudo com display_name_snapshot legível
-- ============================================================================

CREATE OR REPLACE FUNCTION public.transfer_subteam_assets_and_delete(
  p_organization_id UUID,
  p_source_subteam_id UUID,
  p_target_subteam_id UUID DEFAULT NULL,
  p_target_folder_path TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role', '');
  v_uid UUID := (SELECT auth.uid());
  v_effective_user_id UUID;
  v_source_name TEXT;
  v_target_name TEXT;
  v_clean_target_folder TEXT := trim(both '/' FROM COALESCE(p_target_folder_path, ''));
  v_source_prefix TEXT;
  v_dest_base_path TEXT;
  v_safe_slug TEXT;
  v_shortcut_path TEXT;
  v_display_snapshot TEXT;
  v_files_preserved INT := 0;
  v_projects_moved INT := 0;
  v_tasks_moved INT := 0;
  v_members_moved INT := 0;
  v_requests_moved INT := 0;
  v_goals_moved INT := 0;
BEGIN
  IF current_setting('role', true) <> 'service_role' AND v_jwt_role <> 'service_role' THEN
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'Autenticação obrigatória para transferir e excluir subequipe.'
        USING ERRCODE = '42501';
    END IF;
    IF NOT (
      public.can_manage_org_hierarchy(p_organization_id)
      OR public.is_platform_global_admin()
    ) THEN
      RAISE EXCEPTION 'Apenas administradores da organização podem transferir e excluir subequipes.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Exige destino explícito (nunca descarta nem joga silenciosamente para subteams[0])
  IF p_target_subteam_id IS NULL AND v_clean_target_folder = '' THEN
    RAISE EXCEPTION 'Informe obrigatoriamente uma subequipe de destino (p_target_subteam_id) ou uma pasta da organização (p_target_folder_path).'
      USING ERRCODE = '22023';
  END IF;

  IF v_clean_target_folder <> '' AND position('..' IN v_clean_target_folder) > 0 THEN
    RAISE EXCEPTION 'Caminho de pasta de destino inválido.'
      USING ERRCODE = '22023';
  END IF;

  SELECT name
  INTO v_source_name
  FROM public.organization_subteams
  WHERE id = p_source_subteam_id
    AND organization_id = p_organization_id;

  IF v_source_name IS NULL THEN
    RAISE EXCEPTION 'Subequipe de origem não encontrada na organização informada.'
      USING ERRCODE = '23503';
  END IF;

  IF p_target_subteam_id IS NOT NULL THEN
    IF p_target_subteam_id = p_source_subteam_id THEN
      RAISE EXCEPTION 'A subequipe de destino deve ser diferente da subequipe a ser excluída.'
        USING ERRCODE = '22023';
    END IF;

    SELECT name
    INTO v_target_name
    FROM public.organization_subteams
    WHERE id = p_target_subteam_id
      AND organization_id = p_organization_id;

    IF v_target_name IS NULL THEN
      RAISE EXCEPTION 'Subequipe de destino não pertence à mesma organização.'
        USING ERRCODE = '23503';
    END IF;

    v_dest_base_path := COALESCE(NULLIF(v_clean_target_folder, ''), 'Equipes/' || p_target_subteam_id::text);
  ELSE
    v_dest_base_path := v_clean_target_folder;
  END IF;

  v_effective_user_id := COALESCE(
    v_uid,
    (SELECT o.owner_user_id FROM public.organizations o WHERE o.id = p_organization_id),
    (SELECT o.created_by FROM public.organizations o WHERE o.id = p_organization_id),
    (SELECT om.user_id FROM public.organization_members om WHERE om.organization_id = p_organization_id AND om.user_id IS NOT NULL LIMIT 1)
  );

  IF v_effective_user_id IS NULL THEN
    RAISE EXCEPTION 'Não foi possível determinar user_id válido para registrar atalho da transferência.'
      USING ERRCODE = '23502';
  END IF;

  v_source_prefix := 'Equipes/' || p_source_subteam_id::text;
  v_display_snapshot := 'Arquivos de ' || v_source_name;
  v_safe_slug := trim(both '-' FROM regexp_replace(v_source_name, '[^a-zA-Z0-9À-ÿ _-]+', '', 'g'));
  IF v_safe_slug = '' THEN
    v_safe_slug := 'Equipe-Arquivada';
  END IF;
  v_shortcut_path := v_dest_base_path || '/Arquivos - ' || v_safe_slug;

  -- Evita colisão se já existir atalho com o mesmo nome na pasta de destino
  IF EXISTS (
    SELECT 1 FROM public.user_files_index
    WHERE organization_id = p_organization_id
      AND lower(relative_path) = lower(v_shortcut_path)
  ) THEN
    v_shortcut_path := v_shortcut_path || ' (' || to_char(timezone('utc'::text, now()), 'YYYYMMDD-HH24MISS') || ')';
  END IF;

  -- 1. Preserva TODOS os arquivos em user_files_index (ZERO DELETE) e grava nome legível
  UPDATE public.user_files_index
  SET
    display_name_snapshot = CASE
      WHEN relative_path = v_source_prefix THEN v_source_name
      ELSE COALESCE(NULLIF(display_name_snapshot, ''), filename || ' (' || v_source_name || ')')
    END,
    title = CASE
      WHEN relative_path = v_source_prefix THEN v_source_name
      ELSE title
    END,
    updated_at = timezone('utc'::text, now())
  WHERE organization_id = p_organization_id
    AND (
      relative_path = v_source_prefix
      OR relative_path LIKE v_source_prefix || '/%'
    );
  GET DIAGNOSTICS v_files_preserved = ROW_COUNT;

  -- Cria atalho virtual no destino apontando para o acervo físico preservado da subequipe
  -- (com display_name_snapshot humano — zero UUID exposto na UI)
  INSERT INTO public.user_files_index (
    user_id,
    organization_id,
    relative_path,
    filename,
    mime_type,
    size_bytes,
    is_directory,
    title,
    display_name_snapshot,
    is_virtual_shortcut,
    shortcut_target_path,
    shortcut_target_org_id
  ) VALUES (
    v_effective_user_id,
    p_organization_id,
    v_shortcut_path,
    regexp_replace(v_shortcut_path, '^.*/', ''),
    'inode/directory',
    0,
    true,
    v_display_snapshot,
    v_display_snapshot,
    true,
    v_source_prefix,
    p_organization_id
  );

  -- 2. Transfere projetos do Studio
  UPDATE public.studio_projects
  SET subteam_id = p_target_subteam_id,
      updated_at = timezone('utc'::text, now())
  WHERE organization_id = p_organization_id
    AND subteam_id = p_source_subteam_id;
  GET DIAGNOSTICS v_projects_moved = ROW_COUNT;

  -- 3. Transfere tarefas (subteam_id + assigned_subteam_ids)
  UPDATE public.tasks
  SET
    subteam_id = CASE
      WHEN subteam_id = p_source_subteam_id THEN p_target_subteam_id
      ELSE subteam_id
    END,
    assigned_subteam_ids = CASE
      WHEN p_target_subteam_id IS NOT NULL THEN
        CASE
          WHEN p_target_subteam_id = ANY(array_remove(COALESCE(assigned_subteam_ids, '{}'::uuid[]), p_source_subteam_id))
            THEN array_remove(COALESCE(assigned_subteam_ids, '{}'::uuid[]), p_source_subteam_id)
          ELSE array_append(array_remove(COALESCE(assigned_subteam_ids, '{}'::uuid[]), p_source_subteam_id), p_target_subteam_id)
        END
      ELSE array_remove(COALESCE(assigned_subteam_ids, '{}'::uuid[]), p_source_subteam_id)
    END
  WHERE organization_id = p_organization_id
    AND (
      subteam_id = p_source_subteam_id
      OR p_source_subteam_id = ANY(COALESCE(assigned_subteam_ids, '{}'::uuid[]))
    );
  GET DIAGNOSTICS v_tasks_moved = ROW_COUNT;

  -- 4. Transfere membros, demandas, metas, reuniões, templates, convites e eventos
  UPDATE public.organization_members
  SET subteam_id = p_target_subteam_id,
      updated_at = timezone('utc'::text, now())
  WHERE organization_id = p_organization_id
    AND subteam_id = p_source_subteam_id;
  GET DIAGNOSTICS v_members_moved = ROW_COUNT;

  UPDATE public.organization_requests
  SET subteam_id = p_target_subteam_id,
      updated_at = timezone('utc'::text, now())
  WHERE organization_id = p_organization_id
    AND subteam_id = p_source_subteam_id;
  GET DIAGNOSTICS v_requests_moved = ROW_COUNT;

  UPDATE public.organization_goals
  SET subteam_id = p_target_subteam_id,
      updated_at = timezone('utc'::text, now())
  WHERE organization_id = p_organization_id
    AND subteam_id = p_source_subteam_id;
  GET DIAGNOSTICS v_goals_moved = ROW_COUNT;

  UPDATE public.organization_meetings
  SET subteam_id = p_target_subteam_id,
      updated_at = timezone('utc'::text, now())
  WHERE organization_id = p_organization_id
    AND subteam_id = p_source_subteam_id;

  UPDATE public.organization_task_templates
  SET subteam_id = p_target_subteam_id
  WHERE organization_id = p_organization_id
    AND subteam_id = p_source_subteam_id;

  UPDATE public.organization_invites
  SET assigned_subteam_id = p_target_subteam_id
  WHERE organization_id = p_organization_id
    AND assigned_subteam_id = p_source_subteam_id;

  UPDATE public.events
  SET subteam_id = p_target_subteam_id
  WHERE organization_id = p_organization_id
    AND subteam_id = p_source_subteam_id;

  -- 5. Finalmente remove a subequipe vazia de metadados
  DELETE FROM public.organization_subteams
  WHERE id = p_source_subteam_id
    AND organization_id = p_organization_id;

  RETURN jsonb_build_object(
    'deleted_subteam_id', p_source_subteam_id,
    'deleted_subteam_name', v_source_name,
    'target_subteam_id', p_target_subteam_id,
    'target_subteam_name', v_target_name,
    'target_folder_path', v_dest_base_path,
    'shortcut_path', v_shortcut_path,
    'display_name_snapshot', v_display_snapshot,
    'preserved_files_count', v_files_preserved,
    'transferred_projects_count', v_projects_moved,
    'transferred_tasks_count', v_tasks_moved,
    'transferred_members_count', v_members_moved,
    'transferred_requests_count', v_requests_moved,
    'transferred_goals_count', v_goals_moved
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.transfer_subteam_assets_and_delete(UUID, UUID, UUID, TEXT)
  TO authenticated, service_role;

-- ============================================================================
-- 9. COOLDOWN PERSISTENTE DO ALERTA DE EDGE OFFLINE/ONLINE (V3-Q1)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.edge_health_alert_state (
  service_key TEXT PRIMARY KEY DEFAULT 'edge_primary',
  status TEXT NOT NULL DEFAULT 'online'
    CHECK (status IN ('online', 'offline', 'degraded')),
  consecutive_failures INT NOT NULL DEFAULT 0
    CHECK (consecutive_failures >= 0),
  last_checked_at TIMESTAMPTZ,
  last_online_at TIMESTAMPTZ,
  last_offline_at TIMESTAMPTZ,
  last_alert_sent_at TIMESTAMPTZ,
  last_recovery_sent_at TIMESTAMPTZ,
  cooldown_minutes INT NOT NULL DEFAULT 20
    CHECK (cooldown_minutes BETWEEN 1 AND 1440),
  last_error_message TEXT,
  last_http_status INT,
  last_reported_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

INSERT INTO public.edge_health_alert_state (service_key, status, cooldown_minutes)
VALUES ('edge_primary', 'online', 20)
ON CONFLICT (service_key) DO NOTHING;

ALTER TABLE public.edge_health_alert_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Global admins read edge health alert state" ON public.edge_health_alert_state;
CREATE POLICY "Global admins read edge health alert state"
  ON public.edge_health_alert_state
  FOR SELECT
  TO authenticated
  USING (public.is_platform_global_admin());

-- Nenhuma policy de INSERT/UPDATE/DELETE para authenticated:
-- apenas a rota server-side (/api/system/edge-health-alert via service_role) muta estado/cooldown.
