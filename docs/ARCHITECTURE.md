# Personal-Record — Platform Architecture (`docs/ARCHITECTURE.md`)

**Production Domain:** `https://personal.jyotirmoyb.com`  
**Live AI Studio Functional Reference:** `https://ais-dev-pnxn4rt2nvuj6r2tw3kky4-576376053909.asia-northeast1.run.app`

---

## 1. Technology Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Framework** | **Next.js 16.5.1** (App Router, TypeScript 6) | Server-side HTTP 301 redirects (`proxy.ts`), serverless API routes (`app/api/*/route.ts`), and single catch-all SPA host (`app/[[...slug]]/page.tsx`) |
| **Client UI & Routing** | **React 19.2** + **React Router 7** (`BrowserRouter`) | Instant client-side navigation across all 32 canonical module routes, 10 group landing pages, and hidden `/admin/*` views |
| **Local Storage Engine** | **Dexie.js 4 (IndexedDB)** + **Web Crypto API** | 13 IndexedDB object stores (`src/lib/db.ts`) with AES-256-GCM / PBKDF2 (210,000 iterations) encryption for Vault documents |
| **Repository Layer** | **`RecordRepository<T>`** (`src/core/repository.ts`) | Storage-agnostic CRUD + soft-delete + archive + search interface (`list`, `get`, `create`, `update`, `archive`, `delete`, `search`) ready for Neon Postgres swap |
| **Search Engine** | **MiniSearch 7** (`src/core/search.ts`) | Client-side prefix + fuzzy search across all module definitions, quick-add actions, and stored records |
| **Styling & Icons** | **Tailwind CSS v4** (`@tailwindcss/postcss`) + **Lucide React** | High-contrast slate/indigo light & dark themes, mobile-first 2-column grid, 44px touch targets, print stylesheets |
| **AI & Server Integrations** | **`@google/genai`**, **`resend`**, **Node `tls`/`dns`** | Server-side `/api/ai` Gemini proxy, `/api/check-cert` live TLS X.509 handshake & DNS CAA inspector, `/api/analyze-url` redirect/punycode analyzer, `/api/notify` Resend email alerts |
| **Testing** | **Vitest 4** + **`fake-indexeddb`** | Unit and integration test suites covering registry invariants, 301 redirects, repository CRUD, search, backup/restore, and domain engines |

---

## 2. Folder Structure

```text
/
├── app/                          # Next.js 16 App Router
│   ├── layout.tsx                # Root HTML shell, metadata, PWA manifest links
│   ├── [[...slug]]/page.tsx      # Catch-all dynamic route mounting <ClientApp />
│   ├── login/                    # Prepared login UI (dormant unless ENFORCE_PASSWORD_GATE=true)
│   └── api/                      # Next.js Route Handlers
│       ├── ai/route.ts           # Gemini 2.5 Flash server-side proxy
│       ├── analyze-url/route.ts  # Phishing URL & redirect chain inspector
│       ├── check-cert/route.ts   # Live TLS certificate & DNS inspector
│       ├── notify/route.ts       # Resend email alert dispatcher
│       └── health/route.ts       # Readiness probe
├── proxy.ts                      # Next.js 16 Node proxy serving HTTP 301 redirects for legacy routes
├── src/
│   ├── core/                     # Platform Core
│   │   ├── registry.ts           # Canonical 32-module / 10-group target IA registry
│   │   ├── redirects.ts          # Zero-dependency 301 redirect map & canonicalizeRoute()
│   │   ├── repository.ts         # RecordRepository<T> interface & Dexie adapters
│   │   ├── engines.ts            # Consolidated shared engines (reminders, Leitner, stock, AI, backup)
│   │   ├── moduleRegistry.ts     # Live summary, record extraction & attention aggregators
│   │   ├── search.ts             # MiniSearch full-text indexer & query highlighter
│   │   └── backup.ts             # Versioned JSON backup export, dry-run preview & restore
│   ├── components/
│   │   ├── layout/               # AppLayout, ModuleShell (breadcrumbs + sub-item tabs), GlobalSearch
│   │   └── ui/                   # Reusable primitives (Card, Button, Input, Modal, UndoToast)
│   ├── views/                    # Top-level route views
│   │   ├── DashboardPage.tsx     # Home screen (Quick Add, Pinned, Needs Attention, Recent, Personal & Professional sections)
│   │   ├── GroupLandingPage.tsx  # Group landing pages (/personal/:groupSlug, /professional/:groupSlug)
│   │   ├── AdminModulesPage.tsx  # Hidden Admin registry inspector & module enable/disable manager (/admin/modules)
│   │   ├── SettingsPage.tsx      # Theme, PIN lock, home customization, backup/restore, alert settings
│   │   └── PlannedModulePage.tsx # Placeholder view for future module slots
│   ├── modules/
│   │   ├── personal/             # 12 personal modules + merged BillsModule.tsx
│   │   ├── professional/         # 15 professional modules
│   │   ├── notes-vault/          # Dedicated Dexie module: Secure Notes & Numbers
│   │   ├── shopping/             # Dedicated Dexie module: Shopping Lists + cross-module handoff
│   │   ├── wardrobe/             # Dedicated Dexie module: Wardrobe, Outfits & Laundry
│   │   ├── kitchen/              # Dedicated Dexie module: Pantry, Recipes & LPG tracker
│   │   ├── personal-things/      # Dedicated Dexie module: Personal Things, Lending & Carry Checklists
│   │   └── home-inventory/       # Dedicated Dexie module: Rooms & Items, Maintenance & Wishlist
│   ├── hooks/                    # useModuleState, usePersistentState, usePWAInstall
│   ├── lib/                      # Dexie schema (db.ts), Web Crypto AES-GCM (crypto.ts), image compression
│   └── utils/                    # Indian INR Lakh/Crore formatting, date helpers, sample seeders
├── docs/                         # Architecture, module inventory, restructure gap analysis, deployment
└── tests/                        # Vitest test suites
```

