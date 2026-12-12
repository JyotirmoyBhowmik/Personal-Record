import { z } from 'zod';

export const SHOPPING_SCHEMA_VERSION = 1 as const;
export const QUICK_LIST_ID = 'quick-list' as const;

export const DEFAULT_SHOPPING_CATEGORIES = [
  'Vegetables and fruit',
  'Dairy',
  'Grocery',
  'Household',
  'Personal care',
  'Medicine',
  'Clothing',
  'Electronics',
  'Other',
] as const;

export const SHOPPING_UNITS = [
  'pcs',
  'kg',
  'g',
  'L',
  'ml',
  'pack',
  'dozen',
  'custom',
] as const;

export type ShoppingUnit = (typeof SHOPPING_UNITS)[number];
export type ShoppingPriority = 'low' | 'normal' | 'urgent';
export type ShoppingListStatus = 'active' | 'done' | 'archived';
export type ShoppingItemSource =
  | 'manual'
  | 'kitchen-low-stock'
  | 'wardrobe-wishlist'
  | 'home-wishlist'
  | 'relocation-move';

export type ShoppingListColor =
  | 'emerald'
  | 'blue'
  | 'amber'
  | 'violet'
  | 'rose'
  | 'teal'
  | 'slate';

export const LIST_COLOR_OPTIONS: {
  id: ShoppingListColor;
  label: string;
  swatchClass: string;
  textClass: string;
}[] = [
  { id: 'emerald', label: 'Emerald', swatchClass: 'bg-emerald-500', textClass: 'text-emerald-700 dark:text-emerald-400' },
  { id: 'blue', label: 'Blue', swatchClass: 'bg-blue-500', textClass: 'text-blue-700 dark:text-blue-400' },
  { id: 'amber', label: 'Amber', swatchClass: 'bg-amber-500', textClass: 'text-amber-700 dark:text-amber-400' },
  { id: 'violet', label: 'Violet', swatchClass: 'bg-violet-500', textClass: 'text-violet-700 dark:text-violet-400' },
  { id: 'rose', label: 'Rose', swatchClass: 'bg-rose-500', textClass: 'text-rose-700 dark:text-rose-400' },
  { id: 'teal', label: 'Teal', swatchClass: 'bg-teal-500', textClass: 'text-teal-700 dark:text-teal-400' },
  { id: 'slate', label: 'Slate', swatchClass: 'bg-slate-500', textClass: 'text-slate-700 dark:text-slate-300' },
];

export const SOURCE_LABELS: Record<ShoppingItemSource, string> = {
  manual: 'Manual',
  'kitchen-low-stock': 'From Kitchen (Low Stock)',
  'wardrobe-wishlist': 'From Wardrobe',
  'home-wishlist': 'From Home Inventory',
  'relocation-move': 'From Relocation Move',
};

// ---------------------------------------------------------------------------
// Interfaces (Extending BaseRecord conventions: id, createdAt, updatedAt, tags, archived)
// ---------------------------------------------------------------------------

