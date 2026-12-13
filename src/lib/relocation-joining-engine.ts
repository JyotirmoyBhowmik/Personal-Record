/**
 * Pure domain logic for Relocation -> Joining & Access (New Office) Tab (India-only, Level 2 Sensitive).
 * - Before Joining HR docs checklist (Vault-linked, last-4 minimisation for UAN/bank)
 * - BGV status tracker
 * - Day 1 & Week 1 onboarding checklist (MFA on new phone first, insurance enrolment deadline)
 * - Access Request SLA calculation & overdue escalation detection
 * - Security habits & IT role privileged access workflow
 * - 30-60-90 Day Plan linked to Work Journal
 */

export type HrDocStatus = 'missing' | 'ready' | 'submitted' | 'verified' | 'not_applicable';

export interface HrDocChecklistItem {
  key: string;
  label: string;
  status: HrDocStatus;
  vaultRef: string;
  notes: string;
}

export interface BeforeJoiningDocs {
  items: HrDocChecklistItem[];
  uanLast4: string;
  salaryBankLast4: string;
  notes: string;
}

export const DEFAULT_HR_DOCS_LIST: readonly Omit<HrDocChecklistItem, 'status' | 'vaultRef' | 'notes'>[] = [
  { key: 'gov_id', label: 'Government IDs (Aadhaar & PAN — linked in Vault, last-4 only here)' },
  { key: 'address_proof', label: 'Current & New City Address Proof (Rent Agreement / Utility Bill)' },
  { key: 'education_proofs', label: 'Education Proofs (Degree Certificates & Consolidated Marksheets)' },
  { key: 'employment_proofs', label: 'Previous Employment Offer, Experience & Increment Letters' },
  { key: 'relieving_letter', label: 'Relieving Letter & Service Certificate from Last Employer' },
  { key: 'form_12b_income', label: 'Previous Employer Income & TDS Summary (Form 12B / Last 3 Payslips)' },
  { key: 'bank_details', label: 'Salary Bank Account Proof (Cancelled Cheque / Passbook — last 4 only)' },
  { key: 'photos', label: 'Passport-Size Photographs (Digital & Physical Copies)' },
  { key: 'uan_epf', label: 'UAN & Previous PF Member ID Details (last 4 only; link card in Vault)' },
];

export function normalizeBeforeJoiningDocs(raw: unknown): BeforeJoiningDocs {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const byKey = new Map<string, Record<string, unknown>>();
  for (const item of rawItems) {
    if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).key === 'string') {
      byKey.set(String((item as Record<string, unknown>).key), item as Record<string, unknown>);
    }
  }
  const items: HrDocChecklistItem[] = DEFAULT_HR_DOCS_LIST.map((def) => {
    const saved = byKey.get(def.key);
    const st = String(saved?.status ?? 'missing');
    const validStatus: HrDocStatus =
      st === 'ready' || st === 'submitted' || st === 'verified' || st === 'not_applicable' ? st : 'missing';
    return {
      ...def,
      status: validStatus,
      vaultRef: typeof saved?.vaultRef === 'string' ? saved.vaultRef : '',
      notes: typeof saved?.notes === 'string' ? saved.notes : '',
    };
  });
  return {
    items,
    uanLast4: typeof obj.uanLast4 === 'string' ? obj.uanLast4 : '',
    salaryBankLast4: typeof obj.salaryBankLast4 === 'string' ? obj.salaryBankLast4 : '',
    notes: typeof obj.notes === 'string' ? obj.notes : '',
  };
}

// ---------------------------------------------------------------------------
// BGV Tracker
// ---------------------------------------------------------------------------

export type BgvStatus = 'not_started' | 'initiated' | 'in_progress' | 'insufficiency' | 'cleared';

export interface BgvTracker {
  vendorName: string;
  caseRefLast4: string;
  initiatedOn: string;
  targetCompletionDate: string;
  status: BgvStatus;
  checks: {
    employment: boolean;
    education: boolean;
    address: boolean;
    identity: boolean;
    courtRecord: boolean;
  };
  discrepancyNotes: string;
}

