// Este programa é um software livre (Licença AGPLv3)
'use client';

import dynamic from 'next/dynamic';
import type { StudioLatexDocumentEditorProps } from './StudioLatexDocumentEditorInner';

export type { StudioLatexDocumentEditorProps };

const StudioLatexDocumentEditorDynamic = dynamic(
  () => import('./StudioLatexDocumentEditorInner'),
  {
    ssr: false,
    loading: () => (
      <div className="py-8 text-center text-xs font-mono text-fg-muted">
        Carregando editor científico LaTeX...
      </div>
    ),
  }
);

export function StudioLatexDocumentEditor(props: StudioLatexDocumentEditorProps) {
  return <StudioLatexDocumentEditorDynamic {...props} />;
}
