// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState } from 'react';
import type { StudioProjectComment } from '../types/studio-projects';

export interface StudioCanvasPinOverlayProps {
  pins: StudioProjectComment[];
  pinModeActive?: boolean;
  onAddPin?: (x: number, y: number, text: string) => Promise<void>;
  onResolvePin?: (commentId: string, resolved: boolean) => Promise<void>;
}

export function StudioCanvasPinOverlay({
  pins,
  pinModeActive = false,
  onAddPin,
  onResolvePin,
}: StudioCanvasPinOverlayProps) {
  const [pendingPos, setPendingPos] = useState<{ x: number; y: number } | null>(null);
  const [pinText, setPinText] = useState('');
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!pinModeActive || !onAddPin) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    setPendingPos({ x, y });
    setPinText('');
  };

  const handleConfirmPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingPos || !pinText.trim() || !onAddPin) return;
    await onAddPin(pendingPos.x, pendingPos.y, pinText.trim());
    setPendingPos(null);
    setPinText('');
  };

  const selectedPin = pins.find((p) => p.id === selectedPinId) || null;

  return (
    <div
      onClick={handleStageClick}
      className={`absolute inset-0 z-20 ${pinModeActive ? 'cursor-crosshair' : 'pointer-events-none'}`}
    >
      {pins.map((p, idx) => {
        const leftPct = ((p.canvas_x ?? 0.5) * 100).toFixed(2);
        const topPct = ((p.canvas_y ?? 0.5) * 100).toFixed(2);
        return (
          <button
            key={p.id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedPinId((curr) => (curr === p.id ? null : p.id));
            }}
            style={{ left: `${leftPct}%`, top: `${topPct}%` }}
            className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full font-bold text-[11px] flex items-center justify-center shadow-lg cursor-pointer transition-transform hover:scale-110 ${
              p.status === 'resolved'
                ? 'bg-emerald-500 text-black opacity-65'
                : 'bg-[#FFCC00] text-black ring-2 ring-amber-400/50'
            }`}
            title={p.body_markdown}
          >
            {idx + 1}
          </button>
        );
      })}

      {selectedPin && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute bottom-3 left-3 right-3 bg-surface/95 border border-border-subtle rounded-xl p-3 shadow-2xl text-xs space-y-1.5"
        >
          <div className="flex items-center justify-between">
            <span className="font-bold text-fg">{selectedPin.author_name || 'Membro'}</span>
            <div className="flex items-center gap-2">
              {onResolvePin && (
                <button
                  type="button"
                  onClick={() => onResolvePin(selectedPin.id, selectedPin.status === 'open')}
                  className="text-accent-primary font-bold underline cursor-pointer"
                >
                  {selectedPin.status === 'open' ? 'Resolver' : 'Reabrir'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedPinId(null)}
                className="text-fg-muted hover:text-fg cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>
          <p className="text-fg-secondary">{selectedPin.body_markdown}</p>
        </div>
      )}

      {pendingPos && (
        <form
          onClick={(e) => e.stopPropagation()}
          onSubmit={handleConfirmPin}
          className="pointer-events-auto absolute bottom-3 left-3 right-3 bg-surface border border-accent-primary rounded-xl p-3 shadow-2xl text-xs space-y-2"
        >
          <div className="font-bold text-fg">Novo Pin no Slide</div>
          <input
            type="text"
            autoFocus
            value={pinText}
            onChange={(e) => setPinText(e.target.value)}
            placeholder="Descreva o ajuste visual..."
            className="w-full px-2.5 py-1.5 rounded-lg bg-app border border-border-subtle text-fg"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setPendingPos(null)}
              className="px-2.5 py-1 rounded border border-border-subtle cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!pinText.trim()}
              className="px-3 py-1 rounded bg-[#FFCC00] text-black font-bold cursor-pointer"
            >
              Salvar Pin
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
