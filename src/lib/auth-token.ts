/**
 * Web-Crypto HS256 JWT session token signing and verification.
 * Runs identically in both Next.js Node.js and Edge runtimes.
 * Uses the `__Host-session` cookie (HttpOnly, Secure, SameSite=Strict, Path=/).
 */

export const SESSION_COOKIE_NAME = '__Host-session';
export const LEGACY_SESSION_COOKIE_NAME = 'pr_session';
export const DEFAULT_SESSION_LIFETIME_HOURS = 12;
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * DEFAULT_SESSION_LIFETIME_HOURS; // 12 hours default

export type SessionRole = 'user' | 'admin';

export interface SessionPayload {
  role: SessionRole;
  sid?: string;
  v: string;
  iat: number;
  exp: number;
}

const globalForSecret = globalThis as typeof globalThis & {
  __PR_EPHEMERAL_SESSION_SECRET__?: string;
};

const JWT_HEADER_B64 = bytesToBase64Url(
  new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
);

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function getSessionVersion(): string {
  const raw = process.env.SESSION_VERSION?.trim();
  return raw && raw.length > 0 ? raw : '1';
}

export function getConfiguredSessionMaxAgeSeconds(overrideHours?: number): number {
  if (typeof overrideHours === 'number' && Number.isFinite(overrideHours) && overrideHours > 0) {
    return Math.min(Math.max(Math.round(overrideHours * 3600), 300), 60 * 60 * 24 * 30);
  }
  const envHours = Number(process.env.SESSION_LIFETIME_HOURS);
  if (Number.isFinite(envHours) && envHours > 0) {
    return Math.min(Math.max(Math.round(envHours * 3600), 300), 60 * 60 * 24 * 30);
  }
  return SESSION_MAX_AGE_SECONDS;
}

export function hasConfiguredSessionSecret(): boolean {
  return Boolean(process.env.SESSION_SECRET?.trim());
}

/**
 * Resolves the HMAC signing secret from `process.env.SESSION_SECRET` (or derives
 * a deterministic server-only key from `SITE_PASSWORD_HASH` / `ADMIN_PASSWORD_HASH`
 * + `CONFIG_ENCRYPTION_KEY` when present so stateless Edge and Node isolates on
 * Vercel share the same signing key), falling back to a cryptographically random
 * per-process secret in unconfigured local previews.
 */
export function getSessionSigningSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  const fallbackMaterial = [
    process.env.CONFIG_ENCRYPTION_KEY?.trim() || '',
    process.env.SITE_PASSWORD_HASH?.trim() || '',
    process.env.ADMIN_PASSWORD_HASH?.trim() || '',
  ]
    .filter(Boolean)
    .join('|');
  if (fallbackMaterial.length >= 16) {
    return `pr-hmac-key::${fallbackMaterial}`;
  }
  if (!globalForSecret.__PR_EPHEMERAL_SESSION_SECRET__) {
    const random = new Uint8Array(32);
    crypto.getRandomValues(random);
    globalForSecret.__PR_EPHEMERAL_SESSION_SECRET__ = bytesToBase64Url(random);
  }
  return globalForSecret.__PR_EPHEMERAL_SESSION_SECRET__;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  const enc = new TextEncoder().encode(secret);
  return crypto.subtle.importKey(
    'raw',
    enc,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

/**
 * Signs an HS256 JWT (`header.payload.signature`) containing `{ role, sid?, v, iat, exp }`.
 */
export async function signSessionToken(
  role: SessionRole,
  options?: {
    sid?: string;
    secret?: string;
    sessionVersion?: string;
    maxAgeSeconds?: number;
    nowSeconds?: number;
  },
): Promise<string> {
  const now = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxAge = options?.maxAgeSeconds ?? getConfiguredSessionMaxAgeSeconds();
  const payload: SessionPayload = {
    role,
    ...(options?.sid ? { sid: options.sid } : {}),
    v: options?.sessionVersion ?? getSessionVersion(),
    iat: now,
    exp: now + maxAge,
  };
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadPart = bytesToBase64Url(payloadBytes);
  const signingInput = `${JWT_HEADER_B64}.${payloadPart}`;

  const key = await importHmacKey(options?.secret ?? getSessionSigningSecret());
  const sigBuffer = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput));
  const sigPart = bytesToBase64Url(new Uint8Array(sigBuffer));
  return `${signingInput}.${sigPart}`;
}

