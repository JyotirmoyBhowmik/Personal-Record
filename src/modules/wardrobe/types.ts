import { z } from 'zod';

export const WARDROBE_SCHEMA_VERSION = 1;

export const DEFAULT_WARDROBE_CATEGORIES = [
  'Shirt',
  'T-shirt',
  'Trousers',
  'Jeans',
  'Kurta',
  'Ethnic wear',
  'Jacket',
  'Sweater',
  'Innerwear',
  'Socks',
  'Footwear',
  'Belt',
  'Watch',
  'Accessories',
  'Sports',
  'Sleepwear',
  'Formal',
  'Other',
] as const;

export const WARDROBE_SEASONS = ['Summer', 'Monsoon', 'Winter', 'All'] as const;
export type WardrobeSeason = (typeof WARDROBE_SEASONS)[number];

export const WARDROBE_OCCASIONS = [
  'Office',
  'Casual',
  'Festive',
  'Wedding',
  'Travel',
  'Gym',
  'Home',
] as const;
export type WardrobeOccasion = (typeof WARDROBE_OCCASIONS)[number];

export const WARDROBE_STATUSES = [
  'In use',
  'In laundry',
  'Needs repair',
  'Stored',
  'Donated',
  'Discarded',
] as const;
export type WardrobeStatus = (typeof WARDROBE_STATUSES)[number];

export const IRON_TEMPERATURES = ['No iron', 'Low', 'Medium', 'High'] as const;
export type IronTemperature = (typeof IRON_TEMPERATURES)[number];

export const WARDROBE_PATTERNS = [
  'Solid',
  'Checked',
  'Striped',
  'Printed',
  'Textured',
  'Embroidered',
  'Floral',
  'Polka',
  'Other',
] as const;

export interface ColorSwatchOption {
  name: string;
  hex: string;
}

export const WARDROBE_COLOR_SWATCHES: readonly ColorSwatchOption[] = [
  { name: 'White', hex: '#F8FAFC' },
  { name: 'Ivory', hex: '#F3ECE0' },
  { name: 'Black', hex: '#18181B' },
  { name: 'Charcoal', hex: '#3F3F46' },
  { name: 'Grey', hex: '#94A3B8' },
  { name: 'Navy', hex: '#1E3A5F' },
  { name: 'Blue', hex: '#2563EB' },
  { name: 'Sky Blue', hex: '#38BDF8' },
  { name: 'Teal', hex: '#0D9488' },
  { name: 'Olive', hex: '#556B2F' },
  { name: 'Green', hex: '#15803D' },
  { name: 'Maroon', hex: '#7F1D1D' },
  { name: 'Red', hex: '#DC2626' },
  { name: 'Rust', hex: '#B45309' },
  { name: 'Mustard', hex: '#CA8A04' },
  { name: 'Beige', hex: '#D6C7AE' },
  { name: 'Brown', hex: '#78350F' },
  { name: 'Pink', hex: '#DB2777' },
  { name: 'Lavender', hex: '#7C3AED' },
  { name: 'Multicolour', hex: '#4F46E5' },
] as const;

export interface CareInstructions {
  wash: string;
  dryClean: boolean;
  ironTemp: IronTemperature;
  notes?: string;
}

