import { z } from 'zod';

export const NOTES_VAULT_SCHEMA_VERSION = 1;

export type NoteEntryType = 'word' | 'number' | 'list' | 'sentence' | 'mixed';

export type NoteColorLabel = 'none' | 'blue' | 'emerald' | 'amber' | 'violet' | 'rose' | 'cyan';

export type SentencePurpose = 'quote' | 'address' | 'message-template' | 'mantra' | 'other';

export interface WordPracticeState {
  box: 1 | 2 | 3 | 4 | 5;
  nextReviewAt: string; // ISO UTC timestamp
  lastReviewedAt?: string;
  correctCount: number;
  wrongCount: number;
}

export interface WordEntryData {
  term: string;
  meaning: string;
  language: string;
  exampleSentence: string;
  pronunciationNote: string;
  source: string;
  practice?: WordPracticeState;
}

export interface NumberEntryData {
  label: string;
  value: string;
  category: string;
  notes: string;
}

export interface NoteListItem {
  id: string;
  text: string;
  checked: boolean;
  note?: string;
}

export interface ListEntryData {
  ordered: boolean;
  items: NoteListItem[];
}

export interface SentenceEntryData {
  text: string;
  sourceOrAuthor: string;
  purpose: SentencePurpose;
}

export interface NotesEncryptedEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iter: 310000;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface SensitiveNotePayload {
  body: string;
  wordData?: WordEntryData;
  numberData?: NumberEntryData;
  listData?: ListEntryData;
  sentenceData?: SentenceEntryData;
}

export interface NoteEntry {
  id: string;
  type: NoteEntryType;
  title: string;
  body: string;
  tags: string[];
  category: string;
  colorLabel: NoteColorLabel;
  pinned: boolean;
  sensitive: boolean;
  sortOrder?: number;
  wordData?: WordEntryData;
  numberData?: NumberEntryData;
  listData?: ListEntryData;
  sentenceData?: SentenceEntryData;
  encryptedPayload?: NotesEncryptedEnvelope;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  deletedAt: string | null;
}

export interface NoteEntryDraft {
  type: NoteEntryType;
  title: string;
  body: string;
  tags: string[];
  category: string;
  colorLabel: NoteColorLabel;
  pinned: boolean;
  sensitive: boolean;
  sortOrder?: number;
  wordData?: WordEntryData;
  numberData?: NumberEntryData;
  listData?: ListEntryData;
  sentenceData?: SentenceEntryData;
}

// ---------------------------------------------------------------------------
// Zod Validation Schemas
// ---------------------------------------------------------------------------

export const noteEntryTypeSchema = z.enum(['word', 'number', 'list', 'sentence', 'mixed']);
export const noteColorLabelSchema = z.enum(['none', 'blue', 'emerald', 'amber', 'violet', 'rose', 'cyan']);
export const sentencePurposeSchema = z.enum(['quote', 'address', 'message-template', 'mantra', 'other']);

export const noteListItemSchema = z.object({
  id: z.string().min(1),
  text: z.string().trim().min(1, 'List item cannot be empty'),
  checked: z.boolean(),
  note: z.string().optional(),
});

export const wordDataSchema = z.object({
  term: z.string().trim().min(1, 'Term is required'),
  meaning: z.string().trim().min(1, 'Meaning or note is required'),
  language: z.string().trim().default(''),
  exampleSentence: z.string().trim().default(''),
  pronunciationNote: z.string().trim().default(''),
  source: z.string().trim().default(''),
  practice: z
    .object({
      box: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
      nextReviewAt: z.string(),
      lastReviewedAt: z.string().optional(),
      correctCount: z.number().int().min(0),
      wrongCount: z.number().int().min(0),
    })
    .optional(),
});

export const numberDataSchema = z.object({
  label: z.string().trim().min(1, 'Label is required'),
  value: z.string().trim().min(1, 'Number or code value is required'),
  category: z.string().trim().default('General'),
  notes: z.string().trim().default(''),
});

export const listDataSchema = z.object({
  ordered: z.boolean().default(false),
  items: z.array(noteListItemSchema).min(1, 'Add at least one list item'),
});

export const sentenceDataSchema = z.object({
  text: z.string().trim().min(1, 'Sentence or snippet text is required'),
  sourceOrAuthor: z.string().trim().default(''),
  purpose: sentencePurposeSchema.default('quote'),
});

