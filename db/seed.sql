-- =============================================================================
-- Personal-Record Operational Seed Data (db/seed.sql)
-- Idempotent operational defaults only (no demo domain records).
-- =============================================================================

insert into app_settings (key, value, is_secret, updated_by)
values
  ('app.site_name', 'Personal Hub', false, 'seed'),
  ('app.timezone', 'Asia/Kolkata', false, 'seed'),
  ('app.currency', 'INR', false, 'seed'),
  ('app.locale', 'en-IN', false, 'seed'),
  ('security.max_login_attempts', '3', false, 'seed'),
  ('security.failure_window_minutes', '60', false, 'seed'),
  ('security.lockout_hours', '24', false, 'seed'),
  ('vault.kdf_iterations', '310000', false, 'seed'),
  ('notifications.cert_expiry_days', '30,14,7', false, 'seed'),
  ('notifications.daily_digest_enabled', 'true', false, 'seed')
on conflict (key) do nothing;

insert into ip_allowlist (subnet, label)
values
  ('127.0.0.0/8'::cidr, 'IPv4 Loopback'),
  ('::1/128'::cidr, 'IPv6 Loopback')
on conflict (subnet) do nothing;
