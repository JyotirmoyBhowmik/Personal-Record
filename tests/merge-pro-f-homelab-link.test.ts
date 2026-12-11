import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import {
  buildAssetDevicePayloadFromNode,
  matchHomelabNodeToAsset,
} from '../src/modules/merged/homelabLinkEngine';

async function setupHomelabDb(): Promise<PGlite> {
  const db = new PGlite();
  const dir = path.resolve(process.cwd(), 'db/migrations');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const num = Number(file.slice(0, 4));
    if (num <= 32) {
      const sql = fs
        .readFileSync(path.join(dir, file), 'utf8')
        .replace(/^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim, '');
      await db.exec(sql);
    }
  }
  return db;
}

describe('Merge F — Homelab Link (homelab_nodes <-> asset_items)', () => {
  it('matches Homelab nodes to Assets & Items by IP first, then case-insensitive name', () => {
    const assets = [
      { id: 'a1', name: 'Core Router', lanIp: '10.0.0.1', isDevice: true },
      { id: 'a2', name: 'Proxmox-01', lanIp: '10.0.0.10', isDevice: true },
    ];
    expect(matchHomelabNodeToAsset({ nodeName: 'Different Name', ipAddress: '10.0.0.1/24' }, assets)?.id).toBe('a1');
    expect(matchHomelabNodeToAsset({ nodeName: 'proxmox-01', ipAddress: null }, assets)?.id).toBe('a2');
    expect(matchHomelabNodeToAsset({ nodeName: 'Brand New NAS', ipAddress: '10.0.0.50' }, assets)).toBeNull();

    const payload = buildAssetDevicePayloadFromNode({
      id: '00000000-0000-4000-8000-000000000333',
      nodeName: 'TrueNAS-01',
      ipAddress: '10.0.0.50/24',
      vlan: '20',
      nodeRole: 'nas',
    });
    expect(payload.isDevice).toBe(true);
    expect(payload.lanIp).toBe('10.0.0.50');
    expect(payload.vlan).toBe('20');
  });

  it('runs Migration 0038 idempotently, links matched assets by IP/name, creates is_device=true assets for unmatched nodes, and preserves ingest_token_hash', async () => {
    const db = await setupHomelabDb();

    // Seed 2 existing assets: one matched by IP, one matched by name
    const ipAsset = await db.query<{ id: string }>(
      `insert into asset_items (scope, name, category, is_device, lan_ip)
       values ('home', 'OPNsense Firewall Box', 'Network and IT', false, '10.10.0.1') returning id`,
    );
    const nameAsset = await db.query<{ id: string }>(
      `insert into asset_items (scope, name, category, is_device)
       values ('home', 'PVE-Node-01', 'Network and IT', false) returning id`,
    );

    // Seed 3 homelab_nodes: IP match, name match, and unmatched node
    const n1 = await db.query<{ id: string }>(
      `insert into homelab_nodes (node_name, node_role, ip_address, ingest_token_hash)
       values ('Edge-FW', 'router', '10.10.0.1', 'sha256-homelab-1') returning id`,
    );
    const n2 = await db.query<{ id: string }>(
      `insert into homelab_nodes (node_name, node_role, ip_address)
       values ('pve-node-01', 'proxmox_host', '10.10.0.11') returning id`,
    );
    const n3 = await db.query<{ id: string }>(
      `insert into homelab_nodes (node_name, node_role, ip_address)
       values ('Synology-NAS', 'nas', '10.10.0.25') returning id`,
    );

    const sql0038 = fs.readFileSync(
      path.resolve(process.cwd(), 'db/migrations/0038_merge_homelab_assets_link.sql'),
      'utf8',
    );
    await db.exec(sql0038);
    await db.exec(sql0038);

    const nodes = await db.query<{
      id: string;
      asset_item_id: string | null;
      ingest_token_hash: string | null;
    }>(`select id, asset_item_id, ingest_token_hash from homelab_nodes order by node_name`);

    const byId = new Map(nodes.rows.map((r) => [r.id, r]));
    expect(byId.get(n1.rows[0].id)?.asset_item_id).toBe(ipAsset.rows[0].id);
    expect(byId.get(n1.rows[0].id)?.ingest_token_hash).toBe('sha256-homelab-1');
    expect(byId.get(n2.rows[0].id)?.asset_item_id).toBe(nameAsset.rows[0].id);
    expect(byId.get(n3.rows[0].id)?.asset_item_id).toBeTruthy();

    // Every linked asset must now be flagged is_device = true
    const devices = await db.query<{ name: string; is_device: boolean; lan_ip: string | null }>(
      `select name, is_device, lan_ip from asset_items where is_device = true order by name`,
    );
    expect(devices.rows).toHaveLength(3);
    expect(devices.rows.map((d) => d.name)).toContain('Synology-NAS');
    expect(devices.rows.find((d) => d.name === 'PVE-Node-01')?.lan_ip).toBe('10.10.0.11');
  });
});
