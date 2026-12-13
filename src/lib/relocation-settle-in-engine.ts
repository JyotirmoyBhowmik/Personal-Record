/**
 * Pure domain logic for Relocation -> Settle-in Tab (India-only, Level 2 Sensitive).
 * - ~45-entry India Address & KYC entity register
 * - Auto-create task preview generator from existing app records (insurance, cards, vehicles, investments, subscriptions)
 * - Utilities & Services, Home Network Plan, and Local Life normalizers
 * - State local rules reference lookup (never hard-coded; always flagged Verify)
 */

import {
  DEFAULT_STATE_LOCAL_RULES,
  type ReferenceDataConfig,
  type StateLocalRuleEntry,
} from './admin-types';

export type KycCategory =
  | 'identity'
  | 'banking_cards'
  | 'insurance'
  | 'investments_retirement'
  | 'vehicles_driving'
  | 'tax_employer'
  | 'utilities_telecom'
  | 'digital_delivery'
  | 'family_community'
  | 'tell_people';

export type KycStatus =
  | 'not_started'
  | 'in_progress'
  | 'submitted'
  | 'verified'
  | 'not_applicable';

export interface KycEntitySeed {
  entityKey: string;
  entityName: string;
  category: KycCategory;
  howToUpdate: string;
  proofNeeded: string;
  expectedTime: string;
  linkedModule: string | null;
  sortOrder: number;
}

export const KYC_CATEGORY_LABELS: Readonly<Record<KycCategory, string>> = {
  identity: 'Identity & Government IDs',
  banking_cards: 'Banking & Cards',
  insurance: 'Insurance Policies',
  investments_retirement: 'Investments & Retirement',
  vehicles_driving: 'Vehicles & Driving',
  tax_employer: 'Tax & Employer',
  utilities_telecom: 'Utilities & Telecom',
  digital_delivery: 'Digital, Delivery & Post',
  family_community: 'Health, School & Community',
  tell_people: 'Tell People List',
};

export const KYC_STATUS_LABELS: Readonly<Record<KycStatus, string>> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  submitted: 'Submitted',
  verified: 'Verified',
  not_applicable: 'Not applicable',
};

/**
 * 45-entry India domestic Address & KYC register.
 * Guidance only — verify portal procedures and accepted PoA lists before submission.
 */
