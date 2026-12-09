import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, Plus, Sparkles } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, SegmentedTabs } from '../../components/ui/primitives';
import { useKitchen } from './hooks/useKitchen';
import { NeededView } from './components/NeededView';
import { InventoryView } from './components/InventoryView';
import { ExpiryLpgView } from './components/ExpiryLpgView';
import { RecipesView } from './components/RecipesView';
import { InsightsView } from './components/InsightsView';
import { QuickAddKitchenSheet } from './components/QuickAddKitchenSheet';
import { ItemEditSheet } from './components/ItemEditSheet';
import { RestockFromShoppingModal } from './components/RestockFromShoppingModal';
import { StarterPackModal } from './components/StarterPackModal';
import { ImportExportModal } from './components/ImportExportModal';
import type { PendingRestockTrip } from './storage';
import type { KitchenItem, KitchenStatus } from './types';

type KitchenTab = 'needed' | 'inventory' | 'expiry' | 'recipes' | 'insights';

const VALID_TABS: readonly KitchenTab[] = ['needed', 'inventory', 'expiry', 'recipes', 'insights'];
const VALID_FILTERS: readonly (KitchenStatus | 'all')[] = ['all', 'Out', 'Low', 'Expiring', 'Expired'];

export const KitchenModule: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const kitchen = useKitchen();

  const [tab, setTab] = useState<KitchenTab>('needed');
  const [neededFilter, setNeededFilter] = useState<KitchenStatus | 'all'>('all');
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [starterPackOpen, setStarterPackOpen] = useState(false);
  const [importExportOpen, setImportExportOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<KitchenItem | null>(null);
  const [restockTrip, setRestockTrip] = useState<PendingRestockTrip | null>(null);

  // Honor ?action=add, ?tab=..., ?filter=..., and ?record=<id> deep links
  useEffect(() => {
    const action = params.get('action');
    const tabParam = params.get('tab') as KitchenTab | null;
    const filterParam = params.get('filter') as KitchenStatus | 'all' | null;
    const recordId = params.get('record');

    if (action === 'add') {
      setQuickAddOpen(true);
      const next = new URLSearchParams(params);
      next.delete('action');
      setParams(next, { replace: true });
    }
    if (tabParam && VALID_TABS.includes(tabParam)) {
      setTab(tabParam);
    }
    if (filterParam && VALID_FILTERS.includes(filterParam)) {
      setNeededFilter(filterParam);
      if (!tabParam) setTab('needed');
    }
    if (recordId && kitchen.itemsById.has(recordId)) {
      const target = kitchen.itemsById.get(recordId) ?? null;
      if (target) {
        setEditingItem(target);
      }
    }
  }, [params, setParams, kitchen.itemsById]);

  // Keep editingItem fresh if updated underneath
  const liveEditingItem = editingItem ? kitchen.itemsById.get(editingItem.id) ?? editingItem : null;

  return (
    <ModuleShell
      moduleId="kitchen"
      actions={
        <>
          <Button variant="outline" size="sm" onClick={() => setStarterPackOpen(true)}>
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Starter Pack</span>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setImportExportOpen(true)}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Export / Import</span>
          </Button>
          <Button size="sm" onClick={() => setQuickAddOpen(true)}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add Item</span>
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Top Module Tab Bar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs<KitchenTab>
            value={tab}
            onChange={setTab}
            options={[
              {
                value: 'needed',
                label: `Needed (${kitchen.insights.statusCounts.needed})`,
              },
              {
                value: 'inventory',
                label: `Inventory (${kitchen.activeItems.length})`,
              },
              {
                value: 'expiry',
                label:
                  kitchen.expiringEntries.length > 0
                    ? `Expiry & LPG (${kitchen.expiringEntries.length})`
                    : 'Expiry & LPG',
              },
              {
                value: 'recipes',
                label: `Recipes (${kitchen.recipes.length})`,
              },
              {
                value: 'insights',
                label: 'Insights',
              },
            ]}
          />
        </div>

        {/* Active Tab View */}
        {tab === 'needed' && (
          <NeededView
            key={neededFilter}
            totalItemCount={kitchen.activeItems.length}
            neededEntries={kitchen.neededEntries}
            statusCounts={kitchen.insights.statusCounts}
            activeShoppingKeys={kitchen.activeShoppingKeys}
            pendingRestockTrips={kitchen.pendingRestockTrips}
            lpgEstimate={kitchen.lpgEstimate}
            initialStatusFilter={neededFilter}
            onAddAllToShopping={(items) => void kitchen.handleAddToShopping(items)}
            onAddOneToShopping={(item) => void kitchen.handleAddToShopping([item])}
            onAdjust={(item, delta, reason) => void kitchen.handleAdjustQuantity(item, delta, reason)}
            onUsedUp={(item, reason) => void kitchen.handleUsedUp(item, reason)}
            onEdit={(item) => setEditingItem(item)}
            onOpenQuickAdd={() => setQuickAddOpen(true)}
            onOpenStarterPack={() => setStarterPackOpen(true)}
            onOpenRestock={(trip) => setRestockTrip(trip)}
            onDismissRestock={(tripId) => void kitchen.handleDismissRestock(tripId)}
            onOpenLpgTab={() => setTab('expiry')}
          />
        )}

        {tab === 'inventory' && (
          <InventoryView
            items={kitchen.items}
            categories={kitchen.categories}
            activeShoppingKeys={kitchen.activeShoppingKeys}
            onAdjust={(item, delta, reason) => void kitchen.handleAdjustQuantity(item, delta, reason)}
            onUsedUp={(item, reason) => void kitchen.handleUsedUp(item, reason)}
            onAddToShopping={(item) => void kitchen.handleAddToShopping([item])}
            onEdit={(item) => setEditingItem(item)}
            onRestore={(item) => void kitchen.handleRestoreItem(item)}
            onOpenQuickAdd={() => setQuickAddOpen(true)}
            onOpenStarterPack={() => setStarterPackOpen(true)}
          />
        )}

        {tab === 'expiry' && (
          <ExpiryLpgView
            expiringEntries={kitchen.expiringEntries}
            lpgEntries={kitchen.lpgEntries}
            lpgEstimate={kitchen.lpgEstimate}
            onUsedUp={(item, reason) => void kitchen.handleUsedUp(item, reason)}
            onAddToShopping={(item) => void kitchen.handleAddToShopping([item])}
            onEditItem={(item) => setEditingItem(item)}
            onCreateLpg={kitchen.handleCreateLpg}
            onArchiveLpg={kitchen.handleArchiveLpg}
          />
        )}

        {tab === 'recipes' && (
          <RecipesView
            recipeChecks={kitchen.recipeChecks}
            activeItems={kitchen.activeItems}
            onCreateRecipe={kitchen.handleCreateRecipe}
            onUpdateRecipe={kitchen.handleUpdateRecipe}
            onArchiveRecipe={kitchen.handleArchiveRecipe}
            onSeedSamples={kitchen.handleSeedRecipes}
            onAddMissingToShopping={kitchen.handleAddMissingRecipeItems}
          />
        )}

        {tab === 'insights' && <InsightsView insights={kitchen.insights} />}
      </div>

      {/* Modals & Sheets */}
      <QuickAddKitchenSheet
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
      />

      <ItemEditSheet
        item={liveEditingItem}
        logs={kitchen.logs}
        categories={kitchen.categories}
        onClose={() => setEditingItem(null)}
        onSave={async (id, patch) => {
          await kitchen.handleUpdateItem(id, patch);
        }}
        onMarkWasteOrExpired={async (item, reason) => {
          await kitchen.handleUsedUp(item, reason);
        }}
        onAddToShopping={(item) => void kitchen.handleAddToShopping([item])}
        onArchive={kitchen.handleArchiveItem}
      />

      <RestockFromShoppingModal
        tripData={restockTrip}
        onClose={() => setRestockTrip(null)}
        onConfirm={kitchen.handleApplyRestock}
      />

      <StarterPackModal
        open={starterPackOpen}
        existingItems={kitchen.activeItems}
        onClose={() => setStarterPackOpen(false)}
        onAddSelected={kitchen.handleAddStarterPack}
      />

      <ImportExportModal
        open={importExportOpen}
        onClose={() => setImportExportOpen(false)}
      />
    </ModuleShell>
  );
};

export default KitchenModule;
