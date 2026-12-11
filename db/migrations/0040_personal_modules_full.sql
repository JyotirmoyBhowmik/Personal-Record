-- =============================================================================
-- Migration 0040: Complete 8 India-Only Personal Modules
-- Extends tables from 0026_new_personal_modules.sql and adds:
--   - vehicle_fastag_logs
--   - health_vaccinations
--   - health_doctors
-- Plus browser-encrypted field envelopes, LoanJB/Udhaar importer fields,
-- Net Worth monthly snapshot support, Payslip attachments/components,
-- Travel Vault document links & Wardrobe packing metadata, and
-- People Vault Contact links & gift history.
-- =============================================================================

-- 1. Insurance: support 'life' and 'term' alongside legacy 'term_life',
--    add start_date, agent_contact, browser-encrypted policy_number_encrypted, document_ids
alter table insurance_policies
  drop constraint if exists insurance_policies_policy_type_check;
alter table insurance_policies
  add constraint insurance_policies_policy_type_check
  check (policy_type in ('life', 'term', 'term_life', 'health', 'motor', 'home', 'travel', 'other'));

alter table insurance_policies
  add column if not exists start_date date,
  add column if not exists agent_contact text,
  add column if not exists policy_number_encrypted jsonb,
  add column if not exists document_ids uuid[] not null default '{}';

alter table insurance_claims
  add column if not exists document_ids uuid[] not null default '{}';

-- 2. Loans & Lending: tenure_months, prepayment flag, LoanJB & Udhaar importer tracking
alter table loan_accounts
  add column if not exists tenure_months int not null default 0,
  add column if not exists source_app text not null default 'manual',
  add column if not exists external_ref text;

create index if not exists loan_accounts_external_ref_idx
  on loan_accounts (source_app, external_ref)
  where archived_at is null and external_ref is not null;

alter table loan_repayments
  add column if not exists is_prepayment boolean not null default false,
  add column if not exists source_app text not null default 'manual';

-- 3. Net Worth: monthly snapshot key & cron/manual source
alter table net_worth_snapshots
  add column if not exists snapshot_month text,
  add column if not exists source text not null default 'manual';

create index if not exists net_worth_snapshots_month_idx
  on net_worth_snapshots (snapshot_month desc, snapshot_date desc)
  where archived_at is null;

-- 4. Income & Payslips: fiscal year, gross pay, structured components/deductions, encrypted attachment
alter table payslip_entries
  add column if not exists fiscal_year text not null default '2026-27',
  add column if not exists gross_pay numeric(14,2) not null default 0,
  add column if not exists components jsonb not null default '{}',
  add column if not exists deductions jsonb not null default '{}',
  add column if not exists attachment_id uuid,
  add column if not exists attachment_encrypted boolean not null default false;

create index if not exists payslip_entries_fy_idx
  on payslip_entries (fiscal_year, pay_period desc)
  where archived_at is null;

-- 5. Vehicles: browser-encrypted registration, FASTag ID, document links, FASTag logs
alter table vehicles
  add column if not exists registration_encrypted jsonb,
  add column if not exists fastag_id text,
  add column if not exists document_ids uuid[] not null default '{}';

