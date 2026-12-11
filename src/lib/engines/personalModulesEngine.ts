/**
 * Pure Domain Engines for the 8 India-Only Personal Modules:
 * 1. Insurance (annualized premium, cover-gap checklist, 60/30/7d renewal milestones, ID masking)
 * 2. Loans & Lending (reducing-balance amortization, prepayment calculator, LoanJB & Udhaar CSV/JSON importers)
 * 3. Income & Payslips (FY YTD totals, Tax & TDS salary autofill mapper, Form 16/26AS checklist)
 * 4. Vehicles (fuel economy, FASTag tolls, all-in cost per km)
 * 5. Travel (Vault document expiry-before-return check, weather-free Wardrobe packing list generator)
 * 6. People & Occasions (7-day & 1-day ahead birthday/anniversary/occasion calculation)
 *
 * Strictly deterministic, India-only (INR), zero medical advice or external API calls.
 */

// =============================================================================
// Shared Helpers
// =============================================================================

export function maskSensitiveIdentifier(raw: string | null | undefined, visibleTail = 4): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (clean.length <= visibleTail) return '••••';
  return `${'•'.repeat(Math.min(8, clean.length - visibleTail))}${clean.slice(-visibleTail)}`;
}

export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function daysUntilDate(isoDate: string | null | undefined, now: Date = new Date()): number | null {
  if (!isoDate) return null;
  const trimmed = isoDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const [y, m, d] = trimmed.split('-').map(Number);
  const targetUtc = Date.UTC(y, m - 1, d);
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((targetUtc - todayUtc) / 86_400_000);
}

// =============================================================================
// 1. INSURANCE ENGINE
// =============================================================================

export type InsurancePolicyType =
  | 'life'
  | 'term'
  | 'term_life'
  | 'health'
  | 'motor'
  | 'home'
  | 'travel'
  | 'other';

export interface InsurancePolicyLike {
  id: string;
  policyType: string;
  insurer: string;
  sumAssured: number | string;
  premiumAmount: number | string;
  premiumFrequency: string;
  renewalDate?: string | null;
  status: string;
}

export function annualizePremiumInr(amount: number, frequency: string): number {
  const amt = Number(amount) || 0;
  if (amt <= 0) return 0;
  switch (String(frequency || 'annual').toLowerCase()) {
    case 'monthly':
      return round2(amt * 12);
    case 'quarterly':
      return round2(amt * 4);
    case 'annual':
      return round2(amt);
    case 'one_time':
      return 0;
    default:
      return round2(amt);
  }
}

export interface CoverGapChecklistItem {
  key: 'term_life' | 'health' | 'motor' | 'home' | 'travel';
  label: string;
  description: string;
  covered: boolean;
  policyCount: number;
  totalCoverInr: number;
  status: 'covered' | 'gap' | 'optional';
}

export interface InsuranceCoverSummary {
  annualPremiumTotalInr: number;
  oneTimePremiumTotalInr: number;
  activeCoverTotalInr: number;
  activePolicyCount: number;
  checklist: CoverGapChecklistItem[];
  gapsCount: number;
  renewalAlerts: Array<{
    policyId: string;
    insurer: string;
    policyType: string;
    renewalDate: string;
    daysLeft: number;
    tier: 'overdue' | '7d' | '30d' | '60d';
  }>;
}

export function computeInsuranceSummary(
  policies: readonly InsurancePolicyLike[],
  now: Date = new Date(),
): InsuranceCoverSummary {
  const active = policies.filter((p) => String(p.status || 'active').toLowerCase() === 'active');

  let annualPremiumTotalInr = 0;
  let oneTimePremiumTotalInr = 0;
  let activeCoverTotalInr = 0;

  for (const p of active) {
    const prem = Number(p.premiumAmount) || 0;
    const sum = Number(p.sumAssured) || 0;
    activeCoverTotalInr += sum;
    if (String(p.premiumFrequency).toLowerCase() === 'one_time') {
      oneTimePremiumTotalInr += prem;
    } else {
      annualPremiumTotalInr += annualizePremiumInr(prem, p.premiumFrequency);
    }
  }

  const byBucket = (types: string[]) => {
    const matched = active.filter((p) => types.includes(String(p.policyType).toLowerCase()));
    return {
      count: matched.length,
      total: round2(matched.reduce((s, p) => s + (Number(p.sumAssured) || 0), 0)),
    };
  };

  const termLife = byBucket(['term', 'term_life', 'life']);
  const health = byBucket(['health']);
  const motor = byBucket(['motor']);
  const home = byBucket(['home']);
  const travel = byBucket(['travel']);

  const checklist: CoverGapChecklistItem[] = [
    {
      key: 'term_life',
      label: 'Term / Life Protection',
      description: 'Pure term life cover for dependents (typically 10–15× annual income).',
      covered: termLife.count > 0,
      policyCount: termLife.count,
      totalCoverInr: termLife.total,
      status: termLife.count > 0 ? 'covered' : 'gap',
    },
    {
      key: 'health',
      label: 'Family Health / Mediclaim',
      description: 'Base health policy + super top-up independent of employer cover.',
      covered: health.count > 0,
      policyCount: health.count,
      totalCoverInr: health.total,
      status: health.count > 0 ? 'covered' : 'gap',
    },
    {
      key: 'motor',
      label: 'Motor Insurance (Third-Party / OD)',
      description: 'Mandatory Indian motor liability cover for owned vehicles.',
      covered: motor.count > 0,
      policyCount: motor.count,
      totalCoverInr: motor.total,
      status: motor.count > 0 ? 'covered' : 'gap',
    },
    {
      key: 'home',
      label: 'Home Structure / Contents',
      description: 'Protection against fire, flood, burglary, and natural calamities.',
      covered: home.count > 0,
      policyCount: home.count,
      totalCoverInr: home.total,
      status: home.count > 0 ? 'covered' : 'gap',
    },
    {
      key: 'travel',
      label: 'Travel Medical & Trip Cover',
      description: 'Recommended before domestic/international trips.',
      covered: travel.count > 0,
      policyCount: travel.count,
      totalCoverInr: travel.total,
      status: travel.count > 0 ? 'covered' : 'optional',
    },
  ];

  const renewalAlerts: InsuranceCoverSummary['renewalAlerts'] = [];
  for (const p of active) {
    if (!p.renewalDate) continue;
    const d = daysUntilDate(p.renewalDate, now);
    if (d === null || d > 60) continue;
    const tier: 'overdue' | '7d' | '30d' | '60d' =
      d < 0 ? 'overdue' : d <= 7 ? '7d' : d <= 30 ? '30d' : '60d';
    renewalAlerts.push({
      policyId: p.id,
      insurer: p.insurer,
      policyType: p.policyType,
      renewalDate: p.renewalDate.slice(0, 10),
      daysLeft: d,
      tier,
    });
  }
  renewalAlerts.sort((a, b) => a.daysLeft - b.daysLeft);

  return {
    annualPremiumTotalInr: round2(annualPremiumTotalInr),
    oneTimePremiumTotalInr: round2(oneTimePremiumTotalInr),
    activeCoverTotalInr: round2(activeCoverTotalInr),
    activePolicyCount: active.length,
    checklist,
    gapsCount: checklist.filter((c) => c.status === 'gap').length,
    renewalAlerts,
  };
}

