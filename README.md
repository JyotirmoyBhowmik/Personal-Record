# Personal-Record (`personal.jyotirmoyb.com`)

**Personal-Record** is an India-first, mobile-first Personal & Professional Command Center built with Next.js App Router (TypeScript), Neon Serverless PostgreSQL, Tailwind CSS v4, and a hardened zero-trust authentication gate. It consolidates **37 specialized modules** across **10 groups** (6 Personal including Life Events + 4 Professional) into a single encrypted, self-contained workspace.

---

## 1. Architecture & Repository Structure

```text
/
├── app/
│   ├── (shell)/                      # Authenticated Command Shell & 32 module routes
│   │   ├── admin/[tab]/              # Step-up elevated Admin Console (6 tabs)
│   │   ├── personal/[group]/[module] # 17 Personal modules across 6 groups
│   │   ├── professional/[group]/[module] # 15 Professional modules across 4 groups
│   │   ├── search/                   # Unified Ctrl+K / ⌘K search across Postgres & local cache
│   │   └── settings/                 # User appearance, security, & backup export/restore
│   ├── api/                          # Server-only route handlers (Zod-validated + rate-limited)
│   │   ├── auth/                     # login, logout (Clear-Site-Data), status, admin/elevate
│   │   ├── admin/                    # settings, reference-data, security, outbox, audit, test-email
│   │   ├── book/[slug]/              # Public slot booking endpoint (overlap trigger + ICS)
│   │   ├── cron/reminders/           # Daily outbox scanner & SMTP/Resend dispatcher
│   │   ├── health/                   # Session-gated system health & DB latency diagnostic
│   │   ├── ingest/homelab/           # Per-device Bearer-authenticated home agent metrics ingest
│   │   └── ...                       # Dedicated REST routes for all 32 modules
│   ├── book/[slug]/                  # Public appointment booking page (rate-limited)
│   ├── lock/                         # Minimal zero-leak password gate & subnet lockout screen
│   ├── error.tsx                     # Stack-trace-free error boundary
│   └── not-found.tsx                 # Clean 404 screen
├── db/
│   ├── migrations/                   # Versioned SQL migrations (0001_foundation.sql .. 0049_relocation_life_events.sql)
│   └── schema.sql                    # Canonical consolidated PostgreSQL schema
├── docs/
│   ├── FINAL_REPORT.md               # Go-Live handover report, known limits, & next improvements
│   ├── MERGE-RULES.md                # Registry, routing, security gate, and PR merge rules
│   ├── MODULES.md                    # Complete module inventory & persistence matrix
│   ├── RELOCATION-RULES.md           # Life Events -> Relocation scope, safety, Level-2 & data minimisation rules
│   ├── RUNBOOK.md                    # Production deployment, password rotation, subnet unlock, backup restore
│   ├── SECURITY.md                   # Threat model, gate architecture, SSRF, CSP, & encryption details
│   ├── personal/                     # Group docs: MONEY, HOME, KITCHEN_FOOD, WARDROBE_THINGS, VAULT, LEARN_AI
│   └── professional/                 # Group docs: WRITING_KNOWLEDGE, INFRA_OPS, CAREER_PORTFOLIO, BUSINESS
├── scripts/
│   ├── hash-password.mjs             # Interactive Argon2id / PBKDF2-SHA512 hash generator
│   ├── migrate.mjs                   # Transactional SQL migration runner with schema_migrations tracking
│   ├── scan-secrets.mjs              # Repository secret & tracked .env scanner
│   └── unlock-subnet.mjs             # CLI emergency subnet lock clearing tool
├── src/
│   ├── core/                         # Module registry (32 modules), shell navigation, Command Palette
│   ├── db/                           # Neon HTTP + PGlite adapter with cold-start retry & repositories
│   ├── lib/
│   │   ├── engines/                  # Shared deterministic engines (Decimal.js tax, ladders, stock, flashcards, etc.)
│   │   └── ...                       # Security, rate-limit, outbox worker, encrypted backup export/restore
│   └── modules/                      # Code-split lazy-loaded UI modules (personal/ & professional/)
├── tests/                            # 27 Vitest test suites covering security, engines, APIs, & go-live smoke flows
└── proxy.ts                          # Global authentication gate blocking all unauthenticated HTML/API/PWA/sourcemap requests
```

---

## 2. Environment Variables (Names Only — Never Commit Values)

Configure the following environment variable **names** in Vercel (**Production** and **Preview**) and locally in `.env.local` (which is git-ignored):

