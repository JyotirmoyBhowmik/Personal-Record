import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileText,
  Network,
  Plus,
  RefreshCw,
  Search,
  Server,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import { Badge, Button, Card, EmptyState, Input, Label, Select, Textarea } from '../../components/ui/primitives';
import { usePostgresCollection } from '../../hooks/usePostgresCollection';
import { apiFetch } from '../../lib/csrf-client';
import {
  detectSubnetOverlaps,
  exportIpamToCsv,
  exportIpamToMarkdown,
  findFreeIpsInSubnet,
  findFreeSubnetsInSupernet,
  isCidrWithinSupernet,
  isIpWithinCidr,
  parseCidr,
  parseIpv4ToInt,
} from '../../lib/engines/professionalModulesEngine';

type IpamTab = 'sites' | 'subnets' | 'vlans' | 'allocations' | 'free-space' | 'devices';

interface SiteRow {
  id: string;
  name: string;
  code: string;
  location?: string | null;
  notes?: string | null;
  status: string;
}

interface SupernetRow {
  id: string;
  siteId?: string | null;
  name: string;
  cidrBlock: string;
  description?: string | null;
  status: string;
}

interface VlanRow {
  id: string;
  vlanId: number;
  name: string;
  site: string;
  siteId?: string | null;
  subnetId?: string | null;
  purpose?: string | null;
  status: string;
}

interface SubnetRow {
  id: string;
  vlanRefId?: string | null;
  siteId?: string | null;
  supernetId?: string | null;
  subnetName: string;
  cidrBlock: string;
  gatewayIp?: string | null;
  dhcpRange?: string | null;
  dhcpStartIp?: string | null;
  dhcpEndIp?: string | null;
  environment: string;
  notes?: string | null;
}

interface AllocationRow {
  id: string;
  subnetId?: string | null;
  ipAddress: string;
  hostname: string;
  macAddress?: string | null;
  assignmentType: string;
  deviceSource?: string;
  linkedAssetId?: string | null;
  linkedHomelabNodeId?: string | null;
  status: string;
  notes?: string | null;
}

interface ExternalDevice {
  source: 'asset' | 'homelab';
  sourceId: string;
  name: string;
  ipAddress: string;
  vlan?: string | null;
  detail?: string | null;
}

