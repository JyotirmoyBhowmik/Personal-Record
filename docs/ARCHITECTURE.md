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


---

## Enhancement 1 — Configurable Dashboard Widgets
- **Storage:** `dashboard_widget_layouts` (`db/migrations/0042_dashboard_widgets.sql`) stores independent widget order and visibility per device class (`desktop`, `mobile`).
- **API:** `GET / PUT /api/dashboard/widgets` (Level 1 + CSRF + audit log) returns the active layout alongside live server aggregations for **Next 7 Days**, **Net Worth Trend** (Level 2 masked when locked), **This Month's Spend**, **Cloud Cost vs Budget**, and **System Health**.
- **UI:** `src/components/dashboard/DashboardWidgetsBoard.tsx` renders drag-and-drop and keyboard-accessible reordering, hide/show controls, and device-class switching inside `DashboardPage`.


## Enhancement 2 — Search v2
- **Engine & API:** `src/lib/search-v2.ts` and `GET /api/search` (Level 1) provide rule-based natural query intents (`warranties expiring this month`, `unpaid invoices`, `upcoming bills`, `expiring documents`, `open risks`, `low stock`), typo-tolerant fuzzy scoring, module/type/date/tag filters, result previews, and strict `"Level 2 locked"` placeholders whenever sensitive modules match while Level 2 is locked.
- **Command Palette (`src/components/layout/GlobalSearch.tsx`):** Upgraded with filter controls, recent searches, natural query suggestions, a desktop result preview pane, and direct command palette actions (`Add expense`, `Open calendar`, `Scan receipt or invoice`, etc.).

## Enhancement 3 — Receipt and Invoice Capture
- **Browser-First OCR & PDF Extraction (`src/lib/receipt-capture.ts`):** Dynamically loads `tesseract.js` strictly on demand (`import('tesseract.js')`) for receipt/invoice photos and parses embedded text from PDF buffers locally in TypeScript.
- **Review & Target Prefill (`src/components/capture/ReceiptCaptureModal.tsx`):** Always shows an editable review screen proposing merchant, date, INR total, GST amount/GSTIN, warranty months/expiry, and target module (**Assets & Items**, **Business Expenses**, **Bills & Subscriptions**, or **Insurance**). An optional AI extraction button redacts PII/Indian IDs via `redactEmailThreadPii` before calling `/api/ai`.

## Enhancement 4 — Record History and Undo
- **Schema (`db/migrations/0043_record_versions.sql`):** Stores `record_versions (module_slug, table_name, record_id, action, previous_json, changed_by, changed_at)` with composite `(module_slug, record_id, changed_at desc)` and `(changed_at)` indexes.
- **Automatic Capture & Restore (`src/lib/record-history.ts`, `app/api/record-versions/route.ts`):** `PATCH` and `DELETE` on `/api/[module]/[[...rest]]` snapshot the prior record automatically. Restoring a version enforces Level 2 checks on sensitive modules and snapshots the current state first so restores are themselves reversible.
- **UI & 90-Day Admin Retention:** `RecordHistoryPanel` is wired into `ModuleShell` via the **History** toolbar button; `RecordHistoryAdminCard` in `/admin/data` reports snapshot counts and provides Level 3 + Step-Up purging (90-day default retention).

## Enhancement 5 — Data Quality Report and Safe Fixes
- **Server Report & Fixes (`src/lib/data-quality.ts`, `app/api/data-quality/route.ts`):** Scans Postgres for duplicate assets, clients, and contacts; assets missing invoice or photo; expired or soon-expiring documents/certifications; orphan `record_links`; and unreferenced `file_attachments`. Masks sensitive Vault titles/contact names when Level 2 is locked and enforces Level 2 checks on contact deduplication.
- **UI (`src/components/admin/DataQualityPanel.tsx`):** Rendered in `/admin/data` (linked from Command Palette and System Health) with a live score and reversible one-click cleanup actions (archived rows are snapshotted into `record_versions`).

## Enhancement 6 — Notifications Centre, Digests, Quiet Hours & Web Push
- **Schema (`db/migrations/0044_notifications_centre.sql`):** Adds `in_app_notifications` (read & snooze tracking, masked sensitive titles) and `web_push_subscriptions`.
- **Engine & API (`src/lib/notifications-centre.ts`, `app/api/notifications/route.ts`, `app/api/cron/[[...task]]/route.ts`):** Syncs due/overdue reminders into the in-app Notification Centre respecting per-module rules, queues daily and weekly email digests into `notifications_outbox` respecting configured quiet hours, dispatches optional Web Push notifications via `web-push` when VAPID env keys are set, and keeps Telegram strictly off by default.
- **UI:** `NotificationCentreButton` in the header (`AppLayout.tsx`) provides unread badge, Mark Read, Mark All Read, Snooze (+1d/+3d/+7d), and optional Web Push toggle; `NotificationRulesPanel` in `/admin/email` manages digest toggles, quiet hours, and per-module channels.

