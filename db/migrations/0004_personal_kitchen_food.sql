-- 0004_personal_kitchen_food.sql
-- Personal Kitchen & Food group tables (Pantry, Meal Planner, Shopping Lists)

create table if not exists kitchen_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'staples',
  storage_zone text not null default 'pantry' check (storage_zone in ('pantry', 'fridge', 'freezer', 'spice_rack', 'cellar')),
  quantity numeric(14,2) not null default 0,
  unit text not null default 'pcs',
  min_threshold numeric(14,2) not null default 1,
  unit_price numeric(14,2) not null default 0,
  expiry_date date,
  stock_status text not null default 'in_stock' check (stock_status in ('in_stock', 'low', 'out', 'expired')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists kitchen_items_stock_idx on kitchen_items (stock_status, storage_zone, expiry_date) where archived_at is null;
drop trigger if exists trg_kitchen_items_updated_at on kitchen_items;
create trigger trg_kitchen_items_updated_at before update on kitchen_items for each row execute function set_updated_at();

create table if not exists kitchen_recipes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  cuisine text not null default 'Indian',
  prep_minutes int not null default 30,
  servings int not null default 2,
  calories_per_serving int not null default 450,
  protein_grams numeric(8,2) not null default 18,
  instructions text,
  ingredients jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists kitchen_recipes_cuisine_idx on kitchen_recipes (cuisine) where archived_at is null;
drop trigger if exists trg_kitchen_recipes_updated_at on kitchen_recipes;
create trigger trg_kitchen_recipes_updated_at before update on kitchen_recipes for each row execute function set_updated_at();

create table if not exists kitchen_lpg_logs (
  id uuid primary key default gen_random_uuid(),
  cylinder_label text not null default 'Cylinder-1',
  connected_date date not null default current_date,
  depleted_date date,
  weight_kg numeric(6,2) not null default 14.20,
  refill_cost numeric(14,2) not null default 903.00,
  days_lasted int,
  status text not null default 'active' check (status in ('active', 'empty', 'spare')),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists kitchen_lpg_logs_idx on kitchen_lpg_logs (status, connected_date desc) where archived_at is null;
drop trigger if exists trg_kitchen_lpg_logs_updated_at on kitchen_lpg_logs;
create trigger trg_kitchen_lpg_logs_updated_at before update on kitchen_lpg_logs for each row execute function set_updated_at();

create table if not exists meal_plans (
  id uuid primary key default gen_random_uuid(),
  week_start_date date not null default current_date,
  day_of_week text not null check (day_of_week in ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')),
  meal_slot text not null check (meal_slot in ('breakfast', 'lunch', 'snack', 'dinner')),
  recipe_id uuid references kitchen_recipes(id) on delete set null,
  dish_name text not null,
  calories int not null default 0,
  protein_grams numeric(8,2) not null default 0,
  status text not null default 'planned' check (status in ('planned', 'cooked', 'skipped')),
  grocery_items jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists meal_plans_week_idx on meal_plans (week_start_date desc, day_of_week, meal_slot) where archived_at is null;
drop trigger if exists trg_meal_plans_updated_at on meal_plans;
create trigger trg_meal_plans_updated_at before update on meal_plans for each row execute function set_updated_at();

create table if not exists shopping_lists (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  list_type text not null default 'groceries' check (list_type in ('groceries', 'household', 'online', 'pharmacy', 'wishlist', 'custom')),
  store_name text,
  budget_amount numeric(14,2) not null default 0,
  status text not null default 'active' check (status in ('active', 'completed', 'archived')),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists shopping_lists_type_idx on shopping_lists (list_type, status) where archived_at is null;
drop trigger if exists trg_shopping_lists_updated_at on shopping_lists;
create trigger trg_shopping_lists_updated_at before update on shopping_lists for each row execute function set_updated_at();

create table if not exists shopping_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid references shopping_lists(id) on delete cascade,
  name text not null,
  category text not null default 'general',
  quantity numeric(14,2) not null default 1,
  unit text not null default 'pcs',
  estimated_price numeric(14,2) not null default 0,
  actual_price numeric(14,2) not null default 0,
  store_name text,
  source_module text,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'pending' check (status in ('pending', 'checked', 'deferred')),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists shopping_items_list_idx on shopping_items (list_id, status, priority) where archived_at is null;
drop trigger if exists trg_shopping_items_updated_at on shopping_items;
create trigger trg_shopping_items_updated_at before update on shopping_items for each row execute function set_updated_at();
