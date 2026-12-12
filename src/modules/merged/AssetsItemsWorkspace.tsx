import React, { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  Backpack,
  CheckCircle2,
  FileText,
  Home,
  Lock,
  Network,
  Paperclip,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  Unlock,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { encryptBinaryAttachment } from '../../lib/crypto';
import { apiFetch } from '../../lib/csrf-client';
import { daysUntil, formatDate, formatINR, generateId } from '../../lib/utils';
import { decryptNotePayload, encryptNotePayload } from '../notes-vault/crypto';

type AssetsTab = 'rooms' | 'categories' | 'carry' | 'maintenance' | 'lending' | 'wishlist';

function resolveAssetsTab(search: string): AssetsTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'categories') return 'categories';
  if (tab === 'carry') return 'carry';
  if (tab === 'maintenance') return 'maintenance';
  if (tab === 'lending') return 'lending';
  if (tab === 'wishlist') return 'wishlist';
  return 'rooms';
}

export interface UnifiedAssetItem {
  id: string;
  scope: 'home' | 'personal' | 'carry';
  roomId?: string | null;
  zone?: string | null;
  name: string;
  category: string;
  brand?: string | null;
  modelNumber?: string | null;
  currentLocation?: string | null;
  serialEncrypted?: string | null;
  serialIv?: string | null;
  serialSalt?: string | null;
  purchaseDate?: string | null;
  purchasePrice: number;
  currentValue: number;
  warrantyExpiryDate?: string | null;
  quantity: number;
  conditionStatus: 'excellent' | 'good' | 'fair' | 'needs_repair' | 'retired';
  status: 'active' | 'lent' | 'borrowed' | 'repair' | 'lost' | 'retired';
  carryItem: boolean;
  isWishlist: boolean;
  borrowerOrLender?: string | null;
  dueReturnDate?: string | null;
  attachmentId?: string | null;
  photoAttachmentIds: string[];
  notes?: string | null;
  isDevice: boolean;
  lanIp?: string | null;
  vlan?: string | null;
  firmware?: string | null;
  portMap?: string | null;
  meta?: Record<string, unknown>;
}

interface HomeRoomRow {
  id: string;
  name: string;
  roomType: string;
  floorLevel?: string | null;
}

interface AssetMaintenanceRow {
  id: string;
  roomId?: string | null;
  itemId: string;
  title: string;
  category: string;
  vendorName?: string | null;
  vendorPhone?: string | null;
  frequencyDays: number;
  lastCompletedDate?: string | null;
  nextDueDate: string;
  warrantyExpiryDate?: string | null;
  estimatedCost: number;
  priority: 'low' | 'medium' | 'high' | 'critical';
  status: 'scheduled' | 'due' | 'overdue' | 'completed' | 'paused';
  notes?: string | null;
}

interface AssetLendRow {
  id: string;
  itemId?: string | null;
  direction: 'lent-out' | 'borrowed';
  person: string;
  lendDate: string;
  expectedReturnDate?: string | null;
  returnedOn?: string | null;
  notes?: string | null;
  meta?: Record<string, unknown>;
}

interface AssetCarryChecklistRow {
  id: string;
  name: string;
  items: string[];
  notes?: string | null;
}

