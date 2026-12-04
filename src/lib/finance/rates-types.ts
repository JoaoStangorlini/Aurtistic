// Este programa é um software livre (Licença AGPLv3)

export interface FinanceRates {
  selicAnnualPct: number;
  cdiAnnualPct: number;
  ipca12mPct: number;
  usdBrl: number;
  eurBrl: number;
}

export interface FinanceRatesPayload {
  rates: FinanceRates;
  updatedAt: string;
  isFallback: boolean;
}

// ============================================================================
// 1. Simulador de Investimentos
// ============================================================================

export type InvestmentRateMode =
  | 'annual_pct'
  | 'monthly_pct'
  | 'cdi_pct'
  | 'ipca_plus_annual';

export interface InvestmentSimulationInput {
  initialAmount: number;
  monthlyContribution: number;
  months: number;
  rateMode: InvestmentRateMode;
  customRatePct: number;
  cdiAnnualPct?: number;
  ipcaAnnualPct?: number;
  applyIr?: boolean;
}

export interface InvestmentMonthPoint {
  month: number;
  contributed: number;
  grossBalance: number;
  grossInterest: number;
  netBalance: number;
  realBalance: number;
}

export interface InvestmentSimulationResult {
  effectiveMonthlyRatePct: number;
  effectiveAnnualRatePct: number;
  totalContributed: number;
  grossFinalAmount: number;
  grossInterest: number;
  irRatePct: number;
  irTaxAmount: number;
  netFinalAmount: number;
  netInterest: number;
  realFinalAmount: number;
  realReturnPct: number;
  series: InvestmentMonthPoint[];
}

// ============================================================================
// 2. Simulador de Financiamento (SAC vs. Price)
// ============================================================================

export type FinancingRateMode = 'annual_pct' | 'monthly_pct';

export interface FinancingSimulationInput {
  financedAmount: number;
  months: number;
  rateMode: FinancingRateMode;
  customRatePct: number;
  extraMonthlyAmortization?: number;
}

export interface FinancingScheduleRow {
  month: number;
  installment: number;
  amortization: number;
  extraAmortization: number;
  interest: number;
  remainingBalance: number;
}

export interface FinancingSystemSummary {
  firstInstallment: number;
  lastInstallment: number;
  totalPaid: number;
  totalInterest: number;
  effectiveMonths: number;
  schedule: FinancingScheduleRow[];
}

export interface FinancingSimulationResult {
  effectiveMonthlyRatePct: number;
  effectiveAnnualRatePct: number;
  sac: FinancingSystemSummary;
  price: FinancingSystemSummary;
  interestSavingsSacOverPrice: number;
  totalSavingsSacOverPrice: number;
  monthsSavedWithExtraSac: number;
  monthsSavedWithExtraPrice: number;
}

// ============================================================================
// 3. Simulador Rotativo vs. Parcelamento
// ============================================================================

export interface RevolvingVsInstallmentInput {
  debtAmount: number;
  revolvingMonthlyRatePct: number;
  minimumPaymentPct: number;
  minimumPaymentFloor?: number;
  partialPaymentAmount?: number;
  installmentMonthlyRatePct: number;
  installmentMonths: number;
  maxSimulationMonths?: number;
}

export interface DebtMonthPoint {
  month: number;
  payment: number;
  interest: number;
  principalPaid: number;
  remainingBalance: number;
  cumulativePaid: number;
  cumulativeInterest: number;
}

export interface RevolvingSimulationSummary {
  monthsToPayoff: number | null;
  paidOff: boolean;
  totalPaid: number;
  totalInterest: number;
  finalBalance: number;
  series: DebtMonthPoint[];
}

export interface InstallmentSimulationSummary {
  monthlyInstallment: number;
  totalPaid: number;
  totalInterest: number;
  series: DebtMonthPoint[];
}

export interface RevolvingVsInstallmentResult {
  revolving: RevolvingSimulationSummary;
  installment: InstallmentSimulationSummary;
  interestSavingsWithInstallment: number;
  totalSavingsWithInstallment: number;
}

// ============================================================================
// 4. Calculadora CLT vs. PJ (Freela / Holerite)
// ============================================================================

export interface TaxBracket {
  min: number;
  max: number | null;
  ratePct: number;
  deduction?: number;
}

export interface TaxPresets {
  referenceYear: number;
  inssBrackets: TaxBracket[];
  inssCeiling: number;
  irrfBrackets: TaxBracket[];
  irrfDependentDeduction: number;
  irrfSimplifiedDiscountFloor?: number;
}

export interface CltVsPjInput {
  cltGrossSalary: number;
  cltDependents: number;
  cltOtherDiscounts: number;
  cltMonthlyBenefits: number;
  include13thAndVacation?: boolean;
  includeFgts?: boolean;
  pjMonthlyRevenue: number;
  pjTaxRatePct: number;
  pjIsMeiFixed?: boolean;
  pjTaxFixedAmount?: number;
  pjProLabore: number;
  pjAccountantFee: number;
  pjOtherExpenses: number;
  pjInssRatePct?: number;
  taxPresets?: TaxPresets;
}

export interface CltBreakdown {
  grossSalary: number;
  inssDiscount: number;
  irrfDiscount: number;
  otherDiscounts: number;
  netSalary: number;
  monthlyBenefits: number;
  fgtsMonthly: number;
  thirteenthAndVacationMonthly: number;
  totalEffectiveMonthly: number;
  effectiveTaxRatePct: number;
}

export interface PjBreakdown {
  grossRevenue: number;
  companyTax: number;
  proLabore: number;
  inssOnProLabore: number;
  irrfOnProLabore: number;
  accountantFee: number;
  otherExpenses: number;
  netMonthly: number;
  effectiveTaxRatePct: number;
}

export interface CltVsPjResult {
  referenceYear: number;
  clt: CltBreakdown;
  pj: PjBreakdown;
  monthlyDifferencePjMinusClt: number;
  annualDifferencePjMinusClt: number;
  winner: 'clt' | 'pj' | 'tie';
  equivalentPjRevenueForClt: number;
}
