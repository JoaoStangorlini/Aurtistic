/*!
 * Hub de Comunicação Científica Lab-Div V3.0
 * Copyright (C) 2026 João Paulo Stangorlini de Carvalho
 *
 * Este programa é software livre: você pode redistribuí-lo e/ou modificá-lo
 * sob os termos da Licença Pública Geral Affero GNU (AGPLv3) conforme
 * publicada pela Free Software Foundation.
 */

import type { InitiativeIdvDefinition } from './types';

export const HACKERSPACE_IDV: InitiativeIdvDefinition = {
  id: 'hs',
  name: 'HUB Studio (Hackerspace IFUSP)',
  shortLabel: 'HUB Studio',
  colors: {
    primary: '#00FF66',
    primaryContainer: '#0B2918',
    secondary: '#10B981',
    tertiary: '#34D399',
    bgApp: '#060a08',
    bgSurface: '#0d1410',
    brandVariants: ['#00FF66', '#10B981', '#059669', '#34D399'],
  },
  lightColors: {
    primary: '#059669',
    primaryContainer: '#047857',
    secondary: '#10B981',
    tertiary: '#065F46',
    bgApp: '#F2FBF6',
    bgSurface: '#FFFFFF',
  },
  fonts: {
    display: '"JetBrains Mono", monospace',
    body: 'var(--font-open-sans), "Open Sans", sans-serif',
  },
  shape: 'neon-sharp',
  backdropPattern: 'matrix-rain',
};
