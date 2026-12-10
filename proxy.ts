import { NextResponse, type NextRequest } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
  verifySessionToken,
} from './src/lib/auth-token';
import { resolveLegacyRedirect } from './src/core/redirects';

const PUBLIC_EXACT_PATHS = new Set([
  '/login',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/session',
  '/api/auth/setup',
  '/api/health',
  '/manifest.webmanifest',
  '/sw.js',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/favicon.ico',
  '/robots.txt',
]);

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(pathname)) return true;
  if (pathname.startsWith('/_next/')) return true;
  return false;
}

export function isPasswordGateEnforced(): boolean {
  if (process.env.ENFORCE_PASSWORD_GATE === 'true') return true;
  if (process.env.ENFORCE_PASSWORD_GATE === 'false') return false;
  const siteHash = process.env.SITE_PASSWORD_HASH?.trim() || '';
  const adminHash = process.env.ADMIN_PASSWORD_HASH?.trim() || '';
  return siteHash.startsWith('scrypt$') || adminHash.startsWith('scrypt$');
}

/**
 * Next.js 16 proxy:
 * 1. Emits HTTP 301 Permanent Redirects for all 33 legacy routes to their canonical target IA routes.
 * 2. Enforces the server-side password gate automatically whenever SITE_PASSWORD_HASH,
 *    ADMIN_PASSWORD_HASH, or ENFORCE_PASSWORD_GATE=true is configured.
 */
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

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 0. Self-heal any browser tab still serving a cached legacy Vite index.html from an old Workbox SW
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

  // 2. Enforce password gate when SITE_PASSWORD_HASH / ADMIN_PASSWORD_HASH / ENFORCE_PASSWORD_GATE=true is set
  if (!isPasswordGateEnforced()) {
    return NextResponse.next();
  }

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionToken(token);

  if (session) {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { error: 'Authentication required. Please sign in.' },
      {
        status: 401,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  }

  const nextUrl = request.nextUrl.clone();
  nextUrl.pathname = '/login';
  const safeNext = sanitizeRedirectPath(`${pathname}${search}`);
  nextUrl.search = safeNext && safeNext !== '/' ? `?next=${encodeURIComponent(safeNext)}` : '';
  return NextResponse.redirect(nextUrl);
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|icon\\.svg|apple-touch-icon\\.png|pwa-.*\\.png|manifest\\.webmanifest|sw\\.js).*)',
  ],
};
