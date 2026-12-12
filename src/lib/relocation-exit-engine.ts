import Decimal from 'decimal.js';
import {
  DEFAULT_EXIT_SETTLEMENT_REFERENCE,
  type ExitSettlementReferenceData,
} from './admin-types';
import { addDaysIso, daysUntilIso } from './relocation-engine';

/**
 * Pure Decimal.js domain engine for Relocation -> Exit & Settlement (India-only, Level 2).
 *
 * Covers:
 *  1. Exit Plan LWD calculation & Legal-Entity "Get these in writing" checklist defaults
 *  2. Offboarding Hygiene checklist defaults
 *  3. Two Statutory Clocks from reference data (Code on Wages s.17(2) 2 working days + Gratuity 30 calendar days)
 *  4. 6 Precision Decimal.js Calculators (Gratuity, Leave Encashment, Notice Shortfall,
 *     Pro-Rata Salary, Pro-Rata Variable, Relocation Clawback) — all formulas & caps driven by reference data
 *  5. F&F Statement Reconciliation (expected vs employer statement vs actual + unexplained deductions)
 *  6. Structured Escalation Drafts (day-of, HR, Payroll, Grievance, Official Channels note)
 *  7. Default Tax/Exit Documents, PF/UAN checklist, and Insurance/Benefits Gap structures
 */

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

function toDec(n: number | string | null | undefined): Decimal {
  if (n === null || n === undefined || n === '') return new Decimal(0);
  const str = String(n).trim();
  if (!str || Number.isNaN(Number(str))) return new Decimal(0);
  return new Decimal(str);
}

function roundMoney(d: Decimal): number {
  return Number(d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2));
}

export type BuyoutOption = 'none' | 'employer_waiver' | 'employee_buyout' | 'partial_buyout';
export type EarlyReleaseStatus = 'not_requested' | 'requested' | 'approved' | 'declined';
export type ClockAStartMode = 'last_working_day' | 'relieving_date' | 'custom';
export type HandoverCategory = 'responsibility' | 'project' | 'shared_account' | 'credential' | 'asset';
export type HandoverStatus = 'todo' | 'in_progress' | 'handed_over' | 'verified';
export type FnfComponentType =
  | 'final_salary'
  | 'leave_encashment'
  | 'bonus_variable'
  | 'gratuity'
  | 'notice_pay_recovery'
  | 'relocation_clawback'
  | 'pending_reimbursements'
  | 'loan_advance_recovery'
  | 'share_plan'
  | 'other';
export type FnfDirection = 'credit' | 'deduction';
export type FnfStatus = 'expected' | 'statement_received' | 'received' | 'disputed' | 'waived';

export const FNF_COMPONENT_DEFAULTS: ReadonlyArray<{
  component_type: FnfComponentType;
  label: string;
  direction: FnfDirection;
}> = [
  { component_type: 'final_salary', label: 'Final Salary (Pro-Rata)', direction: 'credit' },
  { component_type: 'leave_encashment', label: 'Leave Encashment', direction: 'credit' },
  { component_type: 'bonus_variable', label: 'Bonus / Variable Pay (Pro-Rata)', direction: 'credit' },
  { component_type: 'gratuity', label: 'Gratuity', direction: 'credit' },
  { component_type: 'pending_reimbursements', label: 'Pending Reimbursements', direction: 'credit' },
  { component_type: 'share_plan', label: 'Share Plan / ESOP / RSU Treatment', direction: 'credit' },
  { component_type: 'notice_pay_recovery', label: 'Notice Period Pay / Shortfall Recovery', direction: 'deduction' },
  { component_type: 'relocation_clawback', label: 'Relocation / Joining Bonus Clawback', direction: 'deduction' },
  { component_type: 'loan_advance_recovery', label: 'Loan / Salary Advance Recovery', direction: 'deduction' },
  { component_type: 'other', label: 'Other Adjustment', direction: 'credit' },
];

export const LEGAL_ENTITY_WRITING_ITEMS = [
  {
    key: 'service_continuity',
    label: 'Service continuity letter (original DOJ carried forward)',
    why: 'Preserves tenure for gratuity, leave accrual, and statutory benefits across entities.',
  },
  {
    key: 'gratuity_continuity_or_payout',
    label: 'Gratuity continuity vs full payout on old entity',
    why: 'Confirm in writing whether gratuity transfers continuously or is settled on exit.',
  },
  {
    key: 'leave_balance_transfer',
    label: 'Earned / privilege leave balance transfer or encashment',
    why: 'Prevents unrecorded forfeiture of accumulated earned leaves during entity transfer.',
  },
  {
    key: 'relocation_policy_clawback',
    label: 'Relocation policy cap, tax gross-up, and clawback terms',
    why: 'Documents exact payback window, pro-rata vs cliff rules, and eligible bill types.',
  },
  {
    key: 'effective_dates',
    label: 'Effective relieving date (old entity) & joining date (new entity)',
    why: 'Ensures zero employment gap for EPF/UAN continuity and background checks.',
  },
  {
    key: 'compensation_annexure',
    label: 'Signed compensation annexure (CTC, Basic, DA, variable, equity)',
    why: 'Locks in Basic/DA split, PF contribution basis, and variable payout pro-rata terms.',
  },
] as const;

