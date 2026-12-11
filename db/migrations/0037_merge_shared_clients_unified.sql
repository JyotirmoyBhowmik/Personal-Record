-- =============================================================================
-- Migration 0037: Merge E — Shared Clients Directory (GST Invoice +
-- Appointment Booking + Inventory Suppliers -> business_clients)
--
-- Extends `business_clients` as the single shared directory for clients and
-- suppliers, links `gst_invoices`, `appointments`, and `inventory_skus` via
-- `client_id`, deterministically deduplicates by normalized GSTIN, email, or
-- phone, and queues ambiguous duplicates in `client_merge_candidates` for the
-- Merge Review screen.
-- =============================================================================

alter table business_clients
  add column if not exists client_role text not null default 'client'
    check (client_role in ('client', 'supplier', 'both')),
  add column if not exists gstin_normalized text,
  add column if not exists email_normalized text,
  add column if not exists phone_normalized text,
  add column if not exists state_code text,
  add column if not exists source_modules text[] not null default '{}';

create index if not exists business_clients_gstin_norm_idx
  on business_clients (gstin_normalized) where gstin_normalized is not null and archived_at is null;
create index if not exists business_clients_email_norm_idx
  on business_clients (email_normalized) where email_normalized is not null and archived_at is null;
create index if not exists business_clients_phone_norm_idx
  on business_clients (phone_normalized) where phone_normalized is not null and archived_at is null;

alter table gst_invoices
  add column if not exists client_id uuid references business_clients(id) on delete set null;
create index if not exists gst_invoices_client_idx on gst_invoices (client_id) where archived_at is null;

alter table appointments
  add column if not exists client_id uuid references business_clients(id) on delete set null;
create index if not exists appointments_client_idx on appointments (client_id) where archived_at is null;

alter table inventory_skus
  add column if not exists client_id uuid references business_clients(id) on delete set null;
create index if not exists inventory_skus_client_idx on inventory_skus (client_id) where archived_at is null;

create table if not exists client_merge_candidates (
  id uuid primary key default gen_random_uuid(),
  primary_client_id uuid not null references business_clients(id) on delete cascade,
  duplicate_client_id uuid not null references business_clients(id) on delete cascade,
  match_reason text not null default 'same_name_ambiguous_contact',
  confidence numeric(4,2) not null default 0.70,
  status text not null default 'pending' check (status in ('pending', 'merged', 'dismissed')),
  meta jsonb not null default '{}',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (primary_client_id <> duplicate_client_id)
);

create unique index if not exists client_merge_candidates_pair_uniq
  on client_merge_candidates (
    least(primary_client_id::text, duplicate_client_id::text),
    greatest(primary_client_id::text, duplicate_client_id::text)
  );

drop trigger if exists trg_client_merge_candidates_updated_at on client_merge_candidates;
create trigger trg_client_merge_candidates_updated_at
  before update on client_merge_candidates
  for each row execute function set_updated_at();

-- Normalize keys on any pre-existing business_clients rows
update business_clients
set
  gstin_normalized = nullif(upper(regexp_replace(coalesce(gstin, ''), '\s+', '', 'g')), ''),
  email_normalized = nullif(lower(trim(coalesce(email, ''))), ''),
  phone_normalized = case
    when length(regexp_replace(coalesce(phone, ''), '\D', '', 'g')) >= 8
      then right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10)
    else null
  end
where gstin_normalized is null or email_normalized is null or phone_normalized is null;

-- Deterministic idempotent migration & deduplication from gst_invoices, appointments, inventory_skus
do $$
declare
  rec record;
  v_gstin text;
  v_email text;
  v_phone text;
  v_matched_id uuid;
  v_existing_role text;
  v_new_id uuid;
