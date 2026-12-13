import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import { RELOCATION_SEED_TEMPLATES } from './relocation-engine';

let lastSyncedLibraryVersion = 0;
const CURRENT_LIBRARY_VERSION = 2;

/**
 * Idempotently syncs the full 156-template Relocation library into `relocation_templates`.
 * - Soft-archives superseded v1 starter keys not present in the canonical v2 library
 *   (only where `version < 2`, preserving any custom admin-created templates).
 * - Upserts all 156 canonical templates using parameterized SQL.
 */
export async function ensureFullRelocationTemplatesSeeded(force = false): Promise<number> {
  await ensureDatabaseMigrated();
  if (!force && lastSyncedLibraryVersion >= CURRENT_LIBRARY_VERSION) {
    const check = await executeSql<{ cnt: string }>(
      `select count(*)::text as cnt from relocation_templates where archived_at is null and version >= $1`,
      [CURRENT_LIBRARY_VERSION],
    );
    if (Number(check.rows[0]?.cnt ?? 0) >= RELOCATION_SEED_TEMPLATES.length) {
      return Number(check.rows[0]?.cnt ?? 0);
    }
  }

  const canonicalKeys = RELOCATION_SEED_TEMPLATES.map((t) => t.key);

  // Soft-archive legacy v1 starter templates that were renamed/expanded in v2
  await executeSql(
    `update relocation_templates
     set archived_at = now(), updated_at = now()
     where archived_at is null
       and version < $1
       and not (key = any($2::text[]))`,
    [CURRENT_LIBRARY_VERSION, canonicalKeys],
  );

  for (const t of RELOCATION_SEED_TEMPLATES) {
    await executeSql(
      `insert into relocation_templates (
         key, phase, title, why, how_steps, docs_needed, mistakes, skip_consequence,
         ask_hr_script, official_link, link_verified, owner_default, due_anchor,
         due_offset_days, depends_on_keys, applies_if, est_time, est_cost_range,
         risk_level, linked_module, source, version, last_verified, archived_at
       ) values (
         $1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8,
         $9, $10, $11, $12, $13,
         $14, $15::text[], $16::jsonb, $17, $18,
         $19, $20, $21, $22, $23::date, null
       )
       on conflict (key) do update set
         phase = excluded.phase,
         title = excluded.title,
         why = excluded.why,
         how_steps = excluded.how_steps,
         docs_needed = excluded.docs_needed,
         mistakes = excluded.mistakes,
         skip_consequence = excluded.skip_consequence,
         ask_hr_script = excluded.ask_hr_script,
         official_link = excluded.official_link,
         link_verified = excluded.link_verified,
         owner_default = excluded.owner_default,
         due_anchor = excluded.due_anchor,
         due_offset_days = excluded.due_offset_days,
         depends_on_keys = excluded.depends_on_keys,
         applies_if = excluded.applies_if,
         est_time = excluded.est_time,
         est_cost_range = excluded.est_cost_range,
         risk_level = excluded.risk_level,
         linked_module = excluded.linked_module,
         source = excluded.source,
         version = excluded.version,
         last_verified = excluded.last_verified,
         archived_at = null,
         updated_at = now()
       where relocation_templates.version < excluded.version
          or relocation_templates.archived_at is not null`,
      [
        t.key,
        t.phase,
        t.title,
        t.why,
        JSON.stringify(t.how_steps),
        JSON.stringify(t.docs_needed),
        JSON.stringify(t.mistakes),
        t.skip_consequence,
        t.ask_hr_script,
        t.official_link,
        t.link_verified,
        t.owner_default,
        t.due_anchor,
        t.due_offset_days,
        t.depends_on_keys,
        JSON.stringify(t.applies_if ?? {}),
        t.est_time,
        t.est_cost_range,
        t.risk_level,
        t.linked_module,
        t.source,
        t.version,
        t.last_verified,
      ],
    );
  }

  lastSyncedLibraryVersion = CURRENT_LIBRARY_VERSION;
  return RELOCATION_SEED_TEMPLATES.length;
}
