import { NextResponse, type NextRequest } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
  verifySessionToken,
} from './src/lib/auth-token';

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

/**
 * Server-side password gate enforced on every page and protected API route.
 * Runs in Next.js 16 Node.js proxy runtime before any protected HTML or API handler.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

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
