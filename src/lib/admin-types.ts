import {
  DEFAULT_RELOCATION_REFERENCE_TABLES,
  type RelocationReferenceTables,
} from './relocation-reference-data';

export type SettingSource = 'db' | 'env' | 'default';

export const ENV_ONLY_KEYS = [
  'DATABASE_URL',
  'SESSION_SECRET',
  'SITE_PASSWORD_HASH',
  'ADMIN_PASSWORD_HASH',
  'CONFIG_ENCRYPTION_KEY',
  'CRON_SECRET',
] as const;

export type EnvOnlyKey = (typeof ENV_ONLY_KEYS)[number];

export interface MaskedSecretInfo {
  isSet: boolean;
  last2: string | null;
  masked: string;
}

export interface AlertRulesConfig {
  certificateExpiry: { enabled: boolean; leadDays: number[] };
  domainExpiry: { enabled: boolean; leadDays: number[] };
  documentExpiry: { enabled: boolean; leadDays: number[] };
  warrantyExpiry: { enabled: boolean; leadDays: number[] };
  subscriptionRenewal: { enabled: boolean; leadDays: number[] };
  creditCardDue: { enabled: boolean; leadDays: number[] };
  fdMaturity?: { enabled: boolean; leadDays: number[] };
  maintenanceDue: { enabled: boolean; leadDays: number[] };
  drTestOverdue: { enabled: boolean; leadDays: number[] };
  appointmentReminders: { enabled: boolean; leadDays: number[] };
  lowStock: { enabled: boolean };
  shoppingReminders: { enabled: boolean };
}

export const DEFAULT_ALERT_RULES: AlertRulesConfig = {
  certificateExpiry: { enabled: true, leadDays: [30, 14, 7, 1] },
  domainExpiry: { enabled: true, leadDays: [60, 30, 7] },
  documentExpiry: { enabled: true, leadDays: [90, 30, 7] },
  warrantyExpiry: { enabled: true, leadDays: [60, 30] },
  subscriptionRenewal: { enabled: true, leadDays: [7, 1] },
  creditCardDue: { enabled: true, leadDays: [5, 1] },
  fdMaturity: { enabled: true, leadDays: [30, 7] },
  maintenanceDue: { enabled: true, leadDays: [7, 1] },
  drTestOverdue: { enabled: true, leadDays: [14, 3] },
  appointmentReminders: { enabled: true, leadDays: [1] },
  lowStock: { enabled: true },
  shoppingReminders: { enabled: true },
};

export interface SurchargeSlab {
  fy: string;
  regime: 'new' | 'old';
  minIncome: number;
  maxIncome: number | null;
  ratePct: number;
}

export interface ExitSettlementReferenceData {
  wagesClock: {
    workingDays: number;
    citation: string;
    verify: boolean;
    lastVerified: string;
    note: string;
    defaultCompanyPolicyDays: number;
  };
  gratuityClock: {
    calendarDays: number;
    citation: string;
    verify: boolean;
    lastVerified: string;
    note: string;
  };
  gratuity: {
    formulaNumerator: number;
    formulaDivisor: number;
    capInr: number;
    regularMinYears: number;
    fixedTermMinYears: number;
    sixMonthRoundingThresholdMonths: number;
    wageDefinitionNote: string;
    citation: string;
    verify: boolean;
    lastVerified: string;
  };
  leaveEncashment: {
    defaultDivisor: 26 | 30;
    allowedDivisors: Array<26 | 30>;
    taxExemptCapNonGovtInr: number;
    citation: string;
    verify: boolean;
    lastVerified: string;
  };
  taxForms: {
    fy: string;
    form16Label: string;
    form12bLabel: string;
    verify: boolean;
    lastVerified: string;
  };
  epfo: {
    transferFormName: string;
    autoTransferNote: string;
    doNotWithdrawNote: string;
    verify: boolean;
    lastVerified: string;
  };
}

export interface TaxFrameworkReferenceData {
  currentFy: string;
  taxYearLabel: string;
  actFramework: string;
  defaultRegime: 'new' | 'old';
  source: string;
  lastVerified: string;
  verify: boolean;
  formNames: {
    salaryTdsCertificate: string;
    prevEmployerIncome: string;
    taxCreditStatement: string;
    itrSalaried: string;
  };
  notes: string;
}

export interface HraCityClassificationReference {
  effectiveFrom: string;
  metroRatePct: number;
  nonMetroRatePct: number;
  metroCities: Array<{
    canonical: string;
    state: string;
    aliases: string[];
  }>;
  landlordPanThresholdAnnualInr: number;
  landlordRelationshipDisclosureRequired: boolean;
  landlordDisclosureNote: string;
  source: string;
  lastVerified: string;
  verify: boolean;
}

export interface StatePayrollDeductionEntry {
  state: string;
  professionalTaxMonthlyInr: number;
  professionalTaxAnnualCapInr: number;
  februaryExtraInr: number;
  lwfAnnualInr: number;
  notes: string;
  source: string;
  lastVerified: string;
  verify: boolean;
}

export interface StateStampDutyEntry {
  state: string;
  leaveAndLicenseRateNote: string;
  registrationFeeNote: string;
  eStampPortal: string;
  policeVerificationRequired: boolean;
  policeVerificationNote: string;
  elevenMonthRuleNote: string;
  source: string;
  lastVerified: string;
  verify: boolean;
}

export interface StateLocalRuleEntry {
  state: string;
  tenantPoliceVerification: string;
  policeVerificationMandatory: boolean;
  policePortalHint: string;
  societyAndCivicNotes: string;
  vehicleRtoNote: string;
  localEmergencyHint: string;
  source: string;
  lastVerified: string;
  verify: boolean;
}

