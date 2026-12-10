-- 0010_professional_productivity_ai.sql
-- Professional Productivity & AI group tables (Meeting-to-Action, Certification Prep)

create table if not exists meeting_records (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  meeting_date date not null default current_date,
  attendees text[] not null default '{}',
  transcript_text text,
  summary_markdown text,
  decisions jsonb not null default '[]',
  status text not null default 'actions_open' check (status in ('draft', 'actions_open', 'completed')),
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(summary_markdown, '') || ' ' || coalesce(transcript_text, ''))
  ) stored,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists meeting_records_date_idx on meeting_records (meeting_date desc, status) where archived_at is null;
create index if not exists meeting_records_search_idx on meeting_records using gin (search_vector);
drop trigger if exists trg_meeting_records_updated_at on meeting_records;
create trigger trg_meeting_records_updated_at before update on meeting_records for each row execute function set_updated_at();

create table if not exists meeting_action_items (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid references meeting_records(id) on delete cascade,
  title text not null,
  owner_name text not null,
  due_date date,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  status text not null default 'open' check (status in ('open', 'in_progress', 'blocked', 'done')),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists meeting_action_items_idx on meeting_action_items (meeting_id, status, due_date) where archived_at is null;
drop trigger if exists trg_meeting_action_items_updated_at on meeting_action_items;
create trigger trg_meeting_action_items_updated_at before update on meeting_action_items for each row execute function set_updated_at();

create table if not exists cert_prep_tracks (
  id uuid primary key default gen_random_uuid(),
  exam_code text not null,
  exam_title text not null,
  provider text not null default 'aws' check (provider in ('aws', 'isc2', 'cncf', 'cisco', 'gcp', 'azure', 'comp_tia', 'other')),
  target_exam_date date,
  readiness_pct numeric(5,2) not null default 0,
  status text not null default 'studying' check (status in ('studying', 'scheduled', 'passed', 'paused')),
  domains jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists cert_prep_tracks_idx on cert_prep_tracks (provider, status, target_exam_date) where archived_at is null;
drop trigger if exists trg_cert_prep_tracks_updated_at on cert_prep_tracks;
create trigger trg_cert_prep_tracks_updated_at before update on cert_prep_tracks for each row execute function set_updated_at();

create table if not exists cert_prep_flashcards (
  id uuid primary key default gen_random_uuid(),
  track_id uuid references cert_prep_tracks(id) on delete cascade,
  domain_name text,
  question text not null,
  answer text not null,
  leitner_box int not null default 1 check (leitner_box between 1 and 5),
  next_review_date date not null default current_date,
  review_count int not null default 0,
  status text not null default 'active' check (status in ('active', 'mastered', 'flagged')),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists cert_prep_flashcards_review_idx on cert_prep_flashcards (track_id, status, next_review_date, leitner_box) where archived_at is null;
drop trigger if exists trg_cert_prep_flashcards_updated_at on cert_prep_flashcards;
create trigger trg_cert_prep_flashcards_updated_at before update on cert_prep_flashcards for each row execute function set_updated_at();
