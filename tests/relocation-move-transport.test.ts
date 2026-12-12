import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MOVER_META,
  DEFAULT_TEMP_STAY_PLAN,
  analyzeStayTimeline,
  computeMoveInventorySummary,
  computeMoverQuoteSummary,
  evaluateMoveRecommendation,
  generateDonateListText,
  generateQuoteRequestText,
  generateSellListingText,
  type MoveItemInput,
  type TempStayPlan,
} from '../src/lib/relocation-move-engine';
import {
  handOffBuyNewItemsToShopping,
  mapMoveItemCategoryToShopping,
  type BuyNewMoveItemForShopping,
} from '../src/lib/relocation-shopping-handoff';
import { isSensitiveModuleSlug } from '../src/lib/sensitive-modules';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { clearAllCachedSessions, hashPassword } from '../src/lib/auth-server';
import { SESSION_COOKIE_NAME } from '../src/lib/auth-token';
import { aggregateReminders } from '../src/lib/reminder-sources';
import { POST as loginPost } from '../app/api/auth/login/route';
import { POST as sensitivePost } from '../app/api/auth/sensitive/route';
import { POST as relocationPost } from '../app/api/relocation/route';
import {
  DELETE as moveDelete,
  GET as moveGet,
  PATCH as movePatch,
  POST as movePost,
} from '../app/api/relocation/move-transport/route';
import type { AddToShoppingInput, AddToShoppingResult } from '../src/core/shoppingIntegration';

const BASE = 'https://personal.jyotirmoyb.com';

// =============================================================================
// 1. PURE ENGINE — RECOMMENDATION RULE, VOLUME & COST TOTALS, LISTS, QUOTES
// =============================================================================