## Enhancement 7 — Offline and Sync (PWA)
- **Non-Sensitive Write Queue (`src/lib/db.ts`, `src/lib/offline-sync.ts`, `src/hooks/useDbModuleCollection.ts`):** Dexie v8 adds `offlineWriteQueue` and `offlineConflicts`. When offline, non-sensitive module mutations (`POST`/`PATCH`/`DELETE`) queue in IndexedDB and replay FIFO automatically on reconnect (`online` event) or manual sync. Sensitive (Level 2) modules are strictly refused offline and never queued or cached.
- **Conflict Policy & Resolution (`src/lib/offline-sync-policy.ts`, `app/api/[module]/[[...rest]]/route.ts`, `src/components/pwa/OfflineSyncIndicator.tsx`):** `PATCH` requests send `X-Expected-Updated-At`. If the server row changed concurrently with diverging fields, the server returns HTTP `409` (`SYNC_CONFLICT`) with `serverRecord` and `conflictedFields`, surfacing a side-by-side Conflict Resolution modal (**Keep Server**, **Keep Mine**, or per-field **Merge** with `X-Conflict-Resolution: force_client`).
- **Security & Service Worker (`public/sw.js`, `src/core/repository.ts`):** Logging out wipes `offlineWriteQueue`, `offlineConflicts`, cached module data, and Service Worker Cache Storage. `public/sw.js` adds Web Push (`push`/`notificationclick`) while strictly retaining post-auth caching and HTTP `401` cache purges.

## Enhancement 8 — Privacy Controls
- **Schema (`db/migrations/0045_privacy_controls.sql`):** Adds `last_seen_at` and `device_label` to `sessions` and seeds configurable `security.idle_lock_minutes` (default `30` minutes) in `app_settings`.
- **Server Auth & Sessions (`src/lib/auth-server.ts`, `app/api/auth/logout/route.ts`, `app/api/auth/sessions/route.ts`):** `POST /api/auth/logout` with `{ revokeAll: true }` ("Lock now") revokes every active DB session, clears elevation/Level 2 keys, logs `auth.lock_now`, and emits `Clear-Site-Data: "cache", "storage"`. `GET / POST /api/auth/sessions` (Level 1) lists active devices with masked subnet and `last_seen_at` timestamps and supports revoking individual or other sessions.
- **Client Privacy Controls (`src/context/AppContext.tsx`, `src/components/layout/AppLayout.tsx`, `src/components/privacy/SessionsPrivacyModal.tsx`):** Header provides **Lock Now**, **Active Sessions**, and **Blur Sensitive Values** (`html[data-blur-sensitive="true"]`) plus an activity-reset idle auto-lock timer driven by server `idleLockMinutes`.

## Enhancement 9 — Scheduled Encrypted Backups & Monthly Restore Tests
- **Schema (`db/migrations/0046_scheduled_backups_and_restore_test.sql`):** Adds `backup_runs` (storage backend/key, byte size, SHA-256 checksum, per-table record counts, link-less email status) and `backup_restore_tests` (target mode, temporary branch ID & cleanup status, expected vs restored record counts, mismatch count).
- **Private Storage & Restore Engine (`src/lib/scheduled-backups.ts`):** Scheduled cron `/api/cron/backup-scheduled` encrypts all Postgres module records with PBKDF2 (`310,000` iterations) + AES-256-GCM into private storage (`@vercel/blob` with `access: 'private'` when `BLOB_READ_WRITE_TOKEN` is present, or `.backups-private/` locally) and queues strictly link-less status emails into `notifications_outbox`. Monthly cron `/api/cron/backup-restore-test` decrypts the latest backup, spins up a temporary Neon branch via Neon Management API v2 (or an isolated ephemeral PGlite database locally), verifies restored per-table record counts, deletes the temporary branch, and stores results for **Admin → Backup**.

## Enhancement 10 — AI Governance
- **Schema (`db/migrations/0047_ai_governance.sql`):** Extends `ai_usage_logs` with `estimated_cost_usd`, `cache_hit`, `input_hash`, and `blocked_reason` (preserving the strict zero-prompt/zero-response-text privacy invariant), adds `ai_response_cache` for redacted response reuse with expiry TTL, and seeds `ai.enabled`, `ai.selected_model`, `ai.monthly_limit`, `ai.monthly_token_budget`, `ai.cache_enabled`, and `ai.cache_ttl_hours`.
- **Governance Engine (`src/lib/ai-governance.ts`, `api/_lib/handlers.ts`):** Checks global `ai.enabled` kill switch (HTTP `403 AI_DISABLED`), enforces max request size (`413`), daily and monthly call & token hard-stop caps (`429`), normalizes model selection to approved Gemini aliases (`gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-argon`, `gemini-3.5-flash-lite`), estimates per-call USD cost, and hashes canonical **redacted** prompts to serve `ai_response_cache` hits at `$0` upstream cost.
- **Admin Dashboard (`app/api/admin/ai/route.ts`, `src/components/admin/AiGovernancePanel.tsx`):** Level 3 panel in `/admin/settings` surfacing today/monthly calls, tokens, estimated USD spend, per-module usage breakdown, model selector, hard-stop caps, redacted cache clearing, and a one-click global AI kill switch.

