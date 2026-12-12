import Decimal from 'decimal.js';
import {
  DEFAULT_STATE_STAMP_DUTY_REFERENCE,
  type StateStampDutyEntry,
} from './admin-types';
import { minimiseIdToLast4 } from './relocation-engine';

export type HousingPipelineStage =
  | 'shortlist'
  | 'contacted'
  | 'visit_scheduled'
  | 'visited'
  | 'negotiating'
  | 'rejected'
  | 'chosen';

export type ListingSource = 'portal' | 'broker' | 'friend' | 'direct';
export type FurnishingType = 'unfurnished' | 'semi_furnished' | 'fully_furnished';
export type DepositRefundStatus = 'pending' | 'partial_received' | 'received' | 'disputed';
export type DecisionOptionKey = 'company_housing' | 'rent_now' | 'temporary_first' | 'buy_later';

export const HOUSING_PIPELINE_STAGES: ReadonlyArray<{
  key: HousingPipelineStage;
  label: string;
}> = [
  { key: 'shortlist', label: 'Shortlist' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'visit_scheduled', label: 'Visit Scheduled' },
  { key: 'visited', label: 'Visited' },
  { key: 'negotiating', label: 'Negotiating' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'chosen', label: 'Chosen' },
];

export const CLOSURE_UTILITY_KEYS = [
  { key: 'electricity', label: 'Electricity (final meter reading & bill)' },
  { key: 'water', label: 'Water connection & tanker dues' },
  { key: 'gas_lpg', label: 'Piped Gas / LPG surrender or transfer voucher' },
  { key: 'internet', label: 'Broadband / fiber disconnection & router return' },
  { key: 'society_noc', label: 'Society dues clearance & Move-Out NOC' },
  { key: 'maintenance', label: 'Apartment maintenance & sinking fund dues' },
  { key: 'domestic_help', label: 'Domestic help notice & final settlement' },
  { key: 'subscriptions', label: 'Local subscriptions (newspaper, milk, water cans, cable)' },
] as const;

export type ClosureUtilityKey = (typeof CLOSURE_UTILITY_KEYS)[number]['key'];

export interface ClosureChecklistItem {
  key: ClosureUtilityKey;
  label: string;
  finalReading: string;
  finalDuesInr: number;
  settled: boolean;
  receiptRef: string;
  notes: string;
}

export interface DepositDeductionItem {
  id: string;
  label: string;
  amountInr: number;
  disputed: boolean;
  notes: string;
}

export interface HandoverPhotoRef {
  id: string;
  label: string;
  vaultOrAssetRef: string;
  capturedAt: string;
}

export interface OldHomeExitState {
  landlordName: string;
  leaseNoticePeriodDays: number;
  customNoticeDueDate: string | null;
  noticeDraftMessage: string;
  noticeSentDate: string | null;
  noticeAcknowledged: boolean;
  noticeAcknowledgedDate: string | null;
  deposit: {
    amountInr: number;
    conditions: string;
    expectedRefundDate: string | null;
    deductions: DepositDeductionItem[];
    evidenceRef: string;
    status: DepositRefundStatus;
    receivedAmountInr: number;
    receivedDate: string | null;
    netWorthAccountId: string | null;
    netWorthSyncedAt: string | null;
  };
  closureChecklist: ClosureChecklistItem[];
  handoverInspection: {
    inspectionDate: string | null;
    photos: HandoverPhotoRef[];
    keysReturned: boolean;
    keysReturnedCount: number;
    keysReceiptRef: string;
    addressForwardingSet: boolean;
    addressForwardingNote: string;
    notes: string;
  };
}

export interface SearchWeights {
  cost: number;
  commute: number;
  safety: number;
  amenities: number;
  space: number;
  society: number;
}

export interface ListingScores {
  cost: number;
  commute: number;
  safety: number;
  amenities: number;
  space: number;
  society: number;
}

export interface BudgetConfig {
  estimatedMonthlyUtilitiesInr: number;
  manualMonthlyInHandInr: number;
  useRolePayIncome: boolean;
  useHraTaxEffect: boolean;
  comfortableLimitPct: number;
  stretchLimitPct: number;
}

export const VISIT_CHECKLIST_ITEMS = [
  { key: 'leaks', label: 'Walls, ceilings & bathrooms free of dampness / leaks' },
  { key: 'water_pressure', label: 'Water pressure & hot water in all taps / showers' },
  { key: 'mobile_signal', label: 'Mobile network signal strength across rooms' },
  { key: 'sockets', label: 'Electrical sockets, MCB board & AC points working' },
  { key: 'noise', label: 'Ambient traffic / construction / neighbour noise level' },
  { key: 'ventilation', label: 'Natural light, cross-ventilation & balcony direction' },
  { key: 'locks', label: 'Main door, balcony grills, window latches & safety locks' },
  { key: 'pests', label: 'Signs of pests, cockroaches, termites or seepage under sinks' },
  { key: 'appliances', label: 'Appliances, geysers, fans, chimney & ACs tested' },
  { key: 'parking', label: 'Dedicated car / two-wheeler parking space verified' },
  { key: 'lift', label: 'Lift condition, power backup & service lift availability' },
  { key: 'security', label: 'Gate security, CCTV, visitor app & night lighting' },
] as const;

export type VisitChecklistKey = (typeof VISIT_CHECKLIST_ITEMS)[number]['key'];

export interface VisitChecklistState {
  checks: Record<VisitChecklistKey, 'pending' | 'pass' | 'issue'>;
  photos: Array<{ id: string; label: string; vaultRef: string }>;
  visitNotes: string;
}

export const SCAM_SAFETY_ITEMS = [
  {
    key: 'verify_owner',
    label: 'Verify owner identity & ownership proof (property tax receipt / society share certificate / electricity bill)',
  },
  {
    key: 'visit_before_pay',
    label: 'Visit the actual flat in person before paying any booking token or visit fee',
  },
  {
    key: 'check_duplicate_listings',
    label: 'Beware duplicate listings, stock photos, or rents far below locality average',
  },
  {
    key: 'watermark_id',
    label: 'Share ID copies only when needed and watermark/mark "For Rental Agreement Only — <Date>"',
  },
  {
    key: 'traceable_payments',
    label: 'Pay token, deposit, and rent strictly via traceable channels (UPI / NEFT / IMPS to verified owner account)',
  },
  {
    key: 'keep_receipts',
    label: 'Collect written receipts for every rupee paid and store encrypted copies in Vault',
  },
] as const;

