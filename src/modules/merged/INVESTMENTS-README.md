# Investments Module (`investments`)

**Access Level:** Level 2 (`sensitive = true` — 5-minute idle lock)  
**Canonical Route:** `/personal/money/investments`  
**Legacy Routes (1-Hop 301):** `/personal/fd-sip-ladder`, `/personal/money/fd-sip-ladder`, `/personal/portfolio-tracker`, `/personal/money/portfolio`  
**Alias Module IDs:** `fd-sip-ladder`, `portfolio-tracker`

## Data Model & Tables
- **`investment_accounts`** (Postgres via `/api/investments`): Unified holding table covering `fd`, `rd`, `sip`, `bond`, `mutual_fund`, `equity`, `gold`, `epf_ppf`, `debt`, and `cash`, with `institution`, `folio_or_symbol` (AMFI code/ticker), `principal_or_invested`, `current_value`, `monthly_installment`, `units`, `nav`, `interest_rate`, `compounding`, `start_date`, `maturity_date`, `tenure_months`, `step_up_percent`, `tds_applicable`, `senior_citizen`, `asset_class`, `years_held`, `nav_entries`, and `goal_id`.
- **`investment_goals`** (Postgres via `/api/investment-goals`): Target corpus, allocated amount, target date, expected annual return %, priority, and linked holdings.
- **One-release read-only legacy tables:** `fd_sip_instruments` and `portfolio_holdings` (frozen via `enforce_legacy_table_readonly()` after backfill in migrations `0024` and `0028`).

## Tabs & Capabilities
1. **FDs & RDs (`?tab=fds-rds`):** Post-TDS compounding projections, 12-month liquidity ladder & gap detector (`buildLadderGapView`), and goal linking.
2. **SIPs (`?tab=sips`):** Annual step-up SIP projection + manual NAV ledger computing exact Decimal **XIRR** (`calculateSipXirrFromNavs`).
3. **Mutual Funds (`?tab=mutual-funds`):** Live 6-digit AMFI NAV sync (`/api/portfolio-nav`), manual NAV edits, CAGR, asset-class allocation chart, and target drift rebalancing (`evaluatePortfolioDecimal`).
4. **Goals (`?tab=goals`):** Auto-aggregates linked holdings with target date & assumed return % to calculate funding progress, projected shortfall, and **Required Monthly SIP** (`calculateGoalSipRequirementDecimal`).
5. **Overview (`?tab=overview`):** Combined Net Worth export total (read live by `/personal/money/net-worth`), allocation breakdown, SIP XIRR benchmark, and upcoming 90-day maturities.

## Reminders & Alerts
- Shared cron worker (`src/lib/outbox-worker.ts`) and Dashboard Needs Attention trigger alerts at **30 days** and **7 days** before `maturity_date` on active `investment_accounts`.
