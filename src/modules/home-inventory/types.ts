import { z } from 'zod';
import type { NotesEncryptedEnvelope } from '../notes-vault/types';

export const HOME_INVENTORY_SCHEMA_VERSION = 1 as const;
export const HOME_INVENTORY_BUNDLE_FORMAT = 'personal-record-home-inventory' as const;

export const HOME_ROOM_TYPES = [
  'bedroom',
  'study',
  'drawing',
  'kitchen-link',
  'bathroom',
  'balcony',
  'storage',
  'custom',
] as const;

export type HomeRoomType = (typeof HOME_ROOM_TYPES)[number];

export const DEFAULT_HOME_CATEGORIES = [
  'Furniture',
  'Electronics',
  'Appliances',
  'Lighting',
  'Decor',
  'Bedding and linen',
  'Storage and organisers',
  'Tools and supplies',
  'Network and IT',
  'Other',
] as const;

export const HOME_ITEM_CONDITIONS = ['New', 'Good', 'Fair', 'Worn', 'Faulty'] as const;
export type HomeItemCondition = (typeof HOME_ITEM_CONDITIONS)[number];

export const HOME_ITEM_STATUSES = [
  'In use',
  'Stored',
  'Needs repair',
  'Replace soon',
  'Sold',
  'Discarded',
] as const;
export type HomeItemStatus = (typeof HOME_ITEM_STATUSES)[number];

export const STUDY_DEVICE_TYPES = [
  'Laptop',
  'Desktop',
  'Mini PC',
  'Monitor',
  'Keyboard and mouse',
  'Docking station',
  'Router',
  'Switch',
  'Modem or ONT',
  'Access point',
  'UPS',
  'Power strip',
  'NAS or external drive',
  'Printer',
  'Webcam',
  'Headset',
  'Raspberry Pi or SBC',
  'Cables and adapters',
  'Other',
] as const;
export type StudyDeviceType = (typeof STUDY_DEVICE_TYPES)[number];

export const COMPUTER_DEVICE_TYPES: readonly StudyDeviceType[] = [
  'Laptop',
  'Desktop',
  'Mini PC',
  'Raspberry Pi or SBC',
  'NAS or external drive',
];

export const NETWORK_DEVICE_TYPES: readonly StudyDeviceType[] = [
  'Router',
  'Switch',
  'Modem or ONT',
  'Access point',
];

export const POWER_SOURCE_DEVICE_TYPES: readonly StudyDeviceType[] = ['UPS', 'Power strip'];

export interface BaseHomeRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  tags: string[];
  archived: boolean;
}

export interface HomeZone {
  id: string;
  name: string;
  notes?: string;
}

export interface HomeRoom extends BaseHomeRecord {
  name: string;
  type: HomeRoomType;
  floor?: string;
  photoAttachmentId?: string;
  notes?: string;
  order: number;
  zones: HomeZone[];
  linkedModuleRoute?: string;
}

export interface BedroomItemDetails {
  subType?: 'bed-mattress' | 'wardrobe' | 'bedding' | 'ac-fan' | 'curtains' | 'lighting' | 'other';
  mattressSize?: string;
  replaceByDate?: string;
  wardrobeLocationLink?: string;
  beddingSetCount?: number;
  beddingLastWashed?: string;
  serviceIntervalDays?: number;
}

export interface DrawingRoomItemDetails {
  subType?: 'sofa-furniture' | 'tv-entertainment' | 'lighting' | 'decor' | 'guest-items' | 'ac-cooler' | 'other';
  screenSizeInches?: string;
  inputsUsed?: string;
  remotesAndStreaming?: string;
  serviceIntervalDays?: number;
}

export interface NetworkPortMapping {
  id: string;
  port: string;
  targetItemId?: string;
  targetLabel: string;
  notes?: string;
}

export interface ComputerDeviceDetails {
  hostname?: string;
  cpu?: string;
  ram?: string;
  storage?: string;
  gpu?: string;
  osVersion?: string;
  biosDriverNotes?: string;
  backupStatus?: 'Backed up' | 'Overdue' | 'Not configured';
  lastBackupDate?: string;
  diskEncryption?: 'Enabled' | 'Partial' | 'Disabled' | 'Unknown';
}