function downloadText(content: string, fileName: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export const IpamVlanWorkspace: React.FC = () => {
  const [tab, setTab] = useState<IpamTab>('subnets');

  const sitesCol = usePostgresCollection<SiteRow>('ipam-sites', { pageSize: 100 });
  const supernetsCol = usePostgresCollection<SupernetRow>('ipam-supernets', { pageSize: 100 });
  const vlansCol = usePostgresCollection<VlanRow>('ipam-vlan', { pageSize: 200 });
  const subnetsCol = usePostgresCollection<SubnetRow>('ipam-subnets', { pageSize: 200 });
  const allocsCol = usePostgresCollection<AllocationRow>('ipam-allocations', { pageSize: 200 });

  // External devices from Assets & Homelab
  const [externalDevices, setExternalDevices] = useState<ExternalDevice[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);

  const loadExternalDevices = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const [assetsRes, homelabRes] = await Promise.all([
        apiFetch('/api/assets-items?pageSize=200&filter[is_device]=true'),
        apiFetch('/api/homelab-dashboard?pageSize=200'),
      ]);
      const found: ExternalDevice[] = [];
      if (assetsRes.ok) {
        const aj = (await assetsRes.json()) as { items?: Array<Record<string, unknown>> };
        for (const r of aj.items ?? []) {
          if (!Boolean(r.isDevice ?? r.is_device)) continue;
          found.push({
            source: 'asset',
            sourceId: String(r.id),
            name: String(r.name ?? 'Network Asset'),
            ipAddress: String(r.lanIp ?? r.lan_ip ?? ''),
            vlan: r.vlan ? String(r.vlan) : null,
            detail: [r.category, r.currentLocation ?? r.current_location, r.firmware].filter(Boolean).join(' · '),
          });
        }
      }
      if (homelabRes.ok) {
        const hj = (await homelabRes.json()) as { items?: Array<Record<string, unknown>> };
        for (const r of hj.items ?? []) {
          found.push({
            source: 'homelab',
            sourceId: String(r.id),
            name: String(r.nodeName ?? r.node_name ?? r.hostname ?? 'Homelab Node'),
            ipAddress: String(r.ipAddress ?? r.ip_address ?? r.lanIp ?? ''),
            vlan: r.vlan ? String(r.vlan) : null,
            detail: [r.role ?? r.nodeType, r.osVersion ?? r.os_version].filter(Boolean).join(' · '),
          });
        }
      }
      setExternalDevices(found);
    } catch {
      // Ignore if locked
    } finally {
      setLoadingDevices(false);
    }
  }, []);

  useEffect(() => {
    void loadExternalDevices();
  }, [loadExternalDevices]);

  // Forms state
  const [siteForm, setSiteForm] = useState({ name: '', code: 'DC-01', location: '', notes: '' });
  const [supernetForm, setSupernetForm] = useState({ siteId: '', name: '', cidrBlock: '10.10.0.0/16', description: '' });
  const [vlanForm, setVlanForm] = useState({ vlanId: '10', name: '', siteId: '', site: 'Primary Lab', subnetId: '', purpose: '', status: 'active' });
  const [subnetForm, setSubnetForm] = useState({
    subnetName: '',
    cidrBlock: '10.10.10.0/24',
    supernetId: '',
    vlanRefId: '',
    gatewayIp: '10.10.10.1',
    dhcpStartIp: '10.10.10.100',
    dhcpEndIp: '10.10.10.200',
    environment: 'homelab',
    notes: '',
  });
  const [allocForm, setAllocForm] = useState({
    subnetId: '',
    ipAddress: '',
    hostname: '',
    macAddress: '',
    assignmentType: 'static',
    status: 'assigned',
    notes: '',
  });

  // Free space finder state
  const [freeSupernetId, setFreeSupernetId] = useState('');
  const [desiredPrefix, setDesiredPrefix] = useState('24');
  const [freeSubnetId, setFreeSubnetId] = useState('');

  const overlaps = useMemo(() => detectSubnetOverlaps(subnetsCol.items), [subnetsCol.items]);

  const supernetOutOfBounds = useMemo(() => {
    const map = new Map(supernetsCol.items.map((s) => [s.id, s]));
    return subnetsCol.items.filter((sn) => {
      if (!sn.supernetId) return false;
      const sup = map.get(sn.supernetId);
      return sup ? !isCidrWithinSupernet(sn.cidrBlock, sup.cidrBlock) : false;
    });
  }, [subnetsCol.items, supernetsCol.items]);

  const freeSubnetSlots = useMemo(() => {
    const sup = supernetsCol.items.find((s) => s.id === freeSupernetId) ?? supernetsCol.items[0];
    if (!sup) return [];
    const childCidrs = subnetsCol.items.map((s) => s.cidrBlock);
    return findFreeSubnetsInSupernet(sup.cidrBlock, childCidrs, Number(desiredPrefix) || 24, 24);
  }, [supernetsCol.items, subnetsCol.items, freeSupernetId, desiredPrefix]);

  const freeHostIps = useMemo(() => {
    const sub = subnetsCol.items.find((s) => s.id === freeSubnetId) ?? subnetsCol.items[0];
    if (!sub) return [];
    const used = allocsCol.items.filter((a) => a.subnetId === sub.id || isIpWithinCidr(a.ipAddress, sub.cidrBlock)).map((a) => a.ipAddress);
    return findFreeIpsInSubnet(sub.cidrBlock, used, {
      gatewayIp: sub.gatewayIp,
      dhcpStartIp: sub.dhcpStartIp,
      dhcpEndIp: sub.dhcpEndIp,
      limit: 32,
    });
  }, [subnetsCol.items, allocsCol.items, freeSubnetId]);

  const handleCreateSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!siteForm.name.trim()) return toast.error('Site name is required.');
    await sitesCol.createItem({
      ...siteForm,
      name: siteForm.name.trim(),
      code: siteForm.code.trim() || 'SITE',
      status: 'active',
    });
    setSiteForm({ name: '', code: 'SITE-02', location: '', notes: '' });
    toast.success('Site saved.');
  };

  const handleCreateSupernet = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseCidr(supernetForm.cidrBlock);
    if (!parsed) return toast.error('Enter a valid IPv4 CIDR block (e.g. 10.10.0.0/16).');
    if (!supernetForm.name.trim()) return toast.error('Supernet name is required.');
    await supernetsCol.createItem({
      siteId: supernetForm.siteId || null,
      name: supernetForm.name.trim(),
      cidrBlock: parsed.normalizedCidr,
      description: supernetForm.description.trim() || null,
      status: 'active',
    });
    setSupernetForm({ siteId: '', name: '', cidrBlock: '10.20.0.0/16', description: '' });
    toast.success(`Supernet ${parsed.normalizedCidr} saved.`);
  };

  const handleCreateVlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const vid = Number(vlanForm.vlanId);
    if (!Number.isInteger(vid) || vid < 1 || vid > 4094) return toast.error('VLAN ID must be between 1 and 4094.');
    if (!vlanForm.name.trim()) return toast.error('VLAN name is required.');
    const siteObj = sitesCol.items.find((s) => s.id === vlanForm.siteId);
    await vlansCol.createItem({
      vlanId: vid,
      name: vlanForm.name.trim(),
      siteId: vlanForm.siteId || null,
      site: siteObj ? siteObj.name : vlanForm.site.trim() || 'Primary Lab',
      subnetId: vlanForm.subnetId || null,
      purpose: vlanForm.purpose.trim() || null,
      status: vlanForm.status,
    });
    setVlanForm({ vlanId: String(Math.min(4094, vid + 10)), name: '', siteId: '', site: 'Primary Lab', subnetId: '', purpose: '', status: 'active' });
    toast.success(`VLAN ${vid} created.`);
  };

  const handleCreateSubnet = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseCidr(subnetForm.cidrBlock);
    if (!parsed) return toast.error('Invalid IPv4 CIDR block (e.g. 10.10.20.0/24).');
    if (!subnetForm.subnetName.trim()) return toast.error('Subnet name is required.');

    // Overlap detection gate
    const conflicting = subnetsCol.items.find((existing) => {
      const ex = parseCidr(existing.cidrBlock);
      return ex && parsed.networkInt <= ex.broadcastInt && ex.networkInt <= parsed.broadcastInt;
    });
    if (conflicting) {
      return toast.error(`CIDR ${parsed.normalizedCidr} overlaps existing subnet "${conflicting.subnetName}" (${conflicting.cidrBlock}).`);
    }

    if (subnetForm.supernetId) {
      const sup = supernetsCol.items.find((s) => s.id === subnetForm.supernetId);
      if (sup && !isCidrWithinSupernet(parsed.normalizedCidr, sup.cidrBlock)) {
        return toast.error(`Subnet ${parsed.normalizedCidr} is outside selected supernet ${sup.cidrBlock}.`);
      }
    }

    if (subnetForm.gatewayIp.trim() && !isIpWithinCidr(subnetForm.gatewayIp.trim(), parsed.normalizedCidr)) {
      return toast.error('Gateway IP must lie inside the subnet CIDR.');
    }

    if (subnetForm.dhcpStartIp.trim() || subnetForm.dhcpEndIp.trim()) {
      const sInt = parseIpv4ToInt(subnetForm.dhcpStartIp);
      const eInt = parseIpv4ToInt(subnetForm.dhcpEndIp);
      if (
        sInt === null ||
        eInt === null ||
        sInt > eInt ||
        !isIpWithinCidr(subnetForm.dhcpStartIp, parsed.normalizedCidr) ||
        !isIpWithinCidr(subnetForm.dhcpEndIp, parsed.normalizedCidr)
      ) {
        return toast.error('DHCP Start/End IPs must be valid ordered IPv4 addresses inside the subnet.');
      }
    }

    const dhcpLabel =
      subnetForm.dhcpStartIp.trim() && subnetForm.dhcpEndIp.trim()
        ? `${subnetForm.dhcpStartIp.trim()} - ${subnetForm.dhcpEndIp.trim()}`
        : null;

    await subnetsCol.createItem({
      subnetName: subnetForm.subnetName.trim(),
      cidrBlock: parsed.normalizedCidr,
      supernetId: subnetForm.supernetId || null,
      vlanRefId: subnetForm.vlanRefId || null,
      gatewayIp: subnetForm.gatewayIp.trim() || parsed.firstHostIp,
      dhcpStartIp: subnetForm.dhcpStartIp.trim() || null,
      dhcpEndIp: subnetForm.dhcpEndIp.trim() || null,
      dhcpRange: dhcpLabel,
      environment: subnetForm.environment.trim() || 'homelab',
      notes: subnetForm.notes.trim() || null,
    });
    setSubnetForm({
      subnetName: '',
      cidrBlock: '',
      supernetId: subnetForm.supernetId,
      vlanRefId: '',
      gatewayIp: '',
      dhcpStartIp: '',
      dhcpEndIp: '',
      environment: 'homelab',
      notes: '',
    });
    toast.success(`Subnet ${parsed.normalizedCidr} (${parsed.usableHosts} hosts) saved.`);
  };

  const handleCreateAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parseIpv4ToInt(allocForm.ipAddress) === null) return toast.error('Enter a valid IPv4 address.');
    if (!allocForm.hostname.trim()) return toast.error('Device / hostname is required.');
    const duplicate = allocsCol.items.find((a) => a.ipAddress.trim() === allocForm.ipAddress.trim() && a.status !== 'retired');
    if (duplicate) {
      toast.warning(`IP ${allocForm.ipAddress} is already assigned to ${duplicate.hostname}; marking as conflict.`);
    }
    await allocsCol.createItem({
      subnetId: allocForm.subnetId || null,
      ipAddress: allocForm.ipAddress.trim(),
      hostname: allocForm.hostname.trim(),
      macAddress: allocForm.macAddress.trim() || null,
      assignmentType: allocForm.assignmentType,
      deviceSource: 'manual',
      status: duplicate ? 'conflict' : allocForm.status,
      notes: allocForm.notes.trim() || null,
    });
    setAllocForm({ subnetId: allocForm.subnetId, ipAddress: '', hostname: '', macAddress: '', assignmentType: 'static', status: 'assigned', notes: '' });
    toast.success('IP allocation saved.');
  };

  const handleImportExternalDevice = async (dev: ExternalDevice) => {
    if (!dev.ipAddress || parseIpv4ToInt(dev.ipAddress) === null) {
      return toast.error(`${dev.name} does not have a valid IPv4 address yet.`);
    }
    const matchingSubnet = subnetsCol.items.find((s) => isIpWithinCidr(dev.ipAddress, s.cidrBlock));
    await allocsCol.createItem({
      subnetId: matchingSubnet?.id ?? null,
      ipAddress: dev.ipAddress,
      hostname: dev.name,
      assignmentType: 'static',
      deviceSource: dev.source,
      linkedAssetId: dev.source === 'asset' ? dev.sourceId : null,
      linkedHomelabNodeId: dev.source === 'homelab' ? dev.sourceId : null,
      status: 'assigned',
      notes: dev.detail || `Imported from ${dev.source}`,
    });
    toast.success(`Imported ${dev.name} (${dev.ipAddress}) into IPAM.`);
  };

  const exportPayload = useMemo(
    () => ({
      sites: sitesCol.items,
      supernets: supernetsCol.items,
      vlans: vlansCol.items,
      subnets: subnetsCol.items,
      allocations: allocsCol.items,
    }),
    [sitesCol.items, supernetsCol.items, vlansCol.items, subnetsCol.items, allocsCol.items],
  );

  return (
    <ModuleShell moduleId="ipam-vlan">
        <div className="space-y-5">
          {/* Top KPI Strip & Exports */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 flex-1">
              <Card className="p-3">
                <div className="text-[11px] text-muted-foreground">Sites / Supernets</div>
                <div className="text-lg font-semibold tabular-nums">
                  {sitesCol.items.length} / {supernetsCol.items.length}
                </div>
              </Card>
              <Card className="p-3">
                <div className="text-[11px] text-muted-foreground">Subnets</div>
                <div className="text-lg font-semibold tabular-nums">{subnetsCol.items.length}</div>
              </Card>
              <Card className="p-3">
                <div className="text-[11px] text-muted-foreground">VLANs</div>
                <div className="text-lg font-semibold tabular-nums">{vlansCol.items.length}</div>
              </Card>
              <Card className="p-3">
                <div className="text-[11px] text-muted-foreground">IP Allocations</div>
                <div className="text-lg font-semibold tabular-nums">{allocsCol.items.length}</div>
              </Card>
              <Card className="p-3">
                <div className="text-[11px] text-muted-foreground">CIDR Overlaps</div>
                <div className={`text-lg font-semibold tabular-nums ${overlaps.length > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                  {overlaps.length}
                </div>
              </Card>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => downloadText(exportIpamToCsv(exportPayload), 'ipam-plan.csv', 'text/csv;charset=utf-8')}
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => downloadText(exportIpamToMarkdown(exportPayload), 'ipam-plan.md', 'text/markdown;charset=utf-8')}
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Markdown</span>
              </Button>
            </div>
          </div>

          {(overlaps.length > 0 || supernetOutOfBounds.length > 0) && (
            <Card className="p-3.5 border-rose-500/40 bg-rose-500/5 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-400">
                <AlertTriangle className="h-4 w-4" />
                <span>CIDR Integrity Warnings Detected</span>
              </div>
              {overlaps.map((o) => (
                <div key={`${o.subnetAId}-${o.subnetBId}`} className="text-xs text-foreground">
                  Overlap: <span className="font-mono">{o.cidrA}</span> ({o.subnetAName}) conflicts with{' '}
                  <span className="font-mono">{o.cidrB}</span> ({o.subnetBName})
                </div>
              ))}
              {supernetOutOfBounds.map((sn) => (
                <div key={sn.id} className="text-xs text-muted-foreground">
                  Subnet <span className="font-mono">{sn.cidrBlock}</span> ({sn.subnetName}) falls outside its assigned supernet.
                </div>
              ))}
            </Card>
          )}

          {/* Tab Strip */}
          <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
            {(
              [
                ['sites', 'Sites & Supernets'],
                ['subnets', 'Subnets & DHCP'],
                ['vlans', 'VLANs'],
                ['allocations', 'IP Allocations'],
                ['free-space', 'Free Space Finder'],
                ['devices', `Assets & Homelab (${externalDevices.length})`],
              ] as Array<[IpamTab, string]>
            ).map(([id, label]) => (
              <Button key={id} type="button" size="sm" variant={tab === id ? 'default' : 'outline'} onClick={() => setTab(id)}>
                {label}
              </Button>
            ))}
          </div>

          {/* TAB: SITES & SUPERNETS */}
          {tab === 'sites' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4 space-y-4">
                <h3 className="text-sm font-semibold text-foreground">Sites</h3>
                <form onSubmit={(e) => void handleCreateSite(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Input
                    value={siteForm.name}
                    onChange={(e) => setSiteForm({ ...siteForm, name: e.target.value })}
                    placeholder="Site Name (e.g. Mumbai Lab)"
                    required
                  />
                  <Input
                    value={siteForm.code}
                    onChange={(e) => setSiteForm({ ...siteForm, code: e.target.value })}
                    placeholder="Code (BOM-01)"
                  />
                  <div className="flex gap-2">
                    <Input
                      value={siteForm.location}
                      onChange={(e) => setSiteForm({ ...siteForm, location: e.target.value })}
                      placeholder="City / Rack"
                    />
                    <Button type="submit" size="sm">
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </form>
                <div className="divide-y divide-border text-xs">
                  {sitesCol.items.map((s) => (
                    <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-[11px] text-muted-foreground mr-2">{s.code}</span>
                        <span className="font-semibold text-foreground">{s.name}</span>
                        {s.location && <span className="text-muted-foreground ml-2">· {s.location}</span>}
                      </div>
                      <Button type="button" size="sm" variant="ghost" onClick={() => void sitesCol.deleteItem(s.id)}>
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </div>
                  ))}
                  {sitesCol.items.length === 0 && <p className="text-muted-foreground py-4">No sites added yet.</p>}
                </div>
              </Card>

              <Card className="p-4 space-y-4">
                <h3 className="text-sm font-semibold text-foreground">Supernets (Address Blocks)</h3>
                <form onSubmit={(e) => void handleCreateSupernet(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    value={supernetForm.name}
                    onChange={(e) => setSupernetForm({ ...supernetForm, name: e.target.value })}
                    placeholder="Supernet Name (RFC1918 Core)"
                    required
                  />
                  <Input
                    value={supernetForm.cidrBlock}
                    onChange={(e) => setSupernetForm({ ...supernetForm, cidrBlock: e.target.value })}
                    placeholder="10.10.0.0/16"
                    className="font-mono"
                    required
                  />
                  <Select
                    value={supernetForm.siteId}
                    onChange={(e) => setSupernetForm({ ...supernetForm, siteId: e.target.value })}
                  >
                    <option value="">All / Unassigned Site</option>
                    {sitesCol.items.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </Select>
                  <div className="flex gap-2">
                    <Input
                      value={supernetForm.description}
                      onChange={(e) => setSupernetForm({ ...supernetForm, description: e.target.value })}
                      placeholder="Purpose / Allocation Notes"
                    />
                    <Button type="submit" size="sm">
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </form>
                <div className="divide-y divide-border text-xs">
                  {supernetsCol.items.map((sp) => {
                    const parsed = parseCidr(sp.cidrBlock);
                    return (
                      <div key={sp.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold text-foreground mr-2">{sp.cidrBlock}</span>
                          <span className="text-foreground">{sp.name}</span>
                          {parsed && (
                            <span className="text-muted-foreground ml-2 tabular-nums">
                              ({parsed.totalAddresses.toLocaleString()} IPs)
                            </span>
                          )}
                        </div>
                        <Button type="button" size="sm" variant="ghost" onClick={() => void supernetsCol.deleteItem(sp.id)}>
                          <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    );
                  })}
                  {supernetsCol.items.length === 0 && <p className="text-muted-foreground py-4">No supernets defined yet.</p>}
                </div>
              </Card>
            </div>
          )}

          {/* TAB: SUBNETS & DHCP */}
          {tab === 'subnets' && (
            <div className="space-y-4">
              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-semibold text-foreground">Add CIDR-Validated Subnet &amp; DHCP Range</h3>
                <form onSubmit={(e) => void handleCreateSubnet(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <Label>Subnet Name</Label>
                    <Input
                      value={subnetForm.subnetName}
                      onChange={(e) => setSubnetForm({ ...subnetForm, subnetName: e.target.value })}
                      placeholder="Servers VLAN 20"
                      required
                    />
                  </div>
                  <div>
                    <Label>CIDR Block (Overlap Checked)</Label>
                    <Input
                      value={subnetForm.cidrBlock}
                      onChange={(e) => setSubnetForm({ ...subnetForm, cidrBlock: e.target.value })}
                      placeholder="10.10.20.0/24"
                      className="font-mono"
                      required
                    />
                  </div>
                  <div>
                    <Label>Supernet (Optional)</Label>
                    <Select
                      value={subnetForm.supernetId}
                      onChange={(e) => setSubnetForm({ ...subnetForm, supernetId: e.target.value })}
                    >
                      <option value="">None</option>
                      {supernetsCol.items.map((sp) => (
                        <option key={sp.id} value={sp.id}>
                          {sp.name} ({sp.cidrBlock})
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label>VLAN Link</Label>
                    <Select
                      value={subnetForm.vlanRefId}
                      onChange={(e) => setSubnetForm({ ...subnetForm, vlanRefId: e.target.value })}
                    >
                      <option value="">None</option>
                      {vlansCol.items.map((v) => (
                        <option key={v.id} value={v.id}>
                          VLAN {v.vlanId} — {v.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label>Gateway IP</Label>
                    <Input
                      value={subnetForm.gatewayIp}
                      onChange={(e) => setSubnetForm({ ...subnetForm, gatewayIp: e.target.value })}
                      placeholder="10.10.20.1"
                      className="font-mono"
                    />
                  </div>
                  <div>
                    <Label>DHCP Start IP</Label>
                    <Input
                      value={subnetForm.dhcpStartIp}
                      onChange={(e) => setSubnetForm({ ...subnetForm, dhcpStartIp: e.target.value })}
                      placeholder="10.10.20.100"
                      className="font-mono"
                    />
                  </div>
                  <div>
                    <Label>DHCP End IP</Label>
                    <Input
                      value={subnetForm.dhcpEndIp}
                      onChange={(e) => setSubnetForm({ ...subnetForm, dhcpEndIp: e.target.value })}
                      placeholder="10.10.20.200"
                      className="font-mono"
                    />
                  </div>
                  <div className="flex items-end gap-2">
                    <div className="flex-1">
                      <Label>Environment</Label>
                      <Input
                        value={subnetForm.environment}
                        onChange={(e) => setSubnetForm({ ...subnetForm, environment: e.target.value })}
                        placeholder="production / homelab"
                      />
                    </div>
                    <Button type="submit" size="sm">
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </Button>
                  </div>
                </form>
              </Card>

              <Card className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Subnet</th>
                      <th className="px-3 py-2">CIDR</th>
                      <th className="px-3 py-2">Usable Hosts</th>
                      <th className="px-3 py-2">Gateway</th>
                      <th className="px-3 py-2">DHCP Pool</th>
                      <th className="px-3 py-2">Allocated</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {subnetsCol.items.map((sn) => {
                      const p = parseCidr(sn.cidrBlock);
                      const count = allocsCol.items.filter(
                        (a) => a.subnetId === sn.id || isIpWithinCidr(a.ipAddress, sn.cidrBlock),
                      ).length;
                      const util = p && p.usableHosts > 0 ? Math.min(100, Math.round((count / p.usableHosts) * 100)) : 0;
                      return (
                        <tr key={sn.id} className="hover:bg-muted/20">
                          <td className="px-3 py-2 font-medium text-foreground">
                            {sn.subnetName}
                            <div className="text-[11px] text-muted-foreground">{sn.environment}</div>
                          </td>
                          <td className="px-3 py-2 font-mono">{sn.cidrBlock}</td>
                          <td className="px-3 py-2 tabular-nums">
                            {p ? `${p.usableHosts} (${p.firstHostIp}–${p.lastHostIp})` : '—'}
                          </td>
                          <td className="px-3 py-2 font-mono">{sn.gatewayIp || '—'}</td>
                          <td className="px-3 py-2 font-mono">
                            {sn.dhcpStartIp && sn.dhcpEndIp ? `${sn.dhcpStartIp}–${sn.dhcpEndIp}` : sn.dhcpRange || '—'}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {count} ({util}%)
                          </td>
                          <td className="px-3 py-2 text-right">
                            <Button type="button" size="sm" variant="ghost" onClick={() => void subnetsCol.deleteItem(sn.id)}>
                              <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                    {subnetsCol.items.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                          No subnets yet. Add a CIDR block above or carve one in Free Space Finder.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {/* TAB: VLANS */}
          {tab === 'vlans' && (
            <div className="space-y-4">
              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-semibold text-foreground">Register VLAN (1–4094)</h3>
                <form onSubmit={(e) => void handleCreateVlan(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                  <Input
                    type="number"
                    min={1}
                    max={4094}
                    value={vlanForm.vlanId}
                    onChange={(e) => setVlanForm({ ...vlanForm, vlanId: e.target.value })}
                    placeholder="VLAN ID"
                    required
                  />
                  <Input
                    value={vlanForm.name}
                    onChange={(e) => setVlanForm({ ...vlanForm, name: e.target.value })}
                    placeholder="VLAN Name (MGMT / IOT)"
                    required
                  />
                  <Select
                    value={vlanForm.siteId}
                    onChange={(e) => setVlanForm({ ...vlanForm, siteId: e.target.value })}
                  >
                    <option value="">Default Site</option>
                    {sitesCol.items.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    value={vlanForm.subnetId}
                    onChange={(e) => setVlanForm({ ...vlanForm, subnetId: e.target.value })}
                  >
                    <option value="">Linked Subnet (Optional)</option>
                    {subnetsCol.items.map((sn) => (
                      <option key={sn.id} value={sn.id}>
                        {sn.subnetName} ({sn.cidrBlock})
                      </option>
                    ))}
                  </Select>
                  <Input
                    value={vlanForm.purpose}
                    onChange={(e) => setVlanForm({ ...vlanForm, purpose: e.target.value })}
                    placeholder="Purpose / Security Zone"
                  />
                  <Button type="submit" size="sm">
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add VLAN</span>
                  </Button>
                </form>
              </Card>
              <Card className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">VLAN ID</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Site</th>
                      <th className="px-3 py-2">Subnet</th>
                      <th className="px-3 py-2">Purpose</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {vlansCol.items.map((v) => {
                      const linkedSub = subnetsCol.items.find((s) => s.id === v.subnetId || s.vlanRefId === v.id);
                      return (
                        <tr key={v.id} className="hover:bg-muted/20">
                          <td className="px-3 py-2 font-mono font-semibold">{v.vlanId}</td>
                          <td className="px-3 py-2 font-medium text-foreground">{v.name}</td>
                          <td className="px-3 py-2">{v.site}</td>
                          <td className="px-3 py-2 font-mono">{linkedSub ? linkedSub.cidrBlock : '—'}</td>
                          <td className="px-3 py-2 text-muted-foreground">{v.purpose || '—'}</td>
                          <td className="px-3 py-2">
                            <Badge tone={v.status === 'active' ? 'ok' : 'neutral'}>{v.status}</Badge>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <Button type="button" size="sm" variant="ghost" onClick={() => void vlansCol.deleteItem(v.id)}>
                              <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {/* TAB: IP ALLOCATIONS */}
          {tab === 'allocations' && (
            <div className="space-y-4">
              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-semibold text-foreground">Assign IP Address</h3>
                <form onSubmit={(e) => void handleCreateAllocation(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                  <Select
                    value={allocForm.subnetId}
                    onChange={(e) => setAllocForm({ ...allocForm, subnetId: e.target.value })}
                  >
                    <option value="">Subnet (Auto / Any)</option>
                    {subnetsCol.items.map((sn) => (
                      <option key={sn.id} value={sn.id}>
                        {sn.subnetName} ({sn.cidrBlock})
                      </option>
                    ))}
                  </Select>
                  <Input
                    value={allocForm.ipAddress}
                    onChange={(e) => setAllocForm({ ...allocForm, ipAddress: e.target.value })}
                    placeholder="10.10.20.15"
                    className="font-mono"
                    required
                  />
                  <Input
                    value={allocForm.hostname}
                    onChange={(e) => setAllocForm({ ...allocForm, hostname: e.target.value })}
                    placeholder="Device / Hostname"
                    required
                  />
                  <Input
                    value={allocForm.macAddress}
                    onChange={(e) => setAllocForm({ ...allocForm, macAddress: e.target.value })}
                    placeholder="AA:BB:CC:DD:EE:FF"
                    className="font-mono"
                  />
                  <Select
                    value={allocForm.assignmentType}
                    onChange={(e) => setAllocForm({ ...allocForm, assignmentType: e.target.value })}
                  >
                    <option value="static">Static</option>
                    <option value="dhcp_reservation">DHCP Reservation</option>
                    <option value="vip">VIP</option>
                    <option value="gateway">Gateway</option>
                  </Select>
                  <Button type="submit" size="sm">
                    <Plus className="h-3.5 w-3.5" />
                    <span>Assign</span>
                  </Button>
                </form>
              </Card>

              <Card className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">IP Address</th>
                      <th className="px-3 py-2">Device / Hostname</th>
                      <th className="px-3 py-2">MAC Address</th>
                      <th className="px-3 py-2">Type / Source</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {allocsCol.items.map((a) => (
                      <tr key={a.id} className="hover:bg-muted/20">
                        <td className="px-3 py-2 font-mono font-semibold">{a.ipAddress}</td>
                        <td className="px-3 py-2 font-medium text-foreground">{a.hostname}</td>
                        <td className="px-3 py-2 font-mono text-muted-foreground">{a.macAddress || '—'}</td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {a.assignmentType} · {a.deviceSource || 'manual'}
                        </td>
                        <td className="px-3 py-2">
                          <Badge tone={a.status === 'conflict' ? 'danger' : a.status === 'assigned' ? 'ok' : 'neutral'}>
                            {a.status}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button type="button" size="sm" variant="ghost" onClick={() => void allocsCol.deleteItem(a.id)}>
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}

          {/* TAB: FREE SPACE FINDER */}
          {tab === 'free-space' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Search className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">Find Free Subnets Inside Supernet</h3>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Select value={freeSupernetId} onChange={(e) => setFreeSupernetId(e.target.value)}>
                    {supernetsCol.items.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name} ({sp.cidrBlock})
                      </option>
                    ))}
                  </Select>
                  <Select value={desiredPrefix} onChange={(e) => setDesiredPrefix(e.target.value)}>
                    {['22', '23', '24', '25', '26', '27', '28', '29', '30'].map((p) => (
                      <option key={p} value={p}>
                        /{p} subnet
                      </option>
                    ))}
                  </Select>
                </div>
                {supernetsCol.items.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Create a Supernet first to carve free CIDR blocks.</p>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-border text-xs">
                    {freeSubnetSlots.map((slot) => (
                      <div key={slot.cidr} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold text-foreground">{slot.cidr}</span>
                          <span className="text-muted-foreground ml-2 tabular-nums">
                            {slot.usableHosts} hosts ({slot.firstHostIp}–{slot.lastHostIp})
                          </span>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSubnetForm((prev) => ({
                              ...prev,
                              cidrBlock: slot.cidr,
                              gatewayIp: slot.firstHostIp,
                              subnetName: `Subnet ${slot.cidr}`,
                              supernetId: freeSupernetId || supernetsCol.items[0]?.id || '',
                            }));
                            setTab('subnets');
                          }}
                        >
                          Use CIDR
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Network className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">Find Free Static IPs in Subnet</h3>
                </div>
                <Select value={freeSubnetId} onChange={(e) => setFreeSubnetId(e.target.value)}>
                  {subnetsCol.items.map((sn) => (
                    <option key={sn.id} value={sn.id}>
                      {sn.subnetName} ({sn.cidrBlock})
                    </option>
                  ))}
                </Select>
                {subnetsCol.items.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Add a Subnet to search for available static IPs.</p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {freeHostIps.map((ip) => (
                      <button
                        key={ip}
                        type="button"
                        onClick={() => {
                          setAllocForm((prev) => ({
                            ...prev,
                            ipAddress: ip,
                            subnetId: freeSubnetId || subnetsCol.items[0]?.id || '',
                          }));
                          setTab('allocations');
                        }}
                        className="rounded border border-border bg-muted/30 hover:bg-primary/10 px-2.5 py-1.5 text-left font-mono text-xs text-foreground transition-colors"
                      >
                        {ip}
                      </button>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          )}

          {/* TAB: ASSETS & HOMELAB SYNC */}
          {tab === 'devices' && (
            <Card className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">
                    Live Network Devices from Assets &amp; Items and Homelab
                  </h3>
                </div>
                <Button type="button" size="sm" variant="outline" onClick={() => void loadExternalDevices()} disabled={loadingDevices}>
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingDevices ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </Button>
              </div>

              {externalDevices.length === 0 ? (
                <EmptyState
                  title="No network devices found in Assets or Homelab"
                  description="Mark hardware items as Network Devices in Assets & Items or add nodes in Homelab Dashboard to import them here."
                />
              ) : (
                <div className="divide-y divide-border text-xs">
                  {externalDevices.map((dev) => {
                    const alreadyLinked = allocsCol.items.some(
                      (a) =>
                        (dev.source === 'asset' && a.linkedAssetId === dev.sourceId) ||
                        (dev.source === 'homelab' && a.linkedHomelabNodeId === dev.sourceId) ||
                        (dev.ipAddress && a.ipAddress === dev.ipAddress),
                    );
                    return (
                      <div key={`${dev.source}:${dev.sourceId}`} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-foreground">{dev.name}</span>
                            <Badge tone="neutral">{dev.source === 'asset' ? 'Assets & Items' : 'Homelab'}</Badge>
                            {dev.vlan && <Badge tone="neutral">VLAN {dev.vlan}</Badge>}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {dev.ipAddress || 'No IP assigned'} {dev.detail ? `· ${dev.detail}` : ''}
                          </div>
                        </div>
                        {alreadyLinked ? (
                          <Badge tone="ok">Tracked in IPAM</Badge>
                        ) : (
                          <Button type="button" size="sm" variant="outline" onClick={() => void handleImportExternalDevice(dev)}>
                            Import to IPAM
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          )}
        </div>
    </ModuleShell>
  );
};

export default IpamVlanWorkspace;