export const DEFAULT_KYC_ENTITY_REGISTER: readonly KycEntitySeed[] = [
  // Identity & Government IDs (5)
  {
    entityKey: 'aadhaar_uidai',
    entityName: 'Aadhaar (UIDAI myAadhaar)',
    category: 'identity',
    howToUpdate: 'Update address online via myAadhaar portal (Document Update / Head of Family) or Aadhaar Seva Kendra. Update this first — it simplifies bank & KYC updates.',
    proofNeeded: 'Registered rent agreement, utility bill (<3 months), bank/credit card statement, or gas bill (verify UIDAI PoA list).',
    expectedTime: '7–30 days',
    linkedModule: 'vault',
    sortOrder: 1,
  },
  {
    entityKey: 'pan_nsdl_uti',
    entityName: 'PAN Communication Address (Protean / UTIITSL)',
    category: 'identity',
    howToUpdate: 'Submit Change/Correction request online via Protean (NSDL) or UTIITSL using Aadhaar e-KYC.',
    proofNeeded: 'Updated Aadhaar or valid address proof.',
    expectedTime: '10–15 days',
    linkedModule: 'vault',
    sortOrder: 2,
  },
  {
    entityKey: 'passport_renewal',
    entityName: 'Passport (On Renewal — Passport Seva)',
    category: 'identity',
    howToUpdate: 'Address update is optional until renewal unless needed as primary address proof; apply for Re-issue on Passport Seva.',
    proofNeeded: 'Registered rent agreement (>1 yr) or utility bill + updated Aadhaar.',
    expectedTime: '15–30 days (with police verification)',
    linkedModule: 'vault',
    sortOrder: 3,
  },
  {
    entityKey: 'driving_licence_sarathi',
    entityName: 'Driving Licence (Parivahan Sarathi)',
    category: 'identity',
    howToUpdate: 'Apply for Change of Address on Parivahan Sarathi portal (contactless Aadhaar e-KYC available in many states; verify).',
    proofNeeded: 'Updated Aadhaar / address proof + existing DL.',
    expectedTime: '7–21 days',
    linkedModule: 'vehicles',
    sortOrder: 4,
  },
  {
    entityKey: 'voter_id_eci',
    entityName: 'Voter ID / Electoral Roll (ECI Form 8)',
    category: 'identity',
    howToUpdate: 'File Form 8 (Shifting of Residence) via Voters Service Portal or Voter Helpline app.',
    proofNeeded: 'Aadhaar, utility bill, or registered rent agreement.',
    expectedTime: '15–45 days (subject to BLO verification)',
    linkedModule: 'vault',
    sortOrder: 5,
  },

  // Banking & Cards (6)
  {
    entityKey: 'bank_primary_salary',
    entityName: 'Primary Salary Bank Account',
    category: 'banking_cards',
    howToUpdate: 'Update communication address via netbanking/mobile app (Aadhaar OTP e-KYC) or home branch visit; optionally transfer home branch.',
    proofNeeded: 'Updated Aadhaar / DigiLocker / rent agreement.',
    expectedTime: '2–5 working days',
    linkedModule: 'income-payslips',
    sortOrder: 6,
  },
  {
    entityKey: 'bank_secondary_savings',
    entityName: 'Secondary Savings Bank Account(s)',
    category: 'banking_cards',
    howToUpdate: 'Update address in netbanking or via DigiLocker/CKYC re-KYC.',
    proofNeeded: 'Updated Aadhaar or utility bill.',
    expectedTime: '2–7 working days',
    linkedModule: 'net-worth',
    sortOrder: 7,
  },
  {
    entityKey: 'bank_joint_fd_locker',
    entityName: 'Joint / FD / RD Bank Accounts & Locker',
    category: 'banking_cards',
    howToUpdate: 'Update address for all joint holders and decide whether to surrender/relocate bank safe deposit locker.',
    proofNeeded: 'KYC PoA for primary & joint holder.',
    expectedTime: '3–7 working days',
    linkedModule: 'investments',
    sortOrder: 8,
  },
  {
    entityKey: 'debit_cards_dispatch',
    entityName: 'Debit Cards (Renewal & PIN Dispatch Address)',
    category: 'banking_cards',
    howToUpdate: 'Confirm bank account communication address synced to debit card dispatch profile so renewals do not go to old address.',
    proofNeeded: 'Synced with bank KYC.',
    expectedTime: '1–3 working days',
    linkedModule: 'card-optimizer',
    sortOrder: 9,
  },
  {
    entityKey: 'credit_cards_primary',
    entityName: 'Primary Credit Cards (Billing & Replacement Delivery)',
    category: 'banking_cards',
    howToUpdate: 'Update mailing & billing address in each issuer app/portal (HDFC, ICICI, Axis, SBI Card, Amex, etc.).',
    proofNeeded: 'Aadhaar e-KYC or DigiLocker PoA.',
    expectedTime: '3–7 working days',
    linkedModule: 'card-optimizer',
    sortOrder: 10,
  },
  {
    entityKey: 'credit_cards_secondary',
    entityName: 'Secondary / Co-Branded & Corporate Credit Cards',
    category: 'banking_cards',
    howToUpdate: 'Update address on secondary cards and close/re-issue corporate card if changing employer.',
    proofNeeded: 'Issuer KYC / HR corporate card desk.',
    expectedTime: '3–7 working days',
    linkedModule: 'card-optimizer',
    sortOrder: 11,
  },

  // Insurance (4)
  {
    entityKey: 'insurance_life_term',
    entityName: 'Term & Life Insurance Policies',
    category: 'insurance',
    howToUpdate: 'Update communication address via insurer portal or customer service email so renewal notices & policy endorsements reach you.',
    proofNeeded: 'Self-attested Aadhaar / address proof.',
    expectedTime: '3–7 working days',
    linkedModule: 'insurance',
    sortOrder: 12,
  },
  {
    entityKey: 'insurance_health',
    entityName: 'Health / Family Floater Insurance (Check City Zone)',
    category: 'insurance',
    howToUpdate: 'Update city & address in insurer portal; note that moving between Zone A/B/C cities can affect renewal premium or co-pay (verify policy wording).',
    proofNeeded: 'Updated Aadhaar / address proof.',
    expectedTime: '3–7 working days',
    linkedModule: 'insurance',
    sortOrder: 13,
  },
  {
    entityKey: 'insurance_motor',
    entityName: 'Motor Insurance (Car / Two-Wheeler)',
    category: 'insurance',
    howToUpdate: 'Request address endorsement on active motor policy (and RTO zone update if re-registering).',
    proofNeeded: 'Address proof + existing policy copy.',
    expectedTime: '2–5 working days',
    linkedModule: 'insurance',
    sortOrder: 14,
  },
  {
    entityKey: 'insurance_home_contents',
    entityName: 'Home / Tenant Contents Insurance',
    category: 'insurance',
    howToUpdate: 'Endorse risk location to the new home address (coverage is tied strictly to insured premises).',
    proofNeeded: 'New lease agreement / address proof.',
    expectedTime: '2–5 working days',
    linkedModule: 'insurance',
    sortOrder: 15,
  },

  // Investments & Retirement (5)
  {
    entityKey: 'mf_kra_ckyc',
    entityName: 'Mutual Funds & KRA / CKYC (CVL / NDML / CAMS / KFintech)',
    category: 'investments_retirement',
    howToUpdate: 'Submit KYC modification once through MF Central, CAMS/KFintech, or broker — propagates via KRA/CKYC to AMCs.',
    proofNeeded: 'Updated Aadhaar (DigiLocker e-KYC) + PAN.',
    expectedTime: '5–15 working days',
    linkedModule: 'investments',
    sortOrder: 16,
  },
  {
    entityKey: 'demat_trading_cdsl_nsdl',
    entityName: 'Demat & Trading Account (CDSL / NSDL / Broker)',
    category: 'investments_retirement',
    howToUpdate: 'Update address in broker console (Zerodha, Groww, ICICI Direct, etc.) via Aadhaar e-Sign.',
    proofNeeded: 'Updated Aadhaar + DigiLocker.',
    expectedTime: '3–7 working days',
    linkedModule: 'investments',
    sortOrder: 17,
  },
  {
    entityKey: 'epf_uan_profile',
    entityName: 'EPF & UAN Profile (EPFO Unified Portal)',
    category: 'investments_retirement',
    howToUpdate: 'Verify Aadhaar-seeded profile & initiate Form 13 PF transfer after new employer Member ID is active.',
    proofNeeded: 'Aadhaar-linked mobile OTP + UAN.',
    expectedTime: '7–20 working days (transfer)',
    linkedModule: 'relocation',
    sortOrder: 18,
  },
  {
    entityKey: 'nps_cra',
    entityName: 'NPS Tier I & II (CRA — Protean / KFintech / CAMS)',
    category: 'investments_retirement',
    howToUpdate: 'Update correspondence address online in CRA portal using Aadhaar OTP or POP-SP; shift Corporate NPS subscriber mapping if switching employer.',
    proofNeeded: 'Updated Aadhaar + PRAN (last 4 only here).',
    expectedTime: '5–10 working days',
    linkedModule: 'investments',
    sortOrder: 19,
  },
  {
    entityKey: 'ppf_ssy_post_office',
    entityName: 'PPF / SSY / Post Office Savings Account',
    category: 'investments_retirement',
    howToUpdate: 'Update KYC address and optionally submit account transfer application to a local branch.',
    proofNeeded: 'KYC PoA + passbook / account statement.',
    expectedTime: '7–15 working days',
    linkedModule: 'investments',
    sortOrder: 20,
  },

  // Vehicles & Driving (3)
  {
    entityKey: 'vehicle_rc_parivahan',
    entityName: 'Vehicle RC Address / Inter-State Transfer (Parivahan Vahan)',
    category: 'vehicles_driving',
    howToUpdate: 'File Form 33 for intra-state address change, or Form 28 (NOC) + Form 27/29/30 for inter-state re-registration within 12 months (verify state RTO rules).',
    proofNeeded: 'RC, valid insurance, PUC, Form 28 NOC (inter-state), address proof.',
    expectedTime: '15–45 days',
    linkedModule: 'vehicles',
    sortOrder: 21,
  },
  {
    entityKey: 'vehicle_puc_service',
    entityName: 'Vehicle Service Centre & Roadside Assistance Profile',
    category: 'vehicles_driving',
    howToUpdate: 'Update city & home address in OEM app / RSA membership for breakdown coverage.',
    proofNeeded: 'Self-service in app.',
    expectedTime: 'Same day',
    linkedModule: 'vehicles',
    sortOrder: 22,
  },
  {
    entityKey: 'vehicle_fastag',
    entityName: 'FASTag Profile & KYC (Issuer Bank / NHAI)',
    category: 'vehicles_driving',
    howToUpdate: 'Update address in FASTag issuer portal; if vehicle registration number changes after inter-state re-registration, update RC copy or re-issue tag.',
    proofNeeded: 'Updated RC copy (if reg changes) + KYC.',
    expectedTime: '2–5 working days',
    linkedModule: 'vehicles',
    sortOrder: 23,
  },

  // Tax & Employer (3)
  {
    entityKey: 'employer_hr_portal',
    entityName: 'New Employer HR & Payroll Portal',
    category: 'tax_employer',
    howToUpdate: 'Update residential address, work location (for state Professional Tax & HRA city tier), emergency contact, and dependants.',
    proofNeeded: 'New lease agreement / utility bill.',
    expectedTime: '1–3 working days',
    linkedModule: 'relocation',
    sortOrder: 24,
  },
  {
    entityKey: 'income_tax_portal',
    entityName: 'Income-tax e-Filing Portal Profile (incometax.gov.in)',
    category: 'tax_employer',
    howToUpdate: 'Update My Profile -> Contact Details & Address, plus verify pre-validated bank account for refunds.',
    proofNeeded: 'Self-update online (matches PAN/Aadhaar).',
    expectedTime: 'Immediate',
    linkedModule: 'tax-tds',
    sortOrder: 25,
  },
  {
    entityKey: 'ca_tax_advisor',
    entityName: 'Chartered Accountant / Tax Advisor',
    category: 'tax_employer',
    howToUpdate: 'Share new city/state, rent & landlord details (for HRA), Form 12B / Form 16 from previous employer.',
    proofNeeded: 'Summary note + Vault links.',
    expectedTime: '1–2 days',
    linkedModule: 'tax-tds',
    sortOrder: 26,
  },

  // Utilities & Telecom (5)
  {
    entityKey: 'utility_electricity',
    entityName: 'Electricity Account (Old Closure & New Registration)',
    category: 'utilities_telecom',
    howToUpdate: 'Clear final bill at old home; register consumer/CA number in DISCOM app & BBPS autopay for new home.',
    proofNeeded: 'New consumer number / meter photo.',
    expectedTime: '1–3 days',
    linkedModule: 'bills',
    sortOrder: 27,
  },
  {
    entityKey: 'utility_water_society',
    entityName: 'Water Utility & Society Maintenance Billing',
    category: 'utilities_telecom',
    howToUpdate: 'Register tenant details on society portal / municipal water app for monthly bills.',
    proofNeeded: 'Lease copy + society onboarding.',
    expectedTime: '1–5 days',
    linkedModule: 'bills',
    sortOrder: 28,
  },
  {
    entityKey: 'utility_lpg_transfer',
    entityName: 'LPG Gas Connection (Indane / HP Gas / Bharatgas)',
    category: 'utilities_telecom',
    howToUpdate: 'Submit Termination Voucher (TV) from old distributor or apply for online inter-city transfer / new connection.',
    proofNeeded: 'TV + Aadhaar + new address proof.',
    expectedTime: '3–10 days',
    linkedModule: 'kitchen',
    sortOrder: 29,
  },
  {
    entityKey: 'utility_png_piped_gas',
    entityName: 'Piped Natural Gas (IGL / MGL / Adani / GAIL)',
    category: 'utilities_telecom',
    howToUpdate: 'Close/transfer old PNG account and complete tenant registration/name-update at new home.',
    proofNeeded: 'Rent agreement + landlord NOC + KYC.',
    expectedTime: '3–7 days',
    linkedModule: 'bills',
    sortOrder: 30,
  },
  {
    entityKey: 'telecom_mobile_broadband',
    entityName: 'Mobile Postpaid/Prepaid & Home Broadband (Jio / Airtel / ACT)',
    category: 'utilities_telecom',
    howToUpdate: 'Update billing address on mobile plan; request broadband relocation or new FTTH installation.',
    proofNeeded: 'Aadhaar e-KYC / rent agreement.',
    expectedTime: '1–5 days',
    linkedModule: 'bills',
    sortOrder: 31,
  },

  // Digital, Delivery & Post (6)
  {
    entityKey: 'digital_subscriptions_ott',
    entityName: 'Streaming, OTT, News & Software Subscriptions',
    category: 'digital_delivery',
    howToUpdate: 'Update billing address/GST state where needed and cancel city-specific memberships (newspaper, local passes).',
    proofNeeded: 'Self-service in account settings.',
    expectedTime: 'Same day',
    linkedModule: 'bills',
    sortOrder: 32,
  },
  {
    entityKey: 'ecommerce_amazon_flipkart',
    entityName: 'Shopping Apps (Amazon, Flipkart, Myntra, Nykaa)',
    category: 'digital_delivery',
    howToUpdate: 'Add new address, set as Default, and remove/label old address to avoid mis-shipped packages.',
    proofNeeded: 'Self-service in apps.',
    expectedTime: 'Same day',
    linkedModule: 'kitchen',
    sortOrder: 33,
  },
  {
    entityKey: 'food_delivery_swiggy_zomato',
    entityName: 'Food Delivery Apps (Swiggy, Zomato)',
    category: 'digital_delivery',
    howToUpdate: 'Save new Home and Office pins with clear gate/tower delivery instructions.',
    proofNeeded: 'Self-service in apps.',
    expectedTime: 'Same day',
    linkedModule: null,
    sortOrder: 34,
  },
  {
    entityKey: 'grocery_quick_commerce',
    entityName: 'Quick Commerce & Groceries (Blinkit, BigBasket, Zepto, Country Delight)',
    category: 'digital_delivery',
    howToUpdate: 'Pause/cancel milk & daily subscriptions at old address; set up new delivery slot at destination.',
    proofNeeded: 'Self-service in apps.',
    expectedTime: 'Same day',
    linkedModule: 'kitchen',
    sortOrder: 35,
  },
  {
    entityKey: 'online_pharmacy_diagnostics',
    entityName: 'Pharmacy & Diagnostics Apps (Tata 1mg, PharmEasy, Apollo, Lal PathLabs)',
    category: 'digital_delivery',
    howToUpdate: 'Update default home sample-collection and medicine delivery address.',
    proofNeeded: 'Self-service in apps.',
    expectedTime: 'Same day',
    linkedModule: 'health',
    sortOrder: 36,
  },
  {
    entityKey: 'india_post_redirection',
    entityName: 'India Post Mail Redirection',
    category: 'digital_delivery',
    howToUpdate: 'Submit written mail redirection instruction at your old local Post Office (typically valid up to 3 months; verify locally).',
    proofNeeded: 'Written request + ID copy + new address.',
    expectedTime: '3–7 days',
    linkedModule: null,
    sortOrder: 37,
  },

  // Family, Health, School & Community (4)
  {
    entityKey: 'doctors_hospitals',
    entityName: 'Doctors, Clinics & Hospital Patient Portals',
    category: 'family_community',
    howToUpdate: 'Collect medical summary/prescriptions from old doctors; register with new city physician/hospital.',
    proofNeeded: 'Past prescriptions & lab reports (linked in Health).',
    expectedTime: '1–2 weeks',
    linkedModule: 'health',
    sortOrder: 38,
  },
  {
    entityKey: 'children_school',
    entityName: 'Children’s School & Bus/Transport Records',
    category: 'family_community',
    howToUpdate: 'Collect Transfer Certificate (TC), bonafide & report cards; submit new address to destination school.',
    proofNeeded: 'TC, birth certificate, Aadhaar, address proof.',
    expectedTime: '2–6 weeks',
    linkedModule: 'relocation',
    sortOrder: 39,
  },
  {
    entityKey: 'clubs_gyms_libraries',
    entityName: 'Gyms, Clubs, Co-working & Libraries',
    category: 'family_community',
    howToUpdate: 'Transfer branch (if national chain like Cult.fit) or cancel/freeze membership and return library books/RFID cards.',
    proofNeeded: 'Membership ID / email confirmation.',
    expectedTime: '1–5 days',
    linkedModule: 'bills',
    sortOrder: 40,
  },
  {
    entityKey: 'society_rwa_gate_app',
    entityName: 'New Society / RWA & Gate App (MyGate / NoBrokerHood)',
    category: 'family_community',
    howToUpdate: 'Complete tenant onboarding, vehicle sticker/RFID registration, and police verification upload if required.',
    proofNeeded: 'Lease agreement, ID proof, owner approval.',
    expectedTime: '1–3 days',
    linkedModule: 'relocation',
    sortOrder: 41,
  },

  // Tell People List (4)
  {
    entityKey: 'tell_immediate_family',
    entityName: 'Tell People: Parents & Immediate Family',
    category: 'tell_people',
    howToUpdate: 'Share new full postal address, society gate name, landmark, and local emergency contact.',
    proofNeeded: 'None',
    expectedTime: 'Same day',
    linkedModule: 'people-occasions',
    sortOrder: 42,
  },
  {
    entityKey: 'tell_friends_colleagues',
    entityName: 'Tell People: Close Friends, Mentors & Former Colleagues',
    category: 'tell_people',
    howToUpdate: 'Send a brief update with your new city, personal email/phone (if work email changed), and address for deliveries/invites.',
    proofNeeded: 'None',
    expectedTime: 'Same day',
    linkedModule: 'people-occasions',
    sortOrder: 43,
  },
  {
    entityKey: 'tell_emergency_contacts',
    entityName: 'Tell People: Emergency Contacts & Vault ICE Card',
    category: 'tell_people',
    howToUpdate: 'Update ICE contacts in Vault and designate at least one local emergency contact in the destination city.',
    proofNeeded: 'None',
    expectedTime: 'Same day',
    linkedModule: 'vault',
    sortOrder: 44,
  },
  {
    entityKey: 'tell_old_landlord_neighbours',
    entityName: 'Tell People: Old Landlord, Neighbour & Security Desk',
    category: 'tell_people',
    howToUpdate: 'Leave forwarding instructions for stray couriers/registered post for the first 60–90 days.',
    proofNeeded: 'None',
    expectedTime: 'Before move-out',
    linkedModule: 'relocation',
    sortOrder: 45,
  },
];

