# Personal-Record — Security Architecture & Operations Guide (`docs/SECURITY.md`)

**Production Domain:** `https://personal.jyotirmoyb.com`

---

## 1. Threat Model

### Assets Protected
1. **Personal & Financial Records:** Indian Income Tax & TDS profiles, FD/SIP ladders, portfolio holdings, credit cards, subscriptions, utility meters, and split expenses stored in Neon Postgres.
2. **Encrypted Vault Data & Private Attachments:** Identity documents, passports, insurance policies, secure numbers/credentials, device serial numbers, and uploaded files.
3. **Engineering & Business Records:** Firewall rule audits, TLS certificate monitors, RFC network change plans, SRE runbooks, DR readiness metrics, meeting notes, GST invoices, and inventory ledgers.

### Adversaries & Attack Vectors Considered
- **Unauthenticated Internet Scanners & Bots:** Automated crawlers attempting to fetch pages, JS bundles, `/api/*` routes, `/manifest.webmanifest`, `/sw.js`, or static images without authorization.
- **Online Password Brute-Force & Credential Stuffing:** Attackers guessing site or admin passwords from a single host or rotating IPs within a residential/cloud `/24` IPv4 or `/64` IPv6 subnet.
- **Header Spoofing:** Attackers supplying forged `X-Forwarded-For` headers to evade IP lockout counters.
- **Session Hijacking, CSRF & XSS:** Cross-site request forgery against cookie-authenticated endpoints, cookie theft via JavaScript, or offline cache leakage on shared devices after logout.
- **Database Snapshot Exposure:** Compromised database read access attempting to read sensitive Vault documents or secret numbers (mitigated via browser-side PBKDF2 310,000-iteration AES-256-GCM encryption).

---

## 2. How the Site-Wide Password Gate & Subnet Lockout Work

1. **First Gate — Request Interception (`proxy.ts`):**
   - Intercepts every request (pages, `/api/*`, `/manifest.webmanifest`, `/sw.js`, icons, images) except static Next.js framework internals (`/_next/static/*`, `/_next/image/*`, `/robots.txt`) and the three explicit exception paths.
   - Extracts the client IP from Vercel's platform-verified header (`x-vercel-forwarded-for`, falling back to `x-real-ip`, and only using the rightmost proxy-appended entry of `x-forwarded-for` in local dev—never trusting a client-prepended `X-Forwarded-For` value).
   - **Fast Path:** If the `__Host-session` cookie carries a valid HS256 JWT (valid HMAC-SHA256 signature, not expired, and `v` matches `SESSION_VERSION`), `proxy.ts` skips the database lookup so normal navigation stays fast.
   - **Unauthenticated Path:** Calls `is_ip_blocked(ip)` via the Neon HTTP driver (`@neondatabase/serverless`).
     - If the caller's `/24` (IPv4) or `/64` (IPv6) subnet is blocked, returns a minimal `403 Forbidden` response with no hints or timing leakage.
     - Otherwise redirects page requests to `/lock` and answers `/api/*`, `/manifest.webmanifest`, and `/sw.js` with `401 Unauthorized`.

2. **Login & Escalating Subnet Lockout (`POST /api/auth/login`):**
   - Checks `is_ip_blocked(ip)` first.
   - Verifies the submitted password against `ADMIN_PASSWORD_HASH` and `SITE_PASSWORD_HASH` in constant time (`crypto.timingSafeEqual` on salted `scrypt` output) and enforces a fixed ~400 ms response floor on every attempt.
   - **On Failure:** Calls `register_login_failure(ip, max, window, block)` using parameters from `app_settings` (defaults: **3 attempts** within a **1-hour window** triggers a **24-hour subnet lock**, escalating by strike count `24h -> 48h -> 96h` capped at **7 days**). Locks the entire `/24` IPv4 or `/64` IPv6 subnet in `ip_blocks` and logs the attempt in `auth_attempts` and `audit_log`.
   - **On Success:** Calls `register_login_success(ip)` (clearing `ip_failures` for the subnet), inserts a row in `sessions`, issues an HS256 JWT in `__Host-session` (`HttpOnly; Secure; SameSite=Strict; Path=/`, default lifetime 12 hours), and writes an `audit_log` entry.

3. **Second Gate — Route-Handler Database Verification:**
   - Every `/api/*` route handler calls `verifyDatabaseSession()`, which re-verifies the JWT's `sid` against the Postgres `sessions` table (`revoked_at IS NULL AND expires_at > now()`). Revoking a session row on logout immediately invalidates API access even before the JWT's `exp` timestamp.

4. **Hardened PWA Service Worker (`public/sw.js`):**
   - Never precaches anything on `install`.
   - Caches static icon/manifest assets only after receiving `SESSION_AUTHENTICATED` from an authenticated session, never caches HTML/JSON/attachments, and purges all Cache Storage on logout (`LOGOUT_PURGE`) or whenever any fetch returns HTTP `401`.

---

## 3. How to Rotate the Password & Sign Everyone Out