---

## 3. Routing Architecture & 301 Redirects

1. **Hierarchical Canonical URLs:**
   - **Personal (`6 groups`, `17 modules`):**
     - `/personal/money/*` (`tax-tds`, `fd-sip-ladder`, `portfolio`, `cards-rewards`, `bills`, `bills/:tab`, `expense-splitter`)
     - `/personal/home/*` (`rooms-items`, `maintenance`)
     - `/personal/kitchen-food/*` (`pantry`, `meal-planner`, `shopping`)
     - `/personal/wardrobe-things/*` (`wardrobe`, `personal-things`)
     - `/personal/vault/*` (`documents`, `notes`)
     - `/personal/learn-ai/*` (`language-companion`, `inbox-triage`)
   - **Professional (`4 groups`, `15 modules`):**
     - `/professional/network-security/*` (`firewall-reviewer`, `cert-domain-tracker`, `network-change-planner`, `phishing-checker`, `secrets-scanner`, `config-log-analyzer`)
     - `/professional/cloud-platform/*` (`iac-drift-cost`, `runbook-assistant`, `dr-readiness`, `homelab-dashboard`)
     - `/professional/productivity-ai/*` (`meeting-actions`, `cert-prep`)
     - `/professional/business/*` (`gst-invoice`, `appointment-booking`, `inventory-tracker`)
   - **Group Landing Pages:** `/personal/:groupSlug` and `/professional/:groupSlug` render `GroupLandingPage.tsx` with sub-item module cards and live summaries.
   - **Hidden Admin Routes:** `/admin`, `/admin/modules`, `/admin/settings`, `/admin/email-alerts`, `/admin/security`, `/admin/data`, `/admin/audit-log`.
2. **Dual-Layer 301 Redirects (`src/core/redirects.ts`):**
   - **Server Layer (`proxy.ts`):** Intercepts all 33 legacy flat routes (e.g., `/personal/subscriptions`, `/personal/utility-meters`, `/professional/config-log-analyzer`) and returns an **HTTP 301 Permanent Redirect** preserving query parameters (`?tab=...&recordId=...`).
   - **Client SPA Layer (`src/App.tsx`):** Also mounts `<LegacyRouteRedirect />` routes in React Router so any in-app navigation to a legacy URL seamlessly redirects without a full page reload.

---

## 4. State & Storage Layer (`RecordRepository<T>`)

- **Current Storage Layer (Dexie IndexedDB `src/lib/db.ts`):**
  - **Dedicated Normalized Tables (6 newer modules + Document Vault):**
    - `notesEntries` (Secure Notes & Numbers)
    - `shoppingLists`, `shoppingItems`, `shoppingWishlist` (Shopping Lists)
    - `wardrobeItems`, `wardrobeOutfits` (Wardrobe)
    - `kitchenItems`, `kitchenRecipes`, `kitchenLpgEntries` (Pantry)
    - `personalThings`, `personalThingLends`, `personalThingChecklists` (Personal Things)
    - `homeRooms`, `homeItems`, `homeMaintenanceTasks`, `homeWishlists` (Rooms & Items)
    - `vaultItems` (AES-256-GCM encrypted Document Vault)
  - **Key-Value JSON State Store (`moduleStates` table via `useModuleState`):**
    - Used by the remaining 26 Personal and Professional modules (`moduleStates.get(moduleId)`).
