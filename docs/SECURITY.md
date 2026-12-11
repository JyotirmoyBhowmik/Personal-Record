# Personal-Record Security Architecture & Three-Level Access Control

This document defines the server-enforced security model implemented across **Personal-Record (`personal.jyotirmoyb.com`)** and verified by `tests/access-control-levels.test.ts`, `tests/site-gate-and-lockout.test.ts`, `tests/gate-decision.test.ts`, `tests/admin-area.test.ts`, `tests/auth.test.ts`, and `tests/final-go-live-audit.test.ts`.

---

## 1. Access-Level Summary Table (Server-Enforced)

UI hiding is never treated as security. Every rule below is enforced in Next.js edge gate (`proxy.ts` / `src/lib/gate-decision.ts`) and inside the server route handlers (`src/lib/api-guard.ts`, `src/lib/auth-server.ts`) backed by PostgreSQL (`sessions`, `app_settings`, `ip_blocks`, `audit_log`).

| Level | Credential / Verification | Timeout / Scope | What It Grants | Rejection Behavior |
| :--- | :--- | :--- | :--- | :--- |
| **Unauthenticated (Level 0)** | None | Pre-auth only | Standalone `GET /lock` HTML form, `POST /api/auth/login`, first-run `POST /api/auth/setup`, public `/robots.txt`, `/favicon.ico`; machine-auth (`/api/cron/*`, `/api/ingest/*`) & gated `/book/*` when toggled ON | Page routes & legacy `/settings*`: `307` -> `/lock`; API & `/_next/static/*`: `401` (`no-store`); Locked subnet: `403` |
| **Level 1 — Site Password** | `SITE_PASSWORD_HASH` (scrypt) via `/api/auth/login`; grants `__Host-session` (`HttpOnly; Secure; SameSite=Strict`) + `sessions` DB row + per-session `csrf_token` | Configured `sessionLifetimeHours` (default 12h) | App shell, Home launcher, non-sensitive Personal & Professional modules, non-bulk single-module CRUD, client AI/analysis/cert utilities, `/api/health`, `/api/auth/session` | Missing/expired/revoked session -> `401` (API) / `307 -> /lock` (HTML) |
| **Level 2 — Sensitive Module Unlock** | Extra unlock code (separate from site & admin passwords), scrypt-hashed in `app_settings` (`security.sensitive_unlock_hash`), verified server-side via `POST /api/auth/sensitive` | **5 minutes idle** (`sessions.sensitive_unlocked_until`, sliding on active Level 2 API calls); manual lock via `DELETE /api/auth/sensitive`; brute-force throttled (5 fails -> 120s cooldown) | Server APIs & attachments for **Documents Vault** (`document-vault`), **Secure Notes & Numbers** (`notes-vault` / `notes`), **Secrets Scanner** (`secrets-scanner`), `file-attachments`, and any module dynamically flagged `sensitive: true` in `registry.module_overrides`. Client-side Vault AES-256-GCM passphrase remains strictly in the browser and is never sent to the server. | Without unlock or after 5m idle -> `403` (`SENSITIVE_UNLOCK_REQUIRED` / `SENSITIVE_UNLOCK_EXPIRED` / `SENSITIVE_CODE_UNCONFIGURED`) |
| **Level 3 — Admin Elevation** | Separate admin password verified against `ADMIN_PASSWORD_HASH` (Vercel env) via `POST /api/admin/elevate` | **15 minutes of activity** (`sessions.admin_elevated_until`, sliding on elevated requests); wrong attempts count toward the same `/24` IPv4 / `/64` IPv6 subnet lockout | All `/admin/*` & `/api/admin/*` endpoints, settings reads/writes, email & alert config, module enable/reorder/sensitive toggles, IP allowlist, session revocation, ingest token management, dry-run backup preview, reference tables (`/api/reference-data`), and audit log | No session -> `401`; Level 1 only or expired 15m elevation -> `403` (`ADMIN_ELEVATION_REQUIRED` / `ADMIN_ELEVATION_EXPIRED`); Locked subnet -> `423` / `429` |
| **Level 3 + Step-Up Re-Authentication** | Re-enter admin password (`stepUpPassword`) checked fresh against `ADMIN_PASSWORD_HASH` even while inside an active 15m elevation window | Single destructive/security/export operation; wrong attempts count toward the same subnet lockout | **Full encrypted backup export**, **backup import/restore (`commit`)**, **changing the site password hint**, **setting/changing the Level 2 unlock code**, **unlocking a blocked `/24` or `/64` subnet**, **purging archived trash**, and **deleting all data** | Missing or wrong `stepUpPassword` -> `403` (`STEP_UP_REQUIRED` / `STEP_UP_INVALID`) or `423` if subnet locked |

