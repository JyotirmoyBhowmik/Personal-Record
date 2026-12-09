import React, { useMemo, useRef, useState } from 'react';
import { Camera, Minus, Plus, Trash2 } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { formatINR, generateId } from '../../lib/utils';

interface StockItem {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  stock: number;
  reorderLevel: number;
  unitPriceInr: number;
  unitsSold: number;
}

const DEFAULT_STOCK: StockItem[] = [
  { id: 'st1', sku: 'SFP-10G-LR', barcode: '890123400101', name: '10GBASE-LR SFP+ Transceiver', stock: 14, reorderLevel: 5, unitPriceInr: 3_400, unitsSold: 22 },
  { id: 'st2', sku: 'CAT6A-PATCH-2M', barcode: '890123400102', name: 'Cat6A Shielded Patch Cable (2m)', stock: 4, reorderLevel: 10, unitPriceInr: 450, unitsSold: 65 },
  { id: 'st3', sku: 'USB-CONSOLE-C', barcode: '890123400103', name: 'USB-C to RJ45 Cisco Console Cable', stock: 9, reorderLevel: 4, unitPriceInr: 1_250, unitsSold: 18 },
];

export const InventoryTrackerModule: React.FC = () => {
  const { data: items, setData, replace } = useModuleState<StockItem[]>('inventory-tracker', DEFAULT_STOCK);
  const [scanCode, setScanCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [form, setForm] = useState({
    sku: '',
    barcode: '',
    name: '',
    stock: 10,
    reorderLevel: 5,
    unitPriceInr: 1000,
  });

  const stats = useMemo(() => {
    const lowStock = items.filter((i) => i.stock <= i.reorderLevel);
    const inventoryVal = items.reduce((s, i) => s + i.stock * i.unitPriceInr, 0);
    const revenue = items.reduce((s, i) => s + i.unitsSold * i.unitPriceInr, 0);
    return { lowStockCount: lowStock.length, inventoryVal, revenue };
  }, [items]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setData((prev) => [...prev, { ...form, id: generateId(), unitsSold: 0 }]);
    setForm({ sku: '', barcode: '', name: '', stock: 10, reorderLevel: 5, unitPriceInr: 1000 });
  };

  const adjustStock = (id: string, delta: number) => {
    setData((prev) =>
      prev.map((x) => {
        if (x.id !== id) return x;
        const nextStock = Math.max(0, x.stock + delta);
        const soldAdd = delta < 0 && x.stock > 0 ? Math.abs(delta) : 0;
        return { ...x, stock: nextStock, unitsSold: x.unitsSold + soldAdd };
      }),
    );
  };

  const handleBarcodeLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const code = scanCode.trim();
    if (!code) return;
    const match = items.find((i) => i.barcode === code || i.sku.toLowerCase() === code.toLowerCase());
    if (match) {
      adjustStock(match.id, -1);
      toast.success(`Scanned ${match.name} — logged 1 sale (Stock left: ${Math.max(0, match.stock - 1)}).`);
    } else {
      setForm((f) => ({ ...f, barcode: code }));
      toast.info(`Barcode ${code} not found — prefilled into Add Item form.`);
    }
    setScanCode('');
  };

  const startCameraScan = async () => {
    const DetectorCtor = (window as unknown as { BarcodeDetector?: new () => { detect: (el: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
      toast.info('Camera BarcodeDetector API not supported in this browser — use USB scanner or manual barcode entry.');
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
        if (Array.isArray(inc)) void replace(inc as StockItem[]);
      }}
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Stock Valuation (INR)</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{formatINR(stats.inventoryVal)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Recorded Sales Revenue</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatINR(stats.revenue)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Low-Stock Alerts</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
            {stats.lowStockCount} SKUs
          </div>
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
          {scanning && <video ref={videoRef} className="w-full h-40 rounded-md bg-black object-cover" muted playsInline />}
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

      {/* Add Item */}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Add Inventory SKU</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3 items-end">
          <div>
            <Label htmlFor="iv-sku">SKU</Label>
            <Input id="iv-sku" className="font-mono text-xs" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} required />
          </div>
          <div>
            <Label htmlFor="iv-bc">Barcode</Label>
            <Input id="iv-bc" className="font-mono text-xs" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} />
          </div>
          <div className="col-span-2">
            <Label htmlFor="iv-name">Item Name</Label>
            <Input id="iv-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div>
            <Label htmlFor="iv-qty">Stock</Label>
            <Input id="iv-qty" type="number" value={form.stock} onChange={(e) => setForm({ ...form, stock: Number(e.target.value) || 0 })} />
          </div>
          <div>
            <Label htmlFor="iv-prc">Price (₹)</Label>
            <Input id="iv-prc" type="number" value={form.unitPriceInr} onChange={(e) => setForm({ ...form, unitPriceInr: Number(e.target.value) || 0 })} />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Add
          </Button>
        </form>
      </Card>

      {items.length === 0 ? (
        <EmptyState title="Inventory register empty" description="Add SKUs with barcodes and reorder thresholds above." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">SKU / Item</th>
                  <th className="px-4 py-2.5 text-left font-medium">Barcode</th>
                  <th className="px-4 py-2.5 text-right font-medium">Unit Price</th>
                  <th className="px-4 py-2.5 text-right font-medium">On Hand</th>
                  <th className="px-4 py-2.5 text-right font-medium">Sold</th>
                  <th className="px-4 py-2.5 text-left font-medium">Alert</th>
                  <th className="px-4 py-2.5 text-right font-medium">Adjust</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((item) => {
                  const low = item.stock <= item.reorderLevel;
                  return (
                    <tr key={item.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{item.name}</div>
                        <div className="font-mono text-xs text-muted-foreground">{item.sku}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{item.barcode || '—'}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{formatINR(item.unitPriceInr)}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-semibold tabular-nums">{item.stock}</td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{item.unitsSold}</td>
                      <td className="px-4 py-3">
                        <StatusText tone={low ? 'danger' : 'ok'}>
                          {low ? `Low (≤${item.reorderLevel})` : 'Healthy'}
                        </StatusText>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                        <Button variant="outline" size="sm" onClick={() => adjustStock(item.id, -1)} aria-label="Sell one unit">
                          <Minus className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => adjustStock(item.id, 1)} aria-label="Restock one unit">
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setData((p) => p.filter((x) => x.id !== item.id))} aria-label="Delete SKU">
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
    </ModuleShell>
  );
};
