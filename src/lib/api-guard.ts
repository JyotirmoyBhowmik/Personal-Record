import { NextResponse, type NextRequest } from 'next/server';
import { checkRateLimit } from '../../api/_lib/security';
import { isDatabaseUnavailableError } from '../db/index';
import {
  isModuleSensitiveOnServer,
  verifyAdminElevation,
  verifyAdminStepUp,
  verifyCsrfTokenForSession,
  verifyDatabaseSession,
  verifyLevel2Access,
  verifySameOriginRequest,
  writeDatabaseAuditLog,
} from './auth-server';
import { getSessionVersion, type SessionPayload } from './auth-token';
import { getTrustedClientIp } from './ip-subnet';

export function getNextClientIp(request: NextRequest): string {
  return getTrustedClientIp(request.headers);
}

export interface GuardResult {
  ok: true;
  session: SessionPayload & { sid: string };
  csrfToken: string;
  ip: string;
}

export interface GuardFailure {
  ok: false;
  response: NextResponse;
}

export interface ApiAccessOptions {
  level?: 1 | 2 | 3;
  sensitiveSlug?: string;
  requireCsrf?: boolean;
  bodyCsrfToken?: string | null;
  requireStepUp?: boolean;
  stepUpPassword?: string | null;
  stepUpAction?: string;
  stepUpTarget?: string | null;
  routeKey: string;
  maxPerMinute: number;
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function noStoreJson(body: unknown, status: number, extraHeaders?: Record<string, string>): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

/**
 * Unified server-side access-level & CSRF guard for protected API routes:
 * - Level 1: Verified Postgres session row + __Host-session JWT
 * - Origin + Per-Session CSRF token on all state-changing requests (POST/PUT/PATCH/DELETE)
 * - Level 2: Server-verified sensitive module unlock code (5-min idle window)
 * - Level 3: Server-verified admin elevation (15-min active window) + optional step-up re-auth
 */
export async function requireApiAccess(
  request: NextRequest,
  options: ApiAccessOptions,
): Promise<GuardResult | GuardFailure> {
  const ip = getNextClientIp(request);
  const method = request.method.toUpperCase();
  let dbSession;
  try {
    dbSession = await verifyDatabaseSession(request.headers, ip);
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return {
        ok: false,
        response: noStoreJson(
          {
            error: 'Database unavailable or DATABASE_URL missing. Operations are disabled.',
            code: 'DB_UNAVAILABLE',
            dbConnected: false,
          },
          503,
        ),
      };
    }
    throw err;
  }

  if (!dbSession) {
    return {
      ok: false,
      response: noStoreJson(
        { error: 'Authentication required. Please sign in.', code: 'UNAUTHENTICATED' },
        401,
      ),
    };
  }

  const isMutating = MUTATING_METHODS.has(method);
  const mustCheckCsrf = options.requireCsrf ?? isMutating;

  if (mustCheckCsrf) {
    if (!isMutating) {
      return {
        ok: false,
        response: noStoreJson(
          { error: 'State-changing operation requires POST, PUT, PATCH, or DELETE.', code: 'METHOD_NOT_ALLOWED' },
          405,
        ),
      };
    }

    if (!verifySameOriginRequest(request.headers, request.url)) {
      return {
        ok: false,
        response: noStoreJson(
          { error: 'Cross-origin or missing Origin header blocked.', code: 'ORIGIN_INVALID' },
          403,
        ),
      };
    }

    if (!verifyCsrfTokenForSession(request.headers, dbSession.csrfToken, options.bodyCsrfToken)) {
      return {
        ok: false,
        response: noStoreJson(
          { error: 'Missing or invalid per-session CSRF token.', code: 'CSRF_INVALID' },
          403,
        ),
      };
    }
  }

  const rl = await checkRateLimit(ip, options.routeKey, options.maxPerMinute, 60_000);
  if (!rl.allowed) {
    return {
      ok: false,
      response: noStoreJson(
        { error: 'Rate limit exceeded. Please try again shortly.', code: 'RATE_LIMITED' },
        429,
        { 'Retry-After': String(rl.retryAfterSec) },
      ),
    };
  }

