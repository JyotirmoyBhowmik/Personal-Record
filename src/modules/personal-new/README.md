# Personal Modules (India-Only, INR)

This package implements the eight core India-focused Personal modules (plus `Calendar & Reminders`) backed by PostgreSQL / Neon migrations (`0026_new_personal_modules.sql` + `0040_personal_modules_full.sql`), Zod validation, server-side search, `ReminderSource` integrations, and Level 2 sensitive unlock + client-side AES-256-GCM encryption where noted.

## Modules Overview

| Module | Access Level | Client Field Encryption | Key Capabilities |
| --- | --- | --- | --- |
| **Insurance** (`/personal/money/insurance`) | Level 2 | Policy number (AES-256-GCM; masked suffix stored) | Policy types (`life`, `term`, `health`, `motor`, `home`, `travel`, `other`), sum assured, premium frequency & annualised total, 60/30/7-day renewal alerts, nominee, agent contact, linked Vault docs, claims log, India cover-gap checklist. |
| **Loans & Lending** (`/personal/money/loans`) | Level 2 | — | Bank loans & personal money lent/borrowed, reducing-balance EMI & amortization schedule, prepayment interest-saved calculator (`reduce_tenure` vs `reduce_emi`), EMI reminders, **LoanJB & Udhaar JSON/CSV importer** (`/api/loans/import`) with field mapping, preview, and `external_ref` deduplication. |
| **Net Worth** (`/personal/money/net-worth`) | Level 2 | — | Live server-computed Assets (`Investments` + `Assets & Items` + manual Bank/Gold/Property) minus Liabilities (`Loans` + `Credit Card Dues` + manual) via `/api/net-worth/live`, monthly snapshots table, Recharts trend & allocation charts, and automatic monthly snapshot capture inside the daily cron job (`/api/cron/daily` & `/api/cron/net-worth-snapshot`). |
| **Income & Payslips** (`/personal/money/income`) | Level 2 | Attached payslip files (AES-256-GCM before upload) | Monthly payslips (gross, basic, HRA, allowances, bonus, LTA, EPF, TDS, net), FY year-to-date summary with **1-click fill into Tax & TDS** (`/api/module-state/tax-tds`), other income ledger, and Form 16 / 26AS / AIS checklist. |
| **Vehicles** (`/personal/home-things/vehicles`) | Level 2 | Registration number (AES-256-GCM; masked suffix stored) | Garage inventory, service history with next-service reminders, insurance & PUC expiry reminders, fuel/EV charge logs, FASTag toll & recharge logs (`/api/vehicle-fastag-logs`), all-in & fuel cost per km, and linked Vault documents. |
| **Health** (`/personal/vault-health/health`) | Level 2 | Clinical notes, allergies, conditions, dosages, visit summaries, doctor phone/address | **Records only — strictly zero medical analysis or advice.** Family members, visits, prescriptions & medicine schedules with reminders, lab reports (numeric values over time with simple charts), vaccinations (`/api/health-vaccinations`), and doctor contacts (`/api/health-doctors`). |
| **Travel** (`/personal/life/travel`) | Level 2 | — | Trips, itinerary & bookings, linked Vault documents with **warning if any linked document expires on or before return date** (and 180-day passport validity warning), **weather-free packing list generated from Wardrobe**, and total trip expense calculation. |
| **People & Occasions** (`/personal/life/people`) | Level 1 | — | Birthdays & anniversaries, gift ideas & structured gift history, **7-day & 1-day ahead reminders**, and direct linkage to **Vault Contacts** (`/api/vault-contacts`). |

## Security & Privacy Notes

- All Level 2 routes enforce session + Level 2 sensitive unlock server-side (`requireApiAccess({ level: 2 })`) and never mirror sensitive records into browser IndexedDB / localStorage.
- Browser field & attachment encryption uses Web Crypto PBKDF2-SHA256 (310,000 iterations) + AES-256-GCM (`src/lib/crypto.ts`). Passphrases live exclusively in React component memory and are never transmitted to the server or persisted to disk.
- Every mutating endpoint enforces CSRF origin checks and records structured events in `audit_log`.
