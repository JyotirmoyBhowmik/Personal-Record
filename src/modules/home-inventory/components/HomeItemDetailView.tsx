import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive,
  ArrowLeft,
  ArrowRightLeft,
  Camera,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Lock,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  addDaysToDateString,
  computeHomeWarrantyStatus,
  evaluateMaintenanceDue,
  formatInr,
  getItemMoveHistory,
  toDateString,
} from '../engine';
import { decryptNetworkSecureNote } from '../storage';
import type {
  HomeAttachment,
  HomeItem,
  HomeMaintenanceTask,
  HomeMaintenanceTaskDraft,
  HomeMoveLog,
  HomeRoom,
} from '../types';
import { HomeAttachmentThumb, useHomeBlobUrl } from './HomeAttachmentThumb';
import { sanitizeExternalUrl } from '../../../lib/sanitize';

interface HomeItemDetailViewProps {
  item: HomeItem;
  rooms: HomeRoom[];
  allItems: HomeItem[];
  attachmentMap: Map<string, HomeAttachment>;
  tasks: HomeMaintenanceTask[];
  moveLogs: HomeMoveLog[];
  notesVaultEntries: Array<{ id: string; title: string; type: string; sensitive: boolean }>;
  sessionPassphrase: string | null;
  onUnlockSecure: (passphrase: string) => Promise<boolean>;
  onTouchSecure: () => void;
  onBack: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onAddPhoto: (itemId: string, file: File) => Promise<void>;
  onRemovePhoto: (itemId: string, attachmentId: string) => Promise<void>;
  onSetInvoice: (itemId: string, file: File) => Promise<void>;
  onRemoveInvoice: (itemId: string) => Promise<void>;
  onMoveItem: (itemId: string, toRoomId: string, toZoneId?: string, notes?: string) => Promise<void>;
  onCreateMaintenance: (draft: HomeMaintenanceTaskDraft) => Promise<void>;
  onCompleteMaintenance: (taskId: string, notes?: string) => Promise<void>;
  onArchiveMaintenance: (taskId: string, title: string) => Promise<void>;
  onApplyStudyDefaults: (itemId: string) => Promise<void>;
}

