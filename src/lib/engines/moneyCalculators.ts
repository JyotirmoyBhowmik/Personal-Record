import Decimal from 'decimal.js';
import {
  DEFAULT_REFERENCE_DATA,
  DEFAULT_SURCHARGE_SLABS,
  type ReferenceDataConfig,
} from '../admin-types';

Decimal.set({ precision: 24, rounding: Decimal.ROUND_HALF_UP });

function D(val: number | string | Decimal | null | undefined): Decimal {
  if (val instanceof Decimal) return val;
  if (val === null || val === undefined || val === '') return new Decimal(0);
  try {
    const parsed = new Decimal(val);
    return parsed.isFinite() ? parsed : new Decimal(0);
  } catch {
    return new Decimal(0);
  }
}

function nonNeg(val: number | string | Decimal | null | undefined): Decimal {
  const d = D(val);
  return d.isNegative() ? new Decimal(0) : d;
}

// =============================================================================
// 1. TAX & TDS HELPER ENGINE (India-only, strictly reads Reference Data tables)
// =============================================================================

export const INDIAN_FY_MONTHS = [
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
  'Jan',
  'Feb',
  'Mar',
] as const;

export interface MonthlySalaryComponents {
  basic: number;
  hra: number;
  specialAllowance: number;
  ltaAnnual: number;
  bonusAnnual: number;
  employerPfMonthly: number;
  otherAllowancesMonthly: number;
}

export interface OtherIncomeComponents {
  interestIncome: number; // FD / savings interest
  rentalIncomeAnnual: number; // Gross annual rent (30% standard deduction under Sec 24(a))
  stcgEquity: number; // Short-term capital gains
  ltcgEquity: number; // Long-term capital gains
}

export interface TaxDeductionsInput {
  rentPaidMonthly: number;
  isMetroCity: boolean;
  section80C: number;
  section80D: number;
  section80CCD1B: number;
  employerNps80CCD2: number;
  homeLoanInterest24b: number;
  otherDeductions: number;
}

export interface ReconciliationCheckItem {
  id: string;
  label: string;
  source: 'Form 16' | 'Form 26AS' | 'AIS / TIS';
  done: boolean;
}

export interface FullTaxProfileInput {
  fy: string; // e.g. '2025-26' | '2026-27'
  salary: MonthlySalaryComponents;
  monthlyTds: number[]; // 12 entries (Apr..Mar)
  otherIncome: OtherIncomeComponents;
  deductions: TaxDeductionsInput;
  checklist: ReconciliationCheckItem[];
}

export interface RegimeCalculation {
  grossSalary: number;
  otherIncomeTaxable: number;
  grossTotalIncome: number;
  hraExemption: number;
  standardDeduction: number;
  chapterVIADeductions: number;
  taxableIncome: number;
  slabTax: number;
  rebate87A: number;
  surcharge: number;
  healthEducationCess: number;
  totalTax: number;
  effectiveRatePct: number;
  slabBreakdown: Array<{ label: string; taxableChunk: number; ratePct: number; tax: number }>;
}

export interface MonthlyTdsRow {
  month: string;
  monthIndex: number;
  tdsDeducted: number;
  projectedTds: number;
  cumulativeTds: number;
  cumulativeLiabilityTarget: number;
}

export interface AdvanceTaxInstallment {
  dueDate: string;
  cumulativePct: number;
  cumulativeTarget: number;
  netPayableAfterTds: number;
}

export interface FullTaxCalculationResult {
  fy: string;
  verificationNotice: string;
  newRegime: RegimeCalculation;
  oldRegime: RegimeCalculation;
  recommended: 'new' | 'old';
  annualSavings: number;
  totalTdsDeducted: number;
  shortfallOrRefundNew: number; // positive = shortfall to pay, negative = refund due
  shortfallOrRefundOld: number;
  recommendedShortfallOrRefund: number;
  monthlySchedule: MonthlyTdsRow[];
  advanceTaxSchedule: AdvanceTaxInstallment[];
}

export function calculateHraExemptionDecimal(
  annualBasic: number | Decimal,
  annualHra: number | Decimal,
  annualRentPaid: number | Decimal,
  isMetro: boolean,
): Decimal {
  const basic = nonNeg(annualBasic);
  const hra = nonNeg(annualHra);
  const rent = nonNeg(annualRentPaid);
  if (basic.lte(0) || hra.lte(0) || rent.lte(0)) return new Decimal(0);

  const rentMinusTenPct = Decimal.max(0, rent.minus(basic.times('0.10')));
  const metroCap = basic.times(isMetro ? '0.50' : '0.40');
  return Decimal.max(0, Decimal.min(hra, rentMinusTenPct, metroCap));
}

function resolveSlabsForFy(
  refData: ReferenceDataConfig,
  fy: string,
  regime: 'new' | 'old',
) {
  const exact = refData.taxSlabs.filter((s) => s.fy === fy && s.regime === regime);
  if (exact.length > 0) {
    return [...exact].sort((a, b) => a.minIncome - b.minIncome);
  }
  const fallbackFy = refData.cessAndRebate.fy || '2025-26';
  const byDefaultFy = refData.taxSlabs.filter((s) => s.fy === fallbackFy && s.regime === regime);
  if (byDefaultFy.length > 0) {
    return [...byDefaultFy].sort((a, b) => a.minIncome - b.minIncome);
  }
  return refData.taxSlabs
    .filter((s) => s.regime === regime)
    .sort((a, b) => a.minIncome - b.minIncome);
}

function resolveSurchargeRatePct(
  refData: ReferenceDataConfig,
  fy: string,
  regime: 'new' | 'old',
  taxableIncome: Decimal,
): Decimal {
  const allSurcharges =
    refData.surchargeSlabs && refData.surchargeSlabs.length > 0
      ? refData.surchargeSlabs
      : DEFAULT_SURCHARGE_SLABS;
  let matching = allSurcharges.filter((s) => s.fy === fy && s.regime === regime);
  if (matching.length === 0) {
    matching = allSurcharges.filter((s) => s.regime === regime);
  }
  for (const slab of matching) {
    const min = D(slab.minIncome);
    const max = slab.maxIncome === null ? null : D(slab.maxIncome);
    if (taxableIncome.gt(min) && (max === null || taxableIncome.lte(max))) {
      return D(slab.ratePct);
    }
  }
  return new Decimal(0);
}

function computeSlabTaxDecimal(
  taxableIncome: Decimal,
  slabs: ReferenceDataConfig['taxSlabs'],
): {
  totalSlabTax: Decimal;
  breakdown: Array<{ label: string; taxableChunk: number; ratePct: number; tax: number }>;
} {
  let total = new Decimal(0);
  const breakdown: Array<{ label: string; taxableChunk: number; ratePct: number; tax: number }> = [];

  for (const slab of slabs) {
    const lower = nonNeg(slab.minIncome);
    const upper = slab.maxIncome === null ? null : nonNeg(slab.maxIncome);
    const ratePct = nonNeg(slab.ratePct);

    let chunk = new Decimal(0);
    if (taxableIncome.gt(lower)) {
      const capped = upper === null ? taxableIncome : Decimal.min(taxableIncome, upper);
      chunk = Decimal.max(0, capped.minus(lower));
    }
    const tax = chunk.times(ratePct).div(100);
    total = total.plus(tax);

    const minL = lower.div(100_000).toDecimalPlaces(1).toString();
    const maxL = upper === null ? '+' : `–${upper.div(100_000).toDecimalPlaces(1).toString()}L`;
    breakdown.push({
      label: upper === null ? `Above ₹${minL}L` : `₹${minL}L${maxL}`,
      taxableChunk: chunk.toDecimalPlaces(2).toNumber(),
      ratePct: ratePct.toNumber(),
      tax: tax.toDecimalPlaces(2).toNumber(),
    });
  }

  return { totalSlabTax: total, breakdown };
}

