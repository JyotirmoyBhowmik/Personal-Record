import React, { useEffect, useState } from 'react';
import { Lock, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  PERSONAL_THING_CONDITIONS,
  PERSONAL_THING_STATUSES,
  type PersonalThing,
  type PersonalThingCondition,
  type PersonalThingDraft,
  type PersonalThingStatus,
} from '../types';

interface ThingEditSheetProps {
  open: boolean;
  editingThing?: PersonalThing | null;
  categories: string[];
  knownLocations: string[];
  hasVaultPassphrase: boolean;
  isVaultUnlocked: boolean;
  onAddCategory: (name: string) => Promise<string[]>;
  onSave: (
    draft: PersonalThingDraft,
    options?: {
      editingId?: string;
      passphrase?: string;
      photoFiles?: Array<{ blob: Blob; name?: string }>;
      invoiceFile?: { blob: Blob; name?: string };
    },
  ) => Promise<void>;
  onClose: () => void;
}

export const ThingEditSheet: React.FC<ThingEditSheetProps> = ({
  open,
  editingThing,
  categories,
  knownLocations,
  hasVaultPassphrase,
  isVaultUnlocked,
  onAddCategory,
  onSave,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Gadgets');
  const [customCategory, setCustomCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [serialSensitive, setSerialSensitive] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [purchasedFrom, setPurchasedFrom] = useState('');
  const [warrantyExpiry, setWarrantyExpiry] = useState('');
  const [currentLocation, setCurrentLocation] = useState('');
  const [condition, setCondition] = useState<PersonalThingCondition>('Good');
  const [status, setStatus] = useState<PersonalThingStatus>('In use');
  const [carryItem, setCarryItem] = useState(false);
  const [tagsText, setTagsText] = useState('');
  const [notes, setNotes] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingThing) {
      setName(editingThing.name);
      setCategory(editingThing.category);
      setBrand(editingThing.brand ?? '');
      setModel(editingThing.model ?? '');
      setSerialNumber(editingThing.serialSensitive ? '' : (editingThing.serialNumber ?? ''));
      setSerialSensitive(editingThing.serialSensitive);
      setPassphrase('');
      setPurchaseDate(editingThing.purchaseDate ?? '');
      setPurchasePrice(
        typeof editingThing.purchasePrice === 'number' ? String(editingThing.purchasePrice) : '',
      );
      setPurchasedFrom(editingThing.purchasedFrom ?? '');
      setWarrantyExpiry(editingThing.warrantyExpiry ?? '');
      setCurrentLocation(editingThing.currentLocation);
      setCondition(editingThing.condition);
      setStatus(editingThing.status);
      setCarryItem(editingThing.carryItem);
      setTagsText(editingThing.tags.join(', '));
      setNotes(editingThing.notes ?? '');
      setPhotoFile(null);
      setInvoiceFile(null);
    } else {
      setName('');
      setCategory(categories[0] ?? 'Gadgets');
      setBrand('');
      setModel('');
      setSerialNumber('');
      setSerialSensitive(false);
      setPassphrase('');
      setPurchaseDate('');
      setPurchasePrice('');
      setPurchasedFrom('');
      setWarrantyExpiry('');
      setCurrentLocation('');
      setCondition('Good');
      setStatus('In use');
      setCarryItem(false);
      setTagsText('');
      setNotes('');
      setPhotoFile(null);
      setInvoiceFile(null);
    }
    setCustomCategory('');
  }, [open, editingThing, categories]);

  if (!open) return null;

  const needsPassphraseInput =
    serialSensitive &&
    !isVaultUnlocked &&
    (serialNumber.trim().length > 0 || (!editingThing?.encryptedSerial && Boolean(editingThing?.serialNumber)));

  const handleAddCustomCategory = async () => {
    const clean = customCategory.trim();
    if (!clean) return;
    await onAddCategory(clean);
    setCategory(clean);
    setCustomCategory('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !currentLocation.trim()) return;
    if (needsPassphraseInput && passphrase.length < 6) {
      toast.error('Enter a passphrase of at least 6 characters to encrypt the serial number.');
      return;
    }

    setSaving(true);
    try {
      const priceNum = purchasePrice.trim() ? Number(purchasePrice) : undefined;
      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const draft: PersonalThingDraft = {
        name: name.trim(),
        category,
        brand: brand.trim() || undefined,
        model: model.trim() || undefined,
        serialNumber: serialNumber.trim() || undefined,
        serialSensitive,
        purchaseDate: purchaseDate || undefined,
        purchasePrice:
          priceNum !== undefined && Number.isFinite(priceNum) && priceNum >= 0
            ? priceNum
            : undefined,
        purchasedFrom: purchasedFrom.trim() || undefined,
        warrantyExpiry: warrantyExpiry || undefined,
        currentLocation: currentLocation.trim(),
        condition,
        status,
        carryItem,
        notes: notes.trim() || undefined,
        tags,
      };

      await onSave(draft, {
        editingId: editingThing?.id,
        passphrase: passphrase || undefined,
        photoFiles: photoFile ? [{ blob: photoFile, name: photoFile.name }] : undefined,
        invoiceFile: invoiceFile ? { blob: invoiceFile, name: invoiceFile.name } : undefined,
      });
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="thing-edit-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h2 id="thing-edit-title" className="text-base font-semibold text-slate-900 dark:text-white">
            {editingThing ? `Edit "${editingThing.name}"` : 'Add Personal Thing (Full Details)'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. MacBook Pro 14, Passport, Victorinox Swiss Army Knife"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Category *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <div className="mt-1.5 flex gap-1.5">
                <input
                  type="text"
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  placeholder="New category..."
                  className="flex-1 min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs"
                />
                <button
                  type="button"
                  onClick={() => void handleAddCustomCategory()}
                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Current location *
              </label>
              <input
                type="text"
                required
                list="edit-thing-locations"
                value={currentLocation}
                onChange={(e) => setCurrentLocation(e.target.value)}
                placeholder="e.g. Black bag, Study drawer 2"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
              <datalist id="edit-thing-locations">
                {knownLocations.map((loc) => (
                  <option key={loc} value={loc} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Brand
              </label>
              <input
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="e.g. Apple, Sony, Casio"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Model
              </label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g. A2992, WH-1000XM5"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Condition
              </label>
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as PersonalThingCondition)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {PERSONAL_THING_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as PersonalThingStatus)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {PERSONAL_THING_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Serial Number + Encryption */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Serial / IMEI / Document Number
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-indigo-700 dark:text-indigo-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={serialSensitive}
                  onChange={(e) => setSerialSensitive(e.target.checked)}
                  className="w-4 h-4 rounded accent-indigo-600"
                />
                <Lock className="w-3.5 h-3.5" />
                <span>Mark sensitive (AES-256-GCM encrypt)</span>
              </label>
            </div>
            <input
              type={serialSensitive ? 'password' : 'text'}
              value={serialNumber}
              onChange={(e) => setSerialNumber(e.target.value)}
              placeholder={
                editingThing?.encryptedSerial
                  ? 'Leave blank to keep existing encrypted serial'
                  : 'Optional serial, IMEI, or ID number'
              }
              className="w-full min-h-[42px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono"
            />
            {needsPassphraseInput && (
              <div>
                <label className="block text-[11px] font-medium text-indigo-700 dark:text-indigo-300 mb-1">
                  {hasVaultPassphrase
                    ? 'Serial vault passphrase (required to encrypt)'
                    : 'Create serial vault passphrase (min 6 chars, stored nowhere)'}
                </label>
                <input
                  type="password"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder="Enter passphrase..."
                  className="w-full min-h-[40px] px-3 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-sm"
                />
              </div>
            )}
          </div>

          {/* Purchase & Warranty */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Purchase price (INR)
              </label>
              <input
                type="number"
                min={0}
                step="1"
                value={purchasePrice}
                onChange={(e) => setPurchasePrice(e.target.value)}
                placeholder="e.g. 18500"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Purchased from
              </label>
              <input
                type="text"
                value={purchasedFrom}
                onChange={(e) => setPurchasedFrom(e.target.value)}
                placeholder="e.g. Amazon India, Croma, Apple BKC"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Purchase date
              </label>
              <input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Warranty expiry
              </label>
              <input
                type="date"
                value={warrantyExpiry}
                onChange={(e) => setWarrantyExpiry(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
          </div>

          {!editingThing && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Photo (optional)
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 dark:file:bg-slate-800 file:text-xs file:font-medium"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Invoice PDF or photo (optional)
                </label>
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  onChange={(e) => setInvoiceFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 dark:file:bg-slate-800 file:text-xs file:font-medium"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-center">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tags (comma separated)
              </label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="work, travel, backup"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </div>
            <label className="min-h-[44px] flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer select-none sm:mt-5">
              <input
                type="checkbox"
                checked={carryItem}
                onChange={(e) => setCarryItem(e.target.checked)}
                className="w-4 h-4 rounded accent-indigo-600"
              />
              <span>Part of my everyday carry (EDC)</span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Notes
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Accessories included, charger wattage, insurance details, service center info..."
              className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-medium"
            >
              {saving ? 'Saving...' : editingThing ? 'Save changes' : 'Create item'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
