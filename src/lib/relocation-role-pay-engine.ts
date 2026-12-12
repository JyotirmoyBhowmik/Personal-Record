/**
 * Pure Decimal.js domain engine for Life Events -> Relocation -> Role & Pay (Level 2, India-only).
 *
 * Covers:
 *  - Offer & Transfer Comparison (Current vs New, Monthly & Annual views)
 *  - Old vs New Regime in-hand estimates using the central Tax & TDS engine (`calculateIndiaTaxFull`)
 *  - HRA 8-city classification (50% metro cities effective 1 Apr 2026 vs 40% non-metro) from ReferenceDataConfig
 *  - State-level Professional Tax & Labour Welfare Fund lookup from ReferenceDataConfig
 *  - Cost-of-Living Comparator, Real Take-Home Change, and Relocation Lump-Sum Break-Even
 *  - Default structures for Role Change, Questions to Ask HR/Manager, Letter Checklist,
 *    Employer Relocation Benefits (taxability strictly free-text "Ask payroll"), and Salary Transition
 */

import Decimal from 'decimal.js';
import {
  DEFAULT_HRA_CITY_CLASSIFICATION,
  DEFAULT_REFERENCE_DATA,
  DEFAULT_STATE_PAYROLL_DEDUCTIONS,
  DEFAULT_TAX_FRAMEWORK_REFERENCE,
  type HraCityClassificationReference,
  type ReferenceDataConfig,
  type StatePayrollDeductionEntry,
} from './admin-types';
import { calculateHraExemptionDecimal, calculateIndiaTaxFull } from './engines/moneyCalculators';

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
// 1. COMPENSATION SIDE TYPES & DEFAULTS (Annual INR stored canonically)
// =============================================================================

export interface CompSide {
  /** Annual INR values (UI provides Monthly / Annual toggle) */
  basic: number;
  da: number;
  hra: number;
  special_allowance: number;
  lta: number;
  bonus_variable: number;
  employer_pf: number;
  gratuity: number;
  insurance: number;
  nps: number;
  relocation_allowance: number;
  joining_bonus: number;
  joining_bonus_clawback_terms: string;
  shift_city_allowance: number;
  share_plans: number;
  other: number;
  /** Optional employee deductions for accurate Old-regime + in-hand estimates */
  employee_pf_annual: number;
  section_80c: number;
  section_80d: number;
  section_80ccd1b: number;
  home_loan_24b: number;
  other_deductions: number;
  /** City & State for HRA classification and state Professional Tax lookup */
  city: string;
  state: string;
}

export const DEFAULT_COMP_SIDE: CompSide = {
  basic: 0,
  da: 0,
  hra: 0,
  special_allowance: 0,
  lta: 0,
  bonus_variable: 0,
  employer_pf: 0,
  gratuity: 0,
  insurance: 0,
  nps: 0,
  relocation_allowance: 0,
  joining_bonus: 0,
  joining_bonus_clawback_terms: '',
  shift_city_allowance: 0,
  share_plans: 0,
  other: 0,
  employee_pf_annual: 0,
  section_80c: 150000,
  section_80d: 25000,
  section_80ccd1b: 0,
  home_loan_24b: 0,
  other_deductions: 0,
  city: '',
  state: '',
};

export type LandlordRelationship =
  | 'unrelated'
  | 'parent'
  | 'spouse'
  | 'sibling'
  | 'other_relative'
  | 'company_leased';

export interface HraSideDetails {
  city: string;
  monthly_rent_paid: number;
  landlord_name: string;
  /** Minimised to last 4 digits only (e.g. XXXX-123F) when annual rent > ₹1,00,000 */
  landlord_pan_last4: string;
  /** Required disclosure under updated Income-tax rules */
  landlord_relationship: LandlordRelationship;
  rent_agreement_vault_ref: string;
}

export interface HraDetails {
  current: HraSideDetails;
  new_city: HraSideDetails;
}

export const DEFAULT_HRA_SIDE: HraSideDetails = {
  city: '',
  monthly_rent_paid: 0,
  landlord_name: '',
  landlord_pan_last4: '',
  landlord_relationship: 'unrelated',
  rent_agreement_vault_ref: '',
};

export const DEFAULT_HRA_DETAILS: HraDetails = {
  current: { ...DEFAULT_HRA_SIDE },
  new_city: { ...DEFAULT_HRA_SIDE },
};

// =============================================================================
// 2. COST-OF-LIVING TYPES & DEFAULTS (Monthly INR)
// =============================================================================

export interface ColMonthlySide {
  rent: number;
  maintenance: number;
  utilities: number;
  groceries: number;
  transport: number;
  domestic_help: number;
  school: number;
  healthcare: number;
  eating_out: number;
  other: number;
}

export const DEFAULT_COL_SIDE: ColMonthlySide = {
  rent: 0,
  maintenance: 0,
  utilities: 0,
  groceries: 0,
  transport: 0,
  domestic_help: 0,
  school: 0,
  healthcare: 0,
  eating_out: 0,
  other: 0,
};

export const COL_CATEGORY_LABELS: Readonly<Record<keyof ColMonthlySide, string>> = {
  rent: 'Rent / EMI Housing',
  maintenance: 'Society Maintenance',
  utilities: 'Utilities (Power, Water, Gas, Fibre)',
  groceries: 'Groceries & Household Essentials',
  transport: 'Commute & Transport',
  domestic_help: 'Domestic Help / Cook / Nanny',
  school: 'School & Childcare Fees',
  healthcare: 'Healthcare & Medicines',
  eating_out: 'Eating Out & Leisure',
  other: 'Other Monthly Expenses',
};

// =============================================================================
// 3. ROLE CHANGE, HR QUESTIONS, LETTER CHECKLIST & SALARY TRANSITION DEFAULTS
// =============================================================================

export interface RoleQuestionItem {
  id: string;
  audience: 'hr' | 'manager';
  question: string;
  asked: boolean;
  answer_note: string;
}

