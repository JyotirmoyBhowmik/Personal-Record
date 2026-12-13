/**
 * Relocation Reference Data Library (India-only, admin-editable at /admin/reference-data).
 *
 * Every row carries:
 *  - source_url: verified official government or regulator HTTPS URL, or '' when unverified
 *  - last_verified: ISO YYYY-MM-DD date of last verification
 *  - status: 'verified' | 'unverified'
 *
 * Rows older than 90 days display a stale warning in both /admin and Relocation views.
 * Never invent URLs: only official Indian government / statutory regulator domains are permitted.
 */

export type ReferenceVerificationStatus = 'verified' | 'unverified';

export interface ReferenceRowMeta {
  id: string;
  source_url: string;
  last_verified: string; // YYYY-MM-DD
  status: ReferenceVerificationStatus;
  notes?: string;
}

export interface StatutoryClockRow extends ReferenceRowMeta {
  ruleName: string;
  statute: string;
  timelineValue: string;
  companyPolicyContrast: string;
}

export interface GratuityRuleRow extends ReferenceRowMeta {
  parameter: string;
  ruleValue: string;
  citation: string;
}

export interface HraCityRow extends ReferenceRowMeta {
  city: string;
  state: string;
  ratePct: 50 | 40;
  effectiveFrom: string;
  aliases: string;
}

export interface StateRelocationDataRow extends ReferenceRowMeta {
  state: string;
  professionalTax: string;
  stampDutyRegistration: string;
  tenancyNotes: string;
  policeRegistration: string;
  vehicleReregistrationTimeline: string;
}

export interface TaxFormByYearRow extends ReferenceRowMeta {
  taxYear: string;
  actFramework: string;
  formPurpose: string;
  formName: string;
}

export interface PfUanStepRow extends ReferenceRowMeta {
  stepOrder: number;
  stepTitle: string;
  portalAction: string;
  pitfallToAvoid: string;
}

export interface AadhaarKycStepRow extends ReferenceRowMeta {
  stepOrder: number;
  entity: string;
  proofRequired: string;
  updateChannel: string;
  expectedTimeline: string;
}

export interface RelocationReferenceTables {
  statutoryClocks: StatutoryClockRow[];
  gratuityRules: GratuityRuleRow[];
  hraCities: HraCityRow[];
  stateData: StateRelocationDataRow[];
  taxFormsByYear: TaxFormByYearRow[];
  pfUanSteps: PfUanStepRow[];
  aadhaarKycSteps: AadhaarKycStepRow[];
}

export const REFERENCE_STALE_DAYS = 90;

export const ALLOWED_OFFICIAL_GOV_DOMAINS: readonly string[] = [
  'epfindia.gov.in',
  'uidai.gov.in',
  'incometax.gov.in',
  'incometaxindia.gov.in',
  'parivahan.gov.in',
  'passportindia.gov.in',
  'voters.eci.gov.in',
  'eci.gov.in',
  'digilocker.gov.in',
  'indiapost.gov.in',
  'nhai.gov.in',
  'rbi.org.in',
  'irdai.gov.in',
  'pfrda.org.in',
  'sebi.gov.in',
  'labour.gov.in',
  'mca.gov.in',
  'india.gov.in',
  'mohfw.gov.in',
  'education.gov.in',
];

/**
 * Validates that any non-empty reference or template official URL uses HTTPS and belongs
 * strictly to an official Indian government or statutory regulator domain.
 * Blank URLs are always allowed (required whenever a link has not been directly verified).
 */