export interface NetworkGearDetails {
  role?: string;
  firmwareVersion?: string;
  lastFirmwareUpgrade?: string;
  lanIp?: string;
  managementUrl?: string;
  vlanOrSsid?: string;
  portMap: NetworkPortMapping[];
  ispName?: string;
  ispPlan?: string;
  supportNumber?: string;
  /** Optional direct link to a Notes Vault entry (never stores plaintext credentials here) */
  linkedNoteId?: string;
  /** Optional encrypted secure note using Notes Vault AES-256-GCM + PBKDF2 310k */
  encryptedSecureNote?: NotesEncryptedEnvelope;
}

export interface StudyItDetails {
  deviceType: StudyDeviceType;
  macAddress?: string;
  estimatedWatts?: number;
  /** Item ID of the UPS or Power strip feeding this device */
  powerSourceItemId?: string;
  /** Rated capacity in Watts when deviceType is UPS or Power strip */
  powerCapacityWatts?: number;
  computer?: ComputerDeviceDetails;
  network?: NetworkGearDetails;
}

export interface HomeItem extends BaseHomeRecord {
  roomId: string;
  zoneId?: string;
  name: string;
  category: string;
  brand?: string;
  model?: string;
  serialNumber?: string;
  quantity: number;
  condition: HomeItemCondition;
  purchaseDate?: string;
  purchasePrice?: number;
  warrantyExpiry?: string;
  invoiceAttachmentId?: string;
  photoIds: string[];
  manualUrl?: string;
  notes?: string;
  status: HomeItemStatus;
  bedroomDetails?: BedroomItemDetails;
  drawingDetails?: DrawingRoomItemDetails;
  itDetails?: StudyItDetails;
}

export interface MaintenanceCompletionEntry {
  date: string;
  notes?: string;
}

export interface HomeMaintenanceTask extends BaseHomeRecord {
  itemId: string;
  title: string;
  intervalDays: number;
  lastDone?: string;
  nextDue: string;
  notes?: string;
  history: MaintenanceCompletionEntry[];
}

export interface HomeMoveLog {
  id: string;
  itemId: string;
  itemName: string;
  fromRoomId: string;
  fromRoomName: string;
  fromZoneName?: string;
  toRoomId: string;
  toRoomName: string;
  toZoneName?: string;
  movedAt: string;
  notes?: string;
}

export interface HomeWishlistItem extends BaseHomeRecord {
  roomId: string;
  name: string;
  category: string;
  estimatedPrice?: number;
  notes?: string;
  addedToShoppingAt?: string;
}

