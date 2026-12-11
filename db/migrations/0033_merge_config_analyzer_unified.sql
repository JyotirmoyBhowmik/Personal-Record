-- =============================================================================
-- Migration 0033: Merge A — Config Analyzer Unified (Firewall Rules + Config
-- Lint & Diff + Logs)
--
-- Extends canonical `config_analysis_reports` with normalized findings storage,
-- explicit raw-config opt-in flag (`include_raw_config`, default FALSE), and a
-- review fingerprint hash for deterministic saved-review comparison (new /
-- fixed / unchanged findings). Backfills any unmigrated rows from legacy
-- `firewall_reviews` and `log_analyses` and enforces 1-release read-only freeze
-- on the deprecated source tables.
-- =============================================================================

alter table config_analysis_reports
  add column if not exists include_raw_config boolean not null default false,
  add column if not exists normalized_findings jsonb not null default '[]',
  add column if not exists review_hash text;

create index if not exists config_analysis_reports_kind_created_idx
  on config_analysis_reports (analysis_kind, created_at desc)
  where archived_at is null;

-- 1. Idempotent backfill from firewall_reviews (preserves legacy UUIDs)
insert into config_analysis_reports (
  id,
  analysis_kind,
  title,
  vendor_or_format,
  rule_or_line_count,
  critical_count,
  high_or_error_count,
  warn_count,
  risk_score,
  status,
  include_raw_config,
  baseline_snapshot,
  target_snapshot,
  findings,
  normalized_findings,
  summary,
  meta,
  tags,
  created_at,
  updated_at,
  archived_at
)
select
  fr.id,
  'firewall_audit',
  fr.ruleset_name,
  fr.platform,
  fr.rule_count,
  fr.critical_count,
  fr.high_count,
  0,
  fr.risk_score,
  fr.status,
  false,
  null,
  null,
  coalesce(fr.findings, '[]'::jsonb),
  coalesce(fr.findings, '[]'::jsonb),
  null,
  coalesce(fr.meta, '{}'::jsonb) || jsonb_build_object(
    'legacy_source', 'firewall_reviews',
    'legacy_table', 'firewall_reviews',
    'raw_config_redacted_on_migration', true
  ),
  coalesce(fr.tags, '{}'::text[]),
  fr.created_at,
  fr.updated_at,
  fr.archived_at
from firewall_reviews fr
on conflict (id) do nothing;

-- 2. Idempotent backfill from log_analyses (preserves legacy UUIDs)
insert into config_analysis_reports (
  id,
  analysis_kind,
  title,
  vendor_or_format,
  rule_or_line_count,
  critical_count,
  high_or_error_count,
  warn_count,
  risk_score,
  status,
  include_raw_config,
  findings,
  normalized_findings,
  top_offenders,
  clusters,
  summary,
  meta,
  tags,
  created_at,
  updated_at,
  archived_at
)
select
  la.id,
  'syslog',
  la.title,
  la.log_source,
  la.total_lines,
  la.critical_count,
  la.error_count,
  la.warn_count,
  least(100, (la.critical_count * 15) + (la.error_count * 5))::numeric(5,2),
  la.status,
  false,
  '[]'::jsonb,
  coalesce(la.clusters, '[]'::jsonb),
  coalesce(la.top_offenders, '[]'::jsonb),
  coalesce(la.clusters, '[]'::jsonb),
  la.root_cause_summary,
  coalesce(la.meta, '{}'::jsonb) || jsonb_build_object(
    'legacy_source', 'log_analyses',
    'legacy_table', 'log_analyses'
  ),
  coalesce(la.tags, '{}'::text[]),
  la.created_at,
  la.updated_at,
  la.archived_at
from log_analyses la
on conflict (id) do nothing;

-- 3. Populate normalized_findings on any existing config_analysis_reports rows
update config_analysis_reports
set normalized_findings = case
  when jsonb_typeof(findings) = 'array' and jsonb_array_length(findings) > 0 then findings
  when jsonb_typeof(clusters) = 'array' and jsonb_array_length(clusters) > 0 then clusters
  else '[]'::jsonb
end
where normalized_findings = '[]'::jsonb
  and (
    (jsonb_typeof(findings) = 'array' and jsonb_array_length(findings) > 0)
    or (jsonb_typeof(clusters) = 'array' and jsonb_array_length(clusters) > 0)
  );

-- 4. Re-assert one-release read-only freeze on deprecated legacy tables
create or replace function enforce_legacy_table_readonly()
returns trigger language plpgsql as $$
begin
  raise exception 'Table % is deprecated and frozen read-only after merge migration. Use the merged target table instead.', tg_table_name
    using errcode = '55000';
end;
$$;

drop trigger if exists trg_legacy_readonly_firewall_reviews on firewall_reviews;
create trigger trg_legacy_readonly_firewall_reviews
  before insert or update or delete on firewall_reviews
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_log_analyses on log_analyses;
create trigger trg_legacy_readonly_log_analyses
  before insert or update or delete on log_analyses
  for each row execute function enforce_legacy_table_readonly();

-- =============================================================================
-- ROLLBACK (tested manually before deploy; does not drop canonical data):
--   drop trigger if exists trg_legacy_readonly_firewall_reviews on firewall_reviews;
--   drop trigger if exists trg_legacy_readonly_log_analyses on log_analyses;
--   drop index if exists config_analysis_reports_kind_created_idx;
--   alter table config_analysis_reports
--     drop column if exists include_raw_config,
--     drop column if exists normalized_findings,
--     drop column if exists review_hash;
-- =============================================================================
