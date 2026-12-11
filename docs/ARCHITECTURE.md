# Personal-Record — Platform Architecture (`docs/ARCHITECTURE.md`)

**Production Domain:** `https://personal.jyotirmoyb.com`  
**Live AI Studio Functional Reference:** `https://ais-dev-pnxn4rt2nvuj6r2tw3kky4-576376053909.asia-northeast1.run.app`

---

## 1. Technology Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Framework** | **Next.js 16.5.1** (App Router, TypeScript) | Server-side HTTP 301 redirects (`proxy.ts`), authenticated API routes (`app/api/*/route.ts`), and single catch-all SPA host (`app/[[...slug]]/page.tsx`) |
| **Database & ORM** | **Neon Postgres** + **Drizzle ORM (`drizzle-orm`, `drizzle-kit`)** + **`@neondatabase/serverless`** | Server-only PostgreSQL persistence (HTTP driver for Edge, pooled connection for Node routes; PGlite PostgreSQL 16 WASM fallback for zero-config local dev & tests) |
| **SQL Migrations** | **`db/migrations/0001..0039.sql`**, **`db/schema.sql`**, **`db/seed.sql`** | Plain numbered idempotent SQL migrations tracked in `schema_migrations` via `npm run db:migrate` |
| **Repository Layer** | **`RecordRepository<T>`** (`src/core/repository.ts` + `src/db/repository-server.ts`) | Server-backed CRUD (`/api/<module>/...`) with Zod input validation, session verification against `sessions`, audit logging (`audit_log`), read-through IndexedDB cache, and offline write queue replay |
| **Client Encryption** | **Web Crypto API AES-256-GCM** (`src/lib/crypto.ts`) | **PBKDF2-SHA256 (`310,000` iterations)** + random 16-byte salt & 12-byte IV per record for Vault documents, secure numbers, serials, and encrypted file attachments |
| **Private Attachments** | **`@vercel/blob`** + **`/api/attachments/[[...id]]`** | Encrypted/private file storage served only via authenticated route handlers with short-lived HMAC-signed access tokens |
| **Client UI & Routing** | **React 19** + **React Router 7** (`BrowserRouter`) | Instant client-side navigation across all 32 canonical module routes, 10 group landing pages, and `/admin/*` views |
| **Search Engine** | **Postgres `tsvector` GIN** + **MiniSearch 7** (`src/core/search.ts`) | Server-side full-text `websearch_to_tsquery` on text-heavy tables (`vault_documents`, `vault_notes`, `sre_runbooks`, `meeting_records`) plus client-side prefix/fuzzy command palette |
| **Styling & Icons** | **Tailwind CSS v4** (`@tailwindcss/postcss`) + **Lucide React** | High-contrast slate/indigo light & dark themes, mobile-first 2-column grid, 44px touch targets |
| **Testing** | **Vitest** + **`@electric-sql/pglite`** + **`fake-indexeddb`** | 14 test suites (116 tests) covering Postgres migrations, IP `/24` & `/64` lockout functions, auth sessions, repository CRUD, encryption, and 301 redirects |

---

## 2. Folder Structure

