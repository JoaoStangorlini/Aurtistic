// Este programa é um software livre (Licença AGPLv3)
'use client';

import React from 'react';

interface ModuleErrorBoundaryProps {
  moduleName: string;
  children: React.ReactNode;
}

interface ModuleErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class ModuleErrorBoundary extends React.Component<
  ModuleErrorBoundaryProps,
  ModuleErrorBoundaryState
> {
  constructor(props: ModuleErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: Error): ModuleErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Erro inesperado no módulo.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[ModuleErrorBoundary:${this.props.moduleName}]`, error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-2xl border border-red-500/30 bg-red-500/5 p-5 text-sm text-fg space-y-3">
          <div className="flex items-center gap-2 font-bold text-red-400">
            <span className="material-symbols-outlined text-[18px]">error</span>
            <span>Falha isolada no módulo {this.props.moduleName}</span>
          </div>
          <p className="text-xs text-fg-secondary">
            {this.state.errorMessage || 'Não foi possível renderizar esta seção.'}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, errorMessage: null })}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface border border-border-subtle hover:bg-surface-hover transition-colors"
          >
            Tentar novamente
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
