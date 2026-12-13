import Decimal from 'decimal.js';
import { addDaysIso, type RelocationClaimStatus, type RelocationWhoPays } from './relocation-engine';

/**
 * Pure Relocation Budget, Monthly Cash-Flow & Liquidity Engine (Decimal.js)
 *
 * Categories:
 *  - exit, deposits_brokerage, rent_overlap, movers, travel,
 *    temporary_stay, setup_purchases, fees, other (+ contingency %)
 */

export const BUDGET_CATEGORIES = [
  { key: 'exit', label: 'Exit & Notice' },
  { key: 'deposits_brokerage', label: 'Deposits & Brokerage' },
  { key: 'rent_overlap', label: 'Rent Overlap' },
  { key: 'movers', label: 'Movers & Packing' },
  { key: 'travel', label: 'Travel' },
  { key: 'temporary_stay', label: 'Temporary Stay' },
  { key: 'setup_purchases', label: 'Setup Purchases' },
  { key: 'fees', label: 'Fees (Stamp Duty, Registration, RTO)' },
  { key: 'other', label: 'Other' },
] as const;

export type BudgetCategoryKey = (typeof BUDGET_CATEGORIES)[number]['key'];

export interface BudgetCostItemInput {
  id: string;
  category: string;
  item: string;
  estimate: number;
  actual: number;
  paid_on: string | null;
  who_pays: RelocationWhoPays;
  reimbursable: boolean;
  claim_status: RelocationClaimStatus;
  claim_deadline: string | null;
  reimbursed_on: string | null;
  receipt_ref?: string;
  notes?: string;
}

export interface BudgetCategoryBreakdown {
  key: BudgetCategoryKey;
  label: string;
  estimate: number;
  actual: number;
  selfOutflow: number;
  employerShare: number;
  sharedShare: number;
  reimbursablePending: number;
  reimbursed: number;
  itemCount: number;
}

export interface MonthlyCashFlowPoint {
  month: string; // YYYY-MM
  label: string; // e.g., Jul 2026
  depositOut: number;
  rentAndMovingOut: number;
  totalOut: number;
  depositRefundIn: number;
  reimbursementIn: number;
  totalIn: number;
  netFlow: number; // totalIn - totalOut
  cumulativeCashNeeded: number; // max(0, cumulative outflows - cumulative inflows)
}

export interface BudgetCashFlowSummary {
  budgetTotal: number;
  contingencyPct: number;
  totalEstimate: number;
  contingencyEstimate: number;
  projectedTotalWithContingency: number;
  totalActual: number;
  selfActual: number;
  employerActual: number;
  sharedActual: number;
  reimbursableTotal: number;
  reimbursablePending: number;
  reimbursedTotal: number;
  overdueClaimsCount: number;
  overdueClaimsAmount: number;
  categories: BudgetCategoryBreakdown[];
  monthlyTimeline: MonthlyCashFlowPoint[];
  firstSalaryCutoffDate: string | null;
  moneyNeededBeforeFirstSalary: number;
  liquidAssetsInr: number | null;
  liquidityShortfallInr: number;
  exceedsLiquidAssets: boolean;
}

function round2(d: Decimal): number {
  return Number(d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2));
}

function safeDec(v: number | string | null | undefined): Decimal {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) return new Decimal(0);
  return new Decimal(n);
}

/**
 * Normalizes both canonical keys and legacy display labels into one of the 9 canonical categories.
 */