describe('Relocation Move & Transport — Recommendation Rule & Inventory Totals', () => {
  it('suggests MOVE when (replacement - resale) > (moveCost * factor) and SELL / BUY_NEW otherwise', () => {
    // Move case: replacement 45,000 - resale 15,000 = 30,000 > (4 boxes * 650 = 2,600) * 1.25 = 3,250
    const moveRec = evaluateMoveRecommendation({
      volume: 4,
      ratePerVolume: 650,
      resaleEstimate: 15_000,
      replacementCost: 45_000,
      recommendationFactor: 1.25,
      volumeUnit: 'boxes',
      fragile: true,
    });
    expect(moveRec.effectiveMoveCost).toBe(2_600);
    expect(moveRec.netReplaceCost).toBe(30_000);
    expect(moveRec.weightedMoveCost).toBe(3_250);
    expect(moveRec.shouldMove).toBe(true);
    expect(moveRec.suggestedDecision).toBe('move');
    expect(moveRec.savingsOfMoving).toBe(27_400);
    expect(moveRec.reasoning).toContain('Suggest Move');
    expect(moveRec.reasoning).toContain('Fragile handling applies');

    // Sell case: replacement 12,000 - resale 7,000 = 5,000 <= (8 boxes * 650 = 5,200) * 1.25 = 6,500
    const sellRec = evaluateMoveRecommendation({
      volume: 8,
      ratePerVolume: 650,
      resaleEstimate: 7_000,
      replacementCost: 12_000,
      recommendationFactor: 1.25,
      volumeUnit: 'boxes',
    });
    expect(sellRec.effectiveMoveCost).toBe(5_200);
    expect(sellRec.netReplaceCost).toBe(5_000);
    expect(sellRec.weightedMoveCost).toBe(6_500);
    expect(sellRec.shouldMove).toBe(false);
    expect(sellRec.suggestedDecision).toBe('sell');
    expect(sellRec.reasoning).toContain('Suggest Sell & Rebuy');

    // Buy New case (resale = 0): replacement 2,000 - 0 = 2,000 <= (4 * 650 = 2,600) * 1.25 = 3,250
    const buyNewRec = evaluateMoveRecommendation({
      volume: 4,
      ratePerVolume: 650,
      resaleEstimate: 0,
      replacementCost: 2_000,
      recommendationFactor: 1.25,
    });
    expect(buyNewRec.shouldMove).toBe(false);
    expect(buyNewRec.suggestedDecision).toBe('buy_new');
    expect(buyNewRec.reasoning).toContain('Suggest Buy New');

    // Changing recommendation factor flips borderline recommendation
    // replacement 10,000 - resale 4,000 = 6,000 vs moveCost 4,000
    const factorLow = evaluateMoveRecommendation({
      volume: 10,
      ratePerVolume: 400,
      resaleEstimate: 4_000,
      replacementCost: 10_000,
      recommendationFactor: 1.2, // weighted = 4,800 < 6,000 -> move
    });
    const factorHigh = evaluateMoveRecommendation({
      volume: 10,
      ratePerVolume: 400,
      resaleEstimate: 4_000,
      replacementCost: 10_000,
      recommendationFactor: 1.6, // weighted = 6,400 >= 6,000 -> sell
    });
    expect(factorLow.suggestedDecision).toBe('move');
    expect(factorHigh.suggestedDecision).toBe('sell');

    // moveCostOverride takes precedence over volume * ratePerVolume
    const overrideRec = evaluateMoveRecommendation({
      volume: 2,
      ratePerVolume: 500,
      moveCostOverride: 9_000,
      resaleEstimate: 2_000,
      replacementCost: 8_000,
      recommendationFactor: 1.0,
    });
    expect(overrideRec.effectiveMoveCost).toBe(9_000);
    expect(overrideRec.shouldMove).toBe(false);
    expect(overrideRec.suggestedDecision).toBe('sell');
  });

  it('computes accurate volume, move cost, sale proceeds, replacement spend, sell/donate lists, and mover quote math', () => {
    const items: MoveItemInput[] = [
      {
        name: 'MacBook Pro & Monitor',
        sourceModule: 'assets',
        category: 'Electronics',
        room: 'Study',
        quantity: 1,
        decision: 'move',
        volume: 2,
        fragile: true,
        currentValue: 180_000,
        resaleEstimate: 95_000,
        replacementCost: 210_000,
      },
      {
        name: 'Dining Table 6-Seater',
        sourceModule: 'assets',
        category: 'Furniture',
        room: 'Living Room',
        quantity: 1,
        decision: 'sell',
        volume: 12,
        fragile: false,
        currentValue: 22_000,
        resaleEstimate: 14_000,
        replacementCost: 26_000,
        notes: 'Teak wood, 2 years old',
      },
      {
        name: 'Winter Jackets',
        sourceModule: 'wardrobe',
        category: 'Outerwear',
        room: 'Bedroom',
        quantity: 3,
        decision: 'donate',
        volume: 2,
        fragile: false,
        currentValue: 4_500,
        resaleEstimate: 0,
        replacementCost: 0,
      },
      {
        name: 'Plastic Shoe Rack',
        sourceModule: 'manual',
        category: 'Furniture',
        room: 'Entry',
        quantity: 1,
        decision: 'buy_new',
        volume: 3,
        fragile: false,
        currentValue: 800,
        resaleEstimate: 300,
        replacementCost: 2_500,
      },
      {
        name: 'Homelab NAS Rack',
        sourceModule: 'assets',
        category: 'IT',
        room: 'Study',
        quantity: 1,
        decision: 'move',
        volume: 3,
        fragile: true,
        currentValue: 65_000,
        moveCostOverride: 4_000,
        resaleEstimate: 30_000,
        replacementCost: 75_000,
      },
    ];

    const summary = computeMoveInventorySummary(items, 700, 1.25, 'boxes');
    expect(summary.totalItems).toBe(5);
    expect(summary.totalVolumeAll).toBe(22);
    expect(summary.movedVolume).toBe(5);
    expect(summary.fragileMovedCount).toBe(2);
    // Move cost = (2 * 700 = 1400) + override 4000 = 5400
    expect(summary.estimatedMoveCostInr).toBe(5_400);
    // Sale proceeds = 14,000 (sell) + 300 (buy_new resale) = 14,300
    expect(summary.expectedSaleProceedsInr).toBe(14_300);
    // Replacement spend = 2,500 (buy_new)
    expect(summary.expectedReplacementSpendInr).toBe(2_500);
    // Net cash outflow = 5400 + 2500 - 14300 = -6400 (net inflow)
    expect(summary.netCashOutflowInr).toBe(-6_400);
    expect(summary.countsByDecision.move).toBe(2);
    expect(summary.countsByDecision.sell).toBe(1);
    expect(summary.countsByDecision.donate).toBe(1);
    expect(summary.countsByDecision.buy_new).toBe(1);

    const sellText = generateSellListingText(items, 'Pune', '2026-08-25');
    expect(sellText).toContain('Dining Table 6-Seater');
    expect(sellText).toContain('Pune');
    expect(sellText).toContain('2026-08-25');
    expect(sellText).toContain('14,000');
    expect(sellText).not.toContain('Winter Jackets');

    const donateText = generateDonateListText(items);
    expect(donateText).toContain('Winter Jackets (×3)');
    expect(donateText).not.toContain('Dining Table');

    const quoteReq = generateQuoteRequestText({
      planTitle: 'Pune to Bengaluru 2026',
      originCity: 'Pune',
      originState: 'Maharashtra',
      destCity: 'Bengaluru',
      destState: 'Karnataka',
      volumeUnit: 'boxes',
      movedItems: items,
      moverMeta: {
        ...DEFAULT_MOVER_META,
        originAddress: 'Baner Road, Pune',
        originFloor: '4th Floor',
        originLiftAvailable: true,
        destAddress: 'Indiranagar, Bengaluru',
        destFloor: '2nd Floor',
        destLiftAvailable: false,
        pickupDate: '2026-08-28',
        expectedDeliveryDate: '2026-09-01',
      },
    });
    expect(quoteReq).toContain('Pune, Maharashtra → Bengaluru, Karnataka');
    expect(quoteReq).toContain('MacBook Pro & Monitor');
    expect(quoteReq).toContain('No lift (stair carry required)');
    expect(quoteReq).toContain('Total ~5 boxes');

    // Quote comparison math
    const qExcluded = computeMoverQuoteSummary({
      basePrice: 35_000,
      taxes: 6_300,
      insuranceIncluded: false,
      insuranceCost: 4_500,
      advancePct: 20,
    });
    expect(qExcluded.effectiveInsuranceExtraInr).toBe(4_500);
    expect(qExcluded.totalAllInInr).toBe(45_800);
    expect(qExcluded.advanceAmountInr).toBe(9_160);
    expect(qExcluded.balanceAmountInr).toBe(36_640);

    const qIncluded = computeMoverQuoteSummary({
      basePrice: 35_000,
      taxes: 6_300,
      insuranceIncluded: true,
      insuranceCost: 4_500,
      advancePct: 25,
    });
    expect(qIncluded.effectiveInsuranceExtraInr).toBe(0);
    expect(qIncluded.totalAllInInr).toBe(41_300);
    expect(qIncluded.advanceAmountInr).toBe(10_325);
    expect(qIncluded.balanceAmountInr).toBe(30_975);
  });
});

