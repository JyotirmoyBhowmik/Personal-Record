-- =============================================================================
-- Migration 0032: Merge E — Learn (Language Companion + Cert Prep + Custom Decks)
-- Extends learn_custom_decks and learn_custom_cards to hold Language, Certification,
-- and Custom decks/cards under one unified Leitner schema, backfills legacy rows
-- preserving source IDs, and freezes legacy tables read-only for one release.
-- =============================================================================

alter table learn_custom_decks
  add column if not exists deck_type text not null default 'custom',
  add column if not exists language_code text,
  add column if not exists exam_code text,
  add column if not exists provider text,
  add column if not exists target_exam_date date,
  add column if not exists readiness_pct numeric(5,2) not null default 0,
  add column if not exists status text not null default 'active',
  add column if not exists domains jsonb not null default '[]',
  add column if not exists streak_days int not null default 0,
  add column if not exists study_dates jsonb not null default '[]';

alter table learn_custom_cards
  add column if not exists deck_type text not null default 'custom',
  add column if not exists language_code text,
  add column if not exists domain_or_topic text,
  add column if not exists ease_factor numeric(4,2) not null default 2.50,
  add column if not exists interval_days int not null default 1,
  add column if not exists review_count int not null default 0,
  add column if not exists correct_streak int not null default 0,
  add column if not exists choices jsonb not null default '[]',
  add column if not exists correct_index int not null default 0,
  add column if not exists phonetic text,
  add column if not exists example_sentence text,
  add column if not exists source_legacy_table text;

-- Relax legacy 0025 status check on learn_custom_cards to also accept 'learning' & 'flagged'
do $$
declare
  c record;
begin
  for c in
    select conname
    from pg_constraint
    where conrelid = 'learn_custom_cards'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table learn_custom_cards drop constraint %I', c.conname);
  end loop;
end $$;

alter table learn_custom_cards
  drop constraint if exists learn_custom_cards_status_check;
alter table learn_custom_cards
  add constraint learn_custom_cards_status_check
  check (status in ('active', 'learning', 'mastered', 'flagged', 'paused'));

create index if not exists learn_decks_type_idx
  on learn_custom_decks (deck_type, status)
  where archived_at is null;

create index if not exists learn_cards_type_due_idx
  on learn_custom_cards (deck_type, deck_id, status, next_review_date)
  where archived_at is null;

-- Seed default Language decks for Hindi (hi) & Bengali (bn) deterministically when missing
insert into learn_custom_decks (
  id, deck_type, language_code, title, topic, description, status
)
select
  '11111111-0032-4032-8032-000000000001'::uuid,
  'language',
  'hi',
  'Hindi Essentials',
  'Languages',
  'Spaced-repetition Hindi vocabulary, daily phrases & AI tutor drills.',
  'active'
where exists (select 1 from language_flashcards where language_code = 'hi')
on conflict (id) do nothing;

insert into learn_custom_decks (
  id, deck_type, language_code, title, topic, description, status
)
select
  '11111111-0032-4032-8032-000000000002'::uuid,
  'language',
  'bn',
  'Bengali Essentials',
  'Languages',
  'Spaced-repetition Bengali vocabulary, daily phrases & AI tutor drills.',
  'active'
where exists (select 1 from language_flashcards where language_code = 'bn')
on conflict (id) do nothing;

-- Copy language_flashcards into learn_custom_cards
insert into learn_custom_cards (
  id, deck_id, deck_type, language_code, domain_or_topic,
  front_text, back_text, phonetic, example_sentence, hint,
  leitner_box, next_review_date, review_count, correct_streak, status,
  source_legacy_table, meta, tags, created_at, updated_at, archived_at
)
select
  l.id,
  case
    when l.language_code = 'bn' then '11111111-0032-4032-8032-000000000002'::uuid
    else '11111111-0032-4032-8032-000000000001'::uuid
  end,
  'language',
  l.language_code,
  l.topic,
  l.front_text,
  l.back_text,
  l.phonetic,
  l.example_sentence,
  l.phonetic,
  l.leitner_box,
  l.next_review_date,
  l.review_count,
  l.correct_streak,
  l.status,
  'language_flashcards',
  coalesce(l.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'language_flashcards'),
  coalesce(l.tags, '{}'::text[]),
  l.created_at,
  l.updated_at,
  l.archived_at
from language_flashcards l
on conflict (id) do nothing;

-- Copy cert_prep_tracks into learn_custom_decks
insert into learn_custom_decks (
  id, deck_type, exam_code, provider, target_exam_date, readiness_pct,
  title, topic, status, domains, meta, tags, created_at, updated_at, archived_at
)
select
  t.id,
  'certification',
  t.exam_code,
  t.provider,
  t.target_exam_date,
  t.readiness_pct,
  t.exam_title,
  coalesce(upper(t.provider), 'Certification'),
  t.status,
  t.domains,
  coalesce(t.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'cert_prep_tracks', 'examCode', t.exam_code),
  coalesce(t.tags, '{}'::text[]),
  t.created_at,
  t.updated_at,
  t.archived_at
from cert_prep_tracks t
on conflict (id) do nothing;

-- Copy cert_prep_flashcards into learn_custom_cards
insert into learn_custom_cards (
  id, deck_id, deck_type, domain_or_topic,
  front_text, back_text, hint, choices, correct_index,
  leitner_box, ease_factor, interval_days, next_review_date, review_count, status,
  source_legacy_table, meta, tags, created_at, updated_at, archived_at
)
select
  c.id,
  case when exists (select 1 from learn_custom_decks d where d.id = c.track_id) then c.track_id else null end,
  'certification',
  c.domain_name,
  c.question,
  c.answer,
  c.domain_name,
  c.choices,
  c.correct_index,
  c.leitner_box,
  c.ease_factor,
  c.interval_days,
  c.next_review_date,
  c.review_count,
  c.status,
  'cert_prep_flashcards',
  coalesce(c.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'cert_prep_flashcards', 'domainName', c.domain_name),
  coalesce(c.tags, '{}'::text[]),
  c.created_at,
  c.updated_at,
  c.archived_at
from cert_prep_flashcards c
on conflict (id) do nothing;

-- One-release read-only freeze triggers on deprecated legacy learn tables
drop trigger if exists trg_legacy_readonly_language_flashcards on language_flashcards;
create trigger trg_legacy_readonly_language_flashcards
  before insert or update or delete on language_flashcards
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_cert_prep_tracks on cert_prep_tracks;
create trigger trg_legacy_readonly_cert_prep_tracks
  before insert or update or delete on cert_prep_tracks
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_cert_prep_flashcards on cert_prep_flashcards;
create trigger trg_legacy_readonly_cert_prep_flashcards
  before insert or update or delete on cert_prep_flashcards
  for each row execute function enforce_legacy_table_readonly();

-- =============================================================================
-- TESTED ROLLBACK NOTE (run manually if reverting Migration 0032):
--   drop trigger if exists trg_legacy_readonly_language_flashcards on language_flashcards;
--   drop trigger if exists trg_legacy_readonly_cert_prep_tracks on cert_prep_tracks;
--   drop trigger if exists trg_legacy_readonly_cert_prep_flashcards on cert_prep_flashcards;
-- =============================================================================
