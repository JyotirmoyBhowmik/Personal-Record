-- Enhancement 8: Privacy Controls (Session Device Tracking, Last Seen & Configurable Idle Auto-Lock)

alter table sessions
  add column if not exists last_seen_at timestamptz not null default now(),
  add column if not exists device_label text;

update sessions
set last_seen_at = coalesce(last_seen_at, created_at, now())
where last_seen_at is null;

create index if not exists idx_sessions_active_last_seen
  on sessions (revoked_at, expires_at, last_seen_at desc);

insert into app_settings (key, value, is_secret, updated_by, updated_at)
values ('security.idle_lock_minutes', '30', false, 'system', now())
on conflict (key) do nothing;

-- ROLLBACK
-- drop index if exists idx_sessions_active_last_seen;
-- alter table sessions drop column if exists device_label;
-- alter table sessions drop column if exists last_seen_at;
-- delete from app_settings where key = 'security.idle_lock_minutes';
