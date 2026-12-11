import { describe, expect, it } from 'vitest';
import {
  GlobalSearchEngine,
  buildIndexedDocuments,
  getHighlightSegments,
} from '../src/core/search';

describe('Global Search Engine (MiniSearch)', () => {
  const snapshot = {
    moduleStates: [
      {
        moduleId: 'home-maintenance',
        data: [
          {
            id: 'ac-living',
            name: 'Mitsubishi Heavy Inverter AC',
            category: 'HVAC',
            vendorName: 'Sharma Cooling Services',
            notes: 'Filter cleaned before monsoon',
            warrantyUntil: '2027-06-01',
          },
        ],
      },
      {
        moduleId: 'subscriptions',
        data: [
          {
            id: 'sub-fiber',
            name: 'Airtel Xstream Fiber',
            amount: 1179,
            cycle: 'Monthly',
            paymentMethod: 'UPI AutoPay',
            nextBillingDate: '2026-12-18',
          },
        ],
      },
      {
        moduleId: 'homelab-dashboard',
        data: [
          {
            id: 'node-pve',
            name: 'pve-node-01',
            role: 'Proxmox Hypervisor',
            address: '10.10.20.5',
            vlan: 'VLAN 20',
            status: 'Up',
            notes: 'Hosts Pi-hole and WireGuard',
          },
        ],
      },
    ],
    vaultItems: [
      {
        id: 'vault-pass-1',
        title: 'Indian Passport Renewal',
        category: 'Passport' as const,
        expiryDate: '2027-01-15',
        reminderDays: 60,
        envelope: {
          v: 1 as const,
          alg: 'AES-256-GCM' as const,
          kdf: 'PBKDF2-SHA256' as const,
          iter: 210000,
          salt: 'abc',
          iv: 'def',
          ciphertext: 'ghi',
        },
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    wardrobe: {
      items: [
        {
          id: 'w-kurta-1',
          name: 'Chanderi Silk Kurta',
          category: 'Kurta',
          colorName: 'Mustard',
          colorHex: '#D97706',
          brand: 'Manyavar',
          season: 'All' as const,
          occasions: ['Festive' as const, 'Wedding' as const],
          careInstructions: {
            wash: 'Dry clean only',
            dryClean: true,
            ironTemp: 'Low' as const,
            notes: '',
          },
          status: 'In use' as const,
          location: 'Guest Bedroom Almirah',
          wearCount: 2,
          lastWornAt: '2026-11-01T00:00:00.000Z',
          lastDryCleanedAt: null,
          tags: ['diwali', 'ethnic'],
          archived: false,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
      outfits: [],
    },
    kitchen: {
      items: [
        {
          id: 'k-spice-1',
          type: 'consumable' as const,
          name: 'Kashmiri Red Chilli Powder',
          category: 'Spices and masala',
          unit: 'g',
          currentQuantity: 150,
          baselineQuantity: 150,
          minimumQuantity: 50,
          typicalPurchaseQuantity: 200,
          storageLocation: 'shelf' as const,
          brand: 'Everest',
          preferredShop: 'DMart',
          perishable: false,
          tags: ['tadka', 'masala'],
          archived: false,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-11-01T00:00:00.000Z',
        },
      ],
      recipes: [],
    },
    personalThings: {
      things: [
        {
          id: 'pt-earbuds-1',
          name: 'Sennheiser Momentum 4',
          category: 'Gadgets',
          brand: 'Sennheiser',
          model: 'M4AEBT',
          currentLocation: 'Study drawer 2',
          condition: 'Good' as const,
          status: 'In use' as const,
          carryItem: true,
          serialSensitive: true,
          encryptedSerial: {
            v: 1 as const,
            alg: 'AES-256-GCM' as const,
            kdf: 'PBKDF2-SHA256' as const,
            iter: 310000 as const,
            salt: 'c2FsdA==',
            iv: 'aXY=',
            ciphertext: 'c2VubmhlaXNlci1zZWNyZXQ=',
          },
          photoIds: [],
          maintenanceTasks: [],
          maintenanceLogs: [],
          tags: ['audio', 'commute'],
          archived: false,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      lends: [],
      checklists: [],
    },
    homeInventory: {
      rooms: [
        {
          id: 'room-study',
          name: 'Study Room',
          type: 'study' as const,
          order: 1,
          zones: [{ id: 'z-rack', name: 'Wall Rack' }],
          tags: [],
          archived: false,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      items: [
        {
          id: 'hi-nas-1',
          roomId: 'room-study',
          zoneId: 'z-rack',
          name: 'Synology DS923+ NAS',
          category: 'Network and IT',
          brand: 'Synology',
          model: 'DS923+',
          quantity: 1,
          condition: 'New' as const,
          status: 'In use' as const,
          photoIds: [],
          itDetails: {
            deviceType: 'NAS or external drive' as const,
            computer: { hostname: 'homelab-nas' },
            network: {
              lanIp: '192.168.50.20',
              encryptedSecureNote: {
                v: 1 as const,
                alg: 'AES-256-GCM' as const,
                kdf: 'PBKDF2-SHA256' as const,
                iter: 310000 as const,
                salt: 'c2FsdA==',
                iv: 'aXY=',
                ciphertext: 'c3lub2xvZ3ktc2VjcmV0',
              },
              portMap: [],
            },
          },
          tags: ['raid', 'homelab'],
          archived: false,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      wishlists: [],
    },
  };

  const docs = buildIndexedDocuments(snapshot);
  const engine = new GlobalSearchEngine(docs);

  it('finds stored records across modules via searchableFields and groups by module', () => {
    const res = engine.search('Mitsubishi');
    expect(res.totalHits).toBeGreaterThan(0);
    const group = res.groups.find((g) => g.moduleId === 'home-maintenance');
    expect(group).toBeDefined();
    expect(group?.hits[0].kind).toBe('record');
    expect(group?.hits[0].route).toBe('/personal/home-things/assets-items?tab=maintenance&record=ac-living');
  });

  it('indexes Document Vault metadata without exposing ciphertext', () => {
    const res = engine.search('Indian Passport');
    const vaultGroup = res.groups.find((g) => g.moduleId === 'document-vault');
    expect(vaultGroup).toBeDefined();
    expect(vaultGroup?.hits[0].recordId).toBe('vault-pass-1');

    const cipherRes = engine.search('ciphertext');
    expect(cipherRes.groups.find((g) => g.moduleId === 'document-vault')).toBeUndefined();
  });

  it('returns matching Quick Add actions for command palette queries', () => {
    const res = engine.search('Add Note', { includeActions: true });
    expect(res.actions.some((a) => a.moduleId === 'notes-vault')).toBe(true);
  });

  it('returns empty output for blank queries', () => {
    const res = engine.search('   ');
    expect(res.totalHits).toBe(0);
    expect(res.groups).toEqual([]);
  });

  it('splits text into safe highlight segments without HTML injection', () => {
    const segments = getHighlightSegments('Airtel Xstream Fiber <script>', ['xstream', 'fiber']);
    expect(segments.some((s) => s.match && s.text.toLowerCase() === 'xstream')).toBe(true);
    expect(segments.some((s) => s.match && s.text.toLowerCase() === 'fiber')).toBe(true);
    expect(segments.map((s) => s.text).join('')).toBe('Airtel Xstream Fiber <script>');
  });

  it('finds Wardrobe items by brand, colour, location, and tags', () => {
    for (const q of ['Manyavar', 'Mustard', 'Almirah', 'diwali']) {
      const res = engine.search(q);
      const group = res.groups.find((g) => g.moduleId === 'wardrobe');
      expect(group).toBeDefined();
      expect(group?.hits[0].recordId).toBe('w-kurta-1');
      expect(group?.hits[0].route).toBe('/personal/home-things/wardrobe?record=w-kurta-1');
    }
  });

  it('finds Kitchen items by name, brand, shop, and tags', () => {
    for (const q of ['Kashmiri', 'Everest', 'DMart', 'tadka']) {
      const res = engine.search(q);
      const group = res.groups.find((g) => g.moduleId === 'kitchen');
      expect(group).toBeDefined();
      expect(group?.hits[0].recordId).toBe('k-spice-1');
      expect(group?.hits[0].route).toBe('/personal/kitchen-food/kitchen?tab=pantry&record=k-spice-1');
    }
  });

  it('finds Personal Things by name, brand, location, and tags without indexing encrypted serial ciphertext', () => {
    for (const q of ['Momentum', 'Sennheiser', 'Study drawer 2', 'commute']) {
      const res = engine.search(q);
      const group = res.groups.find((g) => g.moduleId === 'personal-things');
      expect(group).toBeDefined();
      expect(group?.hits[0].recordId).toBe('pt-earbuds-1');
      expect(group?.hits[0].route).toBe('/personal/home-things/assets-items?tab=categories&record=pt-earbuds-1');
    }

    const secretHit = engine.search('c2VubmhlaXNlci1zZWNyZXQ=');
    expect(secretHit.groups.find((g) => g.moduleId === 'personal-things')).toBeUndefined();
  });

  it('finds Home Inventory items by name, room, LAN IP, hostname, and tags without indexing encrypted secure notes', () => {
    for (const q of ['Synology', 'Wall Rack', '192.168.50.20', 'homelab-nas', 'raid']) {
      const res = engine.search(q);
      const group = res.groups.find((g) => g.moduleId === 'home-inventory');
      expect(group).toBeDefined();
      expect(group?.hits[0].recordId).toBe('hi-nas-1');
      expect(group?.hits[0].route).toBe('/personal/home-things/assets-items?tab=rooms&record=hi-nas-1');
    }

    const secretHit = engine.search('c3lub2xvZ3ktc2VjcmV0');
    expect(secretHit.groups.find((g) => g.moduleId === 'home-inventory')).toBeUndefined();
  });
});
