# Admin Guide: Maintaining Relocation Reference Data

This guide explains how to update, verify, and audit the India relocation reference tables inside **Admin → Reference Data** (`/admin/reference-data`).

> **Scope & Disclaimer:** Personal-Record provides India domestic relocation guidance only. It is **not** legal, tax, employment, or immigration advice. Every row carries explicit verification metadata so outdated or unverified rules are clearly visible.

---

## 1. Access & Security Controls

- Editing reference data requires **Level 3 Admin elevation** (`ADMIN_PASSWORD_HASH`) at `/admin/reference-data`.
- Every save writes:
  1. An entry to `changeHistory` (timestamp, editor, summary of change).
  2. An immutable entry (`admin.reference_data_updated`) in the PostgreSQL `audit_log` table.
- **Official Domain Policy (Server-Enforced):** Any non-blank `source_url` must use `https://` and belong strictly to an official Indian government or statutory regulator domain (e.g., `*.epfindia.gov.in`, `*.uidai.gov.in`, `*.incometax.gov.in`, `*.parivahan.gov.in`, `*.passportindia.gov.in`, `*.eci.gov.in`, `*.digilocker.gov.in`, `*.indiapost.gov.in`, `*.nhai.gov.in`, `rbi.org.in`, `irdai.gov.in`, `pfrda.org.in`, `sebi.gov.in`, `labour.gov.in`, `india.gov.in`). Non-government URLs are rejected with HTTP 400.

---

## 2. The 7 Relocation Reference Tables

Open `/admin/reference-data` and scroll to **6. Relocation India Reference Tables**:

1. **Statutory Clocks** — Final wages settlement timeline (2 working days under Code on Wages, 2019 s.17(2)) and gratuity settlement timeline (30 days under Payment of Gratuity Act, 1972 s.7(3)), contrasted with typical company policy timelines.
2. **Gratuity Formula & Cap** — `15/26 × Last Drawn (Basic + DA) × Completed Years` (≥5 years continuous service), ₹20,00,000 statutory tax-exemption ceiling, and legal-entity continuity notes.
3. **HRA City Classification** — Eight 50% cities effective 1 April 2026 (`Delhi`, `Mumbai`, `Kolkata`, `Chennai`, `Bengaluru`, `Hyderabad`, `Pune`, `Ahmedabad`) plus 40% for all other Indian cities/towns.
4. **State Data (PT, Stamp Duty, Tenancy, Police Verification, Vehicle RTO)** — State-by-state notes for Professional Tax ceilings, lease stamp duty/registration thresholds, tenancy rules, police tenant verification channels, and the 12-month inter-state vehicle re-registration window.
5. **Tax Forms by Tax Year** — Form names mapped across FY 2025–26 (Income-tax Act, 1961) and FY 2026–27 (new Income-tax Act framework — Form 16, Form 12B, AIS/TIS, HRA landlord disclosure, Form 12BB).
6. **PF & UAN Transfer Steps** — Ordered EPFO steps (KYC match, Exempted Trust check, Date of Exit, Form 11 on joining, Form 13 online transfer, Passbook/EPS check).
7. **Aadhaar & KYC Update Steps** — Ordered update sequence (Aadhaar → DigiLocker → Income Tax Profile → Banks/CKYC → Insurance → Demat/MF KRA → Driving Licence/RC → Voter ID Form 8 → India Post).

---

## 3. Verification Workflow & 90-Day Stale Warnings

Every row in all 7 tables has three mandatory metadata columns:

- **`source_url`**: Paste the exact official Indian government/regulator HTTPS URL you directly visited and checked. **Never invent or guess a URL** — leave it blank (`""`) if you have not verified a direct official page.
- **`last_verified`**: ISO date (`YYYY-MM-DD`) when you last checked the rule.
- **`status`**: Set to `verified` only after checking the official source; otherwise keep `unverified`.

### Automatic 90-Day Stale Warnings
- Any row whose `last_verified` date is **more than 90 days old** (or blank) automatically triggers a **Stale (>90d)** badge in `/admin/reference-data` AND displays a stale-reference warning banner at the top of the **Relocation** workspace (`/personal/life-events/relocation`).
- **Recommended Cadence:** Review all 7 tables once every quarter (especially every April after the Union Budget / new Financial Year takes effect) and update `last_verified` only for rows you personally checked.

---

## 4. Template Library Linting

The 156-task Relocation template library (`src/lib/relocation-templates-library.ts`) is continuously validated by `src/lib/relocation-template-linter.ts` and `tests/relocation-content-library.test.ts`:
- Minimum 150 templates spanning all 9 canonical phases (`0..8`)
- Zero dependency cycles (`detectDependencyCycles`)
- Every `depends_on_keys` and `applies_if` flag verified against defined template keys and scenario schema
- Every `owner_default` and `risk_level` validated against PostgreSQL CHECK constraints
- Every non-null `official_link` validated against the official Indian government/regulator HTTPS allowlist
- Every task includes plain-language Why, Steps, Documents, Common Mistakes, "What happens if I skip this", and Ask-HR script
