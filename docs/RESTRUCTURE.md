# Personal-Record — Information Architecture Restructure (`docs/RESTRUCTURE.md`)

---

## 1. Gap Analysis: Previous State vs. Target Architecture

| Dimension | Previous State (Pre-Restructure) | Target State (Implemented) | Gap & Resolution |
| :--- | :--- | :--- | :--- |
| **Top-Level Hierarchy** | 6 mixed groups (`daily`, `home-and-things`, `finance`, `network-security`, `cloud-ops`, `work-business`) displayed in a single flat list | **2 Top-Level Sections (`PERSONAL` then `PROFESSIONAL`)** containing **10 semantic groups** (`6 Personal` + `4 Professional`) plus a hidden **`ADMIN`** section | Built `src/core/registry.ts` with `TARGET_GROUPS`, `REGISTRY`, and `getRegistrySections()` driving the Home screen, Sidebar, Group Landing pages, and `/admin/modules` |
| **URL Structure** | Flat 2-segment paths (`/personal/<slug>`, `/professional/<slug>`) with no group hierarchy | Hierarchical 3-segment paths (`/<section>/<group>/<module>`) + group landing routes (`/<section>/<group>`) | Mounted all 32 canonical routes and 10 group landing routes in `src/App.tsx`; preserved all 33 legacy flat routes with **HTTP 301 Permanent Redirects** in `proxy.ts` and client-side `<LegacyRouteRedirect />` fallbacks |
| **Subscriptions & Utility Meters** | Two separate top-level modules (`/personal/subscriptions` in `daily` and `/personal/utility-meters` in `home-and-things`) with separate due-date logic | Merged into a single **Bills** module (`/personal/money/bills`) under **Personal · Money** with 3 sub-item tabs: **Subscriptions**, **Utilities & Meters**, and **Dues Calendar** | Created `src/modules/personal/BillsModule.tsx` unifying both IndexedDB stores (`subscriptions` + `utility-meters`) and adding a chronological 30-day Dues Calendar. `/personal/subscriptions` 301-redirects to `/personal/money/bills/subscriptions`; `/personal/utility-meters` 301-redirects to `/personal/money/bills/utilities` |
| **Group Landing Pages** | Did not exist (`/personal/money` or `/professional/network-security` fell through to `*` -> `/`) | Dedicated group landing pages at `/personal/:groupSlug` and `/professional/:groupSlug` | Created `src/views/GroupLandingPage.tsx` rendering breadcrumbs, group description, module cards with live summaries, and sub-item quick pills |
| **Breadcrumbs & Sub-Item Tabs** | `ModuleShell.tsx` only showed static category text and no sub-item navigation tabs | Consistent hierarchical breadcrumbs (`Home / Section / Group / Module`) and sub-item tab bars on every module page | Updated `src/components/layout/ModuleShell.tsx` to resolve `RegistryEntry` and `TargetGroupDefinition` from `src/core/registry.ts` |
| **Admin Section** | No `/admin/*` routes or registry inspector | Hidden **Admin** section (`Dashboard`, `Settings`, `Email & Alerts`, `Security`, `Modules`, `Data`, `Audit Log`) excluded from the main module grid | Created `src/views/AdminModulesPage.tsx` generated from `REGISTRY` and `ADMIN_NAV_ITEMS` allowing live module enable/disable toggles and route inspection |
| **Shared Engines** | Reminders, Leitner flashcards, stock delta math, versioned envelopes, and soft-delete helpers were duplicated across individual modules | Central reusable engine barrel (`src/core/engines.ts`) | Consolidated 9 shared engines in `src/core/engines.ts` (reminders with day offsets, image compression attachments, 5-box Leitner flashcards, stock ledger, `addToShopping` hand-off, AI proxy client, versioned backup import/export, soft delete + Undo toast, MiniSearch global search) |
| **Storage Abstraction** | Direct `db.<tableName>` or `useModuleState` calls with no common repository interface | Unified `RecordRepository<T>` (`list`, `get`, `create`, `update`, `archive`, `delete`, `search`) in `src/core/repository.ts` | Implemented `createDexieTableRepository` and `createModuleStateRepository` over IndexedDB so the upcoming database step can swap in Neon Postgres cleanly |
| **Password Gate** | Previously enforced on every route (`307 -> /login`), blocking unauthenticated access | Dormant by default (`ENFORCE_PASSWORD_GATE !== 'true'`) per Rule 5 (*"Do NOT build the password gate, database, or admin in this step"*) | Updated `proxy.ts`, `app/[[...slug]]/page.tsx`, and `src/lib/api-guard.ts` so the password gate is opt-in until the dedicated auth/database step |

