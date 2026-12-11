import MiniSearch from 'minisearch';
import { db, type ModuleStateRecord, type VaultItemRecord } from '../lib/db';
import type { NoteEntry } from '../modules/notes-vault/types';
import type { ShoppingItem, ShoppingList, WishlistItem } from '../modules/shopping/types';
import type { Outfit, WardrobeItem } from '../modules/wardrobe/types';
import type { KitchenItem, KitchenRecipe } from '../modules/kitchen/types';
import type {
  CarryChecklist,
  LendRecord,
  PersonalThing,
} from '../modules/personal-things/types';
import type { HomeItem, HomeRoom, HomeWishlistItem } from '../modules/home-inventory/types';
import {
  MODULE_GROUPS_BY_ID,
  MODULE_REGISTRY,
  MODULE_REGISTRY_BY_ID,
  type ModuleRegistryEntry,
} from './moduleRegistry';
import { canonicalizeRoute } from './redirects';

export type SearchHitKind = 'record' | 'module' | 'action';

export interface IndexedDocument {
  uid: string;
  kind: SearchHitKind;
  moduleId: string;
  moduleTitle: string;
  recordId: string;
  title: string;
  subtitle: string;
  body: string;
  route: string;
}

export interface SearchHit {
  uid: string;
  kind: SearchHitKind;
  moduleId: string;
  moduleTitle: string;
  recordId: string;
  title: string;
  subtitle: string;
  route: string;
  score: number;
  terms: string[];
}

export interface GroupedSearchResults {
  moduleId: string;
  moduleTitle: string;
  moduleRoute: string;
  hits: SearchHit[];
}

export interface GlobalSearchOutput {
  query: string;
  terms: string[];
  groups: GroupedSearchResults[];
  actions: SearchHit[];
  totalHits: number;
}

export interface SearchSnapshot {
  moduleStates: Pick<ModuleStateRecord, 'moduleId' | 'data'>[];
  vaultItems: VaultItemRecord[];
  notesEntries?: NoteEntry[];
  shopping?: {
    lists: ShoppingList[];
    items: ShoppingItem[];
    wishlist: WishlistItem[];
  };
  wardrobe?: {
    items: WardrobeItem[];
    outfits: Outfit[];
  };
  kitchen?: {
    items: KitchenItem[];
    recipes: KitchenRecipe[];
  };
  personalThings?: {
    things: PersonalThing[];
    lends: LendRecord[];
    checklists: CarryChecklist[];
  };
  homeInventory?: {
    rooms: HomeRoom[];
    items: HomeItem[];
    wishlists: HomeWishlistItem[];
  };
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

/**
 * Collects all searchable documents across:
 * 1. Every module's stored records via registry-declared searchableFields & extractRecords
 * 2. Every registered module itself (title, description, keywords, group)
 * 3. Every module's quick-add action ("Add ...")
 */
export function buildIndexedDocuments(
  snapshot: SearchSnapshot,
  registry: ModuleRegistryEntry[] = MODULE_REGISTRY,
): IndexedDocument[] {
  const docs: IndexedDocument[] = [];
  const stateMap = new Map(snapshot.moduleStates.map((s) => [s.moduleId, s.data]));

  for (const mod of registry) {
    const groupTitle = MODULE_GROUPS_BY_ID[mod.group]?.title ?? mod.group;

    // 1. Module entry itself
    docs.push({
      uid: `module:${mod.id}`,
      kind: 'module',
      moduleId: mod.id,
      moduleTitle: mod.title,
      recordId: mod.id,
      title: mod.title,
      subtitle: mod.shortDescription,
      body: [mod.title, mod.shortDescription, groupTitle, mod.category, ...mod.keywords].join(' '),
      route: canonicalizeRoute(mod.route),
    });

    // 2. Quick-add action ("Add ...")
    if (mod.quickAdd) {
      docs.push({
        uid: `action:${mod.id}`,
        kind: 'action',
        moduleId: mod.id,
        moduleTitle: mod.title,
        recordId: `add-${mod.id}`,
        title: mod.quickAdd.label,
        subtitle: `Quick add in ${mod.title}`,
        body: [mod.quickAdd.label, 'add', 'new', 'create', mod.title, ...mod.keywords].join(' '),
        route: canonicalizeRoute(mod.quickAdd.route),
      });
    }

    // 3. Stored records extracted using registry-declared searchableFields
    if (mod.extractRecords) {
      const rawData =
        mod.id === 'document-vault'
          ? snapshot.vaultItems
          : mod.id === 'notes-vault'
            ? (snapshot.notesEntries ?? [])
            : mod.id === 'shopping'
              ? (snapshot.shopping ?? stateMap.get('shopping'))
              : mod.id === 'wardrobe'
                ? (snapshot.wardrobe ?? stateMap.get('wardrobe'))
                : mod.id === 'kitchen'
                  ? (snapshot.kitchen ?? stateMap.get('kitchen'))
                  : mod.id === 'personal-things'
                    ? (snapshot.personalThings ?? stateMap.get('personal-things'))
                    : mod.id === 'home-inventory'
                      ? (snapshot.homeInventory ?? stateMap.get('home-inventory'))
                      : stateMap.get(mod.id);
      if (rawData !== undefined) {
        try {
          const records = mod.extractRecords(rawData);
          const allowedFields = new Set(mod.searchableFields);
          for (const rec of records) {
            const fieldValues = Object.entries(rec.fields)
              .filter(([k]) => allowedFields.size === 0 || allowedFields.has(k) || k === 'summary')
              .map(([, v]) => v)
              .filter(Boolean);

            docs.push({
              uid: `record:${mod.id}:${rec.recordId}`,
              kind: 'record',
              moduleId: mod.id,
              moduleTitle: mod.title,
              recordId: rec.recordId,
              title: rec.title,
              subtitle: rec.subtitle ?? mod.title,
              body: [rec.title, rec.subtitle ?? '', ...fieldValues].join(' '),
              route: canonicalizeRoute(rec.route),
            });
          }
        } catch {
          // Ignore malformed module blobs during indexing
        }
      }
    }
  }

  return docs;
}

export class GlobalSearchEngine {
  private mini: MiniSearch<IndexedDocument>;
  private docsByUid = new Map<string, IndexedDocument>();

