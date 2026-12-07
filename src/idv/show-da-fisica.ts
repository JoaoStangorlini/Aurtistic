/*!
 * Hub de Comunicação Científica Lab-Div V3.0
 * Copyright (C) 2026 João Paulo Stangorlini de Carvalho
 *
 * Este programa é software livre: você pode redistribuí-lo e/ou modificá-lo
 * sob os termos da Licença Pública Geral Affero GNU (AGPLv3) conforme
 * publicada pela Free Software Foundation.
 */

import type { InitiativeIdvDefinition } from './types';

export const SHOW_DA_FISICA_IDV: InitiativeIdvDefinition = {
  id: 'show-da-fisica',
  name: 'Show de Física',
  shortLabel: 'Show',
  colors: {
    primary: '#E11D48',
    primaryContainer: '#9F1239',
    secondary: '#00E676',
    tertiary: '#00D4FF',
    bgApp: '#040714',
    bgSurface: '#090e24',
    // Paleta completa (Vermelho -> Verde -> Azul)
    brandVariants: ['#E11D48', '#00E676', '#00D4FF', '#002FFE'],
  },
  lightColors: {
    primary: '#DC2626',
    primaryContainer: '#B91C1C',
    secondary: '#059669',
    tertiary: '#002FFE',
    bgApp: '#F8FAFC',
    bgSurface: '#FFFFFF',
  },
  fonts: {
    display: '"Orbitron", var(--font-bukra), sans-serif',
    body: 'var(--font-open-sans), "Open Sans", sans-serif',
  },
  shape: 'neon-sharp',
  backdropPattern: 'show-svg',
  assets: {
    bgPatternSvg: '/bg-show.svg',
  },
};
