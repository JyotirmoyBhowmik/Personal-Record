-- 0005_personal_wardrobe_things.sql
-- Personal Wardrobe & Things group tables (Wardrobe, Personal Things)

create table if not exists wardrobe_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'top' check (category in ('top', 'bottom', 'outerwear', 'footwear', 'ethnic', 'accessory', 'activewear', 'formal')),
  brand text,
  color text,
  size_label text,
  season text not null default 'all' check (season in ('all', 'summer', 'monsoon', 'winter')),
  purchase_date date,
  purchase_price numeric(14,2) not null default 0,
  wear_count int not null default 0,
  last_worn_date date,
  care_status text not null default 'clean' check (care_status in ('clean', 'laundry', 'dry_clean', 'tailor', 'archived')),
  attachment_id uuid references file_attachments(id) on delete set null,
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists wardrobe_items_care_idx on wardrobe_items (category, care_status, last_worn_date) where archived_at is null;
drop trigger if exists trg_wardrobe_items_updated_at on wardrobe_items;
create trigger trg_wardrobe_items_updated_at before update on wardrobe_items for each row execute function set_updated_at();

create table if not exists wardrobe_outfits (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  occasion text not null default 'casual',
  rating int not null default 5 check (rating between 1 and 5),
  last_worn_date date,
  item_ids uuid[] not null default '{}',
  notes text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists wardrobe_outfits_occasion_idx on wardrobe_outfits (occasion, last_worn_date desc) where archived_at is null;
drop trigger if exists trg_wardrobe_outfits_updated_at on wardrobe_outfits;
create trigger trg_wardrobe_outfits_updated_at before update on wardrobe_outfits for each row execute function set_updated_at();

create table if not exists personal_things (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'electronics',
  brand text,
  model text,
  serial_encrypted text,
  serial_iv text,
  serial_salt text,
  purchase_date date,
  purchase_price numeric(14,2) not null default 0,
  current_value numeric(14,2) not null default 0,
  warranty_expiry_date date,
  location_label text,
  status text not null default 'active' check (status in ('active', 'lent', 'borrowed', 'repair', 'lost', 'retired')),
  borrower_or_lender text,
  due_return_date date,
  attachment_id uuid references file_attachments(id) on delete set null,
  checklist_items jsonb not null default '[]',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists personal_things_status_idx on personal_things (status, warranty_expiry_date, due_return_date) where archived_at is null;
drop trigger if exists trg_personal_things_updated_at on personal_things;
create trigger trg_personal_things_updated_at before update on personal_things for each row execute function set_updated_at();
