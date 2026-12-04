// Este programa é um software livre (Licença AGPLv3)

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import type { FinanceRates, FinanceRatesPayload } from '@/lib/finance/rates-types';

const CACHE_TTL_MS = 3600 * 1000;
const FETCH_TIMEOUT_MS = 4000;

const FALLBACK_RATES: FinanceRates = {
  selicAnnualPct: 14.25,
  cdiAnnualPct: 14.15,
  ipca12mPct: 4.83,
  usdBrl: 5.75,
  eurBrl: 6.2,
};

let memoryCache: {
  payload: FinanceRatesPayload;
  expiresAt: number;
} | null = null;

interface BcbSgsEntry {
  data?: string;
  valor?: string;
}

interface AwesomeApiQuote {
  bid?: string;
}

type AwesomeApiResponse = Record<string, AwesomeApiQuote | undefined>;

async function fetchBcbSeriesLastValue(seriesId: number): Promise<number | null> {
  const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${seriesId}/dados/ultimos/1?formato=json`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: { revalidate: 3600 },
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) return null;
  const data = (await response.json()) as BcbSgsEntry[];
  const raw = data?.[0]?.valor;
  if (!raw) return null;
  const parsed = Number.parseFloat(raw.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

async function fetchAwesomeFx(): Promise<{ usdBrl: number | null; eurBrl: number | null }> {
  const url = 'https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL';
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: { revalidate: 3600 },
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    return { usdBrl: null, eurBrl: null };
  }

  const data = (await response.json()) as AwesomeApiResponse;
  const usdParsed = data.USDBRL?.bid ? Number.parseFloat(data.USDBRL.bid) : Number.NaN;
  const eurParsed = data.EURBRL?.bid ? Number.parseFloat(data.EURBRL.bid) : Number.NaN;

  return {
    usdBrl: Number.isFinite(usdParsed) ? usdParsed : null,
    eurBrl: Number.isFinite(eurParsed) ? eurParsed : null,
  };
}

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Não autorizado' }, { status: 401 });
    }

    const now = Date.now();
    if (memoryCache && memoryCache.expiresAt > now) {
      return NextResponse.json(memoryCache.payload);
    }

    const [selicRes, cdiRes, ipcaRes, fxRes] = await Promise.allSettled([
      fetchBcbSeriesLastValue(432),
      fetchBcbSeriesLastValue(4389),
      fetchBcbSeriesLastValue(13522),
      fetchAwesomeFx(),
    ]);

    const selic = selicRes.status === 'fulfilled' ? selicRes.value : null;
    const cdi = cdiRes.status === 'fulfilled' ? cdiRes.value : null;
    const ipca = ipcaRes.status === 'fulfilled' ? ipcaRes.value : null;
    const fx = fxRes.status === 'fulfilled' ? fxRes.value : { usdBrl: null, eurBrl: null };

    const usedFallback =
      selic === null ||
      cdi === null ||
      ipca === null ||
      fx.usdBrl === null ||
      fx.eurBrl === null;

    const previousRates = memoryCache?.payload.rates ?? FALLBACK_RATES;
    const rates: FinanceRates = {
      selicAnnualPct: selic ?? previousRates.selicAnnualPct,
      cdiAnnualPct: cdi ?? previousRates.cdiAnnualPct,
      ipca12mPct: ipca ?? previousRates.ipca12mPct,
      usdBrl: fx.usdBrl ?? previousRates.usdBrl,
      eurBrl: fx.eurBrl ?? previousRates.eurBrl,
    };

    const payload: FinanceRatesPayload = {
      rates,
      updatedAt: new Date().toISOString(),
      isFallback: usedFallback,
    };

    memoryCache = {
      payload,
      expiresAt: now + CACHE_TTL_MS,
    };

    return NextResponse.json(payload);
  } catch {
    const fallbackPayload: FinanceRatesPayload = {
      rates: memoryCache?.payload.rates ?? FALLBACK_RATES,
      updatedAt: new Date().toISOString(),
      isFallback: true,
    };
    return NextResponse.json(fallbackPayload);
  }
}
