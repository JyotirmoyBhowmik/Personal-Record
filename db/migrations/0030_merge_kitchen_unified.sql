-- =============================================================================
-- Migration 0030: Merge C — Kitchen (Pantry + Meal Planner + Shopping + LPG)
-- Adds cross-module restock tracking columns on shopping_trips and kitchen_items
-- plus performance indexes for Pantry-subtracted grocery deficits & list totals.
-- =============================================================================

alter table kitchen_items
  add column if not exists last_restocked_at timestamptz;

alter table shopping_trips
  add column if not exists restocked_at timestamptz,
  add column if not exists kitchen_restock_count int not null default 0;

create index if not exists meal_plan_week_slot_idx
  on meal_plans (week_start_date, day_of_week, meal_slot)
  where archived_at is null;

create index if not exists shopping_items_list_status_idx
  on shopping_items (list_id, status)
  where archived_at is null;

-- =============================================================================
-- TESTED ROLLBACK NOTE (run manually if reverting Migration 0030):
--   drop index if exists meal_plan_week_slot_idx;
--   drop index if exists shopping_items_list_status_idx;
--   -- Only if removing 0030 tracking columns:
--   -- alter table shopping_trips drop column if exists restocked_at, drop column if exists kitchen_restock_count;
--   -- alter table kitchen_items drop column if exists last_restocked_at;
-- =============================================================================
