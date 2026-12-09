# Deployment Guide — Personal-Record (`personal.jyotirmoyb.com`)

## 1. Current Architecture (Migrated to Next.js App Router)

| Property | Verified Value | Source |
| --- | --- | --- |
| **Framework** | **Next.js 16.5 (App Router, TypeScript)** + React 19 + Tailwind CSS 4 | `package.json`, `next.config.ts`, `app/` |
| **Server-Side Password Gate** | `proxy.ts` + server-guarded `app/[[...slug]]/page.tsx` + `/login` + `/api/auth/*` (salted `scrypt` + HMAC-SHA256 `HttpOnly` cookie + `SESSION_VERSION`) | `proxy.ts`, `src/lib/auth-token.ts`, `src/lib/auth-server.ts` |
| **Database Layer** | Lazy server-side Neon PostgreSQL pool (`pg`) reading `DATABASE_URL_POOLED` / `DATABASE_URL` + client-side Dexie IndexedDB for offline-first personal modules | `src/lib/postgres.ts`, `src/lib/db.ts` |
| **API Routes** | Next.js App Router Route Handlers under `app/api/`: `auth/*`, `health`, `ai`, `check-cert`, `analyze-url`, `notify` (all protected routes enforce session + same-origin CSRF + rate limiting) | `app/api/` |
| **PWA** | `public/manifest.webmanifest` + `public/sw.js` (offline static caching, prompt-mode update banner; never caches `/api/*` or `/login`) | `public/manifest.webmanifest`, `public/sw.js` |
| **Build Command** | `npm run build` (`next build`) | `package.json`, `vercel.json` |
| **Dev / Start Command** | `npm run dev` / `npm run start` (port `3000`) | `package.json` |
| **Node Version** | Node `22` | `.github/workflows/ci.yml` |
| **Gitignore Env Protection** | `.env*` ignored, `!.env.example` whitelisted | `.gitignore` |

---

## 2. Generate Password Hashes Locally (`SITE_PASSWORD_HASH` / `ADMIN_PASSWORD_HASH`)

Run this locally in your terminal (password input is hidden and never logged):

```bash
npm run hash-password
```

Copy the printed `scrypt$16384$8$1$...` hash into **Vercel → Project → Settings → Environment Variables** (for Production, Preview, and Development):
- `SITE_PASSWORD_HASH`: standard hub access password hash
- `ADMIN_PASSWORD_HASH`: optional separate admin password hash

> **First-Run Fallback:** If neither `SITE_PASSWORD_HASH` nor `ADMIN_PASSWORD_HASH` is set yet, `/login` presents a one-time initial password setup form that hashes and locks your password atomically (persisting to Neon Postgres when `DATABASE_URL` is configured). Setting `SITE_PASSWORD_HASH` or `ADMIN_PASSWORD_HASH` in environment variables always takes precedence.

---

## 3. Environment Variables (`.env.example`)

All variables are declared in `.env.example` with comments and **no values**:
- `DATABASE_URL` / `DATABASE_URL_POOLED` (Neon Postgres — auto-injected by Vercel Marketplace Neon integration)
- `SESSION_SECRET` (32-byte base64 HMAC key)
- `CONFIG_ENCRYPTION_KEY` (32-byte base64 AES-256-GCM key)
- `CRON_SECRET` (32-char secret)
- `SESSION_VERSION` (`1`; increment to sign out all devices globally)
- `SITE_PASSWORD_HASH` / `ADMIN_PASSWORD_HASH` (generated via `npm run hash-password`)
- `GEMINI_API_KEY` (optional, server-only)
- `TELEGRAM_BOT_TOKEN` (optional, server-only)
- `APP_URL` (`https://personal.jyotirmoyb.com`)

---

## 4. Vercel Deployment & Custom Domain Checklist

1. Push `main` to `JyotirmoyBhowmik/Personal-Record` and connect the repo in Vercel (framework auto-detected as **Next.js** via `vercel.json`).
2. Confirm Neon storage (`DATABASE_URL` / pooled) and the environment variables above are set for **Production**, **Preview**, and **Development**.
3. Set `SITE_PASSWORD_HASH` (generated via `npm run hash-password`) and trigger a **Redeploy**.
4. Verify `/login` rejects wrong passwords, unlocks with your password, and blocks unauthenticated `/api/ai` calls with `401`.
5. Once verified, add `personal.jyotirmoyb.com` in **Vercel → Project → Settings → Domains** and create the `CNAME` record for `personal` pointing to the exact target Vercel displays.
