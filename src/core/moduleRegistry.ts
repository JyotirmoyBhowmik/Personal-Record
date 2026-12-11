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
import { RESTRUCTURED_MODULE_ENTRIES } from './module-catalog-extensions';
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
    shortDescription: 'Weekly breakfast/lunch/dinner grid with favourites, Repeat Last Week, and Pantry-subtracted groceries.',
    route: '/personal/meal-planner',
    icon: UtensilsCrossed,
    keywords: ['meal', 'planner', 'grocery', 'recipes', 'food', 'shopping list', 'kitchen', 'dinner'],
    searchableFields: ['dishName', 'name', 'title', 'ingredients', 'dayOfWeek'],
    offlineCapable: true,
    quickAdd: { label: 'Add Recipe', route: '/personal/meal-planner?action=add' },
    getSummary: async () => {
      const raw = await readState('meal-planner');
      if (Array.isArray(raw)) {
        const active = asArray(raw).filter((r) => !r.archived && str(r.status) !== 'skipped');
        if (!active.length) return 'No weekly plan yet';
        return plural(active.length, 'planned meal');
      }
      const obj = asObj(raw);
      const recipes = asArray(obj?.recipes);
      if (!recipes.length) return 'No weekly plan yet';
      return plural(recipes.length, 'recipe');
    },
    extractRecords: (data) => {
      if (Array.isArray(data)) {
        return asArray(data).map((row, idx) => {
          const recordId = str(row.id) || `meal-${idx}`;
          const dish = str(row.dishName || row.dish_name || row.title || row.name) || `Meal ${idx + 1}`;
          const day = str(row.dayOfWeek || row.day_of_week);
          const slot = str(row.mealSlot || row.meal_slot);
          const week = str(row.weekStartDate || row.week_start_date).slice(0, 10);
          return {
            recordId,
            moduleId: 'meal-planner',
            title: dish,
            subtitle: [week, day, slot].filter(Boolean).join(' · ') || undefined,
            fields: {
              dishName: dish,
              dayOfWeek: day,
              mealSlot: slot,
            },
            route: recordUrl('/personal/meal-planner', recordId),
          };
        });
      }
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
      if (Array.isArray(data)) {
        const active = asArray(data).filter((r) => !r.archived && str(r.status) === 'planned');
        if (!active.length) return [];
        return [
          {
            id: 'meal-planned-slots',
            moduleId: 'meal-planner',
            moduleTitle: 'Meal Planner & Groceries',
            title: `${plural(active.length, 'planned meal')} scheduled`,
            detail: 'Review Pantry-subtracted grocery list before shopping',
            severity: 'info',
            route: '/personal/meal-planner?section=groceries',
          },
        ];
      }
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
        'Plan Monday–Sunday meals, repeat previous weeks, star favourites, and automatically subtract live Pantry stock before sending deficits to Shopping.',
      tips: [
        'Enter recipe ingredients with quantities (e.g. "Toor dal 200 g, Tomatoes 150 g") for accurate Pantry subtraction.',
        'Use "Repeat Last Week" to copy last Monday\'s schedule into the current week in one tap.',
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
    shortDescription: 'Hindi and Bengali topic phrases, Leitner flashcards, streak tracker, and AI correction practice.',
    route: '/personal/language-companion',
    icon: Languages,
    keywords: ['hindi', 'bengali', 'language', 'phrases', 'flashcards', 'leitner', 'practice', 'learning', 'pronunciation'],
    searchableFields: ['language', 'topic', 'frontText', 'backText', 'phonetic', 'text'],
    offlineCapable: true,
    aiPowered: true,
    quickAdd: { label: 'Review Flashcards', route: '/personal/language-companion?action=add' },
    getSummary: async () => {
      const obj = asObj(await readState('language-companion'));
      if (!obj) return 'Hindi & Bengali ready';
      const lang = obj.language === 'bn' ? 'Bengali' : 'Hindi';
      const today = new Date().toISOString().slice(0, 10);
      const cards = asArray(obj.flashcards);
      const due = cards.filter(
        (c) =>
          str(c.status) !== 'suspended' &&
          (!str(c.nextReviewDate) || str(c.nextReviewDate).slice(0, 10) <= today),
      ).length;
      if (due > 0) return `${lang} · ${due} due · ${plural(cards.length, 'card')}`;
      if (cards.length > 0) return `${lang} · ${plural(cards.length, 'card')}`;
      return `${lang} phrasebook`;
    },
    extractRecords: (data) => {
      const obj = asObj(data);
      if (!obj) return [];
      const cards = asArray(obj.flashcards);
      return cards.map((c, idx) => {
        const id = str(c.id) || `lang-card-${idx}`;
        const front = str(c.frontText);
        const back = str(c.backText);
        const lang = str(c.languageCode) === 'bn' ? 'Bengali' : 'Hindi';
        return {
          recordId: id,
          moduleId: 'language-companion',
          title: front || back || 'Flashcard',
          subtitle: `${lang} · Box ${num(c.leitnerBox) || 1} · ${back}`,
          fields: {
            language: lang,
            topic: str(c.topic),
            frontText: front,
            backText: back,
            phonetic: str(c.phonetic),
          },
          route: recordUrl('/personal/language-companion', id),
          updatedAt: str(c.updatedAt || c.createdAt),
        };
      });
    },
    getAttentionItems: (data) => {
      const obj = asObj(data);
      if (!obj) return [];
      const today = new Date().toISOString().slice(0, 10);
      const cards = asArray(obj.flashcards);
      const due = cards.filter(
        (c) =>
          str(c.status) !== 'suspended' &&
          (!str(c.nextReviewDate) || str(c.nextReviewDate).slice(0, 10) <= today),
      );
      if (due.length === 0) return [];
      return [
        {
          id: 'language-cards-due',
          moduleId: 'language-companion',
          moduleTitle: 'Language Companion',
          title: `${plural(due.length, 'flashcard')} due for review`,
          detail: 'Complete today’s Leitner review to keep your Hindi/Bengali streak alive',
          severity: 'info',
          route: '/personal/language-companion',
        },
      ];
    },
    help: {
      summary:
        'Build fluency in Hindi or Bengali using topic phrasebooks, Phrase of the Day, Leitner spaced-repetition flashcards synced to Postgres, and AI conversation practice with Correction Mode.',
      tips: [
        'Toggle Roman transliteration on or off across phrases, flashcards, and tutor replies.',
        'Promote any phrase to your Leitner deck in one tap and practice daily to maintain your streak.',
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
    shortDescription: 'Auto-redacts PII before AI, extracts urgency, deadlines & actions, and drafts replies in your voice.',
    route: '/personal/inbox-triage',
    icon: MailCheck,
    keywords: ['email', 'inbox', 'triage', 'reply', 'summary', 'draft', 'decisions', 'redaction', 'samples'],
    searchableFields: ['subject', 'snippet', 'suggestedReply', 'tone', 'urgency'],
    offlineCapable: true,
    aiPowered: true,
    quickAdd: { label: 'Triage Thread', route: '/personal/inbox-triage?action=add' },
    getSummary: async () => {
      const raw = await readState('inbox-triage');
      const obj = asObj(raw);
      const list = obj && Array.isArray(obj.savedItems) ? asArray(obj.savedItems) : asArray(raw);
      if (!list.length) return 'Ready to triage';
      const pending = list.filter((i) => !['replied', 'done'].includes(str(i.status))).length;
      return pending > 0
        ? `${plural(list.length, 'saved')} · ${pending} open`
        : plural(list.length, 'saved triage');
    },
    extractRecords: (data) => {
      const obj = asObj(data);
      const list = obj && Array.isArray(obj.savedItems) ? asArray(obj.savedItems) : asArray(data);
      return list.map((item, idx) => {
        const id = str(item.id) || `triage-${idx}`;
        const subject = str(item.subject || item.inputSnippet) || 'Saved Triage';
        return {
          recordId: id,
          moduleId: 'inbox-triage',
          title: subject,
          subtitle: `${str(item.urgency || 'medium').toUpperCase()} · ${str(item.tone || 'Reply')} ${
            str(item.dueDate) ? `· Due ${str(item.dueDate)}` : ''
          }`.trim(),
          fields: {
            subject,
            snippet: str(item.snippet || item.inputSnippet),
            suggestedReply: str(item.suggestedReply || item.output),
            tone: str(item.tone),
            urgency: str(item.urgency),
          },
          route: recordUrl('/personal/inbox-triage', id),
          updatedAt: str(item.updatedAt || item.createdAt),
        };
      });
    },
    getAttentionItems: (data) => {
      const obj = asObj(data);
      const list = obj && Array.isArray(obj.savedItems) ? asArray(obj.savedItems) : asArray(data);
      const todayMs = Date.now();
      const alerts: AttentionItem[] = [];
      for (const item of list) {
        const status = str(item.status).toLowerCase();
        if (status === 'replied' || status === 'done') continue;
        const due = str(item.dueDate);
        if (!due) continue;
        const diffDays = Math.round((new Date(`${due.slice(0, 10)}T00:00:00Z`).getTime() - todayMs) / 86_400_000);
        if (Number.isFinite(diffDays) && diffDays <= 3) {
          const id = str(item.id) || due;
          alerts.push({
            id: `inbox-due-${id}`,
            moduleId: 'inbox-triage',
            moduleTitle: 'Smart Inbox Triage',
            title: str(item.subject) || 'Email follow-up due',
            detail:
              diffDays < 0
                ? `Overdue by ${Math.abs(diffDays)}d (${due})`
                : diffDays === 0
                  ? `Due today (${due})`
                  : `Due in ${diffDays}d (${due})`,
            severity: diffDays <= 0 ? 'high' : 'medium',
            route: recordUrl('/personal/inbox-triage', id),
          });
        }
      }
      return alerts;
    },
    help: {
      summary:
        'Paste an email thread to automatically redact emails and phone numbers in your browser, extract urgency, deadlines, and action items, and draft a reply matched to 3–5 saved writing samples.',
      tips: [
        'Inspect the redacted preview before sending to AI; threads are never saved to Postgres unless you explicitly click Save to History.',
        'Add 3–5 short writing samples in the Writing Samples tab so replies mirror your natural greeting and sign-off.',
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
    shortDescription: 'Appliances, warranties, AMC service dates, INR spend logs, vendors, and recurring reminders.',
    route: '/personal/home-maintenance',
    icon: Wrench,
    keywords: ['home', 'maintenance', 'appliances', 'warranty', 'amc', 'ac', 'ro', 'vendor', 'service', 'inr'],
    searchableFields: ['title', 'name', 'category', 'vendorName', 'vendorPhone', 'notes'],
    offlineCapable: true,
    quickAdd: { label: 'Log Appliance', route: '/personal/home-maintenance?action=add' },
    getSummary: async () => {
      const items = asArray(await readState('home-maintenance'));
      if (!items.length) return 'No maintenance schedules';
      const today = new Date().toISOString().slice(0, 10);
      const overdue = items.filter((item) => {
        const status = str(item.status).toLowerCase();
        if (status === 'paused' || status === 'completed') return false;
        const due = str(item.nextDueDate || item.next_due_date);
        return Boolean(due) && due.slice(0, 10) < today;
      }).length;
      return overdue > 0
        ? `${plural(items.length, 'appliance')} · ${overdue} overdue`
        : plural(items.length, 'appliance');
    },
    extractRecords: buildGenericArrayExtractor(
      'home-maintenance',
      '/personal/home-maintenance',
      ['title', 'name'],
      ['category', 'vendorName', 'vendor_name'],
      ['title', 'name', 'category', 'vendorName', 'vendorPhone', 'notes', 'warrantyExpiryDate', 'warrantyUntil'],
    ),
    getAttentionItems: (data) => {
      const items = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const item of items) {
        const status = str(item.status).toLowerCase();
        if (status === 'paused' || status === 'completed') continue;
        const id = str(item.id) || str(item.title || item.name);
        const name = str(item.title || item.name) || 'Appliance';
        const warrantyDate = str(item.warrantyExpiryDate || item.warranty_expiry_date || item.warrantyUntil);
        const warrantyDays = daysUntilDate(warrantyDate);
        if (warrantyDays !== null && warrantyDays >= -30 && warrantyDays <= 60) {
          alerts.push({
            id: `warranty-${id}`,
            moduleId: 'home-maintenance',
            moduleTitle: 'Home Maintenance',
            title: `${name} warranty/AMC`,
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
        const nextDueStr = str(item.nextDueDate || item.next_due_date);
        if (nextDueStr) {
          const svcDays = daysUntilDate(nextDueStr);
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
          continue;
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
      return alerts.slice(0, 6);
    },
    help: {
      summary:
        'Track RO water purifiers, ACs, inverters, chimneys, and appliances in Postgres with linked rooms/assets, INR service cost history, vendor directory, and warranty/AMC expiry reminders.',
      tips: [
        'Use "Log Service" to record actual INR spend, parts replaced, and automatically advance the next due date.',
        'Overdue maintenance tasks and expiring warranties automatically appear in Home Needs Attention and the daily email/Telegram digest.',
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
        if (days !== null && days >= -30 && days <= 90) {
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
    shortDescription: 'In-browser Terraform/Bicep/Azure/AWS drift diff & Admin-priced cloud waste guard.',
    route: '/professional/iac-drift-cost',
    icon: CloudCog,
    keywords: ['iac', 'terraform', 'tfstate', 'bicep', 'drift', 'cloud', 'cost', 'finops', 'azure', 'aws'],
    searchableFields: ['resourceAddress', 'provider', 'resourceType', 'environment', 'status'],
    offlineCapable: true,
    quickAdd: { label: 'Compare State', route: '/professional/iac-drift-cost?action=add' },
    getSummary: async () => {
      const items = asArray(await readState('iac-drift-cost'));
      if (!items.length) return 'Diff engine ready';
      const open = items.filter((i) => str(i.status) === 'drifted');
      if (open.length === 0) return `${plural(items.length, 'finding')} · All resolved`;
      return `${plural(open.length, 'open finding')} · ${plural(items.length, 'total')}`;
    },
    extractRecords: buildGenericArrayExtractor(
      'iac-drift-cost',
      '/professional/iac-drift-cost',
      ['resourceAddress', 'resource_address'],
      ['provider', 'environment', 'status'],
      ['resourceAddress', 'provider', 'resourceType', 'environment', 'status'],
    ),
    getAttentionItems: (data) => {
      const items = asArray(data).filter((i) => str(i.status) === 'drifted');
      if (items.length === 0) return [];
      const totalUsd = items.reduce((sum, i) => sum + num(i.monthlyCostUsd ?? i.monthly_cost_usd), 0);
      return [
        {
          id: 'iac-drift-open',
          moduleId: 'iac-drift-cost',
          moduleTitle: 'IaC Drift & Cost Guard',
          title: `${plural(items.length, 'unresolved drift/waste finding')}`,
          detail: totalUsd > 0 ? `Est. $${totalUsd.toFixed(0)}/mo potential cloud savings` : 'Review Terraform/cloud drift backlog',
          severity: totalUsd >= 100 || items.length >= 5 ? 'high' : 'medium',
          route: '/professional/iac-drift-cost',
        },
      ];
    },
    help: {
      summary:
        'Parse Terraform state/plan JSON, HCL, Bicep, Azure Resource Graph, and AWS EC2/EBS exports entirely in the browser to flag ClickOps drift and billing waste using Admin cloud pricing.',
      tips: [
        'Raw infrastructure exports stay on your device — only normalized drift findings are saved when you click Save Findings.',
        'Customize cloud SKU pricing in Admin → Reference Data to tailor monthly INR/USD savings estimates.',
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
    shortDescription: 'Versioned SRE runbooks & PIRs with trigram symptom search and 180-day review tracking.',
    route: '/professional/runbook-assistant',
    icon: BookOpenCheck,
    keywords: ['runbook', 'incident', 'pir', 'sre', 'on-call', 'symptom', 'troubleshooting', 'version'],
    searchableFields: ['title', 'serviceName', 'summary', 'symptoms', 'bodyMarkdown'],
    offlineCapable: true,
    aiPowered: true,
    quickAdd: { label: 'New Runbook', route: '/professional/runbook-assistant?action=add' },
    getSummary: async () => {
      const items = asArray(await readState('runbook-assistant'));
      if (!items.length) return 'No runbooks yet';
      const stale = items.filter((r) => {
        const d = str(r.lastReviewedAt || r.last_reviewed_at);
        if (!d) return false;
        const age = Math.floor((Date.now() - new Date(d).getTime()) / (24 * 3600 * 1000));
        return Number.isFinite(age) && age > 180;
      }).length;
      return stale > 0
        ? `${plural(items.length, 'runbook')} · ${stale} stale`
        : plural(items.length, 'runbook');
    },
    extractRecords: buildGenericArrayExtractor(
      'runbook-assistant',
      '/professional/runbook-assistant',
      ['title'],
      ['serviceName', 'severityTier', 'summary'],
      ['title', 'serviceName', 'severityTier', 'summary', 'symptoms', 'bodyMarkdown', 'body'],
    ),
    getAttentionItems: (data) => {
      const items = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const r of items) {
        if (str(r.status) === 'deprecated') continue;
        const reviewed = str(r.lastReviewedAt || r.last_reviewed_at);
        if (!reviewed) continue;
        const age = Math.floor((Date.now() - new Date(reviewed).getTime()) / (24 * 3600 * 1000));
        if (Number.isFinite(age) && age > 180) {
          const id = str(r.id) || str(r.title);
          alerts.push({
            id: `rb-stale-${id}`,
            moduleId: 'runbook-assistant',
            moduleTitle: 'Runbook Assistant',
            title: `Stale runbook: ${str(r.title)}`,
            detail: `Last reviewed ${age}d ago (>180d policy)`,
            severity: 'medium',
            route: recordUrl('/professional/runbook-assistant', id),
          });
        }
      }
      return alerts.slice(0, 5);
    },
    help: {
      summary:
        'Build a versioned library of operational runbooks and post-incident reviews (PIRs) with typo-tolerant symptom search and 180-day review alerts.',
      tips: [
        'Leave local redaction enabled to strip IPs, emails, and tokens before optional Gemini structuring.',
        'Every edit archives the previous revision automatically with line-by-line diff and one-click restore.',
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
    shortDescription: 'Explainable RTO/RPO readiness scores, drill calendar & per-app webhook ingest.',
    route: '/professional/dr-readiness',
    icon: DatabaseBackup,
    keywords: ['dr', 'disaster recovery', 'rto', 'rpo', 'failover', 'backup', 'resilience', 'webhook'],
    searchableFields: ['serviceName', 'name', 'tier', 'status', 'drillNotes'],
    offlineCapable: true,
    quickAdd: { label: 'Add Workload', route: '/professional/dr-readiness?action=add' },
    getSummary: async () => {
      const apps = asArray(await readState('dr-readiness'));
      if (!apps.length) return 'No workloads';
      const avg = Math.round(
        apps.reduce((s, a) => s + num(a.readinessScore ?? a.readiness_score ?? 100), 0) / apps.length,
      );
      const breached = apps.filter((a) => str(a.status) === 'breached').length;
      return breached > 0
        ? `${avg}/100 avg · ${breached} breached`
        : `${plural(apps.length, 'workload')} · ${avg}/100 avg`;
    },
    extractRecords: buildGenericArrayExtractor(
      'dr-readiness',
      '/professional/dr-readiness',
      ['serviceName', 'service_name', 'name'],
      ['tier', 'status'],
      ['serviceName', 'name', 'tier', 'status', 'drillNotes'],
    ),
    getAttentionItems: (data) => {
      const apps = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const a of apps) {
        const id = str(a.id) || str(a.serviceName || a.name);
        const label = str(a.serviceName || a.service_name || a.name) || 'DR Workload';
        const status = str(a.status);
        const nextDays = daysUntilDate(str(a.nextDrillDate || a.next_drill_date));
        if (status === 'breached') {
          alerts.push({
            id: `dr-breach-${id}`,
            moduleId: 'dr-readiness',
            moduleTitle: 'DR Readiness',
            title: `DR breached: ${label}`,
            detail: `Readiness ${num(a.readinessScore ?? a.readiness_score)}/100 — RTO/RPO or backup failed`,
            severity: 'high',
            route: recordUrl('/professional/dr-readiness', id),
          });
        } else if (nextDays !== null && nextDays <= 14) {
          alerts.push({
            id: `dr-drill-${id}`,
            moduleId: 'dr-readiness',
            moduleTitle: 'DR Readiness',
            title: nextDays < 0 ? `Overdue DR drill: ${label}` : `Upcoming DR drill: ${label}`,
            detail: nextDays < 0 ? `Overdue by ${Math.abs(nextDays)}d` : `Scheduled in ${nextDays}d`,
            severity: nextDays <= 0 ? 'high' : 'medium',
            route: recordUrl('/professional/dr-readiness', id),
          });
        }
      }
      return alerts.slice(0, 6);
    },
    help: {
      summary:
        'Track workloads against Recovery Time Objective (RTO), Recovery Point Objective (RPO), backup verification, failover drill schedules, and per-app CI/backup ingest webhooks.',
      tips: [
        'Expand Score Breakdown on any workload to inspect the 5 weighted scoring factors (RTO 30, RPO 25, Drill Recency 20, Backup 15, Automation 10).',
        'Mint a SHA-256 hashed per-app ingest token under Automated Ingest Webhooks to push failover results from CI.',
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
    shortDescription: 'Proxmox/NAS/Docker telemetry, 30d uptime, incident log & push heartbeat agents.',
    route: '/professional/homelab-dashboard',
    icon: Server,
    keywords: ['homelab', 'proxmox', 'docker', 'pihole', 'wireguard', 'vlan', 'server', 'uptime', 'heartbeat', 'agent'],
    searchableFields: ['nodeName', 'name', 'nodeRole', 'ipAddress', 'status'],
    offlineCapable: true,
    quickAdd: { label: 'Add Lab Node', route: '/professional/homelab-dashboard?action=add' },
    getSummary: async () => {
      const nodes = asArray(await readState('homelab-dashboard'));
      if (!nodes.length) return 'No nodes logged';
      const up = nodes.filter((n) => {
        const s = str(n.status).toLowerCase();
        return s === 'online' || s === 'up';
      }).length;
      return `${up}/${nodes.length} nodes online`;
    },
    extractRecords: buildGenericArrayExtractor(
      'homelab-dashboard',
      '/professional/homelab-dashboard',
      ['nodeName', 'node_name', 'name'],
      ['nodeRole', 'ipAddress', 'status'],
      ['nodeName', 'name', 'nodeRole', 'role', 'ipAddress', 'address', 'status'],
    ),
    getAttentionItems: (data) => {
      const nodes = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const n of nodes) {
        const id = str(n.id) || str(n.nodeName || n.name);
        const name = str(n.nodeName || n.node_name || n.name) || 'Homelab Node';
        const status = str(n.status).toLowerCase();
        if (status === 'offline' || status === 'down' || status === 'degraded') {
          alerts.push({
            id: `hl-status-${id}`,
            moduleId: 'homelab-dashboard',
            moduleTitle: 'Homelab Dashboard',
            title: `${name} is ${status}`,
            detail: str(n.ipAddress || n.ip_address) || 'Check node telemetry & incident log',
            severity: status === 'degraded' ? 'medium' : 'high',
            route: recordUrl('/professional/homelab-dashboard', id),
          });
          continue;
        }
        const lastHb = str(n.lastHeartbeatAt || n.last_heartbeat_at);
        if (lastHb) {
          const minsAgo = Math.floor((Date.now() - new Date(lastHb).getTime()) / 60_000);
          if (Number.isFinite(minsAgo) && minsAgo > 15) {
            alerts.push({
              id: `hl-hb-${id}`,
              moduleId: 'homelab-dashboard',
              moduleTitle: 'Homelab Dashboard',
              title: `Missed heartbeat: ${name}`,
              detail: `Last push was ${minsAgo}m ago`,
              severity: 'high',
              route: recordUrl('/professional/homelab-dashboard', id),
            });
          }
        }
      }
      return alerts.slice(0, 6);
    },
    help: {
      summary:
        'Monitor private LAN Proxmox hosts, NAS appliances, Docker hosts, and routers via zero-inbound push heartbeat agents (Bash or Python) and optional SSRF-safe public HTTP cron checks.',
      tips: [
        'Generate a per-device SHA-256 token and download the pre-filled Bash or Python cron agent under Push Agent Scripts & Tokens.',
        'Enable machine ingest in Admin → Security before activating cron heartbeats.',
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
    keywords: ['meeting', 'notes', 'actions', 'owners', 'minutes', 'follow-up', 'email', 'decisions'],
    searchableFields: ['title', 'attendees', 'decisions', 'summaryMarkdown', 'task', 'owner'],
    offlineCapable: true,
    aiPowered: true,
    quickAdd: { label: 'Convert Notes', route: '/professional/meeting-actions?action=add' },
    getSummary: async () => {
      const [meetingsRaw, actionsRaw] = await Promise.all([
        readState('meeting-actions'),
        readState('meeting-action-items'),
      ]);
      const actions = asArray(actionsRaw);
      if (actions.length > 0) {
        const open = actions.filter((a) => str(a.status).toLowerCase() !== 'done').length;
        const today = new Date().toISOString().slice(0, 10);
        const overdue = actions.filter(
          (a) =>
            str(a.status).toLowerCase() !== 'done' &&
            str(a.dueDate || a.due_date) &&
            str(a.dueDate || a.due_date).slice(0, 10) < today,
        ).length;
        return overdue > 0
          ? `${open} open · ${overdue} overdue`
          : `${open} open of ${actions.length} actions`;
      }
      const meetings = asArray(meetingsRaw);
      if (meetings.length > 0) {
        return plural(meetings.length, 'saved meeting');
      }
      const obj = asObj(meetingsRaw);
      const legacy = asArray(obj?.actions);
      if (!legacy.length) return 'No meetings logged';
      const open = legacy.filter((a) => !a.done).length;
      return `${open} open of ${legacy.length}`;
    },
    extractRecords: (data) => {
      const rows = asArray(data);
      if (rows.length > 0) {
        return rows.map((m, idx) => {
          const recordId = str(m.id) || `meeting-${idx}`;
          const attendeesList = Array.isArray(m.attendees) ? m.attendees.map((x) => str(x)).join(', ') : '';
          const decisionsList = Array.isArray(m.decisions) ? m.decisions.map((x) => str(x)).join(' · ') : '';
          return {
            recordId,
            moduleId: 'meeting-actions',
            title: str(m.title) || `Meeting ${idx + 1}`,
            subtitle: `${str(m.meetingDate || m.meeting_date).slice(0, 10) || 'Recent'}${attendeesList ? ` · ${attendeesList}` : ''}`,
            fields: {
              title: str(m.title),
              attendees: attendeesList,
              decisions: decisionsList,
              summaryMarkdown: str(m.summaryMarkdown || m.summary_markdown),
            },
            route: recordUrl('/professional/meeting-actions', recordId),
          };
        });
      }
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
    getAttentionItems: (data) => {
      const meetings = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const m of meetings) {
        if (str(m.status).toLowerCase() === 'actions_open') {
          const id = str(m.id) || str(m.title);
          alerts.push({
            id: `mtg-open-${id}`,
            moduleId: 'meeting-actions',
            moduleTitle: 'Meeting-to-Action Converter',
            title: `Open actions: ${str(m.title) || 'Saved Meeting'}`,
            detail: `Meeting date ${str(m.meetingDate || m.meeting_date).slice(0, 10) || 'recent'} — follow up on pending owners`,
            severity: 'medium',
            route: recordUrl('/professional/meeting-actions', id),
          });
        }
      }
      return alerts.slice(0, 4);
    },
    help: {
      summary:
        'Parse architecture review or CAB meeting notes locally into decisions, owners, due dates, risks, and follow-up emails — persisted to Postgres with optional redacted AI polish.',
      tips: [
        'Local redaction strips IPs, emails, tokens, and PII by default before optional AI recap polish.',
        'Overdue and due-soon action items are automatically surfaced in your daily alert digest.',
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
    shortDescription: 'Spaced repetition, timed mocks & weak-domain tracking for CCNP, AZ-305, CISSP & custom exams.',
    route: '/professional/cert-prep',
    icon: GraduationCap,
    keywords: ['cert', 'ccnp', 'az-305', 'cissp', 'aws', 'cka', 'flashcards', 'quiz', 'study', 'exam', 'spaced repetition'],
    searchableFields: ['examCode', 'examTitle', 'provider', 'domains', 'question', 'answer'],
    offlineCapable: true,
    aiPowered: true,
    quickAdd: { label: 'Study Queue', route: '/professional/cert-prep?action=add' },
    getSummary: async () => {
      const [tracksRaw, cardsRaw] = await Promise.all([
        readState('cert-prep'),
        readState('cert-prep-flashcards'),
      ]);
      const tracks = asArray(tracksRaw);
      const cards = asArray(cardsRaw);
      if (tracks.length > 0) {
        const today = new Date().toISOString().slice(0, 10);
        const due = cards.filter(
          (c) =>
            str(c.status).toLowerCase() !== 'mastered' &&
            (!str(c.nextReviewDate || c.next_review_date) ||
              str(c.nextReviewDate || c.next_review_date).slice(0, 10) <= today),
        ).length;
        return due > 0
          ? `${plural(tracks.length, 'track')} · ${due} due today`
          : `${plural(tracks.length, 'track')} · ${plural(cards.length, 'card')}`;
      }
      return cards.length ? plural(cards.length, 'flashcard') : 'Starter decks ready';
    },
    extractRecords: buildGenericArrayExtractor(
      'cert-prep',
      '/professional/cert-prep',
      ['examCode', 'exam_code', 'question'],
      ['examTitle', 'exam_title', 'provider', 'track'],
      ['examCode', 'examTitle', 'provider', 'question', 'answer'],
    ),
    getAttentionItems: (data) => {
      const tracks = asArray(data);
      const alerts: AttentionItem[] = [];
      const nowMs = Date.now();
      for (const t of tracks) {
        const status = str(t.status).toLowerCase();
        if (status === 'passed' || status === 'paused') continue;
        const target = str(t.targetExamDate || t.target_exam_date);
        if (!target) continue;
        const days = Math.ceil((new Date(`${target.slice(0, 10)}T00:00:00`).getTime() - nowMs) / (24 * 3600 * 1000));
        if (Number.isFinite(days) && days <= 14) {
          const id = str(t.id) || str(t.examCode);
          const readiness = Math.round(num(t.readinessPct ?? t.readiness_pct ?? 0));
          alerts.push({
            id: `cert-exam-${id}`,
            moduleId: 'cert-prep',
            moduleTitle: 'Certification Prep Companion',
            title: `${str(t.examCode || t.exam_code) || 'Exam'} in ${days < 0 ? `${Math.abs(days)}d overdue` : `${days}d`}`,
            detail: `${str(t.examTitle || t.exam_title)} · Readiness ${readiness}%`,
            severity: days <= 3 || readiness < 60 ? 'high' : 'medium',
            route: recordUrl('/professional/cert-prep', id),
          });
        }
      }
      return alerts.slice(0, 4);
    },
    help: {
      summary:
        'Prepare for CCNP ENCOR, AZ-305, CISSP, AWS-SAP, CKA, or custom certifications with SM-2/Leitner spaced repetition, timed mock exams, domain readiness tracking, and offline/AI study card generation.',
      tips: [
        'Load the built-in CCNP, AZ-305, and CISSP starter decks into Postgres with one click.',
        'Upload Markdown/text notes or PDFs (<= 4 MB) to generate multiple-choice questions.',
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
    getAttentionItems: (data) => {
      const obj = asObj(data);
      const docs = asArray(obj?.docs);
      const alerts: AttentionItem[] = [];
      for (const d of docs) {
        const docType = str(d.docType);
        const status = str(d.status);
        const dueDate = str(d.dueDate);
        if (docType === 'Tax Invoice' && status !== 'Paid' && status !== 'Cancelled' && dueDate) {
          const days = daysUntilDate(dueDate);
          if (days !== null && days <= 7) {
            const id = str(d.id) || str(d.docNumber);
            alerts.push({
              id: `gst-due-${id}`,
              moduleId: 'gst-invoice',
              moduleTitle: 'GST Invoice & Quotation',
              title: `${str(d.docNumber)} (${str(d.clientName)})`,
              detail: days < 0 ? `Overdue by ${Math.abs(days)} day(s)` : `Due in ${days} day(s)`,
              severity: days < 0 ? 'high' : 'medium',
              route: recordUrl('/professional/gst-invoice', id),
            });
          }
        }
      }
      return alerts;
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
      const upcoming = bookings.filter((b) => str(b.status) !== 'Completed' && str(b.status) !== 'Cancelled').length;
      return plural(upcoming, 'upcoming slot');
    },
    extractRecords: buildGenericArrayExtractor(
      'appointment-booking',
      '/professional/appointment-booking',
      ['clientName', 'service'],
      ['date', 'timeSlot', 'status'],
      ['clientName', 'clientContact', 'service', 'date', 'status'],
    ),
    getAttentionItems: (data) => {
      const bookings = asArray(data);
      const alerts: AttentionItem[] = [];
      for (const b of bookings) {
        const status = str(b.status);
        const date = str(b.date);
        if (status !== 'Completed' && status !== 'Cancelled' && date) {
          const days = daysUntilDate(date);
          if (days !== null && days >= 0 && days <= 2) {
            const id = str(b.id);
            alerts.push({
              id: `appt-soon-${id}`,
              moduleId: 'appointment-booking',
              moduleTitle: 'Appointment Booking',
              title: `${str(b.clientName)} — ${str(b.service)}`,
              detail: days === 0 ? `Today at ${str(b.timeSlot)}` : `In ${days} day(s) at ${str(b.timeSlot)}`,
              severity: days === 0 ? 'high' : 'info',
              route: recordUrl('/professional/appointment-booking', id),
            });
          }
        }
      }
      return alerts;
    },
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

const _mergedById = new Map<string, ModuleRegistryEntry>();
for (const entry of EXISTING_MODULES) {
  _mergedById.set(entry.id, entry);
}
for (const entry of RESTRUCTURED_MODULE_ENTRIES) {
  _mergedById.set(entry.id, entry);
}
for (const entry of PLANNED_MODULES) {
  _mergedById.set(entry.id, entry);
}

export const MODULE_REGISTRY: ModuleRegistryEntry[] = Array.from(_mergedById.values());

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
