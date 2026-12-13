export type SearchV2TypeFilter = 'all' | 'record' | 'module' | 'action';

export type NaturalQueryIntent =
  | 'warranties_expiring'
  | 'unpaid_invoices'
  | 'expiring_documents'
  | 'upcoming_bills'
  | 'low_stock'
  | 'open_risks'
  | 'expiring_certs';

export interface ParsedSearchV2Query {
  rawQuery: string;
  cleanQuery: string;
  intent: NaturalQueryIntent | null;
  intentLabel: string | null;
  moduleFilter: string | null;
  typeFilter: SearchV2TypeFilter;
  tagFilter: string | null;
  dateFrom: string | null;
  dateTo: string | null;
}

export interface SearchV2Hit {
  uid: string;
  kind: 'record' | 'module' | 'action';
  moduleId: string;
  moduleTitle: string;
  recordId: string;
  title: string;
  subtitle: string;
  preview: string;
  route: string;
  date?: string | null;
  tags: string[];
  score: number;
  locked?: boolean;
  actionId?: string;
}

export interface CommandPaletteAction {
  id: string;
  title: string;
  subtitle: string;
  route: string;
  moduleId: string;
  keywords: string[];
  eventName?: string;
}

export const COMMAND_PALETTE_ACTIONS: CommandPaletteAction[] = [
  {
    id: 'add-expense',
    title: 'Add expense',
    subtitle: 'Log a new business expense or split expense',
    route: '/professional/business/business-expenses?action=new',
    moduleId: 'business-expenses',
    keywords: ['add expense', 'new expense', 'receipt', 'spend', 'gst itc'],
  },
  {
    id: 'open-calendar',
    title: 'Open calendar',
    subtitle: 'View upcoming 30-day agenda, month grid, and overdue reminders',
    route: '/personal/plan-learn/calendar-reminders',
    moduleId: 'calendar-reminders',
    keywords: ['open calendar', 'reminders', 'schedule', 'agenda', 'due dates'],
  },
  {
    id: 'scan-receipt',
    title: 'Scan receipt or invoice',
    subtitle: 'Extract merchant, GST, date & warranty in-browser (OCR) and prefill modules',
    route: '/?capture=receipt',
    moduleId: 'business-expenses',
    keywords: ['scan receipt', 'ocr', 'invoice capture', 'pdf', 'photo'],
    eventName: 'pr:open-receipt-capture',
  },
  {
    id: 'add-bill',
    title: 'Add bill or subscription',
    subtitle: 'Record a recurring bill, utility meter, or subscription',
    route: '/personal/money/bills?action=new',
    moduleId: 'bills',
    keywords: ['add bill', 'subscription', 'utility', 'recurring'],
  },
  {
    id: 'add-asset',
    title: 'Add asset or warranty item',
    subtitle: 'Register a home or personal item with warranty & invoice',
    route: '/personal/home-things/assets-items?action=new',
    moduleId: 'assets-items',
    keywords: ['add asset', 'warranty', 'inventory', 'device'],
  },
  {
    id: 'create-invoice',
    title: 'Create GST invoice',
    subtitle: 'Draft a GST-compliant invoice or generate from project time',
    route: '/professional/business/gst-invoice?action=new',
    moduleId: 'gst-invoice',
    keywords: ['create invoice', 'gst', 'billing', 'client invoice'],
  },
  {
    id: 'add-insurance',
    title: 'Add insurance policy',
    subtitle: 'Track life, health, motor, or home insurance policy renewals',
    route: '/personal/money/insurance?action=new',
    moduleId: 'insurance',
    keywords: ['add insurance', 'policy', 'health', 'motor', 'term'],
  },
  {
    id: 'log-journal',
    title: 'Log work journal entry',
    subtitle: 'Capture a daily win, ADR, incident, or 1:1 note',
    route: '/professional/productivity-knowledge/work-journal?action=new',
    moduleId: 'work-journal',
    keywords: ['work journal', 'brag doc', 'appraisal', 'win'],
  },
  {
    id: 'open-relocation',
    title: 'Open Relocation workspace',
    subtitle: 'Manage India relocation plan, countdown, tasks, and cross-module automations',
    route: '/personal/life-events/relocation',
    moduleId: 'relocation',
    keywords: ['relocation', 'move', 'city transfer', 'packers', 'handover', 'kyc'],
  },
  {
    id: 'relocation-budget',
    title: 'Relocation Budget & Cash-Flow',
    subtitle: 'Review estimate vs actuals, monthly cash-flow, first-salary liquidity, and CSV export',
    route: '/personal/life-events/relocation?tab=costs',
    moduleId: 'relocation',
    keywords: ['relocation budget', 'moving costs', 'reimbursement', 'deposit', 'cash flow'],
  },
  {
    id: 'relocation-automations',
    title: 'Relocation Cross-Module Automations',
    subtitle: 'Preview & toggle automations across Vault, Assets, Shopping, Bills, Vehicles, and AI Drafts',
    route: '/personal/life-events/relocation?tab=automations',
    moduleId: 'relocation',
    keywords: ['relocation automations', 'cross module', 'binder', 'export', 'vault checklist'],
  },
  {
    id: 'open-data-quality',
    title: 'Open Data Quality report',
    subtitle: 'Inspect duplicates, missing invoices, expiring docs, and orphan links',
    route: '/admin/data?tab=quality',
    moduleId: 'admin',
    keywords: ['data quality', 'duplicates', 'orphans', 'cleanup', 'hygiene'],
  },
  {
    id: 'open-notifications',
    title: 'Open Notification Centre',
    subtitle: 'Review unread alerts, digests, and snoozed reminders',
    route: '/?notifications=open',
    moduleId: 'calendar-reminders',
    keywords: ['notifications', 'alerts', 'digest', 'bell', 'inbox'],
    eventName: 'pr:open-notification-centre',
  },
];

