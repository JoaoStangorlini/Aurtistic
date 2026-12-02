// Este programa é um software livre (Licença AGPLv3)
'use client';

/**
 * SplashExpand — Wave 3
 * Overlay de expansão tipo "splash" a partir de uma origem (originX, originY).
 * Usado em modais, painéis e transições de página.
 * Usa exclusivamente m.* + LazyMotion; respeita prefers-reduced-motion.
 */

import React from 'react';
import { m, AnimatePresence, useReducedMotion } from 'framer-motion';
import type { SplashExpandProps } from './motion-contracts';

const SPLASH_VARIANTS = {
  hidden: (origin: { x: number; y: number }) => ({
    clipPath: `circle(0% at ${origin.x}% ${origin.y}%)`,
    opacity: 0,
  }),
  visible: {
    clipPath: 'circle(150% at 50% 50%)',
    opacity: 1,
    transition: {
      clipPath: { duration: 0.42, ease: [0.22, 1, 0.36, 1] as [number, number, number, number] },
      opacity: { duration: 0.15 },
    },
  },
  exit: {
    clipPath: 'circle(0% at 50% 50%)',
    opacity: 0,
    transition: {
      clipPath: { duration: 0.28, ease: [0.64, 0, 0.78, 0] as [number, number, number, number] },
      opacity: { duration: 0.15 },
    },
  },
  reduced: { opacity: 1, clipPath: 'none' },
  reducedExit: { opacity: 0, clipPath: 'none', transition: { duration: 0.1 } },
};

export function SplashExpand({
  open,
  children,
  className = '',
  originX = 50,
  originY = 50,
  onCloseComplete,
}: SplashExpandProps) {
  const reducedMotion = useReducedMotion();
  const origin = { x: originX, y: originY };

  return (
    <AnimatePresence onExitComplete={onCloseComplete}>
      {open && (
        <m.div
          className={className}
          custom={origin}
          variants={SPLASH_VARIANTS}
          initial={reducedMotion ? 'reduced' : 'hidden'}
          animate={reducedMotion ? 'reduced' : 'visible'}
          exit={reducedMotion ? 'reducedExit' : 'exit'}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}
