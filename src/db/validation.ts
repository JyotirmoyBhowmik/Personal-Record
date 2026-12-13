import { z } from 'zod';

/**
 * Standard API error response shape. Never exposes stack traces or internal SQL details.
 */
export interface StandardApiErrorShape {
  ok: false;
  error: {
    code: string;
    message: string;
    issues?: Array<{ path: string; message: string }>;
  };
}

export function formatZodIssues(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
): Array<{ path: string; message: string }> {
  return issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

export function buildApiError(
  code: string,
  message: string,
  issues?: Array<{ path: string; message: string }>,
): StandardApiErrorShape {
  return {
    ok: false,
    error: {
      code,
      message,
      ...(issues && issues.length > 0 ? { issues } : {}),
    },
  };
}

export const UuidOrSlugIdSchema = z
  .string()
  .trim()
  .min(1, 'Record ID is required')
  .max(128, 'Record ID is too long');

export const ListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().max(256).optional(),
  tag: z.string().trim().max(64).optional(),
  status: z.string().trim().max(64).optional(),
  includeArchived: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  sortBy: z.string().trim().max(64).optional(),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
});

/**
 * Validates any incoming create/update record payload with Zod while enforcing
 * encrypted ciphertext requirements on sensitive Vault/serial fields.
 */
export const RecordMutationSchema = z
  .record(z.string(), z.unknown())
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'Record payload cannot be empty.',
  });

export const VaultEncryptedRecordSchema = z
  .object({
    id: z.string().optional(),
    title: z.string().trim().min(1, 'Title is required').max(300),
    encrypted_payload: z.string().min(1).optional(),
    encryptedPayload: z.string().min(1).optional(),
    iv: z.string().min(8, 'AES-GCM IV is required'),
    salt: z.string().min(8, 'PBKDF2 salt is required'),
    kdf_iterations: z.number().int().min(100_000).default(310_000).optional(),
    kdfIterations: z.number().int().min(100_000).default(310_000).optional(),
  })
  .passthrough()
  .refine(
    (data) => Boolean(data.encrypted_payload || data.encryptedPayload),
    {
      message: 'Encrypted ciphertext payload is required for Vault records.',
      path: ['encrypted_payload'],
    },
  );

export const BulkImportPayloadSchema = z.object({
  mode: z.enum(['preview', 'commit']).default('preview'),
  strategy: z.enum(['skip_existing', 'update_existing']).default('skip_existing'),
  records: z.array(z.record(z.string(), z.unknown())).max(5000),
});

export const InsurancePolicySchema = z.object({
  policyType: z.enum(['life', 'term', 'term_life', 'health', 'motor', 'home', 'travel', 'other']).default('health'),
  insurer: z.string().trim().min(1).max(200),
  policyNumber: z.string().max(120).optional().nullable(),
  policyNumberEncrypted: z.record(z.string(), z.unknown()).optional().nullable(),
  holderName: z.string().max(200).optional().nullable(),
  sumAssured: z.coerce.number().min(0).default(0),
  premiumAmount: z.coerce.number().min(0).default(0),
  premiumFrequency: z.enum(['monthly', 'quarterly', 'annual', 'one_time']).default('annual'),
  startDate: z.string().optional().nullable(),
  renewalDate: z.string().optional().nullable(),
  nomineeName: z.string().max(200).optional().nullable(),
  agentContact: z.string().max(300).optional().nullable(),
  documentIds: z.array(z.string()).optional(),
  status: z.enum(['active', 'lapsed', 'expired', 'surrendered']).default('active'),
}).passthrough();

export const LoanImportRequestSchema = z.object({
  sourceApp: z.enum(['loanjb', 'udhaar']),
  format: z.enum(['json', 'csv']),
  mode: z.enum(['preview', 'commit']).default('preview'),
  rawContent: z.string().min(1).max(2_000_000),
  fieldMapping: z.record(z.string(), z.string()).optional(),
});