export function calculateIndiaTaxFull(
  input: FullTaxProfileInput,
  referenceData: ReferenceDataConfig = DEFAULT_REFERENCE_DATA,
): FullTaxCalculationResult {
  const annualBasic = nonNeg(input.salary.basic).times(12);
  const annualHra = nonNeg(input.salary.hra).times(12);
  const annualSpecial = nonNeg(input.salary.specialAllowance).times(12);
  const annualLta = nonNeg(input.salary.ltaAnnual);
  const annualBonus = nonNeg(input.salary.bonusAnnual);
  const annualOtherAllow = nonNeg(input.salary.otherAllowancesMonthly).times(12);

  // Employer PF up to 12% of basic is exempt; gross salary includes taxable components
  const grossSalary = annualBasic
    .plus(annualHra)
    .plus(annualSpecial)
    .plus(annualLta)
    .plus(annualBonus)
    .plus(annualOtherAllow);

  // Other income: interest + net rental (after 30% standard deduction under Sec 24(a)) + basic capital gains
  const netRent = nonNeg(input.otherIncome.rentalIncomeAnnual).times('0.70');
  const otherIncomeTaxable = nonNeg(input.otherIncome.interestIncome)
    .plus(netRent)
    .plus(nonNeg(input.otherIncome.stcgEquity))
    .plus(nonNeg(input.otherIncome.ltcgEquity));

  const grossTotalIncome = grossSalary.plus(otherIncomeTaxable);

  const cessCfg = referenceData.cessAndRebate;
  const cessPct = nonNeg(cessCfg.healthEducationCessPct);
  const stdDedNew = Decimal.min(nonNeg(cessCfg.standardDeductionNew), grossSalary);
  const stdDedOld = Decimal.min(nonNeg(cessCfg.standardDeductionOld), grossSalary);
  const cap80C = nonNeg(cessCfg.cap80C ?? 150_000);
  const cap80CCD1B = nonNeg(cessCfg.cap80CCD1B ?? 50_000);
  const cap24b = nonNeg(cessCfg.capHomeLoan24b ?? 200_000);

  // --- NEW REGIME ---
  const newNps2 = Decimal.min(nonNeg(input.deductions.employerNps80CCD2), annualBasic.times('0.14'));
  const newTaxable = Decimal.max(0, grossTotalIncome.minus(stdDedNew).minus(newNps2));
  const newSlabs = resolveSlabsForFy(referenceData, input.fy, 'new');
  const { totalSlabTax: newSlabTax, breakdown: newBreakdown } = computeSlabTaxDecimal(
    newTaxable,
    newSlabs,
  );

  const newRebateLimit = nonNeg(cessCfg.newRegime87ALimit);
  const newRebateMax = nonNeg(cessCfg.newRegimeMaxRebate);
  let newRebate = new Decimal(0);
  if (newTaxable.lte(newRebateLimit)) {
    newRebate = Decimal.min(newSlabTax, newRebateMax);
  } else {
    // Marginal relief right above 87A threshold
    const excessOverLimit = newTaxable.minus(newRebateLimit);
    if (newSlabTax.gt(excessOverLimit)) {
      newRebate = newSlabTax.minus(excessOverLimit);
    }
  }
  const newAfterRebate = Decimal.max(0, newSlabTax.minus(newRebate));
  const newSurchargeRate = resolveSurchargeRatePct(referenceData, input.fy, 'new', newTaxable);
  const newSurcharge = newAfterRebate.times(newSurchargeRate).div(100);
  const newCess = newAfterRebate.plus(newSurcharge).times(cessPct).div(100);
  const newTotal = newAfterRebate.plus(newSurcharge).plus(newCess).toDecimalPlaces(0);

  // --- OLD REGIME ---
  const hraExemption = calculateHraExemptionDecimal(
    annualBasic,
    annualHra,
    nonNeg(input.deductions.rentPaidMonthly).times(12),
    input.deductions.isMetroCity,
  );
  const ded80C = Decimal.min(cap80C, nonNeg(input.deductions.section80C));
  const ded80D = Decimal.min(100_000, nonNeg(input.deductions.section80D));
  const ded80CCD1B = Decimal.min(cap80CCD1B, nonNeg(input.deductions.section80CCD1B));
  const ded24b = Decimal.min(cap24b, nonNeg(input.deductions.homeLoanInterest24b));
  const oldNps2 = Decimal.min(nonNeg(input.deductions.employerNps80CCD2), annualBasic.times('0.10'));
  const dedOther = nonNeg(input.deductions.otherDeductions);
  const oldChapterVIA = ded80C
    .plus(ded80D)
    .plus(ded80CCD1B)
    .plus(ded24b)
    .plus(oldNps2)
    .plus(dedOther);

  const oldTaxable = Decimal.max(
    0,
    grossTotalIncome.minus(stdDedOld).minus(hraExemption).minus(oldChapterVIA),
  );
  const oldSlabs = resolveSlabsForFy(referenceData, input.fy, 'old');
  const { totalSlabTax: oldSlabTax, breakdown: oldBreakdown } = computeSlabTaxDecimal(
    oldTaxable,
    oldSlabs,
  );
  const oldRebateLimit = nonNeg(cessCfg.oldRegime87ALimit);
  const oldRebateMax = nonNeg(cessCfg.oldRegimeMaxRebate);
  const oldRebate = oldTaxable.lte(oldRebateLimit)
    ? Decimal.min(oldSlabTax, oldRebateMax)
    : new Decimal(0);
  const oldAfterRebate = Decimal.max(0, oldSlabTax.minus(oldRebate));
  const oldSurchargeRate = resolveSurchargeRatePct(referenceData, input.fy, 'old', oldTaxable);
  const oldSurcharge = oldAfterRebate.times(oldSurchargeRate).div(100);
  const oldCess = oldAfterRebate.plus(oldSurcharge).times(cessPct).div(100);
  const oldTotal = oldAfterRebate.plus(oldSurcharge).plus(oldCess).toDecimalPlaces(0);

  const recommended: 'new' | 'old' = newTotal.lte(oldTotal) ? 'new' : 'old';
  const annualSavings = newTotal.minus(oldTotal).abs();
  const recommendedLiability = recommended === 'new' ? newTotal : oldTotal;

  // Monthly TDS schedule (Apr..Mar)
  const tdsArr = Array.from({ length: 12 }, (_, idx) => nonNeg(input.monthlyTds[idx] ?? 0));
  const totalTds = tdsArr.reduce((acc, v) => acc.plus(v), new Decimal(0));

  // Find last month with TDS > 0 to estimate remaining months for projection
  let lastPaidIdx = -1;
  for (let i = 0; i < 12; i++) {
    if (tdsArr[i].gt(0)) lastPaidIdx = i;
  }
  const remainingMonths = Math.max(1, 11 - lastPaidIdx);
  const remainingLiability = Decimal.max(0, recommendedLiability.minus(totalTds));
  const projectedPerRemainingMonth = remainingLiability.div(remainingMonths).toDecimalPlaces(0);

  let runningTds = new Decimal(0);
  const monthlySchedule: MonthlyTdsRow[] = INDIAN_FY_MONTHS.map((month, idx) => {
    const deducted = tdsArr[idx];
    const projected = idx > lastPaidIdx ? projectedPerRemainingMonth : new Decimal(0);
    runningTds = runningTds.plus(deducted.gt(0) ? deducted : projected);
    const targetCumulative = recommendedLiability.times(idx + 1).div(12).toDecimalPlaces(0);
    return {
      month,
      monthIndex: idx,
      tdsDeducted: deducted.toDecimalPlaces(0).toNumber(),
      projectedTds: projected.toNumber(),
      cumulativeTds: runningTds.toDecimalPlaces(0).toNumber(),
      cumulativeLiabilityTarget: targetCumulative.toNumber(),
    };
  });

  // Indian Advance Tax Schedule (15 Jun 15%, 15 Sep 45%, 15 Dec 75%, 15 Mar 100%)
  const fyStartYear = Number(input.fy.split('-')[0]) || 2026;
  const advanceDates: Array<{ dueDate: string; pct: number }> = [
    { dueDate: `${fyStartYear}-06-15`, pct: 15 },
    { dueDate: `${fyStartYear}-09-15`, pct: 45 },
    { dueDate: `${fyStartYear}-12-15`, pct: 75 },
    { dueDate: `${fyStartYear + 1}-03-15`, pct: 100 },
  ];
  const advanceTaxSchedule: AdvanceTaxInstallment[] = advanceDates.map(({ dueDate, pct }) => {
    const cumulativeTarget = recommendedLiability.times(pct).div(100).toDecimalPlaces(0);
    const netAfterTds = Decimal.max(0, cumulativeTarget.minus(totalTds));
    return {
      dueDate,
      cumulativePct: pct,
      cumulativeTarget: cumulativeTarget.toNumber(),
      netPayableAfterTds: netAfterTds.toNumber(),
    };
  });

  return {
    fy: input.fy,
    verificationNotice:
      referenceData.verificationNotice ??
      'Verify with the Income Tax Department (incometaxindia.gov.in)',
    newRegime: {
      grossSalary: grossSalary.toDecimalPlaces(0).toNumber(),
      otherIncomeTaxable: otherIncomeTaxable.toDecimalPlaces(0).toNumber(),
      grossTotalIncome: grossTotalIncome.toDecimalPlaces(0).toNumber(),
      hraExemption: 0,
      standardDeduction: stdDedNew.toDecimalPlaces(0).toNumber(),
      chapterVIADeductions: newNps2.toDecimalPlaces(0).toNumber(),
      taxableIncome: newTaxable.toDecimalPlaces(0).toNumber(),
      slabTax: newSlabTax.toDecimalPlaces(0).toNumber(),
      rebate87A: newRebate.toDecimalPlaces(0).toNumber(),
      surcharge: newSurcharge.toDecimalPlaces(0).toNumber(),
      healthEducationCess: newCess.toDecimalPlaces(0).toNumber(),
      totalTax: newTotal.toNumber(),
      effectiveRatePct: grossTotalIncome.gt(0)
        ? newTotal.div(grossTotalIncome).times(100).toDecimalPlaces(2).toNumber()
        : 0,
      slabBreakdown: newBreakdown,
    },
    oldRegime: {
      grossSalary: grossSalary.toDecimalPlaces(0).toNumber(),
      otherIncomeTaxable: otherIncomeTaxable.toDecimalPlaces(0).toNumber(),
      grossTotalIncome: grossTotalIncome.toDecimalPlaces(0).toNumber(),
      hraExemption: hraExemption.toDecimalPlaces(0).toNumber(),
      standardDeduction: stdDedOld.toDecimalPlaces(0).toNumber(),
      chapterVIADeductions: oldChapterVIA.toDecimalPlaces(0).toNumber(),
      taxableIncome: oldTaxable.toDecimalPlaces(0).toNumber(),
      slabTax: oldSlabTax.toDecimalPlaces(0).toNumber(),
      rebate87A: oldRebate.toDecimalPlaces(0).toNumber(),
      surcharge: oldSurcharge.toDecimalPlaces(0).toNumber(),
      healthEducationCess: oldCess.toDecimalPlaces(0).toNumber(),
      totalTax: oldTotal.toNumber(),
      effectiveRatePct: grossTotalIncome.gt(0)
        ? oldTotal.div(grossTotalIncome).times(100).toDecimalPlaces(2).toNumber()
        : 0,
      slabBreakdown: oldBreakdown,
    },
    recommended,
    annualSavings: annualSavings.toNumber(),
    totalTdsDeducted: totalTds.toDecimalPlaces(0).toNumber(),
    shortfallOrRefundNew: newTotal.minus(totalTds).toDecimalPlaces(0).toNumber(),
    shortfallOrRefundOld: oldTotal.minus(totalTds).toDecimalPlaces(0).toNumber(),
    recommendedShortfallOrRefund: recommendedLiability.minus(totalTds).toDecimalPlaces(0).toNumber(),
    monthlySchedule,
    advanceTaxSchedule,
  };
}

