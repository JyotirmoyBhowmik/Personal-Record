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

export interface ReferenceDataConfig {
  verificationNotice?: string;
  exitSettlement?: ExitSettlementReferenceData;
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

export const DEFAULT_REFERENCE_DATA: ReferenceDataConfig = {
  verificationNotice: 'Verify with the Income Tax Department (incometaxindia.gov.in)',
  exitSettlement: DEFAULT_EXIT_SETTLEMENT_REFERENCE,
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
    // FY 2026-27 (verify with the Income Tax Department)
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
