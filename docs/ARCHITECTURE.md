# Architecture Audit — `personal.jyotirmoyb.com`

> **Audit Scope:** Read-only architectural analysis of the current repository state (no application source files modified).

---

## 1. Tech Stack & Versions

| Layer | Technology | Version (`package.json`) | Notes |
| --- | --- | --- | --- |
| UI Framework | React / React DOM | `^19.0.1` | Functional components + hooks |
| Language | TypeScript | `^7.0.2` | `tsconfig.json` uses `ES2022`, `moduleResolution: "bundler"`; **`strict` is NOT enabled** |
| Bundler | Vite + `@vitejs/plugin-react` | `^8.3.0` / `^6.1.1` | Route-level `React.lazy()` code splitting |
| Styling | Tailwind CSS v4 (`@tailwindcss/vite`) | `^4.3.3` | CSS-first `@theme` tokens + `@custom-variant dark` in `src/index.css` |
| UI Primitives | Custom shadcn/ui-pattern primitives + `class-variance-authority`, `clsx`, `tailwind-merge` | `cva ^0.7.1`, `clsx ^2.1.1`, `tw-merge ^3.7.3` | Consolidated in `src/components/ui/primitives.tsx`; not generated via shadcn CLI |
| Icons | `lucide-react` | `^0.546.0` | Tree-shaken SVG icon components |
| Routing | `react-router-dom` | `^7.18.7` | `BrowserRouter` SPA with `/personal/*` and `/professional/*` |
| Client Storage | `dexie` + `dexie-react-hooks` | `^4.4.7` / `^4.4.0` | IndexedDB database `PersonalJyotirmoyHubDB` (schema v1) |
| Charts | `recharts` | `^3.11.3` | Used in Portfolio, Utility Meters, Homelab, Inventory |
| Notifications | `sonner` | `^2.0.8` | Global `<Toaster position="bottom-right" richColors />` |
| Validation | `zod` | `^4.6.7` | Used on server `/api/*` handlers only (not yet used on client forms) |
| AI SDK | `@google/genai` | `^3.8.0` | Server-side only (`gemini-4-hydrogen`), never imported in browser code |
| PWA | `vite-plugin-pwa` | `^2.0.0` | Workbox precaching (`maximumFileSizeToCacheInBytes: 5 MiB`), standalone manifest |
| Local Full-Stack Server | `express` + `tsx` + `dotenv` | `^4.21.2` / `^4.21.0` / `^17.2.3` | `server.ts` serves `/api/*` + Vite dev middleware on port 3000 |
| Deployment | Vercel (`vercel.json`) | Node Serverless `/api/*` | Static Vite output (`dist/`) + `/api` serverless functions |
| Testing | `vitest` | `^5.1.2` | 1 test file (`tests/engines.test.ts`, 10 tests) |
| Analytics / Unused Deps | `@vercel/analytics` (`^2.0.1`), `motion` (`^12.23.24`), `autoprefixer` (`^10.4.21`) | Installed | `@vercel/analytics` installed, not yet wired; `motion` & `autoprefixer` unused |

---

## 2. Folder Tree (2 Levels Deep)

```text
/
├── api/                         # Vercel serverless functions (Node.js runtime)
│   └── _lib/                    # Shared Zod handlers (AI, TLS/DNS/RDAP, URL check, Telegram) & SSRF/rate-limit guard
├── docs/                        # Architecture audit, module inventory, and engineering conventions
├── public/                      # Static PWA assets (icon.svg, apple-touch-icon.png, 192/512/maskable PNGs)
├── src/                         # Frontend React SPA source code
│   ├── components/              # Shared layout chrome (layout/) and reusable UI primitives (ui/)
│   ├── context/                 # Global AppContext (theme, PBKDF2 PIN lock, notification prefs, Ctrl+K search)
│   ├── hooks/                   # Shared hooks (useModuleState for Dexie persistence, usePWAInstall/useOnlineStatus)
│   ├── lib/                     # Core infrastructure: Dexie DB, Web Crypto AES-GCM, module registry, AI client, engines/
│   ├── modules/                 # 27 module views split into personal/ (12 files) and professional/ (15 files)
│   └── pages/                   # Top-level non-module routes (DashboardPage.tsx, SettingsPage.tsx)
├── tests/                       # Vitest unit tests (currently engines.test.ts only)
├── server.ts                    # Local dev & Node production Express server mirroring /api/* + Vite middlewares
├── vercel.json                  # Vercel build config, strict CSP/HSTS security headers, and SPA rewrites
├── vite.config.ts               # Vite + React + Tailwind v4 + VitePWA manifest/Workbox config
├── tsconfig.json                # TypeScript compiler configuration
├── package.json                 # Dependencies and scripts (dev, start, build, test, lint)
├── index.html                   # SPA HTML entry point, Google Fonts links, and PWA meta tags
├── metadata.json                # AI Studio applet metadata and permissions
└── .env.example                 # Server-side environment variable placeholders (no secrets)
```

