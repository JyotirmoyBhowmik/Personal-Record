# Vault Module (`vault`)

**Access Level:** Level 2 (`sensitive = true` — 5-minute idle lock) + Client-Side AES-256-GCM E2EE (`PBKDF2-SHA256` 310k iterations)  
**Canonical Route:** `/personal/vault-health/vault`  
**Legacy Routes (1-Hop 301):** `/personal/document-vault`, `/personal/vault/documents`, `/personal/notes-vault`, `/personal/vault/notes`  
**Alias Module IDs:** `document-vault`, `notes-vault`, `vault-contacts`

## Tabs & Encryption Guarantees
1. **Documents (`?tab=documents`):** Passports, PAN/Aadhaar IDs, insurance policies, travel packs, expiry reminders, and AES-GCM encrypted document numbers/attachments (`vault_items`).
2. **Notes (`?tab=notes`):** Encrypted notes, recovery codes, lists, and tagged memory blocks (`vault_notes`, `plaintextBody = null` when encrypted).
3. **Numbers (`?tab=numbers`):** Focused reference Numbers table view for bank account digits, IFSCs, customer IDs, and masked codes (`NotesVaultModule` `numbers` mode).
4. **Contacts (`?tab=contacts`):** AES-256-GCM encrypted emergency/ICE contacts (`vault_contacts`, `is_encrypted = true` by default). Name, relation, phone, email, and notes are encrypted client-side into `encrypted_payload` and auto-locked after 5 minutes idle.
5. **Password Generator (`?tab=password-gen`):** Runs 100% in the browser via `crypto.getRandomValues` rejection sampling ([passwordGenEngine.ts](file:///c:/Users/Administrator/antigravity/personal.jyotirmoyb.com/src/modules/merged/passwordGenEngine.ts)). Supports Password & Passphrase (word list) modes, bit-entropy strength scoring, 30-second clipboard auto-clear, and optional explicit **"Save to Vault"** (client-side encrypted into `vault_notes`).
