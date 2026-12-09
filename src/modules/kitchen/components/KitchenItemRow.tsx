import React, { useRef, useState } from 'react';
import {
  Check,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { cn } from '../../../lib/utils';
import {
  formatInr,
  formatQty,
  getStepAmountForUnit,
  type KitchenStatusInfo,
} from '../engine';
import { STORAGE_LOCATION_LABELS, type KitchenItem, type KitchenLogReason } from '../types';
import { KitchenStatusChip } from './KitchenStatusChip';

interface KitchenItemRowProps {
  item: KitchenItem;
  statusInfo: KitchenStatusInfo;
  onActiveShoppingList: boolean;
  onAdjust: (item: KitchenItem, delta: number, reason: KitchenLogReason) => void;
  onUsedUp: (item: KitchenItem, reason?: 'used' | 'wasted' | 'expired') => void;
  onAddToShopping: (item: KitchenItem) => void;
  onEdit: (item: KitchenItem) => void;
  onRestore?: (item: KitchenItem) => void;
}

/**
 * Responsive row with large >=44px steppers, "Used up" quick button,
 * and mobile horizontal swipe gestures (swipe left -> Used up; swipe right -> Restock/Shop).
 */
export const KitchenItemRow: React.FC<KitchenItemRowProps> = ({
  item,
  statusInfo,
  onActiveShoppingList,
  onAdjust,
  onUsedUp,
  onAddToShopping,
  onEdit,
  onRestore,
}) => {
  const step = getStepAmountForUnit(item.unit);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const [swipeOffset, setSwipeOffset] = useState(0);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (item.archived) return;
    const t = e.touches[0];
    touchStartX.current = t.clientX;
    touchStartY.current = t.clientY;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartX.current === null || touchStartY.current === null) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartX.current;
    const dy = t.clientY - touchStartY.current;
    if (Math.abs(dy) > Math.abs(dx)) return; // vertical scroll
    const clamped = Math.max(-96, Math.min(96, dx));
    setSwipeOffset(clamped);
  };

  const handleTouchEnd = () => {
    if (swipeOffset <= -64 && item.currentQuantity > 0) {
      onUsedUp(item, statusInfo.status === 'Expired' ? 'expired' : 'used');
    } else if (swipeOffset >= 64) {
      if (statusInfo.needsAction && !onActiveShoppingList) {
        onAddToShopping(item);
      } else {
        onAdjust(item, step, 'purchased');
      }
    }
    touchStartX.current = null;
    touchStartY.current = null;
    setSwipeOffset(0);
  };

  const metaParts: string[] = [
    STORAGE_LOCATION_LABELS[item.storageLocation],
  ];
  if (item.brand) metaParts.push(item.brand);
  if (item.type === 'equipment') {
    if (item.condition) metaParts.push(item.condition);
    if (item.warrantyExpiry) metaParts.push(`Warranty ${item.warrantyExpiry}`);
  } else {
    metaParts.push(`Min ${formatQty(item.minimumQuantity)} ${item.unit}`);
    if (item.expiryDate) metaParts.push(`Exp ${item.expiryDate}`);
    if (item.lastPrice) metaParts.push(formatInr(item.lastPrice));
  }

  return (
    <div className="relative overflow-hidden rounded-lg border border-border bg-card">
      {/* Mobile swipe backdrop cues */}
      {swipeOffset !== 0 && (
        <div
          aria-hidden="true"
          className={cn(
            'absolute inset-0 flex items-center px-4 text-xs font-semibold transition-opacity',
            swipeOffset > 0
              ? 'justify-start bg-emerald-600/15 text-emerald-800 dark:text-emerald-300'
              : 'justify-end bg-red-600/15 text-red-700 dark:text-red-300',
          )}
        >
          {swipeOffset > 0
            ? statusInfo.needsAction && !onActiveShoppingList
              ? 'Release to Add to Shopping'
              : `Release to +${formatQty(step)} ${item.unit}`
            : 'Release to mark Used up'}
        </div>
      )}

      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        style={swipeOffset ? { transform: `translateX(${swipeOffset}px)` } : undefined}
        className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-card px-3.5 py-3 transition-transform duration-150"
      >
        {/* Left: Item title, status chip & unboxed metadata */}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onEdit(item)}
              className="text-left text-sm font-semibold text-foreground hover:text-primary transition-colors truncate max-w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
            >
              {item.name}
            </button>
            <KitchenStatusChip
              status={statusInfo.status}
              label={
                item.type === 'equipment' && item.condition === 'Needs replacing'
                  ? 'Replace'
                  : statusInfo.status
              }
            />
            {item.archived && (
              <span className="text-xs text-muted-foreground">Archived</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span>{statusInfo.detail}</span>
            {metaParts.map((part, i) => (
              <React.Fragment key={i}>
                <span aria-hidden="true">·</span>
                <span>{part}</span>
              </React.Fragment>
            ))}
          </div>
        </div>

        {/* Right: Large steppers + Used up + Shop / Edit */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {item.archived && onRestore ? (
            <button
              type="button"
              onClick={() => onRestore(item)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-muted cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Restore
            </button>
          ) : (
            <>
              {/* Large touch-friendly +/- stepper */}
              <div
                className="inline-flex items-center rounded-md border border-border bg-background"
                role="group"
                aria-label={`Adjust quantity for ${item.name}`}
              >
                <button
                  type="button"
                  disabled={item.currentQuantity <= 0}
                  onClick={() => onAdjust(item, -step, 'used')}
                  aria-label={`Decrease ${item.name} by ${step} ${item.unit}`}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-l-md text-foreground hover:bg-muted disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Minus className="h-4 w-4" aria-hidden="true" />
                </button>
                <span className="min-w-[68px] px-2 text-center text-xs font-mono tabular-nums font-semibold text-foreground">
                  {formatQty(item.currentQuantity)} {item.unit}
                </span>
                <button
                  type="button"
                  onClick={() => onAdjust(item, step, 'purchased')}
                  aria-label={`Increase ${item.name} by ${step} ${item.unit}`}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-r-md text-foreground hover:bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {/* Used up / Discard button */}
              {item.type === 'consumable' && item.currentQuantity > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onUsedUp(item, statusInfo.status === 'Expired' ? 'expired' : 'used')
                  }
                  title={statusInfo.status === 'Expired' ? 'Mark expired & set to 0' : 'Mark used up (set to 0)'}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-medium text-muted-foreground hover:border-red-500/40 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {statusInfo.status === 'Expired' ? (
                    <>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Discard</span>
                    </>
                  ) : (
                    <span>Used up</span>
                  )}
                </button>
              )}

              {/* Add to Shopping (or On list indicator) */}
              {statusInfo.needsAction && (
                <button
                  type="button"
                  disabled={onActiveShoppingList}
                  onClick={() => onAddToShopping(item)}
                  aria-label={
                    onActiveShoppingList
                      ? `${item.name} is already on an active Shopping list`
                      : `Add ${item.name} to Shopping`
                  }
                  className={cn(
                    'inline-flex min-h-[44px] items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors whitespace-nowrap',
                    onActiveShoppingList
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 cursor-default'
                      : 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 cursor-pointer',
                  )}
                >
                  {onActiveShoppingList ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>On list</span>
                    </>
                  ) : (
                    <>
                      <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Shop</span>
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => onEdit(item)}
                aria-label={`Edit ${item.name}`}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
