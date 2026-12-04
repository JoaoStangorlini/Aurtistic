// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  FinanceRatesPayload,
  FinancingRateMode,
  InvestmentRateMode,
  TaxBracket,
  TaxPresets,
} from '@/lib/finance/rates-types';
import {
  getDefaultTaxPresets,
  simulateCltVsPj,
  simulateFinancingSacVsPrice,
  simulateInvestments,
  simulateRevolvingVsInstallment,
} from '@/lib/finance/finance-calculators';
import {
  downloadCsvFile,
  downloadSimulationPdf,
  exportSimulationTableToCsv,
} from '@/lib/finance/finance-exporter';

type SimulatorTab = 'investments' | 'financing' | 'revolving' | 'clt_pj';

const DEFAULT_RATES: FinanceRatesPayload = {
  rates: {
    selicAnnualPct: 13.25,
    cdiAnnualPct: 13.15,
    ipca12mPct: 4.5,
    usdBrl: 5.8,
    eurBrl: 6.2,
  },
  updatedAt: '',
  isFallback: true,
};

function formatBrl(value: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(value) ? value : 0);
}

function formatPct(value: number, decimals = 2): string {
  return `${(Number.isFinite(value) ? value : 0).toFixed(decimals).replace('.', ',')}%`;
}

function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

