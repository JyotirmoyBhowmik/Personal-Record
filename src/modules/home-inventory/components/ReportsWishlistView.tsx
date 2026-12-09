import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Download,
  FileCheck2,
  Printer,
  ShieldAlert,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import {
  exportHomeInventoryCsv,
  formatInr,
  type HomeInsuranceValueSummary,
  type HomeWarrantyReport,
} from '../engine';
import type {
  HomeAttachment,
  HomeItem,
  HomeRoom,
  HomeWishlistDraft,
  HomeWishlistItem,
} from '../types';
import { HomeAttachmentThumb } from './HomeAttachmentThumb';

interface ReportsWishlistViewProps {
  rooms: HomeRoom[];
  items: HomeItem[];
  wishlists: HomeWishlistItem[];
  categories: string[];
  attachmentMap: Map<string, HomeAttachment>;
  insuranceSummary: HomeInsuranceValueSummary;
  warrantyReport: HomeWarrantyReport;
  onSelectItem: (itemId: string) => void;
  onOpenRoom: (roomId: string) => void;
  onCreateWishlist: (draft: HomeWishlistDraft) => Promise<void>;
  onArchiveWishlist: (id: string, name: string) => Promise<void>;
  onSendWishToShopping: (id: string, toWishlist?: boolean) => Promise<void>;
}

