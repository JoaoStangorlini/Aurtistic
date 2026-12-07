// Este programa é um software livre (Licença AGPLv3)
import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import {
  GEMINI_SCREENSHOT_RESPONSE_SCHEMA,
  parseGeminiScreenshotResponse,
  validateScreenshotUploadBatch,
  type ScreenshotDimensionOption,
} from '@/lib/screenshot-task-parser';
import { estimateBase64Bytes } from '@/lib/screenshot-image-client';
import { callGeminiJsonVision } from '@/lib/gemini-server';

export const runtime = 'nodejs';
export const maxDuration = 60;

interface IncomingImageItem {
  mimeType?: unknown;
  base64?: unknown;
}

interface IncomingBody {
  images?: unknown;
  dimensions?: unknown;
}

function sanitizeDimensions(raw: unknown): ScreenshotDimensionOption[] {
  if (!Array.isArray(raw)) return [];
  const list: ScreenshotDimensionOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    if (!id || !label) continue;
    list.push({
      id,
      label,
      organizationId: typeof rec.organizationId === 'string' ? rec.organizationId : null,
      isOrganization: Boolean(rec.isOrganization),
    });
  }
  return list.slice(0, 40);
}

export async function POST(req: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Sessão expirada. Faça login novamente.' }, { status: 401 });
    }

    let body: IncomingBody;
    try {
      body = (await req.json()) as IncomingBody;
    } catch {
      return NextResponse.json({ error: 'Corpo da requisição inválido.' }, { status: 400 });
    }

    const rawImages = Array.isArray(body.images) ? (body.images as IncomingImageItem[]) : [];
    const normalizedImages = rawImages.map((img) => {
      const mimeType = typeof img?.mimeType === 'string' ? img.mimeType.trim() : '';
      const rawB64 = typeof img?.base64 === 'string' ? img.base64.trim() : '';
      const base64 = rawB64.includes(';base64,') ? rawB64.split(';base64,')[1] || '' : rawB64;
      return {
        mimeType,
        base64,
        byteLength: estimateBase64Bytes(base64),
      };
    });

    const batchValidation = validateScreenshotUploadBatch(
      normalizedImages.map((i) => ({ mimeType: i.mimeType, byteLength: i.byteLength }))
    );
    if (!batchValidation.ok) {
      return NextResponse.json({ error: batchValidation.error }, { status: 400 });
    }

    const dimensions = sanitizeDimensions(body.dimensions);
    const dimensionsPromptList =
      dimensions.length > 0
        ? dimensions.map((d) => `- id: "${d.id}" | nome: "${d.label}"`).join('\n')
        : '- id: "" | nome: "Sem dimensão definida"';

    const prompt = [
      'Você é um assistente de produtividade que analisa prints de conversas do WhatsApp para extrair tarefas acionáveis em português brasileiro.',
      'Regras estritas:',
      '1. Extraia apenas compromissos, pedidos, entregas, compras, reuniões ou ações concretas mencionadas nas mensagens.',
      '2. Ignore saudações, risadas, figurinhas ou mensagens sem ação clara.',
      '3. Para cada tarefa, gere:',
      '   - tempId: identificador curto único (ex: "t1", "t2")',
      '   - title: título curto, direto e acionável no infinitivo (máx. 10 palavras)',
      '   - description: contexto útil da mensagem (quem pediu, detalhes, prazos citados)',
      '   - suggestedDimensionId: escolha exatamente um dos IDs da lista abaixo que melhor corresponda ao contexto, ou "" se nenhum se aplicar',
      '   - suggestedPriority: "Alta", "Média" ou "Baixa"',
      '   - sourceQuote: trecho curto literal da mensagem que originou a tarefa',
      '',
      'Dimensões disponíveis do usuário:',
      dimensionsPromptList,
    ].join('\n');

    const geminiResult = await callGeminiJsonVision({
      prompt,
      images: normalizedImages.map((i) => ({ mimeType: i.mimeType, base64: i.base64 })),
      responseSchema: GEMINI_SCREENSHOT_RESPONSE_SCHEMA as unknown as Record<string, unknown>,
      temperature: 0.2,
    });

    if (!geminiResult.ok) {
      return NextResponse.json(
        { error: geminiResult.error, code: geminiResult.code },
        { status: geminiResult.status }
      );
    }

    const tasks = parseGeminiScreenshotResponse(geminiResult.rawText, dimensions);

    return NextResponse.json({
      tasks,
      totalImages: normalizedImages.length,
    });
  } catch (err: unknown) {
    console.error('POST /api/tasks/from-screenshot unexpected error:', err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Erro inesperado ao analisar prints.',
      },
      { status: 500 }
    );
  }
}