// ---------------------------------------------------------------------------
// Auto-create KYC tasks preview from existing records
// ---------------------------------------------------------------------------

export interface ExistingRecordsForAutoTasks {
  insurancePolicies: Array<{ id: string; insurer: string; policyType: string }>;
  creditCards: Array<{ id: string; bankName: string; cardName: string }>;
  vehicles: Array<{ id: string; name: string; vehicleType: string }>;
  investmentAccounts: Array<{ id: string; name: string; institution: string; kind: string }>;
  subscriptions: Array<{ id: string; name: string; provider: string | null; category: string }>;
}

export interface AutoKycTaskPreview {
  autoSourceKey: string;
  sourceTable: 'insurance_policies' | 'credit_cards' | 'vehicles' | 'investment_accounts' | 'subscriptions';
  sourceLabel: string;
  recordId: string;
  recordName: string;
  suggestedTitle: string;
  suggestedWhy: string;
  linkedModule: string;
  phase: number;
  alreadyExists: boolean;
}

export function buildAutoKycTaskPreviews(
  records: ExistingRecordsForAutoTasks,
  existingAutoKeys: Set<string>,
): AutoKycTaskPreview[] {
  const previews: AutoKycTaskPreview[] = [];

  for (const p of records.insurancePolicies) {
    const key = `kyc-auto:insurance_policies:${p.id}`;
    const label = `${p.insurer} (${p.policyType})`;
    previews.push({
      autoSourceKey: key,
      sourceTable: 'insurance_policies',
      sourceLabel: 'Insurance',
      recordId: p.id,
      recordName: label,
      suggestedTitle: `Update address & KYC on ${label} policy`,
      suggestedWhy: 'Keep insurer address, city zone, and renewal correspondence accurate after relocating.',
      linkedModule: 'insurance',
      phase: 7,
      alreadyExists: existingAutoKeys.has(key),
    });
  }

  for (const c of records.creditCards) {
    const key = `kyc-auto:credit_cards:${c.id}`;
    const label = `${c.bankName} ${c.cardName}`.trim();
    previews.push({
      autoSourceKey: key,
      sourceTable: 'credit_cards',
      sourceLabel: 'Cards',
      recordId: c.id,
      recordName: label,
      suggestedTitle: `Update billing & dispatch address for ${label}`,
      suggestedWhy: 'Ensure renewal cards, PINs, and statements ship to your new home.',
      linkedModule: 'card-optimizer',
      phase: 7,
      alreadyExists: existingAutoKeys.has(key),
    });
  }

  for (const v of records.vehicles) {
    const key = `kyc-auto:vehicles:${v.id}`;
    const label = `${v.name} (${v.vehicleType})`;
    previews.push({
      autoSourceKey: key,
      sourceTable: 'vehicles',
      sourceLabel: 'Vehicles',
      recordId: v.id,
      recordName: label,
      suggestedTitle: `Update RC / FASTag / motor KYC for ${label}`,
      suggestedWhy: 'Track Parivahan address update, state RTO 12-month rule, insurance zone, and FASTag KYC.',
      linkedModule: 'vehicles',
      phase: 7,
      alreadyExists: existingAutoKeys.has(key),
    });
  }

  for (const inv of records.investmentAccounts) {
    const key = `kyc-auto:investment_accounts:${inv.id}`;
    const inst = inv.institution ? ` — ${inv.institution}` : '';
    const label = `${inv.name}${inst}`;
    previews.push({
      autoSourceKey: key,
      sourceTable: 'investment_accounts',
      sourceLabel: 'Investments',
      recordId: inv.id,
      recordName: label,
      suggestedTitle: `Verify KRA / CKYC address for ${label}`,
      suggestedWhy: 'Ensure folio/demat/FD correspondence and KYC stay compliant after address change.',
      linkedModule: 'investments',
      phase: 7,
      alreadyExists: existingAutoKeys.has(key),
    });
  }

  for (const sub of records.subscriptions) {
    const key = `kyc-auto:subscriptions:${sub.id}`;
    const prov = sub.provider ? ` (${sub.provider})` : '';
    const label = `${sub.name}${prov}`;
    previews.push({
      autoSourceKey: key,
      sourceTable: 'subscriptions',
      sourceLabel: 'Bills & Subscriptions',
      recordId: sub.id,
      recordName: label,
      suggestedTitle: `Review or update address for ${label}`,
      suggestedWhy: 'Update billing address/delivery city or cancel old-city utility/membership.',
      linkedModule: 'bills',
      phase: 7,
      alreadyExists: existingAutoKeys.has(key),
    });
  }

  return previews;
}

