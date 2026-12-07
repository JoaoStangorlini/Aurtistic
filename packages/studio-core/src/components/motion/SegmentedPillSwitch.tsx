// Este programa é um software livre (Licença AGPLv3)
'use client';

/**
 * SegmentedPillSwitch — Wave 3
 * Selector de abas/modos animado com indicador deslizante (layoutId).
 * Usa exclusivamente m.* + LazyMotion (nunca o bundle completo de framer-motion).
 * Respeita prefers-reduced-motion: sem animação de layout quando reduzido.
 */

import React from 'react';
import { m, useReducedMotion } from 'framer-motion';
import type { SegmentedPillSwitchProps } from './motion-contracts';

export function SegmentedPillSwitch<T extends string = string>({
  options,
  value,
  onChange,
  layoutId,
  size = 'md',
  className = '',
  disabled = false,
  ariaLabel,
  scrollProgress,
}: SegmentedPillSwitchProps<T>) {
  const reducedMotion = useReducedMotion();

  const heightCls = size === 'sm' ? 'h-7 text-[11px]' : 'h-8 text-xs';
  const paddingCls = size === 'sm' ? 'px-2.5' : 'px-3.5';
  const hasScrollSync = typeof scrollProgress === 'number' && !Number.isNaN(scrollProgress);
  const activeIndex = Math.max(0, options.findIndex((o) => o.value === value));
  const clampedProgress = hasScrollSync
    ? Math.max(0, Math.min(options.length - 1, reducedMotion ? activeIndex : scrollProgress))
    : activeIndex;

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`relative ${
        hasScrollSync ? 'inline-grid grid-flow-col auto-cols-fr' : 'inline-flex flex-row flex-nowrap items-center gap-1'
      } rounded-2xl border border-border-subtle bg-surface p-1 shadow-md max-w-full overflow-x-auto no-scrollbar ${className}`}
    >
      {hasScrollSync && options.length > 0 && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1 bottom-1 left-1 rounded-xl bg-[var(--accent-primary)] z-0 shadow-sm will-change-transform"
          style={{
            width: `calc((100% - 8px) / ${options.length})`,
            transform: `translateX(${clampedProgress * 100}%)`,
          }}
        />
      )}
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            role="tab"
            type="button"
            aria-selected={isActive}
            aria-disabled={opt.disabled || disabled}
            disabled={opt.disabled || disabled}
            onClick={() => !opt.disabled && !disabled && onChange(opt.value)}
            className={[
              'relative flex items-center justify-center gap-1.5 rounded-xl font-semibold transition-colors select-none cursor-pointer whitespace-nowrap shrink-0',
              heightCls,
              paddingCls,
              isActive ? 'text-[var(--on-accent-primary)] font-black' : 'text-fg-secondary hover:text-fg',
              (opt.disabled || disabled) ? 'opacity-40 cursor-not-allowed' : '',
            ].join(' ')}
          >
            {!hasScrollSync && isActive && !reducedMotion && (
              <m.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-xl bg-[var(--accent-primary)] z-0 shadow-sm"
                transition={{ type: 'spring', stiffness: 500, damping: 40 }}
              />
            )}
            {!hasScrollSync && isActive && reducedMotion && (
              <span className="absolute inset-0 rounded-xl bg-[var(--accent-primary)] z-0 shadow-sm" />
            )}
            {opt.icon && (
              <span className="relative z-10 flex-shrink-0">{opt.icon}</span>
            )}
            <span className="relative z-10 whitespace-nowrap">{opt.label}</span>
            {opt.badge !== undefined && (
              <span className="relative z-10 ml-0.5 inline-flex items-center justify-center min-w-[16px] h-4 rounded-full bg-brand px-1 text-[9px] font-bold text-brand-foreground">
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
