import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearOfflineSyncQueueOnLogout,
  enqueueOfflineWrite,
  evaluateConflictPolicy,
  flushOfflineWriteQueue,
  isOfflineWriteAllowed,
  listOfflineConflicts,
  listOfflineQueue,
  resolveOfflineConflict,
} from '../src/lib/offline-sync';

describe('Enhancement 7 — Offline & Sync (Non-Sensitive Queue, Conflict Policy, Logout Wipe)', () => {
  beforeEach(async () => {
    await clearOfflineSyncQueueOnLogout();
  });

  it('evaluates last-write-wins vs field-level conflict accurately', () => {
    const baseServer = {
      id: 'rec-1',
      name: 'Milk',
      quantity: 2,
      updatedAt: '2026-05-01T10:00:00.000Z',
    };

    // Server unchanged since client read -> no conflict (safe update)
    const noConflictSame = evaluateConflictPolicy({
      serverRecord: baseServer,
      clientPayload: { name: 'Milk', quantity: 3 },
      expectedUpdatedAt: '2026-05-01T10:00:00.000Z',
    });
    expect(noConflictSame.conflict).toBe(false);
    expect(noConflictSame.conflictedFields).toEqual([]);

    // Server changed AFTER client's expectedUpdatedAt with different value -> conflict
    const conflictResult = evaluateConflictPolicy({
      serverRecord: { ...baseServer, quantity: 5, updatedAt: '2026-05-01T10:05:00.000Z' },
      clientPayload: { name: 'Milk', quantity: 3 },
      expectedUpdatedAt: '2026-05-01T10:00:00.000Z',
    });
    expect(conflictResult.conflict).toBe(true);
    expect(conflictResult.conflictedFields).toEqual(['quantity']);

    // Server timestamp moved forward, but modified fields match identically -> no conflict
    const identicalAfterMove = evaluateConflictPolicy({
      serverRecord: { ...baseServer, quantity: 3, updatedAt: '2026-05-01T10:05:00.000Z' },
      clientPayload: { quantity: 3 },
      expectedUpdatedAt: '2026-05-01T10:00:00.000Z',
    });
    expect(identicalAfterMove.conflict).toBe(false);
  });

  it('strictly refuses offline write queueing for sensitive (Level 2) modules and allows non-sensitive modules', async () => {
    // Sensitive modules MUST be rejected
    for (const sensitiveSlug of ['vault', 'document-vault', 'insurance', 'health', 'business-expenses', 'risk-compliance']) {
      expect(isOfflineWriteAllowed(sensitiveSlug)).toBe(false);
      await expect(
        enqueueOfflineWrite({
          moduleSlug: sensitiveSlug,
          recordId: 'sec-1',
          method: 'POST',
          endpoint: `/api/${sensitiveSlug}`,
          payload: { title: 'Top secret' },
        }),
      ).rejects.toThrow(/Offline writes are disabled for sensitive module/i);
    }

    // Non-sensitive modules are allowed
    for (const nonSensitiveSlug of ['kitchen', 'bills', 'shopping', 'work-journal', 'wardrobe']) {
      expect(isOfflineWriteAllowed(nonSensitiveSlug)).toBe(true);
    }

    const queued = await enqueueOfflineWrite({
      moduleSlug: 'kitchen',
      recordId: 'kit-1',
      method: 'POST',
      endpoint: '/api/kitchen',
      payload: { name: 'Basmati Rice', quantity: 5 },
    });
    expect(queued.moduleSlug).toBe('kitchen');
    expect(queued.status).toBe('pending');

    const queue = await listOfflineQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].recordId).toBe('kit-1');
  });

  it('replays non-sensitive writes FIFO on reconnect, captures 409 conflicts, resolves them, and wipes cleanly on logout', async () => {
    await enqueueOfflineWrite({
      moduleSlug: 'kitchen',
      recordId: 'kit-create-1',
      method: 'POST',
      endpoint: '/api/kitchen',
      payload: { name: 'Dal' },
    });

    await enqueueOfflineWrite({
      moduleSlug: 'bills',
      recordId: 'bill-patch-2',
      method: 'PATCH',
      endpoint: '/api/bills/bill-patch-2',
      payload: { amountInr: 1450, vendor: 'ACT Fibernet' },
      expectedUpdatedAt: '2026-05-01T08:00:00.000Z',
    });

    const seenEndpoints: string[] = [];
    const seenHeaders: Record<string, string>[] = [];

    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      seenEndpoints.push(url);
      seenHeaders.push((init?.headers as Record<string, string>) ?? {});

      if (url === '/api/kitchen') {
        return new Response(JSON.stringify({ ok: true, data: { id: 'kit-create-1', name: 'Dal' } }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === '/api/bills/bill-patch-2') {
        return new Response(
          JSON.stringify({
            ok: false,
            code: 'SYNC_CONFLICT',
            serverRecord: {
              id: 'bill-patch-2',
              amountInr: 1599,
              vendor: 'ACT Fibernet',
              updatedAt: '2026-05-01T09:00:00.000Z',
            },
            conflictedFields: ['amountInr'],
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    };

    const result = await flushOfflineWriteQueue(mockFetch);
    expect(result.synced).toBe(1);
    expect(result.conflicts).toBe(1);
    expect(result.remaining).toBe(0);
    expect(seenEndpoints).toEqual(['/api/kitchen', '/api/bills/bill-patch-2']);
    expect(seenHeaders[1]['X-Expected-Updated-At']).toBe('2026-05-01T08:00:00.000Z');

    const conflicts = await listOfflineConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].conflictedFields).toEqual(['amountInr']);

    // Resolve via merge -> sends X-Conflict-Resolution: force_client
    let capturedForceHeader = '';
    let capturedMergedBody: Record<string, unknown> | null = null;
    const resolveRes = await resolveOfflineConflict(
      conflicts[0].id,
      'merge',
      { amountInr: 1500, vendor: 'ACT Fibernet' },
      async (_url, init) => {
        const hdrs = (init?.headers as Record<string, string>) ?? {};
        capturedForceHeader = hdrs['X-Conflict-Resolution'] ?? '';
        capturedMergedBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    );

    expect(resolveRes.ok).toBe(true);
    expect(capturedForceHeader).toBe('force_client');
    expect(capturedMergedBody).toEqual({ amountInr: 1500, vendor: 'ACT Fibernet' });
    expect(await listOfflineConflicts()).toHaveLength(0);

    // Enqueue one more and confirm logout wipes everything
    await enqueueOfflineWrite({
      moduleSlug: 'wardrobe',
      recordId: 'w-1',
      method: 'POST',
      endpoint: '/api/wardrobe',
      payload: { name: 'Linen Shirt' },
    });
    expect(await listOfflineQueue()).toHaveLength(1);

    await clearOfflineSyncQueueOnLogout();
    expect(await listOfflineQueue()).toHaveLength(0);
    expect(await listOfflineConflicts()).toHaveLength(0);
  });
});
