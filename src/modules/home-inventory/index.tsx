import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  Home,
  List,
  Lock,
  Network,
  Plus,
} from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { AllItemsView } from './components/AllItemsView';
import { FloorPlanRoomsView } from './components/FloorPlanRoomsView';
import { HomeImportExportModal } from './components/HomeImportExportModal';
import { HomeItemDetailView } from './components/HomeItemDetailView';
import { HomeItemEditSheet } from './components/HomeItemEditSheet';
import { NeedsAttentionView } from './components/NeedsAttentionView';
import { QuickAddHomeItemSheet } from './components/QuickAddHomeItemSheet';
import { ReportsWishlistView } from './components/ReportsWishlistView';
import { RoomDetailWorkspace } from './components/RoomDetailWorkspace';
import { StudyNetworkPowerView } from './components/StudyNetworkPowerView';
import { useHomeInventory } from './hooks/useHomeInventory';
import type { HomeItem } from './types';

type HomeTab = 'rooms' | 'items' | 'network' | 'attention' | 'reports';

export const HomeInventoryModule: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const inv = useHomeInventory();

  const [activeTab, setActiveTab] = useState<HomeTab>('rooms');
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [networkMode, setNetworkMode] = useState<'network' | 'power'>('network');

  // Modals / sheets
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddDefaults, setQuickAddDefaults] = useState<{ roomId?: string; zoneId?: string }>({});
  const [editSheetOpen, setEditSheetOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<HomeItem | null>(null);
  const [editDefaults, setEditDefaults] = useState<{ roomId?: string; zoneId?: string }>({});
  const [ioModalOpen, setIoModalOpen] = useState(false);

  // Sync deep-link query params (?record=, ?room=, ?tab=, ?action=add)
  useEffect(() => {
    const recordId = searchParams.get('record');
    const roomParam = searchParams.get('room');
    const tabParam = searchParams.get('tab');
    const actionParam = searchParams.get('action');

    if (recordId) {
      setSelectedItemId(recordId);
    }
    if (roomParam && !recordId) {
      setActiveTab('rooms');
      setSelectedRoomId(roomParam);
      setSelectedItemId(null);
    }
    if (tabParam && ['rooms', 'items', 'network', 'attention', 'reports'].includes(tabParam)) {
      setActiveTab(tabParam as HomeTab);
      if (tabParam !== 'rooms') setSelectedRoomId(null);
      if (!recordId) setSelectedItemId(null);
    }
    if (actionParam === 'add') {
      setQuickAddOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const selectedItem = useMemo(
    () => (selectedItemId ? inv.items.find((i) => i.id === selectedItemId) ?? null : null),
    [inv.items, selectedItemId],
  );

  const selectedRoom = useMemo(
    () => (selectedRoomId ? inv.rooms.find((r) => r.id === selectedRoomId) ?? null : null),
    [inv.rooms, selectedRoomId],
  );

  const studyRoom = useMemo(
    () => inv.activeRooms.find((r) => r.type === 'study') ?? inv.activeRooms[0],
    [inv.activeRooms],
  );

  const openQuickAdd = (roomId?: string, zoneId?: string) => {
    setQuickAddDefaults({ roomId, zoneId });
    setQuickAddOpen(true);
  };

  const openFullAdd = (roomId?: string, zoneId?: string) => {
    setEditingItem(null);
    setEditDefaults({ roomId, zoneId });
    setEditSheetOpen(true);
  };

  const openEditItem = (item: HomeItem) => {
    setEditingItem(item);
    setEditDefaults({ roomId: item.roomId, zoneId: item.zoneId });
    setEditSheetOpen(true);
  };

  const handleSelectItem = (itemId: string) => {
    setSelectedItemId(itemId);
    const next = new URLSearchParams(searchParams);
    next.set('record', itemId);
    setSearchParams(next, { replace: true });
  };

  const handleBackFromItem = () => {
    setSelectedItemId(null);
    const next = new URLSearchParams(searchParams);
    next.delete('record');
    setSearchParams(next, { replace: true });
  };

  const handleOpenRoom = (roomId: string) => {
    setActiveTab('rooms');
    setSelectedRoomId(roomId);
    setSelectedItemId(null);
    const next = new URLSearchParams(searchParams);
    next.delete('record');
    next.set('room', roomId);
    setSearchParams(next, { replace: true });
  };

  const handleBackToRooms = () => {
    setSelectedRoomId(null);
    const next = new URLSearchParams(searchParams);
    next.delete('room');
    setSearchParams(next, { replace: true });
  };

  const switchTab = (tab: HomeTab) => {
    setActiveTab(tab);
    setSelectedItemId(null);
    if (tab !== 'rooms') setSelectedRoomId(null);
    const next = new URLSearchParams(searchParams);
    next.delete('record');
    next.delete('room');
    if (tab === 'rooms') next.delete('tab');
    else next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      {inv.isSecureUnlocked && (
        <button
          type="button"
          onClick={inv.lockSecureNotes}
          className="min-h-[38px] px-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Lock className="w-3.5 h-3.5" />
          <span>Lock Notes</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => setIoModalOpen(true)}
        className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
      >
        <Archive className="w-3.5 h-3.5" />
        <span>Export / Import</span>
      </button>
      <button
        type="button"
        onClick={() => openQuickAdd(selectedRoomId ?? undefined)}
        className="min-h-[38px] px-3.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        <span>Add Item</span>
      </button>
    </div>
  );

  return (
    <ModuleShell moduleId="home-inventory" actions={headerActions}>
      <div className="space-y-5">
        {/* Top Navigation Tabs (hidden during item detail or print) */}
        {!selectedItem && (
          <nav
            aria-label="Home Inventory sections"
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-xl w-fit print:hidden"
          >
            {(
              [
                { id: 'rooms', label: 'Rooms', icon: Home },
                { id: 'items', label: `All Items (${inv.insuranceSummary.totalItems})`, icon: List },
                { id: 'network', label: 'Study IT & Network', icon: Network },
                {
                  id: 'attention',
                  label:
                    inv.attentionEntries.length > 0
                      ? `Needs Attention (${inv.attentionEntries.length})`
                      : 'Needs Attention',
                  icon: AlertTriangle,
                },
                { id: 'reports', label: 'Reports & Wishlist', icon: BarChart3 },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchTab(tab.id)}
                  className={`min-h-[40px] px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Active View */}
        {selectedItem ? (
          <HomeItemDetailView
            item={selectedItem}
            rooms={inv.rooms}
            allItems={inv.items}
            attachmentMap={inv.attachmentMap}
            tasks={inv.maintenanceTasks}
            moveLogs={inv.moveLogs}
            notesVaultEntries={inv.notesVaultEntries}
            sessionPassphrase={inv.sessionPassphrase}
            onUnlockSecure={inv.unlockSecureNotes}
            onTouchSecure={inv.touchSecureSession}
            onBack={handleBackFromItem}
            onEdit={() => openEditItem(selectedItem)}
            onArchive={() => void inv.handleArchiveItem(selectedItem)}
            onRestore={() => void inv.handleRestoreItem(selectedItem)}
            onAddPhoto={inv.handleAddPhoto}
            onRemovePhoto={inv.handleRemovePhoto}
            onSetInvoice={inv.handleSetInvoice}
            onRemoveInvoice={inv.handleRemoveInvoice}
            onMoveItem={async (itemId, toRoomId, toZoneId, notes) => {
              await inv.handleMoveItem(itemId, toRoomId, toZoneId, notes);
            }}
            onCreateMaintenance={async (draft) => {
              await inv.handleCreateMaintenance(draft);
            }}
            onCompleteMaintenance={async (taskId, notes) => {
              await inv.handleCompleteMaintenance(taskId, notes);
            }}
            onArchiveMaintenance={inv.handleArchiveMaintenance}
            onApplyStudyDefaults={inv.handleApplyStudyDefaults}
          />
        ) : activeTab === 'rooms' ? (
          selectedRoom ? (
            <RoomDetailWorkspace
              room={selectedRoom}
              items={inv.items}
              allItems={inv.items}
              stat={
                inv.roomSummaries[selectedRoom.id] ?? {
                  roomId: selectedRoom.id,
                  itemCount: 0,
                  totalValueInr: 0,
                  attentionCount: 0,
                }
              }
              attachmentMap={inv.attachmentMap}
              wishlists={inv.wishlists}
              categories={inv.categories}
              wardrobeLocations={inv.wardrobeLocations}
              networkTable={inv.networkTable}
              networkTopology={inv.networkTopology}
              powerLoadSummary={inv.powerLoadSummary}
              onBack={handleBackToRooms}
              onSelectItem={handleSelectItem}
              onQuickAdd={(roomId, zoneId) => openQuickAdd(roomId, zoneId)}
              onFullAdd={(roomId, zoneId) => openFullAdd(roomId, zoneId)}
              onAddZone={async (roomId, name) => {
                await inv.handleAddZone(roomId, name);
              }}
              onRemoveZone={inv.handleRemoveZone}
              onCreateWishlist={async (draft) => {
                await inv.handleCreateWishlist(draft);
              }}
              onArchiveWishlist={inv.handleArchiveWishlist}
              onSendWishToShopping={async (id) => {
                await inv.handleSendWishToShopping(id);
              }}
            />
          ) : (
            <FloorPlanRoomsView
              rooms={inv.rooms}
              roomSummaries={inv.roomSummaries}
              attachmentMap={inv.attachmentMap}
              kitchenLiveSummary={inv.kitchenLiveSummary}
              totalHomeValueInr={inv.insuranceSummary.totalValueInr}
              totalItemsCount={inv.insuranceSummary.totalItems}
              totalAttentionCount={inv.attentionEntries.length}
              onOpenRoom={handleOpenRoom}
              onQuickAddInRoom={(roomId) => openQuickAdd(roomId)}
              onCreateRoom={inv.handleCreateRoom}
              onUpdateRoom={inv.handleUpdateRoom}
              onArchiveRoom={inv.handleArchiveRoom}
              onRestoreRoom={inv.handleRestoreRoom}
            />
          )
        ) : activeTab === 'items' ? (
          <AllItemsView
            items={inv.items}
            rooms={inv.rooms}
            categories={inv.categories}
            attachmentMap={inv.attachmentMap}
            onSelectItem={handleSelectItem}
            onQuickAdd={() => openQuickAdd()}
            onFullAdd={() => openFullAdd()}
          />
        ) : activeTab === 'network' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setNetworkMode('network')}
                  className={`min-h-[36px] px-3 rounded-md text-xs font-medium cursor-pointer ${
                    networkMode === 'network'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Network Table &amp; Topology
                </button>
                <button
                  type="button"
                  onClick={() => setNetworkMode('power')}
                  className={`min-h-[36px] px-3 rounded-md text-xs font-medium cursor-pointer ${
                    networkMode === 'power'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  UPS &amp; Power Load
                </button>
              </div>
              {studyRoom && (
                <button
                  type="button"
                  onClick={() => handleOpenRoom(studyRoom.id)}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  Open Study Room workspace →
                </button>
              )}
            </div>

            <StudyNetworkPowerView
              mode={networkMode}
              networkTable={inv.networkTable}
              topology={inv.networkTopology}
              powerLoad={inv.powerLoadSummary}
              onSelectItem={handleSelectItem}
              onAddDevice={() => openFullAdd(studyRoom?.id)}
            />
          </div>
        ) : activeTab === 'attention' ? (
          <NeedsAttentionView
            entries={inv.attentionEntries}
            maintenanceTasks={inv.maintenanceTasks}
            onSelectItem={handleSelectItem}
            onCompleteMaintenance={async (taskId) => {
              await inv.handleCompleteMaintenance(taskId);
            }}
          />
        ) : (
          <ReportsWishlistView
            rooms={inv.rooms}
            items={inv.items}
            wishlists={inv.wishlists}
            categories={inv.categories}
            attachmentMap={inv.attachmentMap}
            insuranceSummary={inv.insuranceSummary}
            warrantyReport={inv.warrantyReport}
            onSelectItem={handleSelectItem}
            onOpenRoom={handleOpenRoom}
            onCreateWishlist={async (draft) => {
              await inv.handleCreateWishlist(draft);
            }}
            onArchiveWishlist={inv.handleArchiveWishlist}
            onSendWishToShopping={inv.handleSendWishToShopping}
          />
        )}
      </div>

      {/* Sheets & Modals */}
      <QuickAddHomeItemSheet
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        defaultRoomId={quickAddDefaults.roomId}
        defaultZoneId={quickAddDefaults.zoneId}
      />

      <HomeItemEditSheet
        open={editSheetOpen}
        onClose={() => {
          setEditSheetOpen(false);
          setEditingItem(null);
        }}
        item={editingItem}
        defaultRoomId={editDefaults.roomId}
        defaultZoneId={editDefaults.zoneId}
        rooms={inv.rooms}
        allItems={inv.items}
        categories={inv.categories}
        wardrobeLocations={inv.wardrobeLocations}
        notesVaultEntries={inv.notesVaultEntries}
        sessionPassphrase={inv.sessionPassphrase}
        hasSecurePassphrase={inv.hasSecurePassphrase}
        onUnlockSecure={inv.unlockSecureNotes}
        onAddCategory={inv.handleAddCategory}
        onSave={async (draft, options) => {
          if (editingItem) {
            await inv.handleUpdateItem(editingItem.id, draft);
          } else {
            await inv.handleCreateItem(draft, options);
          }
        }}
      />

      <HomeImportExportModal open={ioModalOpen} onClose={() => setIoModalOpen(false)} />
    </ModuleShell>
  );
};

export default HomeInventoryModule;
