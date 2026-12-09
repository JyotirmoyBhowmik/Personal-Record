import React, { useEffect, useState } from 'react';
import { Lock, Plus, Trash2, X } from 'lucide-react';
import { encryptNetworkSecureNote } from '../storage';
import {
  COMPUTER_DEVICE_TYPES,
  HOME_ITEM_CONDITIONS,
  HOME_ITEM_STATUSES,
  NETWORK_DEVICE_TYPES,
  POWER_SOURCE_DEVICE_TYPES,
  STUDY_DEVICE_TYPES,
  type BedroomItemDetails,
  type DrawingRoomItemDetails,
  type HomeItem,
  type HomeItemCondition,
  type HomeItemDraft,
  type HomeItemStatus,
  type HomeRoom,
  type NetworkPortMapping,
  type StudyDeviceType,
  type StudyItDetails,
} from '../types';

interface HomeItemEditSheetProps {
  open: boolean;
  onClose: () => void;
  item?: HomeItem | null;
  defaultRoomId?: string;
  defaultZoneId?: string;
  rooms: HomeRoom[];
  allItems: HomeItem[];
  categories: string[];
  wardrobeLocations: Array<{ location: string; count: number }>;
  notesVaultEntries: Array<{ id: string; title: string; type: string; sensitive: boolean }>;
  sessionPassphrase: string | null;
  hasSecurePassphrase: boolean;
  onUnlockSecure: (passphrase: string) => Promise<boolean>;
  onAddCategory: (name: string) => Promise<string[]>;
  onSave: (
    draft: HomeItemDraft,
    options?: {
      photoFiles?: Array<{ blob: Blob; name?: string }>;
      invoiceFile?: { blob: Blob; name?: string };
      applyStudyDefaults?: boolean;
    },
  ) => Promise<void>;
}

