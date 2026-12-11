/**
 * Merge F — Homelab <-> Assets & Items Link Engine
 *
 * Ensures network/server devices live once in `asset_items` (`is_device = true`)
 * and are matched/linked cleanly by case-insensitive name or IPv4/IPv6 address
 * to Homelab telemetry nodes (`homelab_nodes.asset_item_id`).
 */

export interface AssetDeviceSummary {
  id: string;
  name: string;
  category?: string;
  isDevice?: boolean;
  lanIp?: string | null;
  vlan?: string | null;
  firmware?: string | null;
  portMap?: string | null;
  status?: string;
}

export interface HomelabNodeSummary {
  id: string;
  nodeName: string;
  ipAddress?: string | null;
  assetItemId?: string | null;
}

export function normalizeHostIp(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim().replace(/\/\d{1,3}$/, '').toLowerCase();
}

export function matchHomelabNodeToAsset(
  node: { nodeName: string; ipAddress?: string | null },
  assets: AssetDeviceSummary[],
): AssetDeviceSummary | null {
  const nodeIp = normalizeHostIp(node.ipAddress);
  const nodeName = (node.nodeName || '').trim().toLowerCase();

  if (nodeIp) {
    const byIp = assets.find((a) => normalizeHostIp(a.lanIp) === nodeIp);
    if (byIp) return byIp;
  }
  if (nodeName) {
    const byName = assets.find((a) => (a.name || '').trim().toLowerCase() === nodeName);
    if (byName) return byName;
  }
  return null;
}

/**
 * Builds an `asset_items` payload (`is_device = true`) when creating a brand-new
 * Homelab node that does not yet exist in Assets & Items.
 */
export function buildAssetDevicePayloadFromNode(params: {
  id: string;
  nodeName: string;
  ipAddress?: string | null;
  vlan?: string | null;
  nodeRole?: string;
}): Record<string, unknown> {
  return {
    id: params.id,
    scope: 'home',
    name: params.nodeName.trim(),
    category: 'Network and IT',
    isDevice: true,
    lanIp: normalizeHostIp(params.ipAddress) || null,
    vlan: params.vlan?.trim() || null,
    status: 'active',
    notes: `Linked Homelab device (${params.nodeRole || 'proxmox_host'})`,
    tags: ['homelab', 'network-device'],
  };
}
