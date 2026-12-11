# Professional Modules (`src/modules/professional-new/` + `SharedClientsWorkspace` + `IacFinopsWorkspace`)

This suite implements the eight full Professional modules backed by PostgreSQL / Neon migrations (`0027_new_professional_modules.sql` + `0041_professional_modules_full.sql`), Zod validation, server-side search, `ReminderSource` integrations, and Level 2 sensitive unlock + client-side AES-256-GCM encryption where noted.

## Modules & Capabilities

1. **IPAM & VLAN Planner (`/professional/network-security/ipam-vlan`, Level 2)**
   - Tables: `ipam_sites`, `ipam_supernets`, `ipam_vlans`, `ipam_subnets`, `ipam_allocations`.
   - Features: IPv4 CIDR validation & overlap detection, supernet containment checks, DHCP start/end range validation, Free Space Finder (carve non-overlapping `/22`–`/30` subnets from supernets or find free static IPs), live network device import from `asset_items` & `homelab_nodes`, and CSV / Markdown exports.
2. **Risk & Compliance (`/professional/network-security/risk-compliance`, Level 2)**
   - Tables: `risk_register_items`, `compliance_controls`, `compliance_reference_controls` (seeded idempotently with 24 ISO 27001:2022 Annex A controls and 18 CIS Controls v8).
   - Endpoints: `GET /api/compliance/reference-controls` (Level 2).
   - Features: Interactive 5×5 risk matrix, multi-control mapping, overdue review alerts via `risk-overdue` reminder source, 1-click finding creation from Config Analyzer reviews & failed DR tests, CSV & standalone PDF exports.
3. **Knowledge Base (`/professional/productivity-knowledge/knowledge-base`, Level 1)**
   - Tables: `kb_articles` (Postgres generated `tsvector` + GIN index), `kb_article_versions`.
   - Endpoints: `GET /api/kb/search` (`websearch_to_tsquery` + `ts_rank` + `ts_headline`), `POST /api/kb/search` (atomic version snapshot).
   - Features: HLD, LLD, ADR, and PIR Markdown templates, strictly sanitised React-SVG Mermaid diagram rendering (via `dagre`, zero raw HTML injection), revision history with 1-click restore, and links to Runbooks & Assets.
4. **Certifications & CPE (`/professional/productivity-knowledge/certifications-cpe`, Level 1 + Browser AES-256-GCM Credential ID)**
   - Tables: `certifications_held`, `cert_cpe_entries`.
   - Features: Browser AES-256-GCM encrypted credential IDs (masked suffix only in plaintext), CPE progress bars, renewal costs & reminders (`cert-renewals`), and links to Learn study decks (`learn_custom_decks`).
5. **Work Journal (`/professional/productivity-knowledge/work-journal`, Level 1)**
   - Table: `work_journal_entries` (daily/weekly/win/ADR/incident/1:1 + structured outcomes, metrics, incidents).
   - Features: Top Quick Capture bar, deterministic Appraisal Review Pack generator (Markdown export), and optional AI summary via `/api/ai` with client-side redaction of emails, IPs, phones, PAN/IDs, JWTs, and secrets.
6. **Clients & Projects (`/professional/business/clients-projects`, Level 1 — in `SharedClientsWorkspace.tsx`)**
   - Tables: `business_clients` (shared directory), `business_projects`, `project_time_entries`, `gst_invoices`.
   - Endpoints: `POST /api/projects/create-invoice` (atomic draft GST invoice creation from unbilled time entries).
   - Features: Shared clients/suppliers directory with merge review, hourly/fixed/retainer projects, live start/stop timer + manual entries, billable summary, and 1-click GST Invoice creation.
7. **Business Expenses (`/professional/business/business-expenses`, Level 2 + Browser AES-256-GCM Receipts)**
   - Table: `business_expenses` + encrypted `/api/attachments`.
   - Features: GST amount & ITC eligibility tracking, browser-encrypted receipt attachments, monthly & Indian Financial Year (Apr–Mar) summaries with Recharts visualization, and accountant-ready formula-sanitized CSV export.
8. **FinOps Budgets (`/professional/cloud-platform/iac-drift-cost?tab=budgets`, Level 1 — in `IacFinopsWorkspace.tsx`)**
   - Table: `finops_budgets`.
   - Endpoints: `POST /api/finops/import-costs` (CSV/JSON cost export ingestion + simple run-rate EOM forecast).
   - Features: Monthly budgets per cloud account/tag, actual vs forecast vs limit charts, and threshold/breach alerts integrated into the Reminder Engine (`finops-budgets`).
