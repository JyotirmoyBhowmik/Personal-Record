-- =============================================================================
-- Personal-Record Seed Data (db/seed.sql)
-- Idempotent default settings, loopback allowlist, and baseline reference data.
-- Safe to run multiple times in the Neon SQL editor or via npm run db:migrate.
-- =============================================================================

insert into app_settings (key, value, is_secret, updated_by)
values
  ('app.timezone', 'Asia/Kolkata', false, 'seed'),
  ('app.currency', 'INR', false, 'seed'),
  ('app.locale', 'en-IN', false, 'seed'),
  ('security.max_login_failures', '3', false, 'seed'),
  ('security.failure_window_minutes', '60', false, 'seed'),
  ('security.block_duration_hours', '24', false, 'seed'),
  ('vault.kdf_iterations', '310000', false, 'seed'),
  ('notifications.cert_expiry_days', '30,14,7', false, 'seed'),
  ('notifications.daily_digest_enabled', 'true', false, 'seed')
on conflict (key) do nothing;

insert into ip_allowlist (subnet, label)
values
  ('127.0.0.0/8'::cidr, 'IPv4 Loopback'),
  ('::1/128'::cidr, 'IPv6 Loopback')
on conflict (subnet) do nothing;

insert into home_rooms (id, name, floor_level, room_type, notes, sort_order, tags)
values
  ('00000000-0000-4000-8000-000000000101', 'Living Room', 'Ground', 'living', 'Primary family and media room', 1, array['home','core']),
  ('00000000-0000-4000-8000-000000000102', 'Home Office / NOC', 'First', 'office', 'Workstation, homelab rack, and network gear', 2, array['work','homelab']),
  ('00000000-0000-4000-8000-000000000103', 'Kitchen & Utility', 'Ground', 'kitchen', 'Appliances, RO unit, and LPG manifold', 3, array['kitchen'])
on conflict (id) do nothing;

insert into shopping_lists (id, name, list_type, store_name, budget_amount, status, tags)
values
  ('00000000-0000-4000-8000-000000000201', 'Weekly Groceries', 'groceries', 'Local Market / BigBasket', 4500.00, 'active', array['weekly','kitchen']),
  ('00000000-0000-4000-8000-000000000202', 'Household & Maintenance', 'household', 'Hardware / Amazon', 3000.00, 'active', array['home'])
on conflict (id) do nothing;
