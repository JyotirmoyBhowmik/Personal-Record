-- =============================================================================
-- 0039_cross_module_platform.sql
-- Cross-Module Platform Features:
--   1. record_links (polymorphic directed links between any two module records)
--   2. global_tags & record_tags (global color-coded tags across all modules)
--   3. calendar_feed_tokens (256-bit SHA-256 hashed optional ICS feed tokens)
-- =============================================================================

create table if not exists record_links (
  id uuid primary key default gen_random_uuid(),
  from_module text not null,
  from_id text not null,
  to_module text not null,
  to_id text not null,
  kind text not null default 'related',
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_record_links_pair unique (from_module, from_id, to_module, to_id, kind)
);

create index if not exists idx_record_links_from
  on record_links (from_module, from_id);

create index if not exists idx_record_links_to
  on record_links (to_module, to_id);

create table if not exists global_tags (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  color text not null default '#3b82f6',
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists idx_global_tags_slug
  on global_tags (slug)
  where archived_at is null;

create table if not exists record_tags (
  id uuid primary key default gen_random_uuid(),
  tag_id uuid not null references global_tags(id) on delete cascade,
  module_id text not null,
  record_id text not null,
  record_title text,
  created_at timestamptz not null default now(),
  constraint uq_record_tags_assignment unique (tag_id, module_id, record_id)
);

create index if not exists idx_record_tags_target
  on record_tags (module_id, record_id);

create index if not exists idx_record_tags_tag
  on record_tags (tag_id);

create table if not exists calendar_feed_tokens (
  id uuid primary key default gen_random_uuid(),
  label text not null default 'Calendar Subscription Feed',
  token_hash text not null unique,
  token_prefix text not null default '',
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists idx_calendar_feed_tokens_active
  on calendar_feed_tokens (token_hash)
  where revoked_at is null;

-- Seed default off toggle for ICS subscription feed if absent
insert into app_settings (key, value, is_secret, updated_by, updated_at)
values ('security.exception_ics_feed_enabled', 'false', false, 'migration-0039', now())
on conflict (key) do nothing;

-- =============================================================================
-- ROLLBACK (tested in tests/cross-module-platform.test.ts)
-- =============================================================================
-- delete from app_settings where key = 'security.exception_ics_feed_enabled';
-- drop table if exists calendar_feed_tokens;
-- drop table if exists record_tags;
-- drop table if exists global_tags;
-- drop table if exists record_links;
