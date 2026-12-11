import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE_NAME } from './src/lib/auth-token';
import {
  isDatabaseIpBlocked,
  isDatabaseSessionActive,
  isIcsFeedExceptionEnabled,
  isPublicBookingExceptionEnabled,
} from './src/lib/auth-server';
import { buildCspHeader, generateCspNonce } from './src/lib/csp';
import {
  checkGateEnvironmentConfig,
  evaluateGateDecision,
  getRuntimeGateEnv,
  isLocalDevNoGateAllowed,
  renderServiceNotConfigured503Html,
} from './src/lib/gate-decision';
import { getTrustedClientIp } from './src/lib/ip-subnet';
import { resolveLegacyRedirect, resolvePostAuthRedirect } from './src/core/redirects';

export {
  checkGateEnvironmentConfig,
  evaluateGateDecision,
  getRuntimeGateEnv,
  isLocalDevNoGateAllowed,
};

/**
 * The password gate is ALWAYS enforced in production, preview, and test.
 * Only `NODE_ENV === 'development'` with explicit `LOCAL_DEV_NO_GATE=1` (and not on Vercel)
 * may relax it.
 */
export function isPasswordGateEnforced(): boolean {
  return !isLocalDevNoGateAllowed(getRuntimeGateEnv());
}

const MINIMAL_403_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>403</title></head><body>403 Forbidden</body></html>';

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const nonce = generateCspNonce();
  const csp = buildCspHeader(nonce, { isVercel: process.env.VERCEL === '1' });

  try {
    const cookieToken = request.cookies.get(SESSION_COOKIE_NAME)?.value ?? null;

    const decision = await evaluateGateDecision(
      {
        method: request.method,
        pathname,
        search,
        headers: request.headers,
        cookieToken,
      },
      {
        env: getRuntimeGateEnv(),
        getClientIp: getTrustedClientIp,
        isIpBlockedInDb: isDatabaseIpBlocked,
        isSessionActiveInDb: isDatabaseSessionActive,
        isPublicBookingEnabledInDb: isPublicBookingExceptionEnabled,
        isIcsFeedEnabledInDb: isIcsFeedExceptionEnabled,
        scriptNonce: nonce,
      },
    );

    switch (decision.action) {
      case 'robots_txt':
        return new NextResponse(decision.body, {
          status: 200,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, nofollow',
          },
        });

      case 'favicon':
        return new NextResponse(null, {
          status: 204,
          headers: {
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, nofollow',
          },
        });

      case 'not_found_404':
        return new NextResponse('Not Found', {
          status: 404,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, nofollow',
          },
        });

      case 'service_unconfigured_503':
        if (decision.isApi) {
          return NextResponse.json(
            {
              error: 'Service not configured',
              code: 'SERVICE_UNCONFIGURED',
            },
            {
              status: 503,
              headers: {
                'Cache-Control': 'no-store',
                'X-Robots-Tag': 'noindex, nofollow',
                'Content-Security-Policy': csp,
              },
            },
          );
        }
        return new NextResponse(decision.html, {
          status: 503,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, nofollow',
            'Content-Security-Policy': csp,
          },
        });

      case 'render_lock':
        return new NextResponse(decision.html, {
          status: decision.status,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store, no-cache, must-revalidate',
            'X-Robots-Tag': 'noindex, nofollow',
            'Content-Security-Policy': csp,
          },
        });

      case 'redirect_lock': {
        const redirectUrl = new URL(decision.location, request.url);
        return NextResponse.redirect(redirectUrl, decision.status);
      }

      case 'redirect_permanent': {
        const redirectUrl = new URL(decision.location, request.url);
        return NextResponse.redirect(redirectUrl, 301);
      }

      case 'unauthorized_401':
        return NextResponse.json(
          { error: decision.error },
          {
            status: 401,
            headers: {
              'Cache-Control': 'no-store',
              'X-Robots-Tag': 'noindex, nofollow',
            },
          },
        );

      case 'forbidden_403':
        if (decision.isApi) {
          return NextResponse.json(
            { error: decision.error },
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

      case 'allow': {
        // Only check legacy 301 / post-auth redirects AFTER authentication succeeds
        const postAuthTarget = resolvePostAuthRedirect(pathname, search);
        if (postAuthTarget) {
          return NextResponse.redirect(new URL(postAuthTarget, request.url), 307);
        }
        const legacyRedirectTarget = resolveLegacyRedirect(pathname, search);
        if (legacyRedirectTarget) {
          const redirectUrl = new URL(legacyRedirectTarget, request.url);
          return NextResponse.redirect(redirectUrl, 301);
        }
        const requestHeaders = new Headers(request.headers);
        requestHeaders.set('x-nonce', nonce);
        const res = NextResponse.next({
          request: {
            headers: requestHeaders,
          },
        });
        res.headers.set('Content-Security-Policy', csp);
        return res;
      }
    }
  } catch (err) {
    console.error(
      '[proxy] Unhandled fail-closed gate exception:',
      err instanceof Error ? err.message : 'Unknown error',
    );
    return new NextResponse(renderServiceNotConfigured503Html(), {
      status: 503,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
        'Content-Security-Policy': csp,
      },
    });
  }
}

export const config = {
  matcher: ['/:path*'],
};
