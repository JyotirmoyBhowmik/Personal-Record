import { addDaysIso } from './relocation-engine';
import { lookupStateLocalRules } from './relocation-settle-in-engine';
import type { ReferenceDataConfig, StateLocalRuleEntry } from './admin-types';

/**
 * Pure Relocation Cross-Module Automations Engine
 *
 * Every automation is:
 *  - Toggleable (stored in relocation_plans.automation_toggles)
 *  - Previewed before execution (exact creates/updates vs skipped existing rows)
 *  - Non-destructive (NEVER overwrites existing records)
 */

export type RelocationAutomationKey =
  | 'vault_doc_audit'
  | 'assets_transit_sync'
  | 'wardrobe_kitchen_shopping'
  | 'bills_tax_sync'
  | 'money_networth_splits'
  | 'vehicles_state_rto'
  | 'health_travel_contacts'
  | 'professional_handover_ai';

export type RelocationAutomationToggles = Record<RelocationAutomationKey, boolean>;

export const DEFAULT_AUTOMATION_TOGGLES: RelocationAutomationToggles = {
  vault_doc_audit: true,
  assets_transit_sync: true,
  wardrobe_kitchen_shopping: true,
  bills_tax_sync: true,
  money_networth_splits: true,
  vehicles_state_rto: true,
  health_travel_contacts: true,
  professional_handover_ai: true,
};

export function normalizeAutomationToggles(raw: unknown): RelocationAutomationToggles {
  const base: RelocationAutomationToggles = { ...DEFAULT_AUTOMATION_TOGGLES };
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(base) as RelocationAutomationKey[]) {
    if (typeof obj[key] === 'boolean') {
      base[key] = obj[key] as boolean;
    }
  }
  return base;
}

// =============================================================================
// 1. VAULT DOCUMENT CHECKLIST & ADDRESS PROOF VALIDATOR
// =============================================================================

export interface VaultDocRowInput {
  id: string;
  title: string;
  docCategory: string;
  expiryDate: string | null;
  status: string;
}

export interface VaultChecklistResult {
  totalDocs: number;
  hasValidAddressProof: boolean;
  addressProofWarning: string | null;
  expiringDocs: Array<{
    id: string;
    title: string;
    docCategory: string;
    expiryDate: string;
    expired: boolean;
    daysUntil: number;
  }>;
  requiredChecklist: Array<{
    key: string;
    label: string;
    matchedDocId: string | null;
    matchedDocTitle: string | null;
    status: 'valid' | 'expiring_soon' | 'expired' | 'missing';
  }>;
}

const REQUIRED_RELOCATION_DOCS: Array<{ key: string; label: string; patterns: RegExp[]; isAddressProof?: boolean }> = [
  { key: 'aadhaar', label: 'Aadhaar (Identity & Address Proof)', patterns: [/aadhaar|aadhar|uidai/i], isAddressProof: true },
  { key: 'pan', label: 'PAN Card', patterns: [/\bpan\b|permanent account/i] },
  { key: 'rent_agreement', label: 'Rent Agreement / Utility Bill (New Address Proof)', patterns: [/rent|lease|agreement|electricity|utility|broadband|gas bill|bank statement/i], isAddressProof: true },
  { key: 'passport', label: 'Passport (if held)', patterns: [/passport/i], isAddressProof: true },
  { key: 'offer_relieving', label: 'Offer / Transfer / Relieving Letter', patterns: [/offer|relieving|appointment|transfer|experience/i] },
  { key: 'driving_rc', label: 'Driving Licence / Vehicle RC', patterns: [/driving|licence|license|\brc\b|registration certificate/i] },
];

export function evaluateVaultDocumentChecklist(
  docs: VaultDocRowInput[],
  todayIso = new Date().toISOString().slice(0, 10),
): VaultChecklistResult {
  const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();
  const expiringDocs: VaultChecklistResult['expiringDocs'] = [];

  for (const d of docs) {
    if (!d.expiryDate) continue;
    const expMs = new Date(`${d.expiryDate}T00:00:00Z`).getTime();
    if (Number.isNaN(expMs)) continue;
    const daysUntil = Math.round((expMs - todayMs) / 86_400_000);
    if (daysUntil <= 90) {
      expiringDocs.push({
        id: d.id,
        title: d.title,
        docCategory: d.docCategory,
        expiryDate: d.expiryDate,
        expired: daysUntil < 0,
        daysUntil,
      });
    }
  }
  expiringDocs.sort((a, b) => a.daysUntil - b.daysUntil);

  const requiredChecklist = REQUIRED_RELOCATION_DOCS.map((req) => {
    const match = docs.find((d) => {
      const hay = `${d.title} ${d.docCategory}`;
      return req.patterns.some((p) => p.test(hay));
    });
    if (!match) {
      return {
        key: req.key,
        label: req.label,
        matchedDocId: null,
        matchedDocTitle: null,
        status: 'missing' as const,
      };
    }
    const exp = expiringDocs.find((e) => e.id === match.id);
    return {
      key: req.key,
      label: req.label,
      matchedDocId: match.id,
      matchedDocTitle: match.title,
      status: exp ? (exp.expired ? ('expired' as const) : ('expiring_soon' as const)) : ('valid' as const),
    };
  });

  const hasValidAddressProof = requiredChecklist.some(
    (item) =>
      (item.key === 'aadhaar' || item.key === 'rent_agreement' || item.key === 'passport') &&
      (item.status === 'valid' || item.status === 'expiring_soon'),
  );

  const addressProofWarning = hasValidAddressProof
    ? null
    : 'No valid address proof found in Vault (Aadhaar, registered rent agreement, utility bill, or passport). Upload one to Vault before starting bank/KYC address updates.';

  return {
    totalDocs: docs.length,
    hasValidAddressProof,
    addressProofWarning,
    expiringDocs,
    requiredChecklist,
  };
}