// ---------------------------------------------------------------------------
// Utilities & Services Setup
// ---------------------------------------------------------------------------

export type UtilityServiceStatus = 'not_started' | 'checking' | 'scheduled' | 'active' | 'not_applicable';

export interface UtilityServiceItem {
  key: string;
  label: string;
  category: 'utility' | 'telecom' | 'household' | 'society';
  status: UtilityServiceStatus;
  provider: string;
  monthlyCost: number;
  startDate: string;
  preLeaseVerified: boolean;
  notes: string;
  linkedSubscriptionId: string;
  linkedUtilityMeterId: string;
  linkedLpgLogId: string;
}

export interface ApplianceInstallItem {
  id: string;
  appliance: string;
  scheduledDate: string;
  status: 'pending' | 'scheduled' | 'done';
  linkedTaskId: string;
  notes: string;
}

export interface UtilitiesServicesPlan {
  services: UtilityServiceItem[];
  gasMode: 'lpg' | 'piped' | 'both' | 'none';
  lpgProvider: string;
  lpgCylinderWeightKg: number;
  lpgRefillCost: number;
  appliances: ApplianceInstallItem[];
}

export const DEFAULT_UTILITY_SERVICES: readonly Omit<UtilityServiceItem, 'linkedSubscriptionId' | 'linkedUtilityMeterId' | 'linkedLpgLogId'>[] = [
  { key: 'electricity', label: 'Electricity Connection & Billing', category: 'utility', status: 'not_started', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: 'Verify sanctioned load, prepaid vs postpaid meter, and DG backup rate.' },
  { key: 'water', label: 'Water Supply & Tanker / Municipal Bill', category: 'utility', status: 'not_started', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: 'Check municipal vs borewell/tanker split and RO water needs.' },
  { key: 'gas', label: 'Gas (LPG Cylinder or Piped PNG)', category: 'utility', status: 'not_started', provider: '', monthlyCost: 903, startDate: '', preLeaseVerified: false, notes: 'Submit LPG Transfer Voucher or register PNG connection.' },
  { key: 'internet', label: 'Home Broadband / Fiber Internet', category: 'telecom', status: 'checking', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: 'Verify FTTH availability in building BEFORE signing the lease.' },
  { key: 'mobile_coverage', label: 'Mobile Signal & VoWiFi Coverage Check', category: 'telecom', status: 'checking', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: 'Test indoor 4G/5G signal in work room during property visit.' },
  { key: 'dth_ott', label: 'DTH / TV / OTT Setup', category: 'telecom', status: 'not_started', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: '' },
  { key: 'domestic_help', label: 'Domestic Help (Maid / Cook / Driver)', category: 'household', status: 'not_started', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: 'Register on society gate app and verify local wages & weekly off.' },
  { key: 'milk_groceries', label: 'Daily Milk & Fresh Groceries', category: 'household', status: 'not_started', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: '' },
  { key: 'laundry', label: 'Laundry / Ironing Service', category: 'household', status: 'not_started', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: '' },
  { key: 'garbage', label: 'Garbage Collection & Waste Segregation', category: 'society', status: 'not_started', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: 'Check wet/dry/e-waste bins and collection timings.' },
  { key: 'parking_permit', label: 'Society Parking Permit & RFID Sticker', category: 'society', status: 'not_started', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: '' },
  { key: 'society_app', label: 'Society App (MyGate / NoBrokerHood / ADDA)', category: 'society', status: 'not_started', provider: '', monthlyCost: 0, startDate: '', preLeaseVerified: false, notes: 'Add family members, vehicles, and domestic staff.' },
];

