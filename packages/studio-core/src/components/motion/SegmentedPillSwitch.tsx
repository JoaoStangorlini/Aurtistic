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
}: SegmentedPillSwitchProps<T>) {
  const reducedMotion = useReducedMotion();

  const heightCls = size === 'sm' ? 'h-7 text-[11px]' : 'h-9 text-xs';
  const paddingCls = size === 'sm' ? 'px-2.5' : 'px-3.5';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex items-center rounded-full border border-border-subtle bg-surface-subtle p-0.5 gap-0.5 ${className}`}
    >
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
              'relative flex items-center justify-center gap-1 rounded-full font-semibold transition-colors select-none cursor-pointer',
              heightCls,
              paddingCls,
              isActive ? 'text-foreground' : 'text-muted hover:text-foreground',
              (opt.disabled || disabled) ? 'opacity-40 cursor-not-allowed' : '',
            ].join(' ')}
          >
            {isActive && !reducedMotion && (
              <m.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-full bg-surface z-0 shadow-sm"
                transition={{ type: 'spring', stiffness: 500, damping: 40 }}
              />
            )}
            {isActive && reducedMotion && (
              <span className="absolute inset-0 rounded-full bg-surface z-0 shadow-sm" />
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
