// Este programa é um software livre (Licença AGPLv3)
import type {
  AspectRatioKey,
  StudioDraft,
  StudioEditorType,
  StudioSlide,
} from '../components/types';

export type { StudioEditorType };

const EDITOR_TYPE_LABELS: Record<StudioEditorType, string> = {
  imagem: 'Imagem',
  grafica: 'Gráfico',
  video: 'Vídeo',
};

/**
 * Resolve o tipo de editor canônico ('imagem' | 'grafica' | 'video') a partir do modo,
 * aspectRatio ou projectType.
 */
export function resolveStudioEditorType(input?: {
  editorMode?: string | null;
  aspectRatio?: AspectRatioKey | string | null;
  projectType?: string | null;
  slides?: StudioSlide[] | null;
}): StudioEditorType {
  if (input?.editorMode === 'video' || input?.projectType === 'video') return 'video';
  if (input?.editorMode === 'grafica') return 'grafica';
  if (input?.editorMode === 'imagem') return 'imagem';
  const firstSlide = input?.slides?.[0];
  if (firstSlide?.mode === 'graphic') return 'grafica';
  if (firstSlide?.mode === 'image') return 'imagem';
  const ar = input?.aspectRatio;
  if (ar === 'a4' || ar === 'a3' || ar === 'panfleto' || ar === 'custom') return 'grafica';
  if (
    input?.projectType === 'poster' ||
    input?.projectType === 'panfleto'
  ) {
    return 'grafica';
  }
  return 'imagem';
}

/**
 * Constrói a chave composta obrigatória de isolamento:
 * `{scopeId}:{editorType}:{projectId}`
 */
export function buildCompositeStudioKey(params: {
  scopeId?: string | null;
  editorType?: StudioEditorType | null;
  projectId?: string | number | null;
}): string {
  const cleanScope = (params.scopeId || 'personal').trim().replace(/:/g, '_') || 'personal';
  const cleanEditor: StudioEditorType =
    params.editorType === 'grafica' || params.editorType === 'video' ? params.editorType : 'imagem';
  const cleanProject = String(params.projectId ?? 'default').trim().replace(/:/g, '_') || 'default';
  return `${cleanScope}:${cleanEditor}:${cleanProject}`;
}

export function generateStudioDraftId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `draft-${crypto.randomUUID()}`;
  }
  return `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Gera título padrão legível e único:
 * `"Rascunho · <Tipo do Editor> (<DD/MM HH:mm>)"`
 */
export function buildDefaultDraftTitle(
  editorType: StudioEditorType,
  date: Date = new Date()
): string {
  const label = EDITOR_TYPE_LABELS[editorType] || 'Imagem';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `Rascunho · ${label} (${dd}/${mm} ${hh}:${min})`;
}

export function stripColorSyntaxTags(text: string): string {
  if (!text) return '';
  return text
    .replace(/\[(?:r|b|g|y):color=[^\]]*\]/gi, '')
    .replace(/\[color=[^\]]*\]/gi, '')
    .replace(/\[\/color\]/gi, '')
    .replace(/\[(?:r|b|g|y):([^\]]*)\]/gi, '$1')
    .replace(/\[\/?(?:r|b|g|y)\]/gi, '')
    .replace(/[*_`~#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Limpa tags de formatação inline (`[r:...]`, markdown, quebras de linha) para gerar
 * um auto-título inteligente a partir do texto do canvas.
 */