export const DEFAULT_APPLIANCE_INSTALLS: readonly Omit<ApplianceInstallItem, 'linkedTaskId'>[] = [
  { id: 'app-ro', appliance: 'Water Purifier (RO / UV) Installation', scheduledDate: '', status: 'pending', notes: '' },
  { id: 'app-washer', appliance: 'Washing Machine Inlet & Drain Setup', scheduledDate: '', status: 'pending', notes: '' },
  { id: 'app-ac', appliance: 'Air Conditioner Mounting & Stabiliser', scheduledDate: '', status: 'pending', notes: '' },
  { id: 'app-router', appliance: 'Fiber ONT, Router & Mesh Placement', scheduledDate: '', status: 'pending', notes: '' },
];

export function normalizeUtilitiesServicesPlan(raw: unknown): UtilitiesServicesPlan {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawServices = Array.isArray(obj.services) ? obj.services : [];
  const byKey = new Map<string, Record<string, unknown>>();
  for (const entry of rawServices) {
    if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).key === 'string') {
      byKey.set(String((entry as Record<string, unknown>).key), entry as Record<string, unknown>);
    }
  }
  const services: UtilityServiceItem[] = DEFAULT_UTILITY_SERVICES.map((def) => {
    const saved = byKey.get(def.key);
    const st = String(saved?.status ?? def.status);
    const validStatus: UtilityServiceStatus =
      st === 'not_started' || st === 'checking' || st === 'scheduled' || st === 'active' || st === 'not_applicable'
        ? st
        : def.status;
    return {
      ...def,
      status: validStatus,
      provider: typeof saved?.provider === 'string' ? saved.provider : def.provider,
      monthlyCost: Number.isFinite(Number(saved?.monthlyCost)) ? Math.max(0, Number(saved?.monthlyCost)) : def.monthlyCost,
      startDate: typeof saved?.startDate === 'string' ? saved.startDate : '',
      preLeaseVerified: typeof saved?.preLeaseVerified === 'boolean' ? saved.preLeaseVerified : def.preLeaseVerified,
      notes: typeof saved?.notes === 'string' ? saved.notes : def.notes,
      linkedSubscriptionId: typeof saved?.linkedSubscriptionId === 'string' ? saved.linkedSubscriptionId : '',
      linkedUtilityMeterId: typeof saved?.linkedUtilityMeterId === 'string' ? saved.linkedUtilityMeterId : '',
      linkedLpgLogId: typeof saved?.linkedLpgLogId === 'string' ? saved.linkedLpgLogId : '',
    };
  });

  const rawAppliances = Array.isArray(obj.appliances) ? obj.appliances : null;
  const appliances: ApplianceInstallItem[] = rawAppliances
    ? rawAppliances
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map((a, idx) => {
          const st = String(a.status ?? 'pending');
          return {
            id: typeof a.id === 'string' && a.id ? a.id : `app-${idx + 1}`,
            appliance: typeof a.appliance === 'string' ? a.appliance : 'Appliance installation',
            scheduledDate: typeof a.scheduledDate === 'string' ? a.scheduledDate : '',
            status: st === 'scheduled' || st === 'done' ? st : 'pending',
            linkedTaskId: typeof a.linkedTaskId === 'string' ? a.linkedTaskId : '',
            notes: typeof a.notes === 'string' ? a.notes : '',
          };
        })
    : DEFAULT_APPLIANCE_INSTALLS.map((a) => ({ ...a, linkedTaskId: '' }));

  const gm = String(obj.gasMode ?? 'lpg');
  const gasMode: UtilitiesServicesPlan['gasMode'] =
    gm === 'lpg' || gm === 'piped' || gm === 'both' || gm === 'none' ? gm : 'lpg';

  return {
    services,
    gasMode,
    lpgProvider: typeof obj.lpgProvider === 'string' ? obj.lpgProvider : 'Indane',
    lpgCylinderWeightKg: Number.isFinite(Number(obj.lpgCylinderWeightKg)) && Number(obj.lpgCylinderWeightKg) > 0
      ? Number(obj.lpgCylinderWeightKg)
      : 14.2,
    lpgRefillCost: Number.isFinite(Number(obj.lpgRefillCost)) && Number(obj.lpgRefillCost) >= 0
      ? Number(obj.lpgRefillCost)
      : 903,
    appliances,
  };
}

