import {
  IndianRupee,
  CalendarClock,
  TrendingUp,
  CreditCard,
  ReceiptText,
  Users,
  Wrench,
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
  LayoutDashboard,
  Settings,
  BellRing,
  ShieldCheck,
  Boxes,
  Database,
  ScrollText,
  type LucideIcon,
} from 'lucide-react';
import { HangerIcon } from '../modules/wardrobe/components/HangerIcon';
import { getSetting, setSetting } from '../lib/db';
import {
  MODULE_REGISTRY_BY_ID,
  ACCENT_ICON_CLASSES,
  ACCENT_SURFACE_CLASSES,
  type AccentColor,
  type TopSection,
} from './moduleRegistry';

export { ACCENT_ICON_CLASSES, ACCENT_SURFACE_CLASSES, type AccentColor, type TopSection };

export type TargetGroupId =
  | 'money'
  | 'home'
  | 'kitchen-food'
  | 'wardrobe-things'
  | 'vault'
  | 'learn-ai'
  | 'network-security'
  | 'cloud-platform'
  | 'productivity-ai'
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
  // PERSONAL
  {
    id: 'money',
    section: 'personal',
    slug: 'money',
    route: '/personal/money',
    title: 'Money',
    description:
      'Indian tax & TDS, FD/SIP ladders, mutual fund portfolio, credit card rewards, recurring bills & utilities, and shared expense splits.',
    order: 1,
    accent: 'emerald',
    icon: IndianRupee,
  },
  {
    id: 'home',
    section: 'personal',
    slug: 'home',
    route: '/personal/home',
    title: 'Home',
    description:
      'Room-by-room household inventory, valuations, warranty tracking, and appliance AMC & preventive maintenance logs.',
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
      'Pantry staples & LPG cylinder tracker, weekly meal plans with nutrition macros, and unified shopping lists.',
    order: 3,
    accent: 'amber',
    icon: Utensils,
  },
  {
    id: 'wardrobe-things',
    section: 'personal',
    slug: 'wardrobe-things',
    route: '/personal/wardrobe-things',
    title: 'Wardrobe & Things',
    description:
      'Clothing inventory, outfits, laundry & tailor queues, plus personal gadgets, documents, lend tracker, and EDC checklists.',
    order: 4,
    accent: 'rose',
    icon: Backpack,
  },
  {
    id: 'vault',
    section: 'personal',
    slug: 'vault',
    route: '/personal/vault',
    title: 'Vault',
    description:
      'AES-GCM encrypted personal identity & warranty documents alongside PIN-lockable secure notes, reference numbers, and contacts.',
    order: 5,
    accent: 'violet',
    icon: Lock,
  },
  {
    id: 'learn-ai',
    section: 'personal',
    slug: 'learn-ai',
    route: '/personal/learn-ai',
    title: 'Learn & AI',
    description:
      'Leitner spaced-repetition language flashcards with AI grammar drills, plus executive inbox triage and polite reply drafting.',
    order: 6,
    accent: 'cyan',
    icon: Languages,
  },
  // PROFESSIONAL
  {
    id: 'network-security',
    section: 'professional',
    slug: 'network-security',
    route: '/professional/network-security',
    title: 'Network & Security',
    description:
      'Firewall rule audits, SSL/TLS & domain expiry monitoring, change MOPs, phishing link inspection, secret scanning, and syslog analysis.',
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
      'Terraform/CloudFormation drift & FinOps guardrails, interactive incident runbooks, DR RTO/RPO drills, and homelab telemetry.',
    order: 8,
    accent: 'cyan',
    icon: CloudCog,
  },
  {
    id: 'productivity-ai',
    section: 'professional',
    slug: 'productivity-ai',
    route: '/professional/productivity-ai',
    title: 'Productivity & AI',
    description:
      'Transcript-to-action extraction with MoM export and Leitner certification exam preparation for cloud & security tracks.',
    order: 9,
    accent: 'violet',
    icon: ListChecks,
  },
  {
    id: 'business',
    section: 'professional',
    slug: 'business',
    route: '/professional/business',
    title: 'Business',
    description:
      'GST-compliant tax invoicing with HSN/SAC codes, client appointment booking, and SKU stock & purchase order management.',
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
  // PERSONAL -> 1. MONEY (/personal/money/*)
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
    description:
      'Compare Old vs New Indian income tax regimes, track 80C/80D deductions, Form 26AS TDS entries, and advance tax.',
    keywords: ['tax', 'tds', '80c', '80d', 'hra', '26as', 'itr', 'india', 'finance', 'regime', 'money'],
    accent: 'emerald',
    enabled: true,
    order: 1,
    sensitive: false,
    sourceModuleIds: ['tax-tds'],
    quickAdd: { label: 'Add TDS Entry', route: '/personal/money/tax-tds?new=1' },
    getSummary: () => delegateSummary('tax-tds', 'Old vs New regime calculator ready'),
  },
  {
    id: 'fd-sip-ladder',
    title: 'FD & SIP Ladder',
    section: 'personal',
    group: 'money',
    subItems: [],
    icon: CalendarClock,
    route: '/personal/money/fd-sip-ladder',
    legacyRoutes: ['/personal/fd-sip-ladder'],
    description:
      'Track Fixed Deposits, recurring SIP ladders, maturity timelines, XIRR projections, and bank reinvestment alerts.',
    keywords: ['fd', 'sip', 'fixed deposit', 'maturity', 'ladder', 'interest', 'bank', 'investment', 'money'],
    accent: 'blue',
    enabled: true,
    order: 2,
    sensitive: false,
    sourceModuleIds: ['fd-sip-ladder'],
    quickAdd: { label: 'Add FD / SIP', route: '/personal/money/fd-sip-ladder?new=1' },
    getSummary: () => delegateSummary('fd-sip-ladder', 'No FDs or SIPs logged'),
  },
  {
    id: 'portfolio-tracker',
    title: 'Portfolio',
    section: 'personal',
    group: 'money',
    subItems: [],
    icon: TrendingUp,
    route: '/personal/money/portfolio',
    legacyRoutes: ['/personal/portfolio-tracker'],
    description:
      'Monitor equity, mutual funds, gold, EPF/PPF holdings, target asset allocation drift, and rebalancing actions.',
    keywords: ['portfolio', 'mutual fund', 'equity', 'stocks', 'gold', 'epf', 'ppf', 'rebalance', 'net worth'],
    accent: 'indigo',
    enabled: true,
    order: 3,
    sensitive: false,
    sourceModuleIds: ['portfolio-tracker'],
    quickAdd: { label: 'Add Holding', route: '/personal/money/portfolio?new=1' },
    getSummary: () => delegateSummary('portfolio-tracker', 'No portfolio holdings yet'),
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
    description:
      'Optimize credit card spend routing, track lounge access quotas, annual fee waiver milestones, and reward points.',
    keywords: ['credit card', 'rewards', 'lounge', 'cashback', 'miles', 'fee waiver', 'spend', 'cards'],
    accent: 'violet',
    enabled: true,
    order: 4,
    sensitive: false,
    sourceModuleIds: ['card-optimizer'],
    quickAdd: { label: 'Add Credit Card', route: '/personal/money/cards-rewards?new=1' },
    getSummary: () => delegateSummary('card-optimizer', 'No cards configured'),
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
        description: 'Recurring OTT, SaaS, cloud, and telecom memberships with renewal alerts.',
        legacyRoute: '/personal/subscriptions',
      },
      {
        id: 'utilities',
        title: 'Utilities & Meters',
        route: '/personal/money/bills/utilities',
        description: 'Electricity, water, and piped gas meter readings, slab tariffs, and monthly bills.',
        legacyRoute: '/personal/utility-meters',
      },
      {
        id: 'dues',
        title: 'Dues Calendar',
        route: '/personal/money/bills/dues',
        description: 'Unified 30-day due dates timeline combining subscriptions and utility bill cycles.',
      },
    ],
    icon: ReceiptText,
    route: '/personal/money/bills',
    legacyRoutes: ['/personal/subscriptions', '/personal/utility-meters'],
    description:
      'Unified recurring subscriptions, electricity/water/gas utility meters, slab anomaly detection, and dues calendar.',
    keywords: [
      'bills',
      'subscriptions',
      'utilities',
      'electricity',
      'water',
      'gas',
      'meter',
      'dues',
      'renewal',
      'autopay',
    ],
    accent: 'amber',
    enabled: true,
    order: 5,
    sensitive: false,
    sourceModuleIds: ['subscriptions', 'utility-meters'],
    quickAdd: { label: 'Add Subscription / Reading', route: '/personal/money/bills/subscriptions?new=1' },
    getSummary: async () => {
      const [subSum, utilSum] = await Promise.all([
        delegateSummary('subscriptions', '0 subs'),
        delegateSummary('utility-meters', '0 readings'),
      ]);
      return `${subSum} · ${utilSum}`;
    },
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
    description:
      'Split trip, flatmate, and group expenses with minimum-transfer debt simplification and settlement tracking.',
    keywords: ['split', 'expense', 'shared', 'friends', 'trip', 'roommates', 'settle', 'upi', 'debts'],
    accent: 'teal',
    enabled: true,
    order: 6,
    sensitive: false,
    sourceModuleIds: ['expense-splitter'],
    quickAdd: { label: 'Add Shared Expense', route: '/personal/money/expense-splitter?new=1' },
    getSummary: () => delegateSummary('expense-splitter', 'All group balances settled'),
  },

  // ===========================================================================
  // PERSONAL -> 2. HOME (/personal/home/*)
  // ===========================================================================
  {
    id: 'home-inventory',
    title: 'Rooms & Items',
    section: 'personal',
    group: 'home',
    subItems: [
      {
        id: 'rooms',
        title: 'Rooms',
        route: '/personal/home/rooms-items?tab=rooms',
        description: 'Room-by-room inventory breakdown and valuations.',
      },
      {
        id: 'items',
        title: 'All Items',
        route: '/personal/home/rooms-items?tab=items',
        description: 'Complete searchable ledger of household assets, serials, and warranties.',
      },
      {
        id: 'wishlist',
        title: 'Wishlist',
        route: '/personal/home/rooms-items?tab=wishlist',
        description: 'Planned home purchases with priority and target budgets.',
      },
    ],
    icon: Home,
    route: '/personal/home/rooms-items',
    legacyRoutes: ['/personal/home-inventory'],
    description:
      'Track room-by-room household items, purchase values, warranty expiries, insurance valuation, and home wishlist.',
    keywords: ['home', 'rooms', 'inventory', 'furniture', 'appliances', 'valuation', 'insurance', 'wishlist'],
    accent: 'indigo',
    enabled: true,
    order: 7,
    sensitive: false,
    sourceModuleIds: ['home-inventory'],
    quickAdd: { label: 'Add Home Item', route: '/personal/home/rooms-items?new=1' },
    getSummary: () => delegateSummary('home-inventory', 'No rooms or items logged'),
  },
  {
    id: 'home-maintenance',
    title: 'Maintenance Log',
    section: 'personal',
    group: 'home',
    subItems: [],
    icon: Wrench,
    route: '/personal/home/maintenance',
    legacyRoutes: ['/personal/home-maintenance'],
    description:
      'Schedule RO filter changes, AC servicing, pest control, appliance AMCs, and preventive maintenance histories.',
    keywords: ['maintenance', 'appliance', 'amc', 'warranty', 'service', 'ac', 'ro', 'repair', 'home'],
    accent: 'amber',
    enabled: true,
    order: 8,
    sensitive: false,
    sourceModuleIds: ['home-maintenance'],
    quickAdd: { label: 'Log Maintenance Task', route: '/personal/home/maintenance?new=1' },
    getSummary: () => delegateSummary('home-maintenance', 'No maintenance tasks scheduled'),
  },

  // ===========================================================================
  // PERSONAL -> 3. KITCHEN & FOOD (/personal/kitchen-food/*)
  // ===========================================================================
  {
    id: 'kitchen',
    title: 'Pantry',
    section: 'personal',
    group: 'kitchen-food',
    subItems: [
      {
        id: 'stock',
        title: 'Stock',
        route: '/personal/kitchen-food/pantry?tab=stock',
        description: 'Current pantry staples, spices, and fridge inventory.',
      },
      {
        id: 'needed',
        title: 'Needed Soon',
        route: '/personal/kitchen-food/pantry?tab=needed',
        description: 'Low-stock, out-of-stock, and expiring items ready for 1-click Shopping hand-off.',
      },
      {
        id: 'gas',
        title: 'LPG Cylinder',
        route: '/personal/kitchen-food/pantry?tab=gas',
        description: 'LPG cylinder booking history and burn-rate depletion estimator.',
      },
    ],
    icon: Utensils,
    route: '/personal/kitchen-food/pantry',
    legacyRoutes: ['/personal/kitchen'],
    description:
      'Track pantry stock quantities, low-stock thresholds, expiry dates, recipes, and LPG cylinder replacement estimates.',
    keywords: ['kitchen', 'pantry', 'groceries', 'stock', 'spices', 'expiry', 'lpg', 'cylinder', 'recipes'],
    accent: 'amber',
    enabled: true,
    order: 9,
    sensitive: false,
    sourceModuleIds: ['kitchen'],
    quickAdd: { label: 'Add Pantry Item', route: '/personal/kitchen-food/pantry?new=1' },
    getSummary: () => delegateSummary('kitchen', 'No pantry items tracked'),
  },
  {
    id: 'meal-planner',
    title: 'Meal Planner',
    section: 'personal',
    group: 'kitchen-food',
    subItems: [],
    icon: UtensilsCrossed,
    route: '/personal/kitchen-food/meal-planner',
    legacyRoutes: ['/personal/meal-planner'],
    description:
      'Plan weekly breakfasts, lunches, and dinners with calorie/protein macro targets and consolidated grocery export.',
    keywords: ['meal', 'food', 'diet', 'nutrition', 'protein', 'calories', 'weekly menu', 'cooking'],
    accent: 'emerald',
    enabled: true,
    order: 10,
    sensitive: false,
    sourceModuleIds: ['meal-planner'],
    quickAdd: { label: 'Add Meal Plan', route: '/personal/kitchen-food/meal-planner?new=1' },
    getSummary: () => delegateSummary('meal-planner', 'Weekly meal board ready'),
  },
  {
    id: 'shopping',
    title: 'Shopping Lists',
    section: 'personal',
    group: 'kitchen-food',
    subItems: [],
    icon: ShoppingCart,
    route: '/personal/kitchen-food/shopping',
    legacyRoutes: ['/personal/shopping'],
    description:
      'Unified shopping checklist across groceries, household supplies, and electronics with price memory and store filters.',
    keywords: ['shopping', 'grocery', 'buy', 'list', 'cart', 'bigbasket', 'blinkit', 'supplies'],
    accent: 'emerald',
    enabled: true,
    order: 11,
    sensitive: false,
    sourceModuleIds: ['shopping'],
    quickAdd: { label: 'Add Shopping Item', route: '/personal/kitchen-food/shopping?new=1' },
    getSummary: () => delegateSummary('shopping', 'Shopping list is empty'),
  },

  // ===========================================================================
  // PERSONAL -> 4. WARDROBE & THINGS (/personal/wardrobe-things/*)
  // ===========================================================================
  {
    id: 'wardrobe',
    title: 'Wardrobe',
    section: 'personal',
    group: 'wardrobe-things',
    subItems: [
      {
        id: 'items',
        title: 'Clothes & Shoes',
        route: '/personal/wardrobe-things/wardrobe?tab=items',
        description: 'Garments, footwear, cost-per-wear, and status tracking.',
      },
      {
        id: 'outfits',
        title: 'Outfits',
        route: '/personal/wardrobe-things/wardrobe?tab=outfits',
        description: 'Saved lookbooks and occasion combinations.',
      },
      {
        id: 'laundry',
        title: 'Laundry & Care',
        route: '/personal/wardrobe-things/wardrobe?tab=laundry',
        description: 'In-laundry, dry-clean, and tailor alteration queues.',
      },
    ],
    icon: HangerIcon,
    route: '/personal/wardrobe-things/wardrobe',
    legacyRoutes: ['/personal/wardrobe'],
    description:
      'Manage clothing inventory, wear logs, cost-per-wear, outfit combinations, and laundry/tailor care reminders.',
    keywords: ['wardrobe', 'clothes', 'outfits', 'laundry', 'dry clean', 'tailor', 'shoes', 'fashion'],
    accent: 'rose',
    enabled: true,
    order: 12,
    sensitive: false,
    sourceModuleIds: ['wardrobe'],
    quickAdd: { label: 'Add Garment', route: '/personal/wardrobe-things/wardrobe?new=1' },
    getSummary: () => delegateSummary('wardrobe', 'No wardrobe items logged'),
  },
  {
    id: 'personal-things',
    title: 'Personal Things',
    section: 'personal',
    group: 'wardrobe-things',
    subItems: [
      {
        id: 'things',
        title: 'Belongings',
        route: '/personal/wardrobe-things/personal-things?tab=things',
        description: 'Electronics, watches, bags, books, and personal gear.',
      },
      {
        id: 'lending',
        title: 'Lent & Borrowed',
        route: '/personal/wardrobe-things/personal-things?tab=lending',
        description: 'Active item loans with due-back alerts.',
      },
      {
        id: 'carry',
        title: 'Carry Checklists',
        route: '/personal/wardrobe-things/personal-things?tab=carry',
        description: 'EDC, office bag, gym, and travel packing templates.',
      },
    ],
    icon: Backpack,
    route: '/personal/wardrobe-things/personal-things',
    legacyRoutes: ['/personal/personal-things'],
    description:
      'Catalog personal gadgets, serial numbers, warranties, lent/borrowed items, and everyday carry packing checklists.',
    keywords: ['things', 'gadgets', 'edc', 'packing', 'lent', 'borrowed', 'warranty', 'belongings'],
    accent: 'blue',
    enabled: true,
    order: 13,
    sensitive: false,
    sourceModuleIds: ['personal-things'],
    quickAdd: { label: 'Add Personal Thing', route: '/personal/wardrobe-things/personal-things?new=1' },
    getSummary: () => delegateSummary('personal-things', 'No personal belongings logged'),
  },

  // ===========================================================================
  // PERSONAL -> 5. VAULT (/personal/vault/*)
  // ===========================================================================
  {
    id: 'document-vault',
    title: 'Documents',
    section: 'personal',
    group: 'vault',
    subItems: [],
    icon: Lock,
    route: '/personal/vault/documents',
    legacyRoutes: ['/personal/document-vault'],
    description:
      'Client-side AES-256-GCM encrypted vault for passports, Aadhaar, PAN, insurance policies, and renewal reminders.',
    keywords: ['document', 'vault', 'encrypted', 'passport', 'aadhaar', 'pan', 'license', 'insurance', 'expiry'],
    accent: 'violet',
    enabled: true,
    order: 14,
    sensitive: true,
    sourceModuleIds: ['document-vault'],
    quickAdd: { label: 'Add Vault Document', route: '/personal/vault/documents?new=1' },
    getSummary: () => delegateSummary('document-vault', 'Encrypted document vault ready'),
  },
  {
    id: 'notes-vault',
    title: 'Secure Notes & Numbers',
    section: 'personal',
    group: 'vault',
    subItems: [],
    icon: NotebookPen,
    route: '/personal/vault/notes',
    legacyRoutes: ['/personal/notes-vault'],
    description:
      'Store reference numbers, Wi-Fi codes, emergency contacts, medical notes, and PIN-protected sensitive records.',
    keywords: ['notes', 'numbers', 'vault', 'pin', 'passwords', 'reference', 'contacts', 'checklist', 'secure'],
    accent: 'indigo',
    enabled: true,
    order: 15,
    sensitive: true,
    sourceModuleIds: ['notes-vault'],
    quickAdd: { label: 'New Secure Note', route: '/personal/vault/notes?new=1' },
    getSummary: () => delegateSummary('notes-vault', 'No notes or numbers saved'),
  },

  // ===========================================================================
  // PERSONAL -> 6. LEARN & AI (/personal/learn-ai/*)
  // ===========================================================================
  {
    id: 'language-companion',
    title: 'Language Companion',
    section: 'personal',
    group: 'learn-ai',
    subItems: [],
    icon: Languages,
    route: '/personal/learn-ai/language-companion',
    legacyRoutes: ['/personal/language-companion'],
    description:
      'Practice vocabulary with 5-box Leitner spaced-repetition flashcards and AI-assisted grammar & conversation drills.',
    keywords: ['language', 'flashcards', 'leitner', 'vocabulary', 'grammar', 'learn', 'japanese', 'spanish', 'german'],
    accent: 'cyan',
    enabled: true,
    order: 16,
    sensitive: false,
    sourceModuleIds: ['language-companion'],
    quickAdd: { label: 'Add Flashcard', route: '/personal/learn-ai/language-companion?new=1' },
    getSummary: () => delegateSummary('language-companion', 'Leitner deck ready'),
  },
  {
    id: 'inbox-triage',
    title: 'Inbox Triage',
    section: 'personal',
    group: 'learn-ai',
    subItems: [],
    icon: MailCheck,
    route: '/personal/learn-ai/inbox-triage',
    legacyRoutes: ['/personal/inbox-triage'],
    description:
      'Classify incoming messages by Eisenhower urgency, extract action items, and draft concise replies with AI.',
    keywords: ['inbox', 'email', 'triage', 'reply', 'ai', 'tasks', 'follow-up', 'communication'],
    accent: 'blue',
    enabled: true,
    order: 17,
    sensitive: false,
    sourceModuleIds: ['inbox-triage'],
    quickAdd: { label: 'Triage Message', route: '/personal/learn-ai/inbox-triage?new=1' },
    getSummary: () => delegateSummary('inbox-triage', 'No messages queued'),
  },

  // ===========================================================================
  // PROFESSIONAL -> 7. NETWORK & SECURITY (/professional/network-security/*)
  // ===========================================================================
  {
    id: 'firewall-reviewer',
    title: 'Firewall Reviewer',
    section: 'professional',
    group: 'network-security',
    subItems: [],
    icon: ShieldAlert,
    route: '/professional/network-security/firewall-reviewer',
    legacyRoutes: ['/professional/firewall-reviewer'],
    description:
      'Audit iptables, AWS Security Groups, Cisco ACLs, and Palo Alto rules for 0.0.0.0/0 exposure and shadowed rules.',
    keywords: ['firewall', 'acl', 'iptables', 'security group', 'cidr', 'ports', 'cis', 'network', 'audit'],
    accent: 'rose',
    enabled: true,
    order: 18,
    sensitive: false,
    sourceModuleIds: ['firewall-reviewer'],
    quickAdd: { label: 'New Rule Audit', route: '/professional/network-security/firewall-reviewer?new=1' },
    getSummary: () => delegateSummary('firewall-reviewer', 'Firewall rule auditor ready'),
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
    description:
      'Live TLS/SSL certificate handshake inspector and WHOIS domain expiration monitor with 30/14/7-day alerts.',
    keywords: ['ssl', 'tls', 'certificate', 'domain', 'expiry', 'x509', 'dns', 'https', 'whois'],
    accent: 'emerald',
    enabled: true,
    order: 19,
    sensitive: false,
    sourceModuleIds: ['cert-domain-tracker'],
    quickAdd: { label: 'Track Endpoint', route: '/professional/network-security/cert-domain-tracker?new=1' },
    getSummary: () => delegateSummary('cert-domain-tracker', 'No endpoints monitored'),
  },
  {
    id: 'network-change-planner',
    title: 'Network Change Planner',
    section: 'professional',
    group: 'network-security',
    subItems: [],
    icon: GitBranch,
    route: '/professional/network-security/network-change-planner',
    legacyRoutes: ['/professional/network-change-planner'],
    description:
      'Build RFC/MOP change packages with pre-checks, blast-radius scoring, maintenance windows, and rollback verification.',
    keywords: ['network', 'change', 'mop', 'rfc', 'cab', 'rollback', 'bgp', 'vlan', 'maintenance'],
    accent: 'blue',
    enabled: true,
    order: 20,
    sensitive: false,
    sourceModuleIds: ['network-change-planner'],
    quickAdd: { label: 'New Change RFC', route: '/professional/network-security/network-change-planner?new=1' },
    getSummary: () => delegateSummary('network-change-planner', 'No change windows planned'),
  },
  {
    id: 'phishing-checker',
    title: 'Phishing & Link Checker',
    section: 'professional',
    group: 'network-security',
    subItems: [],
    icon: Fish,
    route: '/professional/network-security/phishing-checker',
    legacyRoutes: ['/professional/phishing-checker'],
    description:
      'Analyze suspicious URLs, punycode homographs, redirect chains, and raw email headers (SPF/DKIM/DMARC).',
    keywords: ['phishing', 'url', 'punycode', 'homograph', 'spf', 'dkim', 'dmarc', 'soc', 'threat'],
    accent: 'amber',
    enabled: true,
    order: 21,
    sensitive: false,
    sourceModuleIds: ['phishing-checker'],
    quickAdd: { label: 'Inspect URL', route: '/professional/network-security/phishing-checker?new=1' },
    getSummary: () => delegateSummary('phishing-checker', 'URL & header inspector ready'),
  },
  {
    id: 'secrets-scanner',
    title: 'Secrets Scanner',
    section: 'professional',
    group: 'network-security',
    subItems: [],
    icon: KeyRound,
    route: '/professional/network-security/secrets-scanner',
    legacyRoutes: ['/professional/secrets-scanner'],
    description:
      '100% client-side regex + Shannon entropy scanner for leaked AWS keys, JWTs, GitHub PATs, and private keys.',
    keywords: ['secrets', 'scanner', 'api key', 'token', 'jwt', 'aws', 'leak', 'entropy', 'devsecops'],
    accent: 'rose',
    enabled: true,
    order: 22,
    sensitive: true,
    sourceModuleIds: ['secrets-scanner'],
    quickAdd: { label: 'Scan Snippet', route: '/professional/network-security/secrets-scanner?new=1' },
    getSummary: () => delegateSummary('secrets-scanner', 'Zero-egress secret scanner ready'),
  },
  {
    id: 'config-log-analyzer',
    title: 'Config & Log Analyzer',
    section: 'professional',
    group: 'network-security',
    subItems: [],
    icon: TerminalSquare,
    route: '/professional/network-security/config-log-analyzer',
    legacyRoutes: ['/professional/config-log-analyzer'],
    description:
      'Parse syslog, Nginx, sshd, and router logs to pinpoint brute-force spikes, 5xx bursts, and config regressions.',
    keywords: ['logs', 'syslog', 'nginx', 'config', 'analyzer', 'error', 'grep', 'siem', 'troubleshooting'],
    accent: 'cyan',
    enabled: true,
    order: 23,
    sensitive: false,
    sourceModuleIds: ['config-log-analyzer'],
    quickAdd: { label: 'Analyze Logs', route: '/professional/network-security/config-log-analyzer?new=1' },
    getSummary: () => delegateSummary('config-log-analyzer', 'Log & config parser ready'),
  },

  // ===========================================================================
  // PROFESSIONAL -> 8. CLOUD & PLATFORM (/professional/cloud-platform/*)
  // ===========================================================================
  {
    id: 'iac-drift-cost',
    title: 'IaC Drift & Cost Guard',
    section: 'professional',
    group: 'cloud-platform',
    subItems: [],
    icon: CloudCog,
    route: '/professional/cloud-platform/iac-drift-cost',
    legacyRoutes: ['/professional/iac-drift-cost'],
    description:
      'Detect Terraform state drift against live cloud resources and estimate monthly FinOps cost impact.',
    keywords: ['terraform', 'iac', 'drift', 'finops', 'cloud', 'aws', 'gcp', 'cost', 'infrastructure'],
    accent: 'cyan',
    enabled: true,
    order: 24,
    sensitive: false,
    sourceModuleIds: ['iac-drift-cost'],
    quickAdd: { label: 'New Drift Check', route: '/professional/cloud-platform/iac-drift-cost?new=1' },
    getSummary: () => delegateSummary('iac-drift-cost', 'No Terraform plans evaluated'),
  },
  {
    id: 'runbook-assistant',
    title: 'Runbook Assistant',
    section: 'professional',
    group: 'cloud-platform',
    subItems: [],
    icon: BookOpenCheck,
    route: '/professional/cloud-platform/runbook-assistant',
    legacyRoutes: ['/professional/runbook-assistant'],
    description:
      'Execute parameterized SRE incident response playbooks with live step timestamps and post-mortem export.',
    keywords: ['runbook', 'sre', 'incident', 'oncall', 'playbook', 'postmortem', 'ops', 'troubleshooting'],
    accent: 'indigo',
    enabled: true,
    order: 25,
    sensitive: false,
    sourceModuleIds: ['runbook-assistant'],
    quickAdd: { label: 'New Runbook', route: '/professional/cloud-platform/runbook-assistant?new=1' },
    getSummary: () => delegateSummary('runbook-assistant', 'Incident runbooks ready'),
  },
  {
    id: 'dr-readiness',
    title: 'DR Readiness',
    section: 'professional',
    group: 'cloud-platform',
    subItems: [],
    icon: DatabaseBackup,
    route: '/professional/cloud-platform/dr-readiness',
    legacyRoutes: ['/professional/dr-readiness'],
    description:
      'Score disaster recovery tiers, track RTO vs RPO compliance across critical services, and log failover game days.',
    keywords: ['dr', 'disaster recovery', 'rto', 'rpo', 'backup', 'failover', 'bcp', 'resilience'],
    accent: 'teal',
    enabled: true,
    order: 26,
    sensitive: false,
    sourceModuleIds: ['dr-readiness'],
    quickAdd: { label: 'Log DR Drill', route: '/professional/cloud-platform/dr-readiness?new=1' },
    getSummary: () => delegateSummary('dr-readiness', 'DR scorecard ready'),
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
    description:
      'Monitor Proxmox nodes, NAS storage pools, Docker containers, UPS runtime, and self-hosted service health.',
    keywords: ['homelab', 'proxmox', 'docker', 'nas', 'server', 'self-hosted', 'kubernetes', 'ups'],
    accent: 'blue',
    enabled: true,
    order: 27,
    sensitive: false,
    sourceModuleIds: ['homelab-dashboard'],
    quickAdd: { label: 'Add Node / Service', route: '/professional/cloud-platform/homelab-dashboard?new=1' },
    getSummary: () => delegateSummary('homelab-dashboard', 'Homelab nodes monitored'),
  },

  // ===========================================================================
  // PROFESSIONAL -> 9. PRODUCTIVITY & AI (/professional/productivity-ai/*)
  // ===========================================================================
  {
    id: 'meeting-actions',
    title: 'Meeting-to-Action',
    section: 'professional',
    group: 'productivity-ai',
    subItems: [],
    icon: ListChecks,
    route: '/professional/productivity-ai/meeting-actions',
    legacyRoutes: ['/professional/meeting-actions'],
    description:
      'Convert raw meeting notes into structured owner/deadline action items, key decisions, and shareable MoM briefs.',
    keywords: ['meeting', 'minutes', 'mom', 'action items', 'notes', 'ai', 'tasks', 'decisions'],
    accent: 'violet',
    enabled: true,
    order: 28,
    sensitive: false,
    sourceModuleIds: ['meeting-actions'],
    quickAdd: { label: 'Extract Actions', route: '/professional/productivity-ai/meeting-actions?new=1' },
    getSummary: () => delegateSummary('meeting-actions', 'No open meeting actions'),
  },
  {
    id: 'cert-prep',
    title: 'Certification Prep',
    section: 'professional',
    group: 'productivity-ai',
    subItems: [],
    icon: GraduationCap,
    route: '/professional/productivity-ai/cert-prep',
    legacyRoutes: ['/professional/cert-prep'],
    description:
      'Master AWS, CISSP, CKA, and CCNP exam domains with domain confidence tracking, Leitner flashcards, and practice quizzes.',
    keywords: ['certification', 'aws', 'cissp', 'cka', 'ccnp', 'exam', 'study', 'flashcards', 'quiz'],
    accent: 'amber',
    enabled: true,
    order: 29,
    sensitive: false,
    sourceModuleIds: ['cert-prep'],
    quickAdd: { label: 'Add Study Card', route: '/professional/productivity-ai/cert-prep?new=1' },
    getSummary: () => delegateSummary('cert-prep', 'Certification tracker ready'),
  },

  // ===========================================================================
  // PROFESSIONAL -> 10. BUSINESS (/professional/business/*)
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
    description:
      'Generate GST-compliant tax invoices and quotations with HSN/SAC codes, CGST/SGST vs IGST split, and PDF print.',
    keywords: ['gst', 'invoice', 'quotation', 'billing', 'hsn', 'sac', 'cgst', 'sgst', 'igst', 'india'],
    accent: 'emerald',
    enabled: true,
    order: 30,
    sensitive: false,
    sourceModuleIds: ['gst-invoice'],
    quickAdd: { label: 'New GST Invoice', route: '/professional/business/gst-invoice?new=1' },
    getSummary: () => delegateSummary('gst-invoice', 'No invoices issued yet'),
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
    description:
      'Manage consulting slots, client bookings, conflict detection, fee collection status, and ICS calendar invites.',
    keywords: ['appointment', 'booking', 'calendar', 'client', 'schedule', 'consultation', 'slots'],
    accent: 'blue',
    enabled: true,
    order: 31,
    sensitive: false,
    sourceModuleIds: ['appointment-booking'],
    quickAdd: { label: 'Book Appointment', route: '/professional/business/appointment-booking?new=1' },
    getSummary: () => delegateSummary('appointment-booking', 'No upcoming appointments'),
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
    description:
      'Track warehouse SKUs, stock-in/stock-out ledger movements, reorder alerts, supplier contacts, and valuation.',
    keywords: ['inventory', 'sku', 'stock', 'warehouse', 'reorder', 'supplier', 'barcode', 'business'],
    accent: 'indigo',
    enabled: true,
    order: 32,
    sensitive: false,
    sourceModuleIds: ['inventory-tracker'],
    quickAdd: { label: 'Add SKU / Movement', route: '/professional/business/inventory-tracker?new=1' },
    getSummary: () => delegateSummary('inventory-tracker', 'No SKUs tracked'),
  },
];

