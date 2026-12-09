// India Income Tax Calculator (FY 2025-26 / FY 2026-27 — Union Budget 2025 New Regime Slabs & Old Regime)

export interface TaxInput {
  basicSalary: number;
  hraReceived: number;
  specialAllowance: number;
  bonusAndOther: number;
  rentPaidAnnual: number;
  isMetroCity: boolean; // Delhi, Mumbai, Kolkata, Chennai -> 50% of basic; else 40%
  employerNps80CCD2: number; // Allowed in both regimes (up to 14% new / 10% old)
  section80C: number; // Cap ₹1,50,000
  section80D: number; // Health insurance (up to ₹75k/₹1L)
  section80CCD1B: number; // Self NPS cap ₹50,000
  homeLoanInterest24b: number; // Cap ₹2,00,000 self-occupied
  otherDeductions: number; // 80E, 80G, 80TTA
  tdsAlreadyPaid: number;
  monthsRemaining: number;
}

export interface RegimeBreakdown {
  grossSalary: number;
  hraExemption: number;
  standardDeduction: number;
  chapterVIADeductions: number;
  taxableIncome: number;
  slabTax: number;
  rebate87A: number;
  surcharge: number;
  healthEducationCess: number;
  totalTax: number;
  effectiveRate: number;
  monthlyTds: number;
}

export interface TaxComparisonResult {
  newRegime: RegimeBreakdown;
  oldRegime: RegimeBreakdown;
  recommended: 'new' | 'old';
  annualSavings: number;
}

export function calculateHraExemption(
  basic: number,
  hraReceived: number,
  rentPaidAnnual: number,
  isMetro: boolean,
): number {
  if (hraReceived <= 0 || rentPaidAnnual <= 0 || basic <= 0) return 0;
  const rentMinus10Percent = Math.max(0, rentPaidAnnual - 0.1 * basic);
  const metroCap = (isMetro ? 0.5 : 0.4) * basic;
  return Math.max(0, Math.min(hraReceived, rentMinus10Percent, metroCap));
}

function computeSurcharge(taxableIncome: number, baseTax: number, isNewRegime: boolean): number {
  if (taxableIncome <= 5_000_000) return 0;
  let rate = 0;
  if (taxableIncome <= 10_000_000) rate = 0.1;
  else if (taxableIncome <= 20_000_000) rate = 0.15;
  else if (taxableIncome <= 50_000_000) rate = 0.25;
  else rate = isNewRegime ? 0.25 : 0.37;
  return baseTax * rate;
}

function computeNewRegimeSlabTax(taxableIncome: number): number {
  // FY 2025-26 / 2026-27 New Regime Slabs:
  // 0-4L: 0%, 4-8L: 5%, 8-12L: 10%, 12-16L: 15%, 16-20L: 20%, 20-24L: 25%, >24L: 30%
  const slabs: [number, number][] = [
    [400_000, 0],
    [800_000, 0.05],
    [1_200_000, 0.1],
    [1_600_000, 0.15],
    [2_000_000, 0.2],
    [2_400_000, 0.25],
    [Infinity, 0.3],
  ];
  let tax = 0;
  let prev = 0;
  for (const [limit, rate] of slabs) {
    if (taxableIncome <= prev) break;
    const chunk = Math.min(taxableIncome, limit) - prev;
    tax += chunk * rate;
    prev = limit;
  }
  return tax;
}

function computeOldRegimeSlabTax(taxableIncome: number): number {
  // Old Regime (<60 yrs): 0-2.5L: 0%, 2.5-5L: 5%, 5-10L: 20%, >10L: 30%
  const slabs: [number, number][] = [
    [250_000, 0],
    [500_000, 0.05],
    [1_000_000, 0.2],
    [Infinity, 0.3],
  ];
  let tax = 0;
  let prev = 0;
  for (const [limit, rate] of slabs) {
    if (taxableIncome <= prev) break;
    const chunk = Math.min(taxableIncome, limit) - prev;
    tax += chunk * rate;
    prev = limit;
  }
  return tax;
}

