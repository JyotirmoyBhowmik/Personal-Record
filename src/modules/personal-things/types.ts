import { z } from 'zod';
import {
  notesEncryptedEnvelopeSchema,
  type NotesEncryptedEnvelope,
} from '../notes-vault/types';

export const PERSONAL_THINGS_SCHEMA_VERSION = 1 as const;
export const PERSONAL_THINGS_BUNDLE_FORMAT = 'personal-record-personal-things' as const;

export const DEFAULT_PERSONAL_THING_CATEGORIES = [
  'Gadgets',
  'Wallet and cards',
  'Bags',
  'Documents and files',
  'Jewellery and watches',
  'Tools',
  'Books',
  'Hobby and sports',
  'Travel gear',
  'Health and grooming',
  'Valuables',
  'Other',
] as const;

export const PERSONAL_THING_CONDITIONS = [
  'New',
  'Excellent',
  'Good',
  'Fair',
  'Needs repair',
] as const;

export type PersonalThingCondition = (typeof PERSONAL_THING_CONDITIONS)[number];

export const PERSONAL_THING_STATUSES = [
  'In use',
  'Stored',
  'Lent out',
  'Borrowed',
  'Lost',
  'Sold',
  'Gifted',
  'Discarded',
] as const;

export type PersonalThingStatus = (typeof PERSONAL_THING_STATUSES)[number];

export const LEND_DIRECTIONS = ['lent-out', 'borrowed'] as const;
export type LendDirection = (typeof LEND_DIRECTIONS)[number];

export interface MaintenanceTask {
  id: string;
  title: string;
  intervalMonths: number;
  lastDoneDate?: string; // YYYY-MM-DD
  nextDueDate: string; // YYYY-MM-DD
  notes?: string;
}

export interface MaintenanceLog {
  id: string;
  taskId: string;
  title: string;
  date: string; // YYYY-MM-DD
  notes?: string;
}

