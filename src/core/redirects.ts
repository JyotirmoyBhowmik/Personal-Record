/**
 * Pure, zero-dependency 301/client redirect map enforcing the One-Hop Rule (docs/MERGE-RULES.md):
 * Every legacy flat route AND every superseded hierarchical route points straight to its
 * final STEP 3 canonical URL in a single hop, preserving query parameters.
 */

export const LEGACY_ROUTE_REDIRECTS: Readonly<Record<string, string>> = {
  // ---------------------------------------------------------------------------
  // Personal -> Money
  // ---------------------------------------------------------------------------
  '/personal/tax-tds': '/personal/money/tax-tds',
  '/personal/fd-sip-ladder': '/personal/money/investments?tab=fds-rds',
  '/personal/money/fd-sip-ladder': '/personal/money/investments?tab=fds-rds',
  '/personal/portfolio-tracker': '/personal/money/investments?tab=mutual-funds',
  '/personal/money/portfolio': '/personal/money/investments?tab=mutual-funds',
  '/personal/card-optimizer': '/personal/money/cards-rewards',
  '/personal/subscriptions': '/personal/money/bills/subscriptions',
  '/personal/utility-meters': '/personal/money/bills/utilities',
  '/personal/expense-splitter': '/personal/money/expense-splitter',

  // ---------------------------------------------------------------------------
  // Personal -> Home & Things (merged from Home + Wardrobe & Things)
  // ---------------------------------------------------------------------------
  '/personal/home': '/personal/home-things',
  '/personal/wardrobe-things': '/personal/home-things',
  '/personal/home-inventory': '/personal/home-things/assets-items?tab=rooms',
  '/personal/home/rooms-items': '/personal/home-things/assets-items?tab=rooms',
  '/personal/home-maintenance': '/personal/home-things/assets-items?tab=maintenance',
  '/personal/home/maintenance': '/personal/home-things/assets-items?tab=maintenance',
  '/personal/personal-things': '/personal/home-things/assets-items?tab=categories',
  '/personal/wardrobe-things/personal-things': '/personal/home-things/assets-items?tab=categories',
  '/personal/wardrobe': '/personal/home-things/wardrobe',
  '/personal/wardrobe-things/wardrobe': '/personal/home-things/wardrobe',

  // ---------------------------------------------------------------------------
  // Personal -> Kitchen & Food (merged Kitchen + Meal Plan + Shopping + LPG)
  // ---------------------------------------------------------------------------
  '/personal/kitchen': '/personal/kitchen-food/kitchen?tab=pantry',
  '/personal/kitchen-food/pantry': '/personal/kitchen-food/kitchen?tab=pantry',
  '/personal/meal-planner': '/personal/kitchen-food/kitchen?tab=meals',
  '/personal/kitchen-food/meal-planner': '/personal/kitchen-food/kitchen?tab=meals',
  '/personal/shopping': '/personal/kitchen-food/kitchen?tab=shopping',
  '/personal/kitchen-food/shopping': '/personal/kitchen-food/kitchen?tab=shopping',

  // ---------------------------------------------------------------------------
  // Personal -> Vault & Health
  // ---------------------------------------------------------------------------
  '/personal/vault': '/personal/vault-health',
  '/personal/document-vault': '/personal/vault-health/vault?tab=documents',
  '/personal/vault/documents': '/personal/vault-health/vault?tab=documents',
  '/personal/notes-vault': '/personal/vault-health/vault?tab=notes',
  '/personal/vault/notes': '/personal/vault-health/vault?tab=notes',

  // ---------------------------------------------------------------------------
  // Personal -> Plan & Learn (merged Language Companion + Cert Prep + Custom Decks)
  // ---------------------------------------------------------------------------
  '/personal/learn-ai': '/personal/plan-learn',
  '/personal/language-companion': '/personal/plan-learn/learn?tab=languages',
  '/personal/learn-ai/language-companion': '/personal/plan-learn/learn?tab=languages',
  '/professional/cert-prep': '/personal/plan-learn/learn?tab=certifications',
  '/professional/productivity-ai/cert-prep': '/personal/plan-learn/learn?tab=certifications',

  // ---------------------------------------------------------------------------
  // Personal -> Life Events (Relocation)
  // ---------------------------------------------------------------------------
  '/personal/relocation': '/personal/life-events/relocation',

  // ---------------------------------------------------------------------------
  // Professional -> Network & Security
  // ---------------------------------------------------------------------------
  '/professional/firewall-reviewer': '/professional/network-security/config-analyzer?tab=firewall',
  '/professional/network-security/firewall-reviewer':
    '/professional/network-security/config-analyzer?tab=firewall',
  '/professional/config-log-analyzer': '/professional/network-security/config-analyzer?tab=logs',
  '/professional/network-security/config-log-analyzer':
    '/professional/network-security/config-analyzer?tab=logs',
  '/professional/cert-domain-tracker': '/professional/network-security/cert-domain-tracker',
  '/professional/phishing-checker':
    '/professional/network-security/security-toolbox?tab=phishing',
  '/professional/network-security/phishing-checker':
    '/professional/network-security/security-toolbox?tab=phishing',
  '/professional/secrets-scanner': '/professional/network-security/security-toolbox?tab=secrets',
  '/professional/network-security/secrets-scanner':
    '/professional/network-security/security-toolbox?tab=secrets',

  // ---------------------------------------------------------------------------
  // Professional -> Cloud & Platform (Runbooks + Change Plans + DR Tests)
  // ---------------------------------------------------------------------------
  '/professional/iac-drift-cost': '/professional/cloud-platform/iac-drift-cost',
  '/professional/network-change-planner': '/professional/cloud-platform/operations?tab=changes',
  '/professional/network-security/network-change-planner':
    '/professional/cloud-platform/operations?tab=changes',
  '/professional/runbook-assistant': '/professional/cloud-platform/operations?tab=runbooks',
  '/professional/cloud-platform/runbook-assistant':
    '/professional/cloud-platform/operations?tab=runbooks',
  '/professional/dr-readiness': '/professional/cloud-platform/operations?tab=dr',
  '/professional/cloud-platform/dr-readiness': '/professional/cloud-platform/operations?tab=dr',
  '/professional/homelab-dashboard': '/professional/cloud-platform/homelab-dashboard',

  // ---------------------------------------------------------------------------
  // Professional -> Productivity & Knowledge (AI Assistant: Inbox + Meetings + Summarise + Rewrite)
  // ---------------------------------------------------------------------------
  '/professional/productivity-ai': '/professional/productivity-knowledge',
  '/personal/inbox-triage': '/professional/productivity-knowledge/ai-assistant?tab=inbox',
  '/personal/learn-ai/inbox-triage':
    '/professional/productivity-knowledge/ai-assistant?tab=inbox',
  '/professional/meeting-actions':
    '/professional/productivity-knowledge/ai-assistant?tab=meetings',
  '/professional/productivity-ai/meeting-actions':
    '/professional/productivity-knowledge/ai-assistant?tab=meetings',

  // ---------------------------------------------------------------------------
  // Professional -> Business
  // ---------------------------------------------------------------------------
  '/professional/gst-invoice': '/professional/business/gst-invoice',
  '/professional/appointment-booking': '/professional/business/appointment-booking',
  '/professional/inventory-tracker': '/professional/business/inventory-tracker',
  '/professional/clients': '/professional/business/clients-projects',
  '/professional/business/clients': '/professional/business/clients-projects',
  '/professional/business/shared-clients': '/professional/business/clients-projects',
  '/professional/business/suppliers': '/professional/business/clients-projects',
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
  const cleanSearch = search.replace(/^\?/, '').trim();
  if (!cleanSearch) return target;
  if (target.includes('?')) {
    const [, existingQs] = target.split('?', 2);
    const merged = new URLSearchParams(existingQs);
    for (const [k, v] of new URLSearchParams(cleanSearch).entries()) {
      if (!merged.has(k)) {
        merged.set(k, v);
      }
    }
    const base = target.slice(0, target.indexOf('?'));
    return `${base}?${merged.toString()}`;
  }
  return `${target}?${cleanSearch}`;
}

/**
 * Resolves a legacy pathname (with optional trailing slash and query string) to its
 * canonical one-hop redirect target URL, preserving query parameters safely.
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
 * into its canonical restructured route in a single hop.
 */
export function canonicalizeRoute(url: string): string {
  const qIndex = url.indexOf('?');
  const path = qIndex >= 0 ? url.slice(0, qIndex) : url;
  const search = qIndex >= 0 ? url.slice(qIndex) : '';
  return resolveLegacyRedirect(path, search) ?? url;
}
