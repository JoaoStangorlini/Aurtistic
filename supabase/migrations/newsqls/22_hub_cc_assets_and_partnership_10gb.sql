-- Este programa é um software livre (Licença AGPLv3)
-- Migration 22: Parceria 10 GB Pessoal (Orgs preservadas em 25 GB), marcador sso_synced,
-- ecosystem_links em user_files_index e tabela public.hub_cc_published_assets (staging -> CC BY 4.0)

-- 1. Marcador sso_synced em organization_members (reconciliação determinística HUB <-> Aurtistic)
ALTER TABLE public.organization_members
  ADD COLUMN IF NOT EXISTS sso_synced BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_org_members_org_sso_synced
  ON public.organization_members(organization_id, sso_synced)
  WHERE sso_synced = true;

-- 2. Coluna ecosystem_links em user_files_index para registrar vínculos com posts CC BY 4.0 do HUB
ALTER TABLE public.user_files_index
  ADD COLUMN IF NOT EXISTS ecosystem_links JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 3. Cota padrão pessoal de 10 GB (10737418240 bytes) sem reduzir contas aprovadas nem organizações (25 GB+ preservados)
ALTER TABLE public.storage_global_settings
  ALTER COLUMN default_quota_bytes SET DEFAULT 10737418240;

UPDATE public.storage_global_settings
SET default_quota_bytes = 10737418240,
    updated_at = timezone('utc'::text, now())
WHERE id = 1;

ALTER TABLE public.user_storage_profiles
  ALTER COLUMN quota_limit_bytes SET DEFAULT 10737418240;

UPDATE public.user_storage_profiles
SET quota_limit_bytes = 10737418240,
    updated_at = timezone('utc'::text, now())
WHERE approval_status = 'pending'
  AND used_bytes = 0
  AND quota_limit_bytes = 26843545600;

-- 4. Tabela de controle de ativos anexados em rascunho (draft_staged) e promovidos a CC BY 4.0 (published_cc)
CREATE TABLE IF NOT EXISTS public.hub_cc_published_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  source_rel_path TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  storage_kind TEXT NOT NULL CHECK (storage_kind IN ('cloudinary', 'edge_permanent')),
  status TEXT NOT NULL DEFAULT 'draft_staged' CHECK (status IN ('draft_staged', 'published_cc', 'expired_orphan')),
  preview_url TEXT,
  public_url TEXT,
  edge_cc_rel_path TEXT,
  cloudinary_public_id TEXT,
  hub_post_id TEXT,
  pin_protected_source BOOLEAN NOT NULL DEFAULT false,
  staged_expires_at TIMESTAMPTZ NOT NULL DEFAULT (timezone('utc'::text, now()) + interval '14 days'),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_hub_cc_assets_owner_status
  ON public.hub_cc_published_assets(owner_user_id, status);

CREATE INDEX IF NOT EXISTS idx_hub_cc_assets_staged_expiry
  ON public.hub_cc_published_assets(status, staged_expires_at)
  WHERE status = 'draft_staged';

CREATE INDEX IF NOT EXISTS idx_hub_cc_assets_owner_source_path
  ON public.hub_cc_published_assets(owner_user_id, source_rel_path);

DROP TRIGGER IF EXISTS trg_hub_cc_published_assets_updated_at ON public.hub_cc_published_assets;
CREATE TRIGGER trg_hub_cc_published_assets_updated_at
  BEFORE UPDATE ON public.hub_cc_published_assets
  FOR EACH ROW
  EXECUTE FUNCTION public.set_aurtistic_ecosystem_updated_at();

ALTER TABLE public.hub_cc_published_assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "hub_cc_assets_select_owner_or_org" ON public.hub_cc_published_assets;
CREATE POLICY "hub_cc_assets_select_owner_or_org"
  ON public.hub_cc_published_assets
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() = owner_user_id
    OR (organization_id IS NOT NULL AND public.is_org_member(organization_id))
  );
