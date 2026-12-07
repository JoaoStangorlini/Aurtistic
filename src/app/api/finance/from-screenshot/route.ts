// Este programa é um software livre (Licença AGPLv3)
import { NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';
import { validateScreenshotUploadBatch } from '@/lib/screenshot-task-parser';
import { estimateBase64Bytes } from '@/lib/screenshot-image-client';
import { callGeminiJsonVision } from '@/lib/gemini-server';
import {
  GEMINI_FINANCE_SCREENSHOT_SCHEMA,
  parseGeminiFinanceResponse,
} from '@/lib/finance/screenshot-finance-parser';
import type { FinanceTransaction } from '@/lib/finance/finance-types';

export const runtime = 'nodejs';
export const maxDuration = 60;

interface IncomingImageItem {
  mimeType?: unknown;
  base64?: unknown;
}

interface IncomingBody {
  images?: unknown;
  defaultAccountId?: unknown;
  defaultDimensao?: unknown;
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

    // Carrega contas, categorias e lançamentos recentes do usuário para cruzamento e detecção de duplicidade
    const [accountsRes, categoriesRes, recentTxRes] = await Promise.all([
      supabase
        .from('finance_accounts')
        .select('id, name, type, dimensao')
        .eq('user_id', user.id)
        .eq('is_archived', false),
      supabase
        .from('finance_categories')
        .select('id, name, kind')
        .eq('user_id', user.id),
      supabase
        .from('finance_transactions')
        .select('id, account_id, amount_cents, due_date, competence_date, title, status')
        .eq('user_id', user.id)
        .order('due_date', { ascending: false })
        .limit(200),
    ]);

    const accounts = (accountsRes.data ?? []) as Array<{
      id: string;
      name: string;
      type: string;
      dimensao: string | null;
    }>;
    const categories = (categoriesRes.data ?? []) as Array<{
      id: string;
      name: string;
      kind: 'income' | 'expense' | 'transfer';
    }>;
    const existingTransactions = (recentTxRes.data ?? []) as Pick<
      FinanceTransaction,
      'id' | 'account_id' | 'amount_cents' | 'due_date' | 'competence_date' | 'title' | 'status'
    >[];

    const currentYear = new Date().getFullYear();
    const accountsList =
      accounts.length > 0
        ? accounts.map((a) => `- "${a.name}" (tipo: ${a.type})`).join('\n')
        : '- "Conta Principal"';
    const categoriesList =
      categories.length > 0
        ? categories.map((c) => `- "${c.name}" (${c.kind})`).join('\n')
        : '- "Outros" (expense)';

    const prompt = [
      'Você é um especialista financeiro que analisa prints de extratos bancários, faturas de cartão e telas de movimentações em português brasileiro.',
      'Regras estritas:',
      '1. Extraia apenas movimentações financeiras reais (compras, Pix, TED, boletos, depósitos, estornos, transferências).',
      '2. IGNORE explicitamente linhas informativas de resumo/cabeçalho/rodapé como: "Saldo do dia", "Saldo anterior", "Saldo atual", "Saldo final", "Limite disponível", "Limite total", "Total da fatura", datas isoladas sem movimentação, menus e rodapés.',
      '3. Para cada movimentação, retorne:',
      '   - tempId: identificador curto único (ex: "ft1", "ft2")',
      '   - description: nome limpo do estabelecimento, pagador ou transferência (sem códigos bancários longos)',
      '   - amount: valor numérico positivo absoluto (ex: 49.90)',
      '   - type: "income" (entrada/receita/estorno/Pix recebido), "expense" (saída/compra/pagamento) ou "transfer" (transferência entre contas próprias)',
      `   - date: formato "YYYY-MM-DD". Se o print mostrar apenas dia/mês (ex: "12/05"), infira o ano ${currentYear}.`,
      '   - suggestedCategoryName: escolha exatamente o nome mais próximo da lista de categorias abaixo (ou "" se nenhuma se aplicar)',
      '   - suggestedAccountName: escolha exatamente o nome mais próximo da lista de contas abaixo se identificável no print (ou "" se não for possível identificar)',
      '',
      'Contas cadastradas pelo usuário:',
      accountsList,
      '',
      'Categorias cadastradas pelo usuário:',
      categoriesList,
    ].join('\n');

    const geminiResult = await callGeminiJsonVision({
      prompt,
      images: normalizedImages.map((i) => ({ mimeType: i.mimeType, base64: i.base64 })),
      responseSchema: GEMINI_FINANCE_SCREENSHOT_SCHEMA as unknown as Record<string, unknown>,
      temperature: 0.1,
    });

    if (!geminiResult.ok) {
      return NextResponse.json(
        { error: geminiResult.error, code: geminiResult.code },
        { status: geminiResult.status }
      );
    }

    const defaultAccountId =
      typeof body.defaultAccountId === 'string' && body.defaultAccountId.trim()
        ? body.defaultAccountId.trim()
        : accounts[0]?.id ?? '';
    const defaultDimensao =
      typeof body.defaultDimensao === 'string' && body.defaultDimensao.trim()
        ? body.defaultDimensao.trim()
        : 'pessoal';

    const transactions = parseGeminiFinanceResponse(geminiResult.rawText, {
      accounts,
      categories,
      existingTransactions,
      referenceYear: currentYear,
      defaultAccountId,
      defaultDimensao,
    });

    return NextResponse.json({
      transactions,
      totalImages: normalizedImages.length,
    });
  } catch (err: unknown) {
    console.error('POST /api/finance/from-screenshot unexpected error:', err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Erro inesperado ao analisar prints financeiros.',
      },
      { status: 500 }
    );
  }
}
