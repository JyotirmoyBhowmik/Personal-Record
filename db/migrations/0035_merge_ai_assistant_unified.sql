-- =============================================================================
-- Migration 0035: Merge C — AI Assistant Unified (Inbox Triage + Meeting
-- Actions + Summarise + Rewrite)
--
-- Creates `ai_usage_logs` for privacy-preserving AI usage metering: records
-- ONLY module_id, task_mode, model, token counts, redaction boolean, and
-- usage_date. NEVER stores prompt text or response text.
-- Also adds a `calendar_event_id` optional link on `meeting_action_items` so
-- tasks extracted from Meeting Actions sync cleanly to the Calendar hub.
-- =============================================================================

create table if not exists ai_usage_logs (
  id uuid primary key default gen_random_uuid(),
  module_id text not null default 'ai-assistant',
  task_mode text not null default 'summarise',
  model text not null default 'gemini-4-hydrogen',
  prompt_tokens int not null default 0 check (prompt_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  total_tokens int not null default 0 check (total_tokens >= 0),
  redacted boolean not null default true,
  usage_date date not null default current_date,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists ai_usage_logs_date_module_idx
  on ai_usage_logs (usage_date desc, module_id)
  where archived_at is null;

drop trigger if exists trg_ai_usage_logs_updated_at on ai_usage_logs;
create trigger trg_ai_usage_logs_updated_at
  before update on ai_usage_logs
  for each row execute function set_updated_at();

alter table meeting_action_items
  add column if not exists calendar_event_id uuid references calendar_events(id) on delete set null;

create index if not exists meeting_action_items_calendar_idx
  on meeting_action_items (calendar_event_id)
  where archived_at is null;

-- =============================================================================
-- ROLLBACK (tested manually before deploy):
--   drop index if exists meeting_action_items_calendar_idx;
--   alter table meeting_action_items drop column if exists calendar_event_id;
--   drop trigger if exists trg_ai_usage_logs_updated_at on ai_usage_logs;
--   drop index if exists ai_usage_logs_date_module_idx;
--   drop table if exists ai_usage_logs;
-- =============================================================================
