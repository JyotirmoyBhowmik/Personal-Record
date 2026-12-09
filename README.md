# personal.jyotirmoyb.com

An all-in-one, offline-first personal and professional command hub designed for a Network & Security Architect. Hosts **27 modules** under one fast, local-first dashboard with IndexedDB storage (`Dexie`), Web Crypto AES-256-GCM encryption, PWA installability, and minimal Vercel serverless routes.

## Architecture

- **Frontend:** Vite + React 19 + TypeScript, Tailwind CSS v4, shadcn/ui-styled primitives, React Router, Recharts.
- **Local-First Storage:** IndexedDB via `Dexie` (`src/lib/db.ts`). All financial, household, and audit records stay inside your browser with optional AES-256-GCM passphrase-encrypted JSON backup/restore.
- **PWA:** Configured with `vite-plugin-pwa` (Workbox precaching, standalone manifest, PNG + maskable icons, offline indicator, in-app install button).
- **Minimal Serverless API (`/api`):**
  - `POST /api/ai` — Server-side Gemini proxy (`gemini-4-hydrogen`) with graceful fallback when `GEMINI_API_KEY` is unset.
  - `POST /api/check-cert` — Live TLS certificate handshake & DNS (`A`, `MX`, `TXT`) lookup with SSRF private/metadata IP blocking.
  - `POST /api/analyze-url` — Manual redirect-chain follower & header/DNS risk analyzer blocking private/loopback ranges on every hop.
  - `POST /api/notify` — Optional Telegram Bot alert sender.
- **Security Hardening:** Strict CSP & HSTS headers in `vercel.json`, Zod input validation, sliding-window API rate limiting, DNS-resolved SSRF protection, salted PBKDF2 PIN lock for sensitive modules, and zero secrets in the browser bundle.

## Modules

### Section A: Personal (India — INR / GST / UPI)
- **Personal Finance:** Tax & TDS Helper (Old vs New Regime), FD & SIP Ladder Planner, Mutual Fund & Portfolio Tracker, Credit Card Rewards & Bill Optimizer, Subscription & Bill Tracker (with SMS/Email parser), Expense Splitter.
- **Home & Family:** Home Maintenance Log, Utility Meter & Bill Tracker (with spike detection), AES-256-GCM Document Vault, Meal Planner & Grocery List.
- **Learning & AI:** Language Companion (Hindi / Bengali), Smart Inbox Triage.

### Section B: Professional
- **Network & Security:** Firewall Rule Reviewer (Palo Alto, Fortinet, Azure NSG, AWS SG), Certificate & Domain Tracker, Network Change Planner (MOP to Markdown/PDF), Phishing & Link Checker, Secrets & Credential Scanner.
- **Cloud & Platform:** IaC Drift & Cost Guard, Runbook Assistant, DR Readiness Dashboard, Homelab Dashboard, Config & Log Analyzer.
- **AI & Productivity:** Meeting-to-Action Converter, Certification Prep Companion (CCNP, AZ-305, CISSP).
- **Small Business:** India GST Invoice & Quotation Generator (CGST/SGST/IGST, PDF print), Appointment Booking Page, Inventory & Stock Tracker (barcode scan + sales chart).

## Local Development & Testing

```bash
npm install
cp .env.example .env
npm run dev        # Starts Express + Vite on http://localhost:3000
npm test           # Runs Vitest unit tests (tax, firewall, secrets, SMS, SSRF)
npm run lint       # TypeScript strict type-check
npm run build      # Production Vite + PWA bundle
```

## Deploying Free on GitHub + Vercel (`personal.jyotirmoyb.com`)

1. **Push to GitHub:**
   ```bash
   git init
   git add .
   git commit -m "Initial release of personal.jyotirmoyb.com"
   git branch -M main
   git remote add origin https://github.com/<your-username>/personal-jyotirmoyb.git
   git push -u origin main
   ```
2. **Import into Vercel (Hobby / Free Tier):**
   - Go to [vercel.com/new](https://vercel.com/new) and import the GitHub repository.
   - Framework Preset: **Vite** (`vercel.json` is detected automatically).
   - Add optional Environment Variables in **Project Settings → Environment Variables**:
     - `GEMINI_API_KEY` (optional — enables live Gemini responses; omit to use offline fallbacks)
     - `TELEGRAM_BOT_TOKEN` (optional — enables `/api/notify` Telegram alerts)
     - `APP_URL` = `https://personal.jyotirmoyb.com`
   - Click **Deploy**.
3. **Bind Custom Domain (`personal.jyotirmoyb.com`):**
   - In Vercel → **Project Settings → Domains**, add `personal.jyotirmoyb.com`.
   - At your DNS provider for `jyotirmoyb.com`, create a `CNAME` record:
     - **Host / Name:** `personal`
     - **Target / Value:** `cname.vercel-dns.com`
   - Wait for automatic Let's Encrypt TLS issuance (usually 1–3 minutes). HSTS and strict CSP headers are served automatically via `vercel.json`.