export const OFFBOARDING_HYGIENE_ITEMS = [
  {
    key: 'rotate_shared_secrets',
    label: 'Rotate shared secrets, API keys, service credentials & SSH keys',
  },
  {
    key: 'remove_personal_accounts',
    label: 'Sign out & remove personal accounts (browser profiles, email, Authenticator) from company devices',
  },
  {
    key: 'return_assets_with_receipt',
    label: 'Return laptop, charger, ID badge, token & corporate card and collect signed handover receipt',
  },
  {
    key: 'no_confidential_data_copied',
    label: 'Confirm zero company confidential data, source code, or client records copied to personal storage',
  },
  {
    key: 'copy_only_personal_files',
    label: 'Copy only personal files (payslips, tax proofs, personal receipts) into Vault before access revocation',
  },
] as const;

export interface ExitTaxDocumentItem {
  key: string;
  label: string;
  status: 'missing' | 'requested' | 'received_in_vault';
  vaultRef: string;
  dueAfterLwdDays: number;
  notes: string;
}

export function buildDefaultExitTaxDocuments(
  ref: ExitSettlementReferenceData = DEFAULT_EXIT_SETTLEMENT_REFERENCE,
): ExitTaxDocumentItem[] {
  return [
    {
      key: 'form_16',
      label: ref.taxForms.form16Label,
      status: 'missing',
      vaultRef: '',
      dueAfterLwdDays: 60,
      notes: 'Verify Part A & Part B against Form 26AS / AIS.',
    },
    {
      key: 'final_payslip',
      label: 'Final Month Payslip',
      status: 'missing',
      vaultRef: '',
      dueAfterLwdDays: 15,
      notes: 'Verify pro-rata days, LOP, and TDS deducted.',
    },
    {
      key: 'fnf_statement',
      label: 'Full & Final (F&F) Settlement Statement',
      status: 'missing',
      vaultRef: '',
      dueAfterLwdDays: 30,
      notes: 'Cross-check every credit and deduction line in the Reconciliation table.',
    },
    {
      key: 'gratuity_letter',
      label: 'Gratuity Computation & Payout / Continuity Letter',
      status: 'missing',
      vaultRef: '',
      dueAfterLwdDays: 30,
      notes: 'Required for verifying tax exemption and 30-day statutory clock.',
    },
    {
      key: 'relieving_letter',
      label: 'Relieving Letter',
      status: 'missing',
      vaultRef: '',
      dueAfterLwdDays: 7,
      notes: 'Confirm exact Last Working Day and relieving date match EPF Date of Exit.',
    },
    {
      key: 'experience_letter',
      label: 'Experience Letter',
      status: 'missing',
      vaultRef: '',
      dueAfterLwdDays: 14,
      notes: 'Check designation, employment dates, and authorised signatory.',
    },
    {
      key: 'service_certificate',
      label: 'Service Certificate',
      status: 'missing',
      vaultRef: '',
      dueAfterLwdDays: 14,
      notes: 'Useful for future background checks and entity continuity proof.',
    },
    {
      key: 'pf_exit_proof',
      label: 'EPFO Date of Exit Filing Proof (Passbook / Member Portal screenshot)',
      status: 'missing',
      vaultRef: '',
      dueAfterLwdDays: 30,
      notes: 'Required before Form 13 PF transfer can be approved.',
    },
  ];
}

export interface PfUanChecklistState {
  uanLast4: string;
  uanActive: boolean;
  kycSeeded: boolean;
  employerExitDateFiled: boolean;
  employerExitDate: string | null;
  transferMode: 'form_13' | 'auto_transfer' | 'not_started';
  claimIdLast4: string;
  claimStatus: 'not_started' | 'submitted' | 'employer_approved' | 'epfo_settled' | 'rejected';
  nominationUpdated: boolean;
  duplicateUanChecked: boolean;
  duplicateUanAction: string;
  notes: string;
}

export const DEFAULT_PF_UAN_CHECKLIST: PfUanChecklistState = {
  uanLast4: '',
  uanActive: false,
  kycSeeded: false,
  employerExitDateFiled: false,
  employerExitDate: null,
  transferMode: 'not_started',
  claimIdLast4: '',
  claimStatus: 'not_started',
  nominationUpdated: false,
  duplicateUanChecked: false,
  duplicateUanAction: '',
  notes: '',
};

export interface InsuranceBenefitsState {
  groupHealthEndDate: string | null;
  groupLifeEndDate: string | null;
  groupAccidentEndDate: string | null;
  gapCoverPlan: string;
  gapCoverSecured: boolean;
  newEmployerEnrolmentDeadline: string | null;
  npsStatus: 'not_applicable' | 'corporate_to_all_citizen' | 'shifting_to_new_employer' | 'completed';
  npsPranLast4: string;
  sharePlanNotes: string;
  notes: string;
}

