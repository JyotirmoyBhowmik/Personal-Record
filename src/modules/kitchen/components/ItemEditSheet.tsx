import React, { useEffect, useMemo, useState } from 'react';
import { Archive, Save, ShoppingCart, Trash2, X } from 'lucide-react';
import { Button, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import {
  computeKitchenStatus,
  formatInr,
  formatQty,
  verifyLogConsistency,
} from '../engine';
import {
  EQUIPMENT_CONDITIONS,
  KITCHEN_STORAGE_LOCATIONS,
  KITCHEN_UNITS,
  STORAGE_LOCATION_LABELS,
  type EquipmentCondition,
  type KitchenItem,
  type KitchenLog,
  type KitchenStorageLocation,
} from '../types';
import { KitchenStatusChip } from './KitchenStatusChip';

interface ItemEditSheetProps {
  item: KitchenItem | null;
  logs: KitchenLog[];
  categories: string[];
  onClose: () => void;
  onSave: (
    id: string,
    patch: Partial<Omit<KitchenItem, 'id' | 'createdAt' | 'baselineQuantity'>>,
  ) => Promise<void>;
  onMarkWasteOrExpired: (item: KitchenItem, reason: 'wasted' | 'expired') => Promise<void>;
  onAddToShopping: (item: KitchenItem) => void;
  onArchive: (item: KitchenItem) => Promise<void>;
}

export const ItemEditSheet: React.FC<ItemEditSheetProps> = ({
  item,
  logs,
  categories,
  onClose,
  onSave,
  onMarkWasteOrExpired,
  onAddToShopping,
  onArchive,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState('pcs');
  const [currentQty, setCurrentQty] = useState('0');
  const [minQty, setMinQty] = useState('1');
  const [typicalQty, setTypicalQty] = useState('1');
  const [storageLocation, setStorageLocation] = useState<KitchenStorageLocation>('pantry');
  const [brand, setBrand] = useState('');
  const [preferredShop, setPreferredShop] = useState('');
  const [lastPrice, setLastPrice] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [openedOn, setOpenedOn] = useState('');
  const [perishable, setPerishable] = useState(false);
  const [condition, setCondition] = useState<EquipmentCondition>('Good');
  const [warrantyExpiry, setWarrantyExpiry] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!item) return;
    setName(item.name);
    setCategory(item.category);
    setUnit(item.unit);
    setCurrentQty(String(item.currentQuantity));
    setMinQty(String(item.minimumQuantity));
    setTypicalQty(String(item.typicalPurchaseQuantity));
    setStorageLocation(item.storageLocation);
    setBrand(item.brand ?? '');
    setPreferredShop(item.preferredShop ?? '');
    setLastPrice(item.lastPrice !== undefined ? String(item.lastPrice) : '');
    setExpiryDate(item.expiryDate ?? '');
    setOpenedOn(item.openedOn ?? '');
    setPerishable(item.perishable);
    setCondition(item.condition ?? 'Good');
    setWarrantyExpiry(item.warrantyExpiry ?? '');
    setNotes(item.notes ?? '');
  }, [item]);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  const itemLogs = useMemo(
    () => (item ? logs.filter((l) => l.itemId === item.id).slice(0, 12) : []),
    [item, logs],
  );

  if (!item) return null;

  const statusInfo = computeKitchenStatus(item);
  const consistency = verifyLogConsistency(item, logs);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave(item.id, {
        name: name.trim(),
        category,
        unit: unit.trim() || item.unit,
        currentQuantity: Math.max(0, Number(currentQty) || 0),
        minimumQuantity: Math.max(0, Number(minQty) || 0),
        typicalPurchaseQuantity: Math.max(0.1, Number(typicalQty) || 1),
        storageLocation,
        brand: brand.trim() || undefined,
        preferredShop: preferredShop.trim() || undefined,
        lastPrice: lastPrice.trim() ? Number(lastPrice) : undefined,
        expiryDate: item.type === 'consumable' ? expiryDate || undefined : undefined,
        openedOn: item.type === 'consumable' ? openedOn || undefined : undefined,
        perishable: item.type === 'consumable' ? perishable : false,
        condition: item.type === 'equipment' ? condition : undefined,
        warrantyExpiry: item.type === 'equipment' ? warrantyExpiry || undefined : undefined,
        notes: notes.trim() || undefined,
      });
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
      aria-label={`Edit ${item.name}`}
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-foreground truncate">{item.name}</h2>
              <KitchenStatusChip status={statusInfo.status} />
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {item.type === 'equipment' ? 'Utensil / Appliance' : 'Consumable'} · {statusInfo.detail}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close item details"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <Label htmlFor="k-edit-name">Name</Label>
              <Input id="k-edit-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>

            <div>
              <Label htmlFor="k-edit-cat">Category</Label>
              <Select id="k-edit-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="k-edit-loc">Storage Location</Label>
              <Select
                id="k-edit-loc"
                value={storageLocation}
                onChange={(e) => setStorageLocation(e.target.value as KitchenStorageLocation)}
              >
                {KITCHEN_STORAGE_LOCATIONS.map((loc) => (
                  <option key={loc} value={loc}>
                    {STORAGE_LOCATION_LABELS[loc]}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <Label htmlFor="k-edit-qty">Current Quantity</Label>
              <Input
                id="k-edit-qty"
                type="number"
                step="any"
                min={0}
                value={currentQty}
                onChange={(e) => setCurrentQty(e.target.value)}
                className="font-mono tabular-nums"
              />
            </div>

            <div>
              <Label htmlFor="k-edit-unit">Unit</Label>
              <Input
                id="k-edit-unit"
                list="kitchen-edit-units"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
              />
              <datalist id="kitchen-edit-units">
                {KITCHEN_UNITS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </div>

            {item.type === 'consumable' ? (
              <>
                <div>
                  <Label htmlFor="k-edit-min">Minimum Quantity</Label>
                  <Input
                    id="k-edit-min"
                    type="number"
                    step="any"
                    min={0}
                    value={minQty}
                    onChange={(e) => setMinQty(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <Label htmlFor="k-edit-buy">Typical Purchase Qty</Label>
                  <Input
                    id="k-edit-buy"
                    type="number"
                    step="any"
                    min={0.1}
                    value={typicalQty}
                    onChange={(e) => setTypicalQty(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <Label htmlFor="k-edit-exp">Expiry Date</Label>
                  <Input
                    id="k-edit-exp"
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="k-edit-open">Opened On</Label>
                  <Input
                    id="k-edit-open"
                    type="date"
                    value={openedOn}
                    onChange={(e) => setOpenedOn(e.target.value)}
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <Label htmlFor="k-edit-cond">Condition</Label>
                  <Select
                    id="k-edit-cond"
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as EquipmentCondition)}
                  >
                    {EQUIPMENT_CONDITIONS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="k-edit-warr">Warranty Expiry</Label>
                  <Input
                    id="k-edit-warr"
                    type="date"
                    value={warrantyExpiry}
                    onChange={(e) => setWarrantyExpiry(e.target.value)}
                  />
                </div>
              </>
            )}

            <div>
              <Label htmlFor="k-edit-brand">Brand</Label>
              <Input id="k-edit-brand" value={brand} onChange={(e) => setBrand(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="k-edit-shop">Preferred Shop</Label>
              <Input
                id="k-edit-shop"
                value={preferredShop}
                onChange={(e) => setPreferredShop(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="k-edit-price">Last Price (INR)</Label>
              <Input
                id="k-edit-price"
                type="number"
                step="any"
                min={0}
                value={lastPrice}
                onChange={(e) => setLastPrice(e.target.value)}
                className="font-mono tabular-nums"
              />
            </div>

            {item.type === 'consumable' && (
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={perishable}
                    onChange={(e) => setPerishable(e.target.checked)}
                    className="h-4 w-4 accent-primary"
                  />
                  <span>Perishable</span>
                </label>
              </div>
            )}

            <div className="sm:col-span-2">
              <Label htmlFor="k-edit-notes">Notes</Label>
              <Textarea
                id="k-edit-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onAddToShopping(item)}
              >
                <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                Add to Shopping
              </Button>
              {item.type === 'consumable' && item.currentQuantity > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void onMarkWasteOrExpired(
                      item,
                      statusInfo.status === 'Expired' ? 'expired' : 'wasted',
                    ).then(onClose);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {statusInfo.status === 'Expired' ? 'Log Expired' : 'Log Wasted'}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void onArchive(item).then(onClose);
                }}
              >
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                Archive
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </div>
        </form>

        {/* Quantity Log History */}
        <div className="border-t border-border pt-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <h3 className="font-semibold text-foreground">Quantity History ({itemLogs.length})</h3>
            <span className="font-mono tabular-nums text-muted-foreground">
              Baseline {formatQty(item.baselineQuantity)} {item.unit} ·{' '}
              {consistency.consistent ? 'Log balanced' : `Delta ${consistency.delta}`}
            </span>
          </div>
          {itemLogs.length === 0 ? (
            <p className="text-xs text-muted-foreground">No adjustments logged yet.</p>
          ) : (
            <ul className="divide-y divide-border/70 rounded-md border border-border bg-background max-h-40 overflow-y-auto">
              {itemLogs.map((log) => (
                <li
                  key={log.id}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium capitalize text-foreground">{log.reason}</span>
                    {log.note && (
                      <span className="text-muted-foreground"> · {log.note}</span>
                    )}
                    {log.price !== undefined && log.price > 0 && (
                      <span className="text-muted-foreground"> · {formatInr(log.price)}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                    <span
                      className={
                        log.change > 0
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-red-600 dark:text-red-400 font-semibold'
                      }
                    >
                      {log.change > 0 ? `+${formatQty(log.change)}` : formatQty(log.change)} {item.unit}
                    </span>
                    <span className="text-muted-foreground">{log.date.slice(0, 10)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