export interface LetterChecklistItem {
  key: 'offer_transfer_letter' | 'compensation_annexure' | 'relocation_policy' | 'clawback_terms' | 'service_continuity';
  label: string;
  received: boolean;
  verified_dates: boolean;
  vault_ref: string;
  notes: string;
}

export interface RoleChangeDetails {
  designation: string;
  grade_band: string;
  reporting_manager: string;
  team: string;
  scope: string;
  kras_goals: string;
  probation_terms: string;
  new_notice_period_days: number;
  policies_to_acknowledge: string;
  learning_plan: string;
  questions: RoleQuestionItem[];
  letter_checklist: LetterChecklistItem[];
}

export const DEFAULT_ROLE_QUESTIONS: RoleQuestionItem[] = [
  {
    id: 'q-effective-date',
    audience: 'hr',
    question: 'What is the exact effective date on the transfer/offer letter and payroll cut-off for the first month?',
    asked: false,
    answer_note: '',
  },
  {
    id: 'q-relocation-clawback',
    audience: 'hr',
    question: 'What is the exact clawback schedule (pro-rata vs full, net vs gross) on relocation support and joining bonus?',
    asked: false,
    answer_note: '',
  },
  {
    id: 'q-service-continuity',
    audience: 'hr',
    question: 'If moving entities, is past tenure carried forward in writing for gratuity, leave balance, and severance?',
    asked: false,
    answer_note: '',
  },
  {
    id: 'q-tax-grossup',
    audience: 'hr',
    question: 'Which relocation reimbursements are taxable perquisites vs exempt actuals, and is tax gross-up provided?',
    asked: false,
    answer_note: '',
  },
  {
    id: 'q-30-60-90',
    audience: 'manager',
    question: 'What are the concrete 30-60-90 day success milestones and top KRAs for confirmation/first appraisal?',
    asked: false,
    answer_note: '',
  },
  {
    id: 'q-hybrid-expectations',
    audience: 'manager',
    question: 'What are the in-office days, shift timings, on-call expectations, and travel requirements at the new location?',
    asked: false,
    answer_note: '',
  },
];

export const DEFAULT_LETTER_CHECKLIST: LetterChecklistItem[] = [
  {
    key: 'offer_transfer_letter',
    label: 'Offer or transfer letter with explicit effective / joining date',
    received: false,
    verified_dates: false,
    vault_ref: '',
    notes: '',
  },
  {
    key: 'compensation_annexure',
    label: 'Detailed compensation annexure (fixed, variable, PF, gratuity, benefits)',
    received: false,
    verified_dates: false,
    vault_ref: '',
    notes: '',
  },
  {
    key: 'relocation_policy',
    label: 'Written relocation policy document with limits & claim deadlines',
    received: false,
    verified_dates: false,
    vault_ref: '',
    notes: '',
  },
  {
    key: 'clawback_terms',
    label: 'Clawback / recovery terms (duration, pro-rata clause, pre-tax vs post-tax)',
    received: false,
    verified_dates: false,
    vault_ref: '',
    notes: '',
  },
  {
    key: 'service_continuity',
    label: 'Service continuity confirmation (gratuity, leave balance, tenure carry-over)',
    received: false,
    verified_dates: false,
    vault_ref: '',
    notes: '',
  },
];

export const DEFAULT_ROLE_CHANGE: RoleChangeDetails = {
  designation: '',
  grade_band: '',
  reporting_manager: '',
  team: '',
  scope: '',
  kras_goals: '',
  probation_terms: '',
  new_notice_period_days: 60,
  policies_to_acknowledge: '',
  learning_plan: '',
  questions: DEFAULT_ROLE_QUESTIONS,
  letter_checklist: DEFAULT_LETTER_CHECKLIST,
};

export interface SalaryTransitionDetails {
  old_payroll_cutoff_day: number;
  new_payroll_cutoff_day: number;
  first_salary_month_new: string; // e.g. '2026-06'
  overlap_or_gap_type: 'none' | 'gap_months' | 'overlap_month';
  overlap_or_gap_notes: string;
  new_salary_bank_name: string;
  /** Strictly last 4 digits only (XXXX-1234) */
  new_bank_account_last4: string;
  tax_declaration_submitted: boolean;
  tax_declaration_due_date: string;
  tax_proofs_due_date: string;
  previous_employer_income_shared: boolean;
  previous_employer_form12b_note: string;
  first_payslip_verified: boolean;
  first_payslip_discrepancies: string;
}

export const DEFAULT_SALARY_TRANSITION: SalaryTransitionDetails = {
  old_payroll_cutoff_day: 20,
  new_payroll_cutoff_day: 20,
  first_salary_month_new: '',
  overlap_or_gap_type: 'none',
  overlap_or_gap_notes: '',
  new_salary_bank_name: '',
  new_bank_account_last4: '',
  tax_declaration_submitted: false,
  tax_declaration_due_date: '',
  tax_proofs_due_date: '',
  previous_employer_income_shared: false,
  previous_employer_form12b_note: '',
  first_payslip_verified: false,
  first_payslip_discrepancies: '',
};

export type RelocationBenefitType =
  | 'lump_sum_allowance'
  | 'household_shipment'
  | 'temporary_accommodation'
  | 'travel_tickets'
  | 'house_hunting_trips'
  | 'brokerage'
  | 'deposit_advance'
  | 'school_support'
  | 'tax_gross_up'
  | 'other';

export type RelocationBenefitMode = 'lump_sum' | 'actuals' | 'allowance';
export type RelocationBenefitStatus = 'not_claimed' | 'submitted' | 'approved' | 'paid';

export interface BenefitTemplateSeed {
  benefit_type: RelocationBenefitType;
  label: string;
  mode: RelocationBenefitMode;
  unit_note: string;
  eligibility: string;
  documents_needed: string[];
  taxability_note: string;
}

