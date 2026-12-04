-- Este programa é um software livre (Licença AGPLv3)
-- ============================================================================
-- Migration 34: Wave 2 - Guarda Recursiva de Subtarefas (máx. 5 níveis,
--               anti-ciclo) e Garantia de FK ON DELETE CASCADE em tasks.parent_id
-- ============================================================================

-- 1. Garantir FK ON DELETE CASCADE em public.tasks(parent_id) -> public.tasks(id)
DO $$
DECLARE
  v_parent_attnum SMALLINT;
  v_has_cascade_fk BOOLEAN := FALSE;
  v_con RECORD;
BEGIN
  SELECT attnum
  INTO v_parent_attnum
  FROM pg_attribute
  WHERE attrelid = 'public.tasks'::regclass
    AND attname = 'parent_id'
    AND NOT attisdropped;

  IF v_parent_attnum IS NULL THEN
    RAISE EXCEPTION 'Coluna public.tasks.parent_id não encontrada.';
  END IF;

  -- Remove quaisquer FKs de parent_id -> public.tasks(id) sem ON DELETE CASCADE
  FOR v_con IN
    SELECT conname, confdeltype
    FROM pg_constraint
    WHERE conrelid = 'public.tasks'::regclass
      AND confrelid = 'public.tasks'::regclass
      AND contype = 'f'
      AND conkey = ARRAY[v_parent_attnum]
  LOOP
    IF v_con.confdeltype = 'c' THEN
      v_has_cascade_fk := TRUE;
    ELSE
      EXECUTE format('ALTER TABLE public.tasks DROP CONSTRAINT %I', v_con.conname);
    END IF;
  END LOOP;

  IF NOT v_has_cascade_fk THEN
    ALTER TABLE public.tasks
      ADD CONSTRAINT tasks_parent_id_fkey
      FOREIGN KEY (parent_id)
      REFERENCES public.tasks(id)
      ON DELETE CASCADE;
  END IF;
END
$$;

-- Nota: idx_tasks_parent_order já foi criado na migration 09_tasks_multi_subteams_and_subtasks_delegation.sql.

-- 2. Função e Trigger de guarda hierárquica (máximo 5 níveis + anti-ciclo)
CREATE OR REPLACE FUNCTION public.guard_tasks_hierarchy()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ancestor_depth INTEGER := 0;
  v_subtree_height INTEGER := 0;
  v_cycle_detected BOOLEAN := FALSE;
BEGIN
  -- Tarefa raiz não possui restrição de profundidade
  IF NEW.parent_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Auto-referência direta
  IF NEW.id IS NOT NULL AND NEW.parent_id = NEW.id THEN
    RAISE EXCEPTION 'Uma tarefa não pode ser subtarefa de si mesma.'
      USING ERRCODE = '22023';
  END IF;

  -- Sobe a árvore de ancestrais a partir de NEW.parent_id
  -- Raiz tem depth = 1, portanto se NEW.parent_id é raiz, v_ancestor_depth = 1.
  WITH RECURSIVE ancestors(id, parent_id, depth, visited) AS (
    SELECT
      t.id,
      t.parent_id,
      1,
      ARRAY[t.id]
    FROM public.tasks t
    WHERE t.id = NEW.parent_id
    UNION ALL
    SELECT
      p.id,
      p.parent_id,
      a.depth + 1,
      a.visited || p.id
    FROM ancestors a
    JOIN public.tasks p ON p.id = a.parent_id
    WHERE a.parent_id IS NOT NULL
      AND a.depth < 16
      AND NOT (p.id = ANY(a.visited))
  )
  SELECT
    COALESCE(MAX(depth), 0),
    COALESCE(BOOL_OR(id = NEW.id OR parent_id = NEW.id), FALSE)
  INTO v_ancestor_depth, v_cycle_detected
  FROM ancestors;

  IF v_cycle_detected THEN
    RAISE EXCEPTION 'Ciclo detectado na hierarquia de subtarefas.'
      USING ERRCODE = '22023';
  END IF;

  -- Em UPDATE, calcula a altura máxima da subárvore abaixo de NEW.id (0 se folha)
  IF TG_OP = 'UPDATE' AND NEW.id IS NOT NULL THEN
    WITH RECURSIVE descendants(id, height, visited) AS (
      SELECT
        t.id,
        1,
        ARRAY[NEW.id, t.id]
      FROM public.tasks t
      WHERE t.parent_id = NEW.id
        AND t.id <> NEW.id
      UNION ALL
      SELECT
        c.id,
        d.height + 1,
        d.visited || c.id
      FROM descendants d
      JOIN public.tasks c ON c.parent_id = d.id
      WHERE d.height < 16
        AND NOT (c.id = ANY(d.visited))
    )
    SELECT COALESCE(MAX(height), 0)
    INTO v_subtree_height
    FROM descendants;
  ELSE
    v_subtree_height := 0;
  END IF;

  IF (v_ancestor_depth + 1 + v_subtree_height) > 5 THEN
    RAISE EXCEPTION 'Profundidade máxima de 5 níveis de subtarefas excedida.'
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tasks_hierarchy_guard ON public.tasks;
CREATE TRIGGER trg_tasks_hierarchy_guard
  BEFORE INSERT OR UPDATE OF parent_id ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_tasks_hierarchy();
