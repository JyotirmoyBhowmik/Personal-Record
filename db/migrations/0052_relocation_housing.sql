-- Migration 0052: Relocation — Housing Tab (Level 2 Sensitive)
-- Adds:
--   1. relocation_housing_plans (1-to-1 per relocation_plans.id: Old Home Exit, search weights,
--      budget meter config, scam-safety checklist, agreement & move-in report, decision aid)
--   2. relocation_housing_listings (pipeline board listings with scores, Vault contact link,
--      Calendar visit link, 12-item inspection checklist, and encrypted Vault photo refs)
-- Idempotent (safe to re-run twice).

-- ---------------------------------------------------------------------------
-- 1. relocation_housing_plans
-- ---------------------------------------------------------------------------
create table if not exists relocation_housing_plans (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null unique references relocation_plans(id) on delete cascade,
  old_home_exit jsonb not null default '{}'::jsonb,
  search_weights jsonb not null default '{}'::jsonb,
  budget_config jsonb not null default '{}'::jsonb,
  scam_safety jsonb not null default '{}'::jsonb,
  agreement_move_in jsonb not null default '{}'::jsonb,
  decision_aid jsonb not null default '{}'::jsonb,
  notes text not null default '',
  search_vector tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists idx_relocation_housing_plans_plan_id
  on relocation_housing_plans (plan_id);
create index if not exists idx_relocation_housing_plans_search
  on relocation_housing_plans using gin (search_vector);

-- ---------------------------------------------------------------------------
-- 2. relocation_housing_listings
-- ---------------------------------------------------------------------------
create table if not exists relocation_housing_listings (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references relocation_plans(id) on delete cascade,
  stage text not null default 'shortlist'
    check (stage in ('shortlist', 'contacted', 'visit_scheduled', 'visited', 'negotiating', 'rejected', 'chosen')),
  title text not null,
  source text not null default 'portal'
    check (source in ('portal', 'broker', 'friend', 'direct')),
  rent numeric(14,2) not null default 0,
  deposit_months numeric(6,2) not null default 2,
  maintenance numeric(14,2) not null default 0,
  brokerage numeric(14,2) not null default 0,
  locality text not null default '',
  size_type text not null default '',
  floor text not null default '',
  furnishing text not null default 'semi_furnished'
    check (furnishing in ('unfurnished', 'semi_furnished', 'fully_furnished')),
  parking text not null default '',
  pet_policy text not null default '',
  tenant_restrictions text not null default '',
  commute_minutes integer not null default 0,
  commute_mode text not null default 'metro',
  safety_notes text not null default '',
  water_power_backup text not null default '',
  internet_providers text not null default '',
  nearby_essentials text not null default '',
  society_rules text not null default '',
  available_from date,
  contact_vault_id uuid references vault_contacts(id) on delete set null,
  contact_name text not null default '',
  photos jsonb not null default '[]'::jsonb,
  scores jsonb not null default '{}'::jsonb,
  visit_scheduled_at timestamptz,
  visit_calendar_event_id uuid references calendar_events(id) on delete set null,
  visit_checklist jsonb not null default '{}'::jsonb,
  notes text not null default '',
  search_vector tsvector,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists idx_relocation_housing_listings_plan_stage
  on relocation_housing_listings (plan_id, stage);
create index if not exists idx_relocation_housing_listings_visit_at
  on relocation_housing_listings (visit_scheduled_at)
  where archived_at is null and visit_scheduled_at is not null;
create index if not exists idx_relocation_housing_listings_search
  on relocation_housing_listings using gin (search_vector);

-- ---------------------------------------------------------------------------
-- 3. Full-text search triggers (idempotent)
-- ---------------------------------------------------------------------------
create or replace function trg_relocation_housing_plans_search_vector()
returns trigger as $$
begin
  new.search_vector := to_tsvector(
    'english',
    coalesce(new.notes, '') || ' ' ||
    coalesce(new.old_home_exit->>'landlordName', '') || ' ' ||
    coalesce(new.agreement_move_in->>'ownerName', '') || ' ' ||
    coalesce(new.agreement_move_in->>'propertyAddress', '')
  );
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_relocation_housing_plans_tsv on relocation_housing_plans;
create trigger trg_relocation_housing_plans_tsv
  before insert or update on relocation_housing_plans
  for each row execute function trg_relocation_housing_plans_search_vector();

create or replace function trg_relocation_housing_listings_search_vector()
returns trigger as $$
begin
  new.search_vector := to_tsvector(
    'english',
    coalesce(new.title, '') || ' ' ||
    coalesce(new.locality, '') || ' ' ||
    coalesce(new.size_type, '') || ' ' ||
    coalesce(new.contact_name, '') || ' ' ||
    coalesce(new.nearby_essentials, '') || ' ' ||
    coalesce(new.notes, '')
  );
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_relocation_housing_listings_tsv on relocation_housing_listings;
create trigger trg_relocation_housing_listings_tsv
  before insert or update on relocation_housing_listings
  for each row execute function trg_relocation_housing_listings_search_vector();

-- ROLLBACK
-- drop trigger if exists trg_relocation_housing_listings_tsv on relocation_housing_listings;
-- drop function if exists trg_relocation_housing_listings_search_vector();
-- drop trigger if exists trg_relocation_housing_plans_tsv on relocation_housing_plans;
-- drop function if exists trg_relocation_housing_plans_search_vector();
-- drop table if exists relocation_housing_listings;
-- drop table if exists relocation_housing_plans;
