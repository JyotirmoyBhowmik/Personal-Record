import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import {
  buildHomeWarrantyReport,
  buildNetworkDeviceTable,
  computeHomeWarrantyStatus,
  computeInsuranceValueReport,
  computePowerLoadSummary,
  evaluateMaintenanceDue,
  exportHomeInventoryCsv,
  getDefaultStudyMaintenanceSpecs,
  getHomeInventoryAttentionEntries,
  getItemMoveHistory,
} from '../src/modules/home-inventory/engine';
import { buildNetworkTopologyGraph } from '../src/modules/home-inventory/topology';
import {
  addPhotoToHomeItem,
  addZoneToRoom,
  applyStudyDefaultsToItem,
  completeHomeMaintenanceTask,
  createHomeItem,
  createHomeMaintenanceTask,
  createHomeWishlistItem,
  decryptNetworkSecureNote,
  encryptNetworkSecureNote,
  ensureDefaultHomeRooms,
  exportHomeInventoryJson,
  exportHomeInventoryZip,
  importHomeInventoryJson,
  importHomeInventoryZip,
  moveHomeItemToRoom,
  sendHomeWishToShopping,
  setInvoiceForHomeItem,
} from '../src/modules/home-inventory/storage';
import type { HomeItem, HomeRoom } from '../src/modules/home-inventory/types';

async function resetDb() {
  await db.settings.clear();
  await db.homeRooms.clear();
  await db.homeItems.clear();
  await db.homeMaintenanceTasks.clear();
  await db.homeMoveLogs.clear();
  await db.homeWishlists.clear();
  await db.homeAttachments.clear();
  await db.shoppingLists.clear();
  await db.shoppingItems.clear();
  await db.shoppingWishlist.clear();
}

