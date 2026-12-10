# Personal-Record (`personal.jyotirmoyb.com`) — Final Go-Live Report

**Date:** December 2026  
**Target Domain:** `https://personal.jyotirmoyb.com`  
**Stack:** Next.js App Router (TypeScript), Neon Serverless PostgreSQL (`@neondatabase/serverless` + PGlite test parity), Tailwind CSS v4, `Decimal.js`, WebCrypto AES-256-GCM, Vitest.

---

## 1. What Was Built

1. **Zero-Trust Security Foundation & Subnet Lockout (`0001_foundation.sql`, `proxy.ts`):**
   - Server-enforced password gate blocking 100% of unauthenticated traffic to HTML pages, API endpoints, PWA manifest (`/manifest.webmanifest`), Service Worker (`/sw.js`), icons, and source maps (`*.map`).
   - Database-backed session rows (`sessions`) with `SESSION_VERSION` global revocation and 15-minute step-up admin elevation (`ADMIN_PASSWORD_HASH`).
   - Shared PostgreSQL `/24` IPv4 and `/64` IPv6 subnet lockout (`login_attempts`, `subnet_locks`) after 3 failed attempts, with trusted CIDR allowlisting (`ip_allowlist`) and emergency CLI unlock (`npm run db:unlock`).
   - Production source maps disabled (`productionBrowserSourceMaps: false`), strict Content-Security-Policy (CSP) and HSTS headers configured, and `Clear-Site-Data: "cache", "storage"` + Service Worker cache purge on logout.
2. **Admin Console (`/admin/*` — 6 Elevated Tabs):**
   - **Overview:** System health diagnostics (`/api/health`), database latency, schema migration version (`0020_professional_business_ext.sql`), and module health counters.
   - **Integrations:** Encrypted server-side settings (`CONFIG_ENCRYPTION_KEY`) for SMTP/Resend and Gemini API keys with a one-click **Send Test Email** inspector.
   - **Reference Data:** Editable Indian FY 2025-26 tax regimes, slabs, surcharges, 87A rebates, section caps, and GST SAC/HSN rates labeled *"verify with the Income Tax Department / CBIC"*.
   - **Security:** Active sessions, active `/24` and `/64` subnet locks with one-click unlock, and trusted IP allowlist management.
   - **Notifications Outbox:** Transactional outbox queue (`notification_outbox`) with daily digest dispatch (`/api/cron/reminders`) and retry tracking.
   - **Data & Audit:** Daily AES-256-GCM encrypted full-workspace backup export (`.enc.json`), dry-run restore preview and merge/replace restore, and immutable audit trail (`audit_log`).
3. **All 17 Personal Modules (Groups 1–6) & All 15 Professional Modules (Groups 1–4):**
   - Backed by 20 SQL migrations (`0001` through `0020`), shared deterministic engines (`Decimal.js` financial calculators, append-only `stock_ledger`, Leitner `flashcardEngine`, IST slot generator, SSRF-safe URL inspector), unified `Ctrl+K` search, Home dashboard attention hooks, and formula-safe CSV/JSON exports.
4. **CI/CD & Secret Hygiene (`.github/workflows/ci.yml`, `scripts/scan-secrets.mjs`):**
   - Automated GitHub Actions pipeline executing repository secret scan (`npm run scan:secrets`), lint, type-check, transactional migration dry-run, 27 Vitest test suites, and production build verification with zero `.map` file emission.

---

## 2. Environment Variables Checklist (Names Only — Never Values)

Confirm the following variable names are configured in Vercel for **Production** and **Preview**:

- `DATABASE_URL`
- `ENFORCE_PASSWORD_GATE`
- `SITE_PASSWORD_HASH`
- `ADMIN_PASSWORD_HASH`
- `SESSION_VERSION`
- `CONFIG_ENCRYPTION_KEY`
- `CRON_SECRET`
- Optional (or configured encrypted inside `/admin/integrations`): `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `NOTIFY_EMAIL_TO`, `RESEND_API_KEY`, `GEMINI_API_KEY`

---

## 3. What Was Deferred & Known Operational Limits

1. **Private-LAN Homelab Checks Require the Home Agent:**
   - Because Vercel serverless functions run on public cloud infrastructure and enforce strict SSRF blocks against RFC1918/loopback ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8`), server-initiated TCP/HTTP checks in **Homelab & Device Monitor** can only probe public endpoints.
   - Private LAN hosts (NAS, router, switch, local Proxmox/SBC nodes) must push their heartbeats and CPU/RAM/disk metrics from inside the home LAN to `POST /api/ingest/homelab` using a per-device Bearer token generated in the UI.
2. **Vercel Hobby Plan Cron Frequency:**
   - Vercel Hobby permits cron jobs to run at most once per day. `vercel.json` schedules `/api/cron/reminders` at `30 2 * * *` UTC (**08:00 AM IST** daily), which scans all 32 modules for upcoming dues/expiries and dispatches the consolidated daily email digest.
   - For sub-hourly Homelab stale-check notifications without upgrading to Vercel Pro, trigger `/api/cron/reminders` from your home agent timer using `Authorization: Bearer <CRON_SECRET>`.
3. **Mobile Carrier-NAT (CGNAT) Subnet Lockouts:**
   - Indian mobile carriers frequently share public IPv4 `/24` blocks across many subscribers via CGNAT. Three failed login attempts on cellular data will lock that `/24` block.
   - **Mitigations built in:** Add known home/office static IPs to `/admin/security` (**IP Allowlist**), or unlock a carrier subnet out-of-band via `npm run db:unlock -- <cidr>` or the Neon SQL Editor (`UPDATE subnet_locks SET unlocked_at = NOW() WHERE unlocked_at IS NULL;`).
4. **Encrypted Vault Passphrase Recovery:**
   - By design, the browser-side AES-256-GCM passphrase for **Documents Vault** and **Notes & Numbers Vault** is never transmitted to the server. If the vault passphrase is lost, existing encrypted vault items cannot be decrypted.

---

## 4. Prioritized List of Next Improvements

1. **WebAuthn / Passkey Second Factor & Biometric Unlock:**
   - Add FIDO2 / WebAuthn passkey support alongside `SITE_PASSWORD_HASH` and `ADMIN_PASSWORD_HASH` for hardware-backed one-tap login on iOS, Android, and macOS.
2. **Automated Encrypted Off-Site Backup to R2 / Backblaze B2:**
   - Extend the daily cron worker (`/api/cron/reminders`) to upload a server-triggered encrypted snapshot of non-vault tables to an S3-compatible bucket (Cloudflare R2 or Backblaze B2) with 30-day retention.
3. **Consolidated Financial Net-Worth & Cashflow Snapshot:**
   - Add a cross-module read-only roll-up card on the Money group header combining FD/RD/SIP ladders, Mutual Fund & Stock holdings, and upcoming credit card / bill liabilities into a single monthly liquidity timeline.
4. **Home Agent Docker / Systemd Packaging:**
   - Package a lightweight static Go or Node script + `systemd` unit file for Raspberry Pi / NAS nodes that polls local LAN services and pushes metrics to `/api/ingest/homelab` every 5 minutes.