export const DEFAULT_BENEFIT_TEMPLATES: readonly BenefitTemplateSeed[] = [
  {
    benefit_type: 'lump_sum_allowance',
    label: 'Relocation Lump Sum Allowance',
    mode: 'lump_sum',
    unit_note: 'One-time cash allowance',
    eligibility: 'As per offer/transfer letter; check clawback window',
    documents_needed: ['Signed offer/transfer letter', 'Joining confirmation'],
    taxability_note: 'Ask payroll — lump sum relocation payouts are typically subject to payroll tax rules; confirm treatment.',
  },
  {
    benefit_type: 'household_shipment',
    label: 'Household Goods & Vehicle Shipment',
    mode: 'actuals',
    unit_note: 'GST invoice + transit insurance up to policy cap',
    eligibility: 'Inter-city relocation of household goods',
    documents_needed: ['3 vendor quotes (if required)', 'GST tax invoice', 'Lorry receipt / consignment note', 'Payment proof'],
    taxability_note: 'Ask payroll — confirm exemption against original GST bills and company policy.',
  },
  {
    benefit_type: 'temporary_accommodation',
    label: 'Temporary Accommodation (Hotel / Serviced Stay)',
    mode: 'actuals',
    unit_note: 'e.g. 14–30 days up to nightly cap',
    eligibility: 'Initial arrival window while securing long-term housing',
    documents_needed: ['Hotel / serviced apartment GST invoice', 'Booking confirmation', 'Payment receipt'],
    taxability_note: 'Ask payroll — confirm whether covered days are exempt actuals or taxable perquisite.',
  },
  {
    benefit_type: 'travel_tickets',
    label: 'One-Way Relocation Travel (Self & Dependents)',
    mode: 'actuals',
    unit_note: 'Economy air / AC train / cab per grade policy',
    eligibility: 'Employee + eligible dependents on move date',
    documents_needed: ['Flight/train e-tickets', 'Boarding passes', 'Cab receipts'],
    taxability_note: 'Ask payroll — verify documentation needed for travel reimbursement.',
  },
  {
    benefit_type: 'house_hunting_trips',
    label: 'House-Hunting Trip(s)',
    mode: 'actuals',
    unit_note: 'e.g. 1–2 trips before joining',
    eligibility: 'Pre-move visit to shortlist home/school',
    documents_needed: ['Travel tickets', 'Hotel invoice', 'Manager/HR pre-approval'],
    taxability_note: 'Ask payroll — confirm tax treatment of pre-joining visit reimbursements.',
  },
  {
    benefit_type: 'brokerage',
    label: 'Brokerage / Lease Registration Assistance',
    mode: 'actuals',
    unit_note: 'Up to 1 month rent or policy ceiling',
    eligibility: 'First residential lease in destination city',
    documents_needed: ['Broker invoice with PAN/GST', 'Registered rent agreement', 'Bank transfer proof'],
    taxability_note: 'Ask payroll — brokerage reimbursement taxability varies by employer payroll policy.',
  },
  {
    benefit_type: 'deposit_advance',
    label: 'Security Deposit Interest-Free Advance',
    mode: 'allowance',
    unit_note: 'Recoverable advance over 6–12 payroll cycles',
    eligibility: 'Destination rental security deposit',
    documents_needed: ['Signed rent agreement', 'Landlord receipt / NEFT proof'],
    taxability_note: 'Ask payroll — confirm whether any interest-free loan perquisite rule applies.',
  },
  {
    benefit_type: 'school_support',
    label: 'School Admission / Transfer Support',
    mode: 'actuals',
    unit_note: 'Admission / transfer fee support up to cap',
    eligibility: 'Employees relocating with school-age children',
    documents_needed: ['School fee receipt', 'Transfer certificate'],
    taxability_note: 'Ask payroll — confirm if treated as taxable allowance or reimbursable benefit.',
  },
  {
    benefit_type: 'tax_gross_up',
    label: 'Relocation Tax Gross-Up',
    mode: 'allowance',
    unit_note: 'Employer-borne tax on taxable relocation benefits',
    eligibility: 'Only if explicitly stated in offer/relocation policy',
    documents_needed: ['Relocation policy annexure', 'Payroll tax computation sheet'],
    taxability_note: 'Ask payroll — confirm exact gross-up calculation on the payslip; never estimated here.',
  },
];

// =============================================================================
// 4. HRA 8-CITY CLASSIFICATION & STATE PROFESSIONAL TAX LOOKUP (Reference Data)
// =============================================================================

export interface HraCityClassificationResult {
  inputCity: string;
  isMetro: boolean;
  ratePct: 50 | 40;
  matchedCity: string | null;
  effectiveFrom: string;
  source: string;
  lastVerified: string;
  verify: boolean;
}

export function classifyHraCity(
  city: string,
  refData: ReferenceDataConfig = DEFAULT_REFERENCE_DATA,
): HraCityClassificationResult {
  const cfg: HraCityClassificationReference =
    refData.hraCityClassification ?? DEFAULT_HRA_CITY_CLASSIFICATION;
  const normalized = (city || '').trim().toLowerCase();

  let matchedCity: string | null = null;
  if (normalized) {
    for (const entry of cfg.metroCities) {
      const canonical = entry.canonical.toLowerCase();
      if (normalized === canonical || normalized.includes(canonical)) {
        matchedCity = entry.canonical;
        break;
      }
      if (entry.aliases.some((alias) => normalized === alias.toLowerCase() || normalized.includes(alias.toLowerCase()))) {
        matchedCity = entry.canonical;
        break;
      }
    }
  }

  return {
    inputCity: city || '',
    isMetro: matchedCity !== null,
    ratePct: matchedCity !== null ? 50 : 40,
    matchedCity,
    effectiveFrom: cfg.effectiveFrom,
    source: cfg.source,
    lastVerified: cfg.lastVerified,
    verify: cfg.verify,
  };
}

