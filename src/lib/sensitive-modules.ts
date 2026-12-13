/**
 * Canonical module slug normalization, alias resolution, and Level 2 sensitive-module rules.
 * Kept pure (no React/lucide imports) so both server API routes and client helpers can share it.
 */

export const MODULE_ID_ALIASES: Readonly<Record<string, string>> = {
  // Money merges
  'tax-tds': 'tax-tds',
  'fd-sip-ladder': 'investments',
  'portfolio-tracker': 'investments',
  investments: 'investments',
  'card-optimizer': 'card-optimizer',
  bills: 'bills',
  subscriptions: 'bills',
  'utility-meters': 'bills',
  'expense-splitter': 'expense-splitter',
  insurance: 'insurance',
  'loans-lending': 'loans-lending',
  'net-worth': 'net-worth',
  'income-payslips': 'income-payslips',
  // Home & Things merges
  'home-inventory': 'assets-items',
  'home-maintenance': 'assets-items',
  'personal-things': 'assets-items',
  'assets-items': 'assets-items',
  wardrobe: 'wardrobe',
  vehicles: 'vehicles',
  // Kitchen & Food merges
  kitchen: 'kitchen',
  'meal-planner': 'kitchen',
  shopping: 'kitchen',
  // Vault & Health merges
  'document-vault': 'vault',
  'notes-vault': 'vault',
  vault: 'vault',
  health: 'health',
  // Plan & Learn merges
  'calendar-reminders': 'calendar-reminders',
  travel: 'travel',
  'people-occasions': 'people-occasions',
  'language-companion': 'learn',
  'cert-prep': 'learn',
  learn: 'learn',
  // Life Events
  relocation: 'relocation',
  'relocation-planner': 'relocation',
  'move-planner': 'relocation',
  // Professional Network & Security merges
  'firewall-reviewer': 'config-analyzer',
  'config-log-analyzer': 'config-analyzer',
  'config-analyzer': 'config-analyzer',
  'cert-domain-tracker': 'cert-domain-tracker',
  'phishing-checker': 'security-toolbox',
  'secrets-scanner': 'security-toolbox',
  'security-toolbox': 'security-toolbox',
  'ipam-vlan': 'ipam-vlan',
  'risk-compliance': 'risk-compliance',
  // Professional Cloud & Platform merges
  'iac-drift-cost': 'iac-drift-cost',
  'runbook-assistant': 'operations',
  'network-change-planner': 'operations',
  'dr-readiness': 'operations',
  operations: 'operations',
  'homelab-dashboard': 'homelab-dashboard',
  // Professional Productivity & Knowledge merges
  'inbox-triage': 'ai-assistant',
  'meeting-actions': 'ai-assistant',
  'ai-assistant': 'ai-assistant',
  'knowledge-base': 'knowledge-base',
  'certifications-cpe': 'certifications-cpe',
  'work-journal': 'work-journal',
  // Professional Business
  'gst-invoice': 'gst-invoice',
  'appointment-booking': 'appointment-booking',
  'inventory-tracker': 'inventory-tracker',
  'clients-projects': 'clients-projects',
  'shared-clients': 'clients-projects',
  suppliers: 'clients-projects',
  'business-expenses': 'business-expenses',
};

export const DEFAULT_SENSITIVE_MODULE_IDS = new Set<string>([
  // Vault, Health, IDs
  'vault',
  'vault-contacts',
  'health',
  'health-vitals',
  'health-prescriptions',
  'health-checkups',
  'file-attachments',
  'document-vault',
  'notes-vault',
  // Financial & Tax
  'tax-tds',
  'investments',
  'investment-goals',
  'card-optimizer',
  'insurance',
  'insurance-claims',
  'loans-lending',
  'loan-repayments',
  'net-worth',
  'net-worth-snapshots',
  'income-payslips',
  'payslip-entries',
  'fd-sip-ladder',
  'portfolio-tracker',
  // Assets, Vehicles & Travel (serials/RC/passports/PNRs)
  'assets-items',
  'asset-maintenance',
  'asset-lends',
  'asset-carry-checklists',
  'personal-things',
  'home-inventory',
  'home-items',
  'home-maintenance',
  'vehicles',
  'vehicle-service-logs',
  'vehicle-fuel-logs',
  'travel',
  'travel-itinerary',
  'travel-packing',
  // Life Events (Relocation — settlement, pay, housing agreements, KYC)
  'relocation',
  'relocation-plans',
  'relocation-templates',
  'relocation-tasks',
  'relocation-costs',
  'relocation-exit-plans',
  'relocation-handover-items',
  'relocation-fnf-items',
  'relocation-role-pay-plans',
  'relocation-benefits',
  'relocation-housing-plans',
  'relocation-housing-listings',
  'relocation-move-plans',
  'relocation-move-items',
  'relocation-packing-boxes',
  'relocation-mover-quotes',
  'relocation-settle-in-plans',
  'relocation-kyc-entries',
  'relocation-joining-plans',
  'relocation-access-requests',
  // Network, Security & Infrastructure
  'config-analyzer',
  'security-toolbox',
  'ipam-vlan',
  'ipam-sites',
  'ipam-supernets',
  'ipam-subnets',
  'ipam-allocations',
  'risk-compliance',
  'compliance-controls',
  'compliance-reference-controls',
  'operations',
  'homelab-dashboard',
  'firewall-reviewer',
  'config-log-analyzer',
  'phishing-checker',
  'secrets-scanner',
  'network-change-planner',
  'dr-readiness',
  // Business Financial
  'gst-invoice',
  'business-expenses',
]);