export function normalizeBgvTracker(raw: unknown): BgvTracker {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const ch = obj.checks && typeof obj.checks === 'object' ? (obj.checks as Record<string, unknown>) : {};
  const st = String(obj.status ?? 'not_started');
  const validStatus: BgvStatus =
    st === 'initiated' || st === 'in_progress' || st === 'insufficiency' || st === 'cleared'
      ? st
      : 'not_started';
  return {
    vendorName: typeof obj.vendorName === 'string' ? obj.vendorName : '',
    caseRefLast4: typeof obj.caseRefLast4 === 'string' ? obj.caseRefLast4 : '',
    initiatedOn: typeof obj.initiatedOn === 'string' ? obj.initiatedOn : '',
    targetCompletionDate: typeof obj.targetCompletionDate === 'string' ? obj.targetCompletionDate : '',
    status: validStatus,
    checks: {
      employment: Boolean(ch.employment),
      education: Boolean(ch.education),
      address: Boolean(ch.address),
      identity: Boolean(ch.identity),
      courtRecord: Boolean(ch.courtRecord),
    },
    discrepancyNotes: typeof obj.discrepancyNotes === 'string' ? obj.discrepancyNotes : '',
  };
}

// ---------------------------------------------------------------------------
// Day 1 & Week 1 Checklist
// ---------------------------------------------------------------------------

export interface OnboardingChecklistItem {
  key: string;
  label: string;
  window: 'day1' | 'week1';
  done: boolean;
  notes: string;
}

export const DEFAULT_DAY_ONE_WEEK_ONE_ITEMS: readonly Omit<OnboardingChecklistItem, 'done' | 'notes'>[] = [
  { key: 'id_card', label: 'Employee ID card & photo badge issued', window: 'day1' },
  { key: 'building_access', label: 'Building, floor & server-room / zone access activated', window: 'day1' },
  { key: 'laptop_kit', label: 'Company laptop, charger & peripherals collected with asset receipt', window: 'day1' },
  { key: 'mfa_new_phone', label: 'Authenticator & MFA set up on new/primary phone FIRST (backup codes stored safely)', window: 'day1' },
  { key: 'vpn_setup', label: 'Corporate VPN client configured & tested from home network', window: 'day1' },
  { key: 'email_sso', label: 'Work email & SSO login verified', window: 'day1' },
  { key: 'collab_tools', label: 'Collaboration tools ready (Slack / Teams / Calendar / Jira / Confluence)', window: 'day1' },
  { key: 'hr_portal', label: 'HR portal activated with new city address & manager reporting line', window: 'week1' },
  { key: 'payroll_tax_decl', label: 'Payroll bank details verified & FY tax regime / Form 12B investment declaration filed', window: 'week1' },
  { key: 'insurance_enrolment', label: 'Group health / life insurance enrolment completed WITH dependants before cut-off', window: 'week1' },
  { key: 'epf_nomination', label: 'EPF & Gratuity e-Nomination verified on EPFO & HR portal', window: 'week1' },
  { key: 'emergency_contact', label: 'Local & family emergency contacts saved in HR portal', window: 'week1' },
  { key: 'cab_shuttle_transit', label: 'Office cab, shuttle, or metro/transit pass activated', window: 'week1' },
  { key: 'office_parking', label: 'Office vehicle parking permit / sticker registered', window: 'week1' },
  { key: 'meal_card', label: 'Meal / Pluxee / cafeteria card activated', window: 'week1' },
  { key: 'policy_training', label: 'InfoSec, PoSH, Code of Conduct policy acknowledgements & mandatory trainings completed', window: 'week1' },
];

export interface DayOneWeekOnePlan {
  items: OnboardingChecklistItem[];
  securityHabits: {
    noPasswordReuse: boolean;
    companyPasswordManager: boolean;
    separatePersonalWorkAccounts: boolean;
  };
}

