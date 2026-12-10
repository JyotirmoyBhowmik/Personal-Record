# Personal-Record — Operations & Emergency Runbook (`docs/RUNBOOK.md`)

## 1. Emergency Subnet Unlock (Self-Lockout Recovery)

After 3 consecutive failed sign-in attempts within 1 hour, `register_login_failure` locks the caller's `/24` IPv4 subnet (or `/64` IPv6 subnet) for 24 hours in `ip_blocks`.

### Option A — CLI Script (`npm run db:unlock`)

From a machine with `DATABASE_URL` configured:

```bash
npm run db:unlock -- 203.0.113.0/24
```

For an IPv6 `/64` prefix:

```bash
npm run db:unlock -- 2001:db8:abcd:0012::/64
```

### Option B — Direct SQL in Neon SQL Editor

Open the **Neon Console → SQL Editor** for your database branch and run:

```sql
update ip_blocks set released_at = now(), released_by = 'manual' where subnet = '<cidr>';
```

*(Example: `update ip_blocks set released_at = now(), released_by = 'manual' where subnet = '203.0.113.0/24';`)*

To also reset any pending failure counts for that subnet:

```sql
delete from ip_failures where subnet = '<cidr>';
```

### Option C — Permanently Allowlist a Trusted Static IP / Subnet

```sql
insert into ip_allowlist (subnet, label)
values ('203.0.113.0/24'::cidr, 'Home Office Fiber')
on conflict (subnet) do nothing;
```

---

## 2. Running Database Migrations

All numbered SQL migrations in `db/migrations/0001_security.sql` through `db/migrations/0011_professional_business.sql` are 100% idempotent (`IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS`) and safe to re-run at any time.

### Apply All Migrations via CLI

```bash
npm run db:migrate
```

Each applied migration file and its SHA-256 checksum is recorded in the `schema_migrations` table.

### Apply Manually in Neon SQL Editor

You can either run individual files in numerical order (`db/migrations/0001_security.sql` ... `db/migrations/0011_professional_business.sql`) or paste the single consolidated `db/schema.sql` followed by `db/seed.sql`.

---

## 3. Session Revocation

To immediately revoke all active browser sessions across devices:

```sql
update sessions set revoked_at = now() where revoked_at is null;
```
