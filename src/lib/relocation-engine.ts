/**
 * Pure domain engine for Life Events -> Relocation (India-only, location-neutral).
 *
 * Covers:
 *  - Indian States & UTs list
 *  - 9 Canonical Phases (0..8)
 *  - Scenario flags & 6 Scenario presets
 *  - applies_if rule matcher
 *  - Anchor-based due date calculation & before/after recompute diff
 *  - Dependency cycle detection & open-dependency override guard
 *  - Phase readiness scoring with transparent explanation
 *  - Data minimisation helpers (last-4-digit ID enforcement)
 *  - 25 versioned reference templates spanning all 9 phases (0..8)
 */

export const INDIAN_STATES_AND_UTS = [
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chhattisgarh',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
  'Andaman and Nicobar Islands',
  'Chandigarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi (NCT)',
  'Jammu and Kashmir',
  'Ladakh',
  'Lakshadweep',
  'Puducherry',
] as const;

export type IndianStateOrUT = (typeof INDIAN_STATES_AND_UTS)[number];

export interface RelocationPhaseDef {
  id: number;
  title: string;
  shortTitle: string;
  description: string;
}

export const RELOCATION_PHASES: readonly RelocationPhaseDef[] = [
  {
    id: 0,
    title: 'Decide and negotiate',
    shortTitle: 'Decide & Negotiate',
    description: 'Clarify policy terms, relocation support, target budget, and household alignment.',
  },
  {
    id: 1,
    title: 'Notice and handover',
    shortTitle: 'Notice & Handover',
    description: 'Submit notice cleanly, complete knowledge transfer, and return company assets.',
  },
  {
    id: 2,
    title: 'Housing (exit old home, find new)',
    shortTitle: 'Housing',
    description: 'Exit origin lease/home cleanly, recover deposit, and secure destination housing.',
  },
  {
    id: 3,
    title: 'Money and legal (F&F, PF, tax, insurance)',
    shortTitle: 'Money & Legal',
    description: 'Track F&F settlement, EPF/UAN continuity, Form 12B/16, HRA, and policy continuity.',
  },
  {
    id: 4,
    title: 'Move logistics',
    shortTitle: 'Move Logistics',
    description: 'Book movers, verify transit insurance, plan vehicle transport, and pack systematically.',
  },
  {
    id: 5,
    title: 'Travel and temporary stay',
    shortTitle: 'Travel & Temp Stay',
    description: 'Arrange travel tickets, interim stay, essential hand-carry documents, and family care.',
  },
  {
    id: 6,
    title: 'Arrival and setup',
    shortTitle: 'Arrival & Setup',
    description: 'Society onboarding, utilities, broadband, cooking gas, schools, and local healthcare.',
  },
  {
    id: 7,
    title: 'Joining and access',
    shortTitle: 'Joining & Access',
    description: 'Day-1 onboarding, payroll/tax declarations, access provisioning, and expense claims.',
  },
  {
    id: 8,
    title: 'Settle in (30, 60, 90 days)',
    shortTitle: 'Settle In (30/60/90d)',
    description: 'Address updates across KYC/banking/insurance, vehicle RTO compliance, and 90-day audit.',
  },
] as const;

export const RELOCATION_PHASE_MAP: Readonly<Record<number, RelocationPhaseDef>> = Object.fromEntries(
  RELOCATION_PHASES.map((p) => [p.id, p]),
);

export type DestinationMode = 'company_housing' | 'rent' | 'own' | 'temporary_first';
export type HouseholdGoodsMode = 'full' | 'partial' | 'fresh_start';
export type RelocationPolicyMode = 'none' | 'lump_sum' | 'actuals';
export type OldHomeTenure = 'rent' | 'own' | 'family';

export interface RelocationScenario {
  employer_change: boolean;
  legal_entity_change: boolean;
  household_size: number;
  has_children_school: boolean;
  has_elders: boolean;
  has_pets: boolean;
  owns_vehicle: boolean;
  owns_or_rents_old_home: OldHomeTenure;
  destination_mode: DestinationMode;
  household_goods: HouseholdGoodsMode;
  company_relocation_policy: RelocationPolicyMode;
}

export const DEFAULT_RELOCATION_SCENARIO: RelocationScenario = {
  employer_change: false,
  legal_entity_change: false,
  household_size: 1,
  has_children_school: false,
  has_elders: false,
  has_pets: false,
  owns_vehicle: false,
  owns_or_rents_old_home: 'rent',
  destination_mode: 'rent',
  household_goods: 'partial',
  company_relocation_policy: 'none',
};

export type AnchorDateKey =
  | 'decision_on'
  | 'notice_given_on'
  | 'last_working_day'
  | 'relieving_date'
  | 'move_out_date'
  | 'move_in_date'
  | 'joining_date';

export const ANCHOR_DATE_LABELS: Readonly<Record<AnchorDateKey, string>> = {
  decision_on: 'Decision / Offer Accepted',
  notice_given_on: 'Notice Given',
  last_working_day: 'Last Working Day',
  relieving_date: 'Relieving Date',
  move_out_date: 'Move-Out Date',
  move_in_date: 'Move-In Date',
  joining_date: 'Joining Date',
};

export interface RelocationAnchors {
  decision_on: string | null;
  notice_given_on: string | null;
  last_working_day: string | null;
  relieving_date: string | null;
  move_out_date: string | null;
  move_in_date: string | null;
  joining_date: string | null;
}

export const EMPTY_RELOCATION_ANCHORS: RelocationAnchors = {
  decision_on: null,
  notice_given_on: null,
  last_working_day: null,
  relieving_date: null,
  move_out_date: null,
  move_in_date: null,
  joining_date: null,
};

export type RelocationPlanStatus = 'planning' | 'in_progress' | 'done' | 'archived';
export type RelocationTaskOwner = 'me' | 'family' | 'hr' | 'landlord' | 'mover' | 'other';
export type RelocationTaskStatus = 'todo' | 'doing' | 'blocked' | 'done' | 'skipped';
export type RelocationRiskLevel = 'low' | 'medium' | 'high';
export type RelocationWhoPays = 'self' | 'employer' | 'shared';
export type RelocationClaimStatus =
  | 'not_applicable'
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'reimbursed'
  | 'rejected';

export interface RelocationScenarioPreset {
  id: string;
  label: string;
  description: string;
  scenario: Partial<RelocationScenario>;
}

export const RELOCATION_SCENARIO_PRESETS: readonly RelocationScenarioPreset[] = [
  {
    id: 'same_employer_new_city',
    label: 'Same employer, new city',
    description: 'Internal city transfer keeping the same employer and legal entity.',
    scenario: {
      employer_change: false,
      legal_entity_change: false,
      company_relocation_policy: 'actuals',
      destination_mode: 'rent',
      household_goods: 'full',
      owns_or_rents_old_home: 'rent',
    },
  },
  {
    id: 'new_employer_new_city',
    label: 'New employer, new city',
    description: 'Job switch requiring resignation, F&F, EPF transfer, and a city move.',
    scenario: {
      employer_change: true,
      legal_entity_change: true,
      company_relocation_policy: 'lump_sum',
      destination_mode: 'temporary_first',
      household_goods: 'partial',
      owns_or_rents_old_home: 'rent',
    },
  },
  {
    id: 'intra_group_entity_transfer',
    label: 'Intra-group entity transfer',
    description: 'Moving within the same corporate group but onto a different Indian legal entity.',
    scenario: {
      employer_change: false,
      legal_entity_change: true,
      company_relocation_policy: 'actuals',
      destination_mode: 'rent',
      household_goods: 'full',
      owns_or_rents_old_home: 'rent',
    },
  },
  {
    id: 'company_provided_housing',
    label: 'Company-provided housing',
    description: 'Employer provides destination accommodation or leased quarters.',
    scenario: {
      employer_change: false,
      legal_entity_change: false,
      company_relocation_policy: 'actuals',
      destination_mode: 'company_housing',
      household_goods: 'partial',
      owns_or_rents_old_home: 'rent',
    },
  },
  {
    id: 'with_children_or_elders',
    label: 'With children or elders',
    description: 'Family move needing school transfer certificates, medical continuity, and full goods.',
    scenario: {
      household_size: 4,
      has_children_school: true,
      has_elders: true,
      owns_vehicle: true,
      owns_or_rents_old_home: 'rent',
      destination_mode: 'rent',
      household_goods: 'full',
    },
  },
  {
    id: 'solo',
    label: 'Solo move',
    description: 'Single-person relocation with light luggage or a fresh setup at destination.',
    scenario: {
      household_size: 1,
      has_children_school: false,
      has_elders: false,
      has_pets: false,
      owns_vehicle: false,
      owns_or_rents_old_home: 'rent',
      destination_mode: 'temporary_first',
      household_goods: 'fresh_start',
    },
  },
] as const;

