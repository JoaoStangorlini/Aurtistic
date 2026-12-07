-- Este programa é um software livre (Licença AGPLv3)
-- Migration 40: Wave 0 - Blinda share links contra arquivos cobertos por .portignore
-- Adiciona coluna is_portignored em public.user_files_index e atualiza RPCs de listagem de share_links.

ALTER TABLE public.user_files_index
  ADD COLUMN IF NOT EXISTS is_portignored BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_user_files_index_portignored
  ON public.user_files_index (vault_scope_key, relative_path)
  WHERE is_portignored = true;

CREATE OR REPLACE FUNCTION public.unlock_and_list_share_link(p_token TEXT, p_pin TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_link public.share_links%ROWTYPE;
  v_pin_res JSONB;
  v_folder_clean TEXT;
  v_folder_prefix TEXT;
  v_org_slug TEXT;
  v_files JSONB;
BEGIN
  SELECT * INTO v_link
  FROM public.share_links
  WHERE token = btrim(COALESCE(p_token, ''))
    AND (expires_at IS NULL OR expires_at > timezone('utc'::text, now()))
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'error', 'Link de prova inválido ou expirado.');
  END IF;

  v_pin_res := public._verify_and_track_share_link_pin(v_link.id, p_pin);
  IF NOT COALESCE((v_pin_res->>'ok')::boolean, false) THEN
    RETURN v_pin_res;
  END IF;

  v_folder_clean := regexp_replace(btrim(COALESCE(v_link.folder_path, '')), '^/+|/+$', '', 'g');
  IF v_folder_clean = '' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_SCOPE', 'error', 'Pasta compartilhada inválida.');
  END IF;
  v_folder_prefix := v_folder_clean || '/';

  IF v_link.organization_id IS NOT NULL THEN
    SELECT slug INTO v_org_slug FROM public.organizations WHERE id = v_link.organization_id LIMIT 1;
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(f)), '[]'::jsonb) INTO v_files
  FROM (
    SELECT *
    FROM public.user_files_index ufi
    WHERE (
        (v_link.organization_id IS NOT NULL AND ufi.organization_id = v_link.organization_id)
        OR
        (v_link.organization_id IS NULL AND ufi.user_id = v_link.user_id AND ufi.organization_id IS NULL)
      )
      AND (ufi.relative_path = v_folder_clean OR left(ufi.relative_path, char_length(v_folder_prefix)) = v_folder_prefix)
      AND ufi.is_directory = false
      AND COALESCE(ufi.is_portignored, false) = false
    ORDER BY ufi.display_order ASC, ufi.filename ASC
  ) f;

  RETURN jsonb_build_object(
    'ok', true,
    'link', jsonb_build_object(
      'id', v_link.id,
      'user_id', v_link.user_id,
      'organization_id', v_link.organization_id,
      'org_slug', v_org_slug,
      'folder_path', v_link.folder_path,
      'album_title', v_link.album_title,
      'mode', v_link.mode,
      'allow_download', v_link.allow_download,
      'expires_at', v_link.expires_at
    ),
    'files', v_files
  );
END;
$$;

REVOKE ALL ON FUNCTION public.unlock_and_list_share_link(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.unlock_and_list_share_link(TEXT, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_share_link_files_by_token(p_token TEXT)
RETURNS SETOF public.user_files_index
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_link public.share_links%ROWTYPE;
  v_folder_clean TEXT;
  v_folder_prefix TEXT;
BEGIN
  SELECT * INTO v_link
  FROM public.share_links
  WHERE token = btrim(COALESCE(p_token, ''))
    AND (expires_at IS NULL OR expires_at > timezone('utc'::text, now()))
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_folder_clean := regexp_replace(btrim(COALESCE(v_link.folder_path, '')), '^/+|/+$', '', 'g');
  IF v_folder_clean = '' THEN
    RETURN;
  END IF;
  v_folder_prefix := v_folder_clean || '/';

  RETURN QUERY
  SELECT *
  FROM public.user_files_index ufi
  WHERE (
      (v_link.organization_id IS NOT NULL AND ufi.organization_id = v_link.organization_id)
      OR
      (v_link.organization_id IS NULL AND ufi.user_id = v_link.user_id AND ufi.organization_id IS NULL)
    )
    AND (ufi.relative_path = v_folder_clean OR left(ufi.relative_path, char_length(v_folder_prefix)) = v_folder_prefix)
    AND ufi.is_directory = false
    AND COALESCE(ufi.is_portignored, false) = false
  ORDER BY ufi.display_order ASC, ufi.filename ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_share_link_files_by_token(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_share_link_files_by_token(TEXT) TO service_role;
