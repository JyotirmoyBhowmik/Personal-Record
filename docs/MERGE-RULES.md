# Module Merge & Restructuring Rules (`docs/MERGE-RULES.md`)

This document establishes mandatory engineering, security, and data-safety rules for all module merges, additions, and restructurings in **Personal-Record**. Every future prompt that merges or adds a module MUST follow every rule below.

---

## 1. Zero Data Loss & Migration Discipline

- **Numbered, Idempotent SQL Migrations:** Every module merge or schema consolidation MUST ship a numbered SQL migration in `db/migrations/` (note: migrations through `0023_security_hardening.sql` are already applied; restructure merges begin at `0024_*.sql`).
- **Idempotency:** Migrations MUST be safe to re-run (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, deterministic UUID mapping or `INSERT ... ON CONFLICT (id) DO NOTHING / DO UPDATE`).
- **Backfill & Copy:** Copy every existing row (including `archived_at`, `tags`, `meta`, `created_at`, `updated_at`) from source tables into destination tables, preserving original IDs via deterministic UUIDs and `meta.legacyId` / `meta.legacyModuleId`.
- **One-Release Read-Only Freeze:** Keep deprecated source tables in Postgres for at least **one full release** after the merge, enforcing read-only mode on them (via Postgres `BEFORE INSERT OR UPDATE OR DELETE` trigger raising an exception or `REVOKE INSERT, UPDATE, DELETE` + disabling write routes) so no silent writes go to abandoned tables while still allowing emergency verification or rollback. Drop deprecated tables only in a subsequent release migration (`N+2`).
- **Tested Rollback Note:** Every migration file MUST include a companion `-- ROLLBACK` comment block documenting exact SQL statements to restore reads/writes to the prior tables, tested cleanly against PGlite or a Neon branch in Vitest.
- **Deploy-Time Execution Only:** Schema and data migrations run in **CI / deploy time** via `npm run db:migrate` (`scripts/db-migrate.ts`) using `DATABASE_URL_UNPOOLED` when available — NEVER on unguarded request paths in production.

---

## 2. Stable Identity & Alias Resolution

- Maintain a centralized alias map (`MODULE_ID_ALIASES` / `sourceModuleIds` in `src/core/registry.ts` and `src/lib/sensitive-modules.ts`) mapping every retired module ID to its canonical target module ID.
- All subsystems MUST resolve old module IDs through that single alias helper without breaking user state:
  1. **Module Registry & Navigation** (`src/core/registry.ts`, `src/core/moduleRegistry.ts`): `findRegistryEntryByRouteOrId` resolves both canonical IDs and legacy `sourceModuleIds`.
  2. **`module_states` (Pins, Recents, Metadata):** Pinned IDs (`ui-favorites`), recent items (`recent-records`), home preferences, and module-meta keys resolve aliases to the merged module automatically and deduplicate seamlessly.
  3. **Global Search** (`src/core/search.ts`): Search indexing and deep-link navigation normalize `moduleId` aliases to canonical routes (`?tab=...&record=...`).
  4. **Sensitive Module Overrides** (`src/lib/sensitive-modules.ts`, `/admin/modules`): Any admin Level-2 sensitivity or disablement override on an old module ID propagates cleanly to the merged module (`resolveCanonicalModuleSlug`).
  5. **Backup Export & Import** (`src/core/backup.ts`): Imports normalize legacy module IDs and table collections before diffing and persisting to Postgres.
  6. **Audit Entries** (`audit_log`): Historical and new audit records retain original `target` context while normalizing module slug lookups cleanly.

---

## 3. One-Hop Redirects

- Every legacy flat route (`/personal/<old>`) **and** every superseded v1 hierarchical route (`/personal/<group>/<old>`) MUST be registered in `LEGACY_ROUTE_REDIRECTS` in `src/core/redirects.ts`.
- Redirects MUST always point **straight to the final canonical URL** in **a single HTTP hop** (301/307), preserving query parameters (`?tab=...&record=...`) — chained A -> B -> C redirects are forbidden.
- Post-authentication admin redirects stay in `POST_AUTH_REDIRECTS` (`src/core/redirects.ts`), evaluated only AFTER Level 1 authentication succeeds.
- Every merge PR/step MUST update or add unit tests (`tests/restructure.test.ts` / `tests/redirects.test.ts`) verifying that every key in `LEGACY_ROUTE_REDIRECTS` resolves in **exactly 1 hop** to an active canonical `REGISTRY` route and renders HTTP `200` after login (and HTTP `307 -> /lock` when logged out).

---

## 4. Default-Deny Gate & Route Protection

