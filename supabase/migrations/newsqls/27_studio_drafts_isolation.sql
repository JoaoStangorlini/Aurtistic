-- Este programa é um software livre (Licença AGPLv3)
-- Migration: 27_studio_drafts_isolation.sql
-- Isolamento rigoroso por (scope_key, editor_type, project_id/draft_id) e histórico de Versões por projeto

BEGIN;

-- 1. Evolução não-destrutiva de studio_draft_versions
ALTER TABLE public.studio_draft_versions
  ADD COLUMN IF NOT EXISTS draft_id TEXT,
  ADD COLUMN IF NOT EXISTS editor_type TEXT DEFAULT 'imagem',
  ADD COLUMN IF NOT EXISTS is_custom_title BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS draft_status TEXT NOT NULL DEFAULT 'draft';

UPDATE public.studio_draft_versions
SET
  draft_id = COALESCE(draft_id, 'draft-slot-' || slot_index::text),
  editor_type = COALESCE(editor_type, COALESCE(draft_payload->>'editorType', draft_payload->>'editorMode', 'imagem'))
WHERE draft_id IS NULL OR editor_type IS NULL;

CREATE INDEX IF NOT EXISTS idx_studio_draft_isolated_key
  ON public.studio_draft_versions (user_id, scope_key, editor_type, draft_id);

-- 2. Tabela dedicada para histórico de Versões isolado por projeto/rascunho e editorType
CREATE TABLE IF NOT EXISTS public.studio_project_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  scope_key TEXT NOT NULL,
  editor_type TEXT NOT NULL CHECK (editor_type IN ('imagem', 'grafica', 'video')),
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  aspect_ratio TEXT NOT NULL DEFAULT '1:1',
  slides_count INT NOT NULL DEFAULT 1,
  label TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'autosave', 'restore')),
  draft_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_studio_project_versions_lookup
  ON public.studio_project_versions (scope_key, editor_type, project_id, created_at DESC);

ALTER TABLE public.studio_project_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own studio project versions" ON public.studio_project_versions;
CREATE POLICY "Users manage own studio project versions"
  ON public.studio_project_versions
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Org members read org studio project versions" ON public.studio_project_versions;
CREATE POLICY "Org members read org studio project versions"
  ON public.studio_project_versions
  FOR SELECT
  TO authenticated
  USING (
    org_id IS NOT NULL AND
    EXISTS (
      SELECT 1 FROM public.organization_members om
      WHERE om.organization_id = studio_project_versions.org_id
        AND om.user_id = auth.uid()
    )
  );

COMMIT;