export interface ReferenceDataConfig {
  verificationNotice?: string;
  taxFramework?: TaxFrameworkReferenceData;
  hraCityClassification?: HraCityClassificationReference;
  statePayrollDeductions?: StatePayrollDeductionEntry[];
  stateStampDutyRegistration?: StateStampDutyEntry[];
  stateLocalRules?: StateLocalRuleEntry[];
  exitSettlement?: ExitSettlementReferenceData;
  relocationReferenceTables?: RelocationReferenceTables;
  taxSlabs: Array<{
    fy: string;
    regime: 'new' | 'old';
    minIncome: number;
    maxIncome: number | null;
    ratePct: number;
  }>;
  surchargeSlabs?: SurchargeSlab[];
  cessAndRebate: {
    fy: string;
    defaultRegime?: 'new' | 'old';
    healthEducationCessPct: number;
    newRegime87ALimit: number;
    newRegimeMaxRebate: number;
    oldRegime87ALimit: number;
    oldRegimeMaxRebate: number;
    standardDeductionNew: number;
    standardDeductionOld: number;
    cap80C?: number;
    cap80CCD1B?: number;
    capHomeLoan24b?: number;
    source?: string;
    lastVerified?: string;
  };
  gstRates: Array<{
    ratePct: number;
    category: string;
    hsnSacExamples: string;
    defaultActive: boolean;
  }>;
  cloudPricing: Array<{
    provider: 'AWS' | 'GCP' | 'Azure' | 'Homelab';
    sku: string;
    vcpu: number;
    ramGb: number;
    monthlyUsd: number;
    monthlyInr: number;
  }>;
  patternLibraries: {
    secretPatterns: Array<{
      id: string;
      name: string;
      regex: string;
      severity: 'critical' | 'high' | 'medium';
      enabled: boolean;
    }>;
    phishingPatterns: Array<{
      id: string;
      indicator: string;
      type: 'tld' | 'keyword' | 'header';
      weight: number;
      enabled: boolean;
    }>;
  };
  changeHistory: Array<{
    id: string;
    section: string;
    actor: string;
    summary: string;
    changedAt: string;
  }>;
}

export const DEFAULT_SURCHARGE_SLABS: SurchargeSlab[] = [
  { fy: '2025-26', regime: 'new', minIncome: 5000000, maxIncome: 10000000, ratePct: 10 },
  { fy: '2025-26', regime: 'new', minIncome: 10000000, maxIncome: 20000000, ratePct: 15 },
  { fy: '2025-26', regime: 'new', minIncome: 20000000, maxIncome: null, ratePct: 25 },
  { fy: '2025-26', regime: 'old', minIncome: 5000000, maxIncome: 10000000, ratePct: 10 },
  { fy: '2025-26', regime: 'old', minIncome: 10000000, maxIncome: 20000000, ratePct: 15 },
  { fy: '2025-26', regime: 'old', minIncome: 20000000, maxIncome: 50000000, ratePct: 25 },
  { fy: '2025-26', regime: 'old', minIncome: 50000000, maxIncome: null, ratePct: 37 },
  { fy: '2026-27', regime: 'new', minIncome: 5000000, maxIncome: 10000000, ratePct: 10 },
  { fy: '2026-27', regime: 'new', minIncome: 10000000, maxIncome: 20000000, ratePct: 15 },
  { fy: '2026-27', regime: 'new', minIncome: 20000000, maxIncome: null, ratePct: 25 },
  { fy: '2026-27', regime: 'old', minIncome: 5000000, maxIncome: 10000000, ratePct: 10 },
  { fy: '2026-27', regime: 'old', minIncome: 10000000, maxIncome: 20000000, ratePct: 15 },
  { fy: '2026-27', regime: 'old', minIncome: 20000000, maxIncome: 50000000, ratePct: 25 },
  { fy: '2026-27', regime: 'old', minIncome: 50000000, maxIncome: null, ratePct: 37 },
];

export const DEFAULT_EXIT_SETTLEMENT_REFERENCE: ExitSettlementReferenceData = {
  wagesClock: {
    workingDays: 2,
    citation: 'Code on Wages, 2019 — Section 17(2)',
    verify: true,
    lastVerified: '2026-04-01',
    note: 'Statutory wages-settlement timeline is 2 working days after removal/resignation; interpretation varies across employers/state rules and company F&F policies frequently specify 30–45 days.',
    defaultCompanyPolicyDays: 45,
  },
  gratuityClock: {
    calendarDays: 30,
    citation: 'Payment of Gratuity Act, 1972 — Section 7(3) / Code on Social Security, 2020',
    verify: true,
    lastVerified: '2026-04-01',
    note: 'Gratuity is payable within 30 calendar days from the date it becomes payable; simple interest applies if employer delays without statutory exemption.',
  },
  gratuity: {
    formulaNumerator: 15,
    formulaDivisor: 26,
    capInr: 2000000,
    regularMinYears: 5,
    fixedTermMinYears: 1,
    sixMonthRoundingThresholdMonths: 6,
    wageDefinitionNote:
      'Last drawn Basic + Dearness Allowance (DA). Under India Labour Codes wage definition, verify if allowances exceeding 50% of total remuneration are added back into Wages.',
    citation: 'Payment of Gratuity Act, 1972 / Code on Social Security, 2020 (verify cap & notification)',
    verify: true,
    lastVerified: '2026-04-01',
  },
  leaveEncashment: {
    defaultDivisor: 26,
    allowedDivisors: [26, 30],
    taxExemptCapNonGovtInr: 2500000,
    citation: 'Income-tax Act Section 10(10AA) / corresponding Income-tax Act, 2025 provision (verify)',
    verify: true,
    lastVerified: '2026-04-01',
  },
  taxForms: {
    fy: '2026-27',
    form16Label:
      'Form 16 (Income-tax Act, 1961) / Annual Salary TDS Certificate (Income-tax Act, 2025 — verify notified form number for FY 2026-27)',
    form12bLabel:
      'Form 12B / Previous-Employer Salary & TDS Details Statement (verify notified form under Income-tax Act, 2025)',
    verify: true,
    lastVerified: '2026-04-01',
  },
  epfo: {
    transferFormName: 'Form 13 (EPFO Unified Member Portal)',
    autoTransferNote:
      'Automatic EPF transfer may trigger when Aadhaar-verified UAN and employer Date of Exit match; always verify passbook credit on the EPFO Member Portal.',
    doNotWithdrawNote:
      'Do not withdraw your EPF balance if continuing employment: withdrawal before 5 years of continuous service makes the payout taxable and breaks compounding and EPS service continuity.',
    verify: true,
    lastVerified: '2026-04-01',
  },
};