// =============================================================================
// 2. FD, RD & SIP LADDER + XIRR ENGINE (Decimal math)
// =============================================================================

export type InstrumentKind = 'FD' | 'RD' | 'SIP';
export type CompoundingFreq = 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';

export interface SipNavPoint {
  date: string; // YYYY-MM-DD
  nav: number;
  investedAmount?: number; // Optional override for irregular installment
}

export interface LadderInstrument {
  id: string;
  kind: InstrumentKind;
  institution: string;
  name?: string;
  amount: number; // Principal for FD, monthly installment for RD/SIP
  ratePercent: number;
  compounding: CompoundingFreq;
  startDate: string; // YYYY-MM-DD
  tenureMonths: number;
  endDate?: string; // Optional explicit end/maturity date
  stepUpPercent?: number; // Annual SIP step-up %
  tdsApplicable?: boolean; // 10% TDS if annual FD/RD interest > ₹40,000
  seniorCitizen?: boolean; // ₹50,000 TDS threshold if true
  notes?: string;
  navEntries?: SipNavPoint[]; // Manual NAV points for SIP XIRR calculation
}

export interface LadderProjection {
  invested: number;
  maturityValue: number;
  interestOrGain: number;
  estimatedTds: number;
  postTdsMaturity: number;
  maturityDate: string;
  xirrPct: number | null;
}

const COMPOUNDING_PERIODS: Record<CompoundingFreq, number> = {
  monthly: 12,
  quarterly: 4,
  half_yearly: 2,
  yearly: 1,
};

