-- =============================================================================
-- Migration 0048: Feature Flags (Module Release States & Dynamic Controls)
-- Enhancement 11: `feature_flags` table so modules or features can be toggled
-- between `enabled`, `beta`, and `hidden` without redeploying.
-- =============================================================================

create table if not exists feature_flags (
  flag_key text primary key,
  module_id text,
  state text not null default 'enabled'
    check (state in ('enabled', 'beta', 'hidden')),
  description text not null default '',
  updated_by text not null default 'admin',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists feature_flags_state_module_idx
  on feature_flags (state, module_id);

drop trigger if exists trg_feature_flags_updated_at on feature_flags;
create trigger trg_feature_flags_updated_at
  before update on feature_flags
  for each row execute function set_updated_at();

-- =============================================================================
-- ROLLBACK (tested manually before deploy):
--   drop trigger if exists trg_feature_flags_updated_at on feature_flags;
--   drop index if exists feature_flags_state_module_idx;
--   drop table if exists feature_flags;
-- =============================================================================
