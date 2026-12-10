# Professional Group 4: BUSINESS (`GST Invoice & Quotation`, `Appointment Booking`, `Inventory & Stock Tracker`)

This document describes the architecture, database schema, shared engines, public booking security controls, outbox reminder rules, and import/export formats for **Professional Group 4: BUSINESS** (Modules 13–15).

---

## 1. India-Only Financial & Regulatory Rules

- **Currency:** All prices, consulting fees, invoice totals, and inventory valuations are computed in **INR (`₹`)** using **`Decimal.js`** (`ROUND_HALF_UP` to 2 decimal places) with zero floating-point drift.
- **Numbering & Amount-in-Words:** Formatted in the Indian numbering system (**Crore / Lakh / Thousand / Hundred** + **Paise**).
- **Indian GST Rules:**
  - **15-character GSTIN Validation:** `^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$` with automatic state-code prefix cross-check.
  - **Indian State Code Table (`01`–`37`):** Comparing supplier and place-of-supply state codes automatically switches between **Intra-State (`CGST` + `SGST` split 50/50)** and **Inter-State (`IGST`)**.
  - **HSN/SAC Directory:** Presets for IT Consulting (`998313`), Software Design (`998314`), Cloud Hosting (`998315`), Security Management (`998316`), and Enterprise Networking Hardware (`851762`).
- **Timezone:** All appointment slots and calendar invites default to **`Asia/Kolkata` (`IST`, UTC+05:30)**.

---

## 2. Database Schema & Migrations

Defined in `/db/migrations/0011_professional_business.sql` and extended in `/db/migrations/0020_professional_business_ext.sql`:

1. **`gst_invoices`** (`/api/gst-invoice`):
   - Columns: `id`, `doc_type` (`tax_invoice`, `proforma`, `quotation`, `credit_note`), `invoice_number`, `issue_date`, `due_date`, `seller_name`, `seller_gstin`, `seller_state_code`, `buyer_name`, `buyer_gstin`, `buyer_state_code`, `supply_type` (`intra_state`, `inter_state`), `taxable_subtotal numeric(14,2)`, `cgst_amount numeric(14,2)`, `sgst_amount numeric(14,2)`, `igst_amount numeric(14,2)`, `total_amount numeric(14,2)`, `status` (`draft`, `sent`, `paid`, `overdue`, `cancelled`), `line_items jsonb`, `notes`, `meta jsonb`, `tags text[]`.
2. **`appointments`** (`/api/appointment-booking` & optional public `/api/book/[slug]`):
   - Columns: `id`, `client_name`, `client_email`, `client_phone`, `service_title`, `starts_at timestamptz`, `ends_at timestamptz`, `timezone` (`'Asia/Kolkata'`), `fee_amount numeric(14,2)`, `payment_status` (`unpaid`, `paid`, `waived`, `refunded`), `status` (`scheduled`, `confirmed`, `completed`, `cancelled`, `no_show`), `meeting_link`, `notes`, `meta jsonb`, `tags text[]`.
   - **Double-Booking Prevention in Postgres:**
     - Enforced by the `trg_appointments_prevent_overlap` `BEFORE INSERT OR UPDATE` trigger (`prevent_appointment_overlap()`) and an optional GiST exclusion constraint (`appointments_no_overlap_excl`). Any overlapping active appointment (`archived_at is null and status not in ('cancelled', 'no_show')`) raises PostgreSQL SQLSTATE `23P01` (`exclusion_violation`).
3. **`inventory_skus`** (`/api/inventory-tracker`) & **`inventory_movements`** (`/api/inventory-movements`):
   - `inventory_skus` stores SKU metadata, barcode, bin location, `quantity_on_hand numeric(14,2)`, `reorder_point numeric(14,2)`, `unit_cost numeric(14,2)`, `retail_price numeric(14,2)`, and `stock_status` (`in_stock`, `low_stock`, `out_of_stock`, `discontinued`).
   - `inventory_movements` records an append-only ledger of `stock_in`, `stock_out`, `adjustment`, `return`, and `damage` events linked via foreign key `sku_id`.

---

## 3. Public Booking Gate (`/book/[slug]` & `/api/book/[slug]`)

- **Opt-In Only:** Public booking routes are disabled by default (`HTTP 403`) unless explicitly enabled in **Admin → Security Gate Settings (`publicBookingExceptionEnabled`)**.
- **Strict Isolation:** Exposes only public slot configuration (`serviceTitle`, `durationMinutes`, `timezone: 'Asia/Kolkata'`); never leaks existing client records or private workspace data.
- **Abuse & Conflict Protection:**
  - IP rate limiting (`5 POST / 60s`, `20 GET / 60s`).
  - Cloudflare Turnstile / hCaptcha verification (`verifyBookingCaptcha`).
  - Translates Postgres `23P01` overlap violations into `HTTP 409 Conflict`.

---

## 4. Daily Outbox Reminders (`/src/lib/outbox-worker.ts`)

- **`GST Invoice Due`:** Queues alerts for unpaid `tax_invoice` records in `sent` or `overdue` status whose `due_date` is within 7 days or past due.
- **`Appointment Reminder`:** Queues reminders for `scheduled` or `confirmed` appointments matching configured lead days.
- **`Low Stock (Inventory)`:** Queues alerts for `inventory_skus` where `quantity_on_hand <= reorder_point`.

---

## 5. Export & Import Formats

- **GST Invoice & Quotation:** JSON, Markdown invoice summary (`.md`), Print/Save PDF stylesheet, and formula-injection-safe CSV (`exportGstDocsToCsv` / `parseGstDocsCsv`).
- **Appointment Booking:** JSON, RFC 5545 calendar invite (`.ics`), and formula-injection-safe CSV (`exportBookingsToCsv` / `parseBookingsCsv`).
- **Inventory & Stock Tracker:** JSON and formula-injection-safe CSV (`exportStockItemsToCsv` / `parseStockItemsCsv`).