// ---------------------------------------------------------------------------
// Home Network Plan (linked to IPAM & Assets devices)
// ---------------------------------------------------------------------------

export interface HomeNetworkChecklistItem {
  key: string;
  label: string;
  done: boolean;
}

export interface HomeNetworkPlan {
  ispProvider: string;
  planSpeedMbps: string;
  gatewayIp: string;
  subnetCidr: string;
  guestVlanOrSsidNote: string;
  dnsResolver: string;
  ipamSiteId: string;
  meshPlacementNotes: string;
  checklist: HomeNetworkChecklistItem[];
  notes: string;
}

export const DEFAULT_HOME_NETWORK_CHECKLIST: readonly HomeNetworkChecklistItem[] = [
  { key: 'default_admin_changed', label: 'Change default router & ONT admin username/password (store in password manager, never here)', done: false },
  { key: 'wpa3_wpa2_aes', label: 'Enable WPA3-Personal (or WPA2-AES only; disable TKIP/WEP)', done: false },
  { key: 'guest_iot_isolated', label: 'Create separate Guest & IoT SSID/VLAN isolated from work/personal LAN', done: false },
  { key: 'disable_wps_upnp', label: 'Disable WPS, UPnP, and WAN remote administration', done: false },
  { key: 'firmware_updated', label: 'Update router & access point firmware to latest signed release', done: false },
  { key: 'dns_encrypted', label: 'Configure encrypted DNS (DoH/DoT) or local Pi-hole/AdGuard resolver', done: false },
  { key: 'ups_backup', label: 'Connect ONT and primary router to mini-UPS for uninterrupted calls', done: false },
  { key: 'ipam_synced', label: 'Document new home subnet, static DHCP leases, and VLANs in IPAM', done: false },
];

