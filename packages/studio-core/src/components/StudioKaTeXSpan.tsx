// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useRef } from 'react';
import { renderKatexInto } from '../lib/katex-lazy';

export interface StudioKaTeXSpanProps {
  tex: string;
  displayMode?: boolean;
  className?: string;
  ariaLabel?: string;
}

/**
 * Componente compartilhado de renderização KaTeX 100% lazy (zero `dangerouslySetInnerHTML`, zero `@/`).
 */
export function StudioKaTeXSpan({
  tex,
  displayMode = false,
  className = '',
  ariaLabel,
}: StudioKaTeXSpanProps) {
  const hostRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    let active = true;
    const el = hostRef.current;
    if (!el) return;

    void renderKatexInto(el, tex, displayMode).then(() => {
      if (!active && el) {
        // O próximo effect sobrescreve o conteúdo se necessário
      }
    });

    return () => {
      active = false;
    };
  }, [tex, displayMode]);

  return (
    <span
      ref={hostRef}
      aria-label={ariaLabel || tex}
      className={`${displayMode ? 'block my-2 overflow-x-auto text-center' : 'inline-block align-middle'} ${className}`.trim()}
    />
  );
}
