/**
 * Canonical module slug normalization and Level 2 sensitive-module resolution.
 * Kept pure (no React/lucide imports) so both server API routes and client helpers can share it.
 */

export const DEFAULT_SENSITIVE_MODULE_IDS = new Set<string>([
  'document-vault',
  'notes-vault',
  'secrets-scanner',
  'file-attachments',
]);

const SUBSLUG_TO_CANONICAL_MODULE: Record<string, string> = {
  // Vault & Sensitive
  'document-vault': 'document-vault',
  vaultitems: 'document-vault',
  'vault-documents': 'document-vault',
  'notes-vault': 'notes-vault',
  notes: 'notes-vault',
  notesentries: 'notes-vault',
  'secrets-scanner': 'secrets-scanner',
  'file-attachments': 'file-attachments',
  // Finance & Money
  'tax-tds': 'tax-tds',
  'tax-tds-entries': 'tax-tds',
  'fd-sip-ladder': 'fd-sip-ladder',
  'portfolio-tracker': 'portfolio-tracker',
  'card-optimizer': 'card-optimizer',
  bills: 'bills',
  subscriptions: 'bills',
  'utility-meters': 'bills',
  'expense-splitter': 'expense-splitter',
  'expense-entries': 'expense-splitter',
  // Home, Kitchen, Shopping, Wardrobe, Personal Things
  'home-inventory': 'home-inventory',
  'home-rooms': 'home-inventory',
  'home-items': 'home-inventory',
  'home-maintenance': 'home-inventory',
  kitchen: 'kitchen',
  'kitchen-recipes': 'kitchen',
  'kitchen-logs': 'kitchen',
  'kitchen-lpg': 'kitchen',
  'meal-planner': 'meal-planner',
  shopping: 'shopping',
  'shopping-lists': 'shopping',
  'shopping-items': 'shopping',
  'shopping-catalogue': 'shopping',
  'shopping-trips': 'shopping',
  wardrobe: 'wardrobe',
  'wardrobe-outfits': 'wardrobe',
  'wardrobe-wear-logs': 'wardrobe',
  'wardrobe-wishlist': 'wardrobe',
  'personal-things': 'personal-things',
  'personal-thing-lends': 'personal-things',
  'personal-thing-checklists': 'personal-things',
  'personal-thing-wishlist': 'personal-things',
  // Learn & AI
  'language-companion': 'language-companion',
  'inbox-triage': 'inbox-triage',
  'inbox-writing-samples': 'inbox-triage',
  // Professional
  'firewall-reviewer': 'firewall-reviewer',
  'cert-domain-tracker': 'cert-domain-tracker',
  'network-change-planner': 'network-change-planner',
  'phishing-checker': 'phishing-checker',
  'config-log-analyzer': 'config-log-analyzer',
  'iac-drift-cost': 'iac-drift-cost',
  'runbook-assistant': 'runbook-assistant',
  'dr-readiness': 'dr-readiness',
  'homelab-dashboard': 'homelab-dashboard',
  'meeting-actions': 'meeting-actions',
  'meeting-action-items': 'meeting-actions',
  'cert-prep': 'cert-prep',
  'cert-prep-flashcards': 'cert-prep',
  'gst-invoice': 'gst-invoice',
  'appointment-booking': 'appointment-booking',
  'inventory-tracker': 'inventory-tracker',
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
  if (DEFAULT_SENSITIVE_MODULE_IDS.has(raw) || DEFAULT_SENSITIVE_MODULE_IDS.has(canonical)) {
    return true;
  }
  if (overrides) {
    if (overrides[canonical]?.sensitive === true || overrides[raw]?.sensitive === true) {
      return true;
    }
  }
  return false;
}
