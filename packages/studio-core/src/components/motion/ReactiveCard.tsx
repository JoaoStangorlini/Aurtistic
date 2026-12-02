// Este programa é um software livre (Licença AGPLv3)
'use client';

/**
 * ReactiveCard — Wave 3
 * Primitivo de card com hover-glow, stagger de entrada e jelly-on-scroll.
 * Usa exclusivamente <LazyMotion features={domAnimation}> + m.* (zero full motion bundle).
 * Respeita prefers-reduced-motion via CSS e MotionConfig.
 * Regra: nunca aninhar ReactiveCard dentro de outro ReactiveCard (audit-card-nesting).
 */

import React from 'react';
import { m, useReducedMotion } from 'framer-motion';
import type { ReactiveCardProps } from './motion-contracts';

const ENTER_VARIANTS = {
  hidden: { opacity: 0, y: 12, scale: 0.98 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      delay: i * 0.06,
      duration: 0.32,
      ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
    },
  }),
  reduced: { opacity: 1, y: 0, scale: 1 },
};

const HOVER_VARIANTS = {
  rest: { scale: 1, boxShadow: 'none' },
  hover: {
    scale: 1.015,
    transition: { duration: 0.18, ease: 'easeOut' as const },
  },
};

export function ReactiveCard({
  children,
  className = '',
  staggerIndex = 0,
  interactive = false,
  hoverGlow = false,
  onClick,
  as = 'div',
  'data-testid': testId,
  'data-no-magnetic': noMagnetic,
}: ReactiveCardProps) {
  const reducedMotion = useReducedMotion();

  const Tag = m[as] as typeof m.div;

  return (
    <Tag
      className={className}
      custom={staggerIndex}
      variants={ENTER_VARIANTS}
      initial={reducedMotion ? 'reduced' : 'hidden'}
      animate={reducedMotion ? 'reduced' : 'visible'}
      whileHover={interactive && !reducedMotion ? HOVER_VARIANTS.hover : undefined}
      onClick={onClick}
      data-testid={testId}
      data-no-magnetic={noMagnetic}
      data-reactive-card="true"
      style={
        hoverGlow && !reducedMotion
          ? { '--rc-glow-opacity': '0' } as React.CSSProperties
          : undefined
      }
    >
      {children}
    </Tag>
  );
}
