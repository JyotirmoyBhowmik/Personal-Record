import React, { useEffect, useRef, useState } from 'react';
import { Camera, Star, Trash2, Upload, X } from 'lucide-react';
import {
  IRON_TEMPERATURES,
  WARDROBE_COLOR_SWATCHES,
  WARDROBE_OCCASIONS,
  WARDROBE_PATTERNS,
  WARDROBE_SEASONS,
  WARDROBE_STATUSES,
  wardrobeItemDraftSchema,
  type IronTemperature,
  type WardrobeItem,
  type WardrobeItemDraft,
  type WardrobeOccasion,
  type WardrobeSeason,
  type WardrobeStatus,
} from '../types';
import { Button, Input, Label, Select, Textarea } from '../../../components/ui/primitives';
import { LazyWardrobePhoto } from './LazyWardrobePhoto';
import { cn } from '../../../lib/utils';

interface ItemEditSheetProps {
  item: WardrobeItem | null;
  categories: string[];
  knownLocations: string[];
  onClose: () => void;
  onSave: (
    id: string,
    patch: Partial<WardrobeItemDraft> & { removePhoto?: boolean },
    photoFile?: Blob,
  ) => Promise<void>;
  onAddCategory: (category: string) => Promise<void>;
}

export const ItemEditSheet: React.FC<ItemEditSheetProps> = ({
  item,
  categories,
  knownLocations,
  onClose,
  onSave,
  onAddCategory,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState('');
  const [category, setCategory] = useState('Shirt');
  const [newCat, setNewCat] = useState('');
  const [colorName, setColorName] = useState('Navy');
  const [colorHex, setColorHex] = useState('#1E3A5F');
  const [pattern, setPattern] = useState('Solid');
  const [material, setMaterial] = useState('');
  const [brand, setBrand] = useState('');
  const [size, setSize] = useState('');
  const [fitNote, setFitNote] = useState('');
  const [season, setSeason] = useState<WardrobeSeason>('All');
  const [occasions, setOccasions] = useState<WardrobeOccasion[]>(['Casual']);
  const [purchaseDate, setPurchaseDate] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [purchasedFrom, setPurchasedFrom] = useState('');
  const [wash, setWash] = useState('Machine wash cold');
  const [dryClean, setDryClean] = useState(false);
  const [ironTemp, setIronTemp] = useState<IronTemperature>('Medium');
  const [careNotes, setCareNotes] = useState('');
  const [status, setStatus] = useState<WardrobeStatus>('In use');
  const [statusNote, setStatusNote] = useState('');
  const [location, setLocation] = useState('');
  const [careReminderDate, setCareReminderDate] = useState('');
  const [careReminderNote, setCareReminderNote] = useState('');
  const [rating, setRating] = useState<number | undefined>(undefined);
  const [tagsText, setTagsText] = useState('');
  const [notes, setNotes] = useState('');

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!item) return;
    setName(item.name);
    setCategory(item.category);
    setColorName(item.colorName);
    setColorHex(item.colorHex);
    setPattern(item.pattern ?? 'Solid');
    setMaterial(item.material ?? '');
    setBrand(item.brand ?? '');
    setSize(item.size ?? '');
    setFitNote(item.fitNote ?? '');
    setSeason(item.season);
    setOccasions(item.occasions.length ? item.occasions : ['Casual']);
    setPurchaseDate(item.purchaseDate ?? '');
    setPurchasePrice(item.purchasePrice !== undefined ? String(item.purchasePrice) : '');
    setPurchasedFrom(item.purchasedFrom ?? '');
    setWash(item.careInstructions?.wash ?? 'Machine wash cold');
    setDryClean(Boolean(item.careInstructions?.dryClean));
    setIronTemp(item.careInstructions?.ironTemp ?? 'Medium');
    setCareNotes(item.careInstructions?.notes ?? '');
    setStatus(item.status);
    setStatusNote(item.statusNote ?? '');
    setLocation(item.location ?? '');
    setCareReminderDate(item.careReminderDate ?? '');
    setCareReminderNote(item.careReminderNote ?? '');
    setRating(item.rating);
    setTagsText(item.tags.join(', '));
    setNotes(item.notes ?? '');
    setPhotoFile(null);
    setRemovePhoto(false);
    setErrors({});
  }, [item]);

  useEffect(() => {
    if (!photoFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  if (!item) return null;

  const toggleOccasion = (occ: WardrobeOccasion) => {
    setOccasions((prev) =>
      prev.includes(occ) ? prev.filter((x) => x !== occ) : [...prev, occ],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    const parsedPrice = purchasePrice.trim() ? Number(purchasePrice) : undefined;
    const resolvedCategory = newCat.trim() || category;
    if (newCat.trim()) {
      await onAddCategory(newCat.trim());
    }

    const candidate: WardrobeItemDraft = {
      name: name.trim(),
      category: resolvedCategory,
      colorName: colorName.trim(),
      colorHex: colorHex.trim(),
      pattern,
      material: material.trim(),
      brand: brand.trim(),
      size: size.trim(),
      fitNote: fitNote.trim(),
      season,
      occasions: occasions.length ? occasions : ['Casual'],
      purchaseDate: purchaseDate.trim(),
      purchasePrice:
        parsedPrice !== undefined && Number.isFinite(parsedPrice) ? parsedPrice : undefined,
      purchasedFrom: purchasedFrom.trim(),
      careInstructions: {
        wash: wash.trim(),
        dryClean,
        ironTemp,
        notes: careNotes.trim(),
      },
      status,
      statusNote: statusNote.trim(),
      location: location.trim(),
      careReminderDate: careReminderDate.trim(),
      careReminderNote: careReminderNote.trim(),
      rating,
      tags: tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      notes: notes.trim(),
    };

    const validated = wardrobeItemDraftSchema.safeParse(candidate);
    if (!validated.success) {
      const nextErrs: Record<string, string> = {};
      for (const issue of validated.error.issues) {
        const key = String(issue.path[0] ?? 'form');
        if (!nextErrs[key]) nextErrs[key] = issue.message;
      }
      setErrors(nextErrs);
      return;
    }

    setSaving(true);
    try {
      await onSave(
        item.id,
        { ...candidate, removePhoto },
        photoFile ?? undefined,
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex justify-end bg-black/55"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${item.name}`}
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="flex h-full w-full max-w-xl flex-col border-l border-border bg-card shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4 shrink-0">
          <div>
            <h2 className="text-base font-semibold text-foreground">Edit Garment</h2>
            <p className="text-xs text-muted-foreground">{item.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted cursor-pointer"
            aria-label="Close edit sheet"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Photo section */}
          <div className="flex items-center gap-4">
            <div className="h-24 w-20 shrink-0 overflow-hidden rounded-lg border border-border">
              {previewUrl ? (
                <img src={previewUrl} alt="New garment preview" loading="lazy" decoding="async" className="h-full w-full object-cover" />
              ) : (
                <LazyWardrobePhoto
                  photoId={removePhoto ? undefined : item.photoId}
                  alt={item.name}
                  colorHex={colorHex}
                  colorName={colorName}
                  category={category}
                  className="h-full w-full"
                  eager
                />
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setPhotoFile(f);
                    setRemovePhoto(false);
                  }
                  e.target.value = '';
                }}
                className="hidden"
              />
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setPhotoFile(f);
                    setRemovePhoto(false);
                  }
                  e.target.value = '';
                }}
                className="hidden"
              />
              <Button type="button" variant="outline" size="sm" onClick={() => cameraRef.current?.click()}>
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                Camera
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Replace Photo
              </Button>
              {(item.photoId || previewUrl) && !removePhoto && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setPhotoFile(null);
                    setRemovePhoto(true);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Remove
                </Button>
              )}
            </div>
          </div>

          {/* Core Identity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <Label htmlFor="edit-w-name">Name *</Label>
              <Input
                id="edit-w-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={Boolean(errors.name)}
              />
              {errors.name && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.name}</p>}
            </div>

            <div>
              <Label htmlFor="edit-w-cat">Category *</Label>
              <Select id="edit-w-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="edit-w-new-cat">Or Add Custom Category</Label>
              <Input
                id="edit-w-new-cat"
                value={newCat}
                onChange={(e) => setNewCat(e.target.value)}
                placeholder="Optional new category"
              />
            </div>

            <div>
              <Label htmlFor="edit-w-color">Colour Name *</Label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Colour hex"
                  value={/^#[0-9a-fA-F]{6}$/.test(colorHex) ? colorHex : '#1E3A5F'}
                  onChange={(e) => setColorHex(e.target.value.toUpperCase())}
                  className="h-9 w-10 shrink-0 cursor-pointer rounded-md border border-input bg-background p-0.5"
                />
                <Input
                  id="edit-w-color"
                  value={colorName}
                  onChange={(e) => setColorName(e.target.value)}
                  aria-invalid={Boolean(errors.colorName)}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="edit-w-hex">Hex Code</Label>
              <Input
                id="edit-w-hex"
                value={colorHex}
                onChange={(e) => setColorHex(e.target.value)}
                className="font-mono"
                aria-invalid={Boolean(errors.colorHex)}
              />
              {errors.colorHex && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.colorHex}</p>}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {WARDROBE_COLOR_SWATCHES.map((sw) => (
              <button
                key={sw.name}
                type="button"
                title={sw.name}
                onClick={() => {
                  setColorName(sw.name);
                  setColorHex(sw.hex);
                }}
                className={cn(
                  'h-6 w-6 rounded-full border cursor-pointer',
                  colorHex.toLowerCase() === sw.hex.toLowerCase()
                    ? 'border-primary ring-2 ring-primary/40'
                    : 'border-border',
                )}
                style={{ backgroundColor: sw.hex }}
              />
            ))}
          </div>

          {/* Fabric, Fit, Brand */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 border-t border-border pt-4">
            <div>
              <Label htmlFor="edit-w-pattern">Pattern</Label>
              <Select id="edit-w-pattern" value={pattern} onChange={(e) => setPattern(e.target.value)}>
                {WARDROBE_PATTERNS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="edit-w-material">Material</Label>
              <Input
                id="edit-w-material"
                value={material}
                onChange={(e) => setMaterial(e.target.value)}
                placeholder="Cotton, Linen, Wool"
              />
            </div>
            <div>
              <Label htmlFor="edit-w-brand">Brand</Label>
              <Input
                id="edit-w-brand"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="Brand name"
              />
            </div>
            <div>
              <Label htmlFor="edit-w-size">Size</Label>
              <Input
                id="edit-w-size"
                value={size}
                onChange={(e) => setSize(e.target.value)}
                placeholder="M / 40 / UK 9"
              />
            </div>
            <div className="col-span-2">
              <Label htmlFor="edit-w-fit">Fit Note</Label>
              <Input
                id="edit-w-fit"
                value={fitNote}
                onChange={(e) => setFitNote(e.target.value)}
                placeholder="Slim fit, slightly loose at sleeves..."
              />
            </div>
          </div>

          {/* Season, Status, Location, Occasions */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-border pt-4">
            <div>
              <Label htmlFor="edit-w-season">Season</Label>
              <Select id="edit-w-season" value={season} onChange={(e) => setSeason(e.target.value as WardrobeSeason)}>
                {WARDROBE_SEASONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="edit-w-status">Status</Label>
              <Select id="edit-w-status" value={status} onChange={(e) => setStatus(e.target.value as WardrobeStatus)}>
                {WARDROBE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="edit-w-loc">Location (Almirah / Shelf)</Label>
              <Input
                id="edit-w-loc"
                list="edit-wardrobe-locations"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Almirah 1 · Shelf 2"
              />
              {knownLocations.length > 0 && (
                <datalist id="edit-wardrobe-locations">
                  {knownLocations.map((loc) => (
                    <option key={loc} value={loc} />
                  ))}
                </datalist>
              )}
            </div>
          </div>

          {(status === 'Needs repair' || status === 'Donated' || status === 'Discarded' || status === 'Stored') && (
            <div>
              <Label htmlFor="edit-w-status-note">Status Note</Label>
              <Input
                id="edit-w-status-note"
                value={statusNote}
                onChange={(e) => setStatusNote(e.target.value)}
                placeholder="e.g. Loose cuff button, Donated to Goonj, Stored in vacuum bag"
              />
            </div>
          )}

          <div>
            <Label>Occasions</Label>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {WARDROBE_OCCASIONS.map((occ) => {
                const active = occasions.includes(occ);
                return (
                  <button
                    key={occ}
                    type="button"
                    onClick={() => toggleOccasion(occ)}
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                      active
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {occ}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Purchase Details */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-border pt-4">
            <div>
              <Label htmlFor="edit-w-pdate">Purchase Date</Label>
              <Input
                id="edit-w-pdate"
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="edit-w-pprice">Purchase Price (INR)</Label>
              <Input
                id="edit-w-pprice"
                type="number"
                min={0}
                step="any"
                value={purchasePrice}
                onChange={(e) => setPurchasePrice(e.target.value)}
                className="font-mono tabular-nums"
              />
            </div>
            <div>
              <Label htmlFor="edit-w-pstore">Purchased From</Label>
              <Input
                id="edit-w-pstore"
                value={purchasedFrom}
                onChange={(e) => setPurchasedFrom(e.target.value)}
                placeholder="Myntra, South City Mall..."
              />
            </div>
          </div>

          {/* Care Instructions & Reminder */}
          <div className="space-y-3 border-t border-border pt-4">
            <div className="text-xs font-semibold text-foreground">Care Instructions &amp; Reminder</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="edit-w-wash">Wash Instruction</Label>
                <Input
                  id="edit-w-wash"
                  value={wash}
                  onChange={(e) => setWash(e.target.value)}
                  placeholder="Cold gentle wash, hand wash"
                />
              </div>
              <div>
                <Label htmlFor="edit-w-iron">Iron Temperature</Label>
                <Select
                  id="edit-w-iron"
                  value={ironTemp}
                  onChange={(e) => setIronTemp(e.target.value as IronTemperature)}
                >
                  {IRON_TEMPERATURES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={dryClean}
                onChange={(e) => setDryClean(e.target.checked)}
                className="h-4 w-4 accent-primary"
              />
              <span>Dry-clean only (triggers Home reminder after 3 wears)</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="edit-w-crem-date">Care / Storage Reminder Date</Label>
                <Input
                  id="edit-w-crem-date"
                  type="date"
                  value={careReminderDate}
                  onChange={(e) => setCareReminderDate(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="edit-w-crem-note">Reminder Note</Label>
                <Input
                  id="edit-w-crem-note"
                  value={careReminderNote}
                  onChange={(e) => setCareReminderNote(e.target.value)}
                  placeholder="Dry-clean before monsoon / winter pack"
                />
              </div>
            </div>
          </div>

          {/* Rating, Tags, Notes */}
          <div className="space-y-3 border-t border-border pt-4">
            <div className="flex items-center justify-between">
              <Label className="mb-0">Personal Rating</Label>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    aria-label={`Rate ${star} out of 5`}
                    onClick={() => setRating(rating === star ? undefined : star)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted cursor-pointer"
                  >
                    <Star
                      className={cn(
                        'h-4 w-4',
                        rating && star <= rating
                          ? 'fill-amber-500 text-amber-500'
                          : 'text-muted-foreground',
                      )}
                      aria-hidden="true"
                    />
                  </button>
                ))}
              </div>
            </div>

            <div>
              <Label htmlFor="edit-w-tags">Tags (comma-separated)</Label>
              <Input
                id="edit-w-tags"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="linen, kolkata-summer, breathable"
              />
            </div>

            <div>
              <Label htmlFor="edit-w-notes">Notes</Label>
              <Textarea
                id="edit-w-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Tailor alterations, pairing ideas, comfort notes..."
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