export function normalizeDayOneWeekOne(raw: unknown): DayOneWeekOnePlan {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const byKey = new Map<string, Record<string, unknown>>();
  for (const item of rawItems) {
    if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).key === 'string') {
      byKey.set(String((item as Record<string, unknown>).key), item as Record<string, unknown>);
    }
  }
  const sec = obj.securityHabits && typeof obj.securityHabits === 'object'
    ? (obj.securityHabits as Record<string, unknown>)
    : {};
  return {
    items: DEFAULT_DAY_ONE_WEEK_ONE_ITEMS.map((def) => {
      const saved = byKey.get(def.key);
      return {
        ...def,
        done: Boolean(saved?.done),
        notes: typeof saved?.notes === 'string' ? saved.notes : '',
      };
    }),
    securityHabits: {
      noPasswordReuse: Boolean(sec.noPasswordReuse),
      companyPasswordManager: Boolean(sec.companyPasswordManager),
      separatePersonalWorkAccounts: Boolean(sec.separatePersonalWorkAccounts),
    },
  };
}

// ---------------------------------------------------------------------------
// IT Roles & Privileged Access
// ---------------------------------------------------------------------------

export interface ItPrivilegedAccessPlan {
  pamTool: string;
  breakGlassProcedure: string;
  changeApprovalWorkflow: string;
  prodReadOnlyFirst: boolean;
  sshKeysHardwareBacked: boolean;
  onCallRunbooksReviewed: boolean;
  notes: string;
}

export function normalizeItPrivilegedAccess(raw: unknown): ItPrivilegedAccessPlan {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    pamTool: typeof obj.pamTool === 'string' ? obj.pamTool : '',
    breakGlassProcedure: typeof obj.breakGlassProcedure === 'string' ? obj.breakGlassProcedure : '',
    changeApprovalWorkflow: typeof obj.changeApprovalWorkflow === 'string' ? obj.changeApprovalWorkflow : '',
    prodReadOnlyFirst: Boolean(obj.prodReadOnlyFirst),
    sshKeysHardwareBacked: Boolean(obj.sshKeysHardwareBacked),
    onCallRunbooksReviewed: Boolean(obj.onCallRunbooksReviewed),
    notes: typeof obj.notes === 'string' ? obj.notes : '',
  };
}

// ---------------------------------------------------------------------------
// 30-60-90 Day Plan
// ---------------------------------------------------------------------------

export interface Plan306090Phase {
  checkinDate: string;
  goals: string;
  stakeholders: string;
  quickWins: string;
  learning: string;
  workJournalEntryId: string;
  completed: boolean;
}

export interface Plan306090 {
  day30: Plan306090Phase;
  day60: Plan306090Phase;
  day90: Plan306090Phase;
}

function normalizePhase(raw: unknown): Plan306090Phase {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    checkinDate: typeof obj.checkinDate === 'string' ? obj.checkinDate : '',
    goals: typeof obj.goals === 'string' ? obj.goals : '',
    stakeholders: typeof obj.stakeholders === 'string' ? obj.stakeholders : '',
    quickWins: typeof obj.quickWins === 'string' ? obj.quickWins : '',
    learning: typeof obj.learning === 'string' ? obj.learning : '',
    workJournalEntryId: typeof obj.workJournalEntryId === 'string' ? obj.workJournalEntryId : '',
    completed: Boolean(obj.completed),
  };
}

export function normalizePlan306090(raw: unknown): Plan306090 {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    day30: normalizePhase(obj.day30),
    day60: normalizePhase(obj.day60),
    day90: normalizePhase(obj.day90),
  };
}

// ---------------------------------------------------------------------------
// Access Request SLA & Overdue Escalation Engine
// ---------------------------------------------------------------------------

