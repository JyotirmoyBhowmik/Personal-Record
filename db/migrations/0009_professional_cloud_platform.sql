-- 0009_professional_cloud_platform.sql
-- Professional Cloud & Platform group tables
-- (IaC Drift & Cost Guard, Runbook Assistant, DR Readiness, Homelab Dashboard)
-- Includes tsvector generated column + GIN index on sre_runbooks.

create table if not exists iac_resources (
  id uuid primary key default gen_random_uuid(),
  resource_address text not null,
  provider text not null default 'aws' check (provider in ('aws', 'gcp', 'azure', 'cloudflare', 'kubernetes', 'on_prem')),
  resource_type text not null,
  environment text not null default 'production',
  drifted boolean not null default false,
  monthly_cost_usd numeric(14,2) not null default 0,
  projected_cost_usd numeric(14,2) not null default 0,
  status text not null default 'in_sync' check (status in ('in_sync', 'drifted', 'remediated', 'ignored')),
  iac_spec jsonb not null default '{}',
  live_spec jsonb not null default '{}',
  finops_recommendations jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists iac_resources_drift_idx on iac_resources (provider, status, drifted) where archived_at is null;
drop trigger if exists trg_iac_resources_updated_at on iac_resources;
create trigger trg_iac_resources_updated_at before update on iac_resources for each row execute function set_updated_at();

create table if not exists sre_runbooks (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  title text not null,
  service_name text not null,
  severity_tier text not null default 'sev2' check (severity_tier in ('sev1', 'sev2', 'sev3', 'sev4', 'maintenance')),
  summary text,
  body_markdown text,
  parameters jsonb not null default '[]',
  steps jsonb not null default '[]',
  execution_history jsonb not null default '[]',
  status text not null default 'active' check (status in ('active', 'draft', 'deprecated')),
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(service_name, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(body_markdown, ''))
  ) stored,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists sre_runbooks_service_idx on sre_runbooks (service_name, severity_tier, status) where archived_at is null;
create index if not exists sre_runbooks_search_idx on sre_runbooks using gin (search_vector);
drop trigger if exists trg_sre_runbooks_updated_at on sre_runbooks;
create trigger trg_sre_runbooks_updated_at before update on sre_runbooks for each row execute function set_updated_at();

create table if not exists dr_services (
  id uuid primary key default gen_random_uuid(),
  service_name text not null,
  tier text not null default 'tier_1_business_critical' check (tier in ('tier_0_mission_critical', 'tier_1_business_critical', 'tier_2_operational', 'tier_3_best_effort')),
  target_rto_minutes int not null default 60,
  actual_rto_minutes int,
  target_rpo_minutes int not null default 15,
  actual_rpo_minutes int,
  readiness_score numeric(5,2) not null default 100,
  last_drill_date date,
  next_drill_date date,
  status text not null default 'compliant' check (status in ('compliant', 'at_risk', 'breached', 'untested')),
  drill_notes text,
  dependencies jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists dr_services_tier_idx on dr_services (tier, status, next_drill_date) where archived_at is null;
drop trigger if exists trg_dr_services_updated_at on dr_services;
create trigger trg_dr_services_updated_at before update on dr_services for each row execute function set_updated_at();

create table if not exists homelab_nodes (
  id uuid primary key default gen_random_uuid(),
  node_name text not null,
  node_role text not null default 'proxmox_host' check (node_role in ('proxmox_host', 'nas', 'router', 'docker_host', 'k8s_worker', 'ups', 'switch')),
  ip_address inet,
  cpu_usage_pct numeric(5,2) not null default 0,
  ram_used_gb numeric(10,2) not null default 0,
  ram_total_gb numeric(10,2) not null default 0,
  storage_used_tb numeric(10,3) not null default 0,
  storage_total_tb numeric(10,3) not null default 0,
  power_watts numeric(10,2) not null default 0,
  electricity_rate_inr numeric(8,2) not null default 8.50,
  uptime_hours numeric(12,2) not null default 0,
  status text not null default 'online' check (status in ('online', 'degraded', 'maintenance', 'offline')),
  services jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists homelab_nodes_status_idx on homelab_nodes (node_role, status) where archived_at is null;
drop trigger if exists trg_homelab_nodes_updated_at on homelab_nodes;
create trigger trg_homelab_nodes_updated_at before update on homelab_nodes for each row execute function set_updated_at();
