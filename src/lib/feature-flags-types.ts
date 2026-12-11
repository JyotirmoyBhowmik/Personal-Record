export type FeatureFlagState = 'enabled' | 'beta' | 'hidden';

export interface FeatureFlagRecord {
  flagKey: string;
  moduleId: string | null;
  state: FeatureFlagState;
  description: string;
  updatedBy: string;
  updatedAt: string;
}

export function resolveModuleFlagState(
  flags: Record<string, FeatureFlagState>,
  moduleId: string,
): FeatureFlagState {
  return flags[moduleId] ?? 'enabled';
}
