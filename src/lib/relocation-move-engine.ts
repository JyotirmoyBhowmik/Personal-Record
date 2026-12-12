/**
 * Pure Decimal.js domain engine for Life Events -> Relocation -> Move & Transport (Level 2, India-only).
 *
 * Covers:
 *  1. Move, Sell, or Buy New recommendation rule & volume/cost summaries
 *  2. Copyable Sell listing text & Donate list generators
 *  3. IT & Network gear plan defaults & normalizer (linked to Homelab & IPAM)
 *  4. Packing metadata, carry-myself checklist, and box helpers
 *  5. Mover quote request generator, quote math, checklist & payment tracker
 *  6. Transport plan (People + travel-day timeline, Own Vehicle, Pets)
 *  7. Temporary stay options & timeline gap/overlap detector with explicit extra cost
 *  8. Transit insurance & damage claim log with data minimisation (last-4 policy digits)
 */

import Decimal from 'decimal.js';
import { minimiseIdToLast4 } from './relocation-engine';

Decimal.set({ precision: 24, rounding: Decimal.ROUND_HALF_UP });

function D(val: number | string | Decimal | null | undefined): Decimal {
  if (val instanceof Decimal) return val;
  if (val === null || val === undefined || val === '') return new Decimal(0);
  try {
    const parsed = new Decimal(val);
    return parsed.isFinite() ? parsed : new Decimal(0);
  } catch {
    return new Decimal(0);
  }
}

function nonNeg(val: number | string | Decimal | null | undefined): Decimal {
  const d = D(val);
  return d.isNegative() ? new Decimal(0) : d;
}

