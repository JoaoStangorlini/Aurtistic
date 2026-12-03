// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useRef } from 'react';

export interface DesignerSubmenuItem {
  id: string;
  label: string;
  icon: string;
}

export interface DesignerHorizontalSubmenuProps {
  title: string;
  items: DesignerSubmenuItem[];
  activeItemId: string | null;
  onSelectItem: (id: string) => void;
  onClose: () => void;
  /** Slider ou controle fino ancorado abaixo do feed horizontal (sem sobrepor os chips) */
  sliderControl?: React.ReactNode;
  sliderLabel?: string;
  onClearSlider?: () => void;
  /** Âncora atual da barra de ferramentas para posicionar o submenu sem colidir com o palco */
  toolbarAnchor?: 'bottom' | 'top' | 'left' | 'right' | 'floating';
  /** Ref opcional do container para click-outside */
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * Submenu em feed horizontal rolável (MD3 Light/Dark) que substitui o antigo StudioFanMenu.
 * Mantém os chips em uma faixa horizontal rolável (touch, trackpad e Shift+Wheel)
 * e ancora qualquer slider ativo na faixa inferior, sem sobrepor nem cortar em 375px.
 */
export function DesignerHorizontalSubmenu({
  title,
  items,
  activeItemId,
  onSelectItem,
  onClose,
  sliderControl,
  sliderLabel,
  onClearSlider,
  toolbarAnchor = 'bottom',
  containerRef,
}: DesignerHorizontalSubmenuProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Suporte a Shift+Wheel e scroll vertical convertido em horizontal no feed
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 2) return;
      const delta = e.shiftKey
        ? (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX)
        : (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY);
      if (delta === 0) return;
      e.preventDefault();
      e.stopPropagation();
      el.scrollLeft += delta;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Fecha com Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const anchorLabel =
    toolbarAnchor === 'left'
      ? 'left-aligned'
      : toolbarAnchor === 'right'
        ? 'right-aligned'
        : toolbarAnchor === 'top'
          ? 'top-aligned'
          : 'bottom-aligned';

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={`Submenu ${title}`}
      data-submenu-anchor={anchorLabel}
      className={[
        'w-full max-w-full rounded-2xl bg-surface/95 border border-border-subtle shadow-2xl backdrop-blur-xl text-fg',
        'p-2 flex flex-col gap-2 select-none transition-all duration-150',
      ].join(' ')}
    >
      {/* Cabeçalho compacto + Feed horizontal rolável */}
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="shrink-0 px-2 py-1 rounded-lg bg-elevated border border-border-subtle text-[10px] font-black uppercase tracking-wider text-fg-muted">
          {title}
        </span>

        <div
          ref={scrollRef}
          className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar [scrollbar-width:none] [&::-webkit-scrollbar]:hidden scroll-smooth snap-x snap-proximity py-0.5 px-0.5"
        >
          {items.map((item) => {
            const isActive = activeItemId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem(item.id)}
                aria-pressed={isActive}
                className={[
                  'snap-start shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer border',
                  isActive
                    ? 'bg-[#FFCC00] text-black border-[#FFCC00] shadow-xs'
                    : 'bg-app/80 text-fg-secondary border-border-subtle hover:text-fg hover:bg-elevated',
                ].join(' ')}
              >
                <span className="material-symbols-outlined text-[15px] leading-none">
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          title="Fechar submenu"
          aria-label="Fechar submenu"
          className="shrink-0 w-7 h-7 rounded-xl flex items-center justify-center text-fg-muted hover:text-fg hover:bg-elevated transition-colors cursor-pointer"
        >
          <span className="material-symbols-outlined text-[16px]">close</span>
        </button>
      </div>

      {/* Sliders ancorados abaixo do feed (nunca sobrepõem os botões e não cortam em 375px) */}
      {sliderControl && (
        <div className="pt-1.5 border-t border-border-subtle flex flex-col gap-1.5 px-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted truncate">
              {sliderLabel || 'Ajuste fino'}
            </span>
            {onClearSlider && (
              <button
                type="button"
                onClick={onClearSlider}
                className="text-[10px] font-bold text-fg-muted hover:text-fg px-1.5 py-0.5 rounded-md hover:bg-elevated cursor-pointer"
              >
                Recolher
              </button>
            )}
          </div>
          <div className="w-full min-w-0">{sliderControl}</div>
        </div>
      )}
    </div>
  );
}
