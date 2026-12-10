-- 0002_personal_money.sql
-- Shared updated_at trigger + private file_attachments + Personal Money group tables
-- (Tax & TDS, FD & SIP Ladder, Portfolio, Cards & Rewards, Bills, Expense Splitter)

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

-- 1. Tax & TDS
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

-- 2. FD & SIP Ladder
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

-- 3. Portfolio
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

-- 4. Cards & Rewards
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

-- 5. Bills (Subscriptions + Utility Meters + Dues)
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

-- 6. Expense Splitter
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
