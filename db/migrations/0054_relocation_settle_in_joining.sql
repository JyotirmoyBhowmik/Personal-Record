-- 0054_relocation_settle_in_joining.sql
-- Life Events -> Relocation -> Settle-in & Joining & Access Tabs (Level 2 Sensitive, India-only)
-- Idempotent migration with full-text search indexes and rollback section.

BEGIN;

-- 1. Settle-in Plan (Utilities & Services, Home Network Plan, Local Life, Health, School) (1:1 with relocation_plans)
CREATE TABLE IF NOT EXISTS relocation_settle_in_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL UNIQUE REFERENCES relocation_plans(id) ON DELETE CASCADE,
  utilities_services jsonb NOT NULL DEFAULT '{}'::jsonb,
  home_network_plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  local_life jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text NOT NULL DEFAULT '',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_relocation_settle_in_plans_plan
  ON relocation_settle_in_plans (plan_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_settle_in_plans_fts
  ON relocation_settle_in_plans USING gin (search_vector);

CREATE OR REPLACE FUNCTION relocation_settle_in_plans_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.notes, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.utilities_services::text, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.home_network_plan::text, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.local_life::text, '')), 'C');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_relocation_settle_in_plans_search ON relocation_settle_in_plans;
CREATE TRIGGER trg_relocation_settle_in_plans_search
  BEFORE INSERT OR UPDATE ON relocation_settle_in_plans
  FOR EACH ROW EXECUTE FUNCTION relocation_settle_in_plans_search_trigger();

-- 2. Address & KYC Entity Register (~45 pre-seeded India entries per plan + custom additions)
CREATE TABLE IF NOT EXISTS relocation_kyc_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES relocation_plans(id) ON DELETE CASCADE,
  entity_key text NOT NULL DEFAULT '',
  entity_name text NOT NULL,
  category text NOT NULL DEFAULT 'identity'
    CHECK (category IN (
      'identity',
      'banking_cards',
      'insurance',
      'investments_retirement',
      'vehicles_driving',
      'tax_employer',
      'utilities_telecom',
      'digital_delivery',
      'family_community',
      'tell_people'
    )),
  how_to_update text NOT NULL DEFAULT '',
  proof_needed text NOT NULL DEFAULT '',
  expected_time text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started', 'in_progress', 'submitted', 'verified', 'not_applicable')),
  due_date date,
  linked_module text,
  linked_record_id text NOT NULL DEFAULT '',
  reference_last4 text NOT NULL DEFAULT '',
  updated_on date,
  sort_order integer NOT NULL DEFAULT 0,
  notes text NOT NULL DEFAULT '',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_relocation_kyc_entries_plan_cat
  ON relocation_kyc_entries (plan_id, category, sort_order) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_kyc_entries_plan_status
  ON relocation_kyc_entries (plan_id, status, due_date) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_kyc_entries_fts
  ON relocation_kyc_entries USING gin (search_vector);

CREATE OR REPLACE FUNCTION relocation_kyc_entries_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.entity_name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.category, '') || ' ' || coalesce(NEW.how_to_update, '') || ' ' || coalesce(NEW.proof_needed, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.notes, '') || ' ' || coalesce(NEW.linked_module, '')), 'C');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_relocation_kyc_entries_search ON relocation_kyc_entries;
CREATE TRIGGER trg_relocation_kyc_entries_search
  BEFORE INSERT OR UPDATE ON relocation_kyc_entries
  FOR EACH ROW EXECUTE FUNCTION relocation_kyc_entries_search_trigger();