export const HomeItemEditSheet: React.FC<HomeItemEditSheetProps> = ({
  open,
  onClose,
  item,
  defaultRoomId,
  defaultZoneId,
  rooms,
  allItems,
  categories,
  wardrobeLocations,
  notesVaultEntries,
  sessionPassphrase,
  hasSecurePassphrase,
  onUnlockSecure,
  onAddCategory,
  onSave,
}) => {
  const usableRooms = rooms.filter((r) => !r.archived && r.type !== 'kitchen-link');
  const powerSources = allItems.filter(
    (i) =>
      !i.archived &&
      i.id !== item?.id &&
      i.itDetails &&
      POWER_SOURCE_DEVICE_TYPES.includes(i.itDetails.deviceType),
  );
  const studyPeerDevices = allItems.filter(
    (i) => !i.archived && i.id !== item?.id && (Boolean(i.itDetails) || i.category === 'Network and IT'),
  );

  // Core shared fields
  const [roomId, setRoomId] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Furniture');
  const [customCategory, setCustomCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [condition, setCondition] = useState<HomeItemCondition>('Good');
  const [status, setStatus] = useState<HomeItemStatus>('In use');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [warrantyExpiry, setWarrantyExpiry] = useState('');
  const [manualUrl, setManualUrl] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [notes, setNotes] = useState('');
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);

  // Bedroom template state
  const [bedSubType, setBedSubType] = useState<NonNullable<BedroomItemDetails['subType']>>('bed-mattress');
  const [mattressSize, setMattressSize] = useState('');
  const [replaceByDate, setReplaceByDate] = useState('');
  const [wardrobeLocationLink, setWardrobeLocationLink] = useState('');
  const [beddingSetCount, setBeddingSetCount] = useState('');
  const [beddingLastWashed, setBeddingLastWashed] = useState('');
  const [bedServiceInterval, setBedServiceInterval] = useState('');

  // Drawing room template state
  const [drawSubType, setDrawSubType] = useState<NonNullable<DrawingRoomItemDetails['subType']>>('tv-entertainment');
  const [screenSizeInches, setScreenSizeInches] = useState('');
  const [inputsUsed, setInputsUsed] = useState('');
  const [remotesAndStreaming, setRemotesAndStreaming] = useState('');
  const [drawServiceInterval, setDrawServiceInterval] = useState('');

  // Study / IT template state
  const [deviceType, setDeviceType] = useState<StudyDeviceType>('Laptop');
  const [macAddress, setMacAddress] = useState('');
  const [estimatedWatts, setEstimatedWatts] = useState('');
  const [powerSourceItemId, setPowerSourceItemId] = useState('');
  const [powerCapacityWatts, setPowerCapacityWatts] = useState('');
  const [applyStudyDefaults, setApplyStudyDefaults] = useState(true);

  // Computer fields
  const [hostname, setHostname] = useState('');
  const [cpu, setCpu] = useState('');
  const [ram, setRam] = useState('');
  const [storageSpec, setStorageSpec] = useState('');
  const [gpu, setGpu] = useState('');
  const [osVersion, setOsVersion] = useState('');
  const [biosDriverNotes, setBiosDriverNotes] = useState('');
  const [backupStatus, setBackupStatus] = useState<'Backed up' | 'Overdue' | 'Not configured'>('Backed up');
  const [lastBackupDate, setLastBackupDate] = useState('');
  const [diskEncryption, setDiskEncryption] = useState<'Enabled' | 'Partial' | 'Disabled' | 'Unknown'>('Enabled');

  // Network gear fields (NEVER plaintext credentials)
  const [netRole, setNetRole] = useState('');
  const [firmwareVersion, setFirmwareVersion] = useState('');
  const [lastFirmwareUpgrade, setLastFirmwareUpgrade] = useState('');
  const [lanIp, setLanIp] = useState('');
  const [managementUrl, setManagementUrl] = useState('');
  const [vlanOrSsid, setVlanOrSsid] = useState('');
  const [ispName, setIspName] = useState('');
  const [ispPlan, setIspPlan] = useState('');
  const [supportNumber, setSupportNumber] = useState('');
  const [portMap, setPortMap] = useState<NetworkPortMapping[]>([]);
  const [newPortLabel, setNewPortLabel] = useState('');
  const [newPortTargetId, setNewPortTargetId] = useState('');
  const [newPortTargetLabel, setNewPortTargetLabel] = useState('');
  const [linkedNoteId, setLinkedNoteId] = useState('');
  const [secureNotePlainInput, setSecureNotePlainInput] = useState('');
  const [securePassInput, setSecurePassInput] = useState('');
  const [keepExistingSecureNote, setKeepExistingSecureNote] = useState(true);

  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setPhotoFiles([]);
    setInvoiceFile(null);
    setSecureNotePlainInput('');
    setSecurePassInput('');
    setNewPortLabel('');
    setNewPortTargetId('');
    setNewPortTargetLabel('');

    if (item) {
      setRoomId(item.roomId);
      setZoneId(item.zoneId ?? '');
      setName(item.name);
      setCategory(item.category);
      setBrand(item.brand ?? '');
      setModel(item.model ?? '');
      setSerialNumber(item.serialNumber ?? '');
      setQuantity(String(item.quantity ?? 1));
      setCondition(item.condition);
      setStatus(item.status);
      setPurchaseDate(item.purchaseDate ?? '');
      setPurchasePrice(item.purchasePrice !== undefined ? String(item.purchasePrice) : '');
      setWarrantyExpiry(item.warrantyExpiry ?? '');
      setManualUrl(item.manualUrl ?? '');
      setTagsInput(item.tags.join(', '));
      setNotes(item.notes ?? '');

      // Bedroom
      setBedSubType(item.bedroomDetails?.subType ?? 'bed-mattress');
      setMattressSize(item.bedroomDetails?.mattressSize ?? '');
      setReplaceByDate(item.bedroomDetails?.replaceByDate ?? '');
      setWardrobeLocationLink(item.bedroomDetails?.wardrobeLocationLink ?? '');
      setBeddingSetCount(
        item.bedroomDetails?.beddingSetCount !== undefined
          ? String(item.bedroomDetails.beddingSetCount)
          : '',
      );
      setBeddingLastWashed(item.bedroomDetails?.beddingLastWashed ?? '');
      setBedServiceInterval(
        item.bedroomDetails?.serviceIntervalDays !== undefined
          ? String(item.bedroomDetails.serviceIntervalDays)
          : '',
      );

      // Drawing
      setDrawSubType(item.drawingDetails?.subType ?? 'tv-entertainment');
      setScreenSizeInches(item.drawingDetails?.screenSizeInches ?? '');
      setInputsUsed(item.drawingDetails?.inputsUsed ?? '');
      setRemotesAndStreaming(item.drawingDetails?.remotesAndStreaming ?? '');
      setDrawServiceInterval(
        item.drawingDetails?.serviceIntervalDays !== undefined
          ? String(item.drawingDetails.serviceIntervalDays)
          : '',
      );

      // Study / IT
      setDeviceType(item.itDetails?.deviceType ?? 'Laptop');
      setMacAddress(item.itDetails?.macAddress ?? '');
      setEstimatedWatts(
        item.itDetails?.estimatedWatts !== undefined ? String(item.itDetails.estimatedWatts) : '',
      );
      setPowerSourceItemId(item.itDetails?.powerSourceItemId ?? '');
      setPowerCapacityWatts(
        item.itDetails?.powerCapacityWatts !== undefined
          ? String(item.itDetails.powerCapacityWatts)
          : '',
      );
      setHostname(item.itDetails?.computer?.hostname ?? '');
      setCpu(item.itDetails?.computer?.cpu ?? '');
      setRam(item.itDetails?.computer?.ram ?? '');
      setStorageSpec(item.itDetails?.computer?.storage ?? '');
      setGpu(item.itDetails?.computer?.gpu ?? '');
      setOsVersion(item.itDetails?.computer?.osVersion ?? '');
      setBiosDriverNotes(item.itDetails?.computer?.biosDriverNotes ?? '');
      setBackupStatus(item.itDetails?.computer?.backupStatus ?? 'Backed up');
      setLastBackupDate(item.itDetails?.computer?.lastBackupDate ?? '');
      setDiskEncryption(item.itDetails?.computer?.diskEncryption ?? 'Enabled');

      setNetRole(item.itDetails?.network?.role ?? '');
      setFirmwareVersion(item.itDetails?.network?.firmwareVersion ?? '');
      setLastFirmwareUpgrade(item.itDetails?.network?.lastFirmwareUpgrade ?? '');
      setLanIp(item.itDetails?.network?.lanIp ?? '');
      setManagementUrl(item.itDetails?.network?.managementUrl ?? '');
      setVlanOrSsid(item.itDetails?.network?.vlanOrSsid ?? '');
      setIspName(item.itDetails?.network?.ispName ?? '');
      setIspPlan(item.itDetails?.network?.ispPlan ?? '');
      setSupportNumber(item.itDetails?.network?.supportNumber ?? '');
      setPortMap(item.itDetails?.network?.portMap ?? []);
      setLinkedNoteId(item.itDetails?.network?.linkedNoteId ?? '');
      setKeepExistingSecureNote(Boolean(item.itDetails?.network?.encryptedSecureNote));
      setApplyStudyDefaults(false);
    } else {
      const targetRoomId = defaultRoomId || usableRooms[0]?.id || '';
      const targetRoom = usableRooms.find((r) => r.id === targetRoomId);
      setRoomId(targetRoomId);
      setZoneId(defaultZoneId ?? '');
      setName('');
      setCategory(targetRoom?.type === 'study' ? 'Network and IT' : 'Furniture');
      setBrand('');
      setModel('');
      setSerialNumber('');
      setQuantity('1');
      setCondition('Good');
      setStatus('In use');
      setPurchaseDate('');
      setPurchasePrice('');
      setWarrantyExpiry('');
      setManualUrl('');
      setTagsInput('');
      setNotes('');
      setBedSubType('bed-mattress');
      setMattressSize('');
      setReplaceByDate('');
      setWardrobeLocationLink('');
      setBeddingSetCount('');
      setBeddingLastWashed('');
      setBedServiceInterval('');
      setDrawSubType('tv-entertainment');
      setScreenSizeInches('');
      setInputsUsed('');
      setRemotesAndStreaming('');
      setDrawServiceInterval('');
      setDeviceType('Router');
      setMacAddress('');
      setEstimatedWatts('');
      setPowerSourceItemId('');
      setPowerCapacityWatts('');
      setHostname('');
      setCpu('');
      setRam('');
      setStorageSpec('');
      setGpu('');
      setOsVersion('');
      setBiosDriverNotes('');
      setBackupStatus('Backed up');
      setLastBackupDate('');
      setDiskEncryption('Enabled');
      setNetRole('');
      setFirmwareVersion('');
      setLastFirmwareUpgrade('');
      setLanIp('');
      setManagementUrl('');
      setVlanOrSsid('');
      setIspName('');
      setIspPlan('');
      setSupportNumber('');
      setPortMap([]);
      setLinkedNoteId('');
      setKeepExistingSecureNote(false);
      setApplyStudyDefaults(true);
    }
  }, [open, item, defaultRoomId, defaultZoneId]);

  if (!open) return null;

  const selectedRoom = usableRooms.find((r) => r.id === roomId);
  const showBedroom = selectedRoom?.type === 'bedroom';
  const showDrawing = selectedRoom?.type === 'drawing';
  const showStudyIt = selectedRoom?.type === 'study' || category === 'Network and IT';
  const isComputer = showStudyIt && COMPUTER_DEVICE_TYPES.includes(deviceType);
  const isNetwork = showStudyIt && NETWORK_DEVICE_TYPES.includes(deviceType);
  const isPowerSource = showStudyIt && POWER_SOURCE_DEVICE_TYPES.includes(deviceType);

  const handleAddPortRow = () => {
    const port = newPortLabel.trim();
    const peer = studyPeerDevices.find((d) => d.id === newPortTargetId);
    const label = peer ? peer.name : newPortTargetLabel.trim();
    if (!port || !label) return;
    setPortMap((prev) => [
      ...prev,
      {
        id: `pm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        port,
        targetItemId: peer?.id,
        targetLabel: label,
      },
    ]);
    setNewPortLabel('');
    setNewPortTargetId('');
    setNewPortTargetLabel('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Item name is required.');
      return;
    }
    if (!roomId) {
      setError('Please select a room.');
      return;
    }

    const parsedQty = Math.max(1, parseInt(quantity || '1', 10) || 1);
    const parsedPrice = purchasePrice.trim() ? Number(purchasePrice) : undefined;
    if (parsedPrice !== undefined && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
      setError('Enter a valid INR purchase price.');
      return;
    }

    let finalCategory = category;
    if (customCategory.trim()) {
      await onAddCategory(customCategory.trim());
      finalCategory = customCategory.trim();
    }

    setSaving(true);
    try {
      let bedroomDetails: BedroomItemDetails | undefined;
      if (showBedroom) {
        bedroomDetails = {
          subType: bedSubType,
          mattressSize: mattressSize.trim() || undefined,
          replaceByDate: replaceByDate || undefined,
          wardrobeLocationLink: wardrobeLocationLink.trim() || undefined,
          beddingSetCount: beddingSetCount.trim() ? parseInt(beddingSetCount, 10) : undefined,
          beddingLastWashed: beddingLastWashed || undefined,
          serviceIntervalDays: bedServiceInterval.trim()
            ? parseInt(bedServiceInterval, 10)
            : undefined,
        };
      }

      let drawingDetails: DrawingRoomItemDetails | undefined;
      if (showDrawing) {
        drawingDetails = {
          subType: drawSubType,
          screenSizeInches: screenSizeInches.trim() || undefined,
          inputsUsed: inputsUsed.trim() || undefined,
          remotesAndStreaming: remotesAndStreaming.trim() || undefined,
          serviceIntervalDays: drawServiceInterval.trim()
            ? parseInt(drawServiceInterval, 10)
            : undefined,
        };
      }

      let itDetails: StudyItDetails | undefined;
      if (showStudyIt) {
        let encryptedSecureNote =
          keepExistingSecureNote ? item?.itDetails?.network?.encryptedSecureNote : undefined;

        if (isNetwork && secureNotePlainInput.trim()) {
          const pass = sessionPassphrase || securePassInput.trim();
          if (!pass || pass.length < 6) {
            setError('Enter a passphrase (min 6 characters) to encrypt the network secure note.');
            setSaving(false);
            return;
          }
          if (!sessionPassphrase) {
            const ok = await onUnlockSecure(pass);
            if (!ok) {
              setError('Incorrect secure note passphrase.');
              setSaving(false);
              return;
            }
          }
          encryptedSecureNote = await encryptNetworkSecureNote(secureNotePlainInput.trim(), pass);
        }

        itDetails = {
          deviceType,
          macAddress: macAddress.trim() || undefined,
          estimatedWatts: estimatedWatts.trim() ? Number(estimatedWatts) : undefined,
          powerSourceItemId: !isPowerSource && powerSourceItemId ? powerSourceItemId : undefined,
          powerCapacityWatts:
            isPowerSource && powerCapacityWatts.trim() ? Number(powerCapacityWatts) : undefined,
          computer: isComputer
            ? {
                hostname: hostname.trim() || undefined,
                cpu: cpu.trim() || undefined,
                ram: ram.trim() || undefined,
                storage: storageSpec.trim() || undefined,
                gpu: gpu.trim() || undefined,
                osVersion: osVersion.trim() || undefined,
                biosDriverNotes: biosDriverNotes.trim() || undefined,
                backupStatus,
                lastBackupDate: lastBackupDate || undefined,
                diskEncryption,
              }
            : undefined,
          network: isNetwork
            ? {
                role: netRole.trim() || undefined,
                firmwareVersion: firmwareVersion.trim() || undefined,
                lastFirmwareUpgrade: lastFirmwareUpgrade || undefined,
                lanIp: lanIp.trim() || undefined,
                managementUrl: managementUrl.trim() || undefined,
                vlanOrSsid: vlanOrSsid.trim() || undefined,
                portMap,
                ispName: ispName.trim() || undefined,
                ispPlan: ispPlan.trim() || undefined,
                supportNumber: supportNumber.trim() || undefined,
                linkedNoteId: linkedNoteId || undefined,
                encryptedSecureNote,
              }
            : undefined,
        };
      }

      const draft: HomeItemDraft = {
        roomId,
        zoneId: zoneId || undefined,
        name: name.trim(),
        category: finalCategory,
        brand: brand.trim() || undefined,
        model: model.trim() || undefined,
        serialNumber: serialNumber.trim() || undefined,
        quantity: parsedQty,
        condition,
        status,
        purchaseDate: purchaseDate || undefined,
        purchasePrice: parsedPrice,
        warrantyExpiry: warrantyExpiry || undefined,
        manualUrl: manualUrl.trim() || undefined,
        notes: notes.trim() || undefined,
        tags: tagsInput
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        bedroomDetails,
        drawingDetails,
        itDetails,
      };

      await onSave(draft, {
        photoFiles: photoFiles.map((f) => ({ blob: f, name: f.name })),
        invoiceFile: invoiceFile ? { blob: invoiceFile, name: invoiceFile.name } : undefined,
        applyStudyDefaults: !item && showStudyIt && applyStudyDefaults,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save item.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="home-edit-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-2xl rounded-t-2xl sm:rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 id="home-edit-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {item ? `Edit ${item.name}` : 'Add Home Item'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close item form"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Core Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label htmlFor="hi-item-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Item name *
              </label>
              <input
                id="hi-item-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Daikin 1.5T Inverter AC, MikroTik RB5009 Router"
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
                required
              />
            </div>

            <div>
              <label htmlFor="hi-item-room" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Room *
              </label>
              <select
                id="hi-item-room"
                value={roomId}
                onChange={(e) => {
                  setRoomId(e.target.value);
                  setZoneId('');
                }}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                {usableRooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="hi-item-zone" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Zone (optional)
              </label>
              <select
                id="hi-item-zone"
                value={zoneId}
                onChange={(e) => setZoneId(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="">Whole room</option>
                {(selectedRoom?.zones ?? []).map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="hi-item-cat" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Category
              </label>
              <select
                id="hi-item-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="hi-item-custom-cat" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Or new category
              </label>
              <input
                id="hi-item-custom-cat"
                type="text"
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="Optional custom category"
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="hi-item-brand" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Brand
              </label>
              <input
                id="hi-item-brand"
                type="text"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="hi-item-model" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Model
              </label>
              <input
                id="hi-item-model"
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="hi-item-serial" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Serial number
              </label>
              <input
                id="hi-item-serial"
                type="text"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor="hi-item-qty" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Qty
                </label>
                <input
                  id="hi-item-qty"
                  type="number"
                  min="1"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="hi-item-cond" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Condition
                </label>
                <select
                  id="hi-item-cond"
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as HomeItemCondition)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  {HOME_ITEM_CONDITIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="hi-item-status" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Status
                </label>
                <select
                  id="hi-item-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value as HomeItemStatus)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  {HOME_ITEM_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="hi-item-pdate" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Purchase date
              </label>
              <input
                id="hi-item-pdate"
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="hi-item-price" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Purchase price (INR per unit)
              </label>
              <input
                id="hi-item-price"
                type="number"
                min="0"
                step="1"
                value={purchasePrice}
                onChange={(e) => setPurchasePrice(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="hi-item-war" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Warranty expiry
              </label>
              <input
                id="hi-item-war"
                type="date"
                value={warrantyExpiry}
                onChange={(e) => setWarrantyExpiry(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="hi-item-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Manual / Support URL
              </label>
              <input
                id="hi-item-url"
                type="url"
                value={manualUrl}
                onChange={(e) => setManualUrl(e.target.value)}
                placeholder="https://..."
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {/* ROOM TEMPLATE 1: BEDROOM */}
          {showBedroom && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Bedroom Details
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    Bedroom item type
                  </label>
                  <select
                    value={bedSubType}
                    onChange={(e) =>
                      setBedSubType(e.target.value as NonNullable<BedroomItemDetails['subType']>)
                    }
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                  >
                    <option value="bed-mattress">Bed &amp; Mattress</option>
                    <option value="wardrobe">Wardrobe / Almirah</option>
                    <option value="bedding">Bedding &amp; Linen</option>
                    <option value="ac-fan">AC or Fan</option>
                    <option value="curtains">Curtains</option>
                    <option value="lighting">Lighting</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                {bedSubType === 'bed-mattress' && (
                  <>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Bed / Mattress size
                      </label>
                      <input
                        type="text"
                        value={mattressSize}
                        onChange={(e) => setMattressSize(e.target.value)}
                        placeholder="e.g. King 78x72 in, Queen"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Mattress replace-by reminder
                      </label>
                      <input
                        type="date"
                        value={replaceByDate}
                        onChange={(e) => setReplaceByDate(e.target.value)}
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>
                  </>
                )}

                {bedSubType === 'wardrobe' && (
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Linked Wardrobe location
                    </label>
                    <input
                      type="text"
                      list="wardrobe-locs-datalist"
                      value={wardrobeLocationLink}
                      onChange={(e) => setWardrobeLocationLink(e.target.value)}
                      placeholder="e.g. Master Almirah"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    />
                    <datalist id="wardrobe-locs-datalist">
                      {wardrobeLocations.map((w) => (
                        <option key={w.location} value={w.location} />
                      ))}
                    </datalist>
                  </div>
                )}

                {bedSubType === 'bedding' && (
                  <>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Bedding sets count
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={beddingSetCount}
                        onChange={(e) => setBeddingSetCount(e.target.value)}
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Last washed date
                      </label>
                      <input
                        type="date"
                        value={beddingLastWashed}
                        onChange={(e) => setBeddingLastWashed(e.target.value)}
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>
                  </>
                )}

                {bedSubType === 'ac-fan' && (
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Service interval (days)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={bedServiceInterval}
                      onChange={(e) => setBedServiceInterval(e.target.value)}
                      placeholder="e.g. 180"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ROOM TEMPLATE 2: DRAWING ROOM */}
          {showDrawing && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3">
              <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Drawing Room Details
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    Drawing room item type
                  </label>
                  <select
                    value={drawSubType}
                    onChange={(e) =>
                      setDrawSubType(e.target.value as NonNullable<DrawingRoomItemDetails['subType']>)
                    }
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                  >
                    <option value="tv-entertainment">TV &amp; Entertainment</option>
                    <option value="sofa-furniture">Sofa &amp; Furniture</option>
                    <option value="lighting">Lighting</option>
                    <option value="decor">Decor</option>
                    <option value="guest-items">Guest Items</option>
                    <option value="ac-cooler">AC or Cooler</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                {drawSubType === 'tv-entertainment' && (
                  <>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Screen size
                      </label>
                      <input
                        type="text"
                        value={screenSizeInches}
                        onChange={(e) => setScreenSizeInches(e.target.value)}
                        placeholder="e.g. 55 inch 4K OLED"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Inputs used
                      </label>
                      <input
                        type="text"
                        value={inputsUsed}
                        onChange={(e) => setInputsUsed(e.target.value)}
                        placeholder="HDMI 1: Apple TV, HDMI 2 eARC: Soundbar"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Remotes &amp; streaming devices
                      </label>
                      <input
                        type="text"
                        value={remotesAndStreaming}
                        onChange={(e) => setRemotesAndStreaming(e.target.value)}
                        placeholder="Magic Remote, Apple TV 4K, Airtel Xstream"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>
                  </>
                )}

                {drawSubType === 'ac-cooler' && (
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Service interval (days)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={drawServiceInterval}
                      onChange={(e) => setDrawServiceInterval(e.target.value)}
                      placeholder="e.g. 180"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ROOM TEMPLATE 3: STUDY ROOM (NETWORK & IT) */}
          {showStudyIt && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Study Room — IT, Network &amp; Power Details
                </h3>
                {!item && (
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyStudyDefaults}
                      onChange={(e) => setApplyStudyDefaults(e.target.checked)}
                      className="h-4 w-4 accent-teal-600"
                    />
                    <span>Add default maintenance</span>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    Device type *
                  </label>
                  <select
                    value={deviceType}
                    onChange={(e) => setDeviceType(e.target.value as StudyDeviceType)}
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                  >
                    {STUDY_DEVICE_TYPES.map((dt) => (
                      <option key={dt} value={dt}>
                        {dt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    MAC address
                  </label>
                  <input
                    type="text"
                    value={macAddress}
                    onChange={(e) => setMacAddress(e.target.value)}
                    placeholder="AA:BB:CC:DD:EE:FF"
                    className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono"
                  />
                </div>

                {isPowerSource ? (
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Rated capacity (Watts)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={powerCapacityWatts}
                      onChange={(e) => setPowerCapacityWatts(e.target.value)}
                      placeholder="e.g. 600"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Estimated power (Watts)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={estimatedWatts}
                      onChange={(e) => setEstimatedWatts(e.target.value)}
                      placeholder="e.g. 45"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono"
                    />
                  </div>
                )}

                {!isPowerSource && (
                  <div className="sm:col-span-3">
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Connected to UPS / Power strip
                    </label>
                    <select
                      value={powerSourceItemId}
                      onChange={(e) => setPowerSourceItemId(e.target.value)}
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    >
                      <option value="">Wall outlet / Unassigned</option>
                      {powerSources.map((ps) => (
                        <option key={ps.id} value={ps.id}>
                          {ps.name} ({ps.itDetails?.deviceType}
                          {ps.itDetails?.powerCapacityWatts
                            ? ` · ${ps.itDetails.powerCapacityWatts}W`
                            : ''}
                          )
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Computer-specific fields */}
              {isComputer && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Hostname
                    </label>
                    <input
                      type="text"
                      value={hostname}
                      onChange={(e) => setHostname(e.target.value)}
                      placeholder="e.g. workstation-01.lan"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      OS &amp; version
                    </label>
                    <input
                      type="text"
                      value={osVersion}
                      onChange={(e) => setOsVersion(e.target.value)}
                      placeholder="e.g. Ubuntu 24.04 LTS / Windows 11 Pro"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">CPU</label>
                    <input
                      type="text"
                      value={cpu}
                      onChange={(e) => setCpu(e.target.value)}
                      placeholder="e.g. Ryzen 7 7840HS"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">RAM</label>
                    <input
                      type="text"
                      value={ram}
                      onChange={(e) => setRam(e.target.value)}
                      placeholder="e.g. 32 GB DDR5"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Storage</label>
                    <input
                      type="text"
                      value={storageSpec}
                      onChange={(e) => setStorageSpec(e.target.value)}
                      placeholder="e.g. 2 TB NVMe Gen4"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">GPU</label>
                    <input
                      type="text"
                      value={gpu}
                      onChange={(e) => setGpu(e.target.value)}
                      placeholder="e.g. Integrated / RTX 4060"
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Backup status
                    </label>
                    <select
                      value={backupStatus}
                      onChange={(e) =>
                        setBackupStatus(e.target.value as 'Backed up' | 'Overdue' | 'Not configured')
                      }
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    >
                      <option value="Backed up">Backed up</option>
                      <option value="Overdue">Overdue</option>
                      <option value="Not configured">Not configured</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Last backup date
                    </label>
                    <input
                      type="date"
                      value={lastBackupDate}
                      onChange={(e) => setLastBackupDate(e.target.value)}
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Disk encryption
                    </label>
                    <select
                      value={diskEncryption}
                      onChange={(e) =>
                        setDiskEncryption(
                          e.target.value as 'Enabled' | 'Partial' | 'Disabled' | 'Unknown',
                        )
                      }
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    >
                      <option value="Enabled">Enabled (BitLocker / FileVault / LUKS)</option>
                      <option value="Partial">Partial</option>
                      <option value="Disabled">Disabled</option>
                      <option value="Unknown">Unknown</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      BIOS / Driver notes
                    </label>
                    <input
                      type="text"
                      value={biosDriverNotes}
                      onChange={(e) => setBiosDriverNotes(e.target.value)}
                      placeholder="BIOS version, dock firmware, etc."
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    />
                  </div>
                </div>
              )}

              {/* Network Gear fields */}
              {isNetwork && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Role</label>
                      <input
                        type="text"
                        value={netRole}
                        onChange={(e) => setNetRole(e.target.value)}
                        placeholder="e.g. Core Router, PoE Switch, ISP ONT"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">LAN IP</label>
                      <input
                        type="text"
                        value={lanIp}
                        onChange={(e) => setLanIp(e.target.value)}
                        placeholder="e.g. 192.168.10.1"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Firmware version
                      </label>
                      <input
                        type="text"
                        value={firmwareVersion}
                        onChange={(e) => setFirmwareVersion(e.target.value)}
                        placeholder="e.g. RouterOS 7.16.2"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Last firmware upgrade
                      </label>
                      <input
                        type="date"
                        value={lastFirmwareUpgrade}
                        onChange={(e) => setLastFirmwareUpgrade(e.target.value)}
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Management URL
                      </label>
                      <input
                        type="text"
                        value={managementUrl}
                        onChange={(e) => setManagementUrl(e.target.value)}
                        placeholder="https://192.168.10.1"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        VLAN / SSID names
                      </label>
                      <input
                        type="text"
                        value={vlanOrSsid}
                        onChange={(e) => setVlanOrSsid(e.target.value)}
                        placeholder="VLAN 10 Mgmt, VLAN 20 LAN, Home-5G"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        ISP &amp; plan (if ONT / WAN router)
                      </label>
                      <input
                        type="text"
                        value={ispName}
                        onChange={(e) => setIspName(e.target.value)}
                        placeholder="e.g. Airtel Xstream Fiber"
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Plan speed &amp; support number
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={ispPlan}
                          onChange={(e) => setIspPlan(e.target.value)}
                          placeholder="300 Mbps"
                          className="min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
                        />
                        <input
                          type="text"
                          value={supportNumber}
                          onChange={(e) => setSupportNumber(e.target.value)}
                          placeholder="Support #"
                          className="min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Port Map Editor */}
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Port Map (feeds the SVG network diagram)
                    </div>
                    {portMap.length > 0 && (
                      <div className="space-y-1.5">
                        {portMap.map((pm) => (
                          <div
                            key={pm.id}
                            className="flex items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                          >
                            <span className="font-mono text-teal-700 dark:text-teal-300">
                              {pm.port}
                            </span>
                            <span className="flex-1 truncate text-slate-700 dark:text-slate-200">
                              → {pm.targetLabel}
                            </span>
                            <button
                              type="button"
                              onClick={() => setPortMap((prev) => prev.filter((p) => p.id !== pm.id))}
                              aria-label={`Remove port ${pm.port}`}
                              className="text-slate-400 hover:text-red-500 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <input
                        type="text"
                        value={newPortLabel}
                        onChange={(e) => setNewPortLabel(e.target.value)}
                        placeholder="Port (e.g. eth1)"
                        className="sm:col-span-3 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono"
                      />
                      <select
                        value={newPortTargetId}
                        onChange={(e) => {
                          setNewPortTargetId(e.target.value);
                          if (e.target.value) setNewPortTargetLabel('');
                        }}
                        className="sm:col-span-4 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs"
                      >
                        <option value="">Custom device label...</option>
                        {studyPeerDevices.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        disabled={Boolean(newPortTargetId)}
                        value={newPortTargetLabel}
                        onChange={(e) => setNewPortTargetLabel(e.target.value)}
                        placeholder="Or target name"
                        className="sm:col-span-3 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs disabled:opacity-50"
                      />
                      <button
                        type="button"
                        onClick={handleAddPortRow}
                        className="sm:col-span-2 min-h-[36px] rounded-lg bg-slate-800 dark:bg-slate-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add
                      </button>
                    </div>
                  </div>

                  {/* Encrypted Secure Note OR Notes Vault Link — NO plain text credentials */}
                  <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <Lock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                      <span>Credentials &amp; Admin Access (Never stored in plain text)</span>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        Link to existing Notes Vault entry
                      </label>
                      <select
                        value={linkedNoteId}
                        onChange={(e) => setLinkedNoteId(e.target.value)}
                        className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      >
                        <option value="">None</option>
                        {notesVaultEntries.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.title} ({n.type}
                            {n.sensitive ? ' · Encrypted' : ''})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                        {item?.itDetails?.network?.encryptedSecureNote
                          ? 'Replace encrypted secure note (leave blank to keep existing)'
                          : 'Or encrypt a secure note with AES-256-GCM'}
                      </label>
                      <textarea
                        rows={2}
                        value={secureNotePlainInput}
                        onChange={(e) => setSecureNotePlainInput(e.target.value)}
                        placeholder="Admin username, PPPoE ID, SSH key fingerprint, recovery PIN..."
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    {secureNotePlainInput.trim() && !sessionPassphrase && (
                      <div>
                        <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                          {hasSecurePassphrase
                            ? 'Enter Home Inventory secure note passphrase'
                            : 'Create a secure note passphrase (min 6 chars)'}
                        </label>
                        <input
                          type="password"
                          value={securePassInput}
                          onChange={(e) => setSecurePassInput(e.target.value)}
                          placeholder="Passphrase"
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Attachments on new item & Notes */}
          {!item && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Photos (optional, compressed ≤1024px)
                </label>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => setPhotoFiles(Array.from(e.target.files ?? []))}
                  className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 dark:file:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Invoice / Bill (PDF or Image)
                </label>
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  onChange={(e) => setInvoiceFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-slate-100 dark:file:bg-slate-800"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="hi-item-tags" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tags (comma-separated)
              </label>
              <input
                id="hi-item-tags"
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="warranty, inverter, homelab"
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="hi-item-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Notes
              </label>
              <input
                id="hi-item-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Vendor, extra details..."
                className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving...' : item ? 'Save Changes' : 'Create Item'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