---

## 3. Routing & Module Registration

- **Router:** `BrowserRouter` in `src/App.tsx` wrapping `<AppLayout>` and `<Suspense fallback={<RouteFallback />}>`.
- **Route Pattern:**
  - `/` → `DashboardPage`
  - `/settings` → `SettingsPage`
  - `/personal/<module-id>` → 12 lazy-loaded Personal modules
  - `/professional/<module-id>` → 15 lazy-loaded Professional modules
  - `*` → `<Navigate to="/" replace />`
- **How a new module is registered today (2-step manual coupling):**
  1. Add a `ModuleDefinition` object to `MODULES` in `src/lib/modules.ts` (`id`, `section`, `category`, `title`, `shortDesc`, `route`, `icon`, `sensitive`, `offlineCapable`, `aiPowered`, `help`). This automatically updates the sidebar (`AppLayout.tsx`), dashboard grid (`DashboardPage.tsx`), `Ctrl+K` search palette, and `ModuleShell` header/help/PIN lock.
  2. Manually add a `React.lazy()` import and a `<Route path="..." element={<... />} />` entry in `src/App.tsx`.
- **Gap:** Because `src/lib/modules.ts` does not hold the lazy component loader, `searchableFields`, `accentColor`, or storage schema metadata, routing and backup remain partially decoupled from the registry.

---

## 4. Data Storage Layer & Exact Schemas

### 4.1 Persistence Mechanism
- **Primary Store:** Browser IndexedDB via Dexie (`src/lib/db.ts`, database `PersonalJyotirmoyHubDB`, version `1`).
- **Secondary Store:** `localStorage` holds a single key (`jb_theme`: `'light' | 'dark'`) strictly for zero-flash initial theme hydration before IndexedDB loads.
- **No external DB / Firebase / SaaS backend:** All user data remains local to the browser. Serverless `/api/*` endpoints are stateless proxies/inspectors.

### 4.2 Dexie Tables (`src/lib/db.ts`)
| Table | Primary Key & Indexes | Record Interface | Purpose |
| --- | --- | --- | --- |
| `moduleStates` | `moduleId, updatedAt` | `{ moduleId: string; data: unknown; updatedAt: string }` | Generic JSON blob store backing `useModuleState<T>(moduleId, fallback)` for 21 stateful modules |
| `settings` | `key` | `{ key: string; value: unknown }` | Global settings (`theme`, `pinConfig: { enabled, hash, salt }`, `notificationPrefs: { email, whatsappNumber, telegramChatId }`) |
| `recents` | `moduleId, visitedAt` | `{ moduleId: string; visitedAt: string }` | Tracks last visited timestamp per module for the dashboard "Recently Used" list |
| `favorites` | `moduleId, addedAt` | `{ moduleId: string; addedAt: string }` | Stores pinned favorite module IDs |
| `vaultItems` | `id, category, expiryDate, updatedAt` | `VaultItemRecord` (`id`, `title`, `category`, `expiryDate`, `reminderDays`, `envelope: EncryptedEnvelope`, `createdAt`, `updatedAt`) | Stores AES-256-GCM encrypted Document Vault entries (`PBKDF2-SHA256`, 210,000 iterations, random 16B salt + 12B IV per item) |

### 4.3 Existing Module Schemas (Types & Locations)
All per-module types currently live **inline inside each module's `.tsx` file** (except `TaxInput` in `src/lib/engines/taxEngine.ts`):

