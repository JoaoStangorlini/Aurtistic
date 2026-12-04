// Este programa é um software livre (Licença AGPLv3)

import type {
  CltBreakdown,
  CltVsPjInput,
  CltVsPjResult,
  DebtMonthPoint,
  FinancingScheduleRow,
  FinancingSimulationInput,
  FinancingSimulationResult,
  FinancingSystemSummary,
  InvestmentMonthPoint,
  InvestmentSimulationInput,
  InvestmentSimulationResult,
  PjBreakdown,
  RevolvingVsInstallmentInput,
  RevolvingVsInstallmentResult,
  TaxBracket,
  TaxPresets,
} from './rates-types';

function clampNonNegative(value: number | undefined, fallback = 0): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(0, value);
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function annualToMonthlyDecimal(annualPct: number): number {
  const annual = annualPct / 100;
  if (annual <= -1) return 0;
  return Math.pow(1 + annual, 1 / 12) - 1;
}

function monthlyToAnnualDecimal(monthlyPct: number): number {
  const monthly = monthlyPct / 100;
  if (monthly <= -1) return 0;
  return Math.pow(1 + monthly, 12) - 1;
}

export function getRegressiveIrRatePct(months: number): number {
  const days = Math.max(0, Math.round(months)) * 30;
  if (days <= 180) return 22.5;
  if (days <= 360) return 20.0;
  if (days <= 720) return 17.5;
  return 15.0;
}

// ============================================================================
// 1. Simulador de Investimentos
// ============================================================================

export function simulateInvestments(
  input: InvestmentSimulationInput
): InvestmentSimulationResult {
  const initialAmount = clampNonNegative(input.initialAmount);
  const monthlyContribution = clampNonNegative(input.monthlyContribution);
  const months = Math.max(1, Math.round(clampNonNegative(input.months, 1)));
  const customRatePct = clampNonNegative(input.customRatePct);
  const cdiAnnualPct = clampNonNegative(input.cdiAnnualPct, 13.15);
  const ipcaAnnualPct = clampNonNegative(input.ipcaAnnualPct, 4.5);
  const applyIr = input.applyIr ?? true;

  let monthlyRate = 0;
  let annualRate = 0;

  switch (input.rateMode) {
    case 'annual_pct': {
      annualRate = customRatePct / 100;
      monthlyRate = annualToMonthlyDecimal(customRatePct);
      break;
    }
    case 'monthly_pct': {
      monthlyRate = customRatePct / 100;
      annualRate = monthlyToAnnualDecimal(customRatePct);
      break;
    }
    case 'cdi_pct': {
      const effectiveAnnualPct = cdiAnnualPct * (customRatePct / 100);
      annualRate = effectiveAnnualPct / 100;
      monthlyRate = annualToMonthlyDecimal(effectiveAnnualPct);
      break;
    }
    case 'ipca_plus_annual': {
      const ipcaDec = ipcaAnnualPct / 100;
      const spreadDec = customRatePct / 100;
      annualRate = (1 + ipcaDec) * (1 + spreadDec) - 1;
      monthlyRate = Math.pow(1 + annualRate, 1 / 12) - 1;
      break;
    }
  }

  const ipcaMonthlyRate = annualToMonthlyDecimal(ipcaAnnualPct);
  const irRatePct = applyIr ? getRegressiveIrRatePct(months) : 0;

  let contributed = initialAmount;
  let grossBalance = initialAmount;
  const series: InvestmentMonthPoint[] = [
    {
      month: 0,
      contributed: round2(contributed),
      grossBalance: round2(grossBalance),
      grossInterest: 0,
      netBalance: round2(grossBalance),
      realBalance: round2(grossBalance),
    },
  ];

  for (let month = 1; month <= months; month++) {
    grossBalance = grossBalance * (1 + monthlyRate) + monthlyContribution;
    contributed += monthlyContribution;

    const grossInterestSoFar = Math.max(0, grossBalance - contributed);
    const pointIrRate = applyIr ? getRegressiveIrRatePct(month) : 0;
    const irSoFar = grossInterestSoFar * (pointIrRate / 100);
    const netBalance = grossBalance - irSoFar;
    const inflationFactor = Math.pow(1 + ipcaMonthlyRate, month);
    const realBalance = inflationFactor > 0 ? netBalance / inflationFactor : netBalance;

    series.push({
      month,
      contributed: round2(contributed),
      grossBalance: round2(grossBalance),
      grossInterest: round2(grossInterestSoFar),
      netBalance: round2(netBalance),
      realBalance: round2(realBalance),
    });
  }

  const grossInterest = Math.max(0, grossBalance - contributed);
  const irTaxAmount = grossInterest * (irRatePct / 100);
  const netFinalAmount = grossBalance - irTaxAmount;
  const netInterest = Math.max(0, netFinalAmount - contributed);
  const totalInflationFactor = Math.pow(1 + ipcaMonthlyRate, months);
  const realFinalAmount =
    totalInflationFactor > 0 ? netFinalAmount / totalInflationFactor : netFinalAmount;
  const realReturnPct =
    contributed > 0 ? ((realFinalAmount - contributed) / contributed) * 100 : 0;

  return {
    effectiveMonthlyRatePct: round2(monthlyRate * 10000) / 100,
    effectiveAnnualRatePct: round2(annualRate * 10000) / 100,
    totalContributed: round2(contributed),
    grossFinalAmount: round2(grossBalance),
    grossInterest: round2(grossInterest),
    irRatePct,
    irTaxAmount: round2(irTaxAmount),
    netFinalAmount: round2(netFinalAmount),
    netInterest: round2(netInterest),
    realFinalAmount: round2(realFinalAmount),
    realReturnPct: round2(realReturnPct),
    series,
  };
}

