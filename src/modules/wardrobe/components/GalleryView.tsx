import React, { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  CheckSquare,
  Filter,
  Plus,
  RotateCcw,
  Search,
  Shirt,
  Square,
  X,
} from 'lucide-react';
import {
  calculateCostPerWear,
  filterAndSortWardrobeItems,
  formatInr,
  type WardrobeSortOption,
} from '../engine';
import {
  WARDROBE_OCCASIONS,
  WARDROBE_SEASONS,
  WARDROBE_STATUSES,
  type WardrobeItem,
  type WardrobeOccasion,
  type WardrobeSeason,
  type WardrobeStatus,
} from '../types';
import { Button, Card, EmptyState, Input, Select, StatusText } from '../../../components/ui/primitives';
import { LazyWardrobePhoto } from './LazyWardrobePhoto';
import { cn } from '../../../lib/utils';

interface GalleryViewProps {
  items: WardrobeItem[];
  laundryItems: WardrobeItem[];
  categories: string[];
  knownLocations: string[];
  knownColors: { name: string; hex: string }[];
  onQuickAdd: () => void;
  onSelectItem: (item: WardrobeItem) => void;
  onWoreToday: (itemId: string) => Promise<void>;
  onBulkStatus: (itemIds: string[], status: WardrobeStatus) => Promise<void>;
  onBackFromLaundry: (itemIds?: string[]) => Promise<void>;
  onArchiveItems: (items: WardrobeItem[]) => Promise<void>;
}