export interface HomeAttachment {
  id: string;
  ownerId: string;
  ownerType: 'room' | 'item';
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

export interface HomeAttachmentManifestEntry {
  id: string;
  ownerId: string;
  ownerType: 'room' | 'item';
  kind: 'photo' | 'invoice';
  fileName: string;
  archivePath: string;
  mimeType: string;
  width?: number;
  height?: number;
}

export interface RoomChecklistAuditState {
  roomId: string;
  startedAt: string;
  statuses: Record<string, 'pending' | 'found' | 'missing'>;
}

export interface DefaultRoomTemplate {
  id: string;
  name: string;
  type: HomeRoomType;
  floor?: string;
  notes: string;
  order: number;
  linkedModuleRoute?: string;
  zones: Array<{ id: string; name: string }>;
}

export const DEFAULT_HOME_ROOMS: readonly DefaultRoomTemplate[] = [
  {
    id: 'room-bedroom',
    name: 'Bedroom',
    type: 'bedroom',
    notes: 'Bed & mattress, wardrobe link, bedding, AC/fan, curtains & lighting.',
    order: 0,
    zones: [
      { id: 'zone-bed-main', name: 'Bed & nightstands' },
      { id: 'zone-bed-wardrobe', name: 'Wardrobe / almirah' },
      { id: 'zone-bed-window', name: 'AC & window' },
    ],
  },
  {
    id: 'room-study',
    name: 'Study Room',
    type: 'study',
    notes: 'Computers, monitors, home network gear, UPS & power distribution.',
    order: 1,
    zones: [
      { id: 'zone-study-desk', name: 'Main desk' },
      { id: 'zone-study-rack', name: 'Network shelf / rack' },
      { id: 'zone-study-power', name: 'UPS & power strip' },
    ],
  },
  {
    id: 'room-drawing',
    name: 'Drawing Room',
    type: 'drawing',
    notes: 'Sofa, TV & entertainment, lighting, decor, guest items & AC/cooler.',
    order: 2,
    zones: [
      { id: 'zone-draw-seating', name: 'Sofa & seating' },
      { id: 'zone-draw-tv', name: 'TV unit' },
      { id: 'zone-draw-lighting', name: 'Lighting & decor' },
    ],
  },
  {
    id: 'room-kitchen',
    name: 'Kitchen',
    type: 'kitchen-link',
    notes: 'Managed in the Kitchen module — opens groceries, spices, utensils & LPG tracker.',
    order: 3,
    linkedModuleRoute: '/personal/kitchen',
    zones: [],
  },
  {
    id: 'room-bathroom',
    name: 'Bathroom',
    type: 'bathroom',
    notes: 'Geyser, exhaust fan, fixtures, mirrors & bath fittings.',
    order: 4,
    zones: [
      { id: 'zone-bath-vanity', name: 'Vanity & cabinet' },
      { id: 'zone-bath-fixtures', name: 'Geyser & fixtures' },
    ],
  },
  {
    id: 'room-balcony',
    name: 'Balcony',
    type: 'balcony',
    notes: 'Washing machine, drying rack, outdoor seating & plants.',
    order: 5,
    zones: [{ id: 'zone-balc-utility', name: 'Utility corner' }],
  },
  {
    id: 'room-storage',
    name: 'Storage',
    type: 'storage',
    notes: 'Loft, luggage, seasonal items, spare cables & household tools.',
    order: 6,
    zones: [
      { id: 'zone-stor-loft', name: 'Loft' },
      { id: 'zone-stor-rack', name: 'Storage rack' },
    ],
  },
];

// ---------------------------------------------------------------------------
// Zod Validation Schemas
// ---------------------------------------------------------------------------

const isoDateOptional = z
  .string()
  .trim()
  .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), {
    message: 'Use YYYY-MM-DD date format.',
  })
  .optional();

const encryptedEnvelopeSchema = z.object({
  v: z.literal(1),
  alg: z.literal('AES-256-GCM'),
  kdf: z.literal('PBKDF2-SHA256'),
  iter: z.literal(310000),
  salt: z.string().min(1),
  iv: z.string().min(1),
  ciphertext: z.string().min(1),
});

export const homeZoneSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, 'Zone name is required.').max(80),
  notes: z.string().trim().max(300).optional(),
});

export const homeRoomDraftSchema = z.object({
  name: z.string().trim().min(1, 'Room name is required.').max(80),
  type: z.enum(HOME_ROOM_TYPES).default('custom'),
  floor: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(500).optional(),
  order: z.number().int().min(0).optional(),
  zones: z.array(homeZoneSchema).default([]),
  linkedModuleRoute: z.string().trim().optional(),
  tags: z.array(z.string()).default([]),
});

export type HomeRoomDraft = z.infer<typeof homeRoomDraftSchema>;

export const networkPortMappingSchema = z.object({
  id: z.string().min(1),
  port: z.string().trim().min(1, 'Port label is required.').max(30),
  targetItemId: z.string().trim().optional(),
  targetLabel: z.string().trim().min(1, 'Connected device is required.').max(120),
  notes: z.string().trim().max(200).optional(),
});