- **`tax-tds`** (`src/lib/engines/taxEngine.ts`): `TaxInput` (`basicSalary`, `hraReceived`, `specialAllowance`, `bonusAndOther`, `rentPaidAnnual`, `isMetroCity`, `employerNps80CCD2`, `section80C`, `section80D`, `section80CCD1B`, `homeLoanInterest24b`, `otherDeductions`, `tdsAlreadyPaid`, `monthsRemaining`).
- **`fd-sip-ladder`** (`src/modules/personal/FdSipLadderModule.tsx`): `LadderRung[]` (`id`, `kind: 'FD' | 'SIP'`, `institution`, `amount`, `ratePct`, `startDate`, `tenureMonths`, `notes`).
- **`portfolio-tracker`** (`src/modules/personal/PortfolioTrackerModule.tsx`): `PortfolioState` (`holdings: Holding[]` with `id, name, assetClass, invested, currentValue, yearsHeld`; `targets: Record<AssetClass, number>`).
- **`card-optimizer`** (`src/modules/personal/CardOptimizerModule.tsx`): `CreditCardItem[]` (`id`, `name`, `issuer`, `dueDay`, `currentBill`, `pointsBalance`, `pointValueInr`, `rates: Record<SpendCategory, number>`).
- **`subscriptions`** (`src/modules/personal/SubscriptionsModule.tsx`): `SubscriptionItem[]` (`id`, `name`, `amount`, `cycle`, `paymentMethod`, `nextBillingDate`, `cancelCandidate`).
- **`expense-splitter`** (`src/modules/personal/ExpenseSplitterModule.tsx`): `SplitterState` (`groupName`, `members: string[]`, `expenses: SplitExpense[]` with `id, description, paidBy, amount, currency, fxToInr, participants, date`).
- **`home-maintenance`** (`src/modules/personal/HomeMaintenanceModule.tsx`): `ApplianceLog[]` (`id`, `name`, `category`, `vendorName`, `vendorPhone`, `warrantyUntil`, `lastServiced`, `intervalMonths`, `notes`).
- **`utility-meters`** (`src/modules/personal/UtilityMetersModule.tsx`): `MeterReading[]` (`id`, `utility`, `date`, `reading`, `billAmount`).
- **`document-vault`** (`src/lib/db.ts` + `src/modules/personal/DocumentVaultModule.tsx`): `VaultItemRecord` in `db.vaultItems`; encrypted payload `VaultSecretPayload` (`documentNumber`, `issuer`, `notes`, optional `attachmentName`, `attachmentMime`, `attachmentBase64`).
- **`meal-planner`** (`src/modules/personal/MealPlannerModule.tsx`): `MealState` (`recipes: Recipe[]`, `plan: Record<DayName, Record<MealSlot, string>>`, `checkedItems: string[]`).
- **`language-companion`** (`src/modules/personal/LanguageCompanionModule.tsx`): `LangState` (`language: 'hi' | 'bn'`, `history: Record<LangCode, ChatMsg[]>`).
- **`inbox-triage`** (`src/modules/personal/InboxTriageModule.tsx`): `TriageHistoryItem[]` (`id`, `tone`, `createdAt`, `inputSnippet`, `output`).
- **`firewall-reviewer`**, **`phishing-checker`**, **`secrets-scanner`**, **`iac-drift-cost`**, **`config-log-analyzer`**: **Ephemeral React `useState` only** (not persisted in Dexie).
- **`cert-domain-tracker`** (`src/modules/professional/CertDomainTrackerModule.tsx`): `MonitoredDomain[]` (`id`, `hostname`, `domainExpiry`, `sslExpiry`, `issuer`, `dnsSummary`, `lastChecked`).
- **`network-change-planner`** (`src/modules/professional/NetworkChangePlannerModule.tsx`): `ChangePlan` (`ticketId`, `title`, `changeWindow`, `owner`, `riskLevel`, `scope`, `rollbackTrigger`, `steps: CheckStep[]`).
- **`runbook-assistant`** (`src/modules/professional/RunbookAssistantModule.tsx`): `RunbookEntry[]` (`id`, `title`, `kind`, `symptoms`, `body`, `createdAt`).
- **`dr-readiness`** (`src/modules/professional/DrReadinessModule.tsx`): `DrApp[]` (`id`, `name`, `tier`, `targetRtoMin`, `actualRtoMin`, `targetRpoMin`, `actualRpoMin`, `lastFailoverTest`, `backupHealth`).
- **`homelab-dashboard`** (`src/modules/professional/HomelabDashboardModule.tsx`): `LabNode[]` (`id`, `name`, `role`, `address`, `vlan`, `status`, `uptimePct`, `notes`).
- **`meeting-actions`** (`src/modules/professional/MeetingActionsModule.tsx`): `MeetingState` (`title`, `notes`, `actions: ActionItem[]`, `followUpEmail`).
- **`cert-prep`** (`src/modules/professional/CertPrepModule.tsx`): `StudyCard[]` (`id`, `track`, `question`, `answer`, `choices`, `correctIndex`).
- **`gst-invoice`** (`src/modules/professional/GstInvoiceModule.tsx`): `GstLedgerState` (`activeId`, `docs: GstDoc[]` containing `lines: InvoiceLine[]`).
- **`appointment-booking`** (`src/modules/professional/AppointmentBookingModule.tsx`): `Booking[]` (`id`, `clientName`, `clientContact`, `service`, `feeInr`, `date`, `timeSlot`, `status`).
- **`inventory-tracker`** (`src/modules/professional/InventoryTrackerModule.tsx`): `StockItem[]` (`id`, `sku`, `barcode`, `name`, `stock`, `reorderLevel`, `unitPriceInr`, `unitsSold`).

