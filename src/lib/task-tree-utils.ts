// Este programa é um software livre (Licença AGPLv3)
import type { Task } from '@/types';

export interface TaskTreeNodeData {
  task: Task;
  depth: number;
  children: TaskTreeNodeData[];
  parentId: string | null;
}

export interface SubtaskCompletionStats {
  completed: number;
  total: number;
  percentage: number;
}

export type TaskTreeSource =
  | TaskTreeNodeData
  | TaskTreeNodeData[]
  | Map<string, TaskTreeNodeData>
  | Record<string, TaskTreeNodeData>;

export const MAX_TASK_TREE_DEPTH = 5;

const DEFAULT_COMPLETION_STATUSES = [
  'completa',
  'concluída',
  'concluida',
  'descartada',
];

function compareTasksByOrder(a: Task, b: Task): number {
  const orderDiff = (a.ordem_manual ?? 0) - (b.ordem_manual ?? 0);
  if (orderDiff !== 0) return orderDiff;
  return (a.created_at || '').localeCompare(b.created_at || '');
}

/**
 * Resolve o parent_id válido de uma tarefa, promovendo à raiz (null)
 * caso haja auto-referência, ciclo ou pai ausente na lista.
 */
function resolveSafeParentId(
  task: Task,
  taskMap: Map<string, Task>,
): string | null {
  if (!task.parent_id || task.parent_id === task.id) {
    return null;
  }

  const visited = new Set<string>([task.id]);
  let currId: string | null | undefined = task.parent_id;

  while (currId) {
    if (visited.has(currId)) {
      return null;
    }
    visited.add(currId);
    const parent = taskMap.get(currId);
    if (!parent) {
      return null;
    }
    currId = parent.parent_id;
  }

  return task.parent_id;
}

/**
 * Verifica se uma tarefa é considerada concluída com base nos status configurados.
 */
export function isTaskCompleted(
  task: Task,
  completionStatuses?: string[],
): boolean {
  const normalizedStatuses = (
    completionStatuses && completionStatuses.length > 0
      ? completionStatuses
      : DEFAULT_COMPLETION_STATUSES
  ).map((s) => s.trim().toLowerCase());

  return normalizedStatuses.includes((task.status || '').trim().toLowerCase());
}

/**
 * Monta a árvore recursiva de tarefas (profundidade 1..5) por `parent_id`,
 * ordenando filhos por `ordem_manual` ascendente (fallback `created_at`)
 * e protegendo contra ciclos e órfãos.
 */
export function buildTaskTree(
  tasks: Task[],
  rootTasks?: Task[],
): TaskTreeNodeData[] {
  const taskMap = new Map<string, Task>();
  for (const t of tasks) {
    taskMap.set(t.id, t);
  }
  if (rootTasks) {
    for (const rt of rootTasks) {
      if (!taskMap.has(rt.id)) {
        taskMap.set(rt.id, rt);
      }
    }
  }

  const safeParentById = new Map<string, string | null>();
  const childrenByParent = new Map<string, Task[]>();
  const derivedRoots: Task[] = [];

  for (const task of taskMap.values()) {
    const safeParentId = resolveSafeParentId(task, taskMap);
    safeParentById.set(task.id, safeParentId);

    if (safeParentId) {
      const bucket = childrenByParent.get(safeParentId);
      if (bucket) {
        bucket.push(task);
      } else {
        childrenByParent.set(safeParentId, [task]);
      }
    } else {
      derivedRoots.push(task);
    }
  }

  for (const siblings of childrenByParent.values()) {
    siblings.sort(compareTasksByOrder);
  }
  derivedRoots.sort(compareTasksByOrder);

  const roots = rootTasks ? rootTasks : derivedRoots;

  const buildNode = (
    task: Task,
    depth: number,
    pathVisited: Set<string>,
  ): TaskTreeNodeData => {
    const nextVisited = new Set(pathVisited);
    nextVisited.add(task.id);

    const rawChildren =
      depth < MAX_TASK_TREE_DEPTH ? childrenByParent.get(task.id) ?? [] : [];

    const children: TaskTreeNodeData[] = [];
    for (const child of rawChildren) {
      if (nextVisited.has(child.id)) continue;
      children.push(buildNode(child, depth + 1, nextVisited));
    }

    return {
      task,
      depth,
      children,
      parentId: safeParentById.get(task.id) ?? null,
    };
  };

  return roots.map((root) => buildNode(root, 1, new Set<string>()));
}

function findNodeInForest(
  nodes: TaskTreeNodeData[],
  taskId: string,
): TaskTreeNodeData | null {
  for (const node of nodes) {
    if (node.task.id === taskId) return node;
    const found = findNodeInForest(node.children, taskId);
    if (found) return found;
  }
  return null;
}