export function normalizeBudgetCategory(raw: string | null | undefined): BudgetCategoryKey {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (s === 'exit' || s.includes('notice') || s.includes('buyout') || s.includes('clawback')) {
    return 'exit';
  }
  if (s === 'deposits_brokerage' || s.includes('deposit') || s.includes('broker')) {
    return 'deposits_brokerage';
  }
  if (s === 'rent_overlap' || s.includes('rent')) {
    return 'rent_overlap';
  }
  if (s === 'movers' || s.includes('mover') || s.includes('packer') || s.includes('transit')) {
    return 'movers';
  }
  if (s === 'travel' || s.includes('flight') || s.includes('train') || s.includes('vehicle transport')) {
    return 'travel';
  }
  if (s === 'temporary_stay' || s.includes('temp') || s.includes('hotel') || s.includes('stay')) {
    return 'temporary_stay';
  }
  if (
    s === 'setup_purchases' ||
    s.includes('setup') ||
    s.includes('utility') ||
    s.includes('broadband') ||
    s.includes('furniture') ||
    s.includes('appliance') ||
    s.includes('purchase')
  ) {
    return 'setup_purchases';
  }
  if (
    s === 'fees' ||
    s.includes('stamp') ||
    s.includes('registration') ||
    s.includes('rto') ||
    s.includes('document') ||
    s.includes('fee')
  ) {
    return 'fees';
  }
  return 'other';
}

function monthKeyFromIso(iso: string | null | undefined, fallbackIso: string): string {
  const s = iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : fallbackIso;
  return s.slice(0, 7);
}

function formatMonthLabel(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return ym;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(dt);
}

export interface ComputeBudgetCashFlowInput {
  costs: BudgetCostItemInput[];
  budgetTotal: number;
  contingencyPct?: number;
  moveOutDate?: string | null;
  moveInDate?: string | null;
  joiningDate?: string | null;
  oldDepositExpectedRefund?: number;
  oldDepositExpectedDate?: string | null;
  oldDepositReceived?: boolean;
  newHomeDeposit?: number;
  newHomeMonthlyRent?: number;
  liquidAssetsInr?: number | null;
  todayIso?: string;
}