export function addMonthsIso(startDate: string, months: number): string {
  const d = new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return startDate;
  d.setUTCMonth(d.getUTCMonth() + Math.max(0, Math.round(months)));
  return d.toISOString().slice(0, 10);
}

export function monthsBetweenIso(startDate: string, endDate: string): number {
  const s = new Date(`${startDate}T00:00:00Z`);
  const e = new Date(`${endDate}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 12;
  const diff = (e.getUTCFullYear() - s.getUTCFullYear()) * 12 + (e.getUTCMonth() - s.getUTCMonth());
  return Math.max(1, diff);
}

/**
 * Computes annualized XIRR (%) using Decimal Newton-Raphson on dated cashflows.
 * Negative amounts = investments (outflows); positive amounts = redemptions / current value.
 */
export function calculateXirrDecimal(
  cashflows: Array<{ date: string; amount: number }>,
): number | null {
  if (cashflows.length < 2) return null;
  const parsed = cashflows
    .map((cf) => ({
      ms: new Date(`${cf.date}T00:00:00Z`).getTime(),
      amount: D(cf.amount),
    }))
    .filter((cf) => Number.isFinite(cf.ms) && !cf.amount.isZero())
    .sort((a, b) => a.ms - b.ms);

  if (parsed.length < 2) return null;
  const hasNeg = parsed.some((p) => p.amount.isNegative());
  const hasPos = parsed.some((p) => p.amount.isPositive());
  if (!hasNeg || !hasPos) return null;

  const t0 = parsed[0].ms;
  const dayMs = new Decimal(86_400_000);
  const yearDays = new Decimal(365);
  const years = parsed.map((p) => new Decimal(p.ms - t0).div(dayMs).div(yearDays));
  if (years[years.length - 1].lte(0)) return null;

  let rate = new Decimal('0.12'); // 12% initial guess
  for (let iter = 0; iter < 60; iter++) {
    let npv = new Decimal(0);
    let dNpv = new Decimal(0);
    const base = rate.plus(1);
    if (base.lte('0.0001')) {
      rate = new Decimal('-0.5');
      continue;
    }

    for (let i = 0; i < parsed.length; i++) {
      const t = years[i];
      const cf = parsed[i].amount;
      const denom = base.pow(t);
      npv = npv.plus(cf.div(denom));
      if (!t.isZero()) {
        dNpv = dNpv.minus(cf.times(t).div(denom.times(base)));
      }
    }

    if (npv.abs().lt('0.0001')) {
      return rate.times(100).toDecimalPlaces(2).toNumber();
    }
    if (dNpv.abs().lt('1e-12')) break;

    const nextRate = rate.minus(npv.div(dNpv));
    if (nextRate.lte('-0.99') || nextRate.gt('50')) {
      rate = rate.plus(nextRate.gt('50') ? '0.5' : '-0.2');
      continue;
    }
    if (nextRate.minus(rate).abs().lt('1e-8')) {
      return nextRate.times(100).toDecimalPlaces(2).toNumber();
    }
    rate = nextRate;
  }

  return rate.times(100).toDecimalPlaces(2).toNumber();
}

export function calculateSipXirrFromNavs(
  monthlyAmount: number,
  navEntries: SipNavPoint[],
): number | null {
  if (!navEntries || navEntries.length < 2) return null;
  const sorted = [...navEntries]
    .filter((n) => n.nav > 0 && Boolean(n.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < 2) return null;

  let totalUnits = new Decimal(0);
  const cashflows: Array<{ date: string; amount: number }> = [];

  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i];
    const amt = nonNeg(entry.investedAmount ?? monthlyAmount);
    if (i < sorted.length - 1 || amt.gt(0)) {
      // Treat all entries before last as SIP buy cashflows; last entry can also buy or act as valuation date
      if (i < sorted.length - 1) {
        const units = amt.div(D(entry.nav));
        totalUnits = totalUnits.plus(units);
        cashflows.push({ date: entry.date, amount: amt.neg().toNumber() });
      }
    }
  }

  const latest = sorted[sorted.length - 1];
  const currentValue = totalUnits.times(D(latest.nav));
  if (currentValue.lte(0)) return null;
  cashflows.push({ date: latest.date, amount: currentValue.toDecimalPlaces(2).toNumber() });
  return calculateXirrDecimal(cashflows);
}

export function projectLadderInstrument(item: LadderInstrument): LadderProjection {
  const tenure = item.endDate
    ? monthsBetweenIso(item.startDate, item.endDate)
    : Math.max(1, Math.round(item.tenureMonths || 12));
  const maturityDate = item.endDate || addMonthsIso(item.startDate, tenure);
  const rate = nonNeg(item.ratePercent).div(100);
  const years = new Decimal(tenure).div(12);
  const freq = COMPOUNDING_PERIODS[item.compounding || 'quarterly'] ?? 4;

  let invested = new Decimal(0);
  let maturity = new Decimal(0);

  if (item.kind === 'FD') {
    const principal = nonNeg(item.amount);
    invested = principal;
    // A = P * (1 + r/n)^(n*t)
    const factor = new Decimal(1).plus(rate.div(freq)).pow(years.times(freq));
    maturity = principal.times(factor);
  } else if (item.kind === 'RD') {
    // Indian bank RD: each monthly deposit compounds at chosen frequency (default quarterly)
    const monthly = nonNeg(item.amount);
    invested = monthly.times(tenure);
    let total = new Decimal(0);
    for (let m = 0; m < tenure; m++) {
      const remYears = new Decimal(tenure - m).div(12);
      const fv = monthly.times(new Decimal(1).plus(rate.div(freq)).pow(remYears.times(freq)));
      total = total.plus(fv);
    }
    maturity = total;
  } else {
    // SIP with optional annual step-up %
    const baseMonthly = nonNeg(item.amount);
    const stepUp = nonNeg(item.stepUpPercent ?? 0).div(100);
    const monthlyRate = rate.div(12);
    let totalInvested = new Decimal(0);
    let corpus = new Decimal(0);
    for (let m = 0; m < tenure; m++) {
      const yearIdx = Math.floor(m / 12);
      const installment = baseMonthly.times(new Decimal(1).plus(stepUp).pow(yearIdx));
      totalInvested = totalInvested.plus(installment);
      corpus = corpus.plus(installment).times(new Decimal(1).plus(monthlyRate));
    }
    invested = totalInvested;
    maturity = corpus;
  }

  const gain = Decimal.max(0, maturity.minus(invested));
  let estimatedTds = new Decimal(0);
  if (item.tdsApplicable && (item.kind === 'FD' || item.kind === 'RD')) {
    const annualInterest = years.gt(0) ? gain.div(years) : gain;
    const threshold = new Decimal(item.seniorCitizen ? 50_000 : 40_000);
    if (annualInterest.gt(threshold)) {
      estimatedTds = gain.times('0.10');
    }
  }
  const roundedInvested = invested.toDecimalPlaces(0);
  const roundedMaturity = maturity.toDecimalPlaces(0);
  const roundedGain = Decimal.max(0, roundedMaturity.minus(roundedInvested));
  const roundedTds = estimatedTds.toDecimalPlaces(0);
  const roundedPostTds = Decimal.max(0, roundedMaturity.minus(roundedTds));
  const xirrPct =
    item.kind === 'SIP' && item.navEntries && item.navEntries.length >= 2
      ? calculateSipXirrFromNavs(item.amount, item.navEntries)
      : null;

  return {
    invested: roundedInvested.toNumber(),
    maturityValue: roundedMaturity.toNumber(),
    interestOrGain: roundedGain.toNumber(),
    estimatedTds: roundedTds.toNumber(),
    postTdsMaturity: roundedPostTds.toNumber(),
    maturityDate,
    xirrPct,
  };
}

export interface LadderGapBucket {
  ym: string; // YYYY-MM
  label: string;
  maturityTotal: number;
  count: number;
  isGap: boolean;
}

export function buildLadderGapView(
  instruments: LadderInstrument[],
  startYm?: string,
  horizonMonths = 12,
): LadderGapBucket[] {
  const base = startYm ? new Date(`${startYm}-01T00:00:00Z`) : new Date();
  const buckets = new Map<string, { maturityTotal: Decimal; count: number }>();

  for (const inst of instruments) {
    if (inst.kind === 'SIP') continue;
    const proj = projectLadderInstrument(inst);
    const ym = proj.maturityDate.slice(0, 7);
    const existing = buckets.get(ym) ?? { maturityTotal: new Decimal(0), count: 0 };
    existing.maturityTotal = existing.maturityTotal.plus(proj.maturityValue);
    existing.count += 1;
    buckets.set(ym, existing);
  }

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const result: LadderGapBucket[] = [];
  for (let i = 0; i < horizonMonths; i++) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + i, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const entry = buckets.get(ym);
    result.push({
      ym,
      label: `${monthNames[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(-2)}`,
      maturityTotal: entry ? entry.maturityTotal.toDecimalPlaces(0).toNumber() : 0,
      count: entry ? entry.count : 0,
      isGap: !entry || entry.count === 0,
    });
  }
  return result;
}

// =============================================================================
// 3. PORTFOLIO TRACKER, REBALANCER & AMFI NAV PARSER (Decimal math)
// =============================================================================

export type PortfolioAssetClass = 'Equity' | 'Debt' | 'Gold' | 'International';

export interface PortfolioHoldingItem {
  id: string;
  name: string;
  schemeCode?: string; // Optional AMFI 6-digit Mutual Fund Scheme Code
  assetClass: PortfolioAssetClass;
  units?: number;
  avgBuyPrice?: number;
  currentNav?: number;
  invested: number;
  currentValue: number;
  yearsHeld: number;
  navUpdatedAt?: string;
}

export interface AmfiNavRecord {
  schemeCode: string;
  isinDivPayout: string;
  isinDivReinvest: string;
  schemeName: string;
  nav: number;
  date: string;
}

/**
 * Parses official AMFI India NAVAll.txt feed lines:
 * `Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date`
 */
export function parseAmfiNavText(rawText: string): Map<string, AmfiNavRecord> {
  const map = new Map<string, AmfiNavRecord>();
  if (!rawText) return map;
  const lines = rawText.split(/\r?\n/);
  for (const line of lines) {
    if (!line || !line.includes(';')) continue;
    const parts = line.split(';');
    if (parts.length < 6) continue;
    const schemeCode = parts[0].trim();
    if (!/^\d{4,8}$/.test(schemeCode)) continue;
    const navStr = parts[4].trim();
    const nav = Number(navStr);
    if (!Number.isFinite(nav) || nav <= 0) continue;
    map.set(schemeCode, {
      schemeCode,
      isinDivPayout: parts[1].trim(),
      isinDivReinvest: parts[2].trim(),
      schemeName: parts[3].trim(),
      nav,
      date: parts[5].trim(),
    });
  }
  return map;
}

export interface RebalanceRow {
  assetClass: PortfolioAssetClass;
  actualValue: number;
  actualPct: number;
  targetPct: number;
  driftPct: number;
  actionAmount: number; // positive = Buy, negative = Trim
  needsRebalance: boolean;
}

export function evaluatePortfolioDecimal(
  holdings: PortfolioHoldingItem[],
  targets: Record<PortfolioAssetClass, number>,
  driftThresholdPct = 5,
) {
  const classes: PortfolioAssetClass[] = ['Equity', 'Debt', 'Gold', 'International'];
  let totalInvested = new Decimal(0);
  let totalCurrent = new Decimal(0);

  const enriched = holdings.map((h) => {
    const invested =
      h.units && h.avgBuyPrice
        ? nonNeg(h.units).times(nonNeg(h.avgBuyPrice))
        : nonNeg(h.invested);
    const current =
      h.units && h.currentNav
        ? nonNeg(h.units).times(nonNeg(h.currentNav))
        : nonNeg(h.currentValue);
    const gain = current.minus(invested);
    const absReturnPct = invested.gt(0) ? gain.div(invested).times(100) : new Decimal(0);
    const cagrPct =
      invested.gt(0) && h.yearsHeld > 0 && current.gt(0)
        ? current.div(invested).pow(new Decimal(1).div(D(h.yearsHeld))).minus(1).times(100)
        : new Decimal(0);

    totalInvested = totalInvested.plus(invested);
    totalCurrent = totalCurrent.plus(current);

    return {
      ...h,
      computedInvested: invested.toDecimalPlaces(2).toNumber(),
      computedCurrent: current.toDecimalPlaces(2).toNumber(),
      gain: gain.toDecimalPlaces(2).toNumber(),
      absReturnPct: absReturnPct.toDecimalPlaces(2).toNumber(),
      cagrPct: cagrPct.toDecimalPlaces(2).toNumber(),
    };
  });

  const totalGain = totalCurrent.minus(totalInvested);
  const absReturnPct = totalInvested.gt(0) ? totalGain.div(totalInvested).times(100) : new Decimal(0);
  const threshold = nonNeg(driftThresholdPct);

  const allocation: RebalanceRow[] = classes.map((cls) => {
    const actualVal = enriched
      .filter((h) => h.assetClass === cls)
      .reduce((acc, h) => acc.plus(D(h.computedCurrent)), new Decimal(0));
    const actualPct = totalCurrent.gt(0) ? actualVal.div(totalCurrent).times(100) : new Decimal(0);
    const targetPct = nonNeg(targets[cls] ?? 0);
    const drift = actualPct.minus(targetPct);
    const actionAmt = targetPct.div(100).times(totalCurrent).minus(actualVal);

    return {
      assetClass: cls,
      actualValue: actualVal.toDecimalPlaces(2).toNumber(),
      actualPct: actualPct.toDecimalPlaces(2).toNumber(),
      targetPct: targetPct.toNumber(),
      driftPct: drift.toDecimalPlaces(2).toNumber(),
      actionAmount: actionAmt.toDecimalPlaces(0).toNumber(),
      needsRebalance: drift.abs().gte(threshold),
    };
  });

  return {
    holdings: enriched,
    totalInvested: totalInvested.toDecimalPlaces(2).toNumber(),
    totalCurrent: totalCurrent.toDecimalPlaces(2).toNumber(),
    totalGain: totalGain.toDecimalPlaces(2).toNumber(),
    absReturnPct: absReturnPct.toDecimalPlaces(2).toNumber(),
    allocation,
    driftingClasses: allocation.filter((a) => a.needsRebalance),
  };
}

// =============================================================================
// 4. CREDIT CARD OPTIMIZER (Strictly Last 4 Digits Only — Never PAN / CVV)
// =============================================================================

export type CardSpendCategory =
  | 'Online'
  | 'Dining'
  | 'Travel'
  | 'Utilities'
  | 'UPI'
  | 'Fuel'
  | 'Groceries'
  | 'General';

export interface CardRewardRule {
  ratePct: number;
  monthlyCapInr?: number | null; // Optional max reward ₹ per month for this category
  excluded?: boolean;
}

export interface CreditCardRecord {
  id: string;
  name: string;
  issuer: string;
  network?: 'Visa' | 'Mastercard' | 'RuPay' | 'Amex' | 'Diners';
  last4: string; // STRICTLY 4 digits max
  billingDay?: number;
  dueDay: number;
  annualFee?: number;
  feeWaiverTarget?: number;
  ytdSpend?: number;
  currentBill: number;
  pointsBalance: number;
  pointValueInr: number;
  rates: Record<string, number>;
  rules?: Partial<Record<CardSpendCategory, CardRewardRule>>;
}

/**
 * Security helper: guarantees only the last 4 numeric digits are stored —
 * rejects or strips any full PAN (13-19 digits) or CVV patterns.
 */
export function sanitizeLast4Digits(raw: string): { last4: string; rejectedFullPan: boolean } {
  const digits = raw.replace(/\D/g, '');
  if (digits.length > 4) {
    return { last4: digits.slice(-4), rejectedFullPan: true };
  }
  return { last4: digits.slice(0, 4), rejectedFullPan: false };
}

export interface RankedCardOption {
  card: CreditCardRecord;
  baseRatePct: number;
  effectiveRatePct: number;
  estimatedRewardInr: number;
  capHit: boolean;
  excluded: boolean;
  feeWaiverRemainingInr: number;
}

export function rankCardsForSpendDecimal(
  cards: CreditCardRecord[],
  category: CardSpendCategory,
  spendAmountInr: number,
): RankedCardOption[] {
  const spend = nonNeg(spendAmountInr);

  return cards
    .map((card) => {
      const rule = card.rules?.[category];
      const excluded = Boolean(rule?.excluded);
      const baseRate = excluded ? new Decimal(0) : nonNeg(rule?.ratePct ?? card.rates[category] ?? 0);
      let reward = spend.times(baseRate).div(100);
      let capHit = false;
      if (rule?.monthlyCapInr && rule.monthlyCapInr > 0) {
        const cap = nonNeg(rule.monthlyCapInr);
        if (reward.gt(cap)) {
          reward = cap;
          capHit = true;
        }
      }
      const effectiveRate = spend.gt(0) ? reward.div(spend).times(100) : baseRate;
      const waiverTarget = nonNeg(card.feeWaiverTarget ?? 0);
      const ytd = nonNeg(card.ytdSpend ?? 0);
      const waiverRemaining = waiverTarget.gt(0) ? Decimal.max(0, waiverTarget.minus(ytd)) : new Decimal(0);

      return {
        card,
        baseRatePct: baseRate.toDecimalPlaces(2).toNumber(),
        effectiveRatePct: effectiveRate.toDecimalPlaces(2).toNumber(),
        estimatedRewardInr: reward.toDecimalPlaces(2).toNumber(),
        capHit,
        excluded,
        feeWaiverRemainingInr: waiverRemaining.toDecimalPlaces(0).toNumber(),
      };
    })
    .sort((a, b) => {
      if (b.estimatedRewardInr !== a.estimatedRewardInr) {
        return b.estimatedRewardInr - a.estimatedRewardInr;
      }
      return b.effectiveRatePct - a.effectiveRatePct;
    });
}

// =============================================================================
// 5. SUBSCRIPTIONS, UTILITY SLABS, 6-MONTH SPIKE & PASTE-TEXT PARSER
// =============================================================================

export interface UtilityTariffSlab {
  upToUnits: number | null; // cumulative upper bound e.g. 100, 200, 400, null (above)
  ratePerUnit: number;
}

export const DEFAULT_INDIA_ELECTRICITY_SLABS: UtilityTariffSlab[] = [
  { upToUnits: 100, ratePerUnit: 4.5 },
  { upToUnits: 200, ratePerUnit: 6.5 },
  { upToUnits: 400, ratePerUnit: 8.0 },
  { upToUnits: null, ratePerUnit: 9.5 },
];

export function estimateUtilitySlabBillDecimal(
  units: number,
  slabs: UtilityTariffSlab[] = DEFAULT_INDIA_ELECTRICITY_SLABS,
  fixedChargeInr = 150,
): { energyCharge: number; fixedCharge: number; totalBill: number; avgRatePerUnit: number } {
  const totalUnits = nonNeg(units);
  let energy = new Decimal(0);
  let prev = new Decimal(0);

  for (const slab of slabs) {
    if (totalUnits.lte(prev)) break;
    const upper = slab.upToUnits === null ? totalUnits : nonNeg(slab.upToUnits);
    const chunk = Decimal.max(0, Decimal.min(totalUnits, upper).minus(prev));
    energy = energy.plus(chunk.times(nonNeg(slab.ratePerUnit)));
    prev = upper;
  }

  const fixed = nonNeg(fixedChargeInr);
  const total = energy.plus(fixed);
  const avg = totalUnits.gt(0) ? total.div(totalUnits) : new Decimal(0);

  return {
    energyCharge: energy.toDecimalPlaces(2).toNumber(),
    fixedCharge: fixed.toDecimalPlaces(2).toNumber(),
    totalBill: total.toDecimalPlaces(2).toNumber(),
    avgRatePerUnit: avg.toDecimalPlaces(2).toNumber(),
  };
}

export interface UtilitySeriesEntry {
  id: string;
  utility: 'Electricity' | 'Water' | 'PNG Gas';
  date: string;
  reading: number;
  billAmount: number;
}

export interface AnalyzedUtilityReading extends UtilitySeriesEntry {
  usage: number;
  perUnit: number;
  trailing6MonthAvg: number;
  spikePct: number;
  isSpike: boolean; // >= 25% above trailing 6-month average
}

export function analyzeUtilityReadingsDecimal(
  readings: UtilitySeriesEntry[],
  utility: UtilitySeriesEntry['utility'],
): AnalyzedUtilityReading[] {
  const sorted = readings
    .filter((r) => r.utility === utility)
    .sort((a, b) => a.date.localeCompare(b.date));

  const out: AnalyzedUtilityReading[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const prev = i > 0 ? sorted[i - 1] : null;
    const usage = prev ? Decimal.max(0, D(sorted[i].reading).minus(D(prev.reading))) : new Decimal(0);

    // Trailing up to 6 prior usage periods
    const prior = out
      .slice(Math.max(0, out.length - 6))
      .map((x) => D(x.usage))
      .filter((u) => u.gt(0));
    const avg =
      prior.length > 0
        ? prior.reduce((acc, u) => acc.plus(u), new Decimal(0)).div(prior.length)
        : new Decimal(0);

    const spikePct = avg.gt(0) ? usage.minus(avg).div(avg).times(100) : new Decimal(0);
    const isSpike = avg.gt(0) && spikePct.gte(25);
    const perUnit = usage.gt(0) ? D(sorted[i].billAmount).div(usage) : new Decimal(0);

    out.push({
      ...sorted[i],
      usage: usage.toDecimalPlaces(2).toNumber(),
      perUnit: perUnit.toDecimalPlaces(2).toNumber(),
      trailing6MonthAvg: avg.toDecimalPlaces(2).toNumber(),
      spikePct: spikePct.toDecimalPlaces(1).toNumber(),
      isSpike,
    });
  }
  return out;
}

export interface ParsedBillTextCandidate {
  kind: 'subscription' | 'utility' | 'card_bill';
  merchant: string;
  amount: number;
  date: string;
  cycle: 'Monthly' | 'Quarterly' | 'Yearly';
  paymentMethod: 'UPI AutoPay' | 'Credit Card' | 'Debit Card' | 'NetBanking';
  utilityType?: 'Electricity' | 'Water' | 'PNG Gas';
  unitsDetected?: number;
  confidence: 'high' | 'medium';
}

/**
 * Pure parser for pasted Indian bank SMS / UPI AutoPay / utility billing emails.
 * Returns a candidate for explicit user review before saving.
 */
export function parseBillOrSmsText(rawText: string): ParsedBillTextCandidate | null {
  const text = rawText.trim();
  if (!text) return null;

  const amtMatch = text.match(/(?:₹|Rs\.?|INR)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);
  const amount = amtMatch ? D(amtMatch[1].replace(/,/g, '')).toDecimalPlaces(2).toNumber() : 0;

  let kind: ParsedBillTextCandidate['kind'] = 'subscription';
  let utilityType: ParsedBillTextCandidate['utilityType'];
  if (/\b(bescom|bses|tata\s*power|msedcl|cesc|tangedco|electricity|kwh|power\s*bill|eb\s*bill)\b/i.test(text)) {
    kind = 'utility';
    utilityType = 'Electricity';
  } else if (/\b(igl|mgl|adani\s*gas|png|piped\s*gas|scm)\b/i.test(text)) {
    kind = 'utility';
    utilityType = 'PNG Gas';
  } else if (/\b(bwssb|jal\s*board|water\s*bill|kl)\b/i.test(text)) {
    kind = 'utility';
    utilityType = 'Water';
  } else if (/\b(credit\s*card\s*statement|min\s*due|total\s*due|card\s*ending)\b/i.test(text)) {
    kind = 'card_bill';
  }

  let cycle: ParsedBillTextCandidate['cycle'] = 'Monthly';
  if (/\b(annual|yearly|12\s*months)\b/i.test(text)) cycle = 'Yearly';
  else if (/\b(quarter|quarterly|3\s*months)\b/i.test(text)) cycle = 'Quarterly';

  let paymentMethod: ParsedBillTextCandidate['paymentMethod'] = 'UPI AutoPay';
  if (/credit\s*card|cc\s*ending/i.test(text)) paymentMethod = 'Credit Card';
  else if (/debit\s*card/i.test(text)) paymentMethod = 'Debit Card';
  else if (/netbanking|nach|ecs/i.test(text)) paymentMethod = 'NetBanking';

  let merchant = utilityType ? `${utilityType} Bill` : 'Recurring Bill';
  const patterns = [
    /(?:towards|for|to|at|merchant|from)\s+([A-Z][A-Za-z0-9 &.+_-]{2,36})/i,
    /([A-Za-z0-9 ._-]{3,28})\s+(?:subscription|plan|membership|autopay|mandate|bill)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      merchant = m[1].replace(/\s+(on|via|from|using|dated|for|is|due).*$/i, '').trim();
      break;
    }
  }

  let date = new Date().toISOString().slice(0, 10);
  const isoMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  const dmyMatch = text.match(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/);
  if (isoMatch) {
    date = isoMatch[1];
  } else if (dmyMatch) {
    date = `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }

  const unitMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:kwh|units|scm|kl)\b/i);
  const unitsDetected = unitMatch ? Number(unitMatch[1]) : undefined;

  if (amount <= 0 && merchant === 'Recurring Bill') return null;

  return {
    kind,
    merchant,
    amount,
    date,
    cycle,
    paymentMethod,
    utilityType,
    unitsDetected,
    confidence: amount > 0 && merchant !== 'Recurring Bill' ? 'high' : 'medium',
  };
}

