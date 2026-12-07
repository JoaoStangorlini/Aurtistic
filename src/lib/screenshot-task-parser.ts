// Este programa é um software livre (Licença AGPLv3)

export const MAX_SCREENSHOT_FILES = 6;
export const MAX_SCREENSHOT_PAYLOAD_BYTES = 3_500_000;
export const MAX_SINGLE_IMAGE_BYTES = 1_500_000;
export const TARGET_SCREENSHOT_MAX_DIMENSION = 1360;

export type ScreenshotPriority = 'Alta' | 'Média' | 'Baixa';

export interface ScreenshotDimensionOption {
  id: string;
  label: string;
  organizationId?: string | null;
  isOrganization?: boolean;
}

export interface ParsedScreenshotTask {
  tempId: string;
  title: string;
  description: string;
  suggestedDimensionId: string | null;
  suggestedPriority: ScreenshotPriority;
  sourceQuote: string;
}

export interface ScreenshotBatchImageMeta {
  byteLength: number;
  mimeType: string;
}

export const GEMINI_SCREENSHOT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    tasks: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          tempId: { type: 'STRING' },
          title: { type: 'STRING' },
          description: { type: 'STRING' },
          suggestedDimensionId: { type: 'STRING' },
          suggestedPriority: {
            type: 'STRING',
            enum: ['Alta', 'Média', 'Baixa'],
          },
          sourceQuote: { type: 'STRING' },
        },
        required: [
          'tempId',
          'title',
          'description',
          'suggestedDimensionId',
          'suggestedPriority',
          'sourceQuote',
        ],
      },
    },
  },
  required: ['tasks'],
} as const;

export function normalizeScreenshotPriority(raw: unknown): ScreenshotPriority {
  if (typeof raw !== 'string') return 'Média';
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'alta' || normalized === 'high' || normalized === 'urgente') {
    return 'Alta';
  }
  if (normalized === 'baixa' || normalized === 'low') {
    return 'Baixa';
  }
  return 'Média';
}

export function resolveSuggestedDimensionId(
  raw: unknown,
  dimensions: ScreenshotDimensionOption[]
): string | null {
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim();
  if (!candidate || candidate.toLowerCase() === 'none' || candidate.toLowerCase() === 'sem_dimensao') {
    return null;
  }

  const exactId = dimensions.find((d) => d.id === candidate);
  if (exactId) return exactId.id;

  const lower = candidate.toLowerCase();
  const byCaseInsensitive = dimensions.find(
    (d) => d.id.toLowerCase() === lower || d.label.trim().toLowerCase() === lower
  );
  return byCaseInsensitive ? byCaseInsensitive.id : null;
}

function stripJsonCodeFences(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return trimmed;
}

export function parseGeminiScreenshotResponse(
  raw: unknown,
  dimensions: ScreenshotDimensionOption[]
): ParsedScreenshotTask[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const cleaned = stripJsonCodeFences(raw);
    if (!cleaned) return [];
    parsed = JSON.parse(cleaned);
  }

  const rawItems: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { tasks?: unknown }).tasks)
      ? ((parsed as { tasks: unknown[] }).tasks)
      : [];

  const seenTempIds = new Set<string>();
  const results: ParsedScreenshotTask[] = [];

  rawItems.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const record = item as Record<string, unknown>;
    const rawTitle = typeof record.title === 'string' ? record.title.trim() : '';
    if (!rawTitle) return;

    const rawTempId = typeof record.tempId === 'string' ? record.tempId.trim() : '';
    let tempId = rawTempId || `wa-task-${index + 1}`;
    if (seenTempIds.has(tempId)) {
      tempId = `${tempId}-${index + 1}`;
    }
    seenTempIds.add(tempId);

    const description =
      typeof record.description === 'string' ? record.description.trim().slice(0, 2000) : '';
    const sourceQuote =
      typeof record.sourceQuote === 'string' ? record.sourceQuote.trim().slice(0, 400) : '';

    results.push({
      tempId,
      title: rawTitle.slice(0, 180),
      description,
      suggestedDimensionId: resolveSuggestedDimensionId(record.suggestedDimensionId, dimensions),
      suggestedPriority: normalizeScreenshotPriority(record.suggestedPriority),
      sourceQuote,
    });
  });

  return results;
}

export function validateScreenshotUploadBatch(
  images: ScreenshotBatchImageMeta[]
): { ok: true; totalBytes: number } | { ok: false; error: string } {
  if (!Array.isArray(images) || images.length === 0) {
    return { ok: false, error: 'Envie ao menos 1 print para extrair tarefas.' };
  }
  if (images.length > MAX_SCREENSHOT_FILES) {
    return {
      ok: false,
      error: `Limite máximo de ${MAX_SCREENSHOT_FILES} prints por envio.`,
    };
  }

  let totalBytes = 0;
  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    if (!img || typeof img.mimeType !== 'string' || !img.mimeType.startsWith('image/')) {
      return { ok: false, error: `Arquivo #${i + 1} não é uma imagem válida.` };
    }
    if (!Number.isFinite(img.byteLength) || img.byteLength <= 0) {
      return { ok: false, error: `Imagem #${i + 1} está vazia ou corrompida.` };
    }
    if (img.byteLength > MAX_SINGLE_IMAGE_BYTES) {
      return {
        ok: false,
        error: `Imagem #${i + 1} excede o limite de ${(MAX_SINGLE_IMAGE_BYTES / 1_000_000).toFixed(1)} MB após compressão.`,
      };
    }
    totalBytes += img.byteLength;
  }

  if (totalBytes > MAX_SCREENSHOT_PAYLOAD_BYTES) {
    return {
      ok: false,
      error: `Tamanho total (${(totalBytes / 1_000_000).toFixed(2)} MB) excede o limite seguro de ${(MAX_SCREENSHOT_PAYLOAD_BYTES / 1_000_000).toFixed(1)} MB.`,
    };
  }

  return { ok: true, totalBytes };
}
