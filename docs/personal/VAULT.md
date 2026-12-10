# Personal Group 5 — Vault (`Document Vault` & `Secure Notes & Numbers`)

The Vault group stores sensitive Indian personal records (Passports, PAN, Aadhaar, Driving Licences, Insurance Policies, Warranties, and private notes/numbers/codes) using **zero-knowledge browser-side AES-256-GCM encryption** paired with Postgres persistence.

---

## 1. Encryption & Zero-Knowledge Security Architecture

Both modules encrypt secrets strictly in the browser via the Web Crypto API before writing to IndexedDB or syncing to Postgres:

- **Key Derivation:** `PBKDF2-SHA256` with **310,000 iterations** and a unique random 16-byte salt per record.
- **Cipher:** `AES-256-GCM` with a unique random 12-byte IV per save.
- **No Passphrase Storage:** Your passphrase is never sent to the server and never stored in Postgres or IndexedDB. Only a small encrypted verifier envelope is saved locally to confirm you entered the right passphrase on unlock.
- **Lost Passphrase Warning:** Because encryption keys exist only in browser memory while unlocked, a forgotten passphrase **cannot** be recovered by the server or admin. Always keep a paper copy or password-manager backup of your vault passphrase.
- **Auto-Lock:** Both vaults automatically lock and wipe decrypted values from memory after **5 minutes of inactivity**, with a live countdown badge while unlocked.
- **Clipboard Protection:** Copying a decrypted document number or sensitive note value schedules a best-effort clipboard wipe after **30 seconds**.
- **Search Index Safety:** Postgres `search_vector` indexes only non-sensitive metadata (`title`, `category`, `tags`, `holderName`, `packs`) and non-sensitive notes. For sensitive/encrypted records, `plaintext_body` is always `NULL` and secret numbers, notes, and scans are never sent in plaintext.

---

## 2. Document Vault (`/personal/document-vault`)

### Features
- **Encrypted Document Store:** Encrypts document numbers, private notes, and optional scan attachments (PDF / PNG / JPG / WebP up to 2 MB per document) inside a single AES-256-GCM envelope.
- **Expiry Countdown & Filters (90 / 30 / 7 Days):** Tracks `Expired`, `≤ 7 days`, `≤ 30 days`, `≤ 90 days`, and `Valid` buckets with one-tap filtering and Home-screen "Needs attention" integration.
- **Document Packs (Travel / Visa / KYC / Vehicle):**
  - **International Travel & Visa Pack:** Checks Passport (including the **180-day / 6-month minimum validity rule** required by most embassies), Travel/Health Insurance, and Government ID.
  - **Domestic Travel Pack:** Checks Aadhaar/PAN/DL and medical insurance.
  - **Tax & Banking KYC Pack:** Checks PAN, Aadhaar, and supporting KYC certificates.
  - **Vehicle & Road Pack:** Checks Driving Licence, RC, PUC, and motor insurance.
- **Daily Expiry Reminders:** The outbox worker scans `vault_documents` daily using the Admin rule (`rules.documentExpiry.leadDays`, default `90, 30, 7`) combined with each document's `reminder_days`, while ignoring `revoked` documents.
- **Export & Import:**
  - **JSON Export / Import:** Preserves full AES-256-GCM ciphertext envelopes for lossless backup and restore without exposing plaintext.
  - **CSV Metadata Export:** Formula-injection-safe export of non-sensitive fields (`title`, `category`, `holderName`, `issueDate`, `expiryDate`, `packs`, `tags`); **never** exports document numbers, private notes, or scans.
- **Starter Pack:** One-tap Indian starter examples (Indian Passport, Health Insurance Policy, PAN & Aadhaar KYC) available when unlocked on an empty vault.

---

## 3. Secure Notes & Numbers (`/personal/notes-vault`)

### Features
- **Five Structured Note Types + Auto-Detection:**
  - `Word` (vocabulary, meaning, pronunciation, language, Leitner box spaced-repetition flashcards)
  - `Number` (account numbers, policy IDs, intercoms, locker codes — masked to last 4 characters by default)
  - `List` (ordered/unordered checkable lists with templates and item reordering)
  - `Sentence` (quotes, delivery addresses, message templates, mantras)
  - `Mixed` (free-form markdown notes)
- **Per-Note Encryption Toggle:** Mark any note or number as **Sensitive** to encrypt its body and structured fields (`wordData`, `numberData.value`, `numberData.notes`, `listData`, `sentenceData`) with AES-256-GCM before saving to IndexedDB and syncing to Postgres.
- **Soft-Delete Trash & Archive:** Archive notes or move them to Trash with one-tap Undo and Restore before permanent deletion.
- **Bulk Import & Export:**
  - **JSON:** Full backup preserving encrypted ciphertext envelopes.
  - **CSV & Markdown:** Formula-injection-safe CSV and readable Markdown exports that redact sensitive entries as `[ENCRYPTED]`.
  - **Bulk Text / CSV Import:** Auto-detects note types from pasted lines or CSV rows and syncs imported entries to Postgres.

---

## 4. Database Schema & API Routes

- **Migrations:**
  - `db/migrations/0006_personal_vault.sql` — creates `vault_documents` and `vault_notes` with GIN full-text search indexes and CHECK constraints.
  - `db/migrations/0018_personal_vault_ext.sql` — adds `vault_documents.meta jsonb` (stores non-sensitive UI metadata such as holder name, document pack tags, and attachment filename) and `vault_documents_reminder_idx`.
- **Session-Protected API Endpoints:**
  - `GET / POST /api/document-vault` & `GET / PATCH / DELETE /api/document-vault/[id]`
  - `GET / POST /api/notes-vault` & `GET / PATCH / DELETE /api/notes-vault/[id]`
- **Outbox Integration:** `runDailyAlertScanAndDigest()` checks `vault_documents` for expired and upcoming expiries (90 / 30 / 7 days) and enqueues `Document Expiry` alerts in `notifications_outbox`.