export type ScamSafetyKey = (typeof SCAM_SAFETY_ITEMS)[number]['key'];

export interface ScamSafetyState {
  checks: Record<ScamSafetyKey, boolean>;
  notes: string;
}

export const AGREEMENT_CLAUSE_KEYS = [
  { key: 'owner_tenant_details', label: 'Owner & tenant full legal names and current addresses verified' },
  { key: 'rent_due_date', label: 'Monthly rent amount, due date & payment account verified' },
  { key: 'deposit_refund_terms', label: 'Security deposit amount, interest-free terms & refund window on exit' },
  { key: 'lock_in_period', label: 'Lock-in period (mutual for both landlord and tenant)' },
  { key: 'notice_period', label: 'Notice period duration & mode of delivery (email / WhatsApp / written)' },
  { key: 'escalation_cap', label: 'Annual rent escalation percentage clearly capped' },
  { key: 'maintenance_responsibility', label: 'Society maintenance, sinking fund & club fee responsibility' },
  { key: 'repairs_wear_tear', label: 'Major structural repairs (owner) vs minor wear & tear (tenant)' },
  { key: 'subletting_clause', label: 'Subletting & co-occupancy terms clearly stated' },
  { key: 'guests_policy', label: 'Family & guest stay terms aligned with society bylaws' },
  { key: 'penalties_painting', label: 'Late-fee penalties & painting / cleaning deduction terms fair and capped' },
  { key: 'police_verification', label: 'Police verification / tenancy intimation filing completed' },
  { key: 'stamp_registration', label: 'Stamp duty paid & agreement registered per state reference rules' },
  { key: 'hra_rent_receipt_format', label: 'Monthly rent receipt format agreed for HRA proof (owner name, address, period, PAN where required)' },
] as const;

export type AgreementClauseKey = (typeof AGREEMENT_CLAUSE_KEYS)[number]['key'];

export interface MoveInInventoryItem {
  id: string;
  room: string;
  item: string;
  quantity: number;
  condition: 'good' | 'minor_wear' | 'damaged';
  photoOrVideoVaultRef: string;
  notes: string;
}

export interface FirstWeekIssueItem {
  id: string;
  reportedOn: string;
  title: string;
  category: 'plumbing' | 'electrical' | 'appliances' | 'carpentry' | 'cleaning' | 'society' | 'other';
  status: 'open' | 'acknowledged' | 'resolved';
  landlordResponse: string;
  evidenceVaultRef: string;
}

export interface AgreementMoveInState {
  ownerName: string;
  landlordRelationship: 'unrelated' | 'parent' | 'spouse' | 'sibling' | 'other_relative';
  landlordPanLast4: string;
  propertyAddress: string;
  agreementState: string;
  monthlyRentInr: number;
  depositAmountInr: number;
  lockInMonths: number;
  noticePeriodDays: number;
  annualEscalationPct: number;
  leaseStartDate: string | null;
  lockInEndDate: string | null;
  registrationDate: string | null;
  policeVerificationDueDate: string | null;
  policeVerificationDone: boolean;
  renewalOrEscalationDate: string | null;
  signedCopyVaultRef: string;
  clauses: Record<AgreementClauseKey, boolean>;
  inventoryReport: {
    signedDate: string | null;
    signedReportVaultRef: string;
    videoWalkthroughVaultRef: string;
    items: MoveInInventoryItem[];
  };
  societyMoveIn: {
    nocObtained: boolean;
    liftBooked: boolean;
    liftBookingDate: string | null;
    vehicleStickerApplied: boolean;
    moveTimingWindow: string;
    moveInChargesInr: number;
    notes: string;
  };
  firstWeekIssues: FirstWeekIssueItem[];
}

export interface DecisionAidOptionInput {
  key: DecisionOptionKey;
  label: string;
  enabled: boolean;
  monthlyRentInr: number;
  monthlyMaintenanceInr: number;
  monthlyUtilitiesInr: number;
  depositBlockedInr: number;
  brokerageOrSetupInr: number;
  movingCostInr: number;
  flexibilityScore: number; // 1-5
  commuteMinutes: number;
  notes: string;
}

export interface DecisionAidState {
  annualCostOfCapitalPct: number;
  options: DecisionAidOptionInput[];
}

// =============================================================================
// Defaults
// =============================================================================

export function createDefaultClosureChecklist(): ClosureChecklistItem[] {
  return CLOSURE_UTILITY_KEYS.map((item) => ({
    key: item.key,
    label: item.label,
    finalReading: '',
    finalDuesInr: 0,
    settled: false,
    receiptRef: '',
    notes: '',
  }));
}

export const DEFAULT_OLD_HOME_EXIT: OldHomeExitState = {
  landlordName: '',
  leaseNoticePeriodDays: 30,
  customNoticeDueDate: null,
  noticeDraftMessage:
    'Subject: Notice to Vacate — <Flat / Address>\n\nDear <Landlord Name>,\n\nAs per our rental agreement, please accept this formal notice of our intention to vacate the premises on <Move-Out Date>. We will coordinate utility closures, a joint handover inspection, key return, and the settlement of the refundable security deposit.\n\nPlease acknowledge receipt of this notice.\n\nRegards,\n<Your Name>',
  noticeSentDate: null,
  noticeAcknowledged: false,
  noticeAcknowledgedDate: null,
  deposit: {
    amountInr: 0,
    conditions: 'Subject to final utility clearance and normal wear-and-tear handover inspection.',
    expectedRefundDate: null,
    deductions: [],
    evidenceRef: '',
    status: 'pending',
    receivedAmountInr: 0,
    receivedDate: null,
    netWorthAccountId: null,
    netWorthSyncedAt: null,
  },
  closureChecklist: createDefaultClosureChecklist(),
  handoverInspection: {
    inspectionDate: null,
    photos: [],
    keysReturned: false,
    keysReturnedCount: 0,
    keysReceiptRef: '',
    addressForwardingSet: false,
    addressForwardingNote: '',
    notes: '',
  },
};

export const DEFAULT_SEARCH_WEIGHTS: SearchWeights = {
  cost: 25,
  commute: 25,
  safety: 20,
  amenities: 10,
  space: 10,
  society: 10,
};

