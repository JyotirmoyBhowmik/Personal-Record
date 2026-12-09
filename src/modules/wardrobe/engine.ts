import {
  WARDROBE_SCHEMA_VERSION,
  storedOutfitSchema,
  storedWardrobeItemSchema,
  storedWardrobeWishlistSchema,
  storedWearLogSchema,
  type Outfit,
  type WardrobeItem,
  type WardrobeOccasion,
  type WardrobeSeason,
  type WardrobeStatus,
  type WardrobeWishlistItem,
  type WearLog,
} from './types';

// ---------------------------------------------------------------------------
// Formatting & Cost-per-Wear Calculations
// ---------------------------------------------------------------------------

export function formatInr(amount: number): string {
  if (!Number.isFinite(amount)) return '₹0';
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function calculateCostPerWear(
  item: Pick<WardrobeItem, 'purchasePrice' | 'wearCount'>,
): number | null {
  if (item.purchasePrice === undefined || !Number.isFinite(item.purchasePrice) || item.purchasePrice <= 0) {
    return null;
  }
  if (!Number.isFinite(item.wearCount) || item.wearCount <= 0) {
    return null;
  }
  return Math.round((item.purchasePrice / item.wearCount) * 100) / 100;
}

export function daysBetweenDates(fromIso: string, toDate: Date = new Date()): number | null {
  if (!fromIso) return null;
  const parsed = new Date(fromIso);
  if (Number.isNaN(parsed.getTime())) return null;
  const startFrom = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  const startTo = new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate()).getTime();
  return Math.floor((startTo - startFrom) / (1000 * 60 * 60 * 24));
}

/**
 * Returns how many days have elapsed since an item was last worn.
 * If never worn (`wearCount === 0` or `lastWornAt === null`), measures from
 * `purchaseDate` (if set) or `createdAt`.
 */
export function daysSinceLastWorn(
  item: Pick<WardrobeItem, 'lastWornAt' | 'wearCount' | 'purchaseDate' | 'createdAt'>,
  now: Date = new Date(),
): number | null {
  const refDate =
    item.lastWornAt ||
    (item.purchaseDate && item.purchaseDate.trim() ? item.purchaseDate : item.createdAt);
  return daysBetweenDates(refDate, now);
}

export function isActiveWardrobeStatus(status: WardrobeStatus): boolean {
  return status !== 'Donated' && status !== 'Discarded';
}

export function getUnwornItems(
  items: readonly WardrobeItem[],
  minDays = 90,
  now: Date = new Date(),
): { item: WardrobeItem; daysUnworn: number }[] {
  const results: { item: WardrobeItem; daysUnworn: number }[] = [];
  for (const item of items) {
    if (item.archived || !isActiveWardrobeStatus(item.status)) continue;
    const days = daysSinceLastWorn(item, now);
    if (days !== null && days >= minDays) {
      results.push({ item, daysUnworn: days });
    }
  }
  return results.sort((a, b) => b.daysUnworn - a.daysUnworn);
}

/**
 * Declutter candidates: active wardrobe items not worn in 12+ months (365+ days).
 */
export function getDeclutterSuggestions(
  items: readonly WardrobeItem[],
  now: Date = new Date(),
  minDays = 365,
): { item: WardrobeItem; daysUnworn: number; reason: string }[] {
  return getUnwornItems(items, minDays, now).map(({ item, daysUnworn }) => ({
    item,
    daysUnworn,
    reason:
      item.wearCount === 0
        ? `Never worn (${daysUnworn} days in wardrobe)`
        : `Not worn in ${daysUnworn} days`,
  }));
}

// ---------------------------------------------------------------------------
// Gallery Filtering & Sorting
// ---------------------------------------------------------------------------

export type WardrobeSortOption = 'recent' | 'least-worn' | 'most-worn' | 'price-desc' | 'price-asc';

export interface WardrobeFilterState {
  query?: string;
  category?: string;
  colorName?: string;
  season?: WardrobeSeason | 'all';
  occasion?: WardrobeOccasion | 'all';
  status?: WardrobeStatus | 'all' | 'active';
  location?: string;
  includeArchived?: boolean;
  sort?: WardrobeSortOption;
}

