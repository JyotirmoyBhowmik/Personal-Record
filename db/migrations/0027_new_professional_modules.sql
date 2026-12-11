-- =============================================================================
-- Migration 0027: New Professional Modules & FinOps Budgets (STEP 3)
-- 1. Network & Security: ipam_vlans, ipam_subnets, ipam_allocations,
--    risk_register_items, compliance_controls
-- 2. Cloud & Platform: finops_budgets
-- 3. Productivity & Knowledge: kb_articles (tsvector + GIN), cert_cpe_entries,
--    work_journal_entries
-- 4. Business: business_clients, business_projects, business_expenses
-- =============================================================================

-- 1. IPAM & VLAN Planner (L2 Sensitive)
create table if not exists ipam_vlans (
  id uuid primary key default gen_random_uuid(),
  vlan_id int not null,
  name text not null,
  site text not null default 'Primary Lab',
  purpose text,
  status text not null default 'active' check (status in ('active', 'reserved', 'deprecated')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_ipam_vlans_updated_at on ipam_vlans;
create trigger trg_ipam_vlans_updated_at before update on ipam_vlans for each row execute function set_updated_at();

create table if not exists ipam_subnets (
  id uuid primary key default gen_random_uuid(),
  vlan_ref_id uuid references ipam_vlans(id) on delete set null,
  cidr_block text not null,
  gateway_ip text,
  subnet_name text not null,
  dhcp_range text,
  environment text not null default 'homelab',
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_ipam_subnets_updated_at on ipam_subnets;
create trigger trg_ipam_subnets_updated_at before update on ipam_subnets for each row execute function set_updated_at();

create table if not exists ipam_allocations (
  id uuid primary key default gen_random_uuid(),
  subnet_id uuid references ipam_subnets(id) on delete cascade,
  ip_address text not null,
  hostname text not null,
  mac_address text,
  assignment_type text not null default 'static' check (assignment_type in ('static', 'dhcp_reservation', 'vip', 'gateway')),
  status text not null default 'assigned' check (status in ('assigned', 'available', 'conflict', 'retired')),
  notes text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_ipam_allocations_updated_at on ipam_allocations;
create trigger trg_ipam_allocations_updated_at before update on ipam_allocations for each row execute function set_updated_at();

-- 2. Risk & Compliance (L2 Sensitive)
create table if not exists risk_register_items (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null default 'Security',
  likelihood int not null default 3 check (likelihood between 1 and 5),
  impact int not null default 3 check (impact between 1 and 5),
  risk_score int not null default 9,
  owner text,
  mitigation_plan text,
  review_due_date date,
  status text not null default 'open' check (status in ('open', 'mitigated', 'accepted', 'closed')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_risk_register_items_updated_at on risk_register_items;
create trigger trg_risk_register_items_updated_at before update on risk_register_items for each row execute function set_updated_at();

create table if not exists compliance_controls (
  id uuid primary key default gen_random_uuid(),
  framework text not null default 'ISO 27001',
  control_code text not null,
  title text not null,
  evidence_link text,
  last_assessed_date date,
  next_review_date date,
  status text not null default 'in_progress' check (status in ('compliant', 'partial', 'non_compliant', 'in_progress', 'not_applicable')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_compliance_controls_updated_at on compliance_controls;
create trigger trg_compliance_controls_updated_at before update on compliance_controls for each row execute function set_updated_at();

-- 3. FinOps Budgets for IaC Drift & Cost Guard (Level 1)
create table if not exists finops_budgets (
  id uuid primary key default gen_random_uuid(),
  budget_name text not null,
  provider text not null default 'aws',
  environment text not null default 'production',
  monthly_limit_usd numeric(14,2) not null default 0,
  current_spend_usd numeric(14,2) not null default 0,
  alert_threshold_pct int not null default 80,
  period_month text not null default to_char(current_date, 'YYYY-MM'),
  status text not null default 'healthy' check (status in ('healthy', 'warning', 'breached')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_finops_budgets_updated_at on finops_budgets;
create trigger trg_finops_budgets_updated_at before update on finops_budgets for each row execute function set_updated_at();

-- 4. Knowledge Base (Level 1 + Postgres Full-Text Search)
create table if not exists kb_articles (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  slug text,
  category text not null default 'Architecture',
  body_markdown text not null default '',
  linked_article_ids uuid[] not null default '{}',
  status text not null default 'published' check (status in ('draft', 'published', 'archived')),
  search_vector tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(category, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(body_markdown, '')), 'C')
  ) stored,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists kb_articles_search_idx on kb_articles using gin (search_vector);
drop trigger if exists trg_kb_articles_updated_at on kb_articles;
create trigger trg_kb_articles_updated_at before update on kb_articles for each row execute function set_updated_at();

-- 5. Certifications & CPE (Level 1)
create table if not exists cert_cpe_entries (
  id uuid primary key default gen_random_uuid(),
  certification_name text not null,
  provider text not null default 'ISC2',
  credential_id text,
  activity_title text not null,
  cpe_credits numeric(6,2) not null default 1.00,
  required_total_cpe numeric(6,2) not null default 40.00,
  earned_date date not null default current_date,
  renewal_date date,
  status text not null default 'verified' check (status in ('planned', 'submitted', 'verified')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_cert_cpe_entries_updated_at on cert_cpe_entries;
create trigger trg_cert_cpe_entries_updated_at before update on cert_cpe_entries for each row execute function set_updated_at();

-- 6. Work Journal (Level 1)
create table if not exists work_journal_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null default current_date,
  entry_kind text not null default 'daily' check (entry_kind in ('daily', 'win', 'adr', 'incident_note', 'one_on_one')),
  title text not null,
  body text not null default '',
  project_name text,
  mood text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_work_journal_entries_updated_at on work_journal_entries;
create trigger trg_work_journal_entries_updated_at before update on work_journal_entries for each row execute function set_updated_at();

-- 7. Clients & Projects (Level 1)
create table if not exists business_clients (
  id uuid primary key default gen_random_uuid(),
  client_name text not null,
  company text,
  email text,
  phone text,
  gstin text,
  billing_address text,
  status text not null default 'active' check (status in ('lead', 'active', 'paused', 'closed')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_business_clients_updated_at on business_clients;
create trigger trg_business_clients_updated_at before update on business_clients for each row execute function set_updated_at();

create table if not exists business_projects (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references business_clients(id) on delete set null,
  project_name text not null,
  scope_summary text,
  retainer_or_budget numeric(14,2) not null default 0,
  start_date date,
  due_date date,
  status text not null default 'in_progress' check (status in ('proposal', 'in_progress', 'on_hold', 'completed', 'cancelled')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_business_projects_updated_at on business_projects;
create trigger trg_business_projects_updated_at before update on business_projects for each row execute function set_updated_at();

-- 8. Business Expenses (L2 Sensitive — Financial & GST ITC)
create table if not exists business_expenses (
  id uuid primary key default gen_random_uuid(),
  vendor text not null,
  category text not null default 'Software & Cloud',
  expense_date date not null default current_date,
  amount_inr numeric(14,2) not null default 0,
  gst_amount_inr numeric(14,2) not null default 0,
  itc_eligible boolean not null default true,
  project_id uuid references business_projects(id) on delete set null,
  payment_mode text not null default 'upi',
  reimbursable boolean not null default false,
  status text not null default 'recorded' check (status in ('recorded', 'claimed', 'reimbursed')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_business_expenses_updated_at on business_expenses;
create trigger trg_business_expenses_updated_at before update on business_expenses for each row execute function set_updated_at();