export function calculateIndiaTax(input: TaxInput): TaxComparisonResult {
  const grossSalary =
    Math.max(0, input.basicSalary) +
    Math.max(0, input.hraReceived) +
    Math.max(0, input.specialAllowance) +
    Math.max(0, input.bonusAndOther);

  const months = Math.max(1, Math.min(12, Math.round(input.monthsRemaining || 12)));
  const paid = Math.max(0, input.tdsAlreadyPaid || 0);

  // --- NEW REGIME ---
  const newStdDed = Math.min(75_000, grossSalary);
  const newNps2 = Math.min(Math.max(0, input.employerNps80CCD2), input.basicSalary * 0.14);
  const newTaxable = Math.max(0, grossSalary - newStdDed - newNps2);
  let newSlabTax = computeNewRegimeSlabTax(newTaxable);

  // Section 87A rebate under New Regime up to ₹12,00,000 taxable income (with marginal relief just above ₹12L)
  let newRebate = 0;
  if (newTaxable <= 1_200_000) {
    newRebate = newSlabTax;
  } else {
    const excessOver12L = newTaxable - 1_200_000;
    if (newSlabTax > excessOver12L) {
      newRebate = newSlabTax - excessOver12L;
    }
  }
  const newAfterRebate = Math.max(0, newSlabTax - newRebate);
  const newSurcharge = computeSurcharge(newTaxable, newAfterRebate, true);
  const newCess = (newAfterRebate + newSurcharge) * 0.04;
  const newTotal = Math.round(newAfterRebate + newSurcharge + newCess);

  // --- OLD REGIME ---
  const oldStdDed = Math.min(50_000, grossSalary);
  const hraExemption = calculateHraExemption(
    input.basicSalary,
    input.hraReceived,
    input.rentPaidAnnual,
    input.isMetroCity,
  );
  const ded80C = Math.min(150_000, Math.max(0, input.section80C));
  const ded80D = Math.min(100_000, Math.max(0, input.section80D));
  const ded80CCD1B = Math.min(50_000, Math.max(0, input.section80CCD1B));
  const ded24b = Math.min(200_000, Math.max(0, input.homeLoanInterest24b));
  const oldNps2 = Math.min(Math.max(0, input.employerNps80CCD2), input.basicSalary * 0.1);
  const dedOther = Math.max(0, input.otherDeductions);
  const totalOldChapterVIA = ded80C + ded80D + ded80CCD1B + ded24b + oldNps2 + dedOther;

  const oldTaxable = Math.max(0, grossSalary - oldStdDed - hraExemption - totalOldChapterVIA);
  const oldSlabTax = computeOldRegimeSlabTax(oldTaxable);
  const oldRebate = oldTaxable <= 500_000 ? Math.min(12_500, oldSlabTax) : 0;
  const oldAfterRebate = Math.max(0, oldSlabTax - oldRebate);
  const oldSurcharge = computeSurcharge(oldTaxable, oldAfterRebate, false);
  const oldCess = (oldAfterRebate + oldSurcharge) * 0.04;
  const oldTotal = Math.round(oldAfterRebate + oldSurcharge + oldCess);

  const recommended: 'new' | 'old' = newTotal <= oldTotal ? 'new' : 'old';
  const annualSavings = Math.abs(newTotal - oldTotal);

  return {
    newRegime: {
      grossSalary,
      hraExemption: 0,
      standardDeduction: newStdDed,
      chapterVIADeductions: newNps2,
      taxableIncome: newTaxable,
      slabTax: Math.round(newSlabTax),
      rebate87A: Math.round(newRebate),
      surcharge: Math.round(newSurcharge),
      healthEducationCess: Math.round(newCess),
      totalTax: newTotal,
      effectiveRate: grossSalary > 0 ? (newTotal / grossSalary) * 100 : 0,
      monthlyTds: Math.max(0, Math.round((newTotal - paid) / months)),
    },
    oldRegime: {
      grossSalary,
      hraExemption: Math.round(hraExemption),
      standardDeduction: oldStdDed,
      chapterVIADeductions: Math.round(totalOldChapterVIA),
      taxableIncome: oldTaxable,
      slabTax: Math.round(oldSlabTax),
      rebate87A: Math.round(oldRebate),
      surcharge: Math.round(oldSurcharge),
      healthEducationCess: Math.round(oldCess),
      totalTax: oldTotal,
      effectiveRate: grossSalary > 0 ? (oldTotal / grossSalary) * 100 : 0,
      monthlyTds: Math.max(0, Math.round((oldTotal - paid) / months)),
    },
    recommended,
    annualSavings,
  };
}