// ============================================================================
// 2. Simulador de Financiamento (SAC vs. Price)
// ============================================================================

function computeFinancingSystem(
  financedAmount: number,
  months: number,
  monthlyRate: number,
  extraMonthlyAmortization: number,
  system: 'sac' | 'price'
): FinancingSystemSummary {
  const schedule: FinancingScheduleRow[] = [];
  let balance = financedAmount;
  let totalPaid = 0;
  let totalInterest = 0;

  const sacBaseAmort = financedAmount / months;
  const pricePmt =
    monthlyRate === 0
      ? financedAmount / months
      : (financedAmount * (monthlyRate * Math.pow(1 + monthlyRate, months))) /
        (Math.pow(1 + monthlyRate, months) - 1);

  for (let month = 1; month <= months && balance > 0.005; month++) {
    const interest = balance * monthlyRate;
    const regularAmort =
      system === 'sac'
        ? Math.min(balance, sacBaseAmort)
        : Math.min(balance, Math.max(0, pricePmt - interest));

    const installment = regularAmort + interest;
    const remainingAfterRegular = Math.max(0, balance - regularAmort);
    const extraAmort = Math.min(remainingAfterRegular, extraMonthlyAmortization);
    balance = Math.max(0, remainingAfterRegular - extraAmort);

    totalPaid += installment + extraAmort;
    totalInterest += interest;

    schedule.push({
      month,
      installment: round2(installment),
      amortization: round2(regularAmort),
      extraAmortization: round2(extraAmort),
      interest: round2(interest),
      remainingBalance: round2(balance),
    });
  }

  const firstInstallment = schedule[0]?.installment ?? 0;
  const lastInstallment = schedule[schedule.length - 1]?.installment ?? 0;

  return {
    firstInstallment: round2(firstInstallment),
    lastInstallment: round2(lastInstallment),
    totalPaid: round2(totalPaid),
    totalInterest: round2(totalInterest),
    effectiveMonths: schedule.length,
    schedule,
  };
}

export function simulateFinancingSacVsPrice(
  input: FinancingSimulationInput
): FinancingSimulationResult {
  const financedAmount = clampNonNegative(input.financedAmount);
  const months = Math.max(1, Math.round(clampNonNegative(input.months, 1)));
  const customRatePct = clampNonNegative(input.customRatePct);
  const extraMonthlyAmortization = clampNonNegative(input.extraMonthlyAmortization);

  const monthlyRate =
    input.rateMode === 'annual_pct'
      ? annualToMonthlyDecimal(customRatePct)
      : customRatePct / 100;
  const annualRate =
    input.rateMode === 'annual_pct'
      ? customRatePct / 100
      : monthlyToAnnualDecimal(customRatePct);

  const sac = computeFinancingSystem(
    financedAmount,
    months,
    monthlyRate,
    extraMonthlyAmortization,
    'sac'
  );
  const price = computeFinancingSystem(
    financedAmount,
    months,
    monthlyRate,
    extraMonthlyAmortization,
    'price'
  );

  return {
    effectiveMonthlyRatePct: round2(monthlyRate * 10000) / 100,
    effectiveAnnualRatePct: round2(annualRate * 10000) / 100,
    sac,
    price,
    interestSavingsSacOverPrice: round2(price.totalInterest - sac.totalInterest),
    totalSavingsSacOverPrice: round2(price.totalPaid - sac.totalPaid),
    monthsSavedWithExtraSac: Math.max(0, months - sac.effectiveMonths),
    monthsSavedWithExtraPrice: Math.max(0, months - price.effectiveMonths),
  };
}