// =============================================================================
// 2. TEMPORARY STAY TIMELINE — OVERLAP & GAP DETECTION
// =============================================================================

describe('Relocation Move & Transport — Temporary Stay Timeline Gap & Overlap Detection', () => {
  it('detects seamless alignment (0 gap, 0 overlap)', () => {
    const plan: TempStayPlan = {
      ...DEFAULT_TEMP_STAY_PLAN,
      options: [
        {
          id: 'opt-1',
          optionType: 'service_apartment',
          name: 'Indiranagar Service Suites',
          checkIn: '2026-08-25',
          checkOut: '2026-09-01',
          costPerNightInr: 3_000,
          depositInr: 5_000,
          bookingRef: 'BK-9012',
          cancellationTerms: 'Free 48h prior',
          distanceToOffice: '3.5 km',
          hasKitchen: true,
          chosen: true,
          notes: '',
        },
      ],
    };

    const analysis = analyzeStayTimeline({
      moveOutDate: '2026-08-25',
      moveInDate: '2026-09-01',
      tempStayPlan: plan,
    });
    expect(analysis.status).toBe('aligned');
    expect(analysis.tempStayNights).toBe(7);
    expect(analysis.tempStayTotalCostInr).toBe(21_000);
    expect(analysis.totalGapDays).toBe(0);
    expect(analysis.totalOverlapDays).toBe(0);
    expect(analysis.totalExtraTimelineCostInr).toBe(0);
    expect(analysis.warnings).toHaveLength(0);
  });

  it('detects gaps before & after temporary stay and calculates extra lodging cost', () => {
    const plan: TempStayPlan = {
      ...DEFAULT_TEMP_STAY_PLAN,
      options: [
        {
          id: 'opt-gap',
          optionType: 'hotel',
          name: 'Transit Hotel',
          checkIn: '2026-08-27', // 2-night gap after moveOut 2026-08-25
          checkOut: '2026-08-30', // 3-night gap before moveIn 2026-09-02
          costPerNightInr: 4_000,
          depositInr: 0,
          bookingRef: '',
          cancellationTerms: '',
          distanceToOffice: '5 km',
          hasKitchen: false,
          chosen: true,
          notes: '',
        },
      ],
    };

    const analysis = analyzeStayTimeline({
      moveOutDate: '2026-08-25',
      moveInDate: '2026-09-02',
      tempStayPlan: plan,
    });
    expect(analysis.status).toBe('gap');
    expect(analysis.totalGapDays).toBe(5);
    expect(analysis.totalOverlapDays).toBe(0);
    expect(analysis.totalExtraGapCostInr).toBe(20_000);
    expect(analysis.totalExtraTimelineCostInr).toBe(20_000);
    expect(analysis.warnings.map((w) => w.id)).toEqual(['gap-exit-to-temp', 'gap-temp-to-movein']);
  });

  it('detects overlaps with old & new home and mixed gap + overlap (both)', () => {
    const overlapPlan: TempStayPlan = {
      ...DEFAULT_TEMP_STAY_PLAN,
      oldHomeDailyHoldoverCostInr: 1_800,
      newHomeDailyRentInr: 2_000,
      options: [
        {
          id: 'opt-ov',
          optionType: 'service_apartment',
          name: 'Oakwood',
          checkIn: '2026-08-23', // 2-night overlap with moveOut 2026-08-25
          checkOut: '2026-09-04', // 3-night overlap with moveIn 2026-09-01
          costPerNightInr: 3_500,
          depositInr: 0,
          bookingRef: '',
          cancellationTerms: '',
          distanceToOffice: '2 km',
          hasKitchen: true,
          chosen: true,
          notes: '',
        },
      ],
    };

    const ov = analyzeStayTimeline({
      moveOutDate: '2026-08-25',
      moveInDate: '2026-09-01',
      tempStayPlan: overlapPlan,
    });
    expect(ov.status).toBe('overlap');
    expect(ov.totalOverlapDays).toBe(5);
    // 2 * 1,800 (oldDaily) + 3 * 3,500 (nightlyRate) = 3,600 + 10,500 = 14,100
    expect(ov.totalExtraOverlapCostInr).toBe(14_100);
    expect(ov.warnings).toHaveLength(2);
    expect(ov.warnings.every((w) => w.kind === 'overlap')).toBe(true);

    // Mixed gap + overlap -> status 'both'
    const mixedPlan: TempStayPlan = {
      ...overlapPlan,
      options: [
        {
          ...overlapPlan.options[0],
          checkIn: '2026-08-23', // 2-night overlap before moveOut 2026-08-25
          checkOut: '2026-08-29', // 3-night gap before moveIn 2026-09-01
        },
      ],
    };
    const mixed = analyzeStayTimeline({
      moveOutDate: '2026-08-25',
      moveInDate: '2026-09-01',
      tempStayPlan: mixedPlan,
    });
    expect(mixed.status).toBe('both');
    expect(mixed.totalOverlapDays).toBe(2);
    expect(mixed.totalGapDays).toBe(3);
    expect(mixed.totalExtraOverlapCostInr).toBe(3_600);
    expect(mixed.totalExtraGapCostInr).toBe(10_500);
    expect(mixed.totalExtraTimelineCostInr).toBe(14_100);
  });

  it('detects direct gap and direct overlap when no temporary stay is chosen', () => {
    const emptyPlan: TempStayPlan = {
      ...DEFAULT_TEMP_STAY_PLAN,
      oldHomeDailyHoldoverCostInr: 1_500,
      fallbackGapNightlyRateInr: 3_200,
      options: [],
    };

    const directGap = analyzeStayTimeline({
      moveOutDate: '2026-08-25',
      moveInDate: '2026-08-29',
      tempStayPlan: emptyPlan,
    });
    expect(directGap.status).toBe('gap');
    expect(directGap.totalGapDays).toBe(4);
    expect(directGap.totalExtraGapCostInr).toBe(12_800);
    expect(directGap.warnings[0]?.id).toBe('gap-direct');

    const directOverlap = analyzeStayTimeline({
      moveOutDate: '2026-09-05',
      moveInDate: '2026-09-01',
      tempStayPlan: emptyPlan,
    });
    expect(directOverlap.status).toBe('overlap');
    expect(directOverlap.totalOverlapDays).toBe(4);
    expect(directOverlap.totalExtraOverlapCostInr).toBe(6_000);
    expect(directOverlap.warnings[0]?.id).toBe('overlap-direct');
  });
});

