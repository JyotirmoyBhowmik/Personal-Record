import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Button, Card, EmptyState, Input, Label, Select, StatusText } from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { generateId } from '../../lib/utils';

interface LabNode {
  id: string;
  name: string;
  role: 'Server' | 'Container' | 'DNS' | 'VPN';
  address: string;
  vlan: string;
  status: 'Up' | 'Degraded' | 'Down';
  uptimePct: number;
  notes: string;
}

const DEFAULT_NODES: LabNode[] = [
  { id: 'hl1', name: 'pve-node-01 (Proxmox)', role: 'Server', address: '10.10.10.11', vlan: 'VLAN 10', status: 'Up', uptimePct: 99.95, notes: '64GB ECC, ZFS mirror' },
  { id: 'hl2', name: 'adguard-dns-01', role: 'DNS', address: '10.10.10.53', vlan: 'VLAN 10', status: 'Up', uptimePct: 99.99, notes: 'DoH upstream + split-horizon' },
  { id: 'hl3', name: 'wireguard-gw', role: 'VPN', address: '10.10.20.1:51820', vlan: 'VLAN 20', status: 'Up', uptimePct: 99.88, notes: '4 roaming peers' },
  { id: 'hl4', name: 'caddy-reverse-proxy', role: 'Container', address: '10.10.30.10:443', vlan: 'VLAN 30', status: 'Up', uptimePct: 99.72, notes: 'Auto-TLS internal wildcard' },
];

export const HomelabDashboardModule: React.FC = () => {
  const { data: nodes, setData, replace } = useModuleState<LabNode[]>('homelab-dashboard', DEFAULT_NODES);
  const [form, setForm] = useState<Omit<LabNode, 'id'>>({
    name: '',
    role: 'Container',
    address: '',
    vlan: 'VLAN 10',
    status: 'Up',
    uptimePct: 99.9,
    notes: '',
  });

  const avgUptime = nodes.length > 0 ? nodes.reduce((s, n) => s + n.uptimePct, 0) / nodes.length : 0;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setData((prev) => [...prev, { ...form, id: generateId() }]);
    setForm((f) => ({ ...f, name: '', address: '', notes: '' }));
  };

  return (
    <ModuleShell
      moduleId="homelab-dashboard"
      exportData={nodes}
      onImportData={(inc) => {
        if (Array.isArray(inc)) void replace(inc as LabNode[]);
      }}
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Total Nodes / Services</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{nodes.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Operational</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {nodes.filter((n) => n.status === 'Up').length}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Degraded / Down</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {nodes.filter((n) => n.status !== 'Up').length}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">30-Day Fleet Uptime</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">{avgUptime.toFixed(2)}%</div>
        </Card>
      </div>

      {nodes.length > 0 && (
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground mb-3">30-Day Uptime History (%)</h2>
          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={nodes}>
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis domain={[95, 100]} tick={{ fontSize: 11 }} unit="%" />
                <Tooltip />
                <Bar dataKey="uptimePct" name="Uptime %" fill="#16a34a" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-foreground mb-3">Add Homelab Server / Container / DNS / VPN</h2>
        <form onSubmit={handleAdd} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div className="lg:col-span-2">
            <Label htmlFor="hl-name">Service / Hostname</Label>
            <Input id="hl-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. truenas-scale" required />
          </div>
          <div>
            <Label htmlFor="hl-role">Role</Label>
            <Select id="hl-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as LabNode['role'] })}>
              <option value="Server">Server</option>
              <option value="Container">Container</option>
              <option value="DNS">DNS</option>
              <option value="VPN">VPN</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="hl-addr">IP / Port</Label>
            <Input id="hl-addr" className="font-mono text-xs" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="10.10.10.20" required />
          </div>
          <div>
            <Label htmlFor="hl-vlan">VLAN / Zone</Label>
            <Input id="hl-vlan" value={form.vlan} onChange={(e) => setForm({ ...form, vlan: e.target.value })} />
          </div>
          <Button type="submit" className="w-full">
            <Plus className="h-4 w-4" />
            Add Node
          </Button>
        </form>
      </Card>

      {nodes.length === 0 ? (
        <EmptyState title="No homelab services registered" description="Track Proxmox hosts, Docker containers, Pi-hole/AdGuard DNS, and WireGuard peers here." />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 text-left font-medium">Node / Service</th>
                  <th className="px-4 py-2.5 text-left font-medium">Role</th>
                  <th className="px-4 py-2.5 text-left font-medium">Address &amp; VLAN</th>
                  <th className="px-4 py-2.5 text-right font-medium">30d Uptime</th>
                  <th className="px-4 py-2.5 text-left font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {nodes.map((n) => (
                  <tr key={n.id} className="hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{n.name}</div>
                      {n.notes && <div className="text-xs text-muted-foreground">{n.notes}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{n.role}</td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {n.address} <span className="text-muted-foreground">· {n.vlan}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">{n.uptimePct.toFixed(2)}%</td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() =>
                          setData((p) =>
                            p.map((x) =>
                              x.id === n.id
                                ? { ...x, status: x.status === 'Up' ? 'Degraded' : x.status === 'Degraded' ? 'Down' : 'Up' }
                                : x,
                            ),
                          )
                        }
                        className="cursor-pointer underline-offset-4 hover:underline"
                      >
                        <StatusText tone={n.status === 'Up' ? 'ok' : n.status === 'Degraded' ? 'warn' : 'danger'}>
                          {n.status}
                        </StatusText>
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="ghost" size="sm" onClick={() => setData((p) => p.filter((x) => x.id !== n.id))} aria-label={`Delete ${n.name}`}>
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </ModuleShell>
  );
};
