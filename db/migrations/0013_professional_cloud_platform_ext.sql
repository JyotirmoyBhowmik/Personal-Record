-- 0013_professional_cloud_platform_ext.sql
-- Extends Cloud & Platform tables (IaC Drift, SRE Runbooks, DR Readiness, Homelab Dashboard)
-- with JSONB metadata, runbook review/versioning + trigram index, and hashed machine ingest tokens.
-- Idempotent and safe to re-run.

alter table iac_resources
  add column if not exists meta jsonb not null default '{}';

alter table sre_runbooks
  add column if not exists last_reviewed_at timestamptz not null default now(),
  add column if not exists versions jsonb not null default '[]',
  add column if not exists meta jsonb not null default '{}';

do $$
begin
  create extension if not exists pg_trgm;
  create index if not exists sre_runbooks_title_trgm_idx
    on sre_runbooks using gin (title gin_trgm_ops);
  create index if not exists sre_runbooks_summary_trgm_idx
    on sre_runbooks using gin (coalesce(summary, '') gin_trgm_ops);
exception
  when others then
    -- Gracefully skip trigram index if extension is unavailable in local PGlite
    null;
end $$;

alter table dr_services
  add column if not exists ingest_token_hash text,
  add column if not exists meta jsonb not null default '{}';

alter table homelab_nodes
  add column if not exists ingest_token_hash text,
  add column if not exists last_heartbeat_at timestamptz,
  add column if not exists public_check_url text,
  add column if not exists meta jsonb not null default '{}';

create index if not exists dr_services_ingest_token_idx
  on dr_services (ingest_token_hash)
  where ingest_token_hash is not null and archived_at is null;

create index if not exists homelab_nodes_ingest_token_idx
  on homelab_nodes (ingest_token_hash)
  where ingest_token_hash is not null and archived_at is null;

create index if not exists homelab_nodes_heartbeat_idx
  on homelab_nodes (last_heartbeat_at desc)
  where archived_at is null;
