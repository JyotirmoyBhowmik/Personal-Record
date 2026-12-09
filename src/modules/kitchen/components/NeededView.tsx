import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Flame,
  PackagePlus,
  Printer,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
} from 'lucide-react';
import { Button, Card } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';
import { normalizeItemNameKey } from '../../shopping/engine';
import {
  formatQty,
  groupNeededByCategory,
  type KitchenStatusCounts,
  type LpgEstimate,
  type NeededKitchenEntry,
} from '../engine';
import type { PendingRestockTrip } from '../storage';
import type { KitchenItem, KitchenLogReason, KitchenStatus } from '../types';
import { KitchenItemRow } from './KitchenItemRow';
import { KitchenStatusChip } from './KitchenStatusChip';

interface NeededViewProps {
  totalItemCount: number;
  neededEntries: NeededKitchenEntry[];
  statusCounts: KitchenStatusCounts;
  activeShoppingKeys: Set<string>;
  pendingRestockTrips: PendingRestockTrip[];
  lpgEstimate: LpgEstimate;
  initialStatusFilter?: KitchenStatus | 'all';
  onAddAllToShopping: (items: KitchenItem[]) => void;
  onAddOneToShopping: (item: KitchenItem) => void;
  onAdjust: (item: KitchenItem, delta: number, reason: KitchenLogReason) => void;
  onUsedUp: (item: KitchenItem, reason?: 'used' | 'wasted' | 'expired') => void;
  onEdit: (item: KitchenItem) => void;
  onOpenQuickAdd: () => void;
  onOpenStarterPack: () => void;
  onOpenRestock: (trip: PendingRestockTrip) => void;
  onDismissRestock: (tripId: string) => void;
  onOpenLpgTab: () => void;
}

