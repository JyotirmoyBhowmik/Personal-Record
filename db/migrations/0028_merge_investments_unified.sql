-- =============================================================================
-- Migration 0028: Merge A — Investments (FD & RD, SIPs, Mutual Funds, Goals)
-- Extends investment_accounts & investment_goals with full unified columns,
-- backfills any remaining rows from fd_sip_instruments, portfolio_holdings, and
-- legacy module_states JSON blobs, and retains read-only triggers on deprecated
-- tables for one full release.
-- =============================================================================

alter table investment_accounts
  add column if not exists tenure_months int not null default 12,
  add column if not exists step_up_percent numeric(6,2) not null default 0,
  add column if not exists tds_applicable boolean not null default false,
  add column if not exists senior_citizen boolean not null default false,
  add column if not exists asset_class text not null default 'Debt',
  add column if not exists years_held numeric(8,3) not null default 1,
  add column if not exists nav_entries jsonb not null default '[]',
  add column if not exists notes text;

alter table investment_goals
  add column if not exists expected_return_pct numeric(5,2) not null default 12,
  add column if not exists notes text;

create index if not exists investment_accounts_goal_idx
  on investment_accounts (goal_id, kind)
  where archived_at is null;

-- Backfill structured columns from existing meta JSON where available
update investment_accounts
set
  asset_class = case
    when kind in ('equity', 'mutual_fund', 'sip') and lower(coalesce(meta->>'asset_class', '')) in ('equity', 'debt', 'gold', 'international')
      then initcap(meta->>'asset_class')
    when kind in ('equity', 'mutual_fund', 'sip') then 'Equity'
    when kind = 'gold' then 'Gold'
    when kind = 'fd' or kind = 'rd' or kind = 'bond' or kind = 'epf_ppf' or kind = 'debt' or kind = 'cash' then 'Debt'
    else asset_class
  end,
  years_held = coalesce(nullif((meta->>'yearsHeld'), '')::numeric, nullif((meta->>'years_held'), '')::numeric, years_held),
  tenure_months = coalesce(nullif((meta->>'tenureMonths'), '')::int, tenure_months),
  step_up_percent = coalesce(nullif((meta->>'stepUpPercent'), '')::numeric, step_up_percent),
  notes = coalesce(notes, meta->>'notes')
where meta is not null and meta <> '{}'::jsonb;

-- Ensure any remaining fd_sip_instruments rows are copied cleanly
insert into investment_accounts (
  id, kind, name, institution, folio_or_symbol,
  principal_or_invested, current_value, monthly_installment,
  units, nav, interest_rate, compounding, start_date, maturity_date,
  maturity_amount, auto_renew, target_allocation_pct, status,
  asset_class, notes, meta, tags, created_at, updated_at, archived_at
)
select
  f.id,
  case when f.instrument_type in ('fd','sip','rd','bond') then f.instrument_type else 'fd' end,
  f.name,
  f.institution,
  null,
  coalesce(f.principal_amount, 0),
  coalesce(f.maturity_amount, f.principal_amount, 0),
  coalesce(f.monthly_installment, 0),
  0,
  0,
  coalesce(f.interest_rate, 0),
  coalesce(f.compounding, 'quarterly'),
  f.start_date,
  f.maturity_date,
  coalesce(f.maturity_amount, 0),
  coalesce(f.auto_renew, false),
  0,
  case when f.status in ('active','matured','closed') then f.status else 'active' end,
  case when f.instrument_type = 'sip' then 'Equity' else 'Debt' end,
  f.meta->>'notes',
  coalesce(f.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'fd_sip_instruments'),
  coalesce(f.tags, '{}'::text[]),
  f.created_at,
  f.updated_at,
  f.archived_at
from fd_sip_instruments f
on conflict (id) do nothing;

-- Ensure any remaining portfolio_holdings rows are copied cleanly
insert into investment_accounts (
  id, kind, name, institution, folio_or_symbol,
  principal_or_invested, current_value, monthly_installment,
  units, nav, interest_rate, compounding, start_date, maturity_date,
  maturity_amount, auto_renew, target_allocation_pct, status,
  asset_class, notes, meta, tags, created_at, updated_at, archived_at
)
select
  p.id,
  case when p.asset_class in ('equity','mutual_fund','gold','epf_ppf','debt','cash') then p.asset_class else 'mutual_fund' end,
  p.name,
  coalesce(p.meta->>'institution', ''),
  p.symbol,
  coalesce(p.invested_amount, 0),
  coalesce(p.current_value, 0),
  0,
  coalesce(p.quantity, 0),
  coalesce(p.current_price, 0),
  0,
  'quarterly',
  null,
  null,
  0,
  false,
  coalesce(p.target_allocation_pct, 0),
  case when p.status in ('active','sold','watchlist') then p.status else 'active' end,
  case
    when lower(p.asset_class) = 'gold' then 'Gold'
    when lower(p.asset_class) in ('debt', 'epf_ppf', 'cash') then 'Debt'
    else 'Equity'
  end,
  p.meta->>'notes',
  coalesce(p.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'portfolio_holdings', 'avg_buy_price', p.avg_buy_price),
  coalesce(p.tags, '{}'::text[]),
  p.created_at,
  p.updated_at,
  p.archived_at
from portfolio_holdings p
on conflict (id) do nothing;

-- Backfill legacy module_states JSON items for fd-sip-ladder and portfolio-tracker (if any exist)
do $$
declare
  ladder_payload jsonb;
  portfolio_payload jsonb;
  elem jsonb;
  raw_id text;
  det_uuid uuid;
  h text;
