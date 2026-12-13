import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Flame,
  Network,
  Plus,
  Router,
  Save,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Input, Label, Select } from '../../../components/ui/primitives';
import { apiFetch } from '../../../lib/csrf-client';
import type {
  HomeNetworkPlan,
  UtilitiesServicesPlan,
  UtilityServiceStatus,
} from '../../../lib/relocation-settle-in-engine';
import { formatINR } from '../../../lib/utils';

interface Props {
  planId: string;
  utilities: UtilitiesServicesPlan;
  homeNetwork: HomeNetworkPlan;
  assetDevices: Array<{
    id: string;
    name: string;
    category: string;
    lan_ip: string | null;
    vlan: string | null;
    firmware: string | null;
    current_location: string | null;
  }>;
  ipamSites: Array<{ id: string; name: string; code: string; location: string | null }>;
  ipamSubnets: Array<{ id: string; subnet_name: string; cidr_block: string; gateway_ip: string | null }>;
  onRefresh: () => Promise<void>;
  onParentRefresh?: () => Promise<void>;
}

const SERVICE_STATUS_LABELS: Record<UtilityServiceStatus, string> = {
  not_started: 'Not started',
  checking: 'Checking',
  scheduled: 'Scheduled',
  active: 'Active',
  not_applicable: 'N/A',
};