export const noteDraftSchema = z
  .object({
    type: noteEntryTypeSchema,
    title: z.string().trim().min(1, 'Title is required').max(200, 'Title is too long'),
    body: z.string().default(''),
    tags: z.array(z.string().trim().min(1)).default([]),
    category: z.string().trim().default('General'),
    colorLabel: noteColorLabelSchema.default('none'),
    pinned: z.boolean().default(false),
    sensitive: z.boolean().default(false),
    sortOrder: z.number().optional(),
    wordData: wordDataSchema.optional(),
    numberData: numberDataSchema.optional(),
    listData: listDataSchema.optional(),
    sentenceData: sentenceDataSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.type === 'word') {
      if (!val.wordData?.term?.trim()) {
        ctx.addIssue({ code: 'custom', path: ['wordData', 'term'], message: 'Word / term is required.' });
      }
      if (!val.wordData?.meaning?.trim()) {
        ctx.addIssue({ code: 'custom', path: ['wordData', 'meaning'], message: 'Meaning or note is required.' });
      }
    } else if (val.type === 'number') {
      if (!val.numberData?.value?.trim()) {
        ctx.addIssue({ code: 'custom', path: ['numberData', 'value'], message: 'Number / code value is required.' });
      }
    } else if (val.type === 'list') {
      if (!val.listData?.items?.length) {
        ctx.addIssue({ code: 'custom', path: ['listData', 'items'], message: 'Add at least one list item.' });
      }
    } else if (val.type === 'sentence') {
      if (!val.sentenceData?.text?.trim()) {
        ctx.addIssue({ code: 'custom', path: ['sentenceData', 'text'], message: 'Snippet text is required.' });
      }
    }
  });

export const notesEncryptedEnvelopeSchema = z.object({
  v: z.literal(1),
  alg: z.literal('AES-256-GCM'),
  kdf: z.literal('PBKDF2-SHA256'),
  iter: z.literal(310000),
  salt: z.string().min(1),
  iv: z.string().min(1),
  ciphertext: z.string().min(1),
});

export const storedNoteEntrySchema = z.object({
  id: z.string().min(1),
  type: noteEntryTypeSchema,
  title: z.string(),
  body: z.string(),
  tags: z.array(z.string()),
  category: z.string(),
  colorLabel: noteColorLabelSchema,
  pinned: z.boolean(),
  sensitive: z.boolean(),
  sortOrder: z.number().optional(),
  wordData: wordDataSchema.optional(),
  numberData: z
    .object({
      label: z.string(),
      value: z.string(),
      category: z.string(),
      notes: z.string(),
    })
    .optional(),
  listData: z
    .object({
      ordered: z.boolean(),
      items: z.array(
        z.object({
          id: z.string(),
          text: z.string(),
          checked: z.boolean(),
          note: z.string().optional(),
        }),
      ),
    })
    .optional(),
  sentenceData: z
    .object({
      text: z.string(),
      sourceOrAuthor: z.string(),
      purpose: sentencePurposeSchema,
    })
    .optional(),
  encryptedPayload: notesEncryptedEnvelopeSchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archived: z.boolean(),
  deletedAt: z.string().nullable(),
});

// ---------------------------------------------------------------------------
// Constants, Colour Tokens, Templates & One-Tap Examples
// ---------------------------------------------------------------------------

export const NOTE_TYPE_META: Record<
  NoteEntryType,
  { label: string; plural: string; shortHint: string }
> = {
  word: { label: 'Word', plural: 'Words', shortHint: 'Vocabulary, meaning & pronunciation' },
  number: { label: 'Number', plural: 'Numbers', shortHint: 'IDs, policy numbers, masked codes' },
  list: { label: 'List', plural: 'Lists', shortHint: 'Checkable ordered or unordered lists' },
  sentence: { label: 'Sentence', plural: 'Sentences', shortHint: 'Quotes, addresses, templates, mantras' },
  mixed: { label: 'Mixed Note', plural: 'Mixed Notes', shortHint: 'Free-form markdown notes' },
};

export const SENTENCE_PURPOSE_LABELS: Record<SentencePurpose, string> = {
  quote: 'Quote',
  address: 'Address',
  'message-template': 'Message template',
  mantra: 'Mantra',
  other: 'Snippet',
};

export const NOTE_COLOR_META: Record<
  NoteColorLabel,
  { label: string; dotClass: string; surfaceTint: string }
