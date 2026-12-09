import { z } from 'zod';

export const KITCHEN_SCHEMA_VERSION = 1 as const;

export const DEFAULT_KITCHEN_CATEGORIES = [
  'Grains and pulses',
  'Flour and bakery',
  'Spices and masala',
  'Oils and ghee',
  'Sugar and salt',
  'Dairy',
  'Vegetables and fruit',
  'Snacks',
  'Beverages',
  'Cleaning supplies',
  'Gas and fuel',
  'Disposables',
  'Utensils and appliances',
  'Other',
] as const;

export const KITCHEN_STORAGE_LOCATIONS = [
  'shelf',
  'cabinet',
  'fridge',
  'freezer',
  'pantry',
] as const;

export type KitchenStorageLocation = (typeof KITCHEN_STORAGE_LOCATIONS)[number];

export const STORAGE_LOCATION_LABELS: Record<KitchenStorageLocation, string> = {
  shelf: 'Shelf',
  cabinet: 'Cabinet',
  fridge: 'Fridge',
  freezer: 'Freezer',
  pantry: 'Pantry',
};

export const KITCHEN_UNITS = [
  'kg',
  'g',
  'L',
  'ml',
  'pcs',
  'pack',
  'bottle',
  'jar',
  'dozen',
  'cylinder',
] as const;

export type KitchenItemType = 'consumable' | 'equipment';

export const EQUIPMENT_CONDITIONS = ['Good', 'Worn', 'Needs replacing'] as const;
export type EquipmentCondition = (typeof EQUIPMENT_CONDITIONS)[number];

export const KITCHEN_LOG_REASONS = [
  'purchased',
  'used',
  'wasted',
  'expired',
  'corrected',
] as const;
export type KitchenLogReason = (typeof KITCHEN_LOG_REASONS)[number];

export type KitchenStatus = 'OK' | 'Low' | 'Out' | 'Expiring' | 'Expired';

// ---------------------------------------------------------------------------
// Core Interfaces (BaseRecord: id, createdAt, updatedAt, tags, archived)
// ---------------------------------------------------------------------------