// ============================================================================
// 3. Simulador Rotativo vs. Parcelamento
// ============================================================================

export function simulateRevolvingVsInstallment(
  input: RevolvingVsInstallmentInput
): RevolvingVsInstallmentResult {
  const debtAmount = clampNonNegative(input.debtAmount);
  const revolvingMonthlyRate = clampNonNegative(input.revolvingMonthlyRatePct) / 100;
  const minimumPaymentPct = clampNonNegative(input.minimumPaymentPct, 15);
  const minimumPaymentFloor = clampNonNegative(input.minimumPaymentFloor, 50);
  const partialPaymentAmount = clampNonNegative(input.partialPaymentAmount, 0);
  const installmentMonthlyRate = clampNonNegative(input.installmentMonthlyRatePct) / 100;
  const installmentMonths = Math.max(
    1,
    Math.round(clampNonNegative(input.installmentMonths, 12))
  );
  const maxSimulationMonths = Math.max(
    1,
    Math.round(clampNonNegative(input.maxSimulationMonths, 60))
  );

  // Cenário A: Rotativo
  let revBalance = debtAmount;
  let revCumPaid = 0;
  let revCumInterest = 0;
  let monthsToPayoff: number | null = debtAmount === 0 ? 0 : null;
  const revSeries: DebtMonthPoint[] = [];

  for (let month = 1; month <= maxSimulationMonths && revBalance > 0.005; month++) {
    const interest = revBalance * revolvingMonthlyRate;
    const balanceWithInterest = revBalance + interest;

    const minPayment = Math.max(
      balanceWithInterest * (minimumPaymentPct / 100),
      minimumPaymentFloor
    );
    const targetPayment = partialPaymentAmount > 0 ? partialPaymentAmount : minPayment;
    const payment = Math.min(balanceWithInterest, targetPayment);

    revBalance = Math.max(0, balanceWithInterest - payment);
    revCumPaid += payment;
    revCumInterest += interest;

    revSeries.push({
      month,
      payment: round2(payment),
      interest: round2(interest),
      principalPaid: round2(payment - interest),
      remainingBalance: round2(revBalance),
      cumulativePaid: round2(revCumPaid),
      cumulativeInterest: round2(revCumInterest),
    });

    if (revBalance <= 0.005 && monthsToPayoff === null) {
      monthsToPayoff = month;
    }
  }

  // Cenário B: Parcelamento com juros fixos (Price)
  const monthlyInstallment =
    debtAmount === 0
      ? 0
      : installmentMonthlyRate === 0
        ? debtAmount / installmentMonths
        : (debtAmount *
            (installmentMonthlyRate * Math.pow(1 + installmentMonthlyRate, installmentMonths))) /
          (Math.pow(1 + installmentMonthlyRate, installmentMonths) - 1);

  let instBalance = debtAmount;
  let instCumPaid = 0;
  let instCumInterest = 0;
  const instSeries: DebtMonthPoint[] = [];

  for (let month = 1; month <= installmentMonths && instBalance > 0.005; month++) {
    const interest = instBalance * installmentMonthlyRate;
    const principalPaid = Math.min(instBalance, Math.max(0, monthlyInstallment - interest));
    const payment = principalPaid + interest;

    instBalance = Math.max(0, instBalance - principalPaid);
    instCumPaid += payment;
    instCumInterest += interest;

    instSeries.push({
      month,
      payment: round2(payment),
      interest: round2(interest),
      principalPaid: round2(principalPaid),
      remainingBalance: round2(instBalance),
      cumulativePaid: round2(instCumPaid),
      cumulativeInterest: round2(instCumInterest),
    });
  }

  return {
    revolving: {
      monthsToPayoff,
      paidOff: monthsToPayoff !== null,
      totalPaid: round2(revCumPaid),
      totalInterest: round2(revCumInterest),
      finalBalance: round2(revBalance),
      series: revSeries,
    },
    installment: {
      monthlyInstallment: round2(monthlyInstallment),
      totalPaid: round2(instCumPaid),
      totalInterest: round2(instCumInterest),
      series: instSeries,
    },
    interestSavingsWithInstallment: round2(revCumInterest - instCumInterest),
    totalSavingsWithInstallment: round2(revCumPaid - instCumPaid),
  };
}

