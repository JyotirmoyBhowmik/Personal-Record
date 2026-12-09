# Personal Record (`personal.jyotirmoyb.com`)

An offline-first, local-storage personal and professional command hub designed for a Network & Security Architect. Hosts **27 live modules** plus **6 upcoming daily/home module slots** under a unified, data-driven launcher backed by IndexedDB (`Dexie`), Web Crypto AES-256-GCM encryption, client-side `MiniSearch` global search, PWA installability, and minimal Vercel serverless functions.

## Architecture & Home Launcher

- **Central Module Registry (`src/core/moduleRegistry.ts`):** Single source of truth defining every module's `id`, `title`, `shortDescription`, `icon`, `route`, `group`, `accentColor`, `keywords`, `searchableFields`, async `getSummary()`, `quickAdd`, record extractors, and attention hooks. Move any module between Home groups simply by editing its `group` field in the registry.
- **Restructured Home Screen (`src/pages/DashboardPage.tsx`):**
  - **Top Bar:** Brand mark, live debounced global search field (`/`), Light/Dark theme toggle, session PIN lock, and Settings shortcut.
  - **Greeting & Quick Add Row:** Time-aware greeting with date and large tactile Quick Add buttons (`Add Note`, `Add to Shopping List`, `Add Item to Kitchen List`, `Add Wardrobe Item`, `Add Home Item`).
  - **Pinned Row:** Star or long-press any module card to pin it; drag or use keyboard arrows to reorder.
  - **Needs Attention & Recent Records:** Actionable alerts (unchecked shopping/grocery items, low kitchen/SKU stock, laundry/repair items, and warranties/docs/certs/FDs expiring within 60 days) linking directly to each record, alongside the last 6 records opened or edited.
  - **Collapsible Groups:** Data-driven groups (`Daily`, `Home and Things`, `Personal Finance (India)`, `Network & Security`, `Cloud & Operations`, `Work & Small Business`) with remembered collapse states, live summary skeletons, and responsive 2-column mobile (+ bottom nav: Home, Search, Add, Modules) / 3–4 column desktop layouts.
- **Global Search & Command Palette (`src/core/search.ts`):** Powered by `MiniSearch`, indexing modules, stored Dexie records across registry-declared `searchableFields`, and `"Add ..."` quick actions. Groups results by module with XSS-safe match highlighting (`/` focuses search, `Ctrl/Cmd+K` opens the focus-trapped Command Palette).
- **Safe Versioned Backup (`src/core/backup.ts` & `src/pages/SettingsPage.tsx`):** Exports all modules, vault items, pins, and preferences into one versioned JSON file (v2, optional AES-256-GCM encryption). Importing always renders a **non-destructive diff preview** (Added / Updated / Skipped) and requires explicit confirmation (`Add & Update Changed` or `Add New Only`).
- **Minimal Serverless API (`/api`):**
  - `POST /api/ai` — Server-side AI proxy with graceful offline fallback when `GEMINI_API_KEY` is unset.
  - `POST /api/check-cert` — Live TLS certificate handshake & DNS (`A`, `MX`, `TXT`) lookup with SSRF private/metadata IP blocking.
  - `POST /api/analyze-url` — Manual redirect-chain follower & header/DNS risk analyzer blocking private/loopback ranges on every hop.
  - `POST /api/notify` — Optional Telegram Bot alert sender.

## Module Groups

1. **Daily:** Notes Vault *(planned)*, Shopping *(planned)*, Kitchen *(planned)*, Meal Planner & Grocery List, Subscription & Bill Tracker (SMS/email parser), Language Companion (Hindi/Bengali), Smart Inbox Triage.
2. **Home and Things:** Home Inventory *(planned)*, Wardrobe *(planned)*, Personal Things *(planned)*, Home Maintenance Log, Utility Meter & Bill Tracker, AES-256-GCM Document Vault, Expense Splitter.
3. **Personal Finance (India — INR / GST / UPI):** Tax & TDS Helper (Old vs New Regime), FD & SIP Ladder Planner, Mutual Fund & Portfolio Tracker, Credit Card Rewards & Bill Optimizer.
4. **Network & Security:** Firewall Rule Reviewer (Palo Alto, Fortinet, Azure NSG, AWS SG), Certificate & Domain Tracker, Network Change Planner (MOP to Markdown/PDF), Phishing & Link Checker, Secrets & Credential Scanner.
5. **Cloud & Operations:** IaC Drift & Cost Guard, Runbook Assistant, DR Readiness Dashboard, Homelab Dashboard, Config & Log Analyzer.
6. **Work & Small Business:** Meeting-to-Action Converter, Certification Prep Companion (CCNP, AZ-305, CISSP), India GST Invoice & Quotation Generator, Appointment Booking, Inventory & Stock Tracker.

See `docs/ARCHITECTURE.md`, `docs/MODULES.md`, and `docs/CONVENTIONS.md` for full architectural details.

## Local Development & Testing

```bash
npm install
cp .env.example .env
npm run dev        # Starts Express + Vite on http://localhost:3000
npm test           # Runs Vitest unit tests (registry, search, backup, engines)
npm run lint       # TypeScript type-check
npm run build      # Production Vite + PWA bundle
```

## Deploying Free on GitHub + Vercel (`personal.jyotirmoyb.com`)

1. Push the repository to GitHub (`main` branch).
2. Import into Vercel (Hobby / Free Tier) with Framework Preset **Vite** (`vercel.json` is detected automatically).
3. Optionally configure `GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, and `APP_URL=https://personal.jyotirmoyb.com` in Vercel Environment Variables.
4. Bind `personal.jyotirmoyb.com` under Vercel Domains with a `CNAME` record pointing `personal` → `cname.vercel-dns.com`.
