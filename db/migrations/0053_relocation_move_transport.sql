-- 0053_relocation_move_transport.sql
-- Life Events -> Relocation -> Move & Transport Tab (Level 2 Sensitive, India-only)
-- Idempotent migration with full-text search indexes and rollback section.

BEGIN;

-- 1. Move & Transport Plan Settings + IT/Network, Packing Meta, Mover Meta, Transport, Temp Stay, Insurance & Claims (1:1 with relocation_plans)
CREATE TABLE IF NOT EXISTS relocation_move_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL UNIQUE REFERENCES relocation_plans(id) ON DELETE CASCADE,
  volume_unit text NOT NULL DEFAULT 'boxes'
    CHECK (volume_unit IN ('boxes', 'cft')),
  rate_per_volume numeric(14, 2) NOT NULL DEFAULT 650,
  recommendation_factor numeric(6, 2) NOT NULL DEFAULT 1.25,
  it_network_plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  packing_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  mover_meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  transport_plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  temp_stay_plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  insurance_claims jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text NOT NULL DEFAULT '',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_relocation_move_plans_plan
  ON relocation_move_plans (plan_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_move_plans_fts
  ON relocation_move_plans USING gin (search_vector);

CREATE OR REPLACE FUNCTION relocation_move_plans_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.notes, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.it_network_plan::text, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.mover_meta::text, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.transport_plan::text, '')), 'C') ||
    setweight(to_tsvector('english', coalesce(NEW.temp_stay_plan::text, '')), 'C') ||
    setweight(to_tsvector('english', coalesce(NEW.insurance_claims::text, '')), 'C');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_relocation_move_plans_search ON relocation_move_plans;
CREATE TRIGGER trg_relocation_move_plans_search
  BEFORE INSERT OR UPDATE ON relocation_move_plans
  FOR EACH ROW EXECUTE FUNCTION relocation_move_plans_search_trigger();

-- 2. Move, Sell, or Buy New Inventory Items (pulled from Assets & Items, Wardrobe, Kitchen, or added manually)
CREATE TABLE IF NOT EXISTS relocation_move_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES relocation_plans(id) ON DELETE CASCADE,
  source_module text NOT NULL DEFAULT 'manual'
    CHECK (source_module IN ('assets', 'wardrobe', 'kitchen', 'manual')),
  source_record_id uuid,
  name text NOT NULL,
  category text NOT NULL DEFAULT 'General',
  room text NOT NULL DEFAULT '',
  quantity numeric(10, 2) NOT NULL DEFAULT 1,
  decision text NOT NULL DEFAULT 'move'
    CHECK (decision IN ('move', 'sell', 'donate', 'store', 'discard', 'buy_new')),
  decision_overridden boolean NOT NULL DEFAULT false,
  volume numeric(10, 2) NOT NULL DEFAULT 1,
  fragile boolean NOT NULL DEFAULT false,
  current_value numeric(14, 2) NOT NULL DEFAULT 0,
  move_cost_override numeric(14, 2),
  resale_estimate numeric(14, 2) NOT NULL DEFAULT 0,
  replacement_cost numeric(14, 2) NOT NULL DEFAULT 0,
  shopping_sent_at timestamptz,
  shopping_item_id text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_relocation_move_items_plan_decision
  ON relocation_move_items (plan_id, decision) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_move_items_source
  ON relocation_move_items (plan_id, source_module, source_record_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_move_items_fts
  ON relocation_move_items USING gin (search_vector);

CREATE OR REPLACE FUNCTION relocation_move_items_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.category, '') || ' ' || coalesce(NEW.room, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.decision, '') || ' ' || coalesce(NEW.notes, '')), 'C');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_relocation_move_items_search ON relocation_move_items;
CREATE TRIGGER trg_relocation_move_items_search
  BEFORE INSERT OR UPDATE ON relocation_move_items
  FOR EACH ROW EXECUTE FUNCTION relocation_move_items_search_trigger();