// =============================================================================
// 2. LOANS & LENDING ENGINE (Reducing Balance + Prepayment + LoanJB/Udhaar)
// =============================================================================

export function computeReducingBalanceEmi(
  principal: number,
  annualRatePct: number,
  tenureMonths: number,
): number {
  const P = Math.max(0, Number(principal) || 0);
  const n = Math.max(0, Math.round(Number(tenureMonths) || 0));
  if (P <= 0 || n <= 0) return 0;
  const r = Math.max(0, Number(annualRatePct) || 0) / 1200;
  if (r === 0) return round2(P / n);
  const factor = Math.pow(1 + r, n);
  return round2((P * r * factor) / (factor - 1));
}

export interface AmortizationRow {
  month: number;
  dateLabel: string;
  openingBalance: number;
  emi: number;
  principalPaid: number;
  interestPaid: number;
  prepayment: number;
  closingBalance: number;
}

export interface ReducingBalanceScheduleResult {
  emi: number;
  rows: AmortizationRow[];
  totalInterest: number;
  totalPrepayments: number;
  totalPaid: number;
  monthsToPayoff: number;
}

export function generateReducingBalanceSchedule(params: {
  principal: number;
  annualRatePct: number;
  tenureMonths: number;
  startDate?: string | null;
  emiOverride?: number;
  prepayments?: Array<{ monthIndex: number; amount: number }>;
}): ReducingBalanceScheduleResult {
  const P = Math.max(0, Number(params.principal) || 0);
  const n = Math.max(1, Math.min(600, Math.round(Number(params.tenureMonths) || 12)));
  const r = Math.max(0, Number(params.annualRatePct) || 0) / 1200;
  const baseEmi =
    params.emiOverride && params.emiOverride > 0
      ? round2(params.emiOverride)
      : computeReducingBalanceEmi(P, params.annualRatePct, n);

  const prepayMap = new Map<number, number>();
  for (const pp of params.prepayments || []) {
    if (pp.monthIndex >= 1 && pp.amount > 0) {
      prepayMap.set(pp.monthIndex, (prepayMap.get(pp.monthIndex) || 0) + pp.amount);
    }
  }

  const start =
    params.startDate && /^\d{4}-\d{2}-\d{2}/.test(params.startDate)
      ? new Date(`${params.startDate.slice(0, 10)}T00:00:00Z`)
      : new Date();

  let balance = P;
  let totalInterest = 0;
  let totalPrepayments = 0;
  let totalPaid = 0;
  const rows: AmortizationRow[] = [];

  for (let m = 1; m <= 600 && balance > 0.01; m++) {
    const openingBalance = round2(balance);
    const interestPaid = round2(openingBalance * r);
    const effectiveEmi =
      baseEmi > interestPaid ? baseEmi : round2(interestPaid + Math.min(openingBalance, P / n));
    let principalPaid = round2(effectiveEmi - interestPaid);
    if (principalPaid > openingBalance) {
      principalPaid = openingBalance;
    }
    const actualEmi = round2(principalPaid + interestPaid);
    balance = round2(openingBalance - principalPaid);

    let prepayment = round2(prepayMap.get(m) || 0);
    if (prepayment > balance) prepayment = balance;
    balance = round2(balance - prepayment);

    totalInterest = round2(totalInterest + interestPaid);
    totalPrepayments = round2(totalPrepayments + prepayment);
    totalPaid = round2(totalPaid + actualEmi + prepayment);

    const dt = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + m - 1, start.getUTCDate()));
    const dateLabel = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;

    rows.push({
      month: m,
      dateLabel,
      openingBalance,
      emi: actualEmi,
      principalPaid,
      interestPaid,
      prepayment,
      closingBalance: balance,
    });
  }

  return {
    emi: baseEmi,
    rows,
    totalInterest,
    totalPrepayments,
    totalPaid,
    monthsToPayoff: rows.length,
  };
}

export interface PrepaymentImpactResult {
  baselineTotalInterest: number;
  newTotalInterest: number;
  interestSaved: number;
  baselineMonths: number;
  newMonths: number;
  monthsSaved: number;
  baselineEmi: number;
  newEmi: number;
  newBalanceAfterPrepayment: number;
}

