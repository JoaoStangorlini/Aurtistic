-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- TESTE DE INTEGRIDADE, TRIGGERS E RLS — MIGRATION 21 (M1A)
-- Executado inteiramente dentro de BEGIN ... ROLLBACK para não alterar dados reais.
-- Uso: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/test_studio_v21_rls.sql
-- ============================================================================

BEGIN;

-- ============================================================================
-- BLOCO 1: VERIFICAÇÃO ESTRUTURAL (TABELAS, COLUNAS, ÍNDICES PARCIAIS, FUNÇÕES, TRIGGERS)
-- ============================================================================
DO $$
DECLARE
  v_ok BOOLEAN;
  v_fn_src TEXT;
BEGIN
  -- 1.1 Novas tabelas obrigatórias
  FOREACH v_fn_src IN ARRAY ARRAY[
    'app_platform_admins',
    'studio_methodology_dimensions',
    'edge_health_alert_state'
  ] LOOP
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = v_fn_src
    ) INTO v_ok;
    IF NOT v_ok THEN
      RAISE EXCEPTION 'FALHA ESTRUTURAL: tabela public.% ausente', v_fn_src;
    END IF;
  END LOOP;

  -- 1.2 Novas colunas em studio_projects
  FOREACH v_fn_src IN ARRAY ARRAY[
    'parent_project_id',
    'derived_from_methodology_version',
    'methodology_json',
    'methodology_version',
    'drive_folder_path',
    'video_timeline_payload',
    'video_timeline_version',
    'hub_post_metadata',
    'hub_channel'
  ] LOOP
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'studio_projects' AND column_name = v_fn_src
    ) INTO v_ok;
    IF NOT v_ok THEN
      RAISE EXCEPTION 'FALHA ESTRUTURAL: coluna studio_projects.% ausente', v_fn_src;
    END IF;
  END LOOP;

  -- 1.3 Coluna video_timestamp_sec em studio_project_comments
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'studio_project_comments' AND column_name = 'video_timestamp_sec'
  ) INTO v_ok;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'FALHA ESTRUTURAL: coluna studio_project_comments.video_timestamp_sec ausente';
  END IF;

  -- 1.4 Colunas de atalho virtual em user_files_index
  FOREACH v_fn_src IN ARRAY ARRAY[
    'is_virtual_shortcut',
    'shortcut_target_path',
    'shortcut_target_org_id',
    'display_name_snapshot'
  ] LOOP
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'user_files_index' AND column_name = v_fn_src
    ) INTO v_ok;
    IF NOT v_ok THEN
      RAISE EXCEPTION 'FALHA ESTRUTURAL: coluna user_files_index.% ausente', v_fn_src;
    END IF;
  END LOOP;

  -- 1.5 Os 2 índices parciais únicos obrigatórios em studio_methodology_dimensions
  SELECT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'studio_methodology_dimensions'
      AND indexname = 'uq_studio_methodology_dimensions_global_key'
      AND indexdef ILIKE '%UNIQUE%'
      AND indexdef ILIKE '%organization_id IS NULL%'
  ) INTO v_ok;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'FALHA ESTRUTURAL: índice parcial único global em studio_methodology_dimensions ausente';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'studio_methodology_dimensions'
      AND indexname = 'uq_studio_methodology_dimensions_org_key'
      AND indexdef ILIKE '%UNIQUE%'
      AND indexdef ILIKE '%organization_id IS NOT NULL%'
  ) INTO v_ok;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'FALHA ESTRUTURAL: índice parcial único org em studio_methodology_dimensions ausente';
  END IF;

  -- 1.6 Triggers obrigatórios
  FOREACH v_fn_src IN ARRAY ARRAY[
    'trg_validate_studio_project_parent',
    'trg_protect_studio_project_approval',
    'trg_protect_methodology_dimension_approval',
    'trg_prevent_virtual_shortcut_loops',
    'trg_sync_task_status_to_org_request'
  ] LOOP
    SELECT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = v_fn_src
    ) INTO v_ok;
    IF NOT v_ok THEN
      RAISE EXCEPTION 'FALHA ESTRUTURAL: trigger % ausente', v_fn_src;
    END IF;
  END LOOP;

  -- 1.7 Zero UUID hardcoded na definição de is_platform_global_admin()
  SELECT prosrc INTO v_fn_src
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'is_platform_global_admin'
  LIMIT 1;
  IF v_fn_src IS NULL OR v_fn_src ~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' THEN
    RAISE EXCEPTION 'FALHA SEGURANÇA: is_platform_global_admin ausente ou contém UUID hardcoded';
  END IF;

  -- 1.8 Seed inicial de edge_health_alert_state presente com cooldown = 20 min
  SELECT EXISTS (
    SELECT 1 FROM public.edge_health_alert_state
    WHERE service_key = 'edge_primary' AND cooldown_minutes = 20
  ) INTO v_ok;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'FALHA ESTRUTURAL: seed edge_primary em edge_health_alert_state ausente';
  END IF;

  RAISE NOTICE '[PASS] BLOCO 1: Estrutura, colunas, 2 índices parciais, triggers e zero UUID hardcoded OK';
