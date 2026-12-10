-- =============================================================================
-- 0015_personal_home_ext.sql
-- Extends Personal Home tables (Home Rooms, Items, Maintenance Log)
-- Idempotent and safe to re-run in Neon SQL Editor or automated migrator.
-- =============================================================================

alter table if exists home_rooms
  add column if not exists meta jsonb not null default '{}';

alter table if exists home_maintenance_tasks
  add column if not exists warranty_expiry_date date,
  add column if not exists notes text,
  add column if not exists meta jsonb not null default '{}';

create index if not exists home_maintenance_tasks_warranty_idx
  on home_maintenance_tasks (warranty_expiry_date asc)
  where archived_at is null and warranty_expiry_date is not null;
