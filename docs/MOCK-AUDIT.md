# Mock Removal & Real Persistence Audit

This document records every mock, starter seed, random/synthetic generator, and hardcoded personal branding item removed or replaced in this repository, along with features that remain partial or depend on external configuration/inputs.

---

## 1. Authoritative Data Source & Fail-Closed Database Policy

- **Primary source of truth:** All module collections and structured records read from and write to Neon PostgreSQL through authenticated Next.js API routes:
  - [`app/api/[module]/[[...rest]]/route.ts`](../app/api/[module]/[[...rest]]/route.ts) -> [`src/db/repository-server.ts`](../src/db/repository-server.ts)
  - [`app/api/module-state/[module]/route.ts`](../app/api/module-state/[module]/route.ts) -> `module_states` table
  - Client hooks: [`src/hooks/useDbModuleCollection.ts`](../src/hooks/useDbModuleCollection.ts) and [`src/hooks/useModuleState.ts`](../src/hooks/useModuleState.ts)
- **Fail-closed unavailability handling:**
  - [`src/db/index.ts`](../src/db/index.ts) throws `DatabaseUnavailableError` (`code: 'DB_UNAVAILABLE'`, HTTP `503`) when Postgres credentials are missing or the database is unreachable (embedded PGlite is allowed only when `VITEST=true` or `PR_ALLOW_PGLITE=1`).
  - API write/read routes return HTTP `503` without silently falling back to browser storage or static demo data.
  - Client helpers report `503 DB_UNAVAILABLE` via `reportClientDbError` in [`src/lib/csrf-client.ts`](../src/lib/csrf-client.ts), surfacing the persistent alert banner (`role="alert"` with **Retry Connection**) in [`src/components/layout/AppLayout.tsx`](../src/components/layout/AppLayout.tsx) and refusing writes.
- **Offline read-through cache policy:**
  - Non-sensitive modules may mirror read data into IndexedDB (`PersonalRecordCacheDB` in [`src/lib/db.ts`](../src/lib/db.ts)) strictly as an offline read cache when offline (`navigator.onLine === false`), never on `503 DB_UNAVAILABLE`, and IndexedDB is cleared on logout.
  - Sensitive modules (Level 2 gated via `isSensitiveModuleSlug`) never persist plaintext records to IndexedDB or `localStorage`.

---

## 2. Removed or Replaced Mock Artifacts

### A. Deleted / Emptied Starter Packs & Demo Seeds
| Artifact / Location | Action Taken |
| --- | --- |
| `src/lib/engines/certPrepEngine.ts` | Deleted `STARTER_CERT_TRACKS` and `STARTER_CERT_FLASHCARDS`. Modules start empty with `"No data yet"` until the user creates a track/card. |
| `src/lib/engines/homeMaintenanceEngine.ts` | Deleted `STARTER_HOME_MAINTENANCE_TASKS`. |
| `src/lib/engines/mealPlannerEngine.ts` | Deleted `STARTER_INDIAN_MEAL_RECIPES`. |
| `src/lib/engines/inboxTriageEngine.ts` | Removed `STARTER_WRITING_SAMPLES` and moved `EXAMPLE_EMAIL_THREAD` exclusively to unit tests (`tests/personal-learn-ai.test.ts`). |
| `src/lib/engines/meetingActionsEngine.ts` | Moved `SAMPLE_MEETING_NOTES` exclusively to unit tests (`tests/professional-productivity-ai.test.ts`). |
| `src/modules/personal-things/{types,storage,hooks/usePersonalThings}.ts` | Removed `STARTER_CHECKLIST_PRESETS`, `addStarterCarryChecklists`, and `handleAddStarterChecklists`. |
| `src/modules/kitchen/starterPack.ts` & `StarterPackModal.tsx` | Deleted starter-pack seed module and modal; updated `tests/kitchen.test.ts` to create items directly via `createKitchenItem`. |

### B. Removed Synthetic / Random Values & Fake Live Results
| Area / File | Action Taken |
| --- | --- |
| Global codebase (`src/`, `app/`, `api/`, `db/`, `scripts/`) | Verified **0** remaining uses of `Math.random(`. |
| `src/lib/engines/homelabEngine.ts` & `HomelabDashboardModule.tsx` | `computeRollingUptimePct([])` returns `null` (rendered in the UI as `"No data yet"`) rather than fabricating 100% uptime; KPIs compute solely from stored `uptimeSamples` pushed by heartbeat agents or cron checks. |
| Empty state UX across modules | Replaced implicit placeholders with explicit `"No data yet"` empty states and direct add/import forms across Personal and Professional modules (Money, Home, Kitchen, Wardrobe, Vault, Learn & AI, Network & Security, Cloud & Platform, Productivity & AI, Business). |

