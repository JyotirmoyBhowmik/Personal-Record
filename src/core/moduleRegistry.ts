import {
  IndianRupee,
  CalendarClock,
  TrendingUp,
  CreditCard,
  Repeat,
  Users,
  Wrench,
  Gauge,
  Lock,
  UtensilsCrossed,
  Languages,
  MailCheck,
  ShieldAlert,
  GlobeLock,
  GitBranch,
  Fish,
  KeyRound,
  CloudCog,
  BookOpenCheck,
  DatabaseBackup,
  Server,
  TerminalSquare,
  ListChecks,
  GraduationCap,
  FileSpreadsheet,
  CalendarCheck2,
  PackageSearch,
  NotebookPen,
  ShoppingCart,
  Utensils,
  Backpack,
  Home,
  type LucideIcon,
} from 'lucide-react';
import { db, getSetting, setSetting } from '../lib/db';
import { HangerIcon } from '../modules/wardrobe/components/HangerIcon';
import { computeCareReminders, isActiveWardrobeStatus } from '../modules/wardrobe/engine';
import type { Outfit, WardrobeItem } from '../modules/wardrobe/types';
import {
  computeKitchenStatus,
  countKitchenStatuses,
  estimateLpgCylinder,
  formatQty as formatKitchenQty,
} from '../modules/kitchen/engine';
import type { KitchenItem, KitchenRecipe, LpgCylinderEntry } from '../modules/kitchen/types';
import {
  getDueMaintenanceAlerts,
  getLendOverdueDays,
  getOverdueLends,
  getWarrantyBuckets,
} from '../modules/personal-things/engine';
import type {
  CarryChecklist,
  LendRecord,
  PersonalThing,
} from '../modules/personal-things/types';
import { getHomeInventoryAttentionEntries } from '../modules/home-inventory/engine';
import type {
  HomeItem,
  HomeMaintenanceTask,
  HomeRoom,
  HomeWishlistItem,
} from '../modules/home-inventory/types';

export type TopSection = 'personal' | 'professional';

export type ModuleGroupId =
  | 'daily'
  | 'home-and-things'
  | 'finance'
  | 'network-security'
  | 'cloud-ops'
  | 'work-business';

export type AccentColor =
  | 'blue'
  | 'emerald'
  | 'amber'
  | 'violet'
  | 'rose'
  | 'cyan'
  | 'indigo'
  | 'teal'
  | 'slate';

export const ACCENT_ICON_CLASSES: Record<AccentColor, string> = {
  blue: 'text-blue-700 dark:text-blue-400',
  emerald: 'text-emerald-700 dark:text-emerald-400',
  amber: 'text-amber-700 dark:text-amber-400',
  violet: 'text-violet-700 dark:text-violet-400',
  rose: 'text-rose-700 dark:text-rose-400',
  cyan: 'text-cyan-700 dark:text-cyan-400',
  indigo: 'text-indigo-700 dark:text-indigo-400',
  teal: 'text-teal-700 dark:text-teal-400',
  slate: 'text-slate-700 dark:text-slate-300',
};

export const ACCENT_SURFACE_CLASSES: Record<AccentColor, string> = {
  blue: 'bg-blue-500/10 text-blue-700 dark:text-blue-400',
  emerald: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  amber: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  violet: 'bg-violet-500/10 text-violet-700 dark:text-violet-400',
  rose: 'bg-rose-500/10 text-rose-700 dark:text-rose-400',
  cyan: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-400',
  indigo: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-400',
  teal: 'bg-teal-500/10 text-teal-700 dark:text-teal-400',
  slate: 'bg-slate-500/10 text-slate-700 dark:text-slate-300',
};

export interface ModuleGroupDefinition {
  id: ModuleGroupId;
  title: string;
  description: string;
  order: number;
}

/**
 * Data-driven group order.
 * Move any module between groups simply by changing its `group` property in MODULE_REGISTRY.
 */
export const MODULE_GROUPS: readonly ModuleGroupDefinition[] = [
  {
    id: 'daily',
    title: 'Daily',
    description: 'Notes, shopping, kitchen, meals, recurring subscriptions, and daily communication.',
    order: 1,
  },
  {
    id: 'home-and-things',
    title: 'Home and Things',
    description: 'Home inventory, wardrobe, personal belongings, appliances, meters, encrypted docs, and splits.',
    order: 2,
  },
  {
    id: 'finance',
    title: 'Personal Finance (India)',
    description: 'Indian tax regimes, FD & SIP ladders, mutual fund portfolio, and credit card rewards.',
    order: 3,
  },
  {
    id: 'network-security',
    title: 'Network & Security',
    description: 'Firewall audits, TLS/DNS expiry monitoring, network MOPs, phishing analysis, and secret scanning.',
    order: 4,
  },
  {
    id: 'cloud-ops',
    title: 'Cloud & Operations',
    description: 'IaC drift & cost, incident runbooks, DR readiness, homelab nodes, and log analysis.',
    order: 5,
  },
  {
    id: 'work-business',
    title: 'Work & Small Business',
    description: 'Meeting actions, certification prep, India GST invoicing, client bookings, and SKU stock.',
    order: 6,
  },
] as const;

export interface ModuleQuickAdd {
  label: string;
  route: string;
  featuredOnHome?: boolean;
}

export interface SearchableRecord {
  recordId: string;
  moduleId: string;
  title: string;
  subtitle?: string;
  fields: Record<string, string>;
  route: string;
  updatedAt?: string;
}

export interface AttentionItem {
  id: string;
  moduleId: string;
  moduleTitle: string;
  title: string;
  detail: string;
  severity: 'high' | 'medium' | 'info';
  route: string;
}

export interface RecentRecordEntry {
  key: string;
  moduleId: string;
  recordId: string;
  title: string;
  subtitle?: string;
  route: string;
  touchedAt: string;
}

export interface ModuleRegistryEntry {
  id: string;
  title: string;
  shortDescription: string;
  icon: LucideIcon;
  route: string;
  group: ModuleGroupId;
  accentColor: AccentColor;
  keywords: string[];
  searchableFields: string[];
  getSummary: () => Promise<string>;
  quickAdd?: ModuleQuickAdd;
  extractRecords?: (data: unknown) => SearchableRecord[];
  getAttentionItems?: (data: unknown) => AttentionItem[];
  // Backwards-compatible metadata used by ModuleShell & existing modules
  section: TopSection;
  category: string;
  sensitive?: boolean;
  offlineCapable: boolean;
  aiPowered?: boolean;
  planned?: boolean;
  relatedLiveRoute?: string;
  relatedLiveTitle?: string;
  help: {
    summary: string;
    tips: string[];
  };
}

// ---------------------------------------------------------------------------
// Internal helpers for reading existing Dexie module data safely
// ---------------------------------------------------------------------------

async function readState(moduleId: string): Promise<unknown> {
  const row = await db.moduleStates.get(moduleId);
  return row?.data;
}

function asArray(val: unknown): Record<string, unknown>[] {
  return Array.isArray(val) ? (val.filter((x) => x && typeof x === 'object') as Record<string, unknown>[]) : [];
}