export function calculatePrepaymentImpact(params: {
  outstandingBalance: number;
  annualRatePct: number;
  remainingMonths: number;
  emiAmount?: number;
  prepaymentAmount: number;
  mode?: 'reduce_tenure' | 'reduce_emi';
}): PrepaymentImpactResult {
  const bal = Math.max(0, Number(params.outstandingBalance) || 0);
  const months = Math.max(1, Math.min(600, Math.round(Number(params.remainingMonths) || 12)));
  const prepay = Math.max(0, Math.min(bal, Number(params.prepaymentAmount) || 0));
  const baselineEmi =
    params.emiAmount && params.emiAmount > 0
      ? round2(params.emiAmount)
      : computeReducingBalanceEmi(bal, params.annualRatePct, months);

  const baseline = generateReducingBalanceSchedule({
    principal: bal,
    annualRatePct: params.annualRatePct,
    tenureMonths: months,
    emiOverride: baselineEmi,
  });

  const newBalance = round2(Math.max(0, bal - prepay));
  if (newBalance <= 0.01) {
    return {
      baselineTotalInterest: baseline.totalInterest,
      newTotalInterest: 0,
      interestSaved: baseline.totalInterest,
      baselineMonths: baseline.monthsToPayoff,
      newMonths: 0,
      monthsSaved: baseline.monthsToPayoff,
      baselineEmi,
      newEmi: 0,
      newBalanceAfterPrepayment: 0,
    };
  }

  const mode = params.mode || 'reduce_tenure';
  const newEmi =
    mode === 'reduce_emi'
      ? computeReducingBalanceEmi(newBalance, params.annualRatePct, baseline.monthsToPayoff || months)
      : baselineEmi;

  const after = generateReducingBalanceSchedule({
    principal: newBalance,
    annualRatePct: params.annualRatePct,
    tenureMonths: baseline.monthsToPayoff || months,
    emiOverride: newEmi,
  });

  return {
    baselineTotalInterest: baseline.totalInterest,
    newTotalInterest: after.totalInterest,
    interestSaved: round2(Math.max(0, baseline.totalInterest - after.totalInterest)),
    baselineMonths: baseline.monthsToPayoff,
    newMonths: after.monthsToPayoff,
    monthsSaved: Math.max(0, baseline.monthsToPayoff - after.monthsToPayoff),
    baselineEmi,
    newEmi: after.emi,
    newBalanceAfterPrepayment: newBalance,
  };
}

// =============================================================================
// LoanJB & Udhaar CSV / JSON Importer (Field Mapping + Preview)
// =============================================================================

export function parseCsvToObjects(rawCsv: string): {
  headers: string[];
  rows: Array<Record<string, string>>;
} {
  const text = rawCsv.replace(/^\uFEFF/, '').trim();
  if (!text) return { headers: [], rows: [] };

  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) matrix.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) matrix.push(row);

  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0].map((h, idx) => h.trim() || `column_${idx + 1}`);
  const rows = matrix.slice(1).map((vals) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      // Strip leading spreadsheet formula triggers on untrusted CSV input
      obj[h] = (vals[idx] ?? '').replace(/^[=+\-@\t\r]+(?=[A-Za-z(])/, '').trim();
    });
    return obj;
  });
  return { headers, rows };
}

export interface MappedLoanImportRow {
  externalRef: string;
  sourceApp: 'loanjb' | 'udhaar';
  direction: 'borrowed' | 'lent';
  counterparty: string;
  loanType: 'home' | 'auto' | 'personal' | 'education' | 'credit_emi' | 'informal';
  principalAmount: number;
  outstandingBalance: number;
  interestRate: number;
  tenureMonths: number;
  emiAmount: number;
  startDate: string | null;
  nextDueDate: string | null;
  status: 'active' | 'closed' | 'overdue' | 'written_off';
  notes?: string;
}

export interface LoanImportPreviewResult {
  sourceApp: 'loanjb' | 'udhaar';
  detectedColumns: string[];
  suggestedMapping: Record<string, string>;
  mappedRows: MappedLoanImportRow[];
  warnings: string[];
  skippedCount: number;
}

function parseLooseNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val ?? '')
    .replace(/[₹,\sINR]/gi, '')
    .trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseLooseDate(val: unknown): string | null {
  const s = String(val ?? '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // DD/MM/YYYY or DD-MM-YYYY (common in Indian apps like LoanJB & Udhaar)
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return null;
}

function findMatchingKey(columns: string[], candidates: string[]): string {
  const lower = columns.map((c) => ({ orig: c, norm: c.toLowerCase().replace(/[^a-z0-9]/g, '') }));
  for (const cand of candidates) {
    const normCand = cand.toLowerCase().replace(/[^a-z0-9]/g, '');
    const exact = lower.find((c) => c.norm === normCand);
    if (exact) return exact.orig;
  }
  for (const cand of candidates) {
    const normCand = cand.toLowerCase().replace(/[^a-z0-9]/g, '');
    const partial = lower.find((c) => c.norm.includes(normCand));
    if (partial) return partial.orig;
  }
  return '';
}

export function parseLoanImportData(params: {
  sourceApp: 'loanjb' | 'udhaar';
  format: 'json' | 'csv';
  rawContent: string;
  fieldMapping?: Record<string, string>;
}): LoanImportPreviewResult {
  const warnings: string[] = [];
  let rawRows: Array<Record<string, unknown>> = [];
  let detectedColumns: string[] = [];

  if (params.format === 'csv') {
    const parsed = parseCsvToObjects(params.rawContent);
    detectedColumns = parsed.headers;
    rawRows = parsed.rows;
  } else {
    let jsonVal: unknown;
    try {
      jsonVal = JSON.parse(params.rawContent);
    } catch {
      return {
        sourceApp: params.sourceApp,
        detectedColumns: [],
        suggestedMapping: {},
        mappedRows: [],
        warnings: ['Invalid JSON syntax. Please paste a valid JSON array or export object.'],
        skippedCount: 0,
      };
    }

    if (Array.isArray(jsonVal)) {
      rawRows = jsonVal.filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'));
    } else if (jsonVal && typeof jsonVal === 'object') {
      const obj = jsonVal as Record<string, unknown>;
      const nested =
        obj.loans || obj.records || obj.entries || obj.transactions || obj.accounts || obj.customers || obj.data;
      if (Array.isArray(nested)) {
        rawRows = nested.filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'));
      } else {
        rawRows = [obj];
      }
    }

    const colSet = new Set<string>();
    for (const r of rawRows.slice(0, 50)) {
      for (const k of Object.keys(r)) colSet.add(k);
    }
    detectedColumns = Array.from(colSet);
  }

  if (rawRows.length > 2000) {
    warnings.push(`Export contains ${rawRows.length} rows; truncated to first 2,000 rows for safety.`);
    rawRows = rawRows.slice(0, 2000);
  }

  const autoMap: Record<string, string> =
    params.sourceApp === 'loanjb'
      ? {
          counterparty: findMatchingKey(detectedColumns, ['lender', 'bank', 'loanName', 'name', 'title', 'counterparty', 'party']),
          principalAmount: findMatchingKey(detectedColumns, ['principal', 'loanAmount', 'amount', 'sanctionedAmount']),
          outstandingBalance: findMatchingKey(detectedColumns, ['outstanding', 'balance', 'remaining', 'currentBalance']),
          interestRate: findMatchingKey(detectedColumns, ['interestRate', 'rate', 'roi', 'apr']),
          tenureMonths: findMatchingKey(detectedColumns, ['tenureMonths', 'tenure', 'months', 'duration']),
          emiAmount: findMatchingKey(detectedColumns, ['emi', 'emiAmount', 'monthlyPayment', 'installment']),
          startDate: findMatchingKey(detectedColumns, ['startDate', 'disbursedDate', 'date', 'createdAt']),
          nextDueDate: findMatchingKey(detectedColumns, ['nextDueDate', 'dueDate', 'nextEmiDate']),
          loanType: findMatchingKey(detectedColumns, ['loanType', 'type', 'category']),
          direction: findMatchingKey(detectedColumns, ['direction', 'side']),
          status: findMatchingKey(detectedColumns, ['status', 'state']),
          externalRef: findMatchingKey(detectedColumns, ['id', 'loanId', 'accountNumber', 'ref']),
          notes: findMatchingKey(detectedColumns, ['notes', 'remarks', 'description']),
        }
      : {
          counterparty: findMatchingKey(detectedColumns, ['person', 'party', 'customer', 'contactName', 'name', 'friend', 'counterparty']),
          principalAmount: findMatchingKey(detectedColumns, ['amount', 'totalAmount', 'principal', 'netAmount', 'balance']),
          outstandingBalance: findMatchingKey(detectedColumns, ['balance', 'pending', 'due', 'outstanding', 'amount']),
          direction: findMatchingKey(detectedColumns, ['type', 'direction', 'txnType', 'transactionType', 'gaveGot', 'entryType']),
          startDate: findMatchingKey(detectedColumns, ['date', 'txnDate', 'createdAt', 'startDate']),
          nextDueDate: findMatchingKey(detectedColumns, ['dueDate', 'returnDate', 'reminderDate', 'nextDueDate']),
          status: findMatchingKey(detectedColumns, ['status', 'settled', 'state']),
          externalRef: findMatchingKey(detectedColumns, ['id', 'txnId', 'entryId', 'ref']),
          notes: findMatchingKey(detectedColumns, ['note', 'notes', 'remark', 'remarks', 'description', 'reason']),
          interestRate: findMatchingKey(detectedColumns, ['interestRate', 'rate']),
          tenureMonths: findMatchingKey(detectedColumns, ['tenureMonths', 'tenure']),
          emiAmount: findMatchingKey(detectedColumns, ['emi', 'emiAmount']),
          loanType: findMatchingKey(detectedColumns, ['loanType', 'category']),
        };

  const mapping: Record<string, string> = { ...autoMap, ...(params.fieldMapping || {}) };
  const mappedRows: MappedLoanImportRow[] = [];
  let skippedCount = 0;

  rawRows.forEach((raw, idx) => {
    const getVal = (field: string) => {
      const col = mapping[field];
      return col ? raw[col] : undefined;
    };

    const counterparty = String(getVal('counterparty') ?? '').trim();
    const principal = Math.abs(parseLooseNumber(getVal('principalAmount')));
    const rawBalance = getVal('outstandingBalance');
    const outstanding = rawBalance !== undefined && String(rawBalance).trim() !== ''
      ? Math.abs(parseLooseNumber(rawBalance))
      : principal;

    if (!counterparty || (principal <= 0 && outstanding <= 0)) {
      skippedCount++;
      return;
    }

    const dirRaw = String(getVal('direction') ?? '').toLowerCase();
    let direction: 'borrowed' | 'lent' = params.sourceApp === 'udhaar' ? 'lent' : 'borrowed';
    if (
      dirRaw.includes('lent') ||
      dirRaw.includes('gave') ||
      dirRaw.includes('given') ||
      dirRaw.includes('you gave') ||
      dirRaw.includes('receivable') ||
      dirRaw.includes('debit') ||
      dirRaw === 'out'
    ) {
      direction = 'lent';
    } else if (
      dirRaw.includes('borrow') ||
      dirRaw.includes('got') ||
      dirRaw.includes('taken') ||
      dirRaw.includes('you got') ||
      dirRaw.includes('payable') ||
      dirRaw.includes('credit') ||
      dirRaw === 'in'
    ) {
      direction = 'borrowed';
    } else if (params.sourceApp === 'udhaar' && parseLooseNumber(getVal('principalAmount')) < 0) {
      direction = 'borrowed';
    }

    const typeRaw = String(getVal('loanType') ?? '').toLowerCase();
    let loanType: MappedLoanImportRow['loanType'] =
      params.sourceApp === 'udhaar' ? 'informal' : 'personal';
    if (typeRaw.includes('home') || typeRaw.includes('housing') || typeRaw.includes('mortgage')) loanType = 'home';
    else if (typeRaw.includes('auto') || typeRaw.includes('car') || typeRaw.includes('bike') || typeRaw.includes('vehicle')) loanType = 'auto';
    else if (typeRaw.includes('edu')) loanType = 'education';
    else if (typeRaw.includes('card') || typeRaw.includes('credit')) loanType = 'credit_emi';
    else if (typeRaw.includes('informal') || typeRaw.includes('friend') || typeRaw.includes('udhaar')) loanType = 'informal';

    const rate = Math.max(0, parseLooseNumber(getVal('interestRate')));
    const tenureMonths = Math.max(0, Math.round(parseLooseNumber(getVal('tenureMonths'))));
    let emi = Math.max(0, parseLooseNumber(getVal('emiAmount')));
    if (emi === 0 && params.sourceApp === 'loanjb' && principal > 0 && tenureMonths > 0) {
      emi = computeReducingBalanceEmi(principal, rate, tenureMonths);
    }

    const statusRaw = String(getVal('status') ?? '').toLowerCase();
    let status: MappedLoanImportRow['status'] = 'active';
    if (statusRaw === 'true' || statusRaw.includes('closed') || statusRaw.includes('settled') || statusRaw.includes('paid') || outstanding === 0) {
      status = 'closed';
    } else if (statusRaw.includes('overdue') || statusRaw.includes('late')) {
      status = 'overdue';
    } else if (statusRaw.includes('write') || statusRaw.includes('written')) {
      status = 'written_off';
    }

    const startDate = parseLooseDate(getVal('startDate'));
    const nextDueDate = parseLooseDate(getVal('nextDueDate'));
    const rawRef = String(getVal('externalRef') ?? '').trim();
    const externalRef =
      rawRef ||
      `${params.sourceApp}:${counterparty.toLowerCase().replace(/\s+/g, '_')}:${startDate || idx}:${round2(principal || outstanding)}`;

    mappedRows.push({
      externalRef,
      sourceApp: params.sourceApp,
      direction,
      counterparty,
      loanType,
      principalAmount: round2(principal || outstanding),
      outstandingBalance: status === 'closed' ? 0 : round2(outstanding),
      interestRate: round2(rate),
      tenureMonths,
      emiAmount: round2(emi),
      startDate,
      nextDueDate,
      status,
      notes: String(getVal('notes') ?? '').trim() || undefined,
    });
  });

  if (mappedRows.length === 0 && warnings.length === 0) {
    warnings.push('No valid rows matched the current field mapping. Adjust the column mapping below to preview records.');
  }

  return {
    sourceApp: params.sourceApp,
    detectedColumns,
    suggestedMapping: mapping,
    mappedRows,
    warnings,
    skippedCount,
  };
}

// =============================================================================
// 3. INCOME & PAYSLIPS ENGINE (YTD Totals + Tax & TDS Autofill + Form 16/26AS)
// =============================================================================

export interface PayslipLike {
  id: string;
  employer: string;
  payPeriod: string; // YYYY-MM
  fiscalYear?: string;
  grossPay?: number | string;
  basicPay: number | string;
  hra: number | string;
  allowances: number | string;
  components?: Record<string, unknown> | null;
  epfDeduction: number | string;
  tdsDeduction: number | string;
  otherDeductions: number | string;
  netPay: number | string;
}

export interface PayslipYtdSummary {
  fiscalYear: string;
  monthsCount: number;
  ytdGross: number;
  ytdBasic: number;
  ytdHra: number;
  ytdAllowances: number;
  ytdBonus: number;
  ytdLta: number;
  ytdEpf: number;
  ytdTds: number;
  ytdOtherDeductions: number;
  ytdNet: number;
  taxAutofill: {
    fy: string;
    monthlyBasic: number;
    monthlyHra: number;
    monthlySpecialAllowance: number;
    monthlyOtherAllowances: number;
    annualBonus: number;
    annualLta: number;
    monthlyEmployerPf: number;
    section80CFromEpf: number;
    monthlyTdsAprToMar: number[];
  };
}

export function deriveIndianFiscalYear(payPeriodOrDate: string): string {
  const m = String(payPeriodOrDate || '').match(/^(\d{4})-(\d{2})/);
  if (!m) return '2026-27';
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month >= 4) {
    return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
  }
  return `${year - 1}-${String(year % 100).padStart(2, '0')}`;
}