export const DEFAULT_INSURANCE_BENEFITS: InsuranceBenefitsState = {
  groupHealthEndDate: null,
  groupLifeEndDate: null,
  groupAccidentEndDate: null,
  gapCoverPlan: '',
  gapCoverSecured: false,
  newEmployerEnrolmentDeadline: null,
  npsStatus: 'not_applicable',
  npsPranLast4: '',
  sharePlanNotes: '',
  notes: '',
};

export interface Form12bSummaryState {
  financialYear: string;
  grossSalaryInr: number;
  exemptAllowancesInr: number;
  professionalTaxInr: number;
  tdsDeductedInr: number;
  employeePfInr: number;
  sharedWithNewEmployer: boolean;
  notes: string;
}

export const DEFAULT_FORM12B_SUMMARY: Form12bSummaryState = {
  financialYear: '2026-27',
  grossSalaryInr: 0,
  exemptAllowancesInr: 0,
  professionalTaxInr: 0,
  tdsDeductedInr: 0,
  employeePfInr: 0,
  sharedWithNewEmployer: false,
  notes: '',
};

// ============================================================================
// 1. Exit Plan Helpers & Two Statutory Clocks
// ============================================================================

/**
 * Computes expected Last Working Day from resignation/transfer date + notice period (days).
 * Inclusive calendar convention: notice_date + max(0, noticeDays - 1) if noticeDays >= 1,
 * or notice_date if noticeDays === 0. User can always edit LWD directly.
 */
export function computeLastWorkingDay(
  resignationDate: string | null | undefined,
  noticePeriodDays: number,
): string | null {
  if (!resignationDate || !/^\d{4}-\d{2}-\d{2}$/.test(resignationDate.trim())) return null;
  const days = Math.max(0, Math.trunc(noticePeriodDays || 0));
  if (days === 0) return resignationDate.trim();
  return addDaysIso(resignationDate.trim(), days - 1);
}

/**
 * Adds N working days (Mon–Fri, skipping Sat/Sun and optional ISO holiday dates).
 */
export function addWorkingDaysIso(
  startIso: string | null | undefined,
  workingDays: number,
  holidays: ReadonlySet<string> = new Set(),
): string | null {
  if (!startIso || !/^\d{4}-\d{2}-\d{2}$/.test(startIso.trim())) return null;
  const [y, m, d] = startIso.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;

  let remaining = Math.max(0, Math.trunc(workingDays));
  while (remaining > 0) {
    dt.setUTCDate(dt.getUTCDate() + 1);
    const dow = dt.getUTCDay(); // 0 = Sun, 6 = Sat
    const iso = dt.toISOString().slice(0, 10);
    if (dow !== 0 && dow !== 6 && !holidays.has(iso)) {
      remaining -= 1;
    }
  }
  return dt.toISOString().slice(0, 10);
}

export type ClockStatus = 'not_started' | 'on_track' | 'due_today' | 'overdue';

export interface StatutoryClockResult {
  key: 'wages' | 'gratuity';
  title: string;
  citation: string;
  verify: boolean;
  lastVerified: string;
  startDate: string | null;
  dueDate: string | null;
  daysLeft: number | null;
  status: ClockStatus;
  note: string;
  companyPolicyDueDate?: string | null;
  companyPolicyDaysLeft?: number | null;
  companyPolicyDays?: number;
}

export interface TwoClocksResult {
  clockA: StatutoryClockResult;
  clockB: StatutoryClockResult;
}

function deriveClockStatus(dueDate: string | null, todayIso: string): { daysLeft: number | null; status: ClockStatus } {
  if (!dueDate) return { daysLeft: null, status: 'not_started' };
  const daysLeft = daysUntilIso(dueDate, todayIso);
  if (daysLeft === null) return { daysLeft: null, status: 'not_started' };
  if (daysLeft < 0) return { daysLeft, status: 'overdue' };
  if (daysLeft === 0) return { daysLeft: 0, status: 'due_today' };
  return { daysLeft, status: 'on_track' };
}

/**
 * Computes both statutory clocks from reference data plus company policy timeline comparison:
 *  - Clock A: Wages due within 2 working days (Code on Wages, s.17(2)), selectable start date (default LWD)
 *  - Clock B: Gratuity due within 30 calendar days after becoming payable
 */
