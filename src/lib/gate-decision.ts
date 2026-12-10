import {
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
  verifySessionToken,
  type SessionPayload,
} from './auth-token';
import { resolveLegacyRedirect, resolvePostAuthRedirect } from '../core/redirects';

export interface GateEnvCheckResult {
  ok: boolean;
  missingOrMalformed: string[];
}

/**
 * Validates that a stored hash matches `scrypt$N$r$p$saltB64$hashB64`.
 */
export function isValidScryptHash(raw: string | undefined): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const parts = raw.trim().split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    n < 1024 ||
    n > 131072 ||
    r < 1 ||
    r > 32 ||
    p < 1 ||
    p > 8
  ) {
    return false;
  }
  try {
    const salt = Buffer.from(parts[4], 'base64');
    const derived = Buffer.from(parts[5], 'base64');
    return salt.length >= 8 && derived.length >= 16;
  } catch {
    return false;
  }
}

export function isValidConfigEncryptionKey(raw: string | undefined): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return true;
  try {
    const buf = Buffer.from(trimmed, 'base64');
    return buf.length === 32;
  } catch {
    return false;
  }
}

export function isValidDatabaseUrl(raw: string | undefined, isVercel: boolean): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('postgres://') && !trimmed.startsWith('postgresql://')) {
    return false;
  }
  if (isVercel && trimmed.includes('@pglite.local')) {
    return false;
  }
  return trimmed.length > 16;
}

/**
 * Reads gate environment variables via explicit `process.env.<NAME>` property accesses so
 * Next.js Turbopack/Webpack static env replacement and Node.js runtime both resolve them.
 */
export function getRuntimeGateEnv(): Record<string, string | undefined> {
  return {
    NODE_ENV: process.env.NODE_ENV,
    VERCEL: process.env.VERCEL,
    VERCEL_ENV: process.env.VERCEL_ENV,
    LOCAL_DEV_NO_GATE: process.env.LOCAL_DEV_NO_GATE,
    SESSION_SECRET: process.env.SESSION_SECRET,
    SESSION_VERSION: process.env.SESSION_VERSION,
    SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    POSTGRES_URL: process.env.POSTGRES_URL,
    CRON_SECRET: process.env.CRON_SECRET,
  };
}

/**
 * Only `NODE_ENV === 'development'` with explicit `LOCAL_DEV_NO_GATE=1` may relax the gate,
 * and that flag is unconditionally ignored whenever `VERCEL` or `VERCEL_ENV` is set.
 */
export function isLocalDevNoGateAllowed(
  env: Record<string, string | undefined> = getRuntimeGateEnv(),
): boolean {
  if (env.VERCEL || env.VERCEL_ENV) {
    return false;
  }
  return env.NODE_ENV === 'development' && env.LOCAL_DEV_NO_GATE === '1';
}

/**
 * Startup & per-request self-check (Requirement 2.2):
 * Verifies SESSION_SECRET, SITE_PASSWORD_HASH, ADMIN_PASSWORD_HASH,
 * CONFIG_ENCRYPTION_KEY, and DATABASE_URL are present and well-formed.
 * Never logs or returns secret values — only variable names.
 */
export function checkGateEnvironmentConfig(
  env: Record<string, string | undefined> = getRuntimeGateEnv(),
): GateEnvCheckResult {
  if (isLocalDevNoGateAllowed(env)) {
    return { ok: true, missingOrMalformed: [] };
  }

  const isVercel = Boolean(env.VERCEL || env.VERCEL_ENV);
  const missingOrMalformed: string[] = [];

  const sessionSecret = env.SESSION_SECRET?.trim() || '';
  if (sessionSecret.length < 16) {
    missingOrMalformed.push('SESSION_SECRET');
  }

  if (!isValidScryptHash(env.SITE_PASSWORD_HASH)) {
    missingOrMalformed.push('SITE_PASSWORD_HASH');
  }

  if (!isValidScryptHash(env.ADMIN_PASSWORD_HASH)) {
    missingOrMalformed.push('ADMIN_PASSWORD_HASH');
  }

  if (!isValidConfigEncryptionKey(env.CONFIG_ENCRYPTION_KEY)) {
    missingOrMalformed.push('CONFIG_ENCRYPTION_KEY');
  }

  const dbUrl =
    env.DATABASE_URL?.trim() ||
    env.DATABASE_URL_POOLED?.trim() ||
    env.POSTGRES_URL?.trim() ||
    '';
  if (!isValidDatabaseUrl(dbUrl, isVercel)) {
    missingOrMalformed.push('DATABASE_URL');
  }

  return {
    ok: missingOrMalformed.length === 0,
    missingOrMalformed,
  };
}

