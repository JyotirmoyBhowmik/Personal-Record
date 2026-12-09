# Deployment Audit & Vercel Setup — Personal-Record (`personal.jyotirmoyb.com`)

> Read-only audit of the current repository configuration, Vercel readiness, and the pre-migration gate for server-side authentication.

---

## 1. Repository Audit (Verified)

| Property | Verified Value | Source |
| --- | --- | --- |
| **Framework** | **Vite 8.3.0** + **React 19.0.1** + **TypeScript 7.0.2** (Static SPA with `react-router-dom` v7.18.7) | `package.json`, `vite.config.ts`, `vercel.json` |
| **Styling & PWA** | Tailwind CSS `4.3.3` (`@tailwindcss/vite`), `vite-plugin-pwa` `2.0.0` (`registerType: 'prompt'`) | `package.json`, `vite.config.ts` |
| **Package Manager** | `npm` scripts in `package.json` & `.github/workflows/ci.yml` (`npm 10.9.9` in runtime); `bun.lock` present in workspace (`bun 1.4.5`) | `package.json`, `bun.lock`, `.github/workflows/ci.yml` |
| **Build Command** | `npm run build` (`NODE_ENV=production vite build`) | `package.json`, `vercel.json` |
| **Output Directory** | `dist` | `vercel.json`, `vite.config.ts` |
| **Node Version** | `v22.23.5` (CI pinned to Node `22`; no `engines.node` field currently set in `package.json`) | Runtime check, `.github/workflows/ci.yml` |
| **Local Dev Server** | `npm run dev` (`tsx server.ts` on port `3000`, Express + Vite `middlewareMode`) | `package.json`, `server.ts` |
| **Production Start Script** | `npm run start` (`NODE_ENV=production tsx server.ts`) | `package.json` |
| **Current Serverless Routes** | 4 Vercel Node functions in `/api/`: `ai.ts`, `analyze-url.ts`, `check-cert.ts`, `notify.ts` (shared handlers in `api/_lib/`) | `api/`, `vercel.json` |
| **Current Data Layer** | Client-side IndexedDB via Dexie `4.4.7` (28 tables); no server-side database yet | `src/lib/db.ts` |
| **Current Vercel Config** | `vercel.json` defines `"framework": "vite"`, `"buildCommand": "npm run build"`, `"outputDirectory": "dist"`, strict CSP/HSTS headers, and SPA fallback rewrites | `vercel.json` |
| **Gitignore Env Protection** | `.env*` ignored, `!.env.example` whitelisted | `.gitignore` |

---

## 2. Server-Side Password Gate — Migration Gate (STOP)

This repository is currently a **static Vite SPA** (`dist/index.html` + static assets + client-side `BrowserRouter`).

Because static SPA bundles and routes are delivered directly from the CDN without server-side middleware guarding every page render, **a static Vite SPA cannot enforce a real server-side password gate** for the application shell or protected server routes.

**Planned Architecture Step (awaiting explicit confirmation before migration):**
- Migrate the frontend shell and API routes to **Next.js (App Router, TypeScript)** so Next.js `middleware.ts` / server components can enforce a true server-side session & password gate backed by **Neon PostgreSQL** (`DATABASE_URL`) and `HttpOnly` signed cookies (`SESSION_SECRET`, `SESSION_VERSION`, `SITE_PASSWORD_HASH`, `ADMIN_PASSWORD_HASH`).

---

## 3. Environment Variables (`.env.example`)

