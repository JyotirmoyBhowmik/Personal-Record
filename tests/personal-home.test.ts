import { beforeAll, describe, expect, it } from 'vitest';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import {
  createOrUpsertModuleRecordServer,
  getModuleRecordServer,
} from '../src/db/repository-server';
import {
  buildHomeMaintenanceCsvRows,
  computeMaintenanceCostStats,
  computeNextServiceDueDate,
  evaluateMaintenanceTaskState,
  parseHomeMaintenanceCsvRow,
  recordServiceCompletion,
  type HomeMaintenanceRecord,
} from '../src/lib/engines/homeMaintenanceEngine';
import {
  mapItemToPgPayload,
  mapMaintenanceTaskToPgPayload,
  mapPgRowToItem,
  mapPgRowToMaintenanceTask,
  mapPgRowToRoom,
  mapPgRowToWishlist,
  mapRoomToPgPayload,
  mapWishlistToPgPayload,
} from '../src/modules/home-inventory/postgresSync';
import type { HomeItem, HomeMaintenanceTask, HomeRoom, HomeWishlistItem } from '../src/modules/home-inventory/types';
import { runDailyAlertScanAndDigest, setMockOutboxTransport } from '../src/lib/outbox-worker';

describe('Personal Group 2: Home — Maintenance Engine', () => {
  it('computes recurring next due dates, overdue/warranty states, and service completion history', () => {
    expect(computeNextServiceDueDate('2026-06-01', 90)).toBe('2026-08-30');

    const nowMs = new Date('2026-12-10T10:00:00Z').getTime();
    const task: HomeMaintenanceRecord = {
      id: 't1',
      title: 'Kent RO Filter AMC',
      category: 'Kitchen',
      vendorName: 'Kent Care',
      vendorPhone: '+91 98110 22334',
      frequencyDays: 180,
      lastCompletedDate: '2026-06-01',
      nextDueDate: '2026-12-01',
      warrantyExpiryDate: '2027-01-10',
      estimatedCost: 2200,
      priority: 'high',
      status: 'scheduled',
      serviceHistory: [],
    };

    const evalState = evaluateMaintenanceTaskState(task, nowMs);
    expect(evalState.effectiveStatus).toBe('overdue');
    expect(evalState.daysUntilDue).toBeLessThan(0);
    expect(evalState.warrantyState).toBe('expiring');
    expect(evalState.warrantyDaysLeft).toBeGreaterThan(0);

    const completion = recordServiceCompletion(task, {
      date: '2026-12-10',
      costInr: 2450,
      vendorName: 'Kent Care',
      partsReplaced: 'Sediment + UF Membrane',
      notes: 'TDS 48 ppm',
    });

    expect(completion.lastCompletedDate).toBe('2026-12-10');
    expect(completion.nextDueDate).toBe('2027-06-08');
    expect(completion.status).toBe('scheduled');
    expect(completion.estimatedCost).toBe(2450);
    expect(completion.serviceHistory.length).toBe(1);
    expect(completion.serviceHistory[0].partsReplaced).toBe('Sediment + UF Membrane');
  });

  it('aggregates INR service spend, upcoming quarter budget, vendor directory, and CSV round-trip', () => {
    const nowMs = new Date('2026-12-10T10:00:00Z').getTime();
    const tasks: HomeMaintenanceRecord[] = [
      {
        id: 't1',
        title: 'Daikin Split AC',
        category: 'HVAC',
        vendorName: 'Urban Company',
        vendorPhone: '+91 98201 44556',
        frequencyDays: 180,
        nextDueDate: '2026-12-20',
        warrantyExpiryDate: '2026-12-25',
        estimatedCost: 1100,
        priority: 'medium',
        status: 'scheduled',
        serviceHistory: [
          { id: 'h1', date: '2026-06-15', costInr: 950, vendorName: 'Urban Company' },
          { id: 'h2', date: '2025-12-01', costInr: 850, vendorName: 'Urban Company' },
        ],
      },
    ];

    const stats = computeMaintenanceCostStats(tasks, nowMs);
    expect(stats.dueSoonCount).toBe(1);
    expect(stats.expiringWarrantyCount).toBe(1);
    expect(stats.totalSpentYtdInr).toBe(950);
    expect(stats.totalSpentAllTimeInr).toBe(1800);
    expect(stats.upcomingQuarterEstimateInr).toBe(1100);
    expect(stats.vendors[0].vendorName).toBe('Urban Company');
    expect(stats.vendors[0].totalSpentInr).toBe(1800);

    const csvRows = buildHomeMaintenanceCsvRows(tasks);
    const reparsed = parseHomeMaintenanceCsvRow(
      Object.fromEntries(Object.entries(csvRows[0]).map(([k, v]) => [k, String(v)])),
    );
    expect(reparsed?.title).toBe('Daikin Split AC');
    expect(reparsed?.estimatedCost).toBe(1100);
    expect(reparsed?.warrantyExpiryDate).toBe('2026-12-25');
  });
});