const SENSITIVE_DOMAIN_PATTERN =
  /(?:^|[-_])(id|ids|identity|passport|license|aadhaar|pan|vault|secret|secrets|finance|financial|tax|tds|bank|card|cards|portfolio|investment|investments|insurance|loan|loans|net-worth|income|payslip|payslips|vehicle|vehicles|travel|relocation|ledger|network|firewall|vlan|ipam|risk|compliance|homelab|vpn|dns|health|medical|clinical|prescription|business-expense|business-expenses)(?:$|[-_])/i;

const SUBSLUG_TO_CANONICAL_MODULE: Record<string, string> = {
  ...MODULE_ID_ALIASES,
  // Vault & Sensitive
  vaultitems: 'vault',
  'vault-documents': 'vault',
  notes: 'vault',
  notesentries: 'vault',
  'vault-contacts': 'vault',
  'file-attachments': 'file-attachments',
  // Finance & Money
  'tax-tds-entries': 'tax-tds',
  'investment-goals': 'investments',
  'expense-entries': 'expense-splitter',
  'insurance-claims': 'insurance',
  'loan-repayments': 'loans-lending',
  'net-worth-snapshots': 'net-worth',
  'payslip-entries': 'income-payslips',
  // Home & Things + Vehicles
  'home-rooms': 'assets-items',
  'home-items': 'assets-items',
  'asset-maintenance': 'assets-items',
  'asset-lends': 'assets-items',
  'asset-carry-checklists': 'assets-items',
  'personal-thing-lends': 'assets-items',
  'personal-thing-checklists': 'assets-items',
  'personal-thing-wishlist': 'assets-items',
  'wardrobe-outfits': 'wardrobe',
  'wardrobe-wear-logs': 'wardrobe',
  'wardrobe-wishlist': 'wardrobe',
  'vehicle-service-logs': 'vehicles',
  'vehicle-fuel-logs': 'vehicles',
  'vehicle-fastag-logs': 'vehicles',
  // Kitchen & Food (unified)
  'kitchen-recipes': 'kitchen',
  'kitchen-logs': 'kitchen',
  'kitchen-lpg': 'kitchen',
  'shopping-lists': 'kitchen',
  'shopping-items': 'kitchen',
  'shopping-catalogue': 'kitchen',
  'shopping-trips': 'kitchen',
  // Health & Plan & Learn
  'health-vitals': 'health',
  'health-prescriptions': 'health',
  'health-checkups': 'health',
  'health-vaccinations': 'health',
  'health-doctors': 'health',
  'recurring-reminders': 'calendar-reminders',
  'travel-itinerary': 'travel',
  'travel-packing': 'travel',
  'occasion-reminders': 'people-occasions',
  'learn-custom-decks': 'learn',
  'learn-custom-cards': 'learn',
  'cert-prep-flashcards': 'learn',
  // Life Events
  'relocation-plans': 'relocation',
  'relocation-templates': 'relocation',
  'relocation-tasks': 'relocation',
  'relocation-costs': 'relocation',
  'relocation-exit-plans': 'relocation',
  'relocation-handover-items': 'relocation',
  'relocation-fnf-items': 'relocation',
  'relocation-role-pay-plans': 'relocation',
  'relocation-benefits': 'relocation',
  'relocation-housing-plans': 'relocation',
  'relocation-housing-listings': 'relocation',
  'relocation-move-plans': 'relocation',
  'relocation-move-items': 'relocation',
  'relocation-packing-boxes': 'relocation',
  'relocation-mover-quotes': 'relocation',
  'relocation-settle-in-plans': 'relocation',
  'relocation-kyc-entries': 'relocation',
  'relocation-joining-plans': 'relocation',
  'relocation-access-requests': 'relocation',
  // Professional
  'ipam-sites': 'ipam-vlan',
  'ipam-supernets': 'ipam-vlan',
  'ipam-subnets': 'ipam-vlan',
  'ipam-allocations': 'ipam-vlan',
  'compliance-controls': 'risk-compliance',
  'compliance-reference-controls': 'risk-compliance',
  'finops-budgets': 'iac-drift-cost',
  'kb-article-versions': 'knowledge-base',
  'certifications-held': 'certifications-cpe',
  'inbox-writing-samples': 'ai-assistant',
  'meeting-action-items': 'ai-assistant',
  'ai-assistant-runs': 'ai-assistant',
  'ai-usage-logs': 'ai-assistant',
  'business-projects': 'clients-projects',
  'project-time-entries': 'clients-projects',
  'client-merge-candidates': 'clients-projects',
  'inventory-movements': 'inventory-tracker',
};

export interface ModuleOverrideEntry {
  enabled?: boolean;
  order?: number;
  sensitive?: boolean;
}

export function resolveCanonicalModuleId(slug: string): string {
  const normalized = slug.trim().toLowerCase();
  return SUBSLUG_TO_CANONICAL_MODULE[normalized] ?? normalized;
}

export function isSensitiveModuleSlug(
  slug: string,
  overrides?: Record<string, ModuleOverrideEntry> | null,
): boolean {
  const raw = slug.trim().toLowerCase();
  const canonical = resolveCanonicalModuleId(raw);
  if (overrides) {
    if (overrides[canonical]?.sensitive === true || overrides[raw]?.sensitive === true) {
      return true;
    }
    if (overrides[canonical]?.sensitive === false || overrides[raw]?.sensitive === false) {
      return false;
    }
  }
  if (DEFAULT_SENSITIVE_MODULE_IDS.has(raw) || DEFAULT_SENSITIVE_MODULE_IDS.has(canonical)) {
    return true;
  }
  return SENSITIVE_DOMAIN_PATTERN.test(canonical) || SENSITIVE_DOMAIN_PATTERN.test(raw);
}