function asObj(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function str(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return '';
}

function num(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function plural(count: number, singular: string, pluralForm?: string): string {
  return `${count} ${count === 1 ? singular : (pluralForm ?? `${singular}s`)}`;
}

function daysUntilDate(isoDate: string): number | null {
  if (!isoDate) return null;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  return Math.round((target - startOfToday) / (1000 * 60 * 60 * 24));
}

function formatInrCompact(amount: number): string {
  if (!Number.isFinite(amount) || amount === 0) return '₹0';
  if (Math.abs(amount) >= 100000) return `₹${(amount / 100000).toFixed(1)}L`;
  if (Math.abs(amount) >= 1000) return `₹${(amount / 1000).toFixed(1)}k`;
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

function recordUrl(route: string, recordId: string): string {
  return `${route}?record=${encodeURIComponent(recordId)}`;
}

function buildGenericArrayExtractor(
  moduleId: string,
  route: string,
  titleKeys: string[],
  subtitleKeys: string[],
  fieldKeys: string[],
) {
  return (data: unknown): SearchableRecord[] => {
    const items = asArray(data);
    return items.map((item, idx) => {
      const recordId = str(item.id) || `${moduleId}-${idx}`;
      const title =
        titleKeys.map((k) => str(item[k])).find(Boolean) || `${moduleId} item ${idx + 1}`;
      const subtitleParts = subtitleKeys.map((k) => str(item[k])).filter(Boolean);
      const fields: Record<string, string> = {};
      for (const k of fieldKeys) {
        const v = item[k];
        if (Array.isArray(v)) {
          fields[k] = v.map(str).filter(Boolean).join(', ');
        } else {
          const s = str(v);
          if (s) fields[k] = s;
        }
      }
      return {
        recordId,
        moduleId,
        title,
        subtitle: subtitleParts.join(' · ') || undefined,
        fields,
        route: recordUrl(route, recordId),
        updatedAt: str(item.updatedAt) || str(item.createdAt) || str(item.date) || undefined,
      };
    });
  };
}

// ---------------------------------------------------------------------------
// 1. EXISTING MODULES (All 27 currently implemented modules — registered first)
// ---------------------------------------------------------------------------

export const EXISTING_MODULES: ModuleRegistryEntry[] = [
  // ---- PERSONAL FINANCE (INDIA) ----
  {
    id: 'tax-tds',
    section: 'personal',
    category: 'Personal Finance',
    group: 'finance',
    accentColor: 'emerald',
    title: 'Tax & TDS Helper',
    shortDescription: 'India Old vs New regime comparison, salary structure, 80C/80D/HRA & monthly TDS.',
    route: '/personal/tax-tds',
    icon: IndianRupee,
    keywords: ['tax', 'tds', 'india', 'itr', 'salary', 'hra', '80c', '80d', 'new regime', 'old regime'],
    searchableFields: ['fy', 'basicSalary', 'tdsAlreadyPaid'],
    sensitive: true,
    offlineCapable: true,
    quickAdd: { label: 'Update Tax Plan', route: '/personal/tax-tds?action=add' },
    getSummary: async () => {
      const obj = asObj(await readState('tax-tds'));
      if (!obj) return 'Not configured';
      const sal = asObj(obj.salary);
      const gross = sal
        ? (num(sal.basic) + num(sal.hra) + num(sal.specialAllowance) + num(sal.otherAllowancesMonthly)) * 12 +
          num(sal.ltaAnnual) +
          num(sal.bonusAnnual)
        : num(obj.basicSalary) + num(obj.hraReceived) + num(obj.specialAllowance) + num(obj.bonusAndOther);
      const fy = str(obj.fy) || '2026-27';
      return gross > 0 ? `FY ${fy} · ${formatInrCompact(gross)} gross` : `FY ${fy} draft`;
    },
    extractRecords: (data) => {
      const obj = asObj(data);
      if (!obj) return [];
      const sal = asObj(obj.salary);
      const gross = sal
        ? (num(sal.basic) + num(sal.hra) + num(sal.specialAllowance) + num(sal.otherAllowancesMonthly)) * 12 +
          num(sal.ltaAnnual) +
          num(sal.bonusAnnual)
        : num(obj.basicSalary) + num(obj.hraReceived) + num(obj.specialAllowance) + num(obj.bonusAndOther);
      const fy = str(obj.fy) || '2026-27';
      return [
        {
          recordId: 'tax-profile',
          moduleId: 'tax-tds',
          title: `FY ${fy} Tax & TDS Profile`,
          subtitle: `Gross salary ${formatInrCompact(gross)}`,
          fields: {
            fy,
            basicSalary: sal ? str(num(sal.basic) * 12) : str(obj.basicSalary),
            tdsAlreadyPaid: Array.isArray(obj.monthlyTds)
              ? String((obj.monthlyTds as unknown[]).reduce<number>((s, v) => s + num(v), 0))
              : str(obj.tdsAlreadyPaid),
            summary: `FY ${fy} Gross ${gross} Form 16 26AS AIS TDS`,
          },
          route: '/personal/tax-tds',
        },
      ];
    },
    getAttentionItems: (data) => {
      const obj = asObj(data);
      if (!obj) return [];
      const checks = asArray(obj.checklist);
      const pending = checks.filter((c) => !c.done).length;
      if (pending > 0 && checks.length > 0) {
        return [
          {
            id: 'tax-reconcile',
            moduleId: 'tax-tds',
            moduleTitle: 'Tax & TDS Helper',
            title: `Form 16 / 26AS reconciliation (${pending} left)`,
            detail: `FY ${str(obj.fy) || '2026-27'} · Complete checklist before filing`,
            severity: 'info',
            route: '/personal/tax-tds',
          },
        ];
      }
      return [];
    },
    help: {
      summary:
        'Compare Indian income tax liability under New vs Old regimes using Admin-managed tax slabs, surcharge, 87A rebate, and 4% cess. Estimate only — not tax advice.',
      tips: [
        'Enter monthly salary components, other income, and monthly TDS deducted to track shortfall/refund and Advance Tax due dates.',
        'Edit tax slabs for any FY under Admin -> Reference Data and verify with the Income Tax Department.',
        'Export or import your monthly TDS schedule as JSON or CSV.',
      ],
    },
  },
  {
    id: 'fd-sip-ladder',
    section: 'personal',
    category: 'Personal Finance',
    group: 'finance',
    accentColor: 'emerald',
    title: 'FD & SIP Ladder Planner',
    shortDescription: 'FD, RD, and SIP ladder with gap view, TDS estimate, XIRR from manual NAVs & 30d/7d alerts.',
    route: '/personal/fd-sip-ladder',
    icon: CalendarClock,
    keywords: ['fd', 'rd', 'fixed deposit', 'recurring deposit', 'sip', 'ladder', 'maturity', 'xirr', 'bank'],
    searchableFields: ['institution', 'name', 'kind', 'notes'],
    sensitive: true,
    offlineCapable: true,
    quickAdd: { label: 'Add FD / RD / SIP Rung', route: '/personal/fd-sip-ladder?action=add' },
    getSummary: async () => {
      const list = asArray(await readState('fd-sip-ladder'));
      return list.length ? plural(list.length, 'rung') : 'No rungs yet';
    },
    extractRecords: buildGenericArrayExtractor(
      'fd-sip-ladder',
      '/personal/fd-sip-ladder',
      ['institution', 'name', 'kind'],
      ['kind', 'notes'],
      ['institution', 'name', 'kind', 'notes', 'amount', 'startDate'],
    ),
    getAttentionItems: (data) => {
      const items = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const item of items) {
        const kind = str(item.kind).toUpperCase();
        if (kind !== 'FD' && kind !== 'RD') continue;
        let maturityIso = str(item.endDate);
        if (!maturityIso) {
          const start = new Date(str(item.startDate));
          if (Number.isNaN(start.getTime())) continue;
          const maturity = new Date(start);
          maturity.setMonth(maturity.getMonth() + num(item.tenureMonths));
          maturityIso = maturity.toISOString();
        }
        const days = daysUntilDate(maturityIso);
        if (days !== null && days >= -7 && days <= 30) {
          const id = str(item.id) || str(item.institution);
          alerts.push({
            id: `fd-${id}`,
            moduleId: 'fd-sip-ladder',
            moduleTitle: 'FD & SIP Ladder',
            title: `${str(item.institution) || kind} ${kind} matures`,
            detail: days < 0 ? `Matured ${Math.abs(days)}d ago` : days === 0 ? 'Matures today' : `In ${days} days`,
            severity: days <= 7 ? 'high' : 'medium',
            route: recordUrl('/personal/fd-sip-ladder', id),
          });
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Plan Indian bank Fixed Deposits, Recurring Deposits, and stepped-up Mutual Fund SIPs with a 12-month ladder-gap view and manual NAV XIRR.',
      tips: [
        'Use the 12-month Ladder Gap view to spot months with zero FD/RD maturity.',
        'Open any SIP row to enter dated NAV points and compute annualized Decimal XIRR.',
      ],
    },
  },
  {
    id: 'portfolio-tracker',
    section: 'personal',
    category: 'Personal Finance',
    group: 'finance',
    accentColor: 'emerald',
    title: 'Mutual Fund & Portfolio Tracker',
    shortDescription: 'Holdings, AMFI NAV sync, returns, CAGR, and target allocation drift alerts.',
    route: '/personal/portfolio-tracker',
    icon: TrendingUp,
    keywords: ['mutual fund', 'portfolio', 'equity', 'debt', 'gold', 'nifty', 'rebalance', 'nav', 'amfi', 'cagr'],
    searchableFields: ['name', 'schemeCode', 'assetClass'],
    sensitive: true,
    offlineCapable: true,
    quickAdd: { label: 'Add Holding', route: '/personal/portfolio-tracker?action=add' },
    getSummary: async () => {
      const obj = asObj(await readState('portfolio-tracker'));
      const holdings = asArray(obj?.holdings);
      if (!holdings.length) return 'No holdings yet';
      const total = holdings.reduce((s, h) => s + num(h.currentValue), 0);
      return `${plural(holdings.length, 'holding')} · ${formatInrCompact(total)}`;
    },
    extractRecords: (data) => {
      const obj = asObj(data);
      const holdings = asArray(obj?.holdings);
      return holdings.map((h, idx) => {
        const recordId = str(h.id) || `holding-${idx}`;
        return {
          recordId,
          moduleId: 'portfolio-tracker',
          title: str(h.name) || `Holding ${idx + 1}`,
          subtitle: `${str(h.assetClass)} · ${formatInrCompact(num(h.currentValue))}`,
          fields: {
            name: str(h.name),
            schemeCode: str(h.schemeCode),
            assetClass: str(h.assetClass),
          },
          route: recordUrl('/personal/portfolio-tracker', recordId),
        };
      });
    },
    getAttentionItems: (data) => {
      const obj = asObj(data);
      const holdings = asArray(obj?.holdings);
      const targets = asObj(obj?.targets);
      if (!holdings.length || !targets) return [];
      const threshold = num(obj?.driftThresholdPct) || 5;
      const total = holdings.reduce((s, h) => s + num(h.currentValue), 0);
      if (total <= 0) return [];
      const alerts: AttentionItem[] = [];
      for (const cls of ['Equity', 'Debt', 'Gold', 'International']) {
        const val = holdings
          .filter((h) => str(h.assetClass) === cls)
          .reduce((s, h) => s + num(h.currentValue), 0);
        const drift = (val / total) * 100 - num(targets[cls]);
        if (Math.abs(drift) >= threshold) {
          alerts.push({
            id: `pf-drift-${cls}`,
            moduleId: 'portfolio-tracker',
            moduleTitle: 'Portfolio Tracker',
            title: `${cls} drifted ${drift > 0 ? '+' : ''}${drift.toFixed(1)}%`,
            detail: `Exceeds ±${threshold}% target allocation threshold`,
            severity: 'medium',
            route: '/personal/portfolio-tracker',
          });
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Monitor Indian mutual funds, ETFs, EPF/PPF, and gold allocations against your target mix with optional AMFI NAV sync.',
      tips: [
        'Add a 6-digit AMFI scheme code to any mutual fund to sync NAVs in one tap (falls back gracefully to manual NAVs).',
        'Adjust target percentages and drift threshold to see exact rupee Buy/Trim rebalancing steps.',
      ],
    },
  },
  {
    id: 'card-optimizer',
    section: 'personal',
    category: 'Personal Finance',
    group: 'finance',
    accentColor: 'emerald',
    title: 'Credit Card Rewards & Bill Optimizer',
    shortDescription: 'Last-4-only card register, fee waivers, reward caps, due dates, and best-card picker.',
    route: '/personal/card-optimizer',
    icon: CreditCard,
    keywords: ['credit card', 'rewards', 'points', 'hdfc', 'axis', 'amex', 'icici', 'bill', 'due date', 'last4'],
    searchableFields: ['name', 'issuer', 'last4'],
    sensitive: true,
    offlineCapable: true,
    quickAdd: { label: 'Add Credit Card', route: '/personal/card-optimizer?action=add' },
    getSummary: async () => {
      const cards = asArray(await readState('card-optimizer'));
      return cards.length ? plural(cards.length, 'card') : 'No cards saved';
    },
    extractRecords: buildGenericArrayExtractor(
      'card-optimizer',
      '/personal/card-optimizer',
      ['name'],
      ['issuer', 'last4'],
      ['name', 'issuer', 'last4'],
    ),
    getAttentionItems: (data) => {
      const cards = asArray(data);
      const todayDay = new Date().getDate();
      const alerts: AttentionItem[] = [];
      for (const c of cards) {
        const dueDay = num(c.dueDay);
        const bill = num(c.currentBill);
        if (!dueDay || bill <= 0) continue;
        const diff = dueDay >= todayDay ? dueDay - todayDay : 30 - todayDay + dueDay;
        if (diff <= 7) {
          const id = str(c.id) || str(c.name);
          alerts.push({
            id: `cc-due-${id}`,
            moduleId: 'card-optimizer',
            moduleTitle: 'Credit Cards',
            title: `${str(c.name)} bill due`,
            detail: `${formatInrCompact(bill)} · Due day ${dueDay} (~${diff}d)`,
            severity: diff <= 3 ? 'high' : 'medium',
            route: recordUrl('/personal/card-optimizer', id),
          });
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Avoid late fees and maximize effective return rate across Indian credit cards (HDFC, Axis, Amex, ICICI, SBI, etc.).',
      tips: [
        'Enter each card statement day, due day, point rupee value, and category earn rates (Dining, Travel, Utility, UPI, Online).',
        'Use the Spend Optimizer selector to immediately see which card yields the highest rupee value for a purchase.',
      ],
    },
  },

  // ---- DAILY (Existing modules fitting daily routines) ----
  {
    id: 'notes-vault',
    section: 'personal',
    category: 'Daily',
    group: 'daily',
    accentColor: 'blue',
    title: 'Notes Vault',
    shortDescription: 'Fast vault for words, masked numbers, checkable lists, snippets, and encrypted notes.',
    route: '/personal/notes-vault',
    icon: NotebookPen,
    keywords: ['notes', 'vault', 'word', 'number', 'list', 'quote', 'snippet', 'markdown', 'encrypted', 'flashcard'],
    searchableFields: ['title', 'body', 'tags', 'category', 'listItems', 'wordMeaning'],
    offlineCapable: true,
    quickAdd: {
      label: 'Add Note',
      route: '/personal/notes-vault?action=add',
      featuredOnHome: true,
    },
    getSummary: async () => {
      const rows = (await db.notesEntries.toArray()).filter((n) => !n.archived && !n.deletedAt);
      if (!rows.length) return 'No notes yet';
      const lockedCount = rows.filter((n) => n.sensitive).length;
      return lockedCount > 0
        ? `${plural(rows.length, 'note')} · ${lockedCount} locked`
        : plural(rows.length, 'note');
    },
    extractRecords: (data) => {
      const rows = asArray(data).filter((n) => !n.archived && !n.deletedAt);
      return rows.map((n, idx) => {
        const recordId = str(n.id) || `note-${idx}`;
        const sensitive = Boolean(n.sensitive);
        const tags = Array.isArray(n.tags) ? n.tags.map(str).filter(Boolean).join(' ') : '';
        const listObj = asObj(n.listData);
        const listItems = !sensitive && listObj
          ? asArray(listObj.items).map((i) => str(i.text)).filter(Boolean).join(' ')
          : '';
        const wordObj = asObj(n.wordData);
        const wordMeaning = !sensitive && wordObj
          ? [str(wordObj.term), str(wordObj.meaning), str(wordObj.language)].filter(Boolean).join(' ')
          : '';
        const sentenceObj = asObj(n.sentenceData);
        const bodyText = sensitive
          ? ''
          : [str(n.body), sentenceObj ? str(sentenceObj.text) : ''].filter(Boolean).join(' ');

        return {
          recordId,
          moduleId: 'notes-vault',
          title: str(n.title) || 'Untitled Note',
          subtitle: `${str(n.type) || 'note'} · ${str(n.category) || 'General'}${sensitive ? ' · Encrypted' : ''}`,
          fields: {
            title: str(n.title),
            category: str(n.category),
            tags,
            body: bodyText,
            listItems,
            wordMeaning,
          },
          route: recordUrl('/personal/notes-vault', recordId),
          updatedAt: str(n.updatedAt) || str(n.createdAt) || undefined,
        };
      });
    },
    help: {
      summary:
        'Keep important words, masked numbers/IDs, checkable lists, quotes/addresses, and markdown notes in one searchable local vault with optional AES-256-GCM encryption.',
      tips: [
        'Use Quick Capture to auto-detect numbers ("Passport: Z1234"), lists ("- item"), words ("term: meaning"), or quotes.',
        'Set a vault passphrase once to encrypt sensitive entries with PBKDF2-SHA256 (310,000 iterations) — auto-locks after 5 minutes idle.',
        'Press "n" for a new note, "/" to search with type-ahead, or open Practice Words for Leitner flashcard review.',
      ],
    },
  },
  {
    id: 'shopping',
    section: 'personal',
    category: 'Daily',
    group: 'daily',
    accentColor: 'emerald',
    title: 'Shopping',
    shortDescription: 'Multi-list shopping, aisle ordering, INR budgets, learned catalogue, wishlist & spend insights.',
    route: '/personal/shopping',
    icon: ShoppingCart,
    keywords: ['shopping', 'list', 'buy', 'groceries', 'store', 'aisle', 'cart', 'budget', 'wishlist', 'catalogue'],
    searchableFields: ['name', 'store', 'category', 'brandPreference', 'notes', 'tags'],
    offlineCapable: true,
    quickAdd: {
      label: 'Add to Shopping List',
      route: '/personal/shopping?action=add',
      featuredOnHome: true,
    },
    getSummary: async () => {
      const items = (await db.shoppingItems.toArray()).filter((i) => !i.archived);
      const unchecked = items.filter((i) => !i.checked);
      if (!unchecked.length) {
        const listCount = (await db.shoppingLists.toArray()).filter((l) => !l.archived).length;
        return listCount > 1 ? `${listCount} lists · All bought` : 'Quick list ready';
      }
      const urgent = unchecked.filter((i) => i.priority === 'urgent').length;
      return urgent > 0 ? `${unchecked.length} to buy · ${urgent} urgent` : `${unchecked.length} to buy`;
    },
    extractRecords: (data) => {
      // Support structured { lists, items, wishlist } snapshot from live Dexie tables
      const obj = asObj(data);
      if (obj && (Array.isArray(obj.items) || Array.isArray(obj.lists) || Array.isArray(obj.wishlist))) {
        const lists = asArray(obj.lists).filter((l) => !l.archived);
        const listNameById = new Map(lists.map((l) => [str(l.id), str(l.name)]));
        const listStoreById = new Map(lists.map((l) => [str(l.id), str(l.store)]));
        const records: SearchableRecord[] = [];

        for (const l of lists) {
          const id = str(l.id);
          if (!id) continue;
          records.push({
            recordId: id,
            moduleId: 'shopping',
            title: str(l.name) || 'Shopping List',
            subtitle: [str(l.store), str(l.status)].filter(Boolean).join(' · ') || 'Shopping list',
            fields: {
              name: str(l.name),
              store: str(l.store),
              notes: str(l.notes),
            },
            route: recordUrl('/personal/shopping', id),
            updatedAt: str(l.updatedAt) || str(l.createdAt) || undefined,
          });
        }

        for (const item of asArray(obj.items).filter((i) => !i.archived)) {
          const id = str(item.id);
          if (!id) continue;
          const listName = listNameById.get(str(item.listId)) || 'Quick list';
          const store = listStoreById.get(str(item.listId)) || '';
          records.push({
            recordId: id,
            moduleId: 'shopping',
            title: str(item.name) || 'Shopping Item',
            subtitle: `${listName} · ${str(item.category)}${item.priority === 'urgent' && !item.checked ? ' · Urgent' : ''}`,
            fields: {
              name: str(item.name),
              category: str(item.category),
              store,
              brandPreference: str(item.brandPreference),
              notes: str(item.notes),
            },
            route: recordUrl('/personal/shopping', id),
            updatedAt: str(item.updatedAt) || str(item.createdAt) || undefined,
          });
        }

        for (const w of asArray(obj.wishlist).filter((x) => !x.archived)) {
          const id = str(w.id);
          if (!id) continue;
          records.push({
            recordId: id,
            moduleId: 'shopping',
            title: str(w.name) || 'Wishlist Item',
            subtitle: `Wishlist · ${str(w.category)}`,
            fields: {
              name: str(w.name),
              category: str(w.category),
              brandPreference: str(w.brandPreference),
              notes: str(w.notes),
            },
            route: recordUrl('/personal/shopping', id),
            updatedAt: str(w.updatedAt) || str(w.createdAt) || undefined,
          });
        }

        return records;
      }

      // Legacy array fallback
      return buildGenericArrayExtractor(
        'shopping',
        '/personal/shopping',
        ['name'],
        ['store', 'category'],
        ['name', 'store', 'category', 'tags'],
      )(data);
    },
    getAttentionItems: (data) => {
      const obj = asObj(data);
      const rawItems = obj && Array.isArray(obj.items) ? asArray(obj.items) : asArray(data);
      const lists = obj && Array.isArray(obj.lists) ? asArray(obj.lists) : [];
      const listById = new Map(lists.map((l) => [str(l.id), l]));

      // Surface unchecked URGENT items first with high severity
      const urgentUnchecked = rawItems.filter(
        (i) => !i.archived && !i.checked && str(i.priority).toLowerCase() === 'urgent',
      );

      if (urgentUnchecked.length > 0) {
        return urgentUnchecked.slice(0, 6).map((i, idx) => {
          const id = str(i.id) || `shop-urgent-${idx}`;
          const list = listById.get(str(i.listId));
          const listName = list ? str(list.name) : str(i.store) || 'Shopping';
          const qty = num(i.quantity);
          const unit = str(i.unit) === 'custom' ? str(i.customUnit) || 'unit' : str(i.unit);
          const qtyDetail = qty > 0 && unit ? `${qty} ${unit} · ` : '';
          return {
            id: `shopping-urgent-${id}`,
            moduleId: 'shopping',
            moduleTitle: 'Shopping',
            title: str(i.name) || 'Urgent shopping item',
            detail: `Urgent · ${qtyDetail}${listName}`,
            severity: 'high' as const,
            route: recordUrl('/personal/shopping', id),
          };
        });
      }

      // Legacy fallback: if data came from a plain array without priorities, surface unchecked items
      if (!obj && rawItems.length > 0) {
        const unchecked = rawItems.filter((i) => !i.archived && !i.checked);
        return unchecked.slice(0, 5).map((i, idx) => {
          const id = str(i.id) || `shop-${idx}`;
          return {
            id: `shopping-${id}`,
            moduleId: 'shopping',
            moduleTitle: 'Shopping',
            title: str(i.name) || 'Shopping item',
            detail: str(i.store) ? `Unchecked · ${str(i.store)}` : 'Unchecked on shopping list',
            severity: 'info' as const,
            route: recordUrl('/personal/shopping', id),
          };
        });
      }

      return [];
    },
    help: {
      summary:
        'Manage multiple shopping lists with an always-ready Quick list, custom store aisle order, INR budgets, auto-learned price Catalogue, Wishlist, and monthly spend charts.',
      tips: [
        'Swipe right or left on any item on mobile to move it in or out of the collapsed "In cart" section.',
        'Complete a trip to save actual prices, automatically update your Catalogue, and track per-item price changes over time.',
        'Use Templates (Weekly groceries, Monthly essentials, Festival shopping) or Repeat Last Completed to build lists in one tap.',
      ],
    },
  },
  {
    id: 'kitchen',
    section: 'personal',
    category: 'Daily',
    group: 'daily',
    accentColor: 'amber',
    title: 'Kitchen',
    shortDescription: 'Groceries, spices, cooking essentials, utensils, expiry tracking, LPG cylinder & recipes.',
    route: '/personal/kitchen',
    icon: Utensils,
    keywords: [
      'kitchen',
      'pantry',
      'fridge',
      'spices',
      'masala',
      'groceries',
      'stock',
      'lpg',
      'cylinder',
      'utensils',
      'expiry',
      'recipes',
    ],
    searchableFields: ['name', 'category', 'location', 'brand', 'preferredShop', 'tags', 'notes'],
    offlineCapable: true,
    quickAdd: {
      label: 'Add Item to Kitchen List',
      route: '/personal/kitchen?action=add',
      featuredOnHome: true,
    },
    getSummary: async () => {
      const items = (await db.kitchenItems.toArray()).filter((i) => !i.archived);
      if (!items.length) return '0 items · Starter pack ready';
      const counts = countKitchenStatuses(items);
      if (counts.needed > 0) {
        return `${plural(items.length, 'item')} · ${counts.needed} needed`;
      }
      return `${plural(items.length, 'item')} · All OK`;
    },
    extractRecords: (data) => {
      const obj = asObj(data);
      if (obj && (Array.isArray(obj.items) || Array.isArray(obj.recipes))) {
        const items = (Array.isArray(obj.items) ? obj.items : []) as KitchenItem[];
        const recipes = (Array.isArray(obj.recipes) ? obj.recipes : []) as KitchenRecipe[];
        const records: SearchableRecord[] = [];

        for (const item of items) {
          if (item.archived) continue;
          const st = computeKitchenStatus(item);
          records.push({
            recordId: item.id,
            moduleId: 'kitchen',
            title: item.name,
            subtitle: `${st.status} · ${formatKitchenQty(item.currentQuantity)} ${item.unit} · ${item.category}`,
            fields: {
              name: item.name,
              category: item.category,
              location: item.storageLocation,
              brand: item.brand ?? '',
              preferredShop: item.preferredShop ?? '',
              tags: item.tags.join(' '),
              notes: item.notes ?? '',
            },
            route: recordUrl('/personal/kitchen', item.id),
            updatedAt: item.updatedAt || item.createdAt,
          });
        }

        for (const recipe of recipes) {
          if (recipe.archived) continue;
          records.push({
            recordId: recipe.id,
            moduleId: 'kitchen',
            title: recipe.name,
            subtitle: `Recipe · ${recipe.ingredients.length} ingredients`,
            fields: {
              name: recipe.name,
              category: 'Recipe',
              notes: recipe.ingredients.map((i) => i.name).join(', '),
              tags: recipe.tags.join(' '),
            },
            route: '/personal/kitchen?tab=recipes',
            updatedAt: recipe.updatedAt || recipe.createdAt,
          });
        }

        return records;
      }

      // Legacy array fallback
      return buildGenericArrayExtractor(
        'kitchen',
        '/personal/kitchen',
        ['name'],
        ['location', 'quantity'],
        ['name', 'location', 'tags'],
      )(data);
    },
    getAttentionItems: (data) => {
      const obj = asObj(data);
      const isStructured = obj && Array.isArray(obj.items);
      const isKitchenItemArray =
        Array.isArray(data) &&
        data.length > 0 &&
        typeof (data[0] as Record<string, unknown>)?.currentQuantity === 'number';

      if (isStructured || isKitchenItemArray) {
        const items = (isStructured ? obj.items : data) as KitchenItem[];
        const lpgEntries = (isStructured && Array.isArray(obj.lpgEntries)
          ? obj.lpgEntries
          : []) as LpgCylinderEntry[];

        const counts = countKitchenStatuses(items);
        const lpg = estimateLpgCylinder(lpgEntries);
        const alerts: AttentionItem[] = [];

        if (counts.out > 0) {
          alerts.push({
            id: 'kitchen-count-out',
            moduleId: 'kitchen',
            moduleTitle: 'Kitchen',
            title: `${plural(counts.out, 'item')} out of stock`,
            detail: `${counts.out} Out · ${counts.low} Low · ${counts.expiring} Expiring`,
            severity: 'high',
            route: '/personal/kitchen?tab=needed&filter=Out',
          });
        }
        if (counts.expired > 0) {
          alerts.push({
            id: 'kitchen-count-expired',
            moduleId: 'kitchen',
            moduleTitle: 'Kitchen',
            title: `${plural(counts.expired, 'item')} expired`,
            detail: 'Review and discard or replace',
            severity: 'high',
            route: '/personal/kitchen?tab=needed&filter=Expired',
          });
        }
        if (counts.expiring > 0) {
          alerts.push({
            id: 'kitchen-count-expiring',
            moduleId: 'kitchen',
            moduleTitle: 'Kitchen',
            title: `${plural(counts.expiring, 'item')} expiring within 7d`,
            detail: 'Check use-first suggestions',
            severity: 'medium',
            route: '/personal/kitchen?tab=needed&filter=Expiring',
          });
        }
        if (counts.low > 0) {
          alerts.push({
            id: 'kitchen-count-low',
            moduleId: 'kitchen',
            moduleTitle: 'Kitchen',
            title: `${plural(counts.low, 'item')} low in stock`,
            detail: 'At or below minimum quantity',
            severity: 'medium',
            route: '/personal/kitchen?tab=needed&filter=Low',
          });
        }
        if (lpg.status === 'overdue' || lpg.status === 'due-soon') {
          alerts.push({
            id: 'kitchen-lpg-due',
            moduleId: 'kitchen',
            moduleTitle: 'Kitchen',
            title:
              lpg.status === 'overdue'
                ? `LPG cylinder overdue (${Math.abs(lpg.daysUntilDue ?? 0)}d)`
                : `LPG cylinder due in ${lpg.daysUntilDue}d`,
            detail: `Expected ${lpg.expectedDurationDays}d cycle · target ${lpg.nextDueDate}`,
            severity: lpg.status === 'overdue' ? 'high' : 'medium',
            route: '/personal/kitchen?tab=expiry',
          });
        }

        return alerts;
      }

      // Legacy moduleStates['kitchen'] fallback
      const items = asArray(data).filter((i) => !i.archived && num(i.quantity) <= num(i.minQuantity));
      return items.map((i, idx) => {
        const id = str(i.id) || `kitchen-${idx}`;
        return {
          id: `kitchen-low-${id}`,
          moduleId: 'kitchen',
          moduleTitle: 'Kitchen',
          title: `${str(i.name)} at/below minimum`,
          detail: `${num(i.quantity)} left (min ${num(i.minQuantity)})`,
          severity: num(i.quantity) === 0 ? 'high' : 'medium',
          route: recordUrl('/personal/kitchen', id),
        };
      });
    },
    help: {
      summary:
        'Track groceries, spices, cooking essentials, LPG cylinders, cleaning supplies, and utensils with Needed-first reorder lists and direct Shopping integration.',
      tips: [
        'Use the one-tap Indian kitchen starter pack to seed staples (rice, atta, dals, oils, spices, LPG) in seconds.',
        'Swipe left on any item on mobile to mark Used up, or tap "Add all to Shopping" on Needed to queue items without duplicates.',
        'After finishing a Shopping trip, confirm the bulk restock prompt to update quantities and INR prices automatically.',
      ],
    },
  },
  {
    id: 'subscriptions',
    section: 'personal',
    category: 'Personal Finance',
    group: 'daily',
    accentColor: 'blue',
    title: 'Subscription & Bill Tracker',
    shortDescription: 'Track renewals, UPI AutoPay mandates, cancel candidates, plus SMS/email parser.',
    route: '/personal/subscriptions',
    icon: Repeat,
    keywords: ['subscriptions', 'bills', 'upi', 'autopay', 'ott', 'netflix', 'renewals', 'sms'],
    searchableFields: ['name', 'paymentMethod', 'cycle'],
    offlineCapable: true,
    quickAdd: { label: 'Add Subscription', route: '/personal/subscriptions?action=add' },
    getSummary: async () => {
      const subs = asArray(await readState('subscriptions'));
      if (!subs.length) return 'No subscriptions';
      return plural(subs.length, 'active bill');
    },
    extractRecords: buildGenericArrayExtractor(
      'subscriptions',
      '/personal/subscriptions',
      ['name'],
      ['paymentMethod', 'cycle'],
      ['name', 'paymentMethod', 'cycle', 'nextBillingDate'],
    ),
    getAttentionItems: (data) => {
      const subs = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const s of subs) {
        const days = daysUntilDate(str(s.nextBillingDate));
        if (days !== null && days >= 0 && days <= 7) {
          const id = str(s.id) || str(s.name);
          alerts.push({
            id: `sub-${id}`,
            moduleId: 'subscriptions',
            moduleTitle: 'Subscriptions',
            title: `${str(s.name)} renews soon`,
            detail: `${formatInrCompact(num(s.amount))} · ${days === 0 ? 'Due today' : `In ${days}d`}`,
            severity: days <= 2 ? 'high' : 'medium',
            route: recordUrl('/personal/subscriptions', id),
          });
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Keep every recurring OTT, SaaS, broadband, and UPI AutoPay debit visible with monthly and annual burn totals.',
      tips: [
        'Paste a bank SMS or billing email (e.g., "Rs. 649 debited via UPI AutoPay for Netflix") to extract merchant, amount, and cycle automatically.',
        'Flag rarely used services as "Cancel Candidate" to quantify annual savings.',
      ],
    },
  },
  {
    id: 'meal-planner',
    section: 'personal',
    category: 'Home & Family',
    group: 'daily',
    accentColor: 'amber',
    title: 'Meal Planner & Grocery List',
    shortDescription: 'Weekly breakfast/lunch/dinner grid that generates a categorized grocery list.',
    route: '/personal/meal-planner',
    icon: UtensilsCrossed,
    keywords: ['meal', 'planner', 'grocery', 'recipes', 'food', 'shopping list', 'kitchen', 'dinner'],
    searchableFields: ['name', 'ingredients'],
    offlineCapable: true,
    quickAdd: { label: 'Add Recipe', route: '/personal/meal-planner?action=add' },
    getSummary: async () => {
      const obj = asObj(await readState('meal-planner'));
      const recipes = asArray(obj?.recipes);
      if (!recipes.length) return 'No weekly plan yet';
      return plural(recipes.length, 'recipe');
    },
    extractRecords: (data) => {
      const obj = asObj(data);
      const recipes = asArray(obj?.recipes);
      return recipes.map((r, idx) => {
        const recordId = str(r.id) || `recipe-${idx}`;
        const ingredients = Array.isArray(r.ingredients) ? r.ingredients.map(str).join(', ') : '';
        return {
          recordId,
          moduleId: 'meal-planner',
          title: str(r.name) || `Recipe ${idx + 1}`,
          subtitle: ingredients ? ingredients.slice(0, 60) : undefined,
          fields: { name: str(r.name), ingredients },
          route: recordUrl('/personal/meal-planner', recordId),
        };
      });
    },
    getAttentionItems: (data) => {
      const obj = asObj(data);
      if (!obj) return [];
      const recipes = asArray(obj.recipes);
      const plan = asObj(obj.plan);
      const checked = new Set(Array.isArray(obj.checkedItems) ? obj.checkedItems.map(str) : []);
      if (!plan || !recipes.length) return [];

      const recipeById = new Map(recipes.map((r) => [str(r.id), r]));
      const needed = new Set<string>();
      for (const dayVal of Object.values(plan)) {
        const dayObj = asObj(dayVal);
        if (!dayObj) continue;
        for (const recipeId of Object.values(dayObj)) {
          const rec = recipeById.get(str(recipeId));
          if (rec && Array.isArray(rec.ingredients)) {
            for (const ing of rec.ingredients) {
              const name = str(ing);
              if (name && !checked.has(name)) needed.add(name);
            }
          }
        }
      }
      if (needed.size === 0) return [];
      const sample = Array.from(needed).slice(0, 3).join(', ');
      return [
        {
          id: 'meal-groceries-unchecked',
          moduleId: 'meal-planner',
          moduleTitle: 'Meal Planner & Groceries',
          title: `${plural(needed.size, 'grocery item')} unchecked`,
          detail: needed.size > 3 ? `${sample} +${needed.size - 3} more` : sample,
          severity: 'info',
          route: '/personal/meal-planner?section=groceries',
        },
      ];
    },
    help: {
      summary:
        'Plan meals for Monday through Sunday and automatically aggregate required ingredients into a checkable grocery list grouped by aisle.',
      tips: [
        'Add custom recipes with comma-separated ingredients or pick from the built-in Indian home meal templates.',
        'Check off pantry items you already have before heading to the store or ordering online.',
      ],
    },
  },
  {
    id: 'language-companion',
    section: 'personal',
    category: 'Learning & AI',
    group: 'daily',
    accentColor: 'violet',
    title: 'Language Companion',
    shortDescription: 'Hindi and Bengali daily phrases, pronunciation guide, and AI dialogue practice.',
    route: '/personal/language-companion',
    icon: Languages,
    keywords: ['hindi', 'bengali', 'language', 'phrases', 'practice', 'learning', 'pronunciation'],
    searchableFields: ['language', 'text'],
    offlineCapable: true,
    aiPowered: true,
    quickAdd: { label: 'Practice Dialogue', route: '/personal/language-companion?action=add' },
    getSummary: async () => {
      const obj = asObj(await readState('language-companion'));
      if (!obj) return 'Hindi & Bengali ready';
      const lang = obj.language === 'bn' ? 'Bengali' : 'Hindi';
      const hist = asObj(obj.history);
      const msgs = hist ? asArray(hist[str(obj.language) || 'hi']).length : 0;
      return msgs > 0 ? `${lang} · ${plural(msgs, 'msg')}` : `${lang} phrasebook`;
    },
    help: {
      summary:
        'Build fluency in Hindi or Bengali using curated everyday phrases with Devanagari/Bengali script, phonetic transliteration, and interactive conversation practice.',
      tips: [
        'Switch between Hindi (हिन्दी) and Bengali (বাংলা) at any time; offline phrasebooks always remain accessible.',
        'Use Conversation Practice to chat in real-life scenarios and receive gentle grammar corrections.',
      ],
    },
  },
  {
    id: 'inbox-triage',
    section: 'personal',
    category: 'Learning & AI',
    group: 'daily',
    accentColor: 'violet',
    title: 'Smart Inbox Triage',
    shortDescription: 'Paste an email thread to extract key decisions, actions, and a tailored reply.',
    route: '/personal/inbox-triage',
    icon: MailCheck,
    keywords: ['email', 'inbox', 'triage', 'reply', 'summary', 'draft', 'decisions'],
    searchableFields: ['inputSnippet', 'output', 'tone'],
    offlineCapable: false,
    aiPowered: true,
    quickAdd: { label: 'Triage Thread', route: '/personal/inbox-triage?action=add' },
    getSummary: async () => {
      const list = asArray(await readState('inbox-triage'));
      return list.length ? plural(list.length, 'triage') : 'Ready to triage';
    },
    extractRecords: buildGenericArrayExtractor(
      'inbox-triage',
      '/personal/inbox-triage',
      ['inputSnippet'],
      ['tone', 'createdAt'],
      ['inputSnippet', 'output', 'tone'],
    ),
    help: {
      summary:
        'Condense long email chains into a crisp executive summary, action list, urgency rating, and ready-to-send reply matching your chosen tone.',
      tips: [
        'Select Direct, Diplomatic, Executive Brief, or Friendly tone before generating the draft.',
        'Works with AI when configured on the server, and falls back to structured local extraction offline.',
      ],
    },
  },

  // ---- HOME AND THINGS (Existing household & personal asset modules) ----
  {
    id: 'home-maintenance',
    section: 'personal',
    category: 'Home & Family',
    group: 'home-and-things',
    accentColor: 'teal',
    title: 'Home Maintenance Log',
    shortDescription: 'Appliances, warranties, AMC service dates, vendors, and recurring reminders.',
    route: '/personal/home-maintenance',
    icon: Wrench,
    keywords: ['home', 'maintenance', 'appliances', 'warranty', 'amc', 'ac', 'ro', 'vendor', 'service'],
    searchableFields: ['name', 'category', 'vendorName', 'notes'],
    offlineCapable: true,
    quickAdd: { label: 'Log Appliance', route: '/personal/home-maintenance?action=add' },
    getSummary: async () => {
      const items = asArray(await readState('home-maintenance'));
      return items.length ? plural(items.length, 'appliance') : 'No appliances logged';
    },
    extractRecords: buildGenericArrayExtractor(
      'home-maintenance',
      '/personal/home-maintenance',
      ['name'],
      ['category', 'vendorName'],
      ['name', 'category', 'vendorName', 'vendorPhone', 'notes', 'warrantyUntil'],
    ),
    getAttentionItems: (data) => {
      const items = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const item of items) {
        const id = str(item.id) || str(item.name);
        const name = str(item.name) || 'Appliance';
        const warrantyDays = daysUntilDate(str(item.warrantyUntil));
        if (warrantyDays !== null && warrantyDays >= -30 && warrantyDays <= 60) {
          alerts.push({
            id: `warranty-${id}`,
            moduleId: 'home-maintenance',
            moduleTitle: 'Home Maintenance',
            title: `${name} warranty`,
            detail:
              warrantyDays < 0
                ? `Expired ${Math.abs(warrantyDays)}d ago`
                : warrantyDays === 0
                  ? 'Expires today'
                  : `Expires in ${warrantyDays} days`,
            severity: warrantyDays <= 14 ? 'high' : 'medium',
            route: recordUrl('/personal/home-maintenance', id),
          });
        }
        const lastServiced = new Date(str(item.lastServiced));
        const interval = num(item.intervalMonths);
        if (!Number.isNaN(lastServiced.getTime()) && interval > 0) {
          const nextService = new Date(lastServiced);
          nextService.setMonth(nextService.getMonth() + interval);
          const svcDays = daysUntilDate(nextService.toISOString());
          if (svcDays !== null && svcDays <= 14) {
            alerts.push({
              id: `service-${id}`,
              moduleId: 'home-maintenance',
              moduleTitle: 'Home Maintenance',
              title: `${name} service due`,
              detail: svcDays < 0 ? `Overdue by ${Math.abs(svcDays)}d` : `Due in ${svcDays}d`,
              severity: svcDays < 0 ? 'high' : 'medium',
              route: recordUrl('/personal/home-maintenance', id),
            });
          }
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Track RO water purifiers, ACs, invertors, geysers, and vehicles with warranty end dates, service intervals, and trusted vendor contacts.',
      tips: [
        'Click "Mark Serviced Today" on any appliance to automatically schedule the next service date based on its interval.',
        'Filter by overdue or expiring warranties to plan AMC renewals early.',
      ],
    },
  },
  {
    id: 'utility-meters',
    section: 'personal',
    category: 'Home & Family',
    group: 'home-and-things',
    accentColor: 'teal',
    title: 'Utility Meter & Bill Tracker',
    shortDescription: 'Electricity, water, and PNG readings with consumption charts and spike detection.',
    route: '/personal/utility-meters',
    icon: Gauge,
    keywords: ['utility', 'meter', 'electricity', 'water', 'gas', 'png', 'kwh', 'bill', 'usage'],
    searchableFields: ['utility', 'date', 'reading'],
    offlineCapable: true,
    quickAdd: { label: 'Log Meter Reading', route: '/personal/utility-meters?action=add' },
    getSummary: async () => {
      const readings = asArray(await readState('utility-meters'));
      return readings.length ? plural(readings.length, 'reading') : 'No readings yet';
    },
    extractRecords: buildGenericArrayExtractor(
      'utility-meters',
      '/personal/utility-meters',
      ['utility', 'date'],
      ['date', 'reading'],
      ['utility', 'date', 'reading', 'billAmount'],
    ),
    getAttentionItems: (data) => {
      const readings = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const utility of ['Electricity', 'Water', 'PNG Gas']) {
        const series = readings
          .filter((r) => str(r.utility) === utility)
          .sort((a, b) => str(a.date).localeCompare(str(b.date)));
        if (series.length < 3) continue;
        const deltas: number[] = [];
        for (let i = 1; i < series.length; i++) {
          deltas.push(Math.max(0, num(series[i].reading) - num(series[i - 1].reading)));
        }
        const latest = deltas[deltas.length - 1];
        const prior = deltas.slice(Math.max(0, deltas.length - 7), -1).filter((d) => d > 0);
        if (prior.length > 0) {
          const avg = prior.reduce((s, d) => s + d, 0) / prior.length;
          if (latest >= avg * 1.25) {
            const pct = Math.round(((latest - avg) / avg) * 100);
            alerts.push({
              id: `util-spike-${utility}`,
              moduleId: 'utility-meters',
              moduleTitle: 'Utility Meters',
              title: `${utility} usage spike (+${pct}%)`,
              detail: `Latest ${latest} vs 6-mo avg ${Math.round(avg)}`,
              severity: 'medium',
              route: '/personal/money/bills/utilities',
            });
          }
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Log periodic utility meter readings and bill amounts to spot abnormal usage spikes (≥25% above 6-month average) and estimate Indian slab tariffs.',
      tips: [
        'Enter cumulative meter readings (kWh, kL, or SCM) and the tool automatically computes delta units and ₹ per unit.',
        'Use the Electricity slab estimator to compare expected DISCOM bills against actual invoices.',
      ],
    },
  },
  {
    id: 'document-vault',
    section: 'personal',
    category: 'Home & Family',
    group: 'home-and-things',
    accentColor: 'indigo',
    title: 'Document Vault',
    shortDescription: 'AES-256-GCM locally encrypted vault for passports, policies, and warranties.',
    route: '/personal/document-vault',
    icon: Lock,
    keywords: ['vault', 'documents', 'passport', 'insurance', 'pan', 'aadhaar', 'encrypted', 'warranty'],
    searchableFields: ['title', 'category', 'expiryDate'],
    sensitive: true,
    offlineCapable: true,
    quickAdd: { label: 'Add Vault Doc', route: '/personal/document-vault?action=add' },
    getSummary: async () => {
      const count = await db.vaultItems.count();
      return count ? plural(count, 'encrypted doc') : 'Vault empty';
    },
    extractRecords: (data) => {
      const items = asArray(data);
      return items.map((doc) => {
        const recordId = str(doc.id);
        return {
          recordId,
          moduleId: 'document-vault',
          title: str(doc.title) || 'Encrypted Document',
          subtitle: `${str(doc.category)}${str(doc.expiryDate) ? ` · Exp ${str(doc.expiryDate)}` : ''}`,
          fields: {
            title: str(doc.title),
            category: str(doc.category),
            expiryDate: str(doc.expiryDate),
          },
          route: recordUrl('/personal/document-vault', recordId),
          updatedAt: str(doc.updatedAt) || str(doc.createdAt) || undefined,
        };
      });
    },
    getAttentionItems: (data) => {
      const items = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const doc of items) {
        const days = daysUntilDate(str(doc.expiryDate));
        if (days !== null && days >= -30 && days <= 60) {
          const id = str(doc.id);
          alerts.push({
            id: `vault-${id}`,
            moduleId: 'document-vault',
            moduleTitle: 'Document Vault',
            title: `${str(doc.title)} (${str(doc.category)})`,
            detail:
              days < 0
                ? `Expired ${Math.abs(days)}d ago`
                : days === 0
                  ? 'Expires today'
                  : `Expires in ${days} days`,
            severity: days <= 15 ? 'high' : 'medium',
            route: recordUrl('/personal/document-vault', id),
          });
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Store sensitive document numbers, policy details, and renewal notes encrypted directly in your browser using Web Crypto AES-256-GCM with a PBKDF2-derived key.',
      tips: [
        'Your vault passphrase never leaves the browser and is never stored on disk; remember it carefully.',
        'Expiry dates stay visible on the timeline so you get renewal alerts without exposing encrypted document details.',
      ],
    },
  },
  {
    id: 'expense-splitter',
    section: 'personal',
    category: 'Personal Finance',
    group: 'home-and-things',
    accentColor: 'teal',
    title: 'Expense Splitter',
    shortDescription: 'Split household and trip bills offline with INR default and minimal settlements.',
    route: '/personal/expense-splitter',
    icon: Users,
    keywords: ['split', 'expenses', 'trip', 'household', 'settlement', 'upi', 'flatmates', 'bills'],
    searchableFields: ['description', 'paidBy', 'groupName'],
    offlineCapable: true,
    quickAdd: { label: 'Add Shared Expense', route: '/personal/expense-splitter?action=add' },
    getSummary: async () => {
      const obj = asObj(await readState('expense-splitter'));
      const groups = asArray(obj?.groups);
      if (groups.length > 0) {
        const totalExp = groups.reduce((s, g) => s + asArray(g.expenses).length, 0);
        return `${plural(groups.length, 'group')} · ${plural(totalExp, 'expense')}`;
      }
      const expenses = asArray(obj?.expenses);
      return expenses.length ? plural(expenses.length, 'expense') : 'No expenses yet';
    },
    extractRecords: (data) => {
      const obj = asObj(data);
      const groups = asArray(obj?.groups);
      if (groups.length > 0) {
        const out: SearchableRecord[] = [];
        for (const g of groups) {
          const gName = str(g.name);
          for (const [idx, e] of asArray(g.expenses).entries()) {
            const recordId = str(e.id) || `exp-${idx}`;
            out.push({
              recordId,
              moduleId: 'expense-splitter',
              title: str(e.description) || `Expense ${idx + 1}`,
              subtitle: `${gName} · Paid by ${str(e.paidBy)} · ${str(e.currency) || 'INR'} ${str(e.amount)}`,
              fields: {
                description: str(e.description),
                paidBy: str(e.paidBy),
                groupName: gName,
              },
              route: recordUrl('/personal/expense-splitter', recordId),
              updatedAt: str(e.date) || undefined,
            });
          }
        }
        return out;
      }
      const groupName = str(obj?.groupName);
      const expenses = asArray(obj?.expenses);
      return expenses.map((e, idx) => {
        const recordId = str(e.id) || `exp-${idx}`;
        return {
          recordId,
          moduleId: 'expense-splitter',
          title: str(e.description) || `Expense ${idx + 1}`,
          subtitle: `Paid by ${str(e.paidBy)} · ${str(e.currency) || 'INR'} ${str(e.amount)}`,
          fields: {
            description: str(e.description),
            paidBy: str(e.paidBy),
            groupName,
          },
          route: recordUrl('/personal/expense-splitter', recordId),
          updatedAt: str(e.date) || undefined,
        };
      });
    },
    help: {
      summary:
        'Split group expenses across trips or flatmates in INR or foreign currencies with equal, exact, percentage, or share splits, settlement records, and UPI payment links.',
      tips: [
        'Add member UPI IDs so minimal settlement transfers include one-tap upi://pay deep links.',
        'Click Settle Up on any suggested transfer to log a settlement record and zero out balances.',
      ],
    },
  },

  // ---- NETWORK & SECURITY ----
  {
    id: 'firewall-reviewer',
    section: 'professional',
    category: 'Network & Security',
    group: 'network-security',
    accentColor: 'rose',
    title: 'Firewall Rule Reviewer',
    shortDescription: 'Audit Palo Alto (XML/set/CSV), FortiGate, Azure NSG & AWS SG configs locally.',
    route: '/professional/firewall-reviewer',
    icon: ShieldAlert,
    keywords: ['firewall', 'palo alto', 'fortigate', 'fortinet', 'nsg', 'aws', 'security group', 'audit', 'rules', 'cidr', 'shadowed'],
    searchableFields: ['rulesetName', 'vendor', 'status'],
    sensitive: true,
    offlineCapable: true,
    quickAdd: { label: 'Run Rule Audit', route: '/professional/firewall-reviewer?action=add' },
    getSummary: async () => {
      const reviews = asArray(await readState('firewall-reviewer'));
      if (!reviews.length) return 'Local audit ready';
      const critical = reviews.reduce((sum, r) => sum + num(r.criticalCount), 0);
      return critical > 0
        ? `${plural(reviews.length, 'review')} · ${critical} critical`
        : plural(reviews.length, 'review');
    },
    extractRecords: buildGenericArrayExtractor(
      'firewall-reviewer',
      '/professional/firewall-reviewer',
      ['rulesetName'],
      ['vendor', 'riskScore'],
      ['rulesetName', 'vendor', 'status'],
    ),
    getAttentionItems: (data) => {
      const reviews = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const r of reviews) {
        const crit = num(r.criticalCount);
        const status = str(r.status);
        if (crit > 0 && status !== 'remediated') {
          const id = str(r.id) || str(r.rulesetName);
          alerts.push({
            id: `fw-crit-${id}`,
            moduleId: 'firewall-reviewer',
            moduleTitle: 'Firewall Rule Reviewer',
            title: `${str(r.rulesetName) || 'Firewall audit'}: ${crit} critical finding(s)`,
            detail: `${str(r.vendor)} · Risk score ${num(r.riskScore)}/100`,
            severity: 'high',
            route: recordUrl('/professional/firewall-reviewer', id),
          });
        }
      }
      return alerts.slice(0, 5);
    },
    help: {
      summary:
        'Parse firewall exports 100% locally in the browser to flag any-any rules, 0.0.0.0/0 exposure, risky ports, shadowed/redundant/overlapping rules, zero-hit rules, and missing logging.',
      tips: [
        'Upload or paste Palo Alto XML/set/CSV, FortiGate CLI config, Azure NSG JSON, or AWS Security Group JSON.',
        'Saved review history excludes raw configs by default unless you explicitly opt in.',
      ],
    },
  },
  {
    id: 'cert-domain-tracker',
    section: 'professional',
    category: 'Network & Security',
    group: 'network-security',
    accentColor: 'rose',
    title: 'Certificate & Domain Tracker',
    shortDescription: 'Live TLS handshake, RDAP domain expiry & DNS change tracking with alerts.',
    route: '/professional/cert-domain-tracker',
    icon: GlobeLock,
    keywords: ['ssl', 'tls', 'certificate', 'domain', 'dns', 'rdap', 'expiry', 'dmarc', 'caa', 'spf'],
    searchableFields: ['hostname', 'issuer', 'dnsSummary', 'sslExpiry', 'domainExpiry'],
    offlineCapable: false,
    quickAdd: { label: 'Track Domain', route: '/professional/cert-domain-tracker?action=add' },
    getSummary: async () => {
      const domains = asArray(await readState('cert-domain-tracker'));
      if (!domains.length) return 'No domains tracked';
      const expiring = domains.filter((d) => {
        const days = daysUntilDate(str(d.sslExpiry));
        return days !== null && days <= 30;
      }).length;
      return expiring > 0
        ? `${plural(domains.length, 'asset')} · ${expiring} expiring`
        : plural(domains.length, 'asset');
    },
    extractRecords: buildGenericArrayExtractor(
      'cert-domain-tracker',
      '/professional/cert-domain-tracker',
      ['hostname'],
      ['issuer', 'sslExpiry'],
      ['hostname', 'issuer', 'dnsSummary', 'sslExpiry', 'domainExpiry'],
    ),
    getAttentionItems: (data) => {
      const domains = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const d of domains) {
        const host = str(d.hostname);
        const port = num(d.port) || 443;
        const label = port === 443 ? host : `${host}:${port}`;
        const id = str(d.id) || host;
        const sslDays = daysUntilDate(str(d.sslExpiry));
        if (sslDays !== null && sslDays <= 30) {
          alerts.push({
            id: `ssl-${id}`,
            moduleId: 'cert-domain-tracker',
            moduleTitle: 'Cert & Domain Tracker',
            title: `TLS cert for ${label}`,
            detail: sslDays < 0 ? `Expired ${Math.abs(sslDays)}d ago` : `Expires in ${sslDays}d`,
            severity: sslDays <= 14 ? 'high' : 'medium',
            route: recordUrl('/professional/cert-domain-tracker', id),
          });
        }
        const domDays = daysUntilDate(str(d.domainExpiry));
        if (domDays !== null && domDays <= 60) {
          alerts.push({
            id: `dom-${id}`,
            moduleId: 'cert-domain-tracker',
            moduleTitle: 'Cert & Domain Tracker',
            title: `Domain renewal for ${host}`,
            detail: domDays < 0 ? `Expired ${Math.abs(domDays)}d ago` : `Renews in ${domDays}d`,
            severity: domDays <= 14 ? 'high' : 'medium',
            route: recordUrl('/professional/cert-domain-tracker', id),
          });
        }
        const dnsDiff = asObj(d.lastDnsDiff);
        if (dnsDiff?.changed) {
          alerts.push({
            id: `dns-${id}`,
            moduleId: 'cert-domain-tracker',
            moduleTitle: 'Cert & Domain Tracker',
            title: `DNS records changed on ${host}`,
            detail: 'A/AAAA/MX/TXT/CAA snapshot differs from previous check',
            severity: 'medium',
            route: recordUrl('/professional/cert-domain-tracker', id),
          });
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Monitor TLS certificate validity, issuer, SANs, chain, RDAP domain renewal dates, and DNS records (A, AAAA, MX, NS, TXT/SPF/DMARC, CAA) with history and scheduled cron alerts.',
      tips: [
        'Supports custom host:port endpoints (e.g. mail.example.com:993) with strict SSRF/private-IP blocking.',
        'DNS diffs highlight any record changes automatically on subsequent checks.',
      ],
    },
  },
  {
    id: 'network-change-planner',
    section: 'professional',
    category: 'Network & Security',
    group: 'network-security',
    accentColor: 'rose',
    title: 'Network Change Planner',
    shortDescription: 'CAB-ready RFC templates, timestamped checklists, .ics invites & comms drafts.',
    route: '/professional/network-change-planner',
    icon: GitBranch,
    keywords: ['mop', 'change', 'rfc', 'cab', 'rollback', 'bgp', 'vlan', 'cutover', 'ics', 'checklist'],
    searchableFields: ['title', 'rfcNumber', 'systems', 'owner', 'status'],
    offlineCapable: true,
    quickAdd: { label: 'New Change RFC', route: '/professional/network-change-planner?action=add' },
    getSummary: async () => {
      const raw = await readState('network-change-planner');
      const list = Array.isArray(raw) ? asArray(raw) : raw ? [asObj(raw)!].filter(Boolean) : [];
      if (!list.length) return 'No active changes';
      const active = list.filter((p) => !['completed', 'cancelled', 'rolled_back'].includes(str(p.status)));
      return active.length
        ? `${plural(active.length, 'active change')}`
        : `${plural(list.length, 'change')} logged`;
    },
    extractRecords: (data) => {
      const list = Array.isArray(data) ? asArray(data) : data ? [asObj(data)!].filter(Boolean) : [];
      return list
        .filter((p) => str(p.title))
        .map((p, idx) => {
          const id = str(p.id) || str(p.rfcNumber) || `chg-${idx}`;
          return {
            recordId: id,
            moduleId: 'network-change-planner',
            title: str(p.title),
            subtitle: `${str(p.rfcNumber || p.ticketId)} · ${str(p.riskLevel)} · ${str(p.status || 'draft')}`,
            fields: {
              title: str(p.title),
              rfcNumber: str(p.rfcNumber || p.ticketId),
              systems: str(p.systems || p.scope),
              owner: str(p.owner),
              status: str(p.status),
            },
            route: recordUrl('/professional/network-change-planner', id),
          };
        });
    },
    getAttentionItems: (data) => {
      const list = Array.isArray(data) ? asArray(data) : [];
      const alerts: AttentionItem[] = [];
      const now = Date.now();
      for (const p of list) {
        const status = str(p.status);
        if (['completed', 'cancelled', 'rolled_back'].includes(status)) continue;
        const startStr = str(p.windowStart || p.scheduledStart);
        if (!startStr) continue;
        const startMs = Date.parse(startStr);
        if (!Number.isFinite(startMs)) continue;
        const hoursUntil = (startMs - now) / (3600 * 1000);
        if (hoursUntil >= -2 && hoursUntil <= 48) {
          const id = str(p.id) || str(p.rfcNumber);
          alerts.push({
            id: `chg-${id}`,
            moduleId: 'network-change-planner',
            moduleTitle: 'Network Change Planner',
            title: `${str(p.rfcNumber)}: ${str(p.title)}`,
            detail:
              hoursUntil <= 0
                ? 'Maintenance window active now'
                : `Starts in ${Math.round(hoursUntil)}h · ${str(p.riskLevel).toUpperCase()} risk`,
            severity: hoursUntil <= 6 ? 'high' : 'medium',
            route: recordUrl('/professional/network-change-planner', id),
          });
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Plan and execute firewall rule additions, VLAN changes, and core router/switch upgrades with timestamped verification checklists, evidence notes, .ics invites, and comms drafts.',
      tips: [
        'Launch any of the 3 templates to pre-populate Pre-Check, Execution, Post-Check, and Rollback steps.',
        'Export an RFC 5545 .ics calendar file, Markdown report, or PDF straight from the toolbar.',
      ],
    },
  },
  {
    id: 'phishing-checker',
    section: 'professional',
    category: 'Network & Security',
    group: 'network-security',
    accentColor: 'rose',
    title: 'Phishing & Link Checker',
    shortDescription: 'Inspect suspicious URLs, redirects, RDAP age, lookalikes & email headers.',
    route: '/professional/phishing-checker',
    icon: Fish,
    keywords: ['phishing', 'url', 'link', 'redirect', 'spf', 'dkim', 'dmarc', 'headers', 'homograph', 'punycode'],
    searchableFields: ['targetUrl', 'hostname', 'verdict'],
    offlineCapable: false,
    quickAdd: { label: 'Inspect URL', route: '/professional/phishing-checker?action=add' },
    getSummary: async () => {
      const items = asArray(await readState('phishing-checker'));
      if (!items.length) return 'Inspector ready';
      const highRisk = items.filter((i) => str(i.verdict) === 'High Risk' || str(i.verdict) === 'malicious').length;
      return highRisk > 0
        ? `${plural(items.length, 'inspection')} · ${highRisk} high risk`
        : plural(items.length, 'inspection');
    },
    extractRecords: buildGenericArrayExtractor(
      'phishing-checker',
      '/professional/phishing-checker',
      ['targetUrl'],
      ['verdict', 'hostname'],
      ['targetUrl', 'hostname', 'verdict'],
    ),
    getAttentionItems: (data) => {
      const items = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const i of items.slice(0, 5)) {
        const verdict = str(i.verdict);
        if (verdict === 'High Risk' || verdict === 'malicious') {
          const id = str(i.id) || str(i.targetUrl);
          alerts.push({
            id: `phish-${id}`,
            moduleId: 'phishing-checker',
            moduleTitle: 'Phishing & Link Checker',
            title: `High-risk indicator: ${str(i.hostname || i.targetUrl)}`,
            detail: `Score ${num(i.riskScore)}/100 · Do not open directly`,
            severity: 'high',
            route: recordUrl('/professional/phishing-checker', id),
          });
        }
      }
      return alerts.slice(0, 3);
    },
    help: {
      summary:
        'Evaluate suspicious URLs and raw RFC 5322 email headers for redirect hops, punycode/homograph lookalikes, RDAP domain age, TLS cert age, and SPF/DKIM/DMARC mismatches.',
      tips: [
        'Server-side inspection uses HEAD-only requests pinned to verified public IPs (private/metadata IPs blocked).',
        'Optional external reputation lookup stays disabled unless you configure an API key in Admin and check the box.',
      ],
    },
  },
  {
    id: 'secrets-scanner',
    section: 'professional',
    category: 'Network & Security',
    group: 'network-security',
    accentColor: 'rose',
    title: 'Secrets & Credential Scanner',
    shortDescription: '100% in-browser text, file & .zip scanner with hash-only suppressions & CI hooks.',
    route: '/professional/secrets-scanner',
    icon: KeyRound,
    keywords: ['secrets', 'scanner', 'entropy', 'api key', 'env', 'credentials', 'token', 'leak', 'zip', 'pre-commit'],
    searchableFields: ['pattern'],
    sensitive: true,
    offlineCapable: true,
    quickAdd: { label: 'Scan Locally', route: '/professional/secrets-scanner?action=add' },
    getSummary: async () => '100% browser-only',
    help: {
      summary:
        'Scan pasted snippets, local files, or .zip archives strictly inside your browser—nothing ever touches the server or database.',
      tips: [
        'Detects AWS, GCP, Azure, GitHub, Slack, Stripe, JWT, PEM private keys, DB URLs, and high-entropy assignments.',
        'Suppress false positives using non-reversible hashes stored locally, and export ready-to-use Git pre-commit hooks or GitHub Actions.',
      ],
    },
  },

  // ---- CLOUD & OPERATIONS ----
  {
    id: 'iac-drift-cost',
    section: 'professional',
    category: 'Cloud & Platform',
    group: 'cloud-ops',
    accentColor: 'cyan',
    title: 'IaC Drift & Cost Guard',
    shortDescription: 'Compare Terraform/Bicep definitions against live-state exports for drift & waste.',
    route: '/professional/iac-drift-cost',
    icon: CloudCog,
    keywords: ['iac', 'terraform', 'bicep', 'drift', 'cloud', 'cost', 'azure', 'aws'],
    searchableFields: ['resource'],
    offlineCapable: true,
    quickAdd: { label: 'Compare State', route: '/professional/iac-drift-cost?action=add' },
    getSummary: async () => 'Diff engine ready',
    help: {
      summary:
        'Diff declared Terraform/Bicep infrastructure against live cloud state JSON to catch manual console drift and idle/oversized resources.',
      tips: [
        'Load the built-in sample to see how SKU drift, unattached managed disks, public IPs, and oversized NAT gateways are flagged with INR/USD monthly savings.',
        'Export drift findings as JSON or Markdown for sprint remediation.',
      ],
    },
  },
  {
    id: 'runbook-assistant',
    section: 'professional',
    category: 'Cloud & Platform',
    group: 'cloud-ops',
    accentColor: 'cyan',
    title: 'Runbook Assistant',
    shortDescription: 'Convert incident notes into structured runbooks & PIRs searchable by symptom.',
    route: '/professional/runbook-assistant',
    icon: BookOpenCheck,
    keywords: ['runbook', 'incident', 'pir', 'sre', 'on-call', 'symptom', 'troubleshooting'],
    searchableFields: ['title', 'symptoms', 'body', 'kind'],
    offlineCapable: true,
    aiPowered: true,
    quickAdd: { label: 'New Runbook', route: '/professional/runbook-assistant?action=add' },
    getSummary: async () => {
      const items = asArray(await readState('runbook-assistant'));
      return items.length ? plural(items.length, 'runbook') : 'No runbooks yet';
    },
    extractRecords: buildGenericArrayExtractor(
      'runbook-assistant',
      '/professional/runbook-assistant',
      ['title'],
      ['kind', 'symptoms'],
      ['title', 'kind', 'symptoms', 'body'],
    ),
    help: {
      summary:
        'Build a personal library of operational runbooks and post-incident reviews (PIRs) indexed by symptom, alert name, and error code.',
      tips: [
        'Paste raw incident chat logs or bridge notes to synthesize a structured Runbook or Blameless PIR.',
        'Search across saved runbooks by symptom keywords during on-call triage.',
      ],
    },
  },
  {
    id: 'dr-readiness',
    section: 'professional',
    category: 'Cloud & Platform',
    group: 'cloud-ops',
    accentColor: 'cyan',
    title: 'DR Readiness Dashboard',
    shortDescription: 'Application RTO/RPO targets vs actuals, failover test history & backup health.',
    route: '/professional/dr-readiness',
    icon: DatabaseBackup,
    keywords: ['dr', 'disaster recovery', 'rto', 'rpo', 'failover', 'backup', 'resilience'],
    searchableFields: ['name', 'tier', 'backupHealth'],
    offlineCapable: true,
    quickAdd: { label: 'Add Workload', route: '/professional/dr-readiness?action=add' },
    getSummary: async () => {
      const apps = asArray(await readState('dr-readiness'));
      return apps.length ? plural(apps.length, 'workload') : 'No workloads';
    },
    extractRecords: buildGenericArrayExtractor(
      'dr-readiness',
      '/professional/dr-readiness',
      ['name'],
      ['tier', 'backupHealth'],
      ['name', 'tier', 'backupHealth', 'lastFailoverTest'],
    ),
    help: {
      summary:
        'Track Tier-0/1/2 workloads against Recovery Time Objective (RTO), Recovery Point Objective (RPO), backup verification, and failover drill freshness.',
      tips: [
        'Applications with failover tests older than 180 days or actual RTO exceeding target are flagged automatically.',
        'Export an audit-ready JSON summary for quarterly resilience reviews.',
      ],
    },
  },
  {
    id: 'homelab-dashboard',
    section: 'professional',
    category: 'Cloud & Platform',
    group: 'cloud-ops',
    accentColor: 'cyan',
    title: 'Homelab Dashboard',
    shortDescription: 'Track Proxmox/Linux nodes, Docker containers, DNS/Pi-hole & WireGuard VPN uptime.',
    route: '/professional/homelab-dashboard',
    icon: Server,
    keywords: ['homelab', 'proxmox', 'docker', 'pihole', 'wireguard', 'vlan', 'server', 'uptime'],
    searchableFields: ['name', 'role', 'address', 'vlan', 'notes'],
    offlineCapable: true,
    quickAdd: { label: 'Add Lab Node', route: '/professional/homelab-dashboard?action=add' },
    getSummary: async () => {
      const nodes = asArray(await readState('homelab-dashboard'));
      if (!nodes.length) return 'No nodes logged';
      const up = nodes.filter((n) => str(n.status).toLowerCase() === 'up').length;
      return `${up}/${nodes.length} nodes up`;
    },
    extractRecords: buildGenericArrayExtractor(
      'homelab-dashboard',
      '/professional/homelab-dashboard',
      ['name'],
      ['role', 'address', 'status'],
      ['name', 'role', 'address', 'vlan', 'status', 'notes'],
    ),
    help: {
      summary:
        'Maintain an operational register of homelab servers, self-hosted containers, internal DNS resolvers, and WireGuard peers with uptime logs.',
      tips: [
        'Record quick health checks or status transitions to build a 30-day availability history chart per service.',
        'Keep static IPs, VLAN IDs, ports, and SSH notes organized locally.',
      ],
    },
  },
  {
    id: 'config-log-analyzer',
    section: 'professional',
    category: 'Network & Security',
    group: 'network-security',
    accentColor: 'rose',
    title: 'Config & Log Analyzer',
    shortDescription: 'In-browser log clustering, spike timeline, noise-free config diff & security linter.',
    route: '/professional/config-log-analyzer',
    icon: TerminalSquare,
    keywords: ['logs', 'syslog', 'cisco', 'fortigate', 'nginx', 'apache', 'diff', 'lint', 'bgp', 'ospf', 'rca'],
    searchableFields: ['title', 'logSource', 'rootCauseSummary'],
    offlineCapable: true,
    aiPowered: true,
    quickAdd: { label: 'Analyze Logs', route: '/professional/config-log-analyzer?action=add' },
    getSummary: async () => {
      const saved = asArray(await readState('config-log-analyzer'));
      if (!saved.length) return 'Parser & linter ready';
      return plural(saved.length, 'saved analysis', 'saved analyses');
    },
    extractRecords: buildGenericArrayExtractor(
      'config-log-analyzer',
      '/professional/config-log-analyzer',
      ['title'],
      ['logSource', 'errorCount'],
      ['title', 'logSource', 'rootCauseSummary'],
    ),
    getAttentionItems: (data) => {
      const saved = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const s of saved) {
        const spikes = num(s.spikeCount);
        const crit = num(s.criticalCount);
        if ((spikes > 0 || crit > 0) && str(s.status) !== 'resolved') {
          const id = str(s.id) || str(s.title);
          alerts.push({
            id: `log-${id}`,
            moduleId: 'config-log-analyzer',
            moduleTitle: 'Config & Log Analyzer',
            title: str(s.title) || 'Log incident',
            detail: `${crit} critical · ${num(s.errorCount)} errors${spikes ? ` · ${spikes} spike(s)` : ''}`,
            severity: crit > 0 ? 'high' : 'medium',
            route: recordUrl('/professional/config-log-analyzer', id),
          });
        }
      }
      return alerts.slice(0, 3);
    },
    help: {
      summary:
        'Parse Cisco IOS, FortiGate, Syslog, nginx/Apache, and application stack traces locally with error clustering, spike timelines, noise-free config diffing, and baseline security linting.',
      tips: [
        'Optional AI Root Cause summary automatically redacts IPs, emails, internal hostnames, and tokens before sending.',
        'Save summarized analyses to Postgres without persisting sensitive raw logs.',
      ],
    },
  },

  // ---- WORK & SMALL BUSINESS ----
  {
    id: 'meeting-actions',
    section: 'professional',
    category: 'AI & Productivity',
    group: 'work-business',
    accentColor: 'indigo',
    title: 'Meeting-to-Action Converter',
    shortDescription: 'Turn raw meeting notes into owners, deadlines, risks, and a follow-up email draft.',
    route: '/professional/meeting-actions',
    icon: ListChecks,
    keywords: ['meeting', 'notes', 'actions', 'owners', 'minutes', 'follow-up', 'email'],
    searchableFields: ['title', 'task', 'owner'],
    offlineCapable: true,
    aiPowered: true,
    quickAdd: { label: 'Convert Notes', route: '/professional/meeting-actions?action=add' },
    getSummary: async () => {
      const obj = asObj(await readState('meeting-actions'));
      const actions = asArray(obj?.actions);
      if (!actions.length) return 'No action items';
      const open = actions.filter((a) => !a.done).length;
      return `${open} open of ${actions.length}`;
    },
    extractRecords: (data) => {
      const obj = asObj(data);
      const actions = asArray(obj?.actions);
      const meetingTitle = str(obj?.title);
      return actions.map((a, idx) => {
        const recordId = str(a.id) || `action-${idx}`;
        return {
          recordId,
          moduleId: 'meeting-actions',
          title: str(a.task) || `Action ${idx + 1}`,
          subtitle: `${str(a.owner) || 'Unassigned'}${meetingTitle ? ` · ${meetingTitle}` : ''}`,
          fields: {
            title: meetingTitle,
            task: str(a.task),
            owner: str(a.owner),
          },
          route: recordUrl('/professional/meeting-actions', recordId),
        };
      });
    },
    help: {
      summary:
        'Transform messy architecture review or CAB meeting notes into clear action items with assigned owners, due dates, and a ready-to-send recap email.',
      tips: [
        'Save processed meeting records locally to track task completion across recurring syncs.',
        'Copy the generated Markdown minutes or follow-up email with one click.',
      ],
    },
  },
  {
    id: 'cert-prep',
    section: 'professional',
    category: 'AI & Productivity',
    group: 'work-business',
    accentColor: 'indigo',
    title: 'Certification Prep Companion',
    shortDescription: 'Quizzes and flashcards for CCNP, AZ-305 & CISSP from your own study notes/PDFs.',
    route: '/professional/cert-prep',
    icon: GraduationCap,
    keywords: ['cert', 'ccnp', 'az-305', 'cissp', 'flashcards', 'quiz', 'study', 'exam'],
    searchableFields: ['track', 'question', 'answer'],
    offlineCapable: true,
    aiPowered: true,
    quickAdd: { label: 'Add Study Card', route: '/professional/cert-prep?action=add' },
    getSummary: async () => {
      const cards = asArray(await readState('cert-prep'));
      return cards.length ? plural(cards.length, 'flashcard') : 'Starter decks ready';
    },
    extractRecords: buildGenericArrayExtractor(
      'cert-prep',
      '/professional/cert-prep',
      ['question'],
      ['track'],
      ['track', 'question', 'answer'],
    ),
    help: {
      summary:
        'Study for CCNP ENCOR, Microsoft AZ-305, and CISSP using interactive flashcards and timed multiple-choice quizzes generated from your own notes or uploaded PDFs.',
      tips: [
        'Includes starter exam banks for CCNP, AZ-305, and CISSP out of the box.',
        'Upload a PDF or paste chapter notes to generate custom scenario questions.',
      ],
    },
  },
  {
    id: 'gst-invoice',
    section: 'professional',
    category: 'Small Business',
    group: 'work-business',
    accentColor: 'blue',
    title: 'GST Invoice & Quotation',
    shortDescription: 'India GST-compliant invoices (CGST/SGST/IGST, HSN/SAC), PDF export & payment log.',
    route: '/professional/gst-invoice',
    icon: FileSpreadsheet,
    keywords: ['gst', 'invoice', 'quotation', 'cgst', 'sgst', 'igst', 'hsn', 'sac', 'billing', 'india'],
    searchableFields: ['docNumber', 'clientName', 'clientGstin', 'status'],
    sensitive: true,
    offlineCapable: true,
    quickAdd: { label: 'New GST Invoice', route: '/professional/gst-invoice?action=add' },
    getSummary: async () => {
      const obj = asObj(await readState('gst-invoice'));
      const docs = asArray(obj?.docs);
      return docs.length ? plural(docs.length, 'invoice') : 'No invoices yet';
    },
    extractRecords: (data) => {
      const obj = asObj(data);
      const docs = asArray(obj?.docs);
      return docs.map((d, idx) => {
        const recordId = str(d.id) || `inv-${idx}`;
        return {
          recordId,
          moduleId: 'gst-invoice',
          title: `${str(d.docNumber) || `Invoice ${idx + 1}`} — ${str(d.clientName) || 'Client'}`,
          subtitle: `${str(d.docType)} · ${str(d.status)}`,
          fields: {
            docNumber: str(d.docNumber),
            clientName: str(d.clientName),
            clientGstin: str(d.clientGstin),
            status: str(d.status),
          },
          route: recordUrl('/professional/gst-invoice', recordId),
          updatedAt: str(d.issueDate) || undefined,
        };
      });
    },
    help: {
      summary:
        'Create Indian GST-compliant Tax Invoices and Quotations with automatic intra-state (CGST+SGST) vs inter-state (IGST) calculation and HSN/SAC line items.',
      tips: [
        'Set supplier and client state codes to automatically toggle CGST+SGST vs IGST tax columns.',
        'Use "Print / Save PDF" for a clean print-formatted tax invoice and track payment status.',
      ],
    },
  },
  {
    id: 'appointment-booking',
    section: 'professional',
    category: 'Small Business',
    group: 'work-business',
    accentColor: 'blue',
    title: 'Appointment Booking',
    shortDescription: 'Manage consulting slots, client bookings, confirmations & follow-up reminders.',
    route: '/professional/appointment-booking',
    icon: CalendarCheck2,
    keywords: ['appointment', 'booking', 'consulting', 'calendar', 'slots', 'client', 'ist'],
    searchableFields: ['clientName', 'service', 'date', 'status'],
    offlineCapable: true,
    quickAdd: { label: 'Book Slot', route: '/professional/appointment-booking?action=add' },
    getSummary: async () => {
      const bookings = asArray(await readState('appointment-booking'));
      if (!bookings.length) return 'No bookings';
      const upcoming = bookings.filter((b) => str(b.status) !== 'Completed').length;
      return plural(upcoming, 'upcoming slot');
    },
    extractRecords: buildGenericArrayExtractor(
      'appointment-booking',
      '/professional/appointment-booking',
      ['clientName', 'service'],
      ['date', 'timeSlot', 'status'],
      ['clientName', 'clientContact', 'service', 'date', 'status'],
    ),
    help: {
      summary:
        'Configure weekly availability windows and consulting session types, preview your client booking page, and manage confirmed appointments.',
      tips: [
        'Toggle "Client Preview Mode" to test booking a slot just like a prospective consulting client.',
        'Send WhatsApp or Email confirmation reminders directly from any booked slot.',
      ],
    },
  },
  {
    id: 'inventory-tracker',
    section: 'professional',
    category: 'Small Business',
    group: 'work-business',
    accentColor: 'blue',
    title: 'Inventory & Stock Tracker',
    shortDescription: 'SKU & barcode scanner, stock movements, low-stock alerts & basic sales reports.',
    route: '/professional/inventory-tracker',
    icon: PackageSearch,
    keywords: ['inventory', 'stock', 'sku', 'barcode', 'reorder', 'sales', 'warehouse'],
    searchableFields: ['name', 'sku', 'barcode'],
    offlineCapable: true,
    quickAdd: { label: 'Add SKU', route: '/professional/inventory-tracker?action=add' },
    getSummary: async () => {
      const items = asArray(await readState('inventory-tracker'));
      if (!items.length) return 'No SKUs yet';
      const low = items.filter((i) => num(i.stock) <= num(i.reorderLevel)).length;
      return low > 0 ? `${plural(items.length, 'SKU')} · ${low} low` : plural(items.length, 'SKU');
    },
    extractRecords: buildGenericArrayExtractor(
      'inventory-tracker',
      '/professional/inventory-tracker',
      ['name'],
      ['sku', 'stock'],
      ['name', 'sku', 'barcode'],
    ),
    getAttentionItems: (data) => {
      const items = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const item of items) {
        const stock = num(item.stock);
        const min = num(item.reorderLevel);
        if (stock <= min) {
          const id = str(item.id) || str(item.sku);
          alerts.push({
            id: `inv-low-${id}`,
            moduleId: 'inventory-tracker',
            moduleTitle: 'Inventory & Stock',
            title: `${str(item.name)} low stock`,
            detail: `${stock} left (min ${min})`,
            severity: stock === 0 ? 'high' : 'medium',
            route: recordUrl('/professional/inventory-tracker', id),
          });
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Track product stock levels, purchase/sale prices in INR, barcode lookup, and low-stock reorder thresholds.',
      tips: [
        'Log quick Sale or Restock movements to update inventory counts and populate the sales revenue report.',
        'Use the Low Stock filter to generate a restock list immediately.',
      ],
    },
  },
  {
    id: 'wardrobe',
    section: 'personal',
    category: 'Home & Family',
    group: 'home-and-things',
    accentColor: 'violet',
    title: 'Wardrobe',
    shortDescription:
      'Photo-first clothing catalog, wear logs, laundry queue, outfit builder, packing helper, and cost-per-wear insights.',
    route: '/personal/wardrobe',
    icon: HangerIcon,
    keywords: [
      'wardrobe',
      'clothes',
      'laundry',
      'repair',
      'outfits',
      'packing',
      'tailor',
      'shoes',
      'kurta',
      'shirt',
      'declutter',
    ],
    searchableFields: ['name', 'brand', 'tags', 'color', 'location', 'category', 'notes'],
    offlineCapable: true,
    quickAdd: {
      label: 'Add Wardrobe Item',
      route: '/personal/wardrobe?action=add',
      featuredOnHome: true,
    },
    getSummary: async () => {
      const items = (await db.wardrobeItems.toArray()).filter(
        (i) => !i.archived && isActiveWardrobeStatus(i.status),
      );
      if (!items.length) return '0 items';
      const laundry = items.filter((i) => i.status === 'In laundry').length;
      const repair = items.filter((i) => i.status === 'Needs repair').length;
      const parts = [plural(items.length, 'piece')];
      if (laundry > 0) parts.push(`${laundry} laundry`);
      if (repair > 0) parts.push(`${repair} repair`);
      return parts.join(' · ');
    },
    extractRecords: (data) => {
      const results: SearchableRecord[] = [];
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const snap = data as { items?: WardrobeItem[]; outfits?: Outfit[] };
        for (const item of snap.items ?? []) {
          if (item.archived) continue;
          const subtitleParts = [item.category, item.colorName, item.brand, item.location].filter(Boolean);
          results.push({
            moduleId: 'wardrobe',
            recordId: item.id,
            title: item.name,
            subtitle: subtitleParts.join(' · '),
            route: recordUrl('/personal/wardrobe', item.id),
            updatedAt: item.updatedAt,
            fields: {
              name: item.name,
              brand: item.brand ?? '',
              tags: (item.tags ?? []).join(' '),
              color: item.colorName ?? '',
              location: item.location ?? '',
              category: item.category ?? '',
              notes: [item.notes, item.fitNote, item.material, item.status].filter(Boolean).join(' '),
            },
          });
        }
        for (const outfit of snap.outfits ?? []) {
          if (outfit.archived) continue;
          results.push({
            moduleId: 'wardrobe',
            recordId: `outfit-${outfit.id}`,
            title: `${outfit.name} (Outfit)`,
            subtitle: `${outfit.occasion} · ${outfit.season} · ${outfit.items.length} pieces`,
            route: '/personal/wardrobe?tab=outfits',
            updatedAt: outfit.updatedAt,
            fields: {
              name: outfit.name,
              tags: (outfit.tags ?? []).join(' '),
              category: outfit.occasion,
              notes: outfit.notes ?? '',
            },
          });
        }
        return results;
      }

      // Legacy fallback for moduleStates['wardrobe'] array
      return buildGenericArrayExtractor(
        'wardrobe',
        '/personal/wardrobe',
        ['name'],
        ['category', 'status'],
        ['name', 'brand', 'tags', 'color', 'location', 'category', 'notes'],
      )(data);
    },
    getAttentionItems: (data) => {
      // Structured WardrobeItem[] from db.wardrobeItems
      if (
        Array.isArray(data) &&
        data.length > 0 &&
        typeof data[0] === 'object' &&
        data[0] !== null &&
        'careInstructions' in data[0]
      ) {
        const reminders = computeCareReminders(data as WardrobeItem[]);
        return reminders.map((r) => ({
          id: `wardrobe-${r.id}`,
          moduleId: 'wardrobe',
          moduleTitle: 'Wardrobe',
          title: r.title,
          detail: r.detail,
          severity: r.severity,
          route: r.itemId
            ? recordUrl('/personal/wardrobe', r.itemId)
            : '/personal/wardrobe?tab=wishlist',
        }));
      }

      // Legacy moduleStates['wardrobe'] fallback
      const items = asArray(data).filter(
        (i) => !i.archived && ['laundry', 'repair', 'in laundry', 'needs repair'].includes(str(i.status).toLowerCase()),
      );
      return items.map((i, idx) => {
        const id = str(i.id) || `wardrobe-${idx}`;
        const status = str(i.status).toLowerCase();
        const isRepair = status.includes('repair');
        return {
          id: `wardrobe-${id}`,
          moduleId: 'wardrobe',
          moduleTitle: 'Wardrobe',
          title: str(i.name) || 'Wardrobe item',
          detail: isRepair ? 'Marked for repair' : 'Marked for laundry',
          severity: isRepair ? 'medium' : 'info',
          route: recordUrl('/personal/wardrobe', id),
        };
      });
    },
    help: {
      summary:
        'Catalog your clothes with compressed local photos, log wears, manage laundry and repairs, build outfits, generate rule-based packing lists, and track cost per wear in INR.',
      tips: [
        'Use Quick Add to snap or pick a photo and save with just name, category, and colour.',
        'Tap "Wore today" on any piece or outfit to automatically update cost-per-wear and declutter insights.',
        'Export a .zip archive from Backup / ZIP whenever you want an offline copy that includes full photos.',
      ],
    },
  },
  {
    id: 'personal-things',
    section: 'personal',
    category: 'Home & Family',
    group: 'home-and-things',
    accentColor: 'indigo',
    title: 'Personal Things',
    shortDescription:
      'Gadgets, documents, bags, tools, valuables, warranties, carry checklists, and lent/borrowed items.',
    route: '/personal/personal-things',
    icon: Backpack,
    keywords: [
      'personal',
      'things',
      'gadgets',
      'edc',
      'everyday carry',
      'lent',
      'borrowed',
      'warranty',
      'invoice',
      'where is it',
      'bag',
      'checklist',
      'valuables',
      'tools',
      'books',
      'belongings',
    ],
    searchableFields: [
      'name',
      'brand',
      'model',
      'category',
      'location',
      'status',
      'person',
      'tags',
      'notes',
    ],
    offlineCapable: true,
    quickAdd: {
      label: 'Add Personal Item',
      route: '/personal/personal-things?action=add',
    },
    getSummary: async () => {
      const [things, lends] = await Promise.all([
        db.personalThings.toArray(),
        db.personalThingLends.toArray(),
      ]);
      const activeThings = things.filter((t) => !t.archived);
      if (!activeThings.length) return '0 items';
      const overdue = getOverdueLends(lends).length;
      const lentOut = activeThings.filter((t) => t.status === 'Lent out').length;
      const expiring = getWarrantyBuckets(activeThings).expiringSoon.length;
      const parts = [plural(activeThings.length, 'item')];
      if (overdue > 0) parts.push(`${overdue} overdue`);
      else if (lentOut > 0) parts.push(`${lentOut} lent`);
      else if (expiring > 0) parts.push(`${expiring} warranty ≤60d`);
      return parts.join(' · ');
    },
    extractRecords: (data) => {
      const obj = asObj(data);
      if (obj && (Array.isArray(obj.things) || Array.isArray(obj.checklists))) {
        const things = (Array.isArray(obj.things) ? obj.things : []) as PersonalThing[];
        const lends = (Array.isArray(obj.lends) ? obj.lends : []) as LendRecord[];
        const checklists = (Array.isArray(obj.checklists) ? obj.checklists : []) as CarryChecklist[];
        const activeLendByThing = new Map<string, LendRecord>();
        for (const l of lends) {
          if (!l.archived && !l.returnedOn && !activeLendByThing.has(l.thingId)) {
            activeLendByThing.set(l.thingId, l);
          }
        }

        const records: SearchableRecord[] = [];
        for (const t of things) {
          if (t.archived) continue;
          const activeLend = activeLendByThing.get(t.id);
          const subtitleParts = [
            t.currentLocation,
            t.category,
            t.status,
            activeLend ? `${activeLend.direction === 'lent-out' ? 'Lent to' : 'From'} ${activeLend.person}` : '',
          ].filter(Boolean);
          records.push({
            recordId: t.id,
            moduleId: 'personal-things',
            title: t.name,
            subtitle: subtitleParts.join(' · '),
            route: recordUrl('/personal/personal-things', t.id),
            updatedAt: t.updatedAt || t.createdAt,
            fields: {
              name: t.name,
              brand: t.brand ?? '',
              model: t.model ?? '',
              category: t.category,
              location: t.currentLocation,
              status: t.status,
              person: activeLend?.person ?? '',
              tags: (t.tags ?? []).join(' '),
              notes: t.notes ?? '',
            },
          });
        }

        for (const c of checklists) {
          if (c.archived) continue;
          records.push({
            recordId: `chk-${c.id}`,
            moduleId: 'personal-things',
            title: `${c.name} (Carry checklist)`,
            subtitle: `${c.items.length} items`,
            route: '/personal/personal-things?tab=checklists',
            updatedAt: c.updatedAt || c.createdAt,
            fields: {
              name: c.name,
              category: 'Checklist',
              notes: c.items.map((i) => i.label).join(', '),
              tags: (c.tags ?? []).join(' '),
            },
          });
        }

        return records;
      }

      // Legacy fallback
      return buildGenericArrayExtractor(
        'personal-things',
        '/personal/personal-things',
        ['name'],
        ['location', 'lentTo'],
        ['name', 'location', 'lentTo', 'tags'],
      )(data);
    },
    getAttentionItems: (data) => {
      const obj = asObj(data);
      const things = (obj && Array.isArray(obj.things) ? obj.things : []) as PersonalThing[];
      const lends = (obj && Array.isArray(obj.lends) ? obj.lends : []) as LendRecord[];
      const thingMap = new Map(things.map((t) => [t.id, t]));
      const alerts: AttentionItem[] = [];

      // 1. Overdue lends / borrows
      const overdueLends = getOverdueLends(lends);
      for (const lend of overdueLends.slice(0, 5)) {
        const thing = thingMap.get(lend.thingId);
        const days = getLendOverdueDays(lend);
        alerts.push({
          id: `pt-lend-${lend.id}`,
          moduleId: 'personal-things',
          moduleTitle: 'Personal Things',
          title: `${thing?.name ?? 'Item'} overdue (${lend.person})`,
          detail: `${lend.direction === 'lent-out' ? 'Lent out' : 'Borrowed'} · ${days}d past ${lend.expectedReturn}`,
          severity: 'high',
          route: '/personal/personal-things?tab=lend',
        });
      }

      // 2. Warranties expiring within 60 days
      const warrantyBuckets = getWarrantyBuckets(things);
      for (const entry of warrantyBuckets.expiringSoon.slice(0, 5)) {
        const days = entry.daysRemaining ?? 0;
        alerts.push({
          id: `pt-warranty-${entry.thing.id}`,
          moduleId: 'personal-things',
          moduleTitle: 'Personal Things',
          title: `${entry.thing.name} warranty`,
          detail: `${days === 0 ? 'Expires today' : `Expires in ${days}d`}${entry.hasInvoice ? ' · Invoice attached' : ' · No invoice'}`,
          severity: days <= 14 ? 'high' : 'medium',
          route: recordUrl('/personal/personal-things', entry.thing.id),
        });
      }

      // 3. Due / overdue maintenance reminders
      const dueMaint = getDueMaintenanceAlerts(things);
      for (const m of dueMaint.slice(0, 4)) {
        alerts.push({
          id: `pt-maint-${m.thing.id}-${m.task.id}`,
          moduleId: 'personal-things',
          moduleTitle: 'Personal Things',
          title: `${m.thing.name}: ${m.task.title}`,
          detail: m.state === 'overdue' ? `Overdue since ${m.task.nextDueDate}` : `Due ${m.task.nextDueDate}`,
          severity: m.state === 'overdue' ? 'high' : 'medium',
          route: recordUrl('/personal/personal-things', m.thing.id),
        });
      }

      return alerts;
    },
    help: {
      summary:
        'Track your gadgets, documents, bags, tools, valuables, warranties, carry checklists, and lent/borrowed belongings completely offline with optional encrypted serial numbers.',
      tips: [
        'Use the "Where is it?" search bar at the top to immediately see the current location of any item.',
        'Attach compressed photos and PDF invoices for warranty claims, insurance CSV export, or printable photo sheets.',
        'Export a ZIP archive anytime to back up all items alongside their photos and PDF bills.',
      ],
    },
  },
  {
    id: 'home-inventory',
    section: 'personal',
    category: 'Home & Family',
    group: 'home-and-things',
    accentColor: 'teal',
    title: 'Home Inventory',
    shortDescription:
      'Room-by-room household items, Study Room IT & network diagram, UPS load, maintenance, and warranties.',
    route: '/personal/home-inventory',
    icon: Home,
    keywords: [
      'home',
      'inventory',
      'rooms',
      'assets',
      'serial',
      'warranty',
      'furniture',
      'electronics',
      'study',
      'network',
      'topology',
      'ups',
      'router',
      'switch',
      'bedroom',
      'drawing',
    ],
    searchableFields: [
      'name',
      'room',
      'zone',
      'category',
      'brand',
      'model',
      'serialNumber',
      'ip',
      'mac',
      'hostname',
      'deviceType',
      'tags',
      'notes',
    ],
    offlineCapable: true,
    quickAdd: {
      label: 'Add Home Item',
      route: '/personal/home-inventory?action=add',
      featuredOnHome: true,
    },
    getSummary: async () => {
      const [rooms, items, tasks] = await Promise.all([
        db.homeRooms.toArray(),
        db.homeItems.toArray(),
        db.homeMaintenanceTasks.toArray(),
      ]);
      const activeRooms = rooms.filter((r) => !r.archived);
      const activeItems = items.filter((i) => !i.archived && i.status !== 'Sold' && i.status !== 'Discarded');
      if (activeItems.length === 0) {
        return activeRooms.length > 0 ? `${plural(activeRooms.length, 'room')} ready` : '7 rooms ready';
      }
      const attention = getHomeInventoryAttentionEntries(activeItems, tasks, activeRooms).length;
      if (attention > 0) {
        return `${plural(activeItems.length, 'item')} · ${attention} attention`;
      }
      return `${plural(activeItems.length, 'item')}`;
    },
    extractRecords: (data) => {
      const records: SearchableRecord[] = [];
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const bundle = data as {
          rooms?: HomeRoom[];
          items?: HomeItem[];
          wishlists?: HomeWishlistItem[];
        };
        const rooms = Array.isArray(bundle.rooms) ? bundle.rooms : [];
        const items = Array.isArray(bundle.items) ? bundle.items : [];
        const wishlists = Array.isArray(bundle.wishlists) ? bundle.wishlists : [];
        const roomMap = new Map(rooms.map((r) => [r.id, r]));

        for (const item of items) {
          if (item.archived) continue;
          const room = roomMap.get(item.roomId);
          const zone = room?.zones.find((z) => z.id === item.zoneId);
          const sub = [
            room?.name,
            zone?.name,
            item.category,
            item.itDetails?.network?.lanIp,
          ]
            .filter(Boolean)
            .join(' · ');

          // Never index encryptedSecureNote ciphertext or secret material
          records.push({
            moduleId: 'home-inventory',
            recordId: item.id,
            title: item.name,
            subtitle: sub || item.category,
            route: recordUrl('/personal/home-inventory', item.id),
            updatedAt: item.updatedAt,
            fields: {
              name: item.name,
              room: room?.name ?? '',
              zone: zone?.name ?? '',
              category: item.category,
              brand: item.brand ?? '',
              model: item.model ?? '',
              serialNumber: item.serialNumber ?? '',
              ip: item.itDetails?.network?.lanIp ?? '',
              mac: item.itDetails?.macAddress ?? '',
              hostname: item.itDetails?.computer?.hostname ?? '',
              deviceType: item.itDetails?.deviceType ?? '',
              tags: (item.tags ?? []).join(' '),
              notes: item.notes ?? '',
            },
          });
        }

        for (const wish of wishlists) {
          if (wish.archived) continue;
          const room = roomMap.get(wish.roomId);
          records.push({
            moduleId: 'home-inventory',
            recordId: `wish-${wish.id}`,
            title: `Needed: ${wish.name}`,
            subtitle: [room?.name, wish.category].filter(Boolean).join(' · '),
            route: '/personal/home-inventory?tab=reports',
            updatedAt: wish.updatedAt,
            fields: {
              name: wish.name,
              room: room?.name ?? '',
              category: wish.category,
              tags: (wish.tags ?? []).join(' '),
              notes: wish.notes ?? '',
            },
          });
        }
        return records;
      }

      // Fallback for legacy array shape if ever stored in moduleStates
      return buildGenericArrayExtractor(
        'home-inventory',
        '/personal/home-inventory',
        ['name'],
        ['room', 'warrantyUntil'],
        ['name', 'room', 'serialNumber', 'tags'],
      )(data);
    },
    getAttentionItems: (data) => {
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const bundle = data as {
          rooms?: HomeRoom[];
          items?: HomeItem[];
          tasks?: HomeMaintenanceTask[];
        };
        const entries = getHomeInventoryAttentionEntries(
          Array.isArray(bundle.items) ? bundle.items : [],
          Array.isArray(bundle.tasks) ? bundle.tasks : [],
          Array.isArray(bundle.rooms) ? bundle.rooms : [],
        );
        return entries.map((e) => ({
          id: e.id,
          moduleId: 'home-inventory',
          moduleTitle: 'Home Inventory',
          title: e.title,
          detail: e.detail,
          severity: e.severity,
          route: e.route,
        }));
      }

      const items = asArray(data).filter((i) => !i.archived);
      const alerts: AttentionItem[] = [];
      for (const item of items) {
        const days = daysUntilDate(str(item.warrantyUntil));
        if (days !== null && days >= -30 && days <= 60) {
          const id = str(item.id) || str(item.name);
          alerts.push({
            id: `home-inv-warranty-${id}`,
            moduleId: 'home-inventory',
            moduleTitle: 'Home Inventory',
            title: `${str(item.name)} warranty`,
            detail: days < 0 ? `Expired ${Math.abs(days)}d ago` : `Expires in ${days} days`,
            severity: days <= 14 ? 'high' : 'medium',
            route: recordUrl('/personal/home-inventory', id),
          });
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Room-by-room household asset and Study Room IT/network inventory with zones, Dagre topology diagram, UPS load calculation, maintenance reminders, warranties, and printable insurance sheets.',
      tips: [
        'Use the Study Room tab to inspect your LAN IP table, auto-generated SVG network diagram, and UPS wattage load.',
        'Switch on Checklist Audit inside any room to verify items one by one as Found or Missing.',
        'Store router/switch admin hints using AES-256-GCM encrypted secure notes or link directly to a Notes Vault entry.',
      ],
    },
  },
];

// ---------------------------------------------------------------------------
// 2. UPCOMING / NEW MODULES SLOT (Clear extension point for upcoming builds)
//    All 6 planned modules (Notes Vault, Shopping, Kitchen, Wardrobe,
//    Personal Things, Home Inventory) are now live in EXISTING_MODULES.
// ---------------------------------------------------------------------------

export const PLANNED_MODULES: ModuleRegistryEntry[] = [];

// ---------------------------------------------------------------------------
// 3. UNIFIED REGISTRY & HELPERS
// ---------------------------------------------------------------------------

export const MODULE_REGISTRY: ModuleRegistryEntry[] = [...EXISTING_MODULES, ...PLANNED_MODULES];

export const MODULE_REGISTRY_BY_ID: Record<string, ModuleRegistryEntry> = Object.fromEntries(
  MODULE_REGISTRY.map((m) => [m.id, m]),
);

export const MODULE_GROUPS_BY_ID: Record<ModuleGroupId, ModuleGroupDefinition> = Object.fromEntries(
  MODULE_GROUPS.map((g) => [g.id, g]),
) as Record<ModuleGroupId, ModuleGroupDefinition>;

/**
 * The 5 featured Quick Add actions for the Home launcher row, ordered explicitly:
 * Add Note, Add to Shopping List, Add Item to Kitchen List, Add Wardrobe Item, Add Home Item.
 */
const FEATURED_QUICK_ADD_ORDER = ['notes-vault', 'shopping', 'kitchen', 'wardrobe', 'home-inventory'] as const;

export const HOME_QUICK_ADD_ACTIONS = FEATURED_QUICK_ADD_ORDER.map((id) => {
  const mod = MODULE_REGISTRY_BY_ID[id];
  return {
    moduleId: mod.id,
    label: mod.quickAdd!.label,
    route: mod.quickAdd!.route,
    icon: mod.icon,
    accentColor: mod.accentColor,
  };
});

export function getModulesByGroup(
  groupId: ModuleGroupId,
  options?: { includePlanned?: boolean },
): ModuleRegistryEntry[] {
  const includePlanned = options?.includePlanned ?? true;
  return MODULE_REGISTRY.filter((m) => {
    if (m.group !== groupId) return false;
    if (!includePlanned && m.planned) return false;
    return true;
  });
}

export async function getAllModuleSummaries(
  entries: ModuleRegistryEntry[] = MODULE_REGISTRY,
): Promise<Record<string, string>> {
  const settled = await Promise.all(
    entries.map(async (m) => {
      try {
        const text = await m.getSummary();
        return [m.id, text] as const;
      } catch {
        return [m.id, 'Unavailable'] as const;
      }
    }),
  );
  return Object.fromEntries(settled);
}

export async function getNeedsAttentionItems(): Promise<AttentionItem[]> {
  const [
    states,
    vaultItems,
    shoppingItems,
    shoppingLists,
    wardrobeItems,
    kitchenItems,
    kitchenLpgEntries,
    personalThings,
    personalThingLends,
    homeRooms,
    homeItems,
    homeMaintenanceTasks,
  ] = await Promise.all([
    db.moduleStates.toArray(),
    db.vaultItems.toArray(),
    db.shoppingItems.toArray(),
    db.shoppingLists.toArray(),
    db.wardrobeItems.toArray(),
    db.kitchenItems.toArray(),
    db.kitchenLpgEntries.toArray(),
    db.personalThings.toArray(),
    db.personalThingLends.toArray(),
    db.homeRooms.toArray(),
    db.homeItems.toArray(),
    db.homeMaintenanceTasks.toArray(),
  ]);
  const stateMap = new Map(states.map((s) => [s.moduleId, s.data]));
  const items: AttentionItem[] = [];

  for (const mod of MODULE_REGISTRY) {
    if (!mod.getAttentionItems) continue;
    const rawData =
      mod.id === 'document-vault'
        ? vaultItems
        : mod.id === 'shopping'
          ? shoppingItems.length > 0
            ? { items: shoppingItems, lists: shoppingLists }
            : stateMap.get('shopping')
          : mod.id === 'wardrobe'
            ? wardrobeItems.length > 0
              ? wardrobeItems
              : stateMap.get('wardrobe')
            : mod.id === 'kitchen'
              ? kitchenItems.length > 0 || kitchenLpgEntries.length > 0
                ? { items: kitchenItems, lpgEntries: kitchenLpgEntries }
                : stateMap.get('kitchen')
              : mod.id === 'personal-things'
                ? personalThings.length > 0 || personalThingLends.length > 0
                  ? { things: personalThings, lends: personalThingLends }
                  : stateMap.get('personal-things')
                : mod.id === 'home-inventory'
                  ? homeItems.length > 0 || homeMaintenanceTasks.length > 0
                    ? { rooms: homeRooms, items: homeItems, tasks: homeMaintenanceTasks }
                    : stateMap.get('home-inventory')
                  : stateMap.get(mod.id);
    if (rawData === undefined) continue;
    try {
      items.push(...mod.getAttentionItems(rawData));
    } catch {
      // Never let a single malformed module state break the home screen
    }
  }

  const weight: Record<AttentionItem['severity'], number> = { high: 0, medium: 1, info: 2 };
  return items.sort((a, b) => weight[a.severity] - weight[b.severity]);
}

const RECENT_RECORDS_KEY = 'recentRecords';

export async function recordRecentRecord(entry: Omit<RecentRecordEntry, 'key' | 'touchedAt'>): Promise<void> {
  const key = `${entry.moduleId}:${entry.recordId}`;
  const current = await getSetting<RecentRecordEntry[]>(RECENT_RECORDS_KEY, []);
  const next: RecentRecordEntry[] = [
    { ...entry, key, touchedAt: new Date().toISOString() },
    ...current.filter((item) => item.key !== key),
  ].slice(0, 12);
  await setSetting(RECENT_RECORDS_KEY, next);
}

export async function getRecentRecords(limit = 6): Promise<RecentRecordEntry[]> {
  const stored = await getSetting<RecentRecordEntry[]>(RECENT_RECORDS_KEY, []);
  const results: RecentRecordEntry[] = [...stored];
  const seen = new Set(results.map((r) => r.key));

  if (results.length < limit) {
    // Supplement with latest updated records across Dexie tables so the row is useful right away
    const [
      states,
      vaultItems,
      notesEntries,
      shoppingItems,
      wardrobeItems,
      kitchenItems,
      personalThings,
      homeItems,
      homeRooms,
    ] = await Promise.all([
      db.moduleStates.orderBy('updatedAt').reverse().toArray(),
      db.vaultItems.orderBy('updatedAt').reverse().toArray(),
      db.notesEntries.orderBy('updatedAt').reverse().toArray(),
      db.shoppingItems.orderBy('updatedAt').reverse().toArray(),
      db.wardrobeItems.orderBy('updatedAt').reverse().toArray(),
      db.kitchenItems.orderBy('updatedAt').reverse().toArray(),
      db.personalThings.orderBy('updatedAt').reverse().toArray(),
      db.homeItems.orderBy('updatedAt').reverse().toArray(),
      db.homeRooms.toArray(),
    ]);

    const homeRoomMap = new Map(homeRooms.map((r) => [r.id, r.name]));
    for (const hi of homeItems) {
      if (results.length >= limit) break;
      if (hi.archived) continue;
      const key = `home-inventory:${hi.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        key,
        moduleId: 'home-inventory',
        recordId: hi.id,
        title: hi.name,
        subtitle: [homeRoomMap.get(hi.roomId), hi.category].filter(Boolean).join(' · '),
        route: recordUrl('/personal/home-inventory', hi.id),
        touchedAt: hi.updatedAt || hi.createdAt,
      });
    }

    for (const pt of personalThings) {
      if (results.length >= limit) break;
      if (pt.archived) continue;
      const key = `personal-things:${pt.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        key,
        moduleId: 'personal-things',
        recordId: pt.id,
        title: pt.name,
        subtitle: `${pt.currentLocation} · ${pt.category}`,
        route: recordUrl('/personal/personal-things', pt.id),
        touchedAt: pt.updatedAt || pt.createdAt,
      });
    }

    for (const k of kitchenItems) {
      if (results.length >= limit) break;
      if (k.archived) continue;
      const key = `kitchen:${k.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        key,
        moduleId: 'kitchen',
        recordId: k.id,
        title: k.name,
        subtitle: `${formatKitchenQty(k.currentQuantity)} ${k.unit} · ${k.category}`,
        route: recordUrl('/personal/kitchen', k.id),
        touchedAt: k.updatedAt || k.createdAt,
      });
    }

    for (const w of wardrobeItems) {
      if (results.length >= limit) break;
      if (w.archived) continue;
      const key = `wardrobe:${w.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        key,
        moduleId: 'wardrobe',
        recordId: w.id,
        title: w.name,
        subtitle: [w.category, w.colorName, w.status].filter(Boolean).join(' · '),
        route: recordUrl('/personal/wardrobe', w.id),
        touchedAt: w.updatedAt || w.createdAt,
      });
    }

    for (const s of shoppingItems) {
      if (results.length >= limit) break;
      if (s.archived) continue;
      const key = `shopping:${s.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        key,
        moduleId: 'shopping',
        recordId: s.id,
        title: s.name,
        subtitle: `${s.quantity} ${s.unit} · ${s.category}`,
        route: recordUrl('/personal/shopping', s.id),
        touchedAt: s.updatedAt || s.createdAt,
      });
    }

    for (const n of notesEntries) {
      if (results.length >= limit) break;
      if (n.archived || n.deletedAt) continue;
      const key = `notes-vault:${n.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        key,
        moduleId: 'notes-vault',
        recordId: n.id,
        title: n.title,
        subtitle: `${n.type} · ${n.category}`,
        route: recordUrl('/personal/notes-vault', n.id),
        touchedAt: n.updatedAt || n.createdAt,
      });
    }

    for (const v of vaultItems) {
      if (results.length >= limit) break;
      const key = `document-vault:${v.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        key,
        moduleId: 'document-vault',
        recordId: v.id,
        title: v.title,
        subtitle: v.category,
        route: recordUrl('/personal/document-vault', v.id),
        touchedAt: v.updatedAt || v.createdAt,
      });
    }

    for (const st of states) {
      if (results.length >= limit) break;
      const mod = MODULE_REGISTRY_BY_ID[st.moduleId];
      if (!mod?.extractRecords) continue;
      const extracted = mod.extractRecords(st.data);
      const latest = extracted[extracted.length - 1];
      if (!latest) continue;
      const key = `${mod.id}:${latest.recordId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        key,
        moduleId: mod.id,
        recordId: latest.recordId,
        title: latest.title,
        subtitle: latest.subtitle || mod.title,
        route: latest.route,
        touchedAt: latest.updatedAt || st.updatedAt,
      });
    }
  }

  return results
    .sort((a, b) => b.touchedAt.localeCompare(a.touchedAt))
    .slice(0, limit);
}
