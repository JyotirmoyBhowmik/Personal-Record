-- Enhancement 9: Scheduled Encrypted Backups & Monthly Restore Verification

create table if not exists backup_runs (
  id uuid primary key default gen_random_uuid(),
  run_type text not null default 'scheduled' check (run_type in ('scheduled', 'manual')),
  status text not null check (status in ('success', 'failed')),
  storage_backend text not null default 'local-private',
  storage_key text not null default '',
  encrypted boolean not null default true,
  tables_count integer not null default 0,
  total_records integer not null default 0,
  byte_size integer not null default 0,
  checksum_sha256 text,
  table_counts jsonb not null default '{}'::jsonb,
  email_notified boolean not null default false,
  error_message text,
  created_at timestamptz not null default now()
);

create index if not exists idx_backup_runs_created
  on backup_runs (created_at desc);

create table if not exists backup_restore_tests (
  id uuid primary key default gen_random_uuid(),
  backup_run_id uuid references backup_runs(id) on delete set null,
  status text not null check (status in ('passed', 'failed')),
  target_mode text not null default 'isolated-pglite',
  branch_id text,
  branch_deleted boolean not null default false,
  expected_total integer not null default 0,
  restored_total integer not null default 0,
  table_comparisons jsonb not null default '[]'::jsonb,
  mismatches_count integer not null default 0,
  duration_ms integer not null default 0,
  error_message text,
  created_at timestamptz not null default now()
);

create index if not exists idx_backup_restore_tests_created
  on backup_restore_tests (created_at desc);

insert into app_settings (key, value, is_secret, updated_by, updated_at)
values
  ('backup.schedule_enabled', 'true', false, 'system', now()),
  ('backup.email_notify_enabled', 'true', false, 'system', now()),
  ('backup.monthly_restore_test_enabled', 'true', false, 'system', now())
on conflict (key) do nothing;

-- ROLLBACK
-- drop index if exists idx_backup_restore_tests_created;
-- drop table if exists backup_restore_tests;
-- drop index if exists idx_backup_runs_created;
-- drop table if exists backup_runs;
-- delete from app_settings where key in ('backup.schedule_enabled', 'backup.email_notify_enabled', 'backup.monthly_restore_test_enabled');
