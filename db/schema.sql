-- =============================================================================
-- Personal-Record Consolidated PostgreSQL Schema (db/schema.sql)
-- Target: Neon Postgres (via Vercel) + Drizzle ORM (@neondatabase/serverless)
-- Every statement is idempotent (IF NOT EXISTS / CREATE OR REPLACE) and safe to re-run.
-- =============================================================================

create extension if not exists pgcrypto;

create table if not exists schema_migrations (
  filename text primary key,
  checksum text not null,
  applied_at timestamptz not null default now()
);

-- =============================================================================
-- 0001_security.sql — Sessions, Auth Attempts, IP Subnet Lockouts, Audit Log
-- =============================================================================

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  is_admin boolean not null default false,
  csrf_token text,
  sensitive_unlocked_until timestamptz,
  admin_elevated_until timestamptz,
  ip inet,
  user_agent text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create table if not exists auth_attempts (
  id bigserial primary key,
  ip inet not null,
  subnet cidr not null,
  success boolean not null,
  scope text not null default 'site',
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists auth_attempts_subnet_idx on auth_attempts (subnet, created_at desc);

create table if not exists ip_failures (
  subnet cidr primary key,
  fail_count int not null default 0,
  last_fail_at timestamptz not null default now()
);

create table if not exists ip_blocks (
  subnet cidr primary key,
  reason text not null default 'too_many_failed_logins',
  blocked_at timestamptz not null default now(),
  blocked_until timestamptz,
  strike_count int not null default 1,
  released_at timestamptz,
  released_by text
);

create table if not exists ip_allowlist (
  subnet cidr primary key,
  label text,
  created_at timestamptz not null default now()
);

create table if not exists app_settings (
  key text primary key,
  value text,
  is_secret boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists module_states (
  module_id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists module_states_updated_idx on module_states (updated_at desc);

create table if not exists audit_log (
  id bigserial primary key,
  actor text not null,
  action text not null,
  target text,
  meta jsonb not null default '{}',
  ip inet,
  created_at timestamptz not null default now()
);

create table if not exists notifications_outbox (
  id bigserial primary key,
  channel text not null default 'email',
  to_addr text,
  subject text,
  body text not null,
  status text not null default 'pending',
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create or replace function is_ip_blocked(p_ip inet) returns boolean
language sql stable as $$
  select exists (
    select 1 from ip_blocks b
    where b.released_at is null
      and (b.blocked_until is null or b.blocked_until > now())
      and p_ip <<= b.subnet
  ) and not exists (
    select 1 from ip_allowlist a where p_ip <<= a.subnet
  );
$$;

create or replace function register_login_failure(
  p_ip inet,
  p_max int default 3,
  p_window interval default interval '1 hour',
  p_block interval default interval '24 hours'
) returns table (is_locked boolean, attempts_left int)
language plpgsql as $$
declare
  v_subnet cidr;
  v_count int;
begin
  v_subnet := network(set_masklen(p_ip, case when family(p_ip) = 4 then 24 else 64 end));

  if exists (select 1 from ip_allowlist a where p_ip <<= a.subnet) then
    return query select false, p_max;
    return;
  end if;

  insert into ip_failures as f (subnet, fail_count, last_fail_at)
  values (v_subnet, 1, now())
  on conflict (subnet) do update set
    fail_count = case when f.last_fail_at < now() - p_window then 1 else f.fail_count + 1 end,
    last_fail_at = now()
  returning f.fail_count into v_count;

  if v_count >= p_max then
    insert into ip_blocks as b (subnet, blocked_until)
    values (v_subnet, now() + p_block)
    on conflict (subnet) do update set
      blocked_at = now(),
      blocked_until = now() + p_block,
      strike_count = b.strike_count + 1,
      released_at = null,
      released_by = null;
    update ip_failures set fail_count = 0 where subnet = v_subnet;
    return query select true, 0;
  else
    return query select false, greatest(p_max - v_count, 0);
  end if;
end;
$$;

create or replace function register_login_success(p_ip inet) returns void
language sql as $$
  delete from ip_failures
  where subnet = network(set_masklen(p_ip, case when family(p_ip) = 4 then 24 else 64 end));
$$;

-- =============================================================================
-- 0002_personal_money.sql — Shared Trigger, File Attachments, Personal · Money
-- =============================================================================

create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create table if not exists file_attachments (
  id uuid primary key default gen_random_uuid(),
  module_id text not null,
  record_id uuid,
  file_name text not null,
  content_type text not null default 'application/octet-stream',
  byte_size bigint not null default 0,
  storage_provider text not null default 'vercel_blob' check (storage_provider in ('vercel_blob', 'inline_encrypted')),
  blob_path text not null,
  is_client_encrypted boolean not null default false,
  encryption_iv text,
  encryption_salt text,
  kdf_iterations int default 310000,
  checksum_sha256 text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists file_attachments_module_idx on file_attachments (module_id, record_id) where archived_at is null;
drop trigger if exists trg_file_attachments_updated_at on file_attachments;
create trigger trg_file_attachments_updated_at before update on file_attachments for each row execute function set_updated_at();

create table if not exists tax_profiles (
  id uuid primary key default gen_random_uuid(),
  fiscal_year text not null default '2025-26',
  gross_salary numeric(14,2) not null default 0,
  hra_exempt numeric(14,2) not null default 0,
  sec_80c numeric(14,2) not null default 0,
  sec_80d numeric(14,2) not null default 0,
  home_loan_interest numeric(14,2) not null default 0,
  other_deductions numeric(14,2) not null default 0,
  preferred_regime text not null default 'new' check (preferred_regime in ('old', 'new')),
  status text not null default 'active' check (status in ('draft', 'active', 'filed', 'archived')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists tax_profiles_fy_idx on tax_profiles (fiscal_year, status) where archived_at is null;
drop trigger if exists trg_tax_profiles_updated_at on tax_profiles;
create trigger trg_tax_profiles_updated_at before update on tax_profiles for each row execute function set_updated_at();

create table if not exists tax_tds_entries (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references tax_profiles(id) on delete cascade,
  deductor_name text not null,
  deductor_tan text,
  section_code text not null default '192',
  quarter text not null default 'Q1' check (quarter in ('Q1', 'Q2', 'Q3', 'Q4')),
  entry_date date not null default current_date,
  amount_paid numeric(14,2) not null default 0,
  tds_deducted numeric(14,2) not null default 0,
  status text not null default 'matched' check (status in ('matched', 'mismatch', 'pending')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists tax_tds_entries_profile_idx on tax_tds_entries (profile_id, entry_date desc) where archived_at is null;
drop trigger if exists trg_tax_tds_entries_updated_at on tax_tds_entries;
create trigger trg_tax_tds_entries_updated_at before update on tax_tds_entries for each row execute function set_updated_at();

create table if not exists fd_sip_instruments (
  id uuid primary key default gen_random_uuid(),
  instrument_type text not null default 'fd' check (instrument_type in ('fd', 'sip', 'rd', 'bond')),
  institution text not null,
  name text not null,
  principal_amount numeric(14,2) not null default 0,
  monthly_installment numeric(14,2) not null default 0,
  interest_rate numeric(6,3) not null default 7.000,
  compounding text not null default 'quarterly' check (compounding in ('monthly', 'quarterly', 'half_yearly', 'yearly', 'maturity')),
  start_date date not null default current_date,
  maturity_date date,
  maturity_amount numeric(14,2) not null default 0,
  auto_renew boolean not null default false,
  status text not null default 'active' check (status in ('active', 'matured', 'closed')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists fd_sip_maturity_idx on fd_sip_instruments (instrument_type, status, maturity_date) where archived_at is null;
drop trigger if exists trg_fd_sip_instruments_updated_at on fd_sip_instruments;
create trigger trg_fd_sip_instruments_updated_at before update on fd_sip_instruments for each row execute function set_updated_at();

create table if not exists portfolio_holdings (
  id uuid primary key default gen_random_uuid(),
  symbol text not null,
  name text not null,
  asset_class text not null default 'equity' check (asset_class in ('equity', 'mutual_fund', 'gold', 'epf_ppf', 'debt', 'crypto', 'cash')),
  quantity numeric(18,6) not null default 0,
  avg_buy_price numeric(14,2) not null default 0,
  current_price numeric(14,2) not null default 0,
  invested_amount numeric(14,2) not null default 0,
  current_value numeric(14,2) not null default 0,
  target_allocation_pct numeric(5,2) not null default 0,
  status text not null default 'active' check (status in ('active', 'sold', 'watchlist')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists portfolio_holdings_asset_idx on portfolio_holdings (asset_class, status) where archived_at is null;
drop trigger if exists trg_portfolio_holdings_updated_at on portfolio_holdings;
create trigger trg_portfolio_holdings_updated_at before update on portfolio_holdings for each row execute function set_updated_at();

create table if not exists credit_cards (
  id uuid primary key default gen_random_uuid(),
  bank_name text not null,
  card_name text not null,
  network text not null default 'visa' check (network in ('visa', 'mastercard', 'rupay', 'amex', 'diners')),
  last4_encrypted text,
  credit_limit numeric(14,2) not null default 0,
  current_spend numeric(14,2) not null default 0,
  fee_waiver_target numeric(14,2) not null default 0,
  annual_fee numeric(14,2) not null default 0,
  base_reward_rate numeric(6,3) not null default 1.000,
  reward_points_balance numeric(14,2) not null default 0,
  point_value_inr numeric(8,4) not null default 0.2500,
  lounge_quota_total int not null default 0,
  lounge_quota_used int not null default 0,
  statement_day int not null default 15,
  due_day int not null default 5,
  renewal_date date,
  status text not null default 'active' check (status in ('active', 'frozen', 'closed')),
  category_multipliers jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists credit_cards_status_idx on credit_cards (status, renewal_date) where archived_at is null;
drop trigger if exists trg_credit_cards_updated_at on credit_cards;
create trigger trg_credit_cards_updated_at before update on credit_cards for each row execute function set_updated_at();

create table if not exists subscriptions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  provider text,
  category text not null default 'software',
  amount numeric(14,2) not null default 0,
  currency text not null default 'INR',
  billing_cycle text not null default 'monthly' check (billing_cycle in ('weekly', 'monthly', 'quarterly', 'yearly', 'one_time')),
  next_due_date date not null default current_date,
  auto_pay boolean not null default true,
  usage_count_monthly int not null default 0,
  status text not null default 'active' check (status in ('active', 'paused', 'cancelled')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists subscriptions_due_idx on subscriptions (status, next_due_date) where archived_at is null;
drop trigger if exists trg_subscriptions_updated_at on subscriptions;
create trigger trg_subscriptions_updated_at before update on subscriptions for each row execute function set_updated_at();

create table if not exists utility_meter_readings (
  id uuid primary key default gen_random_uuid(),
  utility_type text not null default 'electricity' check (utility_type in ('electricity', 'water', 'gas', 'solar', 'broadband')),
  meter_identifier text not null default 'MAIN-01',
  reading_date date not null default current_date,
  previous_reading numeric(14,2) not null default 0,
  current_reading numeric(14,2) not null default 0,
  units_consumed numeric(14,2) not null default 0,
  tariff_rate numeric(10,4) not null default 0,
  bill_amount numeric(14,2) not null default 0,
  due_date date,
  status text not null default 'unpaid' check (status in ('unpaid', 'paid', 'disputed', 'estimated')),
  anomaly_flag boolean not null default false,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists utility_meter_readings_idx on utility_meter_readings (utility_type, reading_date desc, status) where archived_at is null;
drop trigger if exists trg_utility_meter_readings_updated_at on utility_meter_readings;
create trigger trg_utility_meter_readings_updated_at before update on utility_meter_readings for each row execute function set_updated_at();

create table if not exists expense_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  currency text not null default 'INR',
  status text not null default 'active' check (status in ('active', 'settled', 'archived')),
  members jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists expense_groups_status_idx on expense_groups (status) where archived_at is null;
drop trigger if exists trg_expense_groups_updated_at on expense_groups;
create trigger trg_expense_groups_updated_at before update on expense_groups for each row execute function set_updated_at();

create table if not exists expense_entries (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references expense_groups(id) on delete cascade,
  title text not null,
  paid_by text not null,
  amount numeric(14,2) not null default 0,
  expense_date date not null default current_date,
  split_mode text not null default 'equal' check (split_mode in ('equal', 'exact', 'percentage', 'settlement')),
  status text not null default 'open' check (status in ('open', 'settled')),
  splits jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists expense_entries_group_idx on expense_entries (group_id, expense_date desc) where archived_at is null;
drop trigger if exists trg_expense_entries_updated_at on expense_entries;
create trigger trg_expense_entries_updated_at before update on expense_entries for each row execute function set_updated_at();

-- =============================================================================
-- 0003_personal_home.sql — Personal · Home
-- =============================================================================

create table if not exists home_rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  floor_level text not null default 'Ground',
  room_type text not null default 'living',
  notes text,
  sort_order int not null default 0,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists home_rooms_sort_idx on home_rooms (sort_order, name) where archived_at is null;
drop trigger if exists trg_home_rooms_updated_at on home_rooms;
create trigger trg_home_rooms_updated_at before update on home_rooms for each row execute function set_updated_at();

create table if not exists home_items (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references home_rooms(id) on delete set null,
  name text not null,
  category text not null default 'appliance',
  brand text,
  model_number text,
  serial_encrypted text,
  serial_iv text,
  serial_salt text,
  purchase_date date,
  purchase_price numeric(14,2) not null default 0,
  current_value numeric(14,2) not null default 0,
  warranty_expiry_date date,
  quantity int not null default 1,
  condition_status text not null default 'good' check (condition_status in ('excellent', 'good', 'fair', 'needs_repair', 'retired')),
  is_wishlist boolean not null default false,
  attachment_id uuid references file_attachments(id) on delete set null,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists home_items_room_idx on home_items (room_id, condition_status, warranty_expiry_date) where archived_at is null;
drop trigger if exists trg_home_items_updated_at on home_items;
create trigger trg_home_items_updated_at before update on home_items for each row execute function set_updated_at();

create table if not exists home_maintenance_tasks (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references home_rooms(id) on delete set null,
  item_id uuid references home_items(id) on delete set null,
  title text not null,
  category text not null default 'general',
  vendor_name text,
  vendor_phone text,
  frequency_days int not null default 90,
  last_completed_date date,
  next_due_date date not null default current_date,
  warranty_expiry_date date,
  estimated_cost numeric(14,2) not null default 0,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  status text not null default 'scheduled' check (status in ('scheduled', 'due', 'overdue', 'completed', 'paused')),
  notes text,
  service_history jsonb not null default '[]',
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists home_maintenance_tasks_due_idx on home_maintenance_tasks (status, next_due_date, priority) where archived_at is null;
create index if not exists home_maintenance_tasks_warranty_idx on home_maintenance_tasks (warranty_expiry_date asc) where archived_at is null and warranty_expiry_date is not null;
drop trigger if exists trg_home_maintenance_tasks_updated_at on home_maintenance_tasks;
create trigger trg_home_maintenance_tasks_updated_at before update on home_maintenance_tasks for each row execute function set_updated_at();

-- =============================================================================
-- 0004_personal_kitchen_food.sql — Personal · Kitchen & Food
-- =============================================================================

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
  is_favourite boolean not null default false,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists kitchen_recipes_cuisine_idx on kitchen_recipes (cuisine) where archived_at is null;
create index if not exists kitchen_recipes_fav_idx on kitchen_recipes (is_favourite, title) where archived_at is null;
drop trigger if exists trg_kitchen_recipes_updated_at on kitchen_recipes;
create trigger trg_kitchen_recipes_updated_at before update on kitchen_recipes for each row execute function set_updated_at();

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
create index if not exists kitchen_stock_logs_item_idx on kitchen_stock_logs (item_id, logged_at desc) where archived_at is null;
drop trigger if exists trg_kitchen_stock_logs_updated_at on kitchen_stock_logs;
create trigger trg_kitchen_stock_logs_updated_at before update on kitchen_stock_logs for each row execute function set_updated_at();

create table if not exists kitchen_lpg_logs (
  id uuid primary key default gen_random_uuid(),
  cylinder_label text not null default 'Cylinder-1',
  connected_date date not null default current_date,
  depleted_date date,
  weight_kg numeric(6,2) not null default 14.20,
  refill_cost numeric(14,2) not null default 903.00,
  days_lasted int,
  status text not null default 'active' check (status in ('active', 'empty', 'spare')),
  provider text,
  meta jsonb not null default '{}',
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
  meta jsonb not null default '{}',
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
  meta jsonb not null default '{}',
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
  is_wishlist boolean not null default false,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists shopping_items_list_idx on shopping_items (list_id, status, priority) where archived_at is null;
create index if not exists shopping_items_wishlist_idx on shopping_items (is_wishlist, status) where archived_at is null;
drop trigger if exists trg_shopping_items_updated_at on shopping_items;
create trigger trg_shopping_items_updated_at before update on shopping_items for each row execute function set_updated_at();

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
create index if not exists shopping_catalogue_key_idx on shopping_catalogue (name_key, times_bought desc) where archived_at is null;
drop trigger if exists trg_shopping_catalogue_updated_at on shopping_catalogue;
create trigger trg_shopping_catalogue_updated_at before update on shopping_catalogue for each row execute function set_updated_at();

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
create index if not exists shopping_trips_completed_idx on shopping_trips (completed_at desc) where archived_at is null;
drop trigger if exists trg_shopping_trips_updated_at on shopping_trips;
create trigger trg_shopping_trips_updated_at before update on shopping_trips for each row execute function set_updated_at();

-- =============================================================================
-- 0005_personal_wardrobe_things.sql — Personal · Wardrobe & Things
-- =============================================================================

create table if not exists wardrobe_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'top' check (category in ('top', 'bottom', 'outerwear', 'footwear', 'ethnic', 'accessory', 'activewear', 'formal')),
  brand text,
  color text,
  size_label text,
  season text not null default 'all' check (season in ('all', 'summer', 'monsoon', 'winter')),
  purchase_date date,
  purchase_price numeric(14,2) not null default 0,
  wear_count int not null default 0,
  last_worn_date date,
  care_status text not null default 'clean' check (care_status in ('clean', 'laundry', 'dry_clean', 'tailor', 'archived')),
  attachment_id uuid references file_attachments(id) on delete set null,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists wardrobe_items_care_idx on wardrobe_items (category, care_status, last_worn_date) where archived_at is null;
drop trigger if exists trg_wardrobe_items_updated_at on wardrobe_items;
create trigger trg_wardrobe_items_updated_at before update on wardrobe_items for each row execute function set_updated_at();

create table if not exists wardrobe_outfits (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  occasion text not null default 'casual',
  season text not null default 'all' check (season in ('all', 'summer', 'monsoon', 'winter')),
  rating int not null default 5 check (rating between 1 and 5),
  wear_count int not null default 0,
  last_worn_date date,
  item_ids uuid[] not null default '{}',
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists wardrobe_outfits_occasion_idx on wardrobe_outfits (occasion, last_worn_date desc) where archived_at is null;
drop trigger if exists trg_wardrobe_outfits_updated_at on wardrobe_outfits;
create trigger trg_wardrobe_outfits_updated_at before update on wardrobe_outfits for each row execute function set_updated_at();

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
create index if not exists wardrobe_wear_logs_item_idx on wardrobe_wear_logs (item_id, worn_date desc) where archived_at is null;
create index if not exists wardrobe_wear_logs_outfit_idx on wardrobe_wear_logs (outfit_id, worn_date desc) where archived_at is null;
drop trigger if exists trg_wardrobe_wear_logs_updated_at on wardrobe_wear_logs;
create trigger trg_wardrobe_wear_logs_updated_at before update on wardrobe_wear_logs for each row execute function set_updated_at();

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
create index if not exists wardrobe_wishlist_cat_idx on wardrobe_wishlist (category, created_at desc) where archived_at is null;
drop trigger if exists trg_wardrobe_wishlist_updated_at on wardrobe_wishlist;
create trigger trg_wardrobe_wishlist_updated_at before update on wardrobe_wishlist for each row execute function set_updated_at();

create table if not exists personal_things (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'electronics',
  brand text,
  model text,
  serial_encrypted text,
  serial_iv text,
  serial_salt text,
  purchase_date date,
  purchase_price numeric(14,2) not null default 0,
  current_value numeric(14,2) not null default 0,
  warranty_expiry_date date,
  location_label text,
  status text not null default 'active' check (status in ('active', 'lent', 'borrowed', 'repair', 'lost', 'retired')),
  borrower_or_lender text,
  due_return_date date,
  attachment_id uuid references file_attachments(id) on delete set null,
  checklist_items jsonb not null default '[]',
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists personal_things_status_idx on personal_things (status, warranty_expiry_date, due_return_date) where archived_at is null;
drop trigger if exists trg_personal_things_updated_at on personal_things;
create trigger trg_personal_things_updated_at before update on personal_things for each row execute function set_updated_at();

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
create index if not exists personal_thing_lends_open_idx on personal_thing_lends (returned_on, expected_return_date) where archived_at is null;
drop trigger if exists trg_personal_thing_lends_updated_at on personal_thing_lends;
create trigger trg_personal_thing_lends_updated_at before update on personal_thing_lends for each row execute function set_updated_at();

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
create index if not exists personal_thing_checklists_name_idx on personal_thing_checklists (name) where archived_at is null;
drop trigger if exists trg_personal_thing_checklists_updated_at on personal_thing_checklists;
create trigger trg_personal_thing_checklists_updated_at before update on personal_thing_checklists for each row execute function set_updated_at();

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
create index if not exists personal_thing_wishlist_cat_idx on personal_thing_wishlist (category, created_at desc) where archived_at is null;
drop trigger if exists trg_personal_thing_wishlist_updated_at on personal_thing_wishlist;
create trigger trg_personal_thing_wishlist_updated_at before update on personal_thing_wishlist for each row execute function set_updated_at();

-- =============================================================================
-- 0006_personal_vault.sql — Personal · Vault (Client-Side AES-GCM Encrypted)
-- =============================================================================

create table if not exists vault_documents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  doc_category text not null default 'identity' check (doc_category in ('identity', 'passport', 'tax', 'insurance', 'property', 'medical', 'vehicle', 'certificate', 'other')),
  issuer text,
  issue_date date,
  expiry_date date,
  reminder_days int not null default 30,
  status text not null default 'active' check (status in ('active', 'expiring', 'expired', 'revoked')),
  encrypted_payload text not null,
  iv text not null,
  salt text not null,
  kdf_iterations int not null default 310000,
  attachment_id uuid references file_attachments(id) on delete set null,
  search_summary text,
  meta jsonb not null default '{}',
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(issuer, '') || ' ' || coalesce(doc_category, '') || ' ' || coalesce(search_summary, ''))
  ) stored,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists vault_documents_expiry_idx on vault_documents (doc_category, status, expiry_date) where archived_at is null;
create index if not exists vault_documents_reminder_idx on vault_documents (expiry_date, reminder_days) where archived_at is null and expiry_date is not null;
create index if not exists vault_documents_search_idx on vault_documents using gin (search_vector);
drop trigger if exists trg_vault_documents_updated_at on vault_documents;
create trigger trg_vault_documents_updated_at before update on vault_documents for each row execute function set_updated_at();

create table if not exists vault_notes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  entry_type text not null default 'note' check (entry_type in ('note', 'number', 'checklist', 'contact', 'credentials')),
  category text not null default 'general',
  is_pinned boolean not null default false,
  is_encrypted boolean not null default true,
  plaintext_body text,
  encrypted_payload text,
  iv text,
  salt text,
  kdf_iterations int not null default 310000,
  status text not null default 'active' check (status in ('active', 'locked', 'trashed')),
  meta jsonb not null default '{}',
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(category, '') || ' ' || coalesce(plaintext_body, ''))
  ) stored,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists vault_notes_type_idx on vault_notes (entry_type, status, is_pinned) where archived_at is null;
create index if not exists vault_notes_search_idx on vault_notes using gin (search_vector);
drop trigger if exists trg_vault_notes_updated_at on vault_notes;
create trigger trg_vault_notes_updated_at before update on vault_notes for each row execute function set_updated_at();

-- =============================================================================
-- 0007_personal_learn_ai.sql — Personal · Learn & AI
-- =============================================================================

create table if not exists language_flashcards (
  id uuid primary key default gen_random_uuid(),
  language_code text not null default 'hi',
  topic text not null default 'Daily',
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
create index if not exists language_flashcards_topic_idx on language_flashcards (language_code, topic) where archived_at is null;
drop trigger if exists trg_language_flashcards_updated_at on language_flashcards;
create trigger trg_language_flashcards_updated_at before update on language_flashcards for each row execute function set_updated_at();

create table if not exists inbox_triage_items (
  id uuid primary key default gen_random_uuid(),
  sender text,
  subject text not null,
  snippet text,
  quadrant text not null default 'do_first' check (quadrant in ('do_first', 'schedule', 'delegate', 'eliminate')),
  urgency text not null default 'medium' check (urgency in ('low', 'medium', 'high', 'critical')),
  priority_score int not null default 50,
  due_date date,
  suggested_reply text,
  action_items jsonb not null default '[]',
  status text not null default 'untriaged' check (status in ('untriaged', 'action_needed', 'waiting', 'replied', 'done')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists inbox_triage_quadrant_idx on inbox_triage_items (quadrant, status, due_date) where archived_at is null;
create index if not exists inbox_triage_due_idx on inbox_triage_items (status, due_date) where archived_at is null and due_date is not null;
drop trigger if exists trg_inbox_triage_items_updated_at on inbox_triage_items;
create trigger trg_inbox_triage_items_updated_at before update on inbox_triage_items for each row execute function set_updated_at();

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
create index if not exists inbox_writing_samples_active_idx on inbox_writing_samples (updated_at desc) where archived_at is null;
drop trigger if exists trg_inbox_writing_samples_updated_at on inbox_writing_samples;
create trigger trg_inbox_writing_samples_updated_at before update on inbox_writing_samples for each row execute function set_updated_at();

-- =============================================================================
-- 0008_professional_network_security.sql — Professional · Network & Security
-- =============================================================================

create table if not exists firewall_reviews (
  id uuid primary key default gen_random_uuid(),
  ruleset_name text not null,
  platform text not null default 'iptables' check (platform in ('iptables', 'aws_sg', 'cisco_acl', 'nftables', 'palo_alto', 'generic')),
  rule_count int not null default 0,
  critical_count int not null default 0,
  high_count int not null default 0,
  risk_score numeric(5,2) not null default 0,
  status text not null default 'open' check (status in ('open', 'remediated', 'accepted_risk')),
  raw_rules text,
  findings jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists firewall_reviews_status_idx on firewall_reviews (platform, status, risk_score desc) where archived_at is null;
drop trigger if exists trg_firewall_reviews_updated_at on firewall_reviews;
create trigger trg_firewall_reviews_updated_at before update on firewall_reviews for each row execute function set_updated_at();

create table if not exists tracked_certificates (
  id uuid primary key default gen_random_uuid(),
  hostname text not null,
  port int not null default 443,
  issuer text,
  subject_cn text,
  serial_number text,
  valid_from timestamptz,
  valid_to timestamptz,
  days_remaining int,
  protocol text,
  cipher text,
  caa_present boolean not null default false,
  alert_threshold_days int not null default 30,
  last_checked_at timestamptz,
  status text not null default 'healthy' check (status in ('healthy', 'expiring_soon', 'expired', 'unreachable')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists tracked_certificates_expiry_idx on tracked_certificates (status, valid_to, hostname) where archived_at is null;
drop trigger if exists trg_tracked_certificates_updated_at on tracked_certificates;
create trigger trg_tracked_certificates_updated_at before update on tracked_certificates for each row execute function set_updated_at();

create table if not exists network_changes (
  id uuid primary key default gen_random_uuid(),
  rfc_number text not null,
  title text not null,
  environment text not null default 'production' check (environment in ('production', 'staging', 'core_wan', 'datacenter', 'cloud_vpc', 'dr')),
  risk_level text not null default 'medium' check (risk_level in ('low', 'medium', 'high', 'critical')),
  blast_radius_score int not null default 0,
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  implementer text,
  approver text,
  status text not null default 'draft' check (status in ('draft', 'cab_review', 'approved', 'in_progress', 'completed', 'rolled_back', 'cancelled')),
  pre_checks jsonb not null default '[]',
  implementation_steps jsonb not null default '[]',
  rollback_plan text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists network_changes_sched_idx on network_changes (status, risk_level, scheduled_start desc) where archived_at is null;
drop trigger if exists trg_network_changes_updated_at on network_changes;
create trigger trg_network_changes_updated_at before update on network_changes for each row execute function set_updated_at();

create table if not exists phishing_inspections (
  id uuid primary key default gen_random_uuid(),
  target_url text not null,
  hostname text,
  verdict text not null default 'unknown' check (verdict in ('safe', 'suspicious', 'malicious', 'unknown')),
  risk_score int not null default 0,
  spf_status text,
  dkim_status text,
  dmarc_status text,
  redirect_hops jsonb not null default '[]',
  indicators jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists phishing_inspections_verdict_idx on phishing_inspections (verdict, risk_score desc, created_at desc) where archived_at is null;
drop trigger if exists trg_phishing_inspections_updated_at on phishing_inspections;
create trigger trg_phishing_inspections_updated_at before update on phishing_inspections for each row execute function set_updated_at();

create table if not exists secret_scan_audits (
  id uuid primary key default gen_random_uuid(),
  scan_label text not null,
  source_type text not null default 'snippet' check (source_type in ('snippet', 'env_file', 'config', 'git_diff', 'ci_log')),
  finding_count int not null default 0,
  highest_severity text not null default 'none' check (highest_severity in ('none', 'low', 'medium', 'high', 'critical')),
  status text not null default 'open' check (status in ('open', 'rotated', 'false_positive')),
  masked_findings jsonb not null default '[]',
  allowlist_patterns text[] not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists secret_scan_audits_sev_idx on secret_scan_audits (highest_severity, status, created_at desc) where archived_at is null;
drop trigger if exists trg_secret_scan_audits_updated_at on secret_scan_audits;
create trigger trg_secret_scan_audits_updated_at before update on secret_scan_audits for each row execute function set_updated_at();

create table if not exists log_analyses (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  log_source text not null default 'syslog' check (log_source in ('syslog', 'nginx', 'sshd', 'firewall', 'kubernetes', 'application')),
  total_lines int not null default 0,
  error_count int not null default 0,
  warn_count int not null default 0,
  critical_count int not null default 0,
  status text not null default 'analyzed' check (status in ('analyzed', 'investigating', 'resolved')),
  top_offenders jsonb not null default '[]',
  clusters jsonb not null default '[]',
  root_cause_summary text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists log_analyses_source_idx on log_analyses (log_source, status, created_at desc) where archived_at is null;
drop trigger if exists trg_log_analyses_updated_at on log_analyses;
create trigger trg_log_analyses_updated_at before update on log_analyses for each row execute function set_updated_at();

-- =============================================================================
-- 0009_professional_cloud_platform.sql — Professional · Cloud & Platform
-- =============================================================================

create table if not exists iac_resources (
  id uuid primary key default gen_random_uuid(),
  resource_address text not null,
  provider text not null default 'aws' check (provider in ('aws', 'gcp', 'azure', 'cloudflare', 'kubernetes', 'on_prem')),
  resource_type text not null,
  environment text not null default 'production',
  drifted boolean not null default false,
  monthly_cost_usd numeric(14,2) not null default 0,
  projected_cost_usd numeric(14,2) not null default 0,
  status text not null default 'in_sync' check (status in ('in_sync', 'drifted', 'remediated', 'ignored')),
  iac_spec jsonb not null default '{}',
  live_spec jsonb not null default '{}',
  finops_recommendations jsonb not null default '[]',
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists iac_resources_drift_idx on iac_resources (provider, status, drifted) where archived_at is null;
drop trigger if exists trg_iac_resources_updated_at on iac_resources;
create trigger trg_iac_resources_updated_at before update on iac_resources for each row execute function set_updated_at();

create table if not exists sre_runbooks (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  title text not null,
  service_name text not null,
  severity_tier text not null default 'sev2' check (severity_tier in ('sev1', 'sev2', 'sev3', 'sev4', 'maintenance')),
  summary text,
  body_markdown text,
  parameters jsonb not null default '[]',
  steps jsonb not null default '[]',
  execution_history jsonb not null default '[]',
  versions jsonb not null default '[]',
  last_reviewed_at timestamptz not null default now(),
  meta jsonb not null default '{}',
  status text not null default 'active' check (status in ('active', 'draft', 'deprecated')),
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(service_name, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(body_markdown, ''))
  ) stored,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists sre_runbooks_service_idx on sre_runbooks (service_name, severity_tier, status) where archived_at is null;
create index if not exists sre_runbooks_search_idx on sre_runbooks using gin (search_vector);
drop trigger if exists trg_sre_runbooks_updated_at on sre_runbooks;
create trigger trg_sre_runbooks_updated_at before update on sre_runbooks for each row execute function set_updated_at();

create table if not exists dr_services (
  id uuid primary key default gen_random_uuid(),
  service_name text not null,
  tier text not null default 'tier_1_business_critical' check (tier in ('tier_0_mission_critical', 'tier_1_business_critical', 'tier_2_operational', 'tier_3_best_effort')),
  target_rto_minutes int not null default 60,
  actual_rto_minutes int,
  target_rpo_minutes int not null default 15,
  actual_rpo_minutes int,
  readiness_score numeric(5,2) not null default 100,
  last_drill_date date,
  next_drill_date date,
  status text not null default 'compliant' check (status in ('compliant', 'at_risk', 'breached', 'untested')),
  drill_notes text,
  dependencies jsonb not null default '[]',
  ingest_token_hash text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists dr_services_tier_idx on dr_services (tier, status, next_drill_date) where archived_at is null;
drop trigger if exists trg_dr_services_updated_at on dr_services;
create trigger trg_dr_services_updated_at before update on dr_services for each row execute function set_updated_at();

create table if not exists homelab_nodes (
  id uuid primary key default gen_random_uuid(),
  node_name text not null,
  node_role text not null default 'proxmox_host' check (node_role in ('proxmox_host', 'nas', 'router', 'docker_host', 'k8s_worker', 'ups', 'switch')),
  ip_address inet,
  cpu_usage_pct numeric(5,2) not null default 0,
  ram_used_gb numeric(10,2) not null default 0,
  ram_total_gb numeric(10,2) not null default 0,
  storage_used_tb numeric(10,3) not null default 0,
  storage_total_tb numeric(10,3) not null default 0,
  power_watts numeric(10,2) not null default 0,
  electricity_rate_inr numeric(8,2) not null default 8.50,
  uptime_hours numeric(12,2) not null default 0,
  status text not null default 'online' check (status in ('online', 'degraded', 'maintenance', 'offline')),
  services jsonb not null default '[]',
  ingest_token_hash text,
  last_heartbeat_at timestamptz,
  public_check_url text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists homelab_nodes_status_idx on homelab_nodes (node_role, status) where archived_at is null;
drop trigger if exists trg_homelab_nodes_updated_at on homelab_nodes;
create trigger trg_homelab_nodes_updated_at before update on homelab_nodes for each row execute function set_updated_at();

-- =============================================================================
-- 0010_professional_productivity_ai.sql — Professional · Productivity & AI
-- =============================================================================

create table if not exists meeting_records (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  meeting_date date not null default current_date,
  attendees text[] not null default '{}',
  transcript_text text,
  summary_markdown text,
  decisions jsonb not null default '[]',
  status text not null default 'actions_open' check (status in ('draft', 'actions_open', 'completed')),
  meta jsonb not null default '{}',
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
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists meeting_action_items_idx on meeting_action_items (meeting_id, status, due_date) where archived_at is null;
create index if not exists meeting_action_items_due_idx on meeting_action_items (due_date asc, priority) where archived_at is null and status <> 'done';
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
  meta jsonb not null default '{}',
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
  choices jsonb not null default '[]',
  correct_index int not null default 0,
  leitner_box int not null default 1 check (leitner_box between 1 and 5),
  ease_factor numeric(4,2) not null default 2.50,
  interval_days int not null default 1,
  next_review_date date not null default current_date,
  review_count int not null default 0,
  status text not null default 'active' check (status in ('active', 'mastered', 'flagged')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists cert_prep_flashcards_review_idx on cert_prep_flashcards (track_id, status, next_review_date, leitner_box) where archived_at is null;
create index if not exists cert_prep_flashcards_due_idx on cert_prep_flashcards (next_review_date asc, status) where archived_at is null;
drop trigger if exists trg_cert_prep_flashcards_updated_at on cert_prep_flashcards;
create trigger trg_cert_prep_flashcards_updated_at before update on cert_prep_flashcards for each row execute function set_updated_at();

-- =============================================================================
-- 0011_professional_business.sql — Professional · Business
-- =============================================================================

create table if not exists gst_invoices (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null default 'tax_invoice' check (doc_type in ('tax_invoice', 'proforma', 'quotation', 'credit_note')),
  invoice_number text not null,
  issue_date date not null default current_date,
  due_date date,
  seller_name text not null,
  seller_gstin text,
  seller_state_code text not null default '27',
  buyer_name text not null,
  buyer_gstin text,
  buyer_state_code text not null default '27',
  supply_type text not null default 'intra_state' check (supply_type in ('intra_state', 'inter_state')),
  taxable_subtotal numeric(14,2) not null default 0,
  cgst_amount numeric(14,2) not null default 0,
  sgst_amount numeric(14,2) not null default 0,
  igst_amount numeric(14,2) not null default 0,
  total_amount numeric(14,2) not null default 0,
  status text not null default 'draft' check (status in ('draft', 'sent', 'paid', 'overdue', 'cancelled')),
  line_items jsonb not null default '[]',
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists gst_invoices_issue_idx on gst_invoices (status, issue_date desc, invoice_number) where archived_at is null;
drop trigger if exists trg_gst_invoices_updated_at on gst_invoices;
create trigger trg_gst_invoices_updated_at before update on gst_invoices for each row execute function set_updated_at();

create table if not exists appointments (
  id uuid primary key default gen_random_uuid(),
  client_name text not null,
  client_email text,
  client_phone text,
  service_title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  timezone text not null default 'Asia/Kolkata',
  fee_amount numeric(14,2) not null default 0,
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid', 'waived', 'refunded')),
  status text not null default 'scheduled' check (status in ('scheduled', 'confirmed', 'completed', 'cancelled', 'no_show')),
  meeting_link text,
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists appointments_window_idx on appointments (starts_at, ends_at, status) where archived_at is null;
drop trigger if exists trg_appointments_updated_at on appointments;
create trigger trg_appointments_updated_at before update on appointments for each row execute function set_updated_at();

create or replace function prevent_appointment_overlap()
returns trigger
language plpgsql
as $$
declare
  conflicting_id uuid;
begin
  if new.ends_at <= new.starts_at then
    raise exception 'Appointment end time must be after start time'
      using errcode = '22023';
  end if;

  if new.archived_at is null and new.status not in ('cancelled', 'no_show') then
    select a.id
      into conflicting_id
      from appointments a
     where a.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
       and a.archived_at is null
       and a.status not in ('cancelled', 'no_show')
       and new.starts_at < a.ends_at
       and new.ends_at > a.starts_at
     limit 1;

    if conflicting_id is not null then
      raise exception 'Double-booking prevented: appointment time window overlaps an existing scheduled/confirmed appointment (%)' , conflicting_id
        using errcode = '23P01';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_appointments_prevent_overlap on appointments;
create trigger trg_appointments_prevent_overlap
  before insert or update of starts_at, ends_at, status, archived_at
  on appointments
  for each row
  execute function prevent_appointment_overlap();

create table if not exists inventory_skus (
  id uuid primary key default gen_random_uuid(),
  sku_code text not null,
  name text not null,
  category text not null default 'general',
  supplier_name text,
  supplier_contact text,
  quantity_on_hand numeric(14,2) not null default 0,
  reorder_point numeric(14,2) not null default 5,
  unit_cost numeric(14,2) not null default 0,
  retail_price numeric(14,2) not null default 0,
  stock_status text not null default 'in_stock' check (stock_status in ('in_stock', 'low_stock', 'out_of_stock', 'discontinued')),
  location_bin text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists inventory_skus_stock_idx on inventory_skus (stock_status, sku_code) where archived_at is null;
drop trigger if exists trg_inventory_skus_updated_at on inventory_skus;
create trigger trg_inventory_skus_updated_at before update on inventory_skus for each row execute function set_updated_at();

create table if not exists inventory_movements (
  id uuid primary key default gen_random_uuid(),
  sku_id uuid not null references inventory_skus(id) on delete cascade,
  movement_type text not null check (movement_type in ('stock_in', 'stock_out', 'adjustment', 'return', 'damage')),
  quantity_delta numeric(14,2) not null,
  unit_cost numeric(14,2) not null default 0,
  reference_note text,
  occurred_at timestamptz not null default now(),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists inventory_movements_sku_idx on inventory_movements (sku_id, occurred_at desc) where archived_at is null;
drop trigger if exists trg_inventory_movements_updated_at on inventory_movements;
create trigger trg_inventory_movements_updated_at before update on inventory_movements for each row execute function set_updated_at();

-- 0012_professional_network_security_ext.sql
alter table if exists firewall_reviews add column if not exists meta jsonb not null default '{}';
alter table if exists network_changes add column if not exists meta jsonb not null default '{}';
alter table if exists phishing_inspections add column if not exists meta jsonb not null default '{}';
alter table if exists log_analyses add column if not exists meta jsonb not null default '{}';

-- 0021_three_level_access.sql
alter table if exists sessions add column if not exists csrf_token text;
alter table if exists sessions add column if not exists sensitive_unlocked_until timestamptz;
alter table if exists sessions add column if not exists admin_elevated_until timestamptz;
create index if not exists sessions_active_csrf_idx on sessions (id) where revoked_at is null;
