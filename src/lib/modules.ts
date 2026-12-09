import {
  EXISTING_MODULES,
  MODULE_REGISTRY,
  MODULE_REGISTRY_BY_ID,
  type ModuleRegistryEntry,
  type TopSection,
} from '../core/moduleRegistry';

export type { TopSection };

export interface ModuleDefinition extends ModuleRegistryEntry {
  shortDesc: string;
}

export const MODULES: ModuleDefinition[] = EXISTING_MODULES.map((m) => ({
  ...m,
  shortDesc: m.shortDescription,
}));

export const ALL_MODULES: ModuleDefinition[] = MODULE_REGISTRY.map((m) => ({
  ...m,
  shortDesc: m.shortDescription,
}));

export const MODULE_BY_ID: Record<string, ModuleDefinition> = Object.fromEntries(
  Object.entries(MODULE_REGISTRY_BY_ID).map(([id, m]) => [id, { ...m, shortDesc: m.shortDescription }]),
);

export const PERSONAL_CATEGORIES = ['Personal Finance', 'Home & Family', 'Learning & AI'] as const;
export const PROFESSIONAL_CATEGORIES = [
  'Network & Security',
  'Cloud & Platform',
  'AI & Productivity',
  'Small Business',
] as const;
