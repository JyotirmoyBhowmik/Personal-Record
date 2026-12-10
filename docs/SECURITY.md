# Personal-Record Security Architecture & Threat Model

This document details the security controls implemented across **Personal-Record (`personal.jyotirmoyb.com`)** and verified by the automated test suites (`tests/security-foundation.test.ts` and `tests/final-go-live-audit.test.ts`).

---

## 1. Zero-Trust Password Gate & Session Validation (`proxy.ts`)

- **Default-Deny Gate:** When `ENFORCE_PASSWORD_GATE=true`, `proxy.ts` intercepts every incoming HTTP request before rendering any page, API route, or static asset.
- **Zero Unauthenticated Leakage:**
  - Unauthenticated requests to HTML routes (`/`, `/personal/*`, `/professional/*`, `/admin/*`) receive an immediate `307 Temporary Redirect` to `/lock`.
  - Unauthenticated requests to `/api/*`, `/manifest.webmanifest`, `/sw.js`, `/icon.svg`, and source map paths (`*.map`) receive `401 Unauthorized` with `Cache-Control: no-store`.
  - Only `/lock`, `/api/auth/login`, `/api/auth/status`, `/api/cron/reminders` (protected by `CRON_SECRET`), `/api/ingest/*` (protected by per-device Bearer token hash), and `/book/*` + `/api/book/*` (public appointment booking slot page, rate-limited) are reachable without a session cookie.
- **Database-Backed Session Verification:**
  - Sessions are signed with HMAC-SHA256 using a key derived from `SITE_PASSWORD_HASH` + `SESSION_VERSION` and stored in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie (`__Host-pr_session` in production).
  - Every `/api/*` handler calls `requireAuthSession()` / `verifyActiveSessionInDb()`, which queries the `sessions` table in PostgreSQL to confirm the row exists, `revoked_at IS NULL`, `expires_at > NOW()`, and `session_version` matches the current environment.
- **Step-Up Admin Elevation (15-Minute Window):**
  - Accessing `/admin/*` or `/api/admin/*` requires a separate password verified against `ADMIN_PASSWORD_HASH` via `/api/auth/admin/elevate`, granting `admin_elevated_until = NOW() + INTERVAL '15 minutes'` on the session row.

---

## 2. Subnet Lockout (`/24` IPv4 & `/64` IPv6)

- **Shared Database State:** Login failures are tracked in PostgreSQL (`login_attempts` and `subnet_locks`), ensuring state is shared across all serverless cold starts and isolates.
- **Subnet Normalization:** Client IPs extracted from trusted Vercel headers (`x-vercel-forwarded-for` / `x-forwarded-for`) are normalized to `/24` for IPv4 (e.g., `203.0.113.45` → `203.0.113.0/24`) and `/64` for IPv6.
- **3-Strike Lockout:** Three failed login attempts within 15 minutes insert an active lock row in `subnet_locks` (`locked_until = NULL` or configurable cooldown) and enqueue a `security_alert` notification in `notification_outbox`.
- **Trusted IP Allowlist:** Static home/office CIDRs added in `/admin/security` (`ip_allowlist`) are exempt from accidental carrier-NAT lockouts.

---

## 3. Cryptography & Zero-Knowledge Vault

- **Password Hashing:** `scripts/hash-password.mjs` hashes passwords with Argon2id (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 4`); `src/lib/password-hash.ts` verifies both Argon2id and PBKDF2-SHA512 hashes using constant-time comparison (`crypto.timingSafeEqual`).
- **Browser-Side AES-256-GCM Vault (Documents & Notes Vault):**
  - Sensitive records in **Documents Vault (`vault_documents`)** and **Notes & Numbers Vault (`vault_notes`)** are encrypted in the browser using WebCrypto (`PBKDF2-SHA256` with 250,000 iterations + `AES-256-GCM` with random 16-byte salt and 12-byte IV).
  - Only the ciphertext envelope (`ciphertext`, `iv`, `salt`, `iterations`, `alg`) is sent to PostgreSQL, saved in local caches, included in JSON/CSV exports, or indexed for search. `plaintext_body` is enforced as `NULL` for sensitive items.
  - The Vault passphrase is held only in volatile memory and auto-locks after 5 minutes of inactivity.
- **Server-Side Secret Encryption (`CONFIG_ENCRYPTION_KEY`):**
  - Secret rows in `app_settings` (such as SMTP credentials or Gemini API keys configured via `/admin/integrations`) are encrypted at rest with AES-256-GCM using a 32-byte key derived from `CONFIG_ENCRYPTION_KEY`.
  - API responses from `/api/admin/settings` mask all secret values (`••••••••`) and never return plaintext credentials to the browser.

---

## 4. SSRF Protections, Input Validation & Rate Limiting

- **SSRF Defense (`assertPublicHostname` & `handleAnalyzeUrlRequest`):**
  - Enforces `http:` and `https:` schemes only (blocks `file:`, `ftp:`, `gopher:`, `javascript:`, `data:`).
  - Resolves A and AAAA records and blocks loopback (`127.0.0.0/8`, `::1`), RFC1918 private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local and cloud metadata endpoints (`169.254.0.0/16`, `fe80::/10`), CGNAT (`100.64.0.0/10`), multicast, and numeric/hex IP literals (`2130706433`).
  - Pins outbound sockets to the validated IP address (`finalResolvedIp`) to prevent DNS-rebinding attacks between resolution and connection.
  - Validates every HTTP redirect hop (`301`/`302`/`303`/`307`/`308`, max 3 hops) through `assertPublicHostname` before following.
- **Zod Validation & Rate Limiting:**
  - Every `/api/*` write handler validates request payloads with strict Zod schemas (`safeParse`) and enforces per-subnet/per-user token-bucket rate limits (`checkRateLimit`).
- **CSV Formula-Injection Defense:**
  - All CSV exports sanitize cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` via `sanitizeCsvCell()` so spreadsheets never execute injected formulas.

---

## 5. Content Security Policy (CSP), Source Maps & Logout Cache Purge

- **Production Source Maps Disabled:** `next.config.ts` sets `productionBrowserSourceMaps: false`, and `proxy.ts` blocks `.map` requests with `401 Unauthorized`.
- **Hardened Security Headers (`next.config.ts`):**
  - `Content-Security-Policy`: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' https://api.mfapi.in; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`
  - `Strict-Transport-Security`: `max-age=63072000; includeSubDomains; preload`
  - `X-Content-Type-Options`: `nosniff`
  - `X-Frame-Options`: `DENY`
  - `Referrer-Policy`: `strict-origin-when-cross-origin`
- **Logout Cache & Storage Purge:**
  - `POST /api/auth/logout` revokes the session row in PostgreSQL, clears the session cookie, returns `Clear-Site-Data: "cache", "storage"`, and triggers the client + Service Worker `LOGOUT_PURGE` handler to wipe IndexedDB, `localStorage`, `sessionStorage`, and all Cache Storage buckets.