export function renderServiceNotConfigured503Html(missingNames: string[]): string {
  const safeList = missingNames
    .map((n) => `<li><code>${n.replace(/[^A-Z0-9_]/g, '')}</code></li>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>503 — Service Not Configured</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: #090d16;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .card {
      width: 100%;
      max-width: 440px;
      background: #111827;
      border: 1px solid #1e293b;
      border-radius: 14px;
      padding: 28px;
      box-shadow: 0 20px 40px rgba(0,0,0,0.45);
    }
    .badge {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #fca5a5;
      background: rgba(239,68,68,0.14);
      border: 1px solid rgba(239,68,68,0.3);
      padding: 4px 10px;
      border-radius: 6px;
      margin-bottom: 14px;
    }
    h1 { margin: 0 0 8px; font-size: 20px; font-weight: 700; }
    p { margin: 0 0 14px; font-size: 14px; line-height: 1.55; color: #94a3b8; }
    ul {
      margin: 0;
      padding: 12px 16px 12px 32px;
      background: #0b1120;
      border: 1px solid #1e293b;
      border-radius: 8px;
      color: #cbd5e1;
      font-size: 13px;
    }
    li + li { margin-top: 6px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #f87171; }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">HTTP 503 · Fail-Closed Gate</span>
    <h1>Service not configured</h1>
    <p>This deployment is locked because required security environment variables are missing or malformed:</p>
    <ul>${safeList || '<li><code>GATE_RUNTIME_ERROR</code></li>'}</ul>
  </main>
</body>
</html>`;
}

export interface LockScreenRenderOptions {
  nextPath?: string;
  scope?: 'site' | 'admin';
  isSubnetLocked?: boolean;
  errorCode?: string | null;
  attemptsLeft?: number | null;
  sitePasswordHint?: string | null;
  siteName?: string | null;
}

/**
 * Self-contained server-rendered HTML lock screen with inline CSS, standard HTML form
 * POSTing to `/api/auth/login`, and optional 5-line inline show/hide password script.
 * Zero `/_next/static` JS or CSS bundles are referenced or needed (Requirement 2.5).
 */
export function renderStandaloneLockHtml(options: LockScreenRenderOptions = {}): string {
  const nextPath = sanitizeRedirectPath(options.nextPath || '/');
  const scope = options.scope === 'admin' ? 'admin' : 'site';
  const siteName =
    options.siteName?.trim() || process.env.SITE_NAME?.trim() || 'Personal Hub';
  const isLocked = Boolean(options.isSubnetLocked || options.errorCode === 'locked');
  const isInvalid = options.errorCode === 'invalid';
  const attemptsLeft =
    typeof options.attemptsLeft === 'number' && Number.isFinite(options.attemptsLeft)
      ? options.attemptsLeft
      : null;

  const escapeAttr = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const heading = scope === 'admin' ? 'Admin Step-Up Verification' : 'Private Workspace Locked';
  const subtitle =
    scope === 'admin'
      ? 'Enter your administrator password to elevate this session for 15 minutes.'
      : `Enter your master password to unlock ${escapeAttr(siteName)}.`;

  let alertHtml = '';
  if (isLocked) {
    alertHtml = `<div class="alert alert-locked" role="alert">
      <strong>Network Subnet Temporarily Locked</strong>
      <span>Too many failed attempts from your /24 (IPv4) or /64 (IPv6) subnet. Try again after the cooldown window or unlock via CLI.</span>
    </div>`;
  } else if (isInvalid) {
    const attemptsText =
      attemptsLeft !== null
        ? ` (${attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} remaining before subnet lockout)`
        : '';
    alertHtml = `<div class="alert alert-error" role="alert">
      <strong>Invalid credentials</strong>
      <span>Please verify your password and try again${escapeAttr(attemptsText)}.</span>
    </div>`;
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>${scope === 'admin' ? 'Admin Verification' : 'Unlock'} — ${escapeAttr(siteName)}</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: radial-gradient(circle at 50% 0%, #111c33 0%, #090d16 70%);
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .lock-card {
      width: 100%;
      max-width: 410px;
      background: rgba(17, 24, 39, 0.94);
      border: 1px solid #1e293b;
      border-radius: 16px;
      padding: 28px 24px;
      box-shadow: 0 24px 48px rgba(0, 0, 0, 0.5);
    }
    .lock-header {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
    }
    .lock-icon {
      width: 40px;
      height: 40px;
      border-radius: 10px;
      background: rgba(56, 189, 248, 0.12);
      border: 1px solid rgba(56, 189, 248, 0.3);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #38bdf8;
      font-weight: 700;
      font-size: 16px;
      flex-shrink: 0;
    }
    h1 {
      margin: 0;
      font-size: 19px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .domain-tag {
      font-size: 12px;
      color: #64748b;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    p.subtitle {
      margin: 0 0 18px;
      font-size: 13.5px;
      line-height: 1.5;
      color: #94a3b8;
    }
    .alert {
      border-radius: 10px;
      padding: 12px 14px;
      margin-bottom: 16px;
      font-size: 13px;
      line-height: 1.45;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .alert-error {
      background: rgba(239, 68, 68, 0.12);
      border: 1px solid rgba(239, 68, 68, 0.35);
      color: #fecaca;
    }
    .alert-locked {
      background: rgba(245, 158, 11, 0.14);
      border: 1px solid rgba(245, 158, 11, 0.4);
      color: #fde68a;
    }
    label {
      display: block;
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #cbd5e1;
      margin-bottom: 8px;
    }
    .input-wrap {
      position: relative;
      display: flex;
      align-items: center;
      margin-bottom: 16px;
    }
    input[type="password"], input[type="text"] {
      width: 100%;
      min-height: 46px;
      padding: 11px 64px 11px 14px;
      border-radius: 10px;
      border: 1px solid #334155;
      background: #0b1120;
      color: #f8fafc;
      font-size: 15px;
      outline: none;
    }
    input[type="password"]:focus, input[type="text"]:focus {
      border-color: #38bdf8;
      box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.18);
    }
    .toggle-btn {
      position: absolute;
      right: 8px;
      background: #1e293b;
      color: #cbd5e1;
      border: 1px solid #334155;
      border-radius: 6px;
      padding: 5px 9px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .submit-btn {
      width: 100%;
      min-height: 46px;
      border: none;
      border-radius: 10px;
      background: #0284c7;
      color: #ffffff;
      font-size: 15px;
      font-weight: 600;
      cursor: pointer;
    }
    .submit-btn:hover { background: #0369a1; }
    .submit-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .footer-note {
      margin-top: 16px;
      font-size: 11.5px;
      color: #64748b;
      text-align: center;
    }
  </style>
</head>
<body>
  <main class="lock-card">
    <div class="lock-header">
      <div class="lock-icon" aria-hidden="true">${escapeAttr(
        siteName
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => w[0])
          .join('')
          .slice(0, 2)
          .toUpperCase() || 'PH',
      )}</div>
      <div>
        <h1>${heading}</h1>
        <div class="domain-tag">${escapeAttr(siteName)}</div>
      </div>
    </div>
    <p class="subtitle">${subtitle}</p>
    ${alertHtml}
    <form method="POST" action="/api/auth/login">
      <input type="hidden" name="next" value="${escapeAttr(nextPath)}" />
      <input type="hidden" name="scope" value="${escapeAttr(scope)}" />
      <label for="pr-pass">${scope === 'admin' ? 'Admin Password' : 'Password'}</label>
      <div class="input-wrap">
        <input
          id="pr-pass"
          name="password"
          type="password"
          required
          minlength="8"
          maxlength="256"
          autocomplete="current-password"
          placeholder="Enter password…"
          autofocus
          ${isLocked ? 'disabled' : ''}
        />
        <button type="button" id="pr-toggle" class="toggle-btn" ${isLocked ? 'disabled' : ''}>Show</button>
      </div>
      <button type="submit" class="submit-btn" ${isLocked ? 'disabled' : ''}>
        ${scope === 'admin' ? 'Verify Admin Session' : 'Unlock Workspace'}
      </button>
    </form>
    ${
      !isLocked && scope === 'site' && options.sitePasswordHint?.trim()
        ? `<div class="footer-note" style="color:#94a3b8;margin-top:12px;">Password hint: ${escapeAttr(options.sitePasswordHint.trim())}</div>`
        : ''
    }
    <div class="footer-note">Protected by zero-trust session gate &amp; /24 · /64 subnet lockout</div>
  </main>
  <script>
    (function(){
      var b = document.getElementById('pr-toggle');
      var i = document.getElementById('pr-pass');
      if (b && i) {
        b.addEventListener('click', function() {
          var show = i.type === 'password';
          i.type = show ? 'text' : 'password';
          b.textContent = show ? 'Hide' : 'Show';
        });
      }
    })();
  </script>
</body>
</html>`;
}

export interface GateDecisionDependencies {
  env?: Record<string, string | undefined>;
  verifyToken?: (token: string | undefined | null) => Promise<SessionPayload | null>;
  isSessionActiveInDb?: (sessionId: string) => Promise<boolean>;
  isIpBlockedInDb?: (clientIp: string) => Promise<boolean>;
  isPublicBookingEnabledInDb?: () => Promise<boolean>;
  getSitePasswordHint?: () => Promise<string>;
  getClientIp?: (headers: Headers) => string;
  logger?: { error: (...args: unknown[]) => void };
}

export type GateDecisionAction =
  | { action: 'allow'; session?: SessionPayload | null }
  | { action: 'robots_txt'; status: 200; body: string }
  | { action: 'favicon'; status: 204 }
  | { action: 'render_lock'; status: 200 | 403 | 423; html: string }
  | { action: 'redirect_lock'; status: 307; location: string }
  | { action: 'redirect_permanent'; status: 301; location: string }
  | { action: 'unauthorized_401'; status: 401; error: string }
  | { action: 'forbidden_403'; status: 403; isApi: boolean; error: string }
  | { action: 'service_unconfigured_503'; status: 503; isApi: boolean; missingEnvNames: string[]; html: string };

function isAssetOrApiPath(pathname: string): boolean {
  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/_next/static/') ||
    pathname.startsWith('/_next/data/') ||
    pathname === '/_next/image' ||
    pathname.startsWith('/_next/image/') ||
    pathname.startsWith('/_next/image?') ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/sw.js'
  ) {
    return true;
  }
  return /\.(?:png|svg|ico|webp|jpg|jpeg|gif|json|webmanifest|js|mjs|css|map|woff2?|ttf)$/i.test(
    pathname,
  );
}

/**
 * Pure, fail-closed gate decision engine (Step 2 & Step 3).
 * Never falls through on missing env or thrown exceptions.
 */
export async function evaluateGateDecision(
  request: {
    method: string;
    pathname: string;
    search?: string;
    headers: Headers;
    cookieToken?: string | null;
  },
  deps: GateDecisionDependencies = {},
): Promise<GateDecisionAction> {
  const env = deps.env ?? getRuntimeGateEnv();
  const log = deps.logger ?? console;
  const pathname = request.pathname || '/';
  const search = request.search || '';
  const method = (request.method || 'GET').toUpperCase();
  const isApi = isAssetOrApiPath(pathname);

  try {
    // 1. Always serve /robots.txt (Disallow: /) and /favicon.ico without leaking app content
    if (pathname === '/robots.txt') {
      return {
        action: 'robots_txt',
        status: 200,
        body: 'User-agent: *\nDisallow: /\n',
      };
    }
    if (pathname === '/favicon.ico') {
      return { action: 'favicon', status: 204 };
    }

    // 2. Startup / per-request self-check of the 5 required security environment variables
    const envCheck = checkGateEnvironmentConfig(env);
    if (!envCheck.ok) {
      log.error(
        '[gate] Service not configured. Missing or malformed environment variables:',
        envCheck.missingOrMalformed.join(', '),
      );
      return {
        action: 'service_unconfigured_503',
        status: 503,
        isApi,
        missingEnvNames: envCheck.missingOrMalformed,
        html: renderServiceNotConfigured503Html(envCheck.missingOrMalformed),
      };
    }

    // 2b. Canonical 301 redirect for legacy routes to their gated canonical paths (no content served)
    const legacyTarget = resolveLegacyRedirect(pathname, search);
    if (legacyTarget) {
      return {
        action: 'redirect_permanent',
        status: 301,
        location: legacyTarget,
      };
    }

    // 3. Explicit local-only dev escape hatch (ignored on Vercel)
    if (isLocalDevNoGateAllowed(env)) {
      return { action: 'allow' };
    }

    // 4. Default-deny exception routes that carry their own machine credentials:
    //    - /api/cron/* (requires CRON_SECRET bearer header)
    //    - /api/ingest/* (requires per-device bearer token)
    if (pathname.startsWith('/api/cron/')) {
      const authHeader = request.headers.get('authorization') || '';
      const cronSecret = env.CRON_SECRET?.trim() || '';
      if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
        return { action: 'unauthorized_401', status: 401, error: 'Valid CRON_SECRET bearer token required.' };
      }
      return { action: 'allow' };
    }

    if (pathname.startsWith('/api/ingest/')) {
      const authHeader = request.headers.get('authorization') || '';
      const deviceTokenHeader = request.headers.get('x-device-token')?.trim() || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (bearerToken.length < 16 && deviceTokenHeader.length < 16) {
        return {
          action: 'unauthorized_401',
          status: 401,
          error: 'Valid per-device ingest token required.',
        };
      }
      return { action: 'allow' };
    }

    // 5. Public booking route (/book/<slug> & /api/book/<slug>) ONLY if admin toggle is ON (default OFF)
    if (
      pathname.startsWith('/book/') ||
      pathname === '/book' ||
      pathname.startsWith('/api/book/')
    ) {
      const bookingOpen = deps.isPublicBookingEnabledInDb
        ? await deps.isPublicBookingEnabledInDb()
        : false;
      if (bookingOpen) {
        return { action: 'allow' };
      }
      // When toggle is off (default), fall through to require a valid session!
    }

    // 6. Verify session token (JWT signature, expiration, SESSION_VERSION) + DB active session row
    const verifyTokenFn =
      deps.verifyToken ??
      ((t) =>
        verifySessionToken(t, {
          secret: env.SESSION_SECRET?.trim() || undefined,
          expectedVersion: env.SESSION_VERSION?.trim() || undefined,
        }));
    const session = await verifyTokenFn(request.cookieToken);
    let validActiveSession: SessionPayload | null = null;

    if (session) {
      if (session.sid && deps.isSessionActiveInDb) {
        const activeInDb = await deps.isSessionActiveInDb(session.sid);
        if (activeInDb) {
          validActiveSession = session;
        }
      } else if (!deps.isSessionActiveInDb) {
        validActiveSession = session;
      }
    }

    if (validActiveSession) {
      // If user is already logged in and visits GET /lock (for site scope, or already admin for admin scope), redirect to target
      if ((pathname === '/lock' || pathname === '/login') && (method === 'GET' || method === 'HEAD')) {
        const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
        const scope = params.get('scope') === 'admin' ? 'admin' : 'site';
        const nextPath = sanitizeRedirectPath(params.get('next'));
        if (scope !== 'admin' || validActiveSession.role === 'admin') {
          return { action: 'redirect_lock', status: 307, location: nextPath || '/' };
        }
      }

      // Redirect authenticated /settings*, /admin/email-alerts, /admin/audit-log to canonical /admin/* paths
      const postAuthRedirect = resolvePostAuthRedirect(pathname, search);
      if (postAuthRedirect) {
        return {
          action: 'redirect_lock',
          status: 307,
          location: postAuthRedirect,
        };
      }

      return { action: 'allow', session: validActiveSession };
    }

    // 7. No valid session: check subnet lockout in DB
    const clientIp = deps.getClientIp ? deps.getClientIp(request.headers) : '0.0.0.0';
    const isBlocked = deps.isIpBlockedInDb ? await deps.isIpBlockedInDb(clientIp) : false;

    // 8. Allow GET /lock and POST /api/auth/login (the only unauthenticated auth endpoints)
    if ((pathname === '/lock' || pathname === '/login') && (method === 'GET' || method === 'HEAD')) {
      const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
      const scope = params.get('scope') === 'admin' ? 'admin' : 'site';
      const nextPath = sanitizeRedirectPath(params.get('next'));
      const errorCode = isBlocked ? 'locked' : params.get('error');
      const rawAttempts = params.get('attempts');
      const attemptsLeft = rawAttempts !== null && rawAttempts !== '' ? Number(rawAttempts) : null;
      const sitePasswordHint =
        !isBlocked && scope === 'site' && deps.getSitePasswordHint
          ? await deps.getSitePasswordHint().catch(() => '')
          : '';

      return {
        action: 'render_lock',
        status: isBlocked ? 403 : 200,
        html: renderStandaloneLockHtml({
          nextPath,
          scope,
          isSubnetLocked: isBlocked,
          errorCode,
          attemptsLeft,
          sitePasswordHint,
        }),
      };
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      if (isBlocked) {
        return {
          action: 'forbidden_403',
          status: 403,
          isApi: true,
          error: 'Subnet temporarily locked.',
        };
      }
      return { action: 'allow' };
    }

    // 9. If IP subnet is locked, block everything else with 403
    if (isBlocked) {
      return {
        action: 'forbidden_403',
        status: 403,
        isApi,
        error: 'Forbidden',
      };
    }

    // 10. Block all unauthenticated API, /_next/static, /_next/data, /manifest.webmanifest, /sw.js, source maps, and assets with 401
    if (isApi) {
      return {
        action: 'unauthorized_401',
        status: 401,
        error: 'Authentication required.',
      };
    }

    // 11. Redirect all unauthenticated HTML page requests to /lock
    const safeNext = sanitizeRedirectPath(`${pathname}${search}`);
    const location =
      safeNext && safeNext !== '/' ? `/lock?next=${encodeURIComponent(safeNext)}` : '/lock';
    return {
      action: 'redirect_lock',
      status: 307,
      location,
    };
  } catch (err) {
    // Requirement 2.3: Any exception inside the gate returns 503; NEVER calls next()
    log.error(
      '[gate] Fail-closed exception in evaluateGateDecision:',
      err instanceof Error ? err.message : 'Unknown error',
    );
    return {
      action: 'service_unconfigured_503',
      status: 503,
      isApi,
      missingEnvNames: ['GATE_RUNTIME_EXCEPTION'],
      html: renderServiceNotConfigured503Html(['GATE_RUNTIME_EXCEPTION']),
    };
  }
}