export function cleanCanvasTextForTitle(rawText: string, maxLength = 48): string {
  const cleaned = stripColorSyntaxTags(rawText)
    .replace(/[*_~`#>]/g, '')
    .replace(/\$\$?[^$]*\$\$?/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Extrai o melhor texto de título do primeiro slide para auto-título inteligente.
 */
export function extractSmartTitleFromSlides(slides: StudioSlide[]): string {
  const first = slides[0];
  if (!first) return '';
  const textLayers = first.layers.filter(
    (l): l is Extract<StudioSlide['layers'][number], { type: 'text' }> =>
      l.type === 'text' && l.visible !== false && Boolean(l.text?.trim())
  );
  if (textLayers.length === 0) return '';
  // Prioriza a camada de texto com maior fontSize (título principal)
  const sorted = [...textLayers].sort((a, b) => (b.fontSize || 0) - (a.fontSize || 0));
  for (const layer of sorted) {
    const candidate = cleanCanvasTextForTitle(stripColorSyntaxTags(layer.text))
      .replace(/[*_`~#]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (candidate && candidate.length >= 2) {
      return candidate;
    }
  }
  return '';
}

/**
 * Normaliza `slides` e `activeSlideId` na hidratação para impedir tela preta por
 * `activeSlideId` órfão ou `layers` indefinido.
 */
export function normalizeHydratedSlides(
  slides: StudioSlide[] | undefined | null,
  fallbackSlideFactory: () => StudioSlide,
  preferredSlideId?: string | null
): { slides: StudioSlide[]; activeSlideId: string } {
  const rawList = Array.isArray(slides) ? slides : [];
  const normalized = rawList
    .filter((s): s is StudioSlide => Boolean(s && typeof s === 'object'))
    .map((s, idx) => ({
      ...s,
      id: typeof s.id === 'string' && s.id.trim() ? s.id : `slide-${idx + 1}`,
      title: typeof s.title === 'string' && s.title.trim() ? s.title : `Tela ${idx + 1}`,
      layers: Array.isArray(s.layers) ? s.layers : [],
      folders: Array.isArray(s.folders) ? s.folders : [],
    }));

  const finalSlides = normalized.length > 0 ? normalized : [fallbackSlideFactory()];
  const hasPreferred =
    preferredSlideId && finalSlides.some((s) => s.id === preferredSlideId);
  return {
    slides: finalSlides,
    activeSlideId: hasPreferred ? preferredSlideId! : finalSlides[0].id,
  };
}

/**
 * Verifica se o rascunho possui conteúdo real (camadas, cena vetorial ou fundo customizado)
 * para a trava Empty-State Guard (impedir sobrescrita de arte salva com estado vazio).
 */
export function hasMeaningfulDraftContent(draft: {
  slides?: StudioSlide[] | null;
} | null | undefined): boolean {
  const slides = draft?.slides;
  if (!Array.isArray(slides) || slides.length === 0) return false;
  if (slides.length > 1) return true;
  return slides.some((s) => {
    if (Array.isArray(s.layers) && s.layers.length > 0) return true;
    if (s.vectorScene && Array.isArray(s.vectorScene.nodes) && s.vectorScene.nodes.length > 0) {
      return true;
    }
    if (s.backgroundImageUrl || s.backgroundGradient) return true;
    return false;
  });
}

/**
 * Remove URLs efêmeras (`blob:`) sem referência do Cofre ou retorna indicação de camadas com Base64 grande
 * para que não sejam gravadas em JSON no banco/IndexedDB.
 */
export function isEphemeralBlobUrl(url?: string | null): boolean {
  return typeof url === 'string' && url.startsWith('blob:');
}

export function isLargeBase64DataUrl(url?: string | null, thresholdBytes = 32768): boolean {
  return typeof url === 'string' && url.startsWith('data:image/') && url.length > thresholdBytes;
}

export function formatDraftSnapshotSummary(draft: Pick<StudioDraft, 'title' | 'editorType' | 'aspectRatio' | 'updatedAt' | 'slides'>): string {
  const editorLabel = EDITOR_TYPE_LABELS[draft.editorType || 'imagem'] || 'Imagem';
  const slideCount = Array.isArray(draft.slides) ? draft.slides.length : 0;
  return `${editorLabel} · ${draft.aspectRatio} · ${slideCount} tela(s)`;
}
