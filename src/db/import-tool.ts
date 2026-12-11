import {
  createOrUpsertModuleRecordServer,
  getModuleRecordServer,
  toDeterministicUuid,
  updateModuleRecordServer,
} from './repository-server';
import { resolveModuleTable } from './schema';

export type ImportConflictStrategy = 'skip_existing' | 'update_existing';
export type ImportExecutionMode = 'preview' | 'commit';

export interface MappedImportRecord {
  moduleSlug: string;
  tableName: string;
  id: string;
  originalId?: string;
  title: string;
  action: 'add' | 'update' | 'skip';
  payload: Record<string, unknown>;
}

export interface ModuleImportBreakdown {
  moduleSlug: string;
  tableName: string;
  adds: number;
  updates: number;
  skips: number;
}

export interface LegacyImportReport {
  mode: ImportExecutionMode;
  strategy: ImportConflictStrategy;
  totals: {
    adds: number;
    updates: number;
    skips: number;
    totalProcessed: number;
  };
  byModule: ModuleImportBreakdown[];
  items: MappedImportRecord[];
}

const LEGACY_TABLE_TO_MODULE: Record<string, string> = {
  vaultItems: 'document-vault',
  notesEntries: 'notes-vault',
  shoppingLists: 'shopping-lists',
  shoppingItems: 'shopping-items',
  shoppingWishlist: 'shopping-items',
  wardrobeItems: 'wardrobe',
  wardrobeOutfits: 'wardrobe-outfits',
  kitchenItems: 'kitchen',
  kitchenRecipes: 'kitchen-recipes',
  kitchenLpgEntries: 'kitchen-lpg',
  personalThings: 'personal-things',
  homeRooms: 'home-rooms',
  homeItems: 'home-items',
  homeMaintenanceTasks: 'home-maintenance',
  homeWishlists: 'home-items',
  // Professional Merges A-F legacy table/key mappings
  firewallReviews: 'firewall-reviewer',
  firewall_reviews: 'firewall-reviewer',
  logAnalyses: 'config-log-analyzer',
  log_analyses: 'config-log-analyzer',
  configAnalysisReports: 'config-analyzer',
  config_analysis_reports: 'config-analyzer',
  sreRunbooks: 'runbook-assistant',
  sre_runbooks: 'runbook-assistant',
  networkChanges: 'network-change-planner',
  network_changes: 'network-change-planner',
  drServices: 'dr-readiness',
  dr_services: 'dr-readiness',
  aiUsageLogs: 'ai-usage-logs',
  ai_usage_logs: 'ai-usage-logs',
  phishingInspections: 'phishing-checker',
  phishing_inspections: 'phishing-checker',
  secretScanAudits: 'secrets-scanner',
  secret_scan_audits: 'secrets-scanner',
  securityToolboxAudits: 'security-toolbox',
  security_toolbox_audits: 'security-toolbox',
  businessClients: 'clients-projects',
  business_clients: 'clients-projects',
  sharedClients: 'shared-clients',
  shared_clients: 'shared-clients',
  suppliers: 'suppliers',
  clientMergeCandidates: 'client-merge-candidates',
  client_merge_candidates: 'client-merge-candidates',
};

/**
 * Extracts normalized `{ moduleSlug, payload }[]` tuples from any legacy Personal-Record
 * backup JSON (`{ tables: { ... } }`, `{ snapshot: { ... } }`, `{ module, data }`, or AI Studio prototype state).
 */
