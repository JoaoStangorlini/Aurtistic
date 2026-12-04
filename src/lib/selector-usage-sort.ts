// Este programa é um software livre (Licença AGPLv3)

export type SortableSelectorField = 'dimensao' | 'status' | 'prioridade';

export interface SelectorOptionLike {
  value: string;
  label?: string;
  [key: string]: unknown;
}

export interface TaskLikeForSelectorSort {
  dimensao?: string | null;
  status?: string | null;
  prioridade?: string | null;
}

function normalizeSelectorKey(raw: string | null | undefined): string {
  return (raw || '').trim().toLowerCase();
}

export function countSelectorUsage(
  tasks: ReadonlyArray<TaskLikeForSelectorSort>,
  field: SortableSelectorField
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const task of tasks) {
    const key = normalizeSelectorKey(task[field]);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/**
 * Ordena opções de seletor (`dimensao`, `status`, `prioridade`) por frequência de uso
 * nas tarefas carregadas (mais usadas primeiro), preservando ordem original em empates.
 * Quando `enabled === false`, retorna as opções na ordem original.
 */
export function sortSelectorOptionsByUsage<T extends string | SelectorOptionLike>(
  options: ReadonlyArray<T>,
  tasks: ReadonlyArray<TaskLikeForSelectorSort>,
  field: SortableSelectorField,
  enabled = true
): T[] {
  if (!enabled || options.length <= 1 || tasks.length === 0) {
    return [...options];
  }

  const counts = countSelectorUsage(tasks, field);

  return options
    .map((option, index) => {
      const valueKey = typeof option === 'string' ? normalizeSelectorKey(option) : normalizeSelectorKey(option.value);
      const labelKey = typeof option === 'string' ? '' : normalizeSelectorKey(option.label);
      const count = (valueKey ? counts.get(valueKey) : undefined) ?? (labelKey ? counts.get(labelKey) : undefined) ?? 0;
      return { option, index, count };
    })
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map((entry) => entry.option);
}