  const requiredLevel = options.level ?? 1;
  try {
    const requiresSensitive = options.sensitiveSlug
      ? await isModuleSensitiveOnServer(options.sensitiveSlug)
      : requiredLevel === 2;

    if (requiredLevel >= 3 || options.requireStepUp) {
      const elev = await verifyAdminElevation(dbSession.id, { touchActivity: true });
      if (!elev.elevated) {
        await writeDatabaseAuditLog({
          actor: 'user',
          action: elev.expired ? 'admin.elevation_expired_denied' : 'admin.access_denied',
          target: options.routeKey,
          meta: { method, sessionId: dbSession.id },
          ip,
        });
        return {
          ok: false,
          response: noStoreJson(
            {
              error: elev.expired
                ? 'Admin elevation expired after 15 minutes of inactivity. Re-authenticate to continue.'
                : 'Admin elevation required for this endpoint.',
              code: elev.expired ? 'ADMIN_ELEVATION_EXPIRED' : 'ADMIN_ELEVATION_REQUIRED',
              requiresLevel3: true,
              expired: elev.expired,
            },
            403,
          ),
        };
      }

      if (options.requireStepUp) {
        const stepUp = await verifyAdminStepUp({
          sessionId: dbSession.id,
          password: options.stepUpPassword ?? '',
          rawIp: ip,
          userAgent: request.headers.get('user-agent'),
          action: options.stepUpAction ?? options.routeKey,
          target: options.stepUpTarget ?? options.routeKey,
        });
        if (!stepUp.ok) {
          return {
            ok: false,
            response: noStoreJson(
              {
                error: stepUp.error || 'Step-up admin re-authentication required.',
                code: stepUp.code || 'STEP_UP_REQUIRED',
                requiresStepUp: true,
                isLocked: stepUp.isLocked,
                attemptsLeft: stepUp.attemptsLeft,
              },
              stepUp.status ?? 403,
            ),
          };
        }
      }
    }

    if (requiresSensitive || requiredLevel === 2) {
      const level2 = await verifyLevel2Access(dbSession.id, { touchActivity: true });
      if (!level2.unlocked) {
        await writeDatabaseAuditLog({
          actor: 'user',
          action: level2.expired ? 'level2.expired_denied' : 'level2.access_denied',
          target: options.sensitiveSlug ?? options.routeKey,
          meta: { method, sessionId: dbSession.id, configured: level2.configured },
          ip,
        });
        return {
          ok: false,
          response: noStoreJson(
            {
              error: !level2.configured
                ? 'Sensitive module unlock code is not configured. Set it in Admin -> Security.'
                : level2.expired
                  ? 'Sensitive module unlock expired after 5 minutes of inactivity.'
                  : 'Sensitive module unlock code required.',
              code: !level2.configured
                ? 'SENSITIVE_CODE_UNCONFIGURED'
                : level2.expired
                  ? 'SENSITIVE_UNLOCK_EXPIRED'
                  : 'SENSITIVE_UNLOCK_REQUIRED',
              requiresLevel2: true,
              configured: level2.configured,
              expired: level2.expired,
            },
            403,
          ),
        };
      }
    }
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return {
        ok: false,
        response: noStoreJson(
          {
            error: 'Database unavailable or DATABASE_URL missing. Operations are disabled.',
            code: 'DB_UNAVAILABLE',
            dbConnected: false,
          },
          503,
        ),
      };
    }
    throw err;
  }

  const now = Math.floor(Date.now() / 1000);
  return {
    ok: true,
    session: {
      role: requiredLevel >= 3 ? 'admin' : dbSession.role,
      sid: dbSession.id,
      v: getSessionVersion(),
      iat: now,
      exp: now + 3600,
    },
    csrfToken: dbSession.csrfToken,
    ip,
  };
}

/**
 * Defense-in-depth guard for Level 1 state-changing API routes:
 * Verifies Level 1 Postgres session, strict matching Origin header,
 * per-session CSRF token, and per-IP rate limit.
 */
export async function requireAuthenticatedApiPost(
  request: NextRequest,
  routeKey: string,
  maxPerMinute: number,
  options?: { sensitiveSlug?: string },
): Promise<GuardResult | GuardFailure> {
  return requireApiAccess(request, {
    level: 1,
    sensitiveSlug: options?.sensitiveSlug,
    requireCsrf: true,
    routeKey,
    maxPerMinute,
  });
}
