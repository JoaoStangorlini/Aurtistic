// Este programa é um software livre (Licença AGPLv3)
'use client';

/**
 * GlobalButtonEffects — Wave 3
 * Efeito magnético e ripple em botões interativos do Aurtistic via delegação de evento.
 *
 * Exclusões obrigatórias (nunca aplicar efeito):
 *   - [data-studio-precision="true"] — todos os 5 editores Studio
 *   - [data-no-magnetic] — opt-out explícito
 *   - drag-and-drop / seleção do Cofre — [data-dnd-zone], [data-vault-select]
 *   - PhotoInspectModal — [data-photo-inspect]
 *   - Menus de contexto — [data-context-menu]
 *   - Elementos disabled
 *
 * Respeita prefers-reduced-motion: sem animação quando ativo.
 * Deve ser inserido DENTRO de <LazyMotion features={domAnimation}>.
 */

import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'framer-motion';
import { useTheme } from '@/components/theme/ThemeProvider';

const MAGNETIC_STRENGTH = 0.28;
const MAGNETIC_RADIUS_PX = 64;

function isExcluded(el: Element): boolean {
  // Sobe na árvore procurando zonas excluídas
  let node: Element | null = el;
  while (node) {
    if (
      node.hasAttribute('data-studio-precision') ||
      node.hasAttribute('data-no-magnetic') ||
      node.hasAttribute('data-dnd-zone') ||
      node.hasAttribute('data-vault-select') ||
      node.hasAttribute('data-photo-inspect') ||
      node.hasAttribute('data-context-menu') ||
      (node as HTMLElement).getAttribute('disabled') !== null ||
      (node as HTMLButtonElement).disabled
    ) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

export function GlobalButtonEffects() {
  const framerReducedMotion = useReducedMotion();
  const { reducedMotion: themeReducedMotion } = useTheme();
  const reducedMotion = Boolean(framerReducedMotion || themeReducedMotion);
  const rafRef = useRef<number | null>(null);
  const activeEl = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (reducedMotion) return;

    const handleMouseMove = (e: MouseEvent) => {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      if (!target) return;

      const btn = target.closest<HTMLElement>('button, [role="button"], a[href]');
      if (!btn || isExcluded(btn)) {
        // Reset previous
        if (activeEl.current && activeEl.current !== btn) {
          activeEl.current.style.transform = '';
          activeEl.current = null;
        }
        return;
      }

      const rect = btn.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist < MAGNETIC_RADIUS_PX) {
        const strength = (1 - dist / MAGNETIC_RADIUS_PX) * MAGNETIC_STRENGTH;
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
          btn.style.transform = `translate(${dx * strength}px, ${dy * strength}px)`;
        });
        activeEl.current = btn;
      } else if (activeEl.current === btn) {
        btn.style.transform = '';
        activeEl.current = null;
      }
    };

    const handleMouseLeave = () => {
      if (activeEl.current) {
        activeEl.current.style.transform = '';
        activeEl.current = null;
      }
    };

    document.addEventListener('mousemove', handleMouseMove, { passive: true });
    document.addEventListener('mouseleave', handleMouseLeave);

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseleave', handleMouseLeave);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (activeEl.current) {
        activeEl.current.style.transform = '';
      }
    };
  }, [reducedMotion]);

  return null;
}
