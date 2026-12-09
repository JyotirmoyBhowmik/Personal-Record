import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Input, Label, SegmentedTabs, Select, Textarea } from '../../../components/ui/primitives';
import { addKitchenCategory, createKitchenItem, getKitchenCategories } from '../storage';
import {
  DEFAULT_KITCHEN_CATEGORIES,
  EQUIPMENT_CONDITIONS,
  KITCHEN_STORAGE_LOCATIONS,
  KITCHEN_UNITS,
  STORAGE_LOCATION_LABELS,
  kitchenItemDraftSchema,
  type EquipmentCondition,
  type KitchenItemType,
  type KitchenStorageLocation,
} from '../types';

interface QuickAddKitchenSheetProps {
  open: boolean;
  onClose: () => void;
  onSaved?: (itemId: string) => void;
  showOpenModuleLink?: boolean;
}

export const QuickAddKitchenSheet: React.FC<QuickAddKitchenSheetProps> = ({
  open,
  onClose,
  onSaved,
  showOpenModuleLink = false,
}) => {
  const navigate = useNavigate();
  const [categories, setCategories] = useState<string[]>([...DEFAULT_KITCHEN_CATEGORIES]);
  const [itemType, setItemType] = useState<KitchenItemType>('consumable');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>('Grains and pulses');
  const [customCategory, setCustomCategory] = useState('');
  const [unit, setUnit] = useState<string>('kg');
  const [currentQty, setCurrentQty] = useState('1');
  const [minQty, setMinQty] = useState('0.5');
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
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    void getKitchenCategories().then(setCategories);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const resetForm = () => {
    setName('');
    setBrand('');
    setPreferredShop('');
    setLastPrice('');
    setExpiryDate('');
    setOpenedOn('');
    setPerishable(false);
    setCondition('Good');
    setWarrantyExpiry('');
    setNotes('');
    setCustomCategory('');
    setErrors({});
  };

  const handleTypeSwitch = (next: KitchenItemType) => {
    setItemType(next);
    if (next === 'equipment') {
      setCategory('Utensils and appliances');
      setUnit('pcs');
      setCurrentQty('1');
      setMinQty('1');
      setTypicalQty('1');
    } else if (category === 'Utensils and appliances') {
      setCategory('Grains and pulses');
      setUnit('kg');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    const resolvedCategory =
      category === '__custom__' ? customCategory.trim() : category;

    const payload = {
      type: itemType,
      name: name.trim(),
      category: resolvedCategory,
      unit: unit.trim() || 'pcs',
      currentQuantity: Number(currentQty),
      minimumQuantity: Number(minQty),
      typicalPurchaseQuantity: Number(typicalQty),
      storageLocation,
      brand: brand.trim(),
      preferredShop: preferredShop.trim(),
      lastPrice: lastPrice.trim() ? Number(lastPrice) : undefined,
      expiryDate: itemType === 'consumable' ? expiryDate : '',
      openedOn: itemType === 'consumable' ? openedOn : '',
      perishable: itemType === 'consumable' ? perishable : false,
      condition: itemType === 'equipment' ? condition : undefined,
      warrantyExpiry: itemType === 'equipment' ? warrantyExpiry : '',
      notes: notes.trim(),
      tags: [],
    };

    const parsed = kitchenItemDraftSchema.safeParse(payload);
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? 'name');
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
      setErrors(nextErrors);
      return;
    }

    setSaving(true);
    try {
      if (category === '__custom__' && resolvedCategory) {
        await addKitchenCategory(resolvedCategory);
      }
      const created = await createKitchenItem(parsed.data);
      toast.success(`Added "${created.name}" to Kitchen.`);
      onSaved?.(created.id);
      resetForm();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save kitchen item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Add Kitchen Item"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border pb-3">
          <h2 className="text-base font-semibold text-foreground">Add Kitchen Item</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close add kitchen item dialog"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <SegmentedTabs<KitchenItemType>
            value={itemType}
            onChange={handleTypeSwitch}
            options={[
              { value: 'consumable', label: 'Grocery / Supply' },
              { value: 'equipment', label: 'Utensil / Appliance' },
            ]}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <Label htmlFor="k-add-name">Item Name *</Label>
              <Input
                id="k-add-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  itemType === 'equipment'
                    ? 'e.g. Cast Iron Tawa, Mixer Grinder'
                    : 'e.g. Toor Dal, Mustard Oil, Dish Soap'
                }
                aria-invalid={Boolean(errors.name)}
                aria-describedby={errors.name ? 'k-add-name-err' : undefined}
                autoFocus
              />
              {errors.name && (
                <p id="k-add-name-err" role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {errors.name}
                </p>
              )}
            </div>

            <div>
              <Label htmlFor="k-add-cat">Category *</Label>
              <Select
                id="k-add-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                <option value="__custom__">+ New category…</option>
              </Select>
              {category === '__custom__' && (
                <Input
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  placeholder="Enter new category name"
                  className="mt-2"
                />
              )}
              {errors.category && (
                <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {errors.category}
                </p>
              )}
            </div>

            <div>
              <Label htmlFor="k-add-loc">Storage Location</Label>
              <Select
                id="k-add-loc"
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
              <Label htmlFor="k-add-qty">Current Quantity *</Label>
              <Input
                id="k-add-qty"
                type="number"
                step="any"
                min={0}
                value={currentQty}
                onChange={(e) => setCurrentQty(e.target.value)}
                className="font-mono tabular-nums"
                aria-invalid={Boolean(errors.currentQuantity)}
              />
              {errors.currentQuantity && (
                <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
                  {errors.currentQuantity}
                </p>
              )}
            </div>

            <div>
              <Label htmlFor="k-add-unit">Unit *</Label>
              <Input
                id="k-add-unit"
                list="kitchen-unit-options"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="kg, g, L, pcs, pack"
              />
              <datalist id="kitchen-unit-options">
                {KITCHEN_UNITS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
            </div>

            {itemType === 'consumable' ? (
              <>
                <div>
                  <Label htmlFor="k-add-min">Minimum (Reorder Level)</Label>
                  <Input
                    id="k-add-min"
                    type="number"
                    step="any"
                    min={0}
                    value={minQty}
                    onChange={(e) => setMinQty(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <Label htmlFor="k-add-buy">Typical Purchase Qty</Label>
                  <Input
                    id="k-add-buy"
                    type="number"
                    step="any"
                    min={0.1}
                    value={typicalQty}
                    onChange={(e) => setTypicalQty(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div>
                  <Label htmlFor="k-add-exp">Expiry Date (optional)</Label>
                  <Input
                    id="k-add-exp"
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="k-add-open">Opened On (optional)</Label>
                  <Input
                    id="k-add-open"
                    type="date"
                    value={openedOn}
                    onChange={(e) => setOpenedOn(e.target.value)}
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <Label htmlFor="k-add-cond">Condition</Label>
                  <Select
                    id="k-add-cond"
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
                  <Label htmlFor="k-add-warr">Warranty Expiry (optional)</Label>
                  <Input
                    id="k-add-warr"
                    type="date"
                    value={warrantyExpiry}
                    onChange={(e) => setWarrantyExpiry(e.target.value)}
                  />
                </div>
              </>
            )}

            <div>
              <Label htmlFor="k-add-brand">Brand</Label>
              <Input
                id="k-add-brand"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="Optional (e.g. Tata, Aashirvaad)"
              />
            </div>

            <div>
              <Label htmlFor="k-add-shop">Preferred Shop</Label>
              <Input
                id="k-add-shop"
                value={preferredShop}
                onChange={(e) => setPreferredShop(e.target.value)}
                placeholder="e.g. Kirana, DMart, BigBasket"
              />
            </div>

            <div>
              <Label htmlFor="k-add-price">Last Price (INR)</Label>
              <Input
                id="k-add-price"
                type="number"
                step="any"
                min={0}
                value={lastPrice}
                onChange={(e) => setLastPrice(e.target.value)}
                placeholder="₹"
                className="font-mono tabular-nums"
              />
            </div>

            {itemType === 'consumable' && (
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={perishable}
                    onChange={(e) => setPerishable(e.target.checked)}
                    className="h-4 w-4 accent-primary"
                  />
                  <span>Perishable item (prioritize in expiry view)</span>
                </label>
              </div>
            )}

            <div className="sm:col-span-2">
              <Label htmlFor="k-add-notes">Notes</Label>
              <Textarea
                id="k-add-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Pack size, spice preference, or care notes"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border">
            {showOpenModuleLink ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate('/personal/kitchen');
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer"
              >
                <span>Open Kitchen</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {saving ? 'Saving...' : 'Save Item'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
