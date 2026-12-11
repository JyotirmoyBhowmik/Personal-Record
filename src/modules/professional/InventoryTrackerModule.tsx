import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Camera, Check, FileSpreadsheet, History, Minus, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { SharedClientPicker } from '../shared/SharedClientPicker';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  SegmentedTabs,
  Select,
  StatusText,
} from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import {
  applyStockMovement,
  computeInventoryValuation,
  deleteStockItemFromPg,
  exportStockItemsToCsv,
  hydrateStockItemsFromPg,
  parseStockItemsCsv,
  recordMovementInPg,
  syncStockItemToPg,
  type StockItem,
  type StockMovementRecord,
} from '../../lib/engines/inventoryTrackerEngine';
import { downloadTextFile, formatDate, formatINR, generateId } from '../../lib/utils';

const EMPTY_STOCK: StockItem[] = [];

export const InventoryTrackerModule: React.FC = () => {
  const { data: rawItems, loaded, setData, replace } = useModuleState<StockItem[]>('inventory-tracker', EMPTY_STOCK);
  const items = Array.isArray(rawItems) ? rawItems : EMPTY_STOCK;

  const [movements, setMovements] = useState<StockMovementRecord[]>([]);
  const [activeTab, setActiveTab] = useState<'inventory' | 'ledger'>('inventory');
  const [filterMode, setFilterMode] = useState<'all' | 'low' | 'archived'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState<number>(0);
  const [scanCode, setScanCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const hydratedRef = useRef(false);

  const [form, setForm] = useState({
    sku: '',
    barcode: '',
    name: '',
    category: 'networking',
    supplierName: '',
    locationBin: '',
    stock: 10,
    reorderLevel: 5,
    unitPriceInr: 1000,
  });

  useEffect(() => {
    if (!loaded || hydratedRef.current) return;
    hydratedRef.current = true;
    void hydrateStockItemsFromPg()
      .then((pgItems) => {
        setData(pgItems);
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'Failed to load inventory SKUs from database.');
      });
  }, [loaded, setData]);

  const activeItems = useMemo(() => items.filter((i) => !i.archived), [items]);
  const stats = useMemo(() => computeInventoryValuation(activeItems), [activeItems]);

  const displayedItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((i) => {
      if (filterMode === 'archived') {
        if (!i.archived) return false;
      } else if (i.archived) {
        return false;
      } else if (filterMode === 'low' && i.stock > i.reorderLevel) {
        return false;
      }
      if (!q) return true;
      return (
        i.name.toLowerCase().includes(q) ||
        i.sku.toLowerCase().includes(q) ||
        i.barcode.toLowerCase().includes(q) ||
        (i.locationBin || '').toLowerCase().includes(q)
      );
    });
  }, [items, filterMode, searchQuery]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const created: StockItem = {
      ...form,
      id: generateId(),
      unitCostInr: Math.round(form.unitPriceInr * 0.7),
      unitsSold: 0,
      archived: false,
    };
    try {
      const finalItem = await syncStockItemToPg(created);
      await setData((prev) => [...(Array.isArray(prev) ? prev : []), finalItem]);
      setForm({
        sku: '',
        barcode: '',
        name: '',
        category: 'networking',
        supplierName: '',
        locationBin: '',
        stock: 10,
        reorderLevel: 5,
        unitPriceInr: 1000,
      });
      toast.success(`Added SKU ${finalItem.sku}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused SKU creation.');
    }
  };

  const adjustStock = async (id: string, delta: number, reason?: string) => {
    const target = items.find((x) => x.id === id);
    if (!target) return;
    const movementType = delta < 0 ? 'stock_out' : 'stock_in';
    const { updatedItem, movement } = applyStockMovement(
      target,
      movementType,
      Math.abs(delta),
      reason,
    );
    try {
      const synced = await syncStockItemToPg(updatedItem);
      const pgId = synced.pgId || updatedItem.pgId;
      if (pgId) {
        await recordMovementInPg(pgId, movement);
      }
      await setData((prev) => prev.map((x) => (x.id === id ? synced : x)));
      setMovements((prev) => [movement, ...prev.slice(0, 99)]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused stock adjustment.');
    }
  };

  const handleSaveEdit = async (item: StockItem) => {
    const nextName = editName.trim();
    if (!nextName) return;
    const updated: StockItem = { ...item, name: nextName, unitPriceInr: editPrice };
    try {
      const synced = await syncStockItemToPg(updated);
      await setData((prev) => prev.map((x) => (x.id === item.id ? synced : x)));
      setEditingId(null);
      toast.success(`Updated SKU ${synced.sku}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused SKU update.');
    }
  };

  const handleToggleArchive = async (item: StockItem) => {
    const updated: StockItem = { ...item, archived: !item.archived };
    try {
      const synced = await syncStockItemToPg(updated);
      await setData((prev) => prev.map((x) => (x.id === item.id ? synced : x)));
      toast.success(synced.archived ? `Archived ${synced.sku}` : `Restored ${synced.sku}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused archive/restore.');
    }
  };

  const handleDeleteSku = async (item: StockItem) => {
    try {
      await deleteStockItemFromPg(item);
      await setData((p) => p.filter((x) => x.id !== item.id));
      toast.success(`Removed SKU ${item.sku}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused SKU deletion.');
    }
  };

  const handleBarcodeLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const code = scanCode.trim();
    if (!code) return;
    const match = items.find((i) => i.barcode === code || i.sku.toLowerCase() === code.toLowerCase());
    if (match) {
      adjustStock(match.id, -1, `Barcode scan (${code})`);
      toast.success(
        `Scanned ${match.name} — logged 1 sale (Stock left: ${Math.max(0, match.stock - 1)}).`,
      );
    } else {
      setForm((f) => ({ ...f, barcode: code }));
      toast.info(`Barcode ${code} not found — prefilled into Add Item form.`);
    }
    setScanCode('');
  };

  const handleExportCsv = () => {
    const csv = exportStockItemsToCsv(items);
    downloadTextFile(`inventory-skus-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv');
    toast.success(`Exported ${items.length} SKU(s) to CSV`);
  };

  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const imported = parseStockItemsCsv(text);
      if (imported.length === 0) {
        toast.error('No valid SKUs found in CSV');
        return;
      }
      setData((prev) => prev);
      try {
        const saved: StockItem[] = [];
        for (const item of imported) {
          saved.push(await syncStockItemToPg(item));
        }
        await setData((prev) => [...saved, ...(Array.isArray(prev) ? prev : [])]);
        toast.success(`Imported ${saved.length} SKU(s) from CSV`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Database refused CSV import.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const startCameraScan = async () => {
    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new () => { detect: (el: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
      }
    ).BarcodeDetector;
    if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
      toast.info(
        'Camera BarcodeDetector API not supported in this browser — use USB scanner or manual barcode entry.',
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      setScanning(true);
      setTimeout(async () => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          const detector = new DetectorCtor();
          const interval = window.setInterval(async () => {
            if (!videoRef.current) {
              clearInterval(interval);
              return;
            }
            const codes = await detector.detect(videoRef.current).catch(() => []);
            if (codes.length > 0 && codes[0].rawValue) {
              clearInterval(interval);
              stream.getTracks().forEach((t) => t.stop());
              setScanning(false);
              setScanCode(codes[0].rawValue);
              toast.success(`Detected barcode: ${codes[0].rawValue}`);
            }
          }, 500);
        }
      }, 150);
    } catch {
      toast.error('Camera permission denied.');
      setScanning(false);
    }
  };

  return (
    <ModuleShell
      moduleId="inventory-tracker"
      exportData={items}
      onImportData={async (inc) => {
        if (Array.isArray(inc)) {
          const next = inc as StockItem[];
          const saved: StockItem[] = [];
          for (const item of next) {
            saved.push(await syncStockItemToPg(item));
          }
          await replace(saved);
        }
      }}
      actions={
        <>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleImportCsv}
          />
          <Button variant="outline" size="sm" onClick={handleExportCsv}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => csvInputRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            Import CSV
          </Button>
          <SegmentedTabs
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: 'inventory', label: 'SKUs & Stock' },
              { value: 'ledger', label: `Movement Ledger (${movements.length})` },
            ]}
          />
        </>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Stock Valuation (INR)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {formatINR(stats.retailValuationInr)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Recorded Sales Revenue</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatINR(stats.recordedRevenueInr)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Estimated Gross Margin</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {formatINR(stats.estimatedMarginInr)}
          </div>
        </Card>
        <Card className="p-4 flex items-center justify-between">
          <div>
            <div className="text-xs text-muted-foreground">Low-Stock Alerts</div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
              {stats.lowStockCount} SKUs
            </div>
          </div>
          <Button
            variant={filterMode === 'low' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setFilterMode((m) => (m === 'low' ? 'all' : 'low'))}
          >
            {filterMode === 'low' ? 'Show All' : 'Filter Low'}
          </Button>
        </Card>
      </div>

      {/* Barcode scan + Sales chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Barcode Scan / Quick Sale</h2>
            <Button variant="outline" size="sm" onClick={() => void startCameraScan()}>
              <Camera className="h-3.5 w-3.5" />
              Camera Scan
            </Button>
          </div>
          {scanning && (
            <video ref={videoRef} className="w-full h-40 rounded-md bg-black object-cover" muted playsInline />
          )}
          <form onSubmit={handleBarcodeLookup} className="flex items-end gap-2">
            <div className="flex-1">
              <Label htmlFor="inv-scan">Scan or Type Barcode / SKU</Label>
              <Input
                id="inv-scan"
                className="font-mono text-xs"
                value={scanCode}
                onChange={(e) => setScanCode(e.target.value)}
                placeholder="e.g. 890123400101"
              />
            </div>
            <Button type="submit">Log Sale (-1)</Button>
          </form>
        </Card>

        <Card className="lg:col-span-7 p-5">
          <h2 className="text-sm font-semibold text-foreground mb-3">Sales Revenue by SKU (INR)</h2>
          <div className="h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={items.map((i) => ({ sku: i.sku, sales: i.unitsSold * i.unitPriceInr }))}>
                <XAxis dataKey="sku" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="sales" name="Revenue (₹)" fill="#1d4ed8" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {activeTab === 'ledger' ? (
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <History className="h-4 w-4" />
              Stock Movement Ledger
            </h2>
            <span className="text-xs text-muted-foreground">Synced to /api/inventory-movements</span>
          </div>
          {movements.length === 0 ? (
            <EmptyState
              title="No stock movements recorded in this session"
              description="Use the + / - buttons or scan a barcode to log a sale or restock movement."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                    <th className="px-3 py-2 text-left font-medium">Time</th>
                    <th className="px-3 py-2 text-left font-medium">SKU</th>
                    <th className="px-3 py-2 text-left font-medium">Type</th>
                    <th className="px-3 py-2 text-right font-medium">Qty Delta</th>
                    <th className="px-3 py-2 text-left font-medium">Reference</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono">
                  {movements.map((mv) => (
                    <tr key={mv.id}>
                      <td className="px-3 py-2">{formatDate(mv.occurredAt.slice(0, 10))}</td>
                      <td className="px-3 py-2 font-semibold">{mv.skuCode}</td>
                      <td className="px-3 py-2">
                        <Badge tone={mv.quantityDelta < 0 ? 'warn' : 'ok'}>{mv.movementType}</Badge>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {mv.quantityDelta > 0 ? `+${mv.quantityDelta}` : mv.quantityDelta}
                      </td>
                      <td className="px-3 py-2 font-sans text-muted-foreground">{mv.referenceNote}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <>
          {/* Add Item */}
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-foreground mb-3">Add Inventory SKU</h2>
            <div className="mb-3">
              <SharedClientPicker
                roleFilter="supplier"
                label="Pick Supplier from Shared Directory"
                onSelect={(supplier) =>
                  setForm((f) => ({
                    ...f,
                    supplierName: supplier.clientName || f.supplierName,
                  }))
                }
              />
            </div>
            <form onSubmit={handleAdd} className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 items-end">
              <div>
                <Label htmlFor="iv-sku">SKU</Label>
                <Input
                  id="iv-sku"
                  className="font-mono text-xs"
                  value={form.sku}
                  onChange={(e) => setForm({ ...form, sku: e.target.value })}
                  required
                />
              </div>
              <div>
                <Label htmlFor="iv-bc">Barcode</Label>
                <Input
                  id="iv-bc"
                  className="font-mono text-xs"
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                />
              </div>
              <div className="col-span-2">
                <Label htmlFor="iv-name">Item Name</Label>
                <Input
                  id="iv-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                />
              </div>
              <div>
                <Label htmlFor="iv-bin">Location Bin</Label>
                <Input
                  id="iv-bin"
                  className="font-mono text-xs"
                  value={form.locationBin}
                  onChange={(e) => setForm({ ...form, locationBin: e.target.value })}
                  placeholder="RACK-A1"
                />
              </div>
              <div>
                <Label htmlFor="iv-qty">Stock</Label>
                <Input
                  id="iv-qty"
                  type="number"
                  value={form.stock}
                  onChange={(e) => setForm({ ...form, stock: Number(e.target.value) || 0 })}
                />
              </div>
              <div>
                <Label htmlFor="iv-prc">Price (₹)</Label>
                <Input
                  id="iv-prc"
                  type="number"
                  value={form.unitPriceInr}
                  onChange={(e) => setForm({ ...form, unitPriceInr: Number(e.target.value) || 0 })}
                />
              </div>
              <Button type="submit" className="w-full">
                <Plus className="h-4 w-4" />
                Add
              </Button>
            </form>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                aria-label="Search SKUs"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search SKU, item name, barcode, bin..."
                className="pl-8 h-8 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5">
              {(['all', 'low', 'archived'] as const).map((mode) => (
                <Button
                  key={mode}
                  type="button"
                  size="sm"
                  variant={filterMode === mode ? 'default' : 'outline'}
                  onClick={() => setFilterMode(mode)}
                >
                  {mode === 'all'
                    ? `Active (${items.filter((i) => !i.archived).length})`
                    : mode === 'low'
                      ? `Low Stock (${stats.lowStockCount})`
                      : `Archived (${items.filter((i) => i.archived).length})`}
                </Button>
              ))}
            </div>
          </div>

          {displayedItems.length === 0 ? (
            <EmptyState
              title={items.length === 0 ? 'No data yet' : 'No matching SKUs'}
              description="Add SKUs with barcodes and reorder thresholds above, or clear the search/filter."
            />
          ) : (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                      <th className="px-4 py-2.5 text-left font-medium">SKU / Item</th>
                      <th className="px-4 py-2.5 text-left font-medium">Barcode / Bin</th>
                      <th className="px-4 py-2.5 text-right font-medium">Unit Price</th>
                      <th className="px-4 py-2.5 text-right font-medium">On Hand</th>
                      <th className="px-4 py-2.5 text-right font-medium">Sold</th>
                      <th className="px-4 py-2.5 text-left font-medium">Alert</th>
                      <th className="px-4 py-2.5 text-right font-medium">Adjust</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {displayedItems.map((item) => {
                      const low = item.stock <= item.reorderLevel;
                      const isEditing = editingId === item.id;
                      return (
                        <tr key={item.id} className="hover:bg-muted/30">
                          <td className="px-4 py-3">
                            {isEditing ? (
                              <Input
                                aria-label={`Edit name for ${item.name}`}
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className="h-8 text-xs w-44"
                              />
                            ) : (
                              <>
                                <div className="font-medium text-foreground">{item.name}</div>
                                <div className="font-mono text-xs text-muted-foreground">
                                  {item.sku}
                                  {item.archived ? ' · Archived' : ''}
                                </div>
                              </>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                            <div>{item.barcode || '—'}</div>
                            {item.locationBin && <div className="text-[11px]">Bin: {item.locationBin}</div>}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                            {isEditing ? (
                              <Input
                                aria-label={`Edit price for ${item.name}`}
                                type="number"
                                value={editPrice}
                                onChange={(e) => setEditPrice(Number(e.target.value) || 0)}
                                className="h-8 text-xs w-24 ml-auto"
                              />
                            ) : (
                              formatINR(item.unitPriceInr)
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                            {item.stock}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                            {item.unitsSold}
                          </td>
                          <td className="px-4 py-3">
                            <StatusText tone={low ? 'danger' : 'ok'}>
                              {low ? `Low (≤${item.reorderLevel})` : 'Healthy'}
                            </StatusText>
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                            {isEditing ? (
                              <>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => void handleSaveEdit(item)}
                                  aria-label={`Save ${item.sku}`}
                                >
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setEditingId(null)}
                                  aria-label="Cancel edit"
                                >
                                  <X className="h-3.5 w-3.5 text-muted-foreground" />
                                </Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => void adjustStock(item.id, -1, 'Quick sale (-1)')}
                                  aria-label="Sell one unit"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => void adjustStock(item.id, 1, 'Quick restock (+1)')}
                                  aria-label="Restock one unit"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => {
                                    setEditingId(item.id);
                                    setEditName(item.name);
                                    setEditPrice(item.unitPriceInr);
                                  }}
                                  aria-label={`Edit ${item.sku}`}
                                >
                                  <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => void handleToggleArchive(item)}
                                  aria-label={item.archived ? `Restore ${item.sku}` : `Archive ${item.sku}`}
                                >
                                  {item.archived ? (
                                    <ArchiveRestore className="h-3.5 w-3.5 text-primary" />
                                  ) : (
                                    <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                                  )}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => void handleDeleteSku(item)}
                                  aria-label="Delete SKU"
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                                </Button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
    </ModuleShell>
  );
};
