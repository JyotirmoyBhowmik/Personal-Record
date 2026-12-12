import {
  Activity,
  Award,
  Backpack,
  BellRing,
  BookOpen,
  BookOpenCheck,
  Boxes,
  Briefcase,
  CalendarCheck2,
  CalendarDays,
  Car,
  CloudCog,
  CreditCard,
  Database,
  DatabaseBackup,
  FileSpreadsheet,
  GlobeLock,
  GraduationCap,
  HeartPulse,
  Home,
  IndianRupee,
  Landmark,
  Languages,
  Layers,
  LayoutDashboard,
  Lock,
  MapPin,
  Network,
  PackageSearch,
  Plane,
  Receipt,
  ReceiptText,
  Rocket,
  ScrollText,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  UtensilsCrossed,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { HangerIcon } from '../modules/wardrobe/components/HangerIcon';
import { getSetting, setSetting } from '../lib/db';
import {
  MODULE_ID_ALIASES,
  isSensitiveModuleSlug,
  resolveCanonicalModuleId,
} from '../lib/sensitive-modules';
import {
  LEGACY_ROUTE_REDIRECTS,
  POST_AUTH_REDIRECTS,
  canonicalizeRoute,
  resolveLegacyRedirect,
  resolvePostAuthRedirect,
} from './redirects';
import {
  ACCENT_ICON_CLASSES,
  ACCENT_SURFACE_CLASSES,
  MODULE_REGISTRY_BY_ID,
  type AccentColor,
  type TopSection,
} from './moduleRegistry';

export {
  ACCENT_ICON_CLASSES,
  ACCENT_SURFACE_CLASSES,
  LEGACY_ROUTE_REDIRECTS,
  MODULE_ID_ALIASES,
  POST_AUTH_REDIRECTS,
  canonicalizeRoute,
  resolveCanonicalModuleId,
  resolveLegacyRedirect,
  resolvePostAuthRedirect,
  type AccentColor,
  type TopSection,
};

export type TargetGroupId =
  | 'money'
  | 'home-things'
  | 'kitchen-food'
  | 'vault-health'
  | 'plan-learn'
  | 'life-events'
  | 'network-security'
  | 'cloud-platform'
  | 'productivity-knowledge'
  | 'business';

export interface TargetGroupDefinition {
  id: TargetGroupId;
  section: TopSection;
  slug: string;
  route: string;
  title: string;
  description: string;
  order: number;
  accent: AccentColor;
  icon: LucideIcon;
}

export interface RegistrySubItem {
  id: string;
  title: string;
  route: string;
  description: string;
  legacyRoute?: string;
}

export interface RegistryQuickAdd {
  label: string;
  route: string;
}

export interface RegistryEntry {
  id: string;
  title: string;
  section: TopSection;
  group: TargetGroupId;
  subItems: RegistrySubItem[];
  icon: LucideIcon | typeof HangerIcon;
  route: string;
  legacyRoutes: string[];
  description: string;
  keywords: string[];
  accent: AccentColor;
  enabled: boolean;
  order: number;
  sensitive: boolean;
  getSummary: () => Promise<string>;
  quickAdd?: RegistryQuickAdd;
  sourceModuleIds: string[];
}

export interface AdminNavItem {
  id: string;
  title: string;
  route: string;
  description: string;
  icon: LucideIcon;
  order: number;
}

export const TARGET_GROUPS: readonly TargetGroupDefinition[] = [
  // PERSONAL (5 groups)
  {
    id: 'money',
    section: 'personal',
    slug: 'money',
    route: '/personal/money',
    title: 'Money',
    description:
      'Indian tax & TDS, unified investments (FDs, RDs, SIPs, Mutual Funds, Goals), cards, bills, expense splitter, insurance, loans, net worth, and payslips.',
    order: 1,
    accent: 'emerald',
    icon: IndianRupee,
  },
  {
    id: 'home-things',
    section: 'personal',
    slug: 'home-things',
    route: '/personal/home-things',
    title: 'Home & Things',
    description:
      'Unified assets & items (by room, category, carry lists, maintenance, lending, wishlist), wardrobe, and vehicles.',
    order: 2,
    accent: 'indigo',
    icon: Home,
  },
  {
    id: 'kitchen-food',
    section: 'personal',
    slug: 'kitchen-food',
    route: '/personal/kitchen-food',
    title: 'Kitchen & Food',
    description:
      'Unified kitchen workspace combining Pantry inventory, weekly Meal Plan, Shopping lists, and LPG cylinder tracking.',
    order: 3,
    accent: 'amber',
    icon: UtensilsCrossed,
  },
  {
    id: 'vault-health',
    section: 'personal',
    slug: 'vault-health',
    route: '/personal/vault-health',
    title: 'Vault & Health',
    description:
      'AES-GCM encrypted documents, secure notes, reference numbers, emergency contacts, password generator, and personal health records.',
    order: 4,
    accent: 'violet',
    icon: Lock,
  },
  {
    id: 'plan-learn',
    section: 'personal',
    slug: 'plan-learn',
    route: '/personal/plan-learn',
    title: 'Plan & Learn',
    description:
      'Calendar & recurring reminders, trip & PNR travel planning, people & occasions, and spaced-repetition learning decks.',
    order: 5,
    accent: 'cyan',
    icon: CalendarDays,
  },
  {
    id: 'life-events',
    section: 'personal',
    slug: 'life-events',
    route: '/personal/life-events',
    title: 'Life Events',
    description:
      'Major domestic life transitions including India-only city & employer relocation planning, checklists, dependencies, and cost tracking.',
    order: 6,
    accent: 'indigo',
    icon: MapPin,
  },

  // PROFESSIONAL (4 groups)
  {
    id: 'network-security',
    section: 'professional',
    slug: 'network-security',
    route: '/professional/network-security',
    title: 'Network & Security',
    description:
      'Unified config & firewall/log analyzer, SSL/TLS cert & domain tracker, phishing/secrets security toolbox, IPAM & VLANs, and risk/compliance.',
    order: 7,
    accent: 'rose',
    icon: ShieldAlert,
  },
  {
    id: 'cloud-platform',
    section: 'professional',
    slug: 'cloud-platform',
    route: '/professional/cloud-platform',
    title: 'Cloud & Platform',
    description:
      'IaC drift & FinOps budgets, unified operations (runbooks, change plans, DR tests), and homelab telemetry.',
    order: 8,
    accent: 'cyan',
    icon: CloudCog,
  },
  {
    id: 'productivity-knowledge',
    section: 'professional',
    slug: 'productivity-knowledge',
    route: '/professional/productivity-knowledge',
    title: 'Productivity & Knowledge',
    description:
      'Unified AI assistant (Inbox Triage, Meeting Actions, Summarise, Rewrite), engineering knowledge base, CPE credits, and work journal.',
    order: 9,
    accent: 'violet',
    icon: Sparkles,
  },
  {
    id: 'business',
    section: 'professional',
    slug: 'business',
    route: '/professional/business',
    title: 'Business',
    description:
      'GST invoicing & quotations, appointment booking, SKU inventory, clients & projects CRM, and GST ITC business expenses.',
    order: 10,
    accent: 'emerald',
    icon: FileSpreadsheet,
  },
];

export const TARGET_GROUPS_BY_ID: Record<TargetGroupId, TargetGroupDefinition> = Object.fromEntries(
  TARGET_GROUPS.map((g) => [g.id, g]),
) as Record<TargetGroupId, TargetGroupDefinition>;

async function delegateSummary(moduleId: string, fallback: string): Promise<string> {
  const mod = MODULE_REGISTRY_BY_ID[moduleId];
  if (!mod) return fallback;
  try {
    return await mod.getSummary();
  } catch {
    return fallback;
  }
}

export const REGISTRY: readonly RegistryEntry[] = [
  // ===========================================================================
  // 1. PERSONAL -> MONEY (9 modules)
  // ===========================================================================
  {
    id: 'tax-tds',
    title: 'Tax & TDS',
    section: 'personal',
    group: 'money',
    subItems: [],
    icon: IndianRupee,
    route: '/personal/money/tax-tds',
    legacyRoutes: ['/personal/tax-tds'],
    description: 'Old vs New FY 2026-27 (Income-tax Act, 2025) regime tax planner with rebate, cess, HRA, and TDS ledger.',
    keywords: ['tax', 'tds', 'salary', 'income tax', 'regime', '80c', '80d', 'hra'],
    accent: 'emerald',
    enabled: true,
    order: 1,
    sensitive: isSensitiveModuleSlug('tax-tds'),
    getSummary: () => delegateSummary('tax-tds', 'Not configured'),
    quickAdd: { label: 'Open Tax & TDS', route: '/personal/money/tax-tds' },
    sourceModuleIds: ['tax-tds'],
  },
  {
    id: 'investments',
    title: 'Investments',
    section: 'personal',
    group: 'money',
    subItems: [
      {
        id: 'fds-rds',
        title: 'FDs & RDs',
        route: '/personal/money/investments?tab=fds-rds',
        description: 'Fixed deposits and recurring deposits with 12-month maturity ladder gaps and TDS estimator.',
        legacyRoute: '/personal/money/fd-sip-ladder',
      },
      {
        id: 'sips',
        title: 'SIPs',
        route: '/personal/money/investments?tab=sips',
        description: 'Systematic investment plans with annual step-up compounding and manual NAV XIRR calculator.',
      },
      {
        id: 'mutual-funds',
        title: 'Mutual Funds',
        route: '/personal/money/investments?tab=mutual-funds',
        description: 'Mutual fund, equity & gold holdings with AMFI NAV sync and target drift rebalancing.',
        legacyRoute: '/personal/money/portfolio',
      },
      {
        id: 'goals',
        title: 'Goals',
        route: '/personal/money/investments?tab=goals',
        description: 'Financial target goals with linked holdings, funding progress, and required monthly SIP.',
      },
      {
        id: 'overview',
        title: 'Overview',
        route: '/personal/money/investments?tab=overview',
        description: 'Combined portfolio allocation, XIRR, upcoming maturities (30d/7d), and Net Worth export.',
      },
    ],
    icon: TrendingUp,
    route: '/personal/money/investments',
    legacyRoutes: [
      '/personal/fd-sip-ladder',
      '/personal/money/fd-sip-ladder',
      '/personal/portfolio-tracker',
      '/personal/money/portfolio',
    ],
    description: 'Unified FDs & RDs, SIP ladders, mutual funds, goal SIP planning, and portfolio overview.',
    keywords: ['fd', 'rd', 'sip', 'mutual funds', 'portfolio', 'nav', 'xirr', 'goals', 'ladder', 'overview'],
    accent: 'emerald',
    enabled: true,
    order: 2,
    sensitive: isSensitiveModuleSlug('investments'),
    getSummary: () => delegateSummary('investments', 'No investments yet'),
    quickAdd: { label: 'Add Investment', route: '/personal/money/investments?tab=fds-rds' },
    sourceModuleIds: ['investments', 'fd-sip-ladder', 'portfolio-tracker'],
  },
  {
    id: 'card-optimizer',
    title: 'Cards & Rewards',
    section: 'personal',
    group: 'money',
    subItems: [],
    icon: CreditCard,
    route: '/personal/money/cards-rewards',
    legacyRoutes: ['/personal/card-optimizer'],
    description: 'Credit card spend-vs-reward comparison, fee waiver milestones, and lounge tracking.',
    keywords: ['credit card', 'rewards', 'cashback', 'points', 'lounge', 'fee waiver'],
    accent: 'indigo',
    enabled: true,
    order: 3,
    sensitive: isSensitiveModuleSlug('card-optimizer'),
    getSummary: () => delegateSummary('card-optimizer', 'No cards saved'),
    quickAdd: { label: 'Add Credit Card', route: '/personal/money/cards-rewards' },
    sourceModuleIds: ['card-optimizer'],
  },
  {
    id: 'bills',
    title: 'Bills',
    section: 'personal',
    group: 'money',
    subItems: [
      {
        id: 'subscriptions',
        title: 'Subscriptions',
        route: '/personal/money/bills/subscriptions',
        description: 'Recurring streaming, SaaS, cloud, and annual subscriptions.',
        legacyRoute: '/personal/subscriptions',
      },
      {
        id: 'utilities',
        title: 'Utilities & Meters',
        route: '/personal/money/bills/utilities',
        description: 'Electricity, piped gas, broadband, and water meter consumption logs.',
        legacyRoute: '/personal/utility-meters',
      },
      {
        id: 'dues',
        title: 'Dues Calendar',
        route: '/personal/money/bills/dues',
        description: 'Combined chronological view of upcoming bill & subscription due dates.',
      },
    ],
    icon: ReceiptText,
    route: '/personal/money/bills',
    legacyRoutes: ['/personal/subscriptions', '/personal/utility-meters'],
    description: 'Unified recurring subscriptions, utility meter logs, and dues calendar.',
    keywords: ['bills', 'subscriptions', 'electricity', 'gas', 'utility', 'meters', 'dues'],
    accent: 'blue',
    enabled: true,
    order: 4,
    sensitive: isSensitiveModuleSlug('bills'),
    getSummary: async () => {
      const [sub, util] = await Promise.all([
        delegateSummary('subscriptions', 'No subscriptions'),
        delegateSummary('utility-meters', 'No readings yet'),
      ]);
      return `${sub} · ${util}`;
    },
    quickAdd: { label: 'Add Bill / Reading', route: '/personal/money/bills/subscriptions' },
    sourceModuleIds: ['bills', 'subscriptions', 'utility-meters'],
  },
  {
    id: 'expense-splitter',
    title: 'Expense Splitter',
    section: 'personal',
    group: 'money',
    subItems: [],
    icon: Users,
    route: '/personal/money/expense-splitter',
    legacyRoutes: ['/personal/expense-splitter'],
    description: 'Group expenses, exact & percentage splits, and minimum-transfer settlement ledger.',
    keywords: ['splitwise', 'group expense', 'settlement', 'shared', 'iou', 'trip'],
    accent: 'amber',
    enabled: true,
    order: 5,
    sensitive: isSensitiveModuleSlug('expense-splitter'),
    getSummary: () => delegateSummary('expense-splitter', 'No expenses yet'),
    quickAdd: { label: 'Split Expense', route: '/personal/money/expense-splitter' },
    sourceModuleIds: ['expense-splitter'],
  },
  {
    id: 'insurance',
    title: 'Insurance',
    section: 'personal',
    group: 'money',
    subItems: [],
    icon: ShieldCheck,
    route: '/personal/money/insurance',
    legacyRoutes: [],
    description: 'Health, term life, motor, home, and travel policies, nominees, renewals, and claims.',
    keywords: ['insurance', 'health policy', 'term life', 'premium', 'claim', 'renewal'],
    accent: 'emerald',
    enabled: true,
    order: 6,
    sensitive: isSensitiveModuleSlug('insurance'),
    getSummary: () => delegateSummary('insurance', 'No policies yet'),
    quickAdd: { label: 'Add Policy', route: '/personal/money/insurance' },
    sourceModuleIds: ['insurance', 'insurance-claims'],
  },
  {
    id: 'loans-lending',
    title: 'Loans & Lending',
    section: 'personal',
    group: 'money',
    subItems: [],
    icon: Landmark,
    route: '/personal/money/loans-lending',
    legacyRoutes: [],
    description: 'Borrowed EMIs, lent receivables, interest rates, due dates, and repayment history.',
    keywords: ['loans', 'emi', 'mortgage', 'debt', 'lending', 'repayment'],
    accent: 'emerald',
    enabled: true,
    order: 7,
    sensitive: isSensitiveModuleSlug('loans-lending'),
    getSummary: () => delegateSummary('loans-lending', 'No loans yet'),
    quickAdd: { label: 'Add Loan / IOU', route: '/personal/money/loans-lending' },
    sourceModuleIds: ['loans-lending', 'loan-repayments'],
  },
  {
    id: 'net-worth',
    title: 'Net Worth',
    section: 'personal',
    group: 'money',
    subItems: [],
    icon: Wallet,
    route: '/personal/money/net-worth',
    legacyRoutes: [],
    description: 'Aggregated asset-minus-liability balance sheet combining Investments, Loans, and accounts.',
    keywords: ['net worth', 'balance sheet', 'assets', 'liabilities', 'wealth'],
    accent: 'emerald',
    enabled: true,
    order: 8,
    sensitive: isSensitiveModuleSlug('net-worth'),
    getSummary: () => delegateSummary('net-worth', 'No accounts yet'),
    quickAdd: { label: 'Log Balance', route: '/personal/money/net-worth' },
    sourceModuleIds: ['net-worth', 'net-worth-snapshots'],
  },
  {
    id: 'income-payslips',
    title: 'Income & Payslips',
    section: 'personal',
    group: 'money',
    subItems: [],
    icon: Receipt,
    route: '/personal/money/income-payslips',
    legacyRoutes: [],
    description: 'Salary, freelance, and passive income ledger paired with detailed payslip components.',
    keywords: ['income', 'salary', 'payslip', 'epf', 'hra', 'tds'],
    accent: 'emerald',
    enabled: true,
    order: 9,
    sensitive: isSensitiveModuleSlug('income-payslips'),
    getSummary: () => delegateSummary('income-payslips', 'No income logged'),
    quickAdd: { label: 'Log Income / Payslip', route: '/personal/money/income-payslips' },
    sourceModuleIds: ['income-payslips', 'payslip-entries'],
  },

  // ===========================================================================
  // 2. PERSONAL -> HOME & THINGS (3 modules)
  // ===========================================================================
  {
    id: 'assets-items',
    title: 'Assets & Items',
    section: 'personal',
    group: 'home-things',
    subItems: [
      {
        id: 'rooms',
        title: 'By Room',
        route: '/personal/home-things/assets-items?tab=rooms',
        description: 'Room-by-room home inventory, valuations, zones, and Study IT lab.',
        legacyRoute: '/personal/home/rooms-items',
      },
      {
        id: 'categories',
        title: 'By Category',
        route: '/personal/home-things/assets-items?tab=categories',
        description: 'Gadgets, accessories, encrypted serials, and categorized belongings.',
        legacyRoute: '/personal/wardrobe-things/personal-things',
      },
      {
        id: 'carry',
        title: 'Carry Lists',
        route: '/personal/home-things/assets-items?tab=carry',
        description: 'Everyday carry, office bag, and quick-pack gear checklists.',
      },
      {
        id: 'maintenance',
        title: 'Maintenance',
        route: '/personal/home-things/assets-items?tab=maintenance',
        description: 'Appliance AMC schedules, vendor contacts, and service history.',
        legacyRoute: '/personal/home/maintenance',
      },
      {
        id: 'lending',
        title: 'Lent & Borrowed',
        route: '/personal/home-things/assets-items?tab=lending',
        description: 'Track items lent out or borrowed with return due reminders.',
      },
      {
        id: 'wishlist',
        title: 'Wishlist',
        route: '/personal/home-things/assets-items?tab=wishlist',
        description: 'Planned upgrades and replacement gear wishlist.',
      },
    ],
    icon: Wrench,
    route: '/personal/home-things/assets-items',
    legacyRoutes: [
      '/personal/home-inventory',
      '/personal/home/rooms-items',
      '/personal/home-maintenance',
      '/personal/home/maintenance',
      '/personal/personal-things',
      '/personal/wardrobe-things/personal-things',
    ],
    description: 'Unified household rooms, personal belongings, carry lists, maintenance AMCs, lends, and wishlists.',
    keywords: ['assets', 'rooms', 'home inventory', 'personal things', 'maintenance', 'amc', 'carry', 'lending', 'wishlist'],
    accent: 'indigo',
    enabled: true,
    order: 10,
    sensitive: isSensitiveModuleSlug('assets-items'),
    getSummary: () => delegateSummary('assets-items', 'No assets logged'),
    quickAdd: { label: 'Add Asset / Item', route: '/personal/home-things/assets-items?tab=rooms' },
    sourceModuleIds: ['assets-items', 'home-inventory', 'home-maintenance', 'personal-things'],
  },
  {
    id: 'wardrobe',
    title: 'Wardrobe',
    section: 'personal',
    group: 'home-things',
    subItems: [
      {
        id: 'items',
        title: 'Clothes & Shoes',
        route: '/personal/home-things/wardrobe?tab=items',
        description: 'All clothing items, photos, cost-per-wear, and location.',
      },
      {
        id: 'outfits',
        title: 'Outfits',
        route: '/personal/home-things/wardrobe?tab=outfits',
        description: 'Saved outfit combinations and packing lists.',
      },
      {
        id: 'laundry',
        title: 'Laundry & Care',
        route: '/personal/home-things/wardrobe?tab=laundry',
        description: 'Items in laundry, dry cleaning, tailor repair, and care reminders.',
      },
    ],
    icon: HangerIcon,
    route: '/personal/home-things/wardrobe',
    legacyRoutes: ['/personal/wardrobe', '/personal/wardrobe-things/wardrobe'],
    description: 'Wardrobe inventory with wear counts, outfits, laundry queues, and packing checklists.',
    keywords: ['wardrobe', 'clothes', 'shoes', 'outfit', 'laundry', 'tailor'],
    accent: 'rose',
    enabled: true,
    order: 11,
    sensitive: isSensitiveModuleSlug('wardrobe'),
    getSummary: () => delegateSummary('wardrobe', '0 items'),
    quickAdd: { label: 'Add Wardrobe Item', route: '/personal/home-things/wardrobe' },
    sourceModuleIds: ['wardrobe'],
  },
  {
    id: 'vehicles',
    title: 'Vehicles',
    section: 'personal',
    group: 'home-things',
    subItems: [],
    icon: Car,
    route: '/personal/home-things/vehicles',
    legacyRoutes: [],
    description: 'Cars, motorcycles, and EVs with RC/insurance/PUC expiries, servicing, and fuel logs.',
    keywords: ['vehicles', 'car', 'bike', 'rc', 'puc', 'insurance', 'service', 'fuel'],
    accent: 'amber',
    enabled: true,
    order: 12,
    sensitive: isSensitiveModuleSlug('vehicles'),
    getSummary: () => delegateSummary('vehicles', 'No vehicles yet'),
    quickAdd: { label: 'Add Vehicle', route: '/personal/home-things/vehicles' },
    sourceModuleIds: ['vehicles', 'vehicle-service-logs', 'vehicle-fuel-logs'],
  },

  // ===========================================================================
  // 3. PERSONAL -> KITCHEN & FOOD (1 unified module)
  // ===========================================================================
  {
    id: 'kitchen',
    title: 'Kitchen',
    section: 'personal',
    group: 'kitchen-food',
    subItems: [
      {
        id: 'pantry',
        title: 'Pantry',
        route: '/personal/kitchen-food/kitchen?tab=pantry',
        description: 'Stock quantities, expiry warnings, staples, and bulk restock.',
        legacyRoute: '/personal/kitchen-food/pantry',
      },
      {
        id: 'meals',
        title: 'Meal Plan',
        route: '/personal/kitchen-food/kitchen?tab=meals',
        description: 'Weekly breakfast/lunch/dinner grid and macro targets.',
        legacyRoute: '/personal/kitchen-food/meal-planner',
      },
      {
        id: 'shopping',
        title: 'Shopping',
        route: '/personal/kitchen-food/kitchen?tab=shopping',
        description: 'Grocery & restock shopping lists, catalogue prices, and trip history.',
        legacyRoute: '/personal/kitchen-food/shopping',
      },
      {
        id: 'lpg',
        title: 'LPG',
        route: '/personal/kitchen-food/kitchen?tab=lpg',
        description: 'Gas cylinder duration tracker and refill reminders.',
      },
    ],
    icon: UtensilsCrossed,
    route: '/personal/kitchen-food/kitchen',
    legacyRoutes: [
      '/personal/kitchen',
      '/personal/kitchen-food/pantry',
      '/personal/meal-planner',
      '/personal/kitchen-food/meal-planner',
      '/personal/shopping',
      '/personal/kitchen-food/shopping',
    ],
    description: 'Unified Kitchen workspace for Pantry stock, Meal Plan, Shopping lists, and LPG tracking.',
    keywords: ['kitchen', 'pantry', 'meals', 'shopping', 'grocery', 'lpg', 'cylinder'],
    accent: 'amber',
    enabled: true,
    order: 13,
    sensitive: isSensitiveModuleSlug('kitchen'),
    getSummary: () => delegateSummary('kitchen', 'Kitchen ready'),
    quickAdd: { label: 'Add Kitchen / Grocery Item', route: '/personal/kitchen-food/kitchen?tab=shopping' },
    sourceModuleIds: ['kitchen', 'meal-planner', 'shopping'],
  },

  // ===========================================================================
  // 4. PERSONAL -> VAULT & HEALTH (2 modules)
  // ===========================================================================
  {
    id: 'vault',
    title: 'Vault',
    section: 'personal',
    group: 'vault-health',
    subItems: [
      {
        id: 'documents',
        title: 'Documents',
        route: '/personal/vault-health/vault?tab=documents',
        description: 'AES-GCM encrypted passports, IDs, insurance policies, and travel readiness packs.',
        legacyRoute: '/personal/vault/documents',
      },
      {
        id: 'notes',
        title: 'Notes',
        route: '/personal/vault-health/vault?tab=notes',
        description: 'Encrypted notes, lists, and tagged memory blocks.',
        legacyRoute: '/personal/vault/notes',
      },
      {
        id: 'numbers',
        title: 'Numbers',
        route: '/personal/vault-health/vault?tab=numbers',
        description: 'Masked reference numbers, account digits, and PIN records.',
      },
      {
        id: 'contacts',
        title: 'Contacts',
        route: '/personal/vault-health/vault?tab=contacts',
        description: 'Protected emergency ICE & key contacts.',
      },
      {
        id: 'password-gen',
        title: 'Password Generator',
        route: '/personal/vault-health/vault?tab=password-gen',
        description: 'Client-side CSPRNG strong password generator.',
      },
    ],
    icon: Lock,
    route: '/personal/vault-health/vault',
    legacyRoutes: [
      '/personal/document-vault',
      '/personal/vault/documents',
      '/personal/notes-vault',
      '/personal/vault/notes',
    ],
    description: 'Level-2 encrypted documents, secure notes, numbers, emergency contacts, and password generator.',
    keywords: ['vault', 'documents', 'notes', 'numbers', 'contacts', 'password generator', 'aes'],
    accent: 'violet',
    enabled: true,
    order: 14,
    sensitive: isSensitiveModuleSlug('vault'),
    getSummary: () => delegateSummary('vault', 'Vault ready'),
    quickAdd: { label: 'Open Vault', route: '/personal/vault-health/vault?tab=notes' },
    sourceModuleIds: ['vault', 'document-vault', 'notes-vault', 'vault-contacts'],
  },
  {
    id: 'health',
    title: 'Health',
    section: 'personal',
    group: 'vault-health',
    subItems: [],
    icon: HeartPulse,
    route: '/personal/vault-health/health',
    legacyRoutes: [],
    description: 'Family medical profiles, BP/glucose vitals, active prescriptions, and lab checkups.',
    keywords: ['health', 'medical', 'vitals', 'prescriptions', 'checkups', 'blood group'],
    accent: 'rose',
    enabled: true,
    order: 15,
    sensitive: isSensitiveModuleSlug('health'),
    getSummary: () => delegateSummary('health', 'No health profiles yet'),
    quickAdd: { label: 'Log Health Record', route: '/personal/vault-health/health' },
    sourceModuleIds: ['health', 'health-vitals', 'health-prescriptions', 'health-checkups'],
  },

  // ===========================================================================
  // 5. PERSONAL -> PLAN & LEARN (4 modules)
  // ===========================================================================
  {
    id: 'calendar-reminders',
    title: 'Calendar & Reminders',
    section: 'personal',
    group: 'plan-learn',
    subItems: [],
    icon: CalendarDays,
    route: '/personal/plan-learn/calendar-reminders',
    legacyRoutes: [],
    description: 'Personal events schedule paired with recurring daily/monthly/yearly reminders.',
    keywords: ['calendar', 'events', 'schedule', 'reminders', 'recurring'],
    accent: 'blue',
    enabled: true,
    order: 16,
    sensitive: isSensitiveModuleSlug('calendar-reminders'),
    getSummary: () => delegateSummary('calendar-reminders', 'No events scheduled'),
    quickAdd: { label: 'Add Event / Reminder', route: '/personal/plan-learn/calendar-reminders' },
    sourceModuleIds: ['calendar-reminders', 'recurring-reminders'],
  },
  {
    id: 'travel',
    title: 'Travel',
    section: 'personal',
    group: 'plan-learn',
    subItems: [],
    icon: Plane,
    route: '/personal/plan-learn/travel',
    legacyRoutes: [],
    description: 'Trip planner, flight/train/hotel PNRs, trip budgets, and packing lists.',
    keywords: ['travel', 'trip', 'flight', 'pnr', 'hotel', 'packing'],
    accent: 'cyan',
    enabled: true,
    order: 17,
    sensitive: isSensitiveModuleSlug('travel'),
    getSummary: () => delegateSummary('travel', 'No trips yet'),
    quickAdd: { label: 'Plan Trip', route: '/personal/plan-learn/travel' },
    sourceModuleIds: ['travel', 'travel-itinerary', 'travel-packing'],
  },
  {
    id: 'people-occasions',
    title: 'People & Occasions',
    section: 'personal',
    group: 'plan-learn',
    subItems: [],
    icon: Users,
    route: '/personal/plan-learn/people-occasions',
    legacyRoutes: [],
    description: 'Personal directory, birthdays, anniversaries, and gift budget/idea reminders.',
    keywords: ['people', 'birthday', 'anniversary', 'gifts', 'occasions'],
    accent: 'violet',
    enabled: true,
    order: 18,
    sensitive: isSensitiveModuleSlug('people-occasions'),
    getSummary: () => delegateSummary('people-occasions', 'No people saved'),
    quickAdd: { label: 'Add Person / Occasion', route: '/personal/plan-learn/people-occasions' },
    sourceModuleIds: ['people-occasions', 'occasion-reminders'],
  },
  {
    id: 'learn',
    title: 'Learn',
    section: 'personal',
    group: 'plan-learn',
    subItems: [
      {
        id: 'languages',
        title: 'Languages',
        route: '/personal/plan-learn/learn?tab=languages',
        description: 'Hindi & Bengali Leitner flashcards and grammar drills.',
        legacyRoute: '/personal/learn-ai/language-companion',
      },
      {
        id: 'certifications',
        title: 'Certifications',
        route: '/personal/plan-learn/learn?tab=certifications',
        description: 'Exam readiness flashcards for Cloud, Security, and DevOps tracks.',
        legacyRoute: '/professional/productivity-ai/cert-prep',
      },
      {
        id: 'custom-decks',
        title: 'Custom Decks',
        route: '/personal/plan-learn/learn?tab=custom-decks',
        description: 'User-defined Leitner study decks and flashcards.',
      },
    ],
    icon: Languages,
    route: '/personal/plan-learn/learn',
    legacyRoutes: [
      '/personal/language-companion',
      '/personal/learn-ai/language-companion',
      '/professional/cert-prep',
      '/professional/productivity-ai/cert-prep',
    ],
    description: 'Unified spaced-repetition workspace for languages, exam prep, and custom study decks.',
    keywords: ['learn', 'languages', 'hindi', 'bengali', 'certifications', 'flashcards', 'custom decks'],
    accent: 'cyan',
    enabled: true,
    order: 19,
    sensitive: isSensitiveModuleSlug('learn'),
    getSummary: () => delegateSummary('learn', 'Flashcard decks ready'),
    quickAdd: { label: 'Practice Cards', route: '/personal/plan-learn/learn?tab=languages' },
    sourceModuleIds: ['learn', 'language-companion', 'cert-prep', 'learn-custom-decks'],
  },

  // ===========================================================================
  // 5b. PERSONAL -> LIFE EVENTS (1 module)
  // ===========================================================================
  {
    id: 'relocation',
    title: 'Relocation',
    section: 'personal',
    group: 'life-events',
    subItems: [],
    icon: MapPin,
    route: '/personal/life-events/relocation',
    legacyRoutes: ['/personal/relocation'],
    description:
      'India-only city & employer relocation playbook: 10-question wizard, 9-phase roadmap, anchor-date recompute, dependencies, beginner guidance, and INR cost/reimbursement tracker.',
    keywords: [
      'relocation',
      'move',
      'transfer',
      'life events',
      'packers',
      'movers',
      'epf',
      'fnf',
      'notice',
      'rent',
      'reimbursement',
      'rto',
    ],
    accent: 'indigo',
    enabled: true,
    order: 37,
    sensitive: isSensitiveModuleSlug('relocation'),
    getSummary: () => delegateSummary('relocation', 'No relocation plans yet'),
    quickAdd: { label: 'Start Relocation Wizard', route: '/personal/life-events/relocation' },
    sourceModuleIds: [
      'relocation',
      'relocation-planner',
      'move-planner',
      'relocation-plans',
      'relocation-tasks',
      'relocation-costs',
      'relocation-templates',
    ],
  },

  // ===========================================================================
  // 6. PROFESSIONAL -> NETWORK & SECURITY (5 modules)
  // ===========================================================================
  {
    id: 'config-analyzer',
    title: 'Config Analyzer',
    section: 'professional',
    group: 'network-security',
    subItems: [
      {
        id: 'firewall',
        title: 'Firewall Rules',
        route: '/professional/network-security/config-analyzer?tab=firewall',
        description: 'ACL risk scoring for iptables, nftables, AWS SG, and Cisco ACLs.',
        legacyRoute: '/professional/network-security/firewall-reviewer',
      },
      {
        id: 'lint-diff',
        title: 'Config Lint & Diff',
        route: '/professional/network-security/config-analyzer?tab=lint-diff',
        description: 'Line-by-line baseline vs target comparison and insecure-directive lint.',
      },
      {
        id: 'logs',
        title: 'Logs',
        route: '/professional/network-security/config-analyzer?tab=logs',
        description: 'High-volume syslog, SSH, Nginx, and Kubernetes anomaly clustering.',
        legacyRoute: '/professional/network-security/config-log-analyzer',
      },
    ],
    icon: ShieldAlert,
    route: '/professional/network-security/config-analyzer',
    legacyRoutes: [
      '/professional/firewall-reviewer',
      '/professional/network-security/firewall-reviewer',
      '/professional/config-log-analyzer',
      '/professional/network-security/config-log-analyzer',
    ],
    description: 'Unified Firewall rules (Palo Alto, FortiGate, Azure NSG, AWS SG, Cisco IOS), config lint & diff, saved-review compare, and syslog clustering.',
    keywords: ['firewall', 'acl', 'palo alto', 'fortigate', 'azure nsg', 'aws sg', 'cisco ios', 'config', 'diff', 'lint', 'syslog', 'logs'],
    accent: 'rose',
    enabled: true,
    order: 20,
    sensitive: isSensitiveModuleSlug('config-analyzer'),
    getSummary: () => delegateSummary('config-analyzer', 'No reports yet'),
    quickAdd: { label: 'Analyze Config / Logs', route: '/professional/network-security/config-analyzer?tab=firewall' },
    sourceModuleIds: ['config-analyzer', 'firewall-reviewer', 'config-log-analyzer'],
  },
  {
    id: 'cert-domain-tracker',
    title: 'Cert & Domain Tracker',
    section: 'professional',
    group: 'network-security',
    subItems: [],
    icon: GlobeLock,
    route: '/professional/network-security/cert-domain-tracker',
    legacyRoutes: ['/professional/cert-domain-tracker'],
    description: 'SSL/TLS expiry monitor with live TLS probing, CAA verification, and expiration alerts.',
    keywords: ['ssl', 'tls', 'certificate', 'domain', 'expiry', 'caa'],
    accent: 'amber',
    enabled: true,
    order: 21,
    sensitive: isSensitiveModuleSlug('cert-domain-tracker'),
    getSummary: () => delegateSummary('cert-domain-tracker', 'No domains tracked'),
    quickAdd: { label: 'Track Domain', route: '/professional/network-security/cert-domain-tracker' },
    sourceModuleIds: ['cert-domain-tracker'],
  },
  {
    id: 'security-toolbox',
    title: 'Security Toolbox',
    section: 'professional',
    group: 'network-security',
    subItems: [
      {
        id: 'phishing',
        title: 'Phishing Checker',
        route: '/professional/network-security/security-toolbox?tab=phishing',
        description: 'Punycode/homoglyph, URL redirect, and SPF/DMARC analyzer.',
        legacyRoute: '/professional/network-security/phishing-checker',
      },
      {
        id: 'secrets',
        title: 'Secrets Scanner',
        route: '/professional/network-security/security-toolbox?tab=secrets',
        description: 'Masked regex + Shannon entropy leak scanner for configs & diffs.',
        legacyRoute: '/professional/network-security/secrets-scanner',
      },
      {
        id: 'utilities',
        title: 'Utilities',
        route: '/professional/network-security/security-toolbox?tab=utilities',
        description: 'Browser-only CIDR/VLSM, subnet overlap, JWT, hash/encode, PEM/CSR/cert, regex, cron, and password strength tools.',
      },
    ],
    icon: ShieldCheck,
    route: '/professional/network-security/security-toolbox',
    legacyRoutes: [
      '/professional/phishing-checker',
      '/professional/network-security/phishing-checker',
      '/professional/secrets-scanner',
      '/professional/network-security/secrets-scanner',
    ],
    description: 'Phishing inspector, Level-2 secrets scanner, and 8 browser-only network/crypto utilities.',
    keywords: ['phishing', 'secrets', 'scanner', 'jwt', 'cidr', 'vlsm', 'overlap', 'base64', 'hex', 'sha256', 'pem', 'csr', 'regex', 'cron', 'password', 'toolbox'],
    accent: 'rose',
    enabled: true,
    order: 22,
    sensitive: isSensitiveModuleSlug('security-toolbox'),
    getSummary: () => delegateSummary('security-toolbox', 'Toolbox ready'),
    quickAdd: { label: 'Scan Snippet / URL', route: '/professional/network-security/security-toolbox?tab=secrets' },
    sourceModuleIds: ['security-toolbox', 'phishing-checker', 'secrets-scanner'],
  },
  {
    id: 'ipam-vlan',
    title: 'IPAM & VLAN Planner',
    section: 'professional',
    group: 'network-security',
    subItems: [],
    icon: Network,
    route: '/professional/network-security/ipam-vlan',
    legacyRoutes: [],
    description: 'VLAN IDs, CIDR subnet planning, DHCP ranges, and static/VIP IP allocations.',
    keywords: ['ipam', 'vlan', 'cidr', 'subnet', 'ip address', 'network'],
    accent: 'cyan',
    enabled: true,
    order: 23,
    sensitive: isSensitiveModuleSlug('ipam-vlan'),
    getSummary: () => delegateSummary('ipam-vlan', 'No VLANs configured'),
    quickAdd: { label: 'Add VLAN / Subnet', route: '/professional/network-security/ipam-vlan' },
    sourceModuleIds: ['ipam-vlan', 'ipam-subnets', 'ipam-allocations'],
  },
  {
    id: 'risk-compliance',
    title: 'Risk & Compliance',
    section: 'professional',
    group: 'network-security',
    subItems: [],
    icon: Activity,
    route: '/professional/network-security/risk-compliance',
    legacyRoutes: [],
    description: 'Scored 5x5 risk register paired with ISO 27001 / SOC 2 compliance control audits.',
    keywords: ['risk', 'compliance', 'iso27001', 'soc2', 'controls', 'audit'],
    accent: 'amber',
    enabled: true,
    order: 24,
    sensitive: isSensitiveModuleSlug('risk-compliance'),
    getSummary: () => delegateSummary('risk-compliance', 'No risks logged'),
    quickAdd: { label: 'Log Risk / Control', route: '/professional/network-security/risk-compliance' },
    sourceModuleIds: ['risk-compliance', 'compliance-controls'],
  },

  // ===========================================================================
  // 7. PROFESSIONAL -> CLOUD & PLATFORM (3 modules)
  // ===========================================================================
  {
    id: 'iac-drift-cost',
    title: 'IaC Drift & Cost',
    section: 'professional',
    group: 'cloud-platform',
    subItems: [
      {
        id: 'drift',
        title: 'Drift & Resources',
        route: '/professional/cloud-platform/iac-drift-cost',
        description: 'Terraform & CloudFormation state drift and resource cost breakdown.',
      },
      {
        id: 'budgets',
        title: 'FinOps Budgets',
        route: '/professional/cloud-platform/iac-drift-cost?tab=budgets',
        description: 'Monthly cloud budgets, alert thresholds, and spend status.',
      },
    ],
    icon: CloudCog,
    route: '/professional/cloud-platform/iac-drift-cost',
    legacyRoutes: ['/professional/iac-drift-cost'],
    description: 'Terraform/CloudFormation drift diffs, FinOps budgets, and monthly cloud spend guardrails.',
    keywords: ['iac', 'terraform', 'cloudformation', 'drift', 'finops', 'budgets', 'cost'],
    accent: 'cyan',
    enabled: true,
    order: 25,
    sensitive: isSensitiveModuleSlug('iac-drift-cost'),
    getSummary: () => delegateSummary('iac-drift-cost', 'Diff engine ready'),
    quickAdd: { label: 'Analyze State / Budget', route: '/professional/cloud-platform/iac-drift-cost' },
    sourceModuleIds: ['iac-drift-cost', 'finops-budgets'],
  },
  {
    id: 'operations',
    title: 'Operations',
    section: 'professional',
    group: 'cloud-platform',
    subItems: [
      {
        id: 'runbooks',
        title: 'Runbooks',
        route: '/professional/cloud-platform/operations?tab=runbooks',
        description: 'Incident response runbooks with checklists and verification tracking.',
        legacyRoute: '/professional/cloud-platform/runbook-assistant',
      },
      {
        id: 'changes',
        title: 'Change Plans',
        route: '/professional/cloud-platform/operations?tab=changes',
        description: 'Method-of-procedure change requests, blast radius, and rollback steps.',
        legacyRoute: '/professional/network-security/network-change-planner',
      },
      {
        id: 'dr',
        title: 'DR Tests',
        route: '/professional/cloud-platform/operations?tab=dr',
        description: 'Disaster recovery RTO/RPO drills and readiness scorecards.',
        legacyRoute: '/professional/cloud-platform/dr-readiness',
      },
    ],
    icon: Layers,
    route: '/professional/cloud-platform/operations',
    legacyRoutes: [
      '/professional/runbook-assistant',
      '/professional/cloud-platform/runbook-assistant',
      '/professional/network-change-planner',
      '/professional/network-security/network-change-planner',
      '/professional/dr-readiness',
      '/professional/cloud-platform/dr-readiness',
    ],
    description: 'Unified SRE Runbooks, Network/Infra Change Plans (MOPs), and DR RTO/RPO readiness drills.',
    keywords: ['runbook', 'sop', 'incident', 'change', 'mop', 'dr', 'rto', 'rpo'],
    accent: 'emerald',
    enabled: true,
    order: 26,
    sensitive: isSensitiveModuleSlug('operations'),
    getSummary: () => delegateSummary('operations', 'No operations items yet'),
    quickAdd: { label: 'Add Runbook / Change / DR', route: '/professional/cloud-platform/operations?tab=runbooks' },
    sourceModuleIds: ['operations', 'runbook-assistant', 'network-change-planner', 'dr-readiness'],
  },
  {
    id: 'homelab-dashboard',
    title: 'Homelab Dashboard',
    section: 'professional',
    group: 'cloud-platform',
    subItems: [],
    icon: Server,
    route: '/professional/cloud-platform/homelab-dashboard',
    legacyRoutes: ['/professional/homelab-dashboard'],
    description: 'Real-time Proxmox/NAS/Docker node heartbeats via authenticated webhook ingestion.',
    keywords: ['homelab', 'proxmox', 'docker', 'nas', 'heartbeat', 'ups', 'telemetry'],
    accent: 'indigo',
    enabled: true,
    order: 27,
    sensitive: isSensitiveModuleSlug('homelab-dashboard'),
    getSummary: () => delegateSummary('homelab-dashboard', 'No nodes logged'),
    quickAdd: { label: 'Register Node', route: '/professional/cloud-platform/homelab-dashboard' },
    sourceModuleIds: ['homelab-dashboard'],
  },

  // ===========================================================================
  // 8. PROFESSIONAL -> PRODUCTIVITY & KNOWLEDGE (4 modules)
  // ===========================================================================
  {
    id: 'ai-assistant',
    title: 'AI Assistant',
    section: 'professional',
    group: 'productivity-knowledge',
    subItems: [
      {
        id: 'inbox',
        title: 'Inbox Triage',
        route: '/professional/productivity-knowledge/ai-assistant?tab=inbox',
        description: 'Eisenhower urgency classification and reply drafting.',
        legacyRoute: '/personal/learn-ai/inbox-triage',
      },
      {
        id: 'meetings',
        title: 'Meeting Actions',
        route: '/professional/productivity-knowledge/ai-assistant?tab=meetings',
        description: 'Transcript extraction, action items, owners, and MoM export.',
        legacyRoute: '/professional/productivity-ai/meeting-actions',
      },
      {
        id: 'summarise',
        title: 'Summarise',
        route: '/professional/productivity-knowledge/ai-assistant?tab=summarise',
        description: 'Structured bullet/TL;DR summaries persisted to Postgres.',
      },
      {
        id: 'rewrite',
        title: 'Rewrite',
        route: '/professional/productivity-knowledge/ai-assistant?tab=rewrite',
        description: 'Tone-calibrated message rewriting persisted to Postgres.',
      },
    ],
    icon: Sparkles,
    route: '/professional/productivity-knowledge/ai-assistant',
    legacyRoutes: [
      '/personal/inbox-triage',
      '/personal/learn-ai/inbox-triage',
      '/professional/meeting-actions',
      '/professional/productivity-ai/meeting-actions',
    ],
    description: 'Unified Inbox Triage, Meeting-to-Action MoM extractor, Summarise, and Rewrite studio.',
    keywords: ['ai', 'inbox triage', 'meeting', 'actions', 'summarise', 'rewrite'],
    accent: 'violet',
    enabled: true,
    order: 28,
    sensitive: isSensitiveModuleSlug('ai-assistant'),
    getSummary: () => delegateSummary('ai-assistant', 'AI assistant ready'),
    quickAdd: { label: 'Run AI Assistant', route: '/professional/productivity-knowledge/ai-assistant?tab=inbox' },
    sourceModuleIds: ['ai-assistant', 'inbox-triage', 'meeting-actions', 'ai-usage-logs'],
  },
  {
    id: 'knowledge-base',
    title: 'Knowledge Base',
    section: 'professional',
    group: 'productivity-knowledge',
    subItems: [],
    icon: BookOpen,
    route: '/professional/productivity-knowledge/knowledge-base',
    legacyRoutes: [],
    description: 'Postgres full-text searchable Markdown engineering notes and architectural ADRs.',
    keywords: ['knowledge base', 'wiki', 'docs', 'markdown', 'architecture'],
    accent: 'blue',
    enabled: true,
    order: 29,
    sensitive: isSensitiveModuleSlug('knowledge-base'),
    getSummary: () => delegateSummary('knowledge-base', 'No articles yet'),
    quickAdd: { label: 'New KB Article', route: '/professional/productivity-knowledge/knowledge-base' },
    sourceModuleIds: ['knowledge-base'],
  },
  {
    id: 'certifications-cpe',
    title: 'Certifications & CPE',
    section: 'professional',
    group: 'productivity-knowledge',
    subItems: [],
    icon: Award,
    route: '/professional/productivity-knowledge/certifications-cpe',
    legacyRoutes: [],
    description: 'Continuing professional education (CPE) credits, credential IDs, and renewal deadlines.',
    keywords: ['cpe', 'ceu', 'certification', 'renewal', 'cissp', 'credentials'],
    accent: 'emerald',
    enabled: true,
    order: 30,
    sensitive: isSensitiveModuleSlug('certifications-cpe'),
    getSummary: () => delegateSummary('certifications-cpe', 'No CPE logs yet'),
    quickAdd: { label: 'Log CPE Credit', route: '/professional/productivity-knowledge/certifications-cpe' },
    sourceModuleIds: ['certifications-cpe'],
  },
  {
    id: 'work-journal',
    title: 'Work Journal',
    section: 'professional',
    group: 'productivity-knowledge',
    subItems: [],
    icon: BookOpenCheck,
    route: '/professional/productivity-knowledge/work-journal',
    legacyRoutes: [],
    description: 'Daily work logs, brag/wins tracker, architectural notes, and 1:1 records.',
    keywords: ['journal', 'brag', 'wins', 'daily log', 'adr'],
    accent: 'indigo',
    enabled: true,
    order: 31,
    sensitive: isSensitiveModuleSlug('work-journal'),
    getSummary: () => delegateSummary('work-journal', 'No entries yet'),
    quickAdd: { label: 'Add Journal Entry', route: '/professional/productivity-knowledge/work-journal' },
    sourceModuleIds: ['work-journal'],
  },

  // ===========================================================================
  // 9. PROFESSIONAL -> BUSINESS (5 modules)
  // ===========================================================================
  {
    id: 'gst-invoice',
    title: 'GST Invoice & Quotation',
    section: 'professional',
    group: 'business',
    subItems: [],
    icon: FileSpreadsheet,
    route: '/professional/business/gst-invoice',
    legacyRoutes: ['/professional/gst-invoice'],
    description: 'CGST/SGST/IGST calculator, HSN/SAC line items, quotations, and printable tax invoices.',
    keywords: ['gst', 'invoice', 'quotation', 'cgst', 'sgst', 'igst', 'hsn', 'sac'],
    accent: 'emerald',
    enabled: true,
    order: 32,
    sensitive: isSensitiveModuleSlug('gst-invoice'),
    getSummary: () => delegateSummary('gst-invoice', 'No invoices yet'),
    quickAdd: { label: 'New GST Invoice', route: '/professional/business/gst-invoice' },
    sourceModuleIds: ['gst-invoice'],
  },
  {
    id: 'appointment-booking',
    title: 'Appointment Booking',
    section: 'professional',
    group: 'business',
    subItems: [],
    icon: CalendarCheck2,
    route: '/professional/business/appointment-booking',
    legacyRoutes: ['/professional/appointment-booking'],
    description: 'Overlap-protected Postgres booking calendar with optional /book/<slug> intake page.',
    keywords: ['appointments', 'booking', 'calendar', 'consultation', 'client'],
    accent: 'blue',
    enabled: true,
    order: 33,
    sensitive: isSensitiveModuleSlug('appointment-booking'),
    getSummary: () => delegateSummary('appointment-booking', 'No bookings'),
    quickAdd: { label: 'Book Appointment', route: '/professional/business/appointment-booking' },
    sourceModuleIds: ['appointment-booking'],
  },
  {
    id: 'inventory-tracker',
    title: 'Inventory & Stock',
    section: 'professional',
    group: 'business',
    subItems: [],
    icon: PackageSearch,
    route: '/professional/business/inventory-tracker',
    legacyRoutes: ['/professional/inventory-tracker'],
    description: 'SKU inventory stock ledger, reorder alerts, supplier POs, and stock-in/out logs.',
    keywords: ['inventory', 'stock', 'sku', 'reorder', 'supplier', 'warehouse'],
    accent: 'amber',
    enabled: true,
    order: 34,
    sensitive: isSensitiveModuleSlug('inventory-tracker'),
    getSummary: () => delegateSummary('inventory-tracker', 'No SKUs yet'),
    quickAdd: { label: 'Add SKU', route: '/professional/business/inventory-tracker' },
    sourceModuleIds: ['inventory-tracker', 'inventory-movements'],
  },
  {
    id: 'clients-projects',
    title: 'Clients & Projects',
    section: 'professional',
    group: 'business',
    subItems: [
      {
        id: 'clients',
        title: 'Clients & Suppliers',
        route: '/professional/business/clients-projects?tab=clients',
        description: 'Shared directory linked across GST Invoice, Appointments, and Inventory.',
      },
      {
        id: 'projects',
        title: 'Projects',
        route: '/professional/business/clients-projects?tab=projects',
        description: 'Retainers, billing rates, and client project trackers.',
      },
      {
        id: 'merge',
        title: 'Merge Review',
        route: '/professional/business/clients-projects?tab=merge',
        description: 'Review and merge ambiguous duplicate client or supplier records.',
      },
    ],
    icon: Briefcase,
    route: '/professional/business/clients-projects',
    legacyRoutes: [
      '/professional/clients',
      '/professional/business/clients',
      '/professional/business/shared-clients',
      '/professional/business/suppliers',
    ],
    description: 'Shared B2B client & supplier directory (GSTIN, email, phone deduplication) and retainer projects.',
    keywords: ['clients', 'suppliers', 'projects', 'retainer', 'crm', 'consulting', 'merge'],
    accent: 'emerald',
    enabled: true,
    order: 35,
    sensitive: isSensitiveModuleSlug('clients-projects'),
    getSummary: () => delegateSummary('clients-projects', 'No clients yet'),
    quickAdd: { label: 'Add Client / Project', route: '/professional/business/clients-projects' },
    sourceModuleIds: [
      'clients-projects',
      'shared-clients',
      'suppliers',
      'client-merge-candidates',
      'business-projects',
    ],
  },
  {
    id: 'business-expenses',
    title: 'Business Expenses',
    section: 'professional',
    group: 'business',
    subItems: [],
    icon: Receipt,
    route: '/professional/business/business-expenses',
    legacyRoutes: [],
    description: 'Level-2 protected vendor expenses tracking GST ITC input credits and billbacks.',
    keywords: ['expenses', 'gst', 'itc', 'vendor', 'reimbursable'],
    accent: 'rose',
    enabled: true,
    order: 36,
    sensitive: isSensitiveModuleSlug('business-expenses'),
    getSummary: () => delegateSummary('business-expenses', 'No expenses yet'),
    quickAdd: { label: 'Log Business Expense', route: '/professional/business/business-expenses' },
    sourceModuleIds: ['business-expenses'],
  },
];

export const REGISTRY_BY_ID: Record<string, RegistryEntry> = Object.fromEntries(
  REGISTRY.map((entry) => [entry.id, entry]),
);

/**
 * Navigation for the Admin area (`/admin/*`), kept strictly separate from Personal & Professional sections.
 */
export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  {
    id: 'admin-dashboard',
    title: 'Dashboard',
    route: '/admin',
    description: 'DB connectivity, last cron run, outbox queue, active IP blocks, sessions, and version.',
    icon: LayoutDashboard,
    order: 1,
  },
  {
    id: 'admin-settings',
    title: 'Settings',
    route: '/admin/settings',
    description: 'DB > Env > Default config model, encrypted secrets, AI key, and Vercel env status.',
    icon: Settings,
    order: 2,
  },
  {
    id: 'admin-backup',
    title: 'Backup & Restore',
    route: '/admin/backup',
    description: 'Passphrase-encrypted full export (AES-GCM, PBKDF2) and dry-run import preview with step-up.',
    icon: DatabaseBackup,
    order: 3,
  },
  {
    id: 'admin-security',
    title: 'Security',
    route: '/admin/security',
    description: 'Level 2 unlock code, subnet lockout unlock, allowlist, sessions, and tokens.',
    icon: ShieldCheck,
    order: 4,
  },
  {
    id: 'admin-alerts',
    title: 'Email & Alerts',
    route: '/admin/email',
    description: 'SMTP & Resend providers, encrypted credentials, channels, alert rules, and quiet hours.',
    icon: BellRing,
    order: 5,
  },
  {
    id: 'admin-modules',
    title: 'Modules',
    route: '/admin/modules',
    description: 'Enable/disable, reorder, move between groups, pin to Home, and mark sensitive.',
    icon: Boxes,
    order: 6,
  },
  {
    id: 'admin-data',
    title: 'Data',
    route: '/admin/data',
    description: 'Per-table Postgres stats, migrations, trash purge, and step-up danger zone.',
    icon: Database,
    order: 7,
  },
  {
    id: 'admin-audit',
    title: 'Audit Log',
    route: '/admin/audit',
    description: 'Chronological Level 2 & Level 3 audit trail with actor, timestamp, IP, and target.',
    icon: ScrollText,
    order: 8,
  },
  {
    id: 'admin-reference-data',
    title: 'Reference Data',
    route: '/admin/reference-data',
    description: 'Indian tax slabs, Cess & 87A rebate, GST rates, IaC cloud pricing, and scanner pattern libraries.',
    icon: FileSpreadsheet,
    order: 9,
  },
  {
    id: 'admin-golive',
    title: 'Go-Live',
    route: '/admin/golive',
    description: 'Production readiness checks: env vars, region alignment, Blob privacy probe, backups, email, cron, and DB size.',
    icon: Rocket,
    order: 10,
  },
];

