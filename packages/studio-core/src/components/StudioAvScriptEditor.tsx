// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  avScriptToMarkdown,
  computeTotalDurationSeconds,
  createEmptyAvScript,
  generateOrderKeyBetween,
  parseAvScriptContent,
  parseDurationCellSeconds,
  serializeAvScriptContent,
  type AvScriptColumn,
  type AvScriptColumnType,
  type AvScriptDocument,
  type AvScriptRow,
} from '../lib/av-script-schema';

export interface StudioAvScriptEditorProps {
  value: string;
  onChange: (nextSerialized: string) => void;
  readOnly?: boolean;
  title?: string;
  onExportMarkdown?: (md: string) => void;
}

const COLUMN_TYPE_LABELS: Record<AvScriptColumnType, string> = {
  duration: 'Duração',
  visual: 'Vídeo / Visual',
  audio: 'Áudio / Fala',
  notes: 'Notas / GC',
  custom: 'Custom',
};

function formatDurationMmSs(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface AvScriptRowItemProps {
  row: AvScriptRow;
  rowIdx: number;
  totalRows: number;
  columns: AvScriptColumn[];
  readOnly: boolean;
  onCellChange: (rowId: string, col: AvScriptColumn, nextVal: string) => void;
  onSceneNameChange: (rowId: string, sceneName: string) => void;
  onMoveRow: (index: number, direction: -1 | 1) => void;
  onAddRow: (afterIndex: number) => void;
  onRemoveRow: (rowId: string) => void;
}

const AvScriptRowItem = React.memo(function AvScriptRowItem({
  row,
  rowIdx,
  totalRows,
  columns,
  readOnly,
  onCellChange,
  onSceneNameChange,
  onMoveRow,
  onAddRow,
  onRemoveRow,
}: AvScriptRowItemProps) {
  return (
    <tr className="border-b border-border-subtle last:border-b-0 hover:bg-surface/40 align-top">
      <td className="px-2.5 py-2 font-mono font-bold text-fg-secondary min-w-[128px]">
        <div className="flex flex-col gap-1">
          <span>#{rowIdx + 1}</span>
          {readOnly ? (
            row.sceneName ? (
              <span className="font-sans font-medium text-[11px] text-fg break-words">
                {row.sceneName}
              </span>
            ) : null
          ) : (
            <input
              type="text"
              value={row.sceneName ?? ''}
              onChange={(e) => onSceneNameChange(row.id, e.target.value)}
              placeholder="Nome da cena..."
              className="w-full px-1.5 py-1 rounded bg-surface/60 border border-border-subtle font-sans font-normal text-[11px] text-fg focus:outline-none focus:border-accent-primary"
            />
          )}
        </div>
      </td>
      {columns.map((col) => {
        const cellVal = row.cells[col.id]?.value ?? '';
        return (
          <td key={col.id} className="p-1.5 border-l border-border-subtle">
            {col.type === 'duration' ? (
              <input
                type="text"
                readOnly={readOnly}
                value={cellVal}
                onChange={(e) => onCellChange(row.id, col, e.target.value)}
                placeholder="00:15 ou 15s"
                className="w-full px-2 py-1.5 rounded-lg bg-surface/60 border border-border-subtle font-mono text-fg focus:outline-none focus:border-accent-primary read-only:opacity-80"
              />
            ) : (
              <textarea
                rows={3}
                readOnly={readOnly}
                value={cellVal}
                onChange={(e) => onCellChange(row.id, col, e.target.value)}
                placeholder={readOnly ? '' : `Escreva ${col.label.toLowerCase()}...`}
                className="w-full px-2 py-1.5 rounded-lg bg-surface/60 border border-border-subtle text-fg resize-y focus:outline-none focus:border-accent-primary read-only:opacity-80"
              />
            )}
          </td>
        );
      })}
      {!readOnly && (
        <td className="p-1.5 border-l border-border-subtle">
          <div className="flex flex-col items-center gap-1">
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={rowIdx === 0}
                onClick={() => onMoveRow(rowIdx, -1)}
                title="Mover cena para cima"
                className="px-1.5 py-0.5 rounded border border-border-subtle text-fg-muted hover:text-fg disabled:opacity-30 cursor-pointer"
              >
                ↑
              </button>
              <button
                type="button"
                disabled={rowIdx === totalRows - 1}
                onClick={() => onMoveRow(rowIdx, 1)}
                title="Mover cena para baixo"
                className="px-1.5 py-0.5 rounded border border-border-subtle text-fg-muted hover:text-fg disabled:opacity-30 cursor-pointer"
              >
                ↓
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onAddRow(rowIdx)}
                title="Inserir cena abaixo"
                className="px-1.5 py-0.5 rounded border border-border-subtle text-fg-muted hover:text-fg cursor-pointer"
              >
                +
              </button>
              {totalRows > 1 && (
                <button
                  type="button"
                  onClick={() => onRemoveRow(row.id)}
                  title="Remover cena"
                  className="px-1.5 py-0.5 rounded border border-border-subtle text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </td>
      )}
    </tr>
  );
});

export const StudioAvScriptEditor = React.memo(function StudioAvScriptEditor({
  value,
  onChange,
  readOnly = false,
  title,
  onExportMarkdown,
}: StudioAvScriptEditorProps) {
  const doc = useMemo<AvScriptDocument>(() => {
    const parsed = parseAvScriptContent(value);
    if (title && !value.trim()) {
      return createEmptyAvScript(title);
    }
    return parsed;
  }, [value, title]);

  const docRef = useRef(doc);
  docRef.current = doc;

  const [addingColumn, setAddingColumn] = useState(false);
  const [newColLabel, setNewColLabel] = useState('');
  const [newColType, setNewColType] = useState<AvScriptColumnType>('custom');
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [editingColLabel, setEditingColLabel] = useState('');
  const [copiedMd, setCopiedMd] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const totalSeconds = useMemo(() => computeTotalDurationSeconds(doc), [doc]);

  const commitDoc = useCallback(
    (next: AvScriptDocument) => {
      if (readOnly) return;
      onChange(
        serializeAvScriptContent({
          ...next,
          updatedAt: new Date().toISOString(),
        })
      );
    },
    [readOnly, onChange]
  );

  const handleCellChange = useCallback(
    (rowId: string, col: AvScriptColumn, nextVal: string) => {
      const currentDoc = docRef.current;
      const durationSec =
        col.type === 'duration' ? parseDurationCellSeconds({ value: nextVal }) : undefined;
      const nextRows = currentDoc.rows.map((r) => {
        if (r.id !== rowId) return r;
        return {
          ...r,
          cells: {
            ...r.cells,
            [col.id]: {
              value: nextVal,
              durationSec,
              updatedAt: new Date().toISOString(),
            },
          },
        };
      });
      commitDoc({ ...currentDoc, rows: nextRows });
    },
    [commitDoc]
  );

  const handleSceneNameChange = useCallback(
    (rowId: string, sceneName: string) => {
      const currentDoc = docRef.current;
      const nextRows = currentDoc.rows.map((r) => {
        if (r.id !== rowId) return r;
        return {
          ...r,
          sceneName,
        };
      });
      commitDoc({ ...currentDoc, rows: nextRows });
    },
    [commitDoc]
  );

  const handleAddRow = useCallback(
    (afterIndex?: number) => {
      const currentDoc = docRef.current;
      const sorted = currentDoc.rows;
      const idx = typeof afterIndex === 'number' ? afterIndex : sorted.length - 1;
      const prevKey = idx >= 0 && sorted[idx] ? sorted[idx].orderKey : null;
      const nextKey = idx + 1 < sorted.length ? sorted[idx + 1].orderKey : null;
      const orderKey = generateOrderKeyBetween(prevKey, nextKey);

      const cells: AvScriptRow['cells'] = {};
      for (const col of currentDoc.columns) {
        cells[col.id] = {
          value: '',
          durationSec: col.type === 'duration' ? 0 : undefined,
        };
      }

      const newRow: AvScriptRow = {
        id: `row_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        orderKey,
        cells,
      };

      const nextRows = [...sorted];
      nextRows.splice(idx + 1, 0, newRow);
      commitDoc({ ...currentDoc, rows: nextRows });
    },
    [commitDoc]
  );

  const handleRemoveRow = useCallback(
    (rowId: string) => {
      const currentDoc = docRef.current;
      if (currentDoc.rows.length <= 1) return;
      commitDoc({
        ...currentDoc,
        rows: currentDoc.rows.filter((r) => r.id !== rowId),
      });
    },
    [commitDoc]
  );

  const handleMoveRow = useCallback(
    (index: number, direction: -1 | 1) => {
      const currentDoc = docRef.current;
      const targetIdx = index + direction;
      if (targetIdx < 0 || targetIdx >= currentDoc.rows.length) return;

      const reordered = [...currentDoc.rows];
      const [moved] = reordered.splice(index, 1);
      reordered.splice(targetIdx, 0, moved);

      const prevKey = targetIdx > 0 ? reordered[targetIdx - 1].orderKey : null;
      const nextKey = targetIdx < reordered.length - 1 ? reordered[targetIdx + 1].orderKey : null;
      const newOrderKey = generateOrderKeyBetween(prevKey, nextKey);

      reordered[targetIdx] = {
        ...moved,
        orderKey: newOrderKey,
      };

      commitDoc({ ...currentDoc, rows: reordered });
    },
    [commitDoc]
  );

  const handleAddColumn = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newColLabel.trim();
    if (!label) return;
    const lastKey = doc.columns.length > 0 ? doc.columns[doc.columns.length - 1].orderKey : null;
    const newCol: AvScriptColumn = {
      id: `col_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      label,
      type: newColType,
      orderKey: generateOrderKeyBetween(lastKey, null),
    };
    commitDoc({ ...doc, columns: [...doc.columns, newCol] });
    setNewColLabel('');
    setNewColType('custom');
    setAddingColumn(false);
  };

  const handleSaveColumnRename = (colId: string) => {
    const trimmed = editingColLabel.trim();
    setEditingColId(null);
    if (!trimmed) return;
    commitDoc({
      ...doc,
      columns: doc.columns.map((c) => (c.id === colId ? { ...c, label: trimmed } : c)),
    });
  };

  const handleRemoveColumn = (colId: string) => {
    if (doc.columns.length <= 1) return;
    commitDoc({
      ...doc,
      columns: doc.columns.filter((c) => c.id !== colId),
    });
  };

  const handleExportMarkdown = async () => {
    const md = avScriptToMarkdown(doc);
    if (onExportMarkdown) {
      onExportMarkdown(md);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(md);
        setCopiedMd(true);
        setTimeout(() => setCopiedMd(false), 2000);
        return;
      } catch {
        // Fallback para download
      }
    }
    if (typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(doc.title || 'roteiro-av').toLowerCase().replace(/\s+/g, '-')}.md`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const { exportAvScriptPdf } = await import('../lib/script-pdf-exporter');
      const blob = await exportAvScriptPdf({
        title: title || doc.title,
        doc,
        updatedAt: doc.updatedAt,
      });
      if (typeof URL !== 'undefined' && typeof document !== 'undefined') {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${(doc.title || 'roteiro-av').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-3 rounded-xl border border-border-subtle bg-app p-3 text-xs w-full max-w-full min-w-0 overflow-hidden">
      {/* Cabeçalho e KPIs */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border-subtle">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-bold text-fg text-sm">{title || doc.title}</span>
          <span className="px-2 py-0.5 rounded-full bg-surface border border-border-subtle font-mono text-[11px] text-fg-secondary">
            {doc.rows.length} {doc.rows.length === 1 ? 'cena' : 'cenas'}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-accent-primary/15 border border-accent-primary/40 font-mono text-[11px] font-bold text-fg">
            Duração total: {formatDurationMmSs(totalSeconds)} ({totalSeconds}s)
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {!readOnly && (
            <button
              type="button"
              onClick={() => setAddingColumn((v) => !v)}
              className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg hover:bg-surface font-semibold cursor-pointer"
            >
              {addingColumn ? 'Cancelar coluna' : '+ Coluna'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleExportMarkdown()}
            className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg hover:bg-surface font-semibold cursor-pointer"
          >
            {copiedMd ? 'Markdown copiado!' : 'Exportar Markdown'}
          </button>
          <button
            type="button"
            disabled={exportingPdf}
            onClick={() => void handleExportPdf()}
            className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg hover:bg-surface font-semibold cursor-pointer disabled:opacity-45"
          >
            {exportingPdf ? 'Gerando PDF...' : 'Exportar PDF'}
          </button>
        </div>
      </div>

      {/* Formulário de nova coluna */}
      {addingColumn && !readOnly && (
        <form
          onSubmit={handleAddColumn}
          className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-surface border border-border-subtle"
        >
          <input
            type="text"
            value={newColLabel}
            onChange={(e) => setNewColLabel(e.target.value)}
            placeholder="Nome da coluna (ex.: Figurino, Trilha)..."
            className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
          />
          <select
            value={newColType}
            onChange={(e) => setNewColType(e.target.value as AvScriptColumnType)}
            className="px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
          >
            {(Object.keys(COLUMN_TYPE_LABELS) as AvScriptColumnType[]).map((t) => (
              <option key={t} value={t}>
                {COLUMN_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!newColLabel.trim()}
            className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-45"
          >
            Adicionar
          </button>
        </form>
      )}

      {/* Tabela multi-coluna com scroll contido */}
      <div className="w-full max-w-full overflow-x-auto overflow-y-auto max-h-[65vh] rounded-xl border border-border-subtle">
        <table
          className="w-full border-collapse text-left"
          style={{
            minWidth: `${Math.max(680, doc.columns.length * 180 + (readOnly ? 140 : 220))}px`,
          }}
        >
          <thead>
            <tr className="bg-surface border-b border-border-subtle">
              <th className="px-2.5 py-2 font-bold text-fg-muted uppercase tracking-wider text-[10px] w-32 min-w-[128px]">
                Cena
              </th>
              {doc.columns.map((col) => (
                <th
                  key={col.id}
                  style={col.widthPct ? { width: `${col.widthPct}%` } : undefined}
                  className={`px-2.5 py-2 border-l border-border-subtle align-top ${
                    col.type === 'duration' ? 'min-w-[110px]' : 'min-w-[160px]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    {editingColId === col.id && !readOnly ? (
                      <input
                        type="text"
                        autoFocus
                        value={editingColLabel}
                        onChange={(e) => setEditingColLabel(e.target.value)}
                        onBlur={() => handleSaveColumnRename(col.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveColumnRename(col.id);
                          if (e.key === 'Escape') setEditingColId(null);
                        }}
                        className="w-full px-1.5 py-0.5 rounded bg-app border border-accent-primary text-fg text-xs font-bold"
                      />
                    ) : (
                      <button
                        type="button"
                        disabled={readOnly}
                        onClick={() => {
                          if (readOnly) return;
                          setEditingColId(col.id);
                          setEditingColLabel(col.label);
                        }}
                        title={readOnly ? col.label : 'Clique para renomear coluna'}
                        className="font-bold text-fg text-left truncate hover:underline cursor-pointer disabled:cursor-default disabled:no-underline"
                      >
                        {col.label}
                      </button>
                    )}

                    {!readOnly && doc.columns.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveColumn(col.id)}
                        title="Remover coluna"
                        className="text-[10px] text-fg-muted hover:text-rose-500 px-1 cursor-pointer shrink-0"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  <div className="text-[9px] font-mono text-fg-muted uppercase mt-0.5">
                    {COLUMN_TYPE_LABELS[col.type]}
                  </div>
                </th>
              ))}
              {!readOnly && (
                <th className="px-2 py-2 border-l border-border-subtle w-24 text-center text-[10px] font-bold text-fg-muted uppercase">
                  Ações
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {doc.rows.map((row, rowIdx) => (
              <AvScriptRowItem
                key={row.id}
                row={row}
                rowIdx={rowIdx}
                totalRows={doc.rows.length}
                columns={doc.columns}
                readOnly={readOnly}
                onCellChange={handleCellChange}
                onSceneNameChange={handleSceneNameChange}
                onMoveRow={handleMoveRow}
                onAddRow={handleAddRow}
                onRemoveRow={handleRemoveRow}
              />
            ))}
          </tbody>
        </table>
      </div>

      {!readOnly && (
        <div className="flex justify-start">
          <button
            type="button"
            onClick={() => handleAddRow()}
            className="px-3 py-1.5 rounded-xl bg-surface border border-border-subtle hover:border-accent-primary text-fg font-bold cursor-pointer"
          >
            + Adicionar Cena
          </button>
        </div>
      )}
    </div>
  );
});