export function normalizeHomeNetworkPlan(raw: unknown): HomeNetworkPlan {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawChecks = Array.isArray(obj.checklist) ? obj.checklist : [];
  const checkMap = new Map<string, boolean>();
  for (const item of rawChecks) {
    if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).key === 'string') {
      checkMap.set(String((item as Record<string, unknown>).key), Boolean((item as Record<string, unknown>).done));
    }
  }
  return {
    ispProvider: typeof obj.ispProvider === 'string' ? obj.ispProvider : '',
    planSpeedMbps: typeof obj.planSpeedMbps === 'string' ? obj.planSpeedMbps : '',
    gatewayIp: typeof obj.gatewayIp === 'string' ? obj.gatewayIp : '192.168.1.1',
    subnetCidr: typeof obj.subnetCidr === 'string' ? obj.subnetCidr : '192.168.1.0/24',
    guestVlanOrSsidNote: typeof obj.guestVlanOrSsidNote === 'string' ? obj.guestVlanOrSsidNote : 'Guest/IoT isolated SSID',
    dnsResolver: typeof obj.dnsResolver === 'string' ? obj.dnsResolver : 'Cloudflare / Quad9 DoH',
    ipamSiteId: typeof obj.ipamSiteId === 'string' ? obj.ipamSiteId : '',
    meshPlacementNotes: typeof obj.meshPlacementNotes === 'string' ? obj.meshPlacementNotes : '',
    checklist: DEFAULT_HOME_NETWORK_CHECKLIST.map((c) => ({
      ...c,
      done: checkMap.get(c.key) ?? c.done,
    })),
    notes: typeof obj.notes === 'string' ? obj.notes : '',
  };
}

// ---------------------------------------------------------------------------
// Local Life (Essentials, Language Deck, State Rules, Health, School)
// ---------------------------------------------------------------------------

export interface SurvivalPhraseItem {
  english: string;
  localPhrase: string;
  phonetic: string;
  context: string;
}

export interface SchoolMilestoneItem {
  key: string;
  label: string;
  dueDate: string;
  status: 'todo' | 'in_progress' | 'done' | 'not_applicable';
  notes: string;
}

export interface LocalLifePlan {
  essentials: {
    hospital: string;
    pharmacy: string;
    groceries: string;
    transit: string;
    atm: string;
    policeStation: string;
    emergencyNumbers: string;
  };
  language: {
    targetLanguage: string;
    learnDeckId: string;
    learnDeckTitle: string;
    phrases: SurvivalPhraseItem[];
  };
  health: {
    medicalRecordsTransferred: boolean;
    prescriptionsBackedUp: boolean;
    emergencyBloodBankNoted: boolean;
    primaryPhysicianName: string;
    notes: string;
  };
  school: {
    applicable: boolean;
    currentSchoolName: string;
    transferCertificateStatus: 'not_needed' | 'requested' | 'received' | 'submitted';
    milestones: SchoolMilestoneItem[];
  };
  policeVerificationStatus: 'not_required' | 'pending' | 'submitted' | 'verified';
  policeVerificationReceiptRef: string;
}

export const DEFAULT_SURVIVAL_PHRASES: readonly SurvivalPhraseItem[] = [
  { english: 'Hello / Greetings', localPhrase: '', phonetic: '', context: 'Everyday greeting' },
  { english: 'Thank you', localPhrase: '', phonetic: '', context: 'Politeness' },
  { english: 'How much does this cost?', localPhrase: '', phonetic: '', context: 'Markets & auto' },
  { english: 'Please stop here', localPhrase: '', phonetic: '', context: 'Auto / cab / bus' },
  { english: 'Turn left / Turn right / Go straight', localPhrase: '', phonetic: '', context: 'Directions' },
  { english: 'Where is the nearest hospital / pharmacy?', localPhrase: '', phonetic: '', context: 'Emergency' },
  { english: 'Please help, call an ambulance', localPhrase: '', phonetic: '', context: 'Emergency' },
  { english: 'Less spice / no onion-garlic', localPhrase: '', phonetic: '', context: 'Food & cook' },
  { english: 'Please come tomorrow at 8 AM', localPhrase: '', phonetic: '', context: 'Domestic help / technician' },
  { english: 'My apartment / flat number is...', localPhrase: '', phonetic: '', context: 'Deliveries & security' },
  { english: 'Do you accept UPI?', localPhrase: '', phonetic: '', context: 'Payments' },
  { english: 'I am learning the local language, please speak slowly', localPhrase: '', phonetic: '', context: 'Everyday' },
];

export const DEFAULT_SCHOOL_MILESTONES: readonly SchoolMilestoneItem[] = [
  { key: 'tc_request', label: 'Request Transfer Certificate (TC) & Bonafide from current school', dueDate: '', status: 'todo', notes: '' },
  { key: 'shortlist_schools', label: 'Shortlist destination schools (board, commute, fee structure)', dueDate: '', status: 'todo', notes: '' },
  { key: 'campus_visits', label: 'Schedule campus visits & interaction / entrance tests', dueDate: '', status: 'todo', notes: '' },
  { key: 'submit_docs', label: 'Submit TC, report cards, birth certificate, vaccination & Aadhaar copies', dueDate: '', status: 'todo', notes: '' },
  { key: 'transport_uniform', label: 'Confirm school bus route, uniform & books before term start', dueDate: '', status: 'todo', notes: '' },
];