export interface WardrobeItem {
  id: string;
  name: string;
  category: string;
  colorName: string;
  colorHex: string;
  pattern?: string;
  material?: string;
  brand?: string;
  size?: string;
  fitNote?: string;
  season: WardrobeSeason;
  occasions: WardrobeOccasion[];
  purchaseDate?: string;
  purchasePrice?: number;
  purchasedFrom?: string;
  careInstructions: CareInstructions;
  status: WardrobeStatus;
  statusNote?: string;
  statusChangedAt?: string;
  location?: string;
  photoId?: string;
  wearCount: number;
  lastWornAt: string | null;
  lastDryCleanedAt?: string | null;
  careReminderDate?: string;
  careReminderNote?: string;
  rating?: number;
  notes?: string;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Outfit {
  id: string;
  name: string;
  items: string[];
  occasion: WardrobeOccasion;
  season: WardrobeSeason;
  photoId?: string;
  wearCount: number;
  lastWornAt: string | null;
  notes?: string;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WearLog {
  id: string;
  itemId?: string;
  outfitId?: string;
  date: string; // ISO string or YYYY-MM-DD
  notes?: string;
  createdAt: string;
}

export interface WardrobeWishlistItem {
  id: string;
  name: string;
  category: string;
  colorName?: string;
  colorHex?: string;
  brand?: string;
  targetPrice?: number;
  notes?: string;
  addedToShoppingAt?: string;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WardrobePhotoRecord {
  id: string;
  ownerId: string;
  ownerType: 'item' | 'outfit';
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Zod Validation Schemas
// ---------------------------------------------------------------------------

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Enter a valid hex colour (e.g. #1E3A5F)');

export const careInstructionsSchema = z.object({
  wash: z.string().trim().max(120).optional().default('Machine wash cold'),
  dryClean: z.boolean().optional().default(false),
  ironTemp: z.enum(IRON_TEMPERATURES).optional().default('Medium'),
  notes: z.string().trim().max(240).optional().default(''),
});

export const wardrobeItemDraftSchema = z.object({
  name: z.string().trim().min(1, 'Item name is required').max(140),
  category: z.string().trim().min(1, 'Category is required').max(60),
  colorName: z.string().trim().min(1, 'Colour name is required').max(50),
  colorHex: hexColorSchema.default('#1E3A5F'),
  pattern: z.string().trim().max(50).optional().default('Solid'),
  material: z.string().trim().max(80).optional().default(''),
  brand: z.string().trim().max(80).optional().default(''),
  size: z.string().trim().max(30).optional().default(''),
  fitNote: z.string().trim().max(140).optional().default(''),
  season: z.enum(WARDROBE_SEASONS).optional().default('All'),
  occasions: z.array(z.enum(WARDROBE_OCCASIONS)).optional().default(['Casual']),
  purchaseDate: z.string().trim().max(30).optional().default(''),
  purchasePrice: z.number().min(0, 'Price cannot be negative').max(10_000_000).optional(),
  purchasedFrom: z.string().trim().max(100).optional().default(''),
  careInstructions: careInstructionsSchema.optional().default({
    wash: 'Machine wash cold',
    dryClean: false,
    ironTemp: 'Medium',
    notes: '',
  }),
  status: z.enum(WARDROBE_STATUSES).optional().default('In use'),
  statusNote: z.string().trim().max(240).optional().default(''),
  location: z.string().trim().max(100).optional().default(''),
  careReminderDate: z.string().trim().max(30).optional().default(''),
  careReminderNote: z.string().trim().max(200).optional().default(''),
  rating: z.number().int().min(1).max(5).optional(),
  notes: z.string().trim().max(1000).optional().default(''),
  tags: z.array(z.string().trim().max(40)).optional().default([]),
});

export type WardrobeItemDraft = z.input<typeof wardrobeItemDraftSchema>;

export const outfitDraftSchema = z.object({
  name: z.string().trim().min(1, 'Outfit name is required').max(120),
  items: z.array(z.string().min(1)).min(1, 'Select at least one wardrobe item'),
  occasion: z.enum(WARDROBE_OCCASIONS).optional().default('Casual'),
  season: z.enum(WARDROBE_SEASONS).optional().default('All'),
  notes: z.string().trim().max(600).optional().default(''),
  tags: z.array(z.string().trim().max(40)).optional().default([]),
});

export type OutfitDraft = z.input<typeof outfitDraftSchema>;

export const wardrobeWishlistDraftSchema = z.object({
  name: z.string().trim().min(1, 'Item name is required').max(140),
  category: z.string().trim().min(1).max(60).optional().default('Shirt'),
  colorName: z.string().trim().max(50).optional().default(''),
  colorHex: hexColorSchema.optional(),
  brand: z.string().trim().max(80).optional().default(''),
  targetPrice: z.number().min(0).max(10_000_000).optional(),
  notes: z.string().trim().max(500).optional().default(''),
  tags: z.array(z.string().trim().max(40)).optional().default([]),
});

export type WardrobeWishlistDraft = z.input<typeof wardrobeWishlistDraftSchema>;

export const storedWardrobeItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  colorName: z.string().min(1),
  colorHex: z.string().min(4),
  pattern: z.string().optional(),
  material: z.string().optional(),
  brand: z.string().optional(),
  size: z.string().optional(),
  fitNote: z.string().optional(),
  season: z.enum(WARDROBE_SEASONS),
  occasions: z.array(z.enum(WARDROBE_OCCASIONS)).default([]),
  purchaseDate: z.string().optional(),
  purchasePrice: z.number().min(0).optional(),
  purchasedFrom: z.string().optional(),
  careInstructions: careInstructionsSchema.default({
    wash: 'Machine wash cold',
    dryClean: false,
    ironTemp: 'Medium',
    notes: '',
  }),
  status: z.enum(WARDROBE_STATUSES),
  statusNote: z.string().optional(),
  statusChangedAt: z.string().optional(),
  location: z.string().optional(),
  photoId: z.string().optional(),
  wearCount: z.number().int().min(0).default(0),
  lastWornAt: z.string().nullable().default(null),
  lastDryCleanedAt: z.string().nullable().optional(),
  careReminderDate: z.string().optional(),
  careReminderNote: z.string().optional(),
  rating: z.number().int().min(1).max(5).optional(),
  notes: z.string().optional(),
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const storedOutfitSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  items: z.array(z.string()),
  occasion: z.enum(WARDROBE_OCCASIONS),
  season: z.enum(WARDROBE_SEASONS),
  photoId: z.string().optional(),
  wearCount: z.number().int().min(0).default(0),
  lastWornAt: z.string().nullable().default(null),
  notes: z.string().optional(),
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const storedWearLogSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().optional(),
  outfitId: z.string().optional(),
  date: z.string(),
  notes: z.string().optional(),
  createdAt: z.string(),
});

export const storedWardrobeWishlistSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  colorName: z.string().optional(),
  colorHex: z.string().optional(),
  brand: z.string().optional(),
  targetPrice: z.number().min(0).optional(),
  notes: z.string().optional(),
  addedToShoppingAt: z.string().optional(),
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});
