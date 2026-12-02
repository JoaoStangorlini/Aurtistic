// Este programa é um software livre (Licença AGPLv3)
'use client';

import React from 'react';
import {
  OrganizationPostStudio as CoreOrganizationPostStudio,
  type OrganizationPostStudioProps,
} from '@aurtistic/studio-core';
import { AurtisticStudioAdapterProvider } from '@/lib/studio/aurtistic-studio-adapter';

export type { OrganizationPostStudioProps };

/**
 * Wrapper local do Aurtistic sobre `@aurtistic/studio-core`.
 * A hierarquia interna preservada no core é:
 * `<StudioModeProvider>` -> `<StudioProvider>` -> `StudioEngineErrorBoundary` (next/dynamic ssr: false).
 */
export function OrganizationPostStudio(props: OrganizationPostStudioProps) {
  return (
    <AurtisticStudioAdapterProvider orgSlug={props.orgSlug} userId={props.userId}>
      <CoreOrganizationPostStudio {...props} />
    </AurtisticStudioAdapterProvider>
  );
}
