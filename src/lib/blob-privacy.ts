import crypto from 'node:crypto';
import { del as blobDel, put as blobPut } from '@vercel/blob';

export interface BlobPrivacyCheckResult {
  checked: boolean;
  isPrivate: boolean;
  status: 'passed' | 'failed' | 'unconfigured';
  httpStatus: number | null;
  probeDeleted: boolean;
  reason: string;
  checkedAt: string;
}

export interface BlobPrivacyCheckDeps {
  token?: string;
  storeId?: string;
  putFn?: typeof blobPut;
  delFn?: typeof blobDel;
  fetchFn?: typeof fetch;
}

export function resolveBlobTokenFromEnv(): string {
  return (
    process.env.BLOB_READ_WRITE_TOKEN?.trim() ||
    process.env.BLOB_READ_WRITE_TOKEN_READ_WRITE_TOKEN?.trim() ||
    ''
  );
}

/**
 * Proves that the configured Vercel Blob store is strictly private by:
 * 1. Uploading a tiny probe object with `access: 'private'`
 * 2. Fetching its returned URL with ZERO authentication headers
 * 3. Expecting a non-200 failure (401/403)
 * 4. Deleting the probe object unconditionally in `finally`
 */
export async function verifyBlobStorePrivacyServer(
  deps: BlobPrivacyCheckDeps = {},
): Promise<BlobPrivacyCheckResult> {
  return runBlobPrivacyProbe(deps);
}

export async function runBlobPrivacyProbe(
  deps: BlobPrivacyCheckDeps = {},
): Promise<BlobPrivacyCheckResult> {
  const checkedAt = new Date().toISOString();
  const token = (deps.token ?? resolveBlobTokenFromEnv()).trim();
  const storeId = (deps.storeId ?? process.env.BLOB_READ_WRITE_TOKEN_STORE_ID?.trim() ?? '').trim();

  if (!token) {
    return {
      checked: false,
      isPrivate: false,
      status: 'unconfigured',
      httpStatus: null,
      probeDeleted: false,
      reason: 'BLOB_READ_WRITE_TOKEN is not configured.',
      checkedAt,
    };
  }

  const putFn = deps.putFn ?? blobPut;
  const delFn = deps.delFn ?? blobDel;
  const fetchFn = deps.fetchFn ?? fetch;
  const probeKey = `__probes/privacy-check-${crypto.randomUUID()}.txt`;

  let uploadedUrl: string | null = null;
  let httpStatus: number | null = null;
  let probeDeleted = false;
  let result: Omit<BlobPrivacyCheckResult, 'probeDeleted'>;

  try {
    const uploaded = await putFn(probeKey, `privacy-probe:${checkedAt}`, {
      access: 'private' as unknown as 'public',
      addRandomSuffix: true,
      contentType: 'text/plain',
      token,
      ...(storeId ? { storeId } : {}),
    });
    uploadedUrl = uploaded.url;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    let unauthRes: Response;
    try {
      unauthRes = await fetchFn(uploadedUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    httpStatus = unauthRes.status;
    if (unauthRes.ok || httpStatus === 200) {
      result = {
        checked: true,
        isPrivate: false,
        status: 'failed',
        httpStatus,
        reason: `Unauthenticated GET to probe object succeeded with HTTP ${httpStatus}. Store must enforce private access.`,
        checkedAt,
      };
    } else {
      result = {
        checked: true,
        isPrivate: true,
        status: 'passed',
        httpStatus,
        reason: `Private Blob store verified: unauthenticated GET rejected with HTTP ${httpStatus}.`,
        checkedAt,
      };
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Blob privacy probe failed.';
    const safeMsg = rawMsg.replace(/vercel_blob_[a-z0-9_]+/gi, '[redacted]');
    result = {
      checked: true,
      isPrivate: false,
      status: 'failed',
      httpStatus,
      reason: safeMsg,
      checkedAt,
    };
  } finally {
    if (uploadedUrl) {
      try {
        await delFn(uploadedUrl, { token });
        probeDeleted = true;
      } catch {
        probeDeleted = false;
      }
    }
  }

  return {
    ...result,
    probeDeleted,
  };
}