export const AssetsItemsWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveAssetsTab(location.search);

  const assetsCol = useDbModuleCollection<UnifiedAssetItem>({
    moduleId: 'assets-items',
    apiSlug: 'assets-items',
  });
  const roomsCol = useDbModuleCollection<HomeRoomRow>({
    moduleId: 'home-rooms',
    apiSlug: 'home-rooms',
  });
  const maintCol = useDbModuleCollection<AssetMaintenanceRow>({
    moduleId: 'asset-maintenance',
    apiSlug: 'asset-maintenance',
  });
  const lendsCol = useDbModuleCollection<AssetLendRow>({
    moduleId: 'asset-lends',
    apiSlug: 'asset-lends',
  });
  const checklistsCol = useDbModuleCollection<AssetCarryChecklistRow>({
    moduleId: 'asset-carry-checklists',
    apiSlug: 'asset-carry-checklists',
  });

  const roomsById = useMemo(() => new Map(roomsCol.items.map((r) => [r.id, r])), [roomsCol.items]);
  const assetsById = useMemo(() => new Map(assetsCol.items.map((a) => [a.id, a])), [assetsCol.items]);

  const activeAssets = useMemo(
    () => assetsCol.items.filter((a) => !a.isWishlist),
    [assetsCol.items],
  );
  const wishlistAssets = useMemo(
    () => assetsCol.items.filter((a) => Boolean(a.isWishlist)),
    [assetsCol.items],
  );
  const carryAssets = useMemo(
    () => activeAssets.filter((a) => Boolean(a.carryItem) || a.scope === 'carry'),
    [activeAssets],
  );
  const deviceAssets = useMemo(
    () => activeAssets.filter((a) => Boolean(a.isDevice)),
    [activeAssets],
  );

  // Needs Attention calculations (warranty <= 60d, overdue maintenance, overdue lending)
  const attention = useMemo(() => {
    const warranties60d = activeAssets
      .filter((a) => a.warrantyExpiryDate && a.status !== 'retired' && a.status !== 'lost')
      .map((a) => ({ asset: a, daysLeft: daysUntil(String(a.warrantyExpiryDate)) }))
      .filter((x) => x.daysLeft <= 60)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    const overdueMaint = maintCol.items
      .filter((m) => m.status !== 'paused' && m.status !== 'completed')
      .map((m) => ({ task: m, daysLeft: daysUntil(String(m.nextDueDate)) }))
      .filter((x) => x.daysLeft <= 7)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    const overdueLends = lendsCol.items
      .filter((l) => !l.returnedOn && l.expectedReturnDate)
      .map((l) => ({ lend: l, daysLeft: daysUntil(String(l.expectedReturnDate)) }))
      .filter((x) => x.daysLeft <= 0)
      .sort((a, b) => a.daysLeft - b.daysLeft);

    return { warranties60d, overdueMaint, overdueLends };
  }, [activeAssets, maintCol.items, lendsCol.items]);

  // Filter & Form states
  const [selectedRoomFilter, setSelectedRoomFilter] = useState<string>('all');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showDevicesOnly, setShowDevicesOnly] = useState(false);

  // Passphrase strictly stays in React component memory, never persisted
  const [serialPassphrase, setSerialPassphrase] = useState('');
  const [revealedSerials, setRevealedSerials] = useState<Record<string, string>>({});

  // Room creation
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomType, setNewRoomType] = useState('study');

  // Asset creation form
  const [assetForm, setAssetForm] = useState({
    name: '',
    category: 'Electronics',
    scope: 'home' as 'home' | 'personal' | 'carry',
    roomId: '',
    zone: '',
    currentLocation: '',
    brand: '',
    modelNumber: '',
    plainSerial: '',
    encryptSerial: true,
    purchaseDate: '',
    purchasePrice: 0,
    warrantyExpiryDate: '',
    carryItem: false,
    isDevice: false,
    lanIp: '',
    vlan: '',
    firmware: '',
    portMap: '',
    notes: '',
  });
  const [pendingInvoiceFile, setPendingInvoiceFile] = useState<File | null>(null);
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null);

  // Maintenance creation (always links to an asset)
  const [maintForm, setMaintForm] = useState({
    itemId: '',
    title: '',
    category: 'Appliance AMC',
    vendorName: '',
    vendorPhone: '',
    frequencyDays: 180,
    nextDueDate: new Date().toISOString().slice(0, 10),
    estimatedCost: 1200,
    priority: 'medium' as 'low' | 'medium' | 'high' | 'critical',
    notes: '',
  });

  // Lend creation
  const [lendForm, setLendForm] = useState({
    itemId: '',
    direction: 'lent-out' as 'lent-out' | 'borrowed',
    person: '',
    lendDate: new Date().toISOString().slice(0, 10),
    expectedReturnDate: '',
    notes: '',
  });

  // Carry checklist creation
  const [checklistForm, setChecklistForm] = useState({
    name: '',
    itemsText: '',
    notes: '',
  });

  // Wishlist creation
  const [wishForm, setWishForm] = useState({
    name: '',
    category: 'Electronics',
    brand: '',
    currentValue: 15000,
    notes: '',
  });

  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeAssets.filter((a) => {
      if (selectedRoomFilter !== 'all' && a.roomId !== selectedRoomFilter) return false;
      if (selectedCategoryFilter !== 'all' && a.category !== selectedCategoryFilter) return false;
      if (showDevicesOnly && !a.isDevice) return false;
      if (!q) return true;
      return [a.name, a.category, a.brand, a.modelNumber, a.zone, a.currentLocation, a.lanIp, a.vlan]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [activeAssets, selectedRoomFilter, selectedCategoryFilter, showDevicesOnly, searchQuery]);

  const categoriesList = useMemo(
    () => Array.from(new Set(activeAssets.map((a) => a.category).filter(Boolean))).sort(),
    [activeAssets],
  );

  const uploadAttachment = async (file: File, recordId: string): Promise<string | null> => {
    if (file.size > 4 * 1024 * 1024) {
      toast.error(`${file.name} exceeds 4 MB attachment limit`);
      return null;
    }
    if (serialPassphrase.trim().length < 6) {
      toast.error('Enter a Vault passphrase (min 6 chars) above before uploading an encrypted attachment.');
      return null;
    }
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const encrypted = await encryptBinaryAttachment(rawBytes, serialPassphrase.trim());
    const res = await apiFetch('/api/attachments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        moduleId: 'assets-items',
        recordId,
        fileName: file.name,
        contentType: file.type || 'application/octet-stream',
        payloadBase64: encrypted.ciphertextBase64,
        isClientEncrypted: true,
        encryptionIv: encrypted.iv,
        encryptionSalt: encrypted.salt,
        kdfIterations: encrypted.iter,
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { id?: string; item?: { id?: string } };
    return json.id ?? json.item?.id ?? null;
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetForm.name.trim()) return;
    const newId = generateId();

    let serialEncrypted: string | null = null;
    let serialIv: string | null = null;
    let serialSalt: string | null = null;
    const extraMeta: Record<string, unknown> = {};

    if (assetForm.plainSerial.trim()) {
      if (assetForm.encryptSerial) {
        if (serialPassphrase.length < 6) {
          toast.error('Enter a Vault passphrase (min 6 chars) above before encrypting a serial number.');
          return;
        }
        const env = await encryptNotePayload(
          { serial: assetForm.plainSerial.trim() },
          serialPassphrase,
        );
        serialEncrypted = env.ciphertext;
        serialIv = env.iv;
        serialSalt = env.salt;
        extraMeta.serialIter = env.iter;
      } else {
        extraMeta.plainSerial = assetForm.plainSerial.trim();
      }
    }

    let attachmentId: string | null = null;
    const photoAttachmentIds: string[] = [];
    if (pendingInvoiceFile) {
      attachmentId = await uploadAttachment(pendingInvoiceFile, newId);
    }
    if (pendingPhotoFile) {
      const pId = await uploadAttachment(pendingPhotoFile, newId);
      if (pId) photoAttachmentIds.push(pId);
    }

    const saved = await assetsCol.createItem({
      id: newId,
      scope: assetForm.carryItem ? 'carry' : assetForm.scope,
      roomId: assetForm.roomId || null,
      zone: assetForm.zone.trim() || null,
      name: assetForm.name.trim(),
      category: assetForm.category.trim() || 'General',
      brand: assetForm.brand.trim() || null,
      modelNumber: assetForm.modelNumber.trim() || null,
      currentLocation: assetForm.currentLocation.trim() || null,
      serialEncrypted,
      serialIv,
      serialSalt,
      purchaseDate: assetForm.purchaseDate || null,
      purchasePrice: assetForm.purchasePrice,
      currentValue: assetForm.purchasePrice,
      warrantyExpiryDate: assetForm.warrantyExpiryDate || null,
      quantity: 1,
      conditionStatus: 'good',
      status: 'active',
      carryItem: assetForm.carryItem,
      isWishlist: false,
      borrowerOrLender: null,
      dueReturnDate: null,
      attachmentId,
      photoAttachmentIds,
      notes: assetForm.notes.trim() || null,
      isDevice: assetForm.isDevice || Boolean(assetForm.lanIp.trim() || assetForm.vlan.trim()),
      lanIp: assetForm.lanIp.trim() || null,
      vlan: assetForm.vlan.trim() || null,
      firmware: assetForm.firmware.trim() || null,
      portMap: assetForm.portMap.trim() || null,
      meta: extraMeta,
    });

    if (saved) {
      toast.success(`Saved asset "${assetForm.name}"`);
      setAssetForm((f) => ({
        ...f,
        name: '',
        brand: '',
        modelNumber: '',
        plainSerial: '',
        lanIp: '',
        vlan: '',
        firmware: '',
        portMap: '',
        notes: '',
      }));
      setPendingInvoiceFile(null);
      setPendingPhotoFile(null);
    }
  };

  const handleDecryptSerial = async (asset: UnifiedAssetItem) => {
    if (!asset.serialEncrypted || !asset.serialIv || !asset.serialSalt) return;
    if (!serialPassphrase) {
      toast.error('Enter your serial passphrase in the unlock bar first.');
      return;
    }
    try {
      const plain = await decryptNotePayload<{ serial: string }>(
        {
          v: 1,
          alg: 'AES-256-GCM',
          kdf: 'PBKDF2-SHA256',
          iter: 310_000,
          salt: asset.serialSalt,
          iv: asset.serialIv,
          ciphertext: asset.serialEncrypted,
        },
        serialPassphrase,
      );
      setRevealedSerials((prev) => ({ ...prev, [asset.id]: plain.serial }));
      toast.success('Decrypted serial number in browser memory');
    } catch {
      toast.error('Wrong passphrase for encrypted serial number');
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoomName.trim()) return;
    const saved = await roomsCol.createItem({
      name: newRoomName.trim(),
      roomType: newRoomType,
    });
    if (saved) {
      toast.success(`Added room "${newRoomName}"`);
      setNewRoomName('');
    }
  };

  const handleCreateMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!maintForm.itemId) {
      toast.error('Every maintenance task must link to an asset.');
      return;
    }
    if (!maintForm.title.trim()) return;
    const linkedAsset = assetsById.get(maintForm.itemId);
    const saved = await maintCol.createItem({
      itemId: maintForm.itemId,
      roomId: linkedAsset?.roomId || null,
      title: maintForm.title.trim(),
      category: maintForm.category,
      vendorName: maintForm.vendorName.trim() || null,
      vendorPhone: maintForm.vendorPhone.trim() || null,
      frequencyDays: Math.max(1, maintForm.frequencyDays),
      nextDueDate: maintForm.nextDueDate,
      estimatedCost: maintForm.estimatedCost,
      priority: maintForm.priority,
      status: 'scheduled',
      notes: maintForm.notes.trim() || null,
    });
    if (saved) {
      toast.success(`Scheduled maintenance linked to ${linkedAsset?.name || 'asset'}`);
      setMaintForm((f) => ({ ...f, title: '', vendorName: '', vendorPhone: '', notes: '' }));
    }
  };

  const handleCreateLend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lendForm.person.trim()) return;
    const linked = lendForm.itemId ? assetsById.get(lendForm.itemId) : undefined;
    const saved = await lendsCol.createItem({
      itemId: lendForm.itemId || null,
      direction: lendForm.direction,
      person: lendForm.person.trim(),
      lendDate: lendForm.lendDate,
      expectedReturnDate: lendForm.expectedReturnDate || null,
      returnedOn: null,
      notes: lendForm.notes.trim() || null,
      meta: linked ? { thingName: linked.name } : {},
    });
    if (saved && linked) {
      await assetsCol.updateItem(linked.id, {
        status: lendForm.direction === 'borrowed' ? 'borrowed' : 'lent',
        borrowerOrLender: lendForm.person.trim(),
        dueReturnDate: lendForm.expectedReturnDate || null,
      });
    }
    if (saved) {
      toast.success(`Logged ${lendForm.direction} with ${lendForm.person}`);
      setLendForm((f) => ({ ...f, person: '', expectedReturnDate: '', notes: '' }));
    }
  };

  const handleMarkReturned = async (lend: AssetLendRow) => {
    const today = new Date().toISOString().slice(0, 10);
    await lendsCol.updateItem(lend.id, { returnedOn: today });
    if (lend.itemId) {
      await assetsCol.updateItem(lend.itemId, { status: 'active', borrowerOrLender: null, dueReturnDate: null });
    }
    toast.success('Marked as returned');
  };

  return (
    <ModuleShell
      moduleId="assets-items"
      getCsvRows={() =>
        activeAssets.map((a) => ({
          Name: a.name,
          Scope: a.scope,
          Category: a.category,
          Room: a.roomId ? roomsById.get(a.roomId)?.name || '' : '',
          Zone: a.zone || '',
          CarriedLocation: a.currentLocation || '',
          Brand: a.brand || '',
          Model: a.modelNumber || '',
          PurchasePrice_INR: a.purchasePrice,
          WarrantyExpiry: a.warrantyExpiryDate || '',
          Status: a.status,
          CarryItem: a.carryItem ? 'Yes' : 'No',
          NetworkDevice: a.isDevice ? 'Yes' : 'No',
          LAN_IP: a.lanIp || '',
          VLAN: a.vlan || '',
          Firmware: a.firmware || '',
        }))
      }
    >
      <div className="space-y-6">
        {assetsCol.dbError && (
          <Card className="p-4 border-destructive/40 bg-destructive/5 text-sm text-destructive">
            Database unavailable: {assetsCol.dbError}
          </Card>
        )}

        {/* Summary Metrics & Needs Attention Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Active Assets</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums">{activeAssets.length}</div>
            <div className="text-[11px] text-muted-foreground">{formatINR(activeAssets.reduce((s, a) => s + Number(a.currentValue || a.purchasePrice || 0), 0))} total</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">IT / Network Devices</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums flex items-center gap-1.5">
              <Network className="h-4 w-4 text-primary" />
              {deviceAssets.length}
            </div>
            <div className="text-[11px] text-muted-foreground">Readable by Homelab &amp; IPAM</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Warranties (&lt;=60d)</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {attention.warranties60d.length}
            </div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Due Maintenance</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
              {attention.overdueMaint.length}
            </div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Overdue Lends</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
              {attention.overdueLends.length}
            </div>
          </Card>
        </div>

        {(attention.warranties60d.length > 0 || attention.overdueMaint.length > 0 || attention.overdueLends.length > 0) && (
          <Card className="p-4 border-amber-500/40 bg-amber-500/5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-400">
              <ShieldAlert className="h-4 w-4" />
              <span>Needs Attention (60-day warranties, maintenance due, overdue lends)</span>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              {attention.warranties60d.slice(0, 4).map(({ asset, daysLeft }) => (
                <Badge key={asset.id} tone={daysLeft <= 0 ? 'danger' : 'warn'}>
                  Warranty: {asset.name} ({daysLeft <= 0 ? 'Expired' : `${daysLeft}d`})
                </Badge>
              ))}
              {attention.overdueMaint.slice(0, 4).map(({ task, daysLeft }) => (
                <Badge key={task.id} tone={daysLeft < 0 ? 'danger' : 'warn'}>
                  Maint: {task.title} ({daysLeft < 0 ? `${Math.abs(daysLeft)}d overdue` : `${daysLeft}d`})
                </Badge>
              ))}
              {attention.overdueLends.slice(0, 4).map(({ lend, daysLeft }) => (
                <Badge key={lend.id} tone="danger">
                  Overdue Lend: {lend.person} ({Math.abs(daysLeft)}d overdue)
                </Badge>
              ))}
            </div>
          </Card>
        )}

        {/* TAB: By Room & By Category */}
        {(activeTab === 'rooms' || activeTab === 'categories') && (
          <div className="space-y-6">
            {activeTab === 'rooms' && (
              <Card className="p-4">
                <form onSubmit={(e) => void handleCreateRoom(e)} className="flex flex-wrap items-end gap-3">
                  <div>
                    <Label htmlFor="room-name">Add Room</Label>
                    <Input id="room-name" value={newRoomName} onChange={(e) => setNewRoomName(e.target.value)} placeholder="Study / Server Closet / Bedroom" />
                  </div>
                  <div>
                    <Label htmlFor="room-type">Type</Label>
                    <Select id="room-type" value={newRoomType} onChange={(e) => setNewRoomType(e.target.value)}>
                      <option value="study">Study / Office</option>
                      <option value="bedroom">Bedroom</option>
                      <option value="drawing">Living / Drawing</option>
                      <option value="storage">Storage / Rack</option>
                      <option value="custom">Custom</option>
                    </Select>
                  </div>
                  <Button type="submit" variant="outline" size="sm">
                    <Plus className="h-3.5 w-3.5" />
                    Add Room
                  </Button>
                </form>
              </Card>
            )}

            {/* Filter & Serial Encryption Passphrase Bar */}
            <Card className="p-4 flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[200px]">
                <Label htmlFor="asset-search">Search Name, Brand, IP, Location</Label>
                <Input id="asset-search" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Filter assets..." />
              </div>
              {activeTab === 'rooms' ? (
                <div>
                  <Label htmlFor="room-filter">Room Filter</Label>
                  <Select id="room-filter" value={selectedRoomFilter} onChange={(e) => setSelectedRoomFilter(e.target.value)}>
                    <option value="all">All Rooms ({activeAssets.length})</option>
                    {roomsCol.items.map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </Select>
                </div>
              ) : (
                <div>
                  <Label htmlFor="cat-filter">Category Filter</Label>
                  <Select id="cat-filter" value={selectedCategoryFilter} onChange={(e) => setSelectedCategoryFilter(e.target.value)}>
                    <option value="all">All Categories ({activeAssets.length})</option>
                    {categoriesList.map((c) => <option key={c} value={c}>{c}</option>)}
                  </Select>
                </div>
              )}
              <div>
                <Label htmlFor="serial-pass">Serial Vault Passphrase (AES-GCM)</Label>
                <Input
                  id="serial-pass"
                  type="password"
                  value={serialPassphrase}
                  onChange={(e) => setSerialPassphrase(e.target.value)}
                  placeholder="For encrypting / revealing serials"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs pb-2 cursor-pointer">
                <input type="checkbox" checked={showDevicesOnly} onChange={(e) => setShowDevicesOnly(e.target.checked)} className="accent-primary" />
                <span>IT / Network Devices Only</span>
              </label>
            </Card>

            {/* Unified Asset Add Form */}
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-foreground mb-3">Add Unified Asset / Item</h2>
              <form onSubmit={(e) => void handleCreateAsset(e)} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
                <div className="col-span-2">
                  <Label htmlFor="as-name">Asset Name *</Label>
                  <Input id="as-name" value={assetForm.name} onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })} placeholder="Synology DS923+ / Garmin Fenix / Fridge" required />
                </div>
                <div>
                  <Label htmlFor="as-cat">Category</Label>
                  <Input id="as-cat" value={assetForm.category} onChange={(e) => setAssetForm({ ...assetForm, category: e.target.value })} placeholder="Network and IT / Gadgets" />
                </div>
                <div>
                  <Label htmlFor="as-room">Room</Label>
                  <Select id="as-room" value={assetForm.roomId} onChange={(e) => setAssetForm({ ...assetForm, roomId: e.target.value })}>
                    <option value="">Carried / Portable</option>
                    {roomsCol.items.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="as-zone">Zone / Carried Location</Label>
                  <Input
                    id="as-zone"
                    value={assetForm.roomId ? assetForm.zone : assetForm.currentLocation}
                    onChange={(e) =>
                      assetForm.roomId
                        ? setAssetForm({ ...assetForm, zone: e.target.value })
                        : setAssetForm({ ...assetForm, currentLocation: e.target.value })
                    }
                    placeholder="Rack Shelf 2 / Work Backpack"
                  />
                </div>
                <div>
                  <Label htmlFor="as-brand">Brand</Label>
                  <Input id="as-brand" value={assetForm.brand} onChange={(e) => setAssetForm({ ...assetForm, brand: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="as-model">Model</Label>
                  <Input id="as-model" value={assetForm.modelNumber} onChange={(e) => setAssetForm({ ...assetForm, modelNumber: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="as-serial">Serial #</Label>
                  <Input id="as-serial" value={assetForm.plainSerial} onChange={(e) => setAssetForm({ ...assetForm, plainSerial: e.target.value })} placeholder="Optional" />
                </div>
                <div className="flex items-center pb-2">
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <input type="checkbox" checked={assetForm.encryptSerial} onChange={(e) => setAssetForm({ ...assetForm, encryptSerial: e.target.checked })} className="accent-primary" />
                    <Lock className="h-3 w-3" />
                    <span>Encrypt Serial</span>
                  </label>
                </div>
                <div>
                  <Label htmlFor="as-pdate">Purchase Date</Label>
                  <Input id="as-pdate" type="date" value={assetForm.purchaseDate} onChange={(e) => setAssetForm({ ...assetForm, purchaseDate: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="as-price">Price (₹)</Label>
                  <Input id="as-price" type="number" value={assetForm.purchasePrice} onChange={(e) => setAssetForm({ ...assetForm, purchasePrice: Number(e.target.value) || 0 })} />
                </div>
                <div>
                  <Label htmlFor="as-warr">Warranty Expiry</Label>
                  <Input id="as-warr" type="date" value={assetForm.warrantyExpiryDate} onChange={(e) => setAssetForm({ ...assetForm, warrantyExpiryDate: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="as-inv">Invoice Attachment</Label>
                  <Input id="as-inv" type="file" onChange={(e) => setPendingInvoiceFile(e.target.files?.[0] ?? null)} />
                </div>
                <div>
                  <Label htmlFor="as-photo">Photo Attachment</Label>
                  <Input id="as-photo" type="file" accept="image/*" onChange={(e) => setPendingPhotoFile(e.target.files?.[0] ?? null)} />
                </div>
                <div className="flex flex-col gap-1 pb-1">
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <input type="checkbox" checked={assetForm.carryItem} onChange={(e) => setAssetForm({ ...assetForm, carryItem: e.target.checked })} className="accent-primary" />
                    <span>Carry / EDC item</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                    <input type="checkbox" checked={assetForm.isDevice} onChange={(e) => setAssetForm({ ...assetForm, isDevice: e.target.checked })} className="accent-primary" />
                    <span>Network / IT Device</span>
                  </label>
                </div>

                {(assetForm.isDevice || /network|it|homelab|server/i.test(assetForm.category)) && (
                  <>
                    <div>
                      <Label htmlFor="as-ip">LAN IP</Label>
                      <Input id="as-ip" value={assetForm.lanIp} onChange={(e) => setAssetForm({ ...assetForm, lanIp: e.target.value })} placeholder="10.10.20.15" />
                    </div>
                    <div>
                      <Label htmlFor="as-vlan">VLAN</Label>
                      <Input id="as-vlan" value={assetForm.vlan} onChange={(e) => setAssetForm({ ...assetForm, vlan: e.target.value })} placeholder="20" />
                    </div>
                    <div>
                      <Label htmlFor="as-fw">Firmware</Label>
                      <Input id="as-fw" value={assetForm.firmware} onChange={(e) => setAssetForm({ ...assetForm, firmware: e.target.value })} placeholder="DSM 7.2 / OpenWrt 24" />
                    </div>
                    <div className="col-span-2">
                      <Label htmlFor="as-ports">Port Map</Label>
                      <Input id="as-ports" value={assetForm.portMap} onChange={(e) => setAssetForm({ ...assetForm, portMap: e.target.value })} placeholder="eth0->Trunk, eth1->Management" />
                    </div>
                  </>
                )}

                <div className="col-span-2 lg:col-span-5">
                  <Label htmlFor="as-notes">Notes</Label>
                  <Input id="as-notes" value={assetForm.notes} onChange={(e) => setAssetForm({ ...assetForm, notes: e.target.value })} placeholder="Location details, accessories, warranty contact..." />
                </div>
                <Button type="submit">
                  <Plus className="h-4 w-4" />
                  Save Asset
                </Button>
              </form>
            </Card>

            {filteredAssets.length === 0 ? (
              <EmptyState title="No assets match this view" description="Add a household asset, gadget, or network device above." />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredAssets.map((a) => {
                  const room = a.roomId ? roomsById.get(a.roomId) : null;
                  const warrantyDays = a.warrantyExpiryDate ? daysUntil(String(a.warrantyExpiryDate)) : null;
                  return (
                    <Card key={a.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-sm text-foreground">{a.name}</span>
                            <Badge tone="neutral">{a.category}</Badge>
                            {a.isDevice && <Badge tone="ok">IT Device</Badge>}
                            {a.carryItem && <Badge tone="neutral">Carry</Badge>}
                            {a.status !== 'active' && <Badge tone="warn">{a.status}</Badge>}
                          </div>
                          <div className="text-xs text-muted-foreground mt-0.5">
                            {[
                              room ? `Room: ${room.name}${a.zone ? ` (${a.zone})` : ''}` : a.currentLocation ? `Location: ${a.currentLocation}` : 'Unassigned',
                              a.brand,
                              a.modelNumber,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                        <Button variant="ghost" size="sm" onClick={() => void assetsCol.deleteItem(a.id)} aria-label={`Archive ${a.name}`}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>

                      {a.isDevice && (a.lanIp || a.vlan || a.firmware || a.portMap) && (
                        <div className="rounded bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-foreground">
                          {[a.lanIp && `IP ${a.lanIp}`, a.vlan && `VLAN ${a.vlan}`, a.firmware && `FW ${a.firmware}`, a.portMap && `Ports ${a.portMap}`]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1 border-t border-border/50">
                        <span className="font-mono">{formatINR(Number(a.purchasePrice || 0))}</span>
                        {warrantyDays !== null && (
                          <StatusText tone={warrantyDays <= 0 ? 'danger' : warrantyDays <= 60 ? 'warn' : 'ok'}>
                            Warranty {warrantyDays <= 0 ? 'expired' : `in ${warrantyDays}d`} ({String(a.warrantyExpiryDate).slice(0, 10)})
                          </StatusText>
                        )}
                        {a.serialEncrypted && (
                          revealedSerials[a.id] ? (
                            <span className="inline-flex items-center gap-1 font-mono text-emerald-700 dark:text-emerald-400">
                              <Unlock className="h-3 w-3" /> {revealedSerials[a.id]}
                            </span>
                          ) : (
                            <Button size="sm" variant="outline" onClick={() => void handleDecryptSerial(a)}>
                              <Lock className="h-3 w-3" />
                              Decrypt Serial
                            </Button>
                          )
                        )}
                        {(a.attachmentId || (a.photoAttachmentIds && a.photoAttachmentIds.length > 0)) && (
                          <span className="inline-flex items-center gap-1 text-muted-foreground">
                            <Paperclip className="h-3 w-3" />
                            {a.attachmentId ? 'Invoice' : ''}
                            {a.photoAttachmentIds?.length ? ` +${a.photoAttachmentIds.length} photo` : ''}
                          </span>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB: Carry Lists */}
        {activeTab === 'carry' && (
          <div className="space-y-6">
            <Card className="p-5 space-y-2">
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Backpack className="h-4 w-4 text-primary" />
                Carry-Flagged Assets ({carryAssets.length})
              </h2>
              {carryAssets.length === 0 ? (
                <p className="text-xs text-muted-foreground">Flag items with "Carry / EDC item" in By Room or By Category to list them here.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {carryAssets.map((a) => (
                    <Badge key={a.id} tone="neutral">{a.name} ({a.currentLocation || a.category})</Badge>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-5">
              <h2 className="text-sm font-semibold text-foreground mb-3">Create Carry Checklist</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!checklistForm.name.trim()) return;
                  void checklistsCol.createItem({
                    name: checklistForm.name.trim(),
                    items: checklistForm.itemsText.split(',').map((s) => s.trim()).filter(Boolean),
                    notes: checklistForm.notes.trim() || null,
                  }).then((saved) => {
                    if (saved) {
                      toast.success(`Saved checklist "${checklistForm.name}"`);
                      setChecklistForm({ name: '', itemsText: '', notes: '' });
                    }
                  });
                }}
                className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
              >
                <div>
                  <Label htmlFor="chk-name">Checklist Name *</Label>
                  <Input id="chk-name" value={checklistForm.name} onChange={(e) => setChecklistForm({ ...checklistForm, name: e.target.value })} placeholder="Work Travel Pack" required />
                </div>
                <div>
                  <Label htmlFor="chk-items">Items (comma-separated)</Label>
                  <Input id="chk-items" value={checklistForm.itemsText} onChange={(e) => setChecklistForm({ ...checklistForm, itemsText: e.target.value })} placeholder="Laptop, USB-C Charger, YubiKey, Passport" />
                </div>
                <Button type="submit"><Plus className="h-4 w-4" />Save List</Button>
              </form>
            </Card>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {checklistsCol.items.map((c) => (
                <Card key={c.id} className="p-4 flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm">{c.name}</div>
                    <div className="text-xs text-muted-foreground mt-1">
                      {Array.isArray(c.items) && c.items.length > 0 ? c.items.join(' · ') : c.notes || 'Empty list'}
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => void checklistsCol.deleteItem(c.id)} aria-label={`Archive ${c.name}`}>
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* TAB: Maintenance (Always links to an asset) */}
        {activeTab === 'maintenance' && (
          <div className="space-y-6">
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
                <Wrench className="h-4 w-4 text-primary" />
                Schedule Asset Maintenance (Linked to Asset Required)
              </h2>
              {activeAssets.length === 0 ? (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Add at least one asset first in "By Room" or "By Category" — maintenance tasks always link to an asset.
                </p>
              ) : (
                <form onSubmit={(e) => void handleCreateMaintenance(e)} className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <Label htmlFor="mnt-asset">Linked Asset *</Label>
                    <Select id="mnt-asset" value={maintForm.itemId} onChange={(e) => setMaintForm({ ...maintForm, itemId: e.target.value })} required>
                      <option value="">Select asset…</option>
                      {activeAssets.map((a) => (
                        <option key={a.id} value={a.id}>{a.name} ({a.category})</option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="mnt-title">Task / AMC Title *</Label>
                    <Input id="mnt-title" value={maintForm.title} onChange={(e) => setMaintForm({ ...maintForm, title: e.target.value })} placeholder="Filter change / AC Jet Wash" required />
                  </div>
                  <div>
                    <Label htmlFor="mnt-due">Next Due Date *</Label>
                    <Input id="mnt-due" type="date" value={maintForm.nextDueDate} onChange={(e) => setMaintForm({ ...maintForm, nextDueDate: e.target.value })} required />
                  </div>
                  <div>
                    <Label htmlFor="mnt-freq">Every (Days)</Label>
                    <Input id="mnt-freq" type="number" min={1} value={maintForm.frequencyDays} onChange={(e) => setMaintForm({ ...maintForm, frequencyDays: Number(e.target.value) || 90 })} />
                  </div>
                  <div>
                    <Label htmlFor="mnt-vendor">Vendor Name</Label>
                    <Input id="mnt-vendor" value={maintForm.vendorName} onChange={(e) => setMaintForm({ ...maintForm, vendorName: e.target.value })} />
                  </div>
                  <div>
                    <Label htmlFor="mnt-cost">Est. Cost (₹)</Label>
                    <Input id="mnt-cost" type="number" value={maintForm.estimatedCost} onChange={(e) => setMaintForm({ ...maintForm, estimatedCost: Number(e.target.value) || 0 })} />
                  </div>
                  <div>
                    <Label htmlFor="mnt-notes">Notes</Label>
                    <Input id="mnt-notes" value={maintForm.notes} onChange={(e) => setMaintForm({ ...maintForm, notes: e.target.value })} />
                  </div>
                  <Button type="submit"><Plus className="h-4 w-4" />Schedule Task</Button>
                </form>
              )}
            </Card>

            {maintCol.items.length === 0 ? (
              <EmptyState title="No maintenance schedules" description="Schedule an asset-linked AMC or recurring service above." />
            ) : (
              <div className="space-y-2">
                {maintCol.items.map((task) => {
                  const asset = assetsById.get(task.itemId);
                  const dLeft = daysUntil(String(task.nextDueDate));
                  return (
                    <Card key={task.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm">{task.title}</span>
                          <Badge tone="neutral">{asset ? asset.name : 'Linked Asset'}</Badge>
                          <StatusText tone={dLeft < 0 ? 'danger' : dLeft <= 14 ? 'warn' : 'ok'}>
                            {dLeft < 0 ? `${Math.abs(dLeft)}d overdue` : `Due in ${dLeft}d`} ({String(task.nextDueDate).slice(0, 10)})
                          </StatusText>
                        </div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          Every {task.frequencyDays}d · {task.vendorName || 'Self'} · Est. {formatINR(Number(task.estimatedCost || 0))}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            const today = new Date().toISOString().slice(0, 10);
                            const nextMs = Date.now() + Number(task.frequencyDays || 90) * 86_400_000;
                            const nextIso = new Date(nextMs).toISOString().slice(0, 10);
                            void maintCol.updateItem(task.id, {
                              lastCompletedDate: today,
                              nextDueDate: nextIso,
                              status: 'scheduled',
                            });
                            toast.success(`Logged service & advanced next due to ${nextIso}`);
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Mark Serviced
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => void maintCol.deleteItem(task.id)} aria-label={`Archive ${task.title}`}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB: Lent & Borrowed */}
        {activeTab === 'lending' && (
          <div className="space-y-6">
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-primary" />
                Log Lent or Borrowed Asset
              </h2>
              <form onSubmit={(e) => void handleCreateLend(e)} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
                <div>
                  <Label htmlFor="lnd-dir">Direction</Label>
                  <Select id="lnd-dir" value={lendForm.direction} onChange={(e) => setLendForm({ ...lendForm, direction: e.target.value as 'lent-out' | 'borrowed' })}>
                    <option value="lent-out">Lent Out</option>
                    <option value="borrowed">Borrowed</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="lnd-asset">Linked Asset</Label>
                  <Select id="lnd-asset" value={lendForm.itemId} onChange={(e) => setLendForm({ ...lendForm, itemId: e.target.value })}>
                    <option value="">General / Unlisted</option>
                    {activeAssets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="lnd-person">Person *</Label>
                  <Input id="lnd-person" value={lendForm.person} onChange={(e) => setLendForm({ ...lendForm, person: e.target.value })} placeholder="Friend / Colleague" required />
                </div>
                <div>
                  <Label htmlFor="lnd-date">Lend Date</Label>
                  <Input id="lnd-date" type="date" value={lendForm.lendDate} onChange={(e) => setLendForm({ ...lendForm, lendDate: e.target.value })} required />
                </div>
                <div>
                  <Label htmlFor="lnd-ret">Expected Return</Label>
                  <Input id="lnd-ret" type="date" value={lendForm.expectedReturnDate} onChange={(e) => setLendForm({ ...lendForm, expectedReturnDate: e.target.value })} />
                </div>
                <Button type="submit"><Plus className="h-4 w-4" />Save Lend</Button>
              </form>
            </Card>

            {lendsCol.items.length === 0 ? (
              <EmptyState title="No active or past lends" description="Log items you lent out or borrowed above." />
            ) : (
              <div className="space-y-2">
                {lendsCol.items.map((l) => {
                  const asset = l.itemId ? assetsById.get(l.itemId) : undefined;
                  const daysLeft = l.expectedReturnDate && !l.returnedOn ? daysUntil(String(l.expectedReturnDate)) : null;
                  return (
                    <Card key={l.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <Badge tone={l.direction === 'borrowed' ? 'warn' : 'neutral'}>{l.direction}</Badge>
                          <span className="font-semibold text-sm">{asset?.name || String(l.meta?.thingName || 'Item')}</span>
                          <span className="text-xs text-muted-foreground">with {l.person}</span>
                          {daysLeft !== null && daysLeft <= 0 && (
                            <Badge tone="danger">Overdue by {Math.abs(daysLeft)}d</Badge>
                          )}
                          {l.returnedOn && <Badge tone="ok">Returned {String(l.returnedOn).slice(0, 10)}</Badge>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {!l.returnedOn && (
                          <Button size="sm" variant="outline" onClick={() => void handleMarkReturned(l)}>Mark Returned</Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => void lendsCol.deleteItem(l.id)} aria-label={`Archive lend with ${l.person}`}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB: Wishlist */}
        {activeTab === 'wishlist' && (
          <div className="space-y-6">
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                Add Asset to Wishlist
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!wishForm.name.trim()) return;
                  void assetsCol
                    .createItem({
                      scope: 'personal',
                      name: wishForm.name.trim(),
                      category: wishForm.category.trim() || 'Electronics',
                      brand: wishForm.brand.trim() || null,
                      purchasePrice: 0,
                      currentValue: wishForm.currentValue,
                      quantity: 1,
                      conditionStatus: 'good',
                      status: 'active',
                      carryItem: false,
                      isWishlist: true,
                      photoAttachmentIds: [],
                      isDevice: false,
                      notes: wishForm.notes.trim() || null,
                    })
                    .then((saved) => {
                      if (saved) {
                        toast.success(`Added "${wishForm.name}" to wishlist`);
                        setWishForm({ name: '', category: 'Electronics', brand: '', currentValue: 15000, notes: '' });
                      }
                    });
                }}
                className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end"
              >
                <div>
                  <Label htmlFor="w-name">Planned Item *</Label>
                  <Input id="w-name" value={wishForm.name} onChange={(e) => setWishForm({ ...wishForm, name: e.target.value })} placeholder="2.5GbE Managed Switch" required />
                </div>
                <div>
                  <Label htmlFor="w-cat">Category</Label>
                  <Input id="w-cat" value={wishForm.category} onChange={(e) => setWishForm({ ...wishForm, category: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="w-budget">Target Budget (₹)</Label>
                  <Input id="w-budget" type="number" value={wishForm.currentValue} onChange={(e) => setWishForm({ ...wishForm, currentValue: Number(e.target.value) || 0 })} />
                </div>
                <Button type="submit"><Plus className="h-4 w-4" />Add Wishlist</Button>
              </form>
            </Card>

            {wishlistAssets.length === 0 ? (
              <EmptyState title="Wishlist is empty" description="Track planned gear upgrades or replacements here." />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {wishlistAssets.map((w) => (
                  <Card key={w.id} className="p-4 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm">{w.name}</div>
                      <div className="text-xs text-muted-foreground">{w.category} · Est. {formatINR(Number(w.currentValue || 0))}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          void assetsCol.updateItem(w.id, { isWishlist: false, purchasePrice: w.currentValue });
                          toast.success(`Moved "${w.name}" to active inventory`);
                        }}
                      >
                        Acquire
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void assetsCol.deleteItem(w.id)} aria-label={`Archive ${w.name}`}>
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </ModuleShell>
  );
};

export default AssetsItemsWorkspace;