export function computeExitClocks(
  params: {
    lastWorkingDay: string | null;
    relievingDate: string | null;
    clockAStartMode?: ClockAStartMode;
    clockACustomStart?: string | null;
    gratuityPayableDate?: string | null;
    companyFnfPolicyDays?: number;
    holidays?: ReadonlySet<string>;
  },
  todayIso: string = new Date().toISOString().slice(0, 10),
  ref: ExitSettlementReferenceData = DEFAULT_EXIT_SETTLEMENT_REFERENCE,
): TwoClocksResult {
  const mode = params.clockAStartMode ?? 'last_working_day';
  let clockAStart: string | null = params.lastWorkingDay;
  if (mode === 'relieving_date') {
    clockAStart = params.relievingDate ?? params.lastWorkingDay;
  } else if (mode === 'custom') {
    clockAStart = params.clockACustomStart ?? params.lastWorkingDay;
  }

  const clockADue = addWorkingDaysIso(
    clockAStart,
    ref.wagesClock.workingDays,
    params.holidays ?? new Set(),
  );
  const clockAMeta = deriveClockStatus(clockADue, todayIso);

  const policyDays = Math.max(
    0,
    Math.trunc(params.companyFnfPolicyDays ?? ref.wagesClock.defaultCompanyPolicyDays),
  );
  const companyPolicyDueDate = clockAStart ? addDaysIso(clockAStart, policyDays) : null;
  const companyPolicyDaysLeft = daysUntilIso(companyPolicyDueDate, todayIso);

  const clockBStart =
    params.gratuityPayableDate ?? params.relievingDate ?? params.lastWorkingDay ?? null;
  const clockBDue = clockBStart ? addDaysIso(clockBStart, ref.gratuityClock.calendarDays) : null;
  const clockBMeta = deriveClockStatus(clockBDue, todayIso);

  return {
    clockA: {
      key: 'wages',
      title: `Clock A · Wages Settlement (${ref.wagesClock.workingDays} working days)`,
      citation: ref.wagesClock.citation,
      verify: ref.wagesClock.verify,
      lastVerified: ref.wagesClock.lastVerified,
      startDate: clockAStart,
      dueDate: clockADue,
      daysLeft: clockAMeta.daysLeft,
      status: clockAMeta.status,
      note: ref.wagesClock.note,
      companyPolicyDueDate,
      companyPolicyDaysLeft,
      companyPolicyDays: policyDays,
    },
    clockB: {
      key: 'gratuity',
      title: `Clock B · Gratuity Payment (${ref.gratuityClock.calendarDays} calendar days)`,
      citation: ref.gratuityClock.citation,
      verify: ref.gratuityClock.verify,
      lastVerified: ref.gratuityClock.lastVerified,
      startDate: clockBStart,
      dueDate: clockBDue,
      daysLeft: clockBMeta.daysLeft,
      status: clockBMeta.status,
      note: ref.gratuityClock.note,
    },
  };
}

// ============================================================================
// 2. Precision Decimal.js Calculators (Formulas & Constants from Reference Data)
// ============================================================================

export interface GratuityInput {
  lastDrawnBasic: number;
  lastDrawnDa: number;
  completedYears: number;
  extraMonths: number;
  employmentType: 'regular' | 'fixed_term';
  /** Rounding rule for extraMonths: 'gt_6' (>6 months rounds up, standard statutory), 'gte_6' (>=6 rounds up), 'floor' (no rounding up) */
  roundingRule?: 'gt_6' | 'gte_6' | 'floor';
  /** Optional editable overrides (default from reference data) */
  numerator?: number;
  divisor?: number;
  capInr?: number;
  applyStatutoryCap?: boolean;
  wageDefinitionOverrideNote?: string;
}

export interface GratuityResult {
  eligible: boolean;
  eligibilityNote: string;
  countedYears: number;
  wageBase: number;
  rawAmount: number;
  cappedAmount: number;
  capApplied: boolean;
  capInr: number;
  formulaLabel: string;
  verify: boolean;
  citation: string;
}