export type AppliesIfConditionValue =
  | boolean
  | string
  | number
  | { in?: Array<string | number | boolean>; not?: string | number | boolean; gte?: number; lte?: number };

export interface AppliesIfRule {
  all?: Array<Record<string, AppliesIfConditionValue>>;
  any?: Array<Record<string, AppliesIfConditionValue>>;
  [flagKey: string]: unknown;
}

export interface RelocationTemplateRecord {
  key: string;
  phase: number;
  title: string;
  why: string;
  how_steps: string[];
  docs_needed: string[];
  mistakes: string[];
  skip_consequence: string;
  ask_hr_script: string;
  official_link: string | null;
  link_verified: boolean;
  owner_default: RelocationTaskOwner;
  due_anchor: AnchorDateKey | null;
  due_offset_days: number;
  depends_on_keys: string[];
  applies_if: AppliesIfRule | null;
  est_time: string;
  est_cost_range: string;
  risk_level: RelocationRiskLevel;
  linked_module: string | null;
  source: string;
  version: number;
  last_verified: string;
}

export interface RelocationEvidenceLink {
  label: string;
  moduleId?: string;
  recordId?: string;
  route?: string;
  refLast4?: string;
}

export interface RelocationTaskLike {
  id: string;
  template_key?: string | null;
  phase: number;
  title: string;
  due_anchor?: AnchorDateKey | string | null;
  due_offset_days?: number | null;
  due_date?: string | null;
  status: RelocationTaskStatus;
  risk_level?: RelocationRiskLevel | string | null;
  depends_on?: string[] | null;
  blocked_reason?: string | null;
  override_reason?: string | null;
}

/**
 * Evaluates a declarative applies_if JSON rule against a RelocationScenario.
 * Supports:
 *  - empty / null / `{}` => always matches
 *  - direct equality: `{ employer_change: true }`
 *  - `{ in: [...] }`, `{ not: value }`, `{ gte: n }`, `{ lte: n }`
 *  - composite `{ all: [...] }` and `{ any: [...] }`
 */
function matchesSinglePredicate(
  scenario: RelocationScenario,
  key: string,
  expected: AppliesIfConditionValue,
): boolean {
  const actual = (scenario as unknown as Record<string, unknown>)[key];
  if (expected !== null && typeof expected === 'object' && !Array.isArray(expected)) {
    const cond = expected as {
      in?: Array<string | number | boolean>;
      not?: string | number | boolean;
      gte?: number;
      lte?: number;
    };
    if (Array.isArray(cond.in) && !cond.in.includes(actual as string | number | boolean)) {
      return false;
    }
    if (cond.not !== undefined && actual === cond.not) {
      return false;
    }
    if (typeof cond.gte === 'number' && (typeof actual !== 'number' || actual < cond.gte)) {
      return false;
    }
    if (typeof cond.lte === 'number' && (typeof actual !== 'number' || actual > cond.lte)) {
      return false;
    }
    return true;
  }
  return actual === expected;
}

export function matchesAppliesIf(
  rule: AppliesIfRule | Record<string, unknown> | null | undefined,
  scenario: RelocationScenario,
): boolean {
  if (!rule || Object.keys(rule).length === 0) return true;

  for (const [key, val] of Object.entries(rule)) {
    if (key === 'all' && Array.isArray(val)) {
      for (const sub of val) {
        if (!matchesAppliesIf(sub as AppliesIfRule, scenario)) return false;
      }
      continue;
    }
    if (key === 'any' && Array.isArray(val)) {
      const ok = val.some((sub) => matchesAppliesIf(sub as AppliesIfRule, scenario));
      if (!ok) return false;
      continue;
    }
    if (!matchesSinglePredicate(scenario, key, val as AppliesIfConditionValue)) {
      return false;
    }
  }
  return true;
}

/**
 * Pure UTC calendar date addition avoiding local timezone drift.
 * Accepts ISO YYYY-MM-DD, returns YYYY-MM-DD or null if invalid.
 */
