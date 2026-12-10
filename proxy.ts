import { NextResponse, type NextRequest } from 'next/server';
import {
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
  verifySessionToken,
} from './src/lib/auth-token';
import { isDatabaseIpBlocked } from './src/lib/auth-server';
import { getTrustedClientIp } from './src/lib/ip-subnet';
import { resolveLegacyRedirect } from './src/core/redirects';

const LOCK_SCREEN_PATHS = new Set([
  '/lock',
  '/login',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/setup',
]);

/**
 * Explicit exception paths (Requirement 8):
 * - `/api/cron/*`: authenticated by CRON_SECRET bearer header inside route handler
 * - `/api/ingest/*`: authenticated by hashed per-device token inside route handler
 * - `/book/*` & `/api/book/*`: public booking pages with rate limit + CAPTCHA, NOT subject to password lockout
 */
function isExceptionRoute(pathname: string): boolean {
  if (pathname.startsWith('/api/cron/')) return true;
  if (pathname.startsWith('/api/ingest/')) return true;
  if (pathname.startsWith('/book/') || pathname === '/book') return true;
  if (pathname.startsWith('/api/book/')) return true;
  return false;
}

function isStaticFrameworkInternal(pathname: string): boolean {
  if (pathname.endsWith('.map')) {
    return false;
  }
  if (pathname.startsWith('/_next/static/') || pathname.startsWith('/_next/image/')) {
    return true;
  }
  if (pathname === '/robots.txt') return true;
  return false;
}

export function isPasswordGateEnforced(): boolean {
  const rawFlag = process.env.ENFORCE_PASSWORD_GATE?.trim().toLowerCase();
  if (rawFlag === 'true' || rawFlag === '1' || rawFlag === 'yes' || rawFlag === 'on') {
    return true;
  }
  const siteHash =
    process.env.SITE_PASSWORD_HASH?.trim() || process.env.SITE_PASSWORD?.trim() || '';
  const adminHash =
    process.env.ADMIN_PASSWORD_HASH?.trim() || process.env.ADMIN_PASSWORD?.trim() || '';
  const hasAnyCredential = Boolean(siteHash || adminHash);

  // On Vercel (Production or Preview), always enforce the gate if credentials exist or VERCEL is set
  if (process.env.VERCEL === '1' || process.env.VERCEL_ENV) {
    return true;
  }
  if (rawFlag === 'false' || rawFlag === '0' || rawFlag === 'off') {
    return false;
  }
  return hasAnyCredential;
}

const MINIMAL_403_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>403</title></head><body>403 Forbidden</body></html>';

const LEGACY_VITE_RECOVERY_SCRIPT = `
(async function recoverFromLegacyViteServiceWorker() {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {}
  window.location.reload();
})();
`;

function buildMinimal403Response(pathname: string): NextResponse {
  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { error: 'Forbidden' },
      {
        status: 403,
        headers: {
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      },
    );
  }
  return new NextResponse(MINIMAL_403_HTML, {
    status: 403,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 0. Self-heal any browser tab still serving a cached legacy Vite index.html
  if (pathname === '/src/main.tsx' || pathname === '/@vite/client') {
    return new NextResponse(LEGACY_VITE_RECOVERY_SCRIPT, {
      status: 200,
      headers: {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  }

  // 1. Check 301 Permanent Redirects from legacy flat routes to target hierarchical routes
  const legacyRedirectTarget = resolveLegacyRedirect(pathname, search);
  if (legacyRedirectTarget) {
    const redirectUrl = new URL(legacyRedirectTarget, request.url);
    return NextResponse.redirect(redirectUrl, 301);
  }

  // 2. Skip static framework internals (/robots.txt, /_next/static/*, /_next/image/*)
  if (isStaticFrameworkInternal(pathname)) {
    return NextResponse.next();
  }

  // 3. Explicit exception routes (/api/cron/*, /api/ingest/*, /book/*, /api/book/*)
  // These routes handle their own bearer/device/CAPTCHA auth and are NOT subject to password lockout.
  if (isExceptionRoute(pathname)) {
    return NextResponse.next();
  }

  // 4. Enforce site-wide password gate when active
  if (!isPasswordGateEnforced()) {
    return NextResponse.next();
  }

  // 5. Fast-path JWT cookie verification (skips DB lookup during normal authenticated browsing)
  const token =
    request.cookies.get(SESSION_COOKIE_NAME)?.value ??
    request.cookies.get(LEGACY_SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(token);

  if (session) {
    // Separate ADMIN_PASSWORD_HASH enforcement for /admin/* and /api/admin/*
    const adminHashConfigured = Boolean(process.env.ADMIN_PASSWORD_HASH?.trim());
    const isAdminRoute =
      pathname === '/admin' ||
      pathname.startsWith('/admin/') ||
      pathname.startsWith('/api/admin/');
    if (isAdminRoute && adminHashConfigured && session.role !== 'admin') {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json(
          { error: 'Admin privileges required.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      const lockUrl = request.nextUrl.clone();
      lockUrl.pathname = '/lock';
      const safeNext = sanitizeRedirectPath(`${pathname}${search}`);
      lockUrl.search = `?scope=admin&next=${encodeURIComponent(safeNext)}`;
      return NextResponse.redirect(lockUrl);
    }
    return NextResponse.next();
  }

  // 6. No valid session cookie: check is_ip_blocked(ip) via Neon HTTP driver / DB
  const clientIp = getTrustedClientIp(request.headers);
  if (await isDatabaseIpBlocked(clientIp)) {
    return buildMinimal403Response(pathname);
  }

  // 7. Allow lock screen and auth endpoints when IP is not blocked
  if (LOCK_SCREEN_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  // 8. Block API, manifest, service worker, source maps, and image assets with 401 when unauthenticated
  if (
    pathname.startsWith('/api/') ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/sw.js' ||
    /\.(?:png|svg|ico|webp|jpg|jpeg|json|webmanifest|js|map)$/i.test(pathname)
  ) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      {
        status: 401,
        headers: {
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      },
    );
  }

  // 9. Redirect all unauthenticated page requests to /lock
  const nextUrl = request.nextUrl.clone();
  nextUrl.pathname = '/lock';
  const safeNext = sanitizeRedirectPath(`${pathname}${search}`);
  nextUrl.search = safeNext && safeNext !== '/' ? `?next=${encodeURIComponent(safeNext)}` : '';
  return NextResponse.redirect(nextUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|robots\\.txt).*)'],
};
