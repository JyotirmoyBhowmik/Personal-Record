-- Migration 0051: Life Events -> Relocation: Role & Pay (Level 2 Sensitive, India-Only)
-- Idempotent migration adding:
--   1. relocation_role_pay_plans  (Offer/transfer comparison, HRA before/after + landlord disclosure,
--                                  Cost-of-Living comparator, Role change & letters, Salary transition)
--   2. relocation_benefits        (Employer relocation benefits tracker with free-text taxability note
--                                  and 1-click sync link to relocation_costs)

-- 1. Role & Pay Plan (1-to-1 per relocation_plans row)
create table if not exists relocation_role_pay_plans (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null unique references relocation_plans(id) on delete cascade,
  fy text not null default '2026-27',
  current_comp jsonb not null default '{}'::jsonb,
  new_comp jsonb not null default '{}'::jsonb,
  hra_details jsonb not null default '{}'::jsonb,
  col_current jsonb not null default '{}'::jsonb,
  col_new jsonb not null default '{}'::jsonb,
  role_change jsonb not null default '{}'::jsonb,
  salary_transition jsonb not null default '{}'::jsonb,
  notes text not null default '',
  search_vector tsvector generated always as (
    to_tsvector(
      'english',
      coalesce(fy, '') || ' ' || coalesce(notes, '') || ' ' ||
      coalesce(role_change->>'designation', '') || ' ' ||
      coalesce(role_change->>'team', '') || ' ' ||
      coalesce(role_change->>'reporting_manager', '')
    )
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists idx_relocation_role_pay_plan_id on relocation_role_pay_plans (plan_id);
create index if not exists idx_relocation_role_pay_fy on relocation_role_pay_plans (fy);
create index if not exists idx_relocation_role_pay_search on relocation_role_pay_plans using gin (search_vector);

-- 2. Employer Relocation Benefits Tracker (feeds relocation_costs with who_pays + reimbursable)
create table if not exists relocation_benefits (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references relocation_plans(id) on delete cascade,
  benefit_type text not null default 'other'
    check (benefit_type in (
      'lump_sum_allowance',
      'household_shipment',
      'temporary_accommodation',
      'travel_tickets',
      'house_hunting_trips',
      'brokerage',
      'deposit_advance',
      'school_support',
      'tax_gross_up',
      'other'
    )),
  label text not null,
  mode text not null default 'actuals'
    check (mode in ('lump_sum', 'actuals', 'allowance')),
  limit_amount numeric(14,2) not null default 0,
  unit_note text not null default '',
  eligibility text not null default '',
  claim_deadline date,
  documents_needed jsonb not null default '[]'::jsonb,
  status text not null default 'not_claimed'
    check (status in ('not_claimed', 'submitted', 'approved', 'paid')),
  claimed_amount numeric(14,2) not null default 0,
  taxability_note text not null default 'Ask payroll — taxability depends on employer policy and submitted proofs',
  linked_cost_id uuid references relocation_costs(id) on delete set null,
  notes text not null default '',
  search_vector tsvector generated always as (
    to_tsvector(
      'english',
      coalesce(label, '') || ' ' || coalesce(benefit_type, '') || ' ' || coalesce(status, '') || ' ' ||
      coalesce(eligibility, '') || ' ' || coalesce(taxability_note, '') || ' ' || coalesce(notes, '')
    )
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create index if not exists idx_relocation_benefits_plan on relocation_benefits (plan_id, benefit_type);
create index if not exists idx_relocation_benefits_status on relocation_benefits (status);
create index if not exists idx_relocation_benefits_deadline on relocation_benefits (claim_deadline);
create index if not exists idx_relocation_benefits_search on relocation_benefits using gin (search_vector);

-- ROLLBACK (manual down-migration):
-- drop table if exists relocation_benefits cascade;
-- drop table if exists relocation_role_pay_plans cascade;