## Enhancement 11 — Feature Flags
- **Schema (`db/migrations/0048_feature_flags.sql`):** Adds the `feature_flags` table (`flag_key`, optional `module_id`, `state in ('enabled', 'beta', 'hidden')`, `description`, `updated_by`, `updated_at`) so module availability and Beta labels persist in Postgres without redeploying.
- **API & Runtime UI (`src/lib/feature-flags.ts`, `app/api/feature-flags/route.ts`, `src/components/admin/FeatureFlagsPanel.tsx`):** Level 1 `GET /api/feature-flags` hydrates `AppContext.featureFlags`, dynamically hiding `'hidden'` modules from `AppLayout` sidebar and `GroupLandingPage` while surfacing crisp `Beta` badges across sidebar items, group cards, and `ModuleShell` headers. Level 3 `POST`/`DELETE` mutations from **Admin → Modules** apply immediately and emit audit log events.

## Enhancement 12 — Observability & Sanitised Client Error Reporting
- **DB Latency & Slow-Query Telemetry (`src/lib/observability.ts`, `src/db/index.ts`):** Every `executeSql()` invocation records execution latency into a bounded rolling buffer (`p50`, `p95`, `p99`, `max`, `errorCount`) and captures queries exceeding `250 ms` using only sanitized SQL verb + table fingerprints (zero literals or parameters). Exposed via `/api/health` (`latencyMetrics`) and `/api/admin/overview` (`observability`) and rendered in `ObservabilityPanel` on **Admin → Overview**.
- **Sanitised Sampled Client Error Reporter (`src/lib/client-error-reporter.ts`, `app/api/telemetry/client-error/route.ts`):** Captures `window.error`, `unhandledrejection`, and React `ErrorBoundary` crashes with probabilistic sampling (`25%` default) and 60s deduplication, stripping emails, JWT/Bearer tokens, secrets, IPs, URL query strings, and quoted field values both client-side and server-side before logging `client.error` into `audit_log`.

## Enhancement 13 — Testing & CI Completeness
- **CI Route & Access-Level Guard (`scripts/check-route-registry.mjs`, `npm run verify:routes`, `.github/workflows/ci.yml`):** Fails the build if any client `<Route>` in `src/ClientApp.tsx` lacks a matching `REGISTRY` / `LEGACY_ROUTE_REDIRECTS` entry, if any `REGISTRY` module omits explicit `sensitive` access-level classification, or if any `app/api/**/route.ts` handler lacks a server auth/token/captcha guard or gate-verification coverage in `scripts/verify-gate.mjs`.
- **Full-Registry Gate & E2E Smoke Coverage (`tests/enhancement-13-route-registry-and-gate.test.ts`, `tests/e2e/smoke-and-lock.spec.ts`):** Probes every HTML route in `REGISTRY`, `TARGET_GROUPS`, `ADMIN_NAV_ITEMS`, and `LEGACY_ROUTE_REDIRECTS` plus every API slug in `MODULE_TABLE_REGISTRY` against `proxy()` unauthenticated, and extends Playwright E2E with `/lock` desktop & mobile layout/overflow checks alongside Knowledge Base, Calendar, Config Analyzer, and Business group smoke journeys against Neon preview branches.

## Enhancement 14 — Accessibility & Adaptive Mobile Navigation
- **Focus Management (`src/hooks/useDialogFocus.ts`):** Provides `useDialogFocus()` and `<GlobalDialogFocusManager />` to move keyboard focus into newly opened dialogs/drawers/bottom sheets, trap `Tab` / `Shift+Tab` inside the active modal surface, handle `Escape`, and restore focus back to the invoking trigger on close across all core chrome modals (`AppLayout`, `SessionsPrivacyModal`, `ReceiptCaptureModal`, `NotificationCentreButton`, `OfflineSyncIndicator`, `CommandPalette`) and module sub-sheets.
- **WCAG AA Contrast, Focus Rings & Motion (`src/index.css`, `src/components/ui/primitives.tsx`):** Tuned `:root` light and `.dark` theme tokens so foreground/muted/primary/destructive pairs clear `4.5:1` (`>= 5.29:1` across all core pairs), enforced global `:focus-visible` `2px` rings, added `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation to `SegmentedTabs`, preserved `@media (prefers-reduced-motion: reduce)`, and sized mobile touch controls (`Button`, `Input`, `Select`, header buttons, drawer links, bottom bar tabs) to `>= 44 px`.
- **Adaptive Mobile Bottom Navigation (`src/lib/mobile-navigation.ts`, `src/components/layout/AppLayout.tsx`):** Contextually adapts mobile bottom navigation tabs across active **Personal** and **Professional** groups, exposes contextual Quick Add actions inside the Quick Add sheet, and scopes the mobile modules drawer with `Personal | Pro | All` section tabs defaulting to the active section.

