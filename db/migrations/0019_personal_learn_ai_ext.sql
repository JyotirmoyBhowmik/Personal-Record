-- 0019_personal_learn_ai_ext.sql
-- Personal Learn & AI extensions:
-- 1. Topic column & India-first Hindi default on language_flashcards
-- 2. Urgency + structured metadata on inbox_triage_items
-- 3. Saved user writing samples table (inbox_writing_samples) for tailored AI reply drafting

alter table language_flashcards
  alter column language_code set default 'hi';

alter table language_flashcards
  add column if not exists topic text not null default 'Daily';

create index if not exists language_flashcards_topic_idx
  on language_flashcards (language_code, topic)
  where archived_at is null;

alter table inbox_triage_items
  add column if not exists urgency text not null default 'medium';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'inbox_triage_items_urgency_check'
  ) then
    alter table inbox_triage_items
      add constraint inbox_triage_items_urgency_check
      check (urgency in ('low', 'medium', 'high', 'critical'));
  end if;
end $$;

alter table inbox_triage_items
  add column if not exists meta jsonb not null default '{}';

create index if not exists inbox_triage_due_idx
  on inbox_triage_items (status, due_date)
  where archived_at is null and due_date is not null;

create table if not exists inbox_writing_samples (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  tone text not null default 'Direct & Architectural',
  sample_text text not null,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists inbox_writing_samples_active_idx
  on inbox_writing_samples (updated_at desc)
  where archived_at is null;

drop trigger if exists trg_inbox_writing_samples_updated_at on inbox_writing_samples;
create trigger trg_inbox_writing_samples_updated_at
  before update on inbox_writing_samples
  for each row execute function set_updated_at();