export interface PersonalThing {
  id: string;
  name: string;
  category: string;
  brand?: string;
  model?: string;
  /** Cleared when serialSensitive is true and stored inside encryptedSerial instead */
  serialNumber?: string;
  serialSensitive: boolean;
  encryptedSerial?: NotesEncryptedEnvelope;
  purchaseDate?: string; // YYYY-MM-DD
  purchasePrice?: number; // INR
  purchasedFrom?: string;
  warrantyExpiry?: string; // YYYY-MM-DD
  invoiceAttachmentId?: string;
  currentLocation: string;
  condition: PersonalThingCondition;
  status: PersonalThingStatus;
  carryItem: boolean;
  photoIds: string[];
  maintenanceTasks: MaintenanceTask[];
  maintenanceLogs: MaintenanceLog[];
  notes?: string;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PersonalThingDraft {
  name: string;
  category: string;
  brand?: string;
  model?: string;
  serialNumber?: string;
  serialSensitive?: boolean;
  purchaseDate?: string;
  purchasePrice?: number;
  purchasedFrom?: string;
  warrantyExpiry?: string;
  currentLocation: string;
  condition?: PersonalThingCondition;
  status?: PersonalThingStatus;
  carryItem?: boolean;
  notes?: string;
  tags?: string[];
}

export interface LendRecord {
  id: string;
  thingId: string;
  direction: LendDirection;
  person: string;
  date: string; // YYYY-MM-DD
  expectedReturn?: string; // YYYY-MM-DD
  returnedOn: string | null; // YYYY-MM-DD | null
  notes?: string;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LendRecordDraft {
  thingId: string;
  direction: LendDirection;
  person: string;
  date: string;
  expectedReturn?: string;
  notes?: string;
  tags?: string[];
}

export interface CarryChecklistItem {
  id: string;
  kind: 'thing' | 'text';
  thingId?: string;
  label: string;
  checked: boolean;
}

export interface CarryChecklist {
  id: string;
  name: string;
  items: CarryChecklistItem[];
  lastResetAt?: string;
  notes?: string;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CarryChecklistDraft {
  name: string;
  items: CarryChecklistItem[];
  notes?: string;
  tags?: string[];
}

export interface PersonalThingWishlistItem {
  id: string;
  name: string;
  category: string;
  brand?: string;
  targetPrice?: number; // INR
  notes?: string;
  addedToShoppingAt?: string;
  tags: string[];
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PersonalThingWishlistDraft {
  name: string;
  category: string;
  brand?: string;
  targetPrice?: number;
  notes?: string;
  tags?: string[];
}

export interface PersonalThingAttachment {
  id: string;
  thingId: string;
  kind: 'photo' | 'invoice';
  fileName: string;
  mimeType: string;
  blob: Blob;
  sizeBytes: number;
  width?: number;
  height?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PersonalThingAttachmentManifestEntry {
  id: string;
  thingId: string;
  kind: 'photo' | 'invoice';
  fileName: string;
  archivePath: string;
  mimeType: string;
  width?: number;
  height?: number;
}

// ---------------------------------------------------------------------------
// Zod Validation Schemas
// ---------------------------------------------------------------------------

const optionalDateString = z
  .string()
  .trim()
  .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Use YYYY-MM-DD date format')
  .optional();

export const personalThingConditionSchema = z.enum(PERSONAL_THING_CONDITIONS);
export const personalThingStatusSchema = z.enum(PERSONAL_THING_STATUSES);
export const lendDirectionSchema = z.enum(LEND_DIRECTIONS);

export const maintenanceTaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1, 'Task title is required').max(140),
  intervalMonths: z.number().int().min(1).max(120),
  lastDoneDate: optionalDateString,
  nextDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Next due date must be YYYY-MM-DD'),
  notes: z.string().trim().max(300).optional(),
});

export const maintenanceLogSchema = z.object({
  id: z.string().min(1),
  taskId: z.string().min(1),
  title: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().optional(),
});

export const personalThingDraftSchema = z.object({
  name: z.string().trim().min(1, 'Item name is required').max(160, 'Item name is too long'),
  category: z.string().trim().min(1, 'Category is required').max(80),
  brand: z.string().trim().max(100).optional(),
  model: z.string().trim().max(120).optional(),
  serialNumber: z.string().trim().max(160).optional(),
  serialSensitive: z.boolean().default(false),
  purchaseDate: optionalDateString,
  purchasePrice: z.number().min(0, 'Price cannot be negative').max(100_000_000).optional(),
  purchasedFrom: z.string().trim().max(140).optional(),
  warrantyExpiry: optionalDateString,
  currentLocation: z
    .string()
    .trim()
    .min(1, 'Current location is required (e.g. Black bag, Study drawer 2)')
    .max(140),
  condition: personalThingConditionSchema.default('Good'),
  status: personalThingStatusSchema.default('In use'),
  carryItem: z.boolean().default(false),
  notes: z.string().trim().max(2000).optional(),
  tags: z.array(z.string().trim().min(1)).default([]),
});

export const storedPersonalThingSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  brand: z.string().optional(),
  model: z.string().optional(),
  serialNumber: z.string().optional(),
  serialSensitive: z.boolean(),
  encryptedSerial: notesEncryptedEnvelopeSchema.optional(),
  purchaseDate: z.string().optional(),
  purchasePrice: z.number().optional(),
  purchasedFrom: z.string().optional(),
  warrantyExpiry: z.string().optional(),
  invoiceAttachmentId: z.string().optional(),
  currentLocation: z.string(),
  condition: personalThingConditionSchema,
  status: personalThingStatusSchema,
  carryItem: z.boolean(),
  photoIds: z.array(z.string()),
  maintenanceTasks: z.array(maintenanceTaskSchema).default([]),
  maintenanceLogs: z.array(maintenanceLogSchema).default([]),
  notes: z.string().optional(),
  tags: z.array(z.string()),
  archived: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const lendRecordDraftSchema = z.object({
  thingId: z.string().min(1, 'Select an item'),
  direction: lendDirectionSchema,
  person: z.string().trim().min(1, 'Person name is required').max(120),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  expectedReturn: optionalDateString,
  notes: z.string().trim().max(500).optional(),
  tags: z.array(z.string().trim().min(1)).default([]),
});

export const storedLendRecordSchema = z.object({
  id: z.string().min(1),
  thingId: z.string().min(1),
  direction: lendDirectionSchema,
  person: z.string().min(1),
  date: z.string(),
  expectedReturn: z.string().optional(),
  returnedOn: z.string().nullable(),
  notes: z.string().optional(),
  tags: z.array(z.string()),
  archived: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const carryChecklistItemSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['thing', 'text']),
  thingId: z.string().optional(),
  label: z.string().trim().min(1, 'Checklist item text is required').max(160),
  checked: z.boolean(),
});

export const carryChecklistDraftSchema = z.object({
  name: z.string().trim().min(1, 'Checklist name is required').max(120),
  items: z.array(carryChecklistItemSchema).default([]),
  notes: z.string().trim().max(500).optional(),
  tags: z.array(z.string().trim().min(1)).default([]),
});

export const storedCarryChecklistSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  items: z.array(carryChecklistItemSchema),
  lastResetAt: z.string().optional(),
  notes: z.string().optional(),
  tags: z.array(z.string()),
  archived: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const personalThingWishlistDraftSchema = z.object({
  name: z.string().trim().min(1, 'Item name is required').max(160),
  category: z.string().trim().min(1).max(80).default('Gadgets'),
  brand: z.string().trim().max(100).optional(),
  targetPrice: z.number().min(0).max(100_000_000).optional(),
  notes: z.string().trim().max(500).optional(),
  tags: z.array(z.string().trim().min(1)).default([]),
});

export const storedPersonalThingWishlistSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string(),
  brand: z.string().optional(),
  targetPrice: z.number().optional(),
  notes: z.string().optional(),
  addedToShoppingAt: z.string().optional(),
  tags: z.array(z.string()),
  archived: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const attachmentManifestEntrySchema = z.object({
  id: z.string().min(1),
  thingId: z.string().min(1),
  kind: z.enum(['photo', 'invoice']),
  fileName: z.string().min(1),
  archivePath: z.string().min(1),
  mimeType: z.string().min(1),
  width: z.number().optional(),
  height: z.number().optional(),
});

export const STARTER_CHECKLIST_PRESETS: Array<{
  name: string;
  notes: string;
  items: string[];
}> = [
  {
    name: 'Office bag',
    notes: 'Daily commute & work essentials',
    items: [
      'Laptop & 65W USB-C charger',
      'Office ID card & access badge',
      'Noise-cancelling earbuds',
      'Power bank & USB-C cable',
      'Water bottle & notebook',
    ],
  },
  {
    name: 'Travel bag',
    notes: 'Flights & weekend trips',
    items: [
      'Aadhaar / Passport / Driving licence',
      'Universal travel adapter & cables',
      'Power bank (cabin bag only)',
      'Basic medicines & spectacles case',
      'Headphones & neck pillow',
    ],
  },
  {
    name: 'Gym bag',
    notes: 'Workout session checklist',
    items: [
      'Wireless earphones',
      'Small microfibre towel',
      'Shaker / water bottle',
      'Padlock for locker',
      'Deodorant & spare socks',
    ],
  },
];