function toIsoDateOrNull(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00Z`).getTime();
  const b = new Date(`${toIso}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function formatInrPlain(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

// =============================================================================
// 1. MOVE, SELL, OR BUY NEW — RECOMMENDATION RULE & SUMMARIES
// =============================================================================

export type MoveVolumeUnit = 'boxes' | 'cft';
export type MoveItemSourceModule = 'assets' | 'wardrobe' | 'kitchen' | 'manual';
export type MoveItemDecision = 'move' | 'sell' | 'donate' | 'store' | 'discard' | 'buy_new';

export interface MoveItemInput {
  id?: string;
  name: string;
  sourceModule?: MoveItemSourceModule;
  category?: string;
  room?: string;
  quantity?: number;
  decision: MoveItemDecision;
  decisionOverridden?: boolean;
  volume: number;
  fragile?: boolean;
  currentValue: number;
  moveCostOverride?: number | null;
  resaleEstimate: number;
  replacementCost: number;
  notes?: string;
}

export interface MoveRecommendationResult {
  effectiveMoveCost: number;
  netReplaceCost: number;
  weightedMoveCost: number;
  suggestedDecision: 'move' | 'sell' | 'buy_new';
  shouldMove: boolean;
  savingsOfMoving: number;
  reasoning: string;
}

/**
 * Recommendation rule:
 * Suggest MOVE when (replacementCost - resaleEstimate) > (moveCost * recommendationFactor).
 * Otherwise, if resaleEstimate > 0 suggest SELL (and replace at destination), else BUY_NEW.
 */
export function evaluateMoveRecommendation(params: {
  volume: number;
  ratePerVolume: number;
  moveCostOverride?: number | null;
  resaleEstimate: number;
  replacementCost: number;
  recommendationFactor: number;
  volumeUnit?: MoveVolumeUnit;
  fragile?: boolean;
}): MoveRecommendationResult {
  const vol = nonNeg(params.volume);
  const rate = nonNeg(params.ratePerVolume);
  const factor = D(params.recommendationFactor).gt(0)
    ? D(params.recommendationFactor)
    : new Decimal(1);

  const computedMoveCost =
    params.moveCostOverride !== null &&
    params.moveCostOverride !== undefined &&
    Number.isFinite(Number(params.moveCostOverride)) &&
    Number(params.moveCostOverride) >= 0
      ? nonNeg(params.moveCostOverride)
      : vol.times(rate);

  const resale = nonNeg(params.resaleEstimate);
  const replacement = nonNeg(params.replacementCost);
  const netReplaceCost = replacement.minus(resale);
  const weightedMoveCost = computedMoveCost.times(factor);
  const shouldMove = netReplaceCost.gt(weightedMoveCost);
  const savingsOfMoving = netReplaceCost.minus(computedMoveCost);

  const effectiveMoveNum = computedMoveCost.toDecimalPlaces(2).toNumber();
  const netReplaceNum = netReplaceCost.toDecimalPlaces(2).toNumber();
  const weightedMoveNum = weightedMoveCost.toDecimalPlaces(2).toNumber();
  const savingsNum = savingsOfMoving.toDecimalPlaces(2).toNumber();
  const unitLabel = params.volumeUnit === 'cft' ? 'cu ft' : 'boxes';

  const suggestedDecision: 'move' | 'sell' | 'buy_new' = shouldMove
    ? 'move'
    : resale.gt(0)
      ? 'sell'
      : 'buy_new';

  const fragileNote = params.fragile ? ' Fragile handling applies.' : '';

  let reasoning: string;
  if (replacement.eq(0) && resale.eq(0)) {
    reasoning = `No replacement or resale estimate entered yet (est. move cost ${formatInrPlain(effectiveMoveNum)} for ${vol.toNumber()} ${unitLabel}). Enter replacement/resale values to compare.${fragileNote}`;
  } else if (shouldMove) {
    reasoning = `Suggest Move: Net replacement cost (${formatInrPlain(replacement.toNumber())} − ${formatInrPlain(resale.toNumber())} = ${formatInrPlain(netReplaceNum)}) exceeds weighted move cost (${formatInrPlain(effectiveMoveNum)} × ${factor.toNumber()} = ${formatInrPlain(weightedMoveNum)}). Moving saves ~${formatInrPlain(savingsNum)} before buffer.${fragileNote}`;
  } else if (suggestedDecision === 'sell') {
    reasoning = `Suggest Sell & Rebuy: Net replacement cost (${formatInrPlain(netReplaceNum)}) is at or below weighted move cost (${formatInrPlain(effectiveMoveNum)} × ${factor.toNumber()} = ${formatInrPlain(weightedMoveNum)}). Selling locally for ~${formatInrPlain(resale.toNumber())} avoids shipping cost & transit risk.${fragileNote}`;
  } else {
    reasoning = `Suggest Buy New: Net replacement cost (${formatInrPlain(netReplaceNum)}) is at or below weighted move cost (${formatInrPlain(effectiveMoveNum)} × ${factor.toNumber()} = ${formatInrPlain(weightedMoveNum)}) with minimal resale value.${fragileNote}`;
  }

  return {
    effectiveMoveCost: effectiveMoveNum,
    netReplaceCost: netReplaceNum,
    weightedMoveCost: weightedMoveNum,
    suggestedDecision,
    shouldMove,
    savingsOfMoving: savingsNum,
    reasoning,
  };
}

export interface MoveInventorySummary {
  totalItems: number;
  totalVolumeAll: number;
  movedVolume: number;
  fragileMovedCount: number;
  estimatedMoveCostInr: number;
  expectedSaleProceedsInr: number;
  expectedReplacementSpendInr: number;
  netCashOutflowInr: number;
  countsByDecision: Record<MoveItemDecision, number>;
  volumeByDecision: Record<MoveItemDecision, number>;
}

export function computeMoveInventorySummary(
  items: readonly MoveItemInput[],
  ratePerVolume: number,
  recommendationFactor: number,
  volumeUnit: MoveVolumeUnit = 'boxes',
): MoveInventorySummary {
  let totalVolumeAll = new Decimal(0);
  let movedVolume = new Decimal(0);
  let fragileMovedCount = 0;
  let estimatedMoveCost = new Decimal(0);
  let expectedSaleProceeds = new Decimal(0);
  let expectedReplacementSpend = new Decimal(0);

  const countsByDecision: Record<MoveItemDecision, number> = {
    move: 0,
    sell: 0,
    donate: 0,
    store: 0,
    discard: 0,
    buy_new: 0,
  };
  const volumeByDecision: Record<MoveItemDecision, Decimal> = {
    move: new Decimal(0),
    sell: new Decimal(0),
    donate: new Decimal(0),
    store: new Decimal(0),
    discard: new Decimal(0),
    buy_new: new Decimal(0),
  };

  for (const item of items) {
    const vol = nonNeg(item.volume);
    const rec = evaluateMoveRecommendation({
      volume: vol.toNumber(),
      ratePerVolume,
      moveCostOverride: item.moveCostOverride,
      resaleEstimate: item.resaleEstimate,
      replacementCost: item.replacementCost,
      recommendationFactor,
      volumeUnit,
      fragile: item.fragile,
    });

    totalVolumeAll = totalVolumeAll.plus(vol);
    countsByDecision[item.decision] = (countsByDecision[item.decision] ?? 0) + 1;
    volumeByDecision[item.decision] = volumeByDecision[item.decision].plus(vol);

    if (item.decision === 'move') {
      movedVolume = movedVolume.plus(vol);
      estimatedMoveCost = estimatedMoveCost.plus(rec.effectiveMoveCost);
      if (item.fragile) fragileMovedCount += 1;
    } else if (item.decision === 'sell') {
      expectedSaleProceeds = expectedSaleProceeds.plus(nonNeg(item.resaleEstimate));
    } else if (item.decision === 'buy_new') {
      expectedReplacementSpend = expectedReplacementSpend.plus(nonNeg(item.replacementCost));
      // If item also has resale value (sell old + buy new at destination)
      if (nonNeg(item.resaleEstimate).gt(0)) {
        expectedSaleProceeds = expectedSaleProceeds.plus(nonNeg(item.resaleEstimate));
      }
    }
  }

  const netCashOutflow = estimatedMoveCost
    .plus(expectedReplacementSpend)
    .minus(expectedSaleProceeds);

  return {
    totalItems: items.length,
    totalVolumeAll: totalVolumeAll.toDecimalPlaces(2).toNumber(),
    movedVolume: movedVolume.toDecimalPlaces(2).toNumber(),
    fragileMovedCount,
    estimatedMoveCostInr: estimatedMoveCost.toDecimalPlaces(2).toNumber(),
    expectedSaleProceedsInr: expectedSaleProceeds.toDecimalPlaces(2).toNumber(),
    expectedReplacementSpendInr: expectedReplacementSpend.toDecimalPlaces(2).toNumber(),
    netCashOutflowInr: netCashOutflow.toDecimalPlaces(2).toNumber(),
    countsByDecision,
    volumeByDecision: {
      move: volumeByDecision.move.toDecimalPlaces(2).toNumber(),
      sell: volumeByDecision.sell.toDecimalPlaces(2).toNumber(),
      donate: volumeByDecision.donate.toDecimalPlaces(2).toNumber(),
      store: volumeByDecision.store.toDecimalPlaces(2).toNumber(),
      discard: volumeByDecision.discard.toDecimalPlaces(2).toNumber(),
      buy_new: volumeByDecision.buy_new.toDecimalPlaces(2).toNumber(),
    },
  };
}

export function generateSellListingText(
  items: readonly MoveItemInput[],
  originCity?: string,
  moveOutDate?: string | null,
): string {
  const sellItems = items.filter((i) => i.decision === 'sell');
  if (sellItems.length === 0) {
    return 'No items marked for Sell yet.';
  }
  const cityLine = originCity ? `Location: ${originCity}` : 'Location: Pickup from home';
  const deadlineLine = moveOutDate ? `Available until: ${moveOutDate}` : 'Pickup by appointment';
  let totalAsk = new Decimal(0);
  const lines = sellItems.map((item, idx) => {
    const ask = nonNeg(item.resaleEstimate);
    totalAsk = totalAsk.plus(ask);
    const notePart = item.notes?.trim() ? ` — ${item.notes.trim()}` : '';
    const qtyPart = item.quantity && item.quantity > 1 ? ` (×${item.quantity})` : '';
    return `${idx + 1}. ${item.name}${qtyPart} [${item.category || 'Household'}] — ${formatInrPlain(ask.toNumber())}${notePart}`;
  });

  return [
    `Relocation Moving Sale (${sellItems.length} item${sellItems.length === 1 ? '' : 's'})`,
    `${cityLine} | ${deadlineLine}`,
    '---',
    ...lines,
    '---',
    `Total asking (individual or bundle negotiable): ${formatInrPlain(totalAsk.toNumber())}`,
    'Direct self-pickup only. DM for photos and viewing slot.',
  ].join('\n');
}

export function generateDonateListText(items: readonly MoveItemInput[]): string {
  const donateItems = items.filter((i) => i.decision === 'donate');
  if (donateItems.length === 0) {
    return 'No items marked for Donate yet.';
  }
  return [
    `Donation List (${donateItems.length} item${donateItems.length === 1 ? '' : 's'})`,
    ...donateItems.map((item, idx) => {
      const qtyPart = item.quantity && item.quantity > 1 ? ` (×${item.quantity})` : '';
      return `${idx + 1}. ${item.name}${qtyPart} (${item.category || 'General'}${item.room ? `, ${item.room}` : ''})`;
    }),
  ].join('\n');
}

// =============================================================================
// 2. IT & NETWORK GEAR PLAN (LINKED TO HOMELAB & IPAM)
// =============================================================================

export interface ItNetworkStep {
  id: string;
  label: string;
  done: boolean;
  notes: string;
}

export interface ItNetworkPlan {
  backupVerified: boolean;
  backupDestination: string;
  cablesLabeled: boolean;
  cableLabelNotes: string;
  shutdownOrder: string[];
  oldIspProvider: string;
  oldIspDisconnectDate: string | null;
  oldIspRouterReturnDone: boolean;
  newIspProvider: string;
  newIspInstallDate: string | null;
  downtimeWindowStart: string | null;
  downtimeWindowEnd: string | null;
  hotspotBackupPlan: string;
  homelabPlanNotes: string;
  ipamNewSubnetNotes: string;
  checklist: ItNetworkStep[];
}

export const DEFAULT_IT_NETWORK_PLAN: ItNetworkPlan = {
  backupVerified: false,
  backupDestination: 'Encrypted external drive + offsite backup',
  cablesLabeled: false,
  cableLabelNotes: 'Color-coded tape on WAN, LAN trunk, PoE, and power bricks',
  shutdownOrder: [
    '1. Stop VMs / containers gracefully and run final backup verification',
    '2. Power down NAS / Proxmox / Homelab nodes cleanly',
    '3. Power down managed switch & wireless APs',
    '4. Power down router / ONT / modem and photograph rear port wiring',
    '5. Unplug UPS last and tape surge strip + labeled cables in dedicated IT box',
  ],
  oldIspProvider: '',
  oldIspDisconnectDate: null,
  oldIspRouterReturnDone: false,
  newIspProvider: '',
  newIspInstallDate: null,
  downtimeWindowStart: null,
  downtimeWindowEnd: null,
  hotspotBackupPlan: '5G mobile hotspot / dual-SIM dongle during ISP cutover',
  homelabPlanNotes: '',
  ipamNewSubnetNotes: '',
  checklist: [
    { id: 'it-backup', label: 'Verify full encrypted backup of NAS, workstations, and router config', done: false, notes: '' },
    { id: 'it-photos', label: 'Photograph rack/desk rear cabling before unplugging', done: false, notes: '' },
    { id: 'it-cables', label: 'Label every power brick, Ethernet patch cable, and fiber patch cord', done: false, notes: '' },
    { id: 'it-antistatic', label: 'Pack drives, mini-PCs, and router in anti-static wrap (hand-carry if possible)', done: false, notes: '' },
    { id: 'it-isp-old', label: 'Submit old ISP relocation/disconnection request & get router return receipt', done: false, notes: '' },
    { id: 'it-isp-new', label: 'Schedule new ISP fiber installation before WFH resumes', done: false, notes: '' },
  ],
};

// =============================================================================
// 3. PACKING META, CARRY-MYSELF LIST & BOX HELPERS
// =============================================================================

export type PackingBoxPriority = 'open_first' | 'high' | 'normal' | 'low';
export type PackingBoxStatus = 'packed' | 'loaded' | 'delivered' | 'unpacked';

export interface CarryMyselfItem {
  id: string;
  category: 'valuables' | 'documents' | 'medicines' | 'chargers' | 'keys' | 'other';
  label: string;
  packed: boolean;
  notes: string;
}

export interface ValuablePhotoRef {
  id: string;
  itemName: string;
  vaultRef: string;
  capturedOn: string | null;
  notes: string;
}

export interface PackingMeta {
  packingStartDate: string | null;
  packingCompleteTargetDate: string | null;
  carryMyself: CarryMyselfItem[];
  valuablePhotoRefs: ValuablePhotoRef[];
  notes: string;
}

export const DEFAULT_PACKING_META: PackingMeta = {
  packingStartDate: null,
  packingCompleteTargetDate: null,
  carryMyself: [
    { id: 'cm-valuables', category: 'valuables', label: 'Jewellery, watches, cash & emergency cards', packed: false, notes: 'Carry in personal backpack/cabin bag only' },
    { id: 'cm-docs', category: 'documents', label: 'Original IDs, degree/employment letters, vehicle RC/insurance, rent agreement', packed: false, notes: 'Waterproof document folder' },
    { id: 'cm-meds', category: 'medicines', label: 'Daily prescriptions, first-aid kit & 14-day medicine supply', packed: false, notes: '' },
    { id: 'cm-chargers', category: 'chargers', label: 'Laptops, phones, power banks, chargers & work security keys', packed: false, notes: '' },
    { id: 'cm-keys', category: 'keys', label: 'Old home keys (for handover), new home keys, vehicle spare keys & padlock keys', packed: false, notes: '' },
  ],
  valuablePhotoRefs: [],
  notes: '',
};

// =============================================================================
// 4. MOVERS & QUOTES (REQUEST GENERATOR, COMPARISON MATH, CHECKLIST, PAYMENTS)
// =============================================================================

export interface MoverChecklistItem {
  id: string;
  label: string;
  done: boolean;
  notes: string;
}

export interface MoverPaymentItem {
  id: string;
  milestone: string;
  amount: number;
  dueDate: string | null;
  paidDate: string | null;
  status: 'pending' | 'paid';
  referenceLast4: string;
  receiptVaultRef: string;
}

export interface MoverMeta {
  originAddress: string;
  originFloor: string;
  originLiftAvailable: boolean;
  originParkingNotes: string;
  destAddress: string;
  destFloor: string;
  destLiftAvailable: boolean;
  destParkingNotes: string;
  surveyDate: string | null;
  pickupDate: string | null;
  expectedDeliveryDate: string | null;
  agreementVaultRef: string;
  consignmentNoteRef: string;
  checklist: MoverChecklistItem[];
  payments: MoverPaymentItem[];
  linkedCostId: string;
}

export const DEFAULT_MOVER_META: MoverMeta = {
  originAddress: '',
  originFloor: '',
  originLiftAvailable: true,
  originParkingNotes: '',
  destAddress: '',
  destFloor: '',
  destLiftAvailable: true,
  destParkingNotes: '',
  surveyDate: null,
  pickupDate: null,
  expectedDeliveryDate: null,
  agreementVaultRef: '',
  consignmentNoteRef: '',
  checklist: [
    { id: 'mv-survey', label: 'In-person or live video pre-move survey completed (avoid phone-only estimates)', done: false, notes: '' },
    { id: 'mv-written-quote', label: 'Itemised written quote on company letterhead with GSTIN & all-inclusive breakup', done: false, notes: '' },
    { id: 'mv-consignment', label: 'Lorry Receipt (LR) / Consignment Note issued before truck departs', done: false, notes: '' },
    { id: 'mv-insurance', label: 'Transit insurance certificate verified in your name (not verbal promise)', done: false, notes: '' },
    { id: 'mv-references', label: 'Verified company GST, physical office address & recent customer references', done: false, notes: '' },
  ],
  payments: [],
  linkedCostId: '',
};

export interface MoverQuoteInput {
  basePrice: number;
  taxes: number;
  insuranceIncluded: boolean;
  insuranceCost: number;
  advancePct: number;
}

export interface MoverQuoteComputed {
  totalAllInInr: number;
  advanceAmountInr: number;
  balanceAmountInr: number;
  effectiveInsuranceExtraInr: number;
}

export function computeMoverQuoteSummary(q: MoverQuoteInput): MoverQuoteComputed {
  const base = nonNeg(q.basePrice);
  const taxes = nonNeg(q.taxes);
  const insExtra = q.insuranceIncluded ? new Decimal(0) : nonNeg(q.insuranceCost);
  const total = base.plus(taxes).plus(insExtra);
  const advPct = Decimal.min(100, nonNeg(q.advancePct));
  const advance = total.times(advPct).div(100);
  const balance = total.minus(advance);
  return {
    totalAllInInr: total.toDecimalPlaces(2).toNumber(),
    advanceAmountInr: advance.toDecimalPlaces(2).toNumber(),
    balanceAmountInr: balance.toDecimalPlaces(2).toNumber(),
    effectiveInsuranceExtraInr: insExtra.toDecimalPlaces(2).toNumber(),
  };
}

export function generateQuoteRequestText(params: {
  planTitle: string;
  originCity: string;
  originState: string;
  destCity: string;
  destState: string;
  volumeUnit: MoveVolumeUnit;
  movedItems: readonly MoveItemInput[];
  moverMeta: MoverMeta;
}): string {
  const unitLabel = params.volumeUnit === 'cft' ? 'cu ft' : 'boxes';
  let totalVol = new Decimal(0);
  const fragileNames: string[] = [];
  const itemLines: string[] = [];

  for (const item of params.movedItems) {
    if (item.decision !== 'move') continue;
    const v = nonNeg(item.volume);
    totalVol = totalVol.plus(v);
    if (item.fragile) fragileNames.push(item.name);
    const qty = item.quantity && item.quantity > 1 ? ` ×${item.quantity}` : '';
    itemLines.push(`- ${item.name}${qty} (${v.toNumber()} ${unitLabel}${item.fragile ? ', FRAGILE' : ''})`);
  }

  return [
    `Request for All-Inclusive Domestic Shifting Quote — ${params.planTitle}`,
    `Route: ${params.originCity || 'Origin'}${params.originState ? `, ${params.originState}` : ''} → ${params.destCity || 'Destination'}${params.destState ? `, ${params.destState}` : ''}`,
    '',
    '1. PICKUP DETAILS',
    `Address: ${params.moverMeta.originAddress || '[Enter pickup locality/address]'}`,
    `Floor & Lift: ${params.moverMeta.originFloor || 'Not specified'} | Lift: ${params.moverMeta.originLiftAvailable ? 'Available' : 'No lift (stair carry required)'}`,
    `Truck Parking / Society Access: ${params.moverMeta.originParkingNotes || 'Confirm society entry timings'}`,
    `Preferred Pickup Date: ${params.moverMeta.pickupDate || 'Flexible / TBD'}`,
    '',
    '2. DELIVERY DETAILS',
    `Address: ${params.moverMeta.destAddress || '[Enter destination locality/address]'}`,
    `Floor & Lift: ${params.moverMeta.destFloor || 'Not specified'} | Lift: ${params.moverMeta.destLiftAvailable ? 'Available' : 'No lift (stair carry required)'}`,
    `Truck Parking / Society Access: ${params.moverMeta.destParkingNotes || 'Confirm society entry timings'}`,
    `Target Delivery Date: ${params.moverMeta.expectedDeliveryDate || 'TBD'}`,
    '',
    `3. INVENTORY SUMMARY (${itemLines.length} line items · Total ~${totalVol.toDecimalPlaces(1).toNumber()} ${unitLabel})`,
    ...(itemLines.length > 0 ? itemLines : ['- Household items list to be finalized during pre-move survey']),
    ...(fragileNames.length > 0 ? ['', `Fragile / Special Handling: ${fragileNames.join(', ')}`] : []),
    '',
    '4. PLEASE INCLUDE IN YOUR WRITTEN QUOTE',
    '- Base packing, loading, transport, unloading & unpacking breakup',
    '- GST % and total taxes',
    '- Transit insurance coverage % & claim policy',
    '- Dedicated vs shared container vehicle type & packing material spec',
    '- Guaranteed transit days, advance %, cancellation terms, and demurrage/storage policy',
  ].join('\n');
}

// =============================================================================
// 5. TRANSPORT PLAN (PEOPLE, OWN VEHICLE, PETS)
// =============================================================================

export interface PersonTravelTicket {
  id: string;
  travellerName: string;
  mode: 'flight' | 'train' | 'bus' | 'car' | 'other';
  carrier: string;
  bookingRefLast4: string;
  departDate: string | null;
  departTime: string;
  arriveTime: string;
  luggageAllowance: string;
  costInr: number;
  booked: boolean;
  notes: string;
}

export interface TravelDayEvent {
  id: string;
  time: string;
  title: string;
  done: boolean;
  notes: string;
}

export type VehicleTransportMode = 'none' | 'drive' | 'carrier' | 'train';

export interface OwnVehiclePlan {
  mode: VehicleTransportMode;
  linkedVehicleId: string;
  vehicleLabel: string;
  registrationLast4: string;
  carrierOrRouteName: string;
  dispatchDate: string | null;
  expectedArrivalDate: string | null;
  estimatedCostInr: number;
  actualCostInr: number;
  documentsChecklist: Array<{ id: string; label: string; ready: boolean; vaultRef: string }>;
  notes: string;
}

export interface PetTransportPlan {
  hasPets: boolean;
  petNamesAndType: string;
  travelMode: 'cabin' | 'cargo' | 'train_ac1' | 'car' | 'pet_relocator';
  carrierName: string;
  carrierRulesChecked: boolean;
  carrierRulesNotes: string;
  vaccinationUpToDate: boolean;
  fitToFlyCertDate: string | null;
  vetVaultRef: string;
  estimatedCostInr: number;
  actualCostInr: number;
  notes: string;
}

export interface TransportPlan {
  linkedTravelTripId: string;
  peopleTickets: PersonTravelTicket[];
  travelDayTimeline: TravelDayEvent[];
  ownVehicle: OwnVehiclePlan;
  pets: PetTransportPlan;
}

export const DEFAULT_TRANSPORT_PLAN: TransportPlan = {
  linkedTravelTripId: '',
  peopleTickets: [],
  travelDayTimeline: [
    { id: 'td-1', time: '07:00', title: 'Final meter photos, switch off MCB/gas & hand over old home keys', done: false, notes: '' },
    { id: 'td-2', time: '08:30', title: 'Double-check carry-myself bag (IDs, meds, chargers, keys, valuables)', done: false, notes: '' },
    { id: 'td-3', time: '10:00', title: 'Depart for airport / railway station / highway start', done: false, notes: '' },
    { id: 'td-4', time: '16:00', title: 'Check into temporary stay / collect new home keys', done: false, notes: '' },
  ],
  ownVehicle: {
    mode: 'none',
    linkedVehicleId: '',
    vehicleLabel: '',
    registrationLast4: '',
    carrierOrRouteName: '',
    dispatchDate: null,
    expectedArrivalDate: null,
    estimatedCostInr: 0,
    actualCostInr: 0,
    documentsChecklist: [
      { id: 'veh-rc', label: 'Original / DigiLocker RC Copy', ready: false, vaultRef: '' },
      { id: 'veh-ins', label: 'Active Motor Insurance Policy', ready: false, vaultRef: '' },
      { id: 'veh-puc', label: 'Valid PUC Certificate', ready: false, vaultRef: '' },
      { id: 'veh-noc', label: 'RTO Form 28 NOC / State Tax Transfer Plan (if staying >12 months)', ready: false, vaultRef: '' },
      { id: 'veh-cond', label: 'Pre-dispatch 360° photos & odometer reading (for carrier/train)', ready: false, vaultRef: '' },
    ],
    notes: '',
  },
  pets: {
    hasPets: false,
    petNamesAndType: '',
    travelMode: 'car',
    carrierName: '',
    carrierRulesChecked: false,
    carrierRulesNotes: 'Confirm crate dimensions, temperature restrictions & airline/IRCTC AC1 coupe rules directly with carrier',
    vaccinationUpToDate: false,
    fitToFlyCertDate: null,
    vetVaultRef: '',
    estimatedCostInr: 0,
    actualCostInr: 0,
    notes: '',
  },
};

// =============================================================================
// 6. TEMPORARY STAY & TIMELINE GAP / OVERLAP ENGINE
// =============================================================================

export type TempStayOptionType =
  | 'company_guest_house'
  | 'service_apartment'
  | 'hotel'
  | 'pg'
  | 'friend';

export interface TempStayOption {
  id: string;
  optionType: TempStayOptionType;
  name: string;
  checkIn: string | null;
  checkOut: string | null;
  costPerNightInr: number;
  depositInr: number;
  bookingRef: string;
  cancellationTerms: string;
  distanceToOffice: string;
  hasKitchen: boolean;
  chosen: boolean;
  notes: string;
}

export interface TempStayPlan {
  options: TempStayOption[];
  oldHomeDailyHoldoverCostInr: number;
  newHomeDailyRentInr: number;
  fallbackGapNightlyRateInr: number;
  notes: string;
}

export const DEFAULT_TEMP_STAY_PLAN: TempStayPlan = {
  options: [],
  oldHomeDailyHoldoverCostInr: 1500,
  newHomeDailyRentInr: 1500,
  fallbackGapNightlyRateInr: 3500,
  notes: '',
};

export interface TimelineWarning {
  id: string;
  kind: 'gap' | 'overlap';
  severity: 'high' | 'medium';
  startDate: string;
  endDate: string;
  days: number;
  extraCostInr: number;
  title: string;
  detail: string;
}

export interface StayTimelineAnalysis {
  moveOutDate: string | null;
  moveInDate: string | null;
  chosenOptionId: string | null;
  chosenOptionName: string | null;
  chosenCheckIn: string | null;
  chosenCheckOut: string | null;
  tempStayNights: number;
  tempStayTotalCostInr: number;
  tempStayDepositInr: number;
  totalGapDays: number;
  totalOverlapDays: number;
  totalExtraGapCostInr: number;
  totalExtraOverlapCostInr: number;
  totalExtraTimelineCostInr: number;
  warnings: TimelineWarning[];
  status: 'aligned' | 'gap' | 'overlap' | 'both' | 'incomplete';
}

/**
 * Analyses Old Home Exit (`moveOutDate`) -> Temporary Stay (`checkIn`..`checkOut`) -> New Home Move-In (`moveInDate`).
 *
 * Conventions (hotel/tenancy night semantics):
 * - Exiting old home on `moveOutDate` and checking into temp stay on `moveOutDate` = 0 gap, 0 overlap (seamless).
 * - Checking into temp stay AFTER `moveOutDate` = GAP of (checkIn - moveOutDate) unhoused nights.
 * - Checking into temp stay BEFORE `moveOutDate` = OVERLAP of (moveOutDate - checkIn) nights paying both old home + temp stay.
 * - Checking out of temp stay on `moveInDate` = 0 gap, 0 overlap (seamless).
 * - Checking out of temp stay BEFORE `moveInDate` = GAP of (moveInDate - checkOut) unhoused nights.
 * - Checking out of temp stay AFTER `moveInDate` = OVERLAP of (checkOut - moveInDate) nights paying both temp stay + new home.
 * - If no temporary stay is chosen:
 *   - `moveInDate > moveOutDate` = GAP of (moveInDate - moveOutDate) unhoused nights.
 *   - `moveInDate < moveOutDate` = OVERLAP of (moveOutDate - moveInDate) double-rent nights.
 */
export function analyzeStayTimeline(params: {
  moveOutDate: string | null;
  moveInDate: string | null;
  tempStayPlan: TempStayPlan;
}): StayTimelineAnalysis {
  const moveOut = toIsoDateOrNull(params.moveOutDate);
  const moveIn = toIsoDateOrNull(params.moveInDate);
  const chosen = params.tempStayPlan.options.find((o) => o.chosen) ?? null;
  const checkIn = chosen ? toIsoDateOrNull(chosen.checkIn) : null;
  const checkOut = chosen ? toIsoDateOrNull(chosen.checkOut) : null;

  const nightlyRate = chosen ? nonNeg(chosen.costPerNightInr) : new Decimal(0);
  const deposit = chosen ? nonNeg(chosen.depositInr) : new Decimal(0);
  const oldDaily = nonNeg(params.tempStayPlan.oldHomeDailyHoldoverCostInr);
  const newDaily = nonNeg(params.tempStayPlan.newHomeDailyRentInr);
  const fallbackGapRate = nonNeg(params.tempStayPlan.fallbackGapNightlyRateInr);

  let tempStayNights = 0;
  if (checkIn && checkOut) {
    tempStayNights = Math.max(0, diffDaysIso(checkIn, checkOut));
  }
  const tempStayTotalCost = nightlyRate.times(tempStayNights);

  const warnings: TimelineWarning[] = [];
  let totalGapDays = 0;
  let totalOverlapDays = 0;
  let totalExtraGapCost = new Decimal(0);
  let totalExtraOverlapCost = new Decimal(0);

  if (!moveOut && !moveIn && !chosen) {
    return {
      moveOutDate: null,
      moveInDate: null,
      chosenOptionId: null,
      chosenOptionName: null,
      chosenCheckIn: null,
      chosenCheckOut: null,
      tempStayNights: 0,
      tempStayTotalCostInr: 0,
      tempStayDepositInr: 0,
      totalGapDays: 0,
      totalOverlapDays: 0,
      totalExtraGapCostInr: 0,
      totalExtraOverlapCostInr: 0,
      totalExtraTimelineCostInr: 0,
      warnings: [],
      status: 'incomplete',
    };
  }

  if (chosen && checkIn && checkOut) {
    // 1. Old home exit vs Temp stay check-in
    if (moveOut) {
      const deltaExitToCheckIn = diffDaysIso(moveOut, checkIn);
      if (deltaExitToCheckIn > 0) {
        const rate = nightlyRate.gt(0) ? nightlyRate : fallbackGapRate;
        const extra = rate.times(deltaExitToCheckIn);
        totalGapDays += deltaExitToCheckIn;
        totalExtraGapCost = totalExtraGapCost.plus(extra);
        warnings.push({
          id: 'gap-exit-to-temp',
          kind: 'gap',
          severity: 'high',
          startDate: moveOut,
          endDate: checkIn,
          days: deltaExitToCheckIn,
          extraCostInr: extra.toDecimalPlaces(2).toNumber(),
          title: `${deltaExitToCheckIn}-night housing gap before temporary stay`,
          detail: `Old home exit is ${moveOut} but temporary stay check-in is ${checkIn}. Estimated extra lodging cost: ${formatInrPlain(extra.toNumber())} (${formatInrPlain(rate.toNumber())}/night).`,
        });
      } else if (deltaExitToCheckIn < 0) {
        const overlapDays = Math.abs(deltaExitToCheckIn);
        const dailyOverlap = oldDaily.gt(0) ? oldDaily : nightlyRate;
        const extra = dailyOverlap.times(overlapDays);
        totalOverlapDays += overlapDays;
        totalExtraOverlapCost = totalExtraOverlapCost.plus(extra);
        warnings.push({
          id: 'overlap-exit-temp',
          kind: 'overlap',
          severity: 'medium',
          startDate: checkIn,
          endDate: moveOut,
          days: overlapDays,
          extraCostInr: extra.toDecimalPlaces(2).toNumber(),
          title: `${overlapDays}-night overlap between old home and temporary stay`,
          detail: `Temporary stay starts ${checkIn} before old home exit on ${moveOut}. Estimated double-housing cost: ${formatInrPlain(extra.toNumber())} (${formatInrPlain(dailyOverlap.toNumber())}/day).`,
        });
      }
    }

    // 2. Temp stay check-out vs New home move-in
    if (moveIn) {
      const deltaCheckOutToMoveIn = diffDaysIso(checkOut, moveIn);
      if (deltaCheckOutToMoveIn > 0) {
        const rate = nightlyRate.gt(0) ? nightlyRate : fallbackGapRate;
        const extra = rate.times(deltaCheckOutToMoveIn);
        totalGapDays += deltaCheckOutToMoveIn;
        totalExtraGapCost = totalExtraGapCost.plus(extra);
        warnings.push({
          id: 'gap-temp-to-movein',
          kind: 'gap',
          severity: 'high',
          startDate: checkOut,
          endDate: moveIn,
          days: deltaCheckOutToMoveIn,
          extraCostInr: extra.toDecimalPlaces(2).toNumber(),
          title: `${deltaCheckOutToMoveIn}-night housing gap before new home move-in`,
          detail: `Temporary stay check-out is ${checkOut} but new home move-in is ${moveIn}. Extending stay or booking backup adds ~${formatInrPlain(extra.toNumber())} (${formatInrPlain(rate.toNumber())}/night).`,
        });
      } else if (deltaCheckOutToMoveIn < 0) {
        const overlapDays = Math.abs(deltaCheckOutToMoveIn);
        const dailyOverlap = nightlyRate.gt(0) ? nightlyRate : newDaily;
        const extra = dailyOverlap.times(overlapDays);
        totalOverlapDays += overlapDays;
        totalExtraOverlapCost = totalExtraOverlapCost.plus(extra);
        warnings.push({
          id: 'overlap-temp-movein',
          kind: 'overlap',
          severity: 'medium',
          startDate: moveIn,
          endDate: checkOut,
          days: overlapDays,
          extraCostInr: extra.toDecimalPlaces(2).toNumber(),
          title: `${overlapDays}-night overlap between temporary stay and new home`,
          detail: `New home move-in is ${moveIn} while temporary stay runs until ${checkOut}. Unused overlapping stay costs ~${formatInrPlain(extra.toNumber())} (${formatInrPlain(dailyOverlap.toNumber())}/night).`,
        });
      }
    }
  } else if (moveOut && moveIn) {
    // Direct old-home -> new-home comparison when no temporary stay is chosen
    const deltaDirect = diffDaysIso(moveOut, moveIn);
    if (deltaDirect > 0) {
      const extra = fallbackGapRate.times(deltaDirect);
      totalGapDays += deltaDirect;
      totalExtraGapCost = totalExtraGapCost.plus(extra);
      warnings.push({
        id: 'gap-direct',
        kind: 'gap',
        severity: 'high',
        startDate: moveOut,
        endDate: moveIn,
        days: deltaDirect,
        extraCostInr: extra.toDecimalPlaces(2).toNumber(),
        title: `${deltaDirect}-night housing gap with no temporary stay chosen`,
        detail: `You exit old home on ${moveOut} and move into new home on ${moveIn}. Select a temporary stay option; estimated gap cost at ${formatInrPlain(fallbackGapRate.toNumber())}/night is ${formatInrPlain(extra.toNumber())}.`,
      });
    } else if (deltaDirect < 0) {
      const overlapDays = Math.abs(deltaDirect);
      const dailyOverlap = oldDaily.gt(0) ? oldDaily : newDaily;
      const extra = dailyOverlap.times(overlapDays);
      totalOverlapDays += overlapDays;
      totalExtraOverlapCost = totalExtraOverlapCost.plus(extra);
      warnings.push({
        id: 'overlap-direct',
        kind: 'overlap',
        severity: 'medium',
        startDate: moveIn,
        endDate: moveOut,
        days: overlapDays,
        extraCostInr: extra.toDecimalPlaces(2).toNumber(),
        title: `${overlapDays}-night double-rent overlap between old and new home`,
        detail: `New home starts ${moveIn} while old home continues until ${moveOut}. Double-housing cost is ~${formatInrPlain(extra.toNumber())} (${formatInrPlain(dailyOverlap.toNumber())}/day).`,
      });
    }
  }

  const totalExtra = totalExtraGapCost.plus(totalExtraOverlapCost);
  const status: StayTimelineAnalysis['status'] =
    !moveOut && !moveIn
      ? 'incomplete'
      : totalGapDays > 0 && totalOverlapDays > 0
        ? 'both'
        : totalGapDays > 0
          ? 'gap'
          : totalOverlapDays > 0
            ? 'overlap'
            : 'aligned';

  return {
    moveOutDate: moveOut,
    moveInDate: moveIn,
    chosenOptionId: chosen?.id ?? null,
    chosenOptionName: chosen?.name ?? null,
    chosenCheckIn: checkIn,
    chosenCheckOut: checkOut,
    tempStayNights,
    tempStayTotalCostInr: tempStayTotalCost.toDecimalPlaces(2).toNumber(),
    tempStayDepositInr: deposit.toDecimalPlaces(2).toNumber(),
    totalGapDays,
    totalOverlapDays,
    totalExtraGapCostInr: totalExtraGapCost.toDecimalPlaces(2).toNumber(),
    totalExtraOverlapCostInr: totalExtraOverlapCost.toDecimalPlaces(2).toNumber(),
    totalExtraTimelineCostInr: totalExtra.toDecimalPlaces(2).toNumber(),
    warnings,
    status,
  };
}

// =============================================================================
// 7. TRANSIT INSURANCE & DAMAGE CLAIMS
// =============================================================================

export type DamageClaimStatus = 'logged' | 'submitted' | 'in_review' | 'approved' | 'rejected' | 'settled';

export interface DamageLogEntry {
  id: string;
  itemOrBoxRef: string;
  description: string;
  discoveredOn: string | null;
  claimDeadlineDate: string | null;
  estimatedLossInr: number;
  settledAmountInr: number;
  status: DamageClaimStatus;
  photoVaultRefs: string[];
  notes: string;
}

export interface InsuranceClaimsPlan {
  insurerName: string;
  policyLast4: string;
  coverageType: 'comprehensive' | 'basic_transit' | 'mover_liability' | 'none';
  coverageAmountInr: number;
  premiumInr: number;
  deductibleInr: number;
  claimWindowDays: number;
  policyVaultRef: string;
  employerReimbursable: boolean;
  employerBenefitRef: string;
  linkedCostId: string;
  damageLog: DamageLogEntry[];
  notes: string;
}

export const DEFAULT_INSURANCE_CLAIMS: InsuranceClaimsPlan = {
  insurerName: '',
  policyLast4: '',
  coverageType: 'comprehensive',
  coverageAmountInr: 0,
  premiumInr: 0,
  deductibleInr: 0,
  claimWindowDays: 7,
  policyVaultRef: '',
  employerReimbursable: true,
  employerBenefitRef: '',
  linkedCostId: '',
  damageLog: [],
  notes: '',
};

// =============================================================================
// 8. SAFE HYDRATION / NORMALIZATION HELPERS
// =============================================================================

function toNum(v: unknown, def = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function toNonNegNum(v: unknown, def = 0): number {
  const n = toNum(v, def);
  return n < 0 ? 0 : n;
}

export function normalizeItNetworkPlan(raw: unknown): ItNetworkPlan {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawSteps = Array.isArray(obj.checklist) ? obj.checklist : [];
  const checklist: ItNetworkStep[] =
    rawSteps.length > 0
      ? rawSteps
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
          .slice(0, 30)
          .map((s, idx) => ({
            id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `it-${idx + 1}`,
            label: typeof s.label === 'string' ? s.label.slice(0, 240) : 'Step',
            done: Boolean(s.done),
            notes: typeof s.notes === 'string' ? s.notes.slice(0, 400) : '',
          }))
      : DEFAULT_IT_NETWORK_PLAN.checklist.map((c) => ({ ...c }));

  const shutdownOrder = Array.isArray(obj.shutdownOrder)
    ? obj.shutdownOrder.map((x) => String(x ?? '').trim().slice(0, 240)).filter(Boolean).slice(0, 20)
    : [...DEFAULT_IT_NETWORK_PLAN.shutdownOrder];

  return {
    backupVerified: Boolean(obj.backupVerified),
    backupDestination:
      typeof obj.backupDestination === 'string'
        ? obj.backupDestination.slice(0, 240)
        : DEFAULT_IT_NETWORK_PLAN.backupDestination,
    cablesLabeled: Boolean(obj.cablesLabeled),
    cableLabelNotes:
      typeof obj.cableLabelNotes === 'string'
        ? obj.cableLabelNotes.slice(0, 400)
        : DEFAULT_IT_NETWORK_PLAN.cableLabelNotes,
    shutdownOrder: shutdownOrder.length > 0 ? shutdownOrder : [...DEFAULT_IT_NETWORK_PLAN.shutdownOrder],
    oldIspProvider: typeof obj.oldIspProvider === 'string' ? obj.oldIspProvider.slice(0, 120) : '',
    oldIspDisconnectDate: toIsoDateOrNull(obj.oldIspDisconnectDate),
    oldIspRouterReturnDone: Boolean(obj.oldIspRouterReturnDone),
    newIspProvider: typeof obj.newIspProvider === 'string' ? obj.newIspProvider.slice(0, 120) : '',
    newIspInstallDate: toIsoDateOrNull(obj.newIspInstallDate),
    downtimeWindowStart: toIsoDateOrNull(obj.downtimeWindowStart),
    downtimeWindowEnd: toIsoDateOrNull(obj.downtimeWindowEnd),
    hotspotBackupPlan:
      typeof obj.hotspotBackupPlan === 'string'
        ? obj.hotspotBackupPlan.slice(0, 240)
        : DEFAULT_IT_NETWORK_PLAN.hotspotBackupPlan,
    homelabPlanNotes: typeof obj.homelabPlanNotes === 'string' ? obj.homelabPlanNotes.slice(0, 1000) : '',
    ipamNewSubnetNotes: typeof obj.ipamNewSubnetNotes === 'string' ? obj.ipamNewSubnetNotes.slice(0, 1000) : '',
    checklist,
  };
}

export function normalizePackingMeta(raw: unknown): PackingMeta {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const validCats = ['valuables', 'documents', 'medicines', 'chargers', 'keys', 'other'] as const;
  const rawCarry = Array.isArray(obj.carryMyself) ? obj.carryMyself : [];
  const carryMyself: CarryMyselfItem[] =
    rawCarry.length > 0
      ? rawCarry
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .slice(0, 40)
          .map((c, idx) => ({
            id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `cm-${idx + 1}`,
            category: validCats.includes(c.category as (typeof validCats)[number])
              ? (c.category as CarryMyselfItem['category'])
              : 'other',
            label: typeof c.label === 'string' ? c.label.slice(0, 240) : 'Carry item',
            packed: Boolean(c.packed),
            notes: typeof c.notes === 'string' ? c.notes.slice(0, 300) : '',
          }))
      : DEFAULT_PACKING_META.carryMyself.map((c) => ({ ...c }));

  const rawPhotos = Array.isArray(obj.valuablePhotoRefs) ? obj.valuablePhotoRefs : [];
  const valuablePhotoRefs: ValuablePhotoRef[] = rawPhotos
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
    .slice(0, 50)
    .map((p, idx) => ({
      id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `vp-${idx + 1}`,
      itemName: typeof p.itemName === 'string' ? p.itemName.slice(0, 160) : 'Valuable item',
      vaultRef: typeof p.vaultRef === 'string' ? p.vaultRef.slice(0, 180) : '',
      capturedOn: toIsoDateOrNull(p.capturedOn),
      notes: typeof p.notes === 'string' ? p.notes.slice(0, 300) : '',
    }));

  return {
    packingStartDate: toIsoDateOrNull(obj.packingStartDate),
    packingCompleteTargetDate: toIsoDateOrNull(obj.packingCompleteTargetDate),
    carryMyself,
    valuablePhotoRefs,
    notes: typeof obj.notes === 'string' ? obj.notes.slice(0, 1000) : '',
  };
}

export function normalizeMoverMeta(raw: unknown): MoverMeta {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawChecklist = Array.isArray(obj.checklist) ? obj.checklist : [];
  const checklist: MoverChecklistItem[] =
    rawChecklist.length > 0
      ? rawChecklist
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .slice(0, 25)
          .map((c, idx) => ({
            id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `mv-${idx + 1}`,
            label: typeof c.label === 'string' ? c.label.slice(0, 240) : 'Check',
            done: Boolean(c.done),
            notes: typeof c.notes === 'string' ? c.notes.slice(0, 300) : '',
          }))
      : DEFAULT_MOVER_META.checklist.map((c) => ({ ...c }));

  const rawPayments = Array.isArray(obj.payments) ? obj.payments : [];
  const payments: MoverPaymentItem[] = rawPayments
    .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
    .slice(0, 25)
    .map((p, idx) => {
      const rawRef = typeof p.referenceLast4 === 'string' ? p.referenceLast4.trim() : '';
      return {
        id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `pay-${idx + 1}`,
        milestone: typeof p.milestone === 'string' ? p.milestone.slice(0, 140) : 'Payment',
        amount: toNonNegNum(p.amount, 0),
        dueDate: toIsoDateOrNull(p.dueDate),
        paidDate: toIsoDateOrNull(p.paidDate),
        status: p.status === 'paid' ? 'paid' : 'pending',
        referenceLast4: rawRef ? (minimiseIdToLast4(rawRef) ?? '') : '',
        receiptVaultRef: typeof p.receiptVaultRef === 'string' ? p.receiptVaultRef.slice(0, 180) : '',
      };
    });

  return {
    originAddress: typeof obj.originAddress === 'string' ? obj.originAddress.slice(0, 400) : '',
    originFloor: typeof obj.originFloor === 'string' ? obj.originFloor.slice(0, 40) : '',
    originLiftAvailable: obj.originLiftAvailable === undefined ? true : Boolean(obj.originLiftAvailable),
    originParkingNotes: typeof obj.originParkingNotes === 'string' ? obj.originParkingNotes.slice(0, 240) : '',
    destAddress: typeof obj.destAddress === 'string' ? obj.destAddress.slice(0, 400) : '',
    destFloor: typeof obj.destFloor === 'string' ? obj.destFloor.slice(0, 40) : '',
    destLiftAvailable: obj.destLiftAvailable === undefined ? true : Boolean(obj.destLiftAvailable),
    destParkingNotes: typeof obj.destParkingNotes === 'string' ? obj.destParkingNotes.slice(0, 240) : '',
    surveyDate: toIsoDateOrNull(obj.surveyDate),
    pickupDate: toIsoDateOrNull(obj.pickupDate),
    expectedDeliveryDate: toIsoDateOrNull(obj.expectedDeliveryDate),
    agreementVaultRef: typeof obj.agreementVaultRef === 'string' ? obj.agreementVaultRef.slice(0, 180) : '',
    consignmentNoteRef: typeof obj.consignmentNoteRef === 'string' ? obj.consignmentNoteRef.slice(0, 120) : '',
    checklist,
    payments,
    linkedCostId: typeof obj.linkedCostId === 'string' ? obj.linkedCostId.slice(0, 64) : '',
  };
}

export function normalizeTransportPlan(raw: unknown): TransportPlan {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const validModes = ['flight', 'train', 'bus', 'car', 'other'] as const;
  const rawTickets = Array.isArray(obj.peopleTickets) ? obj.peopleTickets : [];
  const peopleTickets: PersonTravelTicket[] = rawTickets
    .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
    .slice(0, 30)
    .map((t, idx) => {
      const rawRef = typeof t.bookingRefLast4 === 'string' ? t.bookingRefLast4.trim() : '';
      return {
        id: typeof t.id === 'string' && t.id.trim() ? t.id.trim() : `tkt-${idx + 1}`,
        travellerName: typeof t.travellerName === 'string' ? t.travellerName.slice(0, 120) : 'Traveller',
        mode: validModes.includes(t.mode as (typeof validModes)[number])
          ? (t.mode as PersonTravelTicket['mode'])
          : 'flight',
        carrier: typeof t.carrier === 'string' ? t.carrier.slice(0, 120) : '',
        bookingRefLast4: rawRef ? (minimiseIdToLast4(rawRef) ?? '') : '',
        departDate: toIsoDateOrNull(t.departDate),
        departTime: typeof t.departTime === 'string' ? t.departTime.slice(0, 20) : '',
        arriveTime: typeof t.arriveTime === 'string' ? t.arriveTime.slice(0, 20) : '',
        luggageAllowance: typeof t.luggageAllowance === 'string' ? t.luggageAllowance.slice(0, 120) : '',
        costInr: toNonNegNum(t.costInr, 0),
        booked: Boolean(t.booked),
        notes: typeof t.notes === 'string' ? t.notes.slice(0, 300) : '',
      };
    });

  const rawTimeline = Array.isArray(obj.travelDayTimeline) ? obj.travelDayTimeline : [];
  const travelDayTimeline: TravelDayEvent[] =
    rawTimeline.length > 0
      ? rawTimeline
          .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
          .slice(0, 30)
          .map((e, idx) => ({
            id: typeof e.id === 'string' && e.id.trim() ? e.id.trim() : `td-${idx + 1}`,
            time: typeof e.time === 'string' ? e.time.slice(0, 20) : '',
            title: typeof e.title === 'string' ? e.title.slice(0, 200) : 'Milestone',
            done: Boolean(e.done),
            notes: typeof e.notes === 'string' ? e.notes.slice(0, 300) : '',
          }))
      : DEFAULT_TRANSPORT_PLAN.travelDayTimeline.map((e) => ({ ...e }));

  const veh =
    obj.ownVehicle && typeof obj.ownVehicle === 'object'
      ? (obj.ownVehicle as Record<string, unknown>)
      : {};
  const vehModes: VehicleTransportMode[] = ['none', 'drive', 'carrier', 'train'];
  const rawVehDocs = Array.isArray(veh.documentsChecklist) ? veh.documentsChecklist : [];
  const vehDocs =
    rawVehDocs.length > 0
      ? rawVehDocs
          .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
          .slice(0, 20)
          .map((d, idx) => ({
            id: typeof d.id === 'string' && d.id.trim() ? d.id.trim() : `vdoc-${idx + 1}`,
            label: typeof d.label === 'string' ? d.label.slice(0, 200) : 'Document',
            ready: Boolean(d.ready),
            vaultRef: typeof d.vaultRef === 'string' ? d.vaultRef.slice(0, 180) : '',
          }))
      : DEFAULT_TRANSPORT_PLAN.ownVehicle.documentsChecklist.map((d) => ({ ...d }));

  const rawReg = typeof veh.registrationLast4 === 'string' ? veh.registrationLast4.trim() : '';

  const pet =
    obj.pets && typeof obj.pets === 'object' ? (obj.pets as Record<string, unknown>) : {};
  const petModes = ['cabin', 'cargo', 'train_ac1', 'car', 'pet_relocator'] as const;

  return {
    linkedTravelTripId: typeof obj.linkedTravelTripId === 'string' ? obj.linkedTravelTripId.slice(0, 64) : '',
    peopleTickets,
    travelDayTimeline,
    ownVehicle: {
      mode: vehModes.includes(veh.mode as VehicleTransportMode)
        ? (veh.mode as VehicleTransportMode)
        : 'none',
      linkedVehicleId: typeof veh.linkedVehicleId === 'string' ? veh.linkedVehicleId.slice(0, 64) : '',
      vehicleLabel: typeof veh.vehicleLabel === 'string' ? veh.vehicleLabel.slice(0, 160) : '',
      registrationLast4: rawReg ? (minimiseIdToLast4(rawReg) ?? '') : '',
      carrierOrRouteName: typeof veh.carrierOrRouteName === 'string' ? veh.carrierOrRouteName.slice(0, 160) : '',
      dispatchDate: toIsoDateOrNull(veh.dispatchDate),
      expectedArrivalDate: toIsoDateOrNull(veh.expectedArrivalDate),
      estimatedCostInr: toNonNegNum(veh.estimatedCostInr, 0),
      actualCostInr: toNonNegNum(veh.actualCostInr, 0),
      documentsChecklist: vehDocs,
      notes: typeof veh.notes === 'string' ? veh.notes.slice(0, 500) : '',
    },
    pets: {
      hasPets: Boolean(pet.hasPets),
      petNamesAndType: typeof pet.petNamesAndType === 'string' ? pet.petNamesAndType.slice(0, 160) : '',
      travelMode: petModes.includes(pet.travelMode as (typeof petModes)[number])
        ? (pet.travelMode as PetTransportPlan['travelMode'])
        : 'car',
      carrierName: typeof pet.carrierName === 'string' ? pet.carrierName.slice(0, 120) : '',
      carrierRulesChecked: Boolean(pet.carrierRulesChecked),
      carrierRulesNotes:
        typeof pet.carrierRulesNotes === 'string'
          ? pet.carrierRulesNotes.slice(0, 400)
          : DEFAULT_TRANSPORT_PLAN.pets.carrierRulesNotes,
      vaccinationUpToDate: Boolean(pet.vaccinationUpToDate),
      fitToFlyCertDate: toIsoDateOrNull(pet.fitToFlyCertDate),
      vetVaultRef: typeof pet.vetVaultRef === 'string' ? pet.vetVaultRef.slice(0, 180) : '',
      estimatedCostInr: toNonNegNum(pet.estimatedCostInr, 0),
      actualCostInr: toNonNegNum(pet.actualCostInr, 0),
      notes: typeof pet.notes === 'string' ? pet.notes.slice(0, 400) : '',
    },
  };
}

export function normalizeTempStayPlan(raw: unknown): TempStayPlan {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const validTypes: TempStayOptionType[] = [
    'company_guest_house',
    'service_apartment',
    'hotel',
    'pg',
    'friend',
  ];
  const rawOptions = Array.isArray(obj.options) ? obj.options : [];
  const options: TempStayOption[] = rawOptions
    .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
    .slice(0, 25)
    .map((o, idx) => ({
      id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : `stay-${idx + 1}`,
      optionType: validTypes.includes(o.optionType as TempStayOptionType)
        ? (o.optionType as TempStayOptionType)
        : 'service_apartment',
      name: typeof o.name === 'string' ? o.name.slice(0, 160) : 'Temporary Stay Option',
      checkIn: toIsoDateOrNull(o.checkIn),
      checkOut: toIsoDateOrNull(o.checkOut),
      costPerNightInr: toNonNegNum(o.costPerNightInr, 0),
      depositInr: toNonNegNum(o.depositInr, 0),
      bookingRef: typeof o.bookingRef === 'string' ? o.bookingRef.slice(0, 80) : '',
      cancellationTerms: typeof o.cancellationTerms === 'string' ? o.cancellationTerms.slice(0, 300) : '',
      distanceToOffice: typeof o.distanceToOffice === 'string' ? o.distanceToOffice.slice(0, 100) : '',
      hasKitchen: Boolean(o.hasKitchen),
      chosen: Boolean(o.chosen),
      notes: typeof o.notes === 'string' ? o.notes.slice(0, 400) : '',
    }));

  // Ensure at most one option is marked chosen
  let seenChosen = false;
  for (const opt of options) {
    if (opt.chosen) {
      if (seenChosen) opt.chosen = false;
      seenChosen = true;
    }
  }

  return {
    options,
    oldHomeDailyHoldoverCostInr:
      obj.oldHomeDailyHoldoverCostInr === undefined
        ? DEFAULT_TEMP_STAY_PLAN.oldHomeDailyHoldoverCostInr
        : toNonNegNum(obj.oldHomeDailyHoldoverCostInr, 0),
    newHomeDailyRentInr:
      obj.newHomeDailyRentInr === undefined
        ? DEFAULT_TEMP_STAY_PLAN.newHomeDailyRentInr
        : toNonNegNum(obj.newHomeDailyRentInr, 0),
    fallbackGapNightlyRateInr:
      obj.fallbackGapNightlyRateInr === undefined
        ? DEFAULT_TEMP_STAY_PLAN.fallbackGapNightlyRateInr
        : toNonNegNum(obj.fallbackGapNightlyRateInr, 0),
    notes: typeof obj.notes === 'string' ? obj.notes.slice(0, 600) : '',
  };
}

export function normalizeInsuranceClaimsPlan(raw: unknown): InsuranceClaimsPlan {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const validCov = ['comprehensive', 'basic_transit', 'mover_liability', 'none'] as const;
  const validStatuses: DamageClaimStatus[] = [
    'logged',
    'submitted',
    'in_review',
    'approved',
    'rejected',
    'settled',
  ];
  const rawPol = typeof obj.policyLast4 === 'string' ? obj.policyLast4.trim() : '';
  const rawLog = Array.isArray(obj.damageLog) ? obj.damageLog : [];
  const damageLog: DamageLogEntry[] = rawLog
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
    .slice(0, 50)
    .map((d, idx) => ({
      id: typeof d.id === 'string' && d.id.trim() ? d.id.trim() : `dmg-${idx + 1}`,
      itemOrBoxRef: typeof d.itemOrBoxRef === 'string' ? d.itemOrBoxRef.slice(0, 140) : '',
      description: typeof d.description === 'string' ? d.description.slice(0, 400) : 'Damage item',
      discoveredOn: toIsoDateOrNull(d.discoveredOn),
      claimDeadlineDate: toIsoDateOrNull(d.claimDeadlineDate),
      estimatedLossInr: toNonNegNum(d.estimatedLossInr, 0),
      settledAmountInr: toNonNegNum(d.settledAmountInr, 0),
      status: validStatuses.includes(d.status as DamageClaimStatus)
        ? (d.status as DamageClaimStatus)
        : 'logged',
      photoVaultRefs: Array.isArray(d.photoVaultRefs)
        ? d.photoVaultRefs.map((r) => String(r ?? '').trim().slice(0, 180)).filter(Boolean).slice(0, 10)
        : [],
      notes: typeof d.notes === 'string' ? d.notes.slice(0, 400) : '',
    }));

  return {
    insurerName: typeof obj.insurerName === 'string' ? obj.insurerName.slice(0, 160) : '',
    policyLast4: rawPol ? (minimiseIdToLast4(rawPol) ?? '') : '',
    coverageType: validCov.includes(obj.coverageType as (typeof validCov)[number])
      ? (obj.coverageType as InsuranceClaimsPlan['coverageType'])
      : 'comprehensive',
    coverageAmountInr: toNonNegNum(obj.coverageAmountInr, 0),
    premiumInr: toNonNegNum(obj.premiumInr, 0),
    deductibleInr: toNonNegNum(obj.deductibleInr, 0),
    claimWindowDays: Math.max(1, Math.min(90, Math.round(toNum(obj.claimWindowDays, 7)))),
    policyVaultRef: typeof obj.policyVaultRef === 'string' ? obj.policyVaultRef.slice(0, 180) : '',
    employerReimbursable:
      obj.employerReimbursable === undefined ? true : Boolean(obj.employerReimbursable),
    employerBenefitRef: typeof obj.employerBenefitRef === 'string' ? obj.employerBenefitRef.slice(0, 160) : '',
    linkedCostId: typeof obj.linkedCostId === 'string' ? obj.linkedCostId.slice(0, 64) : '',
    damageLog,
    notes: typeof obj.notes === 'string' ? obj.notes.slice(0, 600) : '',
  };
}
