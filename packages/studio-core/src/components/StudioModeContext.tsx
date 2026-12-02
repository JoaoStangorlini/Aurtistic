// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { StudioProjectPhase, StudioProjectType } from '../types/studio-projects';

export type StudioUxMode = 'simple' | 'complex';

export const STUDIO_UX_MODE_STORAGE_KEY = 'aurtistic_studio_ux_mode_v1';

export const STUDIO_PROJECT_TYPE_LABELS: Record<StudioProjectType, string> = {
  post: 'Post visual',
  roteiro: 'Roteiro de vídeo',
  campanha: 'Campanha / Série',
  proposta: 'Proposta completa',
  texto: 'Texto / Artigo',
  insta_imagem: 'Imagem para Instagram',
  insta_carrossel: 'Carrossel para Instagram',
  poster: 'Pôster / Cartaz',
  panfleto: 'Panfleto / Folheto',
  post_hub: 'Post interativo do HUB',
  video: 'Vídeo com legenda',
  latex: 'Material científico (LaTeX)',
};

export const STUDIO_PHASE_HUMAN_COPY: Record<
  Exclude<StudioProjectPhase, 'arquivado'>,
  {
    simpleTitle: string;
    simpleSubtitle: string;
    complexTitle: string;
    complexSubtitle: string;
  }
> = {
  sugestao: {
    simpleTitle: 'Ideia e planejamento',
    simpleSubtitle: 'Explique o objetivo do material e o que a equipe precisa preparar.',
    complexTitle: '1. Sugestão',
    complexSubtitle: 'Objetivos, metodologia, dimensões e pedidos de material.',
  },
  elaboracao: {
    simpleTitle: 'Roteiro e texto',
    simpleSubtitle: 'Escreva a proposta, o roteiro ou a legenda do material.',
    complexTitle: '2. Elaboração',
    complexSubtitle: 'Documentos colaborativos, versões e comparação de alterações.',
  },
  criacao: {
    simpleTitle: 'Criar material',
    simpleSubtitle: 'Monte as imagens, slides, cartazes ou edite o visual.',
    complexTitle: '3. Criação',
    complexSubtitle: 'Editor visual (Canvas) e montagem das peças.',
  },
  revisao: {
    simpleTitle: 'Revisar e finalizar',
    simpleSubtitle: 'Confira os detalhes finais com a equipe antes de liberar.',
    complexTitle: '4. Revisão',
    complexSubtitle: 'Comentários, pins no Canvas e conferência de qualidade.',
  },
  aprovado: {
    simpleTitle: 'Material finalizado e protegido',
    simpleSubtitle: 'Material aprovado pela equipe e pronto para entrega.',
    complexTitle: '5. Aprovado',
    complexSubtitle: 'Homologado e protegido contra alterações acidentais (trava P7-A).',
  },
};

export interface StudioModeContextValue {
  mode: StudioUxMode;
  isSimple: boolean;
  isComplex: boolean;
  setMode: (mode: StudioUxMode) => void;
  toggleMode: () => void;
}

const StudioModeContext = createContext<StudioModeContextValue | null>(null);

export function StudioModeProvider({
  children,
  defaultMode = 'simple',
}: {
  children: React.ReactNode;
  defaultMode?: StudioUxMode;
}) {
  const [mode, setModeState] = useState<StudioUxMode>(defaultMode);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = window.localStorage.getItem(STUDIO_UX_MODE_STORAGE_KEY);
      if (saved === 'simple' || saved === 'complex') {
        setModeState(saved);
      }
    } catch {
      // Iframes com armazenamento restrito permanecem com o padrão em memória
    }
  }, []);

  const setMode = useCallback((next: StudioUxMode) => {
    setModeState(next);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STUDIO_UX_MODE_STORAGE_KEY, next);
    } catch {
      // Ignora bloqueio de storage em contextos restritos
    }
  }, []);

  const toggleMode = useCallback(() => {
    setModeState((prev) => {
      const next: StudioUxMode = prev === 'simple' ? 'complex' : 'simple';
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(STUDIO_UX_MODE_STORAGE_KEY, next);
        } catch {}
      }
      return next;
    });
  }, []);

  const value = useMemo<StudioModeContextValue>(
    () => ({
      mode,
      isSimple: mode === 'simple',
      isComplex: mode === 'complex',
      setMode,
      toggleMode,
    }),
    [mode, setMode, toggleMode]
  );

  return <StudioModeContext.Provider value={value}>{children}</StudioModeContext.Provider>;
}

export function useStudioMode(): StudioModeContextValue {
  const ctx = useContext(StudioModeContext);
  if (ctx) return ctx;
  return {
    mode: 'simple',
    isSimple: true,
    isComplex: false,
    setMode: () => {},
    toggleMode: () => {},
  };
}

export function StudioModeToggle({ className = '' }: { className?: string }) {
  const { mode, setMode } = useStudioMode();

  return (
    <div
      role="group"
      aria-label="Modo de exibição do Studio"
      className={`inline-flex items-center rounded-xl border border-border-subtle bg-app p-0.5 gap-0.5 ${className}`}
    >
      <button
        type="button"
        onClick={() => setMode('simple')}
        aria-pressed={mode === 'simple'}
        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
          mode === 'simple'
            ? 'bg-accent-primary text-on-accent-primary'
            : 'text-fg-secondary hover:text-fg hover:bg-surface-hover'
        }`}
      >
        Modo Simples
      </button>
      <button
        type="button"
        onClick={() => setMode('complex')}
        aria-pressed={mode === 'complex'}
        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
          mode === 'complex'
            ? 'bg-accent-primary text-on-accent-primary'
            : 'text-fg-secondary hover:text-fg hover:bg-surface-hover'
        }`}
      >
        Modo Complexo
      </button>
    </div>
  );
}