/**
 * Verifies an HS256 JWT (`header.payload.signature`) or legacy 2-part token,
 * checking the HMAC-SHA256 signature, `SESSION_VERSION` (`v`), and `exp`.
 */
export async function verifySessionToken(
  token: string | undefined | null,
  options?: { secret?: string; expectedVersion?: string; nowSeconds?: number },
): Promise<SessionPayload | null> {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 && parts.length !== 2) return null;

  const isThreePartJwt = parts.length === 3;
  const signingInput = isThreePartJwt ? `${parts[0]}.${parts[1]}` : parts[0];
  const payloadPart = isThreePartJwt ? parts[1] : parts[0];
  const sigPart = isThreePartJwt ? parts[2] : parts[1];
  if (!payloadPart || !sigPart) return null;

  if (isThreePartJwt) {
    const headerBytes = base64UrlToBytes(parts[0]);
    if (!headerBytes) return null;
    try {
      const header = JSON.parse(new TextDecoder().decode(headerBytes)) as {
        alg?: string;
        typ?: string;
      };
      if (header.alg !== 'HS256') return null;
    } catch {
      return null;
    }
  }

  const sigBytes = base64UrlToBytes(sigPart);
  if (!sigBytes || sigBytes.length !== 32) return null;

  try {
    const key = await importHmacKey(options?.secret ?? getSessionSigningSecret());
    const validSig = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer,
      new TextEncoder().encode(signingInput),
    );
    if (!validSig) return null;

    const payloadBytes = base64UrlToBytes(payloadPart);
    if (!payloadBytes) return null;
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<SessionPayload>;

    if (parsed.role !== 'user' && parsed.role !== 'admin') return null;
    if (typeof parsed.v !== 'string' || typeof parsed.iat !== 'number' || typeof parsed.exp !== 'number') {
      return null;
    }

    const expectedVersion = options?.expectedVersion ?? getSessionVersion();
    if (parsed.v !== expectedVersion) return null;

    const now = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
    if (parsed.exp <= now) return null;

    return {
      role: parsed.role,
      ...(typeof parsed.sid === 'string' && parsed.sid ? { sid: parsed.sid } : {}),
      v: parsed.v,
      iat: parsed.iat,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

/**
 * Strictly sanitizes post-login redirect paths to prevent open redirects.
 * Only single-leading-slash relative paths outside `/lock` and `/login` are allowed.
 */
export function sanitizeRedirectPath(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return '/';
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return '/';
  if (/[\r\n\u0000-\u001F]/.test(trimmed)) return '/';
  if (
    trimmed === '/login' ||
    trimmed.startsWith('/login?') ||
    trimmed.startsWith('/login/') ||
    trimmed === '/lock' ||
    trimmed.startsWith('/lock?') ||
    trimmed.startsWith('/lock/')
  ) {
    return '/';
  }
  return trimmed;
}

/**
 * Formats the `__Host-session` Set-Cookie header:
 * `HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=<seconds>`
 */
export function buildSessionSetCookieHeader(
  token: string,
  options?: {
    secure?: boolean;
    maxAgeSeconds?: number;
    sameSite?: 'Strict' | 'Lax' | 'None';
  },
): string {
  const maxAge = options?.maxAgeSeconds ?? getConfiguredSessionMaxAgeSeconds();
  const sameSite = options?.sameSite ?? 'Strict';
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    `SameSite=${sameSite}`,
    `Max-Age=${maxAge}`,
  ];
  if (sameSite === 'None') {
    parts.push('Partitioned');
  }
  return parts.join('; ');
}

export function buildClearSessionCookieHeader(_secure = true): string {
  return [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Strict',
    'Max-Age=0',
  ].join('; ');
}

export function isHttpsRequest(headers: Headers, requestUrl?: string): boolean {
  const proto = headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto === 'https') return true;
  if (proto === 'http') return false;
  if (requestUrl?.startsWith('https://')) return true;
  return process.env.NODE_ENV === 'production';
}
