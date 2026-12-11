-- =============================================================================
-- Migration 0026: New Personal Modules (STEP 3)
-- 1. Money: insurance_policies, insurance_claims, loan_accounts, loan_repayments,
--    net_worth_snapshots, net_worth_manual_accounts, income_records, payslip_entries
-- 2. Home & Things: vehicles, vehicle_service_logs, vehicle_fuel_logs
-- 3. Vault & Health: health_profiles, health_vitals_logs, health_prescriptions, health_checkups
-- 4. Plan & Learn: calendar_events, recurring_reminders, travel_trips,
--    travel_itinerary_items, travel_packing_items, people_directory, occasion_reminders
-- =============================================================================

-- 1. Insurance (L2 Sensitive)
create table if not exists insurance_policies (
  id uuid primary key default gen_random_uuid(),
  policy_type text not null default 'health' check (policy_type in ('health', 'term_life', 'motor', 'home', 'travel', 'other')),
  insurer text not null,
  policy_number text,
  holder_name text,
  sum_assured numeric(14,2) not null default 0,
  premium_amount numeric(14,2) not null default 0,
  premium_frequency text not null default 'annual' check (premium_frequency in ('monthly', 'quarterly', 'annual', 'one_time')),
  renewal_date date,
  grace_period_days int not null default 30,
  nominee_name text,
  status text not null default 'active' check (status in ('active', 'lapsed', 'expired', 'surrendered')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists insurance_policies_renewal_idx on insurance_policies (status, renewal_date) where archived_at is null;
drop trigger if exists trg_insurance_policies_updated_at on insurance_policies;
create trigger trg_insurance_policies_updated_at before update on insurance_policies for each row execute function set_updated_at();

create table if not exists insurance_claims (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid references insurance_policies(id) on delete set null,
  claim_number text,
  incident_date date not null default current_date,
  claimed_amount numeric(14,2) not null default 0,
  settled_amount numeric(14,2) not null default 0,
  status text not null default 'submitted' check (status in ('draft', 'submitted', 'approved', 'rejected', 'settled')),
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_insurance_claims_updated_at on insurance_claims;
create trigger trg_insurance_claims_updated_at before update on insurance_claims for each row execute function set_updated_at();

-- 2. Loans & Lending (L2 Sensitive)
create table if not exists loan_accounts (
  id uuid primary key default gen_random_uuid(),
  direction text not null default 'borrowed' check (direction in ('borrowed', 'lent')),
  counterparty text not null,
  loan_type text not null default 'personal' check (loan_type in ('home', 'auto', 'personal', 'education', 'credit_emi', 'informal')),
  principal_amount numeric(14,2) not null default 0,
  outstanding_balance numeric(14,2) not null default 0,
  interest_rate numeric(6,3) not null default 0,
  emi_amount numeric(14,2) not null default 0,
  start_date date,
  next_due_date date,
  end_date date,
  status text not null default 'active' check (status in ('active', 'closed', 'overdue', 'written_off')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists loan_accounts_due_idx on loan_accounts (direction, status, next_due_date) where archived_at is null;
drop trigger if exists trg_loan_accounts_updated_at on loan_accounts;
create trigger trg_loan_accounts_updated_at before update on loan_accounts for each row execute function set_updated_at();

create table if not exists loan_repayments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid references loan_accounts(id) on delete cascade,
  paid_on date not null default current_date,
  amount numeric(14,2) not null default 0,
  principal_component numeric(14,2) not null default 0,
  interest_component numeric(14,2) not null default 0,
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_loan_repayments_updated_at on loan_repayments;
create trigger trg_loan_repayments_updated_at before update on loan_repayments for each row execute function set_updated_at();

-- 3. Net Worth (L2 Sensitive)
create table if not exists net_worth_manual_accounts (
  id uuid primary key default gen_random_uuid(),
  account_name text not null,
  bucket text not null default 'asset' check (bucket in ('asset', 'liability')),
  category text not null default 'bank',
  balance_inr numeric(14,2) not null default 0,
  as_of_date date not null default current_date,
  institution text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_net_worth_manual_accounts_updated_at on net_worth_manual_accounts;
create trigger trg_net_worth_manual_accounts_updated_at before update on net_worth_manual_accounts for each row execute function set_updated_at();

create table if not exists net_worth_snapshots (
  id uuid primary key default gen_random_uuid(),
  snapshot_date date not null default current_date,
  total_assets numeric(14,2) not null default 0,
  total_liabilities numeric(14,2) not null default 0,
  net_worth numeric(14,2) not null default 0,
  breakdown jsonb not null default '{}',
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_net_worth_snapshots_updated_at on net_worth_snapshots;
create trigger trg_net_worth_snapshots_updated_at before update on net_worth_snapshots for each row execute function set_updated_at();

-- 4. Income & Payslips (L2 Sensitive)
create table if not exists income_records (
  id uuid primary key default gen_random_uuid(),
  source_name text not null,
  income_type text not null default 'salary' check (income_type in ('salary', 'freelance', 'dividend', 'interest', 'rental', 'other')),
  received_date date not null default current_date,
  gross_amount numeric(14,2) not null default 0,
  tds_deducted numeric(14,2) not null default 0,
  net_amount numeric(14,2) not null default 0,
  fiscal_year text not null default '2026-27',
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_income_records_updated_at on income_records;
create trigger trg_income_records_updated_at before update on income_records for each row execute function set_updated_at();

create table if not exists payslip_entries (
  id uuid primary key default gen_random_uuid(),
  employer text not null,
  pay_period text not null,
  pay_date date not null default current_date,
  basic_pay numeric(14,2) not null default 0,
  hra numeric(14,2) not null default 0,
  allowances numeric(14,2) not null default 0,
  epf_deduction numeric(14,2) not null default 0,
  tds_deduction numeric(14,2) not null default 0,
  other_deductions numeric(14,2) not null default 0,
  net_pay numeric(14,2) not null default 0,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_payslip_entries_updated_at on payslip_entries;
create trigger trg_payslip_entries_updated_at before update on payslip_entries for each row execute function set_updated_at();

-- 5. Vehicles (L2 Sensitive — RC / Insurance / PUC)
create table if not exists vehicles (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  vehicle_type text not null default 'car' check (vehicle_type in ('car', 'bike', 'scooter', 'ev', 'other')),
  registration_number text,
  make_model text,
  model_year int,
  fuel_type text not null default 'petrol',
  odometer_km int not null default 0,
  insurance_expiry_date date,
  puc_expiry_date date,
  registration_expiry_date date,
  status text not null default 'active' check (status in ('active', 'service', 'sold', 'retired')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_vehicles_updated_at on vehicles;
create trigger trg_vehicles_updated_at before update on vehicles for each row execute function set_updated_at();

create table if not exists vehicle_service_logs (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid references vehicles(id) on delete cascade,
  service_date date not null default current_date,
  odometer_km int not null default 0,
  service_type text not null default 'periodic',
  garage_name text,
  cost_inr numeric(14,2) not null default 0,
  next_service_date date,
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_vehicle_service_logs_updated_at on vehicle_service_logs;
create trigger trg_vehicle_service_logs_updated_at before update on vehicle_service_logs for each row execute function set_updated_at();

create table if not exists vehicle_fuel_logs (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid references vehicles(id) on delete cascade,
  filled_on date not null default current_date,
  odometer_km int not null default 0,
  liters_or_kwh numeric(10,3) not null default 0,
  total_cost numeric(14,2) not null default 0,
  station text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_vehicle_fuel_logs_updated_at on vehicle_fuel_logs;
create trigger trg_vehicle_fuel_logs_updated_at before update on vehicle_fuel_logs for each row execute function set_updated_at();

-- 6. Health (L2 Sensitive)
create table if not exists health_profiles (
  id uuid primary key default gen_random_uuid(),
  member_name text not null,
  relation text not null default 'self',
  blood_group text,
  allergies text,
  conditions text,
  emergency_contact text,
  doctor_name text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_health_profiles_updated_at on health_profiles;
create trigger trg_health_profiles_updated_at before update on health_profiles for each row execute function set_updated_at();

create table if not exists health_vitals_logs (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references health_profiles(id) on delete cascade,
  recorded_at timestamptz not null default now(),
  metric_type text not null default 'bp',
  reading_value text not null,
  unit text,
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_health_vitals_logs_updated_at on health_vitals_logs;
create trigger trg_health_vitals_logs_updated_at before update on health_vitals_logs for each row execute function set_updated_at();

create table if not exists health_prescriptions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references health_profiles(id) on delete cascade,
  medication_name text not null,
  dosage text,
  frequency text,
  prescribed_by text,
  start_date date,
  end_date date,
  status text not null default 'active' check (status in ('active', 'completed', 'paused')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_health_prescriptions_updated_at on health_prescriptions;
create trigger trg_health_prescriptions_updated_at before update on health_prescriptions for each row execute function set_updated_at();

create table if not exists health_checkups (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references health_profiles(id) on delete cascade,
  checkup_title text not null,
  provider text,
  checkup_date date not null default current_date,
  next_due_date date,
  summary text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_health_checkups_updated_at on health_checkups;
create trigger trg_health_checkups_updated_at before update on health_checkups for each row execute function set_updated_at();

-- 7. Calendar & Reminders (Level 1)
create table if not exists calendar_events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null default 'personal',
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  all_day boolean not null default false,
  location text,
  status text not null default 'scheduled' check (status in ('scheduled', 'completed', 'cancelled')),
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_calendar_events_updated_at on calendar_events;
create trigger trg_calendar_events_updated_at before update on calendar_events for each row execute function set_updated_at();

create table if not exists recurring_reminders (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  cadence text not null default 'monthly' check (cadence in ('daily', 'weekly', 'monthly', 'quarterly', 'yearly', 'once')),
  due_date date not null default current_date,
  remind_days_before int not null default 3,
  status text not null default 'pending' check (status in ('pending', 'done', 'snoozed')),
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_recurring_reminders_updated_at on recurring_reminders;
create trigger trg_recurring_reminders_updated_at before update on recurring_reminders for each row execute function set_updated_at();

-- 8. Travel (L2 Sensitive — PNRs / Documents / Stays)
create table if not exists travel_trips (
  id uuid primary key default gen_random_uuid(),
  trip_name text not null,
  destination text not null,
  start_date date,
  end_date date,
  budget_inr numeric(14,2) not null default 0,
  spent_inr numeric(14,2) not null default 0,
  status text not null default 'planned' check (status in ('planned', 'booked', 'in_progress', 'completed', 'cancelled')),
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_travel_trips_updated_at on travel_trips;
create trigger trg_travel_trips_updated_at before update on travel_trips for each row execute function set_updated_at();

create table if not exists travel_itinerary_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid references travel_trips(id) on delete cascade,
  item_type text not null default 'flight' check (item_type in ('flight', 'train', 'stay', 'activity', 'transit', 'other')),
  title text not null,
  booking_ref text,
  starts_at timestamptz,
  location text,
  cost_inr numeric(14,2) not null default 0,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_travel_itinerary_items_updated_at on travel_itinerary_items;
create trigger trg_travel_itinerary_items_updated_at before update on travel_itinerary_items for each row execute function set_updated_at();

create table if not exists travel_packing_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid references travel_trips(id) on delete cascade,
  item_name text not null,
  category text not null default 'Essentials',
  packed boolean not null default false,
  quantity int not null default 1,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_travel_packing_items_updated_at on travel_packing_items;
create trigger trg_travel_packing_items_updated_at before update on travel_packing_items for each row execute function set_updated_at();

-- 9. People & Occasions (Level 1)
create table if not exists people_directory (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  relationship text not null default 'Friend',
  birthday date,
  anniversary date,
  phone text,
  email text,
  gift_ideas text,
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_people_directory_updated_at on people_directory;
create trigger trg_people_directory_updated_at before update on people_directory for each row execute function set_updated_at();

create table if not exists occasion_reminders (
  id uuid primary key default gen_random_uuid(),
  person_id uuid references people_directory(id) on delete set null,
  title text not null,
  occasion_date date not null default current_date,
  occasion_type text not null default 'birthday' check (occasion_type in ('birthday', 'anniversary', 'festival', 'milestone', 'other')),
  gift_budget numeric(14,2) not null default 0,
  gift_status text not null default 'pending' check (gift_status in ('pending', 'bought', 'gifted', 'na')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_occasion_reminders_updated_at on occasion_reminders;
create trigger trg_occasion_reminders_updated_at before update on occasion_reminders for each row execute function set_updated_at();