export function validateOfficialGovernmentUrl(
  rawUrl: string | null | undefined,
): { ok: boolean; normalizedUrl: string; reason?: string } {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) {
    return { ok: true, normalizedUrl: '' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      normalizedUrl: trimmed,
      reason: 'URL must be a valid https:// address or left blank.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      normalizedUrl: trimmed,
      reason: 'Only https:// URLs are permitted for official links.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  const matchesAllowlist = ALLOWED_OFFICIAL_GOV_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
  const matchesGovNic = host.endsWith('.gov.in') || host.endsWith('.nic.in');

  if (!matchesAllowlist && !matchesGovNic) {
    return {
      ok: false,
      normalizedUrl: trimmed,
      reason: `Domain "${host}" is not an official Indian government or statutory regulator domain. Leave blank until verified on an official portal.`,
    };
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}

/**
 * Returns whether a reference row's last_verified date is older than thresholdDays (default 90).
 */
export function isReferenceRowStale(
  lastVerified: string | null | undefined,
  todayIso: string = new Date().toISOString().slice(0, 10),
  thresholdDays: number = REFERENCE_STALE_DAYS,
): { stale: boolean; ageDays: number | null } {
  if (!lastVerified || !/^\d{4}-\d{2}-\d{2}$/.test(lastVerified)) {
    return { stale: true, ageDays: null };
  }
  const verifiedMs = Date.parse(`${lastVerified}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(verifiedMs) || Number.isNaN(todayMs)) {
    return { stale: true, ageDays: null };
  }
  const ageDays = Math.floor((todayMs - verifiedMs) / (24 * 60 * 60 * 1000));
  return { stale: ageDays > thresholdDays, ageDays };
}

const VERIFIED_DATE = '2026-12-13';
const NEEDS_VERIFY_DATE = '2026-04-01';

export const DEFAULT_RELOCATION_REFERENCE_TABLES: RelocationReferenceTables = {
  statutoryClocks: [
    {
      id: 'clock-wages-2d',
      ruleName: 'Final Wages Settlement Clock',
      statute: 'Code on Wages, 2019 — Section 17(2)',
      timelineValue: '2 working days after last working day / resignation',
      companyPolicyContrast:
        'Many Indian employers still quote 30–45 days in HR exit policies for full F&F processing; track both the 2-working-day statutory benchmark and your employer policy date.',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify state-level Labour Code rules notification and applicability for your establishment.',
    },
    {
      id: 'clock-gratuity-30d',
      ruleName: 'Gratuity Payment Clock',
      statute: 'Payment of Gratuity Act, 1972 s.7(3) / Code on Social Security, 2020',
      timelineValue: '30 calendar days from date gratuity becomes payable',
      companyPolicyContrast:
        'Simple interest applies if the employer delays beyond 30 days without statutory exemption or employee fault.',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify current Ministry of Labour notification for your employment category.',
    },
    {
      id: 'clock-epf-doe',
      ruleName: 'EPF Date of Exit (DOE) Marking Window',
      statute: 'EPFO Member Portal Operational Rule',
      timelineValue: 'Employer can update after last ECR; employee can self-mark 2 months after last contribution',
      companyPolicyContrast:
        'Ask payroll to mark DOE within 30 days of your last working day so Form 13 transfer is not delayed.',
      source_url: 'https://unifiedportal-mem.epfindia.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
      notes: 'EPFO Unified Member Portal URL verified.',
    },
  ],

  gratuityRules: [
    {
      id: 'grat-formula',
      parameter: 'Standard Gratuity Formula',
      ruleValue: '(15 / 26) × Last Drawn Monthly Wages (Basic + DA) × Completed Years of Service',
      citation: 'Payment of Gratuity Act, 1972 s.4(2) / Code on Social Security, 2020',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Six-month rounding: service above 6 months in the last year is rounded up to the next full year.',
    },
    {
      id: 'grat-cap',
      parameter: 'Statutory Gratuity Cap (Private / Non-Govt)',
      ruleValue: '₹20,00,000 (₹20 lakh)',
      citation: 'Payment of Gratuity (Amendment) Notification / Income-tax exemption cap',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify whether any higher statutory cap or employer-specific uncapped gratuity policy applies.',
    },
    {
      id: 'grat-service',
      parameter: 'Minimum Continuous Service',
      ruleValue: '5 years for regular employees (4y 240d rule in practice); 1 year pro-rata for fixed-term employees',
      citation: 'Payment of Gratuity Act, 1972 / Code on Social Security, 2020',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'For intra-group legal-entity transfer, obtain written gratuity continuity confirmation before signing.',
    },
    {
      id: 'grat-wage-50',
      parameter: '50% Wages Definition Check',
      ruleValue: 'If excluded allowances exceed 50% of total remuneration, excess is added back to Wages',
      citation: 'Code on Wages, 2019 / Code on Social Security, 2020 wage definition',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Check your CTC structure with HR to see how Basic + DA compares to 50% of gross pay.',
    },
  ],

  hraCities: [
    {
      id: 'hra-delhi',
      city: 'Delhi',
      state: 'Delhi',
      ratePct: 50,
      effectiveFrom: '2026-04-01',
      aliases: 'New Delhi, Delhi NCT',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify final CBDT Income-tax Rules, 2026 notification for expanded 8-city 50% HRA list.',
    },
    {
      id: 'hra-mumbai',
      city: 'Mumbai',
      state: 'Maharashtra',
      ratePct: 50,
      effectiveFrom: '2026-04-01',
      aliases: 'Greater Mumbai, Mumbai Suburban',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Traditional 50% metro city; confirm Navi Mumbai / Thane municipal boundary with payroll.',
    },
    {
      id: 'hra-kolkata',
      city: 'Kolkata',
      state: 'West Bengal',
      ratePct: 50,
      effectiveFrom: '2026-04-01',
      aliases: 'Calcutta',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Traditional 50% metro city.',
    },
    {
      id: 'hra-chennai',
      city: 'Chennai',
      state: 'Tamil Nadu',
      ratePct: 50,
      effectiveFrom: '2026-04-01',
      aliases: 'Madras',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Traditional 50% metro city.',
    },
    {
      id: 'hra-bengaluru',
      city: 'Bengaluru',
      state: 'Karnataka',
      ratePct: 50,
      effectiveFrom: '2026-04-01',
      aliases: 'Bangalore, Bengaluru Urban',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify final CBDT notification confirming Bengaluru at 50% from 1 April 2026.',
    },
    {
      id: 'hra-hyderabad',
      city: 'Hyderabad',
      state: 'Telangana',
      ratePct: 50,
      effectiveFrom: '2026-04-01',
      aliases: 'Secunderabad',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify final CBDT notification confirming Hyderabad at 50% from 1 April 2026.',
    },
    {
      id: 'hra-pune',
      city: 'Pune',
      state: 'Maharashtra',
      ratePct: 50,
      effectiveFrom: '2026-04-01',
      aliases: 'Pimpri-Chinchwad, Pune City',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify final CBDT notification confirming Pune at 50% from 1 April 2026.',
    },
    {
      id: 'hra-ahmedabad',
      city: 'Ahmedabad',
      state: 'Gujarat',
      ratePct: 50,
      effectiveFrom: '2026-04-01',
      aliases: 'Amdavad',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify final CBDT notification confirming Ahmedabad at 50% from 1 April 2026.',
    },
    {
      id: 'hra-other',
      city: 'All Other Indian Cities (Non-Metro)',
      state: 'All Other States / UTs',
      ratePct: 40,
      effectiveFrom: '2026-04-01',
      aliases: 'Gurugram, Noida, Kochi, Jaipur, Chandigarh, etc.',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: '40% of Basic + DA for HRA exemption under Old Regime; also disclose landlord PAN (>₹1L/yr) and relationship.',
    },
  ],

  stateData: [
    {
      id: 'state-mh',
      state: 'Maharashtra',
      professionalTax: '₹200/mo (₹300 in Feb); ₹2,500/yr cap above exemption threshold',
      stampDutyRegistration: 'Online e-Registration Leave & Licence (0.25% stamp duty + ₹1,000 urban reg fee — verify current IGR Maharashtra schedule)',
      tenancyNotes: 'Registered Leave & Licence agreement is standard across Mumbai & Pune; typically 11–24 months with 2–6 months deposit.',
      policeRegistration: 'Mandatory online tenant intimation (Mumbai Police / Pune Police Citizen Portal) before or upon move-in.',
      vehicleReregistrationTimeline: 'Re-register within 12 months of interstate move & pay MH road tax (verify Parivahan).',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify latest Maharashtra PT gender exemption, IGR stamp duty, and local police portal URL.',
    },
    {
      id: 'state-ka',
      state: 'Karnataka',
      professionalTax: '₹200/mo for salary ≥ ₹25,000/mo (₹2,400/yr — verify Feb adjustment)',
      stampDutyRegistration: 'e-Stamp paper via Kaveri 2.0 / SHCIL; agreements >11 months require sub-registrar registration.',
      tenancyNotes: 'Bengaluru deposits commonly range 4–10 months (negotiable); clarify painting/deduction clause in writing.',
      policeRegistration: 'Recommended/required in Bengaluru Police jurisdictions; check society & local station rules.',
      vehicleReregistrationTimeline: 'Strict enforcement for out-of-state vehicles; re-register & pay KA life-time road tax within 12 months (verify Parivahan).',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
    },
    {
      id: 'state-tn',
      state: 'Tamil Nadu',
      professionalTax: 'Half-yearly slab up to ₹1,250 per half-year (₹2,500/yr cap)',
      stampDutyRegistration: 'TNRRRLT Act tenancy registration mandatory on Tamil Nadu tenancy portal alongside stamp duty.',
      tenancyNotes: 'Chennai deposits typically 6–10 months; tenancy agreement must be registered with Rent Authority.',
      policeRegistration: 'Tamil Nadu Police CCTNS tenant verification recommended / required by many apartments.',
      vehicleReregistrationTimeline: 'Re-register within 12 months & pay TN road tax with origin RTO Form 28 NOC.',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
    },
    {
      id: 'state-ts',
      state: 'Telangana',
      professionalTax: '₹200/mo for salary above ₹20,000/mo (₹2,400/yr)',
      stampDutyRegistration: 'e-Stamp / franking; registration mandatory for leases ≥12 months via IGRS Telangana.',
      tenancyNotes: 'Hyderabad deposits typically 2–3 months; verify GHMC/society move-in NOC & water charges.',
      policeRegistration: 'Hyderabad / Cyberabad / Rachakonda Police HawkEye / online tenant verification.',
      vehicleReregistrationTimeline: 'Re-register within 12 months via Telangana Transport / Parivahan with Form 28 NOC.',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
    },
    {
      id: 'state-dl',
      state: 'Delhi',
      professionalTax: '₹0 (No Professional Tax levied in NCT of Delhi)',
      stampDutyRegistration: 'SHCIL e-Stamp; 11-month notarised or registered lease (2% avg annual rent for 1–5 yr registered leases — verify).',
      tenancyNotes: '1–2 months security deposit typical; check BSES/TPDDL meter & IGL PNG gas transfer.',
      policeRegistration: 'Mandatory Delhi Police online tenant verification (Shanti Sewa Nyaya / Citizen Services).',
      vehicleReregistrationTimeline: '12-month interstate rule PLUS strict NCR end-of-life ban: 10 yrs diesel / 15 yrs petrol.',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
    },
    {
      id: 'state-hr',
      state: 'Haryana',
      professionalTax: '₹0 (No state Professional Tax)',
      stampDutyRegistration: 'e-Gras Haryana e-Stamp; registration required for leases exceeding 11 months.',
      tenancyNotes: 'Gurugram/Faridabad: verify prepaid dual-meter (grid + DG backup) tariff & RWA move-in deposit.',
      policeRegistration: 'Mandatory HarSamay Haryana Police tenant verification.',
      vehicleReregistrationTimeline: '12-month interstate rule PLUS NCR 10-yr diesel / 15-yr petrol age restrictions.',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
    },
    {
      id: 'state-up',
      state: 'Uttar Pradesh',
      professionalTax: '₹0 (No state Professional Tax)',
      stampDutyRegistration: 'SHCIL e-Stamp / IGRS UP; registration required for leases >11 months.',
      tenancyNotes: 'Noida/Greater Noida/Ghaziabad: verify AOA move-in NOC, prepaid electricity + DG rates, and IGL transfer.',
      policeRegistration: 'Mandatory UP Police UPCOP app/portal tenant verification.',
      vehicleReregistrationTimeline: '12-month interstate rule PLUS NCR vehicle age rules in Gautam Buddha Nagar & Ghaziabad.',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
    },
    {
      id: 'state-gj',
      state: 'Gujarat',
      professionalTax: '₹200/mo for salary ≥ ₹12,000/mo (₹2,400/yr cap)',
      stampDutyRegistration: 'e-Stamping / notarised 11-month leave & licence or sub-registrar registration for ≥12 months.',
      tenancyNotes: 'Ahmedabad/Surat: check cooperative society NOC & Torrent/Adani Gas transfer rules.',
      policeRegistration: 'Mandatory tenant intimation via Gujarat Police Citizen First portal.',
      vehicleReregistrationTimeline: 'Re-register within 12 months & pay Gujarat road tax (verify Parivahan).',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
    },
    {
      id: 'state-wb',
      state: 'West Bengal',
      professionalTax: 'Up to ₹200/mo (₹2,400/yr; slab-based above ₹10,000/mo)',
      stampDutyRegistration: 'WB e-Stamp / GRIPS; registration mandatory for leases ≥12 months.',
      tenancyNotes: 'Kolkata/Salt Lake/New Town: verify CESC/WBSEDCL consumer ID & society NOC.',
      policeRegistration: 'Required in Kolkata Police & Bidhannagar Police jurisdictions (tenant profile form).',
      vehicleReregistrationTimeline: 'Re-register within 12 months via WB Transport / Parivahan.',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
    },
    {
      id: 'state-kl',
      state: 'Kerala',
      professionalTax: 'Half-yearly municipal slab up to ₹1,250 per half-year (₹2,500/yr cap)',
      stampDutyRegistration: 'Kerala e-Stamp / Pearl portal; registration required for leases ≥12 months.',
      tenancyNotes: 'Kochi/Thiruvananthapuram: check KSEB billing cycle & apartment association bylaws.',
      policeRegistration: 'Kerala Police Pol-App / local station tenant intimation where applicable.',
      vehicleReregistrationTimeline: 'Re-register within 12 months via Kerala MVD / Parivahan.',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
    },
  ],

  taxFormsByYear: [
    {
      id: 'form-fy2526-16',
      taxYear: 'FY 2025-26 (AY 2026-27)',
      actFramework: 'Income-tax Act, 1961',
      formPurpose: 'Annual Salary TDS Certificate from each employer',
      formName: 'Form 16 (Part A & Part B)',
      source_url: 'https://www.incometax.gov.in/iec/foportal/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
      notes: 'Collect from both old and new employer if you switch jobs mid-year.',
    },
    {
      id: 'form-fy2526-12b',
      taxYear: 'FY 2025-26 (AY 2026-27)',
      actFramework: 'Income-tax Act, 1961',
      formPurpose: 'Previous-employer salary & TDS declaration to new employer',
      formName: 'Form 12B (Rule 26A)',
      source_url: 'https://www.incometax.gov.in/iec/foportal/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
      notes: 'Prevents double slab benefit and surprise advance tax / interest at year-end.',
    },
    {
      id: 'form-fy2526-ais',
      taxYear: 'FY 2025-26 & FY 2026-27',
      actFramework: 'Income Tax e-Filing Portal',
      formPurpose: 'Tax credit & annual income verification',
      formName: 'Form 26AS / AIS / TIS',
      source_url: 'https://www.incometax.gov.in/iec/foportal/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
      notes: 'Reconcile F&F salary, leave encashment, and TDS deposited by both employers.',
    },
    {
      id: 'form-fy2627-salary-cert',
      taxYear: 'Tax Year 2026-27 (FY 2026-27)',
      actFramework: 'Income-tax Act, 2025 (effective 1 April 2026)',
      formPurpose: 'Annual Salary TDS Certificate & Previous-Employer Salary Statement',
      formName: 'Notified Income-tax Rules, 2026 equivalent of Form 16 / Form 12B (verify exact notified form numbers)',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Left unverified until CBDT notifies final renumbered forms under the Income-tax Act, 2025.',
    },
    {
      id: 'form-fy2627-itr',
      taxYear: 'Tax Year 2026-27 (FY 2026-27)',
      actFramework: 'Income-tax Act, 2025 (effective 1 April 2026)',
      formPurpose: 'Salaried Individual Return Filing',
      formName: 'ITR-1 / ITR-2 equivalent (verify notified Tax Year 2026-27 return forms)',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify final notified ITR schema and HRA landlord-relationship disclosure schedule on incometax.gov.in.',
    },
  ],

  pfUanSteps: [
    {
      id: 'pf-1-kyc',
      stepOrder: 1,
      stepTitle: 'Verify UAN, Aadhaar, PAN & Bank KYC before resignation',
      portalAction: 'Log in to EPFO Unified Member Portal → Manage → KYC and confirm Aadhaar, PAN, and Bank IFSC are digitally approved.',
      pitfallToAvoid: 'Name or DOB mismatch between Aadhaar, PAN, and UAN blocks online transfer later.',
      source_url: 'https://unifiedportal-mem.epfindia.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'pf-2-trust',
      stepOrder: 2,
      stepTitle: 'Check if old or new employer uses an Exempted PF Trust',
      portalAction: 'Check your payslip or Member Passbook to see if PF is managed by EPFO (unexempted) or a private Exempted Trust.',
      pitfallToAvoid: 'Exempted Trusts require Annexure K from the old trust; auto-transfer may not run automatically.',
      source_url: 'https://unifiedportal-mem.epfindia.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'pf-3-doe',
      stepOrder: 3,
      stepTitle: 'Confirm Date of Exit (DOE) is marked after last ECR',
      portalAction: 'Check View → Service History on EPFO Unified Member Portal after your final salary ECR is filed.',
      pitfallToAvoid: 'Missing DOE stops Form 13 transfer; you can self-mark DOE 2 months after last contribution if HR delays.',
      source_url: 'https://unifiedportal-mem.epfindia.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'pf-4-same-uan',
      stepOrder: 4,
      stepTitle: 'Share your existing UAN with the new employer (never create a second UAN)',
      portalAction: 'Submit Form 11 to the new employer with your existing UAN (store only last 4 digits in notes here).',
      pitfallToAvoid: 'Duplicate UANs split service history and require a slow EPFO merge request.',
      source_url: 'https://unifiedportal-mem.epfindia.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'pf-5-form13',
      stepOrder: 5,
      stepTitle: 'Submit Form 13 online transfer (do not withdraw EPF)',
      portalAction: 'Online Services → One Member – One EPF Account (Transfer Request) → attest via present or previous employer.',
      pitfallToAvoid: 'Withdrawing EPF before 5 continuous years makes the payout taxable and breaks compounding and EPS service.',
      source_url: 'https://unifiedportal-mem.epfindia.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'pf-6-passbook',
      stepOrder: 6,
      stepTitle: 'Verify transferred balance & EPS service history in Passbook',
      portalAction: 'Check EPFO Member Passbook and Service History after claim settles to confirm both EPF balance and EPS years moved.',
      pitfallToAvoid: 'Always save the settled Form 13 PDF and Annexure K in Vault for future pension verification.',
      source_url: 'https://unifiedportal-mem.epfindia.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
  ],

  aadhaarKycSteps: [
    {
      id: 'kyc-1-aadhaar',
      stepOrder: 1,
      entity: 'Aadhaar (UIDAI — Update First)',
      proofRequired: 'Registered rent agreement, utility bill (<3 months), bank passbook, or employer certificate',
      updateChannel: 'myAadhaar Online Portal (Document Update / Address Update) with OTP',
      expectedTimeline: '7–30 days',
      source_url: 'https://myaadhaar.uidai.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
      notes: 'Update Aadhaar first because banks, DigiLocker, LPG, and telecoms pull address from Aadhaar eKYC.',
    },
    {
      id: 'kyc-2-digilocker',
      stepOrder: 2,
      entity: 'DigiLocker Refresh',
      proofRequired: 'Updated Aadhaar / DL / RC',
      updateChannel: 'DigiLocker app/web → Refresh Issued Documents',
      expectedTimeline: 'Instant after source updates',
      source_url: 'https://www.digilocker.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'kyc-3-itportal',
      stepOrder: 3,
      entity: 'Income Tax e-Filing Profile',
      proofRequired: 'New address & updated bank account pre-validation',
      updateChannel: 'Income Tax e-Filing Portal → My Profile → Contact Details',
      expectedTimeline: 'Instant',
      source_url: 'https://www.incometax.gov.in/iec/foportal/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'kyc-4-bank',
      stepOrder: 4,
      entity: 'Bank Accounts, Debit/Credit Cards & CKYC',
      proofRequired: 'Updated Aadhaar or registered rent agreement (OVD)',
      updateChannel: 'Netbanking / Mobile Banking KYC update or nearest home/destination branch (RBI KYC Master Direction)',
      expectedTimeline: '2–7 working days',
      source_url: 'https://www.rbi.org.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
      notes: 'Regulator homepage verified; follow your specific bank app for branch transfer & cheque book delivery.',
    },
    {
      id: 'kyc-5-insurance',
      stepOrder: 5,
      entity: 'Health, Life & Motor Insurance Policies',
      proofRequired: 'Updated Aadhaar / address proof & new city pin code',
      updateChannel: 'Insurer policyholder portal / support ticket (IRDAI regulated)',
      expectedTimeline: '3–10 working days',
      source_url: 'https://irdai.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
      notes: 'Health insurance zone (Zone 1/2/3) may change when moving to/from metros — confirm copay impact.',
    },
    {
      id: 'kyc-6-demat',
      stepOrder: 6,
      entity: 'Mutual Funds, Demat & KRA KYC',
      proofRequired: 'Updated Aadhaar via DigiLocker / KRA modification',
      updateChannel: 'Broker / AMC / KRA modification (SEBI regulated)',
      expectedTimeline: '5–10 working days',
      source_url: 'https://www.sebi.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'kyc-7-nps',
      stepOrder: 7,
      entity: 'NPS (PRAN Profile & Corporate Shifting)',
      proofRequired: 'Aadhaar eKYC / Form ISS-1 for Corporate-to-Corporate shift',
      updateChannel: 'PFRDA-regulated CRA portal (Protean / KFintech) or new employer HR',
      expectedTimeline: '7–15 working days',
      source_url: 'https://pfrda.org.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
      notes: 'PFRDA regulator URL verified; use your PRAN CRA portal for actual form submission.',
    },
    {
      id: 'kyc-8-parivahan',
      stepOrder: 8,
      entity: 'Driving Licence & Vehicle RC (Interstate RTO)',
      proofRequired: 'Updated Aadhaar, Form 28 NOC (for RC), valid PUC & insurance',
      updateChannel: 'Parivahan Sewa (Sarathi for DL, Vahan for RC) + destination RTO inspection',
      expectedTimeline: '15–45 days',
      source_url: 'https://parivahan.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'kyc-9-voter',
      stepOrder: 9,
      entity: 'Voter ID (EPIC Constituency Shift — Form 8)',
      proofRequired: 'Updated Aadhaar / rent agreement / utility bill',
      updateChannel: 'Election Commission Voters Service Portal → Form 8 (Shifting of Residence)',
      expectedTimeline: '15–45 days',
      source_url: 'https://voters.eci.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'kyc-10-passport-post-fastag',
      stepOrder: 10,
      entity: 'Passport (on renewal), India Post Redirection & FASTag',
      proofRequired: 'Aadhaar / rent agreement for Passport reissue; written request for India Post; updated RC for FASTag',
      updateChannel: 'Passport Seva (passportindia.gov.in) · India Post (indiapost.gov.in) · NHAI Rajmargyatra (rajmargyatra.nhai.gov.in)',
      expectedTimeline: '7–30 days',
      source_url: 'https://www.passportindia.gov.in/',
      last_verified: VERIFIED_DATE,
      status: 'verified',
    },
    {
      id: 'kyc-11-lpg',
      stepOrder: 11,
      entity: 'LPG Cylinder Transfer (e-SV / Termination Voucher)',
      proofRequired: 'Original Subscription Voucher (SV), DGCC book, updated address proof',
      updateChannel: 'Distributor office or OMC portal (Indane / Bharatgas / HP Gas)',
      expectedTimeline: '3–10 days',
      source_url: '',
      last_verified: NEEDS_VERIFY_DATE,
      status: 'unverified',
      notes: 'Verify your specific Oil Marketing Company portal (Indane, Bharatgas, or HP Gas) before transferring.',
    },
  ],
};

export interface ReferenceAuditSummary {
  totalRows: number;
  verifiedRows: number;
  unverifiedRows: number;
  staleRows: number;
  invalidUrls: Array<{ table: string; id: string; url: string; reason: string }>;
  unverifiedItems: Array<{ table: string; id: string; label: string; last_verified: string }>;
  staleItems: Array<{ table: string; id: string; label: string; last_verified: string; ageDays: number | null }>;
}

export function auditRelocationReferenceTables(
  tables: RelocationReferenceTables,
  todayIso: string = new Date().toISOString().slice(0, 10),
): ReferenceAuditSummary {
  const groups: Array<{
    table: string;
    rows: Array<ReferenceRowMeta & { label: string }>;
  }> = [
    {
      table: 'statutoryClocks',
      rows: tables.statutoryClocks.map((r) => ({ ...r, label: r.ruleName })),
    },
    {
      table: 'gratuityRules',
      rows: tables.gratuityRules.map((r) => ({ ...r, label: r.parameter })),
    },
    {
      table: 'hraCities',
      rows: tables.hraCities.map((r) => ({ ...r, label: `${r.city} (${r.ratePct}%)` })),
    },
    {
      table: 'stateData',
      rows: tables.stateData.map((r) => ({ ...r, label: r.state })),
    },
    {
      table: 'taxFormsByYear',
      rows: tables.taxFormsByYear.map((r) => ({ ...r, label: `${r.taxYear}: ${r.formPurpose}` })),
    },
    {
      table: 'pfUanSteps',
      rows: tables.pfUanSteps.map((r) => ({ ...r, label: `Step ${r.stepOrder}: ${r.stepTitle}` })),
    },
    {
      table: 'aadhaarKycSteps',
      rows: tables.aadhaarKycSteps.map((r) => ({ ...r, label: r.entity })),
    },
  ];

  let totalRows = 0;
  let verifiedRows = 0;
  let unverifiedRows = 0;
  let staleRows = 0;
  const invalidUrls: ReferenceAuditSummary['invalidUrls'] = [];
  const unverifiedItems: ReferenceAuditSummary['unverifiedItems'] = [];
  const staleItems: ReferenceAuditSummary['staleItems'] = [];

  for (const g of groups) {
    for (const row of g.rows) {
      totalRows += 1;
      if (row.status === 'verified') {
        verifiedRows += 1;
      } else {
        unverifiedRows += 1;
        unverifiedItems.push({
          table: g.table,
          id: row.id,
          label: row.label,
          last_verified: row.last_verified,
        });
      }

      const staleCheck = isReferenceRowStale(row.last_verified, todayIso);
      if (staleCheck.stale) {
        staleRows += 1;
        staleItems.push({
          table: g.table,
          id: row.id,
          label: row.label,
          last_verified: row.last_verified,
          ageDays: staleCheck.ageDays,
        });
      }

      const urlCheck = validateOfficialGovernmentUrl(row.source_url);
      if (!urlCheck.ok) {
        invalidUrls.push({
          table: g.table,
          id: row.id,
          url: row.source_url,
          reason: urlCheck.reason || 'Invalid official URL',
        });
      }
    }
  }

  return {
    totalRows,
    verifiedRows,
    unverifiedRows,
    staleRows,
    invalidUrls,
    unverifiedItems,
    staleItems,
  };
}
