import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckSquare,
  ClipboardCheck,
  ExternalLink,
  Network,
  Plus,
  Printer,
  RotateCcw,
  ShoppingCart,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  computeHomeWarrantyStatus,
  formatInr,
  type NetworkDeviceRow,
  type PowerLoadSummary,
  type RoomSummaryStat,
} from '../engine';
import type { NetworkTopologyGraph } from '../topology';
import {
  clearRoomAuditState,
  getRoomAuditState,
  saveRoomAuditState,
} from '../storage';
import type {
  HomeAttachment,
  HomeItem,
  HomeRoom,
  HomeWishlistDraft,
  HomeWishlistItem,
  RoomChecklistAuditState,
} from '../types';
import { HomeAttachmentThumb } from './HomeAttachmentThumb';
import { StudyNetworkPowerView } from './StudyNetworkPowerView';

interface RoomDetailWorkspaceProps {
  room: HomeRoom;
  items: HomeItem[];
  allItems: HomeItem[];
  stat: RoomSummaryStat;
  attachmentMap: Map<string, HomeAttachment>;
  wishlists: HomeWishlistItem[];
  categories: string[];
  wardrobeLocations: Array<{ location: string; count: number }>;
  networkTable: NetworkDeviceRow[];
  networkTopology: NetworkTopologyGraph;
  powerLoadSummary: PowerLoadSummary;
  onBack: () => void;
  onSelectItem: (itemId: string) => void;
  onQuickAdd: (roomId: string, zoneId?: string) => void;
  onFullAdd: (roomId: string, zoneId?: string) => void;
  onAddZone: (roomId: string, name: string) => Promise<void>;
  onRemoveZone: (roomId: string, zoneId: string) => Promise<void>;
  onCreateWishlist: (draft: HomeWishlistDraft) => Promise<void>;
  onArchiveWishlist: (id: string, name: string) => Promise<void>;
  onSendWishToShopping: (id: string) => Promise<void>;
}

