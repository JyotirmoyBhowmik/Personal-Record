-- 0003_personal_home.sql
-- Personal Home group tables (Rooms & Items, Maintenance Log)

create table if not exists home_rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  floor_level text not null default 'Ground',
  room_type text not null default 'living',
  notes text,
  sort_order int not null default 0,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists home_rooms_sort_idx on home_rooms (sort_order, name) where archived_at is null;
drop trigger if exists trg_home_rooms_updated_at on home_rooms;
create trigger trg_home_rooms_updated_at before update on home_rooms for each row execute function set_updated_at();

create table if not exists home_items (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references home_rooms(id) on delete set null,
  name text not null,
  category text not null default 'appliance',
  brand text,
  model_number text,
  serial_encrypted text,
  serial_iv text,
  serial_salt text,
  purchase_date date,
  purchase_price numeric(14,2) not null default 0,
  current_value numeric(14,2) not null default 0,
  warranty_expiry_date date,
  quantity int not null default 1,
  condition_status text not null default 'good' check (condition_status in ('excellent', 'good', 'fair', 'needs_repair', 'retired')),
  is_wishlist boolean not null default false,
  attachment_id uuid references file_attachments(id) on delete set null,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists home_items_room_idx on home_items (room_id, condition_status, warranty_expiry_date) where archived_at is null;
drop trigger if exists trg_home_items_updated_at on home_items;
create trigger trg_home_items_updated_at before update on home_items for each row execute function set_updated_at();

create table if not exists home_maintenance_tasks (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references home_rooms(id) on delete set null,
  item_id uuid references home_items(id) on delete set null,
  title text not null,
  category text not null default 'general',
  vendor_name text,
  vendor_phone text,
  frequency_days int not null default 90,
  last_completed_date date,
  next_due_date date not null default current_date,
  estimated_cost numeric(14,2) not null default 0,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  status text not null default 'scheduled' check (status in ('scheduled', 'due', 'overdue', 'completed', 'paused')),
  service_history jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists home_maintenance_tasks_due_idx on home_maintenance_tasks (status, next_due_date, priority) where archived_at is null;
drop trigger if exists trg_home_maintenance_tasks_updated_at on home_maintenance_tasks;
create trigger trg_home_maintenance_tasks_updated_at before update on home_maintenance_tasks for each row execute function set_updated_at();