// ============================================================================
// 4. Calculadora CLT vs. PJ (Freela / Holerite)
// ============================================================================

export function getDefaultTaxPresets(referenceYear = 2026): TaxPresets {
  return {
    referenceYear,
    inssCeiling: 8157.41,
    inssBrackets: [
      { min: 0, max: 1518.0, ratePct: 7.5 },
      { min: 1518.0, max: 2793.88, ratePct: 9.0 },
      { min: 2793.88, max: 4190.83, ratePct: 12.0 },
      { min: 4190.83, max: 8157.41, ratePct: 14.0 },
    ],
    irrfDependentDeduction: 189.59,
    irrfSimplifiedDiscountFloor: 607.2,
    irrfBrackets: [
      { min: 0, max: 2428.8, ratePct: 0, deduction: 0 },
      { min: 2428.8, max: 2826.65, ratePct: 7.5, deduction: 182.16 },
      { min: 2826.65, max: 3751.05, ratePct: 15.0, deduction: 394.16 },
      { min: 3751.05, max: 4664.68, ratePct: 22.5, deduction: 675.49 },
      { min: 4664.68, max: null, ratePct: 27.5, deduction: 908.73 },
    ],
  };
}

export function calculateProgressiveInss(
  grossSalary: number,
  brackets: TaxBracket[],
  ceiling: number
): number {
  const cappedSalary = Math.min(clampNonNegative(grossSalary), clampNonNegative(ceiling));
  if (cappedSalary <= 0) return 0;

  let total = 0;
  for (const bracket of brackets) {
    if (cappedSalary <= bracket.min) break;
    const upper = bracket.max === null ? cappedSalary : Math.min(cappedSalary, bracket.max);
    const taxableSlice = Math.max(0, upper - bracket.min);
    total += taxableSlice * (clampNonNegative(bracket.ratePct) / 100);
  }
  return round2(total);
}

export function calculateIrrf(
  grossIncome: number,
  inssDiscount: number,
  dependents: number,
  presets: TaxPresets
): number {
  const gross = clampNonNegative(grossIncome);
  if (gross <= 0) return 0;

  const legalDeduction =
    clampNonNegative(inssDiscount) +
    Math.max(0, Math.round(dependents)) * clampNonNegative(presets.irrfDependentDeduction);
  const simplifiedDeduction = clampNonNegative(presets.irrfSimplifiedDiscountFloor);
  const effectiveDeduction = Math.max(legalDeduction, simplifiedDeduction);
  const base = Math.max(0, gross - effectiveDeduction);

  const bracket =
    presets.irrfBrackets.find(
      (b) => base >= b.min && (b.max === null || base <= b.max)
    ) ?? presets.irrfBrackets[presets.irrfBrackets.length - 1];

  if (!bracket) return 0;
  const tax = base * (clampNonNegative(bracket.ratePct) / 100) - clampNonNegative(bracket.deduction);
  return round2(Math.max(0, tax));
}