export const DEFAULT_LISTING_SCORES: ListingScores = {
  cost: 3,
  commute: 3,
  safety: 3,
  amenities: 3,
  space: 3,
  society: 3,
};

export const DEFAULT_BUDGET_CONFIG: BudgetConfig = {
  estimatedMonthlyUtilitiesInr: 5000,
  manualMonthlyInHandInr: 0,
  useRolePayIncome: true,
  useHraTaxEffect: true,
  comfortableLimitPct: 30,
  stretchLimitPct: 40,
};

export function createDefaultVisitChecklist(): VisitChecklistState {
  const checks = {} as Record<VisitChecklistKey, 'pending' | 'pass' | 'issue'>;
  for (const item of VISIT_CHECKLIST_ITEMS) {
    checks[item.key] = 'pending';
  }
  return {
    checks,
    photos: [],
    visitNotes: '',
  };
}

export function createDefaultScamSafety(): ScamSafetyState {
  const checks = {} as Record<ScamSafetyKey, boolean>;
  for (const item of SCAM_SAFETY_ITEMS) {
    checks[item.key] = false;
  }
  return {
    checks,
    notes: '',
  };
}

export function createDefaultAgreementMoveIn(destState = ''): AgreementMoveInState {
  const clauses = {} as Record<AgreementClauseKey, boolean>;
  for (const c of AGREEMENT_CLAUSE_KEYS) {
    clauses[c.key] = false;
  }
  return {
    ownerName: '',
    landlordRelationship: 'unrelated',
    landlordPanLast4: '',
    propertyAddress: '',
    agreementState: destState,
    monthlyRentInr: 0,
    depositAmountInr: 0,
    lockInMonths: 6,
    noticePeriodDays: 30,
    annualEscalationPct: 5,
    leaseStartDate: null,
    lockInEndDate: null,
    registrationDate: null,
    policeVerificationDueDate: null,
    policeVerificationDone: false,
    renewalOrEscalationDate: null,
    signedCopyVaultRef: '',
    clauses,
    inventoryReport: {
      signedDate: null,
      signedReportVaultRef: '',
      videoWalkthroughVaultRef: '',
      items: [],
    },
    societyMoveIn: {
      nocObtained: false,
      liftBooked: false,
      liftBookingDate: null,
      vehicleStickerApplied: false,
      moveTimingWindow: '09:00 AM – 06:00 PM (check society rules)',
      moveInChargesInr: 0,
      notes: '',
    },
    firstWeekIssues: [],
  };
}

export const DEFAULT_DECISION_AID: DecisionAidState = {
  annualCostOfCapitalPct: 7.0,
  options: [
    {
      key: 'company_housing',
      label: 'Company Housing / Guest House',
      enabled: true,
      monthlyRentInr: 15000,
      monthlyMaintenanceInr: 0,
      monthlyUtilitiesInr: 3000,
      depositBlockedInr: 0,
      brokerageOrSetupInr: 0,
      movingCostInr: 15000,
      flexibilityScore: 4,
      commuteMinutes: 20,
      notes: 'Lower upfront cash; check perquisite valuation with payroll.',
    },
    {
      key: 'rent_now',
      label: 'Rent Long-Term Now',
      enabled: true,
      monthlyRentInr: 38000,
      monthlyMaintenanceInr: 4500,
      monthlyUtilitiesInr: 5000,
      depositBlockedInr: 228000,
      brokerageOrSetupInr: 38000,
      movingCostInr: 35000,
      flexibilityScore: 3,
      commuteMinutes: 30,
      notes: 'Settle in one move; watch lock-in and large blocked deposit.',
    },
    {
      key: 'temporary_first',
      label: 'Temporary Stay First (1–2 mo), Then Rent',
      enabled: true,
      monthlyRentInr: 42000,
      monthlyMaintenanceInr: 2000,
      monthlyUtilitiesInr: 4000,
      depositBlockedInr: 50000,
      brokerageOrSetupInr: 15000,
      movingCostInr: 45000,
      flexibilityScore: 5,
      commuteMinutes: 25,
      notes: 'Inspect localities calmly in person before committing to an 11-month lease.',
    },
    {
      key: 'buy_later',
      label: 'Rent Modest Now, Buy Later',
      enabled: true,
      monthlyRentInr: 30000,
      monthlyMaintenanceInr: 3500,
      monthlyUtilitiesInr: 4500,
      depositBlockedInr: 150000,
      brokerageOrSetupInr: 30000,
      movingCostInr: 30000,
      flexibilityScore: 4,
      commuteMinutes: 35,
      notes: 'Keeps down-payment capital liquid while testing the new city for 12–24 months.',
    },
  ],
};

// =============================================================================
// Helpers
// =============================================================================

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toNonNeg(v: unknown, fallback = 0): number {
  return Math.max(0, toNum(v, fallback));
}

function round2(d: Decimal): number {
  return d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

function toIsoDateOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

export function addCalendarDaysIso(isoDate: string, deltaDays: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Math.trunc(deltaDays)));
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
}

export function diffCalendarDaysIso(targetIso: string, baseIso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetIso) || !/^\d{4}-\d{2}-\d{2}$/.test(baseIso)) {
    return null;
  }
  const [ty, tm, td] = targetIso.split('-').map(Number);
  const [by, bm, bd] = baseIso.split('-').map(Number);
  const tMs = Date.UTC(ty, tm - 1, td);
  const bMs = Date.UTC(by, bm - 1, bd);
  return Math.round((tMs - bMs) / 86_400_000);
}

// =============================================================================
// 1. Notice Due Date Computation (from move_out_date & lease notice period)
// =============================================================================

export interface NoticeDueSummary {
  computedDueDate: string | null;
  effectiveDueDate: string | null;
  daysUntilDue: number | null;
  status: 'not_set' | 'overdue' | 'due_soon' | 'on_track' | 'sent' | 'acknowledged';
}

