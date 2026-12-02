// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { StudioProvider, useStudio } from './StudioContext';
import { StudioModeProvider, useStudioMode } from './StudioModeContext';
import { StudioEngineErrorBoundary } from './StudioEngineErrorBoundary';
import { useStudioHostAdapter } from '../host-adapter';
import type { StudioStage } from './types';

export interface OrganizationPostStudioProps {
  organizationId?: string | null;
  orgSlug?: string | null;
  scope?: 'personal' | 'org';
  userId?: string;
  onStageChange?: (stage: StudioStage) => void;
}

const StudioLauncherView = dynamic(
  () => import('./StudioLauncherView').then((m) => m.StudioLauncherView),
  {
    loading: () => (
      <div className="min-h-[400px] flex items-center justify-center text-xs text-fg-muted font-mono animate-pulse">
        Carregando Estúdio...
      </div>
    ),
    ssr: false,
  }
);

const StudioWorkspaceView = dynamic(
  () => import('./StudioWorkspaceView').then((m) => m.StudioWorkspaceView),
  {
    loading: () => (
      <div className="min-h-[400px] flex items-center justify-center text-xs text-fg-muted font-mono animate-pulse">
        Carregando Mesa de Trabalho...
      </div>
    ),
    ssr: false,
  }
);

const StudioProjectShellView = dynamic(
  () => import('./StudioProjectShellView').then((m) => m.StudioProjectShellView),
  {
    loading: () => (
      <div className="min-h-[400px] flex items-center justify-center text-xs text-fg-muted font-mono animate-pulse">
        Carregando Projeto do Studio...
      </div>
    ),
    ssr: false,
  }
);

const StudioPublishModal = dynamic(
  () => import('./StudioPublishModal').then((m) => m.StudioPublishModal),
  { ssr: false }
);

function StudioStageRouter({
  orgSlug,
  userId,
  onStageChange,
}: {
  orgSlug?: string | null;
  userId?: string;
  onStageChange?: (stage: StudioStage) => void;
}) {
  const { stage, activeProjectId } = useStudio();
  const { isSimple } = useStudioMode();
  const adapter = useStudioHostAdapter();
  const { setIsStudioActive } = adapter.theme;
  const [workspaceResetKey, setWorkspaceResetKey] = useState(0);

  useEffect(() => {
    setIsStudioActive(stage === 'editor');
    onStageChange?.(stage);
  }, [stage, setIsStudioActive, onStageChange]);

  if (stage === 'launcher') {
    return <StudioLauncherView orgSlug={orgSlug} />;
  }

  if (stage === 'project') {
    return <StudioProjectShellView />;
  }

  return (
    <StudioEngineErrorBoundary
      engineKind="canvas"
      projectId={activeProjectId || undefined}
      userId={userId || adapter.auth.currentUserId || undefined}
      isSimple={isSimple}
      onResetEngine={() => setWorkspaceResetKey((k) => k + 1)}
    >
      <StudioWorkspaceView key={workspaceResetKey} />
      <StudioPublishModal orgSlug={orgSlug} />
    </StudioEngineErrorBoundary>
  );
}

export function OrganizationPostStudio({
  organizationId,
  orgSlug,
  scope = 'org',
  userId,
  onStageChange,
}: OrganizationPostStudioProps) {
  const adapter = useStudioHostAdapter();
  const { setIsStudioActive } = adapter.theme;
  const effectiveUserId = userId || adapter.auth.currentUserId || undefined;

  useEffect(() => {
    return () => {
      setIsStudioActive(false);
    };
  }, [setIsStudioActive]);

  return (
    <StudioModeProvider>
      <StudioProvider
        organizationId={organizationId}
        orgSlug={orgSlug}
        scope={scope}
        userId={effectiveUserId}
      >
        <div className="text-fg flex-1 min-h-0 flex flex-col">
          <StudioStageRouter
            orgSlug={orgSlug}
            userId={effectiveUserId}
            onStageChange={onStageChange}
          />
        </div>
      </StudioProvider>
    </StudioModeProvider>
  );
}