export function extractLegacyExportRecords(
  rawExport: Record<string, unknown>,
): Array<{ moduleSlug: string; payload: Record<string, unknown> }> {
  const extracted: Array<{ moduleSlug: string; payload: Record<string, unknown> }> = [];

  const pushItems = (moduleSlug: string, rawList: unknown) => {
    if (!Array.isArray(rawList)) return;
    const meta = resolveModuleTable(moduleSlug);
    if (!meta) return;
    for (const item of rawList) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        extracted.push({
          moduleSlug: meta.slug,
          payload: item as Record<string, unknown>,
        });
      }
    }
  };

  const mapModuleStateObject = (moduleId: string, stateData: unknown) => {
    if (Array.isArray(stateData)) {
      pushItems(moduleId, stateData);
      return;
    }
    if (!stateData || typeof stateData !== 'object') return;
    const obj = stateData as Record<string, unknown>;

    // Known composite state objects from legacy moduleStates
    if (moduleId === 'tax-tds') {
      const { tdsEntries, ...profileFields } = obj;
      extracted.push({
        moduleSlug: 'tax-tds',
        payload: { id: 'tax-tds-default-profile', ...profileFields },
      });
      if (Array.isArray(tdsEntries)) {
        pushItems('tax-tds-entries', tdsEntries);
      }
      return;
    }

    if (moduleId === 'fd-sip-ladder') {
      if (Array.isArray(obj.fds)) {
        for (const fd of obj.fds) {
          if (fd && typeof fd === 'object') {
            extracted.push({
              moduleSlug: 'fd-sip-ladder',
              payload: { instrument_type: 'fd', ...(fd as Record<string, unknown>) },
            });
          }
        }
      }
      if (Array.isArray(obj.sips)) {
        for (const sip of obj.sips) {
          if (sip && typeof sip === 'object') {
            extracted.push({
              moduleSlug: 'fd-sip-ladder',
              payload: { instrument_type: 'sip', ...(sip as Record<string, unknown>) },
            });
          }
        }
      }
      return;
    }

    if (moduleId === 'meeting-actions') {
      if (Array.isArray(obj.meetings)) pushItems('meeting-actions', obj.meetings);
      if (Array.isArray(obj.actions)) pushItems('meeting-action-items', obj.actions);
      return;
    }

    if (moduleId === 'cert-prep') {
      if (Array.isArray(obj.tracks)) pushItems('cert-prep', obj.tracks);
      if (Array.isArray(obj.flashcards)) pushItems('cert-prep-flashcards', obj.flashcards);
      return;
    }

    if (moduleId === 'inventory-tracker') {
      if (Array.isArray(obj.items)) pushItems('inventory-tracker', obj.items);
      if (Array.isArray(obj.movements)) pushItems('inventory-movements', obj.movements);
      return;
    }

    // Generic nested array keys in module state objects
    const arrayCandidateKeys = [
      'items',
      'holdings',
      'cards',
      'readings',
      'expenses',
      'tasks',
      'days',
      'messages',
      'rules',
      'endpoints',
      'changes',
      'history',
      'scans',
      'savedAnalyses',
      'resources',
      'runbooks',
      'services',
      'nodes',
      'invoices',
      'appointments',
    ];

    let matchedArray = false;
    for (const k of arrayCandidateKeys) {
      if (Array.isArray(obj[k])) {
        pushItems(moduleId, obj[k]);
        matchedArray = true;
      }
    }

    if (!matchedArray && resolveModuleTable(moduleId)) {
      extracted.push({
        moduleSlug: moduleId,
        payload: { id: (obj.id as string) || `${moduleId}-singleton`, ...obj },
      });
    }
  };

  // Case 1: Single module export `{ module: 'subscriptions', data: [...] }` or `{ module, records }`
  if (typeof rawExport.module === 'string') {
    const modSlug = rawExport.module;
    if (Array.isArray(rawExport.records)) {
      pushItems(modSlug, rawExport.records);
    } else if (rawExport.data !== undefined) {
      mapModuleStateObject(modSlug, rawExport.data);
    }
    return extracted;
  }

  // Case 2: Full Dexie backup `{ tables: { ... } }` or `{ snapshot: { ... } }` or flat top-level keys
  const container =
    (rawExport.tables && typeof rawExport.tables === 'object'
      ? (rawExport.tables as Record<string, unknown>)
      : null) ||
    (rawExport.snapshot && typeof rawExport.snapshot === 'object'
      ? (rawExport.snapshot as Record<string, unknown>)
      : null) ||
    rawExport;

  for (const [key, value] of Object.entries(container)) {
    if (key === 'moduleStates' && Array.isArray(value)) {
      for (const row of value) {
        if (!row || typeof row !== 'object') continue;
        const stateEntry = row as { id?: string; data?: unknown };
        if (typeof stateEntry.id === 'string') {
          mapModuleStateObject(stateEntry.id, stateEntry.data);
        }
      }
      continue;
    }

    const mappedSlug = LEGACY_TABLE_TO_MODULE[key] ?? key;
    if (Array.isArray(value) && resolveModuleTable(mappedSlug)) {
      pushItems(mappedSlug, value);
    } else if (value && typeof value === 'object' && resolveModuleTable(mappedSlug)) {
      mapModuleStateObject(mappedSlug, value);
    }
  }

  return extracted;
}

