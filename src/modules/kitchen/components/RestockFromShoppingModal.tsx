import React, { useEffect, useState } from 'react';
import { PackagePlus, X } from 'lucide-react';
import { Button, Input } from '../../../components/ui/primitives';
import { formatQty } from '../engine';
import type { PendingRestockTrip } from '../storage';

interface RestockFromShoppingModalProps {
  tripData: PendingRestockTrip | null;
  onClose: () => void;
  onConfirm: (
    tripId: string,
    selections: { itemId: string; quantity: number; price?: number }[],
  ) => Promise<void>;
}

interface RowSelection {
  selected: boolean;
  quantity: string;
  price: string;
}

export const RestockFromShoppingModal: React.FC<RestockFromShoppingModalProps> = ({
  tripData,
  onClose,
  onConfirm,
}) => {
  const [rows, setRows] = useState<Record<string, RowSelection>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!tripData) return;
    const init: Record<string, RowSelection> = {};
    for (const m of tripData.matches) {
      init[m.kitchenItem.id] = {
        selected: true,
        quantity: String(m.suggestedQuantity),
        price: m.paidPrice !== undefined ? String(m.paidPrice) : '',
      };
    }
    setRows(init);
  }, [tripData]);

  if (!tripData) return null;

  const selectedCount = Object.values(rows).filter((r) => r.selected).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const selections: { itemId: string; quantity: number; price?: number }[] = [];
    for (const m of tripData.matches) {
      const r = rows[m.kitchenItem.id];
      if (!r?.selected) continue;
      const qty = Number(r.quantity);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const price = r.price.trim() ? Number(r.price) : undefined;
      selections.push({
        itemId: m.kitchenItem.id,
        quantity: qty,
        price: price !== undefined && Number.isFinite(price) && price >= 0 ? price : undefined,
      });
    }

    setSaving(true);
    try {
      await onConfirm(tripData.trip.id, selections);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Restock Kitchen from Shopping Trip"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Add Purchased Quantities to Kitchen?
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              From completed shopping trip <strong>{tripData.trip.listName}</strong> (
              {tripData.trip.completedAt.slice(0, 10)}). Each confirmed row writes a purchase log.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close restock dialog"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="divide-y divide-border rounded-lg border border-border bg-background">
            {tripData.matches.map((m) => {
              const row = rows[m.kitchenItem.id] ?? {
                selected: true,
                quantity: String(m.suggestedQuantity),
                price: '',
              };
              return (
                <div
                  key={m.kitchenItem.id}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center p-3"
                >
                  <label className="sm:col-span-6 flex items-start gap-2.5 cursor-pointer min-w-0">
                    <input
                      type="checkbox"
                      checked={row.selected}
                      onChange={(e) =>
                        setRows((prev) => ({
                          ...prev,
                          [m.kitchenItem.id]: { ...row, selected: e.target.checked },
                        }))
                      }
                      className="mt-1 h-4 w-4 accent-primary shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-foreground truncate">
                        {m.kitchenItem.name}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        In stock: {formatQty(m.kitchenItem.currentQuantity)} {m.kitchenItem.unit} · Bought:{' '}
                        {m.tripItem.quantity} {m.tripItem.unit}
                      </div>
                    </div>
                  </label>

                  <div className="sm:col-span-3 flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">+</span>
                    <Input
                      type="number"
                      step="any"
                      min={0}
                      disabled={!row.selected}
                      value={row.quantity}
                      onChange={(e) =>
                        setRows((prev) => ({
                          ...prev,
                          [m.kitchenItem.id]: { ...row, quantity: e.target.value },
                        }))
                      }
                      aria-label={`Quantity to add for ${m.kitchenItem.name}`}
                      className="font-mono tabular-nums h-9"
                    />
                    <span className="text-xs text-muted-foreground shrink-0">
                      {m.kitchenItem.unit}
                    </span>
                  </div>

                  <div className="sm:col-span-3 flex items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">₹</span>
                    <Input
                      type="number"
                      step="any"
                      min={0}
                      disabled={!row.selected}
                      value={row.price}
                      onChange={(e) =>
                        setRows((prev) => ({
                          ...prev,
                          [m.kitchenItem.id]: { ...row, price: e.target.value },
                        }))
                      }
                      placeholder="Price"
                      aria-label={`Price paid for ${m.kitchenItem.name}`}
                      className="font-mono tabular-nums h-9"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <Button variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving || selectedCount === 0}>
              <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
              {saving ? 'Restocking...' : `Add ${selectedCount} Selected`}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