export function computeNoticeDueDate(params: {
  moveOutDate: string | null;
  leaseNoticePeriodDays: number;
  customNoticeDueDate?: string | null;
  noticeSentDate?: string | null;
  noticeAcknowledged?: boolean;
  todayIso?: string;
}): NoticeDueSummary {
  const todayIso = params.todayIso ?? new Date().toISOString().slice(0, 10);
  const period = Math.max(0, Math.min(365, Math.round(toNum(params.leaseNoticePeriodDays, 30))));
  const computedDueDate = params.moveOutDate
    ? addCalendarDaysIso(params.moveOutDate, -period)
    : null;
  const effectiveDueDate = params.customNoticeDueDate || computedDueDate;
  const daysUntilDue = effectiveDueDate ? diffCalendarDaysIso(effectiveDueDate, todayIso) : null;

  let status: NoticeDueSummary['status'] = 'not_set';
  if (params.noticeAcknowledged) {
    status = 'acknowledged';
  } else if (params.noticeSentDate) {
    status = 'sent';
  } else if (effectiveDueDate && daysUntilDue !== null) {
    if (daysUntilDue < 0) status = 'overdue';
    else if (daysUntilDue <= 7) status = 'due_soon';
    else status = 'on_track';
  }

  return {
    computedDueDate,
    effectiveDueDate,
    daysUntilDue,
    status,
  };
}

// =============================================================================
// 2. Deposit Refund Tracker & Net Worth Receivable Summary
// =============================================================================

export interface DepositSummary {
  grossDepositInr: number;
  totalDeductionsInr: number;
  disputedDeductionsInr: number;
  netExpectedRefundInr: number;
  receivedAmountInr: number;
  outstandingReceivableInr: number;
  status: DepositRefundStatus;
}

export function computeDepositSummary(
  deposit: OldHomeExitState['deposit'],
): DepositSummary {
  const gross = new Decimal(toNonNeg(deposit.amountInr));
  let totalDeductions = new Decimal(0);
  let disputedDeductions = new Decimal(0);

  for (const d of deposit.deductions ?? []) {
    const amt = new Decimal(toNonNeg(d.amountInr));
    totalDeductions = totalDeductions.plus(amt);
    if (d.disputed) {
      disputedDeductions = disputedDeductions.plus(amt);
    }
  }

  const netExpected = Decimal.max(0, gross.minus(totalDeductions));
  const received = new Decimal(toNonNeg(deposit.receivedAmountInr));
  const status: DepositRefundStatus = deposit.status ?? 'pending';

  const outstanding =
    status === 'received'
      ? new Decimal(0)
      : Decimal.max(0, netExpected.minus(received));

  return {
    grossDepositInr: round2(gross),
    totalDeductionsInr: round2(totalDeductions),
    disputedDeductionsInr: round2(disputedDeductions),
    netExpectedRefundInr: round2(netExpected),
    receivedAmountInr: round2(received),
    outstandingReceivableInr: round2(outstanding),
    status,
  };
}

// =============================================================================
// 3. Weighted Listing Scoring (0–100)
// =============================================================================

export interface WeightedScoreResult {
  weightedScore: number; // 0 to 100
  totalWeight: number;
  breakdown: Array<{
    criterion: keyof SearchWeights;
    rating: number; // 0 to 5
    weight: number;
    contribution: number;
  }>;
}

const SCORE_CRITERIA: Array<keyof SearchWeights> = [
  'cost',
  'commute',
  'safety',
  'amenities',
  'space',
  'society',
];

export function scoreListing(
  scores: Partial<ListingScores> | null | undefined,
  weights: Partial<SearchWeights> | null | undefined,
): WeightedScoreResult {
  const normWeights = normalizeSearchWeights(weights);
  const normScores = normalizeListingScores(scores);

  let totalWeightDec = new Decimal(0);
  for (const c of SCORE_CRITERIA) {
    totalWeightDec = totalWeightDec.plus(normWeights[c]);
  }

  if (totalWeightDec.lte(0)) {
    return {
      weightedScore: 0,
      totalWeight: 0,
      breakdown: SCORE_CRITERIA.map((criterion) => ({
        criterion,
        rating: normScores[criterion],
        weight: 0,
        contribution: 0,
      })),
    };
  }

  let weightedSum = new Decimal(0);
  const breakdown: WeightedScoreResult['breakdown'] = [];

  for (const criterion of SCORE_CRITERIA) {
    const rating = normScores[criterion];
    const weight = normWeights[criterion];
    // Normalize 0..5 rating to 0..100 scale, weighted by weight / totalWeight
    const contributionDec = new Decimal(rating)
      .div(5)
      .times(100)
      .times(weight)
      .div(totalWeightDec);
    weightedSum = weightedSum.plus(contributionDec);
    breakdown.push({
      criterion,
      rating,
      weight,
      contribution: round2(contributionDec),
    });
  }

  return {
    weightedScore: round2(weightedSum),
    totalWeight: round2(totalWeightDec),
    breakdown,
  };
}

// =============================================================================
// 4. Housing Budget Meter (with Role & Pay HRA Tax Effect)
// =============================================================================

export interface HousingBudgetMeterInput {
  monthlyRentInr: number;
  monthlyMaintenanceInr: number;
  monthlyUtilitiesInr: number;
  monthlyInHandIncomeInr: number;
  monthlyHraTaxSavingInr?: number;
  useHraEffect?: boolean;
  comfortableLimitPct?: number;
  stretchLimitPct?: number;
}

export interface HousingBudgetMeterResult {
  totalMonthlyHousingCostInr: number;
  hraTaxOffsetMonthlyInr: number;
  effectiveMonthlyHousingCostInr: number;
  monthlyInHandIncomeInr: number;
  grossHousingPctOfIncome: number;
  effectiveHousingPctOfIncome: number;
  remainingMonthlyIncomeInr: number;
  status: 'no_income' | 'comfortable' | 'stretch' | 'over_budget';
}

