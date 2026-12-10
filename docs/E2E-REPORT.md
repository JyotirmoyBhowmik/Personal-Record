# End-to-End Persistence Verification Report

This report documents automated end-to-end Playwright verification across Health/Admin security checks and all **10 module groups**, validating real database persistence through server API routes.

---

## 1. Test Architecture & Environment

- **Spec file:** [`tests/e2e/module-groups.spec.ts`](../tests/e2e/module-groups.spec.ts)
- **Server harness:** [`scripts/e2e-server.mjs`](../scripts/e2e-server.mjs) (starts compiled production `next start`) + [`playwright.config.ts`](../playwright.config.ts)
- **CI Neon Preview Branch Pipeline:** [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (`e2e-preview` job creates an ephemeral Neon branch via `neondatabase/create-branch-action@v6`, runs `npm run db:migrate`, builds, and runs `npx playwright test` against `NEON_PREVIEW_DATABASE_URL`, then deletes the branch).
- **Local Execution Environment Note:** `NEON_API_KEY` / `NEON_PREVIEW_DATABASE_URL` and Neon MCP tools are not configured in the local sandbox environment, and `.env` points to the production Neon database (`ep-raspy-forest-bixloun1-pooler.c-5.ap-southeast-1.aws.neon.tech`). To prevent polluting production tables during E2E execution, `scripts/e2e-server.mjs` explicitly isolates local Playwright runs against a fresh embedded PostgreSQL engine (`PR_ALLOW_PGLITE=1`, overriding `DATABASE_URL`, `DATABASE_URL_POOLED`, `DATABASE_URL_UNPOOLED`, `MIGRATION_DATABASE_URL`, `NEON_MIGRATION_DATABASE_URL`, and `POSTGRES_URL` with an isolated `@pglite.local` target) while testing the exact compiled Next.js server, API routes, Zod validation, SQL layer, and real Chromium UI.

---

## 2. Operations Verified Per Group

Every module group test exercises the following persistence lifecycle end-to-end in Chromium:
1. **Create** a new record through the module UI (expect Postgres persistence toast/UI update).
2. **Reload page** (`page.reload()`) to confirm data comes from PostgreSQL rather than React state or ephemeral arrays.
3. **Open in a fresh browser context (`2nd session`)** with zero shared cookies/localStorage/IndexedDB, log in through `/lock` (and Level 2 unlock when sensitive), and verify the record loads from the database.
4. **Search** by mismatching term (record hidden) and matching term (record visible).
5. **Edit** the record, save to Postgres, and verify the updated value renders.
6. **Archive & Restore** via the UI archive control -> Archived filter/tab -> Restore control -> Active view.
7. **Export** JSON download (`page.waitForEvent('download')`), parse exported file, and verify edited data is present.
8. **Import** modified JSON file via the UI file input and confirm the imported record persists and renders.

---

## 3. Results Summary

| # | Test / Module Group | Route / API Tested | Operations Covered | Result |
| --- | --- | --- | --- | --- |
| 0 | **Health, Admin Dashboard & 503 Guard** | `/api/health`, `/admin`, `/lock` | Unauthenticated `/api/health` matches protected-route `401`; authenticated returns `dbConnected`, `schemaVersion`, `lastCronRun`, `outboxBacklog`; Admin elevation (`Level 3`) displays Health panel; `/api/auth/setup` sets Level 2 unlock code; `503 DB_UNAVAILABLE` mock surfaces alert banner (`role="alert"`) and refuses writes | **PASS** |
| 1 | **Group `money`** | `/personal/money/bills` (`SubscriptionsModule`) | Create -> Reload -> 2nd Session -> Search -> Edit -> Archive -> Restore -> Export JSON -> Import JSON | **PASS** |
| 2 | **Group `home`** | `/personal/home/rooms-items` (`HomeInventoryModule`) | Create -> Reload -> 2nd Session -> Search -> Edit -> Archive -> Restore -> Export JSON -> Import JSON | **PASS** |
| 3 | **Group `kitchen-food`** | `/personal/kitchen-food/pantry` (`KitchenModule`) | Create -> Reload -> 2nd Session -> Search -> Edit -> Archive -> Restore -> Export JSON -> Import JSON | **PASS** |
| 4 | **Group `wardrobe-things`** | `/personal/wardrobe-things/wardrobe` (`WardrobeModule`) | Create -> Reload -> 2nd Session -> Search -> Edit -> Archive -> Restore -> Export JSON -> Import JSON | **PASS** |
| 5 | **Group `vault` (Level 2 gated)** | `/personal/vault/notes` (`NotesVaultModule`) | Level 2 server unlock -> Create -> Reload -> 2nd Session + Level 2 unlock -> Search -> Edit -> Archive -> Restore -> Export -> Import | **PASS** |
| 6 | **Group `learn-ai`** | `/personal/learn-ai/language-companion` (`LanguageCompanionModule`) | Create -> Reload -> 2nd Session -> Search -> Edit -> Archive -> Restore -> Export JSON -> Import JSON | **PASS** |
| 7 | **Group `network-security`** | `/professional/network-security/firewall-reviewer` (`FirewallReviewerModule`) | Create ruleset review -> Reload -> 2nd Session -> Search -> Edit -> Archive -> Restore -> Export JSON -> Import JSON | **PASS** |
| 8 | **Group `cloud-platform`** | `/professional/cloud-platform/homelab-dashboard` (`HomelabDashboardModule`) | Create node (`"No data yet"` shown instead of fake 100% uptime) -> Reload -> 2nd Session -> Search -> Edit -> Archive -> Restore -> Export JSON -> Import JSON | **PASS** |
| 9 | **Group `productivity-ai`** | `/professional/productivity-ai/meeting-actions` (`MeetingActionsModule`) | Create action -> Reload -> 2nd Session -> Search -> Edit -> Archive -> Restore -> Export JSON -> Import JSON | **PASS** |
| 10 | **Group `business`** | `/professional/business/inventory-tracker` (`InventoryTrackerModule`) | Create SKU -> Reload -> 2nd Session -> Search -> Edit -> Archive -> Restore -> Export JSON -> Import JSON | **PASS** |
