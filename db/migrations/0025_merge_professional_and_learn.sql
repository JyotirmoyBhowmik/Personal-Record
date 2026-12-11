-- =============================================================================
-- Migration 0025: Phase B Learn & Professional Merges
-- 1. language-companion + cert-prep -> learn (+ learn_custom_decks, learn_custom_cards)
-- 2. firewall-reviewer + config-log-analyzer -> config-analyzer (config_analysis_reports)
-- 3. inbox-triage + meeting-actions -> ai-assistant (+ ai_assistant_runs)
-- 4. One-release read-only freeze triggers on firewall_reviews & log_analyses
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Learn (Languages + Certifications + Custom Decks)
-- -----------------------------------------------------------------------------

create table if not exists learn_custom_decks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  topic text not null default 'General',
  description text,
  card_count int not null default 0,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists learn_custom_decks_title_idx on learn_custom_decks (topic, title) where archived_at is null;
drop trigger if exists trg_learn_custom_decks_updated_at on learn_custom_decks;
create trigger trg_learn_custom_decks_updated_at before update on learn_custom_decks for each row execute function set_updated_at();

create table if not exists learn_custom_cards (
  id uuid primary key default gen_random_uuid(),
  deck_id uuid references learn_custom_decks(id) on delete cascade,
  front_text text not null,
  back_text text not null,
  hint text,
  leitner_box int not null default 1 check (leitner_box between 1 and 5),
  next_review_date date not null default current_date,
  status text not null default 'active' check (status in ('active', 'mastered', 'paused')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists learn_custom_cards_due_idx on learn_custom_cards (deck_id, status, next_review_date) where archived_at is null;
drop trigger if exists trg_learn_custom_cards_updated_at on learn_custom_cards;
create trigger trg_learn_custom_cards_updated_at before update on learn_custom_cards for each row execute function set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. Config Analyzer (Firewall Rules + Config Lint & Diff + Logs)
-- -----------------------------------------------------------------------------

create table if not exists config_analysis_reports (
  id uuid primary key default gen_random_uuid(),
  analysis_kind text not null default 'firewall_audit' check (analysis_kind in ('firewall_audit', 'config_lint_diff', 'syslog')),
  title text not null,
  vendor_or_format text not null default 'generic',
  rule_or_line_count int not null default 0,
  critical_count int not null default 0,
  high_or_error_count int not null default 0,
  warn_count int not null default 0,
  risk_score numeric(5,2) not null default 0,
  status text not null default 'open',
  baseline_snapshot text,
  target_snapshot text,
  findings jsonb not null default '[]',
  top_offenders jsonb not null default '[]',
  clusters jsonb not null default '[]',
  summary text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists config_analysis_kind_idx on config_analysis_reports (analysis_kind, status, risk_score desc) where archived_at is null;
drop trigger if exists trg_config_analysis_reports_updated_at on config_analysis_reports;
create trigger trg_config_analysis_reports_updated_at before update on config_analysis_reports for each row execute function set_updated_at();

insert into config_analysis_reports (
  id, analysis_kind, title, vendor_or_format, rule_or_line_count,
  critical_count, high_or_error_count, warn_count, risk_score, status,
  target_snapshot, findings, meta, tags, created_at, updated_at, archived_at
)
select
  f.id,
  'firewall_audit',
  f.ruleset_name,
  f.platform,
  coalesce(f.rule_count, 0),
  coalesce(f.critical_count, 0),
  coalesce(f.high_count, 0),
  0,
  coalesce(f.risk_score, 0),
  f.status,
  f.raw_rules,
  coalesce(f.findings, '[]'::jsonb),
  jsonb_build_object('legacy_source', 'firewall_reviews', 'platform', f.platform),
  coalesce(f.tags, '{}'::text[]),
  f.created_at,
  f.updated_at,
  f.archived_at
from firewall_reviews f
on conflict (id) do nothing;

insert into config_analysis_reports (
  id, analysis_kind, title, vendor_or_format, rule_or_line_count,
  critical_count, high_or_error_count, warn_count, risk_score, status,
  top_offenders, clusters, summary, meta, tags, created_at, updated_at, archived_at
)
select
  l.id,
  'syslog',
  l.title,
  l.log_source,
  coalesce(l.total_lines, 0),
  coalesce(l.critical_count, 0),
  coalesce(l.error_count, 0),
  coalesce(l.warn_count, 0),
  least(100, (coalesce(l.critical_count, 0) * 15 + coalesce(l.error_count, 0) * 3))::numeric(5,2),
  l.status,
  coalesce(l.top_offenders, '[]'::jsonb),
  coalesce(l.clusters, '[]'::jsonb),
  l.root_cause_summary,
  jsonb_build_object('legacy_source', 'log_analyses', 'log_source', l.log_source),
  coalesce(l.tags, '{}'::text[]),
  l.created_at,
  l.updated_at,
  l.archived_at
from log_analyses l
on conflict (id) do nothing;

drop trigger if exists trg_legacy_readonly_firewall_reviews on firewall_reviews;
create trigger trg_legacy_readonly_firewall_reviews
  before insert or update or delete on firewall_reviews
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_log_analyses on log_analyses;
create trigger trg_legacy_readonly_log_analyses
  before insert or update or delete on log_analyses
  for each row execute function enforce_legacy_table_readonly();

-- -----------------------------------------------------------------------------
-- 3. AI Assistant (Inbox Triage + Meeting Actions + Summarise + Rewrite)
-- -----------------------------------------------------------------------------

create table if not exists ai_assistant_runs (
  id uuid primary key default gen_random_uuid(),
  task_mode text not null default 'summarise' check (task_mode in ('summarise', 'rewrite')),
  title text not null,
  source_excerpt text not null,
  output_text text not null,
  tone_or_format text not null default 'concise',
  provider_model text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists ai_assistant_runs_mode_idx on ai_assistant_runs (task_mode, created_at desc) where archived_at is null;
drop trigger if exists trg_ai_assistant_runs_updated_at on ai_assistant_runs;
create trigger trg_ai_assistant_runs_updated_at before update on ai_assistant_runs for each row execute function set_updated_at();

-- =============================================================================
-- TESTED ROLLBACK NOTE (run manually if reverting Migration 0025):
--   drop trigger if exists trg_legacy_readonly_firewall_reviews on firewall_reviews;
--   drop trigger if exists trg_legacy_readonly_log_analyses on log_analyses;
--   -- Only after exporting new post-migration rows:
--   -- drop table if exists config_analysis_reports, learn_custom_cards,
--   --   learn_custom_decks, ai_assistant_runs;
-- =============================================================================
