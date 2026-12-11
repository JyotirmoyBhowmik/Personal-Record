import { useDbModuleCollection, type DbCollectionItem } from './useDbModuleCollection';

export interface UsePostgresCollectionOptions {
  pageSize?: number;
  includeArchived?: boolean;
  mirrorToDexie?: boolean;
}

/**
 * Convenience wrapper over `useDbModuleCollection` for DB-first Postgres collections
 * addressed by API slug (e.g. `ipam-sites`, `risk-compliance`, `finops-budgets`).
 */
export function usePostgresCollection<T extends DbCollectionItem>(
  apiSlug: string,
  options?: UsePostgresCollectionOptions,
) {
  return useDbModuleCollection<T>({
    moduleId: apiSlug,
    apiSlug,
    includeArchived: options?.includeArchived ?? false,
    mirrorToDexie: options?.mirrorToDexie ?? false,
  });
}
