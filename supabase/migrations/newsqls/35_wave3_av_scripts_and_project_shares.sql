-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- Migration 35: Wave 3 - Roteiros AV ('script_av') e Compartilhamento
--               Granular de Projetos (studio_project_shares + RPCs públicas)
-- ============================================================================

-- 1. Expandir CHECK constraint de doc_kind em public.studio_project_documents
--    para incluir 'script_av' (mantendo 'proposta', 'roteiro', 'legenda', 'notas')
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
      AND t.relname = 'studio_project_documents'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ~* '\mdoc_kind\M'
  LOOP
    EXECUTE format('ALTER TABLE public.studio_project_documents DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.studio_project_documents
  ADD CONSTRAINT chk_studio_project_documents_doc_kind
  CHECK (doc_kind IN ('proposta', 'roteiro', 'legenda', 'notas', 'script_av'));

-- 1b. Coluna summary_config em public.studio_projects para persistência do Card Resumo
ALTER TABLE public.studio_projects
  ADD COLUMN IF NOT EXISTS summary_config JSONB DEFAULT NULL;

-- 2. Tabela public.studio_project_shares
CREATE TABLE IF NOT EXISTS public.studio_project_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.studio_projects(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  permission_level TEXT NOT NULL DEFAULT 'read'
    CHECK (permission_level IN ('read', 'comment', 'write')),
  allowed_parts TEXT[] NOT NULL DEFAULT ARRAY['summary', 'script', 'script_av']::TEXT[]
    CHECK (allowed_parts <@ ARRAY['summary', 'script', 'script_av', 'canvas', 'video']::TEXT[]),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_studio_project_shares_project
  ON public.studio_project_shares (project_id);

CREATE INDEX IF NOT EXISTS idx_studio_project_shares_token
  ON public.studio_project_shares (token);

-- Trigger updated_at
CREATE OR REPLACE FUNCTION public.touch_studio_project_shares_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_studio_project_shares_updated_at ON public.studio_project_shares;
CREATE TRIGGER trg_touch_studio_project_shares_updated_at
  BEFORE UPDATE ON public.studio_project_shares
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_studio_project_shares_updated_at();

-- RLS em public.studio_project_shares
ALTER TABLE public.studio_project_shares ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shares_select_via_project" ON public.studio_project_shares;
CREATE POLICY "shares_select_via_project"
  ON public.studio_project_shares
  FOR SELECT
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR public.can_view_project(project_id)
  );

DROP POLICY IF EXISTS "shares_insert_via_project" ON public.studio_project_shares;
CREATE POLICY "shares_insert_via_project"
  ON public.studio_project_shares
  FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND (
      public.is_platform_global_admin()
      OR public.can_view_project(project_id)
    )
  );

DROP POLICY IF EXISTS "shares_update_via_project" ON public.studio_project_shares;
CREATE POLICY "shares_update_via_project"
  ON public.studio_project_shares
  FOR UPDATE
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR public.is_org_admin_of_project(project_id)
    OR created_by = auth.uid()
  )
  WITH CHECK (
    public.is_platform_global_admin()
    OR public.is_org_admin_of_project(project_id)
    OR created_by = auth.uid()
  );

DROP POLICY IF EXISTS "shares_delete_via_project" ON public.studio_project_shares;
CREATE POLICY "shares_delete_via_project"
  ON public.studio_project_shares
  FOR DELETE
  TO authenticated
  USING (
    public.is_platform_global_admin()
    OR public.is_org_admin_of_project(project_id)
    OR created_by = auth.uid()
  );

