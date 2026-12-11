-- =============================================================================
-- Migration 0041: Full Professional Modules
-- 1. IPAM & VLAN Planner (L2): ipam_sites, ipam_supernets, subnet/vlan/allocation upgrades
-- 2. Risk & Compliance (L2): compliance_reference_controls (seeded ISO 27001 Annex A + CIS v8)
--    + risk_register_items upgrades (description, severity, evidence_link, control_codes, source links)
-- 3. Knowledge Base (L1): kb_article_versions + kb_articles template/version/runbook/asset links
-- 4. Certifications & CPE (L1 + encrypted credential ID): certifications_held + cert_cpe_entries link
-- 5. Work Journal (L1): weekly entry_kind + outcomes, metrics, incidents
-- 6. Clients & Projects (L1): business_projects rate/billing fields + project_time_entries
-- 7. Business Expenses (L2): encrypted receipt attachment link & notes
-- 8. FinOps Budgets (L1): cloud_account, cost_tag, forecast, cost_exports history
-- =============================================================================

-- 1. IPAM & VLAN Planner (Sites & Supernets + Subnet/VLAN/Allocation links)
create table if not exists ipam_sites (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null default 'SITE-01',
  location text,
  notes text,
  status text not null default 'active' check (status in ('active', 'planned', 'retired')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_ipam_sites_updated_at on ipam_sites;
create trigger trg_ipam_sites_updated_at before update on ipam_sites for each row execute function set_updated_at();

create table if not exists ipam_supernets (
  id uuid primary key default gen_random_uuid(),
  site_id uuid references ipam_sites(id) on delete set null,
  name text not null,
  cidr_block text not null,
  description text,
  notes text,
  status text not null default 'active' check (status in ('active', 'reserved', 'deprecated')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_ipam_supernets_updated_at on ipam_supernets;
create trigger trg_ipam_supernets_updated_at before update on ipam_supernets for each row execute function set_updated_at();

alter table ipam_vlans
  add column if not exists site_id uuid references ipam_sites(id) on delete set null,
  add column if not exists subnet_id uuid;

alter table ipam_subnets
  add column if not exists site_id uuid references ipam_sites(id) on delete set null,
  add column if not exists supernet_id uuid references ipam_supernets(id) on delete set null,
  add column if not exists dhcp_start_ip text,
  add column if not exists dhcp_end_ip text;

alter table ipam_allocations
  add column if not exists device_source text not null default 'manual',
  add column if not exists linked_asset_id uuid,
  add column if not exists linked_homelab_node_id uuid;

-- 2. Risk & Compliance Reference Controls (ISO 27001:2022 Annex A & CIS Controls v8)
create table if not exists compliance_reference_controls (
  id uuid primary key default gen_random_uuid(),
  framework text not null,
  control_code text not null,
  domain text not null,
  title text not null,
  description text not null default '',
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (framework, control_code)
);
drop trigger if exists trg_compliance_ref_controls_updated_at on compliance_reference_controls;
create trigger trg_compliance_ref_controls_updated_at before update on compliance_reference_controls for each row execute function set_updated_at();

alter table risk_register_items
  add column if not exists description text,
  add column if not exists severity text not null default 'medium',
  add column if not exists evidence_link text,
  add column if not exists control_codes text[] not null default '{}',
  add column if not exists source_module text not null default 'manual',
  add column if not exists source_record_id text;

-- Seed ISO 27001:2022 Annex A & CIS Controls v8 reference catalog idempotently
insert into compliance_reference_controls (framework, control_code, domain, title, description) values
  ('ISO 27001:2022 Annex A', 'A.5.1', 'Organizational', 'Policies for information security', 'Define, approve, publish, and periodically review information security policies.'),
  ('ISO 27001:2022 Annex A', 'A.5.7', 'Organizational', 'Threat intelligence', 'Collect and analyse information relating to information security threats.'),
  ('ISO 27001:2022 Annex A', 'A.5.15', 'Organizational', 'Access control', 'Establish rules to control physical and logical access based on business and security requirements.'),
  ('ISO 27001:2022 Annex A', 'A.5.23', 'Organizational', 'Information security for use of cloud services', 'Establish processes for acquisition, use, management, and exit from cloud services.'),
  ('ISO 27001:2022 Annex A', 'A.5.24', 'Organizational', 'Information security incident management planning', 'Plan and prepare for managing information security incidents by defining roles and procedures.'),
  ('ISO 27001:2022 Annex A', 'A.5.29', 'Organizational', 'Information security during disruption', 'Plan how to maintain information security at an appropriate level during disruption.'),
  ('ISO 27001:2022 Annex A', 'A.5.30', 'Organizational', 'ICT readiness for business continuity', 'Plan, implement, maintain, and test ICT readiness based on business continuity objectives (RTO/RPO).'),
  ('ISO 27001:2022 Annex A', 'A.5.31', 'Organizational', 'Legal, statutory, regulatory and contractual requirements', 'Identify, document, and keep up to date legal, statutory, regulatory, and contractual requirements.'),
  ('ISO 27001:2022 Annex A', 'A.6.3', 'People', 'Information security awareness, education and training', 'Provide appropriate information security awareness, education, and regular policy updates.'),
  ('ISO 27001:2022 Annex A', 'A.6.7', 'People', 'Remote working', 'Implement security measures when personnel work remotely to protect information outside premises.'),
  ('ISO 27001:2022 Annex A', 'A.7.1', 'Physical', 'Physical security perimeters', 'Define and use security perimeters to protect areas containing sensitive information and assets.'),
  ('ISO 27001:2022 Annex A', 'A.7.4', 'Physical', 'Physical security monitoring', 'Continuously monitor premises for unauthorized physical access.'),
  ('ISO 27001:2022 Annex A', 'A.8.1', 'Technological', 'User endpoint devices', 'Protect information stored on, processed by, or accessible via user endpoint devices.'),
  ('ISO 27001:2022 Annex A', 'A.8.2', 'Technological', 'Privileged access rights', 'Restrict and manage the allocation and use of privileged access rights.'),
  ('ISO 27001:2022 Annex A', 'A.8.5', 'Technological', 'Secure authentication', 'Implement secure authentication technologies and procedures based on access restrictions.'),
  ('ISO 27001:2022 Annex A', 'A.8.7', 'Technological', 'Protection against malware', 'Implement protection against malware supported by user awareness.'),
  ('ISO 27001:2022 Annex A', 'A.8.8', 'Technological', 'Management of technical vulnerabilities', 'Obtain timely information about technical vulnerabilities and evaluate exposure.'),
  ('ISO 27001:2022 Annex A', 'A.8.9', 'Technological', 'Configuration management', 'Establish, document, implement, monitor, and review security configurations for hardware and software.'),
  ('ISO 27001:2022 Annex A', 'A.8.12', 'Technological', 'Data leakage prevention', 'Apply data leakage prevention measures to systems, networks, and devices handling sensitive data.'),
  ('ISO 27001:2022 Annex A', 'A.8.13', 'Technological', 'Information backup', 'Maintain and regularly test backup copies of information, software, and systems.'),
  ('ISO 27001:2022 Annex A', 'A.8.15', 'Technological', 'Logging', 'Produce, store, protect, and analyse logs that record activities, exceptions, and security events.'),
  ('ISO 27001:2022 Annex A', 'A.8.16', 'Technological', 'Monitoring activities', 'Monitor networks, systems, and applications for anomalous behaviour and take action.'),
  ('ISO 27001:2022 Annex A', 'A.8.20', 'Technological', 'Networks security', 'Secure, manage, and control networks and network devices to protect information in systems.'),
  ('ISO 27001:2022 Annex A', 'A.8.24', 'Technological', 'Use of cryptography', 'Define and implement rules for the effective use of cryptography including key management.'),
  ('CIS Controls v8', 'CIS 1', 'Inventory', 'Inventory and Control of Enterprise Assets', 'Actively manage all enterprise assets connected to the infrastructure physically, virtually, or remotely.'),
  ('CIS Controls v8', 'CIS 2', 'Inventory', 'Inventory and Control of Software Assets', 'Actively manage all software on the network so only authorized software is installed and can execute.'),
  ('CIS Controls v8', 'CIS 3', 'Data Protection', 'Data Protection', 'Develop processes and technical controls to identify, classify, securely handle, retain, and dispose of data.'),
  ('CIS Controls v8', 'CIS 4', 'Configuration', 'Secure Configuration of Enterprise Assets and Software', 'Establish and maintain secure configuration of enterprise assets and software.'),
  ('CIS Controls v8', 'CIS 5', 'Identity', 'Account Management', 'Use processes and tools to assign and manage authorization to credentials for user and service accounts.'),
  ('CIS Controls v8', 'CIS 6', 'Identity', 'Access Control Management', 'Use processes and tools to create, assign, manage, and revoke access credentials and privileges.'),
  ('CIS Controls v8', 'CIS 7', 'Vulnerability', 'Continuous Vulnerability Management', 'Develop a plan to continuously assess and track vulnerabilities on all enterprise assets.'),
  ('CIS Controls v8', 'CIS 8', 'Logging', 'Audit Log Management', 'Collect, alert, review, and retain audit logs of events that could help detect or recover from an attack.'),
  ('CIS Controls v8', 'CIS 9', 'Email & Browser', 'Email and Web Browser Protections', 'Improve protections and detections of threats from email and web vectors.'),
  ('CIS Controls v8', 'CIS 10', 'Malware', 'Malware Defenses', 'Prevent or control the installation, spread, and execution of malicious applications.'),
  ('CIS Controls v8', 'CIS 11', 'Recovery', 'Data Recovery', 'Establish and maintain data recovery practices sufficient to restore in-scope assets to a trusted state.'),
  ('CIS Controls v8', 'CIS 12', 'Network', 'Network Infrastructure Management', 'Establish, implement, and actively manage network devices to prevent attackers from exploiting services.'),
  ('CIS Controls v8', 'CIS 13', 'Network', 'Network Monitoring and Defense', 'Operate processes and tooling to establish and maintain comprehensive network monitoring and defense.'),
  ('CIS Controls v8', 'CIS 14', 'People', 'Security Awareness and Skills Training', 'Establish and maintain a security awareness program to influence behavior among the workforce.'),
  ('CIS Controls v8', 'CIS 15', 'Third Party', 'Service Provider Management', 'Develop a process to evaluate service providers who hold sensitive data or critical platforms.'),
  ('CIS Controls v8', 'CIS 16', 'AppSec', 'Application Software Security', 'Manage the security life cycle of in-house developed, hosted, or acquired software.'),
  ('CIS Controls v8', 'CIS 17', 'Response', 'Incident Response Management', 'Establish a program to develop and maintain an incident response capability.'),
  ('CIS Controls v8', 'CIS 18', 'Testing', 'Penetration Testing', 'Test the effectiveness and resiliency of enterprise assets through simulated attack exercises.')
on conflict (framework, control_code) do nothing;

-- 3. Knowledge Base Upgrades & Version History
alter table kb_articles
  add column if not exists template_kind text not null default 'blank',
  add column if not exists version_number int not null default 1,
  add column if not exists linked_runbook_ids uuid[] not null default '{}',
  add column if not exists linked_asset_ids uuid[] not null default '{}';

create table if not exists kb_article_versions (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references kb_articles(id) on delete cascade,
  version_number int not null default 1,
  title text not null,
  body_markdown text not null default '',
  change_summary text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists kb_article_versions_article_idx on kb_article_versions (article_id, version_number desc);
drop trigger if exists trg_kb_article_versions_updated_at on kb_article_versions;
create trigger trg_kb_article_versions_updated_at before update on kb_article_versions for each row execute function set_updated_at();

-- 4. Certifications Held (with browser-encrypted credential ID) & CPE link
create table if not exists certifications_held (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  issuer text not null default 'ISC2',
  credential_id_masked text,
  credential_id_encrypted jsonb,
  issued_date date,
  expiry_date date,
  required_cpe_credits numeric(6,2) not null default 40.00,
  renewal_cost_inr numeric(12,2) not null default 0,
  renewal_notes text,
  linked_learn_deck_ids uuid[] not null default '{}',
  status text not null default 'active' check (status in ('active', 'expiring_soon', 'expired', 'retired')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
drop trigger if exists trg_certifications_held_updated_at on certifications_held;
create trigger trg_certifications_held_updated_at before update on certifications_held for each row execute function set_updated_at();

alter table cert_cpe_entries
  add column if not exists certification_id uuid references certifications_held(id) on delete set null,
  add column if not exists renewal_cost_inr numeric(12,2) not null default 0;

-- 5. Work Journal Upgrades (weekly kind + outcomes, metrics, incidents)
alter table work_journal_entries
  drop constraint if exists work_journal_entries_entry_kind_check;
alter table work_journal_entries
  add constraint work_journal_entries_entry_kind_check
  check (entry_kind in ('daily', 'weekly', 'win', 'adr', 'incident_note', 'one_on_one'));

alter table work_journal_entries
  add column if not exists outcomes text,
  add column if not exists metrics text,
  add column if not exists incidents text;

-- 6. Clients & Projects Upgrades (rates + time tracking entries -> GST Invoice)
alter table business_projects
  add column if not exists billing_type text not null default 'hourly',
  add column if not exists hourly_rate_inr numeric(14,2) not null default 0,
  add column if not exists gst_rate_pct numeric(5,2) not null default 18,
  add column if not exists hsn_sac_code text not null default '998314';

create table if not exists project_time_entries (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references business_projects(id) on delete cascade,
  client_id uuid references business_clients(id) on delete set null,
  description text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_minutes int not null default 0,
  billable boolean not null default true,
  hourly_rate_inr numeric(14,2) not null default 0,
  invoiced_invoice_id uuid,
  is_running boolean not null default false,
  status text not null default 'logged' check (status in ('running', 'logged', 'invoiced')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists project_time_entries_project_idx on project_time_entries (project_id, started_at desc);
drop trigger if exists trg_project_time_entries_updated_at on project_time_entries;
create trigger trg_project_time_entries_updated_at before update on project_time_entries for each row execute function set_updated_at();

-- 7. Business Expenses Upgrades (encrypted receipt attachment link + notes)
alter table business_expenses
  add column if not exists attachment_id uuid,
  add column if not exists attachment_encrypted boolean not null default false,
  add column if not exists receipt_file_name text,
  add column if not exists notes text;

-- 8. FinOps Budgets Upgrades (cloud account, cost tag, forecast, export logs)
alter table finops_budgets
  add column if not exists cloud_account text,
  add column if not exists cost_tag text,
  add column if not exists currency text not null default 'USD',
  add column if not exists actual_spend_usd numeric(14,2) not null default 0,
  add column if not exists forecast_spend_usd numeric(14,2) not null default 0,
  add column if not exists last_import_at timestamptz,
  add column if not exists cost_exports jsonb not null default '[]';

-- =============================================================================
-- ROLLBACK (manual down-migration reference — never executed automatically)
-- =============================================================================
-- alter table finops_budgets drop column if exists cloud_account, drop column if exists cost_tag, drop column if exists currency, drop column if exists actual_spend_usd, drop column if exists forecast_spend_usd, drop column if exists last_import_at, drop column if exists cost_exports;
-- alter table business_expenses drop column if exists attachment_id, drop column if exists attachment_encrypted, drop column if exists receipt_file_name, drop column if exists notes;
-- drop table if exists project_time_entries;
-- alter table business_projects drop column if exists billing_type, drop column if exists hourly_rate_inr, drop column if exists gst_rate_pct, drop column if exists hsn_sac_code;
-- alter table work_journal_entries drop column if exists outcomes, drop column if exists metrics, drop column if exists incidents;
-- alter table cert_cpe_entries drop column if exists certification_id, drop column if exists renewal_cost_inr;
-- drop table if exists certifications_held;
-- drop table if exists kb_article_versions;
-- alter table kb_articles drop column if exists template_kind, drop column if exists version_number, drop column if exists linked_runbook_ids, drop column if exists linked_asset_ids;
-- alter table risk_register_items drop column if exists description, drop column if exists severity, drop column if exists evidence_link, drop column if exists control_codes, drop column if exists source_module, drop column if exists source_record_id;
-- drop table if exists compliance_reference_controls;
-- alter table ipam_allocations drop column if exists device_source, drop column if exists linked_asset_id, drop column if exists linked_homelab_node_id;
-- alter table ipam_subnets drop column if exists site_id, drop column if exists supernet_id, drop column if exists dhcp_start_ip, drop column if exists dhcp_end_ip;
-- alter table ipam_vlans drop column if exists site_id, drop column if exists subnet_id;
-- drop table if exists ipam_supernets;
-- drop table if exists ipam_sites;
