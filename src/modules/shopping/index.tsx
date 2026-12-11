import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowRightLeft,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Download,
  ListOrdered,
  Plus,
  RotateCcw,
  Share2,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { restockPantryFromShoppingItems } from '../../core/shoppingIntegration';
import {
  Button,
  Card,
  EmptyState,
  Input,
  SegmentedTabs,
  Select,
} from '../../components/ui/primitives';
import { useShopping } from './hooks/useShopping';
import {
  calculateListTotals,
  displayUnit,
  formatInrAmount,
  groupShoppingItems,
} from './engine';
import { QUICK_LIST_ID, type ShoppingItem } from './types';
import { ListSelectorBar } from './components/ListSelectorBar';
import { QuickAddItemBar } from './components/QuickAddItemBar';
import { ShoppingItemRow } from './components/ShoppingItemRow';
import { ItemEditSheet } from './components/ItemEditSheet';
import { StickyTotalBar } from './components/StickyTotalBar';
import { AisleOrderModal } from './components/AisleOrderModal';
import { CompleteTripModal } from './components/CompleteTripModal';
import { WishlistView } from './components/WishlistView';
import { InsightsHistoryView } from './components/InsightsHistoryView';
import { SharePrintModal } from './components/SharePrintModal';
import { ImportExportModal } from './components/ImportExportModal';

type ShoppingTab = 'lists' | 'wishlist' | 'insights' | 'catalogue';

