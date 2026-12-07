// Este programa é um software livre (Licença AGPLv3)
// Contratos congelados de Motion Reativo & Haptics — Wave 0
// Regra absoluta: zero imports '@/' para manter packages/studio-core isolado.

import type React from 'react';

export type MotionHapticKind = 'snap' | 'split' | 'guide' | 'confirm';

export interface ReactiveCardProps {
  children: React.ReactNode;
  className?: string;
  staggerIndex?: number;
  interactive?: boolean;
  hoverGlow?: boolean;
  jellyOnScroll?: boolean;
  onClick?: React.MouseEventHandler<HTMLDivElement>;
  as?: 'div' | 'section' | 'article';
  'data-testid'?: string;
  'data-no-magnetic'?: string;
}

export interface SegmentedPillOption<T extends string = string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number;
  disabled?: boolean;
}

export interface SegmentedPillSwitchProps<T extends string = string> {
  options: Array<SegmentedPillOption<T>>;
  value: T;
  onChange: (value: T) => void;
  layoutId: string;
  size?: 'sm' | 'md';
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
  /** Progresso contínuo do scroll horizontal [0 .. options.length - 1] para sincronizar o indicador. */
  scrollProgress?: number;
}

export interface SplashExpandProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  originX?: number;
  originY?: number;
  onCloseComplete?: () => void;
}