export type AccessRequestStatus = 'requested' | 'approved' | 'provisioned' | 'blocked' | 'rejected';
export type AccessRequestCategory =
  | 'core'
  | 'identity_mfa'
  | 'engineering'
  | 'privileged_it'
  | 'facilities'
  | 'hr_payroll'
  | 'other';

export type AccessSlaState = 'on_track' | 'due_soon' | 'overdue' | 'completed' | 'rejected';

export interface AccessSlaInput {
  requestedOn: string; // YYYY-MM-DD
  slaDays: number;
  slaDueDate?: string | null; // optional explicit override YYYY-MM-DD
  status: AccessRequestStatus;
  escalatedOn?: string | null;
  todayIso?: string;
}

export interface AccessSlaEvaluation {
  effectiveDueDate: string;
  daysRemaining: number;
  isOverdue: boolean;
  overdueDays: number;
  needsEscalation: boolean;
  slaState: AccessSlaState;
}

function addDaysToIso(isoDate: string, days: number): string {
  const base = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return isoDate.slice(0, 10);
  base.setUTCDate(base.getUTCDate() + Math.max(0, Math.round(days)));
  return base.toISOString().slice(0, 10);
}

function diffIsoDays(targetIso: string, baseIso: string): number {
  const t = new Date(`${targetIso.slice(0, 10)}T00:00:00Z`).getTime();
  const b = new Date(`${baseIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(t) || Number.isNaN(b)) return 0;
  return Math.round((t - b) / 86_400_000);
}

/**
 * Computes effective SLA due date, overdue status, and automatic escalation need.
 * - Completed ('provisioned') and 'rejected' requests never trigger overdue or escalation.
 * - Open requests ('requested', 'approved', 'blocked') past effectiveDueDate are overdue and need escalation.
 */
export function computeAccessRequestSla(input: AccessSlaInput): AccessSlaEvaluation {
  const todayIso = (input.todayIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const requestedOn = input.requestedOn.slice(0, 10);
  const slaDays = Number.isFinite(input.slaDays) ? Math.max(0, Math.round(input.slaDays)) : 3;
  const effectiveDueDate =
    input.slaDueDate && /^\d{4}-\d{2}-\d{2}/.test(input.slaDueDate)
      ? input.slaDueDate.slice(0, 10)
      : addDaysToIso(requestedOn, slaDays);

  const daysRemaining = diffIsoDays(effectiveDueDate, todayIso);

  if (input.status === 'provisioned') {
    return {
      effectiveDueDate,
      daysRemaining,
      isOverdue: false,
      overdueDays: 0,
      needsEscalation: false,
      slaState: 'completed',
    };
  }

  if (input.status === 'rejected') {
    return {
      effectiveDueDate,
      daysRemaining,
      isOverdue: false,
      overdueDays: 0,
      needsEscalation: false,
      slaState: 'rejected',
    };
  }

  const isOverdue = daysRemaining < 0;
  const overdueDays = isOverdue ? Math.abs(daysRemaining) : 0;
  const needsEscalation = isOverdue && !input.escalatedOn;
  const slaState: AccessSlaState = isOverdue
    ? 'overdue'
    : daysRemaining <= 1
      ? 'due_soon'
      : 'on_track';

  return {
    effectiveDueDate,
    daysRemaining,
    isOverdue,
    overdueDays,
    needsEscalation,
    slaState,
  };
}

export const ACCESS_CATEGORY_LABELS: Readonly<Record<AccessRequestCategory, string>> = {
  core: 'Core Apps & Email',
  identity_mfa: 'SSO / VPN / MFA',
  engineering: 'Engineering & Cloud',
  privileged_it: 'Privileged / PAM / Prod',
  facilities: 'Facilities & Badge',
  hr_payroll: 'HR & Payroll',
  other: 'Other',
};

export const ACCESS_STATUS_LABELS: Readonly<Record<AccessRequestStatus, string>> = {
  requested: 'Requested',
  approved: 'Approved',
  provisioned: 'Provisioned',
  blocked: 'Blocked',
  rejected: 'Rejected',
};