export function calculateGratuity(
  input: GratuityInput,
  ref: ExitSettlementReferenceData = DEFAULT_EXIT_SETTLEMENT_REFERENCE,
): GratuityResult {
  const basic = Decimal.max(0, toDec(input.lastDrawnBasic));
  const da = Decimal.max(0, toDec(input.lastDrawnDa));
  const wageBase = basic.plus(da);

  const yrs = Math.max(0, Math.trunc(input.completedYears || 0));
  const months = Math.max(0, Math.min(11, Math.trunc(input.extraMonths || 0)));
  const roundingRule = input.roundingRule ?? 'gt_6';
  const threshold = ref.gratuity.sixMonthRoundingThresholdMonths;

  let countedYears = yrs;
  if (roundingRule === 'gt_6' && months > threshold) {
    countedYears = yrs + 1;
  } else if (roundingRule === 'gte_6' && months >= threshold) {
    countedYears = yrs + 1;
  }

  const totalYearsExact = new Decimal(yrs).plus(new Decimal(months).div(12));
  let eligible = false;
  let eligibilityNote = '';

  if (input.employmentType === 'fixed_term') {
    eligible = totalYearsExact.gte(ref.gratuity.fixedTermMinYears);
    eligibilityNote = eligible
      ? `Eligible as fixed-term employee (pro-rata gratuity after ${ref.gratuity.fixedTermMinYears} year of service; verify notification & contract terms).`
      : `Fixed-term employees generally require at least ${ref.gratuity.fixedTermMinYears} year of continuous service for pro-rata gratuity (verify).`;
  } else {
    // Regular employment: 5 years continuous service (note: 4y 240d judicial principle if >6m in 5th year)
    eligible = countedYears >= ref.gratuity.regularMinYears;
    if (eligible && yrs === ref.gratuity.regularMinYears - 1 && countedYears >= ref.gratuity.regularMinYears) {
      eligibilityNote =
        'Borderline 4+ years case: counted as 5 years under >6-month rounding. Verify employer policy & 240-day continuous-service judicial rule.';
    } else if (eligible) {
      eligibilityNote = `Eligible under the ${ref.gratuity.regularMinYears}-year continuous service rule (verify wage definition & employer trust rules).`;
    } else {
      eligibilityNote = `Not eligible under the standard ${ref.gratuity.regularMinYears}-year rule (exceptions apply for death/disablement or fixed-term contracts; verify).`;
    }
  }

  const num = toDec(input.numerator ?? ref.gratuity.formulaNumerator);
  const div = Decimal.max(1, toDec(input.divisor ?? ref.gratuity.formulaDivisor));
  const cap = Decimal.max(0, toDec(input.capInr ?? ref.gratuity.capInr));
  const applyCap = input.applyStatutoryCap !== false;

  const effectiveYears =
    input.employmentType === 'fixed_term' && yrs < 5
      ? totalYearsExact
      : new Decimal(countedYears);

  const rawDec = eligible ? wageBase.mul(num).div(div).mul(effectiveYears) : new Decimal(0);
  const capApplied = eligible && applyCap && cap.gt(0) && rawDec.gt(cap);
  const finalDec = capApplied ? cap : rawDec;

  return {
    eligible,
    eligibilityNote,
    countedYears: input.employmentType === 'fixed_term' && yrs < 5 ? Number(totalYearsExact.toFixed(2)) : countedYears,
    wageBase: roundMoney(wageBase),
    rawAmount: roundMoney(rawDec),
    cappedAmount: roundMoney(finalDec),
    capApplied,
    capInr: roundMoney(cap),
    formulaLabel: `(Basic + DA) × ${num.toString()} / ${div.toString()} × ${
      input.employmentType === 'fixed_term' && yrs < 5 ? totalYearsExact.toFixed(2) : countedYears
    } yrs`,
    verify: ref.gratuity.verify,
    citation: ref.gratuity.citation,
  };
}

export interface LeaveEncashmentInput {
  monthlyWageBase: number;
  leaveDays: number;
  divisor?: 26 | 30 | number;
  policyCapDays?: number | null;
}

export interface LeaveEncashmentResult {
  eligibleDays: number;
  perDayRate: number;
  amount: number;
  cappedByPolicy: boolean;
  divisorUsed: number;
  taxExemptCapInr: number;
  verify: boolean;
  citation: string;
}

export function calculateLeaveEncashment(
  input: LeaveEncashmentInput,
  ref: ExitSettlementReferenceData = DEFAULT_EXIT_SETTLEMENT_REFERENCE,
): LeaveEncashmentResult {
  const wage = Decimal.max(0, toDec(input.monthlyWageBase));
  const requestedDays = Decimal.max(0, toDec(input.leaveDays));
  const divisor = Decimal.max(1, toDec(input.divisor ?? ref.leaveEncashment.defaultDivisor));
  const capDays =
    input.policyCapDays !== undefined && input.policyCapDays !== null && input.policyCapDays >= 0
      ? toDec(input.policyCapDays)
      : null;

  const cappedByPolicy = Boolean(capDays && requestedDays.gt(capDays));
  const eligibleDays = cappedByPolicy && capDays ? capDays : requestedDays;
  const perDayRate = wage.div(divisor);
  const amount = perDayRate.mul(eligibleDays);

  return {
    eligibleDays: Number(eligibleDays.toFixed(2)),
    perDayRate: roundMoney(perDayRate),
    amount: roundMoney(amount),
    cappedByPolicy,
    divisorUsed: Number(divisor.toFixed(0)),
    taxExemptCapInr: ref.leaveEncashment.taxExemptCapNonGovtInr,
    verify: ref.leaveEncashment.verify,
    citation: ref.leaveEncashment.citation,
  };
}

export interface NoticeShortfallInput {
  monthlyBase: number;
  shortfallDays: number;
  divisor?: 26 | 30 | number;
}

export interface NoticeShortfallResult {
  perDayRate: number;
  recoveryAmount: number;
  divisorUsed: number;
}

export function calculateNoticeShortfall(input: NoticeShortfallInput): NoticeShortfallResult {
  const base = Decimal.max(0, toDec(input.monthlyBase));
  const days = Decimal.max(0, toDec(input.shortfallDays));
  const divisor = Decimal.max(1, toDec(input.divisor ?? 30));
  const perDayRate = base.div(divisor);
  const recoveryAmount = perDayRate.mul(days);
  return {
    perDayRate: roundMoney(perDayRate),
    recoveryAmount: roundMoney(recoveryAmount),
    divisorUsed: Number(divisor.toFixed(0)),
  };
}