export interface StatePayrollLookupResult {
  state: string;
  matched: boolean;
  ptApplicable: boolean;
  ptMonthlyMax: number;
  ptAnnualMax: number;
  ptFebExtra: number;
  lwfEmployeeAnnual: number;
  notes: string;
  source: string;
  lastVerified: string;
  verify: boolean;
}

export function lookupStatePayrollDeductions(
  state: string,
  refData: ReferenceDataConfig = DEFAULT_REFERENCE_DATA,
): StatePayrollLookupResult {
  const table: StatePayrollDeductionEntry[] =
    refData.statePayrollDeductions && refData.statePayrollDeductions.length > 0
      ? refData.statePayrollDeductions
      : DEFAULT_STATE_PAYROLL_DEDUCTIONS;
  const norm = (state || '').trim().toLowerCase();
  const match = norm
    ? table.find(
        (row) =>
          row.state.toLowerCase() === norm ||
          row.state.toLowerCase().includes(norm) ||
          norm.includes(row.state.toLowerCase()),
      )
    : undefined;

  if (!match) {
    return {
      state: state || '',
      matched: false,
      ptApplicable: false,
      ptMonthlyMax: 0,
      ptAnnualMax: 0,
      ptFebExtra: 0,
      lwfEmployeeAnnual: 0,
      notes: state
        ? 'State not in default PT reference table — verify state Professional Tax & LWF rules with payroll.'
        : 'Select a state to estimate Professional Tax and LWF.',
      source: 'State Professional Tax Acts (Article 276 ₹2,500/yr cap) — verify with payroll',
      lastVerified: DEFAULT_TAX_FRAMEWORK_REFERENCE.lastVerified,
      verify: true,
    };
  }

  return {
    state: match.state,
    matched: true,
    ptApplicable: match.professionalTaxAnnualCapInr > 0,
    ptMonthlyMax: match.professionalTaxMonthlyInr,
    ptAnnualMax: match.professionalTaxAnnualCapInr,
    ptFebExtra: match.februaryExtraInr,
    lwfEmployeeAnnual: match.lwfAnnualInr,
    notes: match.notes,
    source: match.source,
    lastVerified: match.lastVerified,
    verify: match.verify,
  };
}

// =============================================================================
// 5. OFFER & TRANSFER COMPARISON ENGINE (Decimal.js + Tax & TDS Engine)
// =============================================================================

export interface OfferSideComputation {
  annualFixedCash: number;
  annualVariableAndOneTime: number;
  annualRetiralsAndBenefits: number;
  annualTotalCtc: number;
  monthlyTotalCtc: number;
  /** Recurring annual taxable cash used for steady-state income tax estimate (excludes one-time relocation allowance) */
  annualTaxableGross: number;
  annualEmployeePf: number;
  annualProfessionalTax: number;
  annualLwf: number;
  hraClassification: HraCityClassificationResult;
  statePayroll: StatePayrollLookupResult;
  hraExemptionAnnual: number;
  hraExemptionMonthly: number;
  landlordPanRequired: boolean;
  newRegimeTaxAnnual: number;
  oldRegimeTaxAnnual: number;
  newRegimeInHandAnnual: number;
  newRegimeInHandMonthly: number;
  oldRegimeInHandAnnual: number;
  oldRegimeInHandMonthly: number;
  recommendedRegime: 'new' | 'old';
  recommendedInHandAnnual: number;
  recommendedInHandMonthly: number;
  regimeTaxSavingsAnnual: number;
  newRegimeEffectiveTaxPct: number;
  oldRegimeEffectiveTaxPct: number;
}

export interface OfferComparisonResult {
  fy: string;
  taxFramework: {
    fy: string;
    taxYearLabel: string;
    actFramework: string;
    defaultRegime: 'new' | 'old';
    source: string;
    lastVerified: string;
    verify: boolean;
  };
  current: OfferSideComputation;
  newOffer: OfferSideComputation;
  deltas: {
    annualTotalCtcDelta: number;
    monthlyTotalCtcDelta: number;
    annualFixedCashDelta: number;
    hraExemptionAnnualDelta: number;
    hraExemptionMonthlyDelta: number;
    newRegimeInHandMonthlyDelta: number;
    newRegimeInHandAnnualDelta: number;
    oldRegimeInHandMonthlyDelta: number;
    oldRegimeInHandAnnualDelta: number;
    recommendedInHandMonthlyDelta: number;
    recommendedInHandAnnualDelta: number;
    annualPtDelta: number;
    ctcChangePct: number;
    inHandChangePct: number;
  };
}