// =============================================================================
// 2. PREVIEW ACTION CANDIDATE MODEL (USED ACROSS ALL AUTOMATIONS)
// =============================================================================

export interface AutomationActionPreview {
  actionKey: string;
  group: RelocationAutomationKey;
  targetModule: string;
  operation: 'create' | 'update_status' | 'skip_existing';
  title: string;
  detail: string;
  alreadyExists: boolean;
  skipReason?: string;
  payload: Record<string, unknown>;
}

// =============================================================================
// 3. VEHICLES INTER-STATE RTO / NOC / FASTAG / PUC PLANNER (REFERENCE DATA)
// =============================================================================

export interface VehicleInput {
  id: string;
  name: string;
  vehicleType: string;
  registrationLast4?: string;
}

export function buildVehicleRelocationPreviews(params: {
  originState: string;
  destState: string;
  moveInDate: string | null;
  vehicles: VehicleInput[];
  existingAutoKeys: Set<string>;
  customStateRules?: StateLocalRuleEntry[];
}): {
  interStateMove: boolean;
  rtoRuleNote: string;
  rtoSource: string;
  rtoLastVerified: string;
  rtoVerifyFlag: boolean;
  actions: AutomationActionPreview[];
} {
  const interStateMove =
    Boolean(params.originState.trim()) &&
    Boolean(params.destState.trim()) &&
    params.originState.trim().toLowerCase() !== params.destState.trim().toLowerCase();

  const stateRule = lookupStateLocalRules(
    params.destState || params.originState,
    params.customStateRules && params.customStateRules.length > 0
      ? ({ stateLocalRules: params.customStateRules } as ReferenceDataConfig)
      : null,
  );
  const actions: AutomationActionPreview[] = [];

  for (const v of params.vehicles) {
    if (interStateMove) {
      const rtoKey = `vehicle-rto-noc:${v.id}`;
      const rtoExists = params.existingAutoKeys.has(rtoKey);
      actions.push({
        actionKey: rtoKey,
        group: 'vehicles_state_rto',
        targetModule: 'vehicles',
        operation: rtoExists ? 'skip_existing' : 'create',
        title: `Vehicle RTO Re-registration & Form 28 NOC: ${v.name}`,
        detail: `${params.originState} → ${params.destState} · ${stateRule.vehicleRtoNote} (Verify · ${stateRule.source}, verified ${stateRule.lastVerified})`,
        alreadyExists: rtoExists,
        skipReason: rtoExists ? 'Task already created for this vehicle' : undefined,
        payload: {
          vehicleId: v.id,
          phase: 8,
          dueDate: params.moveInDate ? addDaysIso(params.moveInDate, 60) : null,
          why: `Inter-state move (${params.originState} -> ${params.destState}). ${stateRule.vehicleRtoNote}`,
          source: stateRule.source,
          lastVerified: stateRule.lastVerified,
        },
      });
    }

    const insKey = `vehicle-ins-fastag-puc:${v.id}`;
    const insExists = params.existingAutoKeys.has(insKey);
    actions.push({
      actionKey: insKey,
      group: 'vehicles_state_rto',
      targetModule: 'vehicles',
      operation: insExists ? 'skip_existing' : 'create',
      title: `Update Motor Insurance, FASTag Address & PUC: ${v.name}`,
      detail: 'Endorse new address on motor policy, update FASTag KYC/address, and verify PUC validity at destination.',
      alreadyExists: insExists,
      skipReason: insExists ? 'Task already created for this vehicle' : undefined,
      payload: {
        vehicleId: v.id,
        phase: 8,
        dueDate: params.moveInDate ? addDaysIso(params.moveInDate, 30) : null,
        why: 'Keep motor insurance claim-valid and FASTag/PUC compliant at the new city.',
        source: stateRule.source,
        lastVerified: stateRule.lastVerified,
      },
    });
  }

  return {
    interStateMove,
    rtoRuleNote: stateRule.vehicleRtoNote,
    rtoSource: stateRule.source,
    rtoLastVerified: stateRule.lastVerified,
    rtoVerifyFlag: stateRule.verify,
    actions,
  };
}

// =============================================================================
// 4. NEW-HOME ESSENTIALS SHOPPING LIST BUILDER
// =============================================================================