export interface ProRataSalaryInput {
  monthlyGross: number;
  workedDays: number;
  totalDaysInMonth: number;
}

export interface ProRataSalaryResult {
  perDayRate: number;
  amount: number;
  clampedWorkedDays: number;
}

export function calculateProRataSalary(input: ProRataSalaryInput): ProRataSalaryResult {
  const gross = Decimal.max(0, toDec(input.monthlyGross));
  const totalDays = Decimal.max(1, toDec(input.totalDaysInMonth || 30));
  const worked = Decimal.min(totalDays, Decimal.max(0, toDec(input.workedDays)));
  const perDayRate = gross.div(totalDays);
  const amount = perDayRate.mul(worked);
  return {
    perDayRate: roundMoney(perDayRate),
    amount: roundMoney(amount),
    clampedWorkedDays: Number(worked.toFixed(2)),
  };
}

export interface ProRataVariableInput {
  annualTargetVariable: number;
  eligibleMonths: number;
  cycleMonths?: number;
  performanceFactorPct?: number;
}

export interface ProRataVariableResult {
  proRataFraction: number;
  amount: number;
}

export function calculateProRataVariable(input: ProRataVariableInput): ProRataVariableResult {
  const annual = Decimal.max(0, toDec(input.annualTargetVariable));
  const cycle = Decimal.max(1, toDec(input.cycleMonths ?? 12));
  const eligible = Decimal.min(cycle, Decimal.max(0, toDec(input.eligibleMonths)));
  const factor = Decimal.max(0, toDec(input.performanceFactorPct ?? 100)).div(100);
  const fraction = eligible.div(cycle);
  const amount = annual.mul(fraction).mul(factor);
  return {
    proRataFraction: Number(fraction.toFixed(4)),
    amount: roundMoney(amount),
  };
}

export interface RelocationClawbackInput {
  totalBonusOrRelocationPaid: number;
  monthsServed: number;
  requiredMonths: number;
  mode?: 'pro_rata' | 'full_cliff';
}

export interface RelocationClawbackResult {
  clawbackAmount: number;
  unservedMonths: number;
  clawbackApplies: boolean;
  mode: 'pro_rata' | 'full_cliff';
}

export function calculateRelocationClawback(
  input: RelocationClawbackInput,
): RelocationClawbackResult {
  const total = Decimal.max(0, toDec(input.totalBonusOrRelocationPaid));
  const req = Decimal.max(0, toDec(input.requiredMonths));
  const served = Decimal.max(0, toDec(input.monthsServed));
  const mode = input.mode ?? 'pro_rata';

  if (req.lte(0) || served.gte(req) || total.lte(0)) {
    return { clawbackAmount: 0, unservedMonths: 0, clawbackApplies: false, mode };
  }

  const unserved = req.minus(served);
  const clawback = mode === 'full_cliff' ? total : total.mul(unserved).div(req);

  return {
    clawbackAmount: roundMoney(clawback),
    unservedMonths: Number(unserved.toFixed(2)),
    clawbackApplies: true,
    mode,
  };
}

// ============================================================================
// 3. F&F Statement Reconciliation Engine
// ============================================================================

export interface FnfItemLike {
  id: string;
  component_type: FnfComponentType;
  label: string;
  direction: FnfDirection;
  expected_amount: number;
  statement_amount: number | null;
  actual_amount: number;
  status: FnfStatus;
  discrepancy_flag?: boolean;
}

export interface ReconciliationLine {
  id: string;
  label: string;
  component_type: FnfComponentType;
  direction: FnfDirection;
  expectedSigned: number;
  statementSigned: number | null;
  actualSigned: number;
  statementDiff: number | null;
  actualDiff: number;
  hasDiscrepancy: boolean;
  isUnexplainedDeduction: boolean;
  reason: string;
}

export interface ReconciliationSummary {
  expectedCredits: number;
  expectedDeductions: number;
  expectedNet: number;
  statementCredits: number;
  statementDeductions: number;
  statementNet: number;
  actualCredits: number;
  actualDeductions: number;
  actualNet: number;
  netStatementVariance: number;
  netActualVariance: number;
  discrepancyCount: number;
  unexplainedDeductionCount: number;
  lines: ReconciliationLine[];
}

