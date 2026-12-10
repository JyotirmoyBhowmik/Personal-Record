-- 0017_personal_wardrobe_things_ext.sql
-- Personal Group 4: Wardrobe & Personal Things schema extensions
-- Adds outfit wear_count/season/meta, personal_things meta, plus supporting tables
-- for wear logs, wardrobe wishlist, lend/borrow records, carry checklists, and personal things wishlist.
-- 100% idempotent.

alter table wardrobe_outfits
  add column if not exists wear_count int not null default 0,
  add column if not exists season text not null default 'all' check (season in ('all', 'summer', 'monsoon', 'winter')),
  add column if not exists meta jsonb not null default '{}';

alter table personal_things
  add column if not exists meta jsonb not null default '{}';

create table if not exists wardrobe_wear_logs (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references wardrobe_items(id) on delete set null,
  outfit_id uuid references wardrobe_outfits(id) on delete set null,
  worn_date timestamptz not null default now(),
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists wardrobe_wear_logs_item_idx
  on wardrobe_wear_logs (item_id, worn_date desc)
  where archived_at is null;
create index if not exists wardrobe_wear_logs_outfit_idx
  on wardrobe_wear_logs (outfit_id, worn_date desc)
  where archived_at is null;
drop trigger if exists trg_wardrobe_wear_logs_updated_at on wardrobe_wear_logs;
create trigger trg_wardrobe_wear_logs_updated_at
  before update on wardrobe_wear_logs
  for each row execute function set_updated_at();

create table if not exists wardrobe_wishlist (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'Shirt',
  color_name text,
  color_hex text,
  brand text,
  target_price numeric(14,2),
  notes text,
  added_to_shopping_at timestamptz,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists wardrobe_wishlist_cat_idx
  on wardrobe_wishlist (category, created_at desc)
  where archived_at is null;
drop trigger if exists trg_wardrobe_wishlist_updated_at on wardrobe_wishlist;
create trigger trg_wardrobe_wishlist_updated_at
  before update on wardrobe_wishlist
  for each row execute function set_updated_at();

create table if not exists personal_thing_lends (
  id uuid primary key default gen_random_uuid(),
  thing_id uuid references personal_things(id) on delete set null,
  direction text not null default 'lent-out' check (direction in ('lent-out', 'borrowed')),
  person text not null,
  lend_date date not null default current_date,
  expected_return_date date,
  returned_on date,
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists personal_thing_lends_open_idx
  on personal_thing_lends (returned_on, expected_return_date)
  where archived_at is null;
drop trigger if exists trg_personal_thing_lends_updated_at on personal_thing_lends;
create trigger trg_personal_thing_lends_updated_at
  before update on personal_thing_lends
  for each row execute function set_updated_at();

create table if not exists personal_thing_checklists (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  items jsonb not null default '[]',
  last_reset_at timestamptz,
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists personal_thing_checklists_name_idx
  on personal_thing_checklists (name)
  where archived_at is null;
drop trigger if exists trg_personal_thing_checklists_updated_at on personal_thing_checklists;
create trigger trg_personal_thing_checklists_updated_at
  before update on personal_thing_checklists
  for each row execute function set_updated_at();

create table if not exists personal_thing_wishlist (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'Gadgets',
  brand text,
  target_price numeric(14,2),
  notes text,
  added_to_shopping_at timestamptz,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists personal_thing_wishlist_cat_idx
  on personal_thing_wishlist (category, created_at desc)
  where archived_at is null;
drop trigger if exists trg_personal_thing_wishlist_updated_at on personal_thing_wishlist;
create trigger trg_personal_thing_wishlist_updated_at
  before update on personal_thing_wishlist
  for each row execute function set_updated_at();