export function normalizeLocalLifePlan(raw: unknown): LocalLifePlan {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const ess = obj.essentials && typeof obj.essentials === 'object' ? (obj.essentials as Record<string, unknown>) : {};
  const lang = obj.language && typeof obj.language === 'object' ? (obj.language as Record<string, unknown>) : {};
  const hlth = obj.health && typeof obj.health === 'object' ? (obj.health as Record<string, unknown>) : {};
  const sch = obj.school && typeof obj.school === 'object' ? (obj.school as Record<string, unknown>) : {};

  const rawPhrases = Array.isArray(lang.phrases) ? lang.phrases : null;
  const phrases: SurvivalPhraseItem[] = rawPhrases && rawPhrases.length > 0
    ? rawPhrases
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        .map((p) => ({
          english: typeof p.english === 'string' ? p.english : '',
          localPhrase: typeof p.localPhrase === 'string' ? p.localPhrase : '',
          phonetic: typeof p.phonetic === 'string' ? p.phonetic : '',
          context: typeof p.context === 'string' ? p.context : 'Everyday',
        }))
        .filter((p) => p.english.trim().length > 0)
    : DEFAULT_SURVIVAL_PHRASES.map((p) => ({ ...p }));

  const rawMilestones = Array.isArray(sch.milestones) ? sch.milestones : [];
  const msByKey = new Map<string, Record<string, unknown>>();
  for (const m of rawMilestones) {
    if (m && typeof m === 'object' && typeof (m as Record<string, unknown>).key === 'string') {
      msByKey.set(String((m as Record<string, unknown>).key), m as Record<string, unknown>);
    }
  }
  const milestones: SchoolMilestoneItem[] = DEFAULT_SCHOOL_MILESTONES.map((def) => {
    const saved = msByKey.get(def.key);
    const st = String(saved?.status ?? def.status);
    return {
      ...def,
      dueDate: typeof saved?.dueDate === 'string' ? saved.dueDate : '',
      status: st === 'in_progress' || st === 'done' || st === 'not_applicable' ? st : 'todo',
      notes: typeof saved?.notes === 'string' ? saved.notes : '',
    };
  });

  const tcSt = String(sch.transferCertificateStatus ?? 'not_needed');
  const pvSt = String(obj.policeVerificationStatus ?? 'pending');

  return {
    essentials: {
      hospital: typeof ess.hospital === 'string' ? ess.hospital : '',
      pharmacy: typeof ess.pharmacy === 'string' ? ess.pharmacy : '',
      groceries: typeof ess.groceries === 'string' ? ess.groceries : '',
      transit: typeof ess.transit === 'string' ? ess.transit : '',
      atm: typeof ess.atm === 'string' ? ess.atm : '',
      policeStation: typeof ess.policeStation === 'string' ? ess.policeStation : '',
      emergencyNumbers: typeof ess.emergencyNumbers === 'string' && ess.emergencyNumbers
        ? ess.emergencyNumbers
        : '112 (National Emergency), 108 (Ambulance), 101 (Fire), 100 (Police)',
    },
    language: {
      targetLanguage: typeof lang.targetLanguage === 'string' ? lang.targetLanguage : '',
      learnDeckId: typeof lang.learnDeckId === 'string' ? lang.learnDeckId : '',
      learnDeckTitle: typeof lang.learnDeckTitle === 'string' ? lang.learnDeckTitle : '',
      phrases,
    },
    health: {
      medicalRecordsTransferred: Boolean(hlth.medicalRecordsTransferred),
      prescriptionsBackedUp: Boolean(hlth.prescriptionsBackedUp),
      emergencyBloodBankNoted: Boolean(hlth.emergencyBloodBankNoted),
      primaryPhysicianName: typeof hlth.primaryPhysicianName === 'string' ? hlth.primaryPhysicianName : '',
      notes: typeof hlth.notes === 'string' ? hlth.notes : '',
    },
    school: {
      applicable: Boolean(sch.applicable),
      currentSchoolName: typeof sch.currentSchoolName === 'string' ? sch.currentSchoolName : '',
      transferCertificateStatus:
        tcSt === 'requested' || tcSt === 'received' || tcSt === 'submitted' ? tcSt : 'not_needed',
      milestones,
    },
    policeVerificationStatus:
      pvSt === 'not_required' || pvSt === 'submitted' || pvSt === 'verified' ? pvSt : 'pending',
    policeVerificationReceiptRef:
      typeof obj.policeVerificationReceiptRef === 'string' ? obj.policeVerificationReceiptRef : '',
  };
}

export function lookupStateLocalRules(
  stateName: string | null | undefined,
  refData?: ReferenceDataConfig | null,
): StateLocalRuleEntry {
  const list =
    refData?.stateLocalRules && refData.stateLocalRules.length > 0
      ? refData.stateLocalRules
      : DEFAULT_STATE_LOCAL_RULES;
  const target = (stateName ?? '').trim().toLowerCase();
  if (target) {
    const exact = list.find((e) => e.state.trim().toLowerCase() === target);
    if (exact) return exact;
  }
  return {
    state: stateName?.trim() || 'Destination State',
    tenantPoliceVerification:
      'Check local police commissionerate or citizen portal for mandatory tenant verification rules in your destination city/state.',
    policeVerificationMandatory: false,
    policePortalHint: 'Local State Police Citizen Portal / nearest police station',
    societyAndCivicNotes:
      'Confirm RWA / society move-in NOC, electricity/water meter handover, parking sticker rules, and municipal waste segregation.',
    vehicleRtoNote:
      'Under the Motor Vehicles Act, out-of-state vehicles kept beyond 12 months generally require local RTO re-registration & road tax (verify on Parivahan Vahan).',
    localEmergencyHint: 'National Emergency 112 · Police 100 · Ambulance 108 · Fire 101',
    source: 'General India Domestic Relocation Reference (verify locally)',
    lastVerified: '2026-04-01',
    verify: true,
  };
}