export const NetWorthSnapshotActionSchema = z.object({
  notes: z.string().max(500).optional(),
  snapshotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const KbSearchQuerySchema = z.object({
  q: z.string().trim().max(256).default(''),
  category: z.string().trim().max(120).optional(),
  tag: z.string().trim().max(64).optional(),
  templateKind: z.string().trim().max(32).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const ProjectCreateInvoiceSchema = z.object({
  projectId: z.string().uuid(),
  timeEntryIds: z.array(z.string().uuid()).min(1).max(500).optional(),
  sellerName: z.string().trim().min(1).max(200).default('Personal Record Consulting'),
  sellerGstin: z.string().trim().max(32).optional(),
  sellerStateCode: z.string().trim().max(4).default('27'),
  dueDays: z.coerce.number().int().min(0).max(180).default(15),
  notes: z.string().max(2000).optional(),
});

export const FinopsCostImportSchema = z.object({
  budgetId: z.string().uuid(),
  format: z.enum(['csv', 'json']),
  rawContent: z.string().min(1).max(2_000_000),
  dayOfMonth: z.coerce.number().int().min(1).max(31).optional(),
  daysInMonth: z.coerce.number().int().min(28).max(31).optional(),
});

const IsoDateNullableSchema = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format'), z.literal(''), z.null()])
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : null));

export const RelocationScenarioSchema = z.object({
  employer_change: z.boolean().default(false),
  legal_entity_change: z.boolean().default(false),
  household_size: z.coerce.number().int().min(1).max(20).default(1),
  has_children_school: z.boolean().default(false),
  has_elders: z.boolean().default(false),
  has_pets: z.boolean().default(false),
  owns_vehicle: z.boolean().default(false),
  owns_or_rents_old_home: z.enum(['rent', 'own', 'family']).default('rent'),
  destination_mode: z.enum(['company_housing', 'rent', 'own', 'temporary_first']).default('rent'),
  household_goods: z.enum(['full', 'partial', 'fresh_start']).default('partial'),
  company_relocation_policy: z.enum(['none', 'lump_sum', 'actuals']).default('none'),
});

export const RelocationAnchorsSchema = z.object({
  decision_on: IsoDateNullableSchema,
  notice_given_on: IsoDateNullableSchema,
  last_working_day: IsoDateNullableSchema,
  relieving_date: IsoDateNullableSchema,
  move_out_date: IsoDateNullableSchema,
  move_in_date: IsoDateNullableSchema,
  joining_date: IsoDateNullableSchema,
});

export const RelocationGeneratePlanSchema = z.object({
  action: z.literal('generate_plan'),
  title: z.string().trim().min(1, 'Plan title is required').max(200),
  status: z.enum(['planning', 'in_progress', 'done', 'archived']).default('planning'),
  origin_city: z.string().trim().max(120).default(''),
  origin_state: z.string().trim().max(120).default(''),
  dest_city: z.string().trim().max(120).default(''),
  dest_state: z.string().trim().max(120).default(''),
  scenario: RelocationScenarioSchema,
  anchors: RelocationAnchorsSchema.default({
    decision_on: null,
    notice_given_on: null,
    last_working_day: null,
    relieving_date: null,
    move_out_date: null,
    move_in_date: null,
    joining_date: null,
  }),
  budget_total: z.coerce.number().min(0).max(1_000_000_000).default(0),
  notes: z.string().max(4000).default(''),
});

export const RelocationRecomputeSchema = z.object({
  action: z.enum(['recompute_preview', 'recompute_apply']),
  planId: z.string().uuid(),
  anchors: RelocationAnchorsSchema,
  title: z.string().trim().min(1).max(200).optional(),
  origin_city: z.string().trim().max(120).optional(),
  origin_state: z.string().trim().max(120).optional(),
  dest_city: z.string().trim().max(120).optional(),
  dest_state: z.string().trim().max(120).optional(),
  budget_total: z.coerce.number().min(0).max(1_000_000_000).optional(),
  scenario: RelocationScenarioSchema.optional(),
  notes: z.string().max(4000).optional(),
});

export const RelocationCreateTaskSchema = z.object({
  action: z.literal('create_task'),
  planId: z.string().uuid(),
  phase: z.coerce.number().int().min(0).max(8),
  title: z.string().trim().min(1).max(300),
  why: z.string().max(2000).default(''),
  owner: z.enum(['me', 'family', 'hr', 'landlord', 'mover', 'other']).default('me'),
  due_date: IsoDateNullableSchema,
  due_anchor: z.string().max(64).nullable().optional(),
  due_offset_days: z.coerce.number().int().min(-365).max(730).default(0),
  risk_level: z.enum(['low', 'medium', 'high']).default('medium'),
  est_cost: z.coerce.number().min(0).default(0),
  depends_on: z.array(z.string().uuid()).max(50).default([]),
  notes: z.string().max(4000).default(''),
});

export const RelocationBulkStatusSchema = z.object({
  action: z.literal('bulk_status'),
  planId: z.string().uuid(),
  taskIds: z.array(z.string().uuid()).min(1).max(200),
  status: z.enum(['todo', 'doing', 'blocked', 'done', 'skipped']),
  blocked_reason: z.string().max(500).optional(),
  override_reason: z.string().max(500).optional(),
});

export const RelocationReorderTasksSchema = z.object({
  action: z.literal('reorder_tasks'),
  planId: z.string().uuid(),
  orderedTaskIds: z.array(z.string().uuid()).min(1).max(500),
});

export const RelocationCreateCostSchema = z.object({
  action: z.literal('create_cost'),
  planId: z.string().uuid(),
  category: z.string().trim().min(1).max(80).default('moving'),
  item: z.string().trim().min(1).max(240),
  estimate: z.coerce.number().min(0).default(0),
  actual: z.coerce.number().min(0).default(0),
  paid_on: IsoDateNullableSchema,
  who_pays: z.enum(['self', 'employer', 'shared']).default('self'),
  reimbursable: z.boolean().default(false),
  claim_status: z
    .enum(['not_applicable', 'draft', 'submitted', 'approved', 'reimbursed', 'rejected'])
    .default('not_applicable'),
  claim_deadline: IsoDateNullableSchema,
  reimbursed_on: IsoDateNullableSchema,
  receipt_ref: z.string().max(300).default(''),
  notes: z.string().max(2000).default(''),
});

export const RelocationImportBundleSchema = z.object({
  action: z.literal('import_bundle'),
  plan: z.record(z.string(), z.unknown()),
  tasks: z.array(z.record(z.string(), z.unknown())).max(1000).default([]),
  costs: z.array(z.record(z.string(), z.unknown())).max(1000).default([]),
});