create table if not exists vehicle_fastag_logs (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid references vehicles(id) on delete cascade,
  txn_date date not null default current_date,
  plaza_or_label text not null default 'Toll Plaza',
  txn_type text not null default 'toll' check (txn_type in ('toll', 'recharge', 'refund')),
  amount_inr numeric(14,2) not null default 0,
  balance_after numeric(14,2),
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists vehicle_fastag_logs_idx
  on vehicle_fastag_logs (vehicle_id, txn_date desc)
  where archived_at is null;
drop trigger if exists trg_vehicle_fastag_logs_updated_at on vehicle_fastag_logs;
create trigger trg_vehicle_fastag_logs_updated_at
  before update on vehicle_fastag_logs
  for each row execute function set_updated_at();

-- 6. Health (Level 2, encrypted fields, records-only: no analysis/advice)
alter table health_profiles
  add column if not exists encrypted_fields jsonb;

alter table health_vitals_logs
  add column if not exists numeric_value numeric(14,4),
  add column if not exists lab_name text,
  add column if not exists record_kind text not null default 'lab' check (record_kind in ('lab', 'vital')),
  add column if not exists encrypted_fields jsonb;

alter table health_prescriptions
  add column if not exists reminder_times text[] not null default '{}',
  add column if not exists next_refill_date date,
  add column if not exists encrypted_fields jsonb;

alter table health_checkups
  add column if not exists visit_type text not null default 'visit',
  add column if not exists encrypted_fields jsonb;

create table if not exists health_vaccinations (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references health_profiles(id) on delete cascade,
  vaccine_name text not null,
  dose_label text,
  administered_date date not null default current_date,
  next_due_date date,
  provider text,
  notes text,
  encrypted_fields jsonb,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists health_vaccinations_due_idx
  on health_vaccinations (profile_id, next_due_date)
  where archived_at is null;
drop trigger if exists trg_health_vaccinations_updated_at on health_vaccinations;
create trigger trg_health_vaccinations_updated_at
  before update on health_vaccinations
  for each row execute function set_updated_at();

create table if not exists health_doctors (
  id uuid primary key default gen_random_uuid(),
  doctor_name text not null,
  specialty text not null default 'General Physician',
  clinic_or_hospital text,
  phone text,
  email text,
  address text,
  notes text,
  encrypted_fields jsonb,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_health_doctors_updated_at on health_doctors;
create trigger trg_health_doctors_updated_at
  before update on health_doctors
  for each row execute function set_updated_at();

-- 7. Travel: linked Vault documents (for expiry-before-return check) & Wardrobe packing link
alter table travel_trips
  add column if not exists vault_document_ids uuid[] not null default '{}',
  add column if not exists packing_profile jsonb not null default '{}';

alter table travel_packing_items
  add column if not exists wardrobe_item_id uuid,
  add column if not exists source text not null default 'manual';

-- 8. People & Occasions: Vault Contact link, gift history, 7 & 1 day ahead reminders
alter table people_directory
  add column if not exists vault_contact_id uuid,
  add column if not exists gift_history jsonb not null default '[]';

alter table occasion_reminders
  add column if not exists remind_days int[] not null default '{7,1}',
  add column if not exists gift_given text;

-- =============================================================================
-- ROLLBACK
-- =============================================================================
-- drop table if exists health_doctors;
-- drop table if exists health_vaccinations;
-- drop table if exists vehicle_fastag_logs;
-- alter table occasion_reminders drop column if exists remind_days, drop column if exists gift_given;
-- alter table people_directory drop column if exists vault_contact_id, drop column if exists gift_history;
-- alter table travel_packing_items drop column if exists wardrobe_item_id, drop column if exists source;
-- alter table travel_trips drop column if exists vault_document_ids, drop column if exists packing_profile;
-- alter table health_checkups drop column if exists visit_type, drop column if exists encrypted_fields;
-- alter table health_prescriptions drop column if exists reminder_times, drop column if exists next_refill_date, drop column if exists encrypted_fields;
-- alter table health_vitals_logs drop column if exists numeric_value, drop column if exists lab_name, drop column if exists record_kind, drop column if exists encrypted_fields;
-- alter table health_profiles drop column if exists encrypted_fields;
-- alter table vehicles drop column if exists registration_encrypted, drop column if exists fastag_id, drop column if exists document_ids;
-- alter table payslip_entries drop column if exists fiscal_year, drop column if exists gross_pay, drop column if exists components, drop column if exists deductions, drop column if exists attachment_id, drop column if exists attachment_encrypted;
-- alter table net_worth_snapshots drop column if exists snapshot_month, drop column if exists source;
-- alter table loan_repayments drop column if exists is_prepayment, drop column if exists source_app;
-- alter table loan_accounts drop column if exists tenure_months, drop column if exists source_app, drop column if exists external_ref;
-- alter table insurance_claims drop column if exists document_ids;
-- alter table insurance_policies drop column if exists start_date, drop column if exists agent_contact, drop column if exists policy_number_encrypted, drop column if exists document_ids;
