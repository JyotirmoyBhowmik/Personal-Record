# Personal Group 2 — Home Modules

This group covers **Home Maintenance Log** (`/personal/home-maintenance`) and **Home Inventory — Rooms & Items** (`/personal/home-inventory`), backed by PostgreSQL (`db/migrations/0003_personal_home.sql` and `0015_personal_home_ext.sql`), session-protected API routes, outbox reminders, and India-tailored INR workflows.

---

## 1. Home Maintenance Log (`/personal/home-maintenance`)

### Capabilities
- **Postgres-Backed Recurring Maintenance (`home_maintenance_tasks`):** Track appliances, HVAC units, RO water purifiers, inverters, chimneys, geysers, and home repairs linked optionally to any Room (`home_rooms`) or Home Inventory asset (`home_items`).
- **One-Click Service Logging & INR Spend Ledger:** Recording a completed service captures actual INR cost, vendor/technician name, parts replaced, and notes, appends the entry to `service_history`, and automatically advances `next_due_date` by `frequency_days`.
- **Vendor Directory & Warranty/AMC Tracker:** Automatically compiles a callable technician/AMC vendor list with cumulative INR spend alongside a dedicated warranty/AMC expiry tracker highlighting expired or expiring (`<= 60d`) contracts.
- **Daily Digest Reminders:** `runDailyAlertScanAndDigest()` scans active `home_maintenance_tasks` for upcoming/overdue maintenance and expiring warranties/AMCs.
- **Export & Import:** Supports clean JSON (including legacy appliance export migration) and CSV export/re-import via `ModuleShell`.

### Table & Route
- `home_maintenance_tasks` -> `/api/home-maintenance`

---

## 2. Home Inventory — Rooms & Items (`/personal/home-inventory`)

### Capabilities
- **Room-by-Room & Zone Organization:** Pre-seeded Indian home layout (Master Bedroom, Study / Office, Drawing Room, Kitchen link, Bathroom, Balcony, Storage) with custom rooms, zones, floor plan view, move logs, and room audit checklists.
- **Study Room IT, Network Topology & UPS Load:** Tracks LAN IPs, port mappings, interactive Dagre network diagram, UPS wattage load budgets, and Study IT maintenance defaults.
- **Encrypted Network Gear Notes:** Uses client-side AES-256-GCM (PBKDF2 310,000 iterations) from Notes Vault so router/NAS credentials are never stored in plaintext in IndexedDB, Postgres, or search indexes.
- **Postgres Cross-Device Sync (`src/modules/home-inventory/postgresSync.ts`):** Hydrates from and syncs mutations to `/api/home-rooms`, `/api/home-items`, and `/api/home-maintenance` while preserving offline-first Dexie caching, photo/PDF invoice attachments, Shopping wishlist bridge, and JSON/CSV/ZIP archives.

### Tables & Routes
- `home_rooms` -> `/api/home-rooms`
- `home_items` -> `/api/home-items` (alias `/api/home-inventory`)
- `home_maintenance_tasks` -> `/api/home-maintenance`