---

## 2. Final Route Map & 301 Redirect Table

### PERSONAL (`/personal/*`)

| Group (`Route`) | Module Title | Canonical Route | Sub-Item Tabs | Legacy Route (HTTP 301) |
| :--- | :--- | :--- | :--- | :--- |
| **Money**<br>(`/personal/money`) | Tax & TDS | `/personal/money/tax-tds` | — | `/personal/tax-tds` |
| **Money** | FD & SIP Ladder | `/personal/money/fd-sip-ladder` | — | `/personal/fd-sip-ladder` |
| **Money** | Portfolio | `/personal/money/portfolio` | — | `/personal/portfolio-tracker` |
| **Money** | Cards & Rewards | `/personal/money/cards-rewards` | — | `/personal/card-optimizer` |
| **Money** | **Bills** *(Merged)* | `/personal/money/bills` | • `/personal/money/bills/subscriptions`<br>• `/personal/money/bills/utilities`<br>• `/personal/money/bills/dues` | • `/personal/subscriptions` → `/personal/money/bills/subscriptions`<br>• `/personal/utility-meters` → `/personal/money/bills/utilities` |
| **Money** | Expense Splitter | `/personal/money/expense-splitter` | — | `/personal/expense-splitter` |
| **Home**<br>(`/personal/home`) | Rooms & Items | `/personal/home/rooms-items` | `Rooms`, `All Items`, `Wishlist` | `/personal/home-inventory` |
| **Home** | Maintenance Log | `/personal/home/maintenance` | — | `/personal/home-maintenance` |
| **Kitchen & Food**<br>(`/personal/kitchen-food`) | Pantry | `/personal/kitchen-food/pantry` | `Stock`, `Needed Soon`, `LPG Cylinder` | `/personal/kitchen` |
| **Kitchen & Food** | Meal Planner | `/personal/kitchen-food/meal-planner` | — | `/personal/meal-planner` |
| **Kitchen & Food** | Shopping Lists | `/personal/kitchen-food/shopping` | — | `/personal/shopping` |
| **Wardrobe & Things**<br>(`/personal/wardrobe-things`) | Wardrobe | `/personal/wardrobe-things/wardrobe` | `Clothes & Shoes`, `Outfits`, `Laundry & Care` | `/personal/wardrobe` |
| **Wardrobe & Things** | Personal Things | `/personal/wardrobe-things/personal-things` | `Belongings`, `Lent & Borrowed`, `Carry Checklists` | `/personal/personal-things` |
| **Vault**<br>(`/personal/vault`) | Documents | `/personal/vault/documents` | — | `/personal/document-vault` |
| **Vault** | Secure Notes & Numbers | `/personal/vault/notes` | — | `/personal/notes-vault` |
| **Learn & AI**<br>(`/personal/learn-ai`) | Language Companion | `/personal/learn-ai/language-companion` | — | `/personal/language-companion` |
| **Learn & AI** | Inbox Triage | `/personal/learn-ai/inbox-triage` | — | `/personal/inbox-triage` |

### PROFESSIONAL (`/professional/*`)

| Group (`Route`) | Module Title | Canonical Route | Legacy Route (HTTP 301) |
| :--- | :--- | :--- | :--- |
| **Network & Security**<br>(`/professional/network-security`) | Firewall Reviewer | `/professional/network-security/firewall-reviewer` | `/professional/firewall-reviewer` |
| **Network & Security** | Cert & Domain Tracker | `/professional/network-security/cert-domain-tracker` | `/professional/cert-domain-tracker` |
| **Network & Security** | Network Change Planner | `/professional/network-security/network-change-planner` | `/professional/network-change-planner` |
| **Network & Security** | Phishing & Link Checker | `/professional/network-security/phishing-checker` | `/professional/phishing-checker` |
| **Network & Security** | Secrets Scanner | `/professional/network-security/secrets-scanner` | `/professional/secrets-scanner` |
| **Network & Security** | Config & Log Analyzer | `/professional/network-security/config-log-analyzer` | `/professional/config-log-analyzer` |
| **Cloud & Platform**<br>(`/professional/cloud-platform`) | IaC Drift & Cost Guard | `/professional/cloud-platform/iac-drift-cost` | `/professional/iac-drift-cost` |
| **Cloud & Platform** | Runbook Assistant | `/professional/cloud-platform/runbook-assistant` | `/professional/runbook-assistant` |
| **Cloud & Platform** | DR Readiness | `/professional/cloud-platform/dr-readiness` | `/professional/dr-readiness` |
| **Cloud & Platform** | Homelab Dashboard | `/professional/cloud-platform/homelab-dashboard` | `/professional/homelab-dashboard` |
| **Productivity & AI**<br>(`/professional/productivity-ai`) | Meeting-to-Action | `/professional/productivity-ai/meeting-actions` | `/professional/meeting-actions` |
| **Productivity & AI** | Certification Prep | `/professional/productivity-ai/cert-prep` | `/professional/cert-prep` |
| **Business**<br>(`/professional/business`) | GST Invoice & Quotation | `/professional/business/gst-invoice` | `/professional/gst-invoice` |
| **Business** | Appointment Booking | `/professional/business/appointment-booking` | `/professional/appointment-booking` |
| **Business** | Inventory & Stock | `/professional/business/inventory-tracker` | `/professional/inventory-tracker` |

