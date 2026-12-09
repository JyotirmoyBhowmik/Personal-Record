import React, { useMemo, useState } from 'react';
import { Check, Sparkles, X } from 'lucide-react';
import { Button } from '../../../components/ui/primitives';
import { formatQty, normalizeKitchenKey } from '../engine';
import { INDIAN_KITCHEN_STARTER_PACK } from '../starterPack';
import type { KitchenItem } from '../types';

interface StarterPackModalProps {
  open: boolean;
  existingItems: KitchenItem[];
  onClose: () => void;
  onAddSelected: (selectedNames: string[]) => Promise<unknown>;
}

export const StarterPackModal: React.FC<StarterPackModalProps> = ({
  open,
  existingItems,
  onClose,
  onAddSelected,
}) => {
  const existingKeys = useMemo(
    () => new Set(existingItems.filter((i) => !i.archived).map((i) => normalizeKitchenKey(i.name))),
    [existingItems],
  );

  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(INDIAN_KITCHEN_STARTER_PACK.map((i) => i.name)),
  );
  const [busy, setBusy] = useState(false);

  const groups = useMemo(() => {
    const map = new Map<string, typeof INDIAN_KITCHEN_STARTER_PACK>();
    for (const item of INDIAN_KITCHEN_STARTER_PACK) {
      const list = map.get(item.packGroup) ?? [];
      list.push(item);
      map.set(item.packGroup, list);
    }
    return Array.from(map.entries());
  }, []);

  if (!open) return null;

  const newSelectedNames = Array.from(selected).filter(
    (name) => !existingKeys.has(normalizeKitchenKey(name)),
  );

  const toggleItem = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onAddSelected(newSelectedNames);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Indian Kitchen Starter Pack"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>Indian Kitchen Starter Pack</span>
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Add common staples, spices, gas, cleaning supplies, and utensils in one tap. Every quantity and price can be edited afterwards.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close starter pack"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">
            {newSelectedNames.length} new items selected
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSelected(new Set(INDIAN_KITCHEN_STARTER_PACK.map((i) => i.name)))}
              className="text-primary hover:underline cursor-pointer"
            >
              Select all
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Clear all
            </button>
          </div>
        </div>

        <div className="space-y-4 max-h-[52vh] overflow-y-auto pr-1">
          {groups.map(([groupName, groupItems]) => (
            <div key={groupName} className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground">{groupName}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {groupItems.map((item) => {
                  const alreadyExists = existingKeys.has(normalizeKitchenKey(item.name));
                  const checked = alreadyExists || selected.has(item.name);
                  return (
                    <label
                      key={item.name}
                      className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs transition-colors ${
                        alreadyExists
                          ? 'border-border/60 bg-muted/40 text-muted-foreground cursor-default'
                          : checked
                            ? 'border-primary/40 bg-primary/5 text-foreground cursor-pointer'
                            : 'border-border bg-background text-muted-foreground cursor-pointer'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={alreadyExists}
                          onChange={() => toggleItem(item.name)}
                          className="h-3.5 w-3.5 accent-primary shrink-0"
                        />
                        <span className="truncate font-medium">{item.name}</span>
                      </span>
                      <span className="font-mono tabular-nums shrink-0 text-[11px] text-muted-foreground">
                        {alreadyExists ? (
                          <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                            <Check className="h-3 w-3" aria-hidden="true" />
                            Added
                          </span>
                        ) : (
                          `${formatQty(item.currentQuantity)} ${item.unit}`
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={busy || newSelectedNames.length === 0}
            onClick={() => void handleConfirm()}
          >
            {busy
              ? 'Adding...'
              : `Add ${newSelectedNames.length} ${newSelectedNames.length === 1 ? 'Item' : 'Items'}`}
          </Button>
        </div>
      </div>
    </div>
  );
};
