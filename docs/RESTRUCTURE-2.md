# Personal-Record Restructure Plan (`docs/RESTRUCTURE-2.md`)

This document is the executable blueprint for **STEP 3 & STEP 4** of the platform consolidation and expansion roadmap. **No modules have been merged or added yet.** Implementation begins only after explicit approval and must follow every rule in [docs/MERGE-RULES.md](file:///C:/Users/Administrator/antigravity/personal.jyotirmoyb.com/docs/MERGE-RULES.md).

---

## 1. Architecture Summary & Migration Numbering

- **Current State (Pre-Restructure):**
  - 32 active modules across 10 groups (`personal`: 6 groups / 17 modules; `professional`: 4 groups / 15 modules) + `admin` (9 sub-pages).
  - Local-first modules (`kitchen`, `shopping`, `wardrobe`, `notes-vault`, `personal-things`, `home-inventory`) were converted in **STEP 2** to Postgres-authoritative storage (`useDbModuleCollection` + `runDexieToPostgresImport`), eliminating client-side split-brain before any table merges.
- **Target State (STEP 3):**
  - **Personal (5 groups, 18 top-level modules):**
    1. **Money (9):** `tax-tds`, `investments` (merged from `fd-sip-ladder` + `portfolio-tracker` + Goals), `card-optimizer`, `bills`, `expense-splitter`, `insurance`, `loans-lending`, `net-worth`, `income-payslips`
    2. **Home & Things (3):** `assets-items` (merged from `home-inventory` + `home-maintenance` + `personal-things` with By Room, By Category, Carry Lists, Maintenance, Lent & Borrowed, Wishlist), `wardrobe`, `vehicles`
    3. **Kitchen & Food (1):** `kitchen` (merged from `kitchen` + `meal-planner` + `shopping` with Pantry, Meal Plan, Shopping, LPG)
    4. **Vault & Health (2):** `vault` (merged from `document-vault` + `notes-vault` + Contacts + Password Generator with Documents, Notes, Numbers, Contacts, Password Generator), `health`
    5. **Plan & Learn (4):** `calendar-reminders`, `travel`, `people-occasions`, `learn` (merged from `language-companion` + `cert-prep` + Custom Decks)
  - **Professional (4 groups, 17 top-level modules):**
    1. **Network & Security (5):** `config-analyzer` (merged from `firewall-reviewer` + `config-log-analyzer` with Firewall Rules, Config Lint & Diff, Logs), `cert-domain-tracker`, `security-toolbox` (merged from `phishing-checker` + `secrets-scanner` + Toolbox utilities), `ipam-vlan`, `risk-compliance`
    2. **Cloud & Platform (3):** `iac-drift-cost` (expanded with FinOps budgets), `operations` (merged from `runbook-assistant` + `network-change-planner` + `dr-readiness` with Runbooks, Change Plans, DR Tests), `homelab-dashboard`
    3. **Productivity & Knowledge (4):** `ai-assistant` (merged from `inbox-triage` + `meeting-actions` + Summarise + Rewrite), `knowledge-base`, `certifications-cpe` (dedicated professional CPE/exam credit tracker, cross-linked with Learn), `work-journal`
    4. **Business (5):** `gst-invoice`, `appointment-booking`, `inventory-tracker`, `clients-projects`, `business-expenses`
  - **Admin:** Remains unchanged (`/admin`, `/admin/settings`, `/admin/backup`, `/admin/security`, `/admin/email`, `/admin/modules`, `/admin/data`, `/admin/audit`, `/admin/reference-data`).

> **Migration Sequence Note:** Existing migrations in `db/migrations/` run through `0022_module_states_and_site_config.sql` and `0023_security_hardening.sql`. Therefore, every restructure SQL migration in this plan begins at **`0024_*.sql`** and executes solely in CI/deploy pipelines.

---

## 2. Old-ID to New-ID Alias Table

Centralized in a unified `MODULE_ID_ALIASES` map imported by:
1. `src/core/registry.ts` (`findRegistryEntryByRouteOrId`, `resolveModuleAlias`)
2. `src/db/schema.ts` & `src/db/repository-server.ts` (`module_states` pins, recents, UI preferences)
3. `src/core/search.ts` & `src/core/moduleRegistry.ts` (Command Palette + Needs Attention)
4. `src/lib/sensitive-modules.ts` (Admin sensitivity overrides continue honoring both old & new IDs)
5. `src/core/backup.ts` (Export schema `v3` imports `v1`/`v2` payloads cleanly)
6. `audit_logs` & `file_attachments` queries (`module_id` historical display normalization)

| Old Module / Slug ID | Target Group | New Canonical Module ID | Target Route / Sub-View | Level | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `tax-tds` | `personal-money` | `tax-tds` | `/personal/money/tax-tds` | L2 | Kept |
| `fd-sip-ladder` | `personal-money` | `investments` | `/personal/money/investments?tab=fds-sips` | L2 | Merged |
| `portfolio-tracker` | `personal-money` | `investments` | `/personal/money/investments?tab=mutual-funds` | L2 | Merged |
| `card-optimizer` | `personal-money` | `card-optimizer` | `/personal/money/cards-rewards` | L2 | Kept |
| `bills` | `personal-money` | `bills` | `/personal/money/bills` | L1 | Kept |
| `subscriptions` *(source ID)* | `personal-money` | `bills` | `/personal/money/bills/subscriptions` | L1 | Alias Kept |
| `utility-meters` *(source ID)* | `personal-money` | `bills` | `/personal/money/bills/utilities` | L1 | Alias Kept |
| `expense-splitter` | `personal-money` | `expense-splitter` | `/personal/money/expense-splitter` | L1 | Kept |
| `home-inventory` | `personal-home-things` | `assets-items` | `/personal/home-things/assets-items?tab=rooms` | L2 | Merged |
| `home-maintenance` | `personal-home-things` | `assets-items` | `/personal/home-things/assets-items?tab=maintenance` | L2 | Merged |
| `personal-things` | `personal-home-things` | `assets-items` | `/personal/home-things/assets-items?tab=categories` | L2 | Merged |
| `wardrobe` | `personal-home-things` | `wardrobe` | `/personal/home-things/wardrobe` | L1 | Group Moved |
| `kitchen` | `personal-kitchen-food` | `kitchen` | `/personal/kitchen-food/kitchen?tab=pantry` | L1 | Expanded |
| `meal-planner` | `personal-kitchen-food` | `kitchen` | `/personal/kitchen-food/kitchen?tab=meals` | L1 | Merged |
| `shopping` | `personal-kitchen-food` | `kitchen` | `/personal/kitchen-food/kitchen?tab=shopping` | L1 | Merged |
| `document-vault` | `personal-vault-health` | `vault` | `/personal/vault-health/vault?tab=documents` | L2 | Merged |
| `notes-vault` | `personal-vault-health` | `vault` | `/personal/vault-health/vault?tab=notes` | L2 | Merged |
| `language-companion` | `personal-plan-learn` | `learn` | `/personal/plan-learn/learn?tab=languages` | L1 | Merged |
| `cert-prep` | `personal-plan-learn` | `learn` | `/personal/plan-learn/learn?tab=certifications` | L1 | Merged (from Pro) |
| `inbox-triage` | `pro-productivity-knowledge` | `ai-assistant` | `/professional/productivity-knowledge/ai-assistant?tab=inbox` | L1 | Merged (from Personal) |
| `firewall-reviewer` | `pro-network-security` | `config-analyzer` | `/professional/network-security/config-analyzer?tab=firewall` | L2 | Merged |
| `config-log-analyzer` | `pro-network-security` | `config-analyzer` | `/professional/network-security/config-analyzer?tab=logs` | L2 | Merged |
| `cert-domain-tracker` | `pro-network-security` | `cert-domain-tracker` | `/professional/network-security/cert-domain-tracker` | L1 | Kept |
| `network-change-planner` | `pro-cloud-platform` | `operations` | `/professional/cloud-platform/operations?tab=changes` | L2 | Moved & Merged |
| `phishing-checker` | `pro-network-security` | `security-toolbox` | `/professional/network-security/security-toolbox?tab=phishing` | L1 | Merged |
| `secrets-scanner` | `pro-network-security` | `security-toolbox` | `/personal` / `/professional/network-security/security-toolbox?tab=secrets` | L2 | Merged |
| `iac-drift-cost` | `pro-cloud-platform` | `iac-drift-cost` | `/professional/cloud-platform/iac-drift-cost` | L1 | Expanded (+FinOps) |
| `runbook-assistant` | `pro-cloud-platform` | `operations` | `/professional/cloud-platform/operations?tab=runbooks` | L1 | Merged |
| `dr-readiness` | `pro-cloud-platform` | `operations` | `/professional/cloud-platform/operations?tab=dr` | L2 | Merged |
| `homelab-dashboard` | `pro-cloud-platform` | `homelab-dashboard` | `/professional/cloud-platform/homelab-dashboard` | L2 | Kept |
| `meeting-actions` | `pro-productivity-knowledge` | `ai-assistant` | `/professional/productivity-knowledge/ai-assistant?tab=meetings` | L1 | Merged |
| `gst-invoice` | `pro-business` | `gst-invoice` | `/professional/business/gst-invoice` | L2 | Kept (ID/Financial L2) |
| `appointment-booking` | `pro-business` | `appointment-booking` | `/professional/business/appointment-booking` | L1 | Kept (`/book/<slug>` toggle) |
| `inventory-tracker` | `pro-business` | `inventory-tracker` | `/professional/business/inventory-tracker` | L1 | Kept |

> **Rule Check:** `cert-prep` moves from Professional to Personal `learn` (`?tab=certifications`) while Professional adds dedicated `certifications-cpe` for active credential CPE credit tracking and renewal audits; both share read views over `cert_prep_tracks` without duplicating decks. Likewise `network-change-planner` moves from Network & Security into Cloud & Platform `operations` (`Change Plans` tab) so Change Plans, Runbooks, and DR Drills live together cleanly.

---

## 3. Table-by-Table Data Migration Plan

Migrations are phased across 4 numbered SQL scripts starting at **`0024`**, each idempotent (`CREATE TABLE IF NOT EXISTS`, `INSERT ... ON CONFLICT (id) DO NOTHING`), preserving legacy tables behind a **1-release read-only freeze trigger** (`RAISE EXCEPTION 'Legacy table % is read-only after migration 0024+'`), and documenting exact rollback SQL.

### Phase A — `0024_merge_personal_domain.sql`

#### 1. `fd-sip-ladder` + `portfolio-tracker` -> `investments`
- **Source Tables:**
  - `fd_sip_instruments` (FDs, RDs, SIP schedules, bank/AMC, rate, maturity)
  - `portfolio_holdings` (Mutual funds, units, NAV, invested amount, folio)
- **Target Tables:**
  - `investment_accounts` (`id`, `kind` `'fd'|'rd'|'sip'|'mutual_fund'`, `name`, `institution`, `folio_or_ref`, `principal_or_invested`, `current_value`, `units`, `nav`, `interest_rate`, `maturity_date`, `goal_id`, `meta jsonb`, `archived`, `created_at`, `updated_at`)
  - `investment_goals` (`id`, `title`, `target_amount`, `target_date`, `allocated_amount`, `priority`, `archived`, `created_at`, `updated_at`)
- **Copy Mapping:**
  - Copy every row from `fd_sip_instruments` -> `investment_accounts` preserving `id`, mapping `instrument_type` -> `kind` (`'FD'`/`'RD'`/`'SIP'`), storing `legacy_source: 'fd_sip_instruments'` in `meta`.
  - Copy every row from `portfolio_holdings` -> `investment_accounts` with `kind = 'mutual_fund'`, preserving `id` (or deterministic UUID if colliding) and storing `legacy_source: 'portfolio_holdings'` in `meta`.
- **Backup & Alias Update:** Map `/api/fd-sip-ladder` and `/api/portfolio-tracker` (plus backup v2 sections) via `MODULE_ID_ALIASES` -> `investments` until UI rollout completes.
- **Rollback Note:** Drop read-only triggers on `fd_sip_instruments` and `portfolio_holdings`; revert route/registry pointers; any new rows inserted solely into `investment_accounts` post-migration are exported via JSON backup before dropping `investment_*` tables.

#### 2. `home-inventory` + `home-maintenance` + `personal-things` -> `assets-items`
- **Source Tables:**
  - `home_rooms` (zones JSON, kitchen link)
  - `home_items` (room_id, category, value, warranty, attachments, `is_wishlist`)
  - `home_maintenance_tasks` (item_id, schedule, interval_days, next_due)
  - `personal_things` (carry_item, condition, encrypted_serial, location)
  - `personal_thing_lends` (item_id, borrower, due_date, returned_at)
  - `personal_thing_checklists` (EDC/carry lists)
  - `personal_thing_wishlist` (wishlist entries)
  - `module_states` (`home-inventory-meta`, `personal-things-meta`)
  - `file_attachments` (`module_id` IN `'home-inventory'`, `'personal-things'`)
- **Target Tables (unified asset model):**
  - Keep `home_rooms` intact (`asset_locations` view/alias or direct table reuse so zero UUID churn).
  - Unified `asset_items` (superset of `home_items` + `personal_things`: adds `scope` `'home'|'personal'|'carry'`, `room_id nullable`, `current_location`, `carry_item boolean`, `serial_sensitive boolean`, `encrypted_serial jsonb`, `condition`, `status`, `is_wishlist boolean`, `source_legacy_table text`).
  - `asset_maintenance_tasks` (migrated from `home_maintenance_tasks` + inline `personal_things.maintenance_tasks`).
  - `asset_lends` (migrated from `personal_thing_lends`, preserving UUID `id`).
  - `asset_carry_checklists` (migrated from `personal_thing_checklists`, preserving UUID `id`).
- **Copy Mapping:**
  - `INSERT INTO asset_items ... SELECT ... FROM home_items ON CONFLICT (id) DO NOTHING`
  - `INSERT INTO asset_items ... SELECT ... FROM personal_things ON CONFLICT (id) DO NOTHING` (`scope = 'personal'`, preserving `encrypted_serial` untouched — zero server decryption).
  - `INSERT INTO asset_items ... SELECT ... FROM personal_thing_wishlist` (`is_wishlist = true`).
  - Merge `home-inventory-meta` + `personal-things-meta` categories/verifiers into `assets-items-meta` in `module_states` (preserving both verifiers distinctly as `homeSecureNoteVerifier` and `serialVerifier` so neither passphrase breaks!).
  - Copy `file_attachments` view/query dynamically matches `module_id IN ('assets-items', 'home-inventory', 'personal-things')` (no destructive mutation of attachment paths).
- **Rollback Note:** Drop read-only triggers on `home_items`, `home_maintenance_tasks`, `personal_things*`; restore `module_states` keys from untouched legacy rows; drop `asset_*` tables after exporting post-migration additions.

#### 3. `kitchen` + `meal-planner` + `shopping` -> `kitchen`
- **Source Tables:** `kitchen_items`, `kitchen_logs`, `kitchen_lpg_logs`, `kitchen_recipes`, `meal_plans`, `shopping_lists`, `shopping_items`, `shopping_catalogue`, `shopping_trips`, plus `module_states` (`kitchen-meta`, `shopping-meta`, `meal-planner`).
- **Target Tables:** Keep the 9 existing relational tables **in-place** (no row copying needed between 9 identically-scoped tables!), and unify under the `kitchen` domain adapter + combined `kitchen-meta` (`categories`, `shoppingCategories`, `aisleOrder`, `restockedTripIds`, `mealNutritionTargets`) seeded non-destructively from existing `kitchen-meta` & `shopping-meta`.
- **Legacy Table Status:** Zero data copy risk because all 9 underlying Postgres tables remain active with identical schemas; existing `/api/meal-planner`, `/api/shopping-*`, `/api/kitchen-*` API slugs stay mounted behind the alias map for v2 backup compatibility.
- **Rollback Note:** Restore separate navigation entries in `src/core/registry.ts`; zero SQL data rollback required.

#### 4. `document-vault` + `notes-vault` -> `vault`
- **Source Tables:**
  - `vault_documents` (AES-GCM encrypted identity & warranty docs + `doc_type`, `expiry_date`)
  - `vault_notes` (encrypted/plain notes, quick-capture numbers, word cards, lists)
  - `module_states` (`notes-vault-meta`, `document-vault-meta`)
  - `file_attachments` (`module_id IN ('document-vault', 'notes-vault')`)
- **Target Tables:**
  - Keep `vault_documents` and `vault_notes` **as separate physical encrypted tables** (prevents schema/KDF field mixing!) + add **`vault_contacts`** (`id`, `name`, `relationship`, `phone`, `email`, `emergency boolean`, `encrypted_payload jsonb`, `tags`, `archived`, `created_at`, `updated_at`) for the new Contacts tab. *(Password Generator is stateless client-side WebCrypto CSPRNG with zero server storage of generated secrets, with optional encrypted save directly to `vault_notes`.)*
- **Rollback Note:** Restore separate sidebar routes `/personal/vault/documents` and `/personal/vault/notes`; drop empty/newly-exported `vault_contacts` if reverting before contacts data is created.

### Phase B — `0025_merge_professional_and_learn.sql`

#### 5. `language-companion` + `cert-prep` -> `learn`
- **Source Tables:** `language_flashcards`, `cert_prep_tracks`, `cert_prep_flashcards`, `module_states` (`language-companion`, `cert-prep`).
- **Target Tables:** Keep `language_flashcards`, `cert_prep_tracks`, `cert_prep_flashcards` in-place AND add **`learn_custom_decks`** + **`learn_custom_cards`** (Leitner box, next review date, front/back/hint/tags) for the new **Custom Decks** tab. Cross-reference `cert_prep_tracks` into Pro `certifications-cpe` via read-only link.
- **Rollback Note:** Re-split `Learn` tabs back into `/personal/learn-ai/language-companion` and `/professional/productivity-ai/cert-prep`; custom deck tables remain isolated.

#### 6. `firewall-reviewer` + `config-log-analyzer` -> `config-analyzer`
- **Source Tables:** `firewall_reviews`, `log_analyses`
- **Target Tables:**
  - **`config_analysis_reports`** (`id`, `analysis_kind` `'firewall_audit'|'config_lint_diff'|'syslog'`, `title`, `vendor_or_format`, `severity_summary jsonb`, `raw_hash`, `findings jsonb`, `baseline_snapshot text`, `target_snapshot text`, `tags`, `archived`, `created_at`, `updated_at`)
- **Copy Mapping:** Copy `firewall_reviews` (`analysis_kind = 'firewall_audit'`) and `log_analyses` (`analysis_kind = 'syslog'`) preserving UUIDs, then freeze `firewall_reviews` & `log_analyses` read-only for 1 release.
- **Rollback Note:** Drop read-only triggers on `firewall_reviews` & `log_analyses`; un-alias routes.

#### 7. `phishing-checker` + `secrets-scanner` -> `security-toolbox`
- **Source Tables:** `phishing_inspections`, `secret_scan_audits` (note: never stores raw secret matches — only redacted fingerprint/line metrics).
- **Target Tables:** Retain `phishing_inspections` and `secret_scan_audits` under shared `security-toolbox` API namespace + add lightweight client/server utilities (JWT header/expiry inspector, CIDR/subnet calculator, PEM/X.509 parser, hash verifier). Whole module enforces **Level 2 sensitive** because secret-scan audits and email inspection artifacts expose internal hosts/patterns.
- **Rollback Note:** Route restoration only; underlying tables unchanged.

#### 8. `runbook-assistant` + `network-change-planner` + `dr-readiness` -> `operations`
- **Source Tables:** `sre_runbooks`, `network_changes`, `dr_services`
- **Target Tables:** Keep the 3 specialized tables in-place (Runbooks, Change Plans / MOPs, DR Services & Drill Logs have distinct domain columns — step DAGs vs rollback/verification MOP vs RTO/RPO targets) under a unified `/professional/cloud-platform/operations` workspace + shared search & Needs Attention aggregator. Module marked **Level 2 sensitive** (contains DR/change/topology architecture).
- **Rollback Note:** Restore the 3 separate routes; zero table rewrites.

#### 9. `inbox-triage` + `meeting-actions` -> `ai-assistant`
- **Source Tables:** `inbox_triage_items`, `inbox_writing_samples`, `meeting_records`, `meeting_action_items`
- **Target Tables:** Keep those 4 tables intact for Inbox Triage and Meeting Actions, and add **`ai_assistant_runs`** (`id`, `task_mode` `'summarise'|'rewrite'`, `title`, `source_excerpt`, `output_text`, `tone_or_format`, `provider_model`, `tags`, `archived`, `created_at`, `updated_at`) for the new **Summarise** and **Rewrite** tabs.
- **Rollback Note:** Restore `/personal/learn-ai/inbox-triage` & `/professional/productivity-ai/meeting-actions`; drop `ai_assistant_runs` only after JSON backup if reverting.

### Phase C — `0026_new_personal_modules.sql` & `0027_new_professional_modules.sql`

All 15 net-new modules (plus expanded FinOps budgets on `iac_drift_cost`) receive dedicated Drizzle-typed Postgres tables with UUID PKs, `archived`, `created_at`, `updated_at`, `tags`, `requireApiAccess`, zod schemas, and `audit_logs` hooks:

| Phase | Module ID | New Postgres Table(s) | Level |
| :--- | :--- | :--- | :--- |
| `0026` | `insurance` | `insurance_policies`, `insurance_claims` | **L2 Sensitive** |
| `0026` | `loans-lending` | `loan_accounts`, `loan_repayments` | **L2 Sensitive** |
| `0026` | `net-worth` | `net_worth_snapshots`, `net_worth_manual_accounts` *(aggregates `investments`, `loans_lending`, `assets_items` server-side)* | **L2 Sensitive** |
| `0026` | `income-payslips` | `income_records`, `payslip_entries` | **L2 Sensitive** |
| `0026` | `vehicles` | `vehicles`, `vehicle_service_logs`, `vehicle_fuel_logs` | **L2 Sensitive** *(RC/DL/Insurance policy refs)* |
| `0026` | `health` | `health_profiles`, `health_vitals_logs`, `health_prescriptions`, `health_checkups` | **L2 Sensitive** *(Health data)* |
| `0026` | `calendar-reminders` | `calendar_events`, `recurring_reminders` | L1 |
| `0026` | `travel` | `travel_trips`, `travel_itinerary_items`, `travel_packing_items` | **L2 Sensitive** *(passport/PNR refs)* |
| `0026` | `people-occasions` | `people_directory`, `occasion_reminders` | L1 |
| `0027` | `ipam-vlan` | `ipam_vlans`, `ipam_subnets`, `ipam_allocations` | **L2 Sensitive** *(Network topology)* |
| `0027` | `risk-compliance` | `risk_register_items`, `compliance_controls` | **L2 Sensitive** *(Security posture)* |
| `0027` | `iac-drift-cost` *(expansion)* | `finops_budgets` (linked alongside `iac_resources`) | L1 |
| `0027` | `knowledge-base` | `kb_articles` (with PostgreSQL `tsvector` full-text index + backlinks) | L1 |
| `0027` | `certifications-cpe` | `cert_cpe_entries` (links to `cert_prep_tracks`) | L1 |
| `0027` | `work-journal` | `work_journal_entries` (standup/brag/ADR logs) | L1 |
| `0027` | `clients-projects` | `business_clients`, `business_projects` (links to `gst_invoices`, `appointments`) | L1 |
| `0027` | `business-expenses` | `business_expenses` (GST input credit eligible, receipt attachments) | **L2 Sensitive** *(Financial)* |

---

## 4. Registry, Access Levels & One-Hop Redirect Plan

### Access Levels (`src/lib/sensitive-modules.ts` + `src/core/registry.ts`)
Per Rule 5 in `docs/MERGE-RULES.md`, anything storing **IDs, financial, network, health, or credentials** defaults to **Level 2 (`sensitive: true`)**:
- **Level 2 Default Set (`DEFAULT_SENSITIVE_MODULE_IDS` + new defaults):**
  - **Personal Money:** `tax-tds`, `investments`, `card-optimizer`, `insurance`, `loans-lending`, `net-worth`, `income-payslips`
  - **Personal Home & Things:** `assets-items`, `vehicles`
  - **Personal Vault & Health:** `vault`, `health`
  - **Personal Plan & Learn:** `travel`
  - **Professional Network & Security:** `config-analyzer`, `security-toolbox`, `ipam-vlan`, `risk-compliance`
  - **Professional Cloud & Platform:** `operations`, `homelab-dashboard`
  - **Professional Business:** `gst-invoice`, `business-expenses`
  - *(Plus `file-attachments` API & backup export encryption; Admin overrides in `app_settings` remain honored for both old & new IDs via alias expansion.)*
- **Level 1 (Gate + CSRF):**
  - `bills`, `expense-splitter`, `wardrobe`, `kitchen`, `calendar-reminders`, `people-occasions`, `learn`, `cert-domain-tracker`, `iac-drift-cost`, `ai-assistant`, `knowledge-base`, `certifications-cpe`, `work-journal`, `appointment-booking` (only `/book/<slug>` public page when explicitly enabled by admin toggle + Turnstile), `inventory-tracker`.

### One-Hop `LEGACY_ROUTE_REDIRECTS` Matrix (`src/core/redirects.ts`)

Every legacy flat route AND every pre-restructure v2 group route will point **directly in 1 HTTP/router hop** to its final canonical destination (zero chained redirects):

| Source Route (`LEGACY_ROUTE_REDIRECTS`) | Final One-Hop Target Route |
| :--- | :--- |
| `/tax-tds`, `/personal/money/tax-tds` | `/personal/money/tax-tds` *(unchanged)* |
| `/fd-sip-ladder`, `/personal/money/fd-sip-ladder` | `/personal/money/investments?tab=fds-sips` |
| `/portfolio-tracker`, `/personal/money/portfolio` | `/personal/money/investments?tab=mutual-funds` |
| `/card-optimizer`, `/personal/money/cards-rewards` | `/personal/money/cards-rewards` *(unchanged)* |
| `/bills`, `/subscriptions`, `/utility-meters` | `/personal/money/bills` *(subpaths `/subscriptions`, `/utilities`, `/dues` preserved)* |
| `/expense-splitter` | `/personal/money/expense-splitter` |
| `/personal/home` | `/personal/home-things` |
| `/home-inventory`, `/personal/home/rooms-items` | `/personal/home-things/assets-items?tab=rooms` |
| `/personal/home/maintenance` | `/personal/home-things/assets-items?tab=maintenance` |
| `/personal-things`, `/personal/wardrobe-things/personal-things` | `/personal/home-things/assets-items?tab=categories` |
| `/personal/wardrobe-things`, `/wardrobe`, `/personal/wardrobe-things/wardrobe` | `/personal/home-things/wardrobe` |
| `/kitchen`, `/personal/kitchen-food/pantry` | `/personal/kitchen-food/kitchen?tab=pantry` |
| `/meal-planner`, `/personal/kitchen-food/meal-planner` | `/personal/kitchen-food/kitchen?tab=meals` |
| `/shopping`, `/personal/kitchen-food/shopping` | `/personal/kitchen-food/kitchen?tab=shopping` |
| `/personal/vault` | `/personal/vault-health` |
| `/document-vault`, `/personal/vault/documents` | `/personal/vault-health/vault?tab=documents` |
| `/notes-vault`, `/personal/vault/notes` | `/personal/vault-health/vault?tab=notes` |
| `/personal/learn-ai` | `/personal/plan-learn` |
| `/language-companion`, `/personal/learn-ai/language-companion` | `/personal/plan-learn/learn?tab=languages` |
| `/cert-prep`, `/professional/productivity-ai/cert-prep` | `/personal/plan-learn/learn?tab=certifications` |
| `/inbox-triage`, `/personal/learn-ai/inbox-triage` | `/professional/productivity-knowledge/ai-assistant?tab=inbox` |
| `/professional/productivity-ai` | `/professional/productivity-knowledge` |
| `/meeting-actions`, `/professional/productivity-ai/meeting-actions` | `/professional/productivity-knowledge/ai-assistant?tab=meetings` |
| `/firewall-reviewer`, `/professional/network-security/firewall-reviewer` | `/professional/network-security/config-analyzer?tab=firewall` |
| `/config-log-analyzer`, `/professional/network-security/config-log-analyzer` | `/professional/network-security/config-analyzer?tab=logs` |
| `/phishing-checker`, `/professional/network-security/phishing-checker` | `/professional/network-security/security-toolbox?tab=phishing` |
| `/secrets-scanner`, `/professional/network-security/secrets-scanner` | `/professional/network-security/security-toolbox?tab=secrets` |
| `/network-change-planner`, `/professional/network-security/network-change-planner` | `/professional/cloud-platform/operations?tab=changes` |
| `/runbook-assistant`, `/professional/cloud-platform/runbook-assistant` | `/professional/cloud-platform/operations?tab=runbooks` |
| `/dr-readiness`, `/professional/cloud-platform/dr-readiness` | `/professional/cloud-platform/operations?tab=dr` |
| `/settings`, `/settings/backup` | `/admin/settings`, `/admin/backup` *(already 1-hop)* |

### Gate Verification & Backup Compatibility Updates
- **`scripts/verify-gate.mjs`:** Update to derive every active group route, module route, legacy redirect route, and `MODULE_TABLE_REGISTRY` API route dynamically by importing/parsing `src/core/registry.ts`, `src/core/redirects.ts`, and `src/db/schema.ts`, guaranteeing 100% gate coverage automatically as new modules are merged/added.
- **`src/core/backup.ts`:** Bump `BACKUP_SCHEMA_VERSION` from `2` to `3`. Add a `v1`/`v2` -> `v3` pre-import normalizer that translates old module IDs (`fd-sip-ladder` -> `investments`, `home-inventory`/`personal-things` -> `assets-items`, etc.) and table sections into the new v3 Postgres tables after step-up verification.

---

## 5. Risks & Mitigations

| Risk | Severity | Mitigation |
| :--- | :--- | :--- |
| **1. ID collisions when merging 2+ tables into 1 (`fd_sip_instruments` + `portfolio_holdings` -> `investment_accounts`; `home_items` + `personal_things` -> `asset_items`)** | High | Legacy tables already use UUID v4/deterministic UUID v4-derived IDs. Migration scripts run `ON CONFLICT (id) DO NOTHING`, log any UUID collision count in a temporary audit check, and preserve `source_legacy_table` + `legacyId` metadata. Test on a branched copy of production before live deploy. |
| **2. Passphrase/verifier loss during `home-inventory` + `personal-things` merge** | High | Both modules use distinct client-side AES-GCM verifiers (`secureNoteVerifier` vs `serialVerifier`). Store both keys cleanly inside `assets-items-meta` (`homeSecureNoteVerifier`, `serialVerifier`) rather than overwriting one key, and decrypt on-demand with fallback prompt order. |
| **3. Chained redirects (2+ hops) breaking deep links & SEO/PWA bookmarks** | Medium | Update all existing keys in `LEGACY_ROUTE_REDIRECTS` (not only adding new ones) so old v1 `/fd-sip-ladder` jumps directly to `/personal/money/investments?tab=fds-sips` in **1 hop**, verified by a Vitest test asserting zero hop chaining (`targets` never appear as keys in `LEGACY_ROUTE_REDIRECTS`). |
| **4. Split-brain between `/api/<old-slug>` and `/api/<new-slug>` during phased rollout** | High | Execute **STEP 2 Postgres-first** (already completed) across all remaining modules BEFORE altering tables, keep alias resolution in `resolveModuleTable(slug)` for 1 full release while writing strictly to canonical tables once `0024`/`0025` land, and freeze legacy tables via SQL read-only triggers. |
| **5. Sensitivity downgrade accidentally exposing financial/health/network data at Level 1** | Critical | `assets-items`, `investments`, `vehicles`, `health`, `insurance`, `loans-lending`, `net-worth`, `income-payslips`, `travel`, `config-analyzer`, `security-toolbox`, `ipam-vlan`, `risk-compliance`, `operations`, `business-expenses`, and `vault` are explicitly seeded into `DEFAULT_SENSITIVE_MODULE_IDS` plus automated CI test verifying all financial/health/ID/network modules fail with `403` without Level 2 unlock. |
| **6. Cross-module aggregations (`net-worth`, `search`, `Needs Attention`) slowing down home page load** | Medium | Compute `net-worth` summaries via single server-side SQL aggregation endpoints (never fetching full raw arrays to client), keep `CommandPalette` search endpoints indexed by `tsvector`/limit, and gate sensitive module attention alerts behind `level2Unlocked` without leaking sensitive record titles while locked. |