function computeOfferSide(
  comp: CompSide,
  hraSide: HraSideDetails,
  refData: ReferenceDataConfig,
  fy: string,
): OfferSideComputation {
  const basic = nonNeg(comp.basic);
  const da = nonNeg(comp.da);
  const hra = nonNeg(comp.hra);
  const special = nonNeg(comp.special_allowance);
  const lta = nonNeg(comp.lta);
  const bonus = nonNeg(comp.bonus_variable);
  const employerPf = nonNeg(comp.employer_pf);
  const gratuity = nonNeg(comp.gratuity);
  const insurance = nonNeg(comp.insurance);
  const nps = nonNeg(comp.nps);
  const relocationAllowance = nonNeg(comp.relocation_allowance);
  const joiningBonus = nonNeg(comp.joining_bonus);
  const shiftCity = nonNeg(comp.shift_city_allowance);
  const sharePlans = nonNeg(comp.share_plans);
  const other = nonNeg(comp.other);

  const annualFixedCash = basic.plus(da).plus(hra).plus(special).plus(lta).plus(shiftCity).plus(other);
  const annualVariableAndOneTime = bonus.plus(joiningBonus).plus(relocationAllowance).plus(sharePlans);
  const annualRetiralsAndBenefits = employerPf.plus(gratuity).plus(insurance).plus(nps);
  const annualTotalCtc = annualFixedCash.plus(annualVariableAndOneTime).plus(annualRetiralsAndBenefits);

  // Employee PF defaults to employer PF if not explicitly provided
  const annualEmployeePf =
    comp.employee_pf_annual > 0 ? nonNeg(comp.employee_pf_annual) : employerPf;

  // City & State lookups from Reference Data
  const effectiveCity = hraSide.city?.trim() || comp.city?.trim() || '';
  const hraClassification = classifyHraCity(effectiveCity, refData);
  const statePayroll = lookupStatePayrollDeductions(comp.state || '', refData);

  const annualPt = new Decimal(statePayroll.ptAnnualMax);
  const annualLwf = new Decimal(statePayroll.lwfEmployeeAnnual);
  const annualRent = nonNeg(hraSide.monthly_rent_paid).times(12);
  const panThreshold =
    refData.hraCityClassification?.landlordPanThresholdAnnualInr ??
    DEFAULT_HRA_CITY_CLASSIFICATION.landlordPanThresholdAnnualInr;
  const landlordPanRequired = annualRent.gt(panThreshold);

  // HRA base = Basic + DA (standard Indian tax rule when DA forms part of retirement benefits)
  const hraBasicPlusDa = basic.plus(da);
  const hraExemptionAnnual = calculateHraExemptionDecimal(
    hraBasicPlusDa,
    hra,
    annualRent,
    hraClassification.isMetro,
  );

  // Taxable recurring salary passed into central Tax & TDS engine.
  // Note: Relocation allowance taxability is intentionally NOT calculated (Ask payroll guardrail).
  // Joining bonus is one-time and shown in CTC, while recurring bonus/variable + fixed cash drive monthly take-home.
  const recurringTaxableOther = shiftCity.plus(other);
  const taxResult = calculateIndiaTaxFull(
    {
      fy,
      salary: {
        basic: hraBasicPlusDa.div(12).toNumber(),
        hra: hra.div(12).toNumber(),
        specialAllowance: special.div(12).toNumber(),
        ltaAnnual: lta.toNumber(),
        bonusAnnual: bonus.toNumber(),
        employerPfMonthly: employerPf.div(12).toNumber(),
        otherAllowancesMonthly: recurringTaxableOther.div(12).toNumber(),
      },
      monthlyTds: Array(12).fill(0),
      otherIncome: {
        interestIncome: 0,
        rentalIncomeAnnual: 0,
        stcgEquity: 0,
        ltcgEquity: 0,
      },
      deductions: {
        rentPaidMonthly: nonNeg(hraSide.monthly_rent_paid).toNumber(),
        isMetroCity: hraClassification.isMetro,
        section80C: nonNeg(comp.section_80c).toNumber(),
        section80D: nonNeg(comp.section_80d).toNumber(),
        section80CCD1B: nonNeg(comp.section_80ccd1b).toNumber(),
        employerNps80CCD2: nps.toNumber(),
        homeLoanInterest24b: nonNeg(comp.home_loan_24b).toNumber(),
        // Professional tax is deductible under Sec 16(iii) in Old Regime
        otherDeductions: nonNeg(comp.other_deductions).plus(annualPt).toNumber(),
      },
      checklist: [],
    },
    refData,
  );

  const recurringCashGross = annualFixedCash.plus(bonus);
  const newTaxAnnual = new Decimal(taxResult.newRegime.totalTax);
  const oldTaxAnnual = new Decimal(taxResult.oldRegime.totalTax);

  const newInHandAnnual = Decimal.max(
    0,
    recurringCashGross.minus(annualEmployeePf).minus(annualPt).minus(annualLwf).minus(newTaxAnnual),
  );
  const oldInHandAnnual = Decimal.max(
    0,
    recurringCashGross.minus(annualEmployeePf).minus(annualPt).minus(annualLwf).minus(oldTaxAnnual),
  );

  const recommendedRegime: 'new' | 'old' = taxResult.recommended;
  const recommendedInHandAnnual =
    recommendedRegime === 'new' ? newInHandAnnual : oldInHandAnnual;

  return {
    annualFixedCash: annualFixedCash.toDecimalPlaces(2).toNumber(),
    annualVariableAndOneTime: annualVariableAndOneTime.toDecimalPlaces(2).toNumber(),
    annualRetiralsAndBenefits: annualRetiralsAndBenefits.toDecimalPlaces(2).toNumber(),
    annualTotalCtc: annualTotalCtc.toDecimalPlaces(2).toNumber(),
    monthlyTotalCtc: annualTotalCtc.div(12).toDecimalPlaces(2).toNumber(),
    annualTaxableGross: recurringCashGross.toDecimalPlaces(2).toNumber(),
    annualEmployeePf: annualEmployeePf.toDecimalPlaces(2).toNumber(),
    annualProfessionalTax: annualPt.toDecimalPlaces(2).toNumber(),
    annualLwf: annualLwf.toDecimalPlaces(2).toNumber(),
    hraClassification,
    statePayroll,
    hraExemptionAnnual: hraExemptionAnnual.toDecimalPlaces(2).toNumber(),
    hraExemptionMonthly: hraExemptionAnnual.div(12).toDecimalPlaces(2).toNumber(),
    landlordPanRequired,
    newRegimeTaxAnnual: newTaxAnnual.toDecimalPlaces(0).toNumber(),
    oldRegimeTaxAnnual: oldTaxAnnual.toDecimalPlaces(0).toNumber(),
    newRegimeInHandAnnual: newInHandAnnual.toDecimalPlaces(0).toNumber(),
    newRegimeInHandMonthly: newInHandAnnual.div(12).toDecimalPlaces(0).toNumber(),
    oldRegimeInHandAnnual: oldInHandAnnual.toDecimalPlaces(0).toNumber(),
    oldRegimeInHandMonthly: oldInHandAnnual.div(12).toDecimalPlaces(0).toNumber(),
    recommendedRegime,
    recommendedInHandAnnual: recommendedInHandAnnual.toDecimalPlaces(0).toNumber(),
    recommendedInHandMonthly: recommendedInHandAnnual.div(12).toDecimalPlaces(0).toNumber(),
    regimeTaxSavingsAnnual: taxResult.annualSavings,
    newRegimeEffectiveTaxPct: taxResult.newRegime.effectiveRatePct,
    oldRegimeEffectiveTaxPct: taxResult.oldRegime.effectiveRatePct,
  };
}