export function addDaysIso(isoDate: string | null | undefined, offsetDays: number): string | null {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate.trim())) return null;
  const [y, m, d] = isoDate.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(offsetDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Computes a task's due date from a plan's anchor dates and offset.
 * Returns null if the anchor is unset/unknown.
 */
export function computeDueDateFromAnchor(
  anchors: Partial<RelocationAnchors>,
  dueAnchor: AnchorDateKey | string | null | undefined,
  dueOffsetDays = 0,
): string | null {
  if (!dueAnchor) return null;
  const anchorValue = anchors[dueAnchor as AnchorDateKey];
  if (!anchorValue) return null;
  return addDaysIso(anchorValue, dueOffsetDays);
}

export interface RecomputeDiffItem {
  taskId: string;
  title: string;
  phase: number;
  dueAnchor: string | null;
  dueOffsetDays: number;
  previousDueDate: string | null;
  nextDueDate: string | null;
}

export interface RecomputeDiffResult {
  changes: RecomputeDiffItem[];
  skippedStartedCount: number;
  unchangedCount: number;
}

/**
 * Recomputes due dates for all tasks NOT YET STARTED (`status === 'todo'`).
 * Produces a deterministic before-and-after diff so the user can confirm before applying.
 */
export function computeAnchorRecomputeDiff(
  tasks: RelocationTaskLike[],
  nextAnchors: Partial<RelocationAnchors>,
): RecomputeDiffResult {
  const changes: RecomputeDiffItem[] = [];
  let skippedStartedCount = 0;
  let unchangedCount = 0;

  for (const task of tasks) {
    if (task.status !== 'todo') {
      skippedStartedCount += 1;
      continue;
    }
    if (!task.due_anchor) {
      unchangedCount += 1;
      continue;
    }
    const previousDueDate = task.due_date ? String(task.due_date).slice(0, 10) : null;
    const nextDueDate = computeDueDateFromAnchor(
      nextAnchors,
      task.due_anchor,
      Number(task.due_offset_days ?? 0),
    );
    if (previousDueDate !== nextDueDate) {
      changes.push({
        taskId: task.id,
        title: task.title,
        phase: task.phase,
        dueAnchor: task.due_anchor,
        dueOffsetDays: Number(task.due_offset_days ?? 0),
        previousDueDate,
        nextDueDate,
      });
    } else {
      unchangedCount += 1;
    }
  }

  return { changes, skippedStartedCount, unchangedCount };
}

export interface CycleDetectionResult {
  hasCycle: boolean;
  cyclePath: string[];
}

/**
 * Detects directed cycles in a task dependency graph (`id -> dependsOnIds`).
 * Returns the first cycle path found so UI/API can reject circular dependencies clearly.
 */
export function detectDependencyCycles(
  nodes: Array<{ id: string; dependsOn: string[] }>,
): CycleDetectionResult {
  const adjacency = new Map<string, string[]>();
  for (const n of nodes) {
    adjacency.set(n.id, Array.isArray(n.dependsOn) ? n.dependsOn : []);
  }

  // 0 = unvisited, 1 = visiting (on stack), 2 = visited
  const state = new Map<string, number>();
  const stack: string[] = [];

  const dfs = (nodeId: string): string[] | null => {
    state.set(nodeId, 1);
    stack.push(nodeId);

    const deps = adjacency.get(nodeId) ?? [];
    for (const dep of deps) {
      if (dep === nodeId) {
        return [nodeId, nodeId];
      }
      if (!adjacency.has(dep)) continue;
      const depState = state.get(dep) ?? 0;
      if (depState === 1) {
        const idx = stack.indexOf(dep);
        return [...stack.slice(idx), dep];
      }
      if (depState === 0) {
        const found = dfs(dep);
        if (found) return found;
      }
    }

    stack.pop();
    state.set(nodeId, 2);
    return null;
  };

  for (const n of nodes) {
    if ((state.get(n.id) ?? 0) === 0) {
      const cycle = dfs(n.id);
      if (cycle) {
        return { hasCycle: true, cyclePath: cycle };
      }
    }
  }

  return { hasCycle: false, cyclePath: [] };
}

export interface DependencyStartGuardResult {
  allowed: boolean;
  openDependencies: Array<{ id: string; title: string; status: RelocationTaskStatus }>;
  requiresOverrideReason: boolean;
}

/**
 * Enforces the rule: a task cannot be marked `doing` if any upstream dependency
 * is open (not `done` and not `skipped`) unless an explicit `overrideReason` is provided.
 */
export function checkCanStartTask(
  task: Pick<RelocationTaskLike, 'id' | 'depends_on'>,
  allTasks: RelocationTaskLike[],
  overrideReason?: string | null,
): DependencyStartGuardResult {
  const byId = new Map(allTasks.map((t) => [t.id, t]));
  const depIds = Array.isArray(task.depends_on) ? task.depends_on : [];
  const openDependencies: Array<{ id: string; title: string; status: RelocationTaskStatus }> = [];

  for (const depId of depIds) {
    const dep = byId.get(depId);
    if (!dep) continue;
    if (dep.status !== 'done' && dep.status !== 'skipped') {
      openDependencies.push({ id: dep.id, title: dep.title, status: dep.status });
    }
  }

  if (openDependencies.length === 0) {
    return { allowed: true, openDependencies: [], requiresOverrideReason: false };
  }

  const hasReason = Boolean(overrideReason && overrideReason.trim().length >= 3);
  return {
    allowed: hasReason,
    openDependencies,
    requiresOverrideReason: !hasReason,
  };
}

export interface PhaseReadinessScore {
  phase: number;
  title: string;
  total: number;
  done: number;
  skipped: number;
  doing: number;
  blocked: number;
  todo: number;
  overdueHighRisk: number;
  scorePct: number;
  explanation: string;
}

/**
 * Computes readiness score per phase with an explicit, human-readable explanation of what counts.
 */
export function computePhaseReadiness(
  tasks: RelocationTaskLike[],
  todayIso: string = new Date().toISOString().slice(0, 10),
): PhaseReadinessScore[] {
  return RELOCATION_PHASES.map((phaseDef) => {
    const list = tasks.filter((t) => t.phase === phaseDef.id);
    const total = list.length;
    const done = list.filter((t) => t.status === 'done').length;
    const skipped = list.filter((t) => t.status === 'skipped').length;
    const doing = list.filter((t) => t.status === 'doing').length;
    const blocked = list.filter((t) => t.status === 'blocked').length;
    const todo = list.filter((t) => t.status === 'todo').length;
    const overdueHighRisk = list.filter(
      (t) =>
        t.risk_level === 'high' &&
        t.status !== 'done' &&
        t.status !== 'skipped' &&
        t.due_date &&
        t.due_date.slice(0, 10) < todayIso,
    ).length;

    const completed = done + skipped;
    const scorePct = total === 0 ? 100 : Math.round((completed / total) * 100);
    const explanation =
      total === 0
        ? 'No tasks apply to this phase for your scenario.'
        : `${completed} of ${total} tasks completed (${done} done, ${skipped} skipped count as complete; ${doing} in progress, ${todo} remaining${blocked > 0 ? `, ${blocked} blocked` : ''}${overdueHighRisk > 0 ? `, ${overdueHighRisk} high-risk overdue` : ''}).`;

    return {
      phase: phaseDef.id,
      title: phaseDef.title,
      total,
      done,
      skipped,
      doing,
      blocked,
      todo,
      overdueHighRisk,
      scorePct,
      explanation,
    };
  });
}

/**
 * Data minimisation helper: converts any ID string to last-4-digits format (`XXXX-1234`).
 * Also scans free-text notes for full Indian ID patterns (12-digit Aadhaar, 10-char PAN, 12-digit UAN)
 * so raw sensitive ID numbers are never accidentally stored in Relocation tables.
 */
export function minimiseIdToLast4(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '');
  if (!cleaned) return null;
  const last4 = cleaned.slice(-4);
  return `XXXX-${last4}`;
}

export function detectUnmaskedIndianId(text: string | null | undefined): string | null {
  if (!text) return null;
  // PAN: 5 letters + 4 digits + 1 letter
  if (/\b[A-Z]{5}\d{4}[A-Z]\b/i.test(text)) {
    return 'Full PAN number detected. Store only last 4 characters (e.g., XXXX-123A) and keep documents in Vault.';
  }
  // Aadhaar / UAN: 12 consecutive digits (or 4-4-4 grouped)
  if (/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(text)) {
    return 'Full 12-digit ID (Aadhaar/UAN) detected. Store only last 4 digits (e.g., XXXX-1234) and keep documents in Vault.';
  }
  return null;
}

export function sanitizeEvidenceLinks(links: unknown): RelocationEvidenceLink[] {
  if (!Array.isArray(links)) return [];
  return links
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      label: String(item.label ?? 'Vault link').slice(0, 180),
      ...(item.moduleId ? { moduleId: String(item.moduleId).slice(0, 80) } : {}),
      ...(item.recordId ? { recordId: String(item.recordId).slice(0, 120) } : {}),
      ...(item.route ? { route: String(item.route).slice(0, 240) } : {}),
      ...(item.refLast4 ? { refLast4: minimiseIdToLast4(String(item.refLast4)) ?? undefined } : {}),
    }));
}

/**
 * Days remaining from todayIso to targetIso (negative = past due).
 */
export function daysUntilIso(
  targetIso: string | null | undefined,
  todayIso: string = new Date().toISOString().slice(0, 10),
): number | null {
  if (!targetIso || !/^\d{4}-\d{2}-\d{2}/.test(targetIso)) return null;
  const [ty, tm, td] = targetIso.slice(0, 10).split('-').map(Number);
  const [ny, nm, nd] = todayIso.slice(0, 10).split('-').map(Number);
  const targetUtc = Date.UTC(ty, tm - 1, td);
  const todayUtc = Date.UTC(ny, nm - 1, nd);
  return Math.round((targetUtc - todayUtc) / 86_400_000);
}

/**
 * 25 starter reference templates spanning EVERY phase (0..8) for India-only relocations.
 * Every rule/limit carries explicit `source`, `version`, and `last_verified` metadata.
 * Official links are ONLY flagged `link_verified: true` for stable official government portals.
 */