export const GalleryView: React.FC<GalleryViewProps> = ({
  items,
  laundryItems,
  categories,
  knownLocations,
  knownColors,
  onQuickAdd,
  onSelectItem,
  onWoreToday,
  onBulkStatus,
  onBackFromLaundry,
  onArchiveItems,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [colorName, setColorName] = useState('all');
  const [season, setSeason] = useState<WardrobeSeason | 'all'>('all');
  const [occasion, setOccasion] = useState<WardrobeOccasion | 'all'>('all');
  const [status, setStatus] = useState<WardrobeStatus | 'all' | 'active'>('active');
  const [location, setLocation] = useState('all');
  const [sort, setSort] = useState<WardrobeSortOption>('recent');
  const [showArchived, setShowArchived] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  // Bulk select mode
  const [bulkMode, setBulkMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const filteredItems = useMemo(
    () =>
      filterAndSortWardrobeItems(items, {
        query,
        category,
        colorName,
        season,
        occasion,
        status,
        location,
        includeArchived: showArchived,
        sort,
      }),
    [items, query, category, colorName, season, occasion, status, location, showArchived, sort],
  );

  const activeFilterCount = [
    category !== 'all',
    colorName !== 'all',
    season !== 'all',
    occasion !== 'all',
    status !== 'active',
    location !== 'all',
    showArchived,
  ].filter(Boolean).length;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const exitBulkMode = () => {
    setBulkMode(false);
    setSelectedIds(new Set());
  };

  const resetFilters = () => {
    setQuery('');
    setCategory('all');
    setColorName('all');
    setSeason('all');
    setOccasion('all');
    setStatus('active');
    setLocation('all');
    setShowArchived(false);
  };

  const selectedArray = useMemo(() => Array.from(selectedIds), [selectedIds]);

  return (
    <div className="space-y-4">
      {/* Laundry Flow Banner — always visible whenever items are In laundry */}
      {laundryItems.length > 0 && (
        <Card className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-amber-500/5 border-amber-500/30">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Shirt className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>
                {laundryItems.length} {laundryItems.length === 1 ? 'piece' : 'pieces'} currently in laundry
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5 truncate">
              {laundryItems.slice(0, 5).map((i) => i.name).join(' · ')}
              {laundryItems.length > 5 ? ` +${laundryItems.length - 5} more` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setStatus(status === 'In laundry' ? 'active' : 'In laundry')}
            >
              {status === 'In laundry' ? 'Show All Active' : 'View Laundry'}
            </Button>
            <Button
              size="sm"
              onClick={() => void onBackFromLaundry(laundryItems.map((i) => i.id))}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              All Back from Laundry
            </Button>
          </div>
        </Card>
      )}

      {/* Search, Sort & Controls Toolbar */}
      <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, brand, colour, location, tags..."
            className="pl-9"
            aria-label="Search wardrobe"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Sort wardrobe"
            value={sort}
            onChange={(e) => setSort(e.target.value as WardrobeSortOption)}
            className="w-auto min-w-[148px]"
          >
            <option value="recent">Recently added</option>
            <option value="least-worn">Least worn</option>
            <option value="most-worn">Most worn</option>
            <option value="price-desc">Price: High to Low</option>
            <option value="price-asc">Price: Low to High</option>
          </Select>

          <Button
            variant={showFilters || activeFilterCount > 0 ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setShowFilters((v) => !v)}
          >
            <Filter className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
          </Button>

          <Button
            variant={bulkMode ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => (bulkMode ? exitBulkMode() : setBulkMode(true))}
          >
            <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bulkMode ? 'Done Selecting' : 'Bulk Select'}</span>
          </Button>
        </div>
      </div>

      {/* Expandable Multi-Facet Filter Bar */}
      {showFilters && (
        <Card className="p-4 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <div>
              <label htmlFor="wf-cat" className="block text-[11px] font-medium text-muted-foreground mb-1">
                Category
              </label>
              <Select id="wf-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="all">All categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label htmlFor="wf-col" className="block text-[11px] font-medium text-muted-foreground mb-1">
                Colour
              </label>
              <Select id="wf-col" value={colorName} onChange={(e) => setColorName(e.target.value)}>
                <option value="all">All colours</option>
                {knownColors.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label htmlFor="wf-season" className="block text-[11px] font-medium text-muted-foreground mb-1">
                Season
              </label>
              <Select
                id="wf-season"
                value={season}
                onChange={(e) => setSeason(e.target.value as WardrobeSeason | 'all')}
              >
                <option value="all">All seasons</option>
                {WARDROBE_SEASONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label htmlFor="wf-occ" className="block text-[11px] font-medium text-muted-foreground mb-1">
                Occasion
              </label>
              <Select
                id="wf-occ"
                value={occasion}
                onChange={(e) => setOccasion(e.target.value as WardrobeOccasion | 'all')}
              >
                <option value="all">All occasions</option>
                {WARDROBE_OCCASIONS.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label htmlFor="wf-status" className="block text-[11px] font-medium text-muted-foreground mb-1">
                Status
              </label>
              <Select
                id="wf-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as WardrobeStatus | 'all' | 'active')}
              >
                <option value="active">Active wardrobe</option>
                <option value="all">All (incl. Donated/Discarded)</option>
                {WARDROBE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label htmlFor="wf-loc" className="block text-[11px] font-medium text-muted-foreground mb-1">
                Location
              </label>
              <Select id="wf-loc" value={location} onChange={(e) => setLocation(e.target.value)}>
                <option value="all">All locations</option>
                {knownLocations.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/70">
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span>Show archived items</span>
            </label>

            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-medium text-primary hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>
        </Card>
      )}

      {/* Bulk Select Action Bar */}
      {bulkMode && (
        <Card className="p-3 flex flex-wrap items-center justify-between gap-2 bg-muted/50">
          <div className="flex items-center gap-2 text-xs font-medium text-foreground">
            <span className="font-mono tabular-nums">{selectedIds.size} selected</span>
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  selectedIds.size === filteredItems.length
                    ? new Set()
                    : new Set(filteredItems.map((i) => i.id)),
                )
              }
              className="text-primary hover:underline cursor-pointer"
            >
              {selectedIds.size === filteredItems.length ? 'Clear all' : 'Select all visible'}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={selectedArray.length === 0}
              onClick={() => {
                void onBulkStatus(selectedArray, 'In laundry').then(exitBulkMode);
              }}
            >
              In Laundry
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={selectedArray.length === 0}
              onClick={() => {
                void onBackFromLaundry(selectedArray).then(exitBulkMode);
              }}
            >
              Back from Laundry
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={selectedArray.length === 0}
              onClick={() => {
                void onBulkStatus(selectedArray, 'Stored').then(exitBulkMode);
              }}
            >
              Mark Stored
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={selectedArray.length === 0}
              onClick={() => {
                const chosen = filteredItems.filter((i) => selectedIds.has(i.id));
                void onArchiveItems(chosen).then(exitBulkMode);
              }}
            >
              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
              Archive
            </Button>
            <button
              type="button"
              onClick={exitBulkMode}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted cursor-pointer"
              aria-label="Exit bulk select"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </Card>
      )}

      {/* Photo-First Gallery Grid */}
      {filteredItems.length === 0 ? (
        items.length === 0 ? (
          <EmptyState
            title="Your wardrobe gallery is empty"
            description="Add your first garment with a photo, category, and colour to start tracking wears, laundry, outfits, and cost per wear."
            actionLabel="Add First Item"
            onAction={onQuickAdd}
          />
        ) : (
          <Card className="p-8 text-center space-y-2">
            <p className="text-sm font-semibold text-foreground">No items match your filters</p>
            <p className="text-xs text-muted-foreground">
              Try clearing a filter or searching by a different colour, brand, or almirah location.
            </p>
            <div className="pt-2">
              <Button variant="outline" size="sm" onClick={resetFilters}>
                Reset Filters
              </Button>
            </div>
          </Card>
        )
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
          {filteredItems.map((item) => {
            const cpw = calculateCostPerWear(item);
            const selected = selectedIds.has(item.id);
            const statusTone =
              item.status === 'Needs repair'
                ? 'danger'
                : item.status === 'In laundry'
                  ? 'warn'
                  : 'neutral';

            return (
              <div
                key={item.id}
                className={cn(
                  'group flex flex-col overflow-hidden rounded-2xl border bg-card transition-colors duration-150',
                  selected ? 'border-primary ring-2 ring-primary/25' : 'border-border hover:border-primary/40',
                  item.archived && 'opacity-70',
                )}
              >
                {/* Photo Area */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => (bulkMode ? toggleSelect(item.id) : onSelectItem(item))}
                    className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                    aria-label={bulkMode ? `Select ${item.name}` : `View details for ${item.name}`}
                  >
                    <LazyWardrobePhoto
                      photoId={item.photoId}
                      alt={item.name}
                      colorHex={item.colorHex}
                      colorName={item.colorName}
                      category={item.category}
                      className="aspect-[4/5] w-full"
                    />
                  </button>

                  {bulkMode && (
                    <button
                      type="button"
                      onClick={() => toggleSelect(item.id)}
                      aria-label={selected ? `Deselect ${item.name}` : `Select ${item.name}`}
                      className={cn(
                        'absolute top-2.5 left-2.5 inline-flex h-8 w-8 items-center justify-center rounded-md border shadow-xs cursor-pointer',
                        selected
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-card/90 text-foreground',
                      )}
                    >
                      {selected ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Square className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  )}

                  {/* Measured bottom scrim only when showing status on non-In-use items */}
                  {item.status !== 'In use' && (
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent px-3 pt-6 pb-2">
                      <span className="text-[11px] font-medium text-white">
                        {item.status}
                      </span>
                    </div>
                  )}
                </div>

                {/* Card Body: Clean Unboxed Metadata */}
                <div className="flex flex-1 flex-col justify-between p-3 space-y-2.5">
                  <button
                    type="button"
                    onClick={() => (bulkMode ? toggleSelect(item.id) : onSelectItem(item))}
                    className="text-left min-w-0 cursor-pointer focus-visible:outline-none"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full border border-border shrink-0"
                        style={{ backgroundColor: item.colorHex }}
                        aria-hidden="true"
                      />
                      <h3 className="text-sm font-semibold text-foreground truncate group-hover:text-primary transition-colors">
                        {item.name}
                      </h3>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground truncate">
                      {[item.category, item.brand || item.colorName, item.location]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </button>

                  <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
                    <div className="text-[11px] font-mono tabular-nums text-muted-foreground truncate">
                      <span>{item.wearCount}×</span>
                      {cpw !== null ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{formatInr(cpw)}/w</span>
                        </>
                      ) : item.purchasePrice !== undefined ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{formatInr(item.purchasePrice)}</span>
                        </>
                      ) : null}
                      {item.status !== 'In use' && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <StatusText tone={statusTone}>{item.status}</StatusText>
                        </>
                      )}
                    </div>

                    {!bulkMode && !item.archived && item.status !== 'Donated' && item.status !== 'Discarded' && (
                      <button
                        type="button"
                        onClick={() => void onWoreToday(item.id)}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] font-medium text-foreground hover:border-primary/50 hover:text-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        title="Log wearing this item today"
                      >
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        <span>Wore</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