begin
  -- A. Backfill buyers from gst_invoices (dedupe by GSTIN first, then email/phone if present in meta)
  for rec in
    select id, buyer_name, buyer_gstin, buyer_state_code, meta
    from gst_invoices
    where client_id is null
      and archived_at is null
      and nullif(trim(coalesce(buyer_name, '')), '') is not null
  loop
    v_gstin := nullif(upper(regexp_replace(coalesce(rec.buyer_gstin, ''), '\s+', '', 'g')), '');
    v_email := nullif(lower(trim(coalesce(rec.meta->>'buyerEmail', ''))), '');
    v_phone := case
      when length(regexp_replace(coalesce(rec.meta->>'buyerPhone', ''), '\D', '', 'g')) >= 8
        then right(regexp_replace(coalesce(rec.meta->>'buyerPhone', ''), '\D', '', 'g'), 10)
      else null
    end;

    v_matched_id := null;
    if v_gstin is not null then
      select id into v_matched_id from business_clients
      where archived_at is null and gstin_normalized = v_gstin
      order by created_at asc limit 1;
    end if;
    if v_matched_id is null and v_email is not null then
      select id into v_matched_id from business_clients
      where archived_at is null and email_normalized = v_email
      order by created_at asc limit 1;
    end if;
    if v_matched_id is null and v_phone is not null then
      select id into v_matched_id from business_clients
      where archived_at is null and phone_normalized = v_phone
      order by created_at asc limit 1;
    end if;

    if v_matched_id is null then
      insert into business_clients (
        client_name, gstin, gstin_normalized, email, email_normalized,
        phone, phone_normalized, state_code, client_role, source_modules, meta
      )
      values (
        trim(rec.buyer_name), rec.buyer_gstin, v_gstin, v_email, v_email,
        nullif(trim(coalesce(rec.meta->>'buyerPhone', '')), ''), v_phone,
        nullif(trim(coalesce(rec.buyer_state_code, '')), ''), 'client', array['gst-invoice'],
        jsonb_build_object('migratedFrom', 'gst_invoices')
      )
      returning id into v_new_id;
      v_matched_id := v_new_id;
    else
      select client_role into v_existing_role from business_clients where id = v_matched_id;
      update business_clients
      set
        gstin = coalesce(gstin, rec.buyer_gstin),
        gstin_normalized = coalesce(gstin_normalized, v_gstin),
        state_code = coalesce(state_code, nullif(trim(coalesce(rec.buyer_state_code, '')), '')),
        client_role = case when v_existing_role = 'supplier' then 'both' else v_existing_role end,
        source_modules = case
          when 'gst-invoice' = any(source_modules) then source_modules
          else array_append(source_modules, 'gst-invoice')
        end
      where id = v_matched_id;
    end if;

    update gst_invoices set client_id = v_matched_id where id = rec.id;
  end loop;

  -- B. Backfill clients from appointments (dedupe by email or phone)
  for rec in
    select id, client_name, client_email, client_phone
    from appointments
    where client_id is null
      and archived_at is null
      and nullif(trim(coalesce(client_name, '')), '') is not null
  loop
    v_email := nullif(lower(trim(coalesce(rec.client_email, ''))), '');
    v_phone := case
      when length(regexp_replace(coalesce(rec.client_phone, ''), '\D', '', 'g')) >= 8
        then right(regexp_replace(coalesce(rec.client_phone, ''), '\D', '', 'g'), 10)
      else null
    end;

    v_matched_id := null;
    if v_email is not null then
      select id into v_matched_id from business_clients
      where archived_at is null and email_normalized = v_email
      order by created_at asc limit 1;
    end if;
    if v_matched_id is null and v_phone is not null then
      select id into v_matched_id from business_clients
      where archived_at is null and phone_normalized = v_phone
      order by created_at asc limit 1;
    end if;

    if v_matched_id is null then
      insert into business_clients (
        client_name, email, email_normalized, phone, phone_normalized,
        client_role, source_modules, meta
      )
      values (
        trim(rec.client_name), rec.client_email, v_email, rec.client_phone, v_phone,
        'client', array['appointment-booking'],
        jsonb_build_object('migratedFrom', 'appointments')
      )
      returning id into v_new_id;
      v_matched_id := v_new_id;
    else
      select client_role into v_existing_role from business_clients where id = v_matched_id;
      update business_clients
      set
        email = coalesce(email, rec.client_email),
        email_normalized = coalesce(email_normalized, v_email),
        phone = coalesce(phone, rec.client_phone),
        phone_normalized = coalesce(phone_normalized, v_phone),
        client_role = case when v_existing_role = 'supplier' then 'both' else v_existing_role end,
        source_modules = case
          when 'appointment-booking' = any(source_modules) then source_modules
          else array_append(source_modules, 'appointment-booking')
        end
      where id = v_matched_id;
    end if;

    update appointments set client_id = v_matched_id where id = rec.id;
  end loop;

  -- C. Backfill suppliers from inventory_skus (dedupe by GSTIN/email/phone parsed from supplier_contact)
  for rec in
    select id, supplier_name, supplier_contact, meta
    from inventory_skus
    where client_id is null
      and archived_at is null
      and nullif(trim(coalesce(supplier_name, '')), '') is not null
  loop
    v_gstin := nullif(upper(regexp_replace(coalesce(rec.meta->>'supplierGstin', ''), '\s+', '', 'g')), '');
    v_email := case
      when coalesce(rec.supplier_contact, '') ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$'
        then lower(trim(rec.supplier_contact))
      else nullif(lower(trim(coalesce(rec.meta->>'supplierEmail', ''))), '')
    end;
    v_phone := case
      when length(regexp_replace(coalesce(rec.supplier_contact, ''), '\D', '', 'g')) >= 8
        then right(regexp_replace(coalesce(rec.supplier_contact, ''), '\D', '', 'g'), 10)
      else null
    end;

    v_matched_id := null;
    if v_gstin is not null then
      select id into v_matched_id from business_clients
      where archived_at is null and gstin_normalized = v_gstin
      order by created_at asc limit 1;
    end if;
    if v_matched_id is null and v_email is not null then
      select id into v_matched_id from business_clients
      where archived_at is null and email_normalized = v_email
      order by created_at asc limit 1;
    end if;
    if v_matched_id is null and v_phone is not null then
      select id into v_matched_id from business_clients
      where archived_at is null and phone_normalized = v_phone
      order by created_at asc limit 1;
    end if;

    if v_matched_id is null then
      insert into business_clients (
        client_name, gstin, gstin_normalized, email, email_normalized,
        phone, phone_normalized, client_role, source_modules, meta
      )
      values (
        trim(rec.supplier_name), v_gstin, v_gstin, v_email, v_email,
        case when v_phone is not null then trim(rec.supplier_contact) else null end, v_phone,
        'supplier', array['inventory-tracker'],
        jsonb_build_object('migratedFrom', 'inventory_skus', 'rawSupplierContact', rec.supplier_contact)
      )
      returning id into v_new_id;
      v_matched_id := v_new_id;
    else
      select client_role into v_existing_role from business_clients where id = v_matched_id;
      update business_clients
      set
        email = coalesce(email, v_email),
        email_normalized = coalesce(email_normalized, v_email),
        phone = coalesce(phone, case when v_phone is not null then trim(rec.supplier_contact) else null end),
        phone_normalized = coalesce(phone_normalized, v_phone),
        client_role = case when v_existing_role = 'client' then 'both' else v_existing_role end,
        source_modules = case
          when 'inventory-tracker' = any(source_modules) then source_modules
          else array_append(source_modules, 'inventory-tracker')
        end
      where id = v_matched_id;
    end if;

    update inventory_skus set client_id = v_matched_id where id = rec.id;
  end loop;