-- 3. RPC Pública: get_studio_project_share_public(p_token TEXT)
CREATE OR REPLACE FUNCTION public.get_studio_project_share_public(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_token TEXT := trim(COALESCE(p_token, ''));
  v_share public.studio_project_shares%ROWTYPE;
  v_project public.studio_projects%ROWTYPE;
  v_project_json JSONB;
  v_documents JSONB := '[]'::jsonb;
  v_comments JSONB := '[]'::jsonb;
  v_guest_branches JSONB := '[]'::jsonb;
BEGIN
  IF v_clean_token = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Token de compartilhamento inválido.');
  END IF;

  SELECT * INTO v_share
  FROM public.studio_project_shares
  WHERE token = v_clean_token
  LIMIT 1;

  IF v_share.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Link de compartilhamento não encontrado.');
  END IF;

  IF v_share.revoked_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Este link de compartilhamento foi revogado.');
  END IF;

  IF v_share.expires_at IS NOT NULL AND v_share.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Este link de compartilhamento expirou.');
  END IF;

  SELECT * INTO v_project
  FROM public.studio_projects
  WHERE id = v_share.project_id
  LIMIT 1;

  IF v_project.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Projeto não encontrado.');
  END IF;

  IF v_project.phase = 'arquivado' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Este projeto foi arquivado.');
  END IF;

  -- Metadados mínimos do projeto (sem expor partes não autorizadas)
  v_project_json := jsonb_build_object(
    'id', v_project.id,
    'title', v_project.title,
    'project_type', v_project.project_type,
    'phase', v_project.phase,
    'updated_at', v_project.updated_at
  );

  IF 'summary' = ANY(v_share.allowed_parts) THEN
    v_project_json := v_project_json || jsonb_build_object(
      'summary', v_project.summary,
      'summary_config', v_project.summary_config,
      'objectives_markdown', v_project.objectives_markdown,
      'methodology_markdown', v_project.methodology_markdown,
      'target_audience', v_project.target_audience,
      'tags', to_jsonb(v_project.tags)
    );
  END IF;

  IF 'canvas' = ANY(v_share.allowed_parts) THEN
    v_project_json := v_project_json || jsonb_build_object(
      'canvas_aspect_ratio', v_project.canvas_aspect_ratio,
      'canvas_payload', v_project.canvas_payload,
      'canvas_version', v_project.canvas_version
    );
  END IF;

  IF 'video' = ANY(v_share.allowed_parts) THEN
    v_project_json := v_project_json || jsonb_build_object(
      'video_timeline_payload', v_project.video_timeline_payload,
      'video_timeline_version', v_project.video_timeline_version
    );
  END IF;

  -- Documentos filtrados por allowed_parts ('script' e/ou 'script_av')
  IF 'script' = ANY(v_share.allowed_parts) OR 'script_av' = ANY(v_share.allowed_parts) THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', d.id,
          'project_id', d.project_id,
          'file_path', d.file_path,
          'doc_kind', d.doc_kind,
          'created_at', d.created_at,
          'updated_at', d.updated_at,
          'main_branch', CASE
            WHEN b.id IS NOT NULL THEN jsonb_build_object(
              'id', b.id,
              'branch_name', b.branch_name,
              'current_content', b.current_content,
              'current_version', b.current_version,
              'head_commit_id', b.head_commit_id,
              'updated_at', b.updated_at
            )
            ELSE NULL
          END
        )
        ORDER BY d.created_at ASC
      ),
      '[]'::jsonb
    )
    INTO v_documents
    FROM public.studio_project_documents d
    LEFT JOIN public.studio_document_branches b
      ON b.document_id = d.id
     AND b.is_main = true
     AND b.deleted_at IS NULL
    WHERE d.project_id = v_share.project_id
      AND (
        ('script' = ANY(v_share.allowed_parts) AND d.doc_kind IN ('proposta', 'roteiro', 'legenda', 'notas'))
        OR ('script_av' = ANY(v_share.allowed_parts) AND d.doc_kind = 'script_av')
      );
  END IF;

  -- Quando autenticado: retornar comentários permitidos e branch shared/<uid>
  IF v_uid IS NOT NULL THEN
    IF v_share.permission_level IN ('comment', 'write') THEN
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'project_id', c.project_id,
            'document_id', c.document_id,
            'branch_id', c.branch_id,
            'parent_comment_id', c.parent_comment_id,
            'anchor_type', c.anchor_type,
            'line_start', c.line_start,
            'line_end', c.line_end,
            'quoted_text', c.quoted_text,
            'suggested_replacement', c.suggested_replacement,
            'canvas_slide_id', c.canvas_slide_id,
            'canvas_x', c.canvas_x,
            'canvas_y', c.canvas_y,
            'video_timestamp_sec', c.video_timestamp_sec,
            'body_markdown', c.body_markdown,
            'status', c.status,
            'author_id', c.author_id,
            'author_name', COALESCE(
              NULLIF(trim(om.full_name), ''),
              NULLIF(trim(u.raw_user_meta_data->>'full_name'), ''),
              NULLIF(trim(u.raw_user_meta_data->>'name'), ''),
              'Colaborador'
            ),
            'created_at', c.created_at,
            'updated_at', c.updated_at
          )
          ORDER BY c.created_at ASC
        ),
        '[]'::jsonb
      )
      INTO v_comments
      FROM public.studio_project_comments c
      LEFT JOIN public.studio_project_documents d ON d.id = c.document_id
      LEFT JOIN auth.users u ON u.id = c.author_id
      LEFT JOIN public.organization_members om
        ON om.organization_id = v_project.organization_id
       AND om.user_id = c.author_id
       AND om.is_placeholder = false
      WHERE c.project_id = v_share.project_id
        AND (
          (
            c.document_id IS NOT NULL
            AND (
              ('script' = ANY(v_share.allowed_parts) AND d.doc_kind IN ('proposta', 'roteiro', 'legenda', 'notas'))
              OR ('script_av' = ANY(v_share.allowed_parts) AND d.doc_kind = 'script_av')
            )
          )
          OR (c.document_id IS NULL AND c.anchor_type = 'canvas_pin' AND 'canvas' = ANY(v_share.allowed_parts))
          OR (c.document_id IS NULL AND c.anchor_type = 'video_timestamp' AND 'video' = ANY(v_share.allowed_parts))
          OR (c.document_id IS NULL AND c.anchor_type = 'project' AND 'summary' = ANY(v_share.allowed_parts))
        );
    END IF;

    IF v_share.permission_level = 'write'
       AND ('script' = ANY(v_share.allowed_parts) OR 'script_av' = ANY(v_share.allowed_parts)) THEN
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'id', b.id,
            'document_id', b.document_id,
            'project_id', b.project_id,
            'branch_name', b.branch_name,
            'current_content', b.current_content,
            'current_version', b.current_version,
            'head_commit_id', b.head_commit_id,
            'status', b.status,
            'updated_at', b.updated_at
          )
          ORDER BY b.updated_at DESC
        ),
        '[]'::jsonb
      )
      INTO v_guest_branches
      FROM public.studio_document_branches b
      JOIN public.studio_project_documents d ON d.id = b.document_id
      WHERE b.project_id = v_share.project_id
        AND (b.branch_name = 'shared/' || v_uid::text OR b.branch_name LIKE 'shared/' || v_uid::text || '-%')
        AND b.status = 'open'
        AND b.deleted_at IS NULL
        AND (
          ('script' = ANY(v_share.allowed_parts) AND d.doc_kind IN ('proposta', 'roteiro', 'legenda', 'notas'))
          OR ('script_av' = ANY(v_share.allowed_parts) AND d.doc_kind = 'script_av')
        );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'share', jsonb_build_object(
      'id', v_share.id,
      'permission_level', v_share.permission_level,
      'allowed_parts', to_jsonb(v_share.allowed_parts),
      'label', v_share.label,
      'expires_at', v_share.expires_at,
      'created_at', v_share.created_at
    ),
    'project', v_project_json,
    'documents', v_documents,
    'comments', v_comments,
    'guest_branches', v_guest_branches
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_studio_project_share_public(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_studio_project_share_public(TEXT) TO anon, authenticated;

-- 4. RPC Autenticada: add_shared_project_comment
CREATE OR REPLACE FUNCTION public.add_shared_project_comment(
  p_token TEXT,
  p_part TEXT,
  p_body TEXT,
  p_anchor_type TEXT DEFAULT 'project',
  p_anchor_meta JSONB DEFAULT '{}'::jsonb,
  p_document_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_token TEXT := trim(COALESCE(p_token, ''));
  v_clean_body TEXT := trim(COALESCE(p_body, ''));
  v_anchor_type TEXT := COALESCE(NULLIF(trim(p_anchor_type), ''), 'project');
  v_meta JSONB := COALESCE(p_anchor_meta, '{}'::jsonb);
  v_share public.studio_project_shares%ROWTYPE;
  v_doc public.studio_project_documents%ROWTYPE;
  v_parent_id UUID := NULL;
  v_comment public.studio_project_comments%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Autenticação necessária para comentar.');
  END IF;

  IF v_clean_token = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Token inválido.');
  END IF;

  IF v_clean_body = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Comentário vazio.');
  END IF;

  SELECT * INTO v_share
  FROM public.studio_project_shares
  WHERE token = v_clean_token
  LIMIT 1;

  IF v_share.id IS NULL OR v_share.revoked_at IS NOT NULL OR (v_share.expires_at IS NOT NULL AND v_share.expires_at <= now()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Link de compartilhamento inválido, expirado ou revogado.');
  END IF;

  IF v_share.permission_level NOT IN ('comment', 'write') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Este link permite apenas visualização.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.studio_projects sp
    WHERE sp.id = v_share.project_id AND sp.phase = 'arquivado'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Este projeto foi arquivado.');
  END IF;

  IF NOT (p_part = ANY(v_share.allowed_parts)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Parte do projeto não autorizada neste link.');
  END IF;

  IF v_anchor_type NOT IN ('project', 'document_line', 'branch_line', 'canvas_pin', 'video_timestamp') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Tipo de âncora inválido para comentário compartilhado.');
  END IF;

  IF v_anchor_type = 'canvas_pin' AND p_part <> 'canvas' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Âncora canvas_pin exige parte canvas.');
  END IF;

  IF v_anchor_type = 'video_timestamp' AND p_part <> 'video' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Âncora video_timestamp exige parte video.');
  END IF;

  IF v_anchor_type IN ('document_line', 'branch_line') AND p_part NOT IN ('script', 'script_av') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Âncora de linha exige parte script ou script_av.');
  END IF;

  IF v_anchor_type = 'project' AND p_document_id IS NULL AND p_part <> 'summary' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Comentário geral do projeto exige parte summary ou documento vinculado.');
  END IF;

  IF p_document_id IS NOT NULL THEN
    SELECT * INTO v_doc
    FROM public.studio_project_documents
    WHERE id = p_document_id
      AND project_id = v_share.project_id
    LIMIT 1;

    IF v_doc.id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Documento não encontrado neste projeto.');
    END IF;

    IF p_part = 'script_av' AND v_doc.doc_kind <> 'script_av' THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Documento não pertence à parte script_av.');
    END IF;

    IF p_part = 'script' AND v_doc.doc_kind NOT IN ('proposta', 'roteiro', 'legenda', 'notas') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Documento não pertence à parte script.');
    END IF;
  END IF;

  BEGIN
    IF NULLIF(v_meta->>'parent_comment_id', '') IS NOT NULL THEN
      SELECT id INTO v_parent_id
      FROM public.studio_project_comments
      WHERE id = (v_meta->>'parent_comment_id')::UUID
        AND project_id = v_share.project_id
      LIMIT 1;
    END IF;

    INSERT INTO public.studio_project_comments (
      project_id,
      document_id,
      parent_comment_id,
      anchor_type,
      line_start,
      line_end,
      quoted_text,
      suggested_replacement,
      canvas_slide_id,
      canvas_x,
      canvas_y,
      video_timestamp_sec,
      body_markdown,
      status,
      author_id
    )
    VALUES (
      v_share.project_id,
      p_document_id,
      v_parent_id,
      v_anchor_type,
      NULLIF(v_meta->>'line_start', '')::INT,
      NULLIF(v_meta->>'line_end', '')::INT,
      NULLIF(v_meta->>'quoted_text', ''),
      NULLIF(v_meta->>'suggested_replacement', ''),
      NULLIF(v_meta->>'canvas_slide_id', ''),
      NULLIF(v_meta->>'canvas_x', '')::REAL,
      NULLIF(v_meta->>'canvas_y', '')::REAL,
      NULLIF(v_meta->>'video_timestamp_sec', '')::DOUBLE PRECISION,
      v_clean_body,
      'open',
      v_uid
    )
    RETURNING * INTO v_comment;
  EXCEPTION
    WHEN invalid_text_representation THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Metadados de âncora inválidos.');
  END;

  RETURN jsonb_build_object('ok', true, 'comment', to_jsonb(v_comment));
END;
$$;

REVOKE ALL ON FUNCTION public.add_shared_project_comment(TEXT, TEXT, TEXT, TEXT, JSONB, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_shared_project_comment(TEXT, TEXT, TEXT, TEXT, JSONB, UUID) TO authenticated;

-- 5. RPC Autenticada: commit_shared_project_branch
CREATE OR REPLACE FUNCTION public.commit_shared_project_branch(
  p_token TEXT,
  p_document_id UUID,
  p_content TEXT,
  p_commit_message TEXT DEFAULT 'Contribuição externa'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_token TEXT := trim(COALESCE(p_token, ''));
  v_share public.studio_project_shares%ROWTYPE;
  v_doc public.studio_project_documents%ROWTYPE;
  v_branch_name TEXT;
  v_candidate_name TEXT;
  v_suffix INT := 1;
  v_branch public.studio_document_branches%ROWTYPE;
  v_main_head_commit_id UUID;
  v_next_version INT;
  v_commit public.studio_document_commits%ROWTYPE;
  v_clean_msg TEXT := COALESCE(NULLIF(trim(p_commit_message), ''), 'Contribuição externa');
  v_has_branch_vault_sync BOOLEAN := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Autenticação necessária para enviar contribuição.');
  END IF;

  IF v_clean_token = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Token inválido.');
  END IF;

  SELECT * INTO v_share
  FROM public.studio_project_shares
  WHERE token = v_clean_token
  LIMIT 1;

  IF v_share.id IS NULL OR v_share.revoked_at IS NOT NULL OR (v_share.expires_at IS NOT NULL AND v_share.expires_at <= now()) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Link de compartilhamento inválido, expirado ou revogado.');
  END IF;

  IF v_share.permission_level <> 'write' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Este link não possui permissão de edição.');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.studio_projects sp
    WHERE sp.id = v_share.project_id AND sp.phase = 'arquivado'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Este projeto foi arquivado.');
  END IF;

  SELECT * INTO v_doc
  FROM public.studio_project_documents
  WHERE id = p_document_id
    AND project_id = v_share.project_id
  LIMIT 1;

  IF v_doc.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Documento não encontrado neste projeto.');
  END IF;

  IF v_doc.doc_kind = 'script_av' THEN
    IF NOT ('script_av' = ANY(v_share.allowed_parts)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Edição de roteiro AV não autorizada neste link.');
    END IF;
  ELSIF v_doc.doc_kind IN ('proposta', 'roteiro', 'legenda', 'notas') THEN
    IF NOT ('script' = ANY(v_share.allowed_parts)) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Edição de roteiro/documento não autorizada neste link.');
    END IF;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'Tipo de documento não suportado para edição compartilhada.');
  END IF;

  v_branch_name := 'shared/' || v_uid::text;

  SELECT * INTO v_branch
  FROM public.studio_document_branches
  WHERE document_id = p_document_id
    AND (branch_name = v_branch_name OR branch_name LIKE v_branch_name || '-%')
    AND status = 'open'
    AND deleted_at IS NULL
  ORDER BY updated_at DESC
  LIMIT 1;

  IF v_branch.id IS NULL THEN
    -- Evita erro 23505 em uq_studio_doc_branch_name_active se houver branch anterior merged/archived
    v_candidate_name := v_branch_name;
    WHILE EXISTS (
      SELECT 1
      FROM public.studio_document_branches
      WHERE document_id = p_document_id
        AND branch_name = v_candidate_name
        AND deleted_at IS NULL
    ) LOOP
      v_suffix := v_suffix + 1;
      v_candidate_name := v_branch_name || '-' || v_suffix::text;
    END LOOP;
    v_branch_name := v_candidate_name;

    SELECT head_commit_id INTO v_main_head_commit_id
    FROM public.studio_document_branches
    WHERE document_id = p_document_id
      AND is_main = true
      AND deleted_at IS NULL
    LIMIT 1;

    INSERT INTO public.studio_document_branches (
      document_id,
      project_id,
      branch_name,
      is_main,
      base_commit_id,
      current_content,
      current_version,
      status,
      created_by,
      owner_user_id,
      branch_description
    )
    VALUES (
      p_document_id,
      v_share.project_id,
      v_branch_name,
      false,
      v_main_head_commit_id,
      COALESCE(p_content, ''),
      1,
      'open',
      v_uid,
      NULL,
      COALESCE(NULLIF(trim(v_share.label), ''), 'Contribuição via link compartilhado')
    )
    RETURNING * INTO v_branch;

    INSERT INTO public.studio_document_commits (
      document_id,
      branch_id,
      parent_commit_id,
      version_number,
      content,
      commit_message,
      author_id,
      approval_status
    )
    VALUES (
      p_document_id,
      v_branch.id,
      v_main_head_commit_id,
      1,
      COALESCE(p_content, ''),
      v_clean_msg,
      v_uid,
      'pending_review'
    )
    RETURNING * INTO v_commit;

    UPDATE public.studio_document_branches
    SET head_commit_id = v_commit.id
    WHERE id = v_branch.id
    RETURNING * INTO v_branch;
  ELSE
    v_next_version := COALESCE(v_branch.current_version, 0) + 1;

    INSERT INTO public.studio_document_commits (
      document_id,
      branch_id,
      parent_commit_id,
      version_number,
      content,
      commit_message,
      author_id,
      approval_status
    )
    VALUES (
      p_document_id,
      v_branch.id,
      v_branch.head_commit_id,
      v_next_version,
      COALESCE(p_content, ''),
      v_clean_msg,
      v_uid,
      'pending_review'
    )
    RETURNING * INTO v_commit;

    UPDATE public.studio_document_branches
    SET current_content = COALESCE(p_content, ''),
        current_version = v_next_version,
        head_commit_id = v_commit.id,
        updated_at = timezone('utc'::text, now())
    WHERE id = v_branch.id
    RETURNING * INTO v_branch;
  END IF;

  -- Anti-crash Org Vault: não dispara sync do Vault em sessão guest; marca pending
  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'studio_document_branches'
      AND column_name = 'vault_sync_status'
  ) INTO v_has_branch_vault_sync;

  IF v_has_branch_vault_sync THEN
    EXECUTE 'UPDATE public.studio_document_branches SET vault_sync_status = ''pending'' WHERE id = $1'
      USING v_branch.id;
  END IF;

  UPDATE public.studio_projects
  SET vault_sync_status = 'pending'
  WHERE id = v_share.project_id
    AND vault_sync_status IS DISTINCT FROM 'pending';

  RETURN jsonb_build_object(
    'ok', true,
    'branch', to_jsonb(v_branch),
    'commit', to_jsonb(v_commit)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.commit_shared_project_branch(TEXT, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.commit_shared_project_branch(TEXT, UUID, TEXT, TEXT) TO authenticated;