// =============================================================================
// 3. SHOPPING HAND-OFF VIA addToShopping()
// =============================================================================

describe('Relocation Move & Transport — Buy-New Shopping Hand-Off via addToShopping()', () => {
  it('maps categories cleanly and sends only buy_new items through addToShopping()', async () => {
    expect(mapMoveItemCategoryToShopping('wardrobe', 'Formal Shirts')).toBe('Clothing');
    expect(mapMoveItemCategoryToShopping('kitchen', 'Pantry Staples')).toBe('Grocery');
    expect(mapMoveItemCategoryToShopping('assets', 'Wi-Fi Router')).toBe('Electronics');
    expect(mapMoveItemCategoryToShopping('manual', 'Study Desk')).toBe('Household');

    const capturedInputs: AddToShoppingInput[] = [];
    let callIdx = 0;
    const mockAddToShopping = vi.fn(async (input: AddToShoppingInput): Promise<AddToShoppingResult> => {
      capturedInputs.push(input);
      callIdx += 1;
      const isMerged = input.name === 'Spice Jars Set';
      return {
        kind: 'shopping-item',
        listId: 'list-reloc-1',
        listName: 'Shopping List',
        duplicateMerged: isMerged,
        item: {
          id: `shop-item-${callIdx}`,
          listId: 'list-reloc-1',
          name: input.name,
          quantity: input.quantity ?? 1,
          unit: input.unit ?? 'pcs',
          category: input.category ?? 'Household',
          priority: 'normal',
          checked: false,
          source: input.source ?? 'relocation-move',
          tags: input.tags ?? [],
          archived: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      };
    });

    const items: BuyNewMoveItemForShopping[] = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Mesh Wi-Fi 6 Router',
        category: 'Network Gear',
        sourceModule: 'assets',
        quantity: 1,
        replacementCost: 11_500,
        decision: 'buy_new',
        notes: 'For new 3BHK layout',
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Spice Jars Set',
        category: 'Kitchen Storage',
        sourceModule: 'kitchen',
        quantity: 2,
        replacementCost: 1_200,
        decision: 'buy_new',
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'MacBook Pro',
        category: 'Laptop',
        sourceModule: 'assets',
        quantity: 1,
        replacementCost: 180_000,
        decision: 'move',
      },
      {
        id: '44444444-4444-4444-8444-444444444444',
        name: 'Old Sofa',
        category: 'Furniture',
        sourceModule: 'assets',
        quantity: 1,
        replacementCost: 35_000,
        decision: 'sell',
      },
    ];

    const result = await handOffBuyNewItemsToShopping(items, {
      planTitle: 'Pune to Bengaluru',
      destCity: 'Bengaluru',
      addFn: mockAddToShopping,
    });

    expect(mockAddToShopping).toHaveBeenCalledTimes(2);
    expect(result.sentCount).toBe(1);
    expect(result.mergedCount).toBe(1);
    expect(result.skippedCount).toBe(2);
    expect(result.entries).toHaveLength(2);

    expect(capturedInputs[0]).toMatchObject({
      name: 'Mesh Wi-Fi 6 Router',
      quantity: 1,
      category: 'Electronics',
      estimatedPrice: 11_500,
      source: 'relocation-move',
      mergeDuplicate: true,
    });
    expect(capturedInputs[0].notes).toContain('Bengaluru');
    expect(capturedInputs[1]).toMatchObject({
      name: 'Spice Jars Set',
      quantity: 2,
      category: 'Grocery',
      estimatedPrice: 600,
      source: 'relocation-move',
    });
  });

  it('registers all 4 Move & Transport table slugs as Level-2 sensitive modules', () => {
    expect(isSensitiveModuleSlug('relocation-move-plans')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-move-items')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-packing-boxes')).toBe(true);
    expect(isSensitiveModuleSlug('relocation-mover-quotes')).toBe(true);
  });
});

// =============================================================================
// 4. MIGRATION 0053 IDEMPOTENCY, FTS TRIGGERS & CLEAN ROLLBACK
// =============================================================================

