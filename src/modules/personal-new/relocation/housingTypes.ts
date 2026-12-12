import type { StateStampDutyEntry } from '../../../lib/admin-types';
import type {
  AgreementMoveInState,
  BudgetConfig,
  DecisionAidState,
  DecisionAidSummary,
  DepositSummary,
  FurnishingType,
  HousingBudgetMeterResult,
  HousingPipelineStage,
  ListingScores,
  ListingSource,
  NoticeDueSummary,
  OldHomeExitState,
  ScamSafetyState,
  SearchWeights,
  VisitChecklistState,
} from '../../../lib/relocation-housing-engine';

export interface HousingListingDto {
  id: string;
  plan_id: string;
  stage: HousingPipelineStage;
  title: string;
  source: ListingSource;
  rent: number;
  deposit_months: number;
  maintenance: number;
  brokerage: number;
  locality: string;
  size_type: string;
  floor: string;
  furnishing: FurnishingType;
  parking: string;
  pet_policy: string;
  tenant_restrictions: string;
  commute_minutes: number;
  commute_mode: string;
  safety_notes: string;
  water_power_backup: string;
  internet_providers: string;
  nearby_essentials: string;
  society_rules: string;
  available_from: string | null;
  contact_vault_id: string | null;
  contact_name: string;
  photos: Array<{ id?: string; label?: string; vaultRef?: string }>;
  scores: ListingScores;
  weightedScore: number;
  scoreBreakdown: Array<{
    criterion: keyof SearchWeights;
    rating: number;
    weight: number;
    contribution: number;
  }>;
  budgetMeter: HousingBudgetMeterResult;
  visit_scheduled_at: string | null;
  visit_calendar_event_id: string | null;
  visit_checklist: VisitChecklistState;
  notes: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface HousingVaultContactOption {
  id: string;
  name: string;
  relationship: string;
  displayStub: string;
  emergency: boolean;
}

export interface HousingRolePayContext {
  hasRolePayData: boolean;
  fy: string;
  monthlyInHandNewInr: number;
  monthlyHraExemptionNewInr: number;
  monthlyHraTaxSavingInr: number;
  recommendedRegime: 'new' | 'old';
  hraCityBucket: 'metro_50' | 'non_metro_40';
}

export interface HousingBundleResponse {
  ok: boolean;
  planAnchors: {
    planId: string;
    title: string;
    originCity: string;
    originState: string;
    destCity: string;
    destState: string;
    moveOutDate: string | null;
    moveInDate: string | null;
    joiningDate: string | null;
  };
  housingPlan: {
    id: string;
    plan_id: string;
    old_home_exit: OldHomeExitState;
    search_weights: SearchWeights;
    budget_config: BudgetConfig;
    scam_safety: ScamSafetyState;
    agreement_move_in: AgreementMoveInState;
    decision_aid: DecisionAidState;
    notes: string;
    updated_at: string | null;
  };
  listings: HousingListingDto[];
  rolePayContext: HousingRolePayContext;
  vaultContacts: HousingVaultContactOption[];
  stampDutyRef: StateStampDutyEntry;
  allStampDutyStates: string[];
  noticeSummary: NoticeDueSummary;
  depositSummary: DepositSummary;
  decisionAidSummary: DecisionAidSummary;
}