- Every new UI route and `/api/*` endpoint MUST fall under the default-deny site gate in `proxy.ts` automatically (no bypass allowlist edits unless explicitly required).
- Update `scripts/verify-gate.mjs` to derive its full protected HTML route list dynamically from `src/core/registry.ts` (including all sub-item routes and redirects) rather than a hard-coded list, so newly added or merged routes are verified automatically by `npm run verify:gate`.
- Any new unauthenticated endpoint or page exception MUST be:
  1. **Explicitly documented** in `docs/SECURITY.md` and `/admin/security`.
  2. **Admin-toggled** via `app_settings` (`explicit Gate Exceptions`).
  3. **Disabled (OFF) by default** (fail-closed).
  4. **Rate-limited, CSRF/origin/CAPTCHA hardened**, and covered by automated fail-closed gate tests.

---

## 5. Declared Access Levels & Sensitivity Defaults

- Every new or merged module entry in `src/core/registry.ts` and `src/lib/sensitive-modules.ts` MUST explicitly declare its default access level:
  - **Level 1 (Site Gate):** Non-sensitive daily/planning/utility modules.
  - **Level 2 (Sensitive Module Unlock — 5-minute idle timeout):** Mandatory default for any module storing **IDs** (passport, PAN, Aadhaar, RC/license, policy/booking IDs), **financial data** (taxes, salaries, investments, loans, cards, net worth, insurance, business expenses), **network/security internals** (firewall configs, logs, cert internals, IPAM/VLANs, homelab telemetry, DR specs, compliance risks), **health records** (prescriptions, vitals, clinical notes), or **credentials/secrets** (vault notes, secrets scanner, encrypted attachments).
  - **Level 3 (Admin Elevation + Step-Up):** Configuration, backups, audit logs, security policy, and bulk destructive operations (`/admin/*`, `/api/admin/*`).
- Client-side E2EE (`AES-256-GCM` + `PBKDF2` 310k iterations) remains strictly client-only for Vault documents/notes/serials/health secrets; server databases store ciphertext only and never receive encryption passphrases.
- Level 2 sensitive modules MUST **never** store records or plaintext metadata in browser IndexedDB (`db.*`), `localStorage`, or `sessionStorage`.

---

## 6. Backup Schema Compatibility

- Bump `BACKUP_SCHEMA_VERSION` in `src/core/backup.ts` when merged tables or canonical IDs change (currently `2`; bump to `3` upon restructure merge execution).
- Backup import preview and apply handlers MUST remain backward-compatible with `schemaVersion: 1` and `2`:
  - Map old `moduleStates[].moduleId`, `favorites`, and `recents` through the module alias map.
  - Map legacy table arrays (e.g., `fd-sip-ladder` + `portfolio-tracker`, `homeRooms`/`homeItems` + `personalThings` + `homeMaintenanceTasks`) into the merged destination collections without dropping fields or overwriting newer server rows unless selected (`merge` vs `add-only`).
- Encrypted backup rules stay unchanged: plain JSON export is blocked whenever sensitive records exist; full backups require passphrase-based `AES-256-GCM` + `PBKDF2` encryption and Level 3 step-up auth.

---

## 7. Module Definition of Done (Per Module Checklist)

Every merged or newly created module MUST ship all of the following before it is marked active:

1. **Postgres-First Persistence:** Normalized/indexed Drizzle table(s) in `src/db/schema.ts` + numbered migration in `db/migrations/` + server API routes enforcing `requireApiAccess`, Zod request validation (`src/db/validation.ts`), `checkDatabaseRateLimit`, and `writeDatabaseAuditLog`.
2. **Client Data Hook (`useDbModuleCollection` / `useModuleState`):** Reads strictly from Postgres APIs; refuses writes with a clear `dbError` banner if Postgres is unreachable; uses Dexie strictly as a non-sensitive offline read cache cleared on logout.
3. **Unit & API Integration Tests:** Domain engine logic, Postgres round-trip/migration test, access-level (`401`/`403`/Level 2/Level 3/CSRF) checks, and merge/redirect/backup tests.
4. **Global Search & Recent Records Integration:** `extractRecords` in `src/core/moduleRegistry.ts` and `src/core/search.ts` indexing non-secret titles/tags with deep links to canonical routes.
5. **Needs Attention Hooks:** Overdue/expiring/threshold alerts wired into Dashboard `Needs Attention` (`src/core/moduleRegistry.ts`) and cron outbox rules (`src/lib/outbox-worker.ts`) where applicable.
6. **Module Documentation:** Up-to-date `<module>/README.md` (or module group section) documenting entities, calculations, access level, and routes.