export const RoomDetailWorkspace: React.FC<RoomDetailWorkspaceProps> = ({
  room,
  items,
  stat,
  attachmentMap,
  wishlists,
  categories,
  wardrobeLocations,
  networkTable,
  networkTopology,
  powerLoadSummary,
  onBack,
  onSelectItem,
  onQuickAdd,
  onFullAdd,
  onAddZone,
  onRemoveZone,
  onCreateWishlist,
  onArchiveWishlist,
  onSendWishToShopping,
}) => {
  const [selectedZoneId, setSelectedZoneId] = useState<string>('ALL');
  const [studySubTab, setStudySubTab] = useState<'items' | 'network' | 'power'>('items');
  const [auditMode, setAuditMode] = useState(false);
  const [auditState, setAuditState] = useState<RoomChecklistAuditState | null>(null);

  // Add zone inline
  const [addingZone, setAddingZone] = useState(false);
  const [newZoneName, setNewZoneName] = useState('');

  // Room wishlist inline add
  const [wishName, setWishName] = useState('');
  const [wishPrice, setWishPrice] = useState('');
  const [wishCategory, setWishCategory] = useState(categories[0] ?? 'Other');

  useEffect(() => {
    setSelectedZoneId('ALL');
    setStudySubTab('items');
    setAuditMode(false);
    void getRoomAuditState(room.id).then(setAuditState);
  }, [room.id]);

  const activeItems = useMemo(
    () => items.filter((i) => !i.archived && i.roomId === room.id),
    [items, room.id],
  );
  const filteredItems = useMemo(
    () =>
      selectedZoneId === 'ALL'
        ? activeItems
        : activeItems.filter((i) => (i.zoneId ?? '') === selectedZoneId),
    [activeItems, selectedZoneId],
  );
  const roomWishes = useMemo(
    () => wishlists.filter((w) => !w.archived && w.roomId === room.id),
    [wishlists, room.id],
  );

  const isStudyRoom = room.type === 'study';
  const isBedroom = room.type === 'bedroom';

  const handleAuditMark = async (itemId: string, status: 'found' | 'missing') => {
    const base: RoomChecklistAuditState = auditState ?? {
      roomId: room.id,
      startedAt: new Date().toISOString(),
      statuses: {},
    };
    const nextStatus = base.statuses[itemId] === status ? 'pending' : status;
    const next: RoomChecklistAuditState = {
      ...base,
      statuses: { ...base.statuses, [itemId]: nextStatus },
    };
    setAuditState(next);
    await saveRoomAuditState(next);
  };

  const handleResetAudit = async () => {
    setAuditState(null);
    await clearRoomAuditState(room.id);
  };

  const auditCounts = useMemo(() => {
    let found = 0;
    let missing = 0;
    for (const item of activeItems) {
      const st = auditState?.statuses[item.id];
      if (st === 'found') found += 1;
      else if (st === 'missing') missing += 1;
    }
    return { found, missing, pending: activeItems.length - found - missing };
  }, [activeItems, auditState]);

  const handleZoneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newZoneName.trim()) return;
    await onAddZone(room.id, newZoneName.trim());
    setNewZoneName('');
    setAddingZone(false);
  };

  const handleWishSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wishName.trim()) return;
    const price = wishPrice.trim() ? Number(wishPrice) : undefined;
    await onCreateWishlist({
      roomId: room.id,
      name: wishName.trim(),
      category: wishCategory || 'Other',
      estimatedPrice: price && Number.isFinite(price) ? price : undefined,
      tags: [],
    });
    setWishName('');
    setWishPrice('');
  };

  const zoneMap = new Map(room.zones.map((z) => [z.id, z.name]));

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div className="flex items-start gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to all rooms"
            className="mt-0.5 inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
              {room.name}
            </h2>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {[
                room.floor,
                `${stat.itemCount} ${stat.itemCount === 1 ? 'item' : 'items'}`,
                formatInr(stat.totalValueInr),
                stat.attentionCount > 0 ? `${stat.attentionCount} attention` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAuditMode((v) => !v)}
            className={`min-h-[40px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              auditMode
                ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-200'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{auditMode ? 'Exit Audit' : 'Checklist Audit'}</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Print Sheet</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onQuickAdd(room.id, selectedZoneId === 'ALL' ? undefined : selectedZoneId)
            }
            className="min-h-[40px] px-3 rounded-lg border border-teal-600 text-teal-700 dark:text-teal-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Quick Add</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onFullAdd(room.id, selectedZoneId === 'ALL' ? undefined : selectedZoneId)
            }
            className="min-h-[40px] px-3.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Detailed Item</span>
          </button>
        </div>
      </div>

      {/* Bedroom Wardrobe Integration Link */}
      {isBedroom && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs print:hidden">
          <div className="min-w-0">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              Wardrobe &amp; Almirah Locations:
            </span>{' '}
            <span className="text-slate-600 dark:text-slate-400">
              {wardrobeLocations.length > 0
                ? wardrobeLocations
                    .slice(0, 4)
                    .map((w) => `${w.location} (${w.count})`)
                    .join(' · ')
                : 'No almirah locations logged in Wardrobe yet'}
            </span>
          </div>
          <Link
            to="/personal/wardrobe"
            className="inline-flex items-center gap-1 font-semibold text-teal-700 dark:text-teal-400 hover:underline whitespace-nowrap"
          >
            <span>Open Wardrobe</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}

      {/* Study Room Sub-Tabs (Items | Network Table & Diagram | Power & UPS) */}
      {isStudyRoom && (
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit print:hidden">
          <button
            type="button"
            onClick={() => setStudySubTab('items')}
            className={`min-h-[36px] px-3 rounded-md text-xs font-medium cursor-pointer ${
              studySubTab === 'items'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Room Items ({activeItems.length})
          </button>
          <button
            type="button"
            onClick={() => setStudySubTab('network')}
            className={`min-h-[36px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              studySubTab === 'network'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            <span>Network &amp; Diagram</span>
          </button>
          <button
            type="button"
            onClick={() => setStudySubTab('power')}
            className={`min-h-[36px] px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              studySubTab === 'power'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Power &amp; UPS</span>
          </button>
        </div>
      )}

      {/* Study Network or Power specialized view */}
      {isStudyRoom && studySubTab !== 'items' ? (
        <div className="print:hidden">
          <StudyNetworkPowerView
            mode={studySubTab}
            networkTable={networkTable}
            topology={networkTopology}
            powerLoad={powerLoadSummary}
            onSelectItem={onSelectItem}
            onAddDevice={() => onFullAdd(room.id)}
          />
        </div>
      ) : (
        <>
          {/* Zones Filter Bar + Add Zone */}
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
              <button
                type="button"
                onClick={() => setSelectedZoneId('ALL')}
                className={`min-h-[34px] px-3 rounded-md text-xs font-medium cursor-pointer ${
                  selectedZoneId === 'ALL'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All zones ({activeItems.length})
              </button>
              {room.zones.map((z) => {
                const count = activeItems.filter((i) => i.zoneId === z.id).length;
                return (
                  <div key={z.id} className="inline-flex items-center">
                    <button
                      type="button"
                      onClick={() => setSelectedZoneId(z.id)}
                      className={`min-h-[34px] px-3 rounded-md text-xs font-medium cursor-pointer ${
                        selectedZoneId === z.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {z.name} ({count})
                    </button>
                    {selectedZoneId === z.id && (
                      <button
                        type="button"
                        onClick={() => {
                          void onRemoveZone(room.id, z.id);
                          setSelectedZoneId('ALL');
                        }}
                        aria-label={`Remove zone ${z.name}`}
                        className="ml-0.5 p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {addingZone ? (
              <form onSubmit={(e) => void handleZoneSubmit(e)} className="flex items-center gap-1.5">
                <input
                  type="text"
                  autoFocus
                  value={newZoneName}
                  onChange={(e) => setNewZoneName(e.target.value)}
                  placeholder="Zone name (e.g. Left shelf)"
                  className="min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs"
                />
                <button
                  type="submit"
                  className="min-h-[36px] px-3 rounded-lg bg-teal-600 text-white text-xs font-medium cursor-pointer"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setAddingZone(false)}
                  className="min-h-[36px] px-2 text-xs text-slate-500 cursor-pointer"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setAddingZone(true)}
                className="min-h-[36px] px-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-teal-500 cursor-pointer"
              >
                + Add Zone
              </button>
            )}
          </div>

          {/* Inventory Audit Mode Banner */}
          {auditMode && (
            <div className="rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/70 dark:bg-teal-950/30 p-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div className="space-y-0.5">
                <div className="text-sm font-semibold text-teal-900 dark:text-teal-200">
                  Room Inventory Checklist Audit
                </div>
                <div className="text-xs font-mono tabular-nums text-teal-800 dark:text-teal-300">
                  {auditCounts.found} found · {auditCounts.missing} missing · {auditCounts.pending}{' '}
                  unchecked
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleResetAudit()}
                className="min-h-[36px] px-3 rounded-lg border border-teal-300 dark:border-teal-800 text-xs font-medium text-teal-800 dark:text-teal-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Audit</span>
              </button>
            </div>
          )}

          {/* Items Grid / Audit List */}
          <div className="print:hidden">
            {filteredItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-2.5">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  No items in {selectedZoneId === 'ALL' ? room.name : zoneMap.get(selectedZoneId)} yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Start cataloging furniture, electronics, or equipment in this room.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    onQuickAdd(room.id, selectedZoneId === 'ALL' ? undefined : selectedZoneId)
                  }
                  className="min-h-[40px] px-4 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer"
                >
                  + Add First Item
                </button>
              </div>
            ) : auditMode ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                {filteredItems.map((item) => {
                  const st = auditState?.statuses[item.id] ?? 'pending';
                  return (
                    <div
                      key={item.id}
                      className="p-3.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {item.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {[
                            item.zoneId ? zoneMap.get(item.zoneId) : 'Whole room',
                            item.category,
                            `Qty ${item.quantity}`,
                          ].join(' · ')}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleAuditMark(item.id, 'found')}
                          className={`min-h-[44px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                            st === 'found'
                              ? 'bg-emerald-600 text-white'
                              : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <Check className="w-4 h-4" />
                          <span>Found</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAuditMark(item.id, 'missing')}
                          className={`min-h-[44px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                            st === 'missing'
                              ? 'bg-red-600 text-white'
                              : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <AlertTriangle className="w-4 h-4" />
                          <span>Missing</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {filteredItems.map((item) => {
                  const thumb = item.photoIds[0] ? attachmentMap.get(item.photoIds[0]) : undefined;
                  const w = computeHomeWarrantyStatus(item.warrantyExpiry);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectItem(item.id)}
                      className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden hover:border-teal-500/60 transition-colors cursor-pointer flex flex-col"
                    >
                      <div className="h-36 w-full bg-slate-100 dark:bg-slate-800/60 overflow-hidden">
                        <HomeAttachmentThumb attachment={thumb} alt={item.name} />
                      </div>
                      <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                            {[
                              item.zoneId ? zoneMap.get(item.zoneId) : null,
                              item.brand || item.category,
                              item.itDetails?.network?.lanIp || item.itDetails?.deviceType,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs font-mono tabular-nums">
                          <span className="text-slate-800 dark:text-slate-200 font-medium">
                            {item.purchasePrice !== undefined
                              ? formatInr(item.purchasePrice * Math.max(1, item.quantity))
                              : `Qty ${item.quantity}`}
                          </span>
                          <span
                            className={
                              item.status === 'Needs repair'
                                ? 'text-red-600 dark:text-red-400'
                                : item.status === 'Replace soon' || w.state === 'expiring'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-500 dark:text-slate-400'
                            }
                          >
                            {w.state === 'expiring' && w.daysRemaining !== null
                              ? `Warranty ${w.daysRemaining}d`
                              : item.status}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Room Wishlist & Needed Items */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 print:hidden">
            <div className="flex items-center gap-2">
              <CheckSquare className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Needed &amp; Wishlist for {room.name}
              </h3>
            </div>

            <form
              onSubmit={(e) => void handleWishSubmit(e)}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2"
            >
              <input
                type="text"
                value={wishName}
                onChange={(e) => setWishName(e.target.value)}
                placeholder={`Need: e.g. blackout curtains for ${room.name}`}
                className="sm:col-span-5 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
              <select
                value={wishCategory}
                onChange={(e) => setWishCategory(e.target.value)}
                className="sm:col-span-3 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="0"
                value={wishPrice}
                onChange={(e) => setWishPrice(e.target.value)}
                placeholder="Est. INR"
                className="sm:col-span-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs font-mono"
              />
              <button
                type="submit"
                className="sm:col-span-2 min-h-[40px] rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
              >
                Add Need
              </button>
            </form>

            {roomWishes.length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {roomWishes.map((w) => (
                  <div
                    key={w.id}
                    className="py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {w.name}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 ml-2 font-mono tabular-nums">
                        {w.category}
                        {w.estimatedPrice !== undefined ? ` · ${formatInr(w.estimatedPrice)}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void onSendWishToShopping(w.id)}
                        className="min-h-[34px] px-2.5 rounded-md border border-teal-300 dark:border-teal-800 text-teal-700 dark:text-teal-300 text-xs font-medium inline-flex items-center gap-1 hover:bg-teal-50 dark:hover:bg-teal-950/50 cursor-pointer"
                      >
                        <ShoppingCart className="w-3.5 h-3.5" />
                        <span>{w.addedToShoppingAt ? 'Add again' : 'Add to Shopping'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onArchiveWishlist(w.id, w.name)}
                        aria-label={`Remove ${w.name}`}
                        className="text-slate-400 hover:text-red-500 p-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* Per-Room Printable Photo Sheet */}
      <div className="hidden print:block space-y-4">
        <div className="border-b border-slate-300 pb-2">
          <h1 className="text-xl font-bold text-black">
            Home Inventory — {room.name}
            {room.floor ? ` (${room.floor})` : ''}
          </h1>
          <p className="text-xs text-slate-600">
            {activeItems.length} items · Total Value {formatInr(stat.totalValueInr)} · Printed{' '}
            {new Date().toLocaleDateString('en-IN')}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          {activeItems.map((item) => {
            const thumb = item.photoIds[0] ? attachmentMap.get(item.photoIds[0]) : undefined;
            return (
              <div key={item.id} className="border border-slate-300 rounded p-2.5 break-inside-avoid">
                {thumb && (
                  <div className="h-28 w-full mb-2 overflow-hidden">
                    <HomeAttachmentThumb attachment={thumb} alt={item.name} />
                  </div>
                )}
                <div className="font-semibold text-sm text-black">{item.name}</div>
                <div className="text-xs text-slate-700">
                  {[
                    item.zoneId ? zoneMap.get(item.zoneId) : 'Whole room',
                    item.category,
                    item.brand,
                    item.model,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                <div className="text-xs font-mono text-slate-800 mt-1">
                  Qty {item.quantity} ·{' '}
                  {item.purchasePrice !== undefined
                    ? formatInr(item.purchasePrice * Math.max(1, item.quantity))
                    : 'No price'}
                  {item.serialNumber ? ` · SN: ${item.serialNumber}` : ''}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