export const HomeItemDetailView: React.FC<HomeItemDetailViewProps> = ({
  item,
  rooms,
  allItems,
  attachmentMap,
  tasks,
  moveLogs,
  notesVaultEntries,
  sessionPassphrase,
  onUnlockSecure,
  onTouchSecure,
  onBack,
  onEdit,
  onArchive,
  onRestore,
  onAddPhoto,
  onRemovePhoto,
  onSetInvoice,
  onRemoveInvoice,
  onMoveItem,
  onCreateMaintenance,
  onCompleteMaintenance,
  onArchiveMaintenance,
  onApplyStudyDefaults,
}) => {
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveRoomId, setMoveRoomId] = useState(item.roomId);
  const [moveZoneId, setMoveZoneId] = useState(item.zoneId ?? '');
  const [moveNotes, setMoveNotes] = useState('');

  // Maintenance task form
  const [maintOpen, setMaintOpen] = useState(false);
  const [maintTitle, setMaintTitle] = useState('');
  const [maintInterval, setMaintInterval] = useState('90');
  const [maintNextDue, setMaintNextDue] = useState(addDaysToDateString(toDateString(), 90));
  const [maintNotes, setMaintNotes] = useState('');

  // Encrypted secure note reveal (auto-hides after 10s, clipboard cleared after 30s)
  const [passInput, setPassInput] = useState('');
  const [revealedNote, setRevealedNote] = useState<string | null>(null);
  const [unlockError, setUnlockError] = useState('');

  useEffect(() => {
    setActivePhotoIdx(0);
    setRevealedNote(null);
    setUnlockError('');
  }, [item.id]);

  useEffect(() => {
    if (!revealedNote) return;
    const t = window.setTimeout(() => setRevealedNote(null), 10_000);
    return () => window.clearTimeout(t);
  }, [revealedNote]);

  const currentRoom = rooms.find((r) => r.id === item.roomId);
  const currentZone = currentRoom?.zones.find((z) => z.id === item.zoneId);
  const usableRooms = rooms.filter((r) => !r.archived && r.type !== 'kitchen-link');
  const targetMoveRoom = usableRooms.find((r) => r.id === moveRoomId);

  const photos = item.photoIds
    .map((pid) => attachmentMap.get(pid))
    .filter((a): a is HomeAttachment => Boolean(a));
  const activePhoto = photos[Math.min(activePhotoIdx, Math.max(0, photos.length - 1))];

  const invoiceAtt = item.invoiceAttachmentId
    ? attachmentMap.get(item.invoiceAttachmentId)
    : undefined;
  const invoiceBlobUrl = useHomeBlobUrl(invoiceAtt?.blob);

  const warranty = computeHomeWarrantyStatus(item.warrantyExpiry);
  const itemTasks = tasks.filter((t) => !t.archived && t.itemId === item.id);
  const itemMoves = getItemMoveHistory(moveLogs, item.id);

  const powerSource = item.itDetails?.powerSourceItemId
    ? allItems.find((i) => i.id === item.itDetails?.powerSourceItemId)
    : undefined;
  const linkedNote = item.itDetails?.network?.linkedNoteId
    ? notesVaultEntries.find((n) => n.id === item.itDetails?.network?.linkedNoteId)
    : undefined;

  const handleRevealSecureNote = async () => {
    const env = item.itDetails?.network?.encryptedSecureNote;
    if (!env) return;
    setUnlockError('');
    try {
      let pass = sessionPassphrase;
      if (!pass) {
        if (!passInput.trim()) {
          setUnlockError('Enter your secure note passphrase.');
          return;
        }
        const ok = await onUnlockSecure(passInput.trim());
        if (!ok) {
          setUnlockError('Incorrect passphrase.');
          return;
        }
        pass = passInput.trim();
        setPassInput('');
      } else {
        onTouchSecure();
      }
      const plain = await decryptNetworkSecureNote(env, pass);
      setRevealedNote(plain);
    } catch {
      setUnlockError('Could not decrypt secure note with this passphrase.');
    }
  };

  const handleCopySecureNote = async () => {
    if (!revealedNote) return;
    try {
      await navigator.clipboard.writeText(revealedNote);
      toast.success('Copied (auto-clearing clipboard in 30s)');
      window.setTimeout(() => {
        void navigator.clipboard.writeText('').catch(() => {});
      }, 30_000);
    } catch {
      toast.error('Clipboard permission denied.');
    }
  };

  const handleMoveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveRoomId) return;
    await onMoveItem(item.id, moveRoomId, moveZoneId || undefined, moveNotes.trim() || undefined);
    setMoveOpen(false);
    setMoveNotes('');
  };

  const handleAddMaintSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!maintTitle.trim()) return;
    const days = Math.max(1, parseInt(maintInterval || '90', 10) || 90);
    await onCreateMaintenance({
      itemId: item.id,
      title: maintTitle.trim(),
      intervalDays: days,
      nextDue: maintNextDue || addDaysToDateString(toDateString(), days),
      notes: maintNotes.trim() || undefined,
      tags: [],
    });
    setMaintOpen(false);
    setMaintTitle('');
    setMaintNotes('');
  };

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setMoveRoomId(item.roomId);
              setMoveZoneId(item.zoneId ?? '');
              setMoveOpen(true);
            }}
            className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            <span>Move Room</span>
          </button>

          <button
            type="button"
            onClick={onEdit}
            className="min-h-[40px] px-3 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>Edit</span>
          </button>

          {item.archived ? (
            <button
              type="button"
              onClick={onRestore}
              className="min-h-[40px] px-3 rounded-lg border border-teal-300 dark:border-teal-700 text-teal-700 dark:text-teal-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onArchive}
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Archive</span>
            </button>
          )}
        </div>
      </div>

      {/* Main 2-column Photo-Heavy Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Photo Gallery & Invoice */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="aspect-[4/3] w-full bg-slate-100 dark:bg-slate-800/60 relative">
              <HomeAttachmentThumb attachment={activePhoto} alt={item.name} />
              {activePhoto && (
                <button
                  type="button"
                  onClick={() => void onRemovePhoto(item.id, activePhoto.id)}
                  aria-label="Remove current photo"
                  className="absolute top-2.5 right-2.5 inline-flex h-8 w-8 items-center justify-center rounded-lg bg-black/60 text-white hover:bg-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="p-3 flex items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 overflow-x-auto">
                {photos.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setActivePhotoIdx(idx)}
                    className={`h-12 w-12 rounded-md overflow-hidden border-2 shrink-0 cursor-pointer ${
                      idx === activePhotoIdx
                        ? 'border-teal-600'
                        : 'border-transparent opacity-75 hover:opacity-100'
                    }`}
                  >
                    <HomeAttachmentThumb attachment={p} alt={`${item.name} photo ${idx + 1}`} />
                  </button>
                ))}
              </div>
              <label className="min-h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                <Camera className="w-3.5 h-3.5" />
                <span>Add photo</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void onAddPhoto(item.id, f);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          {/* Invoice Card */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Invoice / Bill
                </h3>
              </div>
              <label className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer">
                {invoiceAtt ? 'Replace' : 'Attach PDF / Image'}
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void onSetInvoice(item.id, f);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {invoiceAtt && invoiceBlobUrl ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-xs">
                <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                  {invoiceAtt.fileName}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={invoiceBlobUrl}
                    download={invoiceAtt.fileName}
                    className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-medium hover:underline"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void onRemoveInvoice(item.id)}
                    aria-label="Remove invoice"
                    className="text-slate-400 hover:text-red-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No bill attached yet. Attach a PDF or photo for warranty claims and insurance records.
              </p>
            )}
          </div>
        </div>

        {/* Right: Structured Specs, Room Templates, Maintenance & Move History */}
        <div className="lg:col-span-7 space-y-5">
          {/* Header & Key Facts */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {[currentRoom?.name, currentZone?.name, item.category, item.status]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              <h1 className="mt-1 text-xl font-bold text-slate-900 dark:text-slate-100">
                {item.name}
              </h1>
              {(item.brand || item.model) && (
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {[item.brand, item.model].filter(Boolean).join(' · ')}
                </p>
              )}
            </div>

            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Quantity &amp; Condition</dt>
                <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                  {item.quantity} · {item.condition}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Value (INR)</dt>
                <dd className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                  {item.purchasePrice !== undefined
                    ? formatInr(item.purchasePrice * Math.max(1, item.quantity))
                    : 'Not recorded'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Warranty</dt>
                <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100 font-mono tabular-nums">
                  {item.warrantyExpiry ? (
                    <span
                      className={
                        warranty.state === 'expired'
                          ? 'text-red-600 dark:text-red-400'
                          : warranty.state === 'expiring'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                      }
                    >
                      {item.warrantyExpiry}
                      {warranty.daysRemaining !== null
                        ? warranty.daysRemaining < 0
                          ? ` (Expired)`
                          : ` (${warranty.daysRemaining}d)`
                        : ''}
                    </span>
                  ) : (
                    'None'
                  )}
                </dd>
              </div>
              {item.purchaseDate && (
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Purchased</dt>
                  <dd className="mt-0.5 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {item.purchaseDate}
                  </dd>
                </div>
              )}
              {item.serialNumber && (
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Serial Number</dt>
                  <dd className="mt-0.5 font-mono text-slate-900 dark:text-slate-100 break-all">
                    {item.serialNumber}
                  </dd>
                </div>
              )}
              {sanitizeExternalUrl(item.manualUrl) && (
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">Manual / Support</dt>
                  <dd className="mt-0.5">
                    <a
                      href={sanitizeExternalUrl(item.manualUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 font-medium hover:underline"
                    >
                      <span>Open link</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </dd>
                </div>
              )}
            </dl>

            {item.notes && (
              <p className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line">
                {item.notes}
              </p>
            )}
          </div>

          {/* Bedroom Specific Block */}
          {item.bedroomDetails && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Bedroom Specs
              </h2>
              <dl className="grid grid-cols-2 gap-3 text-xs">
                {item.bedroomDetails.mattressSize && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Size</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100">
                      {item.bedroomDetails.mattressSize}
                    </dd>
                  </div>
                )}
                {item.bedroomDetails.replaceByDate && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Replace-by reminder</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">
                      {item.bedroomDetails.replaceByDate}
                    </dd>
                  </div>
                )}
                {item.bedroomDetails.wardrobeLocationLink && (
                  <div className="col-span-2">
                    <dt className="text-slate-500 dark:text-slate-400">Wardrobe Location Link</dt>
                    <dd className="mt-0.5">
                      <Link
                        to="/personal/wardrobe"
                        className="text-teal-700 dark:text-teal-400 font-medium hover:underline"
                      >
                        {item.bedroomDetails.wardrobeLocationLink} → Open Wardrobe
                      </Link>
                    </dd>
                  </div>
                )}
                {item.bedroomDetails.beddingSetCount !== undefined && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Bedding sets</dt>
                    <dd className="font-mono">{item.bedroomDetails.beddingSetCount}</dd>
                  </div>
                )}
                {item.bedroomDetails.beddingLastWashed && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Last washed</dt>
                    <dd className="font-mono">{item.bedroomDetails.beddingLastWashed}</dd>
                  </div>
                )}
              </dl>
            </div>
          )}

          {/* Drawing Room Specific Block */}
          {item.drawingDetails && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Drawing Room Specs
              </h2>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {item.drawingDetails.screenSizeInches && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Screen size</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100">
                      {item.drawingDetails.screenSizeInches}
                    </dd>
                  </div>
                )}
                {item.drawingDetails.inputsUsed && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Inputs used</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100">
                      {item.drawingDetails.inputsUsed}
                    </dd>
                  </div>
                )}
                {item.drawingDetails.remotesAndStreaming && (
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500 dark:text-slate-400">Remotes &amp; streaming</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100">
                      {item.drawingDetails.remotesAndStreaming}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          )}

          {/* Study Room IT & Network Block */}
          {item.itDetails && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  IT &amp; Network Configuration · {item.itDetails.deviceType}
                </h2>
                <button
                  type="button"
                  onClick={() => void onApplyStudyDefaults(item.id)}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  + Apply IT maintenance defaults
                </button>
              </div>

              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                {item.itDetails.macAddress && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">MAC Address</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">
                      {item.itDetails.macAddress}
                    </dd>
                  </div>
                )}
                {item.itDetails.estimatedWatts !== undefined && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Estimated Draw</dt>
                    <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {item.itDetails.estimatedWatts} W
                    </dd>
                  </div>
                )}
                {item.itDetails.powerCapacityWatts !== undefined && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Rated Capacity</dt>
                    <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {item.itDetails.powerCapacityWatts} W
                    </dd>
                  </div>
                )}
                {powerSource && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Powered By</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100">
                      {powerSource.name}
                    </dd>
                  </div>
                )}

                {/* Computer Specs */}
                {item.itDetails.computer?.hostname && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Hostname</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">
                      {item.itDetails.computer.hostname}
                    </dd>
                  </div>
                )}
                {item.itDetails.computer?.cpu && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">CPU</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {item.itDetails.computer.cpu}
                    </dd>
                  </div>
                )}
                {item.itDetails.computer?.ram && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">RAM</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {item.itDetails.computer.ram}
                    </dd>
                  </div>
                )}
                {item.itDetails.computer?.storage && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Storage</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {item.itDetails.computer.storage}
                    </dd>
                  </div>
                )}
                {item.itDetails.computer?.gpu && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">GPU</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {item.itDetails.computer.gpu}
                    </dd>
                  </div>
                )}
                {item.itDetails.computer?.osVersion && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">OS</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {item.itDetails.computer.osVersion}
                    </dd>
                  </div>
                )}
                {item.itDetails.computer?.backupStatus && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Backup</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {item.itDetails.computer.backupStatus}
                      {item.itDetails.computer.lastBackupDate
                        ? ` (${item.itDetails.computer.lastBackupDate})`
                        : ''}
                    </dd>
                  </div>
                )}
                {item.itDetails.computer?.diskEncryption && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Disk Encryption</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {item.itDetails.computer.diskEncryption}
                    </dd>
                  </div>
                )}

                {/* Network Gear Specs */}
                {item.itDetails.network?.role && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Role</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {item.itDetails.network.role}
                    </dd>
                  </div>
                )}
                {item.itDetails.network?.lanIp && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">LAN IP</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">
                      {item.itDetails.network.lanIp}
                    </dd>
                  </div>
                )}
                {item.itDetails.network?.firmwareVersion && (
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Firmware</dt>
                    <dd className="font-mono text-slate-900 dark:text-slate-100">
                      {item.itDetails.network.firmwareVersion}
                      {item.itDetails.network.lastFirmwareUpgrade
                        ? ` · ${item.itDetails.network.lastFirmwareUpgrade}`
                        : ''}
                    </dd>
                  </div>
                )}
                {item.itDetails.network?.vlanOrSsid && (
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500 dark:text-slate-400">VLAN / SSID</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {item.itDetails.network.vlanOrSsid}
                    </dd>
                  </div>
                )}
                {item.itDetails.network?.ispName && (
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500 dark:text-slate-400">ISP &amp; Plan</dt>
                    <dd className="text-slate-900 dark:text-slate-100">
                      {[
                        item.itDetails.network.ispName,
                        item.itDetails.network.ispPlan,
                        item.itDetails.network.supportNumber,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </dd>
                  </div>
                )}
              </dl>

              {/* Port Map List */}
              {(item.itDetails.network?.portMap?.length ?? 0) > 0 && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Port Map
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {item.itDetails.network!.portMap.map((pm) => (
                      <div key={pm.id} className="py-1.5 flex items-center justify-between gap-2">
                        <span className="font-mono text-teal-700 dark:text-teal-300">{pm.port}</span>
                        <span className="text-slate-800 dark:text-slate-200">{pm.targetLabel}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Linked Notes Vault entry & Encrypted Secure Note */}
              {(linkedNote || item.itDetails.network?.encryptedSecureNote) && (
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                  {linkedNote && (
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-500 dark:text-slate-400">
                        Linked Notes Vault Entry
                      </span>
                      <Link
                        to={`/personal/notes-vault?record=${encodeURIComponent(linkedNote.id)}`}
                        className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-400 hover:underline"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{linkedNote.title}</span>
                      </Link>
                    </div>
                  )}

                  {item.itDetails.network?.encryptedSecureNote && (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                          <Lock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                          Encrypted Secure Note (AES-256-GCM)
                        </span>
                        {revealedNote ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleCopySecureNote()}
                              className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              Copy
                            </button>
                            <button
                              type="button"
                              onClick={() => setRevealedNote(null)}
                              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                            >
                              <EyeOff className="w-3.5 h-3.5" />
                              Hide
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleRevealSecureNote()}
                            className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Reveal (10s)
                          </button>
                        )}
                      </div>

                      {!revealedNote && !sessionPassphrase && (
                        <div className="flex items-center gap-2">
                          <input
                            type="password"
                            value={passInput}
                            onChange={(e) => setPassInput(e.target.value)}
                            placeholder="Passphrase to decrypt"
                            className="flex-1 min-h-[36px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRevealSecureNote()}
                            className="min-h-[36px] px-3 rounded-md bg-teal-600 text-white text-xs font-medium cursor-pointer"
                          >
                            Unlock
                          </button>
                        </div>
                      )}

                      {revealedNote && (
                        <pre className="text-xs font-mono whitespace-pre-wrap text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-900 p-2.5 rounded border border-slate-200 dark:border-slate-800">
                          {revealedNote}
                        </pre>
                      )}

                      {unlockError && (
                        <p className="text-xs text-red-600 dark:text-red-400">{unlockError}</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Maintenance Tasks Section */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Maintenance Schedule
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setMaintOpen((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add task</span>
              </button>
            </div>

            {maintOpen && (
              <form
                onSubmit={(e) => void handleAddMaintSubmit(e)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3 space-y-2.5"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={maintTitle}
                    onChange={(e) => setMaintTitle(e.target.value)}
                    placeholder="e.g. AC filter service, Firmware check"
                    className="sm:col-span-2 min-h-[38px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
                  />
                  <input
                    type="number"
                    min="1"
                    value={maintInterval}
                    onChange={(e) => {
                      setMaintInterval(e.target.value);
                      const d = parseInt(e.target.value, 10);
                      if (d > 0) setMaintNextDue(addDaysToDateString(toDateString(), d));
                    }}
                    placeholder="Interval (days)"
                    className="min-h-[38px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={maintNextDue}
                    onChange={(e) => setMaintNextDue(e.target.value)}
                    className="min-h-[38px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
                  />
                  <input
                    type="text"
                    value={maintNotes}
                    onChange={(e) => setMaintNotes(e.target.value)}
                    placeholder="Notes (optional)"
                    className="min-h-[38px] rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setMaintOpen(false)}
                    className="min-h-[34px] px-3 rounded-md border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="min-h-[34px] px-3 rounded-md bg-teal-600 text-white text-xs font-medium cursor-pointer"
                  >
                    Save Task
                  </button>
                </div>
              </form>
            )}

            {itemTasks.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No maintenance reminders scheduled for this item yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {itemTasks.map((task) => {
                  const evalDue = evaluateMaintenanceDue(task);
                  return (
                    <div
                      key={task.id}
                      className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {task.title}
                        </div>
                        <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          Every {task.intervalDays}d · Next due{' '}
                          <span
                            className={
                              evalDue.state === 'overdue'
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : evalDue.state === 'due-soon'
                                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                  : ''
                            }
                          >
                            {task.nextDue}
                          </span>
                          {task.lastDone ? ` · Last done ${task.lastDone}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void onCompleteMaintenance(task.id)}
                          className="min-h-[36px] px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Done today</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void onArchiveMaintenance(task.id, task.title)}
                          aria-label={`Archive ${task.title}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded text-slate-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Room Move History */}
          {itemMoves.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Room Move History
              </h2>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {itemMoves.map((log) => (
                  <div key={log.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {log.fromRoomName}
                        {log.fromZoneName ? ` (${log.fromZoneName})` : ''} → {log.toRoomName}
                        {log.toZoneName ? ` (${log.toZoneName})` : ''}
                      </span>
                      {log.notes && (
                        <div className="text-slate-500 dark:text-slate-400">{log.notes}</div>
                      )}
                    </div>
                    <span className="font-mono tabular-nums text-slate-500 shrink-0">
                      {log.movedAt.slice(0, 10)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Move Between Rooms Modal */}
      {moveOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="move-item-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 id="move-item-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Move "{item.name}"
              </h3>
              <button
                type="button"
                onClick={() => setMoveOpen(false)}
                aria-label="Close move modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleMoveSubmit(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Destination room
                </label>
                <select
                  value={moveRoomId}
                  onChange={(e) => {
                    setMoveRoomId(e.target.value);
                    setMoveZoneId('');
                  }}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                >
                  {usableRooms.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Destination zone (optional)
                </label>
                <select
                  value={moveZoneId}
                  onChange={(e) => setMoveZoneId(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                >
                  <option value="">Whole room</option>
                  {(targetMoveRoom?.zones ?? []).map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Reason / notes (optional)
                </label>
                <input
                  type="text"
                  value={moveNotes}
                  onChange={(e) => setMoveNotes(e.target.value)}
                  placeholder="e.g. Moved spare monitor to guest desk"
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setMoveOpen(false)}
                  className="min-h-[40px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-4 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Log Move
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
