import React, { useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { computeHomeWarrantyStatus, filterHomeItems, formatInr } from '../engine';
import {
  HOME_ITEM_STATUSES,
  type HomeAttachment,
  type HomeItem,
  type HomeItemStatus,
  type HomeRoom,
} from '../types';
import { HomeAttachmentThumb } from './HomeAttachmentThumb';

interface AllItemsViewProps {
  items: HomeItem[];
  rooms: HomeRoom[];
  categories: string[];
  attachmentMap: Map<string, HomeAttachment>;
  onSelectItem: (itemId: string) => void;
  onQuickAdd: () => void;
  onFullAdd: () => void;
}

export const AllItemsView: React.FC<AllItemsViewProps> = ({
  items,
  rooms,
  categories,
  attachmentMap,
  onSelectItem,
  onQuickAdd,
  onFullAdd,
}) => {
  const [query, setQuery] = useState('');
  const [roomId, setRoomId] = useState('ALL');
  const [category, setCategory] = useState('ALL');
  const [status, setStatus] = useState<HomeItemStatus | 'ALL'>('ALL');
  const [warrantySoonOnly, setWarrantySoonOnly] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);

  const usableRooms = useMemo(
    () => rooms.filter((r) => !r.archived && r.type !== 'kitchen-link'),
    [rooms],
  );
  const roomMap = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms]);

  const filtered = useMemo(
    () =>
      filterHomeItems(items, rooms, {
        query,
        roomId,
        category,
        status,
        warrantySoonOnly,
        includeArchived,
      }),
    [items, rooms, query, roomId, category, status, warrantySoonOnly, includeArchived],
  );

  const filteredValue = useMemo(
    () =>
      filtered.reduce((sum, i) => {
        if (i.archived || i.status === 'Sold' || i.status === 'Discarded') return sum;
        const p = typeof i.purchasePrice === 'number' && Number.isFinite(i.purchasePrice) ? i.purchasePrice : 0;
        return sum + p * Math.max(1, i.quantity || 1);
      }, 0),
    [filtered],
  );

  const hasFilters =
    query.trim() !== '' ||
    roomId !== 'ALL' ||
    category !== 'ALL' ||
    status !== 'ALL' ||
    warrantySoonOnly ||
    includeArchived;

  return (
    <div className="space-y-4">
      {/* Search & Filters */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, room, serial, brand, IP, MAC, hostname..."
              aria-label="Search all home items"
              className="w-full min-h-[42px] pl-9 pr-8 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onQuickAdd}
            className="min-h-[42px] px-3 rounded-lg border border-teal-600 text-teal-700 dark:text-teal-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Quick Add</span>
          </button>

          <button
            type="button"
            onClick={onFullAdd}
            className="min-h-[42px] px-3.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Detailed Item</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2 items-center">
          <select
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            aria-label="Filter by room"
            className="min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All rooms</option>
            {usableRooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Filter by category"
            className="min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as HomeItemStatus | 'ALL')}
            aria-label="Filter by status"
            className="min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All statuses</option>
            {HOME_ITEM_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <label className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={warrantySoonOnly}
              onChange={(e) => setWarrantySoonOnly(e.target.checked)}
              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
            />
            <span>Warranty ≤60d</span>
          </label>

          <label className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
            />
            <span>Show archived</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums pt-1 border-t border-slate-100 dark:border-slate-800">
          <span>
            {filtered.length} {filtered.length === 1 ? 'item' : 'items'} · Value{' '}
            {formatInr(filteredValue)}
          </span>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setRoomId('ALL');
                setCategory('ALL');
                setStatus('ALL');
                setWarrantySoonOnly(false);
                setIncludeArchived(false);
              }}
              className="font-sans font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
            >
              Reset filters
            </button>
          )}
        </div>
      </div>

      {/* Results List */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-2">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            No matching items found
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Adjust your filters or add an item to any room.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {filtered.map((item) => {
            const room = roomMap.get(item.roomId);
            const zone = room?.zones.find((z) => z.id === item.zoneId);
            const thumb = item.photoIds[0] ? attachmentMap.get(item.photoIds[0]) : undefined;
            const w = computeHomeWarrantyStatus(item.warrantyExpiry);
            const total =
              typeof item.purchasePrice === 'number'
                ? item.purchasePrice * Math.max(1, item.quantity || 1)
                : undefined;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem(item.id)}
                className="w-full text-left p-3.5 flex items-center gap-3.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
              >
                <div className="h-14 w-16 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0">
                  <HomeAttachmentThumb attachment={thumb} alt={item.name} />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.name}
                    </span>
                    {item.archived && (
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        (Archived)
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                    {[
                      room?.name ?? 'Unassigned',
                      zone?.name,
                      item.category,
                      item.brand,
                      item.itDetails?.network?.lanIp,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>

                <div className="text-right shrink-0 space-y-0.5 font-mono tabular-nums">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {total !== undefined ? formatInr(total) : `Qty ${item.quantity}`}
                  </div>
                  <div
                    className={`text-[11px] ${
                      item.status === 'Needs repair'
                        ? 'text-red-600 dark:text-red-400 font-medium'
                        : item.status === 'Replace soon' || w.state === 'expiring'
                          ? 'text-amber-600 dark:text-amber-400 font-medium'
                          : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {w.state === 'expiring' && w.daysRemaining !== null
                      ? `Warranty ${w.daysRemaining}d`
                      : item.status}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
