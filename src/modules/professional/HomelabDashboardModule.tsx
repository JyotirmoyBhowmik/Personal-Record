import React, { useMemo, useState } from 'react';
import {
  Activity,
  Archive,
  ArchiveRestore,
  Check,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/csrf-client';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { AssetNetworkDevicesBanner, type LinkedAssetDevice } from '../shared/AssetNetworkDevicesBanner';
import { buildAssetDevicePayloadFromNode } from '../merged/homelabLinkEngine';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  StatusText,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import {
  computeMonthlyPowerCostInr,
  computeRollingUptimePct,
  evaluateHeartbeatFreshness,
  generateHomelabBashAgent,
  generateHomelabPythonAgent,
  type HomelabIncident,
  type HomelabNodeMeta,
  type HomelabNodeRecord,
  type HomelabNodeRole,
  type HomelabNodeStatus,
} from '../../lib/engines/homelabEngine';
import { downloadTextFile, formatDate, formatINR, generateId } from '../../lib/utils';

function mapRawToNode(raw: Record<string, unknown>): HomelabNodeRecord {
  const meta = (raw.meta && typeof raw.meta === 'object' ? raw.meta : {}) as HomelabNodeMeta;
  const rawStatus = String(raw.status || 'online').toLowerCase();
  const status: HomelabNodeStatus =
    rawStatus === 'up' || rawStatus === 'online'
      ? 'online'
      : rawStatus === 'down' || rawStatus === 'offline'
        ? 'offline'
        : rawStatus === 'maintenance'
          ? 'maintenance'
          : 'degraded';

  const rawRole = String(raw.nodeRole || raw.node_role || raw.role || 'proxmox_host').toLowerCase();
  const nodeRole: HomelabNodeRole =
    rawRole === 'nas' ||
    rawRole === 'router' ||
    rawRole === 'docker_host' ||
    rawRole === 'k8s_worker' ||
    rawRole === 'ups' ||
    rawRole === 'switch'
      ? (rawRole as HomelabNodeRole)
      : rawRole === 'container'
        ? 'docker_host'
        : rawRole === 'vpn' || rawRole === 'dns'
          ? 'router'
          : 'proxmox_host';

  const uptimePct =
    typeof meta.uptimePct30d === 'number'
      ? meta.uptimePct30d
      : typeof raw.uptimePct === 'number'
        ? raw.uptimePct
        : computeRollingUptimePct(meta.uptimeSamples);

  return {
    id: String(raw.id || generateId()),
    nodeName: String(raw.nodeName || raw.node_name || raw.name || 'homelab-node'),
    nodeRole,
    ipAddress: String(raw.ipAddress || raw.ip_address || raw.address || ''),
    cpuUsagePct: Number(raw.cpuUsagePct ?? raw.cpu_usage_pct ?? 0) || 0,
    ramUsedGb: Number(raw.ramUsedGb ?? raw.ram_used_gb ?? 0) || 0,
    ramTotalGb: Number(raw.ramTotalGb ?? raw.ram_total_gb ?? 16) || 16,
    storageUsedTb: Number(raw.storageUsedTb ?? raw.storage_used_tb ?? 0) || 0,
    storageTotalTb: Number(raw.storageTotalTb ?? raw.storage_total_tb ?? 1) || 1,
    powerWatts: Number(raw.powerWatts ?? raw.power_watts ?? 35) || 0,
    electricityRateInr: Number(raw.electricityRateInr ?? raw.electricity_rate_inr ?? 8.5) || 8.5,
    uptimeHours: Number(raw.uptimeHours ?? raw.uptime_hours ?? 0) || 0,
    status,
    services: Array.isArray(raw.services) ? (raw.services as HomelabNodeRecord['services']) : [],
    lastHeartbeatAt:
      typeof raw.lastHeartbeatAt === 'string'
        ? raw.lastHeartbeatAt
        : typeof raw.last_heartbeat_at === 'string'
          ? raw.last_heartbeat_at
          : null,
    publicCheckUrl:
      typeof raw.publicCheckUrl === 'string'
        ? raw.publicCheckUrl
        : typeof raw.public_check_url === 'string'
          ? raw.public_check_url
          : null,
    hasIngestToken: Boolean(raw.hasIngestToken),
    meta: {
      ...meta,
      vlan: meta.vlan || (typeof raw.vlan === 'string' ? raw.vlan : 'VLAN 10'),
      notes: meta.notes || (typeof raw.notes === 'string' ? raw.notes : ''),
      uptimePct30d: uptimePct,
      incidents: Array.isArray(meta.incidents) ? meta.incidents : [],
    },
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
  };
}

export const HomelabDashboardModule: React.FC = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editNodeName, setEditNodeName] = useState('');
  const [editPowerWatts, setEditPowerWatts] = useState<number>(45);

  const {
    items: rawItems,
    createItem,
    updateItem,
    archiveItem,
    deleteItem,
    importItems,
    reload,
  } = useDbModuleCollection<{ id: string; archivedAt?: string | null } & Record<string, unknown>>({
    moduleId: 'homelab-dashboard',
    includeArchived: showArchived,
  });
  const nodes = useMemo(
    () =>
      rawItems.map((r) => ({
        ...mapRawToNode(r),
        archived: Boolean(r.archivedAt ?? r.archived),
      })),
    [rawItems],
  );
  const filteredNodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return nodes.filter((n) => {
      if (showArchived ? !n.archived : n.archived) return false;
      if (!q) return true;
      return (
        n.nodeName.toLowerCase().includes(q) ||
        n.nodeRole.toLowerCase().includes(q) ||
        (n.ipAddress || '').toLowerCase().includes(q) ||
        (n.meta.vlan || '').toLowerCase().includes(q)
      );
    });
  }, [nodes, showArchived, searchQuery]);

  const [activeTab, setActiveTab] = useState<'fleet' | 'incidents' | 'agents'>('fleet');
  const [selectedAgentNodeId, setSelectedAgentNodeId] = useState<string>('');
  const [agentKind, setAgentKind] = useState<'bash' | 'python'>('bash');
  const [mintedToken, setMintedToken] = useState<{
    nodeId: string;
    nodeName: string;
    token: string;
    endpointPath: string;
  } | null>(null);
  const [mintingId, setMintingId] = useState<string | null>(null);

  const [form, setForm] = useState({
    nodeName: '',
    nodeRole: 'proxmox_host' as HomelabNodeRole,
    ipAddress: '',
    vlan: 'VLAN 10',
    ramTotalGb: 32,
    storageTotalTb: 4,
    powerWatts: 45,
    electricityRateInr: 8.5,
    publicCheckUrl: '',
    notes: '',
  });

  const fleetStats = useMemo(() => {
    const activeNodes = nodes.filter((n) => !(n as HomelabNodeRecord & { archived?: boolean }).archived);
    const online = activeNodes.filter((n) => n.status === 'online').length;
    const issues = activeNodes.filter((n) => n.status === 'degraded' || n.status === 'offline').length;
    const sampled = activeNodes.filter((n) => typeof n.meta.uptimePct30d === 'number');
    const avgUptime =
      sampled.length > 0
        ? sampled.reduce((sum, n) => sum + Number(n.meta.uptimePct30d), 0) / sampled.length
        : null;
    const totalWatts = activeNodes.reduce((sum, n) => sum + n.powerWatts, 0);
    const monthlyPowerInr = activeNodes.reduce(
      (sum, n) => sum + computeMonthlyPowerCostInr(n.powerWatts, n.electricityRateInr),
      0,
    );
    return { online, total: activeNodes.length, issues, avgUptime, totalWatts, monthlyPowerInr };
  }, [nodes]);

  const allIncidents = useMemo(() => {
    const list: Array<HomelabIncident & { nodeId: string; nodeName: string }> = [];
    for (const n of nodes) {
      for (const inc of n.meta.incidents || []) {
        list.push({ ...inc, nodeId: n.id, nodeName: n.nodeName });
      }
    }
    return list.sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  }, [nodes]);

  const linkedAssetIds = useMemo(
    () =>
      rawItems
        .map((r) => String(r.assetItemId ?? r.asset_item_id ?? '').trim())
        .filter(Boolean),
    [rawItems],
  );

  const handleTrackAssetDevice = async (device: LinkedAssetDevice) => {
    const ipClean = (device.lanIp || '').trim();
    const isValidIp =
      /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(ipClean) || /^[0-9a-fA-F:]+$/.test(ipClean);
    await createItem({
      id: generateId(),
      assetItemId: device.id,
      nodeName: device.name,
      nodeRole: 'proxmox_host',
      ipAddress: isValidIp ? ipClean : null,
      cpuUsagePct: 0,
      ramUsedGb: 0,
      ramTotalGb: 32,
      storageUsedTb: 0,
      storageTotalTb: 2,
      powerWatts: 35,
      electricityRateInr: 8.5,
      uptimeHours: 0,
      status: 'online',
      meta: {
        vlan: device.vlan || 'VLAN 10',
        notes: `Linked to Asset & Items device (${device.id})`,
        uptimePct30d: null,
        uptimeSamples: [],
        incidents: [],
      },
      tags: ['asset-linked', device.vlan || 'homelab'],
    });
    toast.success(`Linked "${device.name}" from Assets & Items into Homelab telemetry.`);
  };

  const handleAddNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nodeName.trim()) return;
    // Validate optional IP string for Postgres inet column (only pass if valid IPv4/IPv6)
    const ipClean = form.ipAddress.trim();
    const isValidIp =
      /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(ipClean) || /^[0-9a-fA-F:]+$/.test(ipClean);

    // Ensure the device exists once in Assets & Items (is_device = true) and link via assetItemId
    let assetItemId: string | null = null;
    try {
      const candidateAssetId = generateId();
      const assetRes = await apiFetch('/api/assets-items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          buildAssetDevicePayloadFromNode({
            id: candidateAssetId,
            nodeName: form.nodeName.trim(),
            ipAddress: isValidIp ? ipClean : null,
            vlan: form.vlan.trim() || 'VLAN 10',
            nodeRole: form.nodeRole,
          }),
        ),
      });
      if (assetRes.ok) {
        assetItemId = candidateAssetId;
      }
    } catch {
      // Non-fatal if Level 2 assets-items is currently locked; node still saves cleanly
    }

    await createItem({
      id: generateId(),
      assetItemId,
      nodeName: form.nodeName.trim(),
      nodeRole: form.nodeRole,
      ipAddress: isValidIp ? ipClean : null,
      cpuUsagePct: 0,
      ramUsedGb: 0,
      ramTotalGb: form.ramTotalGb,
      storageUsedTb: 0,
      storageTotalTb: form.storageTotalTb,
      powerWatts: form.powerWatts,
      electricityRateInr: form.electricityRateInr,
      uptimeHours: 0,
      status: 'online',
      publicCheckUrl: form.publicCheckUrl.trim() || null,
      meta: {
        vlan: form.vlan.trim() || 'VLAN 10',
        notes: form.notes.trim(),
        uptimePct30d: null,
        uptimeSamples: [],
        incidents: [],
      },
      tags: [form.nodeRole, form.vlan.trim() || 'homelab'],
    });
    setForm((f) => ({ ...f, nodeName: '', ipAddress: '', publicCheckUrl: '', notes: '' }));
    toast.success(
      assetItemId
        ? 'Homelab node added and linked to Assets & Items.'
        : 'Homelab node added to Postgres.',
    );
  };

  const handleCycleStatus = async (node: HomelabNodeRecord) => {
    const next: HomelabNodeStatus =
      node.status === 'online'
        ? 'degraded'
        : node.status === 'degraded'
          ? 'offline'
          : node.status === 'offline'
            ? 'maintenance'
            : 'online';
    const nextIncidents = [...(node.meta.incidents || [])];
    if (next === 'offline') {
      nextIncidents.unshift({
        id: generateId(),
        openedAt: new Date().toISOString(),
        resolvedAt: null,
        kind: 'manual',
        summary: 'Marked offline manually from Homelab Dashboard.',
      });
    } else if (next === 'online') {
      for (let i = 0; i < nextIncidents.length; i++) {
        if (!nextIncidents[i].resolvedAt) {
          nextIncidents[i] = { ...nextIncidents[i], resolvedAt: new Date().toISOString() };
        }
      }
    }
    await updateItem(node.id, {
      status: next,
      meta: { ...node.meta, incidents: nextIncidents },
    });
  };

  const handleResolveIncident = async (nodeId: string, incidentId: string) => {
    const node = nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const updated = (node.meta.incidents || []).map((inc) =>
      inc.id === incidentId ? { ...inc, resolvedAt: new Date().toISOString() } : inc,
    );
    await updateItem(node.id, { meta: { ...node.meta, incidents: updated } });
    toast.success('Incident marked resolved.');
  };

  const handleMintToken = async (node: HomelabNodeRecord) => {
    setMintingId(node.id);
    try {
      const res = await apiFetch('/api/ingest-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: 'homelab', recordId: node.id }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        endpointPath?: string;
        error?: string;
      };
      if (!res.ok || !data.token) {
        toast.error(data.error || 'Failed to generate device token.');
        return;
      }
      setMintedToken({
        nodeId: node.id,
        nodeName: node.nodeName,
        token: data.token,
        endpointPath: data.endpointPath || '/api/ingest/homelab',
      });
      setSelectedAgentNodeId(node.id);
      await reload();
      toast.success('Generated per-device heartbeat token (shown once).');
    } finally {
      setMintingId(null);
    }
  };

  const handleRevokeToken = async (node: HomelabNodeRecord) => {
    const res = await apiFetch('/api/ingest-token', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'homelab', recordId: node.id }),
    });
    if (res.ok) {
      if (mintedToken?.nodeId === node.id) setMintedToken(null);
      await reload();
      toast.success(`Revoked token for ${node.nodeName}.`);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const activeAgentNode =
    nodes.find((n) => n.id === selectedAgentNodeId) || nodes[0] || null;

  const generatedAgentScript = useMemo(() => {
    const endpointUrl = `${origin}/api/ingest/homelab`;
    const nodeName = activeAgentNode?.nodeName || 'pve-node-01';
    const tokenPlaceholder =
      mintedToken && activeAgentNode && mintedToken.nodeId === activeAgentNode.id
        ? mintedToken.token
        : 'PASTE_DEVICE_TOKEN_HERE';
    return agentKind === 'bash'
      ? generateHomelabBashAgent({ endpointUrl, nodeName, tokenPlaceholder })
      : generateHomelabPythonAgent({ endpointUrl, nodeName, tokenPlaceholder });
  }, [origin, activeAgentNode, mintedToken, agentKind]);

  const chartData = useMemo(
    () =>
      nodes
        .filter((n) => typeof n.meta.uptimePct30d === 'number')
        .map((n) => ({
          name: n.nodeName,
          uptimePct: Number(n.meta.uptimePct30d),
        })),
    [nodes],
  );

  const csvRows = useMemo(
    () =>
      nodes.map((n) => ({
        id: n.id,
        nodeName: n.nodeName,
        nodeRole: n.nodeRole,
        ipAddress: n.ipAddress,
        vlan: n.meta.vlan || '',
        status: n.status,
        cpuUsagePct: n.cpuUsagePct,
        ramUsedGb: n.ramUsedGb,
        ramTotalGb: n.ramTotalGb,
        storageUsedTb: n.storageUsedTb,
        storageTotalTb: n.storageTotalTb,
        powerWatts: n.powerWatts,
        electricityRateInr: n.electricityRateInr,
        uptimePct30d: n.meta.uptimePct30d ?? '',
        publicCheckUrl: n.publicCheckUrl || '',
        notes: n.meta.notes || '',
      })),
    [nodes],
  );

  const handleImportArray = (inc: unknown[]) => {
    const normalized = inc.map((row) => {
      const mapped = mapRawToNode(row as Record<string, unknown>);
      return {
        id: mapped.id,
        nodeName: mapped.nodeName,
        nodeRole: mapped.nodeRole,
        ipAddress: /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(mapped.ipAddress) ? mapped.ipAddress : null,
        cpuUsagePct: mapped.cpuUsagePct,
        ramUsedGb: mapped.ramUsedGb,
        ramTotalGb: mapped.ramTotalGb,
        storageUsedTb: mapped.storageUsedTb,
        storageTotalTb: mapped.storageTotalTb,
        powerWatts: mapped.powerWatts,
        electricityRateInr: mapped.electricityRateInr,
        uptimeHours: mapped.uptimeHours,
        status: mapped.status,
        publicCheckUrl: mapped.publicCheckUrl,
        meta: mapped.meta,
      };
    });
    void importItems(normalized);
    toast.success(`Imported ${normalized.length} homelab node(s).`);
  };

  return (
    <ModuleShell
      moduleId="homelab-dashboard"
      exportData={nodes}
      getCsvRows={() => csvRows}
      onImportCsv={(rows) => handleImportArray(rows)}
      onImportData={(inc) => {
        if (Array.isArray(inc)) handleImportArray(inc);
      }}
    >
      <AssetNetworkDevicesBanner
        linkedAssetIds={linkedAssetIds}
        onLinkDevice={(dev) => void handleTrackAssetDevice(dev)}
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Fleet Status</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {fleetStats.online}/{fleetStats.total} Online
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">
            {fleetStats.issues} degraded / offline
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">30-Day Fleet Uptime</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {fleetStats.avgUptime === null ? 'No data yet' : `${fleetStats.avgUptime.toFixed(2)}%`}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">Rolling heartbeat &amp; HTTP checks</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Open Incidents</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {allIncidents.filter((i) => !i.resolvedAt).length}
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5">{allIncidents.length} total logged</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-muted-foreground">Est. Rack Power Cost</div>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums">
            {formatINR(fleetStats.monthlyPowerInr)}/mo
          </div>
          <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1">
            <Zap className="h-3 w-3 text-amber-500" />
            {fleetStats.totalWatts.toFixed(0)} W continuous draw
          </div>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={activeTab === 'fleet' ? 'default' : 'secondary'}
          onClick={() => setActiveTab('fleet')}
        >
          <Activity className="h-3.5 w-3.5" />
          Fleet &amp; Telemetry
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'incidents' ? 'default' : 'secondary'}
          onClick={() => setActiveTab('incidents')}
        >
          Incident Log ({allIncidents.filter((i) => !i.resolvedAt).length} open)
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'agents' ? 'default' : 'secondary'}
          onClick={() => setActiveTab('agents')}
        >
          <Terminal className="h-3.5 w-3.5" />
          Push Agent Scripts &amp; Tokens
        </Button>
      </div>

      {activeTab === 'fleet' && (
        <>
          {chartData.length > 0 && (
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-foreground mb-3">30-Day Node Uptime (%)</h2>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis domain={[90, 100]} tick={{ fontSize: 11 }} unit="%" />
                    <Tooltip />
                    <Bar dataKey="uptimePct" name="30d Uptime %" fill="#16a34a" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}

          <Card className="p-5">
            <h2 className="text-sm font-semibold text-foreground mb-3">Add Homelab Node / Host / Router</h2>
            <form onSubmit={(e) => void handleAddNode(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div>
                <Label htmlFor="hl-name">Node Name</Label>
                <Input
                  id="hl-name"
                  value={form.nodeName}
                  onChange={(e) => setForm({ ...form, nodeName: e.target.value })}
                  placeholder="e.g. pve-node-01"
                  required
                />
              </div>
              <div>
                <Label htmlFor="hl-role">Role</Label>
                <Select
                  id="hl-role"
                  value={form.nodeRole}
                  onChange={(e) => setForm({ ...form, nodeRole: e.target.value as HomelabNodeRole })}
                >
                  <option value="proxmox_host">Proxmox Host</option>
                  <option value="nas">NAS / Storage</option>
                  <option value="router">Router / Firewall / DNS</option>
                  <option value="docker_host">Docker Host</option>
                  <option value="k8s_worker">Kubernetes Node</option>
                  <option value="switch">Managed Switch</option>
                  <option value="ups">UPS</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="hl-ip">LAN IP (Optional)</Label>
                <Input
                  id="hl-ip"
                  className="font-mono text-xs"
                  value={form.ipAddress}
                  onChange={(e) => setForm({ ...form, ipAddress: e.target.value })}
                  placeholder="10.10.10.11"
                />
              </div>
              <div>
                <Label htmlFor="hl-vlan">VLAN / Zone</Label>
                <Input
                  id="hl-vlan"
                  value={form.vlan}
                  onChange={(e) => setForm({ ...form, vlan: e.target.value })}
                />
              </div>
              <div>
                <Label htmlFor="hl-watts">Power (Watts)</Label>
                <Input
                  id="hl-watts"
                  type="number"
                  min={0}
                  value={form.powerWatts}
                  onChange={(e) => setForm({ ...form, powerWatts: Number(e.target.value) || 0 })}
                />
              </div>
              <div>
                <Label htmlFor="hl-ram">Total RAM (GB)</Label>
                <Input
                  id="hl-ram"
                  type="number"
                  min={1}
                  value={form.ramTotalGb}
                  onChange={(e) => setForm({ ...form, ramTotalGb: Number(e.target.value) || 1 })}
                />
              </div>
              <div>
                <Label htmlFor="hl-storage">Total Storage (TB)</Label>
                <Input
                  id="hl-storage"
                  type="number"
                  step="any"
                  min={0.1}
                  value={form.storageTotalTb}
                  onChange={(e) => setForm({ ...form, storageTotalTb: Number(e.target.value) || 0.5 })}
                />
              </div>
              <div className="lg:col-span-2">
                <Label htmlFor="hl-url">Optional Public Health Check URL (for cron)</Label>
                <Input
                  id="hl-url"
                  type="url"
                  value={form.publicCheckUrl}
                  onChange={(e) => setForm({ ...form, publicCheckUrl: e.target.value })}
                  placeholder="https://status.yourdomain.com/health"
                />
              </div>
              <Button type="submit" className="w-full">
                <Plus className="h-4 w-4" />
                Add Node
              </Button>
            </form>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                aria-label="Search homelab nodes"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search nodes, IP, role, VLAN..."
                className="pl-8 h-8 text-xs"
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant={showArchived ? 'default' : 'outline'}
              onClick={() => {
                const next = !showArchived;
                setShowArchived(next);
                void reload({ includeArchived: next });
              }}
            >
              {showArchived ? 'Viewing Archived Nodes' : 'Show Archived Nodes'}
            </Button>
          </div>

          {filteredNodes.length === 0 ? (
            <EmptyState
              title={nodes.length === 0 ? 'No homelab nodes registered' : 'No matching homelab nodes'}
              description="Add Proxmox hosts, NAS appliances, Docker hosts, or routers and connect push heartbeats."
            />
          ) : (
            <Card className="overflow-hidden">
              <div className="divide-y divide-border">
                {filteredNodes.map((n) => {
                  const hb = evaluateHeartbeatFreshness(n.lastHeartbeatAt);
                  const ramPct = n.ramTotalGb > 0 ? Math.min(100, (n.ramUsedGb / n.ramTotalGb) * 100) : 0;
                  const storagePct = n.storageTotalTb > 0 ? Math.min(100, (n.storageUsedTb / n.storageTotalTb) * 100) : 0;
                  const isEditing = editingNodeId === n.id;
                  return (
                    <div key={n.id} className="p-4 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            {isEditing ? (
                              <div className="flex items-center gap-2">
                                <Input
                                  aria-label={`Edit name for ${n.nodeName}`}
                                  value={editNodeName}
                                  onChange={(e) => setEditNodeName(e.target.value)}
                                  className="h-8 text-xs w-40"
                                />
                                <Input
                                  aria-label={`Edit watts for ${n.nodeName}`}
                                  type="number"
                                  value={editPowerWatts}
                                  onChange={(e) => setEditPowerWatts(Number(e.target.value) || 0)}
                                  className="h-8 text-xs w-20"
                                />
                              </div>
                            ) : (
                              <span className="font-semibold text-sm text-foreground">{n.nodeName}</span>
                            )}
                            <Badge tone="neutral">{n.nodeRole.replace('_', ' ')}</Badge>
                            {n.hasIngestToken && <Badge tone="ok">Push Token</Badge>}
                            {n.archived && <Badge tone="neutral">Archived</Badge>}
                            {hb.stale && <Badge tone="danger">Missed Heartbeat ({hb.label})</Badge>}
                          </div>
                          <div className="text-xs font-mono text-muted-foreground mt-0.5">
                            {n.ipAddress || 'LAN Private'} · {n.meta.vlan || 'VLAN 10'} · Heartbeat: {hb.label}
                            {n.publicCheckUrl ? ` · HTTP: ${n.publicCheckUrl}` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCycleStatus(n)}
                            className="cursor-pointer underline-offset-4 hover:underline text-xs font-medium"
                          >
                            <StatusText
                              tone={
                                n.status === 'online'
                                  ? 'ok'
                                  : n.status === 'degraded' || n.status === 'maintenance'
                                    ? 'warn'
                                    : 'danger'
                              }
                            >
                              {n.status}
                            </StatusText>
                          </button>
                          {isEditing ? (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Save ${n.nodeName}`}
                                onClick={async () => {
                                  if (!editNodeName.trim()) return;
                                  await updateItem(n.id, {
                                    nodeName: editNodeName.trim(),
                                    powerWatts: editPowerWatts,
                                  });
                                  setEditingNodeId(null);
                                  toast.success('Updated homelab node.');
                                }}
                              >
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label="Cancel node edit"
                                onClick={() => setEditingNodeId(null)}
                              >
                                <X className="h-3.5 w-3.5 text-muted-foreground" />
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Edit ${n.nodeName}`}
                                onClick={() => {
                                  setEditingNodeId(n.id);
                                  setEditNodeName(n.nodeName);
                                  setEditPowerWatts(n.powerWatts);
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={n.archived ? `Restore ${n.nodeName}` : `Archive ${n.nodeName}`}
                                onClick={() => void archiveItem(n.id, !n.archived)}
                              >
                                {n.archived ? (
                                  <ArchiveRestore className="h-3.5 w-3.5 text-primary" />
                                ) : (
                                  <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                                )}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Delete ${n.nodeName}`}
                                onClick={() => void deleteItem(n.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                              </Button>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div>
                          <div className="flex justify-between text-muted-foreground">
                            <span>CPU</span>
                            <span className="font-mono text-foreground">{n.cpuUsagePct.toFixed(1)}%</span>
                          </div>
                          <div className="mt-1 h-1.5 w-full rounded bg-muted overflow-hidden">
                            <div className="h-full bg-primary" style={{ width: `${Math.min(100, n.cpuUsagePct)}%` }} />
                          </div>
                        </div>
                        <div>
                          <div className="flex justify-between text-muted-foreground">
                            <span>RAM</span>
                            <span className="font-mono text-foreground">
                              {n.ramUsedGb.toFixed(1)}/{n.ramTotalGb} GB
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full rounded bg-muted overflow-hidden">
                            <div className="h-full bg-emerald-600" style={{ width: `${ramPct}%` }} />
                          </div>
                        </div>
                        <div>
                          <div className="flex justify-between text-muted-foreground">
                            <span>Storage</span>
                            <span className="font-mono text-foreground">
                              {n.storageUsedTb.toFixed(2)}/{n.storageTotalTb} TB
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full rounded bg-muted overflow-hidden">
                            <div className="h-full bg-amber-500" style={{ width: `${storagePct}%` }} />
                          </div>
                        </div>
                        <div className="flex flex-col justify-center">
                          <div className="flex justify-between text-muted-foreground">
                            <span>30d Uptime</span>
                            <span className="font-mono text-foreground">
                              {typeof n.meta.uptimePct30d === 'number'
                                ? `${n.meta.uptimePct30d.toFixed(2)}%`
                                : 'No data yet'}
                            </span>
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5 font-mono">
                            {n.powerWatts}W · {formatINR(computeMonthlyPowerCostInr(n.powerWatts, n.electricityRateInr))}/mo
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </>
      )}

      {activeTab === 'incidents' && (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-foreground">Homelab Incident Log</h2>
          </div>
          {allIncidents.length === 0 ? (
            <div className="p-6 text-xs text-muted-foreground">
              Zero incidents recorded. Outages detected by missed push heartbeats or failed public HTTP checks appear here automatically.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {allIncidents.map((inc) => (
                <div key={inc.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 text-xs">
                      <Badge tone={inc.resolvedAt ? 'ok' : 'danger'}>
                        {inc.resolvedAt ? 'Resolved' : 'Open'}
                      </Badge>
                      <span className="font-semibold text-foreground">{inc.nodeName}</span>
                      <span className="text-muted-foreground">· {inc.kind}</span>
                    </div>
                    <div className="text-xs text-muted-foreground">{inc.summary}</div>
                    <div className="text-[11px] font-mono text-muted-foreground">
                      Opened: {formatDate(inc.openedAt)}
                      {inc.resolvedAt ? ` · Resolved: ${formatDate(inc.resolvedAt)}` : ''}
                    </div>
                  </div>
                  {!inc.resolvedAt && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleResolveIncident(inc.nodeId, inc.id)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Resolve
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {activeTab === 'agents' && (
        <div className="space-y-4">
          {mintedToken && (
            <Card className="p-4 border-emerald-500/40 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-foreground">
                  New Device Token for {mintedToken.nodeName} (Copy now — shown once!)
                </div>
                <Button variant="ghost" size="sm" onClick={() => setMintedToken(null)}>
                  Dismiss
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Input readOnly value={mintedToken.token} className="font-mono text-xs" />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void navigator.clipboard.writeText(mintedToken.token);
                    toast.success('Device token copied.');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </Button>
              </div>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="border-b border-border px-5 py-3.5">
              <h2 className="text-sm font-semibold text-foreground">
                Per-Device Push Heartbeat Tokens (SHA-256 Hashed)
              </h2>
            </div>
            {nodes.length === 0 ? (
              <div className="p-5 text-xs text-muted-foreground">
                Add a homelab node first to mint a device token.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {nodes.map((n) => (
                  <div key={n.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium text-foreground">{n.nodeName}</div>
                      <div className="text-xs text-muted-foreground">
                        Token:{' '}
                        <StatusText tone={n.hasIngestToken ? 'ok' : 'neutral'}>
                          {n.hasIngestToken ? 'Active' : 'Not configured'}
                        </StatusText>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={mintingId === n.id}
                        onClick={() => void handleMintToken(n)}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        {n.hasIngestToken ? 'Rotate Token' : 'Generate Token'}
                      </Button>
                      {n.hasIngestToken && (
                        <Button size="sm" variant="ghost" onClick={() => void handleRevokeToken(n)}>
                          Revoke
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Downloadable LAN Push Agent Script (Zero Inbound Ports Needed)
                </h2>
                <p className="text-xs text-muted-foreground">
                  Run via cron every 5 minutes on your Proxmox / Linux / NAS box to push metrics to{' '}
                  <span className="font-mono">/api/ingest/homelab</span>. Enable machine ingest in Admin → Security first.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {nodes.length > 0 && (
                  <Select
                    aria-label="Target node for script"
                    value={activeAgentNode?.id || ''}
                    onChange={(e) => setSelectedAgentNodeId(e.target.value)}
                    className="h-8 text-xs w-44"
                  >
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.nodeName}
                      </option>
                    ))}
                  </Select>
                )}
                <Button
                  size="sm"
                  variant={agentKind === 'bash' ? 'default' : 'secondary'}
                  onClick={() => setAgentKind('bash')}
                >
                  Bash (.sh)
                </Button>
                <Button
                  size="sm"
                  variant={agentKind === 'python' ? 'default' : 'secondary'}
                  onClick={() => setAgentKind('python')}
                >
                  Python (.py)
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    void navigator.clipboard.writeText(generatedAgentScript);
                    toast.success('Agent script copied.');
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    downloadTextFile(
                      agentKind === 'bash' ? 'homelab-heartbeat.sh' : 'homelab-heartbeat.py',
                      generatedAgentScript,
                      'text/plain',
                    )
                  }
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </Button>
              </div>
            </div>
            <pre className="rounded-md border border-border bg-muted/40 p-3.5 font-mono text-[11px] overflow-x-auto max-h-80">
              {generatedAgentScript}
            </pre>
          </Card>
        </div>
      )}
    </ModuleShell>
  );
};
