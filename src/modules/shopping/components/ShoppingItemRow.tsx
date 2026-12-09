import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Edit3,
  Minus,
  Plus,
} from 'lucide-react';
import {
  SOURCE_LABELS,
  type ShoppingItem,
} from '../types';
import {
  calculateItemEstimatedLine,
  displayUnit,
  formatInrAmount,
} from '../engine';
import { cn } from '../../../lib/utils';

interface ShoppingItemRowProps {
  item: ShoppingItem;
  onToggleChecked: (item: ShoppingItem) => void;
  onStepQuantity: (item: ShoppingItem, delta: number) => void;
  onEdit: (item: ShoppingItem) => void;
}

/**
 * Touch-friendly Shopping item row:
 * - >=44px interactive touch targets for checkbox, quantity stepper, and edit trigger
 * - Horizontal touch swipe (>64px right/left) checks or unchecks the item using compositor-only translateX
 * - Zero pill enclosures for static metadata; urgent priority uses explicit icon + text label
 */
export const ShoppingItemRow: React.FC<ShoppingItemRowProps> = ({
  item,
  onToggleChecked,
  onStepQuantity,
  onEdit,
}) => {
  const [swipeX, setSwipeX] = useState(0);
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const swipingRef = useRef(false);

  const unitLabel = displayUnit(item.unit, item.customUnit);
  const estLine = calculateItemEstimatedLine(item);
  const actLine =
    item.actualPrice !== undefined ? Math.round(item.quantity * item.actualPrice * 100) / 100 : null;

  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    startXRef.current = t.clientX;
    startYRef.current = t.clientY;
    swipingRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (startXRef.current === null || startYRef.current === null) return;
    const t = e.touches[0];
    const dx = t.clientX - startXRef.current;
    const dy = t.clientY - startYRef.current;
    if (!swipingRef.current && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      swipingRef.current = true;
    }
    if (swipingRef.current) {
      const clamped = Math.max(-96, Math.min(96, dx));
      setSwipeX(clamped);
    }
  };

  const handleTouchEnd = () => {
    if (swipingRef.current && Math.abs(swipeX) >= 64) {
      onToggleChecked(item);
    }
    setSwipeX(0);
    startXRef.current = null;
    startYRef.current = null;
    swipingRef.current = false;
  };

  return (
    <div className="relative overflow-hidden rounded-md">
      {/* Subtle swipe reveal hint behind row on touch devices */}
      {swipeX !== 0 && (
        <div
          aria-hidden="true"
          className={cn(
            'absolute inset-0 flex items-center px-4 text-xs font-medium',
            item.checked
              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
            swipeX < 0 ? 'justify-end' : 'justify-start',
          )}
        >
          <span>{item.checked ? 'Move back to list' : 'Mark in cart'}</span>
        </div>
      )}

      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={
          swipeX !== 0
            ? { transform: `translateX(${swipeX}px)` }
            : undefined
        }
        className={cn(
          'relative flex items-center justify-between gap-2.5 bg-card px-2.5 sm:px-3 py-2.5 min-h-[58px] transition-transform duration-150',
          item.checked && 'opacity-70',
        )}
      >
        {/* Left: Large 44px touch target checkbox + title/metadata */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            role="checkbox"
            aria-checked={item.checked}
            aria-label={item.checked ? `Uncheck ${item.name}` : `Mark ${item.name} as bought`}
            onClick={() => onToggleChecked(item)}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span
              className={cn(
                'flex h-5 w-5 items-center justify-center rounded border transition-colors',
                item.checked
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : item.priority === 'urgent'
                    ? 'border-red-500 bg-background'
                    : 'border-input bg-background',
              )}
            >
              {item.checked && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onEdit(item)}
            className="min-w-0 flex-1 text-left py-1 rounded-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={cn(
                  'text-sm font-medium text-foreground truncate',
                  item.checked && 'line-through text-muted-foreground',
                )}
              >
                {item.name}
              </span>
              {item.priority === 'urgent' && !item.checked && (
                <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-red-600 dark:text-red-400 shrink-0">
                  <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Urgent</span>
                </span>
              )}
              {item.priority === 'low' && !item.checked && (
                <span className="text-xs text-muted-foreground shrink-0">· Low</span>
              )}
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              {item.brandPreference && <span className="truncate max-w-[140px]">{item.brandPreference}</span>}
              {item.brandPreference && <span aria-hidden="true">·</span>}
              <span className="font-mono tabular-nums">
                {actLine !== null
                  ? `${formatInrAmount(actLine)} actual`
                  : estLine > 0
                    ? `${formatInrAmount(estLine)} (${formatInrAmount(item.estimatedPrice ?? 0)}/${unitLabel})`
                    : 'No price est.'}
              </span>
              {item.source !== 'manual' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-primary">{SOURCE_LABELS[item.source]}</span>
                </>
              )}
              {item.notes && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[180px]">{item.notes}</span>
                </>
              )}
            </div>
          </button>
        </div>

        {/* Right: Inline quantity stepper + edit affordance */}
        <div className="flex items-center gap-1 shrink-0">
          <div
            className="inline-flex items-center rounded-md border border-border bg-background"
            aria-label={`Quantity for ${item.name}`}
          >
            <button
              type="button"
              onClick={() => onStepQuantity(item, -1)}
              disabled={item.quantity <= (item.unit === 'kg' || item.unit === 'L' ? 0.5 : 1)}
              aria-label={`Decrease quantity of ${item.name}`}
              className="inline-flex h-10 w-10 items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 rounded-l-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="min-w-[52px] px-1.5 text-center text-xs font-mono tabular-nums text-foreground">
              {item.quantity} {unitLabel}
            </span>
            <button
              type="button"
              onClick={() => onStepQuantity(item, 1)}
              aria-label={`Increase quantity of ${item.name}`}
              className="inline-flex h-10 w-10 items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground rounded-r-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => onEdit(item)}
            aria-label={`Edit ${item.name}`}
            className="hidden sm:inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Edit3 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};
