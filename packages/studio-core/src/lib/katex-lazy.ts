// Este programa é um software livre (Licença AGPLv3)
// Loader 100% lazy de KaTeX com políticas estritas de segurança (trust: false, throwOnError: false).
// Zero imports '@/'.

export interface KatexApiLike {
  render: (
    tex: string,
    element: HTMLElement,
    options?: {
      displayMode?: boolean;
      throwOnError?: boolean;
      trust?: boolean;
      strict?: 'ignore' | 'warn' | 'error';
      macros?: Record<string, string>;
    }
  ) => void;
}

let cachedKatexPromise: Promise<KatexApiLike> | null = null;

/**
 * Carrega o módulo KaTeX sob demanda (singleton), permitindo retry se o import falhar.
 */
export function loadKatex(): Promise<KatexApiLike> {
  if (!cachedKatexPromise) {
    cachedKatexPromise = import('katex')
      .then((mod) => {
        const api = (mod as unknown as { default?: KatexApiLike }).default ?? (mod as unknown as KatexApiLike);
        if (!api || typeof api.render !== 'function') {
          throw new Error('Módulo KaTeX inválido.');
        }
        return api;
      })
      .catch((err) => {
        cachedKatexPromise = null;
        throw err;
      });
  }
  return cachedKatexPromise;
}

/**
 * Renderiza expressão TeX diretamente em um nó DOM sem `dangerouslySetInnerHTML`.
 */
export async function renderKatexInto(
  element: HTMLElement | null,
  tex: string,
  displayMode = false
): Promise<boolean> {
  if (!element) return false;
  const safeTex = String(tex ?? '');
  if (!safeTex.trim()) {
    element.textContent = '';
    return true;
  }

  try {
    const katex = await loadKatex();
    katex.render(safeTex, element, {
      displayMode,
      throwOnError: false,
      trust: false,
      strict: 'ignore',
    });
    return true;
  } catch {
    element.textContent = safeTex;
    return false;
  }
}