export function filterAndSortWardrobeItems(
  items: readonly WardrobeItem[],
  filter: WardrobeFilterState,
): WardrobeItem[] {
  const q = (filter.query ?? '').trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (!filter.includeArchived && item.archived) return false;
    if (filter.status === 'active' || !filter.status) {
      if (!isActiveWardrobeStatus(item.status)) return false;
    } else if (filter.status !== 'all') {
      if (item.status !== filter.status) return false;
    }
    if (filter.category && filter.category !== 'all' && item.category !== filter.category) {
      return false;
    }
    if (
      filter.colorName &&
      filter.colorName !== 'all' &&
      item.colorName.toLowerCase() !== filter.colorName.toLowerCase()
    ) {
      return false;
    }
    if (filter.season && filter.season !== 'all' && item.season !== filter.season && item.season !== 'All') {
      return false;
    }
    if (filter.occasion && filter.occasion !== 'all' && !item.occasions.includes(filter.occasion)) {
      return false;
    }
    if (
      filter.location &&
      filter.location !== 'all' &&
      (item.location ?? '').toLowerCase() !== filter.location.toLowerCase()
    ) {
      return false;
    }
    if (q) {
      const hay = [
        item.name,
        item.category,
        item.brand ?? '',
        item.colorName,
        item.location ?? '',
        item.material ?? '',
        item.pattern ?? '',
        item.notes ?? '',
        ...item.tags,
        ...item.occasions,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sort = filter.sort ?? 'recent';
  return [...filtered].sort((a, b) => {
    if (sort === 'least-worn') {
      if (a.wearCount !== b.wearCount) return a.wearCount - b.wearCount;
      return b.createdAt.localeCompare(a.createdAt);
    }
    if (sort === 'most-worn') {
      if (a.wearCount !== b.wearCount) return b.wearCount - a.wearCount;
      return b.createdAt.localeCompare(a.createdAt);
    }
    if (sort === 'price-desc') {
      return (b.purchasePrice ?? -1) - (a.purchasePrice ?? -1);
    }
    if (sort === 'price-asc') {
      return (a.purchasePrice ?? Number.MAX_SAFE_INTEGER) - (b.purchasePrice ?? Number.MAX_SAFE_INTEGER);
    }
    return b.createdAt.localeCompare(a.createdAt);
  });
}

// ---------------------------------------------------------------------------
// Outfit Validation (Warn if any item is In laundry / Needs repair / unavailable)
// ---------------------------------------------------------------------------

export interface OutfitValidationWarning {
  itemId: string;
  itemName: string;
  status: WardrobeStatus | 'Missing';
  severity: 'high' | 'medium';
  message: string;
}

export interface OutfitValidationResult {
  ready: boolean;
  warnings: OutfitValidationWarning[];
  resolvedItems: WardrobeItem[];
}

export function validateOutfitAvailability(
  outfit: Pick<Outfit, 'items'>,
  itemsById: ReadonlyMap<string, WardrobeItem> | Record<string, WardrobeItem>,
): OutfitValidationResult {
  const get = (id: string) =>
    itemsById instanceof Map ? itemsById.get(id) : (itemsById as Record<string, WardrobeItem>)[id];

  const warnings: OutfitValidationWarning[] = [];
  const resolvedItems: WardrobeItem[] = [];

  for (const itemId of outfit.items) {
    const item = get(itemId);
    if (!item || item.archived) {
      warnings.push({
        itemId,
        itemName: item?.name ?? 'Removed item',
        status: 'Missing',
        severity: 'high',
        message: 'Item is no longer in your active wardrobe.',
      });
      continue;
    }
    resolvedItems.push(item);

    if (item.status === 'In laundry') {
      warnings.push({
        itemId: item.id,
        itemName: item.name,
        status: 'In laundry',
        severity: 'medium',
        message: `${item.name} is currently in laundry.`,
      });
    } else if (item.status === 'Needs repair') {
      warnings.push({
        itemId: item.id,
        itemName: item.name,
        status: 'Needs repair',
        severity: 'high',
        message: `${item.name} needs repair before wearing.`,
      });
    } else if (item.status === 'Stored') {
      warnings.push({
        itemId: item.id,
        itemName: item.name,
        status: 'Stored',
        severity: 'medium',
        message: `${item.name} is in storage${item.location ? ` (${item.location})` : ''}.`,
      });
    } else if (item.status === 'Donated' || item.status === 'Discarded') {
      warnings.push({
        itemId: item.id,
        itemName: item.name,
        status: item.status,
        severity: 'high',
        message: `${item.name} was marked ${item.status.toLowerCase()}.`,
      });
    }
  }

  return {
    ready: warnings.length === 0 && resolvedItems.length > 0,
    warnings,
    resolvedItems,
  };
}

// ---------------------------------------------------------------------------
// Rule-Based Packing Helper (Deterministic, Zero AI)
// ---------------------------------------------------------------------------

export type TripWeather = 'hot' | 'mild' | 'cold' | 'rainy';

export interface PackingRequest {
  days: number;
  weather: TripWeather;
  occasions: WardrobeOccasion[];
}

export interface PackingChecklistEntry {
  id: string;
  label: string;
  category: string;
  quantity: number;
  wardrobeItemId?: string;
  location?: string;
  statusWarning?: string;
  checked: boolean;
}

function seasonMatchesWeather(season: WardrobeSeason, weather: TripWeather): boolean {
  if (season === 'All') return true;
  if (weather === 'hot') return season === 'Summer';
  if (weather === 'cold') return season === 'Winter';
  if (weather === 'rainy') return season === 'Monsoon' || season === 'Summer';
  return season === 'Summer' || season === 'Winter';
}

export function generatePackingChecklist(
  items: readonly WardrobeItem[],
  request: PackingRequest,
): PackingChecklistEntry[] {
  const days = Math.max(1, Math.min(30, Math.round(request.days)));
  const occasions = request.occasions.length > 0 ? request.occasions : (['Casual'] as WardrobeOccasion[]);

  const eligible = items.filter(
    (i) => !i.archived && isActiveWardrobeStatus(i.status),
  );

  const pickedIds = new Set<string>();
  const checklist: PackingChecklistEntry[] = [];

  const pickFromCategories = (
    categories: string[],
    needed: number,
    fallbackLabel: string,
    preferOccasions?: WardrobeOccasion[],
    requireWeatherMatch = true,
  ) => {
    const lowerCats = new Set(categories.map((c) => c.toLowerCase()));
    const candidates = eligible
      .filter((i) => !pickedIds.has(i.id) && lowerCats.has(i.category.toLowerCase()))
      .sort((a, b) => {
        // 1. Clean "In use" first, then "Stored", then laundry/repair last
        const statusRank = (s: WardrobeStatus) => (s === 'In use' ? 0 : s === 'Stored' ? 1 : 2);
        const sr = statusRank(a.status) - statusRank(b.status);
        if (sr !== 0) return sr;

        // 2. Weather/season match
        const wa = seasonMatchesWeather(a.season, request.weather) ? 0 : 1;
        const wb = seasonMatchesWeather(b.season, request.weather) ? 0 : 1;
        if (wa !== wb) return wa - wb;

        // 3. Occasion overlap
        const targetOccs = preferOccasions ?? occasions;
        const oa = a.occasions.filter((o) => targetOccs.includes(o)).length;
        const ob = b.occasions.filter((o) => targetOccs.includes(o)).length;
        if (oa !== ob) return ob - oa;

        // 4. Higher rating, then more worn (reliable favourites)
        return (b.rating ?? 0) - (a.rating ?? 0) || b.wearCount - a.wearCount;
      })
      .filter((i) => !requireWeatherMatch || seasonMatchesWeather(i.season, request.weather) || categories.includes('Innerwear') || categories.includes('Socks'));

    const selected = candidates.slice(0, needed);
    for (const item of selected) {
      pickedIds.add(item.id);
      checklist.push({
        id: `pack-${item.id}`,
        label: `${item.name}${item.colorName ? ` (${item.colorName})` : ''}`,
        category: item.category,
        quantity: 1,
        wardrobeItemId: item.id,
        location: item.location,
        statusWarning:
          item.status === 'In laundry' || item.status === 'Needs repair'
            ? item.status
            : undefined,
        checked: false,
      });
    }

    const shortfall = needed - selected.length;
    if (shortfall > 0) {
      checklist.push({
        id: `pack-generic-${fallbackLabel.toLowerCase().replace(/\s+/g, '-')}-${checklist.length}`,
        label: `${fallbackLabel} (×${shortfall})`,
        category: categories[0],
        quantity: shortfall,
        checked: false,
      });
    }
  };

  // Core daily staples
  const topCount = Math.min(days + 1, 10);
  const bottomCount = Math.max(1, Math.min(Math.ceil(days / 2.5), 5));
  const innerCount = Math.min(days + 1, 12);
  const sleepCount = Math.max(1, Math.min(Math.ceil(days / 4), 3));

  // Occasion-specific garments first
  if (occasions.includes('Office')) {
    const officeTops = Math.min(Math.ceil(days * 0.6), 5);
    pickFromCategories(['Shirt', 'Formal'], officeTops, 'Office shirt', ['Office']);
    pickFromCategories(['Trousers', 'Formal'], Math.max(1, Math.ceil(officeTops / 2)), 'Office trousers', ['Office']);
    pickFromCategories(['Belt'], 1, 'Formal belt', ['Office']);
  }

  if (occasions.includes('Festive') || occasions.includes('Wedding')) {
    pickFromCategories(
      ['Kurta', 'Ethnic wear'],
      occasions.includes('Wedding') ? 2 : 1,
      'Festive / ethnic outfit',
      ['Festive', 'Wedding'],
      false,
    );
  }

  if (occasions.includes('Gym')) {
    pickFromCategories(['Sports'], Math.max(1, Math.min(Math.ceil(days / 2), 3)), 'Gym / activewear set', ['Gym']);
  }

  // Fill remaining tops & bottoms
  const alreadyTops = checklist.filter((c) => ['Shirt', 'T-shirt', 'Formal'].includes(c.category)).length;
  const remainingTops = Math.max(1, topCount - alreadyTops);
  pickFromCategories(['T-shirt', 'Shirt'], remainingTops, 'Casual top', ['Casual', 'Travel']);

  const alreadyBottoms = checklist.filter((c) => ['Trousers', 'Jeans'].includes(c.category)).length;
  const remainingBottoms = Math.max(0, bottomCount - alreadyBottoms);
  if (remainingBottoms > 0) {
    pickFromCategories(['Jeans', 'Trousers'], remainingBottoms, 'Jeans / casual trousers', ['Casual', 'Travel']);
  }

  // Weather layers
  if (request.weather === 'cold') {
    pickFromCategories(['Jacket'], 1, 'Warm jacket', occasions, false);
    pickFromCategories(['Sweater'], Math.min(2, Math.ceil(days / 3)), 'Sweater / pullover', occasions, false);
  } else if (request.weather === 'mild') {
    pickFromCategories(['Jacket', 'Sweater'], 1, 'Light layer / overshirt', occasions, false);
  } else if (request.weather === 'rainy') {
    pickFromCategories(['Jacket'], 1, 'Rain jacket / windcheater', occasions, false);
  }

  // Footwear, Watch, Sleepwear, Innerwear, Socks
  pickFromCategories(['Footwear'], occasions.includes('Office') || occasions.includes('Wedding') ? 2 : 1, 'Footwear', occasions, false);
  pickFromCategories(['Watch', 'Accessories'], 1, 'Watch / everyday accessory', occasions, false);
  pickFromCategories(['Sleepwear'], sleepCount, 'Sleepwear set', ['Home', 'Travel'], false);
  pickFromCategories(['Innerwear'], innerCount, 'Innerwear', occasions, false);
  pickFromCategories(['Socks'], Math.min(days + 1, 10), 'Pair of socks', occasions, false);

  return checklist;
}

// ---------------------------------------------------------------------------
// Care Reminders & Home "Needs Attention" Rules
// ---------------------------------------------------------------------------

export interface WardrobeCareReminder {
  id: string;
  itemId?: string;
  title: string;
  detail: string;
  kind: 'dry-clean' | 'seasonal' | 'repair' | 'laundry' | 'scheduled';
  severity: 'high' | 'medium' | 'info';
}

export function getIndianSeasonForMonth(monthIndexZeroBased: number): WardrobeSeason {
  // Mar(2)-Jun(5): Summer, Jul(6)-Sep(8): Monsoon, Nov(10)-Feb(1): Winter, Oct(9): All/transition
  if (monthIndexZeroBased >= 2 && monthIndexZeroBased <= 5) return 'Summer';
  if (monthIndexZeroBased >= 6 && monthIndexZeroBased <= 8) return 'Monsoon';
  if (monthIndexZeroBased >= 10 || monthIndexZeroBased <= 1) return 'Winter';
  return 'All';
}

export function computeCareReminders(
  items: readonly WardrobeItem[],
  now: Date = new Date(),
): WardrobeCareReminder[] {
  const reminders: WardrobeCareReminder[] = [];
  const active = items.filter((i) => !i.archived && isActiveWardrobeStatus(i.status));

  for (const item of active) {
    // 1. Explicit care reminder date (overdue or due within 14 days)
    if (item.careReminderDate) {
      const daysUntil = daysBetweenDates(now.toISOString(), new Date(item.careReminderDate));
      if (daysUntil !== null && daysUntil <= 14) {
        reminders.push({
          id: `care-date-${item.id}`,
          itemId: item.id,
          title: item.name,
          detail:
            item.careReminderNote ||
            (daysUntil < 0
              ? `Care reminder overdue by ${Math.abs(daysUntil)}d`
              : daysUntil === 0
                ? 'Care reminder due today'
                : `Care reminder in ${daysUntil}d`),
          kind: 'scheduled',
          severity: daysUntil <= 2 ? 'high' : 'medium',
        });
      }
    }

    // 2. Needs repair
    if (item.status === 'Needs repair') {
      reminders.push({
        id: `care-repair-${item.id}`,
        itemId: item.id,
        title: item.name,
        detail: item.statusNote ? `Needs repair · ${item.statusNote}` : 'Marked as needs repair',
        kind: 'repair',
        severity: 'medium',
      });
    }

    // 3. Dry-clean due: dryClean item worn >= 3 times (and not dry-cleaned after lastWornAt)
    if (
      item.careInstructions.dryClean &&
      item.wearCount >= 3 &&
      item.status === 'In use' &&
      (!item.lastDryCleanedAt || (item.lastWornAt && item.lastWornAt > item.lastDryCleanedAt))
    ) {
      reminders.push({
        id: `care-dryclean-${item.id}`,
        itemId: item.id,
        title: `${item.name} — dry-clean reminder`,
        detail: `Dry-clean only · worn ${item.wearCount} times`,
        kind: 'dry-clean',
        severity: 'medium',
      });
    }
  }

  // 4. Consolidated laundry reminder if items are in laundry
  const inLaundry = active.filter((i) => i.status === 'In laundry');
  if (inLaundry.length > 0) {
    reminders.push({
      id: 'care-laundry-queue',
      itemId: inLaundry[0].id,
      title: `${inLaundry.length} ${inLaundry.length === 1 ? 'item' : 'items'} in laundry`,
      detail: inLaundry
        .slice(0, 3)
        .map((i) => i.name)
        .join(', '),
      kind: 'laundry',
      severity: 'info',
    });
  }

  // 5. Seasonal storage cue (e.g., Winter coats still "In use" during Summer, or Winter items still "Stored" in Winter)
  const currentSeason = getIndianSeasonForMonth(now.getMonth());
  if (currentSeason === 'Summer') {
    const winterOut = active.filter((i) => i.season === 'Winter' && i.status === 'In use');
    if (winterOut.length > 0) {
      reminders.push({
        id: 'care-seasonal-store-winter',
        title: `Store ${winterOut.length} winter ${winterOut.length === 1 ? 'piece' : 'pieces'}`,
        detail: `Summer season · dry-clean & pack away (${winterOut.slice(0, 2).map((i) => i.name).join(', ')})`,
        kind: 'seasonal',
        severity: 'info',
      });
    }
  } else if (currentSeason === 'Winter') {
    const winterStored = active.filter((i) => i.season === 'Winter' && i.status === 'Stored');
    if (winterStored.length > 0) {
      reminders.push({
        id: 'care-seasonal-unstore-winter',
        title: `Air out ${winterStored.length} stored winter ${winterStored.length === 1 ? 'piece' : 'pieces'}`,
        detail: `Winter season · bring out from storage`,
        kind: 'seasonal',
        severity: 'info',
      });
    }
  }

  return reminders;
}

// ---------------------------------------------------------------------------
// Wardrobe Analytics & Insights
// ---------------------------------------------------------------------------

export interface WardrobeInsights {
  activeCount: number;
  donatedOrDiscardedCount: number;
  inLaundryCount: number;
  needsRepairCount: number;
  totalSpend: number;
  averageCostPerWear: number | null;
  unworn90Days: { item: WardrobeItem; daysUnworn: number }[];
  declutterCandidates: { item: WardrobeItem; daysUnworn: number; reason: string }[];
  bestValueItems: { item: WardrobeItem; cpw: number }[];
  highestCpwItems: { item: WardrobeItem; cpw: number }[];
  spendByCategory: { category: string; spend: number; count: number }[];
  spendByYear: { year: string; spend: number; count: number }[];
  colorDistribution: { name: string; hex: string; count: number; pct: number }[];
}

export function computeWardrobeInsights(
  items: readonly WardrobeItem[],
  now: Date = new Date(),
): WardrobeInsights {
  const nonArchived = items.filter((i) => !i.archived);
  const active = nonArchived.filter((i) => isActiveWardrobeStatus(i.status));
  const donatedOrDiscardedCount = nonArchived.length - active.length;
  const inLaundryCount = active.filter((i) => i.status === 'In laundry').length;
  const needsRepairCount = active.filter((i) => i.status === 'Needs repair').length;

  let totalSpend = 0;
  let cpwSum = 0;
  let cpwCount = 0;

  const catMap = new Map<string, { spend: number; count: number }>();
  const yearMap = new Map<string, { spend: number; count: number }>();
  const colorMap = new Map<string, { name: string; hex: string; count: number }>();
  const cpwList: { item: WardrobeItem; cpw: number }[] = [];

  for (const item of active) {
    const price = item.purchasePrice && Number.isFinite(item.purchasePrice) ? item.purchasePrice : 0;
    totalSpend += price;

    const cpw = calculateCostPerWear(item);
    if (cpw !== null) {
      cpwSum += cpw;
      cpwCount += 1;
      cpwList.push({ item, cpw });
    }

    const cat = item.category || 'Other';
    const cEntry = catMap.get(cat) ?? { spend: 0, count: 0 };
    cEntry.spend = Math.round((cEntry.spend + price) * 100) / 100;
    cEntry.count += 1;
    catMap.set(cat, cEntry);

    if (price > 0) {
      const yr =
        item.purchaseDate && /^\d{4}/.test(item.purchaseDate)
          ? item.purchaseDate.slice(0, 4)
          : item.createdAt.slice(0, 4);
      const yEntry = yearMap.get(yr) ?? { spend: 0, count: 0 };
      yEntry.spend = Math.round((yEntry.spend + price) * 100) / 100;
      yEntry.count += 1;
      yearMap.set(yr, yEntry);
    }

    const colorKey = item.colorName.trim().toLowerCase() || 'other';
    const colEntry = colorMap.get(colorKey) ?? {
      name: item.colorName.trim() || 'Other',
      hex: item.colorHex || '#64748B',
      count: 0,
    };
    colEntry.count += 1;
    colorMap.set(colorKey, colEntry);
  }

  const spendByCategory = Array.from(catMap.entries())
    .map(([category, v]) => ({ category, spend: v.spend, count: v.count }))
    .sort((a, b) => b.spend - a.spend || b.count - a.count);

  const spendByYear = Array.from(yearMap.entries())
    .map(([year, v]) => ({ year, spend: v.spend, count: v.count }))
    .sort((a, b) => a.year.localeCompare(b.year));

  const colorDistribution = Array.from(colorMap.values())
    .sort((a, b) => b.count - a.count)
    .map((c) => ({
      ...c,
      pct: active.length > 0 ? Math.round((c.count / active.length) * 1000) / 10 : 0,
    }));

  const sortedAsc = [...cpwList].sort((a, b) => a.cpw - b.cpw);
  const sortedDesc = [...cpwList].sort((a, b) => b.cpw - a.cpw);

  return {
    activeCount: active.length,
    donatedOrDiscardedCount,
    inLaundryCount,
    needsRepairCount,
    totalSpend: Math.round(totalSpend * 100) / 100,
    averageCostPerWear: cpwCount > 0 ? Math.round((cpwSum / cpwCount) * 100) / 100 : null,
    unworn90Days: getUnwornItems(active, 90, now),
    declutterCandidates: getDeclutterSuggestions(active, now, 365),
    bestValueItems: sortedAsc.slice(0, 6),
    highestCpwItems: sortedDesc.slice(0, 6),
    spendByCategory,
    spendByYear,
    colorDistribution,
  };
}

// ---------------------------------------------------------------------------
// Versioned JSON Export / Parse (Photos manifest supported for ZIP bundles)
// ---------------------------------------------------------------------------

export interface WardrobePhotoManifestEntry {
  id: string;
  ownerId: string;
  ownerType: 'item' | 'outfit';
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
}

export interface WardrobeExportBundle {
  moduleId: 'wardrobe';
  schemaVersion: number;
  exportedAt: string;
  data: {
    items: WardrobeItem[];
    outfits: Outfit[];
    wearLogs: WearLog[];
    wishlist: WardrobeWishlistItem[];
    categories?: string[];
    photoManifest?: WardrobePhotoManifestEntry[];
  };
}

export function serializeWardrobeBundle(data: WardrobeExportBundle['data']): string {
  const payload: WardrobeExportBundle = {
    moduleId: 'wardrobe',
    schemaVersion: WARDROBE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseWardrobeJsonBundle(rawJson: string): WardrobeExportBundle['data'] {
  const parsed = JSON.parse(rawJson);
  const data = parsed?.moduleId === 'wardrobe' && parsed?.data ? parsed.data : parsed;
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid Wardrobe JSON format.');
  }

  const items: WardrobeItem[] = [];
  for (const row of Array.isArray(data.items) ? data.items : []) {
    const r = storedWardrobeItemSchema.safeParse(row);
    if (r.success) items.push(r.data as WardrobeItem);
  }

  const outfits: Outfit[] = [];
  for (const row of Array.isArray(data.outfits) ? data.outfits : []) {
    const r = storedOutfitSchema.safeParse(row);
    if (r.success) outfits.push(r.data as Outfit);
  }

  const wearLogs: WearLog[] = [];
  for (const row of Array.isArray(data.wearLogs) ? data.wearLogs : []) {
    const r = storedWearLogSchema.safeParse(row);
    if (r.success) wearLogs.push(r.data as WearLog);
  }

  const wishlist: WardrobeWishlistItem[] = [];
  for (const row of Array.isArray(data.wishlist) ? data.wishlist : []) {
    const r = storedWardrobeWishlistSchema.safeParse(row);
    if (r.success) wishlist.push(r.data as WardrobeWishlistItem);
  }

  const categories = Array.isArray(data.categories)
    ? data.categories.filter((c: unknown): c is string => typeof c === 'string' && c.trim().length > 0)
    : undefined;

  const photoManifest: WardrobePhotoManifestEntry[] = Array.isArray(data.photoManifest)
    ? data.photoManifest.filter(
        (m: unknown): m is WardrobePhotoManifestEntry =>
          Boolean(
            m &&
              typeof m === 'object' &&
              typeof (m as WardrobePhotoManifestEntry).id === 'string' &&
              typeof (m as WardrobePhotoManifestEntry).fileName === 'string',
          ),
      )
    : [];

  if (items.length === 0 && outfits.length === 0 && wearLogs.length === 0 && wishlist.length === 0) {
    throw new Error('No valid Wardrobe items, outfits, wear logs, or wishlist entries found.');
  }

  return { items, outfits, wearLogs, wishlist, categories, photoManifest };
}