All required and planned variable names are listed in `.env.example` with one-line descriptions and **no values**. `.gitignore` excludes `.env*` except `.env.example`.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Pooled Neon PostgreSQL connection string (auto-added via Vercel Marketplace > Neon) |
| `DATABASE_URL_UNPOOLED` | Direct/unpooled Neon PostgreSQL connection string for migrations |
| `SESSION_SECRET` | 32-byte base64 secret for signing server-side session cookies |
| `CONFIG_ENCRYPTION_KEY` | 32-byte base64 key for encrypting stored server configuration |
| `CRON_SECRET` | 32-character secret authenticating scheduled Vercel Cron jobs |
| `SESSION_VERSION` | Integer session epoch (`1`) to force global sign-out when rotated |
| `SITE_PASSWORD_HASH` | Server-side password hash for site gate (generated locally in a later step) |
| `ADMIN_PASSWORD_HASH` | Server-side password hash for admin actions (generated locally in a later step) |
| `GEMINI_API_KEY` | Optional server-side Gemini API key for `/api/ai` |
| `TELEGRAM_BOT_TOKEN` | Optional Telegram Bot token for `/api/notify` |
| `APP_URL` | Public deployment URL (`https://personal.jyotirmoyb.com`) |

---

## 4. Local Machine / Antigravity Runbook (Steps Requiring Local Auth & GitHub)

Because the AI Studio preview sandbox is an isolated container without access to your local Antigravity MCP config, browser OAuth session, or GitHub credentials, run the following commands from your local clone of `JyotirmoyBhowmik/Personal-Record` (`main` branch):

### Part A — Vercel CLI, Skills & MCP
1. **Install & sign in to Vercel CLI:**
   ```bash
   vercel --version || npm install --global vercel@latest
   vercel whoami || vercel login
   vercel whoami
   ```
2. **Install Vercel agent plugin (or standalone skills fallback — install one, not both):**
   ```bash
   vercel setup plugin
   # Fallback only if plugin setup fails:
   # npx skills add vercel-labs/agent-skills --global
   ```
3. **Connect Vercel MCP (`https://mcp.vercel.com`)** in your local Antigravity MCP config (merge into existing `mcpServers` without removing other servers):
   - Remote HTTP transport (preferred): `{ "vercel": { "url": "https://mcp.vercel.com" } }`
   - Stdio fallback (if only stdio is supported):
     ```json
     {
       "vercel": {
         "command": "npx",
         "args": ["mcp-remote", "https://mcp.vercel.com"]
       }
     }
     ```
   Complete browser OAuth, then verify via `search_vercel_documentation` and `list_teams`.

### Part B — Project Link, Neon Storage, Secrets & Domain (After Confirming Migration Plan)
1. **Link project & GitHub auto-deploys (`main` → Production, other branches → Preview):**
   ```bash
   vercel link
   vercel git connect
   ```
2. **Add Neon Postgres (Free Plan):**
   In Vercel Dashboard → Project → **Storage** → **Marketplace** → **Neon** (Free tier) → connect to **Production**, **Preview**, and **Development** so `DATABASE_URL` and `DATABASE_URL_UNPOOLED` are injected automatically.
3. **Generate secrets locally and push directly to Vercel (without printing values):**
   ```bash
   openssl rand -base64 32 | tr -d '\n' | vercel env add SESSION_SECRET production preview development
   openssl rand -base64 32 | tr -d '\n' | vercel env add CONFIG_ENCRYPTION_KEY production preview development
   openssl rand -hex 16    | tr -d '\n' | vercel env add CRON_SECRET production preview development
   printf '1'              | vercel env add SESSION_VERSION production preview development
   ```
   Leave `SITE_PASSWORD_HASH` and `ADMIN_PASSWORD_HASH` unset until the password-hash generator script is added.
4. **Add custom domain (keep unpointed until the password gate is live):**
   ```bash
   vercel domains add personal.jyotirmoyb.com
   ```
   Create the `CNAME` record for host `personal` pointing to the exact target shown by Vercel (typically `cname.vercel-dns.com` or the project-specific `*.vercel-dns-*.com` target) only once you are ready to point the public domain.
5. **Deploy preview / private production build:**
   ```bash
   vercel          # Preview URL
   vercel --prod   # Private production URL (before attaching custom domain DNS)
   ```
