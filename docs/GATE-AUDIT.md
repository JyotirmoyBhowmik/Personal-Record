# Password Gate Security Audit (`docs/GATE-AUDIT.md`)

> **Status: Historical / Superseded.** This audit captures the root-cause investigation that permanently removed the legacy opt-in gate toggle (`ENFORCE_PASSWORD_GATE`) in favor of the fail-closed three-level server gate now in production.

**Target:** `personal.jyotirmoyb.com` (`jyotirmoy-b/personal-record`)  
**Framework:** Next.js 16.5.1 App Router (Server-Rendered Node.js Runtime)

---

## Step 1: Audit Findings — Why the Gate Did Not Protect the Production Site

Each of the seven audit vectors was inspected against the repository and live production responses (`https://personal.jyotirmoyb.com`):

### 1. Request-Interception File Location, Export & Convention
- **Finding:** Next.js 16.5.1 uses the root `/proxy.ts` convention (the project uses root `/app`, not `/src/app`). `/proxy.ts` exports `export async function proxy(request: NextRequest)` and `export const config = { matcher: [...] }`.
- **Verdict:** The file was at the correct root location and executed on Vercel (confirmed by `GET /src/main.tsx` returning the proxy's recovery script), **but** its internal policy and matcher had critical bypasses detailed below.

### 2. Matcher Exclusions (`/_next/static`, `/_next/image`, `/book/*`, extensions)
- **Finding:**
  1. `/proxy.ts` line 200 configured:
     ```ts
     matcher: ['/((?!_next/static|_next/image|robots\\.txt).*)']
     ```
     and `isStaticFrameworkInternal()` explicitly returned `NextResponse.next()` for all `/_next/static/*` and `/_next/image/*` paths. As a result, unauthenticated clients could fetch client JS and CSS bundles (`/_next/static/immutable/chunks/...`) with HTTP `200`.
  2. `isExceptionRoute()` allowed `/book/*` and `/api/book/*` unconditionally in `proxy.ts` without checking whether the admin toggle (`security.exception_booking_enabled`, default `false`) was actually enabled.
- **Fix:** Set `matcher: ['/:path*']` and remove `/_next/static/*`, `/_next/data/*`, and `/_next/image/*` from the unauthenticated allowlist. Only `/lock` (`GET`), `/api/auth/login` (`POST`), `/api/cron/*` (with `CRON_SECRET`), `/api/ingest/*` (with per-device token), `/robots.txt`, `/favicon.ico`, and `/book/<slug>` (only when the admin toggle is explicitly enabled in `app_settings`) are reachable without a valid session.

### 3. Static Export or SPA Check (`output: 'export'` or Vite Build)
- **Finding:** `next.config.ts` does **not** use `output: 'export'`; the deployment is a server-rendered Next.js 16 App Router build (`next build` / `next start`). However, `app/[[...slug]]/page.tsx` mounted `<ClientApp />` directly whenever `isPasswordGateEnforced()` evaluated to `false`.
- **Fix:** Remove the conditional check in `app/[[...slug]]/page.tsx` so the server page component also unconditionally verifies the session and redirects unauthenticated requests to `/lock`.

### 4. Dependence on `ENFORCE_PASSWORD_GATE` & Silent Fallback (Primary Root Cause)
- **Finding (Primary Root Cause of Production Exposure):**
  1. `proxy.ts` (`isPasswordGateEnforced()`) and `src/lib/auth-server.ts` (`isGateEnforcedInEnv()`) depended on `process.env.ENFORCE_PASSWORD_GATE` (which defaulted to `"false"` in `.env.example`) or checked `siteHash.startsWith('scrypt$')`.
  2. When `ENFORCE_PASSWORD_GATE` was `"false"` or unset and `SITE_PASSWORD_HASH` in Vercel was malformed (e.g., corrupted by double-quoted shell variable expansion `$16384$8$1` → `scrypt6384`), `isPasswordGateEnforced()` returned `false`.
  3. When `isPasswordGateEnforced()` returned `false`:
     - `proxy.ts` line 128 executed `return NextResponse.next()`, letting all unauthenticated requests through.
     - `verifyDatabaseSession()` in `src/lib/auth-server.ts` fell through to an "open preview mode" block (lines 901–938) that automatically created an `admin` session row in embedded `PGlite` (`"dbDriver":"pglite-postgres"`) for every anonymous visitor!
  4. When `DATABASE_URL`, `SESSION_SECRET`, `SITE_PASSWORD_HASH`, `ADMIN_PASSWORD_HASH`, or `CONFIG_ENCRYPTION_KEY` was missing in an environment (such as `DATABASE_URL` missing in Production prior to redeploy), the app silently fell back to ephemeral in-memory keys and embedded `PGlite` instead of failing closed with HTTP `503`.
- **Fix:**
  - Remove `ENFORCE_PASSWORD_GATE` completely from the codebase.
  - Enforce a strict **Startup / Per-Request Self-Check**: if any of `SESSION_SECRET`, `SITE_PASSWORD_HASH`, `ADMIN_PASSWORD_HASH`, `CONFIG_ENCRYPTION_KEY`, or `DATABASE_URL` is missing or malformed, **every** request returns a static `503 Service Unavailable` ("Service not configured") page with no app content, logging only the missing/malformed variable **names**.
  - Remove the "open preview mode" auto-session block from `verifyDatabaseSession()`. The gate may only be relaxed when `NODE_ENV === 'development' && LOCAL_DEV_NO_GATE === '1'` AND `VERCEL` / `VERCEL_ENV` is not set.

### 5. Edge/Runtime Exceptions & Silent `try/catch` Fallthroughs
- **Finding:** `proxy()` did not wrap its top-level execution in a fail-closed `try/catch`, and `isDatabaseIpBlocked()` caught database errors and returned `false`.
- **Fix:** Wrap the gate decision engine in a top-level `try/catch` that never calls `NextResponse.next()` on error — any thrown exception returns `503 Service Unavailable` (or redirects to `/lock`).

### 6. Caching / Prerendering & `/lock` Dependency on `/_next/static`
- **Finding:** Previously, `app/lock/page.tsx` rendered a client React component (`<LockClient />`) wrapped by `app/layout.tsx`. That caused `/lock` HTML to include `<script src="/_next/static/chunks/...">` and `<link rel="stylesheet" href="/_next/static/...">`, requiring `/_next/static` to remain public for the login form to work.
- **Fix:** Serve `GET /lock` as self-contained, server-rendered HTML with inline CSS, a standard HTML `<form method="POST" action="/api/auth/login">`, and a tiny inline show/hide password script — zero external `/_next/static` JS or CSS bundles are referenced or required by `/lock`.

### 7. Client-Side vs. Server-Side Route Checks & Session Revocation
- **Finding:** `proxy.ts` previously verified only the JWT cookie signature (`verifySessionToken`) without checking whether the session row in PostgreSQL `sessions` had been revoked (`revoked_at IS NOT NULL`).
- **Fix:** Both `proxy.ts` (`evaluateGateDecision`) and all `/api/*` handlers verify the `__Host-session` JWT signature, expiration, `SESSION_VERSION`, **and** active unrevoked status in PostgreSQL `sessions`.