export function computePayslipYtdSummary(
  payslips: readonly PayslipLike[],
  fiscalYear: string,
): PayslipYtdSummary {
  const matched = payslips.filter((p) => {
    const fy = p.fiscalYear || deriveIndianFiscalYear(p.payPeriod);
    return fy === fiscalYear;
  });

  let ytdGross = 0;
  let ytdBasic = 0;
  let ytdHra = 0;
  let ytdAllowances = 0;
  let ytdBonus = 0;
  let ytdLta = 0;
  let ytdEpf = 0;
  let ytdTds = 0;
  let ytdOtherDeductions = 0;
  let ytdNet = 0;
  const monthlyTdsAprToMar = Array<number>(12).fill(0);

  for (const p of matched) {
    const basic = Number(p.basicPay) || 0;
    const hra = Number(p.hra) || 0;
    const allow = Number(p.allowances) || 0;
    const comp = (p.components && typeof p.components === 'object' ? p.components : {}) as Record<string, unknown>;
    const bonus = Number(comp.bonus ?? 0) || 0;
    const lta = Number(comp.lta ?? 0) || 0;
    const gross = Number(p.grossPay) > 0 ? Number(p.grossPay) : basic + hra + allow + bonus + lta;
    const epf = Number(p.epfDeduction) || 0;
    const tds = Number(p.tdsDeduction) || 0;
    const otherDed = Number(p.otherDeductions) || 0;
    const net = Number(p.netPay) > 0 ? Number(p.netPay) : Math.max(0, gross - epf - tds - otherDed);

    ytdGross += gross;
    ytdBasic += basic;
    ytdHra += hra;
    ytdAllowances += allow;
    ytdBonus += bonus;
    ytdLta += lta;
    ytdEpf += epf;
    ytdTds += tds;
    ytdOtherDeductions += otherDed;
    ytdNet += net;

    const mmMatch = String(p.payPeriod || '').match(/^\d{4}-(\d{2})/);
    if (mmMatch) {
      const calMonth = Number(mmMatch[1]); // 1..12
      const fyIndex = calMonth >= 4 ? calMonth - 4 : calMonth + 8; // Apr=0 .. Mar=11
      if (fyIndex >= 0 && fyIndex < 12) {
        monthlyTdsAprToMar[fyIndex] = round2(monthlyTdsAprToMar[fyIndex] + tds);
      }
    }
  }

  const count = Math.max(1, matched.length);
  return {
    fiscalYear,
    monthsCount: matched.length,
    ytdGross: round2(ytdGross),
    ytdBasic: round2(ytdBasic),
    ytdHra: round2(ytdHra),
    ytdAllowances: round2(ytdAllowances),
    ytdBonus: round2(ytdBonus),
    ytdLta: round2(ytdLta),
    ytdEpf: round2(ytdEpf),
    ytdTds: round2(ytdTds),
    ytdOtherDeductions: round2(ytdOtherDeductions),
    ytdNet: round2(ytdNet),
    taxAutofill: {
      fy: fiscalYear,
      monthlyBasic: matched.length > 0 ? round2(ytdBasic / count) : 0,
      monthlyHra: matched.length > 0 ? round2(ytdHra / count) : 0,
      monthlySpecialAllowance: matched.length > 0 ? round2(ytdAllowances / count) : 0,
      monthlyOtherAllowances: 0,
      annualBonus: round2(ytdBonus),
      annualLta: round2(ytdLta),
      monthlyEmployerPf: matched.length > 0 ? round2(ytdEpf / count) : 0,
      section80CFromEpf: round2(ytdEpf),
      monthlyTdsAprToMar,
    },
  };
}