// =============================================================================
// 6. EXPENSE SPLITTER ENGINE (Equal / Exact / Percent / Shares + UPI Link)
// =============================================================================

export type SplitMode = 'equal' | 'exact' | 'percent' | 'shares' | 'settlement';
export type ExpenseCurrency = 'INR' | 'USD' | 'EUR' | 'GBP' | 'SGD' | 'AED';

export interface SplitExpenseItem {
  id: string;
  description: string;
  paidBy: string;
  amount: number;
  currency: ExpenseCurrency;
  fxToInr: number;
  splitMode: SplitMode;
  participants: string[];
  /** For exact (INR or expense currency), percent (0..100), or shares (weight) */
  allocations?: Record<string, number>;
  date: string;
}

export interface SettlementTransfer {
  from: string;
  to: string;
  amountInr: number;
  upiLink: string | null;
  plainText: string;
}

export function computeSplitSharesDecimal(expense: SplitExpenseItem): Record<string, Decimal> {
  const totalInr = nonNeg(expense.amount).times(nonNeg(expense.fxToInr || 1));
  const shares: Record<string, Decimal> = {};
  const participants = expense.participants.filter(Boolean);
  if (participants.length === 0 || totalInr.lte(0)) return shares;

  if (expense.splitMode === 'settlement') {
    const recipient = participants[0];
    shares[recipient] = totalInr;
    return shares;
  }

  if (expense.splitMode === 'exact' && expense.allocations) {
    const fx = nonNeg(expense.fxToInr || 1);
    for (const p of participants) {
      shares[p] = nonNeg(expense.allocations[p] ?? 0).times(fx);
    }
    return shares;
  }

  if (expense.splitMode === 'percent' && expense.allocations) {
    for (const p of participants) {
      const pct = nonNeg(expense.allocations[p] ?? 0);
      shares[p] = totalInr.times(pct).div(100);
    }
    return shares;
  }

  if (expense.splitMode === 'shares' && expense.allocations) {
    const totalWeight = participants.reduce(
      (acc, p) => acc.plus(nonNeg(expense.allocations?.[p] ?? 0)),
      new Decimal(0),
    );
    if (totalWeight.gt(0)) {
      for (const p of participants) {
        const w = nonNeg(expense.allocations[p] ?? 0);
        shares[p] = totalInr.times(w).div(totalWeight);
      }
      return shares;
    }
  }

  // Default: equal split
  const equalShare = totalInr.div(participants.length);
  for (const p of participants) {
    shares[p] = equalShare;
  }
  return shares;
}

