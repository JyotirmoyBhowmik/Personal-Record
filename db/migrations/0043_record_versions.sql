-- Enhancement 4: Record History and Undo (`record_versions`)
-- Stores previous JSON snapshots before update/delete/restore with 90-day retention policy.

create table if not exists record_versions (
  id uuid primary key default gen_random_uuid(),
  module_slug text not null,
  table_name text not null,
  record_id text not null,
  action text not null check (action in ('update', 'delete', 'restore')),
  previous_json jsonb not null,
  changed_by text not null default 'user',
  changed_at timestamptz not null default now()
);

create index if not exists idx_record_versions_module_record
  on record_versions (module_slug, record_id, changed_at desc);

create index if not exists idx_record_versions_changed_at
  on record_versions (changed_at desc);

-- ROLLBACK
-- drop index if exists idx_record_versions_changed_at;
-- drop index if exists idx_record_versions_module_record;
-- drop table if exists record_versions;
