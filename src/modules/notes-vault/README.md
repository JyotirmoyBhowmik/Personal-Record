# Notes Vault (`src/modules/notes-vault/`)

A fast, local-first personal vault for words, masked numbers/IDs, checkable lists, reusable sentences/snippets, and free-form markdown notes.

## Unified Entry Model (`types.ts`, `SCHEMA_VERSION = 1`)
Every record stored in Dexie's `notesEntries` table shares common metadata (`id`, `type`, `title`, `body`, `tags`, `category`, `colorLabel`, `pinned`, `sensitive`, `sortOrder`, `createdAt`, `updatedAt`, `archived`, `deletedAt`) and attaches type-specific structured fields:
1. **Word:** `term`, `meaning`, `language`, `exampleSentence`, `pronunciationNote`, `source`, plus Leitner spaced-repetition state (`box` 1–5, `nextReviewAt`, counts).
2. **Number:** `label`, `value`, `category`, `notes` — masked by default, reveal-on-tap auto re-hides after **10 seconds**, copy auto-clears clipboard after **30 seconds** where browser permits.
3. **List:** `ordered` boolean + checkable `items[]` with optional notes, drag-to-reorder, and starter templates (`Packing List`, `To-Do Checklist`, `Ideas Backlog`).
4. **Sentence / Snippet:** markdown-enabled `text`, `sourceOrAuthor`, and `purpose` (`quote`, `address`, `message-template`, `mantra`, `other`).
5. **Mixed Note:** free-form safe markdown in `body`.

## Encryption & Security (`crypto.ts`)
- Entries marked `sensitive: true` have their content (`body`, `wordData`, `numberData`, `listData`, `sentenceData`) encrypted with **Web Crypto AES-256-GCM** using a key derived via **PBKDF2-SHA256 (310,000 iterations, random 16-byte salt, random 12-byte IV)** from the user's vault passphrase.
- The passphrase is **never persisted** anywhere — only an encrypted verifier envelope is stored so wrong passphrases are rejected immediately.
- Unlocked sessions automatically re-lock after **5 minutes of inactivity**.
- Encrypted entries stay encrypted (`encryptedPayload`) in both per-module JSON exports and the all-modules backup.

## Key Workflows
- **Quick Capture:** Single smart input auto-detects type (`Passport: Z1234` → Number, `- item` → List, `word: meaning` → Word, quotes → Sentence) with pre-save type override.
- **Quick-Add Sheet:** Accessible directly from the Home screen's **Add Note** button and the module's floating `+` button.
- **Views & Filters:** Card Grid, Compact List, and dedicated Numbers Table; filter by type, category, tag, pinned, sensitive; sort by recent, alphabetical, or custom drag order; Active, Archived, and Trash views with Undo toasts.
- **Word Practice:** Built-in flashcard modal using Leitner boxes (`1, 3, 7, 14, 30` day intervals).
- **Keyboard Shortcuts:** `n` opens a new entry; `/` focuses in-module search with type-ahead.

## Unit Tests (`tests/notes-vault.test.ts`)
Covers AES-256-GCM / PBKDF2-310k encryption round trip, wrong passphrase rejection, quick-capture type detection, list reorder, CSV/text bulk import & JSON/CSV/Markdown export, Leitner box scheduling, and Dexie storage CRUD/search/trash restore.