export function buildUpiPaymentLink(params: {
  payeeVpa?: string;
  payeeName: string;
  amountInr: number;
  note: string;
}): string | null {
  const vpa = (params.payeeVpa || '').trim();
  if (!vpa || !vpa.includes('@') || params.amountInr <= 0) return null;
  const qs = new URLSearchParams({
    pa: vpa,
    pn: params.payeeName,
    am: D(params.amountInr).toDecimalPlaces(2).toFixed(2),
    cu: 'INR',
    tn: params.note.slice(0, 60),
  });
  return `upi://pay?${qs.toString()}`;
}

export function computeGroupSettlementsDecimal(
  members: string[],
  expenses: SplitExpenseItem[],
  upiByMember: Record<string, string> = {},
  groupName = 'Shared Expenses',
): {
  balances: Record<string, number>;
  transfers: SettlementTransfer[];
  totalSpendInr: number;
  shareableSummary: string;
} {
  const balMap: Record<string, Decimal> = {};
  for (const m of members) balMap[m] = new Decimal(0);

  let totalSpend = new Decimal(0);
  for (const exp of expenses) {
    const totalInr = nonNeg(exp.amount).times(nonNeg(exp.fxToInr || 1));
    if (exp.splitMode !== 'settlement') {
      totalSpend = totalSpend.plus(totalInr);
    }
    if (!balMap[exp.paidBy]) balMap[exp.paidBy] = new Decimal(0);
    balMap[exp.paidBy] = balMap[exp.paidBy].plus(totalInr);

    const splits = computeSplitSharesDecimal(exp);
    for (const [person, owed] of Object.entries(splits)) {
      if (!balMap[person]) balMap[person] = new Decimal(0);
      balMap[person] = balMap[person].minus(owed);
    }
  }

  const balances: Record<string, number> = {};
  for (const [name, val] of Object.entries(balMap)) {
    balances[name] = val.toDecimalPlaces(2).toNumber();
  }

  const debtors = Object.entries(balMap)
    .filter(([, v]) => v.lt('-0.5'))
    .map(([name, v]) => ({ name, amt: v.neg() }))
    .sort((a, b) => b.amt.comparedTo(a.amt));

  const creditors = Object.entries(balMap)
    .filter(([, v]) => v.gt('0.5'))
    .map(([name, v]) => ({ name, amt: v }))
    .sort((a, b) => b.amt.comparedTo(a.amt));

  const transfers: SettlementTransfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const pay = Decimal.min(debtors[i].amt, creditors[j].amt);
    const roundedInr = pay.toDecimalPlaces(2).toNumber();
    const from = debtors[i].name;
    const to = creditors[j].name;
    const upiLink = buildUpiPaymentLink({
      payeeVpa: upiByMember[to],
      payeeName: to,
      amountInr: roundedInr,
      note: `${groupName}: ${from} to ${to}`,
    });
    const plainText = `${from} pays ${to} ₹${roundedInr.toLocaleString('en-IN')}${
      upiByMember[to] ? ` (UPI: ${upiByMember[to]})` : ''
    }`;
    transfers.push({ from, to, amountInr: roundedInr, upiLink, plainText });

    debtors[i].amt = debtors[i].amt.minus(pay);
    creditors[j].amt = creditors[j].amt.minus(pay);
    if (debtors[i].amt.lt('0.5')) i++;
    if (creditors[j].amt.lt('0.5')) j++;
  }

  const summaryLines = [
    `Expense Summary — ${groupName}`,
    `Total Group Spend: ₹${totalSpend.toDecimalPlaces(2).toNumber().toLocaleString('en-IN')}`,
    '',
    'Minimal Settlement Transfers:',
    ...(transfers.length > 0
      ? transfers.map((t, idx) => `${idx + 1}. ${t.plainText}`)
      : ['Everyone is settled up!']),
  ];

  return {
    balances,
    transfers,
    totalSpendInr: totalSpend.toDecimalPlaces(2).toNumber(),
    shareableSummary: summaryLines.join('\n'),
  };
}

