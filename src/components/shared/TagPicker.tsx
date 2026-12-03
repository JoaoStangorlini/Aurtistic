// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  attachTagToEntityAction,
  detachTagFromEntityAction,
  getEntityTagsAction,
  listScopeTagsAction,
} from '@/app/(dashboard)/tags-actions';
import {
  normalizeTagSlug,
  WORKSPACE_TAG_PALETTE,
  type TagEntityType,
  type WorkspaceTag,
} from '@/lib/workspace-tags';

export interface TagPickerProps {
  entityType: TagEntityType;
  entityId: string;
  entityLabel?: string | null;
  entityPath?: string | null;
  organizationId: string | null;
  initialTags?: WorkspaceTag[];
  compact?: boolean;
  readOnly?: boolean;
  onTagsChange?: (tags: WorkspaceTag[]) => void;
}

export function TagPicker({
  entityType,
  entityId,
  entityLabel,
  entityPath,
  organizationId,
  initialTags,
  compact = false,
  readOnly = false,
  onTagsChange,
}: TagPickerProps) {
  const [tags, setTags] = useState<WorkspaceTag[]>(initialTags || []);
  const [scopeTags, setScopeTags] = useState<WorkspaceTag[]>([]);
  const [input, setInput] = useState('');
  const [selectedColor, setSelectedColor] = useState<string>(WORKSPACE_TAG_PALETTE[0]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialTags) {
      setTags(initialTags);
    }
  }, [initialTags]);

  useEffect(() => {
    if (initialTags !== undefined || !entityId) return;
    let cancelled = false;
    void getEntityTagsAction({ entityType, entityId, organizationId }).then((res) => {
      if (!cancelled && res.ok) setTags(res.tags);
    });
    return () => {
      cancelled = true;
    };
  }, [entityType, entityId, organizationId, initialTags]);

  const loadScope = useCallback(async () => {
    const res = await listScopeTagsAction(organizationId);
    if (res.ok) setScopeTags(res.tags);
  }, [organizationId]);

  useEffect(() => {
    if (!open) return;
    void loadScope();
  }, [open, loadScope]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const attachedIds = useMemo(() => new Set(tags.map((t) => t.id)), [tags]);

  const suggestions = useMemo(() => {
    const q = normalizeTagSlug(input);
    return scopeTags
      .filter((t) => !attachedIds.has(t.id))
      .filter((t) => !q || t.slug.includes(q) || t.name.toLowerCase().includes(input.trim().toLowerCase()))
      .slice(0, 8);
  }, [scopeTags, attachedIds, input]);

  const exactSlugMatch = useMemo(() => {
    const slug = normalizeTagSlug(input);
    if (!slug) return null;
    return scopeTags.find((t) => t.slug === slug) || null;
  }, [scopeTags, input]);

  const handleAttach = async (opts: { tagId?: string; name?: string }) => {
    if (!entityId || busy || readOnly) return;
    setBusy(true);
    try {
      const res = await attachTagToEntityAction({
        entityType,
        entityId,
        entityLabel,
        entityPath,
        organizationId,
        tagId: opts.tagId,
        name: opts.name,
        color: selectedColor,
      });
      if (res.ok && res.tag) {
        const next = tags.some((t) => t.id === res.tag!.id) ? tags : [...tags, res.tag!];
        setTags(next);
        onTagsChange?.(next);
        if (!scopeTags.some((t) => t.id === res.tag!.id)) {
          setScopeTags((prev) => [...prev, res.tag!]);
        }
        setInput('');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDetach = async (tagId: string) => {
    if (!entityId || busy || readOnly) return;
    setBusy(true);
    try {
      const res = await detachTagFromEntityAction({
        entityType,
        entityId,
        tagId,
        organizationId,
      });
      if (res.ok) {
        const next = tags.filter((t) => t.id !== tagId);
        setTags(next);
        onTagsChange?.(next);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={containerRef} className="relative flex flex-wrap items-center gap-1.5">
      {tags.map((tag) => (
        <span
          key={tag.id}
          className={`inline-flex items-center gap-1 rounded-full border font-bold ${
            compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
          } bg-surface border-border-subtle text-fg`}
          style={{ borderColor: `${tag.color}66` }}
        >
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: tag.color || '#FFCC00' }}
          />
          <span className="truncate max-w-[120px]">#{tag.name}</span>
          {!readOnly && (
            <button
              type="button"
              disabled={busy}
              onClick={(e) => {
                e.stopPropagation();
                void handleDetach(tag.id);
              }}
              aria-label={`Remover tag ${tag.name}`}
              className="ml-0.5 text-fg-muted hover:text-fg leading-none cursor-pointer"
            >
              ×
            </button>
          )}
        </span>
      ))}

      {!readOnly && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          className={`inline-flex items-center gap-1 rounded-full border border-dashed border-border-subtle text-fg-muted hover:text-fg hover:border-[var(--accent-primary)] transition-colors cursor-pointer ${
            compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
          }`}
          title="Adicionar tag"
        >
          <span>+ tag</span>
        </button>
      )}

      {open && !readOnly && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute left-0 top-full mt-1.5 z-50 w-64 rounded-xl bg-surface border border-border-subtle shadow-xl p-2.5 space-y-2"
        >
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              autoFocus
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setOpen(false);
                if (e.key === 'Enter' && input.trim()) {
                  e.preventDefault();
                  if (exactSlugMatch) {
                    void handleAttach({ tagId: exactSlugMatch.id });
                  } else {
                    void handleAttach({ name: input });
                  }
                }
              }}
              placeholder="Buscar ou criar tag..."
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-xs text-fg placeholder:text-fg-muted focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>

          <div className="flex items-center gap-1">
            {WORKSPACE_TAG_PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setSelectedColor(c)}
                aria-label={`Cor ${c}`}
                className={`w-4 h-4 rounded-full border cursor-pointer transition-transform ${
                  selectedColor === c ? 'scale-125 border-fg' : 'border-transparent'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>

          <div className="max-h-36 overflow-y-auto space-y-1">
            {suggestions.map((s) => (
              <button
                key={s.id}
                type="button"
                disabled={busy}
                onClick={() => void handleAttach({ tagId: s.id })}
                className="w-full flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-surface-hover text-left text-xs text-fg cursor-pointer"
              >
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                <span className="truncate">#{s.name}</span>
              </button>
            ))}

            {input.trim() && !exactSlugMatch && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAttach({ name: input })}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg bg-[var(--accent-primary)]/15 hover:bg-[var(--accent-primary)]/25 text-left text-xs font-bold text-fg cursor-pointer"
              >
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: selectedColor }} />
                <span className="truncate">Criar &quot;#{input.trim().replace(/^#+/, '')}&quot;</span>
              </button>
            )}

            {suggestions.length === 0 && !input.trim() && (
              <p className="text-[11px] text-fg-muted px-1 py-1">
                Digite um nome e pressione Enter para criar.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
