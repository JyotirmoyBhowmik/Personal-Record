import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, FileSpreadsheet, History, Minus, Plus, Trash2, Upload } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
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

const DEFAULT_STOCK: StockItem[] = [
  {
    id: 'st1',
    sku: 'SFP-10G-LR',
    barcode: '890123400101',
    name: '10GBASE-LR SFP+ Transceiver',
    category: 'optics',
    supplierName: 'NetGear Distribution India',
    locationBin: 'RACK-A1',
    stock: 14,
    reorderLevel: 5,
    unitCostInr: 2_600,
    unitPriceInr: 3_400,
    unitsSold: 22,
  },
  {
    id: 'st2',
    sku: 'CAT6A-PATCH-2M',
    barcode: '890123400102',
    name: 'Cat6A Shielded Patch Cable (2m)',
    category: 'cabling',
    supplierName: 'D-Link India Ltd.',
    locationBin: 'BIN-B4',
    stock: 4,
    reorderLevel: 10,
    unitCostInr: 290,
    unitPriceInr: 450,
    unitsSold: 65,
  },
  {
    id: 'st3',
    sku: 'USB-CONSOLE-C',
    barcode: '890123400103',
    name: 'USB-C to RJ45 Cisco Console Cable',
    category: 'accessories',
    supplierName: 'TechCable Mumbai',
    locationBin: 'BIN-C2',
    stock: 9,
    reorderLevel: 4,
    unitCostInr: 820,
    unitPriceInr: 1_250,
    unitsSold: 18,
  },
];

export const InventoryTrackerModule: React.FC = () => {
  const { data: rawItems, setData, replace } = useModuleState<StockItem[]>('inventory-tracker', DEFAULT_STOCK);
  const items = Array.isArray(rawItems) ? rawItems : DEFAULT_STOCK;

  const [movements, setMovements] = useState<StockMovementRecord[]>([]);
  const [activeTab, setActiveTab] = useState<'inventory' | 'ledger'>('inventory');
  const [filterMode, setFilterMode] = useState<'all' | 'low'>('all');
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
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    void (async () => {
      const pgItems = await hydrateStockItemsFromPg();
      if (pgItems && pgItems.length > 0) {
        setData(pgItems);
      } else if (pgItems && pgItems.length === 0 && items.length > 0) {
        for (const existing of items) {
          await syncStockItemToPg(existing);
        }
      }
    })();
  }, [setData, items]);

  const stats = useMemo(() => computeInventoryValuation(items), [items]);

  const displayedItems = useMemo(() => {
    if (filterMode === 'low') {
      return items.filter((i) => i.stock <= i.reorderLevel);
    }
    return items;
  }, [items, filterMode]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const created: StockItem = {
      ...form,
      id: generateId(),
      unitCostInr: Math.round(form.unitPriceInr * 0.7),
      unitsSold: 0,
    };
    const synced = await syncStockItemToPg(created);
    const finalItem = synced ?? created;
    setData((prev) => [...(Array.isArray(prev) ? prev : []), finalItem]);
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
  };

  const adjustStock = (id: string, delta: number, reason?: string) => {
    const target = items.find((x) => x.id === id);
    if (!target) return;
    const movementType = delta < 0 ? 'stock_out' : 'stock_in';
    const { updatedItem, movement } = applyStockMovement(
      target,
      movementType,
      Math.abs(delta),
      reason,
    );
    setData((prev) => prev.map((x) => (x.id === id ? updatedItem : x)));
    setMovements((prev) => [movement, ...prev.slice(0, 99)]);
    void (async () => {
      const synced = await syncStockItemToPg(updatedItem);
      const pgId = synced?.pgId || updatedItem.pgId;
      if (pgId) {
        await recordMovementInPg(pgId, movement);
      }
    })();
  };

  const handleDeleteSku = (item: StockItem) => {
    setData((p) => p.filter((x) => x.id !== item.id));
    void deleteStockItemFromPg(item);
    toast.success(`Removed SKU ${item.sku}`);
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
      setData((prev) => [...imported, ...(Array.isArray(prev) ? prev : [])]);
      for (const item of imported) {
        await syncStockItemToPg(item);
      }
      toast.success(`Imported ${imported.length} SKU(s) from CSV`);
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
      onImportData={(inc) => {
        if (Array.isArray(inc)) {
          const next = inc as StockItem[];
          void replace(next);
          for (const item of next) {
            void syncStockItemToPg(item);
          }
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

          {displayedItems.length === 0 ? (
            <EmptyState
              title="No matching SKUs"
              description="Add SKUs with barcodes and reorder thresholds above or clear the filter."
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    setFilterMode('all');
                    if (items.length === 0) {
                      setData(DEFAULT_STOCK);
                      for (const s of DEFAULT_STOCK) void syncStockItemToPg(s);
                    }
                  }}
                >
                  Load Starter SKUs
                </Button>
              }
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
                      return (
                        <tr key={item.id} className="hover:bg-muted/30">
                          <td className="px-4 py-3">
                            <div className="font-medium text-foreground">{item.name}</div>
                            <div className="font-mono text-xs text-muted-foreground">{item.sku}</div>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                            <div>{item.barcode || '—'}</div>
                            {item.locationBin && <div className="text-[11px]">Bin: {item.locationBin}</div>}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                            {formatINR(item.unitPriceInr)}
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
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => adjustStock(item.id, -1, 'Quick sale (-1)')}
                              aria-label="Sell one unit"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => adjustStock(item.id, 1, 'Quick restock (+1)')}
                              aria-label="Restock one unit"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleDeleteSku(item)}
                              aria-label="Delete SKU"
                            >
                              <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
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
