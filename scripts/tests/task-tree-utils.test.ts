// Este programa é um software livre (Licença AGPLv3)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TASK_TREE_DEPTH,
  buildTaskTree,
  canAddChildAtDepth,
  countTaskDescendants,
  getSubtaskCompletionStats,
  reorderSiblings,
} from '../../src/lib/task-tree-utils.ts';
import type { Task } from '../../src/types/index.ts';

function makeTask(overrides: Partial<Task> & { id: string }): Task {
  return {
    nome: overrides.nome ?? `Task ${overrides.id}`,
    status: overrides.status ?? 'pendente',
    parent_id: overrides.parent_id ?? null,
    ordem_manual: overrides.ordem_manual ?? 0,
    created_at: overrides.created_at ?? '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as Task;
}

test('buildTaskTree: previne ciclos diretos, indiretos e auto-referência', () => {
  const tasks: Task[] = [
    makeTask({ id: 'self', parent_id: 'self', ordem_manual: 1 }),
    makeTask({ id: 'a', parent_id: 'b', ordem_manual: 2 }),
    makeTask({ id: 'b', parent_id: 'a', ordem_manual: 3 }),
    makeTask({ id: 'orphan', parent_id: 'missing-parent', ordem_manual: 4 }),
  ];

  const tree = buildTaskTree(tasks);
  const rootIds = tree.map((n) => n.task.id);

  assert.deepEqual(rootIds, ['self', 'a', 'b', 'orphan']);
  for (const node of tree) {
    assert.equal(node.depth, 1);
    assert.equal(node.parentId, null);
    assert.equal(node.children.length, 0);
  }
});

test('buildTaskTree & canAddChildAtDepth: respeita profundidade máxima 5', () => {
  assert.equal(MAX_TASK_TREE_DEPTH, 5);
  assert.equal(canAddChildAtDepth(4, true), true);
  assert.equal(canAddChildAtDepth(5, true), false);
  assert.equal(canAddChildAtDepth(1, false), true);
  assert.equal(canAddChildAtDepth(2, false), false);

  const chain: Task[] = [
    makeTask({ id: 'L1', parent_id: null }),
    makeTask({ id: 'L2', parent_id: 'L1' }),
    makeTask({ id: 'L3', parent_id: 'L2' }),
    makeTask({ id: 'L4', parent_id: 'L3' }),
    makeTask({ id: 'L5', parent_id: 'L4' }),
    makeTask({ id: 'L6', parent_id: 'L5' }),
    makeTask({ id: 'L7', parent_id: 'L6' }),
  ];

  const tree = buildTaskTree(chain);
  assert.equal(tree.length, 1);

  let curr = tree[0];
  let maxObservedDepth = curr.depth;
  while (curr.children.length > 0) {
    curr = curr.children[0];
    maxObservedDepth = Math.max(maxObservedDepth, curr.depth);
  }

  assert.equal(maxObservedDepth, 5);
  assert.equal(curr.task.id, 'L5');
  assert.equal(curr.children.length, 0);
});

test('countTaskDescendants & getSubtaskCompletionStats: contagem recursiva vs direta', () => {
  const tasks: Task[] = [
    makeTask({ id: 'root', parent_id: null, status: 'pendente' }),
    makeTask({ id: 'c1', parent_id: 'root', status: 'concluída', ordem_manual: 1 }),
    makeTask({ id: 'c2', parent_id: 'root', status: 'pendente', ordem_manual: 2 }),
    makeTask({ id: 'g1', parent_id: 'c2', status: 'completa', ordem_manual: 1 }),
    makeTask({ id: 'g2', parent_id: 'c2', status: 'descartada', ordem_manual: 2 }),
  ];

  const [rootNode] = buildTaskTree(tasks);
  assert.equal(countTaskDescendants(rootNode, 'root'), 4);
  assert.equal(countTaskDescendants(rootNode, 'c2'), 2);
  assert.equal(countTaskDescendants(rootNode, 'c1'), 0);

  const direct = getSubtaskCompletionStats(rootNode, 'direct');
  assert.deepEqual(direct, { completed: 1, total: 2, percentage: 50 });

  const recursive = getSubtaskCompletionStats(rootNode, 'recursive');
  assert.deepEqual(recursive, { completed: 3, total: 4, percentage: 75 });
});

test('reorderSiblings: reordena apenas irmãos do mesmo parent_id', () => {
  const tasks: Task[] = [
    makeTask({ id: 's1', parent_id: 'p1', ordem_manual: 0 }),
    makeTask({ id: 's2', parent_id: 'p1', ordem_manual: 1 }),
    makeTask({ id: 's3', parent_id: 'p1', ordem_manual: 2 }),
    makeTask({ id: 'other', parent_id: 'p2', ordem_manual: 0 }),
  ];

  const moved = reorderSiblings(tasks, 's3', 's1');
  assert.deepEqual(moved, [
    { id: 's3', ordem_manual: 0 },
    { id: 's1', ordem_manual: 1 },
    { id: 's2', ordem_manual: 2 },
  ]);
});