1. Generate a new salted `scrypt` hash locally without echoing your password to the terminal or shell history:
   ```bash
   npm run hash-password
   ```
   Type your new password twice when prompted. The script prints **only** the `scrypt$16384$8$1$<saltB64>$<hashB64>` string to `stdout`.
2. In **Vercel → Project Settings → Environment Variables**:
   - Update `SITE_PASSWORD_HASH` (or `ADMIN_PASSWORD_HASH` for the admin console).
   - Increment `SESSION_VERSION` (for example, from `"1"` to `"2"`). Bumping `SESSION_VERSION` immediately invalidates all previously issued `__Host-session` JWTs across all browsers and installed PWAs.
3. Trigger a redeploy in Vercel (or push to `main`).

---

## 4. How to Unlock Yourself (Emergency Subnet Unlock)

If you accidentally trigger 3 failed password attempts and lock your `/24` or `/64` subnet:

### Option A — CLI Script (from a machine with `DATABASE_URL`)
```bash
npm run db:unlock -- 203.0.113.0/24
```

### Option B — Neon SQL Editor (in the Neon Console)
Run the following SQL directly in the Neon SQL Editor:
```sql
update ip_blocks
set released_at = now(), released_by = 'manual'
where subnet = '203.0.113.0/24'::cidr;

delete from ip_failures
where subnet = '203.0.113.0/24'::cidr;
```

### Option C — Admin Security Console (`/admin/security`)
Sign in from another network (e.g., mobile hotspot or home fiber), open `/admin/security`, and click **Unlock** next to the locked CIDR in **Locked Subnets (`ip_blocks`)**.

---

## 5. Known Limits & Mitigations

- **Carrier-Grade NAT (CGNAT) `/24` Collisions:** Mobile carriers often share a single public IPv4 address or `/24` block across many subscribers. A lockout triggered on one mobile IP will block that `/24` for the duration of the lock window.
  - **Mitigations:**
    1. Add your trusted home/office/VPN CIDR ranges to **`ip_allowlist`** in `/admin/security` (allowlisted ranges are never locked out by failed attempts, though they still require the password).
    2. Tune the base lockout duration (`security.lockout_hours`) in `/admin/security`.
    3. Use `npm run db:unlock -- <cidr>` or the Neon SQL Editor for instant release.
- **Explicit Exceptions (`/api/cron/*`, `/api/ingest/*`, `/book/<slug>`):**
  - Only `/api/cron/*` (protected by `CRON_SECRET` Bearer authentication) is enabled by default.
  - `/api/ingest/*` (protected by salted `scrypt` per-device tokens + per-IP/per-device rate limits) and `/book/<slug>` (protected by rate limits + Cloudflare Turnstile / hCaptcha) default to **OFF** and must be explicitly enabled in `/admin/security`.

---

## 6. Admin Area (`/admin`), 15-Minute Elevation & Settings Security

1. **15-Minute Sliding Admin Elevation (`/api/admin/elevate`):**
   - Accessing `/admin` requires both a valid site session AND a second password checked against `ADMIN_PASSWORD_HASH`.
   - Elevation is recorded on `sessions.is_admin` with a **15-minute sliding activity window** (`security.admin_elevation.<sid>`). After 15 minutes of inactivity, elevation automatically expires and drops `sessions.is_admin = false`.
   - Failed admin elevation attempts count toward the same `/24` IPv4 and `/64` IPv6 subnet lockout (`register_login_failure`).

2. **Settings Precedence & AES-256-GCM Secret Encryption (`src/lib/admin-settings.ts`):**
   - Every setting resolves in strict precedence order: **`database (app_settings)` $\rightarrow$ `environment variable` $\rightarrow$ `built-in default`**, and the UI displays a badge (`source: db`, `source: env`, or `source: default`) for every value.
   - Secrets stored in `app_settings` (SMTP password, Resend API key, Telegram Bot token) are encrypted at rest using **AES-256-GCM** with `CONFIG_ENCRYPTION_KEY` in `v1:iv:tag:ciphertext` format.
   - Secrets are **write-only** in the UI and masked on every API response (`"set (••ab)"` or `"not set"`).
   - Environment-only keys (`DATABASE_URL`, `SESSION_SECRET`, `SITE_PASSWORD_HASH`, `ADMIN_PASSWORD_HASH`, `CONFIG_ENCRYPTION_KEY`, `CRON_SECRET`) are rejected from ever being written to `app_settings` and are displayed as read-only status badges.
   - Every configuration change writes an immutable `audit_log` entry recording **key names only, never secret values**.

3. **Daily Cron (`/api/cron/daily`) & Resilient Outbox Worker (`src/lib/outbox-worker.ts`):**
   - Configured in `vercel.json` (`"schedule": "30 2 * * *"` / 08:00 IST) and protected by `CRON_SECRET` Bearer authentication.
   - Scans certificate/domain/document/warranty expiries, subscription & credit card due dates, overdue maintenance & DR drills, appointments, and low stock across Postgres tables, enqueues digest notifications in `notifications_outbox`, and dispatches via SMTP (`nodemailer`) or Resend with exponential backoff (`60s -> 300s -> 900s -> 3600s`) and credential-redacted `last_error` reporting.

