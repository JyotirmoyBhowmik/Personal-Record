-- =============================================================================
-- 0021_three_level_access.sql — Three-Level Access Control & Per-Session CSRF
-- Level 1: Site password (sessions row)
-- Level 2: Sensitive module unlock code (5m idle via sensitive_unlocked_until)
-- Level 3: Admin elevation (15m active via admin_elevated_until) + Step-up
-- CSRF: Per-session cryptographic token (sessions.csrf_token)
-- =============================================================================

alter table if exists sessions
  add column if not exists csrf_token text;

alter table if exists sessions
  add column if not exists sensitive_unlocked_until timestamptz;

alter table if exists sessions
  add column if not exists admin_elevated_until timestamptz;

create index if not exists sessions_active_csrf_idx
  on sessions (id)
  where revoked_at is null;
