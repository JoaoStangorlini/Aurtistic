// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  StudioProjectPreviewView,
  type StudioPublicSharePayload,
} from '@aurtistic/studio-core';
import { AurtisticStudioAdapterProvider } from '@/lib/studio/aurtistic-studio-adapter';
import { getPublicProjectShareAction } from '@/app/(dashboard)/organizacoes/studio-shares-actions';

export interface StudioPublicShareClientProps {
  token: string;
  initialPayload: StudioPublicSharePayload;
  isAuthenticated: boolean;
  currentUserId?: string | null;
}

export function StudioPublicShareClient({
  token,
  initialPayload,
  isAuthenticated,
  currentUserId,
}: StudioPublicShareClientProps) {
  const router = useRouter();
  const [payload, setPayload] = useState<StudioPublicSharePayload>(initialPayload);

  const handleRequestLogin = useCallback(() => {
    const nextPath = `/studio/share/${encodeURIComponent(token)}`;
    router.push(`/login?next=${encodeURIComponent(nextPath)}`);
  }, [router, token]);

  const handleRefresh = useCallback(async () => {
    const next = await getPublicProjectShareAction(token);
    if (next && typeof next === 'object') {
      setPayload(next as unknown as StudioPublicSharePayload);
    }
  }, [token]);

  return (
    <AurtisticStudioAdapterProvider
      orgSlug={payload.organizationSlug ?? null}
      userId={currentUserId ?? null}
    >
      <StudioProjectPreviewView
        token={token}
        payload={payload}
        isAuthenticated={isAuthenticated}
        currentUserId={currentUserId ?? null}
        onRequestLogin={handleRequestLogin}
        onRefresh={handleRefresh}
      />
    </AurtisticStudioAdapterProvider>
  );
}
