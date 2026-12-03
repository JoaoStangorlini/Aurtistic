// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStudioHostAdapter } from '../host-adapter';

export interface StudioTagItem {
  id: string;
  name: string;
  slug: string;
  color: string;
  organization_id: string | null;
  owner_user_id: string;
}

const TAG_COLORS = ['#FFCC00', '#38BDF8', '#34D399', '#A78BFA', '#F472B6', '#FB923C', '#F87171', '#94A3B8'];

function toSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^#+/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function StudioTagPicker({
  entityType,
  entityId,
  entityLabel,
  entityPath,
  organizationId,
  initialTags,
  compact = true,
  onTagsChange,
}: {
  entityType: 'project' | 'folder';
  entityId: string;
  entityLabel?: string | null;
  entityPath?: string | null;
  organizationId: string | null;
  initialTags?: StudioTagItem[];
  compact?: boolean;
  onTagsChange?: (tags: StudioTagItem[]) => void;
}) {
  const adapter = useStudioHostAdapter();
  const [tags, setTags] = useState<StudioTagItem[]>(initialTags || []);
  const [scopeTags, setScopeTags] = useState<StudioTagItem[]>([]);
  const [input, setInput] = useState('');
  const [selectedColor, setSelectedColor] = useState(TAG_COLORS[0]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialTags) setTags(initialTags);
  }, [initialTags]);

  const loadScope = useCallback(async () => {
    if (!adapter.tags) return;
    const res = await adapter.tags.listScope(organizationId);
    if (res.ok) setScopeTags(res.tags);
  }, [adapter, organizationId]);

  useEffect(() => {
    if (open) void loadScope();
  }, [open, loadScope]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const attachedIds = useMemo(() => new Set(tags.map((t) => t.id)), [tags]);
  const suggestions = useMemo(() => {
    const q = toSlug(input);
    return scopeTags
      .filter((t) => !attachedIds.has(t.id))
      .filter((t) => !q || t.slug.includes(q) || t.name.toLowerCase().includes(input.trim().toLowerCase()))
      .slice(0, 8);
  }, [scopeTags, attachedIds, input]);

  const exactMatch = useMemo(() => {
    const slug = toSlug(input);
    return slug ? scopeTags.find((t) => t.slug === slug) || null : null;
  }, [scopeTags, input]);

  if (!adapter.tags) return null;

  const handleAttach = async (opts: { tagId?: string; name?: string }) => {
    if (!adapter.tags || busy) return;
    setBusy(true);
    try {
      const res = await adapter.tags.attach({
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
        if (!scopeTags.some((t) => t.id === res.tag!.id)) setScopeTags((prev) => [...prev, res.tag!]);
        setInput('');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDetach = async (tagId: string) => {
    if (!adapter.tags || busy) return;
    setBusy(true);
    try {
      const res = await adapter.tags.detach({ entityType, entityId, tagId, organizationId });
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
    <div ref={ref} className="relative inline-flex flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()}>
      {tags.map((t) => (
        <span
          key={t.id}
          className={`inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface text-fg font-bold ${
            compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-2 py-0.5 text-[10px]'
          }`}
          style={{ borderColor: `${t.color}66` }}
        >
          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: t.color }} />
          <span className="truncate max-w-[90px]">#{t.name}</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDetach(t.id)}
            className="text-fg-muted hover:text-fg leading-none cursor-pointer"
            aria-label={`Remover tag ${t.name}`}
          >
            ×
          </button>
        </span>
      ))}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center rounded-full border border-dashed border-border-subtle text-fg-muted hover:text-fg hover:border-accent-primary cursor-pointer ${
          compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-2 py-0.5 text-[10px]'
        }`}
        title="Adicionar tag"
      >
        + tag
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 w-56 rounded-xl bg-surface border border-border-subtle shadow-xl p-2 space-y-1.5">
          <input
            type="text"
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false);
              if (e.key === 'Enter' && input.trim()) {
                e.preventDefault();
                if (exactMatch) void handleAttach({ tagId: exactMatch.id });
                else void handleAttach({ name: input });
              }
            }}
            placeholder="Tag..."
            className="w-full px-2 py-1 rounded-lg bg-app border border-border-subtle text-[11px] text-fg focus:outline-none"
          />
          <div className="flex items-center gap-1">
            {TAG_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setSelectedColor(c)}
                className={`w-3.5 h-3.5 rounded-full cursor-pointer ${selectedColor === c ? 'ring-2 ring-fg' : ''}`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
          <div className="max-h-28 overflow-y-auto space-y-0.5">
            {suggestions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => void handleAttach({ tagId: s.id })}
                className="w-full flex items-center gap-1.5 px-1.5 py-1 rounded hover:bg-surface-hover text-left text-[11px] text-fg cursor-pointer"
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                <span className="truncate">#{s.name}</span>
              </button>
            ))}
            {input.trim() && !exactMatch && (
              <button
                type="button"
                onClick={() => void handleAttach({ name: input })}
                className="w-full flex items-center gap-1.5 px-1.5 py-1 rounded bg-accent-primary/15 text-left text-[11px] font-bold text-fg cursor-pointer"
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: selectedColor }} />
                <span className="truncate">Criar #{input.trim().replace(/^#+/, '')}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