export const bedroomDetailsSchema = z
  .object({
    subType: z
      .enum(['bed-mattress', 'wardrobe', 'bedding', 'ac-fan', 'curtains', 'lighting', 'other'])
      .optional(),
    mattressSize: z.string().trim().max(60).optional(),
    replaceByDate: isoDateOptional,
    wardrobeLocationLink: z.string().trim().max(120).optional(),
    beddingSetCount: z.number().int().min(0).max(100).optional(),
    beddingLastWashed: isoDateOptional,
    serviceIntervalDays: z.number().int().min(1).max(1825).optional(),
  })
  .optional();

export const drawingDetailsSchema = z
  .object({
    subType: z
      .enum(['sofa-furniture', 'tv-entertainment', 'lighting', 'decor', 'guest-items', 'ac-cooler', 'other'])
      .optional(),
    screenSizeInches: z.string().trim().max(40).optional(),
    inputsUsed: z.string().trim().max(200).optional(),
    remotesAndStreaming: z.string().trim().max(250).optional(),
    serviceIntervalDays: z.number().int().min(1).max(1825).optional(),
  })
  .optional();

export const studyItDetailsSchema = z
  .object({
    deviceType: z.enum(STUDY_DEVICE_TYPES),
    macAddress: z.string().trim().max(40).optional(),
    estimatedWatts: z.number().min(0).max(50000).optional(),
    powerSourceItemId: z.string().trim().optional(),
    powerCapacityWatts: z.number().min(0).max(50000).optional(),
    computer: z
      .object({
        hostname: z.string().trim().max(120).optional(),
        cpu: z.string().trim().max(120).optional(),
        ram: z.string().trim().max(80).optional(),
        storage: z.string().trim().max(120).optional(),
        gpu: z.string().trim().max(120).optional(),
        osVersion: z.string().trim().max(120).optional(),
        biosDriverNotes: z.string().trim().max(500).optional(),
        backupStatus: z.enum(['Backed up', 'Overdue', 'Not configured']).optional(),
        lastBackupDate: isoDateOptional,
        diskEncryption: z.enum(['Enabled', 'Partial', 'Disabled', 'Unknown']).optional(),
      })
      .optional(),
    network: z
      .object({
        role: z.string().trim().max(100).optional(),
        firmwareVersion: z.string().trim().max(100).optional(),
        lastFirmwareUpgrade: isoDateOptional,
        lanIp: z.string().trim().max(64).optional(),
        managementUrl: z.string().trim().max(250).optional(),
        vlanOrSsid: z.string().trim().max(160).optional(),
        portMap: z.array(networkPortMappingSchema).default([]),
        ispName: z.string().trim().max(100).optional(),
        ispPlan: z.string().trim().max(120).optional(),
        supportNumber: z.string().trim().max(60).optional(),
        linkedNoteId: z.string().trim().optional(),
        encryptedSecureNote: encryptedEnvelopeSchema.optional(),
      })
      .optional(),
  })
  .optional();

export const homeItemDraftSchema = z.object({
  roomId: z.string().trim().min(1, 'Room is required.'),
  zoneId: z.string().trim().optional(),
  name: z.string().trim().min(1, 'Item name is required.').max(140),
  category: z.string().trim().min(1, 'Category is required.').max(60),
  brand: z.string().trim().max(80).optional(),
  model: z.string().trim().max(100).optional(),
  serialNumber: z.string().trim().max(120).optional(),
  quantity: z.number().int().min(1, 'Quantity must be at least 1.').max(9999).default(1),
  condition: z.enum(HOME_ITEM_CONDITIONS).default('Good'),
  purchaseDate: isoDateOptional,
  purchasePrice: z
    .number()
    .min(0, 'Price cannot be negative.')
    .max(500_000_000)
    .optional(),
  warrantyExpiry: isoDateOptional,
  manualUrl: z
    .string()
    .trim()
    .max(400)
    .refine((v) => v === '' || /^https?:\/\//i.test(v), {
      message: 'Link must start with http:// or https://.',
    })
    .optional(),
  notes: z.string().trim().max(2000).optional(),
  status: z.enum(HOME_ITEM_STATUSES).default('In use'),
  tags: z.array(z.string()).default([]),
  bedroomDetails: bedroomDetailsSchema,
  drawingDetails: drawingDetailsSchema,
  itDetails: studyItDetailsSchema,
});