### C. Replaced Hardcoded Personal Branding & Static Identifiers
| File | Action Taken |
| --- | --- |
| `src/lib/admin-settings.ts` & `app/api/auth/session/route.ts` | Added server-resolved `app.site_name` and `app.site_domain` settings (`getResolvedSiteBranding`), defaulting to `"Personal Hub"` and request host. |
| `src/components/layout/AppLayout.tsx` | Sidebar and mobile header read dynamic `siteName` from `useApp()` instead of hardcoded `"personal.jyotirmoyb.com"` or personal names. |
| `app/layout.tsx`, `src/lib/gate-decision.ts`, `src/lib/engines/gstInvoiceEngine.ts`, `public/manifest.webmanifest`, `vite.config.ts` | Replaced hardcoded `"Jyotirmoy"`, `"JB"`, `"JB Hub"`, and personal domain strings with configurable `siteName` / dynamic initials and neutral defaults (`INV/2026-27/001`, `"Personal Hub"`). |
| `src/lib/db.ts` | Renamed IndexedDB store from `'PersonalJyotirmoyHubDB'` to `'PersonalRecordCacheDB'`. |

### D. Persistence & Build Bug Fixes Uncovered During Audit
- Fixed `src/modules/notes-vault/postgresSync.ts` (`pageSize=500` -> `200`) to conform to `ListQuerySchema` (`max(200)`).
- Fixed `src/db/repository-server.ts` duplicate `"updated_at"` SQL assignment on `INSERT ... ON CONFLICT DO UPDATE` / `PATCH` and added uniform `jsonb` column serialization (`col.dataType === 'json'`).
- Fixed `src/lib/engines/{inventoryTrackerEngine,appointmentBookingEngine,gstInvoiceEngine}.ts` and their corresponding module components (`InventoryTrackerModule.tsx`, `AppointmentBookingModule.tsx`, `GstInvoiceModule.tsx`) to use `postgres-sync-helper.ts` (`items` / `data` response shape) and wait for initial `useModuleState` loading before Postgres table hydration.
- Fixed `src/modules/home-inventory/index.tsx` URL query synchronization clearing `selectedItemId` on `All Items`, restored the **Export / Import** dialog trigger in `src/modules/kitchen/index.tsx`, and fixed HTML5 step validation (`step="any"`) in `src/modules/professional/HomelabDashboardModule.tsx`.

---

## 3. Features Still Partial or External-Input Dependent

| Feature / Module | Current Behavior & External Dependency | Status |
| --- | --- | --- |
| **AI Assistant Endpoints** (`app/api/ai/route.ts`, `api/_lib/handlers.ts`) | Language Companion, Inbox Triage, Meeting-to-Action, Runbook Assistant, Config & Log Analyzer, and Cert Prep call Google Gemini only when `ai.gemini_api_key` (`GEMINI_API_KEY`) is configured. Without an API key, `/api/ai` returns `{ provider: 'fallback', warning: ... }` and modules run local deterministic parsing/heuristics. | Partial (requires `GEMINI_API_KEY` for live LLM generation) |
| **Mutual Fund NAV Sync** (`app/api/portfolio-nav/route.ts`, `PortfolioTrackerModule.tsx`) | Fetches live NAVs from AMFI `NAVAll.txt` when mutual fund scheme codes (4–8 digits) are entered and AMFI is reachable (`fallbackToManual: true` on error). Direct equities/FDs/commodities rely on user-entered values. | Partial (AMFI MF feed live; other asset classes manual) |
| **SSL Cert & Domain Tracker** (`app/api/check-cert/route.ts`, `CertDomainTrackerModule.tsx`) | Performs real server-side TLS certificate inspection and DNS queries (`A`, `AAAA`, `MX`, `NS`, `TXT`, `SPF`, `DMARC`, `CAA`) for public hostnames (SSRF guard blocks private/loopback hosts). Domain registrar/WHOIS renewal dates are entered manually where registrars redact RDAP/WHOIS expiry. | Partial (TLS & DNS live; domain expiry manual where unexposed) |
| **Phishing & Link Analyzer** (`app/api/analyze-url/route.ts`) | Performs static lexical/structural URL checks and safe header inspection; no paid external threat-intel feed API is connected. | Partial (static + header checks; no external TI feed) |
| **Homelab Telemetry & Uptime** (`HomelabDashboardModule.tsx`, `/api/ingest/homelab`, `/api/cron`) | Displays `"No data yet"` until real push heartbeats arrive from agent scripts minted via `/api/ingest-token` or `/api/cron` executes `publicCheckUrl` HTTP probes. | External-agent dependent |
| **Outbound Alerts & Daily Digest** (`src/lib/outbox-worker.ts`, `/api/cron`, `/admin/email`) | Alerts enqueue in Postgres `alerts_outbox` and Cron status persists to `app_settings`; actual email/Telegram dispatch requires configured SMTP/Resend (`alerts.smtp.*`, `alerts.resend.api_key`) or Telegram (`alerts.telegram.*`) credentials in `/admin/email`. Web Push depends on browser VAPID/permission support. | Partial (requires external transport credentials) |
| **Camera Barcode Scanner** (`InventoryTrackerModule.tsx`) | Uses browser `BarcodeDetector` Web API when available; unsupported browsers fall back to keyboard/manual SKU or barcode entry. | Browser-API dependent |