export const DEFAULT_FORM16_26AS_CHECKLIST = [
  { id: 'f16-a', label: 'Download Form 16 Part A (TRACES quarterly TDS summary) from employer', category: 'Form 16', done: false },
  { id: 'f16-b', label: 'Verify Form 16 Part B gross salary, HRA, and standard deduction against YTD payslips', category: 'Form 16', done: false },
  { id: 'f26-tds', label: 'Match monthly salary TDS in Form 26AS with payslip TDS total', category: 'Form 26AS', done: false },
  { id: 'f26-bank', label: 'Verify bank FD/savings interest & dividend TDS entries in Form 26AS / AIS', category: 'Form 26AS', done: false },
  { id: 'ais-tis', label: 'Reconcile Annual Information Statement (AIS) & TIS for high-value transactions', category: 'AIS / TIS', done: false },
  { id: 'epf-passbook', label: 'Cross-check EPFO passbook monthly employee & employer credits against payslips', category: 'EPF', done: false },
] as const;

// =============================================================================
// 4. VEHICLES ENGINE (Cost per km, Fuel Economy, FASTag)
// =============================================================================

export interface VehicleAnalyticsResult {
  distanceTrackedKm: number;
  totalFuelSpendInr: number;
  totalFuelUnits: number;
  totalServiceSpendInr: number;
  totalFastagTollSpendInr: number;
  totalFastagRechargeInr: number;
  totalOperatingCostInr: number;
  fuelEconomyKmPerUnit: number | null;
  fuelCostPerKmInr: number | null;
  allInCostPerKmInr: number | null;
}

export function computeVehicleAnalytics(params: {
  currentOdometerKm?: number;
  fuelLogs: Array<{ odometerKm?: number | string; litersOrKwh?: number | string; totalCost?: number | string }>;
  serviceLogs: Array<{ odometerKm?: number | string; costInr?: number | string }>;
  fastagLogs: Array<{ txnType?: string; amountInr?: number | string }>;
}): VehicleAnalyticsResult {
  const odoReadings: number[] = [];
  if (Number(params.currentOdometerKm) > 0) odoReadings.push(Number(params.currentOdometerKm));

  let totalFuelSpendInr = 0;
  let totalFuelUnits = 0;
  for (const f of params.fuelLogs) {
    const odo = Number(f.odometerKm) || 0;
    if (odo > 0) odoReadings.push(odo);
    totalFuelSpendInr += Number(f.totalCost) || 0;
    totalFuelUnits += Number(f.litersOrKwh) || 0;
  }

  let totalServiceSpendInr = 0;
  for (const s of params.serviceLogs) {
    const odo = Number(s.odometerKm) || 0;
    if (odo > 0) odoReadings.push(odo);
    totalServiceSpendInr += Number(s.costInr) || 0;
  }

  let totalFastagTollSpendInr = 0;
  let totalFastagRechargeInr = 0;
  for (const t of params.fastagLogs) {
    const amt = Number(t.amountInr) || 0;
    if (String(t.txnType || 'toll').toLowerCase() === 'recharge') {
      totalFastagRechargeInr += amt;
    } else if (String(t.txnType || 'toll').toLowerCase() === 'toll') {
      totalFastagTollSpendInr += amt;
    }
  }

  const distanceTrackedKm =
    odoReadings.length >= 2 ? Math.max(0, Math.max(...odoReadings) - Math.min(...odoReadings)) : 0;
  const totalOperatingCostInr = round2(totalFuelSpendInr + totalServiceSpendInr + totalFastagTollSpendInr);

  return {
    distanceTrackedKm,
    totalFuelSpendInr: round2(totalFuelSpendInr),
    totalFuelUnits: round2(totalFuelUnits),
    totalServiceSpendInr: round2(totalServiceSpendInr),
    totalFastagTollSpendInr: round2(totalFastagTollSpendInr),
    totalFastagRechargeInr: round2(totalFastagRechargeInr),
    totalOperatingCostInr,
    fuelEconomyKmPerUnit:
      distanceTrackedKm > 0 && totalFuelUnits > 0 ? round2(distanceTrackedKm / totalFuelUnits) : null,
    fuelCostPerKmInr:
      distanceTrackedKm > 0 && totalFuelSpendInr > 0 ? round2(totalFuelSpendInr / distanceTrackedKm) : null,
    allInCostPerKmInr:
      distanceTrackedKm > 0 && totalOperatingCostInr > 0 ? round2(totalOperatingCostInr / distanceTrackedKm) : null,
  };
}

