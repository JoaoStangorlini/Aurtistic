// Este programa é um software livre (Licença AGPLv3)
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getRegressiveIrRatePct,
  simulateCltVsPj,
  simulateFinancingSacVsPrice,
  simulateInvestments,
  simulateRevolvingVsInstallment,
} from '../../src/lib/finance/finance-calculators.ts';

test('simulateInvestments & getRegressiveIrRatePct: calcula rendimento composto, IR regressivo e valor real', () => {
  assert.equal(getRegressiveIrRatePct(6), 22.5);
  assert.equal(getRegressiveIrRatePct(12), 20.0);
  assert.equal(getRegressiveIrRatePct(24), 17.5);
  assert.equal(getRegressiveIrRatePct(36), 15.0);

  const res = simulateInvestments({
    initialAmount: 10000,
    monthlyContribution: 500,
    months: 24,
    rateMode: 'cdi_pct',
    customRatePct: 100,
    cdiAnnualPct: 12,
    ipcaAnnualPct: 4.5,
    applyIr: true,
  });

  assert.equal(res.series.length, 25);
  assert.equal(res.totalContributed, 22000);
  assert.equal(res.irRatePct, 17.5);
  assert.ok(res.grossFinalAmount > res.totalContributed);
  assert.ok(res.netFinalAmount < res.grossFinalAmount);
  assert.ok(res.realFinalAmount < res.netFinalAmount);
});

test('simulateFinancingSacVsPrice: SAC paga menos juros totais que Price e tem parcelas decrescentes', () => {
  const res = simulateFinancingSacVsPrice({
    financedAmount: 120000,
    months: 120,
    rateMode: 'monthly_pct',
    customRatePct: 1.0,
    extraMonthlyAmortization: 0,
  });

  assert.equal(res.sac.effectiveMonths, 120);
  assert.equal(res.price.effectiveMonths, 120);
  assert.ok(res.sac.totalInterest < res.price.totalInterest);
  assert.ok(res.interestSavingsSacOverPrice > 0);
  assert.ok(res.sac.firstInstallment > res.sac.lastInstallment);
  assert.ok(Math.abs(res.price.firstInstallment - res.price.lastInstallment) < 0.05);
});

test('simulateRevolvingVsInstallment: parcelamento reduz juros frente ao rotativo', () => {
  const res = simulateRevolvingVsInstallment({
    debtAmount: 5000,
    revolvingMonthlyRatePct: 14,
    minimumPaymentPct: 15,
    minimumPaymentFloor: 50,
    installmentMonthlyRatePct: 3.5,
    installmentMonths: 12,
    maxSimulationMonths: 60,
  });

  assert.equal(res.installment.series.length, 12);
  assert.ok(res.installment.totalInterest < res.revolving.totalInterest);
  assert.ok(res.interestSavingsWithInstallment > 0);
  assert.ok(res.totalSavingsWithInstallment > 0);
});

test('simulateCltVsPj: calcula descontos CLT, impostos PJ e vencedor líquido', () => {
  const res = simulateCltVsPj({
    cltGrossSalary: 8000,
    cltDependents: 0,
    cltOtherDiscounts: 0,
    cltMonthlyBenefits: 1000,
    include13thAndVacation: true,
    includeFgts: true,
    pjMonthlyRevenue: 14000,
    pjTaxRatePct: 6,
    pjProLabore: 3920,
    pjAccountantFee: 300,
    pjOtherExpenses: 200,
  });

  assert.ok(res.clt.inssDiscount > 0);
  assert.ok(res.clt.irrfDiscount >= 0);
  assert.ok(res.clt.totalEffectiveMonthly > res.clt.netSalary);
  assert.ok(res.pj.companyTax > 0);
  assert.ok(res.pj.netMonthly < 14000);
  assert.ok(['clt', 'pj', 'tie'].includes(res.winner));
  assert.ok(res.equivalentPjRevenueForClt > 0);
});
