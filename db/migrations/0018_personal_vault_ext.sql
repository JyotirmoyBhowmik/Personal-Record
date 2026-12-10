-- 0018_personal_vault_ext.sql
-- Personal Group 5: Vault (Documents & Secure Notes & Numbers) schema extensions
-- Adds non-sensitive metadata column on vault_documents for document packs, holder labels,
-- and reminder schedules while keeping sensitive payloads strictly AES-256-GCM encrypted.
-- 100% idempotent.

alter table vault_documents
  add column if not exists meta jsonb not null default '{}';

create index if not exists vault_documents_reminder_idx
  on vault_documents (expiry_date, reminder_days)
  where archived_at is null and expiry_date is not null;