// =============================================================================
// 5. TRAVEL ENGINE (Vault Doc Expiry Warning + Weather-Free Wardrobe Packing)
// =============================================================================

export interface LinkedVaultDocLike {
  id: string;
  title: string;
  docCategory?: string;
  expiryDate?: string | null;
}

export interface TravelDocExpiryWarning {
  documentId: string;
  title: string;
  expiryDate: string;
  severity: 'critical' | 'warning';
  message: string;
}

export function checkTravelVaultDocumentWarnings(
  tripEndDate: string | null | undefined,
  linkedDocs: readonly LinkedVaultDocLike[],
): TravelDocExpiryWarning[] {
  if (!tripEndDate || !/^\d{4}-\d{2}-\d{2}/.test(tripEndDate)) return [];
  const endStr = tripEndDate.slice(0, 10);
  const endMs = Date.parse(`${endStr}T00:00:00Z`);
  if (!Number.isFinite(endMs)) return [];

  const warnings: TravelDocExpiryWarning[] = [];
  for (const doc of linkedDocs) {
    if (!doc.expiryDate || !/^\d{4}-\d{2}-\d{2}/.test(doc.expiryDate)) continue;
    const expStr = doc.expiryDate.slice(0, 10);
    const expMs = Date.parse(`${expStr}T00:00:00Z`);
    if (!Number.isFinite(expMs)) continue;

    if (expMs <= endMs) {
      warnings.push({
        documentId: doc.id,
        title: doc.title,
        expiryDate: expStr,
        severity: 'critical',
        message: `${doc.title} expires on ${expStr}, before or on your return date (${endStr}).`,
      });
    } else if (String(doc.docCategory || '').toLowerCase() === 'passport') {
      const daysAfterReturn = Math.round((expMs - endMs) / 86_400_000);
      if (daysAfterReturn < 180) {
        warnings.push({
          documentId: doc.id,
          title: doc.title,
          expiryDate: expStr,
          severity: 'warning',
          message: `Passport "${doc.title}" has only ${daysAfterReturn} days validity remaining after return (${endStr}); many countries require 180 days.`,
        });
      }
    }
  }
  return warnings;
}

export interface WardrobeCandidateLike {
  id: string;
  name: string;
  category: string;
  colorName?: string;
  status?: string;
  occasions?: string[];
  wearCount?: number;
  archived?: boolean;
}

export interface WeatherFreePackingItem {
  itemName: string;
  category: string;
  quantity: number;
  wardrobeItemId?: string;
  source: 'wardrobe' | 'rule';
  statusWarning?: string;
}

/**
 * Weather-free Wardrobe packing rule set:
 * Purely deterministic by trip duration (days) and chosen occasions — zero weather API or season guesswork.
 */
export function generateWeatherFreePackingFromWardrobe(
  wardrobeItems: readonly WardrobeCandidateLike[],
  params: { days: number; occasions: string[] },
): WeatherFreePackingItem[] {
  const days = Math.max(1, Math.min(30, Math.round(params.days || 3)));
  const occasions = params.occasions.length > 0 ? params.occasions : ['Casual'];
  const occLower = new Set(occasions.map((o) => o.toLowerCase()));

  const active = wardrobeItems.filter(
    (w) =>
      !w.archived &&
      String(w.status || 'In use') !== 'Donated' &&
      String(w.status || 'In use') !== 'Discarded',
  );

  const usedIds = new Set<string>();
  const out: WeatherFreePackingItem[] = [];

  const pick = (categories: string[], needed: number, fallbackLabel: string, preferOccs?: string[]) => {
    const catSet = new Set(categories.map((c) => c.toLowerCase()));
    const prefSet = new Set((preferOccs || occasions).map((o) => o.toLowerCase()));

    const candidates = active
      .filter((w) => !usedIds.has(w.id) && catSet.has(String(w.category || '').toLowerCase()))
      .sort((a, b) => {
        const rank = (s?: string) => (s === 'In use' ? 0 : s === 'Stored' ? 1 : 2);
        const rDiff = rank(a.status) - rank(b.status);
        if (rDiff !== 0) return rDiff;
        const oa = (a.occasions || []).filter((o) => prefSet.has(o.toLowerCase())).length;
        const ob = (b.occasions || []).filter((o) => prefSet.has(o.toLowerCase())).length;
        if (oa !== ob) return ob - oa;
        return (b.wearCount || 0) - (a.wearCount || 0);
      });

    const chosen = candidates.slice(0, needed);
    for (const item of chosen) {
      usedIds.add(item.id);
      out.push({
        itemName: `${item.name}${item.colorName ? ` (${item.colorName})` : ''}`,
        category: item.category,
        quantity: 1,
        wardrobeItemId: item.id,
        source: 'wardrobe',
        statusWarning:
          item.status === 'In laundry' || item.status === 'Needs repair' ? item.status : undefined,
      });
    }

    const shortfall = needed - chosen.length;
    if (shortfall > 0) {
      out.push({
        itemName: fallbackLabel,
        category: categories[0],
        quantity: shortfall,
        source: 'rule',
      });
    }
  };

  const totalTops = Math.min(days + 1, 10);
  const totalBottoms = Math.max(1, Math.min(Math.ceil(days / 2.5), 5));
  const innerwearQty = Math.min(days + 1, 12);
  const sleepwearQty = Math.max(1, Math.min(Math.ceil(days / 4), 3));

  if (occLower.has('office') || occLower.has('formal')) {
    const formalTops = Math.min(Math.ceil(days * 0.6), 5);
    pick(['Shirt', 'Formal'], formalTops, 'Formal / Office shirt', ['Office', 'Formal']);
    pick(['Trousers', 'Formal'], Math.max(1, Math.ceil(formalTops / 2)), 'Formal trousers', ['Office', 'Formal']);
    pick(['Belt'], 1, 'Formal belt', ['Office', 'Formal']);
  }

  if (occLower.has('festive') || occLower.has('wedding')) {
    pick(['Kurta', 'Ethnic wear'], occLower.has('wedding') ? 2 : 1, 'Ethnic / Festive outfit', ['Festive', 'Wedding']);
  }

  if (occLower.has('gym') || occLower.has('active')) {
    pick(['Sports'], Math.max(1, Math.min(Math.ceil(days / 2), 3)), 'Activewear / Gym set', ['Gym']);
  }

  const pickedTops = out.filter((i) => ['Shirt', 'T-shirt', 'Formal'].includes(i.category)).length;
  if (totalTops > pickedTops) {
    pick(['T-shirt', 'Shirt'], totalTops - pickedTops, 'Casual top / T-shirt', ['Casual', 'Travel']);
  }

  const pickedBottoms = out.filter((i) => ['Jeans', 'Trousers'].includes(i.category)).length;
  if (totalBottoms > pickedBottoms) {
    pick(['Jeans', 'Trousers'], totalBottoms - pickedBottoms, 'Casual trousers / Jeans', ['Casual', 'Travel']);
  }

  // Always include one versatile layer without requiring weather lookup
  pick(['Jacket', 'Sweater'], 1, 'Versatile light layer / jacket', occasions);
  pick(['Footwear'], occLower.has('office') || occLower.has('wedding') ? 2 : 1, 'Footwear', occasions);
  pick(['Sleepwear'], sleepwearQty, 'Sleepwear set', ['Home', 'Travel']);
  pick(['Innerwear'], innerwearQty, 'Innerwear', occasions);
  pick(['Socks'], Math.min(days + 1, 10), 'Pair of socks', occasions);

  // Standard travel essentials
  out.push(
    { itemName: 'Toiletries pouch & toothbrush', category: 'Essentials', quantity: 1, source: 'rule' },
    { itemName: 'Phone charger & power bank', category: 'Electronics', quantity: 1, source: 'rule' },
    { itemName: 'Travel documents & IDs (check Vault)', category: 'Documents', quantity: 1, source: 'rule' },
  );

  return out;
}

