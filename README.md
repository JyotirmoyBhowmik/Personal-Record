# Personal-Record (`personal.jyotirmoyb.com`)

A private, security-hardened personal and professional command platform built with **Next.js 16**, **Drizzle ORM + Neon Postgres (`@neondatabase/serverless`)**, **client-side Web Crypto AES-256-GCM encryption (PBKDF2 310,000 iterations)**, and **read-through offline IndexedDB caching (`Dexie`)**. Hosts **32 canonical modules** across 10 groups (`Personal` & `Professional`) designed for **India (`INR`, GST, UPI, Indian Income Tax regimes)** and Network/Security Engineering.

---

## Stack & Database Architecture

- **Database:** **Neon Postgres** (via Vercel Integration) + **Drizzle ORM (`drizzle-orm` / `drizzle-kit`)** + **`@neondatabase/serverless`** (HTTP driver for Edge, pooled connection for Node route handlers).
- **Server-Only Access:** Database environment variables (`DATABASE_URL`, `DATABASE_URL_POOLED`, `BLOB_READ_WRITE_TOKEN`) are strictly server-only (never `NEXT_PUBLIC_`). All database access goes through authenticated route handlers (`/api/<module>/...`, `/api/attachments/...`, `/api/import`).
- **Idempotent Plain SQL Migrations (`db/migrations/*.sql`):**
  - `db/migrations/0001_security.sql` — `pgcrypto`, `sessions`, `auth_attempts`, `ip_failures`, `ip_blocks`, `ip_allowlist`, `app_settings`, `audit_log`, `notifications_outbox`, and SQL/PLpgSQL functions `is_ip_blocked(inet)`, `register_login_failure(...)`, and `register_login_success(inet)` enforcing `/24` IPv4 and `/64` IPv6 subnet lockouts.
  - `db/migrations/0002_personal_money.sql` through `0011_professional_business.sql` — 36 module tables with `id uuid primary key default gen_random_uuid()`, `created_at`/`updated_at`/`archived_at timestamptz`, `set_updated_at()` trigger, `tags text[] default '{}'`, `numeric(14,2)`, check constraints, foreign keys, and `tsvector` GIN full-text search indexes (`vault_documents`, `vault_notes`, `sre_runbooks`, `meeting_records`).
  - `db/schema.sql` — Full consolidated idempotent PostgreSQL schema.
  - `db/seed.sql` — Default `app_settings`, localhost allowlist, and baseline reference data.
- **Browser AES-256-GCM Encryption (`src/lib/crypto.ts`):**
  - Vault documents, Vault secure notes/numbers, device serials, and Vault file attachments are encrypted in the browser using **AES-256-GCM** with a key derived from the user's passphrase via **PBKDF2-SHA256 (`310,000` iterations)** and a random 16-byte salt per record. The server and database only ever store `{ encrypted_payload, iv, salt, kdf_iterations }`.
- **Private File Attachments (`/api/attachments`):**
  - Uses `@vercel/blob` (or encrypted inline database fallback) and serves files exclusively through an authenticated route handler or short-lived HMAC-signed access token (`?token=...`)—never raw public URLs.
- **Offline Support (`src/core/repository.ts`):**
  - Read-through IndexedDB cache (`Dexie`) for non-sensitive modules, offline write queue (`pr_offline_write_queue_v1`) that automatically replays mutations on reconnect (`window.online`), and `clearOfflineCacheOnLogout()` to wipe local caches on logout.

---

## Local Setup & Database Commands

```bash
npm install
cp .env.example .env
npm run db:migrate                # Applies db/migrations/0001..0011.sql in order + db/seed.sql
npm run dev                       # Starts Next.js 16 server on http://localhost:3000
```

### Database & Operations Scripts
```bash
npm run hash-password             # Interactive no-echo scrypt password hash generator for SITE_PASSWORD_HASH & ADMIN_PASSWORD_HASH
npm run db:migrate                # Apply pending SQL migrations in db/migrations/*.sql and record in schema_migrations
npm run db:unlock -- 203.0.113.0/24   # Emergency CLI to release a locked /24 or /64 subnet in ip_blocks
npm test                          # Run Vitest suite (16 test files including site gate, lockout, and Admin area tests)
npm run lint                      # TypeScript strict type-check (tsc --noEmit)
npm run build                     # Production Next.js build
```

---

## Admin Console (`/admin`)

Protected by a valid site session plus a **15-minute sliding admin elevation** (`ADMIN_PASSWORD_HASH`, recorded on `sessions.is_admin`, sharing the `/24` IPv4 and `/64` IPv6 subnet lockout):

1. **Dashboard (`/admin`):** DB connectivity & latency, last `/api/cron/daily` run, pending `notifications_outbox` count, active IP blocks, active sessions, last backup timestamp, app/schema version, and read-only Vercel env-only variable status.
2. **Email & Alerts (`/admin/email-alerts`):** SMTP (`host`, `port`, `tls`/`starttls`/`none`, username, encrypted password) and Resend (`apiKey`) providers, built-in Gmail App Password guide, test email dispatcher, Email/Telegram/Web Push channel toggles, 11 configurable alert rules with lead times, quiet hours, and `Asia/Kolkata` daily digest schedule.
3. **Security (`/admin/security`):** Subnet lockout policy, `ip_allowlist` CRUD, active `ip_blocks` with Unlock buttons, recent `auth_attempts` table, active `sessions` with per-session **Revoke** and **Sign Out Everywhere**, and toggles for `/api/cron/*`, `/api/ingest/*`, and `/book/<slug>`.
4. **Modules (`/admin/modules`):** Enable/disable, reorder, move between groups, pin to Home, and mark sensitive (requires vault unlock to open).
5. **Data (`/admin/data`):** Versioned JSON ZIP export (`jszip`), dry-run import with preview (`adds`, `updates`, `skips`) supporting legacy browser-storage and AI Studio exports, per-table Postgres row counts, `schema_migrations` status, and **Purge trash older than $N$ days**.
6. **Audit Log (`/admin/audit-log`):** Filter by `actor`, `action`, and `date` range; export to CSV or JSON.
7. **Reference Data (`/admin/reference-data`):** Editable config tables in `app_settings` with versioned change history for Indian Income Tax slabs (FY 2025-26), Cess & Section 87A rebate rules, GST rates & SAC codes, IaC Cost Guard cloud pricing, and Secrets/Phishing pattern libraries.

See `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/MODULES.md`, `docs/RESTRUCTURE.md`, `docs/RUNBOOK.md`, and `docs/DEPLOYMENT.md` for full documentation.