export function computeHousingBudgetMeter(
  input: HousingBudgetMeterInput,
): HousingBudgetMeterResult {
  const rent = new Decimal(toNonNeg(input.monthlyRentInr));
  const maint = new Decimal(toNonNeg(input.monthlyMaintenanceInr));
  const util = new Decimal(toNonNeg(input.monthlyUtilitiesInr));
  const income = new Decimal(toNonNeg(input.monthlyInHandIncomeInr));
  const hraSaving = input.useHraEffect
    ? new Decimal(toNonNeg(input.monthlyHraTaxSavingInr))
    : new Decimal(0);

  const totalCost = rent.plus(maint).plus(util);
  const effectiveCost = Decimal.max(0, totalCost.minus(hraSaving));

  const comfortableLimit = toNum(input.comfortableLimitPct, 30);
  const stretchLimit = toNum(input.stretchLimitPct, 40);

  if (income.lte(0)) {
    return {
      totalMonthlyHousingCostInr: round2(totalCost),
      hraTaxOffsetMonthlyInr: round2(hraSaving),
      effectiveMonthlyHousingCostInr: round2(effectiveCost),
      monthlyInHandIncomeInr: 0,
      grossHousingPctOfIncome: 0,
      effectiveHousingPctOfIncome: 0,
      remainingMonthlyIncomeInr: round2(effectiveCost.negated()),
      status: 'no_income',
    };
  }

  const grossPct = totalCost.div(income).times(100);
  const effectivePct = effectiveCost.div(income).times(100);
  const remaining = income.minus(effectiveCost);

  let status: HousingBudgetMeterResult['status'] = 'comfortable';
  if (effectivePct.gt(stretchLimit)) {
    status = 'over_budget';
  } else if (effectivePct.gt(comfortableLimit)) {
    status = 'stretch';
  }

  return {
    totalMonthlyHousingCostInr: round2(totalCost),
    hraTaxOffsetMonthlyInr: round2(hraSaving),
    effectiveMonthlyHousingCostInr: round2(effectiveCost),
    monthlyInHandIncomeInr: round2(income),
    grossHousingPctOfIncome: round2(grossPct),
    effectiveHousingPctOfIncome: round2(effectivePct),
    remainingMonthlyIncomeInr: round2(remaining),
    status,
  };
}

// =============================================================================
// 5. Decision Aid Comparator (with Deposit Opportunity Cost of Capital)
// =============================================================================

export interface DecisionAidComparisonRow {
  key: DecisionOptionKey;
  label: string;
  enabled: boolean;
  monthlyDirectCostInr: number;
  depositBlockedInr: number;
  monthlyCostOfCapitalInr: number;
  annualCostOfCapitalInr: number;
  allInMonthlyCostInr: number;
  upfrontCashNeededInr: number;
  twelveMonthTotalOutflowInr: number;
  flexibilityScore: number;
  commuteMinutes: number;
  notes: string;
}

export interface DecisionAidSummary {
  annualCostOfCapitalPct: number;
  rows: DecisionAidComparisonRow[];
  lowestAllInMonthlyKey: DecisionOptionKey | null;
  lowestUpfrontCashKey: DecisionOptionKey | null;
  highestFlexibilityKey: DecisionOptionKey | null;
}

export function computeDecisionAid(state: DecisionAidState): DecisionAidSummary {
  const ratePct = new Decimal(Math.max(0, Math.min(30, toNum(state.annualCostOfCapitalPct, 7))));
  const rows: DecisionAidComparisonRow[] = (state.options ?? []).map((opt) => {
    const rent = new Decimal(toNonNeg(opt.monthlyRentInr));
    const maint = new Decimal(toNonNeg(opt.monthlyMaintenanceInr));
    const util = new Decimal(toNonNeg(opt.monthlyUtilitiesInr));
    const directMonthly = rent.plus(maint).plus(util);

    const depositBlocked = new Decimal(toNonNeg(opt.depositBlockedInr));
    const annualCoc = depositBlocked.times(ratePct).div(100);
    const monthlyCoc = annualCoc.div(12);
    const allInMonthly = directMonthly.plus(monthlyCoc);

    const brokerage = new Decimal(toNonNeg(opt.brokerageOrSetupInr));
    const moving = new Decimal(toNonNeg(opt.movingCostInr));
    // Upfront cash = deposit + brokerage/setup + moving + 1st month rent/maint
    const upfrontCash = depositBlocked.plus(brokerage).plus(moving).plus(rent).plus(maint);
    // 12-month economic cost = 12 * all-in monthly + non-refundable brokerage & moving
    const twelveMonthEconomic = allInMonthly.times(12).plus(brokerage).plus(moving);

    return {
      key: opt.key,
      label: opt.label,
      enabled: opt.enabled !== false,
      monthlyDirectCostInr: round2(directMonthly),
      depositBlockedInr: round2(depositBlocked),
      monthlyCostOfCapitalInr: round2(monthlyCoc),
      annualCostOfCapitalInr: round2(annualCoc),
      allInMonthlyCostInr: round2(allInMonthly),
      upfrontCashNeededInr: round2(upfrontCash),
      twelveMonthTotalOutflowInr: round2(twelveMonthEconomic),
      flexibilityScore: Math.max(1, Math.min(5, Math.round(toNum(opt.flexibilityScore, 3)))),
      commuteMinutes: Math.max(0, Math.round(toNum(opt.commuteMinutes, 0))),
      notes: opt.notes ?? '',
    };
  });

  const active = rows.filter((r) => r.enabled);
  const lowestAllInMonthlyKey =
    active.length > 0
      ? active.reduce((best, cur) => (cur.allInMonthlyCostInr < best.allInMonthlyCostInr ? cur : best)).key
      : null;
  const lowestUpfrontCashKey =
    active.length > 0
      ? active.reduce((best, cur) => (cur.upfrontCashNeededInr < best.upfrontCashNeededInr ? cur : best)).key
      : null;
  const highestFlexibilityKey =
    active.length > 0
      ? active.reduce((best, cur) => (cur.flexibilityScore > best.flexibilityScore ? cur : best)).key
      : null;

  return {
    annualCostOfCapitalPct: round2(ratePct),
    rows,
    lowestAllInMonthlyKey,
    lowestUpfrontCashKey,
    highestFlexibilityKey,
  };
}

// =============================================================================
// 6. State Stamp Duty & Registration Reference Lookup (flagged Verify)
// =============================================================================

