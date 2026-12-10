-- 0007_personal_learn_ai.sql
-- Personal Learn & AI group tables (Language Companion, Inbox Triage)

create table if not exists language_flashcards (
  id uuid primary key default gen_random_uuid(),
  language_code text not null default 'es',
  front_text text not null,
  back_text text not null,
  phonetic text,
  example_sentence text,
  leitner_box int not null default 1 check (leitner_box between 1 and 5),
  next_review_date date not null default current_date,
  review_count int not null default 0,
  correct_streak int not null default 0,
  status text not null default 'learning' check (status in ('learning', 'mastered', 'suspended')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists language_flashcards_review_idx on language_flashcards (language_code, status, next_review_date, leitner_box) where archived_at is null;
drop trigger if exists trg_language_flashcards_updated_at on language_flashcards;
create trigger trg_language_flashcards_updated_at before update on language_flashcards for each row execute function set_updated_at();

create table if not exists inbox_triage_items (
  id uuid primary key default gen_random_uuid(),
  sender text,
  subject text not null,
  snippet text,
  quadrant text not null default 'do_first' check (quadrant in ('do_first', 'schedule', 'delegate', 'eliminate')),
  priority_score int not null default 50,
  due_date date,
  suggested_reply text,
  action_items jsonb not null default '[]',
  status text not null default 'untriaged' check (status in ('untriaged', 'action_needed', 'waiting', 'replied', 'done')),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists inbox_triage_quadrant_idx on inbox_triage_items (quadrant, status, due_date) where archived_at is null;
drop trigger if exists trg_inbox_triage_items_updated_at on inbox_triage_items;
create trigger trg_inbox_triage_items_updated_at before update on inbox_triage_items for each row execute function set_updated_at();