- **Repository Abstraction (`src/core/repository.ts`):**
  - Exposes `RecordRepository<T>` with `list()`, `get(id)`, `create(item)`, `update(id, patch)`, `archive(id, archived)`, `delete(id, { hard })`, and `search(query)`.
  - Provides two concrete adapters over IndexedDB (`createDexieTableRepository` for dedicated Dexie tables and `createModuleStateRepository` for `moduleStates` JSON collections) so a future Postgres/Neon prompt can swap the adapter implementation without touching module UI code.

---

## 5. Styling & Responsive Layout System

- **Design System:** Tailwind CSS v4 CSS variables (`--background`, `--foreground`, `--card`, `--border`, `--primary`, `--muted`) supporting instant Light/Dark theme switching without flash.
- **Layouts:**
  - **Home Dashboard (`src/views/DashboardPage.tsx`):** Greeting with Indian date format (`en-IN`), Quick Add row, Pinned drag-to-reorder row, Needs Attention & Recent Records cards, followed by the two top-level sections (**Personal** then **Professional**) containing the 10 collapsible group grids.
  - **Group Landing Pages (`src/views/GroupLandingPage.tsx`):** Breadcrumbs, group header with module count badge, and 2-column mobile / 3-column desktop module cards with sub-item quick pills.
  - **Module Shell (`src/components/layout/ModuleShell.tsx`):** Consistent header across all modules with hierarchical breadcrumbs (`Home / Section / Group / Module`), sub-item tabs, Pin toggle, versioned JSON Export/Import, contextual Help drawer, and PIN lock screen for `sensitive: true` modules.
  - **Mobile-First Navigation (`src/components/layout/AppLayout.tsx`):** Fixed bottom navigation bar (`Home`, `Search`, `Add`, `Modules`), 2-column module launcher grid, and minimum 44px touch targets. Desktop uses a collapsible left sidebar.

---

## 6. Shared Engines (`src/core/engines.ts`)

1. **Reminders Engine (`computeDueReminder`, `collectDueReminders`):** Evaluates due dates against configurable offset windows (`[30, 14, 7, 1]` days) and classifies alerts into `danger`, `warning`, or `info`.
2. **Attachments Engine (`compressImageToBlob`):** Client-side canvas WebP/JPEG downscaling before storing binary `Blob` attachments in IndexedDB.
3. **Flashcards Engine (`advanceLeitnerBox`, `isLeitnerCardDue`, `LEITNER_INTERVAL_DAYS`):** 5-box Leitner spaced-repetition scheduler (`1, 3, 7, 14, 30` days) shared between Language Companion and Certification Prep.
4. **Stock Ledger Engine (`computeStockStatus`, `applyStockDelta`):** Quantity delta arithmetic and `in_stock | low | out` threshold classification shared between Pantry and Business Inventory.
5. **Shopping Hand-Off (`addToShopping`, `addManyToShopping`):** 1-click deduplicated item push from Pantry, Meal Planner, and Home Wishlist into Shopping Lists with Undo toast support.
6. **AI Proxy Client (`callAiProxy`):** Calls `/api/ai` (Gemini 2.5 Flash) with automatic fallback to deterministic local heuristics when offline or when `GEMINI_API_KEY` is unset.
7. **Versioned Import/Export (`createVersionedEnvelope`, `parseVersionedEnvelope`, `exportFullBackup`, `previewBackupImport`, `applyBackupImport`):** Schema-versioned JSON envelopes with dry-run diff preview and Merge vs. Replace restore modes.
8. **Soft Delete & Undo Toast (`softDeleteEntity`, `restoreSoftDeletedEntity`, `triggerUndoToast`):** Non-destructive `deletedAt` / `archived` lifecycle with 6-second Undo toast recovery.
9. **Global Search & Command Palette (`createLiveSearchEngine`, `CommandPalette`):** `MiniSearch` index triggered via `/` or `Ctrl/Cmd+K`.

---

## 7. Known Problems & Open Architectural Risks

1. **Dual Storage Shapes inside IndexedDB:** 6 newer modules use normalized Dexie tables while 26 earlier modules store serialized arrays inside `db.moduleStates`. Both are now wrapped behind `RecordRepository<T>` (`src/core/repository.ts`), which should be used to normalize records when migrating to Neon Postgres.
2. **Overlap Between `Rooms & Items` Maintenance Tasks and `Maintenance Log`:** `HomeInventoryModule` (`Rooms & Items`) includes a lightweight per-room task list (`db.homeMaintenanceTasks`), while `HomeMaintenanceModule` (`Maintenance Log`) tracks appliance AMCs, service costs, and technician notes in `moduleStates['home-maintenance']`. Both are kept distinct under `/personal/home/*` to preserve existing data and specialized AMC fields.
3. **Browser-Local Persistence Until Database Swap:** Until the Neon Postgres storage adapter is enabled in the database step, data lives in the browser's IndexedDB and requires JSON Backup export/import (`Settings & Backup`) to move across devices.