export function reconcileFnfStatement(
  items: FnfItemLike[],
  toleranceInr = 1,
): ReconciliationSummary {
  const tol = Decimal.max(0, toDec(toleranceInr));
  let expCredits = new Decimal(0);
  let expDeductions = new Decimal(0);
  let stmtCredits = new Decimal(0);
  let stmtDeductions = new Decimal(0);
  let actCredits = new Decimal(0);
  let actDeductions = new Decimal(0);
  let discrepancyCount = 0;
  let unexplainedDeductionCount = 0;

  const lines: ReconciliationLine[] = items.map((item) => {
    const sign = item.direction === 'deduction' ? -1 : 1;
    const exp = Decimal.max(0, toDec(item.expected_amount));
    const hasStmt = item.statement_amount !== null && item.statement_amount !== undefined;
    const stmt = hasStmt ? Decimal.max(0, toDec(item.statement_amount)) : null;
    const act = Decimal.max(0, toDec(item.actual_amount));

    if (item.direction === 'credit') {
      expCredits = expCredits.plus(exp);
      if (stmt) stmtCredits = stmtCredits.plus(stmt);
      actCredits = actCredits.plus(act);
    } else {
      expDeductions = expDeductions.plus(exp);
      if (stmt) stmtDeductions = stmtDeductions.plus(stmt);
      actDeductions = actDeductions.plus(act);
    }

    const expSigned = exp.mul(sign);
    const stmtSigned = stmt ? stmt.mul(sign) : null;
    const actSigned = act.mul(sign);

    const statementDiffDec = stmtSigned ? stmtSigned.minus(expSigned) : null;
    const actualDiffDec = actSigned.minus(expSigned);

    const isUnexplainedDeduction =
      item.direction === 'deduction' &&
      exp.eq(0) &&
      ((stmt && stmt.gt(tol)) || act.gt(tol));

    const stmtMismatch = Boolean(statementDiffDec && statementDiffDec.abs().gt(tol));
    const actMismatch =
      item.status === 'received' && actualDiffDec.abs().gt(tol);

    const hasDiscrepancy =
      Boolean(item.discrepancy_flag) || stmtMismatch || actMismatch || isUnexplainedDeduction;

    if (hasDiscrepancy) discrepancyCount += 1;
    if (isUnexplainedDeduction) unexplainedDeductionCount += 1;

    let reason = 'Matched';
    if (isUnexplainedDeduction) {
      reason = 'Unexplained deduction on employer statement (expected ₹0).';
    } else if (stmtMismatch && statementDiffDec) {
      reason = `Statement differs from expected by ${statementDiffDec.gt(0) ? '+' : ''}₹${roundMoney(statementDiffDec).toLocaleString('en-IN')}.`;
    } else if (actMismatch) {
      reason = `Actual received differs from expected by ${actualDiffDec.gt(0) ? '+' : ''}₹${roundMoney(actualDiffDec).toLocaleString('en-IN')}.`;
    } else if (item.discrepancy_flag) {
      reason = 'Manually flagged for follow-up.';
    } else if (!hasStmt && item.status === 'expected') {
      reason = 'Awaiting employer F&F statement.';
    }

    return {
      id: item.id,
      label: item.label,
      component_type: item.component_type,
      direction: item.direction,
      expectedSigned: roundMoney(expSigned),
      statementSigned: stmtSigned ? roundMoney(stmtSigned) : null,
      actualSigned: roundMoney(actSigned),
      statementDiff: statementDiffDec ? roundMoney(statementDiffDec) : null,
      actualDiff: roundMoney(actualDiffDec),
      hasDiscrepancy,
      isUnexplainedDeduction,
      reason,
    };
  });

  const expectedNet = expCredits.minus(expDeductions);
  const statementNet = stmtCredits.minus(stmtDeductions);
  const actualNet = actCredits.minus(actDeductions);

  return {
    expectedCredits: roundMoney(expCredits),
    expectedDeductions: roundMoney(expDeductions),
    expectedNet: roundMoney(expectedNet),
    statementCredits: roundMoney(stmtCredits),
    statementDeductions: roundMoney(stmtDeductions),
    statementNet: roundMoney(statementNet),
    actualCredits: roundMoney(actCredits),
    actualDeductions: roundMoney(actDeductions),
    actualNet: roundMoney(actualNet),
    netStatementVariance: roundMoney(statementNet.minus(expectedNet)),
    netActualVariance: roundMoney(actualNet.minus(expectedNet)),
    discrepancyCount,
    unexplainedDeductionCount,
    lines,
  };
}

// ============================================================================
// 4. Escalation Helper (Drafts Only + Official Channels Note)
// ============================================================================

export interface EscalationDraft {
  step: number;
  key: 'day_of' | 'hr_polite' | 'payroll_followup' | 'grievance' | 'official_channels';
  title: string;
  audience: string;
  subject: string;
  body: string;
  isNoteOnly?: boolean;
}

