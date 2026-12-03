// Este programa é um software livre (Licença AGPLv3)
'use client';

import React from 'react';
import {
  loadStudioRecoverySnapshot,
  type StudioRecoverySnapshot,
  type StudioRecoverySnapshotKind,
} from '../lib/studio-local-recovery';

export type StudioEngineKind = 'video' | 'canvas' | 'latex' | 'word' | 'hub';

export const STUDIO_ENGINE_RECOVERY_MAP: Record<StudioEngineKind, StudioRecoverySnapshotKind> = {
  video: 'video_timeline',
  canvas: 'canvas',
  latex: 'document',
  word: 'document',
  hub: 'hub_post',
};

export function getEngineFallbackCopy(
  engineKind: StudioEngineKind,
  isSimple: boolean
): { title: string; subtitle: string; resetLabel: string } {
  if (engineKind === 'video') {
    return isSimple
      ? {
          title: 'A prévia de vídeo precisou ser reiniciada',
          subtitle:
            'O restante do seu projeto continua protegido. Você pode restaurar o último rascunho salvo ou reiniciar o editor.',
          resetLabel: 'Reiniciar estúdio de vídeo',
        }
      : {
          title: 'Falha isolada no motor de Vídeo (ErrorBoundary)',
          subtitle:
            'O Designer permanece ativo. Use a recuperação cifrada local ou reinicie apenas o motor de vídeo.',
          resetLabel: 'Reiniciar motor de vídeo',
        };
  }
  if (engineKind === 'canvas') {
    return isSimple
      ? {
          title: 'O editor visual precisou ser reiniciado',
          subtitle: 'Seu projeto e textos continuam salvos. Reinicie a área visual abaixo.',
          resetLabel: 'Reiniciar editor visual',
        }
      : {
          title: 'Falha isolada no motor Canvas 2D',
          subtitle: 'O restante do Designer segue operacional.',
          resetLabel: 'Reiniciar Canvas',
        };
  }
  if (engineKind === 'latex') {
    return isSimple
      ? {
          title: 'O editor de texto científico precisou ser reiniciado',
          subtitle: 'Seus arquivos continuam intactos.',
          resetLabel: 'Reiniciar editor de texto',
        }
      : {
          title: 'Falha isolada no motor LaTeX / Proposta',
          subtitle: 'O restante do Designer segue operacional.',
          resetLabel: 'Reiniciar editor LaTeX',
        };
  }
  if (engineKind === 'word') {
    return isSimple
      ? {
          title: 'O editor de texto precisou ser reiniciado',
          subtitle: 'Seu rascunho continua protegido.',
          resetLabel: 'Reiniciar editor de texto',
        }
      : {
          title: 'Falha isolada no editor Word / Markdown',
          subtitle: 'O restante do Designer segue operacional.',
          resetLabel: 'Reiniciar editor Word',
        };
  }
  return isSimple
    ? {
        title: 'O compositor de publicação precisou ser reiniciado',
        subtitle: 'Você pode continuar editando normalmente após reiniciar esta área.',
        resetLabel: 'Reiniciar compositor',
      }
    : {
        title: 'Falha isolada no compositor HUB /enviar',
        subtitle: 'O restante do Studio segue operacional.',
        resetLabel: 'Reiniciar compositor HUB',
      };
}

export interface StudioEngineErrorBoundaryProps {
  engineKind: StudioEngineKind;
  projectId?: string;
  userId?: string;
  recoveryKind?: StudioRecoverySnapshotKind;
  isSimple?: boolean;
  onRecoverSnapshot?: (snapshot: StudioRecoverySnapshot<unknown>) => void;
  onResetEngine?: () => void;
  onErrorCaptured?: (error: Error, info: React.ErrorInfo) => void;
  children: React.ReactNode;
}

interface StudioEngineErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
  checkingRecovery: boolean;
  recoveredSnapshot: StudioRecoverySnapshot<unknown> | null;
  resetCounter: number;
}

export class StudioEngineErrorBoundary extends React.Component<
  StudioEngineErrorBoundaryProps,
  StudioEngineErrorBoundaryState