> Note: Client-side browser PIN storage (`pinConfig` in IndexedDB) is completely removed. `AppContext` purges any legacy `pinConfig` entry on startup and relies solely on `/api/auth/sensitive`.

---

## 2. CSRF, Origin & Cookie Hardening

- **Cookie Policy:** `__Host-session` is minted with `HttpOnly; Secure; SameSite=Strict; Path=/`.
- **State-Changing Request Enforcement (`POST`, `PUT`, `PATCH`, `DELETE`):**
  - Every cookie-authenticated mutating API route calls `requireApiAccess` / `requireAuthenticatedApiPost`, which verifies:
    1. HTTP method is `POST`, `PUT`, `PATCH`, or `DELETE` (state changes never run on `GET`/`HEAD`).
    2. `Origin` header is present, not `"null"`, and its parsed `.host` exactly matches `X-Forwarded-Host` / `Host` (`verifySameOriginRequest`).
    3. `X-CSRF-Token` header matches `sessions.csrf_token` (32 random bytes base64url) using HMAC-normalized constant-time comparison (`verifyCsrfTokenForSession`).
- **Pre-Session Auth Endpoints (`/api/auth/login`, `/api/auth/setup`) & Public Booking (`POST /api/book/[slug]`):** Require strict matching `Origin` header (`verifySameOriginRequest`).

---

## 3. Settings Precedence Model & Encrypted Backups

- **Settings Model (`src/lib/admin-settings.ts`):** Effective values resolve in order **`DB (app_settings) > Env var > Default`**.
- **Secrets at Rest:** Secrets (SMTP password, Resend API key, Telegram bot token, Gemini API key, VirusTotal API key) are encrypted with **AES-256-GCM** using `CONFIG_ENCRYPTION_KEY`, stored write-only, and returned masked (`set (••xx)` / `not set`).
- **Env-Only Vercel Variables (Read-Only):** `DATABASE_URL`, `SESSION_SECRET`, `SITE_PASSWORD_HASH`, `ADMIN_PASSWORD_HASH`, `CONFIG_ENCRYPTION_KEY`, and `CRON_SECRET` are marked `"Managed in Vercel"` and can never be edited or revealed by any API or UI route.
- **Passphrase-Encrypted Backups:**
  - Full server exports (`POST /api/admin/backup { action: 'export' }`) require Level 3 + Step-Up + an export-time passphrase (`AES-256-GCM`, `PBKDF2-SHA256` 310,000 iterations).
  - Client `exportVersionedBackup` rejects unencrypted JSON whenever sensitive modules (`document-vault`, `notes-vault`, `secrets-scanner`, etc.) are present.
  - Imports require Level 3 dry-run preview (`action: 'preview'`) and Step-Up confirmation (`action: 'restore'` / `mode: 'commit'`).

---

## 4. Audit Logging

- All Level 2 (`level2.unlocked`, `level2.unlock_failed`, `level2.locked`, `level2.unlock_code_updated`, `level2.access_denied`, sensitive CRUD/attachment reads/writes) and Level 3 (`auth.admin_elevated`, `auth.admin_elevate_failed`, `auth.admin_elevation_dropped`, `admin.step_up_verified`, `admin.step_up_failed`, `settings.*`, `security.*`, `admin.modules_updated`, `admin.backup_*`, `data.purge_trash`, `data.delete_all_data`, `admin.reference_data_viewed`) actions are logged in Postgres `audit_log` with `actor`, `created_at` timestamp, normalized `ip`, `action`, and `target`. Secret values and passphrases are never written to `audit_log`.

---

## 5. Complete Route-to-Access-Level Inventory

### 5A. UI & Edge Routes

