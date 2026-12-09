import React, { useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2, X } from 'lucide-react';
import { displayUnit, formatInrAmount } from '../engine';
import type { ShoppingItem, ShoppingList } from '../types';
import type { CompleteListItemUpdate } from '../storage';
import { Button, Input } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';

interface CompleteTripModalProps {
  open: boolean;
  list: ShoppingList | null;
  items: ShoppingItem[];
  onClose: () => void;
  onConfirmComplete: (
    listId: string,
    updates: CompleteListItemUpdate[],
    markAllAsBought: boolean,
  ) => Promise<void>;
}

interface DraftRow {
  id: string;
  checked: boolean;
  actualPriceText: string;
}

export const CompleteTripModal: React.FC<CompleteTripModalProps> = ({
  open,
  list,
  items,
  onClose,
  onConfirmComplete,
}) => {
  const activeItems = useMemo(() => items.filter((i) => !i.archived), [items]);
  const [markAll, setMarkAll] = useState(false);
  const [rows, setRows] = useState<Record<string, DraftRow>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const initial: Record<string, DraftRow> = {};
    for (const item of activeItems) {
      const price = item.actualPrice ?? item.estimatedPrice;
      initial[item.id] = {
        id: item.id,
        checked: item.checked,
        actualPriceText: price !== undefined ? String(price) : '',
      };
    }
    setRows(initial);
    // If nothing is checked yet, default to Mark all as bought for 1-tap completion
    setMarkAll(activeItems.every((i) => !i.checked));
    setError('');
  }, [open, activeItems]);

  const summary = useMemo(() => {
    let boughtCount = 0;
    let actualTotal = 0;
    let estTotal = 0;
    for (const item of activeItems) {
      const r = rows[item.id];
      const bought = markAll ? true : Boolean(r?.checked);
      if (!bought) continue;
      boughtCount += 1;
      const est = item.estimatedPrice ?? 0;
      const actNum = r?.actualPriceText.trim() ? Number(r.actualPriceText) : est;
      const validAct = Number.isFinite(actNum) && actNum >= 0 ? actNum : est;
      estTotal += item.quantity * est;
      actualTotal += item.quantity * validAct;
    }
    return {
      boughtCount,
      actualTotal: Math.round(actualTotal * 100) / 100,
      estTotal: Math.round(estTotal * 100) / 100,
    };
  }, [activeItems, rows, markAll]);

  if (!open || !list) return null;

  const handleConfirm = async () => {
    setError('');
    if (summary.boughtCount === 0) {
      setError('Select at least one item as bought (or enable "Mark all as bought").');
      return;
    }
    const updates: CompleteListItemUpdate[] = activeItems.map((item) => {
      const r = rows[item.id];
      const actNum = r?.actualPriceText.trim() ? Number(r.actualPriceText) : undefined;
      return {
        id: item.id,
        checked: markAll ? true : Boolean(r?.checked),
        actualPrice: actNum !== undefined && Number.isFinite(actNum) && actNum >= 0 ? actNum : undefined,
      };
    });

    setBusy(true);
    try {
      await onConfirmComplete(list.id, updates, markAll);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete trip.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Complete shopping trip"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full sm:max-w-2xl rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl max-h-[90vh] flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-foreground">Complete Trip · {list.name}</h3>
            <p className="text-xs text-muted-foreground">
              Confirm actual unit prices (INR). Bought prices update your Catalogue and log this trip in History.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            aria-label="Close complete trip dialog"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <label className="flex items-center gap-2.5 rounded-md border border-border bg-muted/40 px-3 py-2.5 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={markAll}
            onChange={(e) => setMarkAll(e.target.checked)}
            className="h-4 w-4 accent-primary cursor-pointer"
          />
          <span className="font-medium text-foreground">Mark all {activeItems.length} items as bought</span>
        </label>

        <div className="flex-1 overflow-y-auto divide-y divide-border rounded-lg border border-border">
          {activeItems.map((item) => {
            const r = rows[item.id] ?? { id: item.id, checked: item.checked, actualPriceText: '' };
            const checked = markAll ? true : r.checked;
            const unitLabel = displayUnit(item.unit, item.customUnit);
            return (
              <div
                key={item.id}
                className={cn(
                  'flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3 py-2.5',
                  !checked && 'opacity-55',
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    disabled={markAll}
                    onClick={() =>
                      setRows((prev) => ({
                        ...prev,
                        [item.id]: { ...r, checked: !r.checked },
                      }))
                    }
                    aria-label={checked ? `Unmark ${item.name}` : `Mark ${item.name} bought`}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md hover:bg-muted cursor-pointer disabled:cursor-default"
                  >
                    <span
                      className={cn(
                        'flex h-5 w-5 items-center justify-center rounded border',
                        checked
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-input bg-background',
                      )}
                    >
                      {checked && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                    </span>
                  </button>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-foreground truncate">{item.name}</div>
                    <div className="text-xs text-muted-foreground font-mono tabular-nums">
                      {item.quantity} {unitLabel} · {item.category}
                      {item.estimatedPrice !== undefined && ` · Est. ${formatInrAmount(item.estimatedPrice)}/${unitLabel}`}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 pl-11 sm:pl-0">
                  <span className="text-xs text-muted-foreground">Actual ₹/{unitLabel}</span>
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    value={r.actualPriceText}
                    onChange={(e) =>
                      setRows((prev) => ({
                        ...prev,
                        [item.id]: { ...r, actualPriceText: e.target.value },
                      }))
                    }
                    aria-label={`Actual unit price for ${item.name}`}
                    className="h-9 w-24 font-mono tabular-nums"
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted/50 px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
            <span>
              Bought: <strong className="text-foreground">{summary.boughtCount}</strong>
            </span>
            <span>
              Est.: <strong className="text-foreground">{formatInrAmount(summary.estTotal)}</strong>
            </span>
            <span>
              Actual Total: <strong className="text-foreground">{formatInrAmount(summary.actualTotal)}</strong>
            </span>
          </div>
          {list.budget !== undefined && list.budget > 0 && (
            <span
              className={cn(
                'font-mono tabular-nums font-medium',
                summary.actualTotal > list.budget
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-emerald-700 dark:text-emerald-400',
              )}
            >
              Budget {formatInrAmount(list.budget)}
            </span>
          )}
        </div>

        {error && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-border">
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void handleConfirm()}>
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{busy ? 'Saving Trip...' : 'Save Trip & Update Catalogue'}</span>
          </Button>
        </div>
      </div>
    </div>
  );
};
