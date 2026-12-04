// Este programa é um software livre (Licença AGPLv3)
'use client';

import { useState } from 'react';
import { addTaskColumnOption } from '@/app/(dashboard)/actions';
import type { MergedDimensionOption } from '@/lib/dimensions-helper';

const PRESET_COLORS = [
  '#FFCC00',
  '#7C3AED',
  '#3B82F6',
  '#10B981',
  '#F43F5E',
  '#F59E0B',
];

interface InlineDimensionCreatorProps {
  onCreated: (option: MergedDimensionOption) => void;
}

export function InlineDimensionCreator({ onCreated }: InlineDimensionCreatorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [color, setColor] = useState('#FFCC00');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setLabel('');
    setColor('#FFCC00');
    setError(null);
    setIsOpen(false);
  };

  const handleCreate = async () => {
    const trimmed = label.trim();
    if (!trimmed) {
      setError('Informe o nome da dimensão.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await addTaskColumnOption('dimensao', {
        label: trimmed,
        value: trimmed,
        color,
      });

      if (!res.ok) {
        setError(res.error || 'Erro ao criar dimensão.');
        return;
      }

      onCreated({
        value: res.option.value || trimmed,
        label: res.option.label || trimmed,
        color: res.option.color || color,
        source: 'column',
      });
      reset();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao criar dimensão.');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-accent-primary/10 hover:bg-accent-primary/20 text-accent-primary border border-accent-primary/30 transition-colors cursor-pointer"
      >
        <span className="material-symbols-outlined text-[14px]">add</span>
        Nova dimensão
      </button>
    );
  }

  return (
    <div className="mt-2 p-2.5 rounded-xl bg-app border border-border-subtle space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleCreate();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              reset();
            }
          }}
          placeholder="Nome da dimensão..."
          autoFocus
          disabled={saving}
          className="flex-1 min-w-0 bg-surface border border-border-subtle rounded-lg px-2.5 py-1.5 text-xs text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent-primary"
        />
        <input
          type="color"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          title="Cor da dimensão"
          disabled={saving}
          className="w-7 h-7 rounded-lg border border-border-subtle bg-surface cursor-pointer p-0.5 shrink-0"
        />
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          {PRESET_COLORS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setColor(preset)}
              aria-label={`Selecionar cor ${preset}`}
              className={`w-4 h-4 rounded-full border transition-transform cursor-pointer ${
                color.toLowerCase() === preset.toLowerCase()
                  ? 'scale-110 border-fg ring-1 ring-fg/40'
                  : 'border-border-subtle opacity-80 hover:opacity-100'
              }`}
              style={{ backgroundColor: preset }}
            />
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={reset}
            disabled={saving}
            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-fg-muted hover:text-fg hover:bg-surface-hover transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void handleCreate()}
            disabled={saving || !label.trim()}
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-accent-primary hover:bg-accent-primary-hover text-on-accent-primary disabled:opacity-50 transition-colors cursor-pointer"
          >
            {saving ? 'Criando...' : 'Criar'}
          </button>
        </div>
      </div>

      {error && (
        <p className="text-[11px] text-[#db4437]">{error}</p>
      )}
    </div>
  );
}
