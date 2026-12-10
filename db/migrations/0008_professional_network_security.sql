-- 0008_professional_network_security.sql
-- Professional Network & Security group tables
-- (Firewall Reviewer, Cert & Domain Tracker, Network Change Planner, Phishing Checker, Secrets Scanner, Config & Log Analyzer)

create table if not exists firewall_reviews (
  id uuid primary key default gen_random_uuid(),
  ruleset_name text not null,
  platform text not null default 'iptables' check (platform in ('iptables', 'aws_sg', 'cisco_acl', 'nftables', 'palo_alto', 'generic')),
  rule_count int not null default 0,
  critical_count int not null default 0,
  high_count int not null default 0,
  risk_score numeric(5,2) not null default 0,
  status text not null default 'open' check (status in ('open', 'remediated', 'accepted_risk')),
  raw_rules text,
  findings jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists firewall_reviews_status_idx on firewall_reviews (platform, status, risk_score desc) where archived_at is null;
drop trigger if exists trg_firewall_reviews_updated_at on firewall_reviews;
create trigger trg_firewall_reviews_updated_at before update on firewall_reviews for each row execute function set_updated_at();

create table if not exists tracked_certificates (
  id uuid primary key default gen_random_uuid(),
  hostname text not null,
  port int not null default 443,
  issuer text,
  subject_cn text,
  serial_number text,
  valid_from timestamptz,
  valid_to timestamptz,
  days_remaining int,
  protocol text,
  cipher text,
  caa_present boolean not null default false,
  alert_threshold_days int not null default 30,
  last_checked_at timestamptz,
  status text not null default 'healthy' check (status in ('healthy', 'expiring_soon', 'expired', 'unreachable')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists tracked_certificates_expiry_idx on tracked_certificates (status, valid_to, hostname) where archived_at is null;
drop trigger if exists trg_tracked_certificates_updated_at on tracked_certificates;
create trigger trg_tracked_certificates_updated_at before update on tracked_certificates for each row execute function set_updated_at();

create table if not exists network_changes (
  id uuid primary key default gen_random_uuid(),
  rfc_number text not null,
  title text not null,
  environment text not null default 'production' check (environment in ('production', 'staging', 'core_wan', 'datacenter', 'cloud_vpc', 'dr')),
  risk_level text not null default 'medium' check (risk_level in ('low', 'medium', 'high', 'critical')),
  blast_radius_score int not null default 0,
  scheduled_start timestamptz,
  scheduled_end timestamptz,
  implementer text,
  approver text,
  status text not null default 'draft' check (status in ('draft', 'cab_review', 'approved', 'in_progress', 'completed', 'rolled_back', 'cancelled')),
  pre_checks jsonb not null default '[]',
  implementation_steps jsonb not null default '[]',
  rollback_plan text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists network_changes_sched_idx on network_changes (status, risk_level, scheduled_start desc) where archived_at is null;
drop trigger if exists trg_network_changes_updated_at on network_changes;
create trigger trg_network_changes_updated_at before update on network_changes for each row execute function set_updated_at();

create table if not exists phishing_inspections (
  id uuid primary key default gen_random_uuid(),
  target_url text not null,
  hostname text,
  verdict text not null default 'unknown' check (verdict in ('safe', 'suspicious', 'malicious', 'unknown')),
  risk_score int not null default 0,
  spf_status text,
  dkim_status text,
  dmarc_status text,
  redirect_hops jsonb not null default '[]',
  indicators jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists phishing_inspections_verdict_idx on phishing_inspections (verdict, risk_score desc, created_at desc) where archived_at is null;
drop trigger if exists trg_phishing_inspections_updated_at on phishing_inspections;
create trigger trg_phishing_inspections_updated_at before update on phishing_inspections for each row execute function set_updated_at();

create table if not exists secret_scan_audits (
  id uuid primary key default gen_random_uuid(),
  scan_label text not null,
  source_type text not null default 'snippet' check (source_type in ('snippet', 'env_file', 'config', 'git_diff', 'ci_log')),
  finding_count int not null default 0,
  highest_severity text not null default 'none' check (highest_severity in ('none', 'low', 'medium', 'high', 'critical')),
  status text not null default 'open' check (status in ('open', 'rotated', 'false_positive')),
  masked_findings jsonb not null default '[]',
  allowlist_patterns text[] not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists secret_scan_audits_sev_idx on secret_scan_audits (highest_severity, status, created_at desc) where archived_at is null;
drop trigger if exists trg_secret_scan_audits_updated_at on secret_scan_audits;
create trigger trg_secret_scan_audits_updated_at before update on secret_scan_audits for each row execute function set_updated_at();

create table if not exists log_analyses (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  log_source text not null default 'syslog' check (log_source in ('syslog', 'nginx', 'sshd', 'firewall', 'kubernetes', 'application')),
  total_lines int not null default 0,
  error_count int not null default 0,
  warn_count int not null default 0,
  critical_count int not null default 0,
  status text not null default 'analyzed' check (status in ('analyzed', 'investigating', 'resolved')),
  top_offenders jsonb not null default '[]',
  clusters jsonb not null default '[]',
  root_cause_summary text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists log_analyses_source_idx on log_analyses (log_source, status, created_at desc) where archived_at is null;
drop trigger if exists trg_log_analyses_updated_at on log_analyses;
create trigger trg_log_analyses_updated_at before update on log_analyses for each row execute function set_updated_at();
