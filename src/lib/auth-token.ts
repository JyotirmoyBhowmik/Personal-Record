/**
 * Web-Crypto HMAC-SHA256 session token signing and verification.
 * Runs identically in both Next.js Node.js and Edge runtimes.
 */

export const SESSION_COOKIE_NAME = 'pr_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7; // 7 days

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

export function hasConfiguredSessionSecret(): boolean {
  return Boolean(process.env.SESSION_SECRET?.trim());
}

/**
 * Resolves the HMAC signing secret from `process.env.SESSION_SECRET`, falling
 * back to a cryptographically random per-process secret in unconfigured local
 * previews (never hardcoded, never persisted to disk).
 */
export function getSessionSigningSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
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
  const maxAge = options?.maxAgeSeconds ?? SESSION_MAX_AGE_SECONDS;
  const payload: SessionPayload = {
    role,
    ...(options?.sid ? { sid: options.sid } : {}),
    v: options?.sessionVersion ?? getSessionVersion(),
    iat: now,
    exp: now + maxAge,
  };
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadPart = bytesToBase64Url(payloadBytes);

  const key = await importHmacKey(options?.secret ?? getSessionSigningSecret());
  const sigBuffer = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadPart));
  const sigPart = bytesToBase64Url(new Uint8Array(sigBuffer));
  return `${payloadPart}.${sigPart}`;
}

export async function verifySessionToken(
  token: string | undefined | null,
  options?: { secret?: string; expectedVersion?: string; nowSeconds?: number },
): Promise<SessionPayload | null> {
  if (!token || typeof token !== 'string') return null;
  const dotIndex = token.indexOf('.');
  if (dotIndex <= 0 || dotIndex !== token.lastIndexOf('.')) return null;

  const payloadPart = token.slice(0, dotIndex);
  const sigPart = token.slice(dotIndex + 1);
  if (!payloadPart || !sigPart) return null;

  const sigBytes = base64UrlToBytes(sigPart);
  if (!sigBytes || sigBytes.length !== 32) return null;

  try {
    const key = await importHmacKey(options?.secret ?? getSessionSigningSecret());
    const validSig = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer,
      new TextEncoder().encode(payloadPart),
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
 * Only single-leading-slash relative paths outside `/login` are allowed.
 */
export function sanitizeRedirectPath(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return '/';
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return '/';
  if (/[\r\n\u0000-\u001F]/.test(trimmed)) return '/';
  if (trimmed === '/login' || trimmed.startsWith('/login?') || trimmed.startsWith('/login/')) {
    return '/';
  }
  return trimmed;
}

/**
 * Formats a Set-Cookie header compatible with HTTPS iframe previews (Partitioned
 * SameSite=None; Secure) and local HTTP development (SameSite=Lax).
 */
export function buildSessionSetCookieHeader(
  token: string,
  options: { secure: boolean; maxAgeSeconds?: number },
): string {
  const maxAge = options.maxAgeSeconds ?? SESSION_MAX_AGE_SECONDS;
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAge}`,
  ];
  if (options.secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function buildClearSessionCookieHeader(secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function isHttpsRequest(headers: Headers, requestUrl?: string): boolean {
  const proto = headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  if (proto === 'https') return true;
  if (proto === 'http') return false;
  if (requestUrl?.startsWith('https://')) return true;
  return process.env.NODE_ENV === 'production';
}