function parseNumericInput(raw: string, fallback = 0): number {
  const normalized = raw.replace(',', '.');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const INPUT_CLASS =
  'w-full rounded-lg border border-border-subtle bg-app px-3 py-2 text-sm text-fg outline-none transition-colors focus:border-[var(--accent-primary)]';
const LABEL_CLASS = 'mb-1 block text-xs font-medium text-fg-secondary';
const CARD_CLASS = 'rounded-xl border border-border-subtle bg-surface p-4';

export default function FinanceSimulatorsPanel() {
  const [activeTab, setActiveTab] = useState<SimulatorTab>('investments');

  // Taxas de mercado (/api/finance/rates)
  const [ratesPayload, setRatesPayload] = useState<FinanceRatesPayload>(DEFAULT_RATES);
  const [ratesLoading, setRatesLoading] = useState<boolean>(true);
  const [ratesError, setRatesError] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);

  const fetchRates = useCallback(async () => {
    setRatesLoading(true);
    setRatesError(null);
    try {
      const res = await fetch('/api/finance/rates', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Erro HTTP ${res.status}`);
      }
      const data = (await res.json()) as FinanceRatesPayload;
      if (data?.rates) {
        setRatesPayload(data);
      } else {
        throw new Error('Resposta inválida da API de taxas.');
      }
    } catch (err) {
      setRatesError(
        err instanceof Error ? err.message : 'Falha ao buscar taxas de mercado.'
      );
    } finally {
      setRatesLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchRates();
  }, [fetchRates]);

  // ============================================================================
  // Estado 1: Investimentos
  // ============================================================================
  const [invInitial, setInvInitial] = useState<number>(5000);
  const [invMonthly, setInvMonthly] = useState<number>(500);
  const [invMonths, setInvMonths] = useState<number>(36);
  const [invRateMode, setInvRateMode] = useState<InvestmentRateMode>('cdi_pct');
  const [invCustomRate, setInvCustomRate] = useState<number>(100);
  const [invApplyIr, setInvApplyIr] = useState<boolean>(true);

  const invResult = useMemo(
    () =>
      simulateInvestments({
        initialAmount: invInitial,
        monthlyContribution: invMonthly,
        months: invMonths,
        rateMode: invRateMode,
        customRatePct: invCustomRate,
        cdiAnnualPct: ratesPayload.rates.cdiAnnualPct,
        ipcaAnnualPct: ratesPayload.rates.ipca12mPct,
        applyIr: invApplyIr,
      }),
    [
      invInitial,
      invMonthly,
      invMonths,
      invRateMode,
      invCustomRate,
      ratesPayload.rates.cdiAnnualPct,
      ratesPayload.rates.ipca12mPct,
      invApplyIr,
    ]
  );

  // ============================================================================
  // Estado 2: Financiamento SAC vs. Price
  // ============================================================================
  const [finAmount, setFinAmount] = useState<number>(250000);
  const [finMonths, setFinMonths] = useState<number>(240);
  const [finRateMode, setFinRateMode] = useState<FinancingRateMode>('annual_pct');
  const [finRatePct, setFinRatePct] = useState<number>(10.5);
  const [finExtraAmort, setFinExtraAmort] = useState<number>(0);
  const [finScheduleSystem, setFinScheduleSystem] = useState<'sac' | 'price'>('sac');

  const finResult = useMemo(
    () =>
      simulateFinancingSacVsPrice({
        financedAmount: finAmount,
        months: finMonths,
        rateMode: finRateMode,
        customRatePct: finRatePct,
        extraMonthlyAmortization: finExtraAmort,
      }),
    [finAmount, finMonths, finRateMode, finRatePct, finExtraAmort]
  );

  // ============================================================================
  // Estado 3: Rotativo vs. Parcelamento
  // ============================================================================
  const [revDebt, setRevDebt] = useState<number>(4000);
  const [revRatePct, setRevRatePct] = useState<number>(14.5);
  const [revPayMode, setRevPayMode] = useState<'pct' | 'fixed'>('pct');
  const [revMinPct, setRevMinPct] = useState<number>(15);
  const [revFixedPay, setRevFixedPay] = useState<number>(450);
  const [instMonths, setInstMonths] = useState<number>(12);
  const [instRatePct, setInstRatePct] = useState<number>(3.9);

  const revResult = useMemo(
    () =>
      simulateRevolvingVsInstallment({
        debtAmount: revDebt,
        revolvingMonthlyRatePct: revRatePct,
        minimumPaymentPct: revMinPct,
        minimumPaymentFloor: 50,
        partialPaymentAmount: revPayMode === 'fixed' ? revFixedPay : 0,
        installmentMonthlyRatePct: instRatePct,
        installmentMonths: instMonths,
        maxSimulationMonths: 60,
      }),
    [revDebt, revRatePct, revPayMode, revMinPct, revFixedPay, instRatePct, instMonths]
  );

  // ============================================================================
  // Estado 4: CLT vs. PJ (Freela / Holerite)
  // ============================================================================
  const [cltGross, setCltGross] = useState<number>(7500);
  const [cltDependents, setCltDependents] = useState<number>(0);
  const [cltOtherDiscounts, setCltOtherDiscounts] = useState<number>(0);
  const [cltBenefits, setCltBenefits] = useState<number>(900);
  const [cltInclude13th, setCltInclude13th] = useState<boolean>(true);
  const [cltIncludeFgts, setCltIncludeFgts] = useState<boolean>(true);

  const [pjRevenue, setPjRevenue] = useState<number>(11000);
  const [pjTaxRate, setPjTaxRate] = useState<number>(6);
  const [pjIsMei, setPjIsMei] = useState<boolean>(false);
  const [pjMeiFixed, setPjMeiFixed] = useState<number>(75.9);
  const [pjProLabore, setPjProLabore] = useState<number>(3080);
  const [pjAccountant, setPjAccountant] = useState<number>(250);
  const [pjOtherExpenses, setPjOtherExpenses] = useState<number>(150);
  const [pjInssRate, setPjInssRate] = useState<number>(11);

  const [presetsOpen, setPresetsOpen] = useState<boolean>(false);
  const [taxPresets, setTaxPresets] = useState<TaxPresets>(() =>
    getDefaultTaxPresets(2026)
  );

  const cltPjResult = useMemo(
    () =>
      simulateCltVsPj({
        cltGrossSalary: cltGross,
        cltDependents,
        cltOtherDiscounts,
        cltMonthlyBenefits: cltBenefits,
        include13thAndVacation: cltInclude13th,
        includeFgts: cltIncludeFgts,
        pjMonthlyRevenue: pjRevenue,
        pjTaxRatePct: pjTaxRate,
        pjIsMeiFixed: pjIsMei,
        pjTaxFixedAmount: pjMeiFixed,
        pjProLabore,
        pjAccountantFee: pjAccountant,
        pjOtherExpenses,
        pjInssRatePct: pjInssRate,
        taxPresets,
      }),
    [
      cltGross,
      cltDependents,
      cltOtherDiscounts,
      cltBenefits,
      cltInclude13th,
      cltIncludeFgts,
      pjRevenue,
      pjTaxRate,
      pjIsMei,
      pjMeiFixed,
      pjProLabore,
      pjAccountant,
      pjOtherExpenses,
      pjInssRate,
      taxPresets,
    ]
  );

  // Helpers para edição de presets de INSS e IRRF
  const updateBracketField = (
    kind: 'inssBrackets' | 'irrfBrackets',
    index: number,
    field: keyof TaxBracket,
    rawValue: string
  ) => {
    setTaxPresets((prev) => {
      const nextBrackets = prev[kind].map((b, idx) => {
        if (idx !== index) return b;
        if (field === 'max') {
          const trimmed = rawValue.trim();
          return {
            ...b,
            max: trimmed === '' ? null : parseNumericInput(trimmed, 0),
          };
        }
        return {
          ...b,
          [field]: parseNumericInput(rawValue, 0),
        };
      });
      return {
        ...prev,
        [kind]: nextBrackets,
      };
    });
  };

  // ============================================================================
  // Exportações CSV & PDF
  // ============================================================================
  const handleExportInvestmentsCsv = () => {
    const headers = [
      'Mês',
      'Total Aportado (R$)',
      'Saldo Bruto (R$)',
      'Juros Brutos (R$)',
      'Saldo Líquido (R$)',
      'Saldo Real IPCA (R$)',
    ];
    const rows = invResult.series.map((p) => [
      p.month,
      p.contributed,
      p.grossBalance,
      p.grossInterest,
      p.netBalance,
      p.realBalance,
    ]);
    downloadCsvFile('simulacao-investimentos.csv', exportSimulationTableToCsv(headers, rows));
  };

  const handleExportInvestmentsPdf = async () => {
    setExportingPdf(true);
    try {
      await downloadSimulationPdf(
        {
          title: 'Simulador de Investimentos',
          subtitle: `Prazo: ${invMonths} meses • Taxa efetiva: ${formatPct(invResult.effectiveAnnualRatePct)} a.a.`,
          parametersSummary: [
            `Aporte inicial: ${formatBrl(invInitial)} | Aporte mensal: ${formatBrl(invMonthly)} | Modo: ${invRateMode} (${formatPct(invCustomRate)})`,
            `Referências: CDI ${formatPct(ratesPayload.rates.cdiAnnualPct)} a.a. | IPCA ${formatPct(ratesPayload.rates.ipca12mPct)} a.a. | IR regressivo: ${invApplyIr ? formatPct(invResult.irRatePct, 1) : 'Isento'}`,
          ],
          kpis: [
            { label: 'Total Aportado', value: formatBrl(invResult.totalContributed) },
            { label: 'Saldo Bruto', value: formatBrl(invResult.grossFinalAmount) },
            {
              label: `Saldo Líquido (IR ${formatPct(invResult.irRatePct, 1)})`,
              value: formatBrl(invResult.netFinalAmount),
              accent: 'positive',
            },
            {
              label: 'Retorno Real (IPCA)',
              value: `${formatBrl(invResult.realFinalAmount)} (${formatPct(invResult.realReturnPct)})`,
            },
          ],
          columns: [
            { header: 'Mês', widthMm: 16, align: 'center' },
            { header: 'Aportado', widthMm: 34, align: 'right' },
            { header: 'Bruto', widthMm: 34, align: 'right' },
            { header: 'Juros Brutos', widthMm: 32, align: 'right' },
            { header: 'Líquido', widthMm: 34, align: 'right' },
            { header: 'Real (IPCA)', widthMm: 32, align: 'right' },
          ],
          rows: invResult.series.map((p) => [
            p.month,
            formatBrl(p.contributed),
            formatBrl(p.grossBalance),
            formatBrl(p.grossInterest),
            formatBrl(p.netBalance),
            formatBrl(p.realBalance),
          ]),
        },
        'simulacao-investimentos.pdf'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportFinancingCsv = () => {
    const activeSchedule =
      finScheduleSystem === 'sac' ? finResult.sac.schedule : finResult.price.schedule;
    const headers = [
      'Mês',
      `Sistema`,
      'Parcela (R$)',
      'Amortização (R$)',
      'Amort. Extra (R$)',
      'Juros (R$)',
      'Saldo Devedor (R$)',
    ];
    const rows = activeSchedule.map((r) => [
      r.month,
      finScheduleSystem.toUpperCase(),
      r.installment,
      r.amortization,
      r.extraAmortization,
      r.interest,
      r.remainingBalance,
    ]);
    downloadCsvFile(
      `simulacao-financiamento-${finScheduleSystem}.csv`,
      exportSimulationTableToCsv(headers, rows)
    );
  };

  const handleExportFinancingPdf = async () => {
    setExportingPdf(true);
    try {
      const activeSchedule =
        finScheduleSystem === 'sac' ? finResult.sac.schedule : finResult.price.schedule;
      await downloadSimulationPdf(
        {
          title: 'Simulador de Financiamento: SAC vs. Price',
          subtitle: `Cronograma exibido: ${finScheduleSystem.toUpperCase()} • Taxa: ${formatPct(finResult.effectiveAnnualRatePct)} a.a. (${formatPct(finResult.effectiveMonthlyRatePct)} a.m.)`,
          parametersSummary: [
            `Valor financiado: ${formatBrl(finAmount)} | Prazo contratado: ${finMonths} meses | Amortização extra: ${formatBrl(finExtraAmort)}/mês`,
          ],
          kpis: [
            {
              label: 'SAC Total Juros',
              value: formatBrl(finResult.sac.totalInterest),
            },
            {
              label: 'Price Total Juros',
              value: formatBrl(finResult.price.totalInterest),
            },
            {
              label: 'Economia Juros (SAC)',
              value: formatBrl(finResult.interestSavingsSacOverPrice),
              accent: finResult.interestSavingsSacOverPrice >= 0 ? 'positive' : 'negative',
            },
            {
              label: 'Prazo Efetivo (SAC / Price)',
              value: `${finResult.sac.effectiveMonths}m / ${finResult.price.effectiveMonths}m`,
            },
          ],
          columns: [
            { header: 'Mês', widthMm: 16, align: 'center' },
            { header: 'Parcela', widthMm: 34, align: 'right' },
            { header: 'Amortização', widthMm: 34, align: 'right' },
            { header: 'Extra', widthMm: 28, align: 'right' },
            { header: 'Juros', widthMm: 32, align: 'right' },
            { header: 'Saldo Devedor', widthMm: 38, align: 'right' },
          ],
          rows: activeSchedule.map((r) => [
            r.month,
            formatBrl(r.installment),
            formatBrl(r.amortization),
            formatBrl(r.extraAmortization),
            formatBrl(r.interest),
            formatBrl(r.remainingBalance),
          ]),
        },
        `simulacao-financiamento-${finScheduleSystem}.pdf`
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportRevolvingCsv = () => {
    const maxLen = Math.max(
      revResult.revolving.series.length,
      revResult.installment.series.length
    );
    const headers = [
      'Mês',
      'Rotativo Pagamento (R$)',
      'Rotativo Juros (R$)',
      'Rotativo Saldo (R$)',
      'Parcelamento Parcela (R$)',
      'Parcelamento Juros (R$)',
      'Parcelamento Saldo (R$)',
    ];
    const rows: Array<Array<string | number>> = [];
    for (let i = 0; i < maxLen; i++) {
      const r = revResult.revolving.series[i];
      const p = revResult.installment.series[i];
      rows.push([
        i + 1,
        r ? r.payment : 0,
        r ? r.interest : 0,
        r ? r.remainingBalance : 0,
        p ? p.payment : 0,
        p ? p.interest : 0,
        p ? p.remainingBalance : 0,
      ]);
    }
    downloadCsvFile(
      'simulacao-rotativo-vs-parcelamento.csv',
      exportSimulationTableToCsv(headers, rows)
    );
  };

  const handleExportRevolvingPdf = async () => {
    setExportingPdf(true);
    try {
      const maxLen = Math.max(
        revResult.revolving.series.length,
        revResult.installment.series.length
      );
      const rows: Array<Array<string | number>> = [];
      for (let i = 0; i < maxLen; i++) {
        const r = revResult.revolving.series[i];
        const p = revResult.installment.series[i];
        rows.push([
          i + 1,
          r ? formatBrl(r.payment) : '—',
          r ? formatBrl(r.remainingBalance) : '—',
          p ? formatBrl(p.payment) : '—',
          p ? formatBrl(p.remainingBalance) : '—',
        ]);
      }
      await downloadSimulationPdf(
        {
          title: 'Rotativo vs. Parcelamento de Fatura',
          subtitle: `Fatura: ${formatBrl(revDebt)} • Rotativo ${formatPct(revRatePct)} a.m. vs. Parcelamento ${instMonths}x (${formatPct(instRatePct)} a.m.)`,
          kpis: [
            {
              label: 'Total Juros Rotativo',
              value: formatBrl(revResult.revolving.totalInterest),
              accent: 'negative',
            },
            {
              label: 'Total Juros Parcelado',
              value: formatBrl(revResult.installment.totalInterest),
            },
            {
              label: 'Economia de Juros',
              value: formatBrl(revResult.interestSavingsWithInstallment),
              accent:
                revResult.interestSavingsWithInstallment >= 0 ? 'positive' : 'negative',
            },
            {
              label: 'Quitação Rotativo',
              value: revResult.revolving.paidOff
                ? `${revResult.revolving.monthsToPayoff} meses`
                : 'Não quitado em 60m',
            },
          ],
          columns: [
            { header: 'Mês', widthMm: 18, align: 'center' },
            { header: 'Pgto Rotativo', widthMm: 40, align: 'right' },
            { header: 'Saldo Rotativo', widthMm: 42, align: 'right' },
            { header: 'Parcela Fixa', widthMm: 40, align: 'right' },
            { header: 'Saldo Parcelado', widthMm: 42, align: 'right' },
          ],
          rows,
        },
        'simulacao-rotativo-vs-parcelamento.pdf'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportCltPjCsv = () => {
    const headers = ['Indicador', 'CLT (R$)', 'PJ (R$)'];
    const rows = [
      ['Bruto / Faturamento', cltPjResult.clt.grossSalary, cltPjResult.pj.grossRevenue],
      ['INSS', cltPjResult.clt.inssDiscount, cltPjResult.pj.inssOnProLabore],
      ['IRRF', cltPjResult.clt.irrfDiscount, cltPjResult.pj.irrfOnProLabore],
      ['Imposto Empresa (PJ)', 0, cltPjResult.pj.companyTax],
      ['Benefícios / Contador+Desp.', cltPjResult.clt.monthlyBenefits, -(cltPjResult.pj.accountantFee + cltPjResult.pj.otherExpenses)],
      ['FGTS Mensal', cltPjResult.clt.fgtsMonthly, 0],
      ['13º + Férias (mensal)', cltPjResult.clt.thirteenthAndVacationMonthly, 0],
      ['Total Líquido Efetivo', cltPjResult.clt.totalEffectiveMonthly, cltPjResult.pj.netMonthly],
    ];
    downloadCsvFile('simulacao-clt-vs-pj.csv', exportSimulationTableToCsv(headers, rows));
  };

  const handleExportCltPjPdf = async () => {
    setExportingPdf(true);
    try {
      await downloadSimulationPdf(
        {
          title: `Comparativo CLT vs. PJ (Ano-base ${cltPjResult.referenceYear})`,
          subtitle: `Vencedor: ${cltPjResult.winner.toUpperCase()} • Faturamento PJ equivalente: ${formatBrl(cltPjResult.equivalentPjRevenueForClt)}`,
          parametersSummary: [
            `CLT Bruto: ${formatBrl(cltGross)} | Benefícios: ${formatBrl(cltBenefits)} | Dependentes: ${cltDependents}`,
            `PJ Faturamento: ${formatBrl(pjRevenue)} | Pró-labore: ${formatBrl(pjProLabore)} | Alíquota: ${pjIsMei ? `MEI Fixo (${formatBrl(pjMeiFixed)})` : formatPct(pjTaxRate)}`,
          ],
          kpis: [
            {
              label: 'Total Efetivo CLT/mês',
              value: formatBrl(cltPjResult.clt.totalEffectiveMonthly),
            },
            {
              label: 'Líquido PJ/mês',
              value: formatBrl(cltPjResult.pj.netMonthly),
            },
            {
              label: 'Diferença (PJ - CLT)/mês',
              value: formatBrl(cltPjResult.monthlyDifferencePjMinusClt),
              accent:
                cltPjResult.monthlyDifferencePjMinusClt >= 0 ? 'positive' : 'negative',
            },
            {
              label: 'PJ Equivalente ao CLT',
              value: formatBrl(cltPjResult.equivalentPjRevenueForClt),
            },
          ],
          columns: [
            { header: 'Indicador', widthMm: 82, align: 'left' },
            { header: 'CLT', widthMm: 50, align: 'right' },
            { header: 'PJ', widthMm: 50, align: 'right' },
          ],
          rows: [
            ['Bruto / Faturamento', formatBrl(cltPjResult.clt.grossSalary), formatBrl(cltPjResult.pj.grossRevenue)],
            ['INSS', formatBrl(cltPjResult.clt.inssDiscount), formatBrl(cltPjResult.pj.inssOnProLabore)],
            ['IRRF', formatBrl(cltPjResult.clt.irrfDiscount), formatBrl(cltPjResult.pj.irrfOnProLabore)],
            ['Imposto Empresa (Simples/MEI)', '—', formatBrl(cltPjResult.pj.companyTax)],
            ['Benefícios CLT', formatBrl(cltPjResult.clt.monthlyBenefits), '—'],
            ['FGTS + 13º/Férias (mensal)', formatBrl(cltPjResult.clt.fgtsMonthly + cltPjResult.clt.thirteenthAndVacationMonthly), '—'],
            ['Contador + Outras Despesas', '—', formatBrl(cltPjResult.pj.accountantFee + cltPjResult.pj.otherExpenses)],
            ['Total Líquido Efetivo', formatBrl(cltPjResult.clt.totalEffectiveMonthly), formatBrl(cltPjResult.pj.netMonthly)],
          ],
        },
        'simulacao-clt-vs-pj.pdf'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  // ============================================================================
  // Render
  // ============================================================================
  const tabs: Array<{ id: SimulatorTab; label: string; icon: string }> = [
    { id: 'investments', label: 'Investimentos', icon: 'trending_up' },
    { id: 'financing', label: 'SAC vs. Price', icon: 'account_balance' },
    { id: 'revolving', label: 'Rotativo vs. Parcelado', icon: 'credit_card' },
    { id: 'clt_pj', label: 'CLT vs. PJ', icon: 'work' },
  ];

  return (
    <div className="space-y-4 text-fg">
      {/* Barra de Taxas em Tempo Real */}
      <div className={CARD_CLASS}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="material-symbols-outlined text-lg text-[var(--accent-primary)]">
              monitoring
            </span>
            <h2 className="text-sm font-semibold">Indicadores de Mercado</h2>
            {ratesPayload.isFallback && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-500">
                <span className="material-symbols-outlined text-xs">warning</span>
                Taxas de referência (fallback)
              </span>
            )}
            {ratesError && (
              <span className="text-xs text-red-500">{ratesError}</span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-fg-secondary">
              Atualizado: {formatDateTime(ratesPayload.updatedAt)}
            </span>
            <button
              type="button"
              onClick={() => void fetchRates()}
              disabled={ratesLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:border-[var(--accent-primary)] disabled:opacity-60"
            >
              <span
                className={`material-symbols-outlined text-sm ${
                  ratesLoading ? 'animate-spin' : ''
                }`}
              >
                refresh
              </span>
              {ratesLoading ? 'Atualizando...' : 'Atualizar'}
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
          <div className="rounded-lg border border-border-subtle bg-app p-2.5">
            <div className="text-[11px] text-fg-secondary">Selic a.a.</div>
            <div className="text-sm font-semibold">{formatPct(ratesPayload.rates.selicAnnualPct)}</div>
          </div>
          <div className="rounded-lg border border-border-subtle bg-app p-2.5">
            <div className="text-[11px] text-fg-secondary">CDI a.a.</div>
            <div className="text-sm font-semibold">{formatPct(ratesPayload.rates.cdiAnnualPct)}</div>
          </div>
          <div className="rounded-lg border border-border-subtle bg-app p-2.5">
            <div className="text-[11px] text-fg-secondary">IPCA 12m</div>
            <div className="text-sm font-semibold">{formatPct(ratesPayload.rates.ipca12mPct)}</div>
          </div>
          <div className="rounded-lg border border-border-subtle bg-app p-2.5">
            <div className="text-[11px] text-fg-secondary">Dólar (USD)</div>
            <div className="text-sm font-semibold">{formatBrl(ratesPayload.rates.usdBrl)}</div>
          </div>
          <div className="rounded-lg border border-border-subtle bg-app p-2.5">
            <div className="text-[11px] text-fg-secondary">Euro (EUR)</div>
            <div className="text-sm font-semibold">{formatBrl(ratesPayload.rates.eurBrl)}</div>
          </div>
        </div>
      </div>

      {/* Abas dos Simuladores */}
      <div className="flex flex-wrap gap-2">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                isActive
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-[var(--on-accent-primary)]'
                  : 'border-border-subtle bg-surface text-fg-secondary hover:text-fg'
              }`}
            >
              <span className="material-symbols-outlined text-base">{tab.icon}</span>
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ==================================================================== */}
      {/* 1. Simulador de Investimentos                                        */}
      {/* ==================================================================== */}
      {activeTab === 'investments' && (
        <div className="space-y-4">
          <div className={CARD_CLASS}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold">Simulador de Investimentos</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportInvestmentsCsv}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg hover:border-[var(--accent-primary)]"
                >
                  <span className="material-symbols-outlined text-sm">table_view</span>
                  Exportar CSV
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleExportInvestmentsPdf()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-[var(--on-accent-primary)] disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-sm">picture_as_pdf</span>
                  Exportar PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className={LABEL_CLASS}>Aporte inicial (R$)</label>
                <input
                  type="number"
                  min={0}
                  step="100"
                  value={invInitial}
                  onChange={(e) => setInvInitial(parseNumericInput(e.target.value))}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Aporte mensal (R$)</label>
                <input
                  type="number"
                  min={0}
                  step="50"
                  value={invMonthly}
                  onChange={(e) => setInvMonthly(parseNumericInput(e.target.value))}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Prazo (meses)</label>
                <input
                  type="number"
                  min={1}
                  max={600}
                  value={invMonths}
                  onChange={(e) =>
                    setInvMonths(Math.max(1, Math.round(parseNumericInput(e.target.value, 1))))
                  }
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Modo de taxa</label>
                <select
                  value={invRateMode}
                  onChange={(e) => setInvRateMode(e.target.value as InvestmentRateMode)}
                  className={INPUT_CLASS}
                >
                  <option value="cdi_pct">% do CDI</option>
                  <option value="annual_pct">% a.a. personalizada</option>
                  <option value="monthly_pct">% a.m. personalizada</option>
                  <option value="ipca_plus_annual">IPCA + % a.a.</option>
                </select>
              </div>
              <div>
                <label className={LABEL_CLASS}>
                  {invRateMode === 'cdi_pct'
                    ? 'Percentual do CDI (%)'
                    : invRateMode === 'ipca_plus_annual'
                      ? 'Taxa real acima do IPCA (% a.a.)'
                      : invRateMode === 'monthly_pct'
                        ? 'Taxa (% a.m.)'
                        : 'Taxa (% a.a.)'}
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={invCustomRate}
                  onChange={(e) => setInvCustomRate(parseNumericInput(e.target.value))}
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-xs text-fg-secondary">
              <input
                type="checkbox"
                checked={invApplyIr}
                onChange={(e) => setInvApplyIr(e.target.checked)}
                className="rounded border-border-subtle"
              />
              Aplicar IR regressivo sobre rendimentos ({formatPct(invResult.irRatePct, 1)})
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className={CARD_CLASS}>
              <div className="text-xs text-fg-secondary">Valor Bruto Final</div>
              <div className="mt-1 text-lg font-bold">{formatBrl(invResult.grossFinalAmount)}</div>
              <div className="mt-1 text-xs text-fg-secondary">
                Aportado: {formatBrl(invResult.totalContributed)}
              </div>
            </div>
            <div className={CARD_CLASS}>
              <div className="text-xs text-fg-secondary">IR Regressivo</div>
              <div className="mt-1 text-lg font-bold text-amber-500">
                - {formatBrl(invResult.irTaxAmount)}
              </div>
              <div className="mt-1 text-xs text-fg-secondary">
                Alíquota: {formatPct(invResult.irRatePct, 1)} sobre juros
              </div>
            </div>
            <div className={CARD_CLASS}>
              <div className="text-xs text-fg-secondary">Valor Líquido Final</div>
              <div className="mt-1 text-lg font-bold text-emerald-500">
                {formatBrl(invResult.netFinalAmount)}
              </div>
              <div className="mt-1 text-xs text-fg-secondary">
                Juros líquidos: {formatBrl(invResult.netInterest)}
              </div>
            </div>
            <div className={CARD_CLASS}>
              <div className="text-xs text-fg-secondary">Retorno Real (descontando IPCA)</div>
              <div className="mt-1 text-lg font-bold">{formatBrl(invResult.realFinalAmount)}</div>
              <div className="mt-1 text-xs text-fg-secondary">
                Ganho real: {formatPct(invResult.realReturnPct)} ({formatPct(invResult.effectiveAnnualRatePct)} a.a. nom.)
              </div>
            </div>
          </div>

          <div className={CARD_CLASS}>
            <div className="mb-2 flex items-center justify-between">
              <h4 className="text-sm font-semibold">Evolução Mensal (prévia)</h4>
              <span className="text-xs text-fg-secondary">
                {invResult.series.length - 1} meses simulados
              </span>
            </div>
            <div className="max-h-72 overflow-auto rounded-lg border border-border-subtle">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-app text-fg-secondary">
                  <tr>
                    <th className="px-3 py-2">Mês</th>
                    <th className="px-3 py-2 text-right">Aportado</th>
                    <th className="px-3 py-2 text-right">Bruto</th>
                    <th className="px-3 py-2 text-right">Juros</th>
                    <th className="px-3 py-2 text-right">Líquido</th>
                    <th className="px-3 py-2 text-right">Real (IPCA)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {invResult.series.slice(0, 61).map((row) => (
                    <tr key={row.month} className="hover:bg-app/60">
                      <td className="px-3 py-1.5 font-medium">{row.month}</td>
                      <td className="px-3 py-1.5 text-right">{formatBrl(row.contributed)}</td>
                      <td className="px-3 py-1.5 text-right">{formatBrl(row.grossBalance)}</td>
                      <td className="px-3 py-1.5 text-right">{formatBrl(row.grossInterest)}</td>
                      <td className="px-3 py-1.5 text-right font-medium text-emerald-500">
                        {formatBrl(row.netBalance)}
                      </td>
                      <td className="px-3 py-1.5 text-right">{formatBrl(row.realBalance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 2. Simulador de Financiamento SAC vs. Price                          */}
      {/* ==================================================================== */}
      {activeTab === 'financing' && (
        <div className="space-y-4">
          <div className={CARD_CLASS}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold">Financiamento: SAC vs. Price</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportFinancingCsv}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg hover:border-[var(--accent-primary)]"
                >
                  <span className="material-symbols-outlined text-sm">table_view</span>
                  Exportar CSV
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleExportFinancingPdf()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-[var(--on-accent-primary)] disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-sm">picture_as_pdf</span>
                  Exportar PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className={LABEL_CLASS}>Valor financiado (R$)</label>
                <input
                  type="number"
                  min={0}
                  step="1000"
                  value={finAmount}
                  onChange={(e) => setFinAmount(parseNumericInput(e.target.value))}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Prazo (meses)</label>
                <input
                  type="number"
                  min={1}
                  max={600}
                  value={finMonths}
                  onChange={(e) =>
                    setFinMonths(Math.max(1, Math.round(parseNumericInput(e.target.value, 1))))
                  }
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Base da taxa personalizada</label>
                <select
                  value={finRateMode}
                  onChange={(e) => setFinRateMode(e.target.value as FinancingRateMode)}
                  className={INPUT_CLASS}
                >
                  <option value="annual_pct">% ao ano (a.a.)</option>
                  <option value="monthly_pct">% ao mês (a.m.)</option>
                </select>
              </div>
              <div>
                <label className={LABEL_CLASS}>
                  Taxa personalizada ({finRateMode === 'annual_pct' ? '% a.a.' : '% a.m.'})
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.05"
                  value={finRatePct}
                  onChange={(e) => setFinRatePct(parseNumericInput(e.target.value))}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Amortização extra mensal (R$)</label>
                <input
                  type="number"
                  min={0}
                  step="100"
                  value={finExtraAmort}
                  onChange={(e) => setFinExtraAmort(parseNumericInput(e.target.value))}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
          </div>

          {/* Comparativo lado a lado */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className={CARD_CLASS}>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold">Sistema SAC</span>
                <span className="text-xs text-fg-secondary">
                  {finResult.sac.effectiveMonths} meses
                </span>
              </div>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">1ª parcela</dt>
                  <dd className="font-semibold">{formatBrl(finResult.sac.firstInstallment)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Última parcela</dt>
                  <dd className="font-semibold">{formatBrl(finResult.sac.lastInstallment)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Total de juros</dt>
                  <dd className="font-semibold">{formatBrl(finResult.sac.totalInterest)}</dd>
                </div>
                <div className="flex justify-between border-t border-border-subtle pt-1.5">
                  <dt className="text-fg-secondary">Total pago</dt>
                  <dd className="font-bold">{formatBrl(finResult.sac.totalPaid)}</dd>
                </div>
              </dl>
            </div>

            <div className={CARD_CLASS}>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold">Tabela Price</span>
                <span className="text-xs text-fg-secondary">
                  {finResult.price.effectiveMonths} meses
                </span>
              </div>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">1ª parcela</dt>
                  <dd className="font-semibold">{formatBrl(finResult.price.firstInstallment)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Última parcela</dt>
                  <dd className="font-semibold">{formatBrl(finResult.price.lastInstallment)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Total de juros</dt>
                  <dd className="font-semibold">{formatBrl(finResult.price.totalInterest)}</dd>
                </div>
                <div className="flex justify-between border-t border-border-subtle pt-1.5">
                  <dt className="text-fg-secondary">Total pago</dt>
                  <dd className="font-bold">{formatBrl(finResult.price.totalPaid)}</dd>
                </div>
              </dl>
            </div>

            <div className={CARD_CLASS}>
              <div className="mb-2 text-sm font-semibold">Economia SAC vs. Price</div>
              <div className="text-lg font-bold text-emerald-500">
                {formatBrl(finResult.interestSavingsSacOverPrice)}
              </div>
              <p className="mt-1 text-xs text-fg-secondary">
                Economia total em juros optando pelo SAC.
              </p>
              <div className="mt-2 space-y-1 text-xs text-fg-secondary">
                <div>
                  Taxa efetiva: {formatPct(finResult.effectiveMonthlyRatePct)} a.m. (
                  {formatPct(finResult.effectiveAnnualRatePct)} a.a.)
                </div>
                {finExtraAmort > 0 && (
                  <div>
                    Meses reduzidos: SAC -{finResult.monthsSavedWithExtraSac}m | Price -
                    {finResult.monthsSavedWithExtraPrice}m
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className={CARD_CLASS}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold">Prévia do Cronograma</h4>
              <div className="flex rounded-lg border border-border-subtle bg-app p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setFinScheduleSystem('sac')}
                  className={`rounded-md px-3 py-1 font-medium ${
                    finScheduleSystem === 'sac'
                      ? 'bg-[var(--accent-primary)] text-[var(--on-accent-primary)]'
                      : 'text-fg-secondary'
                  }`}
                >
                  SAC
                </button>
                <button
                  type="button"
                  onClick={() => setFinScheduleSystem('price')}
                  className={`rounded-md px-3 py-1 font-medium ${
                    finScheduleSystem === 'price'
                      ? 'bg-[var(--accent-primary)] text-[var(--on-accent-primary)]'
                      : 'text-fg-secondary'
                  }`}
                >
                  Price
                </button>
              </div>
            </div>
            <div className="max-h-72 overflow-auto rounded-lg border border-border-subtle">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-app text-fg-secondary">
                  <tr>
                    <th className="px-3 py-2">Mês</th>
                    <th className="px-3 py-2 text-right">Parcela</th>
                    <th className="px-3 py-2 text-right">Amortização</th>
                    <th className="px-3 py-2 text-right">Extra</th>
                    <th className="px-3 py-2 text-right">Juros</th>
                    <th className="px-3 py-2 text-right">Saldo Devedor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {(finScheduleSystem === 'sac'
                    ? finResult.sac.schedule
                    : finResult.price.schedule
                  )
                    .slice(0, 60)
                    .map((row) => (
                      <tr key={row.month} className="hover:bg-app/60">
                        <td className="px-3 py-1.5 font-medium">{row.month}</td>
                        <td className="px-3 py-1.5 text-right">{formatBrl(row.installment)}</td>
                        <td className="px-3 py-1.5 text-right">{formatBrl(row.amortization)}</td>
                        <td className="px-3 py-1.5 text-right">
                          {formatBrl(row.extraAmortization)}
                        </td>
                        <td className="px-3 py-1.5 text-right">{formatBrl(row.interest)}</td>
                        <td className="px-3 py-1.5 text-right font-medium">
                          {formatBrl(row.remainingBalance)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 3. Simulador Rotativo vs. Parcelamento                               */}
      {/* ==================================================================== */}
      {activeTab === 'revolving' && (
        <div className="space-y-4">
          <div className={CARD_CLASS}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold">Rotativo / Fatura vs. Parcelamento</h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportRevolvingCsv}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg hover:border-[var(--accent-primary)]"
                >
                  <span className="material-symbols-outlined text-sm">table_view</span>
                  Exportar CSV
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleExportRevolvingPdf()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-[var(--on-accent-primary)] disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-sm">picture_as_pdf</span>
                  Exportar PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className={LABEL_CLASS}>Valor da fatura (R$)</label>
                <input
                  type="number"
                  min={0}
                  step="100"
                  value={revDebt}
                  onChange={(e) => setRevDebt(parseNumericInput(e.target.value))}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Juros do rotativo (% a.m.)</label>
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={revRatePct}
                  onChange={(e) => setRevRatePct(parseNumericInput(e.target.value))}
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Pagamento mensal no rotativo</label>
                <div className="flex gap-2">
                  <select
                    value={revPayMode}
                    onChange={(e) => setRevPayMode(e.target.value as 'pct' | 'fixed')}
                    className={INPUT_CLASS}
                  >
                    <option value="pct">% mínimo/mês</option>
                    <option value="fixed">Valor fixo (R$)</option>
                  </select>
                  {revPayMode === 'pct' ? (
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={revMinPct}
                      onChange={(e) => setRevMinPct(parseNumericInput(e.target.value, 15))}
                      className={INPUT_CLASS}
                    />
                  ) : (
                    <input
                      type="number"
                      min={1}
                      step="50"
                      value={revFixedPay}
                      onChange={(e) => setRevFixedPay(parseNumericInput(e.target.value, 100))}
                      className={INPUT_CLASS}
                    />
                  )}
                </div>
              </div>
              <div>
                <label className={LABEL_CLASS}>Parcelamento: quantidade de parcelas</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={instMonths}
                  onChange={(e) =>
                    setInstMonths(Math.max(1, Math.round(parseNumericInput(e.target.value, 1))))
                  }
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Taxa do parcelamento (% a.m.)</label>
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={instRatePct}
                  onChange={(e) => setInstRatePct(parseNumericInput(e.target.value))}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className={CARD_CLASS}>
              <div className="mb-2 text-sm font-semibold text-red-500">Cenário Rotativo</div>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Meses até quitar</dt>
                  <dd className="font-semibold">
                    {revResult.revolving.paidOff
                      ? `${revResult.revolving.monthsToPayoff} meses`
                      : 'Não quitado em 60m'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Total de juros</dt>
                  <dd className="font-semibold text-red-500">
                    {formatBrl(revResult.revolving.totalInterest)}
                  </dd>
                </div>
                <div className="flex justify-between border-t border-border-subtle pt-1.5">
                  <dt className="text-fg-secondary">Total pago</dt>
                  <dd className="font-bold">{formatBrl(revResult.revolving.totalPaid)}</dd>
                </div>
              </dl>
            </div>

            <div className={CARD_CLASS}>
              <div className="mb-2 text-sm font-semibold">Cenário Parcelado ({instMonths}x)</div>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Parcela mensal fixa</dt>
                  <dd className="font-semibold">
                    {formatBrl(revResult.installment.monthlyInstallment)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Total de juros</dt>
                  <dd className="font-semibold">
                    {formatBrl(revResult.installment.totalInterest)}
                  </dd>
                </div>
                <div className="flex justify-between border-t border-border-subtle pt-1.5">
                  <dt className="text-fg-secondary">Total pago</dt>
                  <dd className="font-bold">{formatBrl(revResult.installment.totalPaid)}</dd>
                </div>
              </dl>
            </div>

            <div className={CARD_CLASS}>
              <div className="mb-2 text-sm font-semibold">Economia com Parcelamento</div>
              <div
                className={`text-lg font-bold ${
                  revResult.interestSavingsWithInstallment >= 0
                    ? 'text-emerald-500'
                    : 'text-red-500'
                }`}
              >
                {formatBrl(revResult.interestSavingsWithInstallment)}
              </div>
              <p className="mt-1 text-xs text-fg-secondary">
                Diferença de juros entre rotativo e parcelamento fixo.
              </p>
              <div className="mt-2 text-xs text-fg-secondary">
                Economia total: {formatBrl(revResult.totalSavingsWithInstallment)}
              </div>
            </div>
          </div>

          <div className={CARD_CLASS}>
            <h4 className="mb-2 text-sm font-semibold">Evolução Mês a Mês (Rotativo)</h4>
            <div className="max-h-64 overflow-auto rounded-lg border border-border-subtle">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-app text-fg-secondary">
                  <tr>
                    <th className="px-3 py-2">Mês</th>
                    <th className="px-3 py-2 text-right">Pagamento</th>
                    <th className="px-3 py-2 text-right">Juros</th>
                    <th className="px-3 py-2 text-right">Amortização</th>
                    <th className="px-3 py-2 text-right">Saldo Restante</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {revResult.revolving.series.map((row) => (
                    <tr key={row.month} className="hover:bg-app/60">
                      <td className="px-3 py-1.5 font-medium">{row.month}</td>
                      <td className="px-3 py-1.5 text-right">{formatBrl(row.payment)}</td>
                      <td className="px-3 py-1.5 text-right text-red-500">
                        {formatBrl(row.interest)}
                      </td>
                      <td className="px-3 py-1.5 text-right">{formatBrl(row.principalPaid)}</td>
                      <td className="px-3 py-1.5 text-right font-medium">
                        {formatBrl(row.remainingBalance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 4. Freela / Holerite (CLT vs. PJ)                                    */}
      {/* ==================================================================== */}
      {activeTab === 'clt_pj' && (
        <div className="space-y-4">
          <div className={CARD_CLASS}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold">Freela / Holerite: CLT vs. PJ</h3>
                <p className="text-xs text-fg-secondary">
                  Tabela vigente configurada: Ano de referência {taxPresets.referenceYear}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCltPjCsv}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-app px-3 py-1.5 text-xs font-medium text-fg hover:border-[var(--accent-primary)]"
                >
                  <span className="material-symbols-outlined text-sm">table_view</span>
                  Exportar CSV
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleExportCltPjPdf()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-1.5 text-xs font-medium text-[var(--on-accent-primary)] disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-sm">picture_as_pdf</span>
                  Exportar PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {/* Coluna CLT */}
              <div className="space-y-3 rounded-lg border border-border-subtle bg-app p-3.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-fg-secondary">
                  Parâmetros CLT
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className={LABEL_CLASS}>Salário bruto CLT (R$)</label>
                    <input
                      type="number"
                      min={0}
                      step="100"
                      value={cltGross}
                      onChange={(e) => setCltGross(parseNumericInput(e.target.value))}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Dependentes</label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={cltDependents}
                      onChange={(e) =>
                        setCltDependents(
                          Math.max(0, Math.round(parseNumericInput(e.target.value)))
                        )
                      }
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Benefícios mensais (VR/VA/Plano) (R$)</label>
                    <input
                      type="number"
                      min={0}
                      step="50"
                      value={cltBenefits}
                      onChange={(e) => setCltBenefits(parseNumericInput(e.target.value))}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Outros descontos (R$)</label>
                    <input
                      type="number"
                      min={0}
                      step="50"
                      value={cltOtherDiscounts}
                      onChange={(e) => setCltOtherDiscounts(parseNumericInput(e.target.value))}
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-4 pt-1 text-xs text-fg-secondary">
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={cltInclude13th}
                      onChange={(e) => setCltInclude13th(e.target.checked)}
                    />
                    Incluir 13º + 1/3 férias proporcionais
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={cltIncludeFgts}
                      onChange={(e) => setCltIncludeFgts(e.target.checked)}
                    />
                    Incluir FGTS (8%)
                  </label>
                </div>
              </div>

              {/* Coluna PJ */}
              <div className="space-y-3 rounded-lg border border-border-subtle bg-app p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wide text-fg-secondary">
                    Parâmetros PJ
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-fg-secondary">
                    <input
                      type="checkbox"
                      checked={pjIsMei}
                      onChange={(e) => setPjIsMei(e.target.checked)}
                    />
                    MEI (DAS fixo)
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className={LABEL_CLASS}>Faturamento mensal PJ (R$)</label>
                    <input
                      type="number"
                      min={0}
                      step="100"
                      value={pjRevenue}
                      onChange={(e) => setPjRevenue(parseNumericInput(e.target.value))}
                      className={INPUT_CLASS}
                    />
                  </div>
                  {pjIsMei ? (
                    <div>
                      <label className={LABEL_CLASS}>DAS MEI fixo (R$)</label>
                      <input
                        type="number"
                        min={0}
                        step="1"
                        value={pjMeiFixed}
                        onChange={(e) => setPjMeiFixed(parseNumericInput(e.target.value))}
                        className={INPUT_CLASS}
                      />
                    </div>
                  ) : (
                    <div>
                      <label className={LABEL_CLASS}>Alíquota Simples Nacional (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.5"
                        value={pjTaxRate}
                        onChange={(e) => setPjTaxRate(parseNumericInput(e.target.value))}
                        className={INPUT_CLASS}
                      />
                    </div>
                  )}
                  <div>
                    <label className={LABEL_CLASS}>Pró-labore (R$)</label>
                    <input
                      type="number"
                      min={0}
                      step="100"
                      value={pjProLabore}
                      onChange={(e) => setPjProLabore(parseNumericInput(e.target.value))}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>INSS s/ Pró-labore (%)</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={pjInssRate}
                      onChange={(e) => setPjInssRate(parseNumericInput(e.target.value))}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Contador mensal (R$)</label>
                    <input
                      type="number"
                      min={0}
                      step="10"
                      value={pjAccountant}
                      onChange={(e) => setPjAccountant(parseNumericInput(e.target.value))}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Outras despesas PJ (R$)</label>
                    <input
                      type="number"
                      min={0}
                      step="10"
                      value={pjOtherExpenses}
                      onChange={(e) => setPjOtherExpenses(parseNumericInput(e.target.value))}
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Painel Expansível de Presets Editáveis (INSS e IRRF) */}
            <div className="mt-4 rounded-lg border border-border-subtle bg-app">
              <button
                type="button"
                onClick={() => setPresetsOpen((prev) => !prev)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold"
              >
                <span className="inline-flex items-center gap-2">
                  <span className="material-symbols-outlined text-base text-[var(--accent-primary)]">
                    tune
                  </span>
                  Presets Editáveis de INSS e IRRF — Ano de referência: {taxPresets.referenceYear}
                </span>
                <span className="material-symbols-outlined text-base">
                  {presetsOpen ? 'expand_less' : 'expand_more'}
                </span>
              </button>

              {presetsOpen && (
                <div className="space-y-4 border-t border-border-subtle p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <div>
                        <label className={LABEL_CLASS}>Ano de referência</label>
                        <input
                          type="number"
                          value={taxPresets.referenceYear}
                          onChange={(e) =>
                            setTaxPresets((prev) => ({
                              ...prev,
                              referenceYear: Math.round(
                                parseNumericInput(e.target.value, 2026)
                              ),
                            }))
                          }
                          className="w-24 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Teto INSS (R$)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={taxPresets.inssCeiling}
                          onChange={(e) =>
                            setTaxPresets((prev) => ({
                              ...prev,
                              inssCeiling: parseNumericInput(e.target.value),
                            }))
                          }
                          className="w-32 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Dedução/dependente IRRF (R$)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={taxPresets.irrfDependentDeduction}
                          onChange={(e) =>
                            setTaxPresets((prev) => ({
                              ...prev,
                              irrfDependentDeduction: parseNumericInput(e.target.value),
                            }))
                          }
                          className="w-32 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Desconto simplificado IRRF (R$)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={taxPresets.irrfSimplifiedDiscountFloor ?? 0}
                          onChange={(e) =>
                            setTaxPresets((prev) => ({
                              ...prev,
                              irrfSimplifiedDiscountFloor: parseNumericInput(e.target.value),
                            }))
                          }
                          className="w-32 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setTaxPresets(getDefaultTaxPresets(2026))}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-xs font-medium text-fg hover:border-[var(--accent-primary)]"
                    >
                      <span className="material-symbols-outlined text-sm">restart_alt</span>
                      Restaurar padrão 2026
                    </button>
                  </div>

                  {/* Faixas INSS */}
                  <div>
                    <h5 className="mb-1.5 text-xs font-semibold text-fg-secondary">
                      Faixas Progressivas de INSS
                    </h5>
                    <div className="grid grid-cols-3 gap-2 text-[11px] font-medium text-fg-secondary">
                      <span>Mínimo (R$)</span>
                      <span>Máximo (R$ — vazio = sem teto)</span>
                      <span>Alíquota (%)</span>
                    </div>
                    <div className="mt-1 space-y-1.5">
                      {taxPresets.inssBrackets.map((b, idx) => (
                        <div key={`inss-${idx}`} className="grid grid-cols-3 gap-2">
                          <input
                            type="number"
                            step="0.01"
                            value={b.min}
                            onChange={(e) =>
                              updateBracketField('inssBrackets', idx, 'min', e.target.value)
                            }
                            className="rounded border border-border-subtle bg-surface px-2 py-1 text-xs"
                          />
                          <input
                            type="number"
                            step="0.01"
                            value={b.max ?? ''}
                            placeholder="Sem limite"
                            onChange={(e) =>
                              updateBracketField('inssBrackets', idx, 'max', e.target.value)
                            }
                            className="rounded border border-border-subtle bg-surface px-2 py-1 text-xs"
                          />
                          <input
                            type="number"
                            step="0.1"
                            value={b.ratePct}
                            onChange={(e) =>
                              updateBracketField('inssBrackets', idx, 'ratePct', e.target.value)
                            }
                            className="rounded border border-border-subtle bg-surface px-2 py-1 text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Faixas IRRF */}
                  <div>
                    <h5 className="mb-1.5 text-xs font-semibold text-fg-secondary">
                      Faixas de IRRF
                    </h5>
                    <div className="grid grid-cols-4 gap-2 text-[11px] font-medium text-fg-secondary">
                      <span>Mínimo (R$)</span>
                      <span>Máximo (R$)</span>
                      <span>Alíquota (%)</span>
                      <span>Parcela a deduzir (R$)</span>
                    </div>
                    <div className="mt-1 space-y-1.5">
                      {taxPresets.irrfBrackets.map((b, idx) => (
                        <div key={`irrf-${idx}`} className="grid grid-cols-4 gap-2">
                          <input
                            type="number"
                            step="0.01"
                            value={b.min}
                            onChange={(e) =>
                              updateBracketField('irrfBrackets', idx, 'min', e.target.value)
                            }
                            className="rounded border border-border-subtle bg-surface px-2 py-1 text-xs"
                          />
                          <input
                            type="number"
                            step="0.01"
                            value={b.max ?? ''}
                            placeholder="Sem limite"
                            onChange={(e) =>
                              updateBracketField('irrfBrackets', idx, 'max', e.target.value)
                            }
                            className="rounded border border-border-subtle bg-surface px-2 py-1 text-xs"
                          />
                          <input
                            type="number"
                            step="0.1"
                            value={b.ratePct}
                            onChange={(e) =>
                              updateBracketField('irrfBrackets', idx, 'ratePct', e.target.value)
                            }
                            className="rounded border border-border-subtle bg-surface px-2 py-1 text-xs"
                          />
                          <input
                            type="number"
                            step="0.01"
                            value={b.deduction ?? 0}
                            onChange={(e) =>
                              updateBracketField('irrfBrackets', idx, 'deduction', e.target.value)
                            }
                            className="rounded border border-border-subtle bg-surface px-2 py-1 text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Resultados CLT vs. PJ */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className={CARD_CLASS}>
              <div className="mb-2 text-sm font-semibold">Resumo CLT</div>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Salário bruto</dt>
                  <dd>{formatBrl(cltPjResult.clt.grossSalary)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">INSS</dt>
                  <dd className="text-red-500">- {formatBrl(cltPjResult.clt.inssDiscount)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">IRRF</dt>
                  <dd className="text-red-500">- {formatBrl(cltPjResult.clt.irrfDiscount)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Salário líquido</dt>
                  <dd className="font-semibold">{formatBrl(cltPjResult.clt.netSalary)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Benefícios + FGTS + 13º/Férias</dt>
                  <dd>
                    {formatBrl(
                      cltPjResult.clt.monthlyBenefits +
                        cltPjResult.clt.fgtsMonthly +
                        cltPjResult.clt.thirteenthAndVacationMonthly
                    )}
                  </dd>
                </div>
                <div className="flex justify-between border-t border-border-subtle pt-1.5">
                  <dt className="font-medium">Total efetivo mensal</dt>
                  <dd className="font-bold">{formatBrl(cltPjResult.clt.totalEffectiveMonthly)}</dd>
                </div>
              </dl>
            </div>

            <div className={CARD_CLASS}>
              <div className="mb-2 text-sm font-semibold">Resumo PJ</div>
              <dl className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Faturamento bruto</dt>
                  <dd>{formatBrl(cltPjResult.pj.grossRevenue)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Imposto empresa (Simples/MEI)</dt>
                  <dd className="text-red-500">- {formatBrl(cltPjResult.pj.companyTax)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">INSS + IRRF s/ pró-labore</dt>
                  <dd className="text-red-500">
                    - {formatBrl(cltPjResult.pj.inssOnProLabore + cltPjResult.pj.irrfOnProLabore)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-secondary">Contador + despesas</dt>
                  <dd className="text-red-500">
                    - {formatBrl(cltPjResult.pj.accountantFee + cltPjResult.pj.otherExpenses)}
                  </dd>
                </div>
                <div className="flex justify-between border-t border-border-subtle pt-1.5">
                  <dt className="font-medium">Líquido mensal PJ</dt>
                  <dd className="font-bold">{formatBrl(cltPjResult.pj.netMonthly)}</dd>
                </div>
              </dl>
            </div>

            <div className={CARD_CLASS}>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold">Veredito</span>
                <span className="rounded-full bg-[var(--accent-primary)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--on-accent-primary)]">
                  {cltPjResult.winner === 'tie'
                    ? 'EMPATE'
                    : `VANTAGEM ${cltPjResult.winner.toUpperCase()}`}
                </span>
              </div>
              <div
                className={`text-lg font-bold ${
                  cltPjResult.monthlyDifferencePjMinusClt >= 0
                    ? 'text-emerald-500'
                    : 'text-amber-500'
                }`}
              >
                {cltPjResult.monthlyDifferencePjMinusClt >= 0 ? '+' : ''}
                {formatBrl(cltPjResult.monthlyDifferencePjMinusClt)} / mês
              </div>
              <div className="mt-1 text-xs text-fg-secondary">
                Diferença anual (PJ - CLT): {formatBrl(cltPjResult.annualDifferencePjMinusClt)}
              </div>
              <div className="mt-3 rounded-lg border border-border-subtle bg-app p-2.5 text-xs">
                <div className="text-fg-secondary">Faturamento PJ para empatar com CLT:</div>
                <div className="mt-0.5 font-semibold">
                  {formatBrl(cltPjResult.equivalentPjRevenueForClt)} / mês
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