describe('Migration 0053_relocation_move_transport.sql — Idempotency, FTS & Rollback', () => {
  it('applies twice idempotently on PGlite, maintains FTS search vectors, and rolls back cleanly', async () => {
    const pg = new PGlite();
    const m0049 = await fs.readFile(
      path.join(process.cwd(), 'db/migrations/0049_relocation_life_events.sql'),
      'utf8',
    );
    const m0053 = await fs.readFile(
      path.join(process.cwd(), 'db/migrations/0053_relocation_move_transport.sql'),
      'utf8',
    );

    await pg.exec(m0049);
    await pg.exec(m0053);
    // Run migration 0053 a second time to verify full idempotency
    await pg.exec(m0053);

    const planRes = await pg.query<{ id: string }>(
      `insert into relocation_plans (title, origin_city, origin_state, dest_city, dest_state)
       values ('Move Test Plan', 'Pune', 'Maharashtra', 'Bengaluru', 'Karnataka')
       returning id::text`,
    );
    const planId = planRes.rows[0].id;

    await pg.query(
      `insert into relocation_move_plans (plan_id, notes)
       values ($1::uuid, 'Homelab rack shutdown planned before mover pickup')`,
      [planId],
    );
    await pg.query(
      `insert into relocation_move_items (plan_id, name, category, room, decision, volume)
       values ($1::uuid, 'Synology NAS', 'Electronics', 'Study', 'move', 2)`,
      [planId],
    );
    await pg.query(
      `insert into relocation_packing_boxes (plan_id, box_number, room, label, contents, is_open_first)
       values ($1::uuid, 1, 'Kitchen', 'Open First Essentials', 'Kettle, mugs, Wi-Fi router', true)`,
      [planId],
    );
    await pg.query(
      `insert into relocation_mover_quotes (plan_id, company, base_price, taxes)
       values ($1::uuid, 'Agarwal Packers Reliable', 38000, 6840)`,
      [planId],
    );

    const ftsPlan = await pg.query<{ id: string }>(
      `select id::text from relocation_move_plans where search_vector @@ plainto_tsquery('english', 'Homelab')`,
    );
    const ftsItem = await pg.query<{ id: string }>(
      `select id::text from relocation_move_items where search_vector @@ plainto_tsquery('english', 'Synology')`,
    );
    const ftsBox = await pg.query<{ id: string }>(
      `select id::text from relocation_packing_boxes where search_vector @@ plainto_tsquery('english', 'Kettle')`,
    );
    const ftsQuote = await pg.query<{ id: string }>(
      `select id::text from relocation_mover_quotes where search_vector @@ plainto_tsquery('english', 'Agarwal')`,
    );
    expect(ftsPlan.rows).toHaveLength(1);
    expect(ftsItem.rows).toHaveLength(1);
    expect(ftsBox.rows).toHaveLength(1);
    expect(ftsQuote.rows).toHaveLength(1);

    // Clean rollback
    await pg.exec(`
      drop trigger if exists trg_relocation_mover_quotes_tsv on relocation_mover_quotes;
      drop function if exists trg_relocation_mover_quotes_search_vector();
      drop trigger if exists trg_relocation_packing_boxes_tsv on relocation_packing_boxes;
      drop function if exists trg_relocation_packing_boxes_search_vector();
      drop trigger if exists trg_relocation_move_items_tsv on relocation_move_items;
      drop function if exists trg_relocation_move_items_search_vector();
      drop trigger if exists trg_relocation_move_plans_tsv on relocation_move_plans;
      drop function if exists trg_relocation_move_plans_search_vector();
      drop table if exists relocation_mover_quotes;
      drop table if exists relocation_packing_boxes;
      drop table if exists relocation_move_items;
      drop table if exists relocation_move_plans;
    `);
    const remaining = await pg.query<{ tablename: string }>(
      `select tablename from pg_tables
       where schemaname = 'public'
         and tablename in (
           'relocation_move_plans',
           'relocation_move_items',
           'relocation_packing_boxes',
           'relocation_mover_quotes'
         )`,
    );
    expect(remaining.rows).toHaveLength(0);
    await pg.close();
  }, 30_000);
});

// =============================================================================
// 5. LEVEL 2 API INTEGRATION, INVENTORY PULL, COST SYNC & REDACTED REMINDERS
// =============================================================================

