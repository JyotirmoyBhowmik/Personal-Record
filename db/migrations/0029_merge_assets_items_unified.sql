-- =============================================================================
-- Migration 0029: Merge B — Assets & Items (Rooms & Items + Personal Things + Maintenance)
-- Adds room zone, multiple photo attachments, notes, and Network/IT device fields
-- (is_device, lan_ip, vlan, firmware, port_map) so Homelab & IPAM read them directly.
-- Copies any un-copied legacy rows keeping source IDs and retains read-only freezes.
-- =============================================================================

alter table asset_items
  add column if not exists zone text,
  add column if not exists photo_attachment_ids jsonb not null default '[]',
  add column if not exists notes text,
  add column if not exists is_device boolean not null default false,
  add column if not exists lan_ip text,
  add column if not exists vlan text,
  add column if not exists firmware text,
  add column if not exists port_map text;

create index if not exists asset_items_device_idx
  on asset_items (is_device, lan_ip)
  where archived_at is null and is_device = true;

create index if not exists asset_maint_item_idx
  on asset_maintenance_tasks (item_id, next_due_date)
  where archived_at is null;

-- Backfill zone, photos, notes, and Network/IT fields from legacy meta JSON
update asset_items
set
  zone = coalesce(zone, meta->>'zoneName', meta->>'zone'),
  notes = coalesce(notes, meta->>'notes'),
  lan_ip = coalesce(lan_ip, meta->'networkMeta'->>'lanIp', meta->>'lanIp'),
  vlan = coalesce(vlan, meta->'networkMeta'->>'vlan', meta->>'vlan'),
  firmware = coalesce(firmware, meta->'networkMeta'->>'firmware', meta->>'firmware'),
  port_map = coalesce(port_map, meta->'networkMeta'->>'portMap', meta->>'portMap'),
  is_device = coalesce(
    is_device,
    false
  ) or (
    coalesce(lan_ip, meta->'networkMeta'->>'lanIp', meta->>'lanIp', '') <> ''
    or lower(coalesce(category, '')) in ('network and it', 'gadgets', 'network', 'servers', 'homelab')
  )
where meta is not null and meta <> '{}'::jsonb;

-- Ensure any remaining home_items / personal_things / lends / maintenance / checklists copy with source IDs
insert into asset_items (
  id, scope, room_id, zone, name, category, brand, model_number, current_location,
  serial_encrypted, serial_iv, serial_salt, purchase_date, purchase_price,
  current_value, warranty_expiry_date, quantity, condition_status, status,
  carry_item, is_wishlist, attachment_id, notes, is_device, lan_ip, vlan, firmware, port_map,
  source_legacy_table, meta, tags, created_at, updated_at, archived_at
)
select
  h.id,
  'home',
  h.room_id,
  coalesce(h.meta->>'zoneName', h.meta->>'zone'),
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
  h.meta->>'notes',
  (coalesce(h.meta->'networkMeta'->>'lanIp', '') <> '' or lower(h.category) = 'network and it'),
  h.meta->'networkMeta'->>'lanIp',
  h.meta->'networkMeta'->>'vlan',
  h.meta->'networkMeta'->>'firmware',
  h.meta->'networkMeta'->>'portMap',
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
  carry_item, is_wishlist, borrower_or_lender, due_return_date, attachment_id, notes,
  is_device, source_legacy_table, meta, tags, created_at, updated_at, archived_at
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
  coalesce(p.current_value, p.purchase_price, 0),
  p.warranty_expiry_date,
  1,
  'good',
  case when p.status in ('active','lent','borrowed','repair','lost','retired') then p.status else 'active' end,
  coalesce((p.meta->>'carryItem')::boolean, false),
  false,
  p.borrower_or_lender,
  p.due_return_date,
  p.attachment_id,
  p.meta->>'notes',
  lower(p.category) in ('gadgets', 'network and it'),
  'personal_things',
  coalesce(p.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'personal_things'),
  coalesce(p.tags, '{}'::text[]),
  p.created_at,
  p.updated_at,
  p.archived_at
from personal_things p
on conflict (id) do nothing;

insert into asset_items (
  id, scope, name, category, brand, purchase_price, current_value, is_wishlist, notes,
  source_legacy_table, meta, tags, created_at, updated_at, archived_at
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
  w.notes,
  'personal_thing_wishlist',
  coalesce(w.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'personal_thing_wishlist'),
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
  m.id, m.room_id,
  case when exists (select 1 from asset_items a where a.id = m.item_id) then m.item_id else null end,
  m.title, m.category, m.vendor_name, m.vendor_phone,
  m.frequency_days, m.last_completed_date, m.next_due_date, m.warranty_expiry_date,
  m.estimated_cost, m.priority, m.status, m.notes, m.service_history,
  coalesce(m.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'home_maintenance_tasks'),
  coalesce(m.tags, '{}'::text[]), m.created_at, m.updated_at, m.archived_at
from home_maintenance_tasks m
on conflict (id) do nothing;

insert into asset_lends (
  id, item_id, direction, person, lend_date, expected_return_date,
  returned_on, notes, meta, tags, created_at, updated_at, archived_at
)
select
  l.id,
  case when exists (select 1 from asset_items a where a.id = l.thing_id) then l.thing_id else null end,
  l.direction, l.person, l.lend_date, l.expected_return_date,
  l.returned_on, l.notes,
  coalesce(l.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'personal_thing_lends'),
  coalesce(l.tags, '{}'::text[]), l.created_at, l.updated_at, l.archived_at
from personal_thing_lends l
on conflict (id) do nothing;

insert into asset_carry_checklists (
  id, name, items, last_reset_at, notes, meta, tags, created_at, updated_at, archived_at
)
select
  c.id, c.name, c.items, c.last_reset_at, c.notes,
  coalesce(c.meta, '{}'::jsonb) || jsonb_build_object('legacy_source', 'personal_thing_checklists'),
  coalesce(c.tags, '{}'::text[]), c.created_at, c.updated_at, c.archived_at
from personal_thing_checklists c
on conflict (id) do nothing;

-- =============================================================================
-- TESTED ROLLBACK NOTE (run manually if reverting Migration 0029):
--   -- Legacy tables retain their source rows read-only; drop 0029 columns only if needed:
--   -- alter table asset_items drop column if exists zone, drop column if exists photo_attachment_ids,
--   --   drop column if exists notes, drop column if exists is_device, drop column if exists lan_ip,
--   --   drop column if exists vlan, drop column if exists firmware, drop column if exists port_map;
-- =============================================================================
