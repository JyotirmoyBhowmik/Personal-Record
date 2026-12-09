import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowDownUp,
  Backpack,
  CheckCircle2,
  ListChecks,
  Lock,
  Plus,
  ShieldCheck,
  UserCheck,
  Wallet,
  Wrench,
} from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { formatInr } from './engine';
import { usePersonalThings } from './hooks/usePersonalThings';
import { ChecklistsView } from './components/ChecklistsView';
import { ImportExportModal } from './components/ImportExportModal';
import { LendBorrowView } from './components/LendBorrowView';
import { QuickAddThingSheet } from './components/QuickAddThingSheet';
import { ThingDetailView } from './components/ThingDetailView';
import { ThingEditSheet } from './components/ThingEditSheet';
import { ThingsCatalogView } from './components/ThingsCatalogView';
import { ValueInsuranceView } from './components/ValueInsuranceView';
import { WarrantyView } from './components/WarrantyView';
import { WhereIsItBar } from './components/WhereIsItBar';
import type { PersonalThing } from './types';

type TabKey = 'things' | 'lend' | 'warranties' | 'checklists' | 'value';

const VALID_TABS: TabKey[] = ['things', 'lend', 'warranties', 'checklists', 'value'];

export default function PersonalThingsModule() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    things,
    lends,
    checklists,
    wishlist,
    attachmentMap,
    categories,
    knownLocations,
    warrantyBuckets,
    activeLends,
    overdueLends,
    dueMaintenance,
    valueSummary,
    hasVaultPassphrase,
    isVaultUnlocked,
    unlockSerialVault,
    lockSerialVault,
    handleCreateThing,
    handleUpdateThing,
    handleArchiveThing,
    handleRestoreThing,
    handleAddCategory,
    handleAddPhoto,
    handleRemovePhoto,
    handleSetInvoice,
    handleRemoveInvoice,
    handleDecryptSerial,
    handleCreateLend,
    handleMarkReturned,
    handleArchiveLend,
    handleAddMaintenanceTask,
    handleCompleteMaintenanceTask,
    handleRemoveMaintenanceTask,
    handleCreateChecklist,
    handleUpdateChecklist,
    handleToggleChecklistItem,
    handleResetChecklist,
    handleDuplicateChecklist,
    handleArchiveChecklist,
    handleAddStarterChecklists,
    handleCreateWishlistItem,
    handleArchiveWishlistItem,
    handleSendWishToShopping,
  } = usePersonalThings();

  const [activeTab, setActiveTab] = useState<TabKey>('things');
  const [selectedThingId, setSelectedThingId] = useState<string | null>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [editSheetOpen, setEditSheetOpen] = useState(false);
  const [editingThing, setEditingThing] = useState<PersonalThing | null>(null);
  const [ioModalOpen, setIoModalOpen] = useState(false);

  // Handle URL deep links (?action=add, ?tab=..., ?record=<id>)
  useEffect(() => {
    const action = searchParams.get('action');
    const tabParam = searchParams.get('tab');
    const recordParam = searchParams.get('record');

    if (tabParam && VALID_TABS.includes(tabParam as TabKey)) {
      setActiveTab(tabParam as TabKey);
      setSelectedThingId(null);
    }
    if (recordParam) {
      setSelectedThingId(recordParam);
      setActiveTab('things');
    }
    if (action === 'add') {
      setQuickAddOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const selectedThing = useMemo(
    () => (selectedThingId ? things.find((t) => t.id === selectedThingId) ?? null : null),
    [selectedThingId, things],
  );

  const openThingDetail = (thing: PersonalThing) => {
    setSelectedThingId(thing.id);
    setActiveTab('things');
  };

  const tabs: Array<{ key: TabKey; label: string; icon: React.ReactNode; badge?: number }> = [
    {
      key: 'things',
      label: 'Things',
      icon: <Backpack className="w-4 h-4" />,
      badge: valueSummary.totalItemCount || undefined,
    },
    {
      key: 'lend',
      label: 'Lend & Borrow',
      icon: <UserCheck className="w-4 h-4" />,
      badge: activeLends.length || undefined,
    },
    {
      key: 'warranties',
      label: 'Warranties',
      icon: <ShieldCheck className="w-4 h-4" />,
      badge: warrantyBuckets.expiringSoon.length || undefined,
    },
    {
      key: 'checklists',
      label: 'Checklists',
      icon: <ListChecks className="w-4 h-4" />,
    },
    {
      key: 'value',
      label: 'Value & Wishlist',
      icon: <Wallet className="w-4 h-4" />,
    },
  ];

  return (
    <ModuleShell
      moduleId="personal-things"
      actions={
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {isVaultUnlocked && (
            <button
              type="button"
              onClick={lockSerialVault}
              className="min-h-[40px] px-3 rounded-xl border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Lock serials</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIoModalOpen(true)}
            className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <ArrowDownUp className="w-3.5 h-3.5" />
            <span>Export / Import</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingThing(null);
              setEditSheetOpen(true);
            }}
            className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 hidden sm:inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Full form</span>
          </button>
          <button
            type="button"
            onClick={() => setQuickAddOpen(true)}
            className="min-h-[40px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Quick add</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Compact Overview Strip + Navigation Tabs (hidden when printing) */}
        <div className="print:hidden space-y-4">
          {/* At-a-glance status bar */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-300">
            <span>
              <strong className="font-semibold text-slate-900 dark:text-white">
                {valueSummary.totalItemCount}
              </strong>{' '}
              owned
            </span>
            <span>
              Value:{' '}
              <strong className="font-mono font-semibold text-slate-900 dark:text-white">
                {formatInr(valueSummary.totalValueInr)}
              </strong>
            </span>
            {overdueLends.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedThingId(null);
                  setActiveTab('lend');
                }}
                className="font-semibold text-rose-600 dark:text-rose-400 hover:underline"
              >
                {overdueLends.length} overdue {overdueLends.length === 1 ? 'lend' : 'lends'}
              </button>
            )}
            {warrantyBuckets.expiringSoon.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedThingId(null);
                  setActiveTab('warranties');
                }}
                className="font-semibold text-amber-700 dark:text-amber-400 hover:underline"
              >
                {warrantyBuckets.expiringSoon.length} warranty expiring ≤60d
              </button>
            )}
          </div>

          {/* Primary Segmented Navigation */}
          <nav
            aria-label="Personal Things sections"
            className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800"
          >
            {tabs.map((tab) => {
              const isActive = activeTab === tab.key && !selectedThing;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.key);
                    setSelectedThingId(null);
                  }}
                  className={`min-h-[44px] px-3.5 rounded-t-xl border-b-2 text-sm font-medium whitespace-nowrap inline-flex items-center gap-2 transition-colors ${
                    isActive
                      ? 'border-indigo-600 text-indigo-700 dark:text-indigo-300 bg-indigo-50/50 dark:bg-indigo-950/30'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && (
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                      ({tab.badge})
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Due Maintenance Reminders Banner (when tasks are overdue or due within 14 days) */}
          {dueMaintenance.length > 0 && !selectedThing && activeTab === 'things' && (
            <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                <Wrench className="w-4 h-4" />
                <span>
                  Maintenance due ({dueMaintenance.length})
                </span>
              </div>
              <div className="space-y-1.5">
                {dueMaintenance.slice(0, 3).map(({ thing, task, state }) => (
                  <div
                    key={`${thing.id}-${task.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => openThingDetail(thing)}
                      className="text-left text-slate-800 dark:text-slate-200 hover:underline"
                    >
                      <strong>{thing.name}</strong> — {task.title}{' '}
                      <span
                        className={
                          state === 'overdue'
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : 'text-amber-700 dark:text-amber-400'
                        }
                      >
                        ({state === 'overdue' ? 'overdue' : `due ${task.nextDueDate}`})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCompleteMaintenanceTask(thing.id, task.id)}
                      className="min-h-[34px] px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Done
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Active View */}
        {selectedThing ? (
          <ThingDetailView
            thing={selectedThing}
            lends={lends}
            attachmentMap={attachmentMap}
            hasVaultPassphrase={hasVaultPassphrase}
            isVaultUnlocked={isVaultUnlocked}
            onUnlockVault={unlockSerialVault}
            onDecryptSerial={handleDecryptSerial}
            onBack={() => setSelectedThingId(null)}
            onEdit={() => {
              setEditingThing(selectedThing);
              setEditSheetOpen(true);
            }}
            onArchive={() => {
              void handleArchiveThing(selectedThing);
              setSelectedThingId(null);
            }}
            onRestore={() => void handleRestoreThing(selectedThing)}
            onAddPhoto={handleAddPhoto}
            onRemovePhoto={handleRemovePhoto}
            onSetInvoice={handleSetInvoice}
            onRemoveInvoice={handleRemoveInvoice}
            onCreateLend={handleCreateLend}
            onMarkReturned={handleMarkReturned}
            onAddMaintenanceTask={handleAddMaintenanceTask}
            onCompleteMaintenanceTask={async (thingId, taskId, notes) => {
              await handleCompleteMaintenanceTask(thingId, taskId, notes);
            }}
            onRemoveMaintenanceTask={handleRemoveMaintenanceTask}
          />
        ) : activeTab === 'things' ? (
          <div className="space-y-4">
            <WhereIsItBar
              things={things}
              lends={lends}
              onSelectThing={openThingDetail}
            />
            <ThingsCatalogView
              things={things}
              attachmentMap={attachmentMap}
              categories={categories}
              knownLocations={knownLocations}
              onSelectThing={openThingDetail}
              onQuickAdd={() => setQuickAddOpen(true)}
              onRestoreThing={(t) => void handleRestoreThing(t)}
            />
          </div>
        ) : activeTab === 'lend' ? (
          <LendBorrowView
            things={things}
            lends={lends}
            onCreateLend={handleCreateLend}
            onMarkReturned={handleMarkReturned}
            onArchiveLend={handleArchiveLend}
            onOpenThing={openThingDetail}
          />
        ) : activeTab === 'warranties' ? (
          <WarrantyView buckets={warrantyBuckets} onOpenThing={openThingDetail} />
        ) : activeTab === 'checklists' ? (
          <ChecklistsView
            things={things}
            checklists={checklists}
            onCreateChecklist={handleCreateChecklist}
            onUpdateChecklist={handleUpdateChecklist}
            onToggleItem={handleToggleChecklistItem}
            onResetChecklist={handleResetChecklist}
            onDuplicateChecklist={handleDuplicateChecklist}
            onArchiveChecklist={handleArchiveChecklist}
            onAddStarterChecklists={handleAddStarterChecklists}
          />
        ) : (
          <ValueInsuranceView
            things={things}
            attachmentMap={attachmentMap}
            valueSummary={valueSummary}
            categories={categories}
            wishlist={wishlist}
            onOpenThing={openThingDetail}
            onCreateWishlist={handleCreateWishlistItem}
            onArchiveWishlist={handleArchiveWishlistItem}
            onSendWishToShopping={handleSendWishToShopping}
          />
        )}
      </div>

      {/* Modals & Sheets */}
      <QuickAddThingSheet
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
      />

      <ThingEditSheet
        open={editSheetOpen}
        editingThing={editingThing}
        categories={categories}
        knownLocations={knownLocations}
        hasVaultPassphrase={hasVaultPassphrase}
        isVaultUnlocked={isVaultUnlocked}
        onAddCategory={handleAddCategory}
        onSave={async (draft, options) => {
          if (options?.editingId) {
            await handleUpdateThing(options.editingId, draft, {
              passphrase: options.passphrase,
            });
          } else {
            const created = await handleCreateThing(draft, {
              passphrase: options?.passphrase,
              photoFiles: options?.photoFiles,
              invoiceFile: options?.invoiceFile,
            });
            setSelectedThingId(created.id);
          }
        }}
        onClose={() => {
          setEditSheetOpen(false);
          setEditingThing(null);
        }}
      />

      <ImportExportModal
        open={ioModalOpen}
        onClose={() => setIoModalOpen(false)}
      />
    </ModuleShell>
  );
}