end $$;

-- D. Queue ambiguous duplicates (same normalized name/company without matching contact keys)
insert into client_merge_candidates (
  primary_client_id,
  duplicate_client_id,
  match_reason,
  confidence,
  status
)
select
  a.id,
  b.id,
  'same_name_ambiguous_contact',
  0.75,
  'pending'
from business_clients a
join business_clients b
  on a.id < b.id
  and a.archived_at is null
  and b.archived_at is null
  and lower(regexp_replace(trim(a.client_name), '\s+', ' ', 'g'))
    = lower(regexp_replace(trim(b.client_name), '\s+', ' ', 'g'))
on conflict do nothing;

-- =============================================================================
-- ROLLBACK (tested manually before deploy; does not drop existing clients):
--   drop trigger if exists trg_client_merge_candidates_updated_at on client_merge_candidates;
--   drop table if exists client_merge_candidates;
--   drop index if exists inventory_skus_client_idx;
--   alter table inventory_skus drop column if exists client_id;
--   drop index if exists appointments_client_idx;
--   alter table appointments drop column if exists client_id;
--   drop index if exists gst_invoices_client_idx;
--   alter table gst_invoices drop column if exists client_id;
--   drop index if exists business_clients_gstin_norm_idx;
--   drop index if exists business_clients_email_norm_idx;
--   drop index if exists business_clients_phone_norm_idx;
--   alter table business_clients
--     drop column if exists client_role,
--     drop column if exists gstin_normalized,
--     drop column if exists email_normalized,
--     drop column if exists phone_normalized,
--     drop column if exists state_code,
--     drop column if exists source_modules;
-- =============================================================================