-- 3. Joining & Access Plan (Before Joining HR Docs, BGV, Day 1/Week 1, Security, IT Roles, 30-60-90) (1:1 with relocation_plans)
CREATE TABLE IF NOT EXISTS relocation_joining_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL UNIQUE REFERENCES relocation_plans(id) ON DELETE CASCADE,
  before_joining_docs jsonb NOT NULL DEFAULT '{}'::jsonb,
  bgv_tracker jsonb NOT NULL DEFAULT '{}'::jsonb,
  day_one_week_one jsonb NOT NULL DEFAULT '{}'::jsonb,
  insurance_enrolment_deadline date,
  it_role_mode boolean NOT NULL DEFAULT false,
  it_privileged_access jsonb NOT NULL DEFAULT '{}'::jsonb,
  plan_30_60_90 jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text NOT NULL DEFAULT '',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_relocation_joining_plans_plan
  ON relocation_joining_plans (plan_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_joining_plans_fts
  ON relocation_joining_plans USING gin (search_vector);

CREATE OR REPLACE FUNCTION relocation_joining_plans_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.notes, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.before_joining_docs::text, '') || ' ' || coalesce(NEW.bgv_tracker::text, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.day_one_week_one::text, '') || ' ' || coalesce(NEW.it_privileged_access::text, '') || ' ' || coalesce(NEW.plan_30_60_90::text, '')), 'C');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_relocation_joining_plans_search ON relocation_joining_plans;
CREATE TRIGGER trg_relocation_joining_plans_search
  BEFORE INSERT OR UPDATE ON relocation_joining_plans
  FOR EACH ROW EXECUTE FUNCTION relocation_joining_plans_search_trigger();

-- 4. Joining Access Request Log (with SLA due dates & overdue escalation tracking)
CREATE TABLE IF NOT EXISTS relocation_access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES relocation_plans(id) ON DELETE CASCADE,
  system_name text NOT NULL,
  category text NOT NULL DEFAULT 'core'
    CHECK (category IN ('core', 'identity_mfa', 'engineering', 'privileged_it', 'facilities', 'hr_payroll', 'other')),
  ticket_id text NOT NULL DEFAULT '',
  requested_on date NOT NULL DEFAULT current_date,
  approver text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'approved', 'provisioned', 'blocked', 'rejected')),
  sla_days integer NOT NULL DEFAULT 3 CHECK (sla_days >= 0 AND sla_days <= 180),
  sla_due_date date,
  escalated_on date,
  escalation_notes text NOT NULL DEFAULT '',
  privileged boolean NOT NULL DEFAULT false,
  notes text NOT NULL DEFAULT '',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_relocation_access_requests_plan_status
  ON relocation_access_requests (plan_id, status, sla_due_date) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_access_requests_fts
  ON relocation_access_requests USING gin (search_vector);

CREATE OR REPLACE FUNCTION relocation_access_requests_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.system_name, '') || ' ' || coalesce(NEW.ticket_id, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.approver, '') || ' ' || coalesce(NEW.category, '') || ' ' || coalesce(NEW.status, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.escalation_notes, '') || ' ' || coalesce(NEW.notes, '')), 'C');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_relocation_access_requests_search ON relocation_access_requests;
CREATE TRIGGER trg_relocation_access_requests_search
  BEFORE INSERT OR UPDATE ON relocation_access_requests
  FOR EACH ROW EXECUTE FUNCTION relocation_access_requests_search_trigger();

COMMIT;

-- ROLLBACK
-- BEGIN;
-- DROP TRIGGER IF EXISTS trg_relocation_access_requests_search ON relocation_access_requests;
-- DROP FUNCTION IF EXISTS relocation_access_requests_search_trigger();
-- DROP TABLE IF EXISTS relocation_access_requests;
-- DROP TRIGGER IF EXISTS trg_relocation_joining_plans_search ON relocation_joining_plans;
-- DROP FUNCTION IF EXISTS relocation_joining_plans_search_trigger();
-- DROP TABLE IF EXISTS relocation_joining_plans;
-- DROP TRIGGER IF EXISTS trg_relocation_kyc_entries_search ON relocation_kyc_entries;
-- DROP FUNCTION IF EXISTS relocation_kyc_entries_search_trigger();
-- DROP TABLE IF EXISTS relocation_kyc_entries;
-- DROP TRIGGER IF EXISTS trg_relocation_settle_in_plans_search ON relocation_settle_in_plans;
-- DROP FUNCTION IF EXISTS relocation_settle_in_plans_search_trigger();
-- DROP TABLE IF EXISTS relocation_settle_in_plans;
-- COMMIT;
