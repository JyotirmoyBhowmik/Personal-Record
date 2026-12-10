# Personal-Record Operations & Go-Live Runbook

This runbook covers production deployment to `personal.jyotirmoyb.com`, password rotation, emergency subnet unlocks, daily encrypted backup exports and restores, and cryptographic key rotation.

---

## 1. Production Go-Live & Deployment (`personal.jyotirmoyb.com`)

### Step 1.1 — Confirm Required Environment Variables (Names Only)
Verify that all required environment variables exist for both **Production** and **Preview** environments in Vercel (`vercel env ls`):

- `DATABASE_URL`
- `ENFORCE_PASSWORD_GATE` (`true`)
- `SITE_PASSWORD_HASH`
- `ADMIN_PASSWORD_HASH`
- `SESSION_VERSION` (`1`)
- `CONFIG_ENCRYPTION_KEY`
- `CRON_SECRET`
- Optional notifications/AI keys (can also be stored encrypted inside `/admin/integrations`): `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `NOTIFY_EMAIL_TO`, `RESEND_API_KEY`, `GEMINI_API_KEY`

### Step 1.2 — Generate & Add `SITE_PASSWORD_HASH` and `ADMIN_PASSWORD_HASH`
Run the password hasher locally so your plaintext passwords never appear in shell history or logs:

```bash
# 1. Generate the site password hash (type password at the hidden prompt)
npm run hash-password
# Copy the $argon2id$... output and add to Vercel Production & Preview:
vercel env add SITE_PASSWORD_HASH production
vercel env add SITE_PASSWORD_HASH preview

# 2. Generate a distinct admin step-up password hash
npm run hash-password
# Copy the $argon2id$... output and add to Vercel Production & Preview:
vercel env add ADMIN_PASSWORD_HASH production
vercel env add ADMIN_PASSWORD_HASH preview
```

### Step 1.3 — Run Database Migrations on Production Neon Database
Apply all 20 versioned SQL migrations (`0001_foundation.sql` through `0020_professional_business_ext.sql`) against the production Neon branch:

```bash
DATABASE_URL="$(vercel env pull .env.production.local --environment=production && grep '^DATABASE_URL=' .env.production.local | cut -d= -f2-)" npm run db:migrate
rm -f .env.production.local
```

### Step 1.4 — Deploy to Production & Attach Custom Domain
```bash
# Build & deploy to Vercel Production
vercel --prod

# Attach custom domain if not already attached
vercel domains add personal.jyotirmoyb.com

# Verify HTTPS, HSTS, CSP, and unauthenticated gate redirect (must return HTTP 307 -> /lock)
curl -sI https://personal.jyotirmoyb.com | grep -E "HTTP/|location:|strict-transport-security:|content-security-policy:"
```

### Step 1.5 — Post-Deploy Smoke Test Procedure
1. **Unauthenticated Gate Check:** Open `https://personal.jyotirmoyb.com/` in an incognito window and on a mobile phone over cellular data. Confirm `/` redirects to `/lock` and `/manifest.webmanifest`, `/sw.js`, `/api/health`, and `/_next/static/*.map` return `401 Unauthorized` when logged out.
2. **Subnet Lockout & Unlock Check:** From a test subnet, submit 3 wrong passwords at `/lock`. Confirm the 3rd attempt returns HTTP `423 Locked` (`Subnet temporarily locked`). Clear the test lock via `npm run db:unlock -- <test-subnet-cidr>`.
3. **Login & Admin Elevation:** Sign in with the site password, open `/admin/overview`, elevate with the admin password (15-minute window), verify `/api/health` shows `dbConnected: true` and `schemaVersion: "0020_professional_business_ext.sql"`, and click **Send Test Email** in `/admin/integrations`.
4. **Module Record Creation & Export/Import:** Create one test record per group, export an encrypted backup from **Settings → Data Management**, preview the restore dry-run, and click **Logout** (confirming `Clear-Site-Data` purges browser caches).

---

## 2. Rotating Site or Admin Passwords

1. Generate a new Argon2id hash locally:
   ```bash
   npm run hash-password
   ```
2. Update the environment variable in Vercel:
   ```bash
   vercel env rm SITE_PASSWORD_HASH production -y
   vercel env add SITE_PASSWORD_HASH production
   ```
   *(Repeat for `ADMIN_PASSWORD_HASH` if rotating the step-up password.)*
