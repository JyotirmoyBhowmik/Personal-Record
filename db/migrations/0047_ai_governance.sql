-- =============================================================================
-- Migration 0047: AI Governance Controls, Cost Metering & Redacted Cache
-- Enhancement 10: usage dashboard (calls, tokens, estimated cost, per module),
-- daily & monthly caps with hard stop, model selection in admin, deterministic
-- response caching for identical redacted inputs, and global "disable AI"
-- switch.
-- =============================================================================

alter table ai_usage_logs
  add column if not exists estimated_cost_usd numeric(10,6) not null default 0,
  add column if not exists cache_hit boolean not null default false,
  add column if not exists input_hash text,
  add column if not exists blocked_reason text;

create index if not exists ai_usage_logs_created_module_idx
  on ai_usage_logs (created_at desc, module_id)
  where archived_at is null;

create table if not exists ai_response_cache (
  cache_key text primary key,
  module_id text not null default 'ai-assistant',
  task_mode text not null default 'summarise',
  model text not null default 'gemini-4-hydrogen',
  response_text text not null,
  prompt_tokens int not null default 0 check (prompt_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  tokens_saved int not null default 0 check (tokens_saved >= 0),
  hit_count int not null default 0 check (hit_count >= 0),
  expires_at timestamptz not null,
  last_hit_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists ai_response_cache_expires_idx
  on ai_response_cache (expires_at);

insert into app_settings (key, value, is_secret, updated_by)
values
  ('ai.enabled', 'true', false, 'migration-0047'),
  ('ai.selected_model', 'gemini-4-hydrogen', false, 'migration-0047'),
  ('ai.monthly_limit', '1500', false, 'migration-0047'),
  ('ai.monthly_token_budget', '2000000', false, 'migration-0047'),
  ('ai.cache_enabled', 'true', false, 'migration-0047'),
  ('ai.cache_ttl_hours', '168', false, 'migration-0047')
on conflict (key) do nothing;

-- =============================================================================
-- ROLLBACK (tested manually before deploy):
--   delete from app_settings
--    where updated_by = 'migration-0047'
--      and key in (
--        'ai.enabled',
--        'ai.selected_model',
--        'ai.monthly_limit',
--        'ai.monthly_token_budget',
--        'ai.cache_enabled',
--        'ai.cache_ttl_hours'
--      );
--   drop index if exists ai_response_cache_expires_idx;
--   drop table if exists ai_response_cache;
--   drop index if exists ai_usage_logs_created_module_idx;
--   alter table ai_usage_logs
--     drop column if exists blocked_reason,
--     drop column if exists input_hash,
--     drop column if exists cache_hit,
--     drop column if exists estimated_cost_usd;
-- =============================================================================
