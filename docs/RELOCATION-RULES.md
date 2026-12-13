# Relocation Module Rules (`docs/RELOCATION-RULES.md`)

This document defines the scope, safety guardrails, access controls, data minimisation rules, phase architecture, and anchor-date contract for the **Life Events -> Relocation** module in **Personal-Record**.

---

## 1. Scope & Geographic Boundary

- **India Only, Location-Neutral:** Origin and destination locations are entered as free-text **City** paired with a **State / Union Territory** chosen from the official 28 States + 8 Union Territories of India list.
- **No Cross-Border Features:** Visas, work permits, forex/LRS, FEMA non-resident taxation, international shipping, and foreign social security are explicitly out of scope.
- **Module Placement:**
  - Group: `life-events` (**Life Events**, `/personal/life-events`, Personal section)
  - Canonical Route: `/personal/life-events/relocation`
  - Legacy One-Hop Redirect: `/personal/relocation` -> `/personal/life-events/relocation`
  - Alias IDs: `relocation`, `relocation-planner`, `move-planner`, `relocation-plans`, `relocation-tasks`, `relocation-costs`, `relocation-templates`

---

## 2. Safety & Guidance Wording (Not Legal or Tax Advice)

- Every workspace banner, wizard screen, and task detail view MUST clearly state:
  > **Guidance only — not legal, HR, or tax advice.** Rules, statutory limits, and deadlines are loaded from versioned reference templates (`relocation_templates`) with their source and `last_verified` date. Verify current employer policy and official government portals before acting.
- **No Hard-Coded Rules or Deadlines:** Statutory thresholds (e.g., EPF transfer windows, HRA exemption rules, RTO re-registration windows, notice periods, GST/TDS treatment) MUST reside in versioned `relocation_templates` rows with `source`, `version`, and `last_verified` — never hard-coded as static prose in UI components.
- **Verified Official Links Only:** Task detail views may display `official_link` **only when `link_verified === true`**. Unverified links are never rendered as clickable links.

---

## 3. Access Levels & Security Posture

Following `docs/MERGE-RULES.md`:

- **Level 2 Sensitive by Default (`sensitive: true`):**
  - Relocation plans store employment settlement details, pay/reimbursement claims, housing agreements, landlord terms, and KYC address-update checklists.
  - All API routes (`/api/relocation`, `/api/relocation-plans`, `/api/relocation-templates`, `/api/relocation-tasks`, `/api/relocation-costs`) enforce Level 1 site session + Level 2 sensitive unlock (5-minute idle window), CSRF double-submit verification on mutations, database rate limiting, Zod validation, and `audit_log` entries.
  - Level 3 Admin elevation is required for `/api/*/export` bulk exports and full encrypted backups.
- **No Local Plaintext Storage:** Relocation records MUST NOT be cached in browser IndexedDB (`db.*`), `localStorage`, or `sessionStorage`.

---

## 4. Data Minimisation Rules

- **Last 4 Digits Only for IDs:** Any ID number recorded in relocation notes, task metadata, or cost references (Aadhaar, PAN, UAN, Passport, Voter ID, Driving Licence, Bank Account, Policy Number) MUST be minimised to **last 4 digits only** (e.g., `XXXX-1234`). Full raw ID numbers are rejected or redacted on write.
- **Vault-Linked Documents Only:** Agreements (offer letter, relieving letter, rent agreement, Form 16, NOC, moving receipts, insurance policies) live encrypted inside **Vault** (`/personal/vault-health/vault`) and are referenced from `relocation_tasks.evidence_links` or `relocation_costs.receipt_ref` by record ID/link — **never duplicated or stored raw** inside relocation tables.

---

## 5. Canonical Phases (Fixed Order 0–8)

| Phase | Title | Focus |
| :---: | :--- | :--- |
| **0** | Decide and negotiate | Offer comparison, relocation policy negotiation, budget envelope, household alignment |
| **1** | Notice and handover | Formal resignation/transfer notice, KT plan, asset return, relieving letter prep |
| **2** | Housing (exit old home, find new) | Landlord notice, deposit recovery, society NOC, destination shortlisting & rent agreement |
| **3** | Money and legal (F&F, PF, tax, insurance) | Full & Final settlement, EPF/UAN transfer, Form 12B/16, HRA receipts, insurance continuity |
| **4** | Move logistics | Packers & movers quotes, transit insurance, vehicle transport/NOC, declutter & inventory |
| **5** | Travel and temporary stay | Travel bookings, transit bag/documents, interim accommodation, pet/elder travel comfort |
| **6** | Arrival and setup | Society onboarding, utilities/broadband/gas/water, domestic help, local clinics/schools |
| **7** | Joining and access | Day-1 onboarding, payroll/bank/tax declarations, corporate ID/laptop, reimbursement claims |
| **8** | Settle in (30, 60, 90 days) | Aadhaar/bank/insurance address updates, RTO/FASTag updates, 30/60/90-day settlement audit |

