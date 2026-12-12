import type { ExitSettlementReferenceData } from '../../../lib/admin-types';
import type {
  BuyoutOption,
  ClockAStartMode,
  EarlyReleaseStatus,
  EscalationDraft,
  ExitTaxDocumentItem,
  FnfComponentType,
  FnfDirection,
  FnfStatus,
  Form12bSummaryState,
  HandoverCategory,
  HandoverStatus,
  InsuranceBenefitsState,
  PfUanChecklistState,
  ReconciliationSummary,
  TwoClocksResult,
} from '../../../lib/relocation-exit-engine';

export interface ExitPlanDto {
  id: string | null;
  plan_id: string;
  resignation_letter_date: string | null;
  notice_period_days: number;
  computed_last_working_day: string | null;
  buyout_option: BuyoutOption;
  buyout_cost: number;
  last_working_day: string | null;
  leave_balance_days: number;
  early_release_status: EarlyReleaseStatus;
  relieving_date: string | null;
  company_fnf_policy_days: number;
  clock_a_start_mode: ClockAStartMode;
  clock_a_custom_start: string | null;
  gratuity_payable_date: string | null;
  legal_entity_checklist: Record<string, boolean>;
  offboarding_hygiene: Record<string, boolean>;
  calculator_inputs: Record<string, unknown>;
  tax_documents: ExitTaxDocumentItem[];
  form12b_summary: Form12bSummaryState;
  pf_uan_checklist: PfUanChecklistState;
  insurance_benefits: InsuranceBenefitsState;
  notes: string;
  updated_at: string | null;
}

export interface HandoverItemDto {
  id: string;
  plan_id: string;
  category: HandoverCategory;
  title: string;
  receiver_name: string;
  status: HandoverStatus;
  due_date: string | null;
  evidence_ref: string;
  linked_module: 'work-journal' | 'knowledge-base' | 'operations' | 'vault' | null;
  linked_record_ref: string;
  notes: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface FnfItemDto {
  id: string;
  plan_id: string;
  component_type: FnfComponentType;
  label: string;
  direction: FnfDirection;
  expected_amount: number;
  statement_amount: number | null;
  actual_amount: number;
  calc_source: 'calculated' | 'manual';
  received_date: string | null;
  status: FnfStatus;
  evidence_attachment_id: string;
  discrepancy_flag: boolean;
  notes: string;
}

export interface ExitBundleResponse {
  ok: boolean;
  exitPlan: ExitPlanDto;
  handoverItems: HandoverItemDto[];
  fnfItems: FnfItemDto[];
  clocks: TwoClocksResult;
  reconciliation: ReconciliationSummary;
  escalationDrafts: EscalationDraft[];
  referenceData: ExitSettlementReferenceData;
  legalEntityChange: boolean;
}

export const HANDOVER_CATEGORY_LABELS: Record<HandoverCategory, string> = {
  responsibility: 'Responsibility',
  project: 'Project',
  shared_account: 'Shared Account',
  credential: 'Credential / Secret',
  asset: 'Company Asset',
};

export const HANDOVER_STATUS_LABELS: Record<HandoverStatus, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  handed_over: 'Handed Over',
  verified: 'Verified',
};

export const FNF_STATUS_LABELS: Record<FnfStatus, string> = {
  expected: 'Expected',
  statement_received: 'Statement Received',
  received: 'Received',
  disputed: 'Disputed',
  waived: 'Waived',
};

export const LINKED_MODULE_ROUTES: Record<string, { label: string; href: string }> = {
  'work-journal': {
    label: 'Work Journal',
    href: '/professional/productivity-knowledge/work-journal',
  },
  'knowledge-base': {
    label: 'Knowledge Base',
    href: '/professional/productivity-knowledge/knowledge-base',
  },
  operations: {
    label: 'Operations Runbooks',
    href: '/professional/cloud-platform/operations',
  },
  vault: {
    label: 'Encrypted Vault',
    href: '/personal/vault',
  },
};
