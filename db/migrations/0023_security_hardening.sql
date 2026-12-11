-- =============================================================================
-- Migration 0023: Security Hardening
-- 1. Drop obsolete password hint and first-run claim keys from app_settings.
-- 2. Create database-backed `rate_limits` table.
-- 3. Create indexed `ingest_tokens` table for O(1) <tokenId>.<secret> lookup.
-- =============================================================================

delete from app_settings
where key in ('security.site_password_hint', 'security.claimed_password_hash');

create table if not exists rate_limits (
  key text not null,
  subnet cidr not null,
  window_start timestamptz not null,
  count integer not null default 1,
  primary key (key, subnet, window_start)
);

create index if not exists rate_limits_window_idx on rate_limits (window_start);

create table if not exists ingest_tokens (
  token_id uuid primary key default gen_random_uuid(),
  label text not null,
  endpoint text not null,
  target_table text,
  target_record_id uuid,
  token_hash text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists ingest_tokens_target_idx
  on ingest_tokens (target_table, target_record_id)
  where revoked_at is null;