export function calculateOfferComparison(
  currentComp: CompSide,
  newComp: CompSide,
  hraDetails: HraDetails,
  refData: ReferenceDataConfig = DEFAULT_REFERENCE_DATA,
  fy?: string,
): OfferComparisonResult {
  const tf = refData.taxFramework ?? DEFAULT_TAX_FRAMEWORK_REFERENCE;
  const effectiveFy = fy || tf.currentFy || '2026-27';

  const current = computeOfferSide(currentComp, hraDetails.current, refData, effectiveFy);
  const newOffer = computeOfferSide(newComp, hraDetails.new_city, refData, effectiveFy);

  const annualTotalCtcDelta = D(newOffer.annualTotalCtc).minus(current.annualTotalCtc);
  const recommendedInHandAnnualDelta = D(newOffer.recommendedInHandAnnual).minus(
    current.recommendedInHandAnnual,
  );
  const ctcChangePct =
    current.annualTotalCtc > 0
      ? annualTotalCtcDelta.div(current.annualTotalCtc).times(100).toDecimalPlaces(1).toNumber()
      : 0;
  const inHandChangePct =
    current.recommendedInHandAnnual > 0
      ? recommendedInHandAnnualDelta
          .div(current.recommendedInHandAnnual)
          .times(100)
          .toDecimalPlaces(1)
          .toNumber()
      : 0;

  return {
    fy: effectiveFy,
    taxFramework: {
      fy: effectiveFy,
      taxYearLabel: tf.taxYearLabel,
      actFramework: tf.actFramework,
      defaultRegime: tf.defaultRegime,
      source: tf.source,
      lastVerified: tf.lastVerified,
      verify: tf.verify,
    },
    current,
    newOffer,
    deltas: {
      annualTotalCtcDelta: annualTotalCtcDelta.toDecimalPlaces(2).toNumber(),
      monthlyTotalCtcDelta: annualTotalCtcDelta.div(12).toDecimalPlaces(2).toNumber(),
      annualFixedCashDelta: D(newOffer.annualFixedCash)
        .minus(current.annualFixedCash)
        .toDecimalPlaces(2)
        .toNumber(),
      hraExemptionAnnualDelta: D(newOffer.hraExemptionAnnual)
        .minus(current.hraExemptionAnnual)
        .toDecimalPlaces(2)
        .toNumber(),
      hraExemptionMonthlyDelta: D(newOffer.hraExemptionMonthly)
        .minus(current.hraExemptionMonthly)
        .toDecimalPlaces(2)
        .toNumber(),
      newRegimeInHandMonthlyDelta: D(newOffer.newRegimeInHandMonthly)
        .minus(current.newRegimeInHandMonthly)
        .toDecimalPlaces(0)
        .toNumber(),
      newRegimeInHandAnnualDelta: D(newOffer.newRegimeInHandAnnual)
        .minus(current.newRegimeInHandAnnual)
        .toDecimalPlaces(0)
        .toNumber(),
      oldRegimeInHandMonthlyDelta: D(newOffer.oldRegimeInHandMonthly)
        .minus(current.oldRegimeInHandMonthly)
        .toDecimalPlaces(0)
        .toNumber(),
      oldRegimeInHandAnnualDelta: D(newOffer.oldRegimeInHandAnnual)
        .minus(current.oldRegimeInHandAnnual)
        .toDecimalPlaces(0)
        .toNumber(),
      recommendedInHandMonthlyDelta: D(newOffer.recommendedInHandMonthly)
        .minus(current.recommendedInHandMonthly)
        .toDecimalPlaces(0)
        .toNumber(),
      recommendedInHandAnnualDelta: recommendedInHandAnnualDelta.toDecimalPlaces(0).toNumber(),
      annualPtDelta: D(newOffer.annualProfessionalTax)
        .minus(current.annualProfessionalTax)
        .toDecimalPlaces(2)
        .toNumber(),
      ctcChangePct,
      inHandChangePct,
    },
  };
}

// =============================================================================
// 6. COST-OF-LIVING COMPARATOR & LUMP-SUM BREAK-EVEN (Decimal.js)
// =============================================================================

export interface ColBreakEvenResult {
  currentMonthlyLivingCost: number;
  newMonthlyLivingCost: number;
  monthlyLivingCostDelta: number;
  annualLivingCostDelta: number;
  currentMonthlyInHand: number;
  newMonthlyInHand: number;
  currentRealTakeHomeMonthly: number;
  newRealTakeHomeMonthly: number;
  monthlyRealTakeHomeDelta: number;
  annualRealTakeHomeDelta: number;
  relocationLumpSumInr: number;
  estimatedMoveCostInr: number;
  netOutOfPocketMoveCostInr: number;
  /**
   * Break-even months for out-of-pocket move cost (if monthlyRealTakeHomeDelta > 0)
   * OR how many months the relocation lump sum cushions a higher-cost move.
   */
  outOfPocketBreakEvenMonths: number | null;
  lumpSumRunwayMonths: number | null;
  lumpSumCoversMoveCost: boolean;
  categoryDeltas: Array<{
    key: keyof ColMonthlySide;
    label: string;
    current: number;
    newCity: number;
    delta: number;
  }>;
  verdictSummary: string;
}

export function sumColMonthly(side: ColMonthlySide): Decimal {
  return (Object.keys(DEFAULT_COL_SIDE) as Array<keyof ColMonthlySide>).reduce(
    (acc, key) => acc.plus(nonNeg(side[key])),
    new Decimal(0),
  );
}

