# Personal Record (`personal.jyotirmoyb.com`)

An offline-first, privacy-respecting personal and professional command hub built for a Network & Security Architect. Hosts **33 live modules** under a unified launcher backed by browser IndexedDB (`Dexie`), client-side Web Crypto AES-256-GCM encryption, `MiniSearch` global search, PWA installability with update prompts, and minimal Vercel serverless routes. All finance and tax tools are designed for **India (`INR`, GST, UPI, Indian Income Tax regimes)** or are location-neutral.

---

## Complete Feature List (33 Live Modules)

### 1. Daily (7 Modules)
- **Notes Vault** (`/personal/notes-vault`) — Unified store for Words, Masked Numbers (auto re-hide & clipboard auto-clear), Checklists with templates & drag-to-reorder, Markdown Snippets (XSS-safe renderer), and General Notes, with optional client-side AES-256-GCM encryption per entry.
- **Shopping** (`/personal/shopping`) — Multi-list shopping manager with an always-ready Quick List, auto-learned Catalogue (units, categories, last INR prices), store aisle ordering, budget tracking, trip history, Wishlist, and shared `addToShopping()` integration without duplicates.
- **Kitchen** (`/personal/kitchen`) — Pantry, spice, dairy, gas/LPG cylinder cycle tracker, cleaning supplies, and utensils with Needed-first reorder views, expiry tracking, recipe ingredient checks, bulk restock from completed shopping trips, and one-tap Kitchen → Shopping handoff.
- **Subscription & Bill Tracker** (`/personal/subscriptions`) — Recurring OTT, broadband, SaaS, and UPI AutoPay tracker with SMS/email parser and cancel-candidate savings math.
- **Meal Planner & Grocery List** (`/personal/meal-planner`) — Monday–Sunday Indian meal grid that compiles ingredients into a checkable grocery list with Shopping handoff.
- **Language Companion** (`/personal/language-companion`) — Offline Hindi & Bengali phrasebooks with transliteration plus optional AI conversation practice.
- **Smart Inbox Triage** (`/personal/inbox-triage`) — Condenses email threads into executive summaries, action lists, and tone-matched replies (works offline with local heuristics or via `/api/ai`).

### 2. Home and Things (7 Modules)
- **Home Inventory** (`/personal/home-inventory`) — Room-by-room household asset & Study Room IT/network register with custom zones, Checklist Audit mode, move history, recurring maintenance tasks, warranties, printable insurance reports, Study Room LAN/IP table, auto-generated Dagre SVG network topology diagram, UPS wattage load calculator, and AES-256-GCM encrypted router/switch notes.
- **Wardrobe** (`/personal/wardrobe`) — Photo-first clothing catalog (locally compressed blobs), wear logs, cost-per-wear insights, laundry & repair queues, outfit builder, packing list helper, and Wardrobe → Shopping wishlist handoff.
- **Personal Things** (`/personal/personal-things`) — Everyday carry (EDC), gadgets, documents, tools, hobby gear, encrypted sensitive serial numbers (AES-256-GCM), PDF/photo invoice attachments, lend/borrow tracking with overdue alerts, and carry checklists.
- **Home Maintenance Log** (`/personal/home-maintenance`) — Appliances, AMC schedules, warranties, and trusted local vendor contacts.
- **Utility Meter & Bill Tracker** (`/personal/utility-meters`) — Cumulative electricity (kWh), water (kL), and piped gas (SCM) readings with spike detection.
- **Document Vault** (`/personal/document-vault`) — Fully encrypted AES-256-GCM browser vault for passports, insurance policies, PAN/Aadhaar references, and renewal reminders.
- **Expense Splitter** (`/personal/expense-splitter`) — Offline group bill splitter in INR with minimum-transfer UPI settlement calculation.

### 3. Personal Finance — India (4 Modules)
- **Tax & TDS Helper** (`/personal/tax-tds`) — Indian Old vs New Tax Regime comparison (FY 2025-26 slabs, 80C/80D/HRA, standard deduction, surcharge & cess).
- **FD & SIP Ladder Planner** (`/personal/fd-sip-ladder`) — Indian Fixed Deposit ladder scheduler and SIP compounding projector.
- **Mutual Fund & Portfolio Tracker** (`/personal/portfolio-tracker`) — Equity, MF, EPF/PPF, gold, and debt allocation & XIRR-style tracker.
- **Credit Card Rewards & Bill Optimizer** (`/personal/card-optimizer`) — Indian credit card reward-rate calculator, due-date tracker, and spend optimizer.

