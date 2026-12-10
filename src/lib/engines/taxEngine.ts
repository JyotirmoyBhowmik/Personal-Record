// India Income Tax Calculator (Decimal-backed wrapper preserving legacy TaxInput contract)
import { DEFAULT_REFERENCE_DATA, type ReferenceDataConfig } from '../admin-types';
import {
  calculateHraExemptionDecimal,
  calculateIndiaTaxFull,
  type FullTaxProfileInput,
} from './moneyCalculators';

export interface TaxInput {
  basicSalary: number;
  hraReceived: number;
  specialAllowance: number;
  bonusAndOther: number;
  rentPaidAnnual: number;
  isMetroCity: boolean;
  employerNps80CCD2: number;
  section80C: number;
  section80D: number;
  section80CCD1B: number;
  homeLoanInterest24b: number;
  otherDeductions: number;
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
  return calculateHraExemptionDecimal(basic, hraReceived, rentPaidAnnual, isMetro)
    .toDecimalPlaces(2)
    .toNumber();
}

export function calculateIndiaTax(
  input: TaxInput,
  referenceData: ReferenceDataConfig = DEFAULT_REFERENCE_DATA,
  fy = '2025-26',
): TaxComparisonResult {
  const fullInput: FullTaxProfileInput = {
    fy,
    salary: {
      basic: Math.max(0, input.basicSalary) / 12,
      hra: Math.max(0, input.hraReceived) / 12,
      specialAllowance: Math.max(0, input.specialAllowance) / 12,
      ltaAnnual: 0,
      bonusAnnual: Math.max(0, input.bonusAndOther),
      employerPfMonthly: 0,
      otherAllowancesMonthly: 0,
    },
    monthlyTds: [Math.max(0, input.tdsAlreadyPaid || 0), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    otherIncome: {
      interestIncome: 0,
      rentalIncomeAnnual: 0,
      stcgEquity: 0,
      ltcgEquity: 0,
    },
    deductions: {
      rentPaidMonthly: Math.max(0, input.rentPaidAnnual) / 12,
      isMetroCity: input.isMetroCity,
      section80C: input.section80C,
      section80D: input.section80D,
      section80CCD1B: input.section80CCD1B,
      employerNps80CCD2: input.employerNps80CCD2,
      homeLoanInterest24b: input.homeLoanInterest24b,
      otherDeductions: input.otherDeductions,
    },
    checklist: [],
  };

  const res = calculateIndiaTaxFull(fullInput, referenceData);
  const months = Math.max(1, Math.min(12, Math.round(input.monthsRemaining || 12)));
  const paid = Math.max(0, input.tdsAlreadyPaid || 0);

  return {
    newRegime: {
      grossSalary: res.newRegime.grossSalary,
      hraExemption: res.newRegime.hraExemption,
      standardDeduction: res.newRegime.standardDeduction,
      chapterVIADeductions: res.newRegime.chapterVIADeductions,
      taxableIncome: res.newRegime.taxableIncome,
      slabTax: res.newRegime.slabTax,
      rebate87A: res.newRegime.rebate87A,
      surcharge: res.newRegime.surcharge,
      healthEducationCess: res.newRegime.healthEducationCess,
      totalTax: res.newRegime.totalTax,
      effectiveRate: res.newRegime.effectiveRatePct,
      monthlyTds: Math.max(0, Math.round((res.newRegime.totalTax - paid) / months)),
    },
    oldRegime: {
      grossSalary: res.oldRegime.grossSalary,
      hraExemption: res.oldRegime.hraExemption,
      standardDeduction: res.oldRegime.standardDeduction,
      chapterVIADeductions: res.oldRegime.chapterVIADeductions,
      taxableIncome: res.oldRegime.taxableIncome,
      slabTax: res.oldRegime.slabTax,
      rebate87A: res.oldRegime.rebate87A,
      surcharge: res.oldRegime.surcharge,
      healthEducationCess: res.oldRegime.healthEducationCess,
      totalTax: res.oldRegime.totalTax,
      effectiveRate: res.oldRegime.effectiveRatePct,
      monthlyTds: Math.max(0, Math.round((res.oldRegime.totalTax - paid) / months)),
    },
    recommended: res.recommended,
    annualSavings: res.annualSavings,
  };
}