export const REGISTRY_BY_ID: Record<string, RegistryEntry> = Object.fromEntries(
  REGISTRY.map((entry) => [entry.id, entry]),
);

/**
 * Hidden from the main module grid: Admin navigation items.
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
    description: 'Level 2 unlock code, site password hint, subnet lockout unlock, allowlist, sessions, and tokens.',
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
];

/**
 * Exact 301 redirect map from every legacy route to its canonical target route.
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
 * Resolves a legacy pathname (with optional trailing slash and query string) to its
 * canonical 301 target URL, preserving query parameters.
 */
export function resolveLegacyRedirect(pathname: string, search = ''): string | null {
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const target = LEGACY_ROUTE_REDIRECTS[normalized];
  if (!target) return null;
  if (!search) return target;
  const prefix = search.startsWith('?') ? search : `?${search}`;
  return `${target}${prefix}`;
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

/**
 * Resolves a RegistryEntry from either its ID, canonical route, sub-item route, or legacy route.
 */
export function findRegistryEntryByRouteOrId(idOrRoute: string): RegistryEntry | undefined {
  if (REGISTRY_BY_ID[idOrRoute]) {
    return REGISTRY_BY_ID[idOrRoute];
  }
  const cleanPath = idOrRoute.split('?')[0];
  return REGISTRY.find(
    (entry) =>
      entry.route === cleanPath ||
      entry.legacyRoutes.includes(cleanPath) ||
      entry.subItems.some((sub) => sub.route.split('?')[0] === cleanPath) ||
      entry.sourceModuleIds.includes(idOrRoute),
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
    const set = new Set(Array.isArray(list) ? list : []);
    for (const [modId, ov] of Object.entries(overrides)) {
      if (ov.enabled === false) set.add(modId);
      if (ov.enabled === true) set.delete(modId);
    }
    return set;
  } catch {
    return new Set();
  }
}

export async function setModuleEnabledState(moduleId: string, enabled: boolean): Promise<Set<string>> {
  const current = await getDisabledModuleIds();
  if (enabled) {
    current.delete(moduleId);
  } else {
    current.add(moduleId);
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
      description: 'Money, Home, Kitchen & Food, Wardrobe & Things, Encrypted Vault, and Learn & AI.',
      groups: allGroups.filter((g) => g.group.section === 'personal'),
    },
    {
      section: 'professional',
      title: 'Professional',
      description: 'Network & Security, Cloud & Platform, Productivity & AI, and Business operations.',
      groups: allGroups.filter((g) => g.group.section === 'professional'),
    },
  ];
}