function computeCltBreakdown(input: CltVsPjInput, presets: TaxPresets): CltBreakdown {
  const grossSalary = clampNonNegative(input.cltGrossSalary);
  const dependents = Math.max(0, Math.round(clampNonNegative(input.cltDependents)));
  const otherDiscounts = clampNonNegative(input.cltOtherDiscounts);
  const monthlyBenefits = clampNonNegative(input.cltMonthlyBenefits);
  const include13thAndVacation = input.include13thAndVacation ?? true;
  const includeFgts = input.includeFgts ?? true;

  const inssDiscount = calculateProgressiveInss(
    grossSalary,
    presets.inssBrackets,
    presets.inssCeiling
  );
  const irrfDiscount = calculateIrrf(grossSalary, inssDiscount, dependents, presets);
  const netSalary = Math.max(0, grossSalary - inssDiscount - irrfDiscount - otherDiscounts);

  const fgtsMonthly = includeFgts ? round2(grossSalary * 0.08) : 0;
  // 13º (1/12) + 1/3 de férias (1/36) proporcionais líquidos aproximados
  const thirteenthAndVacationMonthly = include13thAndVacation
    ? round2(netSalary * (1 / 12 + 1 / 36))
    : 0;

  const totalEffectiveMonthly = round2(
    netSalary + monthlyBenefits + fgtsMonthly + thirteenthAndVacationMonthly
  );
  const effectiveTaxRatePct =
    grossSalary > 0 ? round2(((inssDiscount + irrfDiscount) / grossSalary) * 100) : 0;

  return {
    grossSalary: round2(grossSalary),
    inssDiscount: round2(inssDiscount),
    irrfDiscount: round2(irrfDiscount),
    otherDiscounts: round2(otherDiscounts),
    netSalary: round2(netSalary),
    monthlyBenefits: round2(monthlyBenefits),
    fgtsMonthly,
    thirteenthAndVacationMonthly,
    totalEffectiveMonthly,
    effectiveTaxRatePct,
  };
}

function computePjBreakdown(input: CltVsPjInput, presets: TaxPresets): PjBreakdown {
  const grossRevenue = clampNonNegative(input.pjMonthlyRevenue);
  const pjTaxRatePct = clampNonNegative(input.pjTaxRatePct);
  const pjIsMeiFixed = input.pjIsMeiFixed ?? false;
  const pjTaxFixedAmount = clampNonNegative(input.pjTaxFixedAmount);
  const proLabore = Math.min(grossRevenue, clampNonNegative(input.pjProLabore));
  const accountantFee = clampNonNegative(input.pjAccountantFee);
  const otherExpenses = clampNonNegative(input.pjOtherExpenses);
  const pjInssRatePct = clampNonNegative(input.pjInssRatePct, 11);

  const companyTax = pjIsMeiFixed
    ? round2(pjTaxFixedAmount)
    : round2(grossRevenue * (pjTaxRatePct / 100));

  const inssBase = Math.min(proLabore, presets.inssCeiling);
  const inssOnProLabore = pjIsMeiFixed
    ? 0
    : round2(inssBase * (pjInssRatePct / 100));

  const irrfOnProLabore = calculateIrrf(
    proLabore,
    inssOnProLabore,
    input.cltDependents,
    presets
  );

  const totalTaxes = companyTax + inssOnProLabore + irrfOnProLabore;
  const netMonthly = round2(
    Math.max(0, grossRevenue - totalTaxes - accountantFee - otherExpenses)
  );
  const effectiveTaxRatePct =
    grossRevenue > 0 ? round2((totalTaxes / grossRevenue) * 100) : 0;

  return {
    grossRevenue: round2(grossRevenue),
    companyTax,
    proLabore: round2(proLabore),
    inssOnProLabore,
    irrfOnProLabore,
    accountantFee: round2(accountantFee),
    otherExpenses: round2(otherExpenses),
    netMonthly,
    effectiveTaxRatePct,
  };
}

export function simulateCltVsPj(input: CltVsPjInput): CltVsPjResult {
  const presets = input.taxPresets ?? getDefaultTaxPresets(2026);
  const clt = computeCltBreakdown(input, presets);
  const pj = computePjBreakdown(input, presets);

  const diff = round2(pj.netMonthly - clt.totalEffectiveMonthly);
  const winner: 'clt' | 'pj' | 'tie' =
    Math.abs(diff) < 1 ? 'tie' : diff > 0 ? 'pj' : 'clt';

  // Faturamento PJ estimado para igualar o total efetivo CLT
  const taxFactor = Math.max(0.1, 1 - pj.effectiveTaxRatePct / 100);
  const equivalentPjRevenueForClt = round2(
    (clt.totalEffectiveMonthly + pj.accountantFee + pj.otherExpenses) / taxFactor
  );

  return {
    referenceYear: presets.referenceYear,
    clt,
    pj,
    monthlyDifferencePjMinusClt: diff,
    annualDifferencePjMinusClt: round2(diff * 12),
    winner,
    equivalentPjRevenueForClt,
  };
}