describe('Personal Group 2: Home — Inventory Postgres Sync Mapping', () => {
  it('round-trips HomeRoom, HomeItem (with IT & encrypted note envelope), Wishlist, and Task cleanly', () => {
    const room: HomeRoom = {
      id: 'room-study',
      name: 'Study / Office',
      type: 'study',
      floor: 'First',
      order: 1,
      zones: [{ id: 'z-desk', name: 'Main Desk' }],
      notes: 'Networking rack',
      tags: ['office'],
      archived: false,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    const roundRoom = mapPgRowToRoom(mapRoomToPgPayload(room));
    expect(roundRoom.id).toBe('room-study');
    expect(roundRoom.zones[0].name).toBe('Main Desk');

    const item: HomeItem = {
      id: 'item-router-1',
      roomId: 'room-study',
      zoneId: 'z-desk',
      name: 'MikroTik RB5009',
      category: 'Network and IT',
      brand: 'MikroTik',
      model: 'RB5009UG+S+IN',
      quantity: 1,
      condition: 'New',
      purchasePrice: 22500,
      warrantyExpiry: '2027-08-01',
      photoIds: [],
      status: 'In use',
      itDetails: {
        deviceType: 'Router',
        estimatedWatts: 20,
        network: {
          lanIp: '192.168.88.1',
          portMap: [],
          encryptedSecureNote: {
            v: 1,
            alg: 'AES-256-GCM',
            kdf: 'PBKDF2-SHA256',
            iter: 310000,
            salt: 'c2FsdA==',
            iv: 'aXY=',
            ciphertext: 'Y2lwaGVy',
          },
        },
      },
      tags: ['router'],
      archived: false,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    const pgItem = mapItemToPgPayload(item);
    expect(pgItem.conditionStatus).toBe('excellent');
    const roundItem = mapPgRowToItem(pgItem);
    expect(roundItem.id).toBe('item-router-1');
    expect(roundItem.roomId).toBe('room-study');
    expect(roundItem.itDetails?.network?.lanIp).toBe('192.168.88.1');
    expect(roundItem.itDetails?.network?.encryptedSecureNote?.ciphertext).toBe('Y2lwaGVy');

    const wish: HomeWishlistItem = {
      id: 'wish-ups',
      roomId: 'room-study',
      name: 'APC 1100VA UPS',
      category: 'Network and IT',
      estimatedPrice: 6800,
      tags: ['power'],
      archived: false,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    const roundWish = mapPgRowToWishlist(mapWishlistToPgPayload(wish));
    expect(roundWish.id).toBe('wish-ups');
    expect(roundWish.estimatedPrice).toBe(6800);

    const task: HomeMaintenanceTask = {
      id: 'mt-ups-test',
      itemId: 'item-router-1',
      title: 'Firmware update check',
      intervalDays: 90,
      nextDue: '2027-03-01',
      history: [{ date: '2026-12-01', notes: 'Upgraded RouterOS 7.16' }],
      tags: ['study-it'],
      archived: false,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };
    const roundTask = mapPgRowToMaintenanceTask(mapMaintenanceTaskToPgPayload(task));
    expect(roundTask?.id).toBe('mt-ups-test');
    expect(roundTask?.itemId).toBe('item-router-1');
    expect(roundTask?.history.length).toBe(1);
  });
});

describe('Personal Group 2: Home — Postgres Persistence & Outbox Reminders', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
    setMockOutboxTransport({
      async sendEmail() {
        return { messageId: 'mock-home-email' };
      },
      async sendTelegram() {
        return { messageId: 'mock-home-tg' };
      },
    });
  });

  it('persists rooms, items, and maintenance schedules with migration 0015 columns and triggers daily alerts', async () => {
    const room = await createOrUpsertModuleRecordServer('home-rooms', {
      name: 'Living Room Test',
      floorLevel: 'Ground',
      roomType: 'drawing',
      sortOrder: 1,
      meta: { zones: [{ id: 'z1', name: 'TV Wall' }] },
      tags: ['home-test'],
    });

    const item = await createOrUpsertModuleRecordServer('home-items', {
      roomId: String(room.id),
      name: 'LG OLED 55 TV',
      category: 'Electronics',
      brand: 'LG',
      purchasePrice: 115000,
      warrantyExpiryDate: '2026-12-18', // 8 days away
      quantity: 1,
      conditionStatus: 'excellent',
      isWishlist: false,
      meta: { legacyId: 'lg-oled-55' },
    });

    const maint = await createOrUpsertModuleRecordServer('home-maintenance', {
      roomId: String(room.id),
      itemId: String(item.id),
      title: 'Daikin Living Room AC Service',
      category: 'HVAC',
      vendorName: 'Daikin Authorized',
      vendorPhone: '+91 98201 11223',
      frequencyDays: 180,
      lastCompletedDate: '2026-06-01',
      nextDueDate: '2026-12-08', // overdue at 2026-12-10
      warrantyExpiryDate: '2026-12-20', // expiring within 10d
      estimatedCost: 1200,
      priority: 'high',
      status: 'scheduled',
      notes: 'Clean indoor filters and drain line',
      serviceHistory: [{ id: 'h1', date: '2026-06-01', costInr: 1150 }],
      meta: { roomName: 'Living Room Test' },
    });

    const fetchedRoom = await getModuleRecordServer('home-rooms', String(room.id));
    expect((fetchedRoom?.meta as { zones?: unknown[] })?.zones?.length).toBe(1);

    const fetchedMaint = await getModuleRecordServer('home-maintenance', String(maint.id));
    const rawWarranty = fetchedMaint?.warrantyExpiryDate;
    const formattedWarranty =
      rawWarranty instanceof Date ? rawWarranty.toISOString().slice(0, 10) : String(rawWarranty).slice(0, 10);
    expect(formattedWarranty).toBe('2026-12-20');
    expect(fetchedMaint?.notes).toContain('drain line');

    const digest = await runDailyAlertScanAndDigest({
      nowMs: new Date('2026-12-10T08:00:00Z').getTime(),
    });
    const categories = digest.alerts.map((a) => a.category);
    expect(categories).toContain('Warranty Expiry');
    expect(categories).toContain('Warranty / AMC Expiry');
    expect(categories).toContain('Maintenance Due');

    // Cleanup test rows
    await executeSql(`delete from asset_maintenance_tasks where id = $1::uuid`, [maint.id]);
    await executeSql(`delete from asset_items where id = $1::uuid`, [item.id]);
    await executeSql(`delete from home_rooms where id = $1::uuid`, [room.id]);
  });
});