function resolveTargetNode(
  nodeOrMap: TaskTreeSource,
  taskId: string,
): TaskTreeNodeData | null {
  if (nodeOrMap instanceof Map) {
    return nodeOrMap.get(taskId) ?? null;
  }
  if (Array.isArray(nodeOrMap)) {
    return findNodeInForest(nodeOrMap, taskId);
  }
  if ('task' in nodeOrMap && 'children' in nodeOrMap) {
    const singleNode = nodeOrMap as TaskTreeNodeData;
    if (singleNode.task.id === taskId) return singleNode;
    return findNodeInForest(singleNode.children, taskId);
  }
  return (nodeOrMap as Record<string, TaskTreeNodeData>)[taskId] ?? null;
}

/**
 * Retorna a contagem exata de descendentes de uma tarefa na árvore.
 */
export function countTaskDescendants(
  nodeOrMap: TaskTreeSource,
  taskId: string,
): number {
  const target = resolveTargetNode(nodeOrMap, taskId);
  if (!target) return 0;

  const visited = new Set<string>([target.task.id]);
  let count = 0;

  const walk = (children: TaskTreeNodeData[]) => {
    for (const child of children) {
      if (visited.has(child.task.id)) continue;
      visited.add(child.task.id);
      count += 1;
      if (child.children.length > 0) {
        walk(child.children);
      }
    }
  };

  walk(target.children);
  return count;
}

/**
 * Calcula estatísticas de conclusão dos descendentes (`recursive`)
 * ou apenas dos filhos diretos (`direct`).
 */
export function getSubtaskCompletionStats(
  node: TaskTreeNodeData,
  mode: 'recursive' | 'direct' = 'recursive',
  completionStatuses?: string[],
): SubtaskCompletionStats {
  let completed = 0;
  let total = 0;

  if (mode === 'direct') {
    for (const child of node.children) {
      total += 1;
      if (isTaskCompleted(child.task, completionStatuses)) {
        completed += 1;
      }
    }
  } else {
    const visited = new Set<string>([node.task.id]);
    const walk = (children: TaskTreeNodeData[]) => {
      for (const child of children) {
        if (visited.has(child.task.id)) continue;
        visited.add(child.task.id);
        total += 1;
        if (isTaskCompleted(child.task, completionStatuses)) {
          completed += 1;
        }
        if (child.children.length > 0) {
          walk(child.children);
        }
      }
    };
    walk(node.children);
  }

  const percentage = total === 0 ? 0 : Math.round((completed / total) * 100);
  return { completed, total, percentage };
}

/**
 * Indica se é permitido adicionar um filho na profundidade informada.
 * - `enableMultilevel = true`: até 5 níveis (`depth < 5`)
 * - `enableMultilevel = false`: raiz (`depth = 1`) + 1 nível (`depth < 2`)
 */
export function canAddChildAtDepth(
  depth: number,
  enableMultilevel: boolean,
): boolean {
  return enableMultilevel ? depth < MAX_TASK_TREE_DEPTH : depth < 2;
}

/**
 * Reordena exclusivamente irmãos de mesmo `parent_id` e retorna
 * os pares `{ id, ordem_manual }` prontos para persistência em `updateTaskOrders`.
 */
export function reorderSiblings(
  siblings: Task[],
  sourceId: string,
  targetIdOrDirection: string | 'up' | 'down',
): Array<{ id: string; ordem_manual: number }> {
  const sourceTask = siblings.find((t) => t.id === sourceId);
  if (!sourceTask) return [];

  const targetParentId = sourceTask.parent_id ?? null;
  const sameParentSiblings = siblings
    .filter((t) => (t.parent_id ?? null) === targetParentId)
    .sort(compareTasksByOrder);

  const sourceIndex = sameParentSiblings.findIndex((t) => t.id === sourceId);
  if (sourceIndex === -1) return [];

  let targetIndex = -1;
  if (targetIdOrDirection === 'up') {
    targetIndex = sourceIndex - 1;
  } else if (targetIdOrDirection === 'down') {
    targetIndex = sourceIndex + 1;
  } else {
    targetIndex = sameParentSiblings.findIndex(
      (t) => t.id === targetIdOrDirection,
    );
  }

  if (
    targetIndex < 0 ||
    targetIndex >= sameParentSiblings.length ||
    targetIndex === sourceIndex
  ) {
    return [];
  }

  const reordered = [...sameParentSiblings];
  const [moved] = reordered.splice(sourceIndex, 1);
  reordered.splice(targetIndex, 0, moved);

  return reordered.map((task, index) => ({
    id: task.id,
    ordem_manual: index,
  }));
}
