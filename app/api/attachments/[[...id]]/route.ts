import crypto from 'node:crypto';
import { put } from '@vercel/blob';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { executeSql } from '../../../../src/db/index';
import { ensureDatabaseMigrated } from '../../../../src/db/migrate';
import { buildApiError } from '../../../../src/db/validation';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import {
  isModuleSensitiveOnServer,
  verifyLevel2Access,
  writeDatabaseAuditLog,
} from '../../../../src/lib/auth-server';
import { getSessionSigningSecret } from '../../../../src/lib/auth-token';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SIGNED_URL_TTL_SECONDS = 300; // 5-minute short-lived signed access
const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024; // 4 MB per attachment (Vercel Blob Hobby free tier: 1 GB total storage)

const AttachmentUploadSchema = z.object({
  moduleId: z.string().trim().min(1).max(64),
  recordId: z.string().uuid().optional().nullable(),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(120).default('application/octet-stream'),
  payloadBase64: z.string().min(1),
  isClientEncrypted: z.boolean().default(false),
  encryptionIv: z.string().optional().nullable(),
  encryptionSalt: z.string().optional().nullable(),
  kdfIterations: z.number().int().min(100_000).default(310_000).optional(),
  tags: z.array(z.string()).default([]),
});

function signAttachmentAccess(attachmentId: string, expiresAtUnix: number): string {
  return crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(`attachment:${attachmentId}:${expiresAtUnix}`)
    .digest('base64url');
}

function verifyAttachmentSignature(
  attachmentId: string,
  expiresAtUnix: number,
  signature: string,
): boolean {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(expiresAtUnix) || expiresAtUnix < nowSec) return false;
  const expected = signAttachmentAccess(attachmentId, expiresAtUnix);
  if (expected.length !== signature.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}

