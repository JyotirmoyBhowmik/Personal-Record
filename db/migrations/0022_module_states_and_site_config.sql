-- =============================================================================
-- Migration 0022: Server-backed module_states table & site configuration defaults
-- Ensures every UI module persists state in Neon Postgres instead of IndexedDB.
-- =============================================================================

create table if not exists module_states (
  module_id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists module_states_updated_idx on module_states (updated_at desc);

insert into app_settings (key, value, is_secret, updated_by)
values
  ('app.site_name', 'Personal Hub', false, 'migration-0022'),
  ('app.site_domain', '', false, 'migration-0022')
on conflict (key) do nothing;