// =============================================================================
// 7. INVESTMENT GOAL SIP & PORTFOLIO XIRR HELPERS (Decimal precision)
// =============================================================================

export interface GoalSipCalculation {
  monthsRemaining: number;
  projectedExistingValue: number;
  shortfallAmount: number;
  requiredMonthlySip: number;
  progressPct: number;
}

/**
 * Computes future value of current corpus and required monthly SIP (ordinary annuity)
 * to achieve `targetAmount` by `targetDate` assuming `expectedAnnualReturnPct`.
 */
export function calculateGoalSipRequirementDecimal(params: {
  targetAmount: number;
  currentFundedAmount: number;
  targetDate?: string | null;
  expectedAnnualReturnPct?: number;
  nowIso?: string;
}): GoalSipCalculation {
  const target = nonNeg(params.targetAmount);
  const funded = nonNeg(params.currentFundedAmount);
  const annualRate = nonNeg(params.expectedAnnualReturnPct ?? 12).div(100);
  const monthlyRate = annualRate.div(12);

  const nowStr = (params.nowIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  let monthsRemaining = 12;
  if (params.targetDate) {
    const s = new Date(`${nowStr}T00:00:00Z`);
    const e = new Date(`${params.targetDate.slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(s.getTime()) && Number.isFinite(e.getTime())) {
      const diffMonths =
        (e.getUTCFullYear() - s.getUTCFullYear()) * 12 +
        (e.getUTCMonth() - s.getUTCMonth()) +
        (e.getUTCDate() > s.getUTCDate() ? 1 : 0);
      monthsRemaining = Math.max(0, diffMonths);
    }
  }

  const progressPct = target.gt(0)
    ? Decimal.min(100, funded.div(target).times(100)).toDecimalPlaces(1).toNumber()
    : 0;

  if (monthsRemaining <= 0) {
    const shortfall = Decimal.max(0, target.minus(funded));
    return {
      monthsRemaining: 0,
      projectedExistingValue: funded.toDecimalPlaces(0).toNumber(),
      shortfallAmount: shortfall.toDecimalPlaces(0).toNumber(),
      requiredMonthlySip: shortfall.toDecimalPlaces(0).toNumber(),
      progressPct,
    };
  }

  const growthFactor = new Decimal(1).plus(monthlyRate).pow(monthsRemaining);
  const projectedExisting = funded.times(growthFactor);
  const shortfall = Decimal.max(0, target.minus(projectedExisting));

  let reqSip = new Decimal(0);
  if (shortfall.gt(0)) {
    if (monthlyRate.lte(0)) {
      reqSip = shortfall.div(monthsRemaining);
    } else {
      // FV = P * [((1+r)^n - 1) / r] * (1+r) -> P = FV / ((((1+r)^n - 1)/r) * (1+r))
      const annuityFactor = growthFactor.minus(1).div(monthlyRate).times(new Decimal(1).plus(monthlyRate));
      reqSip = annuityFactor.gt(0) ? shortfall.div(annuityFactor) : shortfall.div(monthsRemaining);
    }
  }

  return {
    monthsRemaining,
    projectedExistingValue: projectedExisting.toDecimalPlaces(0).toNumber(),
    shortfallAmount: shortfall.toDecimalPlaces(0).toNumber(),
    requiredMonthlySip: reqSip.toDecimalPlaces(0).toNumber(),
    progressPct,
  };
}