export const NeededView: React.FC<NeededViewProps> = ({
  totalItemCount,
  neededEntries,
  statusCounts,
  activeShoppingKeys,
  pendingRestockTrips,
  lpgEstimate,
  initialStatusFilter = 'all',
  onAddAllToShopping,
  onAddOneToShopping,
  onAdjust,
  onUsedUp,
  onEdit,
  onOpenQuickAdd,
  onOpenStarterPack,
  onOpenRestock,
  onDismissRestock,
  onOpenLpgTab,
}) => {
  const [statusFilter, setStatusFilter] = useState<KitchenStatus | 'all'>(initialStatusFilter);

  const visibleEntries = useMemo(() => {
    if (statusFilter === 'all') return neededEntries;
    return neededEntries.filter((e) => e.statusInfo.status === statusFilter);
  }, [neededEntries, statusFilter]);

  const grouped = useMemo(() => groupNeededByCategory(visibleEntries), [visibleEntries]);

  const unqueuedCount = useMemo(
    () =>
      visibleEntries.filter((e) => !activeShoppingKeys.has(normalizeItemNameKey(e.item.name))).length,
    [visibleEntries, activeShoppingKeys],
  );

  const latestRestockTrip = pendingRestockTrips[0];

  return (
    <div className="space-y-5">
      {/* Bulk restock banner after completed Shopping trip */}
      {latestRestockTrip && (
        <Card className="no-print p-4 border-emerald-500/35 bg-emerald-500/5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <ShoppingBag className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">
                  Completed shopping trip: {latestRestockTrip.trip.listName}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {latestRestockTrip.matches.length} kitchen{' '}
                  {latestRestockTrip.matches.length === 1 ? 'item matches' : 'items match'} your inventory (
                  {latestRestockTrip.matches
                    .slice(0, 3)
                    .map((m) => m.kitchenItem.name)
                    .join(', ')}
                  {latestRestockTrip.matches.length > 3 ? '…' : ''}). Add these quantities?
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button size="sm" onClick={() => onOpenRestock(latestRestockTrip)}>
                <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                Review &amp; Restock
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => onDismissRestock(latestRestockTrip.trip.id)}
              >
                Dismiss
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* LPG due banner if cylinder due within 7 days or overdue */}
      {(lpgEstimate.status === 'due-soon' || lpgEstimate.status === 'overdue') && (
        <Card className="no-print p-4 border-amber-500/40 bg-amber-500/5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <Flame className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-foreground">
                  {lpgEstimate.status === 'overdue'
                    ? `LPG cylinder overdue by ${Math.abs(lpgEstimate.daysUntilDue ?? 0)} days`
                    : `LPG cylinder due for rebook in ${lpgEstimate.daysUntilDue} days`}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Expected cycle: {lpgEstimate.expectedDurationDays} days · Target date {lpgEstimate.nextDueDate}
                </p>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={onOpenLpgTab}>
              Open LPG Tracker
            </Button>
          </div>
        </Card>
      )}

      {/* Action & Filter Bar */}
      <div className="no-print flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* Interactive status filter buttons */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter needed items by status">
          {(
            [
              { id: 'all', label: `All Needed (${statusCounts.needed})` },
              { id: 'Out', label: `Out (${statusCounts.out})` },
              { id: 'Low', label: `Low (${statusCounts.low})` },
              { id: 'Expiring', label: `Expiring (${statusCounts.expiring})` },
              { id: 'Expired', label: `Expired (${statusCounts.expired})` },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setStatusFilter(opt.id)}
              aria-pressed={statusFilter === opt.id}
              className={cn(
                'min-h-[38px] rounded-md border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                statusFilter === opt.id
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground hover:bg-muted/60',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Primary actions */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {visibleEntries.length > 0 && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.print()}
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Print Needed List</span>
              </Button>
              <Button
                size="sm"
                onClick={() => onAddAllToShopping(visibleEntries.map((e) => e.item))}
              >
                <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  Add all to Shopping
                  {unqueuedCount > 0 ? ` (${unqueuedCount})` : ''}
                </span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Empty states */}
      {totalItemCount === 0 ? (
        <Card className="no-print p-6 sm:p-8 text-center space-y-4">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-400">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h2 className="text-base font-semibold text-foreground">Set up your Kitchen in one tap</h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Start with our editable Indian kitchen starter pack (rice, atta, dals, oils, ghee, spices, tea, milk, LPG, dish soap &amp; essentials) or add items one by one.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <Button size="sm" onClick={onOpenStarterPack}>
              Load Indian Starter Pack
            </Button>
            <Button variant="outline" size="sm" onClick={onOpenQuickAdd}>
              Add Single Item
            </Button>
          </div>
        </Card>
      ) : visibleEntries.length === 0 ? (
        <Card className="no-print p-8 text-center space-y-2">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <h2 className="text-base font-semibold text-foreground">
            {statusFilter === 'all' ? 'Kitchen is well stocked' : `No ${statusFilter.toLowerCase()} items`}
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-md mx-auto">
            {statusFilter === 'all'
              ? 'Nothing is out of stock, below minimum, expiring within 7 days, or expired.'
              : 'Switch the filter above to check other statuses or adjust quantities in Inventory.'}
          </p>
        </Card>
      ) : (
        <>
          {/* Interactive Needed List Grouped by Category */}
          <div className="no-print space-y-5">
            {grouped.map((group) => (
              <section key={group.category} className="space-y-2">
                <div className="flex items-center justify-between border-b border-border pb-1.5">
                  <h3 className="text-sm font-semibold text-foreground">{group.category}</h3>
                  <span className="text-xs font-mono tabular-nums text-muted-foreground">
                    {group.entries.length} {group.entries.length === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <div className="space-y-2">
                  {group.entries.map(({ item, statusInfo }) => (
                    <KitchenItemRow
                      key={item.id}
                      item={item}
                      statusInfo={statusInfo}
                      onActiveShoppingList={activeShoppingKeys.has(normalizeItemNameKey(item.name))}
                      onAdjust={onAdjust}
                      onUsedUp={onUsedUp}
                      onAddToShopping={onAddOneToShopping}
                      onEdit={onEdit}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>

          {/* Dedicated Printable Needed List */}
          <div className="hidden print:block space-y-4">
            <div className="border-b border-black pb-2">
              <h1 className="text-xl font-bold">Kitchen — Needed List</h1>
              <p className="text-xs">
                Printed {new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} ·{' '}
                {visibleEntries.length} items ({statusCounts.out} Out, {statusCounts.low} Low,{' '}
                {statusCounts.expiring} Expiring, {statusCounts.expired} Expired)
              </p>
            </div>
            {grouped.map((group) => (
              <div key={group.category} className="space-y-1.5 break-inside-avoid">
                <h2 className="text-sm font-bold border-b border-neutral-400 pb-0.5">{group.category}</h2>
                <ul className="space-y-1 text-xs">
                  {group.entries.map(({ item, statusInfo }) => (
                    <li key={item.id} className="flex items-center justify-between gap-4 py-0.5">
                      <span>
                        [ ] <strong>{item.name}</strong> — Buy {formatQty(item.typicalPurchaseQuantity)} {item.unit}
                        {item.brand ? ` (${item.brand})` : ''}
                        {item.preferredShop ? ` · ${item.preferredShop}` : ''}
                      </span>
                      <span className="font-mono">
                        <KitchenStatusChip status={statusInfo.status} /> ({formatQty(item.currentQuantity)} {item.unit})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}

    </div>
  );
};
