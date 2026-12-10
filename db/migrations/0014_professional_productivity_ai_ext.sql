-- =============================================================================
-- 0014_professional_productivity_ai_ext.sql
-- Extends Professional Productivity & AI tables (Meeting-to-Action & Cert Prep)
-- Idempotent and safe to re-run in Neon SQL Editor or automated migrator.
-- =============================================================================

alter table if exists meeting_records
  add column if not exists meta jsonb not null default '{}';

alter table if exists meeting_action_items
  add column if not exists meta jsonb not null default '{}';

alter table if exists cert_prep_tracks
  add column if not exists meta jsonb not null default '{}';

alter table if exists cert_prep_flashcards
  add column if not exists choices jsonb not null default '[]',
  add column if not exists correct_index int not null default 0,
  add column if not exists ease_factor numeric(4,2) not null default 2.50,
  add column if not exists interval_days int not null default 1,
  add column if not exists meta jsonb not null default '{}';

create index if not exists meeting_action_items_due_idx
  on meeting_action_items (due_date asc, priority)
  where archived_at is null and status <> 'done';

create index if not exists cert_prep_flashcards_due_idx
  on cert_prep_flashcards (next_review_date asc, status)
  where archived_at is null;