---

## 6. Anchor Dates & Recompute Contract

Every relocation plan tracks seven optional anchor dates (ISO `YYYY-MM-DD`, nullable when not yet known):

1. `decision_on` — Date the move/offer decision is finalised
2. `notice_given_on` — Date resignation or transfer notice is submitted
3. `last_working_day` — Final working day at the outgoing employer/office
4. `relieving_date` — Formal relieving/exit documentation date
5. `move_out_date` — Date household vacates the origin home
6. `move_in_date` — Date household moves into the destination home
7. `joining_date` — Start date at the destination office/employer

**Recompute Rules:**
- Each task inherits `due_anchor` and `due_offset_days` (negative = before anchor, positive = after anchor).
- If the referenced anchor date is unknown (`null`), `due_date` stays `null` (shown as "Pending anchor").
- When any anchor date changes on a plan:
  1. Only tasks **not yet started** (`status === 'todo'`) are eligible for date recalculation. Tasks in `doing`, `blocked`, `done`, or `skipped` keep their existing dates.
  2. The server computes a **before-and-after diff** of every affected task and presents it to the user.
  3. Dates are persisted **only after explicit user confirmation**.

---

## 7. Dependencies & Override Guard

- Tasks can declare `depends_on` (UUID array referencing sibling tasks in the same plan).
- Cycles are strictly prohibited (`detectDependencyCycles` rejects circular edges on creation and update).
- A task **cannot** move to `status = 'doing'` while any upstream dependency is open (`status` not in `done`, `skipped`) **unless** the user provides an explicit non-empty `override_reason`, which is persisted on the task and recorded in the audit log.

---

## 8. Readiness Score Formula

Each phase's readiness score is transparent and explained inline:

- **Completion %:** `round(((done + skipped) / total) * 100)` (or `100%` if a phase has 0 applicable tasks).
- **What counts:** Tasks marked `done` or `skipped` count toward phase completion; `blocked` tasks and overdue `high`-risk open tasks are flagged separately so a high percentage never hides critical blockers.

---

## 9. Exit & Settlement Tab Rules (Level 2 Sensitive)

- **Access Control:** `/api/relocation/exit` and all exit/handover/F&F tables (`relocation_exit_plans`, `relocation_handover_items`, `relocation_fnf_items`) require Level 1 authentication, Level 2 sensitive unlock (5-minute idle lock), and CSRF double-submit verification on writes.
- **Statutory Reference Data (Never Hard-Coded):** Both F&F clocks (Code on Wages Section 17(2) 2 working days; Gratuity 30 calendar days), Gratuity formula constants (`15/26`, ₹20L cap, 6-month rounding rule, 5-year regular / 1-year fixed-term eligibility), Leave Encashment divisors (`26` or `30`), Form 16 / Form 12B labels (including Income-tax Act, 2025 verification notices), and EPFO Form 13 notes are loaded from `ReferenceDataConfig.exitSettlement` and flagged **Verify**.
- **Decimal Precision:** All financial calculators (Gratuity, Leave Encashment, Notice Shortfall, Pro-Rata Salary, Pro-Rata Variable, Relocation Clawback, and F&F Statement Reconciliation) use `Decimal.js` arithmetic with half-up rounding to paise (`0.01`).
- **Escalation Drafts & AI Redaction:** Escalation helpers produce editable drafts only (never auto-sent). Optional AI polish calls `/api/ai` with PII redaction enabled per Admin AI Governance.
- **Data Minimisation:** UAN, PAN, Aadhaar, policy numbers, and claim references store **last 4 digits only** (`XXXX-1234`); F&F statements, relieving letters, and Form 16 live as encrypted Vault documents or encrypted Level-2 attachments, never duplicated as plaintext.

---

## 10. Role & Pay Tab Rules (Level 2 Sensitive)