export const RELOCATION_SEED_TEMPLATES: readonly RelocationTemplateRecord[] = [
  // =========================================================================
  // PHASE 0: Decide and negotiate (3 templates)
  // =========================================================================
  {
    key: 'p0_policy_offer_clarification',
    phase: 0,
    title: 'Clarify written relocation policy, caps, and clawback terms',
    why: 'Verbal promises rarely survive payroll processing. Knowing exact caps, GST invoice rules, and clawback duration prevents surprise out-of-pocket bills.',
    how_steps: [
      'Request the written relocation policy annexure before signing or accepting transfer.',
      'Confirm whether support is lump sum (taxable as salary) or reimbursement on actuals.',
      'Check maximum caps for packers, travel, brokerage, and temporary stay nights.',
      'Confirm clawback period (commonly 12–24 months) and pro-rata recovery terms.',
    ],
    docs_needed: ['Offer letter or transfer letter (link in Vault)', 'Written relocation policy PDF (link in Vault)'],
    mistakes: [
      'Assuming lump-sum relocation payout is tax-free (lump-sum allowances are generally taxable unless exempt under specific actual-expense rules).',
      'Missing the claim submission deadline after joining.',
    ],
    skip_consequence: 'You may lose ₹30,000–₹1,50,000 in unclaimed or rejected relocation reimbursements.',
    ask_hr_script:
      'Hi [HR Name], could you share the written relocation policy annexure—specifically caps for movers, travel, and temporary stay, claim submission deadlines, GST billing requirements, and any clawback terms?',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'decision_on',
    due_offset_days: 2,
    depends_on_keys: [],
    applies_if: { company_relocation_policy: { in: ['lump_sum', 'actuals'] } },
    est_time: '45 min',
    est_cost_range: '₹0',
    risk_level: 'high',
    linked_module: 'vault',
    source: 'Standard Indian Corporate HR Relocation Policy Checklist (guidance only)',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p0_budget_envelope_and_buffer',
    phase: 0,
    title: 'Set total INR relocation budget with 15% contingency buffer',
    why: 'Security deposits (often 2–10 months rent depending on Indian city), moving charges, and overlapping rent create a sharp upfront cash crunch even when reimbursed later.',
    how_steps: [
      'Estimate security deposit + first month rent + brokerage in destination city.',
      'Add packing/moving, travel, temporary stay, and immediate setup costs.',
      'Separate self-funded costs from employer-reimbursable cash outlay.',
      'Set a 15% buffer and confirm liquidity in your bank account.',
    ],
    docs_needed: ['Current savings & liquidity snapshot (Net Worth module)'],
    mistakes: [
      'Forgetting that old house security deposit often returns 15–45 days after vacating.',
      'Ignoring temporary hotel + food costs during house hunting.',
    ],
    skip_consequence: 'Cash-flow crunch right when security deposit and movers demand upfront payment.',
    ask_hr_script:
      'Hi [HR Name], does the company offer an upfront relocation advance or direct vendor billing for packers and temporary stay so upfront cash outlay is reduced?',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'decision_on',
    due_offset_days: 5,
    depends_on_keys: [],
    applies_if: {},
    est_time: '1 hour',
    est_cost_range: '₹0 (planning)',
    risk_level: 'high',
    linked_module: 'net-worth',
    source: 'Personal-Record Relocation Financial Planning Reference',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p0_household_school_elder_alignment',
    phase: 0,
    title: 'Align family timeline: school academic calendar & elder healthcare needs',
    why: 'Mid-term school transfers and specialist doctor continuity are the hardest logistics to rush and often dictate whether the family moves together or in two waves.',
    how_steps: [
      'Check current school TC (Transfer Certificate) lead time and board compatibility (CBSE/ICSE/State).',
      'List recurring prescriptions, specialist doctors, and nearest hospitals in the destination city.',
      'Decide single-wave move vs staggered move (you relocate first, family joins after term ends).',
    ],
    docs_needed: ['School report cards & fee receipts (Vault)', 'Active prescriptions & medical summary (Health module)'],
    mistakes: [
      'Assuming destination schools admit mid-year without prior inquiry.',
      'Travelling without 60 days of buffer prescription medicines.',
    ],
    skip_consequence: 'Disrupted schooling or emergency gaps in chronic-care medications for elders.',
    ask_hr_script:
      'Hi [HR Name], my family includes school-going children / dependent elders—can we align my physical reporting date or split relocation travel into two trips?',
    official_link: null,
    link_verified: false,
    owner_default: 'family',
    due_anchor: 'decision_on',
    due_offset_days: 7,
    depends_on_keys: [],
    applies_if: { any: [{ has_children_school: true }, { has_elders: true }] },
    est_time: '2 hours',
    est_cost_range: '₹0',
    risk_level: 'high',
    linked_module: 'health',
    source: 'Indian Family Relocation Planning Checklist',
    version: 1,
    last_verified: '2026-03-01',
  },

  // =========================================================================
  // PHASE 1: Notice and handover (3 templates)
  // =========================================================================
  {
    key: 'p1_formal_resignation_or_transfer_notice',
    phase: 1,
    title: 'Submit formal resignation or internal transfer confirmation in writing',
    why: 'Your formal notice timestamp starts the official notice clock and locks in your Last Working Day (LWD) and buyout eligibility.',
    how_steps: [
      'Confirm notice period terms from your employment contract (30/60/90 days).',
      'Send formal email to manager and HR requesting written confirmation of LWD.',
      'Save a copy of the acceptance email in Vault (never only on corporate email).',
    ],
    docs_needed: ['Employment contract (Vault)', 'Written LWD confirmation email (Vault)'],
    mistakes: [
      'Keeping LWD confirmation only in corporate inbox that gets revoked on exit day.',
      'Miscounting leave adjustments against notice period.',
    ],
    skip_consequence: 'Disputed Last Working Day, delayed relieving letter, or unexpected notice recovery deductions.',
    ask_hr_script:
      'Hi [HR Name], I am submitting my formal notice effective today. Please confirm my Last Working Day in writing along with the exit checklist and leave encashment / notice-adjustment rules.',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'notice_given_on',
    due_offset_days: 0,
    depends_on_keys: ['p0_budget_envelope_and_buffer'],
    applies_if: { any: [{ employer_change: true }, { legal_entity_change: true }] },
    est_time: '30 min',
    est_cost_range: '₹0',
    risk_level: 'high',
    linked_module: 'vault',
    source: 'Indian Employment Exit Standard Checklist',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p1_knowledge_transfer_and_asset_return',
    phase: 1,
    title: 'Complete handover docs, clear IT/finance NOC, and return company assets',
    why: 'Missing IT or finance clearance stalls Full & Final (F&F) payout and relieving letters for weeks.',
    how_steps: [
      'Publish runbooks/handover notes and get manager sign-off on KT completion.',
      'Back up personal payslips, Form 16s, appraisal letters, and tax proofs (never company IP).',
      'Return laptop, charger, ID badge, and corporate cards; obtain signed asset handover receipt.',
    ],
    docs_needed: ['Last 12 months payslips (Income & Payslips module)', 'Signed IT/Admin asset return receipt (Vault)'],
    mistakes: [
      'Forgetting to download current-year Form 16 / YTD salary breakup before corporate email closes.',
      'Shipping laptop without courier receipt or signed acknowledgement.',
    ],
    skip_consequence: 'F&F settlement held back or asset value deducted from final payout.',
    ask_hr_script:
      'Hi [HR/IT Team], please confirm the exact return process and clearance sign-off for my laptop, badge, and expenses so my F&F is not delayed.',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'last_working_day',
    due_offset_days: -5,
    depends_on_keys: ['p1_formal_resignation_or_transfer_notice'],
    applies_if: { any: [{ employer_change: true }, { legal_entity_change: true }] },
    est_time: '3 hours',
    est_cost_range: '₹0',
    risk_level: 'medium',
    linked_module: 'income-payslips',
    source: 'Indian Corporate Exit Clearance Checklist',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p1_collect_relieving_and_experience_letters',
    phase: 1,
    title: 'Obtain relieving letter, experience certificate, and service letter',
    why: 'Background verification (BGV) at the new employer almost always requires a formal relieving letter and service certificate.',
    how_steps: [
      'Confirm delivery timeline and personal email address with HR before LWD.',
      'Verify exact dates of joining, LWD, designation, and legal entity name on the letter.',
      'Store PDFs encrypted in Vault and link them here.',
    ],
    docs_needed: ['Relieving letter (Vault)', 'Experience / Service certificate (Vault)'],
    mistakes: [
      'Spelling errors in name or mismatched LWD dates causing BGV flags later.',
    ],
    skip_consequence: 'Joining or BGV clearance at the new employer can be delayed or placed on hold.',
    ask_hr_script:
      'Hi [HR Name], could you confirm when my relieving and experience letters will be emailed to my personal email address, and verify my joining date and LWD match payroll records?',
    official_link: null,
    link_verified: false,
    owner_default: 'hr',
    due_anchor: 'relieving_date',
    due_offset_days: 7,
    depends_on_keys: ['p1_knowledge_transfer_and_asset_return'],
    applies_if: { any: [{ employer_change: true }, { legal_entity_change: true }] },
    est_time: '30 min',
    est_cost_range: '₹0',
    risk_level: 'high',
    linked_module: 'vault',
    source: 'Indian Corporate BGV Requirements Reference',
    version: 1,
    last_verified: '2026-03-01',
  },

  // =========================================================================
  // PHASE 2: Housing (exit old home, find new) (3 templates)
  // =========================================================================
  {
    key: 'p2_old_home_notice_and_deposit_exit',
    phase: 2,
    title: 'Serve old rental notice, schedule inspection, and agree deposit refund',
    why: 'Most Indian rental agreements require 30–60 days written notice; documented inspection prevents arbitrary painting or repair deductions.',
    how_steps: [
      'Review lease lock-in and notice clause; send written notice via email + WhatsApp.',
      'Take timestamped walkthrough photos/video of rooms, appliances, and utility meters.',
      'Agree painting/cleaning deduction in writing and set a written date for security deposit refund.',
      'Obtain society move-out NOC and settle pending maintenance/electricity bills.',
    ],
    docs_needed: ['Existing rent agreement (Vault)', 'Meter readings & handover acknowledgement (Vault)'],
    mistakes: [
      'Handing over keys before agreeing final deductions in writing.',
      'Forgetting society move-out charges or elevator booking fees.',
    ],
    skip_consequence: 'Loss of 1 month rent for short notice or prolonged disputes over security deposit refund.',
    ask_hr_script:
      'Not HR-owned — send written notice to landlord and society office at least 30–60 days ahead per your lease clause.',
    official_link: null,
    link_verified: false,
    owner_default: 'landlord',
    due_anchor: 'move_out_date',
    due_offset_days: -45,
    depends_on_keys: ['p0_budget_envelope_and_buffer'],
    applies_if: { owns_or_rents_old_home: 'rent' },
    est_time: '2 hours',
    est_cost_range: '₹3,000 – ₹15,000 (painting/cleaning if applicable)',
    risk_level: 'high',
    linked_module: 'vault',
    source: 'Indian Residential Tenancy Exit Reference',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p2_destination_house_hunt_and_agreement',
    phase: 2,
    title: 'Shortlist destination home, verify ownership, and register rent agreement',
    why: 'A registered or properly stamped rent agreement (plus landlord PAN if annual rent exceeds ₹1,00,000 for HRA) is essential for address proof and tax compliance.',
    how_steps: [
      'Shortlist 3–5 localities checking office commute, water supply, power backup, and broadband availability.',
      'Verify landlord ownership proof (electricity bill / index II / society maintenance receipt) before paying token.',
      'Confirm notice period, lock-in, annual escalation %, and painting clause in draft agreement.',
      'Execute stamped/e-registered rent agreement and link copy in Vault (store landlord PAN last 4 only here).',
    ],
    docs_needed: ['Signed rent agreement (Vault)', 'Police/tenant verification form if mandated locally'],
    mistakes: [
      'Paying full deposit without verifying true owner or checking society bachelor/pet/family bylaws.',
      'Ignoring TDS u/s 194-IB obligations if monthly rent exceeds ₹50,000.',
    ],
    skip_consequence: 'Rental fraud risk, inability to claim HRA, or delayed address proof updates.',
    ask_hr_script:
      'Hi [HR Name], does the company provide a recommended broker list, corporate lease assistance, or employee housing group for [Destination City]?',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'move_in_date',
    due_offset_days: -21,
    depends_on_keys: ['p0_budget_envelope_and_buffer'],
    applies_if: { destination_mode: { in: ['rent', 'temporary_first'] } },
    est_time: '1–2 weeks (part-time)',
    est_cost_range: '₹2,000 – ₹10,000 (agreement/stamp duty) + deposit',
    risk_level: 'high',
    linked_module: 'vault',
    source: 'Indian Tenancy & Income Tax HRA Reference (guidance only)',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p2_company_housing_allotment',
    phase: 2,
    title: 'Confirm company housing allotment, inventory list, and perquisite tax impact',
    why: 'Company-provided accommodation simplifies house hunting but has specific rules around utility bills, furniture handover, and rent-free accommodation perquisite valuation.',
    how_steps: [
      'Obtain written quarters allotment letter with exact move-in date and key handover contact.',
      'Inspect provided furniture/appliances and sign joint inventory sheet.',
      'Clarify perquisite tax treatment with payroll/CA (not legal/tax advice).',
    ],
    docs_needed: ['Allotment letter (Vault)', 'Signed inventory checklist (Vault)'],
    mistakes: [
      'Not noting pre-existing defects on the handover inventory sheet.',
    ],
    skip_consequence: 'Unexpected move-in delays or surprise perquisite tax deduction in salary.',
    ask_hr_script:
      'Hi [HR/Admin Name], could you confirm my company-housing allotment address, key collection contact, utility billing responsibility, and expected monthly perquisite valuation?',
    official_link: null,
    link_verified: false,
    owner_default: 'hr',
    due_anchor: 'move_in_date',
    due_offset_days: -14,
    depends_on_keys: ['p0_policy_offer_clarification'],
    applies_if: { destination_mode: 'company_housing' },
    est_time: '1 hour',
    est_cost_range: '₹0',
    risk_level: 'medium',
    linked_module: 'vault',
    source: 'Indian Corporate Accommodation Handover Checklist',
    version: 1,
    last_verified: '2026-03-01',
  },

  // =========================================================================
  // PHASE 3: Money and legal (F&F, PF, tax, insurance) (4 templates)
  // =========================================================================
  {
    key: 'p3_epf_uan_exit_and_transfer',
    phase: 3,
    title: 'Verify EPF Date of Exit and initiate online UAN PF transfer (Form 13)',
    why: 'Transferring EPF (instead of withdrawing) preserves tax-free compounding and continuous 5-year service history across employers or Indian legal entities.',
    how_steps: [
      'Confirm KYC (Aadhaar, PAN, Bank) is verified on EPFO Member e-Sewa portal (store UAN last 4 digits only here).',
      'Ensure outgoing employer marks Date of Exit (DOE) after last PF contribution settles.',
      'Submit online One Member – One EPF Account transfer claim (Form 13) to the new PF member ID.',
      'Verify EPS (pension) service transfer status if applicable.',
    ],
    docs_needed: ['EPFO Passbook snapshot (Vault)', 'UAN reference (last 4 digits only)'],
    mistakes: [
      'Withdrawing PF before 5 years of continuous service, triggering TDS and taxability.',
      'Leaving old PF account un-transferred, risking dormant/mismatch issues later.',
    ],
    skip_consequence: 'Fragmented retirement corpus, missed EPS service credit, or painful manual joint-declaration corrections later.',
    ask_hr_script:
      'Hi [Payroll/HR Team], please confirm when my EPF Date of Exit will be updated on the EPFO portal and whether my PF is managed via EPFO or an Exempted Trust.',
    official_link: 'https://unifiedportal-mem.epfindia.gov.in/memberinterface/',
    link_verified: true,
    owner_default: 'me',
    due_anchor: 'joining_date',
    due_offset_days: 30,
    depends_on_keys: ['p1_collect_relieving_and_experience_letters'],
    applies_if: { any: [{ employer_change: true }, { legal_entity_change: true }] },
    est_time: '45 min',
    est_cost_range: '₹0',
    risk_level: 'high',
    linked_module: 'investments',
    source: 'EPFO Unified Member Portal Guidelines (guidance only)',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p3_fnf_settlement_and_form12b_tax',
    phase: 3,
    title: 'Reconcile F&F settlement sheet, Form 16, and submit Form 12B to new payroll',
    why: 'When switching employers mid-financial year (Apr–Mar), submitting Form 12B prevents double basic-exemption claims and surprise Advance Tax / Section 234B/C interest.',
    how_steps: [
      'Check F&F statement line-by-line: salary days, leave encashment, bonus, gratuity (if >=5 yrs), reimbursements, and TDS deducted.',
      'Download YTD income & TDS summary and submit Form 12B to the new employer payroll.',
      'Check AIS / Form 26AS after quarter-end to confirm TDS credit.',
    ],
    docs_needed: ['F&F settlement statement (Vault)', 'Previous employer YTD tax sheet / Form 16 (Tax & TDS module)'],
    mistakes: [
      'Not declaring previous employer income to the new payroll, causing a large self-assessment tax bill + interest in July.',
    ],
    skip_consequence: 'Shortfall in TDS resulting in heavy year-end tax liability and interest under Sections 234B/234C.',
    ask_hr_script:
      'Hi [Payroll Team], please share my detailed F&F computation sheet and final YTD taxable income/TDS statement so I can submit Form 12B to my new payroll accurately.',
    official_link: 'https://www.incometax.gov.in/',
    link_verified: true,
    owner_default: 'me',
    due_anchor: 'relieving_date',
    due_offset_days: 45,
    depends_on_keys: ['p1_collect_relieving_and_experience_letters'],
    applies_if: { any: [{ employer_change: true }, { legal_entity_change: true }] },
    est_time: '1.5 hours',
    est_cost_range: '₹0',
    risk_level: 'high',
    linked_module: 'tax-tds',
    source: 'Income Tax India Portal Reference (guidance only, not tax advice)',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p3_health_insurance_continuity_gap_check',
    phase: 3,
    title: 'Verify personal & family health insurance continuity during employer gap',
    why: 'Corporate group health cover ends on your Last Working Day; even a 7-day gap between jobs leaves the entire family exposed to hospitalisation bills.',
    how_steps: [
      'Check whether you have an independent retail health policy covering all family members (Insurance module).',
      'Confirm exact end date of outgoing corporate GMC cover and start date of incoming corporate cover.',
      'If relying only on corporate cover, inquire about group-to-retail portability at least 45 days before LWD.',
    ],
    docs_needed: ['Personal health policy schedule (Insurance module / Vault)'],
    mistakes: [
      'Assuming corporate insurance continues during garden leave or gap weeks between jobs.',
    ],
    skip_consequence: 'Zero medical insurance coverage for you or dependents during transition weeks.',
    ask_hr_script:
      'Hi [HR Name], does my incoming group health insurance start from Day 1 of joining, and can my parents/spouse be enrolled immediately?',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'last_working_day',
    due_offset_days: -30,
    depends_on_keys: [],
    applies_if: {},
    est_time: '45 min',
    est_cost_range: '₹0 (review) or policy premium',
    risk_level: 'high',
    linked_module: 'insurance',
    source: 'IRDAI Health Portability & Personal Cover Checklist (guidance only)',
    version: 1,
    last_verified: '2026-03-01',
  },

  // =========================================================================
  // PHASE 4: Move logistics (3 templates)
  // =========================================================================
  {
    key: 'p4_packers_movers_quotes_and_survey',
    phase: 4,
    title: 'Get 3 IBA/GST-verified packers & movers quotes with written inventory',
    why: 'Unverified brokers frequently quote low and hold household goods hostage for double the price on delivery day.',
    how_steps: [
      'Conduct video or in-person pre-move survey with at least 3 reputable movers.',
      'Verify GSTIN, physical office, and whether employer reimbursement requires GST tax invoice + consignment note (LR).',
      'Get itemised quote covering packing, loading, transport, unloading, unpacking, and stairs/elevator fees.',
    ],
    docs_needed: ['Written quotes & GST invoice requirements (Vault)', 'Itemised household inventory (Assets & Items module)'],
    mistakes: [
      'Booking solely on the cheapest aggregator quote without verifying GST invoice format required by HR.',
      'Not clarifying floor/no-lift surcharges upfront.',
    ],
    skip_consequence: 'Damaged goods, ransom-style price hikes in transit, or rejected HR moving reimbursement.',
    ask_hr_script:
      'Hi [HR Name], do you have empanelled packers & movers, or do I need 3 competitive quotes plus a GST consignment note (LR) for reimbursement?',
    official_link: null,
    link_verified: false,
    owner_default: 'mover',
    due_anchor: 'move_out_date',
    due_offset_days: -21,
    depends_on_keys: ['p0_budget_envelope_and_buffer'],
    applies_if: { household_goods: { in: ['full', 'partial'] } },
    est_time: '3 hours',
    est_cost_range: '₹15,000 – ₹85,000 (distance & volume dependent)',
    risk_level: 'high',
    linked_module: 'assets-items',
    source: 'Indian Domestic Household Relocation Logistics Guide',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p4_transit_insurance_and_high_value_list',
    phase: 4,
    title: 'Arrange comprehensive transit insurance & keep valuables in personal luggage',
    why: 'Standard carrier liability is minimal; transit insurance requires a declared item-value sheet signed before loading.',
    how_steps: [
      'Prepare declared value list for electronics, appliances, and furniture with pre-packing photos.',
      'Confirm policy covers comprehensive transit (not only total loss/accident) and check deductible.',
      'Separate jewellery, cash, original documents, laptops, and hard drives — NEVER hand these to movers.',
    ],
    docs_needed: ['Transit insurance certificate (Vault)', 'Pre-packing photos of electronics/appliances'],
    mistakes: [
      'Handing original degree certificates, gold, or laptops to packers.',
      'Accepting a handwritten insurance receipt instead of a real insurer policy copy.',
    ],
    skip_consequence: 'Unrecoverable losses if goods are damaged by monsoon rain, mishandling, or transit accidents.',
    ask_hr_script:
      'Hi [HR Name], is transit insurance covered under the relocation reimbursement cap alongside packing charges?',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'move_out_date',
    due_offset_days: -7,
    depends_on_keys: ['p4_packers_movers_quotes_and_survey'],
    applies_if: { household_goods: { in: ['full', 'partial'] } },
    est_time: '1 hour',
    est_cost_range: '1.5% – 3% of declared goods value',
    risk_level: 'high',
    linked_module: 'insurance',
    source: 'Indian Domestic Transit Insurance Reference',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p4_vehicle_transport_and_rto_noc_prep',
    phase: 4,
    title: 'Plan car/two-wheeler transport and prepare Parivahan RTO NOC (if inter-state)',
    why: 'Inter-state vehicle moves lasting over 12 months typically require RTO re-registration and road-tax reconciliation; collecting NOC (Form 28) is easiest before leaving the origin state.',
    how_steps: [
      'Decide whether to drive, ship via dedicated car carrier, or use Indian Railways parcel (for 2-wheelers).',
      'Check pending traffic e-challans, active insurance, and PUC validity in Vehicles module.',
      'If moving inter-state permanently, review Form 28 NOC requirements on Parivahan portal (store RC last 4 digits only here).',
      'Record odometer reading, fuel level, and 360-degree photos before carrier pickup.',
    ],
    docs_needed: ['RC copy, Insurance, PUC (Vehicles module / Vault)', 'Hypothecation NOC from lender if under loan'],
    mistakes: [
      'Moving an active-loan vehicle inter-state without checking lender NOC rules.',
      'Shipping vehicle without clearing pending e-challans.',
    ],
    skip_consequence: 'Fines during destination traffic checks or difficult remote paperwork to obtain origin RTO NOC later.',
    ask_hr_script:
      'Hi [HR Name], does the relocation policy cover single-car or two-wheeler carrier transport charges?',
    official_link: 'https://parivahan.gov.in/',
    link_verified: true,
    owner_default: 'me',
    due_anchor: 'move_out_date',
    due_offset_days: -14,
    depends_on_keys: ['p0_budget_envelope_and_buffer'],
    applies_if: { owns_vehicle: true },
    est_time: '2 hours',
    est_cost_range: '₹6,000 – ₹25,000 (carrier) + RTO fees if re-registering',
    risk_level: 'medium',
    linked_module: 'vehicles',
    source: 'MoRTH Parivahan Sewa Reference (guidance only)',
    version: 1,
    last_verified: '2026-03-01',
  },

  // =========================================================================
  // PHASE 5: Travel and temporary stay (3 templates)
  // =========================================================================
  {
    key: 'p5_book_travel_and_keep_gst_boarding_passes',
    phase: 5,
    title: 'Book flights/trains and retain tax invoices + boarding passes for claims',
    why: 'Employers reimbursing travel almost always require original GST flight/train invoices AND boarding passes.',
    how_steps: [
      'Book flexible/reschedulable tickets in case mover pickup slips by a day.',
      'Add company GSTIN on flight booking ONLY if your HR policy explicitly instructs it.',
      'Save PNR, tickets, and boarding passes in Travel module / Vault.',
    ],
    docs_needed: ['Flight/train e-tickets & boarding passes (Travel module / Vault)'],
    mistakes: [
      'Discarding paper/digital boarding passes before submitting HR travel claim.',
    ],
    skip_consequence: 'Rejected travel reimbursement claim or expensive last-minute fare surge.',
    ask_hr_script:
      'Hi [HR Name], should I book relocation travel through the corporate travel desk or book directly and submit invoices + boarding passes?',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'move_out_date',
    due_offset_days: -14,
    depends_on_keys: ['p0_budget_envelope_and_buffer'],
    applies_if: {},
    est_time: '45 min',
    est_cost_range: '₹4,000 – ₹25,000 per person',
    risk_level: 'medium',
    linked_module: 'travel',
    source: 'Indian Corporate Travel Reimbursement Reference',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p5_book_temporary_stay',
    phase: 5,
    title: 'Book temporary stay (hotel / serviced apartment) for initial landing',
    why: 'Having 7–15 days of calm temporary accommodation lets you inspect destination homes in person instead of signing a bad lease remotely.',
    how_steps: [
      'Confirm employer-paid guest house / hotel night allowance (commonly 7–15 nights).',
      'Pick accommodation near your office or target residential neighbourhoods.',
      'Keep itemised hotel GST folio separating room tariff from personal extras.',
    ],
    docs_needed: ['Hotel booking confirmation & GST folio (Travel module / Vault)'],
    mistakes: [
      'Mixing laundry/minibar/alcohol onto a single room folio that HR rejects.',
    ],
    skip_consequence: 'Rushing into a poor-quality long-term rental under pressure.',
    ask_hr_script:
      'Hi [HR Name], how many nights of initial hotel/guest-house stay are covered, and is there a per-night tariff cap or preferred partner list?',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'move_in_date',
    due_offset_days: -10,
    depends_on_keys: [],
    applies_if: { destination_mode: { in: ['temporary_first', 'rent'] } },
    est_time: '1 hour',
    est_cost_range: '₹15,000 – ₹60,000 (7–14 nights)',
    risk_level: 'medium',
    linked_module: 'travel',
    source: 'Indian Corporate Temporary Stay Policy Checklist',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p5_pet_travel_clearance',
    phase: 5,
    title: 'Arrange pet vaccination certificate, airline/rail crate, and vet fit-to-fly',
    why: 'Indian airlines and Indian Railways AC First Class coupe bookings require recent rabies vaccination records and a vet health certificate within 48–72 hours of travel.',
    how_steps: [
      'Verify up-to-date anti-rabies and core vaccination booklet.',
      'Book pet-friendly carrier/cab or Indian Railways First AC coupe request well in advance.',
      'Obtain vet fit-to-travel certificate 48 hours before departure.',
    ],
    docs_needed: ['Pet vaccination booklet & vet certificate (Vault)'],
    mistakes: [
      'Showing up at airport/station without IATA crate or advance pet booking approval.',
    ],
    skip_consequence: 'Denied boarding for your pet on departure day.',
    ask_hr_script: 'Not HR-owned — confirm pet rules directly with carrier and destination society.',
    official_link: null,
    link_verified: false,
    owner_default: 'family',
    due_anchor: 'move_out_date',
    due_offset_days: -10,
    depends_on_keys: [],
    applies_if: { has_pets: true },
    est_time: '2 hours',
    est_cost_range: '₹3,000 – ₹18,000',
    risk_level: 'high',
    linked_module: 'travel',
    source: 'Indian Domestic Pet Travel Preparation Checklist',
    version: 1,
    last_verified: '2026-03-01',
  },

  // =========================================================================
  // PHASE 6: Arrival and setup (3 templates)
  // =========================================================================
  {
    key: 'p6_society_onboarding_and_utilities',
    phase: 6,
    title: 'Complete society move-in, tenant verification, broadband, gas, and water setup',
    why: 'Broadband, LPG/PNG gas, and water purifier installation can take 3–7 days; scheduling them right at move-in avoids losing workdays.',
    how_steps: [
      'Submit rent agreement & ID copies to society office / MyGate / NoBrokerHood and pay move-in fee if applicable.',
      'Order fiber broadband installation and verify mobile signal strength inside the home.',
      'Transfer LPG connection (e-SV / TV voucher) or activate piped gas (PNG) and water purifier service.',
      'Inspect delivered mover cartons against LR list BEFORE signing final clean delivery receipt.',
    ],
    docs_needed: ['Rent agreement (Vault)', 'Society gate pass & LPG transfer voucher'],
    mistakes: [
      'Signing mover delivery slip "received in good condition" before inspecting TVs, fridge, and fragile boxes.',
    ],
    skip_consequence: 'No home internet during first workweek and forfeited transit insurance claims for damaged items.',
    ask_hr_script: 'Not HR-owned — coordinate directly with landlord, society office, and utility providers.',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'move_in_date',
    due_offset_days: 2,
    depends_on_keys: ['p2_destination_house_hunt_and_agreement'],
    applies_if: {},
    est_time: '4 hours',
    est_cost_range: '₹2,500 – ₹10,000 (setup deposits & fees)',
    risk_level: 'high',
    linked_module: 'bills',
    source: 'Indian Home Setup & Utility Activation Checklist',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p6_school_admission_and_tc_submission',
    phase: 6,
    title: 'Submit Transfer Certificate (TC) and finalize destination school admission',
    why: 'Schools require original TC, birth certificate, and previous marksheets within a tight window after provisional admission.',
    how_steps: [
      'Submit original TC, previous report cards, and local address proof to the new school.',
      'Arrange school bus/van transport route and uniforms/books.',
    ],
    docs_needed: ['Original Transfer Certificate (Vault copy)', 'Birth certificate & immunization record (Vault)'],
    mistakes: [
      'Packing original TC inside mover cartons instead of hand-carry folder.',
    ],
    skip_consequence: 'Delayed school start or forfeited admission seat.',
    ask_hr_script: 'Hi [HR Name], do you provide an employment confirmation letter for local school admission?',
    official_link: null,
    link_verified: false,
    owner_default: 'family',
    due_anchor: 'move_in_date',
    due_offset_days: 7,
    depends_on_keys: ['p0_household_school_elder_alignment'],
    applies_if: { has_children_school: true },
    est_time: '3 hours',
    est_cost_range: 'School admission & transport fees (varies)',
    risk_level: 'high',
    linked_module: 'vault',
    source: 'Indian School Transfer Documentation Reference',
    version: 1,
    last_verified: '2026-03-01',
  },

  // =========================================================================
  // PHASE 7: Joining and access (2 templates)
  // =========================================================================
  {
    key: 'p7_day1_onboarding_and_payroll_declarations',
    phase: 7,
    title: 'Complete Day-1 onboarding, payroll bank setup, and tax regime/HRA declaration',
    why: 'Choosing Old vs New tax regime early and entering accurate bank/UAN details ensures your first salary runs cleanly with zero payroll errors.',
    how_steps: [
      'Verify bank account (store last 4 digits only here), PAN, UAN, and new residential address in HRIS.',
      'Submit tax regime choice + Form 12B (if mid-year switch) + HRA declaration (if Old Regime).',
      'Enroll dependents in corporate health insurance within the mandatory onboarding window (typically 15–30 days).',
    ],
    docs_needed: ['Relieving letter, Form 12B, Rent agreement (Vault)', 'Dependent details'],
    mistakes: [
      'Missing the 15–30 day dependent enrolment window for corporate health insurance.',
      'Forgetting to declare previous-employer salary in Form 12B.',
    ],
    skip_consequence: 'Delayed first salary, missed family health enrolment until next renewal year, or wrong TDS.',
    ask_hr_script:
      'Hi [HR/Payroll Team], please confirm the exact cut-off date for payroll onboarding, Form 12B submission, and corporate health insurance dependent enrolment.',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'joining_date',
    due_offset_days: 3,
    depends_on_keys: ['p1_collect_relieving_and_experience_letters'],
    applies_if: {},
    est_time: '2 hours',
    est_cost_range: '₹0',
    risk_level: 'high',
    linked_module: 'income-payslips',
    source: 'Indian Corporate Onboarding & Payroll Checklist',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p7_submit_relocation_reimbursement_claims',
    phase: 7,
    title: 'Compile GST bills & boarding passes and submit relocation reimbursement claim',
    why: 'Most Indian corporate relocation policies strictly forfeit reimbursement claims filed beyond 30–60 days of joining.',
    how_steps: [
      'Match every bill in your Relocation Costs tracker with its receipt link in Vault.',
      'Attach GST packer invoice + LR copy, flight/train invoices + boarding passes, and hotel GST folio.',
      'Submit claim well ahead of claim deadline and track approval & payout date here.',
    ],
    docs_needed: ['Packer GST invoice + LR (Vault)', 'Boarding passes & hotel folio (Vault)'],
    mistakes: [
      'Submitting proforma quotes instead of final tax invoices with GSTIN.',
      'Waiting until the final week and discovering a missing LR copy.',
    ],
    skip_consequence: 'Permanent forfeiture of employer relocation reimbursement.',
    ask_hr_script:
      'Hi [HR/Finance Team], I have compiled my relocation bills (movers, travel, temporary stay). Could you verify the claim portal category and final submission deadline?',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'joining_date',
    due_offset_days: 15,
    depends_on_keys: ['p7_day1_onboarding_and_payroll_declarations'],
    applies_if: { company_relocation_policy: { in: ['lump_sum', 'actuals'] } },
    est_time: '1.5 hours',
    est_cost_range: '₹0 (recovery)',
    risk_level: 'high',
    linked_module: 'vault',
    source: 'Indian Corporate Expense Claim Compliance Checklist',
    version: 1,
    last_verified: '2026-03-01',
  },

  // =========================================================================
  // PHASE 8: Settle in (30, 60, 90 days) (3 templates)
  // =========================================================================
  {
    key: 'p8_30d_aadhaar_bank_kyc_address_update',
    phase: 8,
    title: '30-Day: Update address on Aadhaar (UIDAI), banks, credit cards, and insurers',
    why: 'Updating Aadhaar first with your registered rent agreement or utility bill unlocks smooth digital KYC updates across banks, mutual funds (KRA), and insurers.',
    how_steps: [
      'Submit online address update on myAadhaar using registered rent agreement or utility bill (store Aadhaar last 4 digits only here).',
      'Once updated, refresh communication address on primary bank accounts, credit cards, demat/MF KYC, and insurance policies.',
    ],
    docs_needed: ['Registered rent agreement or recent utility bill (Vault)'],
    mistakes: [
      'Leaving debit/credit card replacement delivery going to your old city address.',
    ],
    skip_consequence: 'Lost replacement cards/cheque books and KYC friction during claims or renewals.',
    ask_hr_script: 'Not HR-owned — use myAadhaar portal and bank/insurer apps.',
    official_link: 'https://myaadhaar.uidai.gov.in/',
    link_verified: true,
    owner_default: 'me',
    due_anchor: 'move_in_date',
    due_offset_days: 30,
    depends_on_keys: ['p6_society_onboarding_and_utilities'],
    applies_if: {},
    est_time: '1.5 hours',
    est_cost_range: '₹50 (UIDAI online fee)',
    risk_level: 'medium',
    linked_module: 'vault',
    source: 'UIDAI myAadhaar Address Update Reference (guidance only)',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p8_60d_old_deposit_and_fnf_closure_audit',
    phase: 8,
    title: '60-Day: Verify old security deposit refund, F&F payout, and relocation claim credit',
    why: 'Two months post-move is the critical checkpoint to close every lingering receivable before paper trails go cold.',
    how_steps: [
      'Confirm full agreed security deposit credit from old landlord.',
      'Verify F&F payout, EPF transfer status (Form 13 settled), and relocation reimbursement credit in bank statement.',
      'Reconcile actual vs budgeted relocation costs and archive closed receipts.',
    ],
    docs_needed: ['Bank credit statements & F&F/EPF passbook (Vault / Net Worth)'],
    mistakes: [
      'Forgetting to follow up on a stalled EPF Form 13 claim until years later.',
    ],
    skip_consequence: 'Unrecovered deposits or uncredited reimbursements quietly forgotten.',
    ask_hr_script:
      'Hi [Payroll Team], it has been 60 days since my move—could you share a status update on any pending F&F / relocation reimbursement credit?',
    official_link: null,
    link_verified: false,
    owner_default: 'me',
    due_anchor: 'move_in_date',
    due_offset_days: 60,
    depends_on_keys: ['p3_epf_uan_exit_and_transfer'],
    applies_if: {},
    est_time: '1 hour',
    est_cost_range: '₹0',
    risk_level: 'medium',
    linked_module: 'net-worth',
    source: 'Personal-Record 60-Day Post-Relocation Audit',
    version: 1,
    last_verified: '2026-03-01',
  },
  {
    key: 'p8_90d_rto_voter_and_long_term_settle_review',
    phase: 8,
    title: '90-Day: Review vehicle RTO re-registration timeline, voter ID, and local routine',
    why: 'By 90 days you know whether the move is long-term — the right moment to plan inter-state RTO re-registration (within statutory 12-month window) and close out your relocation plan.',
    how_steps: [
      'If vehicle moved inter-state, check RTO re-registration & road-tax timeline on Parivahan (and origin state tax refund eligibility).',
      'Update Voter ID constituency online via ECI portal if settling long-term.',
      'Review final cost vs budget summary and mark the relocation plan Done once open items close.',
    ],
    docs_needed: ['Vehicle NOC / insurance (Vehicles module)', 'Updated address proof (Vault)'],
    mistakes: [
      'Letting the statutory 12-month inter-state vehicle window lapse without checking destination state RTO rules.',
    ],
    skip_consequence: 'Traffic penalties for un-registered out-of-state vehicles or missed local voter registration.',
    ask_hr_script: 'Not HR-owned — verify destination state RTO requirements on Parivahan.',
    official_link: 'https://voters.eci.gov.in/',
    link_verified: true,
    owner_default: 'me',
    due_anchor: 'move_in_date',
    due_offset_days: 90,
    depends_on_keys: ['p8_30d_aadhaar_bank_kyc_address_update'],
    applies_if: {},
    est_time: '1 hour',
    est_cost_range: 'State RTO road tax (if re-registering vehicle)',
    risk_level: 'low',
    linked_module: 'vehicles',
    source: 'MoRTH Parivahan & Election Commission of India Reference (guidance only)',
    version: 1,
    last_verified: '2026-03-01',
  },
];