export const DEFAULT_NEW_HOME_ESSENTIALS = [
  { name: 'Extension boards & surge protectors (2x)', category: 'Household', qty: 2, estPrice: 1200 },
  { name: 'Microfiber cloths, broom, mop & floor cleaner', category: 'Household', qty: 1, estPrice: 950 },
  { name: 'Bathroom essentials (bucket, mug, soap, shower curtain)', category: 'Household', qty: 1, estPrice: 1100 },
  { name: 'Padlocks & spare keys for main door / gas / balcony', category: 'Household', qty: 2, estPrice: 700 },
  { name: 'Basic toolkit (screwdriver set, tape, scissors, hooks)', category: 'Household', qty: 1, estPrice: 850 },
  { name: 'First-day pantry starter (tea/coffee, milk, salt, oil, staples)', category: 'Groceries', qty: 1, estPrice: 1200 },
  { name: 'LED bulbs (warm/cool) & AA/AAA batteries', category: 'Household', qty: 4, estPrice: 600 },
] as const;

// =============================================================================
// 5. AI ASSISTANT EMAIL DRAFTS (REDACTION ON BY DEFAULT)
// =============================================================================

export type RelocationEmailDraftKind =
  | 'resignation'
  | 'hr_escalation'
  | 'landlord_notice'
  | 'mover_enquiry';

export interface RelocationEmailDraftInput {
  kind: RelocationEmailDraftKind;
  originCity: string;
  destCity: string;
  lastWorkingDay?: string | null;
  moveOutDate?: string | null;
  moveInDate?: string | null;
  joiningDate?: string | null;
}

export function buildRelocationEmailDraft(input: RelocationEmailDraftInput): {
  subject: string;
  body: string;
  redactionNotice: string;
} {
  const origin = input.originCity || '[Origin City]';
  const dest = input.destCity || '[Destination City]';
  const lwd = input.lastWorkingDay || '[Last Working Day]';
  const moveOut = input.moveOutDate || '[Move-Out Date]';
  const moveIn = input.moveInDate || '[Move-In Date]';

  switch (input.kind) {
    case 'resignation':
      return {
        subject: `Resignation Notice — Last Working Day ${lwd}`,
        body: [
          'Dear [Manager Name] and HR Team,',
          '',
          `Please accept this email as formal notice of my resignation from my position, with my proposed last working day on ${lwd} per my employment agreement.`,
          '',
          'Over the notice period, I will complete a thorough handover of all active responsibilities, documentation, and credentials, and coordinate asset return.',
          '',
          'Please confirm acceptance of my notice period, final working day, leave balance treatment, and expected F&F / relieving letter timelines in writing.',
          '',
          'Regards,',
          '[Your Name]',
        ].join('\n'),
        redactionNotice: 'PII redaction is ON by default. Never include PAN, Aadhaar, UAN, or full bank numbers.',
      };

    case 'hr_escalation':
      return {
        subject: `Follow-up: Pending Full & Final Settlement / Relieving Documentation`,
        body: [
          'Dear HR & Payroll Team,',
          '',
          `Following my separation with last working day on ${lwd}, I am writing to request an update on my pending Full & Final settlement statement, relieving letter, and tax / PF documentation.`,
          '',
          'Could you please share the itemized F&F breakup and expected payout date by [Date]?',
          '',
          'Thank you for your assistance.',
          '',
          'Regards,',
          '[Your Name] (Employee ID last 4: XXXX)',
        ].join('\n'),
        redactionNotice: 'PII redaction is ON by default. Keep bank/UAN/PAN details masked to last 4 digits.',
      };

    case 'landlord_notice':
      return {
        subject: `Formal Notice to Vacate — Move-Out on ${moveOut}`,
        body: [
          'Dear [Landlord Name],',
          '',
          `Per our rental agreement notice clause, please accept this as formal written notice of my intent to vacate the apartment in ${origin} on ${moveOut}.`,
          '',
          'I will ensure all utility bills (electricity, water, gas, society maintenance) are cleared up to the move-out date with final meter readings photographed.',
          '',
          'Please confirm receipt of this notice and let us schedule the joint handover inspection and security deposit refund timeline.',
          '',
          'Regards,',
          '[Your Name]',
        ].join('\n'),
        redactionNotice: 'PII redaction is ON by default. Avoid sharing Aadhaar/PAN numbers in email body.',
      };

    case 'mover_enquiry':
    default:
      return {
        subject: `Intercity Household Relocation Quote Request: ${origin} to ${dest}`,
        body: [
          'Hello Team,',
          '',
          `I am planning a household relocation from ${origin} to ${dest} with tentative pickup around ${moveOut} and delivery around ${moveIn}.`,
          '',
          'Please provide an itemized written quotation covering:',
          '1. Multi-layer packing, loading, transport, unloading, and unpacking charges',
          '2. GST breakup and any floor/lift/stair or octroi/entry charges',
          '3. Comprehensive transit insurance terms, coverage % and claim process',
          '4. Dedicated vs shared truck option and committed delivery window',
          '',
          'I can share the room-wise inventory list for a video survey.',
          '',
          'Regards,',
          '[Your Name]',
        ].join('\n'),
        redactionNotice: 'PII redaction is ON by default. Share exact street address only after vetting the mover.',
      };
  }
}