- **Access Control:** `/api/relocation/role-pay` and its tables (`relocation_role_pay_plans`, `relocation_benefits`) enforce Level 1 authentication, Level 2 sensitive unlock (5-minute idle lock), CSRF double-submit verification on writes, Zod schema validation, and `audit_log` entries.
- **Tax & TDS Engine Integration (FY 2026-27 / Income-tax Act, 2025):** Offer & transfer in-hand estimates for both Old and New regimes call the central Tax & TDS calculation engine (`calculateIndiaTaxFull`) using versioned `ReferenceDataConfig` slabs, rebates, standard deductions, and form names—never hard-coded rates. Every figure displays source, last-verified date, and a **Verify** badge.
- **HRA 8-City Classification & Landlord Disclosure:** HRA city rates (eight 50% metro cities effective 1 April 2026: Delhi, Mumbai, Kolkata, Chennai, Bengaluru, Hyderabad, Pune, Ahmedabad; all other cities 40%) are loaded from `ReferenceDataConfig.hraCityClassification` (flagged **Verify**). Landlord PAN (when annual rent exceeds ₹1,00,000) is minimised strictly to **last 4 digits only** (`XXXX-1234`); landlord relationship disclosure is captured as required under updated Income-tax rules.
- **State Professional Tax & LWF:** State-level payroll deductions are loaded from `ReferenceDataConfig.statePayrollDeductions` (flagged **Verify**) rather than hard-coded in components.
- **Relocation Benefits Taxability Guardrail:** Employer relocation benefits (lump sum, household shipment, temporary stay, travel, house-hunting, brokerage, deposit advance, school support, tax gross-up) record taxability **strictly as a free-text note ("Ask payroll")** and **never** compute taxability automatically. Syncing a benefit to `relocation_costs` preserves `who_pays` and `reimbursable`.
- **Salary Transition Minimisation:** New salary bank account numbers are stored strictly as **last 4 digits only** (`XXXX-1234`), and full raw PAN/Aadhaar/UAN strings are rejected in free-text fields.

---

## 11. Housing Tab Rules (Level 2 Sensitive)

- **Access Control:** `/api/relocation/housing` and its tables (`relocation_housing_plans`, `relocation_housing_listings`) enforce Level 1 site authentication, Level 2 sensitive unlock (5-minute idle lock), CSRF double-submit verification on writes, Zod validation, and `audit_log` entries.
- **State Stamp Duty & Registration Reference Data (Never Hard-Coded):** Stamp duty rates, registration fees, e-stamp portals, 11-month tenancy rules, and police verification mandates are loaded from `ReferenceDataConfig.stateStampDutyRegistration` with source, `last_verified` date, and a **Verify** badge. Guidance only — not legal or property advice.
- **Data Minimisation & Vault-First Media:** Landlord PAN (when annual rent exceeds ₹1,00,000) is minimised strictly to **last 4 digits only** (`XXXX-1234`), with landlord relationship disclosed per updated Income-tax rules. Signed agreements, move-in/handover photos, and inventory videos live encrypted in **Vault** or **Assets & Items** and are linked by reference ID — never copied raw into relocation tables. Broker/owner contacts link to **Vault Contacts** (`vault_contacts`).
- **Neutral Framing & Manual Commute:** Tenant restriction notes on listings are captured neutrally as plain-text landlord/society terms. Office commute minutes and travel mode are entered manually (no third-party maps or tracking API).
- **Cross-Module Integrations:**
  - **Net Worth Receivable:** Old Home security deposit refunds feed **Net Worth** (`net_worth_manual_accounts`, `bucket = 'asset'`, `category = 'receivable'`) for the outstanding net expected refund, automatically zeroing out once marked `received`.
  - **Bills & Utilities:** Old Home utility closure checklists link directly to **Bills** (`/personal/money/bills`).
  - **Role & Pay Budget Meter:** New Home Search budget meter incorporates monthly net in-hand income and monthly HRA tax savings from the plan's **Role & Pay** calculation.
  - **Calendar & Level-2 Redacted Reminders:** Property visits schedule directly into `calendar_events`, and the `relocation-housing` reminder source emits alerts for landlord notice deadlines, deposit refund expected dates, scheduled visits, and agreement milestones — redacting titles and financial amounts whenever Level 2 is locked.

---

## 12. Move & Transport Tab Rules (Level 2 Sensitive)