/**
 * Resolves a RegistryEntry from either its ID, alias ID, canonical route, sub-item route, or legacy route.
 */
export function findRegistryEntryByRouteOrId(idOrRoute: string): RegistryEntry | undefined {
  if (REGISTRY_BY_ID[idOrRoute]) {
    return REGISTRY_BY_ID[idOrRoute];
  }
  const canonical = resolveCanonicalModuleId(idOrRoute);
  if (REGISTRY_BY_ID[canonical]) {
    return REGISTRY_BY_ID[canonical];
  }
  const cleanPath = idOrRoute.split('?')[0];
  return REGISTRY.find(
    (entry) =>
      entry.route === cleanPath ||
      entry.legacyRoutes.includes(cleanPath) ||
      entry.subItems.some((sub) => sub.route.split('?')[0] === cleanPath || sub.legacyRoute === cleanPath) ||
      entry.sourceModuleIds.includes(idOrRoute) ||
      entry.sourceModuleIds.includes(canonical),
  );
}

const DISABLED_MODULES_KEY = 'registry:disabledModuleIds';
const MODULE_OVERRIDES_KEY = 'registry:moduleOverrides';

export interface ModuleOverrideEntry {
  enabled?: boolean;
  order?: number;
  group?: TargetGroupId;
  pinned?: boolean;
  sensitive?: boolean;
}

