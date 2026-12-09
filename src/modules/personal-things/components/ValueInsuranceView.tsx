import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  FileText,
  ImageOff,
  Plus,
  Printer,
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
  exportInsuranceCsv,
  formatInr,
  type PersonalThingsValueSummary,
} from '../engine';
import type {
  PersonalThing,
  PersonalThingAttachment,
  PersonalThingWishlistDraft,
  PersonalThingWishlistItem,
} from '../types';
import { AttachmentThumb } from './AttachmentThumb';

interface ValueInsuranceViewProps {
  things: PersonalThing[];
  attachmentMap: Map<string, PersonalThingAttachment>;
  valueSummary: PersonalThingsValueSummary;
  categories: string[];
  wishlist: PersonalThingWishlistItem[];
  onOpenThing: (thing: PersonalThing) => void;
  onCreateWishlist: (draft: PersonalThingWishlistDraft) => Promise<unknown>;
  onArchiveWishlist: (id: string, name: string) => Promise<void>;
  onSendWishToShopping: (wishId: string, name: string) => Promise<unknown>;
}

export const ValueInsuranceView: React.FC<ValueInsuranceViewProps> = ({
  things,
  attachmentMap,
  valueSummary,
  categories,
  wishlist,
  onOpenThing,
  onCreateWishlist,
  onArchiveWishlist,
  onSendWishToShopping,
}) => {
  const [wishName, setWishName] = useState('');
  const [wishCategory, setWishCategory] = useState('Gadgets');
  const [wishBrand, setWishBrand] = useState('');
  const [wishPrice, setWishPrice] = useState('');
  const [wishNotes, setWishNotes] = useState('');

  const activeWishlist = useMemo(() => wishlist.filter((w) => !w.archived), [wishlist]);
  const printableThings = useMemo(
    () =>
      things
        .filter((t) => !t.archived && t.status !== 'Borrowed')
        .sort((a, b) => (b.purchasePrice ?? 0) - (a.purchasePrice ?? 0)),
    [things],
  );

  const chartData = useMemo(
    () =>
      valueSummary.byCategory
        .filter((c) => c.totalValueInr > 0)
        .slice(0, 8)
        .map((c) => ({
          name: c.category.length > 14 ? `${c.category.slice(0, 12)}…` : c.category,
          fullCategory: c.category,
          value: c.totalValueInr,
        })),
    [valueSummary.byCategory],
  );

  const handleExportCsv = () => {
    const csv = exportInsuranceCsv(things);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `personal-things-insurance-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('Exported insurance-ready CSV');
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const handleAddWish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wishName.trim()) return;
    try {
      const priceNum = wishPrice.trim() ? Number(wishPrice) : undefined;
      await onCreateWishlist({
        name: wishName.trim(),
        category: wishCategory,
        brand: wishBrand.trim() || undefined,
        targetPrice:
          priceNum !== undefined && Number.isFinite(priceNum) && priceNum >= 0
            ? priceNum
            : undefined,
        notes: wishNotes.trim() || undefined,
      });
      setWishName('');
      setWishBrand('');
      setWishPrice('');
      setWishNotes('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add wishlist item.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Screen UI (hidden when printing) */}
      <div className="space-y-6 print:hidden">
        {/* Top Value & Insurance Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Value Summary &amp; Insurance Export
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Total owned value in INR, documentation completeness, CSV export, and printable photo catalog.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Insurance CSV</span>
            </button>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center gap-2"
            >
              <Printer className="w-4 h-4" />
              <span>Printable PDF with photos</span>
            </button>
          </div>
        </div>

        {/* Summary Metrics Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Insured Value
            </p>
            <p className="text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1">
              {formatInr(valueSummary.totalValueInr)}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Across {valueSummary.valuedItemCount} priced of {valueSummary.totalItemCount} owned items
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Missing Photo
            </p>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
              {valueSummary.missingPhoto.length}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Attach photos for faster claims &amp; verification
            </p>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Missing Invoice
            </p>
            <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
              {valueSummary.missingInvoice.length}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Attach PDF bills or receipts for warranty proof
            </p>
          </div>
        </div>

        {/* Category Breakdown Chart + Table */}
        {valueSummary.byCategory.length > 0 && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {chartData.length > 0 && (
              <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
                  Value by Category (INR)
                </h3>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 6, right: 8, left: 4, bottom: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11 }}
                        angle={-20}
                        textAnchor="end"
                        height={50}
                      />
                      <YAxis
                        tick={{ fontSize: 11 }}
                        tickFormatter={(v) => `₹${Math.round(Number(v) / 1000)}k`}
                      />
                      <Tooltip
                        formatter={(val) => [formatInr(Number(val)), 'Total Value']}
                        labelFormatter={(_, payload) =>
                          String(payload?.[0]?.payload?.fullCategory ?? '')
                        }
                      />
                      <Bar dataKey="value" fill="#4f46e5" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            <div
              className={`${
                chartData.length > 0 ? 'lg:col-span-5' : 'lg:col-span-12'
              } rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4`}
            >
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
                Category Breakdown
              </h3>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {valueSummary.byCategory.map((row) => (
                  <li key={row.category} className="py-2 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {row.category}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {row.count} {row.count === 1 ? 'item' : 'items'}
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white shrink-0">
                      {formatInr(row.totalValueInr)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* Improve Your Records: Missing Photo or Invoice */}
        {valueSummary.missingPhotoOrInvoice.length > 0 && (
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Improve your records ({valueSummary.missingPhotoOrInvoice.length} missing photo or invoice)
              </h3>
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
              {valueSummary.missingPhotoOrInvoice.map((thing) => {
                const noPhoto = thing.photoIds.length === 0;
                const noInvoice = !thing.invoiceAttachmentId;
                return (
                  <li key={thing.id} className="py-2.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenThing(thing)}
                      className="text-left min-w-0 flex-1"
                    >
                      <p className="text-sm font-medium text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 truncate">
                        {thing.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {thing.category} · {thing.currentLocation}
                        {typeof thing.purchasePrice === 'number' && thing.purchasePrice > 0
                          ? ` · ${formatInr(thing.purchasePrice)}`
                          : ''}
                      </p>
                    </button>
                    <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400 shrink-0">
                      {noPhoto && (
                        <span className="inline-flex items-center gap-1">
                          <ImageOff className="w-3.5 h-3.5" /> No photo
                        </span>
                      )}
                      {noInvoice && (
                        <span className="inline-flex items-center gap-1">
                          <FileText className="w-3.5 h-3.5" /> No invoice
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Wishlist Section with Add to Shopping */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Personal Things Wishlist
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Track gadgets, tools, or accessories you plan to buy and send them directly to Shopping.
            </p>
          </div>

          <form onSubmit={handleAddWish} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              type="text"
              required
              value={wishName}
              onChange={(e) => setWishName(e.target.value)}
              placeholder="Item to buy (e.g. GaN 100W charger, Tile tracker)"
              className="sm:col-span-4 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
            <select
              value={wishCategory}
              onChange={(e) => setWishCategory(e.target.value)}
              className="sm:col-span-2 min-h-[44px] px-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            >
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={wishBrand}
              onChange={(e) => setWishBrand(e.target.value)}
              placeholder="Brand (opt.)"
              className="sm:col-span-2 min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
            <input
              type="number"
              min={0}
              value={wishPrice}
              onChange={(e) => setWishPrice(e.target.value)}
              placeholder="Target ₹"
              className="sm:col-span-2 min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
            <button
              type="submit"
              className="sm:col-span-2 min-h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Add
            </button>
          </form>

          {activeWishlist.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No wishlist items yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {activeWishlist.map((wish) => (
                <li
                  key={wish.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {wish.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {[
                        wish.category,
                        wish.brand,
                        typeof wish.targetPrice === 'number' && wish.targetPrice > 0
                          ? formatInr(wish.targetPrice)
                          : undefined,
                        wish.addedToShoppingAt ? 'Sent to Shopping' : undefined,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onSendWishToShopping(wish.id, wish.name)}
                      className="min-h-[40px] px-3.5 rounded-xl border border-indigo-600 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      <span>Add to Shopping</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onArchiveWishlist(wish.id, wish.name)}
                      aria-label={`Remove ${wish.name}`}
                      className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-rose-600 flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Dedicated Printable PDF Catalog with Photos (visible only in print media) */}
      <div className="hidden print:block space-y-4 text-black">
        <div className="border-b-2 border-black pb-3">
          <h1 className="text-2xl font-bold">Personal Things — Insurance &amp; Asset Inventory</h1>
          <p className="text-xs mt-1">
            Generated {new Date().toLocaleDateString('en-IN')} · Total Items: {printableThings.length} ·
            Total Purchase Value: {formatInr(valueSummary.totalValueInr)}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          {printableThings.map((thing) => {
            const cover = thing.photoIds[0] ? attachmentMap.get(thing.photoIds[0]) : undefined;
            return (
              <div
                key={thing.id}
                className="border border-slate-400 rounded-lg p-3 break-inside-avoid flex gap-3"
              >
                <div className="w-24 h-24 shrink-0 border border-slate-300 overflow-hidden">
                  <AttachmentThumb attachment={cover} alt={thing.name} />
                </div>
                <div className="text-xs space-y-0.5 min-w-0 flex-1">
                  <p className="font-bold text-sm">{thing.name}</p>
                  <p>
                    {thing.category}
                    {thing.brand ? ` · ${thing.brand}` : ''}
                    {thing.model ? ` ${thing.model}` : ''}
                  </p>
                  <p>Location: {thing.currentLocation}</p>
                  <p>
                    Serial:{' '}
                    {thing.serialSensitive
                      ? '[Encrypted]'
                      : thing.serialNumber || '—'}
                  </p>
                  <p>
                    Purchase:{' '}
                    {typeof thing.purchasePrice === 'number' && thing.purchasePrice > 0
                      ? formatInr(thing.purchasePrice)
                      : '—'}
                    {thing.purchaseDate ? ` on ${thing.purchaseDate}` : ''}
                  </p>
                  <p>
                    Warranty: {thing.warrantyExpiry || '—'} · Invoice:{' '}
                    {thing.invoiceAttachmentId ? 'Attached' : 'None'}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