- **Access Control:** `/api/relocation/move-transport` and its tables (`relocation_move_plans`, `relocation_move_items`, `relocation_packing_boxes`, `relocation_mover_quotes`) enforce Level 1 authentication, Level 2 sensitive unlock (5-minute idle lock), CSRF double-submit verification on writes, Zod schema validation, and `audit_log` entries.
- **Move vs. Sell vs. Buy New Formula (Decimal.js):** Move cost is estimated from item volume (`boxes` or `cft`) multiplied by the user's configured per-volume rate (unless overridden per item). The recommendation rule suggests **Move** when `(replacement_cost - resale_estimate) > (move_cost * recommendation_factor)` with plain-language reasoning shown per item and full manual override support.
- **Cross-Module Inventory & Shopping Hand-Off:** Items can be pulled directly from **Assets & Items** (`asset_items`), **Wardrobe** (`wardrobe_items`), and **Kitchen** (`kitchen_items`). Items marked **Buy new at destination** hand off cleanly to **Shopping** via `addToShopping()` (`source: 'relocation-move'`).
- **IT & Network Gear, Vehicles, Travel & Vault Links:** IT/network plans link to **Homelab** (`/professional/cloud-platform/homelab-dashboard`) and **IPAM & VLAN** (`/professional/network-security/ipam-vlan`). Transport plans link to **Travel** (`/personal/plan-learn/travel`) and **Vehicles** (`/personal/home-things/vehicles`). Mover agreements, transit insurance policies, vehicle documents, pre-packing valuable photos, and damage claim photos live encrypted in **Vault** / **Assets** by reference ID — never duplicated raw. Policy numbers and registration/ID strings follow last-4-digit data minimisation.
- **Temporary Stay Timeline & Cost Feeds:** The old-home exit → temporary stay → new-home move-in timeline detects date **gaps** (unhoused nights) and **overlaps** (double-paying nights) and computes their explicit extra cost. All mover, packing, transport (people, vehicle, pets), temporary stay, and transit insurance costs feed `relocation_costs` idempotently with employer reimbursement linkage.
- **Level-2 Redacted Reminders:** The `relocation-move` reminder source emits alerts for packing milestones, mover survey/pickup/delivery dates, travel dates, temporary stay checkout dates, and transit insurance claim deadlines — redacting titles and amounts whenever Level 2 is locked.

---

## 13. Settle-in Tab Rules (Level 2 Sensitive)

- **Access Control:** `/api/relocation/settle-in` and its tables (`relocation_settle_in_plans`, `relocation_kyc_entries`) enforce Level 1 authentication, Level 2 sensitive unlock (5-minute idle lock), CSRF double-submit verification on writes, Zod schema validation, and `audit_log` entries.
- **Address & KYC Register & Auto-Task Preview:** Each relocation plan seeds a ~45-entry India Address & KYC register across Identity, Banking & Cards, Insurance, Investments & Retirement, Vehicles & Driving, Tax & Employer, Utilities & Telecom, Digital & Delivery, Family & Community, and Tell People. Auto-creating tasks from existing app records (`insurance_policies`, `credit_cards`, `vehicles`, `investment_accounts`, `subscriptions`) **always previews** candidates before writing to `relocation_tasks` and deduplicates idempotently via `meta.autoSourceKey`.
- **Data Minimisation:** KYC entries store reference numbers strictly as **last 4 digits only** (`XXXX-1234`); raw PAN, Aadhaar, UAN, or full card/account numbers are rejected. Address proofs and updated documents remain encrypted in **Vault** and are linked by reference, never copied raw.
- **Utilities, Home Network & Local Life Integrations:**
  - Utilities & Services setup can idempotently create recurring entries in **Bills / Subscriptions** (`subscriptions`), meter stubs in **Utility Meters** (`utility_meter_readings`), a new LPG cylinder record in **Kitchen** (`kitchen_lpg_logs`), and appliance installation tasks in `relocation_tasks`.
  - Home Network Plan links to **IPAM & VLAN** (`/professional/network-security/ipam-vlan`), pulls live devices from **Assets & Items** (`asset_items` where `is_device = true`), and enforces router/Wi-Fi security hygiene (never storing plaintext Wi-Fi or router passwords).
  - Local Life links survival phrase decks to **Learn** (`learn_custom_decks` / `learn_custom_cards` → `/personal/plan-learn/learn`), links doctors & medical transfer to **Health** (`health_doctors` → `/personal/vault-health/health`), and loads state local rules (police verification, civic/society, RTO 12-month rule) from `ReferenceDataConfig.stateLocalRules` flagged **Verify** with source and `lastVerified`.
- **Level-2 Redacted Reminders:** The `relocation-settle-in` reminder source surfaces KYC/address update deadlines, utility start dates, and school TC/admission deadlines — redacting titles and amounts whenever Level 2 is locked.

---