  constructor(documents: IndexedDocument[]) {
    this.mini = new MiniSearch<IndexedDocument>({
      idField: 'uid',
      fields: ['title', 'subtitle', 'body', 'moduleTitle'],
      storeFields: ['uid', 'kind', 'moduleId', 'moduleTitle', 'recordId', 'title', 'subtitle', 'route'],
      searchOptions: {
        boost: { title: 3, moduleTitle: 1.5, subtitle: 1.2, body: 1 },
        prefix: true,
        fuzzy: (term) => (term.length >= 4 ? 0.2 : false),
      },
    });
    this.mini.addAll(documents);
    for (const d of documents) {
      this.docsByUid.set(d.uid, d);
    }
  }

  search(rawQuery: string, options?: { includeActions?: boolean; limit?: number }): GlobalSearchOutput {
    const query = rawQuery.trim();
    const includeActions = options?.includeActions ?? true;
    const limit = options?.limit ?? 40;

    if (!query) {
      return { query: '', terms: [], groups: [], actions: [], totalHits: 0 };
    }

    const rawResults = this.mini.search(query, {
      combineWith: 'AND',
      prefix: true,
      fuzzy: (term) => (term.length >= 4 ? 0.2 : false),
    });

    // Fall back to OR combination if AND returned zero hits on multi-word query
    const effectiveResults =
      rawResults.length > 0
        ? rawResults
        : this.mini.search(query, {
            combineWith: 'OR',
            prefix: true,
            fuzzy: (term) => (term.length >= 4 ? 0.2 : false),
          });

    const queryTokens = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 1);

    const actions: SearchHit[] = [];
    const groupMap = new Map<string, GroupedSearchResults>();
    const allTerms = new Set<string>(queryTokens);