export async function getModuleOverridesMap(): Promise<Record<string, ModuleOverrideEntry>> {
  try {
    const map = await getSetting<Record<string, ModuleOverrideEntry>>(MODULE_OVERRIDES_KEY, {});
    return map && typeof map === 'object' ? map : {};
  } catch {
    return {};
  }
}

export async function setModuleOverridesMap(
  overrides: Record<string, ModuleOverrideEntry>,
): Promise<void> {
  await setSetting(MODULE_OVERRIDES_KEY, overrides);
}

export async function getDisabledModuleIds(): Promise<Set<string>> {
  try {
    const [list, overrides] = await Promise.all([
      getSetting<string[]>(DISABLED_MODULES_KEY, []),
      getModuleOverridesMap(),
    ]);
    const set = new Set(Array.isArray(list) ? list.map((id) => resolveCanonicalModuleId(id)) : []);
    for (const [modId, ov] of Object.entries(overrides)) {
      const canonical = resolveCanonicalModuleId(modId);
      if (ov.enabled === false) set.add(canonical);
      if (ov.enabled === true) set.delete(canonical);
    }
    return set;
  } catch {
    return new Set();
  }
}

export async function setModuleEnabledState(moduleId: string, enabled: boolean): Promise<Set<string>> {
  const canonical = resolveCanonicalModuleId(moduleId);
  const current = await getDisabledModuleIds();
  if (enabled) {
    current.delete(canonical);
    current.delete(moduleId);
  } else {
    current.add(canonical);
  }
  await setSetting(DISABLED_MODULES_KEY, Array.from(current));
  return current;
}