export interface KitchenItem {
  id: string;
  type: KitchenItemType;
  name: string;
  category: string;
  unit: string;
  currentQuantity: number;
  /** Baseline quantity at creation (or manual baseline reset) so baseline + sum(logs) === currentQuantity */
  baselineQuantity: number;
  minimumQuantity: number;
  typicalPurchaseQuantity: number;
  storageLocation: KitchenStorageLocation;
  brand?: string;
  preferredShop?: string;
  lastPrice?: number; // INR
  expiryDate?: string; // YYYY-MM-DD
  openedOn?: string; // YYYY-MM-DD
  perishable: boolean;
  notes?: string;
  // Equipment-specific fields (when type === 'equipment')
  condition?: EquipmentCondition;
  warrantyExpiry?: string; // YYYY-MM-DD
  // BaseRecord
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface KitchenLog {
  id: string;
  itemId: string;
  change: number; // + or -
  reason: KitchenLogReason;
  date: string; // ISO-8601
  price?: number; // INR (optional)
  note?: string;
}

export interface LpgCylinderEntry {
  id: string;
  changedDate: string; // YYYY-MM-DD
  price?: number; // INR
  provider?: string;
  cylinderWeightKg?: number;
  notes?: string;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecipeIngredient {
  name: string;
  quantity: number;
  unit: string;
  kitchenItemId?: string;
}

export interface KitchenRecipe {
  id: string;
  name: string;
  servings?: number;
  ingredients: RecipeIngredient[];
  notes?: string;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Zod Validation Schemas (Drafts & Stored Records)
// ---------------------------------------------------------------------------

export const kitchenItemDraftSchema = z.object({
  type: z.enum(['consumable', 'equipment']).optional().default('consumable'),
  name: z.string().trim().min(1, 'Item name is required').max(140),
  category: z.string().trim().min(1, 'Category is required').max(60),
  unit: z.string().trim().min(1, 'Unit is required').max(30).default('pcs'),
  currentQuantity: z.number().min(0, 'Quantity cannot be negative').max(1_000_000),
  minimumQuantity: z.number().min(0, 'Minimum quantity cannot be negative').max(1_000_000).default(1),
  typicalPurchaseQuantity: z
    .number()
    .positive('Typical purchase quantity must be greater than 0')
    .max(1_000_000)
    .default(1),
  storageLocation: z.enum(KITCHEN_STORAGE_LOCATIONS).default('pantry'),
  brand: z.string().trim().max(80).optional().default(''),
  preferredShop: z.string().trim().max(100).optional().default(''),
  lastPrice: z.number().min(0, 'Price cannot be negative').max(10_000_000).optional(),
  expiryDate: z.string().trim().max(30).optional().default(''),
  openedOn: z.string().trim().max(30).optional().default(''),
  perishable: z.boolean().optional().default(false),
  notes: z.string().trim().max(800).optional().default(''),
  condition: z.enum(EQUIPMENT_CONDITIONS).optional(),
  warrantyExpiry: z.string().trim().max(30).optional().default(''),
  tags: z.array(z.string().trim().max(40)).optional().default([]),
});

export type KitchenItemDraft = z.input<typeof kitchenItemDraftSchema>;

export const lpgEntryDraftSchema = z.object({
  changedDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date (YYYY-MM-DD)'),
  price: z.number().min(0, 'Price cannot be negative').max(100_000).optional(),
  provider: z.string().trim().max(60).optional().default(''),
  cylinderWeightKg: z.number().positive().max(100).optional().default(14.2),
  notes: z.string().trim().max(300).optional().default(''),
  tags: z.array(z.string().trim().max(40)).optional().default([]),
});

export type LpgEntryDraft = z.input<typeof lpgEntryDraftSchema>;

export const recipeIngredientSchema = z.object({
  name: z.string().trim().min(1, 'Ingredient name is required').max(100),
  quantity: z.number().positive('Quantity must be greater than 0').max(100_000),
  unit: z.string().trim().min(1, 'Unit is required').max(30),
  kitchenItemId: z.string().optional(),
});

export const kitchenRecipeDraftSchema = z.object({
  name: z.string().trim().min(1, 'Recipe name is required').max(120),
  servings: z.number().int().min(1).max(100).optional().default(2),
  ingredients: z.array(recipeIngredientSchema).min(1, 'Add at least one ingredient'),
  notes: z.string().trim().max(1000).optional().default(''),
  tags: z.array(z.string().trim().max(40)).optional().default([]),
});

export type KitchenRecipeDraft = z.input<typeof kitchenRecipeDraftSchema>;

// Stored schemas (for versioned JSON import & global backup validation)

export const storedKitchenItemSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['consumable', 'equipment']).optional().default('consumable'),
  name: z.string().min(1),
  category: z.string().min(1),
  unit: z.string().min(1),
  currentQuantity: z.number().min(0),
  baselineQuantity: z.number().min(0).optional(),
  minimumQuantity: z.number().min(0),
  typicalPurchaseQuantity: z.number().positive(),
  storageLocation: z.enum(KITCHEN_STORAGE_LOCATIONS),
  brand: z.string().optional(),
  preferredShop: z.string().optional(),
  lastPrice: z.number().min(0).optional(),
  expiryDate: z.string().optional(),
  openedOn: z.string().optional(),
  perishable: z.boolean().optional().default(false),
  notes: z.string().optional(),
  condition: z.enum(EQUIPMENT_CONDITIONS).optional(),
  warrantyExpiry: z.string().optional(),
  tags: z.array(z.string()).optional().default([]),
  archived: z.boolean().optional().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const storedKitchenLogSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  change: z.number(),
  reason: z.enum(KITCHEN_LOG_REASONS),
  date: z.string(),
  price: z.number().min(0).optional(),
  note: z.string().optional(),
});

export const storedLpgEntrySchema = z.object({
  id: z.string().min(1),
  changedDate: z.string().min(1),
  price: z.number().min(0).optional(),
  provider: z.string().optional(),
  cylinderWeightKg: z.number().positive().optional(),
  notes: z.string().optional(),
  tags: z.array(z.string()).optional().default([]),
  archived: z.boolean().optional().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const storedKitchenRecipeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  servings: z.number().int().positive().optional(),
  ingredients: z.array(recipeIngredientSchema),
  notes: z.string().optional(),
  tags: z.array(z.string()).optional().default([]),
  archived: z.boolean().optional().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});