END $$;

-- ============================================================================
-- BLOCO 2: TESTES COMPORTAMENTAIS REAIS DE CONSTRAINTS, TRIGGERS, RPCs E RLS
-- ============================================================================
DO $$
DECLARE
  v_admin_uid UUID := gen_random_uuid();
  v_member_uid UUID := gen_random_uuid();
  v_outsider_uid UUID := gen_random_uuid();
  v_global_admin_uid UUID := gen_random_uuid();

  v_org_a UUID;
  v_org_b UUID;
  v_subteam_a1 UUID;
  v_subteam_a2 UUID;
  v_subteam_b1 UUID;
  v_member_a_id UUID;

  v_proj_a1 UUID;
  v_proj_a2 UUID;
  v_proj_a3 UUID;
  v_proj_b1 UUID;

  v_dim_id UUID;
  v_rpc_res JSONB;
  v_req_id UUID;
  v_task_id UUID;
  v_req_status TEXT;
  v_req_delivery TEXT;
  v_cnt INT;
  v_caught BOOLEAN;
BEGIN
  -- --------------------------------------------------------------------------
  -- Setup de fixtures isoladas (revertidas pelo ROLLBACK ao final)
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email)
  VALUES
    (v_admin_uid, 'admin-v21@test.local'),
    (v_member_uid, 'member-v21@test.local'),
    (v_outsider_uid, 'outsider-v21@test.local'),
    (v_global_admin_uid, 'global-v21@test.local');

  INSERT INTO public.organizations (name, slug, created_by, owner_user_id)
  VALUES ('Org Teste A V21', 'org-teste-a-v21-' || substr(v_admin_uid::text, 1, 8), v_admin_uid, v_admin_uid)
  RETURNING id INTO v_org_a;

  INSERT INTO public.organizations (name, slug, created_by, owner_user_id)
  VALUES ('Org Teste B V21', 'org-teste-b-v21-' || substr(v_outsider_uid::text, 1, 8), v_outsider_uid, v_outsider_uid)
  RETURNING id INTO v_org_b;

  PERFORM public.seed_default_organization_roles(v_org_a);
  PERFORM public.seed_default_organization_roles(v_org_b);

  INSERT INTO public.organization_subteams (organization_id, name, color)
  VALUES (v_org_a, 'Audiovisual', '#06B6D4')
  RETURNING id INTO v_subteam_a1;

  INSERT INTO public.organization_subteams (organization_id, name, color)
  VALUES (v_org_a, 'Comunicação Geral', '#9D4EDD')
  RETURNING id INTO v_subteam_a2;

  INSERT INTO public.organization_subteams (organization_id, name, color)
  VALUES (v_org_b, 'Núcleo B', '#10B981')
  RETURNING id INTO v_subteam_b1;

  INSERT INTO public.organization_members (organization_id, user_id, full_name, email, org_role, can_upload_org_vault, subteam_id)
  VALUES (v_org_a, v_admin_uid, 'Admin A', 'admin-v21@test.local', 'admin', true, v_subteam_a2);

  INSERT INTO public.organization_members (organization_id, user_id, full_name, email, org_role, can_upload_org_vault, subteam_id)
  VALUES (v_org_a, v_member_uid, 'Membro A', 'member-v21@test.local', 'member', true, v_subteam_a1)
  RETURNING id INTO v_member_a_id;

  INSERT INTO public.organization_members (organization_id, user_id, full_name, email, org_role, can_upload_org_vault, subteam_id)
  VALUES (v_org_b, v_outsider_uid, 'Admin B', 'outsider-v21@test.local', 'admin', true, v_subteam_b1);

  INSERT INTO public.app_platform_admins (user_id, role, notes)
  VALUES (v_global_admin_uid, 'global_admin', 'Fixture temporária M1A');

  -- --------------------------------------------------------------------------
  -- TESTE A: CHECKs expandidos (project_type, texto, video_timestamp, org_drive_entrega, JSON object)
  -- --------------------------------------------------------------------------
  INSERT INTO public.studio_projects (
    organization_id, subteam_id, created_by, title, project_type,
    methodology_json, methodology_version, hub_channel, drive_folder_path
  ) VALUES (
    v_org_a, v_subteam_a1, v_admin_uid, 'Projeto Raiz Vídeo', 'video',
    '{"objectives": []}'::jsonb, 2, 'fluxo', '3 - Comunicação/Projetos Studio/raiz-1'
  ) RETURNING id INTO v_proj_a1;

  -- Valida formato legado restaurado 'texto' no CHECK de project_type
  UPDATE public.studio_projects SET project_type = 'texto' WHERE id = v_proj_a1;
  UPDATE public.studio_projects SET project_type = 'video' WHERE id = v_proj_a1;

  INSERT INTO public.studio_project_comments (
    project_id, anchor_type, video_timestamp_sec, body_markdown, author_id
  ) VALUES (
    v_proj_a1, 'video_timestamp', 42.5, 'Ajustar legenda científica neste segundo', v_admin_uid
  );

  INSERT INTO public.studio_publish_audit_log (
    project_id, organization_id, target, project_phase_snapshot, was_approved, was_override, published_by
  ) VALUES (
    v_proj_a1, v_org_a, 'org_drive_entrega', 'aprovado', true, false, v_admin_uid
  );

  -- Rejeita methodology_json não-objeto (array)
  v_caught := false;
  BEGIN
    UPDATE public.studio_projects SET methodology_json = '[]'::jsonb WHERE id = v_proj_a1;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE A: methodology_json array deveria falhar CHECK';
  END IF;

  -- Rejeita hub_channel inválido
  v_caught := false;
  BEGIN
    UPDATE public.studio_projects SET hub_channel = 'canal_invalido' WHERE id = v_proj_a1;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE A: hub_channel inválido deveria falhar CHECK';
  END IF;

  RAISE NOTICE '[PASS] TESTE A: CHECKs expandidos e JSON object validation OK';

  -- --------------------------------------------------------------------------
  -- TESTE B: parent_project_id (mesma-org + anti-ciclo WITH RECURSIVE + snapshot versão)
  -- --------------------------------------------------------------------------
  INSERT INTO public.studio_projects (
    organization_id, subteam_id, created_by, title, project_type, parent_project_id
  ) VALUES (
    v_org_a, v_subteam_a1, v_admin_uid, 'Post HUB Derivado', 'post_hub', v_proj_a1
  ) RETURNING id INTO v_proj_a2;

  -- Confirma herança automática de derived_from_methodology_version = 2
  SELECT COUNT(*) INTO v_cnt
  FROM public.studio_projects
  WHERE id = v_proj_a2 AND derived_from_methodology_version = 2;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FALHA TESTE B: derived_from_methodology_version deveria herdar versão 2 do pai';
  END IF;

  INSERT INTO public.studio_projects (
    organization_id, subteam_id, created_by, title, project_type, parent_project_id
  ) VALUES (
    v_org_a, v_subteam_a1, v_admin_uid, 'Panfleto Neto', 'panfleto', v_proj_a2
  ) RETURNING id INTO v_proj_a3;

  -- Ciclo de 3 níveis: A1 -> A2 -> A3 -> A1 deve ser bloqueado
  v_caught := false;
  BEGIN
    UPDATE public.studio_projects SET parent_project_id = v_proj_a3 WHERE id = v_proj_a1;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE B: ciclo 3-níveis parent_project_id não foi bloqueado';
  END IF;

  -- Projeto em Org B tentando apontar para pai em Org A deve ser bloqueado
  v_caught := false;
  BEGIN
    INSERT INTO public.studio_projects (
      organization_id, subteam_id, created_by, title, project_type, parent_project_id
    ) VALUES (
      v_org_b, v_subteam_b1, v_outsider_uid, 'Cross-org ilegal', 'poster', v_proj_a1
    ) RETURNING id INTO v_proj_b1;
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE B: parent_project_id cross-org não foi bloqueado';
  END IF;

  RAISE NOTICE '[PASS] TESTE B: parent_project_id mesma-org e anti-ciclo WITH RECURSIVE OK';

  -- --------------------------------------------------------------------------
  -- TESTE C: Trava 423 estendida em trg_protect_studio_project_approval
  -- --------------------------------------------------------------------------
  -- Promove v_proj_a2 para aprovado como Owner/Admin autenticado e testa bloqueio 423
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  UPDATE public.studio_projects
  SET phase = 'aprovado'
  WHERE id = v_proj_a2;

  -- Tentar mutar methodology_json em aprovado -> ERRCODE P0423
  v_caught := false;
  BEGIN
    UPDATE public.studio_projects SET methodology_json = '{"tampered": true}'::jsonb WHERE id = v_proj_a2;
  EXCEPTION WHEN SQLSTATE 'P0423' THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE C: mutação de methodology_json em aprovado não disparou P0423';
  END IF;

  -- Tentar mutar video_timeline_payload em aprovado -> ERRCODE P0423
  v_caught := false;
  BEGIN
    UPDATE public.studio_projects SET video_timeline_payload = '{"clips": []}'::jsonb WHERE id = v_proj_a2;
  EXCEPTION WHEN SQLSTATE 'P0423' THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE C: mutação de video_timeline_payload em aprovado não disparou P0423';
  END IF;

  -- Tentar mutar hub_post_metadata em aprovado -> ERRCODE P0423
  v_caught := false;
  BEGIN
    UPDATE public.studio_projects SET hub_post_metadata = '{"blocks": []}'::jsonb WHERE id = v_proj_a2;
  EXCEPTION WHEN SQLSTATE 'P0423' THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE C: mutação de hub_post_metadata em aprovado não disparou P0423';
  END IF;

  -- Tentar mutar parent_project_id em aprovado -> ERRCODE P0423
  v_caught := false;
  BEGIN
    UPDATE public.studio_projects SET parent_project_id = NULL WHERE id = v_proj_a2;
  EXCEPTION WHEN SQLSTATE 'P0423' THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE C: mutação de parent_project_id em aprovado não disparou P0423';
  END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE '[PASS] TESTE C: Trava 423 (P0423) estendida para JSONs e parent_project_id OK';

  -- --------------------------------------------------------------------------
  -- TESTE D: studio_methodology_dimensions (2 índices parciais + org/global status + RLS)
  -- --------------------------------------------------------------------------
  -- Membro comum sugere dimensão pendente na Org A
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_uid::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  INSERT INTO public.studio_methodology_dimensions (
    organization_id, dimension_key, label, prompt_question, tier
  ) VALUES (
    v_org_a, 'acessibilidade_libras', 'Acessibilidade em Libras', 'Haverá janela de Libras ou audiodescrição?', 'custom'
  ) RETURNING id INTO v_dim_id;

  -- Membro comum NÃO pode auto-aprovar org_approval_status
  v_caught := false;
  BEGIN
    UPDATE public.studio_methodology_dimensions SET org_approval_status = 'approved' WHERE id = v_dim_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE D: membro comum conseguiu aprovar org_approval_status';
  END IF;

  -- Admin da Org A aprova org_approval_status e solicita curadoria global, mas NÃO pode aprovar global
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);

  UPDATE public.studio_methodology_dimensions
  SET org_approval_status = 'approved', global_approval_status = 'requested'
  WHERE id = v_dim_id;

  v_caught := false;
  BEGIN
    UPDATE public.studio_methodology_dimensions SET global_approval_status = 'approved' WHERE id = v_dim_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE D: admin local conseguiu aprovar global_approval_status sem estar em app_platform_admins';
  END IF;

  -- Índice parcial único por org: duplicata case-insensitive na Org A deve falhar
  v_caught := false;
  BEGIN
    INSERT INTO public.studio_methodology_dimensions (
      organization_id, dimension_key, label, tier
    ) VALUES (
      v_org_a, 'acessibilidade_libras', 'Duplicada Org A', 'custom'
    );
  EXCEPTION WHEN unique_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE D: índice parcial único por org não bloqueou duplicata';
  END IF;

  -- Platform global admin aprova globalmente e cria dimensão global (organization_id IS NULL)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_global_admin_uid::text, 'role', 'authenticated')::text, true);

  UPDATE public.studio_methodology_dimensions
  SET global_approval_status = 'approved'
  WHERE id = v_dim_id;

  INSERT INTO public.studio_methodology_dimensions (
    organization_id, dimension_key, label, tier, org_approval_status, global_approval_status
  ) VALUES (
    NULL, 'rigor_fontes_v21', 'Rigor de Fontes', 'recommended', 'not_applicable', 'approved'
  );

  -- Índice parcial único global: segunda dimensão global com mesma key deve falhar (mesmo com org_id NULL!)
  v_caught := false;
  BEGIN
    INSERT INTO public.studio_methodology_dimensions (
      organization_id, dimension_key, label, tier, org_approval_status, global_approval_status
    ) VALUES (
      NULL, 'rigor_fontes_v21', 'Rigor de Fontes Duplicado', 'recommended', 'not_applicable', 'approved'
    );
  EXCEPTION WHEN unique_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE D: índice parcial único global (NULL) não bloqueou duplicata';
  END IF;

  -- Mesma key na Org B continua permitida
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_outsider_uid::text, 'role', 'authenticated')::text, true);
  INSERT INTO public.studio_methodology_dimensions (
    organization_id, dimension_key, label, tier
  ) VALUES (
    v_org_b, 'acessibilidade_libras', 'Libras Org B', 'custom'
  );

  EXECUTE 'RESET ROLE';
  RAISE NOTICE '[PASS] TESTE D: studio_methodology_dimensions (2 índices parciais, curadoria separada e app_platform_admins) OK';

  -- --------------------------------------------------------------------------
  -- TESTE E: Atalhos Virtuais anti-loop em user_files_index
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Provisiona pastas oficiais da Org A (testa também TESTE G: user_id NOT NULL + idempotência)
  v_rpc_res := public.provision_org_drive_folders(v_org_a, NULL);
  IF COALESCE((v_rpc_res->>'provisioned_count')::int, 0) < 15 THEN
    RAISE EXCEPTION 'FALHA TESTE G: provision_org_drive_folders provisionou menos pastas do que o esperado: %', v_rpc_res;
  END IF;
  -- Re-executa para validar idempotência
  v_rpc_res := public.provision_org_drive_folders(v_org_a, NULL);

  -- Atalho válido apontando para pasta física real
  INSERT INTO public.user_files_index (
    user_id, organization_id, relative_path, filename, mime_type, size_bytes, is_directory,
    is_virtual_shortcut, shortcut_target_path, shortcut_target_org_id, display_name_snapshot
  ) VALUES (
    v_admin_uid, v_org_a, '3 - Comunicação/Atalho Legado', 'Atalho Legado', 'inode/directory', 0, true,
    true, '1 - Equipe', v_org_a, 'Legado Equipe'
  );

  -- Auto-loop deve falhar
  v_caught := false;
  BEGIN
    INSERT INTO public.user_files_index (
      user_id, organization_id, relative_path, filename, mime_type, size_bytes, is_directory,
      is_virtual_shortcut, shortcut_target_path, shortcut_target_org_id
    ) VALUES (
      v_admin_uid, v_org_a, '2 - Administração/Loop', 'Loop', 'inode/directory', 0, true,
      true, '2 - Administração/Loop', v_org_a
    );
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE E: self-loop em atalho virtual não foi bloqueado';
  END IF;

  -- Cadeia atalho -> atalho deve falhar (anti-loop transitivo)
  v_caught := false;
  BEGIN
    INSERT INTO public.user_files_index (
      user_id, organization_id, relative_path, filename, mime_type, size_bytes, is_directory,
      is_virtual_shortcut, shortcut_target_path, shortcut_target_org_id
    ) VALUES (
      v_admin_uid, v_org_a, '2 - Administração/Cadeia', 'Cadeia', 'inode/directory', 0, true,
      true, '3 - Comunicação/Atalho Legado', v_org_a
    );
  EXCEPTION WHEN check_violation THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE E: cadeia atalho->atalho não foi bloqueada';
  END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE '[PASS] TESTE E & G: provision_org_drive_folders (user_id NOT NULL) e atalhos virtuais anti-loop OK';

  -- --------------------------------------------------------------------------
  -- TESTE F: create_studio_material_request_and_task + trigger AFTER UPDATE OF status em tasks
  -- --------------------------------------------------------------------------
  -- Outsider (Org B) não pode criar pedido na Org A
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_outsider_uid::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_caught := false;
  BEGIN
    PERFORM public.create_studio_material_request_and_task(
      v_org_a, v_proj_a1, v_subteam_a1, 'Pedido ilegal outsider', NULL, 'high', NULL, NULL
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE F: outsider conseguiu criar pedido cross-org';
  END IF;

  -- Membro da Org A cria pedido para subequipe Audiovisual
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_uid::text, 'role', 'authenticated')::text, true);
  v_rpc_res := public.create_studio_material_request_and_task(
    v_org_a, v_proj_a1, v_subteam_a1, 'Gravar take do experimento', 'Resolução 1080p horizontal', 'high', NULL, v_admin_uid
  );
  v_req_id := (v_rpc_res->>'request_id')::uuid;
  v_task_id := (v_rpc_res->>'task_id')::uuid;

  IF v_req_id IS NULL OR v_task_id IS NULL THEN
    RAISE EXCEPTION 'FALHA TESTE F: RPC não retornou request_id e task_id';
  END IF;

  -- Atualiza status + anexo na tarefa -> trigger sincroniza organization_requests automaticamente
  UPDATE public.tasks
  SET status = 'Concluído', delivery_file_path = '3 - Comunicação/Vídeos/brutos/take-exp01.mp4'
  WHERE id = v_task_id;

  SELECT status, delivery_file_path
  INTO v_req_status, v_req_delivery
  FROM public.organization_requests
  WHERE id = v_req_id;

  IF v_req_status <> 'resolved' OR v_req_delivery <> '3 - Comunicação/Vídeos/brutos/take-exp01.mp4' THEN
    RAISE EXCEPTION 'FALHA TESTE F: trigger tasks->organization_requests não sincronizou (status=%, delivery=%)', v_req_status, v_req_delivery;
  END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE '[PASS] TESTE F: create_studio_material_request_and_task + trigger AFTER UPDATE OF status OK';

  -- --------------------------------------------------------------------------
  -- TESTE H: transfer_subteam_assets_and_delete (zero delete em arquivos + display_name_snapshot)
  -- --------------------------------------------------------------------------
  -- Adiciona arquivo dentro da pasta da subequipe Audiovisual (v_subteam_a1)
  INSERT INTO public.user_files_index (
    user_id, organization_id, relative_path, filename, mime_type, size_bytes, is_directory
  ) VALUES (
    v_admin_uid, v_org_a, 'Equipes/' || v_subteam_a1::text || '/roteiro-bruto.md', 'roteiro-bruto.md', 'text/markdown', 128, false
  );

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Sem destino explícito deve falhar
  v_caught := false;
  BEGIN
    PERFORM public.transfer_subteam_assets_and_delete(v_org_a, v_subteam_a1, NULL, NULL);
  EXCEPTION WHEN invalid_parameter_value THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'FALHA TESTE H: transfer_subteam_assets_and_delete aceitou destino vazio';
  END IF;

  -- Transfere Audiovisual -> Comunicação Geral
  v_rpc_res := public.transfer_subteam_assets_and_delete(v_org_a, v_subteam_a1, v_subteam_a2, NULL);

  -- Confirma ZERO exclusão de arquivos
  SELECT COUNT(*) INTO v_cnt
  FROM public.user_files_index
  WHERE organization_id = v_org_a
    AND relative_path = 'Equipes/' || v_subteam_a1::text || '/roteiro-bruto.md';
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FALHA TESTE H: arquivo da subequipe excluída foi perdido ou apagado';
  END IF;

  -- Confirma criação do atalho virtual com display_name_snapshot legível (sem UUID)
  SELECT COUNT(*) INTO v_cnt
  FROM public.user_files_index
  WHERE organization_id = v_org_a
    AND is_virtual_shortcut = true
    AND shortcut_target_path = 'Equipes/' || v_subteam_a1::text
    AND display_name_snapshot = 'Arquivos de Audiovisual';
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FALHA TESTE H: atalho virtual com display_name_snapshot legível não foi criado';
  END IF;

  -- Confirma transferência do projeto, tarefa e membro para v_subteam_a2
  SELECT COUNT(*) INTO v_cnt FROM public.studio_projects WHERE id = v_proj_a1 AND subteam_id = v_subteam_a2;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FALHA TESTE H: studio_project não foi transferido para subequipe destino';
  END IF;

  SELECT COUNT(*) INTO v_cnt
  FROM public.tasks
  WHERE id = v_task_id
    AND subteam_id = v_subteam_a2
    AND v_subteam_a2 = ANY(assigned_subteam_ids)
    AND NOT (v_subteam_a1 = ANY(assigned_subteam_ids));
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FALHA TESTE H: tarefa não foi transferida corretamente (subteam_id/assigned_subteam_ids)';
  END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.organization_members WHERE id = v_member_a_id AND subteam_id = v_subteam_a2;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FALHA TESTE H: membro não foi transferido para subequipe destino';
  END IF;

  SELECT COUNT(*) INTO v_cnt FROM public.organization_subteams WHERE id = v_subteam_a1;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FALHA TESTE H: subequipe de origem não foi removida após transferência';
  END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE '[PASS] TESTE H: transfer_subteam_assets_and_delete (zero delete + atalho virtual + display_name_snapshot) OK';

  -- --------------------------------------------------------------------------
  -- TESTE I: edge_health_alert_state RLS (cooldown protegido de usuários comuns)
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member_uid::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT COUNT(*) INTO v_cnt FROM public.edge_health_alert_state;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FALHA TESTE I: usuário comum conseguiu ler edge_health_alert_state';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_global_admin_uid::text, 'role', 'authenticated')::text, true);
  SELECT COUNT(*) INTO v_cnt FROM public.edge_health_alert_state WHERE service_key = 'edge_primary';
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FALHA TESTE I: platform global admin deveria ler edge_health_alert_state';
  END IF;

  -- Mesmo global admin não pode alterar diretamente via authenticated (somente service_role server-side)
  UPDATE public.edge_health_alert_state SET cooldown_minutes = 1 WHERE service_key = 'edge_primary';
  EXECUTE 'RESET ROLE';

  SELECT cooldown_minutes INTO v_cnt FROM public.edge_health_alert_state WHERE service_key = 'edge_primary';
  IF v_cnt <> 20 THEN
    RAISE EXCEPTION 'FALHA TESTE I: cooldown_minutes em edge_health_alert_state foi alterado por authenticated (esperado 20, obtido %)', v_cnt;
  END IF;

  RAISE NOTICE '[PASS] TESTE I: edge_health_alert_state RLS & proteção de cooldown OK';
  RAISE NOTICE '=== TODOS OS TESTES SQL/RLS DA MIGRATION 21 (M1A) PASSARAM ===';
END $$;

ROLLBACK;
