-- 0006_personal_vault.sql
-- Personal Vault group tables (Documents, Secure Notes & Numbers)
-- Sensitive payloads are encrypted in the browser with AES-256-GCM (PBKDF2 310,000 iterations).
-- Includes tsvector generated columns + GIN indexes for full-text search on non-secret metadata.

create table if not exists vault_documents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  doc_category text not null default 'identity' check (doc_category in ('identity', 'passport', 'tax', 'insurance', 'property', 'medical', 'vehicle', 'certificate', 'other')),
  issuer text,
  issue_date date,
  expiry_date date,
  reminder_days int not null default 30,
  status text not null default 'active' check (status in ('active', 'expiring', 'expired', 'revoked')),
  encrypted_payload text not null,
  iv text not null,
  salt text not null,
  kdf_iterations int not null default 310000,
  attachment_id uuid references file_attachments(id) on delete set null,
  search_summary text,
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(issuer, '') || ' ' || coalesce(doc_category, '') || ' ' || coalesce(search_summary, ''))
  ) stored,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists vault_documents_expiry_idx on vault_documents (doc_category, status, expiry_date) where archived_at is null;
create index if not exists vault_documents_search_idx on vault_documents using gin (search_vector);
drop trigger if exists trg_vault_documents_updated_at on vault_documents;
create trigger trg_vault_documents_updated_at before update on vault_documents for each row execute function set_updated_at();

create table if not exists vault_notes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  entry_type text not null default 'note' check (entry_type in ('note', 'number', 'checklist', 'contact', 'credentials')),
  category text not null default 'general',
  is_pinned boolean not null default false,
  is_encrypted boolean not null default true,
  plaintext_body text,
  encrypted_payload text,
  iv text,
  salt text,
  kdf_iterations int not null default 310000,
  status text not null default 'active' check (status in ('active', 'locked', 'trashed')),
  meta jsonb not null default '{}',
  search_vector tsvector generated always as (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(category, '') || ' ' || coalesce(plaintext_body, ''))
  ) stored,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index if not exists vault_notes_type_idx on vault_notes (entry_type, status, is_pinned) where archived_at is null;
create index if not exists vault_notes_search_idx on vault_notes using gin (search_vector);
drop trigger if exists trg_vault_notes_updated_at on vault_notes;
create trigger trg_vault_notes_updated_at before update on vault_notes for each row execute function set_updated_at();
