-- ============================================================================
-- Migration 0020: Professional Group 4 — BUSINESS Extensions
-- Modules: GST Invoice & Quotation, Appointment Booking, Inventory & Stock Tracker
-- ============================================================================

alter table gst_invoices
  add column if not exists meta jsonb not null default '{}';

alter table appointments
  add column if not exists meta jsonb not null default '{}';

-- Deterministic trigger to enforce valid appointment intervals and prevent
-- overlapping active appointments (PostgreSQL exclusion violation 23P01)
create or replace function prevent_appointment_overlap()
returns trigger
language plpgsql
as $$
declare
  conflicting_id uuid;
begin
  if new.ends_at <= new.starts_at then
    raise exception 'Appointment end time must be after start time'
      using errcode = '22023';
  end if;

  if new.archived_at is null and new.status not in ('cancelled', 'no_show') then
    select a.id
      into conflicting_id
      from appointments a
     where a.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
       and a.archived_at is null
       and a.status not in ('cancelled', 'no_show')
       and new.starts_at < a.ends_at
       and new.ends_at > a.starts_at
     limit 1;

    if conflicting_id is not null then
      raise exception 'Double-booking prevented: appointment time window overlaps an existing scheduled/confirmed appointment (%)' , conflicting_id
        using errcode = '23P01';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_appointments_prevent_overlap on appointments;
create trigger trg_appointments_prevent_overlap
  before insert or update of starts_at, ends_at, status, archived_at
  on appointments
  for each row
  execute function prevent_appointment_overlap();

-- Optional GiST exclusion constraint when btree_gist extension is available
do $$
begin
  create extension if not exists btree_gist;
  if not exists (
    select 1 from pg_constraint where conname = 'appointments_no_overlap_excl'
  ) then
    alter table appointments
      add constraint appointments_no_overlap_excl
      exclude using gist (tstzrange(starts_at, ends_at, '[)') with &&)
      where (archived_at is null and status not in ('cancelled', 'no_show'));
  end if;
exception
  when others then
    null;
end $$;