describe('Home Inventory Module', () => {
  beforeEach(async () => {
    await resetDb();
  });

  // 1. Default rooms & Maintenance scheduling
  describe('Default Rooms & Maintenance Scheduling', () => {
    it('seeds all 7 default rooms including a non-duplicating Kitchen link', async () => {
      const rooms = await ensureDefaultHomeRooms();
      expect(rooms).toHaveLength(7);
      const names = rooms.map((r) => r.name);
      expect(names).toEqual([
        'Bedroom',
        'Study Room',
        'Drawing Room',
        'Kitchen',
        'Bathroom',
        'Balcony',
        'Storage',
      ]);
      const kitchen = rooms.find((r) => r.name === 'Kitchen');
      expect(kitchen?.type).toBe('kitchen-link');
      expect(kitchen?.linkedModuleRoute).toBe('/personal/kitchen');

      // Idempotent on second run
      const second = await ensureDefaultHomeRooms();
      expect(second).toHaveLength(7);
    });

    it('provides Study IT maintenance defaults (90d firmware, 180d UPS, 180d dust, 30d backup) and advances nextDue on completion', async () => {
      expect(getDefaultStudyMaintenanceSpecs('Router')[0].intervalDays).toBe(90);
      expect(getDefaultStudyMaintenanceSpecs('UPS')[0].intervalDays).toBe(180);
      expect(getDefaultStudyMaintenanceSpecs('Desktop').some((s) => s.intervalDays === 180)).toBe(true);
      expect(
        getDefaultStudyMaintenanceSpecs('NAS or external drive').some((s) => s.intervalDays === 30),
      ).toBe(true);

      const rooms = await ensureDefaultHomeRooms();
      const study = rooms.find((r) => r.type === 'study')!;

      const router = await createHomeItem({
        roomId: study.id,
        name: 'MikroTik RB5009',
        category: 'Network and IT',
        quantity: 1,
        condition: 'New',
        status: 'In use',
        itDetails: {
          deviceType: 'Router',
          network: { lanIp: '192.168.10.1', portMap: [] },
        },
        tags: ['core'],
      });

      const added = await applyStudyDefaultsToItem(router.id);
      expect(added).toHaveLength(2);
      expect(added.some((t) => t.intervalDays === 90)).toBe(true);
      expect(added.some((t) => t.intervalDays === 180)).toBe(true);

      // Re-applying defaults does not create duplicates
      const again = await applyStudyDefaultsToItem(router.id);
      expect(again).toHaveLength(0);

      // Create an overdue task and complete it
      const task = await createHomeMaintenanceTask({
        itemId: router.id,
        title: 'Config backup export',
        intervalDays: 30,
        nextDue: '2026-12-01',
        tags: [],
      });

      const refDate = new Date('2026-12-10T00:00:00Z');
      expect(evaluateMaintenanceDue(task, refDate).state).toBe('overdue');
      expect(evaluateMaintenanceDue(task, refDate).daysUntil).toBe(-9);

      const completed = await completeHomeMaintenanceTask(task.id, '2026-12-10', 'Exported .rsc');
      expect(completed.lastDone).toBe('2026-12-10');
      expect(completed.nextDue).toBe('2027-01-09');
      expect(completed.history).toHaveLength(1);
      expect(completed.history[0].notes).toBe('Exported .rsc');
      expect(evaluateMaintenanceDue(completed, refDate).state).toBe('upcoming');
    });
  });

  // 2. Warranty logic
  describe('Warranty Status & 60-Day Alerts', () => {
    it('classifies expiring (<=60d), active (>60d), expired (<0d), and none accurately', async () => {
      const ref = new Date('2026-12-10T00:00:00Z');
      expect(computeHomeWarrantyStatus('2026-12-25', ref)).toEqual({
        state: 'expiring',
        daysRemaining: 15,
      });
      expect(computeHomeWarrantyStatus('2027-02-08', ref)).toEqual({
        state: 'expiring',
        daysRemaining: 60,
      });
      expect(computeHomeWarrantyStatus('2027-06-01', ref).state).toBe('active');
      expect(computeHomeWarrantyStatus('2026-11-30', ref)).toEqual({
        state: 'expired',
        daysRemaining: -10,
      });
      expect(computeHomeWarrantyStatus(undefined, ref)).toEqual({
        state: 'none',
        daysRemaining: null,
      });

      const rooms = await ensureDefaultHomeRooms();
      const drawing = rooms.find((r) => r.type === 'drawing')!;

      const tv = await createHomeItem({
        roomId: drawing.id,
        name: 'LG C3 OLED 55"',
        category: 'Electronics',
        quantity: 1,
        purchasePrice: 124990,
        warrantyExpiry: '2027-01-10',
        condition: 'Good',
        status: 'In use',
        tags: [],
      });
      await setInvoiceForHomeItem(
        tv.id,
        new Blob(['%PDF-1.4 mock'], { type: 'application/pdf' }),
        'lg-oled-bill.pdf',
      );

      await createHomeItem({
        roomId: drawing.id,
        name: 'Old Soundbar',
        category: 'Electronics',
        quantity: 1,
        warrantyExpiry: '2026-12-20',
        condition: 'Fair',
        status: 'Sold',
        tags: [],
      });

      await createHomeItem({
        roomId: drawing.id,
        name: 'Floor Lamp',
        category: 'Lighting',
        quantity: 1,
        warrantyExpiry: '2026-10-01',
        condition: 'Good',
        status: 'Replace soon',
        tags: [],
      });

      const allItems = await db.homeItems.toArray();
      const report = buildHomeWarrantyReport(allItems, rooms, ref);
      expect(report.expiringSoon).toHaveLength(1);
      expect(report.expiringSoon[0].item.name).toBe('LG C3 OLED 55"');
      expect(report.expiringSoon[0].hasInvoice).toBe(true);
      expect(report.expired).toHaveLength(1);

      const attention = getHomeInventoryAttentionEntries(allItems, [], rooms, ref);
      expect(attention.some((a) => a.kind === 'warranty-expiring' && a.itemId === tv.id)).toBe(true);
      expect(attention.some((a) => a.kind === 'replace-soon')).toBe(true);
      // Sold items excluded from attention
      expect(attention.some((a) => a.itemName === 'Old Soundbar')).toBe(false);
    });
  });

  // 3. Move history
  describe('Room Move History', () => {
    it('updates room & zone atomically and logs chronological move history', async () => {
      const rooms = await ensureDefaultHomeRooms();
      const study = rooms.find((r) => r.type === 'study')!;
      const bedroom = rooms.find((r) => r.type === 'bedroom')!;

      const studyWithZone = await addZoneToRoom(study.id, 'Main Desk');
      const bedroomWithZone = await addZoneToRoom(bedroom.id, 'Side Table');
      const deskZone = studyWithZone.zones.find((z) => z.name === 'Main Desk')!;
      const sideZone = bedroomWithZone.zones.find((z) => z.name === 'Side Table')!;

      const purifier = await createHomeItem({
        roomId: study.id,
        zoneId: deskZone.id,
        name: 'Coway AirMega 150',
        category: 'Appliances',
        quantity: 1,
        condition: 'Good',
        status: 'In use',
        tags: [],
      });

      const { item: moved, log } = await moveHomeItemToRoom({
        itemId: purifier.id,
        toRoomId: bedroom.id,
        toZoneId: sideZone.id,
        notes: 'Moved for winter AQI',
      });

      expect(moved.roomId).toBe(bedroom.id);
      expect(moved.zoneId).toBe(sideZone.id);
      expect(log.fromRoomName).toBe('Study Room');
      expect(log.fromZoneName).toBe('Main Desk');
      expect(log.toRoomName).toBe('Bedroom');
      expect(log.toZoneName).toBe('Side Table');
      expect(log.notes).toBe('Moved for winter AQI');

      const allLogs = await db.homeMoveLogs.toArray();
      const history = getItemMoveHistory(allLogs, purifier.id);
      expect(history).toHaveLength(1);
      expect(history[0].id).toBe(log.id);
    });
  });

  // 4. Power load calculation
  describe('UPS & Power Strip Load Calculation', () => {
    it('sums connected device wattage against rated UPS capacity and classifies ok/warn/overload', () => {
      const base = {
        roomId: 'room-study',
        category: 'Network and IT',
        quantity: 1,
        condition: 'Good' as const,
        status: 'In use' as const,
        photoIds: [],
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      };

      const items: HomeItem[] = [
        {
          ...base,
          id: 'ups-1',
          name: 'APC BX1100C-IN UPS',
          itDetails: { deviceType: 'UPS', powerCapacityWatts: 660 },
        },
        {
          ...base,
          id: 'strip-1',
          name: 'Belkin 6-Socket Surge Strip',
          itDetails: { deviceType: 'Power strip', powerCapacityWatts: 300 },
        },
        {
          ...base,
          id: 'pc-1',
          name: 'Workstation Desktop',
          itDetails: { deviceType: 'Desktop', estimatedWatts: 350, powerSourceItemId: 'ups-1' },
        },
        {
          ...base,
          id: 'mon-1',
          name: 'Dell U2723QE Monitor',
          itDetails: { deviceType: 'Monitor', estimatedWatts: 180, powerSourceItemId: 'ups-1' },
        },
        {
          ...base,
          id: 'nas-1',
          name: 'Synology DS923+',
          itDetails: { deviceType: 'NAS or external drive', estimatedWatts: 280, powerSourceItemId: 'strip-1' },
        },
        {
          ...base,
          id: 'prn-1',
          name: 'Brother Laser Printer',
          itDetails: { deviceType: 'Printer', estimatedWatts: 120 },
        },
      ];

      const summary = computePowerLoadSummary(items);
      expect(summary.totalEstimatedWatts).toBe(930);

      const upsLoad = summary.sources.find((s) => s.source.id === 'ups-1')!;
      expect(upsLoad.totalLoadWatts).toBe(530);
      expect(upsLoad.headroomWatts).toBe(130);
      expect(upsLoad.loadPercent).toBe(80);
      expect(upsLoad.status).toBe('warn');

      const stripLoad = summary.sources.find((s) => s.source.id === 'strip-1')!;
      expect(stripLoad.totalLoadWatts).toBe(280);
      expect(stripLoad.loadPercent).toBe(93);
      expect(stripLoad.status).toBe('overload');

      expect(summary.unassignedPoweredDevices).toHaveLength(1);
      expect(summary.unassignedPoweredDevices[0].item.id).toBe('prn-1');
    });
  });

  // 5. Network table & Dagre topology diagram generation
  describe('Study Room Network Table & Topology Diagram', () => {
    it('builds sorted network device table and Dagre SVG graph with port-labeled edges', () => {
      const rooms: HomeRoom[] = [
        {
          id: 'room-study',
          name: 'Study Room',
          type: 'study',
          order: 1,
          zones: [{ id: 'z-rack', name: 'Wall Rack' }],
          tags: [],
          archived: false,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ];

      const base = {
        roomId: 'room-study',
        zoneId: 'z-rack',
        category: 'Network and IT',
        quantity: 1,
        condition: 'Good' as const,
        status: 'In use' as const,
        photoIds: [],
        tags: [],
        archived: false,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      };

      const items: HomeItem[] = [
        {
          ...base,
          id: 'dev-sw',
          name: 'UniFi USW-Lite-8-PoE',
          itDetails: {
            deviceType: 'Switch',
            macAddress: 'AA:BB:CC:00:00:02',
            network: {
              role: 'Core PoE Switch',
              lanIp: '192.168.10.2',
              vlanOrSsid: 'VLAN 10, 20',
              portMap: [
                { id: 'p1', port: 'Port 2 (PoE)', targetItemId: 'dev-ap', targetLabel: 'UniFi U6 Pro' },
                { id: 'p2', port: 'Port 5', targetLabel: 'Living Room Apple TV' },
              ],
            },
          },
        },
        {
          ...base,
          id: 'dev-rtr',
          name: 'OPNsense Firewall Router',
          itDetails: {
            deviceType: 'Router',
            macAddress: 'AA:BB:CC:00:00:01',
            network: {
              role: 'Gateway',
              lanIp: '192.168.10.1',
              firmwareVersion: '24.7',
              encryptedSecureNote: {
                v: 1,
                alg: 'AES-256-GCM',
                kdf: 'PBKDF2-SHA256',
                iter: 310000,
                salt: 'c2FsdA==',
                iv: 'aXY=',
                ciphertext: 'c2VjcmV0',
              },
              portMap: [{ id: 'p0', port: 'LAN igc1', targetItemId: 'dev-sw', targetLabel: 'UniFi USW-Lite-8-PoE' }],
            },
          },
        },
        {
          ...base,
          id: 'dev-ont',
          name: 'Airtel Nokia ONT',
          itDetails: {
            deviceType: 'Modem or ONT',
            network: {
              role: 'Bridge Mode ONT',
              lanIp: '192.168.1.1',
              portMap: [{ id: 'pm-wan', port: 'LAN1 -> WAN', targetItemId: 'dev-rtr', targetLabel: 'OPNsense Firewall Router' }],
            },
          },
        },
        {
          ...base,
          id: 'dev-ap',
          name: 'UniFi U6 Pro',
          itDetails: {
            deviceType: 'Access point',
            network: {
              role: 'Wi-Fi 6 AP',
              lanIp: '192.168.10.3',
              vlanOrSsid: 'Home-5G / IoT',
              portMap: [],
            },
          },
        },
      ];

      const table = buildNetworkDeviceTable(items, rooms);
      expect(table.map((r) => r.deviceType)).toEqual([
        'Modem or ONT',
        'Router',
        'Switch',
        'Access point',
      ]);
      expect(table[1].ip).toBe('192.168.10.1');
      expect(table[1].hasSecureNote).toBe(true);
      expect(table[1].location).toBe('Study Room · Wall Rack');

      const graph = buildNetworkTopologyGraph(items);
      // 4 internal devices + 1 external endpoint ("Living Room Apple TV")
      expect(graph.nodes).toHaveLength(5);
      expect(graph.edges).toHaveLength(4);
      expect(graph.width).toBeGreaterThan(0);
      expect(graph.height).toBeGreaterThan(0);
      for (const node of graph.nodes) {
        expect(Number.isFinite(node.x)).toBe(true);
        expect(Number.isFinite(node.y)).toBe(true);
      }
      expect(graph.edges.some((e) => e.portLabel === 'LAN1 -> WAN')).toBe(true);
      expect(graph.edges.some((e) => e.portLabel === 'Port 2 (PoE)')).toBe(true);
      expect(graph.nodes.some((n) => n.isExternal && n.label === 'Living Room Apple TV')).toBe(true);
    });
  });

  // 6. Import & export (JSON + ZIP with attachments), encrypted secure note, CSV, Shopping bridge
  describe('Encrypted Secure Notes, CSV, Shopping Bridge, and JSON/ZIP Roundtrip', () => {
    it('encrypts network secure notes, exports/imports JSON & ZIP with photos/invoices, and pushes wishlist to Shopping', async () => {
      const rooms = await ensureDefaultHomeRooms();
      const study = rooms.find((r) => r.type === 'study')!;

      const envelope = await encryptNetworkSecureNote(
        'admin / root-pass-9876 / recovery-pin-4422',
        'vault-master-key',
      );
      expect(JSON.stringify(envelope)).not.toContain('root-pass-9876');

      const item = await createHomeItem({
        roomId: study.id,
        name: 'Synology DS923+ NAS',
        category: 'Network and IT',
        brand: 'Synology',
        model: 'DS923+',
        serialNumber: 'SYN-923-XYZ',
        quantity: 1,
        purchasePrice: 62500,
        warrantyExpiry: '2028-12-01',
        condition: 'New',
        status: 'In use',
        itDetails: {
          deviceType: 'NAS or external drive',
          estimatedWatts: 45,
          network: {
            lanIp: '192.168.10.20',
            encryptedSecureNote: envelope,
            portMap: [],
          },
        },
        tags: ['storage', 'backup'],
      });

      await addPhotoToHomeItem(
        item.id,
        new Blob(['fake-jpg-bytes'], { type: 'image/jpeg' }),
        'nas.jpg',
      );
      await setInvoiceForHomeItem(
        item.id,
        new Blob(['%PDF-1.4 nas invoice'], { type: 'application/pdf' }),
        'synology-bill.pdf',
      );

      // Insurance valuation & CSV
      const allItems = await db.homeItems.toArray();
      const insurance = computeInsuranceValueReport(allItems, rooms);
      expect(insurance.totalValueInr).toBe(62500);
      expect(insurance.missingPhoto).toHaveLength(0);
      expect(insurance.missingInvoice).toHaveLength(0);

      const csv = exportHomeInventoryCsv(allItems, rooms);
      expect(csv).toContain('Synology DS923+ NAS');
      expect(csv).toContain('192.168.10.20');
      expect(csv).not.toContain('root-pass-9876');

      // Wishlist -> Shopping integration
      const wish = await createHomeWishlistItem({
        roomId: study.id,
        name: 'Cat6A Patch Cables (6 pack)',
        category: 'Network and IT',
        estimatedPrice: 1200,
        tags: ['cabling'],
      });
      await sendHomeWishToShopping(wish.id);
      const shopItems = await db.shoppingItems.toArray();
      expect(shopItems.some((s) => s.name === 'Cat6A Patch Cables (6 pack)' && s.source === 'home-wishlist')).toBe(
        true,
      );

      // JSON export/import roundtrip
      const jsonRaw = await exportHomeInventoryJson();
      expect(jsonRaw).not.toContain('root-pass-9876');

      await resetDb();
      const jsonSummary = await importHomeInventoryJson(jsonRaw);
      expect(jsonSummary.rooms).toBe(7);
      expect(jsonSummary.items).toBe(1);
      expect(jsonSummary.wishlists).toBe(1);

      const restoredFromJson = await db.homeItems.get(item.id);
      expect(restoredFromJson?.itDetails?.network?.encryptedSecureNote).toBeDefined();
      const decrypted = await decryptNetworkSecureNote(
        restoredFromJson!.itDetails!.network!.encryptedSecureNote!,
        'vault-master-key',
      );
      expect(decrypted).toBe('admin / root-pass-9876 / recovery-pin-4422');
      await expect(
        decryptNetworkSecureNote(
          restoredFromJson!.itDetails!.network!.encryptedSecureNote!,
          'wrong-passphrase',
        ),
      ).rejects.toThrow();

      // Re-attach blobs and test full ZIP export/import roundtrip
      await addPhotoToHomeItem(
        item.id,
        new Blob(['fake-jpg-bytes-2'], { type: 'image/jpeg' }),
        'nas2.jpg',
      );
      await setInvoiceForHomeItem(
        item.id,
        new Blob(['%PDF-1.4 nas invoice 2'], { type: 'application/pdf' }),
        'synology-bill-2.pdf',
      );

      const zipBlob = await exportHomeInventoryZip();
      expect(zipBlob.size).toBeGreaterThan(100);

      await resetDb();
      const zipSummary = await importHomeInventoryZip(zipBlob);
      expect(zipSummary.rooms).toBe(7);
      expect(zipSummary.items).toBe(1);
      expect(zipSummary.attachments).toBe(2);

      const restoredAttachments = await db.homeAttachments.toArray();
      expect(restoredAttachments).toHaveLength(2);
      expect(restoredAttachments.some((a) => a.kind === 'photo')).toBe(true);
      expect(restoredAttachments.some((a) => a.kind === 'invoice')).toBe(true);
    });
  });
});
