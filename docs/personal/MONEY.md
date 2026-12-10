# Personal Money Modules (India / INR)

All money calculators in Personal-Record use **exact decimal arithmetic (`decimal.js`)** — zero binary floating-point rounding drift — and follow Indian tax, banking, UPI, and AMFI rules exclusively.

## Modules Covered

1. **Tax & TDS Helper** (`/personal/money/tax` · slug `tax-tds`)
   - **Database tables:** `tax_profiles`, `tax_tds_entries` (`db/migrations/0002_personal_money.sql`)
   - **Reference tables:** Reads slabs, surcharge slabs, 4% health & education cess, Section 87A rebate, and standard deduction live from Admin Reference Data via `GET /api/reference-data` (`app_settings` key `reference.data_json`). Never hardcodes rates in calculator logic. Always labeled *"Verify with the Income Tax Department"*.
   - **Features:** Financial-year selector, monthly salary breakdown (basic, HRA, special allowance, LTA, bonus, employer PF, others), 12-month TDS grid (Apr–Mar), other income (interest, rent with 30% Sec 24(a) deduction, STCG/LTCG), Old Regime deductions (80C capped ₹1.5L, 80D, 80CCD(1B) capped ₹50k, Sec 24(b) home loan interest capped ₹2L, HRA with metro flag), side-by-side Old vs New comparison, shortfall/refund estimate, Indian Advance Tax dates (15 Jun 15%, 15 Sep 45%, 15 Dec 75%, 15 Mar 100%), interactive Form 16 / 26AS / AIS reconciliation checklist, JSON & CSV export/import, and prominent estimate-only disclaimer.

2. **FD & SIP Ladder Planner** (`/personal/money/fd-sip` · slug `fd-sip-ladder`)
   - **Database table:** `fd_sip_instruments`
   - **Features:** Supports Fixed Deposits (`FD`), Recurring Deposits (`RD`), and Mutual Fund SIPs (`SIP`) with configurable compounding (`monthly`, `quarterly`, `half_yearly`, `yearly`), tenure or end date, SIP annual step-up %, and bank TDS deduction estimate (10% above ₹40k / ₹50k senior threshold).
   - **Ladder-Gap View:** 12-month maturity calendar highlighting gap months with ₹0 maturity.
   - **XIRR:** Decimal Newton-Raphson XIRR computed directly from manually entered SIP NAV points.
   - **Reminders:** 30-day and 7-day maturity alerts queued via `notifications_outbox` (`src/lib/outbox-worker.ts`).

3. **Portfolio Tracker & Rebalancer** (`/personal/money/portfolio` · slug `portfolio-tracker`)
   - **Database table:** `portfolio_holdings`
   - **Features:** Holdings across Equity, Debt, Gold, and International with optional AMFI 6-digit scheme codes, units, average buy price, NAV, unrealized P&L, absolute return %, CAGR, configurable target allocation %, drift threshold alerts, and exact Buy/Trim INR rebalancing amounts.
   - **AMFI NAV Sync:** Optional daily sync via `/api/cron/amfi-nav` (protected by `CRON_SECRET`) and manual one-click sync via `POST /api/portfolio-nav`. Falls back gracefully to manual NAV entry if `amfiindia.com` is unreachable.

4. **Credit Card Optimizer** (`/personal/money/cards` · slug `card-optimizer`)
   - **Database table:** `credit_cards`
   - **Security Rule:** Stores **LAST FOUR DIGITS ONLY** (`sanitizeLast4Digits()`). Never accepts or persists full card numbers (PAN) or CVV codes.
   - **Features:** Card register with billing/due days, annual fee & fee-waiver progress bar, reward points INR valuation, per-category reward rules with monthly caps and exclusions, and `"Which card for this spend?"` Decimal ranker.

5. **Bills, Subscriptions & Utility Meters** (`/personal/money/bills` · slugs `subscriptions`, `utility-meters`)
   - **Database tables:** `subscriptions`, `utility_meter_readings`
   - **Features:** Unified 3-tab hub (Subscriptions, Utilities & Meters, Dues Calendar). Includes Decimal annualized cost & low-use/duplicate cancel suggestions, Electricity telescopic slab-rate estimator, **>=25% usage spike alert vs trailing 6-month average**, unified Dues Calendar (Subscriptions + Utilities + Credit Cards), and an SMS/Email paste-text parser with an explicit **review step before saving**.

6. **Expense Splitter** (`/personal/money/split` · slug `expense-splitter`)
   - **Database tables:** `expense_groups`, `expense_entries`
   - **Features:** Multi-group support, member UPI IDs, **4 split modes** (`equal`, `exact`, `percent`, `shares`) in `decimal.js`, multi-currency with manual FX rate to INR, running balances, greedy minimal-transfer settlements, one-tap `"Settle Up"` records, `upi://pay?...` deep links + plain-text copy, and shareable summary export.

## API Routes & Verification
- CRUD & Import/Export: `/api/[module]/[[...rest]]` (`tax-tds`, `fd-sip-ladder`, `portfolio-tracker`, `card-optimizer`, `subscriptions`, `utility-meters`, `expense-splitter`)
- Reference Data: `GET /api/reference-data`
- AMFI NAV Sync: `POST /api/portfolio-nav` and `GET/POST /api/cron/amfi-nav`
- Automated Tests: `tests/personal-money.test.ts`
