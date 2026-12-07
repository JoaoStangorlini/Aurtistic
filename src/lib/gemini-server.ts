// Este programa é um software livre (Licença AGPLv3)

export interface GeminiInlineImage {
  mimeType: string;
  base64: string;
}

export type GeminiServerCallResult =
  | { ok: true; rawText: string }
  | { ok: false; status: number; code: string; error: string };

/**
 * Executa chamada server-side para `gemini-2.5-flash` com resposta JSON estruturada.
 * Nunca exponha `GEMINI_API_KEY` no client-side.
 */
export async function callGeminiJsonVision(params: {
  prompt: string;
  images: GeminiInlineImage[];
  responseSchema: Record<string, unknown>;
  temperature?: number;
}): Promise<GeminiServerCallResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      code: 'GEMINI_API_KEY_MISSING',
      error:
        'Importação via print indisponível no momento: GEMINI_API_KEY não configurada no servidor.',
    };
  }

  const parts: Array<Record<string, unknown>> = [{ text: params.prompt }];
  for (const img of params.images) {
    parts.push({
      inline_data: {
        mime_type: img.mimeType,
        data: img.base64,
      },
    });
  }

  const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

  const geminiRes = await fetch(geminiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: params.temperature ?? 0.2,
        responseMimeType: 'application/json',
        responseSchema: params.responseSchema,
      },
    }),
  });

  if (!geminiRes.ok) {
    const errBody = await geminiRes.text().catch(() => '');
    console.error('Gemini API error:', geminiRes.status, errBody.slice(0, 400));

    if (geminiRes.status === 402) {
      return {
        ok: false,
        status: 502,
        code: 'GEMINI_BILLING_DEPLETED',
        error:
          'Créditos da API Gemini esgotados no projeto configurado. Recarregue o faturamento no AI Studio.',
      };
    }

    if (
      geminiRes.status === 401 ||
      geminiRes.status === 403 ||
      (geminiRes.status === 400 && /API_KEY|API key/i.test(errBody))
    ) {
      return {
        ok: false,
        status: 502,
        code: 'GEMINI_API_KEY_INVALID',
        error: 'Chave GEMINI_API_KEY inválida ou sem permissão no servidor.',
      };
    }

    if (geminiRes.status === 429) {
      return {
        ok: false,
        status: 502,
        code: 'GEMINI_RATE_LIMIT',
        error: 'Limite de requisições da API Gemini atingido. Tente novamente em instantes.',
      };
    }

    return {
      ok: false,
      status: 502,
      code: 'GEMINI_UPSTREAM_ERROR',
      error: 'Falha ao processar os prints com o Gemini. Tente novamente.',
    };
  }

  const geminiJson = (await geminiRes.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  const rawText =
    geminiJson?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || '')
      .join('')
      .trim() || '';

  return { ok: true, rawText };
}