### 4.4 Backup & Export
- **Global Backup (`src/lib/db.ts` + `src/pages/SettingsPage.tsx`):** `exportAllData(passphrase?)` exports all 5 Dexie tables with `schemaVersion: 1`, optionally wrapped in an `AES-256-GCM` `EncryptedEnvelope`. `importAllData(rawJson, passphrase?)` restores via `bulkPut` transaction.
- **Per-Module Export/Import (`src/components/layout/ModuleShell.tsx`):** Wraps data in `{ moduleId, exportedAt, data }` without a `schemaVersion` field or Zod validation.

---

## 5. Home Screen Architecture

- **Layout Shell:** `src/components/layout/AppLayout.tsx`
  - Fixed desktop sidebar (`w-64`, mobile slide-over drawer) grouping links into `Dashboard`, `Settings & Backup`, `Personal` (3 categories), and `Professional` (4 categories) driven by `MODULES` in `src/lib/modules.ts`.
  - Sticky `h-14` top bar with contextual breadcrumb trail, `Search modules` (`Ctrl+K` / `/`) modal trigger, `PWAInstallButton`, session `Lock` button (when PIN enabled & unlocked), and Light/Dark theme toggle.
  - Global `OfflineIndicator` fixed bottom-left banner when `!navigator.onLine`.
- **Dashboard Page:** `src/pages/DashboardPage.tsx`
  1. **Header & Controls:** Title, inline module search input, and `SegmentedTabs` (`All (27)` / `Personal (12)` / `Professional (15)`).
  2. **4-Column KPI Strip:** Total Modules, Active Datasets (`db.moduleStates.count()`), Encrypted Vault Docs (`db.vaultItems.count()`), Favorites Pinned (`db.favorites.count()`).
  3. **Favorites & Recently Used Strip:** Two-column quick-access grid queried reactively with `useLiveQuery`.
  4. **Section A: Personal** → grouped by `PERSONAL_CATEGORIES` (`Personal Finance`, `Home & Family`, `Learning & AI`) in a `1 / 2 / 3`-column card grid.
  5. **Section B: Professional** → grouped by `PROFESSIONAL_CATEGORIES` (`Network & Security`, `Cloud & Platform`, `AI & Productivity`, `Small Business`).

---

## 6. Shared Components to Reuse

| Component | File Path | Purpose / Props |
| --- | --- | --- |
| `Button` | `src/components/ui/primitives.tsx` | `variant`: `default`, `secondary`, `outline`, `ghost`, `destructive`; `size`: `default`, `sm`, `lg`, `icon` |
| `Card` | `src/components/ui/primitives.tsx` | Flat single-elevation bordered surface (`rounded-lg border border-border bg-card`) |
| `Input`, `Textarea`, `Select`, `Label` | `src/components/ui/primitives.tsx` | Theme-aware accessible form controls with `focus-visible:ring-2` |
| `SegmentedTabs<T>` | `src/components/ui/primitives.tsx` | Accessible `role="tablist"` segmented filter/mode selector |
| `EmptyState` | `src/components/ui/primitives.tsx` | Dashed container with title, description, and optional primary CTA button |
| `StatusText` | `src/components/ui/primitives.tsx` | Unboxed semantic text (`tone`: `ok`, `warn`, `danger`, `neutral`) — enforces zero-pill discipline |
| `ModuleShell` | `src/components/layout/ModuleShell.tsx` | Standardized module header, favorite toggle, per-module Export/Import JSON, collapsible Help card, and PIN lock gate |
| `AppLayout` & `PWAInstallButton` | `src/components/layout/AppLayout.tsx` | Global sidebar, top bar, command palette, PWA install prompt, offline banner |

**Missing shared components to add before restructuring:** reusable `Dialog`/`Modal` (with focus trap), `DataTable`, `FormField` (label + inline error message + `aria-describedby`), `TagInput`, `ConfirmUndoToast` helper, and `ArchiveFilterToggle`.

---

## 7. Theming & Visual System (`src/index.css`)