export const SettleInUtilitiesNetworkPanel: React.FC<Props> = ({
  planId,
  utilities,
  homeNetwork,
  assetDevices,
  ipamSites,
  ipamSubnets,
  onRefresh,
  onParentRefresh,
}) => {
  const [utilState, setUtilState] = useState<UtilitiesServicesPlan>(utilities);
  const [netState, setNetState] = useState<HomeNetworkPlan>(homeNetwork);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [selectedSyncKeys, setSelectedSyncKeys] = useState<string[]>([
    'electricity',
    'water',
    'gas',
    'internet',
  ]);
  const [newAppliance, setNewAppliance] = useState('');

  useEffect(() => {
    setUtilState(utilities);
  }, [utilities, planId]);

  useEffect(() => {
    setNetState(homeNetwork);
  }, [homeNetwork, planId]);

  const totalMonthlyUtilities = utilState.services
    .filter((s) => s.status !== 'not_applicable')
    .reduce((sum, s) => sum + (Number(s.monthlyCost) || 0), 0);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/relocation/settle-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_settle_in_plan',
          planId,
          utilities_services: utilState,
          home_network_plan: netState,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Could not save utilities & network plan.');
        return;
      }
      toast.success('Saved utilities, appliances & home network plan.');
      await onRefresh();
    } catch {
      toast.error('Network error saving settle-in plan.');
    } finally {
      setSaving(false);
    }
  };

  const handleCrossModuleSync = async (opts: {
    serviceKeys?: string[];
    createLpgRecord?: boolean;
    createApplianceTasks?: boolean;
  }) => {
    setSyncing(true);
    try {
      // Save latest edits first so sync uses updated providers/costs/dates
      const saveRes = await apiFetch('/api/relocation/settle-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upsert_settle_in_plan',
          planId,
          utilities_services: utilState,
          home_network_plan: netState,
        }),
      });
      if (!saveRes.ok) {
        const d = await saveRes.json();
        toast.error(d.error?.message || 'Save failed before sync.');
        return;
      }

      const res = await apiFetch('/api/relocation/settle-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_utility_records',
          planId,
          serviceKeys: opts.serviceKeys ?? [],
          createLpgRecord: Boolean(opts.createLpgRecord),
          createApplianceTasks: Boolean(opts.createApplianceTasks),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error?.message || 'Cross-module sync failed.');
        return;
      }
      const parts: string[] = [];
      if (data.createdSubscriptions > 0) parts.push(`${data.createdSubscriptions} bill/subscription(s)`);
      if (data.createdUtilityMeters > 0) parts.push(`${data.createdUtilityMeters} utility meter(s)`);
      if (data.createdLpgLogs > 0) parts.push(`${data.createdLpgLogs} Kitchen LPG log`);
      if (data.createdInstallTasks > 0) parts.push(`${data.createdInstallTasks} appliance install task(s)`);
      toast.success(
        parts.length > 0 ? `Created ${parts.join(', ')}.` : 'All selected records are already synced.',
      );
      await onRefresh();
      if (onParentRefresh) await onParentRefresh();
    } catch {
      toast.error('Network error syncing utility records.');
    } finally {
      setSyncing(false);
    }
  };

  const completedNetChecks = netState.checklist.filter((c) => c.done).length;

  return (
    <div className="space-y-5">
      {/* Utilities & Services Table */}
      <Card className="overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              Utilities &amp; Household Services Setup
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Verify broadband availability before signing the lease. Estimated monthly recurring:{' '}
              <span className="font-mono tabular-nums font-semibold text-foreground">
                {formatINR(totalMonthlyUtilities)}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={syncing || selectedSyncKeys.length === 0}
              onClick={() => void handleCrossModuleSync({ serviceKeys: selectedSyncKeys })}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Create Bills &amp; Subscriptions ({selectedSyncKeys.length})</span>
            </Button>
            <Button size="sm" disabled={saving} onClick={() => void handleSave()}>
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Plan'}</span>
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-muted-foreground">
                <th className="py-2 px-3 w-8">Sync</th>
                <th className="py-2 px-3 font-medium">Service</th>
                <th className="py-2 px-3 font-medium">Provider</th>
                <th className="py-2 px-3 font-medium whitespace-nowrap">Est. Monthly (₹)</th>
                <th className="py-2 px-3 font-medium whitespace-nowrap">Start Date</th>
                <th className="py-2 px-3 font-medium whitespace-nowrap">Status</th>
                <th className="py-2 px-3 font-medium whitespace-nowrap">Linked</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {utilState.services.map((svc, idx) => (
                <tr key={svc.key} className="hover:bg-muted/20">
                  <td className="py-2 px-3">
                    <input
                      type="checkbox"
                      checked={selectedSyncKeys.includes(svc.key)}
                      onChange={(e) =>
                        setSelectedSyncKeys((prev) =>
                          e.target.checked
                            ? [...prev, svc.key]
                            : prev.filter((k) => k !== svc.key),
                        )
                      }
                      aria-label={`Select ${svc.label} for Bills sync`}
                    />
                  </td>
                  <td className="py-2 px-3 min-w-[210px]">
                    <div className="font-medium text-foreground">{svc.label}</div>
                    {svc.key === 'internet' && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400 mt-0.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={svc.preLeaseVerified}
                          onChange={(e) => {
                            const next = [...utilState.services];
                            next[idx] = { ...svc, preLeaseVerified: e.target.checked };
                            setUtilState({ ...utilState, services: next });
                          }}
                        />
                        <span>Verified fiber availability before signing lease</span>
                      </label>
                    )}
                    {svc.notes && svc.key !== 'internet' && (
                      <div className="text-[11px] text-muted-foreground mt-0.5">{svc.notes}</div>
                    )}
                  </td>
                  <td className="py-2 px-3 min-w-[140px]">
                    <Input
                      value={svc.provider}
                      onChange={(e) => {
                        const next = [...utilState.services];
                        next[idx] = { ...svc, provider: e.target.value };
                        setUtilState({ ...utilState, services: next });
                      }}
                      placeholder="Provider / contact"
                      className="h-7 text-xs"
                    />
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap">
                    <Input
                      type="number"
                      min={0}
                      value={svc.monthlyCost}
                      onChange={(e) => {
                        const next = [...utilState.services];
                        next[idx] = { ...svc, monthlyCost: Math.max(0, Number(e.target.value) || 0) };
                        setUtilState({ ...utilState, services: next });
                      }}
                      className="h-7 text-xs w-24 font-mono tabular-nums"
                    />
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap">
                    <Input
                      type="date"
                      value={svc.startDate}
                      onChange={(e) => {
                        const next = [...utilState.services];
                        next[idx] = { ...svc, startDate: e.target.value };
                        setUtilState({ ...utilState, services: next });
                      }}
                      className="h-7 text-xs w-36 font-mono tabular-nums"
                    />
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap">
                    <Select
                      value={svc.status}
                      onChange={(e) => {
                        const next = [...utilState.services];
                        next[idx] = { ...svc, status: e.target.value as UtilityServiceStatus };
                        setUtilState({ ...utilState, services: next });
                      }}
                      className="h-7 text-xs w-28"
                    >
                      {(Object.keys(SERVICE_STATUS_LABELS) as UtilityServiceStatus[]).map((st) => (
                        <option key={st} value={st}>
                          {SERVICE_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap text-[11px]">
                    {svc.linkedSubscriptionId ? (
                      <a
                        href="/personal/money/bills?tab=subscriptions"
                        className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        <span>In Bills</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="text-muted-foreground">Not synced</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* LPG Kitchen Record & Appliance Installation Tasks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Flame className="h-4 w-4 text-primary" />
              <span>LPG / Piped Gas &amp; Kitchen Link</span>
            </h4>
            <a
              href="/personal/kitchen-food/kitchen?tab=lpg"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              <span>Open Kitchen LPG</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <Label htmlFor="gas-mode">Gas Mode</Label>
              <Select
                id="gas-mode"
                value={utilState.gasMode}
                onChange={(e) =>
                  setUtilState({
                    ...utilState,
                    gasMode: e.target.value as UtilitiesServicesPlan['gasMode'],
                  })
                }
              >
                <option value="lpg">LPG Cylinder</option>
                <option value="piped">Piped Gas (PNG)</option>
                <option value="both">Both</option>
                <option value="none">Electric / Induction</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="lpg-provider">LPG Distributor</Label>
              <Input
                id="lpg-provider"
                value={utilState.lpgProvider}
                onChange={(e) => setUtilState({ ...utilState, lpgProvider: e.target.value })}
                placeholder="Indane / HP Gas / Bharatgas"
              />
            </div>
            <div>
              <Label htmlFor="lpg-cost">Refill Cost (₹)</Label>
              <Input
                id="lpg-cost"
                type="number"
                min={0}
                value={utilState.lpgRefillCost}
                onChange={(e) =>
                  setUtilState({ ...utilState, lpgRefillCost: Math.max(0, Number(e.target.value) || 0) })
                }
                className="font-mono tabular-nums"
              />
            </div>
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-muted-foreground">
              {utilState.services.find((s) => s.key === 'gas')?.linkedLpgLogId
                ? 'Active LPG cylinder record already linked in Kitchen.'
                : 'Creates an initial cylinder tracker in Kitchen -> LPG.'}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={syncing || utilState.gasMode === 'none'}
              onClick={() => void handleCrossModuleSync({ createLpgRecord: true })}
            >
              <span>Create Kitchen LPG Record</span>
            </Button>
          </div>
        </Card>

        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Wrench className="h-4 w-4 text-primary" />
              <span>Appliance Installation Tasks</span>
            </h4>
            <Button
              size="sm"
              variant="outline"
              disabled={syncing}
              onClick={() => void handleCrossModuleSync({ createApplianceTasks: true })}
            >
              <span>Push Pending to Playbook</span>
            </Button>
          </div>

          <div className="divide-y divide-border">
            {utilState.appliances.map((app, idx) => (
              <div key={app.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-foreground truncate">{app.appliance}</div>
                  {app.linkedTaskId && (
                    <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                      Synced to Playbook
                    </div>
                  )}
                </div>
                <Input
                  type="date"
                  value={app.scheduledDate}
                  onChange={(e) => {
                    const next = [...utilState.appliances];
                    next[idx] = { ...app, scheduledDate: e.target.value };
                    setUtilState({ ...utilState, appliances: next });
                  }}
                  className="h-7 text-xs w-36 font-mono tabular-nums"
                />
                <Select
                  value={app.status}
                  onChange={(e) => {
                    const next = [...utilState.appliances];
                    next[idx] = { ...app, status: e.target.value as 'pending' | 'scheduled' | 'done' };
                    setUtilState({ ...utilState, appliances: next });
                  }}
                  className="h-7 text-xs w-28"
                >
                  <option value="pending">Pending</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="done">Installed</option>
                </Select>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <Input
              value={newAppliance}
              onChange={(e) => setNewAppliance(e.target.value)}
              placeholder="Add another appliance (e.g., Dishwasher, Geyser)..."
              className="h-8 text-xs"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!newAppliance.trim()) return;
                setUtilState({
                  ...utilState,
                  appliances: [
                    ...utilState.appliances,
                    {
                      id: `app-${Date.now()}`,
                      appliance: newAppliance.trim(),
                      scheduledDate: '',
                      status: 'pending',
                      linkedTaskId: '',
                      notes: '',
                    },
                  ],
                });
                setNewAppliance('');
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add</span>
            </Button>
          </div>
        </Card>
      </div>

      {/* Home Network Plan (IPAM + Router Security Baseline + Assets Devices) */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <Router className="h-4 w-4 text-primary" />
              <span>Home Network Plan &amp; Router Security Baseline</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Keep router/Wi-Fi passwords in your password manager — store only topology, IP plan, and hardening checklist here.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <a
              href="/professional/network-security/ipam-vlan"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <Network className="h-3.5 w-3.5" />
              <span>Open IPAM &amp; VLAN</span>
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href="/personal/home-things/assets-items"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <span>Assets Devices ({assetDevices.length})</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <Label htmlFor="net-isp">ISP &amp; Plan</Label>
            <Input
              id="net-isp"
              value={netState.ispProvider}
              onChange={(e) => setNetState({ ...netState, ispProvider: e.target.value })}
              placeholder="e.g., Airtel Xstream Fiber 300 Mbps"
            />
          </div>
          <div>
            <Label htmlFor="net-gw">Gateway IP</Label>
            <Input
              id="net-gw"
              value={netState.gatewayIp}
              onChange={(e) => setNetState({ ...netState, gatewayIp: e.target.value })}
              className="font-mono"
            />
          </div>
          <div>
            <Label htmlFor="net-cidr">LAN Subnet CIDR</Label>
            <Input
              id="net-cidr"
              value={netState.subnetCidr}
              onChange={(e) => setNetState({ ...netState, subnetCidr: e.target.value })}
              className="font-mono"
            />
          </div>
          <div>
            <Label htmlFor="net-ipam">Linked IPAM Site</Label>
            <Select
              id="net-ipam"
              value={netState.ipamSiteId}
              onChange={(e) => setNetState({ ...netState, ipamSiteId: e.target.value })}
            >
              <option value="">None selected</option>
              {ipamSites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Security Baseline */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-medium text-foreground">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Router &amp; Wi-Fi Security Baseline</span>
              </span>
              <span className="font-mono tabular-nums text-muted-foreground">
                {completedNetChecks}/{netState.checklist.length} done
              </span>
            </div>
            <div className="divide-y divide-border border border-border rounded-md">
              {netState.checklist.map((item, idx) => (
                <label
                  key={item.key}
                  className="flex items-start gap-2.5 px-3 py-2 text-xs hover:bg-muted/20 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={item.done}
                    onChange={(e) => {
                      const next = [...netState.checklist];
                      next[idx] = { ...item, done: e.target.checked };
                      setNetState({ ...netState, checklist: next });
                    }}
                  />
                  <span className={item.done ? 'line-through text-muted-foreground' : 'text-foreground'}>
                    {item.label}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {/* Live Devices from Assets & IPAM Subnets */}
          <div className="space-y-3">
            <div className="text-xs font-medium text-foreground">
              Tracked Devices from Assets ({assetDevices.length})
            </div>
            {assetDevices.length === 0 ? (
              <div className="border border-border rounded-md p-4 text-xs text-muted-foreground">
                No networked devices flagged in Assets &amp; Items yet. Mark routers, NAS, laptops, or IoT hubs as devices in{' '}
                <a href="/personal/home-things/assets-items" className="text-primary hover:underline">
                  Assets &amp; Items
                </a>{' '}
                to see their LAN IPs and VLANs here.
              </div>
            ) : (
              <div className="border border-border rounded-md overflow-hidden">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-border bg-muted/30 text-muted-foreground">
                      <th className="py-1.5 px-2.5 font-medium">Device</th>
                      <th className="py-1.5 px-2.5 font-medium">LAN IP</th>
                      <th className="py-1.5 px-2.5 font-medium">VLAN</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {assetDevices.slice(0, 12).map((dev) => (
                      <tr key={dev.id}>
                        <td className="py-1.5 px-2.5 font-medium text-foreground">{dev.name}</td>
                        <td className="py-1.5 px-2.5 font-mono tabular-nums text-muted-foreground">
                          {dev.lan_ip || 'DHCP'}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono text-muted-foreground">
                          {dev.vlan || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {ipamSubnets.length > 0 && (
              <div className="text-xs text-muted-foreground">
                <strong className="text-foreground">IPAM Subnets:</strong>{' '}
                {ipamSubnets
                  .slice(0, 5)
                  .map((s) => `${s.subnet_name} (${s.cidr_block})`)
                  .join(' · ')}
              </div>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
};