// =============================================================================
// 6. PEOPLE & OCCASIONS ENGINE (7-Day & 1-Day Reminders)
// =============================================================================

export interface UpcomingOccasionEntry {
  id: string;
  source: 'person_birthday' | 'person_anniversary' | 'occasion';
  personId?: string;
  title: string;
  occasionType: string;
  nextDate: string;
  daysUntil: number;
  reminderBadge: 'today' | '1d_ahead' | '7d_ahead' | 'upcoming';
  giftIdeas?: string;
  giftBudget?: number;
  giftStatus?: string;
}

export function nextAnnualOccurrenceDate(mmDdDate: string, now: Date = new Date()): string | null {
  const m = String(mmDdDate || '').match(/^\d{4}-(\d{2})-(\d{2})/);
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let candidate = Date.UTC(now.getUTCFullYear(), month - 1, day);
  if (candidate < todayUtc) {
    candidate = Date.UTC(now.getUTCFullYear() + 1, month - 1, day);
  }
  const dt = new Date(candidate);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function computeUpcomingOccasions(
  people: ReadonlyArray<{
    id: string;
    fullName: string;
    birthday?: string | null;
    anniversary?: string | null;
    giftIdeas?: string | null;
  }>,
  occasions: ReadonlyArray<{
    id: string;
    personId?: string | null;
    title: string;
    occasionDate: string;
    occasionType: string;
    giftBudget?: number | string;
    giftStatus?: string;
  }>,
  now: Date = new Date(),
): UpcomingOccasionEntry[] {
  const results: UpcomingOccasionEntry[] = [];

  const classify = (days: number): UpcomingOccasionEntry['reminderBadge'] => {
    if (days <= 0) return 'today';
    if (days === 1) return '1d_ahead';
    if (days <= 7) return '7d_ahead';
    return 'upcoming';
  };

  for (const p of people) {
    if (p.birthday) {
      const next = nextAnnualOccurrenceDate(p.birthday, now);
      const d = daysUntilDate(next, now);
      if (next && d !== null) {
        results.push({
          id: `bday:${p.id}`,
          source: 'person_birthday',
          personId: p.id,
          title: `${p.fullName}'s Birthday`,
          occasionType: 'birthday',
          nextDate: next,
          daysUntil: d,
          reminderBadge: classify(d),
          giftIdeas: p.giftIdeas || undefined,
        });
      }
    }
    if (p.anniversary) {
      const next = nextAnnualOccurrenceDate(p.anniversary, now);
      const d = daysUntilDate(next, now);
      if (next && d !== null) {
        results.push({
          id: `anniv:${p.id}`,
          source: 'person_anniversary',
          personId: p.id,
          title: `${p.fullName}'s Anniversary`,
          occasionType: 'anniversary',
          nextDate: next,
          daysUntil: d,
          reminderBadge: classify(d),
          giftIdeas: p.giftIdeas || undefined,
        });
      }
    }
  }

  for (const o of occasions) {
    const next =
      o.occasionType === 'birthday' || o.occasionType === 'anniversary'
        ? nextAnnualOccurrenceDate(o.occasionDate, now) || o.occasionDate.slice(0, 10)
        : o.occasionDate.slice(0, 10);
    const d = daysUntilDate(next, now);
    if (d !== null && d >= -1) {
      results.push({
        id: `occ:${o.id}`,
        source: 'occasion',
        personId: o.personId || undefined,
        title: o.title,
        occasionType: o.occasionType,
        nextDate: next,
        daysUntil: d,
        reminderBadge: classify(d),
        giftBudget: Number(o.giftBudget) || 0,
        giftStatus: o.giftStatus,
      });
    }
  }

  return results.sort((a, b) => a.daysUntil - b.daysUntil);
}
