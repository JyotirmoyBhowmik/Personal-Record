# Operations Hub (Merge B)

Unifies **Runbook Assistant**, **Network Change Planner**, and **DR Readiness** into one `operations` module with three tabs: **Runbooks**, **Change Plans**, and **DR Tests**.

- **Common Governance Fields:** All three backing tables (`sre_runbooks`, `network_changes`, `dr_services`) expose `owner`, `systems`, `review_date`, `evidence_links`, and `status`.
- **Change Plan <-> Runbook Linking:** Change Plans can link one or more Runbooks as **Pre-Change** (`pre_runbook_ids`) and **Post-Change** (`post_runbook_ids`) execution steps.
- **DR Tests <-> Runbooks & Risk Register:** DR Tests can link a recovery Runbook (`runbook_id`), record **RTO & RPO achieved vs targets** (`actual_rto_minutes` / `actual_rpo_minutes`), and escalate any failed DR test directly into **Risk & Compliance** (`risk_register_items` via `/api/risk-compliance`, linked via `linked_risk_id`).
- **Backup Status Ingest Webhook Preserved:** `/api/ingest/dr` and per-service SHA-256 `ingest_token_hash` continue to work unchanged.
- **Migration (`0034_merge_operations_unified.sql`):** Adds the shared columns and foreign-key links idempotently and backfills existing rows.
- **Redirects & Aliases:** `/professional/cloud-platform/runbook-assistant`, `/professional/network-security/network-change-planner`, and `/professional/cloud-platform/dr-readiness` redirect in 1 hop to `/professional/cloud-platform/operations?tab=...`.