| Variable Name | Required | Purpose |
| :--- | :--- | :--- |
| `DATABASE_URL` | **Yes** | Neon PostgreSQL pooled connection URI (`?sslmode=require`) |
| `SITE_PASSWORD_HASH` | **Yes** | Primary site password hash generated via `npm run hash-password` |
| `ADMIN_PASSWORD_HASH` | **Yes** | Separate step-up password hash for `/admin/*` elevation (15-minute window) |
| `SESSION_VERSION` | **Yes** | Integer string (e.g. `1`); increment to immediately revoke all active sessions |
| `CONFIG_ENCRYPTION_KEY` | **Yes** | 32-byte key (64 hex chars or base64) used for server-side AES-256-GCM secrets in `app_settings` |
| `CRON_SECRET` | **Yes** | 32-byte hex bearer secret authenticating `/api/cron/reminders` |
| `SMTP_HOST` | Optional | SMTP server hostname (alternatively configured encrypted in `/admin/integrations`) |
| `SMTP_PORT` | Optional | SMTP port (`587` or `465`) |
| `SMTP_USER` | Optional | SMTP username |
| `SMTP_PASS` | Optional | SMTP password |
| `SMTP_FROM` | Optional | Sender address for daily digests and reminders |
| `NOTIFY_EMAIL_TO` | Optional | Recipient email address for daily digests and lockout alerts |
| `RESEND_API_KEY` | Optional | Optional Resend API key if using Resend instead of SMTP |
| `GEMINI_API_KEY` | Optional | Server-side Gemini API key for Language Companion & Smart Inbox Triage |

---

## 3. Local Setup & Verification

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Generate password hashes locally (interactive hidden prompt):**
   ```bash
   npm run hash-password
   ```
3. **Run database migrations (`0001` through `0020`):**
   ```bash
   npm run db:migrate
   ```
4. **Run the secret scanner, linter, and full test suite:**
   ```bash
   npm run scan:secrets
   npm run lint
   npm test
   ```
5. **Build for production (source maps disabled):**
   ```bash
   npm run build
   ```

---

## 4. Documentation Index

- **Operations & Go-Live Runbook:** [`docs/RUNBOOK.md`](./docs/RUNBOOK.md)
- **Security Architecture & Threat Model:** [`docs/SECURITY.md`](./docs/SECURITY.md)
- **Merge & Architecture Rules:** [`docs/MERGE-RULES.md`](./docs/MERGE-RULES.md)
- **Life Events — Relocation Rules (India-only, Level 2):** [`docs/RELOCATION-RULES.md`](./docs/RELOCATION-RULES.md)
- **Admin Guide — Maintaining Relocation Reference Data:** [`docs/ADMIN-REFERENCE-DATA-GUIDE.md`](./docs/ADMIN-REFERENCE-DATA-GUIDE.md)
- **Module Inventory & Data Matrix:** [`docs/MODULES.md`](./docs/MODULES.md)
- **Final Go-Live Handover Report:** [`docs/FINAL_REPORT.md`](./docs/FINAL_REPORT.md)

### Relocation Content Library & Beginner Mode (India-Only)
- **156-Task Canonical Playbook** spanning all 9 phases (`0..8`) with declarative `applies_if` scenario tailoring, 6 presets, anchor-date recompute preview diffs, and automated template linting (`npm test`).
- **7 Admin-Editable Reference Tables** at `/admin/reference-data` (statutory clocks, gratuity cap, 8×50% HRA cities, state PT/stamp duty/tenancy/police/RTO notes, tax forms by year, PF/UAN steps, Aadhaar/KYC steps) with change history, audit logging, strict official Indian government/regulator HTTPS URL enforcement, and automatic **90-day stale warnings**.
- **Beginner Mode:** Plain-language guidance (~Grade 8), interactive tooltips for 13 relocation terms (`F&F`, `UAN`, `Form 13`, `LWD`, `notice buyout`, `lock-in`, `security deposit`, `stamp duty`, `NOC`, `consignment note`, `transit insurance`, `probation`, `CTC`), progressive disclosure, prominent "What happens if I skip this" cues, 9-phase Confidence Meter, printable playbook, offline reader for non-sensitive generic checklists & glossary only, and a first-use **"How this is not legal or tax advice"** notice.
- **Personal Module Documentation:**
  - [`docs/personal/MONEY.md`](./docs/personal/MONEY.md)
  - [`docs/personal/HOME.md`](./docs/personal/HOME.md)
  - [`docs/personal/KITCHEN_FOOD.md`](./docs/personal/KITCHEN_FOOD.md)
  - [`docs/personal/WARDROBE_THINGS.md`](./docs/personal/WARDROBE_THINGS.md)
  - [`docs/personal/VAULT.md`](./docs/personal/VAULT.md)
  - [`docs/personal/LEARN_AI.md`](./docs/personal/LEARN_AI.md)
- **Professional Module Documentation:**
  - [`docs/professional/WRITING_KNOWLEDGE.md`](./docs/professional/WRITING_KNOWLEDGE.md)
  - [`docs/professional/INFRA_OPS.md`](./docs/professional/INFRA_OPS.md)
  - [`docs/professional/CAREER_PORTFOLIO.md`](./docs/professional/CAREER_PORTFOLIO.md)
  - [`docs/professional/BUSINESS.md`](./docs/professional/BUSINESS.md)
