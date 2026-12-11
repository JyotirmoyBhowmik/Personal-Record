-- =============================================================================
-- Migration 0036: Merge D — Security Toolbox Unified (Phishing & Link Checker +
-- Secrets Scanner + 8 Browser-Only Security & Network Utilities)
--
-- Creates canonical `security_toolbox_audits` unifying `phishing_inspections`
-- and `secret_scan_audits` while preserving legacy UUIDs, backfills all rows
-- idempotently, and freezes deprecated source tables read-only for 1 release.
-- =============================================================================

create table if not exists security_toolbox_audits (
  id uuid primary key default gen_random_uuid(),
  audit_kind text not null default 'phishing' check (audit_kind in ('phishing', 'secrets')),
  title text not null,
  target_url text,
  hostname text,
  source_type text,
  verdict text not null default 'unknown',
  risk_score int not null default 0,
  finding_count int not null default 0,
  highest_severity text not null default 'none',
  status text not null default 'open',
  spf_status text,
  dkim_status text,
  dmarc_status text,
  redirect_hops jsonb not null default '[]',
  indicators jsonb not null default '[]',
  masked_findings jsonb not null default '[]',
  allowlist_patterns text[] not null default '{}',
  source_legacy_table text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists security_toolbox_audits_kind_idx
  on security_toolbox_audits (audit_kind, created_at desc)
  where archived_at is null;

drop trigger if exists trg_security_toolbox_audits_updated_at on security_toolbox_audits;
create trigger trg_security_toolbox_audits_updated_at
  before update on security_toolbox_audits
  for each row execute function set_updated_at();

-- 1. Idempotent backfill from phishing_inspections
insert into security_toolbox_audits (
  id,
  audit_kind,
  title,
  target_url,
  hostname,
  verdict,
  risk_score,
  finding_count,
  highest_severity,
  status,
  spf_status,
  dkim_status,
  dmarc_status,
  redirect_hops,
  indicators,
  source_legacy_table,
  meta,
  tags,
  created_at,
  updated_at,
  archived_at
)
select
  pi.id,
  'phishing',
  coalesce(nullif(pi.hostname, ''), pi.target_url),
  pi.target_url,
  pi.hostname,
  pi.verdict,
  pi.risk_score,
  case when jsonb_typeof(pi.indicators) = 'array' then jsonb_array_length(pi.indicators) else 0 end,
  case
    when pi.risk_score >= 70 then 'critical'
    when pi.risk_score >= 40 then 'high'
    when pi.risk_score >= 20 then 'medium'
    else 'low'
  end,
  case when pi.verdict in ('malicious', 'suspicious') then 'open' else 'clean' end,
  pi.spf_status,
  pi.dkim_status,
  pi.dmarc_status,
  coalesce(pi.redirect_hops, '[]'::jsonb),
  coalesce(pi.indicators, '[]'::jsonb),
  'phishing_inspections',
  coalesce(pi.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'phishing_inspections'),
  coalesce(pi.tags, '{}'::text[]),
  pi.created_at,
  pi.updated_at,
  pi.archived_at
from phishing_inspections pi
on conflict (id) do nothing;

-- 2. Idempotent backfill from secret_scan_audits
insert into security_toolbox_audits (
  id,
  audit_kind,
  title,
  source_type,
  verdict,
  risk_score,
  finding_count,
  highest_severity,
  status,
  masked_findings,
  allowlist_patterns,
  source_legacy_table,
  meta,
  tags,
  created_at,
  updated_at,
  archived_at
)
select
  sa.id,
  'secrets',
  sa.scan_label,
  sa.source_type,
  case when sa.finding_count > 0 then 'findings_detected' else 'clean' end,
  least(100, sa.finding_count * 20),
  sa.finding_count,
  sa.highest_severity,
  sa.status,
  coalesce(sa.masked_findings, '[]'::jsonb),
  coalesce(sa.allowlist_patterns, '{}'::text[]),
  'secret_scan_audits',
  jsonb_build_object('legacy_source', 'secret_scan_audits', 'scanLabel', sa.scan_label),
  coalesce(sa.tags, '{}'::text[]),
  sa.created_at,
  sa.updated_at,
  sa.archived_at
from secret_scan_audits sa
on conflict (id) do nothing;

-- 3. One-release read-only freeze on deprecated legacy tables
create or replace function enforce_legacy_table_readonly()
returns trigger language plpgsql as $$
begin
  raise exception 'Table % is deprecated and frozen read-only after merge migration. Use the merged target table instead.', tg_table_name
    using errcode = '55000';
end;
$$;

drop trigger if exists trg_legacy_readonly_phishing_inspections on phishing_inspections;
create trigger trg_legacy_readonly_phishing_inspections
  before insert or update or delete on phishing_inspections
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_secret_scan_audits on secret_scan_audits;
create trigger trg_legacy_readonly_secret_scan_audits
  before insert or update or delete on secret_scan_audits
  for each row execute function enforce_legacy_table_readonly();

-- =============================================================================
-- ROLLBACK (tested manually before deploy; does not drop legacy rows):
--   drop trigger if exists trg_legacy_readonly_phishing_inspections on phishing_inspections;
--   drop trigger if exists trg_legacy_readonly_secret_scan_audits on secret_scan_audits;
--   drop trigger if exists trg_security_toolbox_audits_updated_at on security_toolbox_audits;
--   drop index if exists security_toolbox_audits_kind_idx;
--   drop table if exists security_toolbox_audits;
-- =============================================================================