begin
  select data into ladder_payload from module_states where module_id = 'fd-sip-ladder' limit 1;
  if ladder_payload is not null and jsonb_typeof(ladder_payload) = 'array' then
    for elem in select value from jsonb_array_elements(ladder_payload)
    loop
      raw_id := coalesce(elem->>'id', elem->>'institution' || '-' || coalesce(elem->>'startDate', ''));
      h := md5('fd-sip-ladder:' || raw_id);
      det_uuid := (substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12))::uuid;
      insert into investment_accounts (
        id, kind, name, institution, principal_or_invested, current_value, monthly_installment,
        interest_rate, compounding, start_date, maturity_date, tenure_months, step_up_percent,
        tds_applicable, senior_citizen, asset_class, nav_entries, notes, meta
      ) values (
        det_uuid,
        case when lower(coalesce(elem->>'kind', 'fd')) in ('fd','rd','sip') then lower(elem->>'kind') else 'fd' end,
        coalesce(nullif(elem->>'name', ''), nullif(elem->>'institution', ''), 'Deposit / SIP'),
        coalesce(elem->>'institution', 'Bank'),
        case when lower(coalesce(elem->>'kind', 'fd')) = 'fd' then coalesce((elem->>'amount')::numeric, 0) else 0 end,
        coalesce((elem->>'amount')::numeric, 0),
        case when lower(coalesce(elem->>'kind', 'fd')) in ('rd','sip') then coalesce((elem->>'amount')::numeric, 0) else 0 end,
        coalesce((elem->>'ratePercent')::numeric, 7),
        coalesce(elem->>'compounding', 'quarterly'),
        nullif(elem->>'startDate', '')::date,
        nullif(elem->>'endDate', '')::date,
        greatest(1, coalesce((elem->>'tenureMonths')::int, 12)),
        coalesce((elem->>'stepUpPercent')::numeric, 0),
        coalesce((elem->>'tdsApplicable')::boolean, false),
        coalesce((elem->>'seniorCitizen')::boolean, false),
        case when lower(coalesce(elem->>'kind', 'fd')) = 'sip' then 'Equity' else 'Debt' end,
        coalesce(elem->'navEntries', '[]'::jsonb),
        elem->>'notes',
        jsonb_build_object('legacy_source', 'module_states:fd-sip-ladder', 'legacyId', elem->>'id')
      ) on conflict (id) do nothing;
    end loop;
  end if;

  select data into portfolio_payload from module_states where module_id = 'portfolio-tracker' limit 1;
  if portfolio_payload is not null and jsonb_typeof(portfolio_payload->'holdings') = 'array' then
    for elem in select value from jsonb_array_elements(portfolio_payload->'holdings')
    loop
      raw_id := coalesce(elem->>'id', elem->>'name');
      h := md5('portfolio-tracker:' || raw_id);
      det_uuid := (substr(h,1,8)||'-'||substr(h,9,4)||'-4'||substr(h,14,3)||'-8'||substr(h,18,3)||'-'||substr(h,21,12))::uuid;
      insert into investment_accounts (
        id, kind, name, institution, folio_or_symbol,
        principal_or_invested, current_value, units, nav, asset_class, years_held, meta
      ) values (
        det_uuid,
        case when lower(coalesce(elem->>'assetClass', '')) = 'gold' then 'gold'
             when lower(coalesce(elem->>'assetClass', '')) = 'debt' then 'debt'
             else 'mutual_fund' end,
        coalesce(nullif(elem->>'name', ''), 'Mutual Fund'),
        '',
        nullif(elem->>'schemeCode', ''),
        coalesce((elem->>'invested')::numeric, 0),
        coalesce((elem->>'currentValue')::numeric, 0),
        coalesce((elem->>'units')::numeric, 0),
        coalesce((elem->>'currentNav')::numeric, 0),
        case when coalesce(elem->>'assetClass', 'Equity') in ('Equity','Debt','Gold','International')
             then elem->>'assetClass' else 'Equity' end,
        greatest(0.1, coalesce((elem->>'yearsHeld')::numeric, 1)),
        jsonb_build_object(
          'legacy_source', 'module_states:portfolio-tracker',
          'legacyId', elem->>'id',
          'avgBuyPrice', elem->'avgBuyPrice',
          'navUpdatedAt', elem->'navUpdatedAt'
        )
      ) on conflict (id) do nothing;
    end loop;
  end if;
end $$;

-- Re-affirm read-only triggers on deprecated legacy tables
drop trigger if exists trg_legacy_readonly_fd_sip_instruments on fd_sip_instruments;
create trigger trg_legacy_readonly_fd_sip_instruments
  before insert or update or delete on fd_sip_instruments
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_portfolio_holdings on portfolio_holdings;
create trigger trg_legacy_readonly_portfolio_holdings
  before insert or update or delete on portfolio_holdings
  for each row execute function enforce_legacy_table_readonly();

-- =============================================================================
-- TESTED ROLLBACK NOTE (run manually if reverting Migration 0028):
--   drop trigger if exists trg_legacy_readonly_fd_sip_instruments on fd_sip_instruments;
--   drop trigger if exists trg_legacy_readonly_portfolio_holdings on portfolio_holdings;
--   -- Only if dropping 0028 columns:
--   -- alter table investment_accounts drop column if exists tenure_months,
--   --   drop column if exists step_up_percent, drop column if exists tds_applicable,
--   --   drop column if exists senior_citizen, drop column if exists asset_class,
--   --   drop column if exists years_held, drop column if exists nav_entries, drop column if exists notes;
--   -- alter table investment_goals drop column if exists expected_return_pct, drop column if exists notes;
-- =============================================================================
