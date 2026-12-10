create extension if not exists pgcrypto;

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  is_admin boolean not null default false,
  ip inet,
  user_agent text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create table if not exists auth_attempts (
  id bigserial primary key,
  ip inet not null,
  subnet cidr not null,
  success boolean not null,
  scope text not null default 'site',
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists auth_attempts_subnet_idx on auth_attempts (subnet, created_at desc);

create table if not exists ip_failures (
  subnet cidr primary key,
  fail_count int not null default 0,
  last_fail_at timestamptz not null default now()
);

create table if not exists ip_blocks (
  subnet cidr primary key,
  reason text not null default 'too_many_failed_logins',
  blocked_at timestamptz not null default now(),
  blocked_until timestamptz,
  strike_count int not null default 1,
  released_at timestamptz,
  released_by text
);

create table if not exists ip_allowlist (
  subnet cidr primary key,
  label text,
  created_at timestamptz not null default now()
);

create table if not exists app_settings (
  key text primary key,
  value text,
  is_secret boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists audit_log (
  id bigserial primary key,
  actor text not null,
  action text not null,
  target text,
  meta jsonb not null default '{}',
  ip inet,
  created_at timestamptz not null default now()
);

create table if not exists notifications_outbox (
  id bigserial primary key,
  channel text not null default 'email',
  to_addr text,
  subject text,
  body text not null,
  status text not null default 'pending',
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create or replace function is_ip_blocked(p_ip inet) returns boolean
language sql stable as $$
  select exists (
    select 1 from ip_blocks b
    where b.released_at is null
      and (b.blocked_until is null or b.blocked_until > now())
      and p_ip <<= b.subnet
  ) and not exists (
    select 1 from ip_allowlist a where p_ip <<= a.subnet
  );
$$;

create or replace function register_login_failure(
  p_ip inet,
  p_max int default 3,
  p_window interval default interval '1 hour',
  p_block interval default interval '24 hours'
) returns table (is_locked boolean, attempts_left int)
language plpgsql as $$
declare
  v_subnet cidr;
  v_count int;
begin
  v_subnet := network(set_masklen(p_ip, case when family(p_ip) = 4 then 24 else 64 end));

  if exists (select 1 from ip_allowlist a where p_ip <<= a.subnet) then
    return query select false, p_max;
    return;
  end if;

  insert into ip_failures as f (subnet, fail_count, last_fail_at)
  values (v_subnet, 1, now())
  on conflict (subnet) do update set
    fail_count = case when f.last_fail_at < now() - p_window then 1 else f.fail_count + 1 end,
    last_fail_at = now()
  returning f.fail_count into v_count;

  if v_count >= p_max then
    insert into ip_blocks as b (subnet, blocked_until)
    values (v_subnet, now() + p_block)
    on conflict (subnet) do update set
      blocked_at = now(),
      blocked_until = now() + p_block,
      strike_count = b.strike_count + 1,
      released_at = null,
      released_by = null;
    update ip_failures set fail_count = 0 where subnet = v_subnet;
    return query select true, 0;
  else
    return query select false, greatest(p_max - v_count, 0);
  end if;
end;
$$;

create or replace function register_login_success(p_ip inet) returns void
language sql as $$
  delete from ip_failures
  where subnet = network(set_masklen(p_ip, case when family(p_ip) = 4 then 24 else 64 end));
$$;