function summarizeRecordTitle(payload: Record<string, unknown>, fallbackId: string): string {
  const candidates = [
    payload.title,
    payload.name,
    payload.subject,
    payload.hostname,
    payload.card_name,
    payload.cardName,
    payload.dish_name,
    payload.dishName,
    payload.invoice_number,
    payload.invoiceNumber,
    payload.client_name,
    payload.clientName,
    payload.service_name,
    payload.serviceName,
    payload.node_name,
    payload.nodeName,
    payload.sku_code,
    payload.skuCode,
    payload.fiscal_year,
    payload.fiscalYear,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return fallbackId;
}

/**
 * Previews or commits a legacy JSON / AI Studio prototype import into the new
 * PostgreSQL module tables. Never overwrites existing rows silently:
 * - Default strategy is `skip_existing` (existing rows are marked `skip` and untouched).
 * - Even with `update_existing`, `mode: 'preview'` calculates the exact `adds`, `updates`,
 *   and `skips` without writing to the database until `mode: 'commit'` is invoked.
 */
export async function previewOrCommitLegacyImport(params: {
  rawExport: Record<string, unknown>;
  mode?: ImportExecutionMode;
  strategy?: ImportConflictStrategy;
}): Promise<LegacyImportReport> {
  const mode: ImportExecutionMode = params.mode ?? 'preview';
  const strategy: ImportConflictStrategy = params.strategy ?? 'skip_existing';

  const extracted = extractLegacyExportRecords(params.rawExport);
  const items: MappedImportRecord[] = [];
  const moduleStats = new Map<string, ModuleImportBreakdown>();

  let addsCount = 0;
  let updatesCount = 0;
  let skipsCount = 0;

  for (const entry of extracted) {
    const meta = resolveModuleTable(entry.moduleSlug);
    if (!meta) continue;

    const originalId = typeof entry.payload.id === 'string' ? entry.payload.id : undefined;
    const deterministicId = toDeterministicUuid(
      originalId || `${meta.slug}:${summarizeRecordTitle(entry.payload, 'item')}`,
    );

    const existing = await getModuleRecordServer(meta.slug, deterministicId);
    let action: 'add' | 'update' | 'skip';

    if (!existing) {
      action = 'add';
      addsCount++;
      if (mode === 'commit') {
        await createOrUpsertModuleRecordServer(meta.slug, {
          ...entry.payload,
          id: deterministicId,
        });
      }
    } else if (strategy === 'update_existing') {
      action = 'update';
      updatesCount++;
      if (mode === 'commit') {
        await updateModuleRecordServer(meta.slug, deterministicId, entry.payload);
      }
    } else {
      action = 'skip';
      skipsCount++;
    }

    const stat = moduleStats.get(meta.slug) ?? {
      moduleSlug: meta.slug,
      tableName: meta.tableName,
      adds: 0,
      updates: 0,
      skips: 0,
    };
    if (action === 'add') stat.adds++;
    if (action === 'update') stat.updates++;
    if (action === 'skip') stat.skips++;
    moduleStats.set(meta.slug, stat);

    items.push({
      moduleSlug: meta.slug,
      tableName: meta.tableName,
      id: deterministicId,
      originalId,
      title: summarizeRecordTitle(entry.payload, deterministicId),
      action,
      payload: entry.payload,
    });
  }

  return {
    mode,
    strategy,
    totals: {
      adds: addsCount,
      updates: updatesCount,
      skips: skipsCount,
      totalProcessed: items.length,
    },
    byModule: Array.from(moduleStats.values()),
    items,
  };
}