export function computeRelocationBudgetAndCashFlow(
  input: ComputeBudgetCashFlowInput,
): BudgetCashFlowSummary {
  const todayIso = input.todayIso || new Date().toISOString().slice(0, 10);
  const contingencyPct = Math.min(Math.max(Number(input.contingencyPct ?? 10) || 0, 0), 50);
  const budgetTotal = round2(safeDec(input.budgetTotal));

  const byCat = new Map<
    BudgetCategoryKey,
    {
      estimate: Decimal;
      actual: Decimal;
      selfOutflow: Decimal;
      employerShare: Decimal;
      sharedShare: Decimal;
      reimbursablePending: Decimal;
      reimbursed: Decimal;
      itemCount: number;
    }
  >();

  for (const c of BUDGET_CATEGORIES) {
    byCat.set(c.key, {
      estimate: new Decimal(0),
      actual: new Decimal(0),
      selfOutflow: new Decimal(0),
      employerShare: new Decimal(0),
      sharedShare: new Decimal(0),
      reimbursablePending: new Decimal(0),
      reimbursed: new Decimal(0),
      itemCount: 0,
    });
  }

  let totalEstimate = new Decimal(0);
  let totalActual = new Decimal(0);
  let selfActual = new Decimal(0);
  let employerActual = new Decimal(0);
  let sharedActual = new Decimal(0);
  let reimbursableTotal = new Decimal(0);
  let reimbursablePending = new Decimal(0);
  let reimbursedTotal = new Decimal(0);
  let overdueClaimsCount = 0;
  let overdueClaimsAmount = new Decimal(0);

  // First salary is typically ~30 days after joining_date
  const firstSalaryCutoffDate = input.joiningDate
    ? addDaysIso(input.joiningDate, 30)
    : input.moveInDate
      ? addDaysIso(input.moveInDate, 30)
      : addDaysIso(todayIso, 45);

  const monthBuckets = new Map<
    string,
    { depositOut: Decimal; rentAndMovingOut: Decimal; depositRefundIn: Decimal; reimbursementIn: Decimal }
  >();

  const ensureMonth = (ym: string) => {
    let b = monthBuckets.get(ym);
    if (!b) {
      b = {
        depositOut: new Decimal(0),
        rentAndMovingOut: new Decimal(0),
        depositRefundIn: new Decimal(0),
        reimbursementIn: new Decimal(0),
      };
      monthBuckets.set(ym, b);
    }
    return b;
  };

  let outBeforeFirstSalary = new Decimal(0);
  let inBeforeFirstSalary = new Decimal(0);

  const defaultOutDate = input.moveOutDate || input.moveInDate || todayIso;

  for (const item of input.costs) {
    const catKey = normalizeBudgetCategory(item.category);
    const bucket = byCat.get(catKey)!;
    const est = safeDec(item.estimate);
    const act = safeDec(item.actual);
    const effectiveSpend = act.gt(0) ? act : est;

    bucket.itemCount += 1;
    bucket.estimate = bucket.estimate.plus(est);
    bucket.actual = bucket.actual.plus(act);

    totalEstimate = totalEstimate.plus(est);
    totalActual = totalActual.plus(act);

    if (item.who_pays === 'self') {
      selfActual = selfActual.plus(act);
      bucket.selfOutflow = bucket.selfOutflow.plus(effectiveSpend);
    } else if (item.who_pays === 'employer') {
      employerActual = employerActual.plus(act);
      bucket.employerShare = bucket.employerShare.plus(effectiveSpend);
    } else {
      sharedActual = sharedActual.plus(act);
      bucket.sharedShare = bucket.sharedShare.plus(effectiveSpend);
    }

    // Reimbursable claims
    if (item.reimbursable) {
      reimbursableTotal = reimbursableTotal.plus(effectiveSpend);
      if (item.claim_status === 'reimbursed') {
        reimbursedTotal = reimbursedTotal.plus(effectiveSpend);
        bucket.reimbursed = bucket.reimbursed.plus(effectiveSpend);
      } else if (item.claim_status !== 'rejected' && item.claim_status !== 'not_applicable') {
        reimbursablePending = reimbursablePending.plus(effectiveSpend);
        bucket.reimbursablePending = bucket.reimbursablePending.plus(effectiveSpend);
        if (item.claim_deadline && item.claim_deadline < todayIso) {
          overdueClaimsCount += 1;
          overdueClaimsAmount = overdueClaimsAmount.plus(effectiveSpend);
        }
      }
    }

    // Cash-flow placement (employer direct-billed non-reimbursable doesn't hit user's pocket)
    const userPaysUpfront = item.who_pays !== 'employer' || item.reimbursable;
    if (userPaysUpfront && effectiveSpend.gt(0)) {
      const cashOut = item.who_pays === 'shared' ? effectiveSpend.div(2) : effectiveSpend;
      const outDate = item.paid_on || defaultOutDate;
      const mBucket = ensureMonth(monthKeyFromIso(outDate, todayIso));
      if (catKey === 'deposits_brokerage') {
        mBucket.depositOut = mBucket.depositOut.plus(cashOut);
      } else {
        mBucket.rentAndMovingOut = mBucket.rentAndMovingOut.plus(cashOut);
      }
      if (!firstSalaryCutoffDate || outDate <= firstSalaryCutoffDate) {
        outBeforeFirstSalary = outBeforeFirstSalary.plus(cashOut);
      }
    }

    // Reimbursement inflow placement
    if (item.reimbursable && item.claim_status !== 'rejected' && effectiveSpend.gt(0)) {
      const reimbDate =
        item.reimbursed_on ||
        (item.claim_deadline ? addDaysIso(item.claim_deadline, 15) : null) ||
        (firstSalaryCutoffDate ? addDaysIso(firstSalaryCutoffDate, 15) : addDaysIso(todayIso, 45)) ||
        todayIso;
      const mIn = ensureMonth(monthKeyFromIso(reimbDate, todayIso));
      mIn.reimbursementIn = mIn.reimbursementIn.plus(effectiveSpend);
      if (firstSalaryCutoffDate && reimbDate <= firstSalaryCutoffDate) {
        inBeforeFirstSalary = inBeforeFirstSalary.plus(effectiveSpend);
      }
    }
  }

  // Optional housing deposit outflow if not already captured in costs
  const hasDepositCost = input.costs.some(
    (c) => normalizeBudgetCategory(c.category) === 'deposits_brokerage' && (c.actual > 0 || c.estimate > 0),
  );
  if (!hasDepositCost && input.newHomeDeposit && input.newHomeDeposit > 0) {
    const depOut = safeDec(input.newHomeDeposit);
    const depDate = input.moveInDate || defaultOutDate;
    const mDep = ensureMonth(monthKeyFromIso(depDate, todayIso));
    mDep.depositOut = mDep.depositOut.plus(depOut);
    if (!firstSalaryCutoffDate || depDate <= firstSalaryCutoffDate) {
      outBeforeFirstSalary = outBeforeFirstSalary.plus(depOut);
    }
  }

  // Optional first month's new home rent if not already in rent_overlap
  const hasRentCost = input.costs.some(
    (c) => normalizeBudgetCategory(c.category) === 'rent_overlap' && (c.actual > 0 || c.estimate > 0),
  );
  if (!hasRentCost && input.newHomeMonthlyRent && input.newHomeMonthlyRent > 0) {
    const rentOut = safeDec(input.newHomeMonthlyRent);
    const rentDate = input.moveInDate || defaultOutDate;
    const mRent = ensureMonth(monthKeyFromIso(rentDate, todayIso));
    mRent.rentAndMovingOut = mRent.rentAndMovingOut.plus(rentOut);
    if (!firstSalaryCutoffDate || rentDate <= firstSalaryCutoffDate) {
      outBeforeFirstSalary = outBeforeFirstSalary.plus(rentOut);
    }
  }

  // Old home deposit refund inflow
  if (input.oldDepositExpectedRefund && input.oldDepositExpectedRefund > 0) {
    const refIn = safeDec(input.oldDepositExpectedRefund);
    const refDate =
      input.oldDepositExpectedDate ||
      (input.moveOutDate ? addDaysIso(input.moveOutDate, 30) : addDaysIso(todayIso, 30)) ||
      todayIso;
    const mRef = ensureMonth(monthKeyFromIso(refDate, todayIso));
    mRef.depositRefundIn = mRef.depositRefundIn.plus(refIn);
    if (firstSalaryCutoffDate && refDate <= firstSalaryCutoffDate) {
      inBeforeFirstSalary = inBeforeFirstSalary.plus(refIn);
    }
  }

  // Sort months chronologically and compute cumulative cash needed
  const sortedMonths = Array.from(monthBuckets.keys()).sort();
  let runningNet = new Decimal(0);
  const monthlyTimeline: MonthlyCashFlowPoint[] = sortedMonths.map((ym) => {
    const b = monthBuckets.get(ym)!;
    const totalOut = b.depositOut.plus(b.rentAndMovingOut);
    const totalIn = b.depositRefundIn.plus(b.reimbursementIn);
    const netFlow = totalIn.minus(totalOut);
    runningNet = runningNet.plus(netFlow);
    const cumulativeCashNeeded = runningNet.lt(0) ? runningNet.abs() : new Decimal(0);
    return {
      month: ym,
      label: formatMonthLabel(ym),
      depositOut: round2(b.depositOut),
      rentAndMovingOut: round2(b.rentAndMovingOut),
      totalOut: round2(totalOut),
      depositRefundIn: round2(b.depositRefundIn),
      reimbursementIn: round2(b.reimbursementIn),
      totalIn: round2(totalIn),
      netFlow: round2(netFlow),
      cumulativeCashNeeded: round2(cumulativeCashNeeded),
    };
  });

  const contingencyEstimate = totalEstimate.mul(contingencyPct).div(100);
  const projectedTotalWithContingency = totalEstimate.plus(contingencyEstimate);

  const rawMoneyNeeded = outBeforeFirstSalary.minus(inBeforeFirstSalary);
  const moneyNeededBeforeFirstSalary = round2(rawMoneyNeeded.gt(0) ? rawMoneyNeeded : new Decimal(0));

  const liquidAssetsInr =
    typeof input.liquidAssetsInr === 'number' && Number.isFinite(input.liquidAssetsInr)
      ? round2(new Decimal(input.liquidAssetsInr))
      : null;

  const exceedsLiquidAssets =
    liquidAssetsInr !== null && moneyNeededBeforeFirstSalary > liquidAssetsInr;
  const liquidityShortfallInr =
    exceedsLiquidAssets && liquidAssetsInr !== null
      ? round2(new Decimal(moneyNeededBeforeFirstSalary).minus(liquidAssetsInr))
      : 0;

  const categories: BudgetCategoryBreakdown[] = BUDGET_CATEGORIES.map((def) => {
    const b = byCat.get(def.key)!;
    return {
      key: def.key,
      label: def.label,
      estimate: round2(b.estimate),
      actual: round2(b.actual),
      selfOutflow: round2(b.selfOutflow),
      employerShare: round2(b.employerShare),
      sharedShare: round2(b.sharedShare),
      reimbursablePending: round2(b.reimbursablePending),
      reimbursed: round2(b.reimbursed),
      itemCount: b.itemCount,
    };
  });

  return {
    budgetTotal,
    contingencyPct,
    totalEstimate: round2(totalEstimate),
    contingencyEstimate: round2(contingencyEstimate),
    projectedTotalWithContingency: round2(projectedTotalWithContingency),
    totalActual: round2(totalActual),
    selfActual: round2(selfActual),
    employerActual: round2(employerActual),
    sharedActual: round2(sharedActual),
    reimbursableTotal: round2(reimbursableTotal),
    reimbursablePending: round2(reimbursablePending),
    reimbursedTotal: round2(reimbursedTotal),
    overdueClaimsCount,
    overdueClaimsAmount: round2(overdueClaimsAmount),
    categories,
    monthlyTimeline,
    firstSalaryCutoffDate,
    moneyNeededBeforeFirstSalary,
    liquidAssetsInr,
    liquidityShortfallInr,
    exceedsLiquidAssets,
  };
}

