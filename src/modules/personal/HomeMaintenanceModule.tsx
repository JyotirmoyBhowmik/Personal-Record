import React, { useState } from 'react';
import { CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { daysUntil, formatDate, generateId } from '../../lib/utils';

interface ApplianceLog {
  id: string;
  name: string;
  category: string;
  vendorName: string;
  vendorPhone: string;
  warrantyUntil: string;
  lastServiced: string;
  intervalMonths: number;
  notes: string;
}

function nextServiceDate(lastServiced: string, intervalMonths: number): string {
  const d = new Date(lastServiced || new Date().toISOString().slice(0, 10));
  d.setMonth(d.getMonth() + Math.max(1, intervalMonths));
  return d.toISOString().slice(0, 10);
}

const DEFAULT_LOGS: ApplianceLog[] = [
  {
    id: 'hm1',
    name: 'Kent RO + UV Water Purifier',
    category: 'Kitchen',
    vendorName: 'Kent Authorized AMC',
    vendorPhone: '+91 98110 22334',
    warrantyUntil: '2027-06-30',
    lastServiced: '2026-08-15',
    intervalMonths: 6,
    notes: 'Sediment + carbon filter replacement due every 6 months',
  },
  {
    id: 'hm2',
    name: 'Daikin 1.5T Inverter Split AC (Living)',
    category: 'HVAC',
    vendorName: 'Urban Company / Daikin Care',
    vendorPhone: '+91 98201 44556',
    warrantyUntil: '2028-04-01',
    lastServiced: '2026-03-20',
    intervalMonths: 6,
    notes: 'Jet pump coil wash before summer',
  },
];

export const HomeMaintenanceModule: React.FC = () => {
  const { data: items, setData, replace } = useModuleState<ApplianceLog[]>('home-maintenance', DEFAULT_LOGS);
  const [form, setForm] = useState<Omit<ApplianceLog, 'id'>>({
    name: '',
    category: 'Appliance',
    vendorName: '',
    vendorPhone: '',
    warrantyUntil: '2028-01-01',
    lastServiced: new Date().toISOString().slice(0, 10),
    intervalMonths: 6,
    notes: '',
  });

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setData((prev) => [...prev, { ...form, id: generateId() }]);
    setForm((f) => ({ ...f, name: '', vendorName: '', vendorPhone: '', notes: '' }));
  };

  const markServicedToday = (id: string) => {
    const today = new Date().toISOString().slice(0, 10);
    setData((prev) => prev.map((x) => (x.id === id ? { ...x, lastServiced: today } : x)));
    toast.success('Updated last service date to today.');
  };

  return (
    <ModuleShell
      moduleId="home-maintenance"
      exportData={items}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as ApplianceLog[]);
      }}
    >
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Register Appliance / Asset</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div className="sm:col-span-2">
            <Label htmlFor="hm-name">Appliance / Asset</Label>
            <Input id="hm-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Luminous Inverter Battery" required />
          </div>
          <div>
            <Label htmlFor="hm-cat">Area / Category</Label>
            <Input id="hm-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Kitchen / Electrical / Vehicle" />
          </div>
          <div>
            <Label htmlFor="hm-int">Service Interval (Months)</Label>
            <Input id="hm-int" type="number" min={1} value={form.intervalMonths} onChange={(e) => setForm({ ...form, intervalMonths: Number(e.target.value) || 6 })} />
          </div>
          <div>
            <Label htmlFor="hm-vname">Vendor Name</Label>
            <Input id="hm-vname" value={form.vendorName} onChange={(e) => setForm({ ...form, vendorName: e.target.value })} placeholder="Service center / technician" />
          </div>
          <div>
            <Label htmlFor="hm-vphone">Vendor Phone</Label>
            <Input id="hm-vphone" value={form.vendorPhone} onChange={(e) => setForm({ ...form, vendorPhone: e.target.value })} placeholder="+91 ..." />
          </div>
          <div>
            <Label htmlFor="hm-last">Last Serviced</Label>
            <Input id="hm-last" type="date" value={form.lastServiced} onChange={(e) => setForm({ ...form, lastServiced: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="hm-war">Warranty / AMC Until</Label>
            <Input id="hm-war" type="date" value={form.warrantyUntil} onChange={(e) => setForm({ ...form, warrantyUntil: e.target.value })} />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <Label htmlFor="hm-notes">Service Notes / Filter Part Numbers</Label>
            <Input id="hm-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Model number, filter SKU, distilled water check" />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Add Log
          </Button>
        </form>
      </Card>

      {items.length === 0 ? (
        <EmptyState title="No maintenance items logged" description="Add your home appliances, AC units, RO purifier, and warranties above." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Appliance &amp; Notes</th>
                  <th className="px-4 py-2.5 text-left font-medium">Vendor</th>
                  <th className="px-4 py-2.5 text-left font-medium">Warranty</th>
                  <th className="px-4 py-2.5 text-left font-medium">Next Service</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((item) => {
                  const nextDate = nextServiceDate(item.lastServiced, item.intervalMonths);
                  const serviceDays = daysUntil(nextDate);
                  const warDays = daysUntil(item.warrantyUntil);
                  return (
                    <tr key={item.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{item.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {item.category} · Last serviced {formatDate(item.lastServiced)}
                          {item.notes ? ` · ${item.notes}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="text-foreground">{item.vendorName || '—'}</div>
                        <div className="font-mono text-muted-foreground">{item.vendorPhone}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-mono tabular-nums">{formatDate(item.warrantyUntil)}</div>
                        <StatusText tone={warDays < 0 ? 'danger' : warDays <= 60 ? 'warn' : 'ok'}>
                          {warDays < 0 ? 'Expired' : `${warDays}d left`}
                        </StatusText>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-mono tabular-nums">{formatDate(nextDate)}</div>
                        <StatusText tone={serviceDays < 0 ? 'danger' : serviceDays <= 21 ? 'warn' : 'ok'}>
                          {serviceDays < 0 ? `Overdue ${Math.abs(serviceDays)}d` : `In ${serviceDays}d`}
                        </StatusText>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <Button variant="outline" size="sm" onClick={() => markServicedToday(item.id)} className="mr-1">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Serviced
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setData((p) => p.filter((x) => x.id !== item.id))}
                          aria-label={`Delete ${item.name}`}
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
    </ModuleShell>
  );
};
