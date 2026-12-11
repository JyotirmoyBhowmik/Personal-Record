-- =============================================================================
-- Migration 0034: Merge B — Operations Unified (Runbooks + Change Plans + DR Tests)
--
-- Aligns `sre_runbooks`, `network_changes`, and `dr_services` with shared
-- governance fields (`owner`, `systems`, `review_date`, `evidence_links`),
-- links Change Plans to pre/post Runbooks (`pre_runbook_ids`, `post_runbook_ids`),
-- links DR Tests to a Runbook (`runbook_id`), tracks explicit DR test pass/fail
-- (`test_passed`), and links failed DR tests to Risk & Compliance
-- (`linked_risk_id` -> `risk_register_items`).
-- Preserves `dr_services.ingest_token_hash` and `/api/ingest/dr` unchanged.
-- =============================================================================

-- 1. Common operational governance fields across all 3 tables
alter table sre_runbooks
  add column if not exists owner text,
  add column if not exists systems text,
  add column if not exists review_date date,
  add column if not exists evidence_links jsonb not null default '[]';

alter table network_changes
  add column if not exists owner text,
  add column if not exists systems text,
  add column if not exists review_date date,
  add column if not exists evidence_links jsonb not null default '[]',
  add column if not exists pre_runbook_ids uuid[] not null default '{}',
  add column if not exists post_runbook_ids uuid[] not null default '{}';

alter table dr_services
  add column if not exists owner text,
  add column if not exists systems text,
  add column if not exists review_date date,
  add column if not exists evidence_links jsonb not null default '[]',
  add column if not exists runbook_id uuid references sre_runbooks(id) on delete set null,
  add column if not exists test_passed boolean,
  add column if not exists linked_risk_id uuid references risk_register_items(id) on delete set null;

create index if not exists dr_services_runbook_idx on dr_services (runbook_id) where archived_at is null;
create index if not exists dr_services_linked_risk_idx on dr_services (linked_risk_id) where archived_at is null;

-- 2. Idempotent backfill of common fields from existing columns
update sre_runbooks
set
  systems = coalesce(nullif(systems, ''), service_name),
  owner = coalesce(nullif(owner, ''), nullif(meta->>'owner', ''), 'SRE Owner'),
  review_date = coalesce(review_date, (last_reviewed_at at time zone 'utc')::date)
where systems is null or owner is null or review_date is null;

update network_changes
set
  owner = coalesce(nullif(owner, ''), nullif(implementer, ''), nullif(meta->>'owner', ''), 'Network Owner'),
  systems = coalesce(nullif(systems, ''), nullif(meta->>'systems', ''), environment),
  review_date = coalesce(review_date, (scheduled_start at time zone 'utc')::date)
where owner is null or systems is null or review_date is null;

update dr_services
set
  systems = coalesce(nullif(systems, ''), service_name),
  owner = coalesce(nullif(owner, ''), nullif(meta->>'owner', ''), 'DR Owner'),
  review_date = coalesce(review_date, next_drill_date, last_drill_date),
  test_passed = coalesce(
    test_passed,
    case
      when actual_rto_minutes is not null and actual_rpo_minutes is not null
        then (actual_rto_minutes <= target_rto_minutes and actual_rpo_minutes <= target_rpo_minutes)
      when status = 'compliant' then true
      when status in ('at_risk', 'failed', 'breached') then false
      else null
    end
  )
where systems is null or owner is null or review_date is null or test_passed is null;

-- =============================================================================
-- ROLLBACK (tested manually before deploy; does not drop canonical records):
--   drop index if exists dr_services_runbook_idx;
--   drop index if exists dr_services_linked_risk_idx;
--   alter table dr_services
--     drop column if exists owner,
--     drop column if exists systems,
--     drop column if exists review_date,
--     drop column if exists evidence_links,
--     drop column if exists runbook_id,
--     drop column if exists test_passed,
--     drop column if exists linked_risk_id;
--   alter table network_changes
--     drop column if exists owner,
--     drop column if exists systems,
--     drop column if exists review_date,
--     drop column if exists evidence_links,
--     drop column if exists pre_runbook_ids,
--     drop column if exists post_runbook_ids;
--   alter table sre_runbooks
--     drop column if exists owner,
--     drop column if exists systems,
--     drop column if exists review_date,
--     drop column if exists evidence_links;
-- =============================================================================