export function lookupStateStampDuty(
  stateName: string | null | undefined,
  entries: StateStampDutyEntry[] = DEFAULT_STATE_STAMP_DUTY_REFERENCE,
): StateStampDutyEntry {
  const cleaned = (stateName ?? '').trim().toLowerCase();
  if (cleaned) {
    const exact = entries.find((e) => e.state.toLowerCase() === cleaned);
    if (exact) return exact;
    const partial = entries.find(
      (e) => cleaned.includes(e.state.toLowerCase()) || e.state.toLowerCase().includes(cleaned),
    );
    if (partial) return partial;
  }

  return {
    state: stateName?.trim() || 'Other Indian State / UT',
    leaveAndLicenseRateNote:
      'Stamp duty for residential leases varies by state (commonly 0.25%–2% of annual rent or fixed e-stamp for 11-month leases). Check your state IGR / SHCIL portal.',
    registrationFeeNote:
      'Under Section 17 of the Registration Act, 1908, leases of 12 months or longer require mandatory registration with the Sub-Registrar (verify local state fee schedule).',
    eStampPortal: 'SHCIL e-Stamp / State IGR Portal',
    policeVerificationRequired: true,
    policeVerificationNote:
      'Many Indian cities require online tenant intimation / police verification within 7–30 days of move-in. Verify with your local police commissionerate and RWA.',
    elevenMonthRuleNote:
      '11-month residential agreements are commonly executed on non-judicial e-stamp paper, though certain states (e.g., Maharashtra, Tamil Nadu) have specific registration / rent authority portals.',
    source: 'Indian Registration Act, 1908 & State Stamp Schedules (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  };
}

// =============================================================================
// Normalizers
// =============================================================================

export function normalizeOldHomeExit(raw: unknown): OldHomeExitState {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const dep = (obj.deposit && typeof obj.deposit === 'object' ? obj.deposit : {}) as Record<
    string,
    unknown
  >;
  const hand = (
    obj.handoverInspection && typeof obj.handoverInspection === 'object'
      ? obj.handoverInspection
      : {}
  ) as Record<string, unknown>;

  const rawChecklist = Array.isArray(obj.closureChecklist) ? obj.closureChecklist : [];
  const checklistByKey = new Map<string, Record<string, unknown>>();
  for (const entry of rawChecklist) {
    if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).key === 'string') {
      checklistByKey.set(String((entry as Record<string, unknown>).key), entry as Record<string, unknown>);
    }
  }

  const closureChecklist: ClosureChecklistItem[] = CLOSURE_UTILITY_KEYS.map((def) => {
    const match = checklistByKey.get(def.key);
    return {
      key: def.key,
      label: def.label,
      finalReading: typeof match?.finalReading === 'string' ? match.finalReading.slice(0, 120) : '',
      finalDuesInr: toNonNeg(match?.finalDuesInr, 0),
      settled: Boolean(match?.settled),
      receiptRef: typeof match?.receiptRef === 'string' ? match.receiptRef.slice(0, 160) : '',
      notes: typeof match?.notes === 'string' ? match.notes.slice(0, 500) : '',
    };
  });

  const rawDeductions = Array.isArray(dep.deductions) ? dep.deductions : [];
  const deductions: DepositDeductionItem[] = rawDeductions
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
    .slice(0, 30)
    .map((d, idx) => ({
      id: typeof d.id === 'string' && d.id.trim() ? d.id.trim() : `ded-${idx + 1}`,
      label: typeof d.label === 'string' ? d.label.trim().slice(0, 180) : 'Deduction',
      amountInr: toNonNeg(d.amountInr, 0),
      disputed: Boolean(d.disputed),
      notes: typeof d.notes === 'string' ? d.notes.slice(0, 400) : '',
    }));

  const rawPhotos = Array.isArray(hand.photos) ? hand.photos : [];
  const photos: HandoverPhotoRef[] = rawPhotos
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
    .slice(0, 40)
    .map((p, idx) => ({
      id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `photo-${idx + 1}`,
      label: typeof p.label === 'string' ? p.label.trim().slice(0, 160) : 'Inspection Photo',
      vaultOrAssetRef:
        typeof p.vaultOrAssetRef === 'string' ? p.vaultOrAssetRef.trim().slice(0, 160) : '',
      capturedAt: typeof p.capturedAt === 'string' ? p.capturedAt.slice(0, 40) : '',
    }));

  const validStatuses: DepositRefundStatus[] = ['pending', 'partial_received', 'received', 'disputed'];
  const depStatus = validStatuses.includes(dep.status as DepositRefundStatus)
    ? (dep.status as DepositRefundStatus)
    : 'pending';

  return {
    landlordName: typeof obj.landlordName === 'string' ? obj.landlordName.slice(0, 160) : '',
    leaseNoticePeriodDays: Math.max(0, Math.min(365, Math.round(toNum(obj.leaseNoticePeriodDays, 30)))),
    customNoticeDueDate: toIsoDateOrNull(obj.customNoticeDueDate),
    noticeDraftMessage:
      typeof obj.noticeDraftMessage === 'string' && obj.noticeDraftMessage.length > 0
        ? obj.noticeDraftMessage.slice(0, 4000)
        : DEFAULT_OLD_HOME_EXIT.noticeDraftMessage,
    noticeSentDate: toIsoDateOrNull(obj.noticeSentDate),
    noticeAcknowledged: Boolean(obj.noticeAcknowledged),
    noticeAcknowledgedDate: toIsoDateOrNull(obj.noticeAcknowledgedDate),
    deposit: {
      amountInr: toNonNeg(dep.amountInr, 0),
      conditions:
        typeof dep.conditions === 'string'
          ? dep.conditions.slice(0, 1000)
          : DEFAULT_OLD_HOME_EXIT.deposit.conditions,
      expectedRefundDate: toIsoDateOrNull(dep.expectedRefundDate),
      deductions,
      evidenceRef: typeof dep.evidenceRef === 'string' ? dep.evidenceRef.slice(0, 200) : '',
      status: depStatus,
      receivedAmountInr: toNonNeg(dep.receivedAmountInr, 0),
      receivedDate: toIsoDateOrNull(dep.receivedDate),
      netWorthAccountId:
        typeof dep.netWorthAccountId === 'string' && dep.netWorthAccountId.trim()
          ? dep.netWorthAccountId.trim()
          : null,
      netWorthSyncedAt:
        typeof dep.netWorthSyncedAt === 'string' && dep.netWorthSyncedAt.trim()
          ? dep.netWorthSyncedAt.trim()
          : null,
    },
    closureChecklist,
    handoverInspection: {
      inspectionDate: toIsoDateOrNull(hand.inspectionDate),
      photos,
      keysReturned: Boolean(hand.keysReturned),
      keysReturnedCount: Math.max(0, Math.min(50, Math.round(toNum(hand.keysReturnedCount, 0)))),
      keysReceiptRef: typeof hand.keysReceiptRef === 'string' ? hand.keysReceiptRef.slice(0, 180) : '',
      addressForwardingSet: Boolean(hand.addressForwardingSet),
      addressForwardingNote:
        typeof hand.addressForwardingNote === 'string' ? hand.addressForwardingNote.slice(0, 500) : '',
      notes: typeof hand.notes === 'string' ? hand.notes.slice(0, 2000) : '',
    },
  };
}