    for (const r of effectiveResults.slice(0, limit)) {
      const doc = this.docsByUid.get(String(r.id));
      if (!doc) continue;

      const hitTerms = Array.from(new Set([...(r.terms ?? []), ...queryTokens]));
      for (const t of hitTerms) allTerms.add(t);

      const hit: SearchHit = {
        uid: doc.uid,
        kind: doc.kind,
        moduleId: doc.moduleId,
        moduleTitle: doc.moduleTitle,
        recordId: doc.recordId,
        title: doc.title,
        subtitle: doc.subtitle,
        route: doc.route,
        score: r.score,
        terms: hitTerms,
      };

      if (doc.kind === 'action') {
        if (includeActions) actions.push(hit);
        continue;
      }

      const mod = MODULE_REGISTRY_BY_ID[doc.moduleId];
      let group = groupMap.get(doc.moduleId);
      if (!group) {
        group = {
          moduleId: doc.moduleId,
          moduleTitle: mod?.title ?? doc.moduleTitle,
          moduleRoute: canonicalizeRoute(mod?.route ?? doc.route),
          hits: [],
        };
        groupMap.set(doc.moduleId, group);
      }
      group.hits.push(hit);
    }

    // Sort groups so record matches appear prominently and higher scores come first
    const groups = Array.from(groupMap.values())
      .map((g) => ({
        ...g,
        hits: g.hits.sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === 'record' ? -1 : 1;
          return b.score - a.score;
        }),
      }))
      .sort((a, b) => {
        const aHasRecord = a.hits.some((h) => h.kind === 'record') ? 1 : 0;
        const bHasRecord = b.hits.some((h) => h.kind === 'record') ? 1 : 0;
        if (aHasRecord !== bHasRecord) return bHasRecord - aHasRecord;
        return (b.hits[0]?.score ?? 0) - (a.hits[0]?.score ?? 0);
      });

    const totalHits =
      groups.reduce((sum, g) => sum + g.hits.length, 0) + (includeActions ? actions.length : 0);

    return {
      query,
      terms: Array.from(allTerms),
      groups,
      actions: actions.slice(0, 6),
      totalHits,
    };
  }
}

export async function createLiveSearchEngine(
  registry: ModuleRegistryEntry[] = MODULE_REGISTRY,
): Promise<GlobalSearchEngine> {
  const [
    moduleStates,
    vaultItems,
    notesEntries,
    shoppingLists,
    shoppingItems,
    shoppingWishlist,
    wardrobeItems,
    wardrobeOutfits,
    kitchenItems,
    kitchenRecipes,
    personalThings,
    personalThingLends,
    personalThingChecklists,
    homeRooms,
    homeItems,
    homeWishlists,
  ] = await Promise.all([
    db.moduleStates.toArray(),
    db.vaultItems.toArray(),
    db.notesEntries.toArray(),
    db.shoppingLists.toArray(),
    db.shoppingItems.toArray(),
    db.shoppingWishlist.toArray(),
    db.wardrobeItems.toArray(),
    db.wardrobeOutfits.toArray(),
    db.kitchenItems.toArray(),
    db.kitchenRecipes.toArray(),
    db.personalThings.toArray(),
    db.personalThingLends.toArray(),
    db.personalThingChecklists.toArray(),
    db.homeRooms.toArray(),
    db.homeItems.toArray(),
    db.homeWishlists.toArray(),
  ]);
  const docs = buildIndexedDocuments(
    {
      moduleStates,
      vaultItems,
      notesEntries,
      shopping: { lists: shoppingLists, items: shoppingItems, wishlist: shoppingWishlist },
      wardrobe: { items: wardrobeItems, outfits: wardrobeOutfits },
      kitchen: { items: kitchenItems, recipes: kitchenRecipes },
      personalThings: {
        things: personalThings,
        lends: personalThingLends,
        checklists: personalThingChecklists,
      },
      homeInventory: {
        rooms: homeRooms,
        items: homeItems,
        wishlists: homeWishlists,
      },
    },
    registry,
  );
  return new GlobalSearchEngine(docs);
}

/**
 * Pure, XSS-safe match highlighter. Splits text into matched and unmatched segments
 * so React components can render `<mark>` elements without dangerouslySetInnerHTML.
 */
export function getHighlightSegments(text: string, terms: string[]): HighlightSegment[] {
  if (!text) return [];
  const cleaned = Array.from(
    new Set(
      terms
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
        .sort((a, b) => b.length - a.length),
    ),
  );
  if (cleaned.length === 0) return [{ text, match: false }];

  const escaped = cleaned.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(regex).filter((p) => p.length > 0);
  const lowerSet = cleaned.map((c) => c.toLowerCase());

  return parts.map((part) => {
    const lower = part.toLowerCase();
    const isMatch = lowerSet.some((term) => lower === term || lower.startsWith(term));
    return { text: part, match: isMatch };
  });
}
