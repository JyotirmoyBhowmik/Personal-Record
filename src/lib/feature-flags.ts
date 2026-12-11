import { z } from 'zod';
import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import { resolveCanonicalModuleId } from './sensitive-modules';
import type { FeatureFlagRecord, FeatureFlagState } from './feature-flags-types';

export type { FeatureFlagRecord, FeatureFlagState };

export const FeatureFlagUpsertSchema = z.object({
  flagKey: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9._-]+$/i, 'Flag key may only contain letters, digits, ., _, or -.'),
  moduleId: z.string().trim().max(64).nullable().optional(),
  state: z.enum(['enabled', 'beta', 'hidden']),
  description: z.string().trim().max(240).optional().default(''),
});

export async function listFeatureFlagsServer(): Promise<FeatureFlagRecord[]> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{
    flag_key: string;
    module_id: string | null;
    state: FeatureFlagState;
    description: string;
    updated_by: string;
    updated_at: string;
  }>(
    `select flag_key, module_id, state, description, updated_by, updated_at
     from feature_flags
     order by flag_key asc`,
  );

  return res.rows.map((r) => ({
    flagKey: String(r.flag_key),
    moduleId: r.module_id ? String(r.module_id) : null,
    state: r.state,
    description: String(r.description ?? ''),
    updatedBy: String(r.updated_by ?? 'admin'),
    updatedAt: String(r.updated_at ?? ''),
  }));
}

export async function getFeatureFlagsMapServer(): Promise<Record<string, FeatureFlagState>> {
  const items = await listFeatureFlagsServer();
  const map: Record<string, FeatureFlagState> = {};
  for (const item of items) {
    map[item.flagKey] = item.state;
    if (item.moduleId) {
      map[item.moduleId] = item.state;
      map[resolveCanonicalModuleId(item.moduleId)] = item.state;
    }
  }
  return map;
}

export async function upsertFeatureFlagServer(params: {
  flagKey: string;
  moduleId?: string | null;
  state: FeatureFlagState;
  description?: string;
  updatedBy?: string;
}): Promise<FeatureFlagRecord> {
  await ensureDatabaseMigrated();
  const normalizedModuleId = params.moduleId
    ? resolveCanonicalModuleId(params.moduleId)
    : null;
  const res = await executeSql<{
    flag_key: string;
    module_id: string | null;
    state: FeatureFlagState;
    description: string;
    updated_by: string;
    updated_at: string;
  }>(
    `insert into feature_flags (flag_key, module_id, state, description, updated_by)
     values ($1, $2, $3, $4, $5)
     on conflict (flag_key) do update set
       module_id = coalesce(excluded.module_id, feature_flags.module_id),
       state = excluded.state,
       description = case
         when excluded.description <> '' then excluded.description
         else feature_flags.description
       end,
       updated_by = excluded.updated_by,
       updated_at = now()
     returning flag_key, module_id, state, description, updated_by, updated_at`,
    [
      params.flagKey.trim(),
      normalizedModuleId,
      params.state,
      (params.description ?? '').trim(),
      params.updatedBy ?? 'admin',
    ],
  );
  const r = res.rows[0];
  return {
    flagKey: String(r.flag_key),
    moduleId: r.module_id ? String(r.module_id) : null,
    state: r.state,
    description: String(r.description ?? ''),
    updatedBy: String(r.updated_by ?? 'admin'),
    updatedAt: String(r.updated_at ?? ''),
  };
}

export async function deleteFeatureFlagServer(flagKey: string): Promise<boolean> {
  await ensureDatabaseMigrated();
  const res = await executeSql(`delete from feature_flags where flag_key = $1`, [flagKey.trim()]);
  return res.rowCount > 0;
}
