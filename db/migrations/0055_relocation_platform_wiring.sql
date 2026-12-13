-- 0055_relocation_platform_wiring.sql
-- Wires Relocation into the rest of Personal-Record:
--   1. Widens asset_items.status check constraint to support 'in_transit', 'sold', and 'donated'
--      so moving assets can be transitioned safely during a relocation without data loss.
--   2. Adds contingency_pct (default 10%) and automation_toggles (jsonb) to relocation_plans
--      so every cross-module automation toggle and budget contingency buffer persists in Postgres.
-- Idempotent and safe to run twice.

-- 1. Widen asset_items status constraint to support relocation lifecycle states
alter table asset_items drop constraint if exists asset_items_status_check;
alter table asset_items
  add constraint asset_items_status_check
  check (status in ('active', 'lent', 'borrowed', 'repair', 'lost', 'retired', 'in_transit', 'sold', 'donated'));

-- 2. Add budget contingency percentage and per-automation toggles to relocation_plans
alter table relocation_plans
  add column if not exists contingency_pct numeric(5,2) not null default 10.00;

alter table relocation_plans
  add column if not exists automation_toggles jsonb not null default '{}'::jsonb;

-- ROLLBACK
-- alter table relocation_plans drop column if exists automation_toggles;
-- alter table relocation_plans drop column if exists contingency_pct;
-- update asset_items set status = 'active' where status = 'in_transit';
-- update asset_items set status = 'retired' where status in ('sold', 'donated');
-- alter table asset_items drop constraint if exists asset_items_status_check;
-- alter table asset_items
--   add constraint asset_items_status_check
--   check (status in ('active', 'lent', 'borrowed', 'repair', 'lost', 'retired'));