> = {
  none: { label: 'Default', dotClass: 'bg-slate-400', surfaceTint: '' },
  blue: { label: 'Blue', dotClass: 'bg-blue-600 dark:bg-blue-400', surfaceTint: 'bg-blue-500/[0.04]' },
  emerald: { label: 'Emerald', dotClass: 'bg-emerald-600 dark:bg-emerald-400', surfaceTint: 'bg-emerald-500/[0.04]' },
  amber: { label: 'Amber', dotClass: 'bg-amber-600 dark:bg-amber-400', surfaceTint: 'bg-amber-500/[0.04]' },
  violet: { label: 'Violet', dotClass: 'bg-violet-600 dark:bg-violet-400', surfaceTint: 'bg-violet-500/[0.04]' },
  rose: { label: 'Rose', dotClass: 'bg-rose-600 dark:bg-rose-400', surfaceTint: 'bg-rose-500/[0.04]' },
  cyan: { label: 'Cyan', dotClass: 'bg-cyan-600 dark:bg-cyan-400', surfaceTint: 'bg-cyan-500/[0.04]' },
};

export interface ListTemplate {
  id: string;
  name: string;
  ordered: boolean;
  items: string[];
}

export const LIST_TEMPLATES: ListTemplate[] = [
  {
    id: 'packing',
    name: 'Packing List',
    ordered: false,
    items: [
      'Passport / Aadhaar & boarding pass',
      'Phone charger, USB-C cable & power bank',
      'Medications & basic first-aid kit',
      'Spare clothes, socks & jacket',
      'Headphones & laptop adapter',
    ],
  },
  {
    id: 'todo',
    name: 'To-Do Checklist',
    ordered: true,
    items: [
      'Top priority task for today',
      'Follow up on pending emails / calls',
      'Review upcoming bills or renewals',
    ],
  },
  {
    id: 'ideas',
    name: 'Ideas Backlog',
    ordered: false,
    items: [
      'Weekend home improvement idea',
      'Book or article to read next',
      'Automation script worth prototyping',
    ],
  },
];

export const DEFAULT_CATEGORIES = ['General', 'Personal', 'Identity & Docs', 'Finance', 'Travel', 'Learning', 'Work'];

export function createSampleEntries(): NoteEntryDraft[] {
  return [
    {
      type: 'word',
      title: 'Abhiman (অভিমান)',
      body: 'Affectionate sulking or hurt pride reserved only for people you deeply love.',
      tags: ['bengali', 'vocabulary'],
      category: 'Learning',
      colorLabel: 'violet',
      pinned: false,
      sensitive: false,
      wordData: {
        term: 'Abhiman (অভিমান)',
        meaning: 'Affectionate sulking or tender hurt felt only toward someone you love deeply.',
        language: 'Bengali',
        exampleSentence: 'Amar opor abhiman kore theko na.',
        pronunciationNote: 'oh-bhee-mahn',
        source: 'Everyday Bengali',
      },
    },
    {
      type: 'number',
      title: 'Society Gate Intercom',
      body: 'Main security desk extension for delivery verification.',
      tags: ['home', 'intercom'],
      category: 'Personal',
      colorLabel: 'blue',
      pinned: true,
      sensitive: false,
      numberData: {
        label: 'Society Gate Intercom',
        value: '044-2981-4402',
        category: 'Home',
        notes: 'Ask for Tower B desk',
      },
    },
    {
      type: 'list',
      title: 'Domestic Flight Packing List',
      body: '',
      tags: ['travel', 'packing'],
      category: 'Travel',
      colorLabel: 'emerald',
      pinned: false,
      sensitive: false,
      listData: {
        ordered: false,
        items: [
          { id: 's-1', text: 'Original Govt ID (Aadhaar / DL)', checked: true },
          { id: 's-2', text: '65W GaN charger & USB-C cable', checked: false },
          { id: 's-3', text: 'Noise-cancelling earbuds', checked: false, note: 'Check battery' },
        ],
      },
    },
    {
      type: 'sentence',
      title: 'Home Delivery Address',
      body: '',
      tags: ['address', 'delivery'],
      category: 'Personal',
      colorLabel: 'amber',
      pinned: true,
      sensitive: false,
      sentenceData: {
        text: '**Flat 402, Oakwood Residency**, Sector 14\nNear City Metro Gate 2, Bengaluru — 560102',
        sourceOrAuthor: 'Home',
        purpose: 'address',
      },
    },
  ];
}
