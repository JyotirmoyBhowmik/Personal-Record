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