export function normalizeSearchWeights(raw: unknown): SearchWeights {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    cost: Math.max(0, Math.min(100, toNum(obj.cost, DEFAULT_SEARCH_WEIGHTS.cost))),
    commute: Math.max(0, Math.min(100, toNum(obj.commute, DEFAULT_SEARCH_WEIGHTS.commute))),
    safety: Math.max(0, Math.min(100, toNum(obj.safety, DEFAULT_SEARCH_WEIGHTS.safety))),
    amenities: Math.max(0, Math.min(100, toNum(obj.amenities, DEFAULT_SEARCH_WEIGHTS.amenities))),
    space: Math.max(0, Math.min(100, toNum(obj.space, DEFAULT_SEARCH_WEIGHTS.space))),
    society: Math.max(0, Math.min(100, toNum(obj.society, DEFAULT_SEARCH_WEIGHTS.society))),
  };
}

export function normalizeListingScores(raw: unknown): ListingScores {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const clamp5 = (val: unknown, fb: number) => Math.max(0, Math.min(5, toNum(val, fb)));
  return {
    cost: clamp5(obj.cost, DEFAULT_LISTING_SCORES.cost),
    commute: clamp5(obj.commute, DEFAULT_LISTING_SCORES.commute),
    safety: clamp5(obj.safety, DEFAULT_LISTING_SCORES.safety),
    amenities: clamp5(obj.amenities, DEFAULT_LISTING_SCORES.amenities),
    space: clamp5(obj.space, DEFAULT_LISTING_SCORES.space),
    society: clamp5(obj.society, DEFAULT_LISTING_SCORES.society),
  };
}

export function normalizeBudgetConfig(raw: unknown): BudgetConfig {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    estimatedMonthlyUtilitiesInr: toNonNeg(
      obj.estimatedMonthlyUtilitiesInr,
      DEFAULT_BUDGET_CONFIG.estimatedMonthlyUtilitiesInr,
    ),
    manualMonthlyInHandInr: toNonNeg(obj.manualMonthlyInHandInr, 0),
    useRolePayIncome: obj.useRolePayIncome !== false,
    useHraTaxEffect: obj.useHraTaxEffect !== false,
    comfortableLimitPct: Math.max(5, Math.min(80, toNum(obj.comfortableLimitPct, 30))),
    stretchLimitPct: Math.max(10, Math.min(90, toNum(obj.stretchLimitPct, 40))),
  };
}

export function normalizeVisitChecklist(raw: unknown): VisitChecklistState {
  const base = createDefaultVisitChecklist();
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawChecks = (obj.checks && typeof obj.checks === 'object' ? obj.checks : {}) as Record<
    string,
    unknown
  >;

  for (const item of VISIT_CHECKLIST_ITEMS) {
    const val = rawChecks[item.key];
    if (val === 'pass' || val === 'issue' || val === 'pending') {
      base.checks[item.key] = val;
    }
  }

  const rawPhotos = Array.isArray(obj.photos) ? obj.photos : [];
  base.photos = rawPhotos
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
    .slice(0, 30)
    .map((p, idx) => ({
      id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `vphoto-${idx + 1}`,
      label: typeof p.label === 'string' ? p.label.slice(0, 140) : 'Visit Photo',
      vaultRef: typeof p.vaultRef === 'string' ? p.vaultRef.slice(0, 160) : '',
    }));

  base.visitNotes = typeof obj.visitNotes === 'string' ? obj.visitNotes.slice(0, 2000) : '';
  return base;
}

export function normalizeScamSafety(raw: unknown): ScamSafetyState {
  const base = createDefaultScamSafety();
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawChecks = (obj.checks && typeof obj.checks === 'object' ? obj.checks : {}) as Record<
    string,
    unknown
  >;

  for (const item of SCAM_SAFETY_ITEMS) {
    base.checks[item.key] = Boolean(rawChecks[item.key]);
  }
  base.notes = typeof obj.notes === 'string' ? obj.notes.slice(0, 1500) : '';
  return base;
}

