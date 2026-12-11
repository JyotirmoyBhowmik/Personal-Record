# Cross-Module Platform Features (`0039_cross_module_platform.sql`)

This document describes the cross-module platform layer added across Personal-Record, following `docs/MERGE-RULES.md`.

## 1. Reminder Sources (`src/core/engines.ts`, `src/lib/reminder-sources.ts`)
- `ReminderSource` interface in `src/core/engines.ts`: `{ id, label, sourceModule, sensitive?, getItems(range) }` returning `ReminderItem` (`{ sourceModule, recordId, title, date, kind, severity, amountOptional?, deepLink }`).
- Pluggable registry (`registerReminderSource`, `unregisterReminderSource`, `getRegisteredReminderSources`) allows new modules to contribute reminders without modifying the aggregator.
- 17 built-in server-side providers (one parameterized SQL query each, aggregated concurrently with `Promise.all`):
  1. Bills & Subscriptions (`subscriptions`, `utility_meter_readings`)
  2. Card Dues (`credit_cards`)
  3. FD & SIP Maturities (`investment_accounts`, `fd_sip_instruments`)
  4. Insurance Renewals (`insurance_policies`)
  5. Loan EMIs (`loan_accounts`)
  6. Document & Certificate Expiries (`vault_documents`, `tracked_certificates`, `cert_cpe_entries`)
  7. Warranties (`asset_items`)
  8. Maintenance (`asset_maintenance_tasks`)
  9. Lending Returns (`asset_lends`)
  10. Pantry Expiry & LPG (`kitchen_items`, `kitchen_lpg_logs`)
  11. DR Tests Due (`dr_services`)
  12. Change Windows (`network_changes`)
  13. Appointments (`appointments`)
  14. Invoices Overdue (`gst_invoices`)
  15. Tasks (`calendar_events`, `recurring_reminders`, `meeting_action_items`)
  16. Birthdays & Occasions (`people_directory`, `occasion_reminders`)
  17. Vehicle Service & Insurance (`vehicles`, `vehicle_service_logs`)

## 2. Calendar & Reminders Module (`CalendarRemindersWorkspace`, `/api/calendar/reminders`)
- Agenda (next 30 days), Month Grid, and Overdue views with module & kind filters, pagination, and Admin advance-notice rules.
- Mark Done and Snooze (+1d / +7d) write directly back to the authoritative source record in Postgres; modifying Level 2 sensitive records enforces server-side Level 2 unlock.

## 3. ICS Export & Optional Subscription Feed (`/api/calendar/ics`, `/api/calendar/feed/[token]`)
- Authenticated `.ics` download (`GET /api/calendar/ics?from=...&to=...`) producing RFC 5545 output with `Asia/Kolkata` `VTIMEZONE`, line folding, and text escaping.
- Optional subscription feed toggle in `/admin/security` (**default OFF**):
  - Mints a 256-bit random token (`crypto.randomBytes(32).toString('base64url')`), stored SHA-256 hashed in `calendar_feed_tokens`, shown once on generation/rotation, rotatable and revocable.
  - Explicit gate exception in `proxy.ts` + `src/lib/gate-decision.ts` covers **only** `GET/HEAD /api/calendar/feed/<token>` when enabled in DB; disabled toggle or invalid/revoked token returns **HTTP 404**.
  - Database-backed rate limiting and full audit logging in `audit_log`.
  - Feed output contains **titles and dates only** — zero amounts, zero document/serial numbers, and zero items from Level 2 sensitive modules.

## 4. Quick Capture (`src/lib/quick-capture.ts`, `src/components/QuickCaptureBar.tsx`)
- Embedded on Home (`DashboardPage`) and inside Command Palette (`Ctrl/Cmd + K`).
- Deterministic rule-based parser first (`buy X` / `add X to shopping` → Shopping; `X expires 12 Mar 2031` → Documents draft needing review; `pay Y on 5th` → Bills; `call Z tomorrow` → Task), with live preview, manual target override, and optional AI Parse button via `/api/ai` proxy with redaction enabled.

## 5. Linked Records & Global Tags (`/api/links`, `/api/tags`, `RecordLinksAndTagsPanel`)
- Tables in `0039_cross_module_platform.sql`: `record_links`, `global_tags`, `record_tags`.
- Accessible on every module via the **Links & Tags** toggle in `ModuleShell`, plus a **Global Tag Browser** modal.
- Server-enforced Level 2 redaction: when a linked or tagged target belongs to a sensitive module and Level 2 is locked, only the title and lock indicator are returned (never notes, amounts, or sensitive fields).

## 6. Needs Attention v2 (`/api/needs-attention`, `src/lib/needs-attention-v2.ts`)
- Aggregates all 17 reminder sources, low stock (`kitchen_items`, `inventory_skus`), unpaid invoices (`gst_invoices`), failed/stale backups (`dr_services`, `backup.last_exported_at`), and DB health.
- Grouped by urgency (`Critical & Overdue`, `Due Soon`, `Attention`), with one-tap Done / +7d Snooze / Open, Admin quiet-hours awareness (`Asia/Kolkata`), and Level 2 lock handling.
