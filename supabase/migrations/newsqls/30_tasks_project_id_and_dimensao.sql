-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- Migration 30: Vínculo Tarefa -> Projeto (tasks.project_id) & dimensao em studio_projects
-- ============================================================================

-- 1. Coluna tasks.project_id com ON DELETE SET NULL e índice
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.studio_projects(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_project_id
  ON public.tasks (project_id);

-- 2. Coluna studio_projects.dimensao para herança bidirecional Tarefa <-> Projeto
ALTER TABLE public.studio_projects
  ADD COLUMN IF NOT EXISTS dimensao TEXT;

CREATE INDEX IF NOT EXISTS idx_studio_projects_dimensao
  ON public.studio_projects (dimensao);