export function buildEscalationDrafts(params: {
  planTitle: string;
  lastWorkingDay: string | null;
  relievingDate: string | null;
  expectedNetInr: number;
  clocks: TwoClocksResult;
  discrepancySummary?: string;
}): EscalationDraft[] {
  const lwd = params.lastWorkingDay ?? '[Last Working Day]';
  const rel = params.relievingDate ?? lwd;
  const netStr = `₹${Math.round(params.expectedNetInr || 0).toLocaleString('en-IN')}`;
  const wagesDue = params.clocks.clockA.dueDate ?? '[Statutory Wages Due Date]';
  const policyDue = params.clocks.clockA.companyPolicyDueDate ?? '[Company Policy Date]';
  const gratuityDue = params.clocks.clockB.dueDate ?? '[Gratuity 30-Day Due Date]';
  const discLine = params.discrepancySummary
    ? `\nSpecific item(s) to clarify: ${params.discrepancySummary}\n`
    : '';

  return [
    {
      step: 1,
      key: 'day_of',
      title: 'Step 1 · Day-Of Exit Reminder',
      audience: 'Self / HR Exit Coordinator',
      subject: `Exit Clearance & Full and Final Timeline Confirmation — LWD ${lwd}`,
      body: `Hi [HR / Exit Coordinator Name],\n\nToday (${lwd}) is my last working day. I have completed my handover items and asset return clearance.\n\nCould you please confirm:\n1. Expected date for receiving the itemized Full & Final (F&F) statement and settlement payout.\n2. Expected date for Relieving Letter, Experience Letter, and EPFO Date of Exit update.\n3. Best email contact for post-exit F&F and Form 16 queries.\n\nThank you for your support during my tenure.\n\nBest regards,\n[Your Name]`,
    },
    {
      step: 2,
      key: 'hr_polite',
      title: 'Step 2 · Polite Email to HR',
      audience: 'HR Operations / HRBP',
      subject: `Follow-up: Full & Final Settlement & Exit Documents (LWD: ${lwd})`,
      body: `Hi [HR Team],\n\nHope you are doing well. I am writing to follow up on my Full & Final settlement and exit documents following my last working day on ${lwd} (relieving date: ${rel}).\n\nAs per my records, my estimated net settlement is approximately ${netStr}. While I understand internal payroll cycles (company timeline noted around ${policyDue}), I would appreciate an update on when the itemized F&F breakup and payout will be processed.${discLine}\nPlease also let me know once my EPFO Date of Exit is updated on the employer portal.\n\nThanks & regards,\n[Your Name]`,
    },
    {
      step: 3,
      key: 'payroll_followup',
      title: 'Step 3 · Follow-up to Payroll / Finance',
      audience: 'Payroll & Finance Desk (CC: HRBP)',
      subject: `Action Requested: Itemized F&F Statement & Settlement Status — LWD ${lwd}`,
      body: `Dear Payroll & Finance Team,\n\nI am following up regarding my pending Full & Final settlement (Last Working Day: ${lwd}).\n\nCould you please share:\n1. The itemized F&F calculation sheet (pro-rata salary, leave encashment, gratuity if applicable, reimbursements, and TDS/deductions).\n2. The confirmed disbursement date for the balance dues (statutory wages reference date: ${wagesDue}; gratuity 30-day reference date: ${gratuityDue}).${discLine}\nI am happy to clarify any clearance or reimbursement paperwork if anything is still pending from my side.\n\nRegards,\n[Your Name]`,
    },
    {
      step: 4,
      key: 'grievance',
      title: 'Step 4 · Formal Internal Grievance Escalation',
      audience: 'Head of HR / Employee Relations / Grievance Officer',
      subject: `Formal Escalation: Delayed Full & Final Settlement Beyond Policy Timeline (LWD: ${lwd})`,
      body: `Dear [Head of HR / Grievance Officer],\n\nI am submitting a formal follow-up regarding my pending Full & Final settlement and statutory exit formalities following my separation on ${lwd}.\n\nSummary of prior follow-ups:\n- Exit clearance completed on: ${lwd}\n- Previous HR / Payroll follow-ups sent on: [Insert Dates]\n- Company stated F&F timeline: ${policyDue}\n- Statutory reference milestones: Wages (${wagesDue} — verify Code on Wages s.17(2)), Gratuity (${gratuityDue} — 30-day statutory window)${discLine}\nI kindly request your intervention to resolve the pending calculation and release the undisputed dues along with the itemized F&F statement, relieving letter, and EPFO exit update within 7 working days.\n\nSincerely,\n[Your Name]`,
    },
    {
      step: 5,
      key: 'official_channels',
      title: 'Step 5 · Official Channels Reference (Guidance Only — Verify)',
      audience: 'Statutory Authorities (India)',
      subject: 'Reference: Statutory Escalation Channels (Not Legal Advice)',
      isNoteOnly: true,
      body: `Guidance only — consult a qualified Indian labour/employment professional before filing formal complaints:\n\n1. Unpaid Wages / F&F: Labour Commissioner / Ministry of Labour & Employment SAMADHAN portal (jurisdiction depends on state/central establishment and employee category — verify applicability).\n2. Delayed Gratuity (>30 days): Controlling Authority under the Payment of Gratuity Act (Form N application; simple interest may apply on unjustified delay — verify current state rules).\n3. EPFO Date of Exit / PF Transfer Delay: EPFiGMS (EPFO Grievance Portal) after verifying UAN KYC and employer response.\n4. TDS / Form 16 Mismatch: Verify Form 26AS / AIS on the Income Tax e-Filing portal; escalate missing TDS deposit in writing with payroll first.\n\nKeep all emails, signed clearance receipts, and itemized statements stored encrypted in your Vault.`,
    },
  ];
}