/**
 * Escapes CSV cell safely (RFC 4180 + neutralizes spreadsheet formula injection `=`, `+`, `-`, `@`).
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildBudgetCsv(
  planTitle: string,
  costs: BudgetCostItemInput[],
  summary: BudgetCashFlowSummary,
): string {
  const header = [
    'Plan',
    'Category',
    'Item',
    'Estimate (INR)',
    'Actual (INR)',
    'Who Pays',
    'Reimbursable',
    'Claim Status',
    'Claim Deadline',
    'Paid On',
    'Reimbursed On',
    'Receipt Ref',
    'Notes',
  ];

  const rows: string[][] = [header];
  for (const c of costs) {
    const catDef = BUDGET_CATEGORIES.find((b) => b.key === normalizeBudgetCategory(c.category));
    rows.push([
      planTitle,
      catDef?.label ?? c.category,
      c.item,
      String(c.estimate),
      String(c.actual),
      c.who_pays,
      c.reimbursable ? 'Yes' : 'No',
      c.claim_status,
      c.claim_deadline ?? '',
      c.paid_on ?? '',
      c.reimbursed_on ?? '',
      c.receipt_ref ?? '',
      c.notes ?? '',
    ]);
  }

  rows.push([]);
  rows.push([
    planTitle,
    'SUMMARY',
    `Contingency (${summary.contingencyPct}%)`,
    String(summary.contingencyEstimate),
    '0',
    'self',
    'No',
    'not_applicable',
    '',
    '',
    '',
    '',
    `Projected total with contingency: INR ${summary.projectedTotalWithContingency}`,
  ]);
  rows.push([
    planTitle,
    'SUMMARY',
    'Money Needed Before First Salary',
    String(summary.moneyNeededBeforeFirstSalary),
    String(summary.totalActual),
    'self',
    'No',
    'not_applicable',
    summary.firstSalaryCutoffDate ?? '',
    '',
    '',
    '',
    summary.liquidAssetsInr !== null
      ? `Net Worth liquid assets: INR ${summary.liquidAssetsInr}${summary.exceedsLiquidAssets ? ` (Shortfall INR ${summary.liquidityShortfallInr})` : ' (Covered)'}`
      : 'Liquid assets not recorded in Net Worth',
  ]);

  return rows.map((r) => r.map(escapeCsvCell).join(',')).join('\r\n');
}