export const ShoppingModule: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const shopping = useShopping();

  const [tab, setTab] = useState<ShoppingTab>('lists');
  const [groupMode, setGroupMode] = useState<'aisle' | 'category'>('aisle');
  const [inCartOpen, setInCartOpen] = useState(false);
  const [showArchivedLists, setShowArchivedLists] = useState(false);
  const [showRemovedItems, setShowRemovedItems] = useState(false);
  const [editingItem, setEditingItem] = useState<ShoppingItem | null>(null);
  const [aisleModalOpen, setAisleModalOpen] = useState(false);
  const [completeModalOpen, setCompleteModalOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [importExportOpen, setImportExportOpen] = useState(false);
  const [pendingRestockTrip, setPendingRestockTrip] = useState<{
    id: string;
    listName: string;
    items: Array<{ name: string; quantity: number; unit?: string; category?: string; actualPrice?: number }>;
  } | null>(null);
  const [restockingPantry, setRestockingPantry] = useState(false);
  const [bulkMoveTarget, setBulkMoveTarget] = useState('');
  const [catalogueFilter, setCatalogueFilter] = useState('');
  const addInputRef = useRef<HTMLInputElement>(null);

  // Handle URL deep links (?action=add or ?record=<id>)
  useEffect(() => {
    const action = searchParams.get('action');
    const recordId = searchParams.get('record');
    if (action === 'add') {
      setTab('lists');
      window.setTimeout(() => addInputRef.current?.focus(), 80);
      setSearchParams({}, { replace: true });
      return;
    }
    if (recordId) {
      const matchedItem = shopping.allItems.find((i) => i.id === recordId);
      if (matchedItem) {
        setTab('lists');
        shopping.setSelectedListId(matchedItem.listId);
        setEditingItem(matchedItem);
        setSearchParams({}, { replace: true });
        return;
      }
      const matchedList = shopping.lists.find((l) => l.id === recordId);
      if (matchedList) {
        setTab('lists');
        shopping.setSelectedListId(matchedList.id);
        setSearchParams({}, { replace: true });
        return;
      }
      const matchedWish = shopping.wishlist.find((w) => w.id === recordId);
      if (matchedWish) {
        setTab('wishlist');
        setSearchParams({}, { replace: true });
      }
    }
  }, [searchParams, setSearchParams, shopping]);

  const activeList = shopping.activeList;
  const activeListId = activeList?.id ?? QUICK_LIST_ID;

  const totals = useMemo(
    () => calculateListTotals(shopping.itemsForActiveList, activeList?.budget),
    [shopping.itemsForActiveList, activeList?.budget],
  );

  const grouped = useMemo(
    () => groupShoppingItems(shopping.itemsForActiveList, groupMode, shopping.aisleOrder),
    [shopping.itemsForActiveList, groupMode, shopping.aisleOrder],
  );

  const archivedItemsInList = useMemo(
    () => shopping.itemsForActiveList.filter((i) => i.archived),
    [shopping.itemsForActiveList],
  );

  const otherActiveLists = useMemo(
    () => shopping.lists.filter((l) => !l.archived && l.status === 'active' && l.id !== activeListId),
    [shopping.lists, activeListId],
  );

  const filteredCatalogue = useMemo(() => {
    const q = catalogueFilter.trim().toLowerCase();
    if (!q) return shopping.catalogue;
    return shopping.catalogue.filter(
      (c) => c.nameKey.includes(q) || c.category.toLowerCase().includes(q),
    );
  }, [shopping.catalogue, catalogueFilter]);

  const handleBulkMoveRemaining = async () => {
    const targetId = bulkMoveTarget || otherActiveLists[0]?.id;
    if (!targetId) return;
    const uncheckedIds = shopping.itemsForActiveList
      .filter((i) => !i.archived && !i.checked)
      .map((i) => i.id);
    if (!uncheckedIds.length) {
      toast.info('No unchecked items to move.');
      return;
    }
    await shopping.handleMoveItems(uncheckedIds, targetId);
  };

  const handleQuickAddFromCatalogue = async (entry: (typeof shopping.catalogue)[number]) => {
    await shopping.handleAddItem({
      listId: activeListId,
      name: entry.name,
      quantity: 1,
      unit: entry.usualUnit,
      customUnit: entry.customUnit,
      category: entry.category,
      estimatedPrice: entry.lastPrice,
      priority: 'normal',
      source: 'manual',
    });
    toast.success(`Added "${entry.name}" to ${activeList?.name ?? 'Quick list'}`);
  };

  return (
    <ModuleShell
      moduleId="shopping"
      actions={
        <>
          <Button variant="outline" size="sm" onClick={() => setShareModalOpen(true)}>
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Share / Print</span>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setImportExportOpen(true)}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import / Export</span>
          </Button>
        </>
      }
    >
      {/* Top workspace tabs */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs<ShoppingTab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'lists', label: 'Lists' },
            { value: 'wishlist', label: `Wishlist (${shopping.wishlist.filter((w) => !w.archived).length})` },
            { value: 'insights', label: 'History & Insights' },
            { value: 'catalogue', label: `Catalogue (${shopping.catalogue.length})` },
          ]}
        />

        {tab === 'lists' && (
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedTabs<'aisle' | 'category'>
              value={groupMode}
              onChange={setGroupMode}
              options={[
                { value: 'aisle', label: 'Aisle Order' },
                { value: 'category', label: 'A–Z Category' },
              ]}
            />
            <Button variant="outline" size="sm" onClick={() => setAisleModalOpen(true)}>
              <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Aisles</span>
            </Button>
          </div>
        )}
      </div>

      {/* TAB 1: ACTIVE SHOPPING LISTS */}
      {tab === 'lists' && (
        <div className="space-y-4">
          <div className="no-print space-y-4">
            <ListSelectorBar
              lists={shopping.lists}
              activeList={activeList}
              countsByList={shopping.activeItemCountsByList}
              hasCompletedTrips={shopping.trips.length > 0}
              showArchived={showArchivedLists}
              onToggleShowArchived={() => setShowArchivedLists((v) => !v)}
              onSelectList={shopping.setSelectedListId}
              onCreateList={shopping.handleCreateList}
              onUpdateList={shopping.handleUpdateList}
              onArchiveList={shopping.handleArchiveList}
              onRestoreList={shopping.handleRestoreList}
              onCreateFromTemplate={shopping.handleCreateFromTemplate}
              onCreateFromLastCompleted={shopping.handleCreateFromLastCompleted}
            />

            {pendingRestockTrip && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs">
                  <strong className="text-foreground">Completed "{pendingRestockTrip.listName}"</strong>
                  <span className="text-muted-foreground ml-1.5">
                    ({pendingRestockTrip.items.length} item(s) bought). Restock these quantities directly into Pantry?
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    disabled={restockingPantry}
                    onClick={() => {
                      setRestockingPantry(true);
                      void restockPantryFromShoppingItems(pendingRestockTrip.items)
                        .then((summary) => {
                          toast.success(
                            `Pantry restocked (${summary.updated} updated, ${summary.created} new item(s))`,
                          );
                          setPendingRestockTrip(null);
                        })
                        .finally(() => setRestockingPantry(false));
                    }}
                  >
                    {restockingPantry ? 'Restocking…' : 'Restock Pantry'}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setPendingRestockTrip(null)}>
                    Dismiss
                  </Button>
                </div>
              </div>
            )}

            <QuickAddItemBar
              listId={activeListId}
              existingItems={shopping.itemsForActiveList}
              catalogue={shopping.catalogue}
              categories={shopping.categories}
              inputRef={addInputRef}
              onAddItem={shopping.handleAddItem}
              onIncrementDuplicate={async (dup, addQty) => {
                await shopping.handleUpdateItem(dup.id, {
                  quantity: Math.round((dup.quantity + addQty) * 100) / 100,
                  checked: false,
                });
                toast.success(`Updated "${dup.name}" quantity to ${Math.round((dup.quantity + addQty) * 100) / 100}`);
              }}
            />

            {/* Bulk actions toolbar */}
            {totals.totalItems > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void shopping.handleBulkCheckAll(activeListId, totals.remainingItems > 0)
                    }
                  >
                    <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{totals.remainingItems > 0 ? 'Check All' : 'Uncheck All'}</span>
                  </Button>

                  {totals.checkedItems > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void shopping.handleBulkDeleteChecked(activeListId)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete Checked ({totals.checkedItems})</span>
                    </Button>
                  )}

                  {otherActiveLists.length > 0 && totals.remainingItems > 0 && (
                    <div className="inline-flex items-center gap-1">
                      <Select
                        value={bulkMoveTarget || otherActiveLists[0].id}
                        onChange={(e) => setBulkMoveTarget(e.target.value)}
                        aria-label="Destination list for moving remaining items"
                        className="h-9 w-36 text-xs"
                      >
                        {otherActiveLists.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name}
                          </option>
                        ))}
                      </Select>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleBulkMoveRemaining()}
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Move Remaining</span>
                      </Button>
                    </div>
                  )}
                </div>

                {archivedItemsInList.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowRemovedItems((v) => !v)}
                  >
                    <span>
                      {showRemovedItems
                        ? 'Hide Removed'
                        : `Removed (${archivedItemsInList.length})`}
                    </span>
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Printable Checklist Header (visible only when printing) */}
          <div className="hidden print:block border-b border-black pb-3 mb-4">
            <h1 className="text-xl font-bold">{activeList?.name ?? 'Shopping List'}</h1>
            <p className="text-xs">
              {activeList?.store ? `Store: ${activeList.store} | ` : ''}
              {activeList?.plannedDate ? `Date: ${activeList.plannedDate} | ` : ''}
              Est. Total: {formatInrAmount(totals.estimatedTotal)}
              {activeList?.budget ? ` | Budget: ${formatInrAmount(activeList.budget)}` : ''}
            </p>
          </div>

          {/* Empty state or Grouped Items */}
          {totals.totalItems === 0 ? (
            <EmptyState
              title={`"${activeList?.name ?? 'Quick list'}" is empty`}
              description="Type an item above to add it fast, or load the Weekly Groceries template to get started in one tap."
              actionLabel="Create Weekly Groceries List"
              onAction={() => void shopping.handleCreateFromTemplate('weekly-groceries')}
            />
          ) : (
            <div className="space-y-5">
              {grouped.groups.map((group) => (
                <section key={group.category} aria-label={group.category} className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <h3 className="text-xs font-semibold text-muted-foreground">
                      {group.category}
                    </h3>
                    <span className="text-xs font-mono tabular-nums text-muted-foreground">
                      {group.items.length}
                    </span>
                  </div>
                  <div className="rounded-lg border border-border bg-card divide-y divide-border/70">
                    {group.items.map((item) => (
                      <ShoppingItemRow
                        key={item.id}
                        item={item}
                        onToggleChecked={(it) => void shopping.handleToggleItemChecked(it)}
                        onStepQuantity={(it, d) => void shopping.handleStepQuantity(it, d)}
                        onEdit={setEditingItem}
                      />
                    ))}
                  </div>
                </section>
              ))}

              {/* Collapsed "In cart" section for checked items */}
              {grouped.inCart.length > 0 && (
                <section aria-label="In cart items" className="no-print space-y-2">
                  <button
                    type="button"
                    onClick={() => setInCartOpen((v) => !v)}
                    aria-expanded={inCartOpen}
                    className="flex w-full min-h-[44px] items-center justify-between rounded-lg border border-border bg-muted/40 px-3.5 py-2 text-left text-xs font-semibold text-foreground hover:bg-muted/70 transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      {inCartOpen ? (
                        <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      )}
                      <span>In cart ({grouped.inCart.length})</span>
                    </span>
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {formatInrAmount(totals.actualTotal)}
                    </span>
                  </button>

                  {inCartOpen && (
                    <div className="rounded-lg border border-border bg-card divide-y divide-border/70">
                      {grouped.inCart.map((item) => (
                        <ShoppingItemRow
                          key={item.id}
                          item={item}
                          onToggleChecked={(it) => void shopping.handleToggleItemChecked(it)}
                          onStepQuantity={(it, d) => void shopping.handleStepQuantity(it, d)}
                          onEdit={setEditingItem}
                        />
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {/* Soft-deleted / Removed Items recovery drawer */}
          {showRemovedItems && archivedItemsInList.length > 0 && (
            <Card className="no-print p-4 space-y-2">
              <div className="text-xs font-semibold text-foreground">
                Removed Items ({archivedItemsInList.length})
              </div>
              <div className="divide-y divide-border/70">
                {archivedItemsInList.map((item) => (
                  <div key={item.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground truncate">
                      {item.name} ({item.quantity} {displayUnit(item.unit, item.customUnit)})
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void shopping.handleRestoreItem(item.id)}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Restore</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-red-600 dark:text-red-400"
                        onClick={() => void shopping.handlePurgeItem(item.id)}
                      >
                        Purge
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Sticky Total Bar */}
          <StickyTotalBar
            totals={totals}
            onCompleteTrip={() => setCompleteModalOpen(true)}
            disabled={activeList?.archived}
          />
        </div>
      )}

      {/* TAB 2: WISHLIST */}
      {tab === 'wishlist' && (
        <WishlistView
          wishlist={shopping.wishlist}
          lists={shopping.lists}
          categories={shopping.categories}
          onAddWishlist={shopping.handleAddWishlist}
          onUpdateWishlist={shopping.handleUpdateWishlist}
          onArchiveWishlist={shopping.handleArchiveWishlist}
          onMoveToList={async (wishId, targetListId) => {
            await shopping.handleMoveWishlistToList(wishId, targetListId);
            setTab('lists');
          }}
        />
      )}

      {/* TAB 3: HISTORY & INSIGHTS */}
      {tab === 'insights' && (
        <InsightsHistoryView trips={shopping.trips} catalogue={shopping.catalogue} />
      )}

      {/* TAB 4: LEARNED CATALOGUE */}
      {tab === 'catalogue' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Frequently Bought Catalogue</h2>
              <p className="text-xs text-muted-foreground">
                Automatically learned whenever you complete a shopping trip. Tap any item to add it straight to &ldquo;{activeList?.name ?? 'Quick list'}&rdquo;.
              </p>
            </div>
            <Input
              value={catalogueFilter}
              onChange={(e) => setCatalogueFilter(e.target.value)}
              placeholder="Filter catalogue..."
              aria-label="Filter catalogue"
              className="sm:w-64 h-9"
            />
          </div>

          {filteredCatalogue.length === 0 ? (
            <EmptyState
              title="Catalogue is empty"
              description="Complete a shopping trip to automatically learn your frequently bought items, usual units, categories, and latest INR prices."
            />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-card">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="px-3.5 py-2.5 font-medium">Item</th>
                    <th className="px-3.5 py-2.5 font-medium">Category</th>
                    <th className="px-3.5 py-2.5 font-medium">Usual Unit</th>
                    <th className="px-3.5 py-2.5 font-medium text-right">Last Price</th>
                    <th className="px-3.5 py-2.5 font-medium text-right">Bought</th>
                    <th className="px-3.5 py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {filteredCatalogue.map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-3.5 py-2.5 font-medium text-foreground">{entry.name}</td>
                      <td className="px-3.5 py-2.5 text-muted-foreground">{entry.category}</td>
                      <td className="px-3.5 py-2.5 text-muted-foreground">
                        {displayUnit(entry.usualUnit, entry.customUnit)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-foreground">
                        {entry.lastPrice !== undefined ? formatInrAmount(entry.lastPrice) : '—'}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-foreground">
                        {entry.timesBought}x
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handleQuickAddFromCatalogue(entry)}
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Add</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9 text-muted-foreground hover:text-red-600"
                            aria-label={`Delete ${entry.name} from catalogue`}
                            onClick={() => void shopping.handleDeleteCatalogueItem(entry.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modals & Sheets */}
      <ItemEditSheet
        item={editingItem}
        lists={shopping.lists}
        categories={shopping.categories}
        onClose={() => setEditingItem(null)}
        onSave={shopping.handleUpdateItem}
        onAddCategory={shopping.handleAddCategory}
        onArchive={shopping.handleArchiveItem}
      />

      <AisleOrderModal
        open={aisleModalOpen}
        aisleOrder={shopping.aisleOrder}
        onClose={() => setAisleModalOpen(false)}
        onSaveOrder={shopping.handleSaveAisleOrder}
        onAddCategory={shopping.handleAddCategory}
      />

      <CompleteTripModal
        open={completeModalOpen}
        list={activeList}
        items={shopping.itemsForActiveList}
        onClose={() => setCompleteModalOpen(false)}
        onConfirmComplete={async (listId, updates, markAll) => {
          const result = await shopping.handleCompleteList(listId, updates, markAll);
          if (result?.trip?.items?.length) {
            setPendingRestockTrip({
              id: result.trip.id,
              listName: result.trip.listName,
              items: result.trip.items.map((it) => ({
                name: it.name,
                quantity: it.quantity,
                unit: it.unit,
                category: it.category,
                actualPrice: it.actualPrice ?? it.estimatedPrice,
              })),
            });
          }
        }}
      />

      <SharePrintModal
        open={shareModalOpen}
        list={activeList}
        items={shopping.itemsForActiveList}
        groupMode={groupMode}
        aisleOrder={shopping.aisleOrder}
        onClose={() => setShareModalOpen(false)}
      />

      <ImportExportModal
        open={importExportOpen}
        activeListId={activeListId}
        activeListName={activeList?.name ?? 'Quick list'}
        onClose={() => setImportExportOpen(false)}
        onImported={() => void shopping.refreshCategories()}
      />
    </ModuleShell>
  );
};
