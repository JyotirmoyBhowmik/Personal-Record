-- 0016_personal_kitchen_food_ext.sql
-- Personal Group 3: Kitchen & Food schema extensions
-- Adds favourites/metadata columns, pantry stock ledger, shopping catalogue/price history,
-- wishlist flag, and completed shopping trips. 100% idempotent.

alter table kitchen_recipes
  add column if not exists is_favourite boolean not null default false,
  add column if not exists meta jsonb not null default '{}';

create index if not exists kitchen_recipes_fav_idx
  on kitchen_recipes (is_favourite, title)
  where archived_at is null;

alter table kitchen_lpg_logs
  add column if not exists provider text,
  add column if not exists meta jsonb not null default '{}';

alter table meal_plans
  add column if not exists meta jsonb not null default '{}';

alter table shopping_lists
  add column if not exists meta jsonb not null default '{}';

alter table shopping_items
  add column if not exists is_wishlist boolean not null default false,
  add column if not exists meta jsonb not null default '{}';

create index if not exists shopping_items_wishlist_idx
  on shopping_items (is_wishlist, status)
  where archived_at is null;

create table if not exists kitchen_stock_logs (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references kitchen_items(id) on delete cascade,
  change_qty numeric(14,2) not null default 0,
  reason text not null default 'corrected' check (reason in ('purchased', 'used', 'wasted', 'expired', 'corrected')),
  logged_at timestamptz not null default now(),
  price_inr numeric(14,2),
  note text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists kitchen_stock_logs_item_idx
  on kitchen_stock_logs (item_id, logged_at desc)
  where archived_at is null;
drop trigger if exists trg_kitchen_stock_logs_updated_at on kitchen_stock_logs;
create trigger trg_kitchen_stock_logs_updated_at
  before update on kitchen_stock_logs
  for each row execute function set_updated_at();

create table if not exists shopping_catalogue (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text not null,
  usual_unit text not null default 'pcs',
  custom_unit text,
  category text not null default 'Grocery',
  last_price numeric(14,2),
  times_bought int not null default 1,
  price_history jsonb not null default '[]',
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists shopping_catalogue_key_idx
  on shopping_catalogue (name_key, times_bought desc)
  where archived_at is null;
drop trigger if exists trg_shopping_catalogue_updated_at on shopping_catalogue;
create trigger trg_shopping_catalogue_updated_at
  before update on shopping_catalogue
  for each row execute function set_updated_at();

create table if not exists shopping_trips (
  id uuid primary key default gen_random_uuid(),
  list_id uuid references shopping_lists(id) on delete set null,
  list_name text not null default 'Shopping Trip',
  store_name text,
  budget_amount numeric(14,2),
  estimated_total numeric(14,2) not null default 0,
  actual_total numeric(14,2) not null default 0,
  item_count int not null default 0,
  completed_at timestamptz not null default now(),
  items jsonb not null default '[]',
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists shopping_trips_completed_idx
  on shopping_trips (completed_at desc)
  where archived_at is null;
drop trigger if exists trg_shopping_trips_updated_at on shopping_trips;
create trigger trg_shopping_trips_updated_at
  before update on shopping_trips
  for each row execute function set_updated_at();
