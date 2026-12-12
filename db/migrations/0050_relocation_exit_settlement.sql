-- Migration 0050: Life Events -> Relocation: Exit & Settlement (Level 2 Sensitive, India-Only)
-- Idempotent migration adding:
--   1. relocation_exit_plans        (Exit plan, legal-entity checklist, offboarding hygiene, calculators, tax docs, PF/UAN, insurance gap)
--   2. relocation_handover_items    (Responsibilities, projects, shared accounts, credentials, assets with receiver & links)
--   3. relocation_fnf_items         (F&F components: expected, statement, actual, encrypted attachment ref, discrepancy flag)

-- 1. Exit & Settlement Plan (1-to-1 per relocation_plans row)
create table if not exists relocation_exit_plans (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null unique references relocation_plans(id) on delete cascade,
  resignation_letter_date date,
  notice_period_days integer not null default 60 check (notice_period_days >= 0 and notice_period_days <= 365),
  buyout_option text not null default 'none'
    check (buyout_option in ('none', 'employer_waiver', 'employee_buyout', 'partial_buyout')),
  buyout_cost numeric(14,2) not null default 0,
  last_working_day date,
  leave_balance_days numeric(8,2) not null default 0,
  early_release_status text not null default 'not_requested'
    check (early_release_status in ('not_requested', 'requested', 'approved', 'declined')),
  relieving_date date,
  company_fnf_policy_days integer not null default 45 check (company_fnf_policy_days >= 0 and company_fnf_policy_days <= 365),
  clock_a_start_mode text not null default 'last_working_day'
    check (clock_a_start_mode in ('last_working_day', 'relieving_date', 'custom')),
  clock_a_custom_start date,
  gratuity_payable_date date,
  legal_entity_checklist jsonb not null default '{}'::jsonb,
  offboarding_hygiene jsonb not null default '{}'::jsonb,
  calculator_inputs jsonb not null default '{}'::jsonb,
  tax_documents jsonb not null default '[]'::jsonb,
  form12b_summary jsonb not null default '{}'::jsonb,
  pf_uan_checklist jsonb not null default '{}'::jsonb,
  insurance_benefits jsonb not null default '{}'::jsonb,
  notes text not null default '',
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(notes, '') || ' ' || coalesce(buyout_option, '') || ' ' || coalesce(early_release_status, ''))
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists idx_relocation_exit_plans_plan_id on relocation_exit_plans (plan_id);
create index if not exists idx_relocation_exit_plans_lwd on relocation_exit_plans (last_working_day);
create index if not exists idx_relocation_exit_plans_search on relocation_exit_plans using gin (search_vector);

-- 2. Handover Items (responsibilities, projects, shared accounts, credentials, assets)
create table if not exists relocation_handover_items (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references relocation_plans(id) on delete cascade,
  category text not null default 'responsibility'
    check (category in ('responsibility', 'project', 'shared_account', 'credential', 'asset')),
  title text not null,
  receiver_name text not null default '',
  status text not null default 'todo'
    check (status in ('todo', 'in_progress', 'handed_over', 'verified')),
  due_date date,
  evidence_ref text not null default '',
  linked_module text,
  linked_record_ref text not null default '',
  notes text not null default '',
  search_vector tsvector generated always as (
    to_tsvector(
      'english',
      coalesce(title, '') || ' ' || coalesce(receiver_name, '') || ' ' || coalesce(category, '') || ' ' || coalesce(notes, '')
    )
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists idx_relocation_handover_plan on relocation_handover_items (plan_id, status);
create index if not exists idx_relocation_handover_due on relocation_handover_items (due_date);
create index if not exists idx_relocation_handover_search on relocation_handover_items using gin (search_vector);

-- 3. F&F Tracker & Statement Reconciliation Components
create table if not exists relocation_fnf_items (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references relocation_plans(id) on delete cascade,
  component_type text not null default 'other'
    check (component_type in (
      'final_salary',
      'leave_encashment',
      'bonus_variable',
      'gratuity',
      'notice_pay_recovery',
      'relocation_clawback',
      'pending_reimbursements',
      'loan_advance_recovery',
      'share_plan',
      'other'
    )),
  label text not null,
  direction text not null default 'credit'
    check (direction in ('credit', 'deduction')),
  expected_amount numeric(14,2) not null default 0,
  statement_amount numeric(14,2),
  actual_amount numeric(14,2) not null default 0,
  calc_source text not null default 'manual'
    check (calc_source in ('calculated', 'manual')),
  received_date date,
  status text not null default 'expected'
    check (status in ('expected', 'statement_received', 'received', 'disputed', 'waived')),
  evidence_attachment_id text not null default '',
  discrepancy_flag boolean not null default false,
  notes text not null default '',
  search_vector tsvector generated always as (
    to_tsvector(
      'english',
      coalesce(label, '') || ' ' || coalesce(component_type, '') || ' ' || coalesce(status, '') || ' ' || coalesce(notes, '')
    )
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists idx_relocation_fnf_plan on relocation_fnf_items (plan_id, component_type);
create index if not exists idx_relocation_fnf_status on relocation_fnf_items (status);
create index if not exists idx_relocation_fnf_search on relocation_fnf_items using gin (search_vector);

-- ROLLBACK (manual down-migration):
-- drop table if exists relocation_fnf_items cascade;
-- drop table if exists relocation_handover_items cascade;
-- drop table if exists relocation_exit_plans cascade;