- **Fonts (loaded via Google Fonts in `index.html`):**
  - Display/Headings: `Plus Jakarta Sans` (`--font-display`, `text-wrap: balance`)
  - Body: `DM Sans` (`--font-sans`)
  - Data / Code / Currency: `JetBrains Mono` (`--font-mono`, `.tabular-nums`)
- **Color Tokens (60-30-10 cool-slate palette):**
  - **Light (`:root`):** `--background: #f8fafc`, `--card: #ffffff`, `--border: #e2e8f0`, `--foreground: #0f172a`, `--muted-foreground: #64748b`, `--primary: #1d4ed8`, `--destructive: #dc2626`.
  - **Dark (`.dark`):** `--background: #090d16`, `--card: #111827`, `--border: #1f2937`, `--foreground: #f1f5f9`, `--muted-foreground: #94a3b8`, `--primary: #3b82f6`, `--destructive: #ef4444`.
- **Dark Mode Wiring:** Tailwind v4 `@custom-variant dark (&:where(.dark, .dark *));` toggled via `document.documentElement.classList` in `src/context/AppContext.tsx` and persisted to `localStorage` + Dexie.
- **Print & Motion:** `@media print` hides `.no-print` chrome cleanly for MOP & GST PDF printing; `@media (prefers-reduced-motion: reduce)` disables animations.

---

## 8. Known Problems (Audit Findings)

### Security
1. **Vercel serverless body size & cold-start rate limiting:** `api/*.ts` rely on an in-memory `Map` rate limiter (`api/_lib/security.ts`) that resets across serverless cold starts/instances and do not enforce explicit payload size caps at the Vercel entrypoint (only `server.ts` caps Express at `8mb`).
2. **TLS certificate trust status omitted:** `inspectTlsCert` in `api/_lib/handlers.ts` passes `rejectUnauthorized: false` to read expired certs, but does not return `socket.authorized` or `socket.authorizationError`, masking self-signed/untrusted certificates.
3. **DNS rebinding TOCTOU in `/api/analyze-url`:** `assertPublicHostname` resolves DNS before `fetch()` without pinning the resolved IP address on the outbound connection.
4. **PIN lock is UI-only for non-vault modules:** Only `document-vault` encrypts at rest in IndexedDB; other PIN-gated financial modules (`tax-tds`, `portfolio-tracker`, `card-optimizer`, `gst-invoice`) store plaintext JSON in `moduleStates`.
5. **Document Vault passphrase mismatch risk:** No verifier token checks whether a newly entered passphrase matches previous vault items, so a typo silently encrypts new entries under a different key.

### Architecture, Data Integrity & Code Quality
6. **Flat monolithic module files:** All 27 modules are single `.tsx` files mixing types, calculations, seed data, and UI rather than modular `src/modules/<name>/` directories.
7. **Unversioned, unvalidated per-module state & imports:** `moduleStates` stores untyped `unknown` payloads; imports skip Zod validation and schema migrations.
8. **Hard deletes & inconsistent record metadata:** Deleting rows removes them permanently (no `archived` flag, no `tags[]`, no `createdAt`/`updatedAt`, no undo toast).
9. **Dual registration coupling:** Adding a module requires updating both `src/lib/modules.ts` and `src/App.tsx`.
10. **Strict TypeScript disabled & unused dependencies:** `tsconfig.json` lacks `"strict": true`; `package.json` still has `"name": "react-example"`, unused `motion` and `autoprefixer`, and `@vercel/analytics` is installed but not mounted.
11. **5 Professional modules lack persistence:** `firewall-reviewer`, `phishing-checker`, `secrets-scanner`, `iac-drift-cost`, and `config-log-analyzer` lose state on page reload.
12. **Low test coverage:** Only 4 engines + SSRF IP helper are unit-tested (`tests/engines.test.ts`); 23 modules, `crypto.ts`, `db.ts`, and import/export flows have zero automated tests.

### Accessibility & UX
13. **Command palette keyboard navigation incomplete:** `Ctrl+K` modal in `AppLayout.tsx` lacks ArrowUp/ArrowDown/Enter item selection and lacks a focus trap.
14. **Missing skip-to-content link & inline form errors:** Forms rely on native HTML `required` or silent returns without inline validation messages (`aria-invalid` / `aria-describedby`), and Recharts visualizations lack screen-reader text alternatives.
15. **Camera stream cleanup in Inventory Tracker:** `InventoryTrackerModule.tsx` does not stop `MediaStream` tracks if the component unmounts mid-scan, and `BarcodeDetector` is unavailable on Firefox/Safari.