export function buildSignedAttachmentUrl(attachmentId: string, ttlSeconds = SIGNED_URL_TTL_SECONDS): {
  url: string;
  expiresAt: string;
} {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = signAttachmentAccess(attachmentId, exp);
  return {
    url: `/api/attachments/${attachmentId}?exp=${exp}&sig=${encodeURIComponent(sig)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

type RouteContext = {
  params: Promise<{ id?: string[] }>;
};

export async function GET(request: NextRequest, context: RouteContext) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: false,
    routeKey: 'attachment-read',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const { ip, session } = guard;

  const { id: idParts = [] } = await context.params;
  const attachmentId = idParts[0];
  if (!attachmentId) {
    return NextResponse.json(
      buildApiError('INVALID_ID', 'Attachment ID is required.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await ensureDatabaseMigrated();
  const rowRes = await executeSql<{
    id: string;
    module_id: string;
    file_name: string;
    content_type: string;
    byte_size: number;
    storage_provider: string;
    blob_path: string;
    is_client_encrypted: boolean;
    encryption_iv: string | null;
    encryption_salt: string | null;
    kdf_iterations: number | null;
  }>(
    `select id, module_id, file_name, content_type, byte_size, storage_provider, blob_path,
            is_client_encrypted, encryption_iv, encryption_salt, kdf_iterations
     from file_attachments
     where id = $1::uuid and archived_at is null
     limit 1`,
    [attachmentId],
  );

  const row = rowRes.rows[0];
  if (!row) {
    return NextResponse.json(
      buildApiError('NOT_FOUND', 'Attachment not found.'),
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const isSensitiveAttachment = await isModuleSensitiveOnServer(row.module_id || 'document-vault');
  if (isSensitiveAttachment) {
    const level2 = await verifyLevel2Access(session.sid, { touchActivity: true });
    if (!level2.unlocked) {
      await writeDatabaseAuditLog({
        actor: 'user',
        action: 'level2.attachment_denied',
        target: row.id,
        meta: { moduleId: row.module_id, sessionId: session.sid },
        ip,
      });
      return NextResponse.json(
        {
          error: 'Sensitive module unlock code required for this attachment.',
          code: level2.expired ? 'SENSITIVE_UNLOCK_EXPIRED' : 'SENSITIVE_UNLOCK_REQUIRED',
          requiresLevel2: true,
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  // If ?tokenOnly=true is passed, issue a fresh short-lived signed access URL
  if (request.nextUrl.searchParams.get('tokenOnly') === 'true') {
    const signed = buildSignedAttachmentUrl(row.id);
    return NextResponse.json(
      {
        ok: true,
        id: row.id,
        fileName: row.file_name,
        contentType: row.content_type,
        isClientEncrypted: row.is_client_encrypted,
        encryptionIv: row.encryption_iv,
        encryptionSalt: row.encryption_salt,
        kdfIterations: row.kdf_iterations,
        signedUrl: signed.url,
        expiresAt: signed.expiresAt,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const sig = request.nextUrl.searchParams.get('sig') || '';
  const exp = Number(request.nextUrl.searchParams.get('exp') || '0');
  if (!sig || !verifyAttachmentSignature(row.id, exp, sig)) {
    return NextResponse.json(
      buildApiError('INVALID_SIGNED_URL', 'Signed attachment link has expired or is invalid.'),
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await writeDatabaseAuditLog({
    actor: session.role,
    action: isSensitiveAttachment ? 'level2.attachments.download' : 'attachments.download',
    target: row.id,
    meta: { moduleId: row.module_id, fileName: row.file_name, sessionId: session.sid },
    ip,
  });

  if (row.storage_provider === 'inline_encrypted' && row.blob_path.startsWith('inline:')) {
    const b64 = row.blob_path.slice('inline:'.length);
    const buf = Buffer.from(b64, 'base64');
    return new NextResponse(buf, {
      status: 200,
      headers: {
        'Content-Type': row.content_type,
        'Content-Disposition': `attachment; filename="${row.file_name.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
        'Cache-Control': 'private, no-store',
        'X-Client-Encrypted': String(row.is_client_encrypted),
        ...(row.encryption_iv ? { 'X-Encryption-IV': row.encryption_iv } : {}),
        ...(row.encryption_salt ? { 'X-Encryption-Salt': row.encryption_salt } : {}),
      },
    });
  }

  const blobToken =
    process.env.BLOB_READ_WRITE_TOKEN?.trim() ||
    process.env.BLOB_READ_WRITE_TOKEN_READ_WRITE_TOKEN?.trim() ||
    '';

  const upstream = await fetch(row.blob_path, {
    headers: blobToken ? { Authorization: `Bearer ${blobToken}` } : undefined,
  });
  if (!upstream.ok) {
    return NextResponse.json(
      buildApiError('STORAGE_UNAVAILABLE', 'Could not retrieve private attachment blob.'),
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const bytes = await upstream.arrayBuffer();
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      'Content-Type': row.content_type,
      'Content-Disposition': `attachment; filename="${row.file_name.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
      'X-Client-Encrypted': String(row.is_client_encrypted),
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 1,
    requireCsrf: true,
    routeKey: 'attachment-write',
    maxPerMinute: 25,
  });
  if (!guard.ok) return guard.response;

  const { ip, session } = guard;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      buildApiError('INVALID_JSON', 'Invalid JSON upload body.'),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = AttachmentUploadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      buildApiError(
        'VALIDATION_ERROR',
        'Invalid attachment payload.',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      ),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const data = parsed.data;
  const isSensitiveAttachment = await isModuleSensitiveOnServer(data.moduleId);
  if (isSensitiveAttachment) {
    const level2 = await verifyLevel2Access(session.sid, { touchActivity: true });
    if (!level2.unlocked) {
      await writeDatabaseAuditLog({
        actor: 'user',
        action: 'level2.attachment_upload_denied',
        target: data.moduleId,
        meta: { fileName: data.fileName, sessionId: session.sid },
        ip,
      });
      return NextResponse.json(
        {
          error: 'Sensitive module unlock code required before uploading sensitive attachments.',
          code: level2.expired ? 'SENSITIVE_UNLOCK_EXPIRED' : 'SENSITIVE_UNLOCK_REQUIRED',
          requiresLevel2: true,
        },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  if (
    isSensitiveAttachment &&
    (!data.isClientEncrypted || !data.encryptionIv || !data.encryptionSalt)
  ) {
    return NextResponse.json(
      buildApiError(
        'ENCRYPTION_REQUIRED',
        'Attachments for Level 2 sensitive modules must be client-side encrypted with AES-GCM before upload.',
      ),
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const buffer = Buffer.from(data.payloadBase64, 'base64');
  if (buffer.byteLength > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json(
      buildApiError('FILE_TOO_LARGE', 'Attachment exceeds 4 MB maximum size.'),
      { status: 413, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const checksum = crypto.createHash('sha256').update(buffer).digest('hex');
  let storageProvider: 'vercel_blob' | 'inline_encrypted' = 'inline_encrypted';
  let blobPath = `inline:${data.payloadBase64}`;

  const blobToken =
    process.env.BLOB_READ_WRITE_TOKEN?.trim() ||
    process.env.BLOB_READ_WRITE_TOKEN_READ_WRITE_TOKEN?.trim() ||
    '';

  if (blobToken) {
    const objectKey = `private/${data.moduleId}/${crypto.randomUUID()}-${data.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const storeIdOpt = process.env.BLOB_READ_WRITE_TOKEN_STORE_ID?.trim()
      ? { storeId: process.env.BLOB_READ_WRITE_TOKEN_STORE_ID.trim() }
      : {};
    let blob: { url: string };
    try {
      blob = await put(objectKey, buffer, {
        access: 'private' as unknown as 'public',
        addRandomSuffix: true,
        contentType: data.contentType,
        token: blobToken,
        ...storeIdOpt,
      });
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : 'Private blob upload failed.';
      const safeMessage = rawMessage.replace(/vercel_blob_[a-z0-9_]+/gi, '[redacted]');
      console.error('[attachments] Private blob upload failed:', safeMessage);
      await writeDatabaseAuditLog({
        actor: session.role,
        action: 'attachments.blob_upload_failed',
        target: data.moduleId,
        meta: { fileName: data.fileName, error: safeMessage, sessionId: session.sid },
        ip,
      });
      return NextResponse.json(
        buildApiError(
          'BLOB_UPLOAD_FAILED',
          'Private object storage upload failed; attachment was rejected without public fallback.',
        ),
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    storageProvider = 'vercel_blob';
    blobPath = blob.url;
  }

  await ensureDatabaseMigrated();
  const inserted = await executeSql<{ id: string }>(
    `insert into file_attachments (
       module_id, record_id, file_name, content_type, byte_size,
       storage_provider, blob_path, is_client_encrypted,
       encryption_iv, encryption_salt, kdf_iterations, checksum_sha256, tags
     ) values ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     returning id`,
    [
      data.moduleId,
      data.recordId ?? null,
      data.fileName,
      data.contentType,
      buffer.byteLength,
      storageProvider,
      blobPath,
      data.isClientEncrypted,
      data.encryptionIv ?? null,
      data.encryptionSalt ?? null,
      data.kdfIterations ?? 310000,
      checksum,
      data.tags,
    ],
  );

  const attachmentId = inserted.rows[0].id;
  const signed = buildSignedAttachmentUrl(attachmentId);

  await writeDatabaseAuditLog({
    actor: session.role,
    action: isSensitiveAttachment ? 'level2.attachments.create' : 'attachments.create',
    target: attachmentId,
    meta: {
      moduleId: data.moduleId,
      fileName: data.fileName,
      byteSize: buffer.byteLength,
      isClientEncrypted: data.isClientEncrypted,
      storageProvider,
      sessionId: session.sid,
    },
    ip,
  });

  return NextResponse.json(
    {
      ok: true,
      id: attachmentId,
      checksumSha256: checksum,
      storageProvider,
      signedUrl: signed.url,
      expiresAt: signed.expiresAt,
    },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
}