```text
/
├── db/
│   ├── migrations/               # Plain numbered idempotent SQL files (0001..0011.sql)
│   ├── schema.sql                # Consolidated full PostgreSQL schema
│   └── seed.sql                  # Idempotent default app_settings, allowlist & reference data
├── app/                          # Next.js 16 App Router
│   ├── layout.tsx                # Root HTML shell, metadata, PWA manifest links
│   ├── [[...slug]]/page.tsx      # Catch-all dynamic route mounting <ClientApp />
│   ├── login/                    # Password-gate login & first-run claim UI
│   └── api/                      # Next.js Route Handlers (Node runtime)
│       ├── [module]/[[...rest]]/ # Authenticated module repository API (GET/POST/PATCH/DELETE + audit_log)
│       ├── attachments/[[...id]]/# Private attachment upload/download with short-lived HMAC tokens
│       ├── import/route.ts       # Legacy JSON / AI Studio prototype dry-run preview & import tool
│       ├── auth/*                # Session login, logout, setup, and session verification backed by Postgres
│       ├── ai/route.ts           # Gemini 2.5 Flash server-side proxy
│       ├── analyze-url/route.ts  # Phishing URL & redirect chain inspector
│       ├── check-cert/route.ts   # Live TLS certificate & DNS inspector
│       ├── notify/route.ts       # Resend email alert dispatcher
│       └── health/route.ts       # Readiness probe
├── drizzle.config.ts             # Drizzle Kit configuration pointing to src/db/schema.ts
├── proxy.ts                      # Next.js 16 proxy serving HTTP 301 redirects & password-gate enforcement
├── scripts/
│   ├── db-migrate.ts             # `npm run db:migrate` runner recording in schema_migrations
│   └── db-unlock.ts              # `npm run db:unlock -- <cidr>` emergency subnet unlocker
├── src/
│   ├── db/
│   │   ├── schema.ts             # Full Drizzle ORM schema matching 0001..0011.sql
│   │   ├── index.ts              # Server-only Neon HTTP/Pool driver + local PGlite adapter
│   │   ├── migrate.ts            # Idempotent migration & seed runner
│   │   ├── validation.ts         # Zod schemas & pagination/query validators per module
│   │   ├── repository-server.ts  # Server repository with pagination, filtering, FTS & audit_log
│   │   └── import-tool.ts        # Legacy JSON / AI Studio export mapper with adds/updates/skips preview
│   ├── core/
│   │   ├── registry.ts           # Canonical 32-module / 10-group target IA registry
│   │   ├── redirects.ts          # 33 legacy-to-canonical 301 redirect rules
│   │   ├── repository.ts         # Client RecordRepository<T> with /api/<module> sync, IndexedDB cache & offline write queue
│   │   ├── engines.ts            # Shared engines (reminders, Leitner, stock ledger, AI, backup)
│   │   ├── search.ts             # MiniSearch full-text indexer & query highlighter
│   │   └── backup.ts             # Versioned JSON backup export, dry-run preview & restore
│   ├── lib/
│   │   ├── crypto.ts             # Browser AES-256-GCM + PBKDF2 (310,000 iterations) text & binary encryption
│   │   ├── auth-server.ts        # Postgres sessions table & IP subnet lockout verification
│   │   ├── auth-token.ts         # HMAC-SHA256 session cookie token with Postgres session `sid`
│   │   └── db.ts                 # Dexie IndexedDB read-through cache & offline store
│   └── modules/                  # Personal & Professional module views (incl. Calendar & Reminders)
├── docs/                         # ARCHITECTURE.md, SECURITY.md, CROSS-MODULE-PLATFORM.md, MODULES.md, RUNBOOK.md
└── tests/                        # Vitest integration & security test suites
```

---

## 3. Database Security & Subnet Lockout (`0001_security.sql`)

1. **Server-Backed Sessions (`sessions` table):**
   - Every login creates a row in `sessions (id, is_admin, ip, user_agent, created_at, expires_at, revoked_at)` and embeds `sid` inside the signed `HttpOnly` cookie.
   - Every `/api/<module>/...`, `/api/attachments/...`, and `/api/import` request verifies that `sessions.id = sid`, `revoked_at IS NULL`, and `expires_at > now()`.
2. **Subnet-Level Brute-Force Protection (`is_ip_blocked`, `register_login_failure`, `register_login_success`):**
   - Aggregates failed login attempts across `/24` subnets for IPv4 and `/64` subnets for IPv6.
   - Blocks the subnet in `ip_blocks` on the 3rd failure within 1 hour (`p_max = 3`, `p_window = '1 hour'`, `p_block = '24 hours'`).
   - Respects `ip_allowlist` so allowlisted CIDRs never lock.
   - Emergency unlock is documented in `docs/RUNBOOK.md` and executable via `npm run db:unlock -- <cidr>`.
3. **End-to-End Client Encryption for Sensitive Data:**
   - Sensitive Vault records (`vault_documents`, `vault_notes`), Insurance policy numbers (`insurance_policies`), Vehicle registration plates (`vehicles`), Health clinical fields (`health_*`), Payslip file attachments (`payslip_entries`), and Vault file attachments are encrypted in the browser with **AES-256-GCM** using **PBKDF2 (`310,000` iterations)** and a random 16-byte salt per record before being sent to `/api/<module>` or `/api/attachments`.
   - Sensitive modules bypass the IndexedDB read-through cache (`isSensitiveModule()`) and clear all client caches on logout via `clearOfflineCacheOnLogout()`.
