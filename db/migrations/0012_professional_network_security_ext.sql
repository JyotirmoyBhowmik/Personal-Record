-- 0012_professional_network_security_ext.sql
-- Idempotent extensions for Professional Network & Security modules:
-- 1. Add meta jsonb column to firewall_reviews, network_changes, phishing_inspections, log_analyses
-- 2. Expand allowed platform/log_source check constraints for multi-vendor parsers

alter table if exists firewall_reviews
  add column if not exists meta jsonb not null default '{}';

alter table if exists network_changes
  add column if not exists meta jsonb not null default '{}';

alter table if exists phishing_inspections
  add column if not exists meta jsonb not null default '{}';

alter table if exists log_analyses
  add column if not exists meta jsonb not null default '{}';

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'firewall_reviews_platform_check'
  ) then
    alter table firewall_reviews drop constraint firewall_reviews_platform_check;
  end if;
  alter table firewall_reviews
    add constraint firewall_reviews_platform_check
    check (platform in (
      'iptables', 'aws_sg', 'cisco_acl', 'nftables', 'palo_alto',
      'palo_alto_xml', 'palo_alto_set', 'palo_alto_csv',
      'fortinet', 'azure_nsg', 'generic'
    ));
exception when others then null;
end $$;

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'log_analyses_log_source_check'
  ) then
    alter table log_analyses drop constraint log_analyses_log_source_check;
  end if;
  alter table log_analyses
    add constraint log_analyses_log_source_check
    check (log_source in (
      'syslog', 'nginx', 'apache', 'sshd', 'firewall',
      'cisco_ios', 'fortigate', 'kubernetes', 'application'
    ));
exception when others then null;
end $$;
