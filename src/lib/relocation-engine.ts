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
 *  - Phase readiness & confidence meter scoring with transparent explanation
 *  - Data minimisation helpers (last-4-digit ID enforcement)
 *  - 156 versioned reference templates spanning all 9 phases (0..8)
 */
import { FULL_RELOCATION_TEMPLATE_LIBRARY } from './relocation-templates-library';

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
  | Array<string | number | boolean>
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
 *  - array shorthand: `{ household_goods: ['full', 'partial'] }`
 *  - `{ in: [...] }`, `{ not: value }`, `{ gte: n }`, `{ lte: n }`
 *  - composite `{ all: [...] }` and `{ any: [...] }`
 */
function matchesSinglePredicate(
  scenario: RelocationScenario,
  key: string,
  expected: AppliesIfConditionValue,
): boolean {
  const actual = (scenario as unknown as Record<string, unknown>)[key];
  if (Array.isArray(expected)) {
    return expected.includes(actual as string | number | boolean);
  }
  if (expected !== null && typeof expected === 'object') {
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
  confidenceLevel: 'high' | 'medium' | 'needs_attention';
  confidenceLabel: string;
  explanation: string;
}

/**
 * Computes readiness & confidence meter per phase with an explicit, human-readable explanation of what counts.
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
    let confidenceLevel: 'high' | 'medium' | 'needs_attention' = 'medium';
    let confidenceLabel = 'On track';
    if (overdueHighRisk > 0 || blocked > 0) {
      confidenceLevel = 'needs_attention';
      confidenceLabel =
        overdueHighRisk > 0
          ? `${overdueHighRisk} high-risk overdue`
          : `${blocked} blocked`;
    } else if (scorePct >= 80 || total === 0) {
      confidenceLevel = 'high';
      confidenceLabel = scorePct === 100 ? 'Ready' : 'High confidence';
    } else if (scorePct >= 40 || doing > 0) {
      confidenceLevel = 'medium';
      confidenceLabel = 'In progress';
    } else {
      confidenceLevel = 'medium';
      confidenceLabel = 'Not started yet';
    }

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
      confidenceLevel,
      confidenceLabel,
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
 * Canonical 156-task reference template library spanning all 9 phases (0..8) for India relocations.
 * Every rule/limit carries explicit `source`, `version`, and `last_verified` metadata.
 * Official links are ONLY flagged `link_verified: true` for verified Indian government/regulator domains.
 */
export const RELOCATION_SEED_TEMPLATES: readonly RelocationTemplateRecord[] =
  FULL_RELOCATION_TEMPLATE_LIBRARY;
