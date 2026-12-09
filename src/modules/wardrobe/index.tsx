import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, Plus } from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, SegmentedTabs } from '../../components/ui/primitives';
import { useWardrobe } from './hooks/useWardrobe';
import { GalleryView } from './components/GalleryView';
import { ItemDetailView } from './components/ItemDetailView';
import { ItemEditSheet } from './components/ItemEditSheet';
import { QuickAddWardrobeSheet } from './components/QuickAddWardrobeSheet';
import { OutfitBuilderView } from './components/OutfitBuilderView';
import { PackingHelperView } from './components/PackingHelperView';
import { InsightsDeclutterView } from './components/InsightsDeclutterView';
import { WishlistCareView } from './components/WishlistCareView';
import { ImportExportModal } from './components/ImportExportModal';
import type { WardrobeItem } from './types';

type WardrobeTab = 'gallery' | 'outfits' | 'packing' | 'insights' | 'wishlist';

export const WardrobeModule: React.FC = () => {
  const [params, setParams] = useSearchParams();
  const wardrobe = useWardrobe();

  const [tab, setTab] = useState<WardrobeTab>('gallery');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<WardrobeItem | null>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [importExportOpen, setImportExportOpen] = useState(false);

  // Honor ?action=add, ?tab=<tab>, and ?record=<id> deep links from Home launcher, search, and Needs Attention
  useEffect(() => {
    const action = params.get('action');
    const recordId = params.get('record');
    const tabParam = params.get('tab') as WardrobeTab | null;
    if (action === 'add') {
      setQuickAddOpen(true);
      const next = new URLSearchParams(params);
      next.delete('action');
      setParams(next, { replace: true });
    }
    if (tabParam && ['gallery', 'outfits', 'packing', 'insights', 'wishlist'].includes(tabParam)) {
      setTab(tabParam);
      setSelectedItemId(null);
    }
    if (recordId && wardrobe.itemsById.has(recordId)) {
      setSelectedItemId(recordId);
      setTab('gallery');
    }
  }, [params, setParams, wardrobe.itemsById]);

  const selectedItem = selectedItemId ? wardrobe.itemsById.get(selectedItemId) ?? null : null;

  const linkedOutfits = useMemo(() => {
    if (!selectedItem) return [];
    return wardrobe.outfits.filter(
      (o) => !o.archived && o.items.includes(selectedItem.id),
    );
  }, [wardrobe.outfits, selectedItem]);

  return (
    <ModuleShell
      moduleId="wardrobe"
      actions={
        <>
          <Button variant="outline" size="sm" onClick={() => setImportExportOpen(true)}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Backup / ZIP</span>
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
        {!selectedItem && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedTabs<WardrobeTab>
              value={tab}
              onChange={setTab}
              options={[
                { value: 'gallery', label: `Gallery (${wardrobe.insights.activeCount})` },
                {
                  value: 'outfits',
                  label: `Outfits (${wardrobe.outfits.filter((o) => !o.archived).length})`,
                },
                { value: 'packing', label: 'Packing' },
                { value: 'insights', label: 'Insights & Declutter' },
                {
                  value: 'wishlist',
                  label: `Wishlist & Care${wardrobe.careReminders.length > 0 ? ` (${wardrobe.careReminders.length})` : ''}`,
                },
              ]}
            />
          </div>
        )}

        {/* Active View */}
        {selectedItem ? (
          <ItemDetailView
            item={selectedItem}
            wearLogs={wardrobe.wearLogs}
            linkedOutfits={linkedOutfits}
            onBack={() => setSelectedItemId(null)}
            onEdit={(it) => setEditingItem(it)}
            onWoreToday={async (id, dateIso, notes) => {
              await wardrobe.handleWoreItemToday(id, dateIso, notes);
            }}
            onChangeStatus={async (id, status) => {
              await wardrobe.handleBulkStatus([id], status);
            }}
            onMarkDryCleaned={wardrobe.handleMarkDryCleaned}
            onArchive={wardrobe.handleArchiveItem}
            onRestore={wardrobe.handleRestoreItem}
            onOpenOutfitTab={() => {
              setSelectedItemId(null);
              setTab('outfits');
            }}
          />
        ) : tab === 'gallery' ? (
          <GalleryView
            items={wardrobe.items}
            laundryItems={wardrobe.laundryItems}
            categories={wardrobe.categories}
            knownLocations={wardrobe.knownLocations}
            knownColors={wardrobe.knownColors}
            onQuickAdd={() => setQuickAddOpen(true)}
            onSelectItem={(it) => setSelectedItemId(it.id)}
            onWoreToday={async (id) => {
              await wardrobe.handleWoreItemToday(id);
            }}
            onBulkStatus={wardrobe.handleBulkStatus}
            onBackFromLaundry={wardrobe.handleBackFromLaundry}
            onArchiveItems={async (chosen) => {
              for (const it of chosen) {
                await wardrobe.handleArchiveItem(it.id, it.name);
              }
            }}
          />
        ) : tab === 'outfits' ? (
          <OutfitBuilderView
            outfits={wardrobe.outfits}
            items={wardrobe.items}
            itemsById={wardrobe.itemsById}
            onCreateOutfit={wardrobe.handleCreateOutfit}
            onArchiveOutfit={wardrobe.handleArchiveOutfit}
            onWoreOutfitToday={wardrobe.handleWoreOutfitToday}
            onSelectItem={(it) => setSelectedItemId(it.id)}
          />
        ) : tab === 'packing' ? (
          <PackingHelperView items={wardrobe.items} />
        ) : tab === 'insights' ? (
          <InsightsDeclutterView
            items={wardrobe.items}
            insights={wardrobe.insights}
            onSelectItem={(it) => setSelectedItemId(it.id)}
            onDonateOrDiscard={wardrobe.handleDonateOrDiscard}
          />
        ) : (
          <WishlistCareView
            wishlist={wardrobe.wishlist}
            categories={wardrobe.categories}
            careReminders={wardrobe.careReminders}
            itemsById={wardrobe.itemsById}
            onAddWish={wardrobe.handleAddWishlist}
            onArchiveWish={wardrobe.handleArchiveWishlist}
            onSendToShopping={wardrobe.handleSendWishToShopping}
            onSelectItem={(it) => setSelectedItemId(it.id)}
            onMarkDryCleaned={wardrobe.handleMarkDryCleaned}
            onBackFromLaundry={wardrobe.handleBackFromLaundry}
          />
        )}
      </div>

      {/* Sheets & Modals */}
      <QuickAddWardrobeSheet
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        knownLocations={wardrobe.knownLocations}
      />

      <ItemEditSheet
        item={editingItem}
        categories={wardrobe.categories}
        knownLocations={wardrobe.knownLocations}
        onClose={() => setEditingItem(null)}
        onSave={async (id, patch, photoFile) => {
          await wardrobe.handleUpdateItem(id, patch, photoFile);
        }}
        onAddCategory={wardrobe.handleAddCategory}
      />

      <ImportExportModal
        open={importExportOpen}
        onClose={() => setImportExportOpen(false)}
      />
    </ModuleShell>
  );
};