export const DEFAULT_TAX_FRAMEWORK_REFERENCE: TaxFrameworkReferenceData = {
  currentFy: '2026-27',
  taxYearLabel: 'Tax Year 2026-27 (FY 2026-27)',
  actFramework: 'Income-tax Act, 2025 (effective 1 April 2026 — verify notified rules & forms)',
  defaultRegime: 'new',
  source: 'Income Tax Department (incometaxindia.gov.in) · Finance Act, 2025 & Income-tax Act, 2025',
  lastVerified: '2026-04-01',
  verify: true,
  formNames: {
    salaryTdsCertificate:
      'Form 16 / Annual Salary TDS Certificate (verify notified Income-tax Act, 2025 form number)',
    prevEmployerIncome:
      'Form 12B / Previous-Employer Salary & TDS Statement (verify notified Income-tax Act, 2025 form)',
    taxCreditStatement: 'Form 26AS / Annual Information Statement (AIS / TIS)',
    itrSalaried: 'ITR-1 (Sahaj) / ITR-2 (verify notified Tax Year 2026-27 ITR form)',
  },
  notes:
    'New Regime is the default tax regime for salaried individuals (₹75,000 standard deduction; rebate up to ₹60,000 for resident taxable income up to ₹12,00,000, with marginal relief; 4% Health & Education Cess). Old Regime remains opt-in (₹50,000 standard deduction; HRA, 80C/80D/24(b) available; rebate up to ₹12,500 up to ₹5,00,000). Always verify final CBDT notifications.',
};

export const DEFAULT_HRA_CITY_CLASSIFICATION: HraCityClassificationReference = {
  effectiveFrom: '2026-04-01',
  metroRatePct: 50,
  nonMetroRatePct: 40,
  metroCities: [
    { canonical: 'Delhi', state: 'Delhi', aliases: ['new delhi', 'delhi nct', 'nct of delhi'] },
    { canonical: 'Mumbai', state: 'Maharashtra', aliases: ['bombay', 'greater mumbai', 'mumbai suburban'] },
    { canonical: 'Kolkata', state: 'West Bengal', aliases: ['calcutta'] },
    { canonical: 'Chennai', state: 'Tamil Nadu', aliases: ['madras'] },
    { canonical: 'Bengaluru', state: 'Karnataka', aliases: ['bangalore', 'bengaluru urban'] },
    { canonical: 'Hyderabad', state: 'Telangana', aliases: ['secunderabad'] },
    { canonical: 'Pune', state: 'Maharashtra', aliases: ['pimpri-chinchwad', 'pune city'] },
    { canonical: 'Ahmedabad', state: 'Gujarat', aliases: ['amdavad'] },
  ],
  landlordPanThresholdAnnualInr: 100000,
  landlordRelationshipDisclosureRequired: true,
  landlordDisclosureNote:
    'Under the updated Income-tax Rules effective 1 April 2026 (verify CBDT notification), HRA claims require disclosing the relationship with the landlord (e.g., Unrelated, Parent, Spouse, Sibling) along with landlord PAN where annual rent exceeds ₹1,00,000. Store only the last 4 digits of PAN here; keep full rent receipts & agreement encrypted in Vault.',
  source: 'CBDT Draft/Notified Income-tax Rules, 2026 under Income-tax Act, 2025 (verify final notification)',
  lastVerified: '2026-04-01',
  verify: true,
};