export function calculateColAndBreakEven(params: {
  colCurrent: ColMonthlySide;
  colNew: ColMonthlySide;
  currentMonthlyInHand: number;
  newMonthlyInHand: number;
  relocationLumpSumInr: number;
  estimatedMoveCostInr: number;
}): ColBreakEvenResult {
  const curCost = sumColMonthly(params.colCurrent);
  const newCost = sumColMonthly(params.colNew);
  const costDelta = newCost.minus(curCost);

  const curInHand = nonNeg(params.currentMonthlyInHand);
  const newInHand = nonNeg(params.newMonthlyInHand);

  const curReal = curInHand.minus(curCost);
  const newReal = newInHand.minus(newCost);
  const realDelta = newReal.minus(curReal);

  const lumpSum = nonNeg(params.relocationLumpSumInr);
  const moveCost = nonNeg(params.estimatedMoveCostInr);
  const netOutOfPocket = Decimal.max(0, moveCost.minus(lumpSum));
  const lumpSumSurplus = Decimal.max(0, lumpSum.minus(moveCost));
  const lumpSumCoversMoveCost = lumpSum.gte(moveCost);

  // Months to recover net out-of-pocket move cost via positive real take-home gain
  let outOfPocketBreakEvenMonths: number | null = null;
  if (netOutOfPocket.eq(0)) {
    outOfPocketBreakEvenMonths = 0;
  } else if (realDelta.gt(0)) {
    outOfPocketBreakEvenMonths = netOutOfPocket.div(realDelta).toDecimalPlaces(1).toNumber();
  }

  // If real take-home drops (negative realDelta) or costs rise (costDelta > 0), how many months the lump sum cushions it
  let lumpSumRunwayMonths: number | null = null;
  if (realDelta.lt(0) && lumpSum.gt(0)) {
    lumpSumRunwayMonths = lumpSum.div(realDelta.abs()).toDecimalPlaces(1).toNumber();
  } else if (costDelta.gt(0) && lumpSum.gt(0)) {
    lumpSumRunwayMonths = lumpSum.div(costDelta).toDecimalPlaces(1).toNumber();
  }

  const categoryDeltas = (Object.keys(DEFAULT_COL_SIDE) as Array<keyof ColMonthlySide>).map((key) => {
    const c = nonNeg(params.colCurrent[key]);
    const n = nonNeg(params.colNew[key]);
    return {
      key,
      label: COL_CATEGORY_LABELS[key],
      current: c.toDecimalPlaces(0).toNumber(),
      newCity: n.toDecimalPlaces(0).toNumber(),
      delta: n.minus(c).toDecimalPlaces(0).toNumber(),
    };
  });

  let verdictSummary = '';
  if (realDelta.gt(0)) {
    if (netOutOfPocket.eq(0)) {
      verdictSummary = `Real monthly surplus improves by ₹${realDelta.toDecimalPlaces(0).toNumber().toLocaleString('en-IN')}/mo and the relocation lump sum fully covers estimated move costs (surplus ₹${lumpSumSurplus.toDecimalPlaces(0).toNumber().toLocaleString('en-IN')}).`;
    } else {
      verdictSummary = `Real monthly surplus improves by ₹${realDelta.toDecimalPlaces(0).toNumber().toLocaleString('en-IN')}/mo; net out-of-pocket move cost (₹${netOutOfPocket.toDecimalPlaces(0).toNumber().toLocaleString('en-IN')}) breaks even in ~${outOfPocketBreakEvenMonths} months.`;
    }
  } else if (realDelta.lt(0)) {
    verdictSummary =
      lumpSumRunwayMonths !== null
        ? `Real monthly surplus drops by ₹${realDelta.abs().toDecimalPlaces(0).toNumber().toLocaleString('en-IN')}/mo; the relocation lump sum cushions ~${lumpSumRunwayMonths} months of the monthly gap.`
        : `Real monthly surplus drops by ₹${realDelta.abs().toDecimalPlaces(0).toNumber().toLocaleString('en-IN')}/mo with no lump sum cushion.`;
  } else {
    verdictSummary = 'Real monthly take-home after living costs is roughly neutral between both cities.';
  }

  return {
    currentMonthlyLivingCost: curCost.toDecimalPlaces(0).toNumber(),
    newMonthlyLivingCost: newCost.toDecimalPlaces(0).toNumber(),
    monthlyLivingCostDelta: costDelta.toDecimalPlaces(0).toNumber(),
    annualLivingCostDelta: costDelta.times(12).toDecimalPlaces(0).toNumber(),
    currentMonthlyInHand: curInHand.toDecimalPlaces(0).toNumber(),
    newMonthlyInHand: newInHand.toDecimalPlaces(0).toNumber(),
    currentRealTakeHomeMonthly: curReal.toDecimalPlaces(0).toNumber(),
    newRealTakeHomeMonthly: newReal.toDecimalPlaces(0).toNumber(),
    monthlyRealTakeHomeDelta: realDelta.toDecimalPlaces(0).toNumber(),
    annualRealTakeHomeDelta: realDelta.times(12).toDecimalPlaces(0).toNumber(),
    relocationLumpSumInr: lumpSum.toDecimalPlaces(0).toNumber(),
    estimatedMoveCostInr: moveCost.toDecimalPlaces(0).toNumber(),
    netOutOfPocketMoveCostInr: netOutOfPocket.toDecimalPlaces(0).toNumber(),
    outOfPocketBreakEvenMonths,
    lumpSumRunwayMonths,
    lumpSumCoversMoveCost,
    categoryDeltas,
    verdictSummary,
  };
}

// =============================================================================
// 7. SAFE HYDRATION HELPERS
// =============================================================================