-- 3. Room-by-Room Packing Boxes
CREATE TABLE IF NOT EXISTS relocation_packing_boxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES relocation_plans(id) ON DELETE CASCADE,
  box_number integer NOT NULL DEFAULT 1,
  room text NOT NULL DEFAULT 'Living Room',
  label text NOT NULL DEFAULT '',
  contents text NOT NULL DEFAULT '',
  fragile boolean NOT NULL DEFAULT false,
  priority text NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('open_first', 'high', 'normal', 'low')),
  is_open_first boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'packed'
    CHECK (status IN ('packed', 'loaded', 'delivered', 'unpacked')),
  weight_kg numeric(8, 2),
  photo_vault_ref text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_relocation_packing_boxes_plan_num
  ON relocation_packing_boxes (plan_id, box_number) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_packing_boxes_status
  ON relocation_packing_boxes (plan_id, status) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_packing_boxes_fts
  ON relocation_packing_boxes USING gin (search_vector);

CREATE OR REPLACE FUNCTION relocation_packing_boxes_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.room, '') || ' ' || coalesce(NEW.label, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.contents, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.notes, '')), 'C');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_relocation_packing_boxes_search ON relocation_packing_boxes;
CREATE TRIGGER trg_relocation_packing_boxes_search
  BEFORE INSERT OR UPDATE ON relocation_packing_boxes
  FOR EACH ROW EXECUTE FUNCTION relocation_packing_boxes_search_trigger();

-- 4. Movers & Quotes Comparison
CREATE TABLE IF NOT EXISTS relocation_mover_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES relocation_plans(id) ON DELETE CASCADE,
  company text NOT NULL,
  contact_name text NOT NULL DEFAULT '',
  contact_phone text NOT NULL DEFAULT '',
  base_price numeric(14, 2) NOT NULL DEFAULT 0,
  taxes numeric(14, 2) NOT NULL DEFAULT 0,
  insurance_included boolean NOT NULL DEFAULT false,
  insurance_cost numeric(14, 2) NOT NULL DEFAULT 0,
  transit_days integer NOT NULL DEFAULT 4,
  advance_pct numeric(5, 2) NOT NULL DEFAULT 20,
  cancellation_terms text NOT NULL DEFAULT '',
  damage_policy text NOT NULL DEFAULT '',
  vehicle_type text NOT NULL DEFAULT 'Dedicated container',
  packing_material text NOT NULL DEFAULT '3-layer bubble, corrugated sheet & stretch wrap',
  survey_done boolean NOT NULL DEFAULT false,
  written_quote_vault_ref text NOT NULL DEFAULT '',
  selected boolean NOT NULL DEFAULT false,
  notes text NOT NULL DEFAULT '',
  search_vector tsvector,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_relocation_mover_quotes_plan
  ON relocation_mover_quotes (plan_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_relocation_mover_quotes_fts
  ON relocation_mover_quotes USING gin (search_vector);

CREATE OR REPLACE FUNCTION relocation_mover_quotes_search_trigger() RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.company, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.vehicle_type, '') || ' ' || coalesce(NEW.packing_material, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.cancellation_terms, '') || ' ' || coalesce(NEW.damage_policy, '') || ' ' || coalesce(NEW.notes, '')), 'C');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_relocation_mover_quotes_search ON relocation_mover_quotes;
CREATE TRIGGER trg_relocation_mover_quotes_search
  BEFORE INSERT OR UPDATE ON relocation_mover_quotes
  FOR EACH ROW EXECUTE FUNCTION relocation_mover_quotes_search_trigger();

COMMIT;

-- ROLLBACK
-- BEGIN;
-- DROP TRIGGER IF EXISTS trg_relocation_mover_quotes_search ON relocation_mover_quotes;
-- DROP FUNCTION IF EXISTS relocation_mover_quotes_search_trigger();
-- DROP TABLE IF EXISTS relocation_mover_quotes;
-- DROP TRIGGER IF EXISTS trg_relocation_packing_boxes_search ON relocation_packing_boxes;
-- DROP FUNCTION IF EXISTS relocation_packing_boxes_search_trigger();
-- DROP TABLE IF EXISTS relocation_packing_boxes;
-- DROP TRIGGER IF EXISTS trg_relocation_move_items_search ON relocation_move_items;
-- DROP FUNCTION IF EXISTS relocation_move_items_search_trigger();
-- DROP TABLE IF EXISTS relocation_move_items;
-- DROP TRIGGER IF EXISTS trg_relocation_move_plans_search ON relocation_move_plans;
-- DROP FUNCTION IF EXISTS relocation_move_plans_search_trigger();
-- DROP TABLE IF EXISTS relocation_move_plans;
-- COMMIT;