export function getRegistryModulesByGroup(
  disabledIds: ReadonlySet<string> = new Set(),
  includeDisabled = false,
): Array<{ group: TargetGroupDefinition; modules: RegistryEntry[] }> {
  return [...TARGET_GROUPS]
    .sort((a, b) => a.order - b.order)
    .map((group) => ({
      group,
      modules: REGISTRY.filter(
        (m) =>
          m.group === group.id &&
          (includeDisabled || (m.enabled && !disabledIds.has(m.id))),
      ).sort((a, b) => a.order - b.order),
    }));
}

export function getRegistrySections(
  disabledIds: ReadonlySet<string> = new Set(),
  includeDisabled = false,
): Array<{
  section: TopSection;
  title: string;
  description: string;
  groups: Array<{ group: TargetGroupDefinition; modules: RegistryEntry[] }>;
}> {
  const allGroups = getRegistryModulesByGroup(disabledIds, includeDisabled);
  return [
    {
      section: 'personal',
      title: 'Personal',
      description: 'Money, Home & Things, Kitchen & Food, Vault & Health, Plan & Learn, and Life Events.',
      groups: allGroups.filter((g) => g.group.section === 'personal'),
    },
    {
      section: 'professional',
      title: 'Professional',
      description: 'Network & Security, Cloud & Platform, Productivity & Knowledge, and Business.',
      groups: allGroups.filter((g) => g.group.section === 'professional'),
    },
  ];
}