export const SUGGESTED_NATURAL_QUERIES = [
  'warranties expiring this month',
  'unpaid invoices',
  'upcoming bills',
  'expiring documents',
  'open risks',
  'low stock',
];

export const RECENT_SEARCHES_KEY = 'pr_recent_searches_v2';

export function loadRecentSearches(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

export function saveRecentSearch(query: string): string[] {
  const cleaned = query.trim();
  if (!cleaned || typeof window === 'undefined') return loadRecentSearches();
  const prev = loadRecentSearches().filter((q) => q.toLowerCase() !== cleaned.toLowerCase());
  const next = [cleaned, ...prev].slice(0, 8);
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  return next;
}

export function clearRecentSearches(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function levenshteinDistance(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  const prev = new Array<number>(t.length + 1);
  const curr = new Array<number>(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;
  for (let i = 1; i <= s.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= t.length; j++) prev[j] = curr[j];
  }
  return prev[t.length];
}

/**
 * Typo-tolerant token similarity score (0..100).
 * Handles exact prefix matches, substring hits, and 1-2 character typos for tokens >= 4 chars.
 */
export function computeFuzzyMatchScore(query: string, candidateText: string): number {
  const q = query.trim().toLowerCase();
  const hay = candidateText.toLowerCase();
  if (!q || !hay) return 0;
  if (hay === q) return 100;
  if (hay.startsWith(q)) return 92;
  if (hay.includes(q)) return 82;

  const qTokens = q.split(/\s+/).filter(Boolean);
  const hayTokens = hay.split(/[^a-z0-9]+/).filter(Boolean);
  if (qTokens.length === 0 || hayTokens.length === 0) return 0;

  let total = 0;
  let matchedCount = 0;
  for (const qt of qTokens) {
    let best = 0;
    for (const ht of hayTokens) {
      if (ht === qt) {
        best = Math.max(best, 95);
        break;
      }
      if (ht.startsWith(qt)) {
        best = Math.max(best, 84);
      } else if (qt.length >= 4 && ht.length >= 3) {
        const dist = levenshteinDistance(qt, ht);
        const maxAllowed = qt.length >= 7 ? 2 : 1;
        if (dist <= maxAllowed) {
          best = Math.max(best, dist === 1 ? 72 : 58);
        }
      }
    }
    if (best > 0) {
      matchedCount += 1;
      total += best;
    }
  }

  if (matchedCount === 0) return 0;
  const coverage = matchedCount / qTokens.length;
  return Math.round((total / qTokens.length) * (0.45 + 0.55 * coverage));
}

function monthBoundsIso(now: Date): { start: string; end: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/**
 * Parses natural queries ("warranties expiring this month", "unpaid invoices", etc.)
 * and inline filter tokens (`module:bills tag:tax type:record after:2026-01-01`).
 */
export function parseNaturalSearchQuery(
  rawQuery: string,
  overrides?: {
    module?: string | null;
    type?: SearchV2TypeFilter;
    tag?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
    now?: Date;
  },
): ParsedSearchV2Query {
  const now = overrides?.now ?? new Date();
  let moduleFilter: string | null = overrides?.module?.trim() || null;
  let typeFilter: SearchV2TypeFilter = overrides?.type ?? 'all';
  let tagFilter: string | null = overrides?.tag?.trim().toLowerCase() || null;
  let dateFrom: string | null = overrides?.dateFrom?.trim() || null;
  let dateTo: string | null = overrides?.dateTo?.trim() || null;

  const remaining: string[] = [];
  for (const token of rawQuery.trim().split(/\s+/).filter(Boolean)) {
    const lower = token.toLowerCase();
    if (lower.startsWith('module:')) {
      moduleFilter = token.slice(7).trim() || moduleFilter;
    } else if (lower.startsWith('tag:') || lower.startsWith('#')) {
      tagFilter = (lower.startsWith('#') ? token.slice(1) : token.slice(4)).trim().toLowerCase() || tagFilter;
    } else if (lower.startsWith('type:')) {
      const val = lower.slice(5) as SearchV2TypeFilter;
      if (['all', 'record', 'module', 'action'].includes(val)) typeFilter = val;
    } else if (lower.startsWith('after:') || lower.startsWith('from:')) {
      dateFrom = token.split(':')[1] || dateFrom;
    } else if (lower.startsWith('before:') || lower.startsWith('to:')) {
      dateTo = token.split(':')[1] || dateTo;
    } else {
      remaining.push(token);
    }
  }

  const cleanQuery = remaining.join(' ').trim();
  const normalized = cleanQuery.toLowerCase();
  const { start: monthStart, end: monthEnd } = monthBoundsIso(now);
  const plus30 = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
  const todayIso = now.toISOString().slice(0, 10);

  let intent: NaturalQueryIntent | null = null;
  let intentLabel: string | null = null;

  if (/\bwarrant(?:y|ies)\b.*\b(expir|this month|soon|due)\b|\bexpir\w*\s+warrant(?:y|ies)\b/.test(normalized)) {
    intent = 'warranties_expiring';
    intentLabel = normalized.includes('this month')
      ? 'Warranties expiring this month'
      : 'Warranties expiring within 30 days';
    moduleFilter = moduleFilter ?? 'assets-items';
    if (normalized.includes('this month')) {
      dateFrom = dateFrom ?? monthStart;
      dateTo = dateTo ?? monthEnd;
    } else {
      dateFrom = dateFrom ?? todayIso;
      dateTo = dateTo ?? plus30;
    }
  } else if (/\b(unpaid|overdue|pending)\s+invoices?\b|\binvoices?\s+(unpaid|overdue|pending)\b/.test(normalized)) {
    intent = 'unpaid_invoices';
    intentLabel = 'Unpaid & overdue invoices';
    moduleFilter = moduleFilter ?? 'gst-invoice';
  } else if (/\b(expir\w*)\s+(doc|document|passport|id|certificate)s?\b|\b(doc|document|passport)s?\s+expir\w*/.test(normalized)) {
    intent = 'expiring_documents';
    intentLabel = 'Documents expiring soon';
    moduleFilter = moduleFilter ?? 'vault';
    dateFrom = dateFrom ?? todayIso;
    dateTo = dateTo ?? plus30;
  } else if (/\b(upcoming|overdue|due)\s+bills?\b|\bbills?\s+(due|overdue|this week|this month)\b/.test(normalized)) {
    intent = 'upcoming_bills';
    intentLabel = 'Upcoming & overdue bills';
    moduleFilter = moduleFilter ?? 'bills';
  } else if (/\blow\s+stock\b|\bpantry\s+(low|expir)\b|\bexpir\w*\s+(food|pantry)\b/.test(normalized)) {
    intent = 'low_stock';
    intentLabel = 'Low stock & expiring pantry items';
    moduleFilter = moduleFilter ?? 'kitchen';
  } else if (/\b(open|high|overdue|critical)\s+risks?\b/.test(normalized)) {
    intent = 'open_risks';
    intentLabel = 'Open & high risks';
    moduleFilter = moduleFilter ?? 'risk-compliance';
  } else if (/\bcertif\w*\s+expir\w*|\bexpir\w*\s+certif\w*|\bcpe\s+due\b/.test(normalized)) {
    intent = 'expiring_certs';
    intentLabel = 'Certifications expiring soon';
    moduleFilter = moduleFilter ?? 'certifications-cpe';
  }

  return {
    rawQuery,
    cleanQuery,
    intent,
    intentLabel,
    moduleFilter,
    typeFilter,
    tagFilter,
    dateFrom,
    dateTo,
  };
}
