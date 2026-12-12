import type {
  InsuranceClaimsPlan,
  ItNetworkPlan,
  MoveInventorySummary,
  MoveItemDecision,
  MoveItemSourceModule,
  MoveRecommendationResult,
  MoverMeta,
  MoverQuoteComputed,
  MoveVolumeUnit,
  PackingBoxPriority,
  PackingBoxStatus,
  PackingMeta,
  StayTimelineAnalysis,
  TempStayPlan,
  TransportPlan,
} from '../../../lib/relocation-move-engine';

export interface MoveItemDto {
  id: string;
  plan_id: string;
  source_module: MoveItemSourceModule;
  source_record_id: string | null;
  name: string;
  category: string;
  room: string;
  quantity: number;
  decision: MoveItemDecision;
  decision_overridden: boolean;
  volume: number;
  fragile: boolean;
  current_value: number;
  move_cost_override: number | null;
  resale_estimate: number;
  replacement_cost: number;
  shopping_sent_at: string | null;
  shopping_item_id: string;
  notes: string;
  recommendation: MoveRecommendationResult;
  created_at: string | null;
  updated_at: string | null;
}

export interface PackingBoxDto {
  id: string;
  plan_id: string;
  box_number: number;
  room: string;
  label: string;
  contents: string;
  fragile: boolean;
  priority: PackingBoxPriority;
  is_open_first: boolean;
  status: PackingBoxStatus;
  weight_kg: number | null;
  photo_vault_ref: string;
  notes: string;
}

export interface MoverQuoteDto {
  id: string;
  plan_id: string;
  company: string;
  contact_name: string;
  contact_phone: string;
  base_price: number;
  taxes: number;
  insurance_included: boolean;
  insurance_cost: number;
  transit_days: number;
  advance_pct: number;
  cancellation_terms: string;
  damage_policy: string;
  vehicle_type: string;
  packing_material: string;
  survey_done: boolean;
  written_quote_vault_ref: string;
  selected: boolean;
  notes: string;
  computed: MoverQuoteComputed;
}

export interface MoveTransportBundle {
  ok: boolean;
  plan: {
    id: string;
    title: string;
    origin_city: string;
    origin_state: string;
    dest_city: string;
    dest_state: string;
    move_out_date: string | null;
    move_in_date: string | null;
    joining_date: string | null;
    scenario: Record<string, unknown>;
  };
  movePlan: {
    id: string;
    plan_id: string;
    volume_unit: MoveVolumeUnit;
    rate_per_volume: number;
    recommendation_factor: number;
    it_network_plan: ItNetworkPlan;
    packing_meta: PackingMeta;
    mover_meta: MoverMeta;
    transport_plan: TransportPlan;
    temp_stay_plan: TempStayPlan;
    insurance_claims: InsuranceClaimsPlan;
    notes: string;
  };
  items: MoveItemDto[];
  inventorySummary: MoveInventorySummary;
  sellListingText: string;
  donateListText: string;
  quoteRequestText: string;
  boxes: PackingBoxDto[];
  quotes: MoverQuoteDto[];
  stayTimeline: StayTimelineAnalysis;
  sourceCatalogs: {
    assets: Array<{
      id: string;
      name: string;
      category: string;
      room: string;
      quantity: number;
      value: number;
      isDevice: boolean;
      alreadyImported: boolean;
    }>;
    wardrobe: Array<{
      id: string;
      name: string;
      category: string;
      value: number;
      alreadyImported: boolean;
    }>;
    kitchen: Array<{
      id: string;
      name: string;
      category: string;
      zone: string;
      quantity: number;
      value: number;
      alreadyImported: boolean;
    }>;
  };
  linkedModules: {
    vehicles: Array<{ id: string; name: string; vehicleType: string; registrationLast4: string }>;
    travelTrips: Array<{
      id: string;
      title: string;
      destination: string;
      startDate: string | null;
      endDate: string | null;
    }>;
    homelabNodes: Array<{ id: string; name: string; role: string; lan_ip: string | null }>;
    ipamSites: Array<{ id: string; name: string; site_code: string | null }>;
    benefits: Array<{
      id: string;
      benefitType: string;
      label: string;
      limitAmount: number;
      status: string;
    }>;
    syncedCosts: Array<{
      id: string;
      sourceKey: string;
      category: string;
      item: string;
      estimate: number;
      actual: number;
      whoPays: string;
      reimbursable: boolean;
      claimStatus: string;
    }>;
  };
}

export const DECISION_LABELS: Record<MoveItemDecision, string> = {
  move: 'Move',
  sell: 'Sell',
  donate: 'Donate',
  store: 'Store',
  discard: 'Discard',
  buy_new: 'Buy new at destination',
};

export const BOX_STATUS_LABELS: Record<PackingBoxStatus, string> = {
  packed: 'Packed',
  loaded: 'Loaded',
  delivered: 'Delivered',
  unpacked: 'Unpacked',
};

export const BOX_PRIORITY_LABELS: Record<PackingBoxPriority, string> = {
  open_first: 'Open First',
  high: 'High',
  normal: 'Normal',
  low: 'Low',
};