export const ReportsWishlistView: React.FC<ReportsWishlistViewProps> = ({
  rooms,
  items,
  wishlists,
  categories,
  attachmentMap,
  insuranceSummary,
  warrantyReport,
  onSelectItem,
  onOpenRoom,
  onCreateWishlist,
  onArchiveWishlist,
  onSendWishToShopping,
}) => {
  const usableRooms = useMemo(
    () => rooms.filter((r) => !r.archived && r.type !== 'kitchen-link'),
    [rooms],
  );
  const roomMap = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms]);
  const activeWishes = useMemo(() => wishlists.filter((w) => !w.archived), [wishlists]);

  const [wishRoomId, setWishRoomId] = useState(usableRooms[0]?.id ?? '');
  const [wishName, setWishName] = useState('');
  const [wishCategory, setWishCategory] = useState(categories[0] ?? 'Other');
  const [wishPrice, setWishPrice] = useState('');
  const [warrantyTab, setWarrantyTab] = useState<'expiring' | 'active' | 'expired'>('expiring');

  const handleDownloadCsv = () => {
    const csv = exportHomeInventoryCsv(items, rooms);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `home-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Full Home Inventory CSV downloaded');
  };

  const handleAddWish = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetRoomId = wishRoomId || usableRooms[0]?.id;
    if (!targetRoomId || !wishName.trim()) return;
    const price = wishPrice.trim() ? Number(wishPrice) : undefined;
    await onCreateWishlist({
      roomId: targetRoomId,
      name: wishName.trim(),
      category: wishCategory || 'Other',
      estimatedPrice: price && Number.isFinite(price) ? price : undefined,
      tags: [],
    });
    setWishName('');
    setWishPrice('');
  };

  const chartData = useMemo(
    () =>
      insuranceSummary.byRoom.map((r) => ({
        name: r.roomName.length > 14 ? `${r.roomName.slice(0, 13)}…` : r.roomName,
        value: r.totalValueInr,
        count: r.count,
      })),
    [insuranceSummary.byRoom],
  );

  const visibleWarranties =
    warrantyTab === 'expiring'
      ? warrantyReport.expiringSoon
      : warrantyTab === 'active'
        ? warrantyReport.active
        : warrantyReport.expired;

  const activeOwnedItems = useMemo(
    () => items.filter((i) => !i.archived && i.status !== 'Sold' && i.status !== 'Discarded'),
    [items],
  );

  return (
    <div className="space-y-6">
      {/* Top Export & Insurance Value Summary */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5 print:hidden">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Insurance Value Summary &amp; Reports
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Replacement valuation by room and category (INR), invoice coverage, and printable sheets.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="min-h-[40px] px-3.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Full CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[40px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Insurance Sheet</span>
            </button>
          </div>
        </div>

        {/* 4 Clean KPI Tiles */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Insured Asset Value</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {formatInr(insuranceSummary.totalValueInr)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Owned Items</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {insuranceSummary.totalItems}
              <span className="ml-1.5 text-xs font-normal text-slate-500">
                ({insuranceSummary.totalUnits} units)
              </span>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Missing Photos</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {insuranceSummary.missingPhoto.length}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Missing Invoices</div>
            <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {insuranceSummary.missingInvoice.length}
            </div>
          </div>
        </div>

        {/* Value by Room Chart + Category Breakdown */}
        {chartData.length > 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2">
            <div className="lg:col-span-7 space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Total Value by Room (INR)
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" opacity={0.2} />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} width={64} />
                    <Tooltip
                      formatter={(val) => [formatInr(Number(val) || 0), 'Value']}
                      contentStyle={{ fontSize: '12px', borderRadius: '8px' }}
                    />
                    <Bar dataKey="value" fill="#0d9488" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                By Room &amp; Category
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-56 overflow-y-auto">
                {insuranceSummary.byRoom.map((r) => (
                  <button
                    key={r.roomId}
                    type="button"
                    onClick={() => onOpenRoom(r.roomId)}
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left cursor-pointer"
                  >
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {r.roomName} ({r.count})
                    </span>
                    <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 shrink-0">
                      {formatInr(r.totalValueInr)}
                    </span>
                  </button>
                ))}
                {insuranceSummary.byCategory.slice(0, 6).map((c) => (
                  <div
                    key={c.category}
                    className="px-3 py-1.5 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/40"
                  >
                    <span className="text-slate-600 dark:text-slate-400 truncate">
                      {c.category} ({c.count})
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                      {formatInr(c.totalValueInr)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Warranty Report */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Warranty Report
            </h3>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setWarrantyTab('expiring')}
              className={`min-h-[32px] px-2.5 rounded-md font-medium cursor-pointer ${
                warrantyTab === 'expiring'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Expiring ≤60d ({warrantyReport.expiringSoon.length})
            </button>
            <button
              type="button"
              onClick={() => setWarrantyTab('active')}
              className={`min-h-[32px] px-2.5 rounded-md font-medium cursor-pointer ${
                warrantyTab === 'active'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Active ({warrantyReport.active.length})
            </button>
            <button
              type="button"
              onClick={() => setWarrantyTab('expired')}
              className={`min-h-[32px] px-2.5 rounded-md font-medium cursor-pointer ${
                warrantyTab === 'expired'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Expired ({warrantyReport.expired.length})
            </button>
          </div>
        </div>

        {visibleWarranties.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No items in this warranty category.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {visibleWarranties.map((entry) => (
              <button
                key={entry.item.id}
                type="button"
                onClick={() => onSelectItem(entry.item.id)}
                className="w-full py-2.5 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 px-2 rounded cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {entry.item.name}
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    {entry.roomName} · {entry.item.brand || entry.item.category}
                  </div>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                  <span
                    className={
                      entry.hasInvoice
                        ? 'inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400'
                    }
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    {entry.hasInvoice ? 'Bill attached' : 'No bill'}
                  </span>
                  <span
                    className={
                      entry.state === 'expired'
                        ? 'text-red-600 dark:text-red-400 font-semibold'
                        : entry.state === 'expiring'
                          ? 'text-amber-600 dark:text-amber-400 font-semibold'
                          : 'text-slate-700 dark:text-slate-300'
                    }
                  >
                    {entry.item.warrantyExpiry}
                    {entry.daysRemaining !== null
                      ? entry.daysRemaining < 0
                        ? ` (${Math.abs(entry.daysRemaining)}d ago)`
                        : ` (${entry.daysRemaining}d)`
                      : ''}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* All-Rooms Wishlist & Needed Items */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 print:hidden">
        <div className="flex items-center gap-2">
          <CheckSquare className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              All-Rooms Wishlist &amp; Needed Items
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Track things needed per room and push them to your Shopping list in one tap.
            </p>
          </div>
        </div>

        <form onSubmit={(e) => void handleAddWish(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <select
            value={wishRoomId || usableRooms[0]?.id || ''}
            onChange={(e) => setWishRoomId(e.target.value)}
            aria-label="Room for needed item"
            className="sm:col-span-3 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-xs"
          >
            {usableRooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={wishName}
            onChange={(e) => setWishName(e.target.value)}
            placeholder="Item needed (e.g. surge protector, lamp)"
            className="sm:col-span-4 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
          />
          <select
            value={wishCategory}
            onChange={(e) => setWishCategory(e.target.value)}
            aria-label="Category for needed item"
            className="sm:col-span-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs"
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
            className="sm:col-span-1 min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs font-mono"
          />
          <button
            type="submit"
            className="sm:col-span-2 min-h-[40px] rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
          >
            Add Need
          </button>
        </form>

        {activeWishes.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No needed items logged yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {activeWishes.map((w) => {
              const roomName = roomMap.get(w.roomId)?.name ?? 'Home';
              return (
                <div key={w.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {w.name}
                    </span>
                    <span className="ml-2 text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {roomName} · {w.category}
                      {w.estimatedPrice !== undefined ? ` · ${formatInr(w.estimatedPrice)}` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onSendWishToShopping(w.id, false)}
                      className="min-h-[34px] px-2.5 rounded-md border border-teal-300 dark:border-teal-800 text-teal-700 dark:text-teal-300 text-xs font-medium inline-flex items-center gap-1 hover:bg-teal-50 dark:hover:bg-teal-950/40 cursor-pointer"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>{w.addedToShoppingAt ? 'Add again' : 'Add to Shopping'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onArchiveWishlist(w.id, w.name)}
                      aria-label={`Remove ${w.name}`}
                      className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Printable Full Insurance Summary & Photo Sheet */}
      <div className="hidden print:block space-y-5">
        <div className="border-b border-slate-400 pb-3">
          <h1 className="text-xl font-bold text-black">Home Inventory — Insurance Asset Summary</h1>
          <p className="text-xs text-slate-700">
            Total Value: {formatInr(insuranceSummary.totalValueInr)} · {insuranceSummary.totalItems}{' '}
            items ({insuranceSummary.totalUnits} units) · Generated{' '}
            {new Date().toLocaleDateString('en-IN')}
          </p>
        </div>

        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b border-slate-300 text-left">
              <th className="py-1.5">Room</th>
              <th className="py-1.5 text-right">Items</th>
              <th className="py-1.5 text-right">Total Value (INR)</th>
            </tr>
          </thead>
          <tbody>
            {insuranceSummary.byRoom.map((r) => (
              <tr key={r.roomId} className="border-b border-slate-200">
                <td className="py-1">{r.roomName}</td>
                <td className="py-1 text-right font-mono">{r.count}</td>
                <td className="py-1 text-right font-mono">{formatInr(r.totalValueInr)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="grid grid-cols-2 gap-3">
          {activeOwnedItems.map((item) => {
            const room = roomMap.get(item.roomId);
            const thumb = item.photoIds[0] ? attachmentMap.get(item.photoIds[0]) : undefined;
            return (
              <div key={item.id} className="border border-slate-300 rounded p-2 break-inside-avoid">
                {thumb && (
                  <div className="h-24 w-full mb-1.5 overflow-hidden">
                    <HomeAttachmentThumb attachment={thumb} alt={item.name} />
                  </div>
                )}
                <div className="font-semibold text-xs text-black">{item.name}</div>
                <div className="text-[11px] text-slate-700">
                  {[room?.name, item.category, item.brand, item.model].filter(Boolean).join(' · ')}
                </div>
                <div className="text-[11px] font-mono text-slate-800 mt-0.5">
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