| Route Pattern | Minimum Level Required | Behavior & Enforcement Notes |
| :--- | :--- | :--- |
| `/lock`, `/login` | Public (Level 0) | Self-contained HTML password form (shows configured non-secret `sitePasswordHint` if unlocked); blocked (`403`) on locked subnets; redirects if already Level 1 |
| `/book`, `/book/[slug]` | Public if `publicBookingExceptionEnabled` is ON, else **Level 1** | Default OFF (`307 -> /lock`); rate-limited & Turnstile/hCaptcha-verified when toggled ON |
| `/` , `/home`, `/dashboard` | **Level 1** | Unauthenticated `307 -> /lock`; Home launcher |
| `/settings` | **Level 1** (redirects `307` -> `/admin/settings`) -> **Level 3** UI gate | Unauthenticated requests receive `307 -> /lock` (serves zero settings content or reveal); authenticated requests redirect to `/admin/settings` which prompts for Level 3 elevation |
| `/settings/backup` | **Level 1** (redirects `307` -> `/admin/backup`) -> **Level 3** UI gate | Unauthenticated requests receive `307 -> /lock`; authenticated requests redirect to `/admin/backup` which prompts for Level 3 elevation |
| `/personal/money/*`, `/personal/home/*`, `/personal/kitchen-food/*`, `/personal/wardrobe-things/*`, `/personal/learn-ai/*` (standard modules & group landings) | **Level 1** (or **Level 2** if marked `sensitive` in Admin Modules) | All 301 legacy aliases (`/personal/tax-tds`, etc.) require session or redirect to their canonical gated path without content |
| `/personal/vault`, `/personal/vault/documents` (`document-vault`) | **Level 1 + Level 2** | Module shell enforces server-verified Level 2 unlock code (5m idle) before loading records; Document AES-256-GCM passphrase stays client-side |
| `/personal/vault/notes` (`notes-vault`) | **Level 1 + Level 2** | Enforces server-verified Level 2 unlock code (5m idle); sensitive note AES-256-GCM passphrase stays client-side |
| `/professional/network-security/secrets-scanner` (`secrets-scanner`) | **Level 1 + Level 2** | Enforces server-verified Level 2 unlock code (5m idle) |
| `/professional/*` (all non-sensitive cloud, network, productivity, business modules & group landings) | **Level 1** (or **Level 2** if marked `sensitive` in Admin Modules) | Unauthenticated `307 -> /lock` |
| `/admin` | **Level 1** shell -> **Level 3** elevation required | Normal sidebar contains a single `"Admin"` link; hides all panels & requests `/api/admin/elevate` until Level 3 elevated for 15m |
| `/admin/settings` | **Level 1** shell -> **Level 3** (Step-Up for site password hint) | Encrypted settings DB>Env>Default view, AI/VT keys, Vercel env-only read-only status, local appearance defaults |
| `/admin/backup` | **Level 1** shell -> **Level 3 + Step-Up** | Passphrase-encrypted export (Step-Up) & diff-previewed import/restore (Step-Up) |
| `/admin/security` | **Level 1** shell -> **Level 3 + Step-Up** | Set/rotate Level 2 unlock code (Step-Up), site password hint (Step-Up), unlock blocked subnet (Step-Up), allowlist, lockout policy, sessions, device tokens |
| `/admin/email` (`/admin/email-alerts` redirects) | **Level 1** shell -> **Level 3** | SMTP/Resend email ID & secrets (write-only AES-256-GCM), Telegram, alert rules, test email, outbox |
| `/admin/modules` | **Level 1** shell -> **Level 3** | Enable/disable, reorder, group, pin, mark sensitive |
| `/admin/data` | **Level 1** shell -> **Level 3 + Step-Up** | Table stats, migrations, Purge Trash (Step-Up), Danger Zone Delete All Data (Step-Up) |
| `/admin/audit` (`/admin/audit-log` redirects) | **Level 1** shell -> **Level 3** | Level 2 & Level 3 chronological audit log filter & CSV export |
| `/admin/reference-data` | **Level 1** shell -> **Level 3** | Indian tax slabs, surcharge/cess/87A, GST rates, cloud pricing, security patterns |

### 5B. Backend API Routes