> {
  private mounted = false;

  constructor(props: StudioEngineErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: null,
      checkingRecovery: false,
      recoveredSnapshot: null,
      resetCounter: 0,
    };
  }

  componentDidMount(): void {
    this.mounted = true;
  }

  componentWillUnmount(): void {
    this.mounted = false;
  }

  static getDerivedStateFromError(error: Error): Partial<StudioEngineErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'Erro inesperado no motor do Designer.',
      checkingRecovery: true,
      recoveredSnapshot: null,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.props.onErrorCaptured?.(error, info);
    void this.lookupLocalRecovery();
  }

  private async lookupLocalRecovery(): Promise<void> {
    const { userId, projectId, engineKind, recoveryKind } = this.props;
    if (!userId || !projectId) {
      if (this.mounted) this.setState({ checkingRecovery: false });
      return;
    }

    const kind = recoveryKind || STUDIO_ENGINE_RECOVERY_MAP[engineKind];
    try {
      const snap = await loadStudioRecoverySnapshot({
        userId,
        projectId,
        kind,
      });
      if (this.mounted) {
        this.setState({
          checkingRecovery: false,
          recoveredSnapshot: snap || null,
        });
      }
    } catch {
      if (this.mounted) {
        this.setState({ checkingRecovery: false, recoveredSnapshot: null });
      }
    }
  }

  private handleRecoverAndReset = (): void => {
    const { recoveredSnapshot } = this.state;
    if (recoveredSnapshot) {
      this.props.onRecoverSnapshot?.(recoveredSnapshot);
    }
    this.setState((prev) => ({
      hasError: false,
      errorMessage: null,
      checkingRecovery: false,
      recoveredSnapshot: null,
      resetCounter: prev.resetCounter + 1,
    }));
  };

  private handleResetOnly = (): void => {
    this.props.onResetEngine?.();
    this.setState((prev) => ({
      hasError: false,
      errorMessage: null,
      checkingRecovery: false,
      recoveredSnapshot: null,
      resetCounter: prev.resetCounter + 1,
    }));
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return (
        <React.Fragment key={this.state.resetCounter}>
          {this.props.children}
        </React.Fragment>
      );
    }

    const isSimple = Boolean(this.props.isSimple);
    const copy = getEngineFallbackCopy(this.props.engineKind, isSimple);
    const snap = this.state.recoveredSnapshot;

    return (
      <div
        role="alert"
        className="rounded-xl border border-rose-500/40 bg-surface p-4 space-y-3 text-xs"
      >
        <div className="flex items-start gap-2.5">
          <span className="material-symbols-outlined text-[20px] text-rose-600 dark:text-rose-400 shrink-0 mt-0.5">
            healing
          </span>
          <div className="min-w-0 space-y-1">
            <h4 className="text-sm font-bold text-fg">{copy.title}</h4>
            <p className="text-fg-muted leading-relaxed">{copy.subtitle}</p>
            {!isSimple && this.state.errorMessage && (
              <p className="font-mono text-[11px] text-rose-700 dark:text-rose-300 break-words">
                Detalhe: {this.state.errorMessage}
              </p>
            )}
          </div>
        </div>

        {this.state.checkingRecovery ? (
          <p className="text-[11px] text-fg-muted">
            Verificando rascunho local cifrado para recuperação automática...
          </p>
        ) : snap ? (
          <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
            Rascunho local encontrado (salvo às{' '}
            {new Date(snap.updatedAt).toLocaleTimeString('pt-BR')}).
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          {snap && (
            <button
              type="button"
              onClick={this.handleRecoverAndReset}
              className="px-3.5 py-2 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer"
            >
              Recuperar rascunho e reiniciar
            </button>
          )}
          <button
            type="button"
            onClick={this.handleResetOnly}
            className="px-3.5 py-2 rounded-xl border border-border-subtle hover:bg-surface-hover font-semibold text-fg cursor-pointer"
          >
            {copy.resetLabel}
          </button>
        </div>
      </div>
    );
  }
}
