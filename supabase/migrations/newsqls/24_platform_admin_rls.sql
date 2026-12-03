-- Este programa é um software livre (Licença AGPLv3)
-- Migration 24: Platform Admin RLS, archived_at em organizations e RPC de busca de usuários

-- 1. Coluna de arquivamento em public.organizations
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ DEFAULT NULL;

-- 2. Policies para public.organizations (Platform Global Admin)
DROP POLICY IF EXISTS "Platform global admins manage all organizations" ON public.organizations;
CREATE POLICY "Platform global admins manage all organizations"
  ON public.organizations
  FOR ALL
  TO authenticated
  USING (public.is_platform_global_admin())
  WITH CHECK (public.is_platform_global_admin());

-- 3. Policies para public.organization_members (Platform Global Admin)
DROP POLICY IF EXISTS "Platform global admins manage all organization_members" ON public.organization_members;
CREATE POLICY "Platform global admins manage all organization_members"
  ON public.organization_members
  FOR ALL
  TO authenticated
  USING (public.is_platform_global_admin())
  WITH CHECK (public.is_platform_global_admin());

-- 4. Policies para public.app_platform_admins (Platform Global Admin)
DROP POLICY IF EXISTS "Platform global admins manage app_platform_admins" ON public.app_platform_admins;
CREATE POLICY "Platform global admins manage app_platform_admins"
  ON public.app_platform_admins
  FOR ALL
  TO authenticated
  USING (public.is_platform_global_admin())
  WITH CHECK (public.is_platform_global_admin());

-- 5. Policy FOR SELECT em public.studio_projects (Platform Global Admin)
DROP POLICY IF EXISTS "Platform global admins read all studio_projects" ON public.studio_projects;
CREATE POLICY "Platform global admins read all studio_projects"
  ON public.studio_projects
  FOR SELECT
  TO authenticated
  USING (public.is_platform_global_admin());

-- 6. Policy FOR SELECT em public.user_profiles (Platform Global Admin)
DROP POLICY IF EXISTS "Platform global admins read all user_profiles" ON public.user_profiles;
CREATE POLICY "Platform global admins read all user_profiles"
  ON public.user_profiles
  FOR SELECT
  TO authenticated
  USING (public.is_platform_global_admin());

-- 7. RPC SECURITY DEFINER para buscar usuários em auth.users sem service_role
CREATE OR REPLACE FUNCTION public.search_users_for_platform_admin(
  p_query TEXT DEFAULT '',
  p_limit INT DEFAULT 20
)
RETURNS TABLE (
  id UUID,
  email TEXT,
  full_name TEXT,
  avatar_url TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_query TEXT := COALESCE(TRIM(p_query), '');
  v_escaped TEXT := regexp_replace(v_query, '([\\_%])', '\\\1', 'g');
  v_limit INT := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
BEGIN
  IF NOT public.is_platform_global_admin() THEN
    RAISE EXCEPTION 'Forbidden: platform global admin required';
  END IF;

  RETURN QUERY
  SELECT
    u.id,
    u.email::TEXT,
    COALESCE(
      NULLIF(TRIM(up.full_name), ''),
      NULLIF(TRIM(u.raw_user_meta_data->>'full_name'), ''),
      NULLIF(TRIM(u.raw_user_meta_data->>'name'), ''),
      split_part(u.email::TEXT, '@', 1)
    )::TEXT AS full_name,
    COALESCE(
      NULLIF(TRIM(up.avatar_url), ''),
      NULLIF(TRIM(u.raw_user_meta_data->>'avatar_url'), '')
    )::TEXT AS avatar_url
  FROM auth.users u
  LEFT JOIN public.user_profiles up ON up.id = u.id
  WHERE u.deleted_at IS NULL
    AND (
      v_query = ''
      OR u.email ILIKE '%' || v_escaped || '%' ESCAPE '\'
      OR COALESCE(up.full_name, '') ILIKE '%' || v_escaped || '%' ESCAPE '\'
      OR (u.raw_user_meta_data->>'full_name') ILIKE '%' || v_escaped || '%' ESCAPE '\'
      OR (u.raw_user_meta_data->>'name') ILIKE '%' || v_escaped || '%' ESCAPE '\'
    )
  ORDER BY u.created_at DESC
  LIMIT v_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.search_users_for_platform_admin(TEXT, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_users_for_platform_admin(TEXT, INT) TO authenticated;

-- 8. Trigger BEFORE DELETE para impedir remoção do último administrador global
CREATE OR REPLACE FUNCTION public.prevent_last_platform_admin_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_remaining INT;
BEGIN
  SELECT COUNT(*) INTO v_remaining
  FROM public.app_platform_admins
  WHERE user_id <> OLD.user_id;

  IF v_remaining = 0 THEN
    RAISE EXCEPTION 'Operação bloqueada: não é possível remover o último administrador global da plataforma.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_last_platform_admin_delete ON public.app_platform_admins;
CREATE TRIGGER trg_prevent_last_platform_admin_delete
  BEFORE DELETE ON public.app_platform_admins
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_last_platform_admin_delete();
