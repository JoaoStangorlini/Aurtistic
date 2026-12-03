-- Este programa é um software livre (Licença AGPLv3)
-- Migration 23: Fix 1 (Phantom Members FK) & Fix 2 (Platform Admin Seed)

-- Fix 1: Remover dinamicamente qualquer FK existente em organization_members(user_id)
-- e recriar com ON DELETE CASCADE (evitando FK duplicada)
DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  FOR v_constraint_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.organization_members'::regclass
      AND c.contype = 'f'
      AND a.attname = 'user_id'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.organization_members DROP CONSTRAINT IF EXISTS %I',
      v_constraint_name
    );
  END LOOP;
END $$;

ALTER TABLE public.organization_members
  ADD CONSTRAINT organization_members_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- Fix 2: Garantir que o owner da plataforma esteja em app_platform_admins
INSERT INTO public.app_platform_admins (user_id, granted_by, notes)
VALUES (
  'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e',
  'f2f1e6c9-a178-433f-9d87-37d6ce7ec94e',
  'Owner da plataforma Aurtistic'
)
ON CONFLICT (user_id) DO NOTHING;
