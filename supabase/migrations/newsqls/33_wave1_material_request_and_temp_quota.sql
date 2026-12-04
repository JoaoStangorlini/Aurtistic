-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- Migration 33: Wave 1 - Material Request (project_id, dimensao, ordem_manual)
--               & Temp Task Attachments Micro-quota (10 MB / 30 dias) + Promoção
-- ============================================================================

-- 1. Atualizar RPC create_studio_material_request_and_task para gravar:
--    - tasks.project_id = p_project_id
--    - tasks.dimensao = COALESCE(NULLIF(trim(sp.dimensao), ''), org.name)
--    - tasks.ordem_manual = COALESCE((SELECT MAX(ordem_manual) + 1 FROM public.tasks WHERE project_id = p_project_id), 0)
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
  v_project_dimensao TEXT;
  v_org_name TEXT;
  v_resolved_dimensao TEXT;
  v_next_ordem_manual INTEGER;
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

  SELECT o.name
    INTO v_org_name
    FROM public.organizations o
   WHERE o.id = p_organization_id;

  IF p_project_id IS NOT NULL THEN
    SELECT sp.dimensao
      INTO v_project_dimensao
      FROM public.studio_projects sp
     WHERE sp.id = p_project_id
       AND sp.organization_id = p_organization_id;

    IF NOT FOUND THEN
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

  v_resolved_dimensao := COALESCE(NULLIF(trim(v_project_dimensao), ''), v_org_name);
  v_next_ordem_manual := COALESCE(
    (SELECT MAX(t.ordem_manual) + 1 FROM public.tasks t WHERE t.project_id = p_project_id),
    0
  );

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
    dimensao,
    ordem_manual,
    prazo,
    user_id,
    organization_id,
    project_id,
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
    v_resolved_dimensao,
    v_next_ordem_manual,
    p_due_date,
    v_task_owner_user_id,
    p_organization_id,
    p_project_id,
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
    'dimensao', v_resolved_dimensao,
    'ordem_manual', v_next_ordem_manual,
    'status', 'open'
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_studio_material_request_and_task(
  UUID, UUID, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, UUID
) TO authenticated, service_role;

-- 2. Colunas e índice parcial para anexos temporários de tarefas em user_files_index
ALTER TABLE public.user_files_index
  ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE;

ALTER TABLE public.user_files_index
  ADD COLUMN IF NOT EXISTS is_temp_task_attachment BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.user_files_index
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_user_files_temp_expires
  ON public.user_files_index (expires_at)
  WHERE is_temp_task_attachment = true AND expires_at IS NOT NULL;

-- 3. Trigger de promoção automática ao aprovar conta em user_storage_profiles
--    (sem mover arquivos fisicamente no disco; apenas remove flag temporária e TTL)
CREATE OR REPLACE FUNCTION public.promote_temp_attachments_on_approval()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.user_files_index
     SET is_temp_task_attachment = false,
         expires_at = NULL,
         updated_at = timezone('utc'::text, now())
   WHERE user_id = NEW.user_id
     AND is_temp_task_attachment = true;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_promote_temp_attachments_on_approval ON public.user_storage_profiles;

CREATE TRIGGER trg_promote_temp_attachments_on_approval
  AFTER UPDATE OF approval_status ON public.user_storage_profiles
  FOR EACH ROW
  WHEN (NEW.approval_status = 'approved' AND OLD.approval_status IS DISTINCT FROM 'approved')
  EXECUTE FUNCTION public.promote_temp_attachments_on_approval();