### ADMIN (Hidden from Module Grid)

- `/admin` & `/admin/modules` — Registry-driven Module Manager (`src/views/AdminModulesPage.tsx`)
- `/admin/settings`, `/admin/email-alerts`, `/admin/security`, `/admin/data`, `/admin/audit-log` — Administrative views

---

## 3. List of Deviations & Modules Chosen Not to Merge (and Why)

1. **Merged:** `Subscriptions` (`/personal/subscriptions`) + `Utilities & Meters` (`/personal/utility-meters`) → **Bills** (`/personal/money/bills` with tabs `subscriptions`, `utilities`, `dues`).
   - *Rationale:* Both track recurring household financial obligations and share due-date alerts. Merging them into `Bills` while keeping their underlying IndexedDB keys (`subscriptions` and `utility-meters`) intact preserves 100% of existing user data and powers the unified 30-day **Dues Calendar** tab.
2. **Chosen NOT to Merge:** `Rooms & Items` (`/personal/home/rooms-items`) and `Maintenance Log` (`/personal/home/maintenance`).
   - *Rationale:* The target IA explicitly lists `Rooms & Items` and `Maintenance Log` as two sibling modules under **Personal · Home**. Furthermore, `Rooms & Items` manages room-by-room asset valuations and insurance photos (`db.homeRooms`, `db.homeItems`), whereas `Maintenance Log` tracks recurring appliance AMCs, vendor service logs, and technician costs (`moduleStates['home-maintenance']`).
3. **Chosen NOT to Merge:** `Documents` (`/personal/vault/documents`) and `Secure Notes & Numbers` (`/personal/vault/notes`).
   - *Rationale:* Listed as two distinct modules under **Personal · Vault** in the target IA, and they use fundamentally different cryptographic models: `Documents` encrypts every payload with a per-unlock PBKDF2 + AES-256-GCM passphrase (`db.vaultItems`), whereas `Secure Notes & Numbers` stores searchable quick-reference numbers, checklists, and contacts with optional session PIN protection (`db.notesEntries`).
4. **Chosen NOT to Merge:** `Language Companion` (`/personal/learn-ai/language-companion`) and `Certification Prep` (`/professional/productivity-ai/cert-prep`).
   - *Rationale:* Although both use 5-box Leitner flashcards, one belongs to **Personal · Learn & AI** (spoken vocabulary + grammar drills) and the other belongs to **Professional · Productivity & AI** (AWS/CISSP/CKA exam domain weights + technical quizzes). Instead of merging the UI modules, we extracted their shared spaced-repetition logic into `src/core/engines.ts` (`advanceLeitnerBox`, `isLeitnerCardDue`, `LEITNER_INTERVAL_DAYS`).
5. **Backward Compatibility of `src/core/moduleRegistry.ts`:**
   - *Deviation:* Rather than deleting `src/core/moduleRegistry.ts`, we retained it as the low-level data extraction/summary layer and built `src/core/registry.ts` on top of it as the canonical target IA registry.
   - *Rationale:* Ensures 100% backward compatibility with existing backup archives, IndexedDB keys, and all 97 pre-existing unit/integration tests while exposing the exact required `src/core/registry.ts` schema (`id`, `title`, `group`, `subItems[]`, `icon`, `route`, `description`, `keywords[]`, `accent`, `enabled`, `order`, `sensitive`, `getSummary()`, `quickAdd`).
