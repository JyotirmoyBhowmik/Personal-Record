# Personal Group 4: Wardrobe & Personal Things

India-first personal wardrobe catalogue and belongings tracker with Postgres persistence, client-side AES-256-GCM encrypted serial numbers, daily outbox reminders, global search, and JSON / CSV / ZIP (with photos & invoices) backup and restore.

---

## Modules Included

### 1. Wardrobe (`/personal/wardrobe`)
- **Garment Catalogue:** Track clothing, footwear, ethnic wear, formalwear, and accessories with colour swatches, brand, size, season (`Summer`, `Monsoon`, `Winter`, `All`), occasions, purchase price (`₹`), storage location, care instructions, and locally compressed garment photos.
- **Wear Tracking & Cost-Per-Wear:** One-tap "Wore today" logging for individual garments and full outfits, updating `wear_count`, `last_worn_date`, and wear history logs (`wardrobe_wear_logs`), with automatic ₹ cost-per-wear and declutter suggestions for items unworn in 12+ months.
- **Outfit Builder & Packing Helper:** Combine garments into reusable outfits (`wardrobe_outfits`) and generate rule-based trip packing lists saved directly to Notes Vault.
- **Laundry, Dry-Clean & Care Reminders:** Bulk status flows (`In laundry`, `Needs repair`, `Donated`, `Discarded`), dry-clean logs, and `careReminderDate` alerts via the daily outbox scan.
- **Wishlist -> Shopping Integration:** Maintain a wardrobe wishlist (`wardrobe_wishlist`) with one-tap handoff to Shopping Lists via `addToShopping()`.

### 2. Personal Things (`/personal/personal-things`)
- **Belongings & "Where Is It?" Search:** Track gadgets, watches, bags, tools, books, travel gear, and valuables with exact current location, condition, status, INR value summary, and compressed photo/PDF invoice attachments.
- **Encrypted Sensitive Serial Numbers:** Serial numbers marked sensitive (e.g., IMEI, laptop serial, passport/valuable identifiers) are encrypted **in the browser** using `PBKDF2-SHA256` (310,000 iterations) + `AES-256-GCM` before saving. Only ciphertext (`serial_encrypted`, `serial_iv`, `serial_salt`) is stored in Postgres; plaintext never leaves the browser and is automatically locked after 10 minutes of inactivity.
- **Lend & Borrow Ledger:** Track items lent out or borrowed from friends/family (`personal_thing_lends`) with expected return dates, automatic status updates, one-tap return/undo, and overdue reminders.
- **Warranties & Recurring Maintenance:** 60-day warranty expiry buckets and per-item recurring maintenance schedules (e.g., watch servicing, laptop thermal paste/cleaning) with completion logs.
- **Reusable Carry Checklists & Wishlist:** Everyday carry checklists (`Office bag`, `Travel bag`, `Gym bag`) in `personal_thing_checklists` with one-tap reset and duplicate, plus wishlist (`personal_thing_wishlist`) integration with Shopping Lists.

---

## Database Schema & Migrations

- Base migration: `db/migrations/0005_personal_wardrobe_things.sql`
- Extension migration: `db/migrations/0017_personal_wardrobe_things_ext.sql` (idempotent)
- Tables & API slugs (all behind site session authentication via `/api/[module]/[[...rest]]`):
  - `wardrobe_items` (`/api/wardrobe`)
  - `wardrobe_outfits` (`/api/wardrobe-outfits`)
  - `wardrobe_wear_logs` (`/api/wardrobe-wear-logs`)
  - `wardrobe_wishlist` (`/api/wardrobe-wishlist`)
  - `personal_things` (`/api/personal-things`)
  - `personal_thing_lends` (`/api/personal-thing-lends`)
  - `personal_thing_checklists` (`/api/personal-thing-checklists`)
  - `personal_thing_wishlist` (`/api/personal-thing-wishlist`)

---

## Reminders (Daily Outbox Worker)

`runDailyAlertScanAndDigest()` scans Postgres tables and enqueues alerts in `notifications_outbox` for:
1. **Personal Asset Warranty:** `personal_things.warranty_expiry_date` matching Admin `warrantyExpiry` lead days.
2. **Overdue Lend / Borrow:** Active `personal_thing_lends` (`returned_on IS NULL`) on or past `expected_return_date`.
3. **Personal Asset Maintenance:** Recurring maintenance tasks in `personal_things.meta.maintenanceTasks` matching Admin `maintenanceDue` lead days.
4. **Wardrobe Care Reminder:** Active garments in `wardrobe_items` with `meta.careReminderDate` due within 7 days or overdue.

---

## Export & Import

Both modules support:
- **JSON** (full versioned bundle with ID-merge semantics)
- **CSV** (formula-injection safe spreadsheet export & re-import; Personal Things CSV automatically redacts sensitive serial numbers as `[encrypted]`)
- **ZIP** (full backup including garment photos, item photos, and PDF invoices)