export function normalizeAgreementMoveIn(raw: unknown, destState = ''): AgreementMoveInState {
  const base = createDefaultAgreementMoveIn(destState);
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawClauses = (obj.clauses && typeof obj.clauses === 'object' ? obj.clauses : {}) as Record<
    string,
    unknown
  >;

  for (const item of AGREEMENT_CLAUSE_KEYS) {
    base.clauses[item.key] = Boolean(rawClauses[item.key]);
  }

  const validRels = ['unrelated', 'parent', 'spouse', 'sibling', 'other_relative'] as const;
  const rel = validRels.includes(obj.landlordRelationship as (typeof validRels)[number])
    ? (obj.landlordRelationship as AgreementMoveInState['landlordRelationship'])
    : 'unrelated';

  const inv = (
    obj.inventoryReport && typeof obj.inventoryReport === 'object' ? obj.inventoryReport : {}
  ) as Record<string, unknown>;
  const soc = (
    obj.societyMoveIn && typeof obj.societyMoveIn === 'object' ? obj.societyMoveIn : {}
  ) as Record<string, unknown>;

  const rawInvItems = Array.isArray(inv.items) ? inv.items : [];
  const invItems: MoveInInventoryItem[] = rawInvItems
    .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === 'object'))
    .slice(0, 80)
    .map((i, idx) => ({
      id: typeof i.id === 'string' && i.id.trim() ? i.id.trim() : `inv-${idx + 1}`,
      room: typeof i.room === 'string' ? i.room.slice(0, 80) : 'Living Room',
      item: typeof i.item === 'string' ? i.item.slice(0, 160) : '',
      quantity: Math.max(1, Math.min(999, Math.round(toNum(i.quantity, 1)))),
      condition:
        i.condition === 'minor_wear' || i.condition === 'damaged' ? i.condition : 'good',
      photoOrVideoVaultRef:
        typeof i.photoOrVideoVaultRef === 'string' ? i.photoOrVideoVaultRef.slice(0, 160) : '',
      notes: typeof i.notes === 'string' ? i.notes.slice(0, 400) : '',
    }));

  const rawIssues = Array.isArray(obj.firstWeekIssues) ? obj.firstWeekIssues : [];
  const issueCategories = [
    'plumbing',
    'electrical',
    'appliances',
    'carpentry',
    'cleaning',
    'society',
    'other',
  ] as const;
  const firstWeekIssues: FirstWeekIssueItem[] = rawIssues
    .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === 'object'))
    .slice(0, 60)
    .map((i, idx) => ({
      id: typeof i.id === 'string' && i.id.trim() ? i.id.trim() : `iss-${idx + 1}`,
      reportedOn: toIsoDateOrNull(i.reportedOn) ?? new Date().toISOString().slice(0, 10),
      title: typeof i.title === 'string' ? i.title.slice(0, 200) : 'Issue',
      category: issueCategories.includes(i.category as (typeof issueCategories)[number])
        ? (i.category as FirstWeekIssueItem['category'])
        : 'other',
      status:
        i.status === 'acknowledged' || i.status === 'resolved' ? i.status : 'open',
      landlordResponse:
        typeof i.landlordResponse === 'string' ? i.landlordResponse.slice(0, 500) : '',
      evidenceVaultRef:
        typeof i.evidenceVaultRef === 'string' ? i.evidenceVaultRef.slice(0, 160) : '',
    }));

  const rawPan = typeof obj.landlordPanLast4 === 'string' ? obj.landlordPanLast4.trim() : '';

  return {
    ownerName: typeof obj.ownerName === 'string' ? obj.ownerName.slice(0, 160) : '',
    landlordRelationship: rel,
    landlordPanLast4: rawPan ? (minimiseIdToLast4(rawPan) ?? '') : '',
    propertyAddress: typeof obj.propertyAddress === 'string' ? obj.propertyAddress.slice(0, 500) : '',
    agreementState:
      typeof obj.agreementState === 'string' && obj.agreementState.trim()
        ? obj.agreementState.trim().slice(0, 80)
        : destState,
    monthlyRentInr: toNonNeg(obj.monthlyRentInr, 0),
    depositAmountInr: toNonNeg(obj.depositAmountInr, 0),
    lockInMonths: Math.max(0, Math.min(60, Math.round(toNum(obj.lockInMonths, 6)))),
    noticePeriodDays: Math.max(0, Math.min(365, Math.round(toNum(obj.noticePeriodDays, 30)))),
    annualEscalationPct: Math.max(0, Math.min(50, toNum(obj.annualEscalationPct, 5))),
    leaseStartDate: toIsoDateOrNull(obj.leaseStartDate),
    lockInEndDate: toIsoDateOrNull(obj.lockInEndDate),
    registrationDate: toIsoDateOrNull(obj.registrationDate),
    policeVerificationDueDate: toIsoDateOrNull(obj.policeVerificationDueDate),
    policeVerificationDone: Boolean(obj.policeVerificationDone),
    renewalOrEscalationDate: toIsoDateOrNull(obj.renewalOrEscalationDate),
    signedCopyVaultRef:
      typeof obj.signedCopyVaultRef === 'string' ? obj.signedCopyVaultRef.slice(0, 180) : '',
    clauses: base.clauses,
    inventoryReport: {
      signedDate: toIsoDateOrNull(inv.signedDate),
      signedReportVaultRef:
        typeof inv.signedReportVaultRef === 'string' ? inv.signedReportVaultRef.slice(0, 180) : '',
      videoWalkthroughVaultRef:
        typeof inv.videoWalkthroughVaultRef === 'string'
          ? inv.videoWalkthroughVaultRef.slice(0, 180)
          : '',
      items: invItems,
    },
    societyMoveIn: {
      nocObtained: Boolean(soc.nocObtained),
      liftBooked: Boolean(soc.liftBooked),
      liftBookingDate: toIsoDateOrNull(soc.liftBookingDate),
      vehicleStickerApplied: Boolean(soc.vehicleStickerApplied),
      moveTimingWindow:
        typeof soc.moveTimingWindow === 'string'
          ? soc.moveTimingWindow.slice(0, 160)
          : base.societyMoveIn.moveTimingWindow,
      moveInChargesInr: toNonNeg(soc.moveInChargesInr, 0),
      notes: typeof soc.notes === 'string' ? soc.notes.slice(0, 1000) : '',
    },
    firstWeekIssues,
  };
}

export function normalizeDecisionAid(raw: unknown): DecisionAidState {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawOptions = Array.isArray(obj.options) ? obj.options : [];
  const byKey = new Map<string, Record<string, unknown>>();
  for (const item of rawOptions) {
    if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).key === 'string') {
      byKey.set(String((item as Record<string, unknown>).key), item as Record<string, unknown>);
    }
  }

  const options: DecisionAidOptionInput[] = DEFAULT_DECISION_AID.options.map((def) => {
    const m = byKey.get(def.key);
    if (!m) return { ...def };
    return {
      key: def.key,
      label: typeof m.label === 'string' && m.label.trim() ? m.label.slice(0, 120) : def.label,
      enabled: m.enabled !== false,
      monthlyRentInr: toNonNeg(m.monthlyRentInr, def.monthlyRentInr),
      monthlyMaintenanceInr: toNonNeg(m.monthlyMaintenanceInr, def.monthlyMaintenanceInr),
      monthlyUtilitiesInr: toNonNeg(m.monthlyUtilitiesInr, def.monthlyUtilitiesInr),
      depositBlockedInr: toNonNeg(m.depositBlockedInr, def.depositBlockedInr),
      brokerageOrSetupInr: toNonNeg(m.brokerageOrSetupInr, def.brokerageOrSetupInr),
      movingCostInr: toNonNeg(m.movingCostInr, def.movingCostInr),
      flexibilityScore: Math.max(1, Math.min(5, Math.round(toNum(m.flexibilityScore, def.flexibilityScore)))),
      commuteMinutes: Math.max(0, Math.round(toNum(m.commuteMinutes, def.commuteMinutes))),
      notes: typeof m.notes === 'string' ? m.notes.slice(0, 500) : def.notes,
    };
  });

  return {
    annualCostOfCapitalPct: Math.max(
      0,
      Math.min(30, toNum(obj.annualCostOfCapitalPct, DEFAULT_DECISION_AID.annualCostOfCapitalPct)),
    ),
    options,
  };
}
