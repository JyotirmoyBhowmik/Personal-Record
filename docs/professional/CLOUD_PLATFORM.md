# Professional Modules — Cloud & Platform (Modules 7–10)

This group delivers four Postgres-backed Cloud & Platform operations modules with in-browser config parsing, zero-trust machine ingest webhooks, and automated daily alerting via `notifications_outbox`.

## 1. IaC Drift & Cost Guard (`/professional/iac-drift-cost`)
- **Database Table:** `iac_resources` (extended in `db/migrations/0013_professional_cloud_platform_ext.sql` with `meta jsonb`).
- **In-Browser Parsers (`src/lib/engines/iacDriftEngine.ts`):**
  - Terraform `terraform.tfstate` (v4 JSON)
  - Terraform `terraform show -json` plan (`planned_values` / `resource_changes`)
  - Terraform HCL & Azure Bicep source blocks
  - Azure Resource Graph JSON (`{ data: [...] }`)
  - AWS EC2 / EBS / Elastic IP / ELB / Snapshot / AWS Config JSON
- **FinOps Cost Heuristics:** Uses live `cloudPricing` from `GET /api/reference-data` (Admin → Reference Data) to compute monthly USD and INR savings for SKU drift, unattached disks/volumes, unassociated Public/Elastic IPs, stale snapshots (>90d), idle VMs (<5% CPU), and idle load balancers.
- **Privacy Guarantee:** Raw IaC files and live cloud exports are parsed entirely in the browser and never sent to the server unless you save normalized findings.

## 2. Runbook Assistant (`/professional/runbook-assistant`)
- **Database Table:** `sre_runbooks` (extended with `last_reviewed_at`, `versions jsonb`, `meta jsonb`, and `pg_trgm` GIN indexes alongside full-text `search_vector`).
- **Engine (`src/lib/engines/runbookEngine.ts`):**
  - Typo-tolerant trigram + token symptom search (`searchRunbooksBySymptom`).
  - Automatic version snapshots on every edit with line-by-line diff (`computeLineDiff`) and one-click restore.
  - 180-day review freshness tracking (`getRunbookReviewStatus`) and daily outbox reminder alerts.
  - Optional AI Runbook / Post-Incident Report (PIR) structuring via `/api/ai` (`task: 'runbook'`) with local redaction of IPs, emails, tokens, and keys enabled by default.

## 3. DR Readiness Dashboard (`/professional/dr-readiness`)
- **Database Table:** `dr_services` (extended with `ingest_token_hash` and `meta jsonb`).
- **Explainable Weighted Score (`src/lib/engines/drReadinessEngine.ts`):**
  - **RTO Compliance (30 pts)** + **RPO Compliance (25 pts)** + **Failover Drill Recency (20 pts)** + **Backup Verification (15 pts)** + **Runbook & Webhook Automation (10 pts)**.
  - Displays a full per-factor breakdown in the UI, a Drill Calendar view, and Markdown/Print-PDF executive reports.
- **Automated Machine Ingest (`POST /api/ingest/dr` or `/api/ingest/dr-readiness`):**
  - Mint per-app tokens via `POST /api/ingest-token` (behind site session). Only the SHA-256 hash (`sha256$<hex>`) is stored in `dr_services.ingest_token_hash` and never returned by CRUD APIs.
  - Gated by Admin `security.exception_ingest_enabled`, per-IP + per-token rate limiting, timing-safe hash comparison, Zod validation, and `audit_log` recording.

## 4. Homelab Dashboard (`/professional/homelab-dashboard`)
- **Database Table:** `homelab_nodes` (extended with `ingest_token_hash`, `last_heartbeat_at`, `public_check_url`, and `meta jsonb`).
- **Engine (`src/lib/engines/homelabEngine.ts`):**
  - Live CPU, RAM, Storage, and INR electricity cost calculation.
  - Rolling 30-day uptime percentage (`computeRollingUptimePct`), missed-heartbeat detection (>15 min), and automatic incident open/resolve tracking.
  - Downloadable zero-dependency Bash (`homelab-heartbeat.sh`) and Python (`homelab-heartbeat.py`) cron push agents targeting `POST /api/ingest/homelab` so no inbound LAN ports need to be exposed.
- **Optional Public HTTP Cron Check (`/api/cron/homelab-check`):**
  - Protected by `CRON_SECRET` and strict SSRF DNS/IP validation (`assertPublicHostname`) before issuing 5-second bounded HTTP checks (`redirect: 'manual'`).

## Alerts & Reminders (`src/lib/outbox-worker.ts`)
`runDailyAlertScanAndDigest()` scans and queues reminders for:
1. Breached or overdue DR drills (`dr_services`).
2. Active runbooks not reviewed in >180 days (`sre_runbooks`).
3. Offline homelab nodes or missed push heartbeats (`homelab_nodes`).