export function normalizeCompSide(raw: unknown, fallbackCity = '', fallbackState = ''): CompSide {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const num = (k: string, def = 0): number => {
    const v = Number(obj[k]);
    return Number.isFinite(v) && v >= 0 ? v : def;
  };
  return {
    basic: num('basic'),
    da: num('da'),
    hra: num('hra'),
    special_allowance: num('special_allowance'),
    lta: num('lta'),
    bonus_variable: num('bonus_variable'),
    employer_pf: num('employer_pf'),
    gratuity: num('gratuity'),
    insurance: num('insurance'),
    nps: num('nps'),
    relocation_allowance: num('relocation_allowance'),
    joining_bonus: num('joining_bonus'),
    joining_bonus_clawback_terms: String(obj.joining_bonus_clawback_terms ?? ''),
    shift_city_allowance: num('shift_city_allowance'),
    share_plans: num('share_plans'),
    other: num('other'),
    employee_pf_annual: num('employee_pf_annual'),
    section_80c: obj.section_80c === undefined ? DEFAULT_COMP_SIDE.section_80c : num('section_80c'),
    section_80d: obj.section_80d === undefined ? DEFAULT_COMP_SIDE.section_80d : num('section_80d'),
    section_80ccd1b: num('section_80ccd1b'),
    home_loan_24b: num('home_loan_24b'),
    other_deductions: num('other_deductions'),
    city: String(obj.city ?? fallbackCity),
    state: String(obj.state ?? fallbackState),
  };
}

export function normalizeHraDetails(raw: unknown, originCity = '', destCity = ''): HraDetails {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const parseSide = (sideRaw: unknown, fallbackCity: string): HraSideDetails => {
    const s = sideRaw && typeof sideRaw === 'object' ? (sideRaw as Record<string, unknown>) : {};
    const validRel: LandlordRelationship[] = [
      'unrelated',
      'parent',
      'spouse',
      'sibling',
      'other_relative',
      'company_leased',
    ];
    const rel = validRel.includes(s.landlord_relationship as LandlordRelationship)
      ? (s.landlord_relationship as LandlordRelationship)
      : 'unrelated';
    return {
      city: String(s.city ?? fallbackCity),
      monthly_rent_paid: Math.max(0, Number(s.monthly_rent_paid) || 0),
      landlord_name: String(s.landlord_name ?? ''),
      landlord_pan_last4: String(s.landlord_pan_last4 ?? ''),
      landlord_relationship: rel,
      rent_agreement_vault_ref: String(s.rent_agreement_vault_ref ?? ''),
    };
  };
  return {
    current: parseSide(obj.current, originCity),
    new_city: parseSide(obj.new_city, destCity),
  };
}

export function normalizeColSide(raw: unknown): ColMonthlySide {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const num = (k: keyof ColMonthlySide): number => {
    const v = Number(obj[k]);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  };
  return {
    rent: num('rent'),
    maintenance: num('maintenance'),
    utilities: num('utilities'),
    groceries: num('groceries'),
    transport: num('transport'),
    domestic_help: num('domestic_help'),
    school: num('school'),
    healthcare: num('healthcare'),
    eating_out: num('eating_out'),
    other: num('other'),
  };
}

export function normalizeRoleChange(raw: unknown): RoleChangeDetails {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const questions = Array.isArray(obj.questions) && obj.questions.length > 0
    ? (obj.questions as RoleQuestionItem[])
    : DEFAULT_ROLE_QUESTIONS;
  const letterChecklist = Array.isArray(obj.letter_checklist) && obj.letter_checklist.length > 0
    ? (obj.letter_checklist as LetterChecklistItem[])
    : DEFAULT_LETTER_CHECKLIST;

  return {
    designation: String(obj.designation ?? ''),
    grade_band: String(obj.grade_band ?? ''),
    reporting_manager: String(obj.reporting_manager ?? ''),
    team: String(obj.team ?? ''),
    scope: String(obj.scope ?? ''),
    kras_goals: String(obj.kras_goals ?? ''),
    probation_terms: String(obj.probation_terms ?? ''),
    new_notice_period_days: Math.max(0, Math.min(365, Number(obj.new_notice_period_days ?? 60) || 0)),
    policies_to_acknowledge: String(obj.policies_to_acknowledge ?? ''),
    learning_plan: String(obj.learning_plan ?? ''),
    questions,
    letter_checklist: letterChecklist,
  };
}

export function normalizeSalaryTransition(raw: unknown): SalaryTransitionDetails {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const validGap = ['none', 'gap_months', 'overlap_month'] as const;
  const gapType = validGap.includes(obj.overlap_or_gap_type as (typeof validGap)[number])
    ? (obj.overlap_or_gap_type as SalaryTransitionDetails['overlap_or_gap_type'])
    : 'none';
  return {
    old_payroll_cutoff_day: Math.max(1, Math.min(31, Number(obj.old_payroll_cutoff_day ?? 20) || 20)),
    new_payroll_cutoff_day: Math.max(1, Math.min(31, Number(obj.new_payroll_cutoff_day ?? 20) || 20)),
    first_salary_month_new: String(obj.first_salary_month_new ?? ''),
    overlap_or_gap_type: gapType,
    overlap_or_gap_notes: String(obj.overlap_or_gap_notes ?? ''),
    new_salary_bank_name: String(obj.new_salary_bank_name ?? ''),
    new_bank_account_last4: String(obj.new_bank_account_last4 ?? ''),
    tax_declaration_submitted: Boolean(obj.tax_declaration_submitted),
    tax_declaration_due_date: String(obj.tax_declaration_due_date ?? ''),
    tax_proofs_due_date: String(obj.tax_proofs_due_date ?? ''),
    previous_employer_income_shared: Boolean(obj.previous_employer_income_shared),
    previous_employer_form12b_note: String(obj.previous_employer_form12b_note ?? ''),
    first_payslip_verified: Boolean(obj.first_payslip_verified),
    first_payslip_discrepancies: String(obj.first_payslip_discrepancies ?? ''),
  };
}
