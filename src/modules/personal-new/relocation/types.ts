import type {
  AnchorDateKey,
  PhaseReadinessScore,
  RelocationClaimStatus,
  RelocationEvidenceLink,
  RelocationPlanStatus,
  RelocationRiskLevel,
  RelocationScenario,
  RelocationTaskOwner,
  RelocationTaskStatus,
  RelocationTemplateRecord,
  RelocationWhoPays,
} from '../../../lib/relocation-engine';
import type { ReferenceAuditSummary } from '../../../lib/relocation-reference-data';

export interface RelocationPlanDto {
  id: string;
  title: string;
  status: RelocationPlanStatus;
  origin_city: string;
  origin_state: string;
  dest_city: string;
  dest_state: string;
  scenario: RelocationScenario;
  decision_on: string | null;
  notice_given_on: string | null;
  last_working_day: string | null;
  relieving_date: string | null;
  move_out_date: string | null;
  move_in_date: string | null;
  joining_date: string | null;
  budget_total: number;
  contingency_pct?: number;
  automation_toggles?: Record<string, boolean>;
  notes: string;
  created_at?: string;
  updated_at?: string;
}

export interface LinkableRecordOption {
  id: string;
  label: string;
  sub?: string;
}

export type LinkableRecordsMap = Record<string, LinkableRecordOption[]>;

export interface RelocationTaskDto {
  id: string;
  plan_id: string;
  template_key: string | null;
  phase: number;
  sort_order: number;
  title: string;
  why: string;
  how_steps: string[];
  docs_needed: string[];
  mistakes: string[];
  skip_consequence: string;
  ask_hr_script: string;
  official_link: string | null;
  link_verified: boolean;
  est_time: string;
  est_cost_range: string;
  risk_level: RelocationRiskLevel;
  linked_module: string | null;
  source: string;
  template_version: number;
  last_verified: string | null;
  due_anchor: AnchorDateKey | null;
  due_offset_days: number;
  owner: RelocationTaskOwner;
  due_date: string | null;
  status: RelocationTaskStatus;
  blocked_reason: string;
  override_reason: string;
  depends_on: string[];
  est_cost: number;
  actual_cost: number;
  evidence_links: RelocationEvidenceLink[];
  notes: string;
  completed_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface RelocationCostDto {
  id: string;
  plan_id: string;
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
  receipt_ref: string;
  notes: string;
}

export interface RelocationCostSummaryDto {
  budgetTotal: number;
  totalEstimate: number;
  totalActual: number;
  selfActual: number;
  employerActual: number;
  reimbursablePending: number;
  reimbursedTotal: number;
}

export interface RelocationBundleResponse {
  ok: boolean;
  plans: RelocationPlanDto[];
  activePlan: RelocationPlanDto | null;
  tasks: RelocationTaskDto[];
  costs: RelocationCostDto[];
  templates: RelocationTemplateRecord[];
  readiness: PhaseReadinessScore[];
  referenceAudit?: ReferenceAuditSummary;
  costSummary: RelocationCostSummaryDto;
}

export const OWNER_LABELS: Record<RelocationTaskOwner, string> = {
  me: 'Me',
  family: 'Family',
  hr: 'HR',
  landlord: 'Landlord',
  mover: 'Mover',
  other: 'Other',
};

export const STATUS_LABELS: Record<RelocationTaskStatus, string> = {
  todo: 'To Do',
  doing: 'In Progress',
  blocked: 'Blocked',
  done: 'Done',
  skipped: 'Skipped',
};

export const CLAIM_STATUS_LABELS: Record<RelocationClaimStatus, string> = {
  not_applicable: 'Not Applicable',
  draft: 'Draft',
  submitted: 'Submitted',
  approved: 'Approved',
  reimbursed: 'Reimbursed',
  rejected: 'Rejected',
};

export const COST_CATEGORIES = [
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

export function statusTextClass(status: RelocationTaskStatus): string {
  switch (status) {
    case 'done':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'doing':
      return 'text-blue-700 dark:text-blue-400';
    case 'blocked':
      return 'text-red-700 dark:text-red-400';
    case 'skipped':
      return 'text-muted-foreground line-through';
    default:
      return 'text-foreground';
  }
}

export function riskDotClass(risk: RelocationRiskLevel): string {
  switch (risk) {
    case 'high':
      return 'bg-red-500';
    case 'medium':
      return 'bg-amber-500';
    default:
      return 'bg-emerald-500';
  }
}
