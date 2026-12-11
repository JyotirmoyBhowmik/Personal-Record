-- =============================================================================
-- Migration 0031: Merge D — Vault (Documents + Notes + Numbers + Encrypted Contacts)
-- Hardens vault_contacts to default is_encrypted = true, adds display_stub &
-- encryption_version, and redacts any plaintext contact columns when is_encrypted = true.
-- =============================================================================

alter table vault_contacts
  alter column is_encrypted set default true;

alter table vault_contacts
  add column if not exists encryption_version int not null default 1,
  add column if not exists display_stub text not null default 'Encrypted Contact';

update vault_contacts
set
  phone = null,
  email = null,
  notes = null
where is_encrypted = true and (phone is not null or email is not null or notes is not null);

create index if not exists vault_contacts_encrypted_idx
  on vault_contacts (is_encrypted, emergency)
  where archived_at is null;

-- =============================================================================
-- TESTED ROLLBACK NOTE (run manually if reverting Migration 0031):
--   drop index if exists vault_contacts_encrypted_idx;
--   alter table vault_contacts alter column is_encrypted set default false;
--   -- alter table vault_contacts drop column if exists encryption_version, drop column if exists display_stub;
-- =============================================================================