### 4. Network & Security (5 Modules)
- **Firewall Rule Reviewer** (`/professional/firewall-reviewer`) — 100% local parser & auditor for Palo Alto, FortiGate, Azure NSG, and AWS Security Group rules (flags Any/0.0.0.0/0, shadowed rules, and unused policies).
- **Certificate & Domain Tracker** (`/professional/cert-domain-tracker`) — Live TLS certificate handshake, DNS (`A`/`MX`/`TXT`/`NS`/`DMARC`), and RDAP inspection via `/api/check-cert` with private-IP blocking.
- **Network Change Planner** (`/professional/network-change-planner`) — CAB-ready Method of Procedure (MOP) checklists with rollback criteria and Markdown/PDF export.
- **Phishing & Link Checker** (`/professional/phishing-checker`) — Server-side redirect-chain follower, punycode/domain-age check, and email header SPF/DKIM/DMARC analyzer via `/api/analyze-url`.
- **Secrets & Credential Scanner** (`/professional/secrets-scanner`) — Zero-upload browser regex + Shannon entropy scanner for leaked keys, tokens, and private keys.

### 5. Cloud & Operations (5 Modules)
- **IaC Drift & Cost Guard** (`/professional/iac-drift-cost`) — Compares Terraform/Bicep definitions against live cloud state JSON to catch console drift and idle spend.
- **Runbook Assistant** (`/professional/runbook-assistant`) — Symptom-searchable SRE runbooks and Post-Incident Reviews (PIRs).
- **DR Readiness Dashboard** (`/professional/dr-readiness`) — Application RTO/RPO targets vs actuals, backup health, and failover drill freshness.
- **Homelab Dashboard** (`/professional/homelab-dashboard`) — Register for Proxmox/Linux nodes, Docker services, Pi-hole DNS, and WireGuard peers with uptime tracking.
- **Config & Log Analyzer** (`/professional/config-log-analyzer`) — Local syslog, BGP/OSPF, firewall, and stack-trace signature grouping with optional AI RCA.

### 6. Work & Small Business (5 Modules)
- **Meeting-to-Action Converter** (`/professional/meeting-actions`) — Extracts decisions, owners, deadlines, and follow-up emails from meeting notes.
- **Certification Prep Companion** (`/professional/cert-prep`) — Flashcards and timed quizzes for CCNP ENCOR, AZ-305, and CISSP.
- **GST Invoice & Quotation** (`/professional/gst-invoice`) — Indian GST-compliant invoices with automatic CGST+SGST vs IGST calculation, HSN/SAC codes, and print/PDF output.
- **Appointment Booking** (`/professional/appointment-booking`) — Consulting slot configuration, client preview mode, and WhatsApp/Email reminders.
- **Inventory & Stock Tracker** (`/professional/inventory-tracker`) — SKU & barcode tracker, stock movement ledger, low-stock alerts, and INR sales reports.

### Platform Capabilities
- **Central Module Registry (`src/core/moduleRegistry.ts`):** Data-driven Home launcher with collapsible groups (state persisted), Pinned row (star/long-press + drag/keyboard reorder), live module summaries, Needs Attention urgency aggregation across all modules, and Recent Records.
- **Global Search & Command Palette (`/` and `Ctrl/Cmd+K`):** Powered by `MiniSearch` across all 33 modules, stored records, and Quick Add actions with XSS-safe match highlighting.
- **Non-Destructive Versioned Backup & Restore (`src/core/backup.ts`):** Exports all 28 structured IndexedDB tables into a single JSON file (optional AES-256-GCM passphrase encryption) with a diff preview (`Added` / `Updated` / `Skipped`) before applying changes.
- **Code-Split PWA with Update Prompt:** Every module and Quick Add sheet is lazy-loaded, keeping the Home screen initial load compact, offline-capable, and installable with an explicit Reload & Update banner when new builds deploy.