| API Endpoint | Methods | Required Level | Origin + CSRF | Step-Up Required | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/api/auth/login` | `POST` | Public (Level 0) | Matching `Origin` | No | Verifies Level 1 Site Password (or `scope=admin` if active session); issues `SameSite=Strict` `__Host-session` & `csrf_token`; 3-strike `/24`·`/64` lockout |
| `/api/auth/setup` | `POST` | Public (first-run only) | Matching `Origin` | No | One-time bootstrap claim when no password env/hash exists |
| `/api/auth/session` | `GET` | **Level 1** (`401` if unauth) | `GET` (no mutation) | No | Returns `csrfToken`, `level2` (5m idle), and `level3` (15m active) status |
| `/api/auth/sensitive` | `GET`, `POST`, `DELETE` | **Level 1** | **Yes** (`POST`, `DELETE`) | No | `GET`: Level 2 status; `POST`: verify Level 2 code (sets 5m idle window, audits); `DELETE`: lock Level 2 immediately |
| `/api/auth/logout` | `POST` | **Level 1** | **Yes** | No | Revokes session, clears `__Host-session`, clears `level2`/`level3` windows, returns `Clear-Site-Data` |
| `/api/health` | `GET` | **Level 1** | `GET` | No | Verifies session, returns DB status & latest migration version |
| `/api/admin/elevate` | `GET`, `POST`, `DELETE` | **Level 1** | **Yes** (`POST`, `DELETE`) | N/A (`POST` checks `ADMIN_PASSWORD_HASH`) | `POST` grants 15m activity window; failures increment same subnet lockout; `DELETE` drops elevation |
| `/api/admin/overview` | `GET`, `POST` | **Level 3** (`401` none, `403` L1/expired) | **Yes** (`POST`) | **Yes** on `purge-trash`, `delete-all-data`, `record-backup-timestamp` | Reads & saves settings (`DB>Env>Default`), email/alerts, module overrides, reference data, trash purge, delete-all, audit log |
| `/api/admin/security` | `GET`, `POST` | **Level 3** (`401` none, `403` L1/expired) | **Yes** (`POST`) | **Yes** on `unlock-subnet`, `set-sensitive-unlock-code`, `set-site-password-hint` | Manages Level 2 unlock code hash, site password hint, subnet blocks, allowlist, lockout policy, session revoke, device tokens |
| `/api/admin/backup` | `POST` | **Level 3** (`401` none, `403` L1/expired) | **Yes** | **Yes** on `export` & `restore` | Passphrase-encrypted AES-GCM PBKDF2 full export (`export`), non-destructive diff (`preview`), Step-Up commit (`restore`) |
| `/api/reference-data` | `GET` | **Level 3** (`401` none, `403` L1/expired) | `GET` | No | Serves admin-configured tax slabs, GST rates, price tables, patterns; audits view |
| `/api/import` | `POST` | **Level 3** (`401` none, `403` L1/expired) | **Yes** | **Yes** on `mode: 'commit'` | Legacy bulk import preview & Step-Up commit |
| `/api/[module]` (`list`, `get`, `create`, `update`, `delete`) | `GET`, `POST`, `PATCH`, `PUT`, `DELETE` | **Level 1** (or **Level 2** when module or dynamic override is sensitive) | **Yes** (`POST`, `PATCH`, `PUT`, `DELETE`) | No | `document-vault`, `notes-vault`, `notes`, `secrets-scanner`, `file-attachments`, and sensitive-flagged modules return `403` until Level 2 unlock (5m idle) + audit log |
| `/api/[module]/export` | `GET` | **Level 3** (plus **Level 2** if sensitive) | `GET` | No | Bulk module export gated at Level 3 (+ Level 2 for sensitive modules) |
| `/api/[module]/import` | `POST` | **Level 3** (plus **Level 2** if sensitive) | **Yes** | **Yes** on `mode: 'commit'` | Bulk module import dry-run preview & Step-Up commit |
| `/api/records` | `GET`, `POST` | **Level 1** (standard single collection); **Level 2** (sensitive collection); **Level 3 + Step-Up** (no collection / `sync-snapshot`) | **Yes** (`POST`) | **Yes** on `op: 'sync-snapshot'` | Aliased sync (`vaultItems`, `notesEntries`, etc.) enforces Level 2; bulk `sync-snapshot` enforces Level 3 + Step-Up |
| `/api/attachments/[[...id]]` | `GET`, `POST` | **Level 1** (non-sensitive module); **Level 2** (`document-vault`, `notes-vault`, `secrets-scanner`, or sensitive module) | **Yes** (`POST`) | No | Checks `module_id` sensitivity on both upload metadata & existing DB row before streaming signed attachment; audits sensitive access |
| `/api/ai`, `/api/analyze-url`, `/api/check-cert`, `/api/notify`, `/api/portfolio-nav`, `/api/ingest-token` | `POST` (and `DELETE` on `/api/ingest-token`) | **Level 1** | **Yes** | No | Per-IP rate-limited, same-origin + CSRF protected tools |
| `/api/calendar/reminders` | `GET`, `POST` | **Level 1** (+ **Level 2** for sensitive target write-backs) | **Yes** (`POST`) | No | Aggregates all 17+ `ReminderSource` entries via `Promise.all` (paginated); `POST` mark-done/snooze enforces Level 2 on sensitive targets |
| `/api/calendar/ics` | `GET` | **Level 1** (+ **Level 2** optional for sensitive items) | `GET` | No | Authenticated RFC 5545 `.ics` download (`Asia/Kolkata` `VTIMEZONE`) |
| `/api/calendar/feed/[token]` | `GET`, `HEAD` | Optional explicit gate exception (**default OFF** in `/admin/security`) | `GET`/`HEAD` only | **Step-Up** to toggle/rotate/revoke | Returns `404` whenever disabled, missing, revoked, or wrong token; 256-bit SHA-256 hashed token (`calendar_feed_tokens`), DB rate-limited, every request audit-logged, strictly titles + dates only (zero amounts, doc numbers, or Level 2 items) |
| `/api/links` | `GET`, `POST`, `DELETE` | **Level 1** | **Yes** (`POST`, `DELETE`) | No | Typed cross-module links (`record_links`); locked Level 2 targets are redacted server-side to title-only without metadata |
| `/api/tags` | `GET`, `POST`, `PATCH`, `DELETE` | **Level 1** | **Yes** (`POST`, `PATCH`, `DELETE`) | No | Global tags (`global_tags`, `record_tags`); locked Level 2 tagged records are redacted server-side to title-only |
| `/api/needs-attention` | `GET` | **Level 1** | `GET` | No | Aggregates 17+ reminder sources, low stock, unpaid invoices, backup/DR failures, and DB health; respects quiet hours (`Asia/Kolkata`) and Level 2 locks |
| `/api/net-worth/live` | `GET`, `POST` | **Level 2** (`401` none, `403` locked) | **Yes** (`POST`) | No | Live server-computed Net Worth (Assets minus Liabilities across modules) & manual monthly snapshot capture |
| `/api/loans/import` | `POST` | **Level 2** (`401` none, `403` locked) | **Yes** | No | LoanJB & Udhaar JSON/CSV field-mapped dry-run preview & `external_ref` deduplicated commit |
| `/api/cron/[[...task]]` | `GET`, `POST` | Machine Auth (`CRON_SECRET` Bearer) + toggle | Bearer Secret | No | Daily alerts digest, automated monthly Net Worth snapshot (`net-worth-snapshot`), & scheduled maintenance |
| `/api/ingest/[endpoint]` | `POST` | Machine Auth (Hashed per-device Bearer token) + toggle | Bearer Token | No | Homelab & DR telemetry ingest |
| `/api/book/[slug]` | `GET`, `POST` | Public if booking exception toggle ON, else **Level 1** | Matching `Origin` (`POST`) | No | Default OFF; rate-limited + Captcha when ON |
| `/api/settings*`, `/api/backup*` (retired/non-existent) | All | Blocked (`401` unauth / `404` auth) | N/A | N/A | Serves zero data unauthenticated; settings/backup consolidated under `/api/admin/*` |

---

## 6. SSRF, Input Validation, CSP & Logout Cache Purge

- **SSRF Defense (`assertPublicHostname`):** Enforces `http:`/`https:`, blocks RFC1918/loopback/link-local/metadata/CGNAT/hex-IP literals, re-validates redirect hops (max 3), and pins resolved IPs.
- **CSV Formula Injection:** Sanitizes leading `=`, `+`, `-`, `@`, `\t`, `\r` cells.
- **No Production Source Maps & Hardened Headers (`next.config.ts`):** `productionBrowserSourceMaps: false`, `CSP` (`frame-ancestors 'none'`, `form-action 'self'`), `HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`.
- **Logout Purge:** `POST /api/auth/logout` revokes the Postgres session row, clears level 2/3 windows, clears `__Host-session` (`SameSite=Strict`), sends `Clear-Site-Data: "cache", "storage"`, and purges client IndexedDB / Cache Storage.