export type HomeItemDraft = z.infer<typeof homeItemDraftSchema>;

export const homeMaintenanceTaskDraftSchema = z.object({
  itemId: z.string().trim().min(1, 'Item is required.'),
  title: z.string().trim().min(1, 'Task title is required.').max(140),
  intervalDays: z.number().int().min(1, 'Interval must be at least 1 day.').max(3650),
  lastDone: isoDateOptional,
  nextDue: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Next due date must be YYYY-MM-DD.'),
  notes: z.string().trim().max(500).optional(),
  tags: z.array(z.string()).default([]),
});

export type HomeMaintenanceTaskDraft = z.infer<typeof homeMaintenanceTaskDraftSchema>;

export const homeWishlistDraftSchema = z.object({
  roomId: z.string().trim().min(1, 'Room is required.'),
  name: z.string().trim().min(1, 'Item name is required.').max(140),
  category: z.string().trim().min(1).max(60).default('Other'),
  estimatedPrice: z.number().min(0).max(500_000_000).optional(),
  notes: z.string().trim().max(500).optional(),
  tags: z.array(z.string()).default([]),
});

export type HomeWishlistDraft = z.infer<typeof homeWishlistDraftSchema>;

// Stored record schemas for JSON/ZIP bundle import validation
export const storedHomeRoomSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(HOME_ROOM_TYPES),
  floor: z.string().optional(),
  photoAttachmentId: z.string().optional(),
  notes: z.string().optional(),
  order: z.number().int().min(0),
  zones: z.array(homeZoneSchema).default([]),
  linkedModuleRoute: z.string().optional(),
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const storedHomeItemSchema = z.object({
  id: z.string().min(1),
  roomId: z.string().min(1),
  zoneId: z.string().optional(),
  name: z.string().min(1),
  category: z.string().min(1),
  brand: z.string().optional(),
  model: z.string().optional(),
  serialNumber: z.string().optional(),
  quantity: z.number().int().min(1).default(1),
  condition: z.enum(HOME_ITEM_CONDITIONS).default('Good'),
  purchaseDate: z.string().optional(),
  purchasePrice: z.number().optional(),
  warrantyExpiry: z.string().optional(),
  invoiceAttachmentId: z.string().optional(),
  photoIds: z.array(z.string()).default([]),
  manualUrl: z.string().optional(),
  notes: z.string().optional(),
  status: z.enum(HOME_ITEM_STATUSES).default('In use'),
  bedroomDetails: bedroomDetailsSchema,
  drawingDetails: drawingDetailsSchema,
  itDetails: studyItDetailsSchema,
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const storedHomeMaintenanceTaskSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  title: z.string().min(1),
  intervalDays: z.number().int().min(1),
  lastDone: z.string().optional(),
  nextDue: z.string().min(1),
  notes: z.string().optional(),
  history: z
    .array(z.object({ date: z.string(), notes: z.string().optional() }))
    .default([]),
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const storedHomeMoveLogSchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  itemName: z.string().min(1),
  fromRoomId: z.string().min(1),
  fromRoomName: z.string().min(1),
  fromZoneName: z.string().optional(),
  toRoomId: z.string().min(1),
  toRoomName: z.string().min(1),
  toZoneName: z.string().optional(),
  movedAt: z.string(),
  notes: z.string().optional(),
});

export const storedHomeWishlistSchema = z.object({
  id: z.string().min(1),
  roomId: z.string().min(1),
  name: z.string().min(1),
  category: z.string().default('Other'),
  estimatedPrice: z.number().optional(),
  notes: z.string().optional(),
  addedToShoppingAt: z.string().optional(),
  tags: z.array(z.string()).default([]),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const homeAttachmentManifestEntrySchema = z.object({
  id: z.string().min(1),
  ownerId: z.string().min(1),
  ownerType: z.enum(['room', 'item']),
  kind: z.enum(['photo', 'invoice']),
  fileName: z.string().min(1),
  archivePath: z.string().min(1),
  mimeType: z.string().min(1),
  width: z.number().optional(),
  height: z.number().optional(),
});
