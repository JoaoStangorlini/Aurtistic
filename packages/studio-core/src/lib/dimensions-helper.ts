// Este programa é um software livre (Licença AGPLv3)

export interface DimensionColumnOptionInput {
  value?: string;
  label?: string;
  color?: string;
  id?: string;
}

export interface DimensionOrganizationInput {
  id?: string;
  name?: string | null;
  slug?: string | null;
  primary_color?: string | null;
  avatar_url?: string | null;
  icon?: string | null;
}

export interface MergedDimensionOption {
  value: string;
  label: string;
  color?: string;
  id?: string;
  organizationId?: string;
  slug?: string;
  primary_color?: string;
  avatar_url?: string | null;
  icon?: string | null;
  source: 'column' | 'organization' | 'merged';
}

export function normalizeDimensionKey(label: string): string {
  return label.trim().toLowerCase();
}

export function extractDimensionOptionsFromColumns(
  columns?: ReadonlyArray<{ key?: string; options?: ReadonlyArray<DimensionColumnOptionInput | string> }> | null
): Array<DimensionColumnOptionInput | string> {
  if (!columns || columns.length === 0) return [];
  const dimCol = columns.find((col) => col.key === 'dimensao');
  return dimCol?.options ? [...dimCol.options] : [];
}

/**
 * Mescla opções de `task_columns (key='dimensao')` com `userOrganizations`,
 * preservando metadados visuais da organização e deduplicando por `lower(trim(label))`.
 */
export function mergeDimensionsWithOrganizations(
  columnOptions?: ReadonlyArray<DimensionColumnOptionInput | string> | null,
  userOrganizations?: ReadonlyArray<DimensionOrganizationInput> | null
): MergedDimensionOption[] {
  const byKey = new Map<string, MergedDimensionOption>();

  for (const rawOpt of columnOptions || []) {
    const rawLabel = typeof rawOpt === 'string' ? rawOpt : rawOpt.label || rawOpt.value || '';
    const rawValue = typeof rawOpt === 'string' ? rawOpt : rawOpt.value || rawOpt.label || '';
    const label = rawLabel.trim();
    const value = rawValue.trim();
    if (!label && !value) continue;

    const finalLabel = label || value;
    const finalValue = value || label;
    const key = normalizeDimensionKey(finalLabel);
    if (byKey.has(key)) continue;

    byKey.set(key, {
      value: finalValue,
      label: finalLabel,
      color: typeof rawOpt === 'string' ? undefined : rawOpt.color,
      id: typeof rawOpt === 'string' ? undefined : rawOpt.id,
      source: 'column',
    });
  }

  for (const org of userOrganizations || []) {
    const name = (org.name || '').trim();
    if (!name) continue;

    const key = normalizeDimensionKey(name);
    const existing = byKey.get(key);
    const primaryColor = org.primary_color?.trim() || undefined;

    if (existing) {
      existing.source = 'merged';
      existing.organizationId = org.id ?? existing.organizationId;
      existing.slug = org.slug?.trim() || existing.slug;
      existing.primary_color = primaryColor ?? existing.primary_color;
      existing.color = existing.color || primaryColor;
      existing.avatar_url = org.avatar_url ?? existing.avatar_url ?? null;
      existing.icon = org.icon ?? existing.icon ?? null;
      existing.id = existing.id || org.id;
      continue;
    }

    byKey.set(key, {
      value: name,
      label: name,
      color: primaryColor,
      id: org.id,
      organizationId: org.id,
      slug: org.slug?.trim() || undefined,
      primary_color: primaryColor,
      avatar_url: org.avatar_url ?? null,
      icon: org.icon ?? null,
      source: 'organization',
    });
  }

  return Array.from(byKey.values());
}
