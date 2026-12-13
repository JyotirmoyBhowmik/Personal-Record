import type { StateLocalRuleEntry } from '../../../lib/admin-types';
import type {
  AccessRequestCategory,
  AccessRequestStatus,
  AccessSlaEvaluation,
  BeforeJoiningDocs,
  BgvTracker,
  DayOneWeekOnePlan,
  ItPrivilegedAccessPlan,
  Plan306090,
} from '../../../lib/relocation-joining-engine';
import type {
  AutoKycTaskPreview,
  HomeNetworkPlan,
  KycCategory,
  KycStatus,
  LocalLifePlan,
  UtilitiesServicesPlan,
} from '../../../lib/relocation-settle-in-engine';

export interface KycEntryDto {
  id: string;
  plan_id: string;
  entity_key: string;
  entity_name: string;
  category: KycCategory;
  how_to_update: string;
  proof_needed: string;
  expected_time: string;
  status: KycStatus;
  due_date: string | null;
  linked_module: string | null;
  linked_record_id: string;
  reference_last4: string;
  updated_on: string | null;
  sort_order: number;
  notes: string;
}

export interface SettleInBundleResponse {
  ok: boolean;
  plan: {
    id: string;
    title: string;
    origin_city: string;
    origin_state: string;
    dest_city: string;
    dest_state: string;
    move_in_date: string | null;
    joining_date: string | null;
  };
  settleInPlan: {
    id: string;
    plan_id: string;
    utilities_services: UtilitiesServicesPlan;
    home_network_plan: HomeNetworkPlan;
    local_life: LocalLifePlan;
    notes: string;
    updated_at: string;
  };
  kycEntries: KycEntryDto[];
  autoTaskPreviews: AutoKycTaskPreview[];
  stateLocalRule: StateLocalRuleEntry;
  linkedData: {
    assetDevices: Array<{
      id: string;
      name: string;
      category: string;
      lan_ip: string | null;
      vlan: string | null;
      firmware: string | null;
      current_location: string | null;
    }>;
    ipamSites: Array<{ id: string; name: string; code: string; location: string | null }>;
    ipamSubnets: Array<{ id: string; subnet_name: string; cidr_block: string; gateway_ip: string | null }>;
    learnDecks: Array<{ id: string; title: string; language_code: string | null; card_count: number }>;
    healthDoctors: Array<{
      id: string;
      doctor_name: string;
      specialty: string;
      clinic_or_hospital: string | null;
      phone: string | null;
    }>;
  };
}

export interface AccessRequestDto {
  id: string;
  plan_id: string;
  system_name: string;
  category: AccessRequestCategory;
  ticket_id: string;
  requested_on: string;
  approver: string;
  status: AccessRequestStatus;
  sla_days: number;
  sla_due_date: string;
  escalated_on: string | null;
  escalation_notes: string;
  privileged: boolean;
  notes: string;
  sla: AccessSlaEvaluation;
}

export interface JoiningBundleResponse {
  ok: boolean;
  plan: {
    id: string;
    title: string;
    origin_city: string;
    dest_city: string;
    dest_state: string;
    joining_date: string | null;
  };
  joiningPlan: {
    id: string;
    plan_id: string;
    before_joining_docs: BeforeJoiningDocs;
    bgv_tracker: BgvTracker;
    day_one_week_one: DayOneWeekOnePlan;
    insurance_enrolment_deadline: string | null;
    it_role_mode: boolean;
    it_privileged_access: ItPrivilegedAccessPlan;
    plan_30_60_90: Plan306090;
    notes: string;
    updated_at: string;
  };
  accessRequests: AccessRequestDto[];
  accessSummary: {
    total: number;
    provisioned: number;
    overdueCount: number;
    needsEscalationCount: number;
  };
  linkedSummary: {
    runbooksCount: number;
    changesCount: number;
    kbArticlesCount: number;
    recentJournalEntries: Array<{ id: string; title: string; entry_date: string }>;
  };
}

export const MODULE_CANONICAL_HREF: Readonly<Record<string, string>> = {
  vault: '/personal/vault-health/vault',
  health: '/personal/vault-health/health',
  bills: '/personal/money/bills',
  insurance: '/personal/money/insurance',
  investments: '/personal/money/investments',
  'card-optimizer': '/personal/money/card-optimizer',
  'income-payslips': '/personal/money/income-payslips',
  'net-worth': '/personal/money/net-worth',
  'tax-tds': '/personal/money/tax-tds',
  vehicles: '/personal/home-things/vehicles',
  'assets-items': '/personal/home-things/assets-items',
  kitchen: '/personal/kitchen-food/kitchen',
  learn: '/personal/plan-learn/learn',
  'people-occasions': '/personal/plan-learn/people-occasions',
  relocation: '/personal/life-events/relocation',
  'ipam-vlan': '/professional/network-security/ipam-vlan',
  operations: '/professional/cloud-platform/operations',
  'knowledge-base': '/professional/productivity-knowledge/knowledge-base',
  'work-journal': '/professional/productivity-knowledge/work-journal',
};