export interface ShoppingList {
  id: string;
  name: string;
  store?: string;
  plannedDate?: string;
  color: ShoppingListColor;
  status: ShoppingListStatus;
  budget?: number; // INR, optional
  notes?: string;
  isQuickList?: boolean;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingItem {
  id: string;
  listId: string;
  name: string;
  quantity: number;
  unit: ShoppingUnit;
  customUnit?: string;
  category: string;
  estimatedPrice?: number; // INR per unit
  actualPrice?: number; // INR per unit
  priority: ShoppingPriority;
  brandPreference?: string;
  checked: boolean; // bought
  boughtAt?: string | null;
  notes?: string;
  source: ShoppingItemSource;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CataloguePricePoint {
  date: string; // ISO date
  price: number; // INR per unit
  store?: string;
}

export interface CatalogueItem {
  id: string;
  name: string;
  nameKey: string; // lowercase trimmed key for matching
  usualUnit: ShoppingUnit;
  customUnit?: string;
  category: string;
  lastPrice?: number; // INR per unit
  timesBought: number;
  priceHistory: CataloguePricePoint[];
  createdAt: string;
  updatedAt: string;
}

export interface CompletedTripItem {
  name: string;
  category: string;
  quantity: number;
  unit: string;
  estimatedPrice: number;
  actualPrice: number;
  lineTotal: number;
}

export interface ShoppingTrip {
  id: string;
  listId: string;
  listName: string;
  store?: string;
  budget?: number;
  estimatedTotal: number;
  actualTotal: number;
  itemCount: number;
  completedAt: string;
  items: CompletedTripItem[];
}

export interface WishlistPriceLog {
  date: string;
  price: number;
}

export interface WishlistItem {
  id: string;
  name: string;
  category: string;
  targetPrice?: number; // INR
  currentPrice?: number; // INR
  link?: string;
  brandPreference?: string;
  notes?: string;
  source: ShoppingItemSource;
  priceHistory: WishlistPriceLog[];
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Zod Validation Schemas
// ---------------------------------------------------------------------------

export const shoppingListColorSchema = z.enum([
  'emerald',
  'blue',
  'amber',
  'violet',
  'rose',
  'teal',
  'slate',
]);

export const shoppingUnitSchema = z.enum([
  'pcs',
  'kg',
  'g',
  'L',
  'ml',
  'pack',
  'dozen',
  'custom',
]);

export const shoppingPrioritySchema = z.enum(['low', 'normal', 'urgent']);

export const shoppingSourceSchema = z.enum([
  'manual',
  'kitchen-low-stock',
  'wardrobe-wishlist',
  'home-wishlist',
  'relocation-move',
]);

export const shoppingListDraftSchema = z.object({
  name: z.string().trim().min(1, 'List name is required').max(100),
  store: z.string().trim().max(80).optional().default(''),
  plannedDate: z.string().trim().max(32).optional().default(''),
  color: shoppingListColorSchema.default('emerald'),
  status: z.enum(['active', 'done', 'archived']).default('active'),
  budget: z
    .number()
    .finite()
    .nonnegative('Budget cannot be negative')
    .optional(),
  notes: z.string().trim().max(500).optional().default(''),
  tags: z.array(z.string()).optional().default([]),
});

export type ShoppingListDraft = z.input<typeof shoppingListDraftSchema>;

export const shoppingItemDraftSchema = z.object({
  listId: z.string().min(1, 'List is required'),
  name: z.string().trim().min(1, 'Item name is required').max(140),
  quantity: z.number().finite().positive('Quantity must be greater than 0'),
  unit: shoppingUnitSchema.default('pcs'),
  customUnit: z.string().trim().max(24).optional().default(''),
  category: z.string().trim().min(1, 'Category is required').max(60).default('Grocery'),
  estimatedPrice: z
    .number()
    .finite()
    .nonnegative('Price cannot be negative')
    .optional(),
  actualPrice: z
    .number()
    .finite()
    .nonnegative('Actual price cannot be negative')
    .optional(),
  priority: shoppingPrioritySchema.default('normal'),
  brandPreference: z.string().trim().max(80).optional().default(''),
  checked: z.boolean().optional().default(false),
  boughtAt: z.string().nullable().optional(),
  notes: z.string().trim().max(400).optional().default(''),
  source: shoppingSourceSchema.default('manual'),
  tags: z.array(z.string()).optional().default([]),
});

export type ShoppingItemDraft = z.input<typeof shoppingItemDraftSchema>;

export const wishlistItemDraftSchema = z.object({
  name: z.string().trim().min(1, 'Item name is required').max(140),
  category: z.string().trim().min(1).max(60).default('Other'),
  targetPrice: z.number().finite().nonnegative('Target price cannot be negative').optional(),
  currentPrice: z.number().finite().nonnegative('Current price cannot be negative').optional(),
  link: z
    .string()
    .trim()
    .max(500)
    .refine(
      (val) => !val || /^https?:\/\/.+/i.test(val),
      'Link must start with http:// or https://',
    )
    .optional()
    .default(''),
  brandPreference: z.string().trim().max(80).optional().default(''),
  notes: z.string().trim().max(500).optional().default(''),
  source: shoppingSourceSchema.default('manual'),
  tags: z.array(z.string()).optional().default([]),
});

export type WishlistItemDraft = z.input<typeof wishlistItemDraftSchema>;

// Full stored schemas (used by versioned backup & JSON import)
export const storedShoppingListSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  store: z.string().optional(),
  plannedDate: z.string().optional(),
  color: shoppingListColorSchema.catch('emerald'),
  status: z.enum(['active', 'done', 'archived']).catch('active'),
  budget: z.number().nonnegative().optional(),
  notes: z.string().optional(),
  isQuickList: z.boolean().optional(),
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const storedShoppingItemSchema = z.object({
  id: z.string().min(1),
  listId: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().positive(),
  unit: shoppingUnitSchema.catch('pcs'),
  customUnit: z.string().optional(),
  category: z.string().default('Grocery'),
  estimatedPrice: z.number().nonnegative().optional(),
  actualPrice: z.number().nonnegative().optional(),
  priority: shoppingPrioritySchema.catch('normal'),
  brandPreference: z.string().optional(),
  checked: z.boolean().default(false),
  boughtAt: z.string().nullable().optional(),
  notes: z.string().optional(),
  source: shoppingSourceSchema.catch('manual'),
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const storedCatalogueItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  nameKey: z.string().min(1),
  usualUnit: shoppingUnitSchema.catch('pcs'),
  customUnit: z.string().optional(),
  category: z.string().default('Grocery'),
  lastPrice: z.number().nonnegative().optional(),
  timesBought: z.number().int().nonnegative().default(1),
  priceHistory: z
    .array(
      z.object({
        date: z.string(),
        price: z.number().nonnegative(),
        store: z.string().optional(),
      }),
    )
    .default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const storedShoppingTripSchema = z.object({
  id: z.string().min(1),
  listId: z.string().min(1),
  listName: z.string(),
  store: z.string().optional(),
  budget: z.number().nonnegative().optional(),
  estimatedTotal: z.number().nonnegative(),
  actualTotal: z.number().nonnegative(),
  itemCount: z.number().int().nonnegative(),
  completedAt: z.string(),
  items: z
    .array(
      z.object({
        name: z.string(),
        category: z.string(),
        quantity: z.number(),
        unit: z.string(),
        estimatedPrice: z.number(),
        actualPrice: z.number(),
        lineTotal: z.number(),
      }),
    )
    .default([]),
});

export const storedWishlistItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().default('Other'),
  targetPrice: z.number().nonnegative().optional(),
  currentPrice: z.number().nonnegative().optional(),
  link: z.string().optional(),
  brandPreference: z.string().optional(),
  notes: z.string().optional(),
  source: shoppingSourceSchema.catch('manual'),
  priceHistory: z
    .array(z.object({ date: z.string(), price: z.number().nonnegative() }))
    .default([]),
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// ---------------------------------------------------------------------------
// Built-in Templates (India-friendly defaults in INR)
// ---------------------------------------------------------------------------

export interface ShoppingTemplateItem {
  name: string;
  quantity: number;
  unit: ShoppingUnit;
  category: string;
  estimatedPrice: number;
  priority?: ShoppingPriority;
  brandPreference?: string;
}

export interface ShoppingTemplate {
  id: string;
  name: string;
  description: string;
  store: string;
  budget: number;
  color: ShoppingListColor;
  items: ShoppingTemplateItem[];
}

export const SHOPPING_TEMPLATES: ShoppingTemplate[] = [
  {
    id: 'weekly-groceries',
    name: 'Weekly groceries',
    description: 'Fresh vegetables, dairy, bread, eggs, and everyday kitchen top-ups.',
    store: 'Local Market / Blinkit',
    budget: 2500,
    color: 'emerald',
    items: [
      { name: 'Onions', quantity: 2, unit: 'kg', category: 'Vegetables and fruit', estimatedPrice: 45 },
      { name: 'Tomatoes', quantity: 1, unit: 'kg', category: 'Vegetables and fruit', estimatedPrice: 50 },
      { name: 'Potatoes', quantity: 2, unit: 'kg', category: 'Vegetables and fruit', estimatedPrice: 35 },
      { name: 'Bananas', quantity: 1, unit: 'dozen', category: 'Vegetables and fruit', estimatedPrice: 70 },
      { name: 'Coriander & Green Chillies', quantity: 1, unit: 'pack', category: 'Vegetables and fruit', estimatedPrice: 30 },
      { name: 'Toned Milk', quantity: 4, unit: 'L', category: 'Dairy', estimatedPrice: 66, brandPreference: 'Amul / Mother Dairy' },
      { name: 'Fresh Curd (Dahi)', quantity: 2, unit: 'pack', category: 'Dairy', estimatedPrice: 45 },
      { name: 'Paneer', quantity: 2, unit: 'pack', category: 'Dairy', estimatedPrice: 95 },
      { name: 'Eggs', quantity: 1, unit: 'dozen', category: 'Grocery', estimatedPrice: 96 },
      { name: 'Whole Wheat Bread', quantity: 1, unit: 'pack', category: 'Grocery', estimatedPrice: 55 },
    ],
  },
  {
    id: 'monthly-essentials',
    name: 'Monthly essentials',
    description: 'Staples, cooking oil, dals, detergents, and personal care restock.',
    store: 'DMart / BigBasket',
    budget: 7500,
    color: 'blue',
    items: [
      { name: 'Whole Wheat Atta', quantity: 10, unit: 'kg', category: 'Grocery', estimatedPrice: 48, brandPreference: 'Aashirvaad' },
      { name: 'Basmati Rice', quantity: 5, unit: 'kg', category: 'Grocery', estimatedPrice: 115 },
      { name: 'Toor Dal', quantity: 2, unit: 'kg', category: 'Grocery', estimatedPrice: 175 },
      { name: 'Cold-Pressed Mustard Oil', quantity: 2, unit: 'L', category: 'Grocery', estimatedPrice: 190 },
      { name: 'Filter Coffee / Tea Powder', quantity: 1, unit: 'pack', category: 'Grocery', estimatedPrice: 280 },
      { name: 'Laundry Detergent Liquid', quantity: 2, unit: 'L', category: 'Household', estimatedPrice: 210 },
      { name: 'Dishwash Liquid', quantity: 1, unit: 'L', category: 'Household', estimatedPrice: 195 },
      { name: 'Floor Cleaner', quantity: 1, unit: 'L', category: 'Household', estimatedPrice: 185 },
      { name: 'Toothpaste', quantity: 2, unit: 'pcs', category: 'Personal care', estimatedPrice: 110 },
      { name: 'Bath Soap (Pack of 4)', quantity: 1, unit: 'pack', category: 'Personal care', estimatedPrice: 180 },
    ],
  },
  {
    id: 'festival-shopping',
    name: 'Festival shopping',
    description: 'Sweets, dry fruits, puja supplies, lights, and festive gifts.',
    store: 'Local Market',
    budget: 10000,
    color: 'amber',
    items: [
      { name: 'Assorted Dry Fruits Box', quantity: 2, unit: 'pack', category: 'Grocery', estimatedPrice: 650, priority: 'normal' },
      { name: 'Pure Cow Ghee', quantity: 1, unit: 'L', category: 'Dairy', estimatedPrice: 680, priority: 'urgent' },
      { name: 'Mithai / Fresh Sweets', quantity: 2, unit: 'kg', category: 'Grocery', estimatedPrice: 600, priority: 'urgent' },
      { name: 'Diyas & Cotton Wicks', quantity: 2, unit: 'pack', category: 'Household', estimatedPrice: 150 },
      { name: 'LED Fairy Lights', quantity: 3, unit: 'pcs', category: 'Electronics', estimatedPrice: 250 },
      { name: 'Festive Kurta / Attire', quantity: 1, unit: 'pcs', category: 'Clothing', estimatedPrice: 2200 },
      { name: 'Puja Flowers & Incense', quantity: 1, unit: 'pack', category: 'Other', estimatedPrice: 200 },
    ],
  },
];
