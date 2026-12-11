-- =============================================================================
-- Migration 0024: Phase A Personal Domain Merges
-- 1. fd-sip-ladder + portfolio-tracker -> investments (investment_goals, investment_accounts)
-- 2. home-inventory + home-maintenance + personal-things -> assets-items
--    (asset_items, asset_maintenance_tasks, asset_lends, asset_carry_checklists)
-- 3. document-vault + notes-vault -> vault (+ vault_contacts)
-- 4. One-release read-only freeze triggers on deprecated copied tables
-- =============================================================================

create or replace function enforce_legacy_table_readonly() returns trigger
language plpgsql as $$
begin
  raise exception 'Legacy table %.% is read-only after migration 0024; write to the consolidated table instead.', tg_table_schema, tg_table_name
    using errcode = '42501';
end;
$$;

-- -----------------------------------------------------------------------------
-- 1. Investments (FDs & RDs, SIPs, Mutual Funds, Goals)
-- -----------------------------------------------------------------------------

create table if not exists investment_goals (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  target_amount numeric(14,2) not null default 0,
  allocated_amount numeric(14,2) not null default 0,
  target_date date,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  status text not null default 'active' check (status in ('active', 'achieved', 'paused')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists investment_goals_status_idx on investment_goals (status, target_date) where archived_at is null;
drop trigger if exists trg_investment_goals_updated_at on investment_goals;
create trigger trg_investment_goals_updated_at before update on investment_goals for each row execute function set_updated_at();

create table if not exists investment_accounts (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'fd' check (kind in ('fd', 'rd', 'sip', 'bond', 'mutual_fund', 'equity', 'gold', 'epf_ppf', 'debt', 'cash')),
  name text not null,
  institution text not null default '',
  folio_or_symbol text,
  principal_or_invested numeric(14,2) not null default 0,
  current_value numeric(14,2) not null default 0,
  monthly_installment numeric(14,2) not null default 0,
  units numeric(18,6) not null default 0,
  nav numeric(14,4) not null default 0,
  interest_rate numeric(6,3) not null default 0,
  compounding text not null default 'quarterly',
  start_date date,
  maturity_date date,
  maturity_amount numeric(14,2) not null default 0,
  auto_renew boolean not null default false,
  target_allocation_pct numeric(5,2) not null default 0,
  goal_id uuid references investment_goals(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'matured', 'closed', 'sold', 'watchlist')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists investment_accounts_kind_idx on investment_accounts (kind, status, maturity_date) where archived_at is null;
drop trigger if exists trg_investment_accounts_updated_at on investment_accounts;
create trigger trg_investment_accounts_updated_at before update on investment_accounts for each row execute function set_updated_at();

insert into investment_accounts (
  id, kind, name, institution, folio_or_symbol,
  principal_or_invested, current_value, monthly_installment,
  units, nav, interest_rate, compounding, start_date, maturity_date,
  maturity_amount, auto_renew, target_allocation_pct, status, meta, tags,
  created_at, updated_at, archived_at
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
  coalesce(f.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'fd_sip_instruments'),
  coalesce(f.tags, '{}'::text[]),
  f.created_at,
  f.updated_at,
  f.archived_at
from fd_sip_instruments f
on conflict (id) do nothing;

insert into investment_accounts (
  id, kind, name, institution, folio_or_symbol,
  principal_or_invested, current_value, monthly_installment,
  units, nav, interest_rate, compounding, start_date, maturity_date,
  maturity_amount, auto_renew, target_allocation_pct, status, meta, tags,
  created_at, updated_at, archived_at
)
select
  p.id,
  case when p.asset_class in ('equity','mutual_fund','gold','epf_ppf','debt','cash') then p.asset_class else 'mutual_fund' end,
  p.name,
  '',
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
  coalesce(p.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'portfolio_holdings', 'avg_buy_price', p.avg_buy_price, 'asset_class', p.asset_class),
  coalesce(p.tags, '{}'::text[]),
  p.created_at,
  p.updated_at,
  p.archived_at
from portfolio_holdings p
on conflict (id) do nothing;

drop trigger if exists trg_legacy_readonly_fd_sip_instruments on fd_sip_instruments;
create trigger trg_legacy_readonly_fd_sip_instruments
  before insert or update or delete on fd_sip_instruments
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_portfolio_holdings on portfolio_holdings;
create trigger trg_legacy_readonly_portfolio_holdings
  before insert or update or delete on portfolio_holdings
  for each row execute function enforce_legacy_table_readonly();

-- -----------------------------------------------------------------------------
-- 2. Assets & Items (Home Inventory + Home Maintenance + Personal Things)
-- -----------------------------------------------------------------------------

create table if not exists asset_items (
  id uuid primary key default gen_random_uuid(),
  scope text not null default 'home' check (scope in ('home', 'personal', 'carry')),
  room_id uuid references home_rooms(id) on delete set null,
  name text not null,
  category text not null default 'General',
  brand text,
  model_number text,
  current_location text,
  serial_encrypted text,
  serial_iv text,
  serial_salt text,
  purchase_date date,
  purchase_price numeric(14,2) not null default 0,
  current_value numeric(14,2) not null default 0,
  warranty_expiry_date date,
  quantity int not null default 1,
  condition_status text not null default 'good' check (condition_status in ('excellent', 'good', 'fair', 'needs_repair', 'retired')),
  status text not null default 'active' check (status in ('active', 'lent', 'borrowed', 'repair', 'lost', 'retired')),
  carry_item boolean not null default false,
  is_wishlist boolean not null default false,
  borrower_or_lender text,
  due_return_date date,
  attachment_id uuid references file_attachments(id) on delete set null,
  source_legacy_table text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists asset_items_scope_idx on asset_items (scope, room_id, category, is_wishlist) where archived_at is null;
drop trigger if exists trg_asset_items_updated_at on asset_items;
create trigger trg_asset_items_updated_at before update on asset_items for each row execute function set_updated_at();

create table if not exists asset_maintenance_tasks (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references home_rooms(id) on delete set null,
  item_id uuid references asset_items(id) on delete set null,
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
create index if not exists asset_maint_due_idx on asset_maintenance_tasks (status, next_due_date, priority) where archived_at is null;
drop trigger if exists trg_asset_maintenance_tasks_updated_at on asset_maintenance_tasks;
create trigger trg_asset_maintenance_tasks_updated_at before update on asset_maintenance_tasks for each row execute function set_updated_at();

create table if not exists asset_lends (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references asset_items(id) on delete set null,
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
create index if not exists asset_lends_open_idx on asset_lends (returned_on, expected_return_date) where archived_at is null;
drop trigger if exists trg_asset_lends_updated_at on asset_lends;
create trigger trg_asset_lends_updated_at before update on asset_lends for each row execute function set_updated_at();

create table if not exists asset_carry_checklists (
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
create index if not exists asset_carry_name_idx on asset_carry_checklists (name) where archived_at is null;
drop trigger if exists trg_asset_carry_checklists_updated_at on asset_carry_checklists;
create trigger trg_asset_carry_checklists_updated_at before update on asset_carry_checklists for each row execute function set_updated_at();

insert into asset_items (
  id, scope, room_id, name, category, brand, model_number, current_location,
  serial_encrypted, serial_iv, serial_salt, purchase_date, purchase_price,
  current_value, warranty_expiry_date, quantity, condition_status, status,
  carry_item, is_wishlist, attachment_id, source_legacy_table, meta, tags,
  created_at, updated_at, archived_at
)
select
  h.id,
  'home',
  h.room_id,
  h.name,
  h.category,
  h.brand,
  h.model_number,
  null,
  h.serial_encrypted,
  h.serial_iv,
  h.serial_salt,
  h.purchase_date,
  coalesce(h.purchase_price, 0),
  coalesce(h.current_value, 0),
  h.warranty_expiry_date,
  coalesce(h.quantity, 1),
  h.condition_status,
  case when h.condition_status = 'retired' then 'retired' when h.condition_status = 'needs_repair' then 'repair' else 'active' end,
  false,
  coalesce(h.is_wishlist, false),
  h.attachment_id,
  'home_items',
  coalesce(h.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'home_items'),
  coalesce(h.tags, '{}'::text[]),
  h.created_at,
  h.updated_at,
  h.archived_at
from home_items h
on conflict (id) do nothing;

insert into asset_items (
  id, scope, room_id, name, category, brand, model_number, current_location,
  serial_encrypted, serial_iv, serial_salt, purchase_date, purchase_price,
  current_value, warranty_expiry_date, quantity, condition_status, status,
  carry_item, is_wishlist, borrower_or_lender, due_return_date, attachment_id,
  source_legacy_table, meta, tags, created_at, updated_at, archived_at
)
select
  p.id,
  'personal',
  null,
  p.name,
  p.category,
  p.brand,
  p.model,
  p.location_label,
  p.serial_encrypted,
  p.serial_iv,
  p.serial_salt,
  p.purchase_date,
  coalesce(p.purchase_price, 0),
  coalesce(p.current_value, 0),
  p.warranty_expiry_date,
  1,
  'good',
  p.status,
  coalesce((p.meta->>'carryItem')::boolean, false),
  false,
  p.borrower_or_lender,
  p.due_return_date,
  p.attachment_id,
  'personal_things',
  coalesce(p.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'personal_things', 'checklist_items', p.checklist_items),
  coalesce(p.tags, '{}'::text[]),
  p.created_at,
  p.updated_at,
  p.archived_at
from personal_things p
on conflict (id) do nothing;

insert into asset_items (
  id, scope, name, category, brand, purchase_price, current_value,
  is_wishlist, source_legacy_table, meta, tags, created_at, updated_at, archived_at
)
select
  w.id,
  'personal',
  w.name,
  w.category,
  w.brand,
  coalesce(w.target_price, 0),
  coalesce(w.target_price, 0),
  true,
  'personal_thing_wishlist',
  coalesce(w.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'personal_thing_wishlist', 'notes', w.notes, 'added_to_shopping_at', w.added_to_shopping_at),
  coalesce(w.tags, '{}'::text[]),
  w.created_at,
  w.updated_at,
  w.archived_at
from personal_thing_wishlist w
on conflict (id) do nothing;

insert into asset_maintenance_tasks (
  id, room_id, item_id, title, category, vendor_name, vendor_phone,
  frequency_days, last_completed_date, next_due_date, warranty_expiry_date,
  estimated_cost, priority, status, notes, service_history, meta, tags,
  created_at, updated_at, archived_at
)
select
  m.id,
  m.room_id,
  case when exists (select 1 from asset_items a where a.id = m.item_id) then m.item_id else null end,
  m.title,
  m.category,
  m.vendor_name,
  m.vendor_phone,
  coalesce(m.frequency_days, 90),
  m.last_completed_date,
  m.next_due_date,
  m.warranty_expiry_date,
  coalesce(m.estimated_cost, 0),
  m.priority,
  m.status,
  m.notes,
  coalesce(m.service_history, '[]'::jsonb),
  coalesce(m.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'home_maintenance_tasks'),
  coalesce(m.tags, '{}'::text[]),
  m.created_at,
  m.updated_at,
  m.archived_at
from home_maintenance_tasks m
on conflict (id) do nothing;

insert into asset_lends (
  id, item_id, direction, person, lend_date, expected_return_date,
  returned_on, notes, meta, tags, created_at, updated_at, archived_at
)
select
  l.id,
  case when exists (select 1 from asset_items a where a.id = l.thing_id) then l.thing_id else null end,
  l.direction,
  l.person,
  l.lend_date,
  l.expected_return_date,
  l.returned_on,
  l.notes,
  coalesce(l.meta, '{}'::jsonb) || jsonb_build_object('legacy_thing_id', l.thing_id),
  coalesce(l.tags, '{}'::text[]),
  l.created_at,
  l.updated_at,
  l.archived_at
from personal_thing_lends l
on conflict (id) do nothing;

insert into asset_carry_checklists (
  id, name, items, last_reset_at, notes, meta, tags, created_at, updated_at, archived_at
)
select
  c.id,
  c.name,
  coalesce(c.items, '[]'::jsonb),
  c.last_reset_at,
  c.notes,
  coalesce(c.meta, '{}'::jsonb),
  coalesce(c.tags, '{}'::text[]),
  c.created_at,
  c.updated_at,
  c.archived_at
from personal_thing_checklists c
on conflict (id) do nothing;

-- Merge home-inventory-meta and personal-things-meta into assets-items-meta non-destructively
insert into module_states (module_id, data, updated_at)
values (
  'assets-items-meta',
  coalesce((select data::jsonb from module_states where module_id = 'home-inventory-meta'), '{}'::jsonb)
    || coalesce((select data::jsonb from module_states where module_id = 'personal-things-meta'), '{}'::jsonb),
  now()
)
on conflict (module_id) do nothing;

drop trigger if exists trg_legacy_readonly_home_items on home_items;
create trigger trg_legacy_readonly_home_items
  before insert or update or delete on home_items
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_home_maintenance_tasks on home_maintenance_tasks;
create trigger trg_legacy_readonly_home_maintenance_tasks
  before insert or update or delete on home_maintenance_tasks
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_personal_things on personal_things;
create trigger trg_legacy_readonly_personal_things
  before insert or update or delete on personal_things
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_personal_thing_lends on personal_thing_lends;
create trigger trg_legacy_readonly_personal_thing_lends
  before insert or update or delete on personal_thing_lends
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_personal_thing_checklists on personal_thing_checklists;
create trigger trg_legacy_readonly_personal_thing_checklists
  before insert or update or delete on personal_thing_checklists
  for each row execute function enforce_legacy_table_readonly();

drop trigger if exists trg_legacy_readonly_personal_thing_wishlist on personal_thing_wishlist;
create trigger trg_legacy_readonly_personal_thing_wishlist
  before insert or update or delete on personal_thing_wishlist
  for each row execute function enforce_legacy_table_readonly();

-- -----------------------------------------------------------------------------
-- 3. Vault (Documents + Notes + Numbers + Contacts + Password Generator)
-- -----------------------------------------------------------------------------

create table if not exists vault_contacts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  relationship text not null default 'Emergency',
  phone text,
  email text,
  emergency boolean not null default false,
  is_encrypted boolean not null default false,
  encrypted_payload jsonb,
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists vault_contacts_emergency_idx on vault_contacts (emergency, name) where archived_at is null;
drop trigger if exists trg_vault_contacts_updated_at on vault_contacts;
create trigger trg_vault_contacts_updated_at before update on vault_contacts for each row execute function set_updated_at();

-- =============================================================================
-- TESTED ROLLBACK NOTE (run manually if reverting Migration 0024):
--   drop trigger if exists trg_legacy_readonly_fd_sip_instruments on fd_sip_instruments;
--   drop trigger if exists trg_legacy_readonly_portfolio_holdings on portfolio_holdings;
--   drop trigger if exists trg_legacy_readonly_home_items on home_items;
--   drop trigger if exists trg_legacy_readonly_home_maintenance_tasks on home_maintenance_tasks;
--   drop trigger if exists trg_legacy_readonly_personal_things on personal_things;
--   drop trigger if exists trg_legacy_readonly_personal_thing_lends on personal_thing_lends;
--   drop trigger if exists trg_legacy_readonly_personal_thing_checklists on personal_thing_checklists;
--   drop trigger if exists trg_legacy_readonly_personal_thing_wishlist on personal_thing_wishlist;
--   -- Only after exporting new post-migration rows:
--   -- drop table if exists investment_accounts, investment_goals,
--   --   asset_carry_checklists, asset_lends, asset_maintenance_tasks, asset_items,
--   --   vault_contacts;
-- =============================================================================
