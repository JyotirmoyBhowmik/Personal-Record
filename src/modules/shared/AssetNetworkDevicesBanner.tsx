import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Server } from 'lucide-react';
import { Badge, Card } from '../../components/ui/primitives';

export interface LinkedAssetDevice {
  id: string;
  name: string;
  category?: string;
  lanIp?: string | null;
  vlan?: string | null;
  firmware?: string | null;
  portMap?: string | null;
  currentLocation?: string | null;
  status?: string;
}

/**
 * Shared read-only view exposing IT/Network assets marked `isDevice = true` from
 * `asset_items` inside Homelab Dashboard and IPAM & VLAN Planner.
 */
export const AssetNetworkDevicesBanner: React.FC = () => {
  const [devices, setDevices] = useState<LinkedAssetDevice[]>([]);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch('/api/assets-items?pageSize=200&filter[is_device]=true', {
      credentials: 'include',
    })
      .then(async (res) => {
        if (!active) return;
        if (res.status === 403) {
          setLocked(true);
          return;
        }
        if (!res.ok) return;
        const json = (await res.json()) as { items?: Array<Record<string, unknown>> };
        const rows = Array.isArray(json.items) ? json.items : [];
        setDevices(
          rows
            .filter((r) => Boolean(r.isDevice ?? r.is_device) && !r.archivedAt)
            .map((r) => ({
              id: String(r.id),
              name: String(r.name ?? 'Network Device'),
              category: r.category ? String(r.category) : undefined,
              lanIp: (r.lanIp ?? r.lan_ip) ? String(r.lanIp ?? r.lan_ip) : null,
              vlan: r.vlan ? String(r.vlan) : null,
              firmware: r.firmware ? String(r.firmware) : null,
              portMap: (r.portMap ?? r.port_map) ? String(r.portMap ?? r.port_map) : null,
              currentLocation: (r.currentLocation ?? r.current_location)
                ? String(r.currentLocation ?? r.current_location)
                : null,
              status: r.status ? String(r.status) : undefined,
            })),
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (!locked && devices.length === 0) return null;

  return (
    <Card className="p-4 border-primary/20 bg-primary/5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Server className="h-4 w-4 text-primary" aria-hidden="true" />
          <span className="text-xs font-semibold text-foreground">
            Hardware &amp; Network Devices synced from Assets &amp; Items ({devices.length})
          </span>
        </div>
        <Link
          to="/personal/home-things/assets-items?tab=rooms"
          className="text-xs font-medium text-primary hover:underline"
        >
          Manage in Assets &amp; Items →
        </Link>
      </div>
      {locked ? (
        <p className="text-xs text-muted-foreground">
          Unlock Level 2 sensitive access to view hardware LAN IPs, VLAN tags, and port maps from Assets &amp; Items.
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {devices.map((dev) => (
            <div key={dev.id} className="rounded-md border border-border bg-card px-3 py-2 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-foreground truncate">{dev.name}</span>
                {dev.vlan && <Badge tone="neutral">VLAN {dev.vlan}</Badge>}
              </div>
              <div className="font-mono text-[11px] text-muted-foreground">
                {[dev.lanIp ? `IP ${dev.lanIp}` : 'No IP', dev.firmware ? `FW ${dev.firmware}` : '']
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              {dev.portMap && (
                <div className="text-[11px] text-muted-foreground truncate">Ports: {dev.portMap}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
};
