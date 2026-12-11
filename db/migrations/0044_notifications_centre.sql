-- Enhancement 6: Notifications Centre & Web Push Subscriptions

create table if not exists in_app_notifications (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique,
  module_slug text not null,
  record_id text,
  title text not null,
  body text not null default '',
  severity text not null default 'info' check (severity in ('critical', 'warning', 'info')),
  deep_link text not null default '/',
  sensitive boolean not null default false,
  read_at timestamptz,
  snoozed_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_in_app_notifications_unread
  on in_app_notifications (read_at, snoozed_until, created_at desc);

create table if not exists web_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

-- ROLLBACK
-- drop table if exists web_push_subscriptions;
-- drop index if exists idx_in_app_notifications_unread;
-- drop table if exists in_app_notifications;
