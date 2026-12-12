import type {
  HraCityClassificationReference,
  ReferenceDataConfig,
  StatePayrollDeductionEntry,
  TaxFrameworkReferenceData,
} from '../../../lib/admin-types';
import type {
  ColBreakEvenResult,
  ColMonthlySide,
  CompSide,
  HraDetails,
  LandlordRelationship,
  OfferComparisonResult,
  RelocationBenefitMode,
  RelocationBenefitStatus,
  RelocationBenefitType,
  RoleChangeDetails,
  SalaryTransitionDetails,
} from '../../../lib/relocation-role-pay-engine';

export interface RolePayPlanDto {
  id: string | null;
  plan_id: string;
  fy: string;
  current_comp: CompSide;
  new_comp: CompSide;
  hra_details: HraDetails;
  col_current: ColMonthlySide;
  col_new: ColMonthlySide;
  role_change: RoleChangeDetails;
  salary_transition: SalaryTransitionDetails;
  notes: string;
  updated_at: string | null;
}

export interface RelocationBenefitDto {
  id: string;
  plan_id: string;
  benefit_type: RelocationBenefitType;
  label: string;
  mode: RelocationBenefitMode;
  limit_amount: number;
  unit_note: string;
  eligibility: string;
  claim_deadline: string | null;
  documents_needed: string[];
  status: RelocationBenefitStatus;
  claimed_amount: number;
  taxability_note: string;
  linked_cost_id: string | null;
  notes: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface RolePayBundleResponse {
  ok: boolean;
  plan: {
    id: string;
    title: string;
    origin_city: string;
    origin_state: string;
    dest_city: string;
    dest_state: string;
    budget_total: number;
  };
  rolePayPlan: RolePayPlanDto;
  benefits: RelocationBenefitDto[];
  comparison: OfferComparisonResult;
  colSummary: ColBreakEvenResult;
  payslipCount: number;
  relocationCostsTotal: number;
  referenceData: {
    taxFramework: TaxFrameworkReferenceData;
    hraCityClassification: HraCityClassificationReference;
    statePayrollDeductions: StatePayrollDeductionEntry[];
    cessAndRebate: ReferenceDataConfig['cessAndRebate'];
    verificationNotice: string;
  };
}

export const LANDLORD_RELATIONSHIP_LABELS: Readonly<Record<LandlordRelationship, string>> = {
  unrelated: 'Unrelated Landlord',
  parent: 'Parent (Father / Mother)',
  spouse: 'Spouse',
  sibling: 'Sibling',
  other_relative: 'Other Relative',
  company_leased: 'Company-Leased Accommodation',
};

export const BENEFIT_TYPE_LABELS: Readonly<Record<RelocationBenefitType, string>> = {
  lump_sum_allowance: 'Lump Sum Allowance',
  household_shipment: 'Household Shipment',
  temporary_accommodation: 'Temporary Accommodation',
  travel_tickets: 'Travel Tickets',
  house_hunting_trips: 'House-Hunting Trips',
  brokerage: 'Brokerage Assistance',
  deposit_advance: 'Deposit Advance',
  school_support: 'School Support',
  tax_gross_up: 'Tax Gross-Up',
  other: 'Other Benefit',
};

export const BENEFIT_MODE_LABELS: Readonly<Record<RelocationBenefitMode, string>> = {
  lump_sum: 'Lump Sum',
  actuals: 'Actuals (Reimbursable)',
  allowance: 'Policy Allowance',
};

export const BENEFIT_STATUS_LABELS: Readonly<Record<RelocationBenefitStatus, string>> = {
  not_claimed: 'Not Claimed',
  submitted: 'Submitted',
  approved: 'Approved',
  paid: 'Paid',
};

export const ROLE_PAY_CROSS_MODULE_LINKS = [
  {
    key: 'income-payslips',
    label: 'Income & Payslips',
    href: '/personal/money/income-payslips',
    description: 'Import current figures & verify first payslip at new employer',
  },
  {
    key: 'tax-tds',
    label: 'Tax & TDS (FY 2026-27)',
    href: '/personal/money/tax-tds',
    description: 'Full Old vs New regime ledger, TDS schedule & advance tax',
  },
  {
    key: 'net-worth',
    label: 'Net Worth',
    href: '/personal/money/net-worth',
    description: 'Reflect cash reserves, deposit advances & relocation lump sum',
  },
  {
    key: 'calendar-reminders',
    label: 'Calendar & Reminders',
    href: '/personal/plan-learn/calendar-reminders',
    description: 'Schedule payroll cut-offs, tax proof deadlines & claim cut-offs',
  },
] as const;
