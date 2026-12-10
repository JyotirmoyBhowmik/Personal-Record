-- 0011_professional_business.sql
-- Professional Business group tables (GST Invoice & Quotation, Appointment Booking, Inventory & Stock)

create table if not exists gst_invoices (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null default 'tax_invoice' check (doc_type in ('tax_invoice', 'proforma', 'quotation', 'credit_note')),
  invoice_number text not null,
  issue_date date not null default current_date,
  due_date date,
  seller_name text not null,
  seller_gstin text,
  seller_state_code text not null default '27',
  buyer_name text not null,
  buyer_gstin text,
  buyer_state_code text not null default '27',
  supply_type text not null default 'intra_state' check (supply_type in ('intra_state', 'inter_state')),
  taxable_subtotal numeric(14,2) not null default 0,
  cgst_amount numeric(14,2) not null default 0,
  sgst_amount numeric(14,2) not null default 0,
  igst_amount numeric(14,2) not null default 0,
  total_amount numeric(14,2) not null default 0,
  status text not null default 'draft' check (status in ('draft', 'sent', 'paid', 'overdue', 'cancelled')),
  line_items jsonb not null default '[]',
  notes text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists gst_invoices_issue_idx on gst_invoices (status, issue_date desc, invoice_number) where archived_at is null;
drop trigger if exists trg_gst_invoices_updated_at on gst_invoices;
create trigger trg_gst_invoices_updated_at before update on gst_invoices for each row execute function set_updated_at();

create table if not exists appointments (
  id uuid primary key default gen_random_uuid(),
  client_name text not null,
  client_email text,
  client_phone text,
  service_title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  timezone text not null default 'Asia/Kolkata',
  fee_amount numeric(14,2) not null default 0,
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid', 'waived', 'refunded')),
  status text not null default 'scheduled' check (status in ('scheduled', 'confirmed', 'completed', 'cancelled', 'no_show')),
  meeting_link text,
  notes text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists appointments_window_idx on appointments (starts_at, ends_at, status) where archived_at is null;
drop trigger if exists trg_appointments_updated_at on appointments;
create trigger trg_appointments_updated_at before update on appointments for each row execute function set_updated_at();

create table if not exists inventory_skus (
  id uuid primary key default gen_random_uuid(),
  sku_code text not null,
  name text not null,
  category text not null default 'general',
  supplier_name text,
  supplier_contact text,
  quantity_on_hand numeric(14,2) not null default 0,
  reorder_point numeric(14,2) not null default 5,
  unit_cost numeric(14,2) not null default 0,
  retail_price numeric(14,2) not null default 0,
  stock_status text not null default 'in_stock' check (stock_status in ('in_stock', 'low_stock', 'out_of_stock', 'discontinued')),
  location_bin text,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists inventory_skus_stock_idx on inventory_skus (stock_status, sku_code) where archived_at is null;
drop trigger if exists trg_inventory_skus_updated_at on inventory_skus;
create trigger trg_inventory_skus_updated_at before update on inventory_skus for each row execute function set_updated_at();

create table if not exists inventory_movements (
  id uuid primary key default gen_random_uuid(),
  sku_id uuid not null references inventory_skus(id) on delete cascade,
  movement_type text not null check (movement_type in ('stock_in', 'stock_out', 'adjustment', 'return', 'damage')),
  quantity_delta numeric(14,2) not null,
  unit_cost numeric(14,2) not null default 0,
  reference_note text,
  occurred_at timestamptz not null default now(),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists inventory_movements_sku_idx on inventory_movements (sku_id, occurred_at desc) where archived_at is null;
drop trigger if exists trg_inventory_movements_updated_at on inventory_movements;
create trigger trg_inventory_movements_updated_at before update on inventory_movements for each row execute function set_updated_at();