---

## Local Setup & Development

### Prerequisites
- Node.js 20+ (Node 22 recommended)
- npm 10+

### Quick Start
```bash
git clone https://github.com/JyotirmoyBhowmik/Personal-Record.git
cd Personal-Record
npm install
cp .env.example .env
npm run dev
```
The local Express + Vite development server starts on **`http://localhost:3000`**.

### Useful Scripts
```bash
npm run dev      # Local Express + Vite dev server on port 3000
npm run lint     # TypeScript strict type-check (tsc --noEmit)
npm test         # Vitest unit & cross-module integration suite
npm run build    # Production Vite + Workbox PWA build into dist/
```

---

## Data, Privacy & Security Architecture

- **100% Local-First Storage:** All personal records, photos, and PDF invoices live exclusively in your browser's IndexedDB (`PersonalJyotirmoyHubDB`, Dexie v7). No cloud database or external analytics of your records is required.
- **Client-Side AES-256-GCM Encryption:** Sensitive fields—Document Vault payloads, Notes Vault sensitive entries, Personal Things sensitive serial numbers, Home Inventory router/switch secure notes, and encrypted full-hub backups—are encrypted in the browser using Web Crypto **AES-256-GCM** with **PBKDF2-SHA256 (310,000 iterations)** and random salt + IV. Plaintext secrets are never written to IndexedDB, JSON/ZIP exports, console logs, or the `MiniSearch` index.
- **PIN Lock:** Optional session PIN lock (PBKDF2-SHA256 hashed locally) guards sensitive modules against casual shoulder-surfing.
- **Strict Security Headers & Sanitization:** Production responses enforce strict `Content-Security-Policy` (no inline scripts, `object-src 'none'`, `frame-ancestors 'none'`, `upgrade-insecure-requests`), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`. All markdown rendering uses pure React elements (zero `dangerouslySetInnerHTML`), and all external links are validated through `sanitizeExternalUrl()` to allow only `http:` / `https:`.
- **Safe Serverless Inspection (`/api/*`):** `/api/check-cert` and `/api/analyze-url` validate public hostnames, pin TLS handshakes to resolved public IPs, and block loopback, RFC1918 private networks, link-local/cloud-metadata IPs, and unsupported redirect schemes on every hop, with sliding-window rate limiting.

---

## Deploying Free on GitHub + Vercel (`personal.jyotirmoyb.com`)

1. **Push to GitHub:**
   Ensure your changes are pushed to the `main` branch of `JyotirmoyBhowmik/Personal-Record`. GitHub Actions (`.github/workflows/ci.yml`) automatically runs `npm run lint`, `npm test`, and `npm run build` on every push and pull request.
2. **Import Project in Vercel (Hobby / Free Tier):**
   - Go to [vercel.com/new](https://vercel.com/new) and select `JyotirmoyBhowmik/Personal-Record`.
   - Vercel automatically reads `vercel.json` (`framework: "vite"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`, SPA rewrites, `/api/*` serverless functions, and security headers).
3. **Optional Environment Variables (in Vercel Project Settings → Environment Variables):**
   All personal and offline modules work with **zero** environment variables. Add these only if you want optional server features:
   - `APP_URL=https://personal.jyotirmoyb.com`
   - `GEMINI_API_KEY` — Enables AI enhancements in Language Companion, Inbox Triage, Runbook Assistant, Log Analyzer, Meeting Actions, and Cert Prep (falls back gracefully when unset).
   - `TELEGRAM_BOT_TOKEN` — Enables optional Telegram expiry alerts via `/api/notify`.
4. **Bind Custom Domain (`personal.jyotirmoyb.com`):**
   - In Vercel Project Settings → **Domains**, add `personal.jyotirmoyb.com`.
   - At your DNS provider for `jyotirmoyb.com`, add a `CNAME` record:
     - **Name:** `personal`
     - **Target:** `cname.vercel-dns.com`
   - Wait for automatic Let's Encrypt TLS provisioning; Vercel serves HTTPS with HSTS and full PWA installability immediately.

See `docs/ARCHITECTURE.md`, `docs/MODULES.md`, and `docs/CONVENTIONS.md` for detailed internal documentation.
