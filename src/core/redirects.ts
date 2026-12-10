/**
 * Pure, zero-dependency 301 redirect map from every legacy flat route
 * to its restructured hierarchical route under Personal (6 groups) and Professional (4 groups).
 * Safe to import in Next.js proxy.ts, server components, client components, and unit tests.
 */

export const LEGACY_ROUTE_REDIRECTS: Readonly<Record<string, string>> = {
  // Personal -> Money
  '/personal/tax-tds': '/personal/money/tax-tds',
  '/personal/fd-sip-ladder': '/personal/money/fd-sip-ladder',
  '/personal/portfolio-tracker': '/personal/money/portfolio',
  '/personal/card-optimizer': '/personal/money/cards-rewards',
  '/personal/subscriptions': '/personal/money/bills/subscriptions',
  '/personal/utility-meters': '/personal/money/bills/utilities',
  '/personal/expense-splitter': '/personal/money/expense-splitter',
  // Personal -> Home
  '/personal/home-inventory': '/personal/home/rooms-items',
  '/personal/home-maintenance': '/personal/home/maintenance',
  // Personal -> Kitchen & Food
  '/personal/kitchen': '/personal/kitchen-food/pantry',
  '/personal/meal-planner': '/personal/kitchen-food/meal-planner',
  '/personal/shopping': '/personal/kitchen-food/shopping',
  // Personal -> Wardrobe & Things
  '/personal/wardrobe': '/personal/wardrobe-things/wardrobe',
  '/personal/personal-things': '/personal/wardrobe-things/personal-things',
  // Personal -> Vault
  '/personal/document-vault': '/personal/vault/documents',
  '/personal/notes-vault': '/personal/vault/notes',
  // Personal -> Learn & AI
  '/personal/language-companion': '/personal/learn-ai/language-companion',
  '/personal/inbox-triage': '/personal/learn-ai/inbox-triage',
  // Professional -> Network & Security
  '/professional/firewall-reviewer': '/professional/network-security/firewall-reviewer',
  '/professional/cert-domain-tracker': '/professional/network-security/cert-domain-tracker',
  '/professional/network-change-planner': '/professional/network-security/network-change-planner',
  '/professional/phishing-checker': '/professional/network-security/phishing-checker',
  '/professional/secrets-scanner': '/professional/network-security/secrets-scanner',
  '/professional/config-log-analyzer': '/professional/network-security/config-log-analyzer',
  // Professional -> Cloud & Platform
  '/professional/iac-drift-cost': '/professional/cloud-platform/iac-drift-cost',
  '/professional/runbook-assistant': '/professional/cloud-platform/runbook-assistant',
  '/professional/dr-readiness': '/professional/cloud-platform/dr-readiness',
  '/professional/homelab-dashboard': '/professional/cloud-platform/homelab-dashboard',
  // Professional -> Productivity & AI
  '/professional/meeting-actions': '/professional/productivity-ai/meeting-actions',
  '/professional/cert-prep': '/professional/productivity-ai/cert-prep',
  // Professional -> Business
  '/professional/gst-invoice': '/professional/business/gst-invoice',
  '/professional/appointment-booking': '/professional/business/appointment-booking',
  '/professional/inventory-tracker': '/professional/business/inventory-tracker',
};

/**
 * Post-authentication redirects from old settings/admin subpaths to the moved /admin/* structure.
 * Evaluated only AFTER Level 1 authentication succeeds so unauthenticated requests never see 301 targets.
 */
export const POST_AUTH_REDIRECTS: Readonly<Record<string, string>> = {
  '/settings': '/admin/settings',
  '/settings/backup': '/admin/backup',
  '/admin/email-alerts': '/admin/email',
  '/admin/audit-log': '/admin/audit',
};

function appendSearchParams(target: string, search: string): string {
  if (!search) return target;
  const prefix = search.startsWith('?') ? search : `?${search}`;
  return `${target}${prefix}`;
}

/**
 * Resolves a legacy pathname (with optional trailing slash and query string) to its
 * canonical 301 target URL, preserving query parameters.
 */
export function resolveLegacyRedirect(pathname: string, search = ''): string | null {
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const target = LEGACY_ROUTE_REDIRECTS[normalized];
  if (!target) return null;
  return appendSearchParams(target, search);
}

export function resolvePostAuthRedirect(pathname: string, search = ''): string | null {
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const target = POST_AUTH_REDIRECTS[normalized];
  if (!target) return null;
  return appendSearchParams(target, search);
}

/**
 * Converts any legacy deep-link URL (e.g. `/personal/kitchen?tab=needed&recordId=abc`)
 * into its canonical restructured route.
 */
export function canonicalizeRoute(url: string): string {
  const qIndex = url.indexOf('?');
  const path = qIndex >= 0 ? url.slice(0, qIndex) : url;
  const search = qIndex >= 0 ? url.slice(qIndex) : '';
  return resolveLegacyRedirect(path, search) ?? url;
}