export const DEFAULT_STATE_PAYROLL_DEDUCTIONS: StatePayrollDeductionEntry[] = [
  {
    state: 'Maharashtra',
    professionalTaxMonthlyInr: 200,
    professionalTaxAnnualCapInr: 2500,
    februaryExtraInr: 100,
    lwfAnnualInr: 50,
    notes: '₹200/month (₹300 in February) for salary above threshold; ₹2,500/yr cap (verify gender/exemption thresholds).',
    source: 'Maharashtra State Tax on Professions Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Karnataka',
    professionalTaxMonthlyInr: 200,
    professionalTaxAnnualCapInr: 2400,
    februaryExtraInr: 0,
    lwfAnnualInr: 40,
    notes: '₹200/month for monthly salary ≥ ₹25,000 (verify February adjustment / latest Karnataka PT slab).',
    source: 'Karnataka Tax on Professions Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Tamil Nadu',
    professionalTaxMonthlyInr: 208,
    professionalTaxAnnualCapInr: 2500,
    februaryExtraInr: 0,
    lwfAnnualInr: 20,
    notes: 'Collected half-yearly (₹1,250 per half-year max; ₹2,500/yr cap; verify Chennai/municipal slab).',
    source: 'Tamil Nadu Municipal Laws PT Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Telangana',
    professionalTaxMonthlyInr: 200,
    professionalTaxAnnualCapInr: 2400,
    februaryExtraInr: 0,
    lwfAnnualInr: 2,
    notes: '₹200/month for salary above ₹20,000/month.',
    source: 'Telangana Tax on Professions Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Andhra Pradesh',
    professionalTaxMonthlyInr: 200,
    professionalTaxAnnualCapInr: 2400,
    februaryExtraInr: 0,
    lwfAnnualInr: 30,
    notes: '₹200/month for salary above ₹20,000/month.',
    source: 'AP Tax on Professions Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'West Bengal',
    professionalTaxMonthlyInr: 200,
    professionalTaxAnnualCapInr: 2400,
    februaryExtraInr: 0,
    lwfAnnualInr: 6,
    notes: '₹200/month for salary above ₹40,000/month (slabbed below).',
    source: 'West Bengal State Tax on Professions Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Gujarat',
    professionalTaxMonthlyInr: 200,
    professionalTaxAnnualCapInr: 2400,
    februaryExtraInr: 0,
    lwfAnnualInr: 12,
    notes: '₹200/month for salary ≥ ₹12,000/month.',
    source: 'Gujarat Panchayats, Municipalities & State Tax on Professions Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Kerala',
    professionalTaxMonthlyInr: 208,
    professionalTaxAnnualCapInr: 2500,
    februaryExtraInr: 0,
    lwfAnnualInr: 600,
    notes: 'Half-yearly levy up to ₹1,250 per 6 months (₹2,500/yr cap).',
    source: 'Kerala Municipality PT Rules (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Madhya Pradesh',
    professionalTaxMonthlyInr: 208,
    professionalTaxAnnualCapInr: 2500,
    februaryExtraInr: 0,
    lwfAnnualInr: 20,
    notes: '₹208/month (₹212 in March) up to ₹2,500/yr cap.',
    source: 'MP Vritti Kar Adhiniyam (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Odisha',
    professionalTaxMonthlyInr: 200,
    professionalTaxAnnualCapInr: 2500,
    februaryExtraInr: 100,
    lwfAnnualInr: 20,
    notes: '₹200/month (₹300 in last month) up to ₹2,500/yr cap.',
    source: 'Odisha State Tax on Professions Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Assam',
    professionalTaxMonthlyInr: 208,
    professionalTaxAnnualCapInr: 2500,
    februaryExtraInr: 0,
    lwfAnnualInr: 0,
    notes: '₹208/month up to ₹2,500/yr cap for salary ≥ ₹25,000/month.',
    source: 'Assam Professions, Trades, Callings & Employments Taxation Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Bihar',
    professionalTaxMonthlyInr: 208,
    professionalTaxAnnualCapInr: 2500,
    februaryExtraInr: 0,
    lwfAnnualInr: 0,
    notes: 'Annual slab up to ₹2,500/yr for annual income above ₹10 lakh.',
    source: 'Bihar Professional Tax Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Jharkhand',
    professionalTaxMonthlyInr: 208,
    professionalTaxAnnualCapInr: 2500,
    februaryExtraInr: 0,
    lwfAnnualInr: 0,
    notes: 'Annual slab up to ₹2,500/yr.',
    source: 'Jharkhand Tax on Professions Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Punjab',
    professionalTaxMonthlyInr: 200,
    professionalTaxAnnualCapInr: 2400,
    februaryExtraInr: 0,
    lwfAnnualInr: 60,
    notes: 'Punjab State Development Tax ₹200/month for income tax payers.',
    source: 'Punjab State Development Tax Act (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Delhi',
    professionalTaxMonthlyInr: 0,
    professionalTaxAnnualCapInr: 0,
    februaryExtraInr: 0,
    lwfAnnualInr: 2,
    notes: 'No Professional Tax levied in NCT of Delhi (verify LWF applicability).',
    source: 'Delhi Labour Welfare Fund / State Tax Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Haryana',
    professionalTaxMonthlyInr: 0,
    professionalTaxAnnualCapInr: 0,
    februaryExtraInr: 0,
    lwfAnnualInr: 372,
    notes: 'No Professional Tax in Haryana; LWF applies (indexed annually — verify current cap).',
    source: 'Haryana Labour Welfare Board (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Uttar Pradesh',
    professionalTaxMonthlyInr: 0,
    professionalTaxAnnualCapInr: 0,
    februaryExtraInr: 0,
    lwfAnnualInr: 0,
    notes: 'No Professional Tax levied in Uttar Pradesh.',
    source: 'State Tax Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Rajasthan',
    professionalTaxMonthlyInr: 0,
    professionalTaxAnnualCapInr: 0,
    februaryExtraInr: 0,
    lwfAnnualInr: 0,
    notes: 'No Professional Tax levied in Rajasthan.',
    source: 'State Tax Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Chandigarh',
    professionalTaxMonthlyInr: 0,
    professionalTaxAnnualCapInr: 0,
    februaryExtraInr: 0,
    lwfAnnualInr: 60,
    notes: 'No Professional Tax levied in Chandigarh UT.',
    source: 'UT Tax Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Goa',
    professionalTaxMonthlyInr: 0,
    professionalTaxAnnualCapInr: 0,
    februaryExtraInr: 0,
    lwfAnnualInr: 120,
    notes: 'No Professional Tax levied in Goa; LWF applies.',
    source: 'Goa Labour Welfare Fund (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
];

export const DEFAULT_STATE_STAMP_DUTY_REFERENCE: StateStampDutyEntry[] = [
  {
    state: 'Maharashtra',
    leaveAndLicenseRateNote: 'Typically 0.25% of total rent + non-refundable deposit (plus notional interest on refundable deposit) for Leave & Licence agreements up to 60 months (verify current IGR Maharashtra calculator).',
    registrationFeeNote: 'Typically ₹1,000 in urban municipal areas (₹500 in rural areas) + e-registration / DHC biometric charges (verify).',
    eStampPortal: 'IGR Maharashtra e-Registration (efilingigr.maharashtra.gov.in)',
    policeVerificationRequired: true,
    policeVerificationNote: 'Online tenant intimation / police verification is mandatory in Mumbai, Pune, Thane, and major Maharashtra cities.',
    elevenMonthRuleNote: 'In Maharashtra, Leave & Licence agreements are commonly registered online even for 11 months under the Maharashtra Rent Control Act.',
    source: 'IGR Maharashtra Stamp Duty & Registration Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Karnataka',
    leaveAndLicenseRateNote: 'Typically 0.5% to 1% of annual rent + deposit (subject to statutory caps; verify recent Karnataka Stamp Act amendment for 11-month leases).',
    registrationFeeNote: 'Typically 0.5%–1% registration fee when registered (mandatory for leases ≥ 12 months; verify Kaveri 2.0 fee schedule).',
    eStampPortal: 'Kaveri 2.0 / SHCIL e-Stamp Karnataka',
    policeVerificationRequired: false,
    policeVerificationNote: 'Recommended by Bengaluru City Police / RWA; check society and local station requirements.',
    elevenMonthRuleNote: 'Agreements for 11 months are typically executed on e-stamp paper; leases of 12 months or longer require mandatory registration under Section 17 of the Registration Act.',
    source: 'Department of Stamps & Registration, Karnataka (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Delhi',
    leaveAndLicenseRateNote: 'Typically 2% of average annual rent for leases up to 5 years (plus duty on security deposit where applicable; verify Delhi Stamp Act schedule).',
    registrationFeeNote: 'Typically ₹1,100 registration fee for leases ≥ 12 months (verify DORIS Delhi SRO charges).',
    eStampPortal: 'SHCIL e-Stamp Delhi / DORIS',
    policeVerificationRequired: true,
    policeVerificationNote: 'Delhi Police Tenant Verification is mandatory under Section 144/BNSS orders (file online via Delhi Police citizen portal).',
    elevenMonthRuleNote: '11-month rent agreements are commonly executed on e-stamp paper without SRO registration; leases of 12 months or more require mandatory registration.',
    source: 'Revenue Department, GNCTD / SHCIL Delhi (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Telangana',
    leaveAndLicenseRateNote: 'Typically 0.4% of total rent for leases up to 1 year (or 0.5%–1% for longer residential leases; verify IGRS Telangana schedule).',
    registrationFeeNote: 'Typically 0.1%–0.5% registration fee when registered (verify IGRS Telangana SRO schedule).',
    eStampPortal: 'IGRS Telangana (registration.telangana.gov.in)',
    policeVerificationRequired: false,
    policeVerificationNote: 'Check Cyberabad / Hyderabad Police tenant intimation advisories and society bylaws.',
    elevenMonthRuleNote: '11-month residential agreements are commonly executed on stamp paper; leases ≥ 12 months require mandatory registration.',
    source: 'IGRS Telangana Stamp Duty Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Tamil Nadu',
    leaveAndLicenseRateNote: 'Typically 1% of total rent + deposit for leases up to 1 year (capped; verify TNREGINET stamp duty slabs).',
    registrationFeeNote: 'Typically 1% registration fee (capped; plus mandatory TNRRRLT online tenancy registration within 90 days — verify).',
    eStampPortal: 'TNREGINET / TNRRRLT Portal (tenancy.tn.gov.in)',
    policeVerificationRequired: false,
    policeVerificationNote: 'Tenancy registration under the Tamil Nadu Regulation of Rights and Responsibilities of Landlords and Tenants Act is required; check local police intimation.',
    elevenMonthRuleNote: 'Under TNRRRLT, all residential tenancy agreements in Tamil Nadu must be in writing and registered with the Rent Authority regardless of duration (verify current portal workflow).',
    source: 'TNREGINET & TNRRRLT Act Rules (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Haryana',
    leaveAndLicenseRateNote: 'Typically 1.5%–3% of average annual rent for registered leases (11-month agreements typically executed on ₹100–₹500 e-stamp paper; verify Jamabandi / e-GRAS Haryana).',
    registrationFeeNote: 'Slab-based SRO registration fee (₹1,000–₹15,000+ depending on rent value; verify).',
    eStampPortal: 'e-GRAS Haryana / SHCIL',
    policeVerificationRequired: true,
    policeVerificationNote: 'Gurugram / Faridabad Police tenant verification via HarSamay portal is mandatory.',
    elevenMonthRuleNote: '11-month leases are commonly executed on e-stamp paper; leases ≥ 12 months require SRO registration.',
    source: 'Revenue & Disaster Management Dept, Haryana (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Uttar Pradesh',
    leaveAndLicenseRateNote: 'Typically 2% of average annual rent for registered leases up to 5 years (11-month leases often executed on e-stamp; verify IGRSUP schedule).',
    registrationFeeNote: 'Typically 1% registration fee for registered leases (verify IGRSUP & UP Rent Authority rules).',
    eStampPortal: 'IGRSUP / SHCIL e-Stamp UP',
    policeVerificationRequired: true,
    policeVerificationNote: 'UPCOP online tenant verification is required in Noida, Ghaziabad, Lucknow, and major UP cities.',
    elevenMonthRuleNote: 'UP Regulation of Urban Premises Tenancy Act encourages written agreements submitted to the Rent Authority; leases ≥ 12 months require registration.',
    source: 'IGRSUP Stamp Duty Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Gujarat',
    leaveAndLicenseRateNote: 'Typically 1% of average annual rent + deposit (11-month leave & licence agreements often executed on ₹300 e-stamp paper; verify Garvi Gujarat).',
    registrationFeeNote: 'Typically ₹1,000 or 1% subject to cap for registered leases (verify Garvi Gujarat SRO fee).',
    eStampPortal: 'SHCIL e-Stamp Gujarat / Garvi Portal',
    policeVerificationRequired: true,
    policeVerificationNote: 'Ahmedabad / Surat / Vadodara Police require mandatory tenant intimation via Citizen First / local police station.',
    elevenMonthRuleNote: '11-month agreements are commonly notarised on e-stamp paper; leases ≥ 12 months require registration.',
    source: 'Superintendent of Stamps, Gujarat (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'West Bengal',
    leaveAndLicenseRateNote: 'Typically 1%–4% depending on lease term and municipal/panchayat area (11-month agreements on stamp paper; verify WB Registration Directorate).',
    registrationFeeNote: 'Typically 1.1% registration fee for registered leases (verify WB e-Nathikaran).',
    eStampPortal: 'GRIPS / WB Registration Portal',
    policeVerificationRequired: true,
    policeVerificationNote: 'Kolkata Police / Bidhannagar Police tenant profile submission is required in metro jurisdictions.',
    elevenMonthRuleNote: '11-month agreements are commonly executed on non-judicial stamp paper; leases ≥ 12 months require mandatory registration.',
    source: 'Directorate of Registration & Stamp Revenue, West Bengal (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Rajasthan',
    leaveAndLicenseRateNote: 'Typically 0.5%–1% of total rent for residential leases (11-month agreements on e-stamp; verify e-Panjyan Rajasthan).',
    registrationFeeNote: 'Typically 1% registration fee (capped; verify e-Panjyan Rajasthan).',
    eStampPortal: 'e-GRAS / SHCIL Rajasthan',
    policeVerificationRequired: true,
    policeVerificationNote: 'Jaipur and major Rajasthan police commissionerates require tenant verification submission.',
    elevenMonthRuleNote: 'Leases ≥ 12 months require mandatory registration under the Registration Act.',
    source: 'Registration & Stamps Department, Rajasthan (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Kerala',
    leaveAndLicenseRateNote: 'Typically ₹500–₹1,000 fixed stamp duty for short residential leases (up to 11 months) or percentage slab for longer leases (verify Kerala Registration Dept).',
    registrationFeeNote: 'Typically 2% registration fee for registered leases ≥ 12 months (verify PEARL Kerala).',
    eStampPortal: 'Kerala e-Treasury / PEARL Portal',
    policeVerificationRequired: false,
    policeVerificationNote: 'Check local Janamaithri police / society registration rules.',
    elevenMonthRuleNote: '11-month residential agreements are commonly executed on stamp paper; leases ≥ 12 months require registration.',
    source: 'Department of Registration, Kerala (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Punjab',
    leaveAndLicenseRateNote: 'Typically 1%–2% of annual rent for registered leases (11-month agreements on e-stamp; verify NGDRS Punjab).',
    registrationFeeNote: 'Typically 1% registration fee (capped; verify NGDRS Punjab).',
    eStampPortal: 'SHCIL e-Stamp / NGDRS Punjab',
    policeVerificationRequired: true,
    policeVerificationNote: 'Punjab Police Saanjh / Mohali / Ludhiana tenant verification is required.',
    elevenMonthRuleNote: 'Leases ≥ 12 months require mandatory SRO registration.',
    source: 'Department of Revenue, Punjab (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Madhya Pradesh',
    leaveAndLicenseRateNote: 'Typically 0.1%–1% of total rent + deposit depending on duration (verify SAMPADA 2.0 MP).',
    registrationFeeNote: 'Typically 0.8%–1% registration fee when registered (verify SAMPADA 2.0).',
    eStampPortal: 'SAMPADA 2.0 MP (mpigr.gov.in)',
    policeVerificationRequired: true,
    policeVerificationNote: 'MP Police Citizen Portal tenant intimation is required in Indore, Bhopal, and major cities.',
    elevenMonthRuleNote: 'Leases ≥ 12 months require mandatory registration.',
    source: 'IGR Madhya Pradesh SAMPADA Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Andhra Pradesh',
    leaveAndLicenseRateNote: 'Typically 0.4%–0.5% of total rent for residential leases up to 1 year (verify IGRS AP).',
    registrationFeeNote: 'Typically 0.1%–0.5% registration fee when registered (verify IGRS AP).',
    eStampPortal: 'IGRS Andhra Pradesh (registration.ap.gov.in)',
    policeVerificationRequired: false,
    policeVerificationNote: 'Check society and local police commissionerate guidelines.',
    elevenMonthRuleNote: 'Leases ≥ 12 months require mandatory registration.',
    source: 'IGRS Andhra Pradesh Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Odisha',
    leaveAndLicenseRateNote: 'Typically 1%–2% of average annual rent for registered leases (11-month agreements on e-stamp; verify IGR Odisha).',
    registrationFeeNote: 'Typically 1%–2% registration fee when registered (verify IGR Odisha).',
    eStampPortal: 'SHCIL e-Stamp / IGR Odisha',
    policeVerificationRequired: true,
    policeVerificationNote: 'Bhubaneswar-Cuttack Commissionerate Police requires tenant verification form submission.',
    elevenMonthRuleNote: 'Leases ≥ 12 months require mandatory registration.',
    source: 'IGR Odisha Stamp Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Chandigarh',
    leaveAndLicenseRateNote: 'Typically 1.5%–3% of average annual rent for registered leases (11-month agreements on e-stamp; verify Chandigarh Estate/SRO).',
    registrationFeeNote: 'Typically ₹1,000+ slab-based fee for registered leases (verify).',
    eStampPortal: 'SHCIL e-Stamp Chandigarh',
    policeVerificationRequired: true,
    policeVerificationNote: 'Chandigarh Police tenant verification is mandatory (online via Chandigarh Police portal).',
    elevenMonthRuleNote: 'Leases ≥ 12 months require mandatory registration.',
    source: 'Chandigarh Administration Revenue Schedule (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
];

export const DEFAULT_STATE_LOCAL_RULES: StateLocalRuleEntry[] = [
  {
    state: 'Maharashtra',
    tenantPoliceVerification: 'Online tenant intimation to local police station is mandatory in Mumbai, Pune, Thane, Nagpur, and major commissionerates before/immediately after move-in.',
    policeVerificationMandatory: true,
    policePortalHint: 'Mumbai Police / Pune Police Citizen Portal (or IGR Maharashtra e-registration auto-intimation)',
    societyAndCivicNotes: 'Most cooperative housing societies require move-in NOC, registered Leave & Licence copy, society share/maintenance clearance from owner, and MyGate/NoBrokerHood onboarding.',
    vehicleRtoNote: 'Out-of-state vehicles kept >12 months require RTO re-registration & Maharashtra road tax (or BH-series transfer if eligible; verify Parivahan Vahan rules).',
    localEmergencyHint: 'National Emergency 112 · Police 100 · Ambulance 108 · Fire 101 · Civic BMC/PMC helplines',
    source: 'Maharashtra Police Citizen Advisories & Parivahan Reference (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Karnataka',
    tenantPoliceVerification: 'Recommended by Bengaluru City Police and commonly required by gated societies/RWAs; check local police station advisory.',
    policeVerificationMandatory: false,
    policePortalHint: 'Karnataka State Police (KSP) Citizen Portal / local police station',
    societyAndCivicNotes: 'Confirm BESCOM account/RR number, BWSSB or Cauvery/tanker water billing split, and wet/dry waste segregation rules (BBMP mandatory segregation).',
    vehicleRtoNote: 'Karnataka RTO enforces lifetime road tax for out-of-state vehicles kept beyond statutory grace period (verify Parivahan / Karnataka Transport Dept rules).',
    localEmergencyHint: 'National Emergency 112 · Ambulance 108 · BESCOM 1912 · BBMP 1533',
    source: 'Karnataka Police & Transport Department Advisories (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Delhi',
    tenantPoliceVerification: 'Mandatory under Delhi Police standing orders — landlord and tenant must file online Tenant Verification with ID and rent agreement.',
    policeVerificationMandatory: true,
    policePortalHint: 'Delhi Police Shanti Sewa Nyaya Citizen Portal (Tenant Verification)',
    societyAndCivicNotes: 'Verify BSES/TPDDL electricity meter load, DJB water billing, IGL PNG connection transfer, and RWA parking sticker rules.',
    vehicleRtoNote: 'Note NCR 10-year diesel / 15-year petrol vehicle age restrictions (NGT/CAQM orders) alongside Parivahan 12-month re-registration rule (verify).',
    localEmergencyHint: 'National Emergency 112 · Ambulance 102/108 · Women Helpline 1091 · Delhi Police 112',
    source: 'Delhi Police & GNCTD Transport Advisories (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Telangana',
    tenantPoliceVerification: 'Check Hyderabad / Cyberabad / Rachakonda Police tenant intimation advisories and society security registration.',
    policeVerificationMandatory: false,
    policePortalHint: 'Telangana Police HawkEye / Citizen Portal',
    societyAndCivicNotes: 'Confirm TGSPDCL electricity USC number, HMWS&SB water/Manjeera supply, gated-community move-in charges, and parking allotment letter.',
    vehicleRtoNote: 'Out-of-state vehicles used beyond 12 months require Telangana RTO re-registration & road tax (verify Telangana Transport Dept).',
    localEmergencyHint: 'National Emergency 112 · Ambulance 108 · GHMC 040-21111111 · TGSPDCL 1912',
    source: 'Telangana Police & Transport Department Advisories (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Tamil Nadu',
    tenantPoliceVerification: 'Mandatory written tenancy registration with the Rent Authority under TNRRRLT Act within 90 days; check Chennai/city police tenant intimation.',
    policeVerificationMandatory: false,
    policePortalHint: 'TNRRRLT Portal (tenancy.tn.gov.in) & TN Police Citizen Services',
    societyAndCivicNotes: 'Verify TANGEDCO EB consumer card, MetroWater/borewell status, apartment association move-in rules, and wet/dry waste rules.',
    vehicleRtoNote: 'Out-of-state vehicles kept >12 months require TN RTO re-registration & road tax (verify TNSTA / Parivahan).',
    localEmergencyHint: 'National Emergency 112 · Ambulance 108 · TANGEDCO 94987 94987 · GCC 1913',
    source: 'TNRRRLT Rules & TN Transport Advisories (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Haryana',
    tenantPoliceVerification: 'Mandatory in Gurugram, Faridabad, and major Haryana cities via HarSamay portal before or upon moving in.',
    policeVerificationMandatory: true,
    policePortalHint: 'Haryana Police HarSamay Portal (haryanapolice.gov.in)',
    societyAndCivicNotes: 'Check DHBVN/UHBVN prepaid dual-meter (grid + DG power backup) tariff, RWA move-in fees, and domestic help gate-pass verification.',
    vehicleRtoNote: 'NCR 10-year diesel / 15-year petrol age restrictions apply in Gurugram/Faridabad alongside 12-month RTO re-registration rules (verify).',
    localEmergencyHint: 'National Emergency 112 · Ambulance 108 · DHBVN 1912',
    source: 'Haryana Police HarSamay & Transport Advisories (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Uttar Pradesh',
    tenantPoliceVerification: 'Mandatory in Noida, Greater Noida, Ghaziabad, and Lucknow via UPCOP portal/app.',
    policeVerificationMandatory: true,
    policePortalHint: 'UP Police UPCOP Citizen Portal / App (Tenant Verification)',
    societyAndCivicNotes: 'Check PVVNL/NPCL prepaid electricity + DG backup recharge portal, IGL PNG gas transfer, and AOA/RWA move-in NOC & security deposit.',
    vehicleRtoNote: 'NCR vehicle age rules apply in Gautam Buddha Nagar & Ghaziabad alongside 12-month RTO re-registration rules (verify).',
    localEmergencyHint: 'National Emergency 112 · Ambulance 108 · UP Power 1912',
    source: 'UP Police UPCOP & UP Transport Advisories (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'Gujarat',
    tenantPoliceVerification: 'Mandatory tenant intimation in Ahmedabad, Surat, Vadodara, and Rajkot via Gujarat Police Citizen First portal.',
    policeVerificationMandatory: true,
    policePortalHint: 'Gujarat Police Citizen First Portal / App',
    societyAndCivicNotes: 'Check Torrent Power / UGVCL / DGVCL consumer number, Adani/Gujarat Gas PNG transfer, and cooperative society NOC requirements.',
    vehicleRtoNote: 'Out-of-state vehicles kept >12 months require Gujarat RTO re-registration & road tax (verify Parivahan).',
    localEmergencyHint: 'National Emergency 112 · Ambulance 108 · Fire 101',
    source: 'Gujarat Police Citizen First & Transport Advisories (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
  {
    state: 'West Bengal',
    tenantPoliceVerification: 'Required in Kolkata Police and Bidhannagar Police jurisdictions — submit tenant profile form online or at the local police station.',
    policeVerificationMandatory: true,
    policePortalHint: 'Kolkata Police / WB Police Citizen Portal',
    societyAndCivicNotes: 'Verify CESC/WBSEDCL consumer ID, apartment association move-in clearance, and municipal waste timings.',
    vehicleRtoNote: 'Out-of-state vehicles kept >12 months require WB RTO re-registration & road tax (verify Parivahan).',
    localEmergencyHint: 'National Emergency 112 · Kolkata Police 100 · Ambulance 102/108',
    source: 'Kolkata Police & WB Transport Advisories (verify)',
    lastVerified: '2026-04-01',
    verify: true,
  },
];

export const DEFAULT_REFERENCE_DATA: ReferenceDataConfig = {
  verificationNotice:
    'Tax Year 2026-27 (FY 2026-27) · Income-tax Act, 2025 framework — verify with the Income Tax Department (incometaxindia.gov.in)',
  taxFramework: DEFAULT_TAX_FRAMEWORK_REFERENCE,
  hraCityClassification: DEFAULT_HRA_CITY_CLASSIFICATION,
  statePayrollDeductions: DEFAULT_STATE_PAYROLL_DEDUCTIONS,
  stateStampDutyRegistration: DEFAULT_STATE_STAMP_DUTY_REFERENCE,
  stateLocalRules: DEFAULT_STATE_LOCAL_RULES,
  exitSettlement: DEFAULT_EXIT_SETTLEMENT_REFERENCE,
  relocationReferenceTables: DEFAULT_RELOCATION_REFERENCE_TABLES,
  taxSlabs: [
    // FY 2025-26 (Union Budget 2025)
    { fy: '2025-26', regime: 'new', minIncome: 0, maxIncome: 400000, ratePct: 0 },
    { fy: '2025-26', regime: 'new', minIncome: 400000, maxIncome: 800000, ratePct: 5 },
    { fy: '2025-26', regime: 'new', minIncome: 800000, maxIncome: 1200000, ratePct: 10 },
    { fy: '2025-26', regime: 'new', minIncome: 1200000, maxIncome: 1600000, ratePct: 15 },
    { fy: '2025-26', regime: 'new', minIncome: 1600000, maxIncome: 2000000, ratePct: 20 },
    { fy: '2025-26', regime: 'new', minIncome: 2000000, maxIncome: 2400000, ratePct: 25 },
    { fy: '2025-26', regime: 'new', minIncome: 2400000, maxIncome: null, ratePct: 30 },
    { fy: '2025-26', regime: 'old', minIncome: 0, maxIncome: 250000, ratePct: 0 },
    { fy: '2025-26', regime: 'old', minIncome: 250000, maxIncome: 500000, ratePct: 5 },
    { fy: '2025-26', regime: 'old', minIncome: 500000, maxIncome: 1000000, ratePct: 20 },
    { fy: '2025-26', regime: 'old', minIncome: 1000000, maxIncome: null, ratePct: 30 },
    // FY 2026-27 (Income-tax Act, 2025 — verify with the Income Tax Department)
    { fy: '2026-27', regime: 'new', minIncome: 0, maxIncome: 400000, ratePct: 0 },
    { fy: '2026-27', regime: 'new', minIncome: 400000, maxIncome: 800000, ratePct: 5 },
    { fy: '2026-27', regime: 'new', minIncome: 800000, maxIncome: 1200000, ratePct: 10 },
    { fy: '2026-27', regime: 'new', minIncome: 1200000, maxIncome: 1600000, ratePct: 15 },
    { fy: '2026-27', regime: 'new', minIncome: 1600000, maxIncome: 2000000, ratePct: 20 },
    { fy: '2026-27', regime: 'new', minIncome: 2000000, maxIncome: 2400000, ratePct: 25 },
    { fy: '2026-27', regime: 'new', minIncome: 2400000, maxIncome: null, ratePct: 30 },
    { fy: '2026-27', regime: 'old', minIncome: 0, maxIncome: 250000, ratePct: 0 },
    { fy: '2026-27', regime: 'old', minIncome: 250000, maxIncome: 500000, ratePct: 5 },
    { fy: '2026-27', regime: 'old', minIncome: 500000, maxIncome: 1000000, ratePct: 20 },
    { fy: '2026-27', regime: 'old', minIncome: 1000000, maxIncome: null, ratePct: 30 },
  ],
  surchargeSlabs: DEFAULT_SURCHARGE_SLABS,
  cessAndRebate: {
    fy: '2026-27',
    defaultRegime: 'new',
    healthEducationCessPct: 4,
    newRegime87ALimit: 1200000,
    newRegimeMaxRebate: 60000,
    oldRegime87ALimit: 500000,
    oldRegimeMaxRebate: 12500,
    standardDeductionNew: 75000,
    standardDeductionOld: 50000,
    cap80C: 150000,
    cap80CCD1B: 50000,
    capHomeLoan24b: 200000,
    source: 'Income Tax Department (incometaxindia.gov.in) · Income-tax Act, 2025',
    lastVerified: '2026-04-01',
  },
  gstRates: [
    { ratePct: 0, category: 'Exempt / Essential Goods', hsnSacExamples: '0401, 1001', defaultActive: true },
    { ratePct: 5, category: 'Transport & Basic Inputs', hsnSacExamples: '9964, 8501', defaultActive: true },
    { ratePct: 12, category: 'Processed Goods & Work Contracts', hsnSacExamples: '8471, 9954', defaultActive: true },
    { ratePct: 18, category: 'IT Consulting, SaaS & Cloud Architecture', hsnSacExamples: '998313, 998314, 998315', defaultActive: true },
    { ratePct: 28, category: 'Luxury & High-Tariff Hardware', hsnSacExamples: '8528, 8703', defaultActive: true },
  ],
  cloudPricing: [
    { provider: 'AWS', sku: 't3.medium (ap-south-1)', vcpu: 2, ramGb: 4, monthlyUsd: 33.8, monthlyInr: 2840 },
    { provider: 'AWS', sku: 'm6i.large (ap-south-1)', vcpu: 2, ramGb: 8, monthlyUsd: 76.5, monthlyInr: 6425 },
    { provider: 'GCP', sku: 'e2-standard-2 (asia-south1)', vcpu: 2, ramGb: 8, monthlyUsd: 54.2, monthlyInr: 4550 },
    { provider: 'Azure', sku: 'B2s (centralindia)', vcpu: 2, ramGb: 4, monthlyUsd: 34.9, monthlyInr: 2930 },
    { provider: 'Homelab', sku: 'Proxmox Node KVM (Self-Hosted)', vcpu: 4, ramGb: 16, monthlyUsd: 8.5, monthlyInr: 715 },
  ],
  patternLibraries: {
    secretPatterns: [
      { id: 'aws-akid', name: 'AWS Access Key ID', regex: 'AKIA[0-9A-Z]{16}', severity: 'critical', enabled: true },
      { id: 'gh-pat', name: 'GitHub Personal Access Token', regex: 'gh[pousr]_[A-Za-z0-9_]{36,255}', severity: 'critical', enabled: true },
      { id: 'priv-key', name: 'PEM Private Key Header', regex: '-----BEGIN (RSA|EC|OPENSSH|PRIVATE) KEY-----', severity: 'critical', enabled: true },
      { id: 'slack-tok', name: 'Slack Bot/Webhook Token', regex: 'xox[baprs]-[0-9A-Za-z-]{10,48}', severity: 'high', enabled: true },
      { id: 'pg-uri', name: 'Postgres Connection URI with Password', regex: 'postgres(?:ql)?:\\/\\/[^:\\s]+:[^@\\s]+@[^\\s]+', severity: 'critical', enabled: true },
    ],
    phishingPatterns: [
      { id: 'tld-zip', indicator: '.zip / .mov executable TLD', type: 'tld', weight: 35, enabled: true },
      { id: 'tld-top', indicator: '.top / .xyz / .click high-abuse TLD', type: 'tld', weight: 25, enabled: true },
      { id: 'kw-kyc', indicator: 'Urgent PAN / Aadhaar / KYC suspension notice', type: 'keyword', weight: 30, enabled: true },
      { id: 'hdr-dmarc', indicator: 'DMARC fail or Reply-To domain mismatch', type: 'header', weight: 40, enabled: true },
    ],
  },
  changeHistory: [
    {
      id: 'seed-initial',
      section: 'all',
      actor: 'system',
      summary: 'Initialized FY 2025-26 & FY 2026-27 Indian tax slabs (verify with the Income Tax Department), GST SAC codes, cloud SKUs, and security pattern libraries.',
      changedAt: '2026-04-01T00:00:00.000Z',
    },
  ],
};