3. Increment `SESSION_VERSION` (e.g., from `1` to `2`) to invalidate all existing cookies and force re-authentication across all devices:
   ```bash
   vercel env rm SESSION_VERSION production -y
   vercel env add SESSION_VERSION production
   ```
4. Redeploy:
   ```bash
   vercel --prod
   ```

---

## 3. Unlocking a Locked Subnet (`/24` IPv4 or `/64` IPv6)

After 3 failed login attempts from any IP in the same `/24` IPv4 or `/64` IPv6 subnet, `subnet_locks` blocks further attempts across all Vercel isolates.

### Option A — Via CLI (Local Terminal with `DATABASE_URL`)
```bash
# List all active locks
npm run db:unlock

# Unlock a specific subnet CIDR
npm run db:unlock -- 203.0.113.0/24

# Unlock all subnets
npm run db:unlock -- --all
```

### Option B — Via Neon Console SQL Editor (Out-of-Band Emergency)
```sql
UPDATE subnet_locks
SET unlocked_at = NOW(),
    unlocked_by = 'neon-console-emergency'
WHERE unlocked_at IS NULL;
```

### Option C — Via Admin Console (From an Alternate Network)
Sign in from another network (e.g., Wi-Fi vs. mobile hotspot), elevate to `/admin/security`, and click **Unlock** next to the locked subnet CIDR. You can also add trusted home/office static IPs or CIDRs to the **IP Allowlist** in `/admin/security`.

---

## 4. Daily Encrypted Backup Export & Restore Verification

### Exporting an Encrypted Backup
1. Navigate to **Admin Console → Data (`/admin/data`)** or **Settings → Data Management**.
2. Enter a strong backup passphrase (minimum 8 characters) in the **Encrypted Full Backup (`.enc.json`)** section.
3. Click **Download Encrypted Backup**.
   - The export wraps all module data, settings, and ciphertext vault envelopes inside a versioned (`schemaVersion: 2`) AES-256-GCM (`PBKDF2-SHA256`, 250,000 iterations) container.
   - Sensitive Vault documents and Notes Vault items remain double-encrypted (their inner client-side AES-256-GCM envelope is preserved intact).

### Restoring & Verifying a Backup (Dry-Run First)
1. Open **Settings → Data Management → Restore Backup**.
2. Select the `.enc.json` backup file and enter the backup passphrase.
3. Click **Preview Restore (Dry Run)**:
   - The system decrypts the outer container in memory, verifies the SHA-256 integrity checksum and schema version, and displays per-module record counts without modifying any data.
4. Choose the restore mode:
   - **Merge (Non-Destructive):** Upserts records by `id` while keeping newer existing records.
   - **Replace:** Clears the target store and restores the exact snapshot.
5. Click **Apply Restore** and confirm the audit event is logged in `/admin/audit`.

---

## 5. Rotating Cryptographic Keys (`CONFIG_ENCRYPTION_KEY`, `CRON_SECRET`, Ingest Tokens)

### Rotating `CONFIG_ENCRYPTION_KEY`
`CONFIG_ENCRYPTION_KEY` encrypts secret rows in `app_settings` (such as stored SMTP passwords or Gemini API keys).
1. Generate a new 32-byte hex key:
   ```bash
   openssl rand -hex 32
   ```
2. Update `CONFIG_ENCRYPTION_KEY` in Vercel (`vercel env rm CONFIG_ENCRYPTION_KEY production -y && vercel env add CONFIG_ENCRYPTION_KEY production`) and redeploy (`vercel --prod`).
3. Re-enter and save your SMTP/Resend and Gemini keys inside `/admin/integrations` so they are re-encrypted under the new key.

### Rotating `CRON_SECRET`
1. Generate a new 32-byte hex secret (`openssl rand -hex 32`).
2. Update `CRON_SECRET` in Vercel and redeploy. Vercel Cron automatically passes `Authorization: Bearer <CRON_SECRET>` to `/api/cron/reminders`.

### Rotating Homelab Ingest Tokens (`/api/ingest/homelab`)
1. Open **Professional → Infra & Ops → Homelab & Device Monitor**.
2. Revoke or regenerate the per-device ingest token. Only the SHA-256 hash (`token_hash`) is stored in Postgres; update your home agent's `HOMELAB_INGEST_TOKEN` environment variable with the newly issued token.
