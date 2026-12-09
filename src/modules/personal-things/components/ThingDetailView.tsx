import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Backpack,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  ImagePlus,
  Lock,
  MapPin,
  Plus,
  RotateCcw,
  Trash2,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  computeWarrantyStatus,
  evaluateMaintenanceTask,
  formatInr,
  generateWarrantyIcs,
  getLendOverdueDays,
  isLendActive,
  toDateString,
} from '../engine';
import type {
  LendDirection,
  LendRecord,
  LendRecordDraft,
  PersonalThing,
  PersonalThingAttachment,
} from '../types';
import { AttachmentThumb, useBlobUrl } from './AttachmentThumb';

interface ThingDetailViewProps {
  thing: PersonalThing;
  lends: LendRecord[];
  attachmentMap: Map<string, PersonalThingAttachment>;
  hasVaultPassphrase: boolean;
  isVaultUnlocked: boolean;
  onUnlockVault: (passphrase: string) => Promise<boolean>;
  onDecryptSerial: (thing: PersonalThing, passphrase?: string) => Promise<string>;
  onBack: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onAddPhoto: (thingId: string, file: File) => Promise<unknown>;
  onRemovePhoto: (thingId: string, attachmentId: string) => Promise<void>;
  onSetInvoice: (thingId: string, file: File) => Promise<unknown>;
  onRemoveInvoice: (thingId: string) => Promise<void>;
  onCreateLend: (draft: LendRecordDraft) => Promise<unknown>;
  onMarkReturned: (lendId: string, person: string) => Promise<void>;
  onAddMaintenanceTask: (
    thingId: string,
    input: { title: string; intervalMonths: number; nextDueDate?: string; notes?: string },
  ) => Promise<unknown>;
  onCompleteMaintenanceTask: (thingId: string, taskId: string, notes?: string) => Promise<void>;
  onRemoveMaintenanceTask: (thingId: string, taskId: string) => Promise<void>;
}

function downloadBlobFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const ThingDetailView: React.FC<ThingDetailViewProps> = ({
  thing,
  lends,
  attachmentMap,
  hasVaultPassphrase,
  isVaultUnlocked,
  onUnlockVault,
  onDecryptSerial,
  onBack,
  onEdit,
  onArchive,
  onRestore,
  onAddPhoto,
  onRemovePhoto,
  onSetInvoice,
  onRemoveInvoice,
  onCreateLend,
  onMarkReturned,
  onAddMaintenanceTask,
  onCompleteMaintenanceTask,
  onRemoveMaintenanceTask,
}) => {
  const [photoIdx, setPhotoIdx] = useState(0);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const invoiceInputRef = useRef<HTMLInputElement>(null);

  // Encrypted serial reveal state (auto re-hides after 10s)
  const [revealedSerial, setRevealedSerial] = useState<string | null>(null);
  const [showUnlockPrompt, setShowUnlockPrompt] = useState(false);
  const [unlockInput, setUnlockInput] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const hideTimerRef = useRef<number | null>(null);

  // Quick Lend form state
  const [showLendForm, setShowLendForm] = useState(false);
  const [lendDirection, setLendDirection] = useState<LendDirection>('lent-out');
  const [lendPerson, setLendPerson] = useState('');
  const [lendDate, setLendDate] = useState(toDateString());
  const [lendExpected, setLendExpected] = useState('');
  const [lendNotes, setLendNotes] = useState('');

  // Quick Maintenance Task form state
  const [showMaintForm, setShowMaintForm] = useState(false);
  const [maintTitle, setMaintTitle] = useState('');
  const [maintInterval, setMaintInterval] = useState('3');
  const [maintNextDue, setMaintNextDue] = useState('');

  const photos = useMemo(
    () =>
      thing.photoIds
        .map((id) => attachmentMap.get(id))
        .filter((a): a is PersonalThingAttachment => Boolean(a)),
    [thing.photoIds, attachmentMap],
  );

  const safePhotoIdx = photos.length === 0 ? 0 : Math.min(photoIdx, photos.length - 1);
  const activePhoto = photos[safePhotoIdx];
  const invoice = thing.invoiceAttachmentId
    ? attachmentMap.get(thing.invoiceAttachmentId)
    : undefined;
  const invoicePreviewUrl = useBlobUrl(
    invoice && invoice.mimeType.startsWith('image/') ? invoice.blob : null,
  );

  const thingLends = useMemo(
    () =>
      lends
        .filter((l) => l.thingId === thing.id && !l.archived)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [lends, thing.id],
  );
  const activeLend = thingLends.find(isLendActive);
  const warranty = computeWarrantyStatus(thing.warrantyExpiry);

  useEffect(() => {
    setRevealedSerial(null);
    setShowUnlockPrompt(false);
    setUnlockInput('');
    setUnlockError('');
  }, [thing.id]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  const revealWithAutoHide = (value: string) => {
    setRevealedSerial(value);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      setRevealedSerial(null);
    }, 10_000);
  };

  const handleRevealSerialClick = async () => {
    if (revealedSerial !== null) {
      setRevealedSerial(null);
      return;
    }
    if (!thing.serialSensitive) {
      if (thing.serialNumber) revealWithAutoHide(thing.serialNumber);
      return;
    }
    if (isVaultUnlocked) {
      try {
        const plain = await onDecryptSerial(thing);
        revealWithAutoHide(plain);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to decrypt serial');
      }
      return;
    }
    setShowUnlockPrompt(true);
    setUnlockError('');
  };

  const handleUnlockAndReveal = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlockError('');
    const ok = await onUnlockVault(unlockInput);
    if (!ok) {
      setUnlockError('Incorrect serial vault passphrase.');
      return;
    }
    try {
      const plain = await onDecryptSerial(thing, unlockInput);
      revealWithAutoHide(plain);
      setShowUnlockPrompt(false);
      setUnlockInput('');
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Decryption failed.');
    }
  };

  const handleCopySerial = async () => {
    let val = revealedSerial;
    if (!val) {
      if (!thing.serialSensitive && thing.serialNumber) {
        val = thing.serialNumber;
      } else if (isVaultUnlocked) {
        val = await onDecryptSerial(thing);
      } else {
        setShowUnlockPrompt(true);
        return;
      }
    }
    try {
      await navigator.clipboard.writeText(val);
      toast.success('Serial number copied (auto-clears in 30s where supported)');
      window.setTimeout(() => {
        navigator.clipboard?.writeText('').catch(() => {});
      }, 30_000);
    } catch {
      toast.error('Clipboard access was denied by the browser.');
    }
  };

  const handleDownloadWarrantyIcs = () => {
    const ics = generateWarrantyIcs([thing]);
    const slug = thing.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'warranty';
    downloadBlobFile(new Blob([ics], { type: 'text/calendar;charset=utf-8' }), `${slug}-warranty.ics`);
    toast.success('Downloaded calendar reminder (.ics)');
  };

  const handleSubmitLend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lendPerson.trim()) return;
    try {
      await onCreateLend({
        thingId: thing.id,
        direction: lendDirection,
        person: lendPerson.trim(),
        date: lendDate,
        expectedReturn: lendExpected || undefined,
        notes: lendNotes.trim() || undefined,
      });
      setShowLendForm(false);
      setLendPerson('');
      setLendExpected('');
      setLendNotes('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save lend record.');
    }
  };

  const handleSubmitMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!maintTitle.trim()) return;
    try {
      await onAddMaintenanceTask(thing.id, {
        title: maintTitle.trim(),
        intervalMonths: Math.max(1, Number(maintInterval) || 3),
        nextDueDate: maintNextDue || undefined,
      });
      setShowMaintForm(false);
      setMaintTitle('');
      setMaintInterval('3');
      setMaintNextDue('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add reminder.');
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to catalog</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onEdit}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2"
          >
            <Edit3 className="w-4 h-4" />
            <span>Edit</span>
          </button>
          {thing.archived ? (
            <button
              type="button"
              onClick={onRestore}
              className="min-h-[44px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center gap-2"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Restore</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onArchive}
              className="min-h-[44px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-sm font-medium inline-flex items-center gap-2"
            >
              <Archive className="w-4 h-4" />
              <span>Archive</span>
            </button>
          )}
        </div>
      </div>

      {/* Main 2-Column Layout: Photo Carousel + Key Facts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Photo Carousel */}
        <div className="lg:col-span-6 space-y-3">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="relative aspect-[4/3] w-full bg-slate-100 dark:bg-slate-950">
              <AttachmentThumb
                attachment={activePhoto}
                alt={thing.name}
                className="w-full h-full object-contain"
                fallbackLabel="No photos attached yet"
              />

              {photos.length > 1 && (
                <>
                  <button
                    type="button"
                    aria-label="Previous photo"
                    onClick={() =>
                      setPhotoIdx((i) => (i - 1 + photos.length) % photos.length)
                    }
                    className="absolute left-3 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] rounded-full bg-slate-900/70 text-white flex items-center justify-center hover:bg-slate-900"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next photo"
                    onClick={() => setPhotoIdx((i) => (i + 1) % photos.length)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] rounded-full bg-slate-900/70 text-white flex items-center justify-center hover:bg-slate-900"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                  <span className="absolute bottom-3 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-slate-900/75 text-white text-xs font-medium">
                    {safePhotoIdx + 1} / {photos.length}
                  </span>
                </>
              )}
            </div>

            {/* Thumbnail Strip + Add / Delete Photo */}
            <div className="p-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 overflow-x-auto py-0.5">
                {photos.map((photo, idx) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => setPhotoIdx(idx)}
                    className={`w-12 h-12 rounded-lg overflow-hidden border-2 shrink-0 ${
                      idx === safePhotoIdx
                        ? 'border-indigo-600'
                        : 'border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <AttachmentThumb attachment={photo} alt={`${thing.name} ${idx + 1}`} />
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    try {
                      await onAddPhoto(thing.id, file);
                      setPhotoIdx(photos.length);
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'Photo upload failed.');
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>Add photo</span>
                </button>
                {activePhoto && (
                  <button
                    type="button"
                    onClick={() => void onRemovePhoto(thing.id, activePhoto.id)}
                    aria-label="Remove current photo"
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Key Facts Card */}
        <div className="lg:col-span-6 space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{thing.category}</span>
                <span>·</span>
                <span>{thing.condition}</span>
                {thing.carryItem && (
                  <>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 font-semibold">
                      <Backpack className="w-3.5 h-3.5" /> Everyday carry
                    </span>
                  </>
                )}
              </div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white mt-1">
                {thing.name}
              </h2>
              {(thing.brand || thing.model) && (
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
                  {[thing.brand, thing.model].filter(Boolean).join(' — ')}
                </p>
              )}
            </div>

            {/* Location Callout */}
            <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/70 dark:border-indigo-900/60 p-3.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                  Current Location
                </p>
                <p className="text-base font-semibold text-slate-900 dark:text-white flex items-center gap-1.5 mt-0.5">
                  <MapPin className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>{thing.currentLocation}</span>
                </p>
              </div>
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                {thing.status}
              </span>
            </div>

            {/* Key Facts Grid */}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Purchase Price</dt>
                <dd className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                  {typeof thing.purchasePrice === 'number' && thing.purchasePrice > 0
                    ? formatInr(thing.purchasePrice)
                    : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Purchase Date</dt>
                <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                  {thing.purchaseDate || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Purchased From</dt>
                <dd className="font-medium text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                  {thing.purchasedFrom || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500 dark:text-slate-400">Warranty Expiry</dt>
                <dd className="mt-0.5 flex items-center gap-2 flex-wrap">
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {thing.warrantyExpiry || '—'}
                  </span>
                  {warranty.state === 'expiring' && (
                    <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                      ({warranty.daysRemaining}d left)
                    </span>
                  )}
                  {warranty.state === 'expired' && (
                    <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                      (Expired)
                    </span>
                  )}
                </dd>
              </div>
            </dl>

            {thing.warrantyExpiry && (
              <button
                type="button"
                onClick={handleDownloadWarrantyIcs}
                className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <CalendarPlus className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>Add warranty expiry to calendar (.ics)</span>
              </button>
            )}

            {/* Serial Number Section (supports AES-256-GCM encryption) */}
            {(thing.serialNumber || thing.encryptedSerial) && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                    {thing.serialSensitive && <Lock className="w-3.5 h-3.5 text-indigo-500" />}
                    <span>
                      {thing.serialSensitive ? 'Serial Number (Encrypted)' : 'Serial Number'}
                    </span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleRevealSerialClick()}
                      className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                    >
                      {revealedSerial ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{revealedSerial ? 'Hide' : 'Reveal'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopySerial()}
                      className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </button>
                  </div>
                </div>
                <p className="font-mono text-sm text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 rounded-lg px-3 py-2 border border-slate-200 dark:border-slate-800 select-all">
                  {revealedSerial ?? '••••••••••••'}
                </p>

                {showUnlockPrompt && (
                  <form onSubmit={handleUnlockAndReveal} className="flex flex-col sm:flex-row gap-2 pt-1">
                    <input
                      type="password"
                      value={unlockInput}
                      onChange={(e) => setUnlockInput(e.target.value)}
                      placeholder={
                        hasVaultPassphrase
                          ? 'Enter serial vault passphrase...'
                          : 'Set serial vault passphrase...'
                      }
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                    />
                    <button
                      type="submit"
                      className="min-h-[40px] px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
                    >
                      Unlock
                    </button>
                    {unlockError && (
                      <p className="text-xs text-rose-600 dark:text-rose-400 w-full">{unlockError}</p>
                    )}
                  </form>
                )}
              </div>
            )}

            {/* Notes & Tags */}
            {thing.notes && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Notes</p>
                <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                  {thing.notes}
                </p>
              </div>
            )}
            {thing.tags.length > 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tags: {thing.tags.map((t) => `#${t}`).join('  ')}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Bottom 3 Sections: Invoice, Lend History, Maintenance */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Invoice Attachment Card */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>Invoice / Receipt</span>
            </h3>
            <input
              ref={invoiceInputRef}
              type="file"
              accept="application/pdf,image/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  await onSetInvoice(thing.id, file);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'Invoice upload failed.');
                }
              }}
            />
            <button
              type="button"
              onClick={() => invoiceInputRef.current?.click()}
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {invoice ? 'Replace' : 'Attach PDF / Photo'}
            </button>
          </div>

          {invoice ? (
            <div className="space-y-3">
              {invoicePreviewUrl && (
                <img
                  src={invoicePreviewUrl}
                  alt={invoice.fileName}
                  loading="lazy"
                  decoding="async"
                  className="w-full max-h-44 object-contain rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950"
                />
              )}
              <div className="text-xs text-slate-600 dark:text-slate-300">
                <p className="font-medium truncate">{invoice.fileName}</p>
                <p className="text-slate-400 mt-0.5">
                  {invoice.mimeType === 'application/pdf' ? 'PDF Document' : 'Image'} ·{' '}
                  {(invoice.sizeBytes / 1024).toFixed(1)} KB
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadBlobFile(invoice.blob, invoice.fileName)}
                  className="min-h-[40px] flex-1 px-3 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
                <button
                  type="button"
                  onClick={() => void onRemoveInvoice(thing.id)}
                  className="min-h-[40px] px-3 rounded-xl border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 text-xs font-medium"
                >
                  Remove
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No invoice attached yet. Attach a PDF bill or receipt photo for warranty claims and insurance exports.
            </p>
          )}
        </section>

        {/* Lend & Borrow Timeline */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Lend History</span>
            </h3>
            {!activeLend && (
              <button
                type="button"
                onClick={() => setShowLendForm((v) => !v)}
                className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Log lend
              </button>
            )}
          </div>

          {activeLend && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-3 space-y-2">
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                {activeLend.direction === 'lent-out' ? 'Lent to' : 'Borrowed from'}{' '}
                {activeLend.person}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Since {activeLend.date}
                {activeLend.expectedReturn ? ` · Expected ${activeLend.expectedReturn}` : ''}
                {getLendOverdueDays(activeLend) > 0 && (
                  <span className="text-rose-600 dark:text-rose-400 font-semibold">
                    {' '}
                    ({getLendOverdueDays(activeLend)}d overdue)
                  </span>
                )}
              </p>
              <button
                type="button"
                onClick={() => void onMarkReturned(activeLend.id, activeLend.person)}
                className="min-h-[40px] w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Mark returned</span>
              </button>
            </div>
          )}

          {showLendForm && (
            <form onSubmit={handleSubmitLend} className="space-y-2.5 pt-1">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setLendDirection('lent-out')}
                  className={`min-h-[38px] rounded-lg border text-xs font-medium ${
                    lendDirection === 'lent-out'
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Lent out
                </button>
                <button
                  type="button"
                  onClick={() => setLendDirection('borrowed')}
                  className={`min-h-[38px] rounded-lg border text-xs font-medium ${
                    lendDirection === 'borrowed'
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Borrowed
                </button>
              </div>
              <input
                type="text"
                required
                value={lendPerson}
                onChange={(e) => setLendPerson(e.target.value)}
                placeholder="Person name"
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  required
                  value={lendDate}
                  onChange={(e) => setLendDate(e.target.value)}
                  className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                <input
                  type="date"
                  value={lendExpected}
                  onChange={(e) => setLendExpected(e.target.value)}
                  aria-label="Expected return date"
                  className="min-h-[40px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <input
                type="text"
                value={lendNotes}
                onChange={(e) => setLendNotes(e.target.value)}
                placeholder="Notes (optional)"
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
              <button
                type="submit"
                className="min-h-[40px] w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
              >
                Save lend record
              </button>
            </form>
          )}

          {thingLends.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No lend or borrow history for this item.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {thingLends.map((rec) => (
                <li key={rec.id} className="py-2">
                  <p className="font-medium text-slate-800 dark:text-slate-200">
                    {rec.direction === 'lent-out' ? 'Lent to' : 'Borrowed from'} {rec.person}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400">
                    {rec.date} → {rec.returnedOn ? `Returned ${rec.returnedOn}` : 'Active'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Maintenance Reminders & Log */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2">
              <Wrench className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>Maintenance</span>
            </h3>
            <button
              type="button"
              onClick={() => setShowMaintForm((v) => !v)}
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add task
            </button>
          </div>

          {showMaintForm && (
            <form onSubmit={handleSubmitMaintenance} className="space-y-2 pt-1">
              <input
                type="text"
                required
                value={maintTitle}
                onChange={(e) => setMaintTitle(e.target.value)}
                placeholder="e.g. Clean camera lens, Charge power bank"
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-0.5">Every (months)</label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={maintInterval}
                    onChange={(e) => setMaintInterval(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-0.5">Next due (opt.)</label>
                  <input
                    type="date"
                    value={maintNextDue}
                    onChange={(e) => setMaintNextDue(e.target.value)}
                    className="w-full min-h-[40px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                className="min-h-[40px] w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
              >
                Save reminder
              </button>
            </form>
          )}

          {thing.maintenanceTasks.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No recurring maintenance tasks. Add one for battery top-ups, lens cleaning, or service checks.
            </p>
          ) : (
            <ul className="space-y-2">
              {thing.maintenanceTasks.map((task) => {
                const ev = evaluateMaintenanceTask(task);
                return (
                  <li
                    key={task.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          {task.title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Every {task.intervalMonths} mo · Next:{' '}
                          <span
                            className={
                              ev.state === 'overdue'
                                ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                : ev.state === 'due-soon'
                                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                  : ''
                            }
                          >
                            {task.nextDueDate}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onRemoveMaintenanceTask(thing.id, task.id)}
                        aria-label="Delete maintenance task"
                        className="text-slate-400 hover:text-rose-600 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onCompleteMaintenanceTask(thing.id, task.id)}
                      className="min-h-[36px] w-full rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-xs font-medium inline-flex items-center justify-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Mark done today
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {thing.maintenanceLogs.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                Recent logs
              </p>
              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                {thing.maintenanceLogs.slice(0, 5).map((log) => (
                  <li key={log.id} className="flex justify-between gap-2">
                    <span className="truncate">{log.title}</span>
                    <span className="text-slate-400 shrink-0">{log.date}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
