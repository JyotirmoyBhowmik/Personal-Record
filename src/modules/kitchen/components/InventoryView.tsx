import React, { useMemo, useState } from 'react';
import { PackageCheck, Plus, Search, Sparkles } from 'lucide-react';
import { Button, Card, EmptyState, Input, Select } from '../../../components/ui/primitives';
import { normalizeItemNameKey } from '../../shopping/engine';
import { filterKitchenItems } from '../engine';
import {
  KITCHEN_STORAGE_LOCATIONS,
  STORAGE_LOCATION_LABELS,
  type KitchenItem,
  type KitchenLogReason,
  type KitchenStatus,
  type KitchenStorageLocation,
} from '../types';
import { KitchenItemRow } from './KitchenItemRow';

interface InventoryViewProps {
  items: KitchenItem[];
  categories: string[];
  activeShoppingKeys: Set<string>;
  onAdjust: (item: KitchenItem, delta: number, reason: KitchenLogReason) => void;
  onUsedUp: (item: KitchenItem, reason?: 'used' | 'wasted' | 'expired') => void;
  onAddToShopping: (item: KitchenItem) => void;
  onEdit: (item: KitchenItem) => void;
  onRestore: (item: KitchenItem) => void;
  onOpenQuickAdd: () => void;
  onOpenStarterPack: () => void;
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  items,
  categories,
  activeShoppingKeys,
  onAdjust,
  onUsedUp,
  onAddToShopping,
  onEdit,
  onRestore,
  onOpenQuickAdd,
  onOpenStarterPack,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [location, setLocation] = useState<KitchenStorageLocation | 'all'>('all');
  const [status, setStatus] = useState<KitchenStatus | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'consumable' | 'equipment'>('all');
  const [showArchived, setShowArchived] = useState(false);

  const filtered = useMemo(
    () =>
      filterKitchenItems(items, {
        query,
        category,
        location,
        status,
        type: typeFilter,
        includeArchived: showArchived,
      }),
    [items, query, category, location, status, typeFilter, showArchived],
  );

  const archivedCount = useMemo(() => items.filter((i) => i.archived).length, [items]);
  const hasFilters =
    Boolean(query.trim()) ||
    category !== 'all' ||
    location !== 'all' ||
    status !== 'all' ||
    typeFilter !== 'all';

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <Card className="p-3.5 sm:p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="relative md:col-span-4">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search items, brands, shop, notes..."
              className="pl-9"
              aria-label="Search kitchen inventory"
            />
          </div>

          <div className="md:col-span-3">
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="Filter by category"
            >
              <option value="all">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-2">
            <Select
              value={location}
              onChange={(e) => setLocation(e.target.value as KitchenStorageLocation | 'all')}
              aria-label="Filter by storage location"
            >
              <option value="all">All locations</option>
              {KITCHEN_STORAGE_LOCATIONS.map((loc) => (
                <option key={loc} value={loc}>
                  {STORAGE_LOCATION_LABELS[loc]}
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-3 flex items-center gap-2">
            <Select
              value={status}
              onChange={(e) => setStatus(e.target.value as KitchenStatus | 'all')}
              aria-label="Filter by status"
            >
              <option value="all">All statuses</option>
              <option value="Out">Out</option>
              <option value="Expired">Expired</option>
              <option value="Expiring">Expiring (≤7d)</option>
              <option value="Low">Low</option>
              <option value="OK">OK</option>
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/70 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center gap-1" role="group" aria-label="Filter by item type">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'consumable', label: 'Consumables' },
                  { id: 'equipment', label: 'Utensils & Appliances' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTypeFilter(t.id)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    typeFilter === t.id
                      ? 'bg-primary/12 text-primary'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {archivedCount > 0 && (
              <label className="inline-flex items-center gap-1.5 text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={showArchived}
                  onChange={(e) => setShowArchived(e.target.checked)}
                  className="h-3.5 w-3.5 accent-primary"
                />
                <span>Show archived ({archivedCount})</span>
              </label>
            )}
          </div>

          <div className="flex items-center gap-2">
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setCategory('all');
                  setLocation('all');
                  setStatus('all');
                  setTypeFilter('all');
                }}
                className="text-primary hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            )}
            <Button variant="outline" size="sm" onClick={onOpenStarterPack}>
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Starter Pack
            </Button>
          </div>
        </div>
      </Card>

      {/* Results Header */}
      <div className="flex items-center justify-between text-xs text-muted-foreground px-0.5">
        <span className="font-mono tabular-nums">
          Showing {filtered.length} {filtered.length === 1 ? 'item' : 'items'}
        </span>
        <span className="hidden sm:inline">
          Mobile tip: swipe right to restock/shop · swipe left for Used up
        </span>
      </div>

      {/* Inventory List */}
      {items.length === 0 ? (
        <EmptyState
          title="No kitchen items yet"
          description="Add your pantry, fridge, spice rack, gas, cleaning supplies, and utensils — or load the Indian starter pack."
          actionLabel="Add First Item"
          onAction={onOpenQuickAdd}
        />
      ) : filtered.length === 0 ? (
        <Card className="p-8 text-center space-y-2">
          <PackageCheck className="mx-auto h-7 w-7 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm font-semibold text-foreground">No matching kitchen items</p>
          <p className="text-xs text-muted-foreground">Try clearing a filter or adding a new item.</p>
          <div className="pt-2">
            <Button size="sm" variant="outline" onClick={onOpenQuickAdd}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Kitchen Item
            </Button>
          </div>
        </Card>
      ) : (
        <div className="space-y-2">
          {filtered.map(({ item, statusInfo }) => (
            <KitchenItemRow
              key={item.id}
              item={item}
              statusInfo={statusInfo}
              onActiveShoppingList={activeShoppingKeys.has(normalizeItemNameKey(item.name))}
              onAdjust={onAdjust}
              onUsedUp={onUsedUp}
              onAddToShopping={onAddToShopping}
              onEdit={onEdit}
              onRestore={onRestore}
            />
          ))}
        </div>
      )}
    </div>
  );
};