## 14. Joining & Access Tab Rules (Level 2 Sensitive)

- **Access Control:** `/api/relocation/joining` and its tables (`relocation_joining_plans`, `relocation_access_requests`) enforce Level 1 authentication, Level 2 sensitive unlock (5-minute idle lock), CSRF double-submit verification on writes, Zod schema validation, and `audit_log` entries.
- **Before Joining, BGV & Day 1 / Week 1 Hygiene:** HR submission documents link to encrypted **Vault** records rather than storing raw document copies; UAN and salary bank account numbers are minimised strictly to **last 4 digits only** (`XXXX-1234`). Day 1 & Week 1 onboarding explicitly highlights MFA setup on the new phone first, dependant insurance enrolment cut-off deadlines, and work/personal account separation (no password reuse, company password manager only).
- **Access Request SLA & Overdue Escalation:** Every access request computes its SLA due date (`requested_on + sla_days`, or explicit override) and automatically detects overdue open requests (`requested` / `approved` / `blocked` past SLA due date) to surface escalation actions and Level-2 reminders.
- **IT Roles & Cross-Module Links:** Privileged access workflows link to **Operations** (`/professional/cloud-platform/operations`) for change plans and runbooks and **Knowledge Base** (`/professional/productivity-knowledge/knowledge-base`) for environment notes. The **30-60-90 Plan** links to **Work Journal** (`/professional/productivity-knowledge/work-journal`) with one-click check-in logging into `work_journal_entries`.
- **Level-2 Redacted Reminders:** The `relocation-joining` reminder source surfaces BGV target dates, insurance enrolment cut-offs, access request SLA deadlines and overdue escalation alerts, and 30-60-90 check-in dates — redacting titles whenever Level 2 is locked.

---

## 15. Platform Wiring, Automations, Budget Cash-Flow & Binder Export (Level 2)

- **Toggleable, Preview-First, Non-Destructive Automations:** Every cross-module automation (`/api/relocation/integrations`) has a persistent ON/OFF toggle (`relocation_plans.automation_toggles`), always previews exact creates/updates vs skipped existing rows before execution, and **never overwrites existing records** in Vault, Assets, Wardrobe, Kitchen, Shopping, Bills, Tax, Money, Vehicles, Health, Travel, People & Occasions, Contacts, or Professional modules.
- **Platform Hooks:**
  - **ReminderSource `"relocation"`:** Aggregates task due dates, notice and last-working-day dates, move day, joining date, and reimbursable claim deadlines alongside the specialized relocation sub-sources (both F&F clocks, deposit refunds, temp-stay checkout, insurance enrolment, access SLAs), redacting titles and amounts whenever Level 2 is locked.
  - **Needs Attention v2:** Surfaces blocked relocation tasks, overdue reimbursement claims, missed F&F statutory clocks, and unhoused gaps in the housing timeline (Level-2 redacted when locked).
  - **Dashboard Widget `"Relocation countdown"`:** Shows days to last working day, move day, joining day, next 5 tasks, and cost versus budget (strictly hidden behind a Level-2 lock notice when locked).
  - **Quick Capture:** Deterministic rules (`"last day 31 Jan"`, `"deposit 60000"`, `"mover quote 28000 Acme"`, `"joining 2 Mar"`) preview exact record changes before committing through `/api/relocation/quick-capture`.
  - **Global Search, Tags & `record_links`:** Indexes all relocation entities (Level-2 gated) and links tasks cleanly to Documents, Contacts, Assets, Insurance, Vehicles, Bills, Trips, Loans, and Subscriptions.
- **Budget, Cash-Flow & Liquidity Warning:** Uses `Decimal.js` across 9 canonical categories (`exit`, `deposits_brokerage`, `rent_overlap`, `movers`, `travel`, `temporary_stay`, `setup_purchases`, `fees`, `other`) plus editable `contingency_pct`, builds a monthly cash-flow timeline (deposits out, rent/moving out, deposit refund in, reimbursement in), computes **Money needed before the first salary**, and warns if it exceeds liquid assets from Net Worth. CSV export neutralizes spreadsheet formula injection.
- **Encrypted Binder Export & Print View:** `/api/relocation/binder` generates a passphrase-encrypted ZIP (`AES-256-GCM` + `PBKDF2-SHA256` 310,000 iterations; passphrase entered at export time and never stored) plus a clean print view containing timeline, contacts, checklists, F&F statement, agreements list (Vault references only), and address-update status (last-4 digits only). Every export is recorded in `audit_log`.



