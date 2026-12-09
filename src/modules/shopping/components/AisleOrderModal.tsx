import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Plus, X } from 'lucide-react';
import { Button, Input } from '../../../components/ui/primitives';
import { cn } from '../../../lib/utils';

interface AisleOrderModalProps {
  open: boolean;
  aisleOrder: string[];
  onClose: () => void;
  onSaveOrder: (order: string[]) => Promise<void>;
  onAddCategory: (name: string) => Promise<string[]>;
}

export const AisleOrderModal: React.FC<AisleOrderModalProps> = ({
  open,
  aisleOrder,
  onClose,
  onSaveOrder,
  onAddCategory,
}) => {
  const [draftOrder, setDraftOrder] = useState<string[]>(aisleOrder);
  const [newCat, setNewCat] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  useEffect(() => {
    if (open) setDraftOrder(aisleOrder);
  }, [open, aisleOrder]);

  if (!open) return null;

  const move = (from: number, to: number) => {
    if (to < 0 || to >= draftOrder.length || from === to) return;
    const next = [...draftOrder];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setDraftOrder(next);
  };

  const handleAdd = async () => {
    const clean = newCat.trim();
    if (!clean) return;
    await onAddCategory(clean);
    if (!draftOrder.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setDraftOrder((prev) => [...prev, clean]);
    }
    setNewCat('');
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Configure store aisle order"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full sm:max-w-md rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl max-h-[85vh] flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-foreground">Store Aisle Order &amp; Categories</h3>
            <p className="text-xs text-muted-foreground">
              Order categories to match how you walk through your store.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            aria-label="Close aisle order settings"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Input
            value={newCat}
            onChange={(e) => setNewCat(e.target.value)}
            placeholder="Add new category (e.g. Bakery, Baby care)"
            aria-label="New category name"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!newCat.trim()}
            onClick={() => void handleAdd()}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add</span>
          </Button>
        </div>

        <ul className="flex-1 overflow-y-auto divide-y divide-border rounded-lg border border-border">
          {draftOrder.map((cat, idx) => (
            <li
              key={cat}
              draggable
              onDragStart={() => setDragIndex(idx)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null) move(dragIndex, idx);
                setDragIndex(null);
              }}
              onDragEnd={() => setDragIndex(null)}
              className={cn(
                'flex items-center justify-between gap-2 px-3 py-2 bg-card',
                dragIndex === idx && 'opacity-50',
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                <GripVertical className="h-4 w-4 text-muted-foreground cursor-grab shrink-0" aria-hidden="true" />
                <span className="text-xs font-mono tabular-nums text-muted-foreground w-5">
                  {idx + 1}.
                </span>
                <span className="text-sm text-foreground truncate">{cat}</span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => move(idx, idx - 1)}
                  aria-label={`Move ${cat} up`}
                  className="inline-flex h-9 w-9 items-center justify-center rounded text-muted-foreground hover:bg-muted disabled:opacity-30 cursor-pointer"
                >
                  <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={idx === draftOrder.length - 1}
                  onClick={() => move(idx, idx + 1)}
                  aria-label={`Move ${cat} down`}
                  className="inline-flex h-9 w-9 items-center justify-center rounded text-muted-foreground hover:bg-muted disabled:opacity-30 cursor-pointer"
                >
                  <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>

        <div className="flex justify-end gap-2 pt-2 border-t border-border">
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            onClick={() => {
              void onSaveOrder(draftOrder).then(() => onClose());
            }}
          >
            Save Aisle Order
          </Button>
        </div>
      </div>
    </div>
  );
};