describe('Move & Transport Level 2 API (/api/relocation/move-transport), Inventory Pull, Cost Sync & Reminders', () => {
  const origEnv = {
    SITE_PASSWORD_HASH: process.env.SITE_PASSWORD_HASH,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    SESSION_SECRET: process.env.SESSION_SECRET,
    CONFIG_ENCRYPTION_KEY: process.env.CONFIG_ENCRYPTION_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    LOGIN_FIXED_DELAY_MS: process.env.LOGIN_FIXED_DELAY_MS,
  };
  const sitePass = 'MoveSitePass!2026';
  const adminPass = 'MoveAdminPass!2026';
  const level2Code = '7731-Move-L2';

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
    process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.CONFIG_ENCRYPTION_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
    process.env.LOGIN_FIXED_DELAY_MS = '0';
    process.env.SITE_PASSWORD_HASH = await hashPassword(sitePass);
    process.env.ADMIN_PASSWORD_HASH = await hashPassword(adminPass);

    await ensureDatabaseMigrated();
    const l2Hash = await hashPassword(level2Code);
    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ('security.sensitive_unlock_hash', $1, false, 'test', now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [l2Hash],
    );
  }, 45_000);

  beforeEach(async () => {
    await executeSql('delete from ip_failures');
    await executeSql('delete from ip_blocks');
    clearAllCachedSessions();
  });

  afterAll(() => {
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  async function loginLevel1(): Promise<{ cookieHeader: string; csrfToken: string }> {
    const ip = `198.51.100.${crypto.randomInt(10, 240)}`;
    const req = new NextRequest(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE,
        'x-vercel-forwarded-for': ip,
      },
      body: JSON.stringify({ password: sitePass }),
    });
    const res = await loginPost(req);
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie')!;
    const sessionVal = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1];
    const { csrfToken } = (await res.json()) as { csrfToken: string };
    return { cookieHeader: `${SESSION_COOKIE_NAME}=${sessionVal}`, csrfToken };
  }

  async function loginLevel2(): Promise<{ cookieHeader: string; csrfToken: string }> {
    const l1 = await loginLevel1();
    const ip = `198.51.100.${crypto.randomInt(10, 240)}`;
    const req = new NextRequest(`${BASE}/api/auth/sensitive`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE,
        cookie: l1.cookieHeader,
        'x-csrf-token': l1.csrfToken,
        'x-vercel-forwarded-for': ip,
      },
      body: JSON.stringify({ code: level2Code }),
    });
    const res = await sensitivePost(req);
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') || '';
    const updatedSession = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`))?.[1];
    return {
      cookieHeader: updatedSession ? `${SESSION_COOKIE_NAME}=${updatedSession}` : l1.cookieHeader,
      csrfToken: l1.csrfToken,
    };
  }

  it('enforces Level 2 auth, CSRF, data minimisation, cross-module inventory pull, box/quote CRUD, idempotent cost sync, and redacted reminders', async () => {
    const fakePlanId = '00000000-0000-4000-8000-000000000077';

    // 1. Unauthenticated -> 401
    const unauthRes = await moveGet(
      new NextRequest(`${BASE}/api/relocation/move-transport?planId=${fakePlanId}`, { method: 'GET' }),
    );
    expect(unauthRes.status).toBe(401);

    // 2. Level 1 without Level 2 unlock -> 403
    const l1 = await loginLevel1();
    const l1Res = await moveGet(
      new NextRequest(`${BASE}/api/relocation/move-transport?planId=${fakePlanId}`, {
        method: 'GET',
        headers: { cookie: l1.cookieHeader, origin: BASE },
      }),
    );
    expect(l1Res.status).toBe(403);

    // 3. Level 2 unlocked without CSRF -> 403 on write
    const l2 = await loginLevel2();
    const noCsrfRes = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: l2.cookieHeader,
          origin: BASE,
        },
        body: JSON.stringify({ action: 'upsert_move_plan', planId: fakePlanId }),
      }),
    );
    expect(noCsrfRes.status).toBe(403);

    const headersL2 = {
      'content-type': 'application/json',
      cookie: l2.cookieHeader,
      origin: BASE,
      'x-csrf-token': l2.csrfToken,
    };

    // 4. Create a Relocation plan with anchor move_out_date & move_in_date
    const createPlanRes = await relocationPost(
      new NextRequest(`${BASE}/api/relocation`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'generate_plan',
          title: 'Pune to Bengaluru Move Test',
          origin_city: 'Pune',
          origin_state: 'Maharashtra',
          dest_city: 'Bengaluru',
          dest_state: 'Karnataka',
          scenario: { employer_change: true },
          anchors: {
            move_out_date: '2026-08-25',
            move_in_date: '2026-09-02',
          },
        }),
      }),
    );
    expect(createPlanRes.status).toBe(201);
    const createdPlanJson = (await createPlanRes.json()) as { plan: { id: string } };
    const planId = createdPlanJson.plan.id;

    // 5. Seed Assets, Wardrobe, and Kitchen records and pull them idempotently
    await executeSql(
      `insert into asset_items (name, category, purchase_price, current_value, quantity)
       values ('LG 4K OLED TV', 'Electronics', 95000, 72000, 1)`,
    );
    await executeSql(
      `insert into wardrobe_items (name, category, purchase_price)
       values ('Formal Wool Blazer', 'outerwear', 8500)`,
    );
    await executeSql(
      `insert into kitchen_items (name, category, storage_zone, quantity, unit_price)
       values ('Cast Iron Skillet', 'cookware', 'pantry', 1, 3200)`,
    );

    const pull1Res = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'pull_inventory',
          planId,
          sources: ['assets', 'wardrobe', 'kitchen'],
        }),
      }),
    );
    expect(pull1Res.status).toBe(200);
    const pull1Json = (await pull1Res.json()) as { importedCount: number; skippedCount: number };
    expect(pull1Json.importedCount).toBeGreaterThanOrEqual(3);

    // Second pull must be idempotent (0 newly imported)
    const pull2Res = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'pull_inventory',
          planId,
          sources: ['assets', 'wardrobe', 'kitchen'],
        }),
      }),
    );
    expect(pull2Res.status).toBe(200);
    const pull2Json = (await pull2Res.json()) as { importedCount: number };
    expect(pull2Json.importedCount).toBe(0);

    // 6. Reject unmasked PAN in notes (data minimisation)
    const badPiiRes = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'upsert_move_plan',
          planId,
          notes: 'Mover agent PAN ABCDE1234F attached',
        }),
      }),
    );
    expect(badPiiRes.status).toBe(400);
    const badPiiJson = (await badPiiRes.json()) as { error?: { code?: string } };
    expect(badPiiJson.error?.code).toBe('DATA_MINIMISATION_ERROR');

    // 7. Upsert full Move Plan (packing milestones, mover dates, transport, temp stay with gap, transit insurance with raw policy -> masked last 4)
    const upsertRes = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'upsert_move_plan',
          planId,
          volume_unit: 'boxes',
          rate_per_volume: 700,
          recommendation_factor: 1.25,
          packing_meta: {
            packingStartDate: '2026-08-18',
            packingCompleteTargetDate: '2026-08-24',
          },
          mover_meta: {
            originAddress: 'Baner, Pune',
            destAddress: 'Indiranagar, Bengaluru',
            surveyDate: '2026-08-15',
            pickupDate: '2026-08-25',
            expectedDeliveryDate: '2026-08-30',
            payments: [
              {
                id: 'pay-adv',
                milestone: 'Booking Advance',
                amount: 9000,
                dueDate: '2026-08-20',
                status: 'pending',
                referenceLast4: 'UTR99887766',
              },
            ],
          },
          transport_plan: {
            peopleTickets: [
              {
                id: 'tkt-1',
                travellerName: 'Self',
                mode: 'flight',
                carrier: 'IndiGo',
                bookingRefLast4: 'PNR123456',
                departDate: '2026-08-26',
                departTime: '11:00',
                arriveTime: '12:40',
                luggageAllowance: '15 kg + 7 kg',
                costInr: 5500,
                booked: true,
              },
            ],
            ownVehicle: {
              mode: 'carrier',
              vehicleLabel: 'Honda City',
              registrationLast4: 'MH12AB4321',
              dispatchDate: '2026-08-25',
              expectedArrivalDate: '2026-08-31',
              estimatedCostInr: 14000,
              actualCostInr: 14000,
            },
            pets: {
              hasPets: true,
              petNamesAndType: 'Bruno (Beagle)',
              travelMode: 'car',
              carrierName: 'PetRide India',
              carrierRulesChecked: true,
              vaccinationUpToDate: true,
              fitToFlyCertDate: '2026-08-22',
              estimatedCostInr: 6500,
              actualCostInr: 0,
            },
          },
          temp_stay_plan: {
            oldHomeDailyHoldoverCostInr: 1500,
            newHomeDailyRentInr: 1800,
            fallbackGapNightlyRateInr: 3500,
            options: [
              {
                id: 'stay-1',
                optionType: 'service_apartment',
                name: 'Domlur Suites',
                checkIn: '2026-08-26', // 1-night gap after 2026-08-25 move_out
                checkOut: '2026-08-31', // 2-night gap before 2026-09-02 move_in
                costPerNightInr: 3000,
                depositInr: 5000,
                bookingRef: 'BOOKING8899',
                cancellationTerms: '24h free',
                distanceToOffice: '4 km',
                hasKitchen: true,
                chosen: true,
              },
            ],
          },
          insurance_claims: {
            insurerName: 'HDFC ERGO',
            policyLast4: 'POL987654321',
            coverageType: 'comprehensive',
            coverageAmountInr: 500000,
            premiumInr: 4800,
            deductibleInr: 2000,
            claimWindowDays: 7,
            employerReimbursable: true,
            damageLog: [
              {
                id: 'dmg-1',
                itemOrBoxRef: 'Box #2 — TV Screen',
                description: 'Corner frame scuff during unloading',
                discoveredOn: '2026-08-30',
                claimDeadlineDate: '2026-09-05',
                estimatedLossInr: 12000,
                settledAmountInr: 0,
                status: 'submitted',
                photoVaultRefs: ['vault://photos/tv-scuff-1'],
              },
            ],
          },
        }),
      }),
    );
    expect(upsertRes.status).toBe(200);

    // 8. Create buy_new manual item, packing box, and two mover quotes (test exclusive selection)
    const createItemRes = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'create_item',
          planId,
          name: 'Work Desk Chair',
          category: 'Furniture',
          room: 'Study',
          decision: 'buy_new',
          volume: 3,
          replacement_cost: 9500,
          resale_estimate: 0,
        }),
      }),
    );
    expect(createItemRes.status).toBe(201);
    const createdItem = (await createItemRes.json()) as { id: string };

    const createBoxRes = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'create_box',
          planId,
          room: 'Study',
          label: 'Router, Chargers & Cables',
          contents: 'Fiber ONT, PoE switch, labeled Cat6 cords',
          fragile: true,
          priority: 'open_first',
          is_open_first: true,
          status: 'packed',
        }),
      }),
    );
    expect(createBoxRes.status).toBe(201);
    const createdBox = (await createBoxRes.json()) as { id: string; box_number: number };
    expect(createdBox.box_number).toBe(1);

    const q1Res = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'create_quote',
          planId,
          company: 'SafeMove India',
          base_price: 36000,
          taxes: 6480,
          insurance_included: false,
          insurance_cost: 3500,
          transit_days: 5,
          advance_pct: 20,
          selected: true,
        }),
      }),
    );
    expect(q1Res.status).toBe(201);
    const q1 = (await q1Res.json()) as { id: string };

    const q2Res = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'create_quote',
          planId,
          company: 'SwiftShift Logistics',
          base_price: 34000,
          taxes: 6120,
          insurance_included: true,
          insurance_cost: 0,
          transit_days: 4,
          advance_pct: 25,
          selected: true,
        }),
      }),
    );
    expect(q2Res.status).toBe(201);
    const q2 = (await q2Res.json()) as { id: string };

    // 9. Sync all move costs to relocation_costs twice (idempotency)
    const sync1Res = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'sync_costs_to_relocation_costs',
          planId,
          who_pays: 'employer',
          reimbursable: true,
        }),
      }),
    );
    expect(sync1Res.status).toBe(200);
    const sync1 = (await sync1Res.json()) as { syncedCount: number };
    expect(sync1.syncedCount).toBeGreaterThanOrEqual(5);

    const countBefore = await executeSql<{ cnt: string }>(
      `select count(*)::text as cnt from relocation_costs where plan_id = $1::uuid and archived_at is null`,
      [planId],
    );

    const sync2Res = await movePost(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'POST',
        headers: headersL2,
        body: JSON.stringify({
          action: 'sync_costs_to_relocation_costs',
          planId,
          who_pays: 'employer',
          reimbursable: true,
        }),
      }),
    );
    expect(sync2Res.status).toBe(200);

    const countAfter = await executeSql<{ cnt: string }>(
      `select count(*)::text as cnt from relocation_costs where plan_id = $1::uuid and archived_at is null`,
      [planId],
    );
    expect(countAfter.rows[0].cnt).toBe(countBefore.rows[0].cnt);

    // 10. GET full payload & verify minimisation, exclusive quote selection, and timeline gap warning
    const getRes = await moveGet(
      new NextRequest(`${BASE}/api/relocation/move-transport?planId=${planId}`, {
        method: 'GET',
        headers: { cookie: l2.cookieHeader, origin: BASE },
      }),
    );
    expect(getRes.status).toBe(200);
    const getData = (await getRes.json()) as {
      movePlan: {
        insurance_claims: { policyLast4: string };
        transport_plan: { ownVehicle: { registrationLast4: string } };
      };
      quotes: Array<{ id: string; selected: boolean; computed: { totalAllInInr: number } }>;
      stayTimeline: { status: string; totalGapDays: number; totalExtraGapCostInr: number };
      boxes: Array<{ id: string; is_open_first: boolean }>;
      linkedModules: { syncedCosts: Array<{ sourceKey: string }> };
    };

    expect(getData.movePlan.insurance_claims.policyLast4).toBe('XXXX-4321');
    expect(getData.movePlan.transport_plan.ownVehicle.registrationLast4).toBe('XXXX-4321');
    expect(getData.stayTimeline.status).toBe('gap');
    expect(getData.stayTimeline.totalGapDays).toBe(3);
    expect(getData.stayTimeline.totalExtraGapCostInr).toBe(9_000);
    expect(getData.boxes).toHaveLength(1);
    expect(getData.boxes[0].is_open_first).toBe(true);

    const q1State = getData.quotes.find((q) => q.id === q1.id);
    const q2State = getData.quotes.find((q) => q.id === q2.id);
    expect(q1State?.selected).toBe(false);
    expect(q2State?.selected).toBe(true);
    expect(q2State?.computed.totalAllInInr).toBe(40_120);
    expect(getData.linkedModules.syncedCosts.length).toBeGreaterThanOrEqual(5);

    // 11. Verify Relocation Move & Transport Reminders (Unlocked vs Level 2 Locked Redaction)
    const unlockedRem = await aggregateReminders({
      from: '2026-08-10',
      to: '2026-09-10',
      includeOverdue: true,
      moduleFilter: 'relocation-move',
      level2Unlocked: true,
      now: new Date('2026-08-14T00:00:00Z'),
    });
    const titlesUnlocked = unlockedRem.items.map((i) => i.title);
    expect(titlesUnlocked.some((t) => t.includes('Packing Completion Cutoff'))).toBe(true);
    expect(titlesUnlocked.some((t) => t.includes('Movers Pickup & Loading Day'))).toBe(true);
    expect(titlesUnlocked.some((t) => t.includes('Temporary Stay Check-Out'))).toBe(true);
    expect(titlesUnlocked.some((t) => t.includes('Transit Insurance Claim Deadline'))).toBe(true);
    const claimRem = unlockedRem.items.find((i) =>
      i.title.includes('Transit Insurance Claim Deadline'),
    );
    expect(claimRem?.amountOptional).toBe(12_000);

    const lockedRem = await aggregateReminders({
      from: '2026-08-10',
      to: '2026-09-10',
      includeOverdue: true,
      moduleFilter: 'relocation-move',
      level2Unlocked: false,
      now: new Date('2026-08-14T00:00:00Z'),
    });
    expect(lockedRem.items.length).toBeGreaterThanOrEqual(4);
    for (const item of lockedRem.items) {
      expect(item.locked).toBe(true);
      expect(item.title).toBe('Relocation Move & Transport reminder (Level 2 locked)');
      expect(item.amountOptional).toBeUndefined();
    }

    // 12. PATCH box status & DELETE (archive) item
    const patchBoxRes = await movePatch(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'PATCH',
        headers: headersL2,
        body: JSON.stringify({
          entity: 'box',
          id: createdBox.id,
          status: 'delivered',
        }),
      }),
    );
    expect(patchBoxRes.status).toBe(200);

    const delItemRes = await moveDelete(
      new NextRequest(`${BASE}/api/relocation/move-transport`, {
        method: 'DELETE',
        headers: headersL2,
        body: JSON.stringify({
          entity: 'item',
          id: createdItem.id,
        }),
      }),
    );
    expect(delItemRes.status).toBe(200);
  }, 45_000);
});
