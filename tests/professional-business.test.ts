import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { MODULE_REGISTRY_BY_ID } from '../src/core/moduleRegistry';
import {
  computeGstDocTotals,
  convertQuotationToTaxInvoice,
  exportGstDocsToCsv,
  exportGstDocToMarkdown,
  inrWords,
  mapGstDocToPgPayload,
  mapPgRowToGstDoc,
  parseGstDocsCsv,
  validateIndianGstin,
  type GstDoc,
} from '../src/lib/engines/gstInvoiceEngine';
import {
  computeAppointmentWindow,
  exportBookingsToCsv,
  generateAppointmentIcs,
  hasSlotConflict,
  mapBookingToPgPayload,
  mapPgRowToBooking,
  parseBookingsCsv,
  type Booking,
} from '../src/lib/engines/appointmentBookingEngine';
import {
  applyStockMovement,
  computeInventoryValuation,
  deriveStockStatus,
  exportStockItemsToCsv,
  mapPgRowToStockItem,
  mapStockItemToPgPayload,
  parseStockItemsCsv,
  type StockItem,
} from '../src/lib/engines/inventoryTrackerEngine';
import { runDailyAlertScanAndDigest } from '../src/lib/outbox-worker';

describe('Professional Group 4 — BUSINESS (Modules 13–15)', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
  });

  describe('Module 13: GST Invoice & Quotation Engine (Decimal.js + India GST)', () => {
    const sampleDoc: GstDoc = {
      id: 'inv-test-1',
      docType: 'Tax Invoice',
      docNumber: 'JB/2026-27/101',
      issueDate: '2026-12-10',
      dueDate: '2026-12-20',
      supplierName: 'Jyotirmoy Bhowmik Consulting',
      supplierGstin: '29ABCDE1234F1Z5',
      supplierStateCode: '29',
      clientName: 'Mumbai FinTech Ltd.',
      clientEmail: 'ap@mumbaifintech.in',
      clientGstin: '27AAACR5055K1Z2',
      clientStateCode: '27',
      status: 'Sent',
      lines: [
        {
          id: 'l1',
          description: 'Zero-Trust Network Segmentation Design',
          hsnSac: '998313',
          qty: 2,
          rate: 42500.5,
          gstPct: 18,
        },
      ],
    };

    it('validates 15-character Indian GSTIN and state code prefix', () => {
      expect(validateIndianGstin('29ABCDE1234F1Z5', '29').valid).toBe(true);
      expect(validateIndianGstin('29ABCDE1234F1Z5', '27').valid).toBe(false);
      expect(validateIndianGstin('INVALID123', '29').valid).toBe(false);
      expect(validateIndianGstin('', '29').valid).toBe(true); // B2C unregistered
    });

    it('computes exact Decimal.js Inter-State (IGST) vs Intra-State (CGST + SGST) totals', () => {
      // Inter-state: Karnataka (29) -> Maharashtra (27)
      const inter = computeGstDocTotals(sampleDoc);
      expect(inter.isInterState).toBe(true);
      expect(inter.supplyType).toBe('inter_state');
      expect(inter.taxable).toBe(85001);
      expect(inter.igst).toBe(15300.18);
      expect(inter.cgst).toBe(0);
      expect(inter.sgst).toBe(0);
      expect(inter.grandTotal).toBe(100301.18);

      // Intra-state: Karnataka (29) -> Karnataka (29)
      const intra = computeGstDocTotals({
        ...sampleDoc,
        clientStateCode: '29',
      });
      expect(intra.isInterState).toBe(false);
      expect(intra.supplyType).toBe('intra_state');
      expect(intra.cgst).toBe(7650.09);
      expect(intra.sgst).toBe(7650.09);
      expect(intra.igst).toBe(0);
      expect(intra.grandTotal).toBe(100301.18);
    });

    it('converts amounts to Indian Crore/Lakh/Thousand words with Paise and converts Quotations to Tax Invoices', () => {
      expect(inrWords(141600)).toBe('Rupees One Lakh Forty One Thousand Six Hundred Only');
      expect(inrWords(100301.18)).toBe('Rupees One Lakh Three Hundred One and Eighteen Paise Only');

      const quote: GstDoc = { ...sampleDoc, docType: 'Quotation', docNumber: 'QT/2026-27/005' };
      const converted = convertQuotationToTaxInvoice(quote, 'JB/2026-27/102', '2026-12-10');
      expect(converted.docType).toBe('Tax Invoice');
      expect(converted.docNumber).toBe('JB/2026-27/102');
      expect(converted.notes).toContain('QT/2026-27/005');
    });

    it('exports Markdown and round-trips formula-injection-safe CSV', () => {
      const md = exportGstDocToMarkdown(sampleDoc);
      expect(md).toContain('JB/2026-27/101');
      expect(md).toContain('IGST (Inter-State)');

      const riskyDoc: GstDoc = {
        ...sampleDoc,
        clientName: '=CMD|"/C calc"!A0',
      };
      const csv = exportGstDocsToCsv([riskyDoc]);
      expect(csv).toContain("'=CMD");
      const parsed = parseGstDocsCsv(csv);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].clientName).toBe('=CMD|"/C calc"!A0');
      expect(parsed[0].docNumber).toBe('JB/2026-27/101');
    });
  });

  describe('Module 14: Appointment Booking Engine & Postgres Double-Booking Prevention', () => {
    const baseBooking: Booking = {
      id: 'bk-101',
      clientName: 'Ananya Rao',
      clientContact: 'ananya@example.in',
      service: '60-min Security Architecture Audit',
      feeInr: 4500,
      date: '2026-12-18',
      timeSlot: '11:30 IST',
      status: 'Confirmed',
      paymentStatus: 'unpaid',
    };

    it('detects overlapping IST appointments in client engine and generates RFC 5545 .ics invites', () => {
      const sameSlot = hasSlotConflict([baseBooking], {
        id: 'bk-102',
        date: '2026-12-18',
        timeSlot: '11:30 IST',
        service: '30-min Advisory Call',
      });
      expect(sameSlot.conflict).toBe(true);

      const nonOverlapping = hasSlotConflict([baseBooking], {
        id: 'bk-103',
        date: '2026-12-18',
        timeSlot: '15:00 IST',
        service: '30-min Advisory Call',
      });
      expect(nonOverlapping.conflict).toBe(false);

      const ics = generateAppointmentIcs(baseBooking);
      expect(ics).toContain('BEGIN:VCALENDAR');
      expect(ics).toContain('SUMMARY:60-min Security Architecture Audit — Ananya Rao');
      expect(ics).toContain('STATUS:CONFIRMED');

      const csv = exportBookingsToCsv([baseBooking]);
      const parsed = parseBookingsCsv(csv);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].clientName).toBe('Ananya Rao');
      expect(parsed[0].feeInr).toBe(4500);
    });

    it('enforces double-booking prevention in Postgres via trg_appointments_prevent_overlap (23P01)', async () => {
      const win1 = computeAppointmentWindow('2027-01-15', '10:00 IST', 60);
      const firstInsert = await executeSql<{ id: string }>(
        `insert into appointments (
           client_name, client_email, service_title, starts_at, ends_at, timezone, fee_amount, status
         ) values ($1, $2, $3, $4::timestamptz, $5::timestamptz, 'Asia/Kolkata', 4500, 'confirmed')
         returning id`,
        ['Rohan Mehta', 'rohan@example.in', '60-min Security Architecture Audit', win1.startsAtIso, win1.endsAtIso],
      );
      expect(firstInsert.rows[0]?.id).toBeTruthy();

      // Overlapping appointment (10:30 IST to 11:00 IST on 2027-01-15) MUST fail with 23P01 / Double-booking prevented
      const overlappingStart = new Date(win1.startMs + 30 * 60_000).toISOString();
      const overlappingEnd = new Date(win1.startMs + 60 * 60_000).toISOString();
      await expect(
        executeSql(
          `insert into appointments (
             client_name, client_email, service_title, starts_at, ends_at, timezone, fee_amount, status
           ) values ($1, $2, $3, $4::timestamptz, $5::timestamptz, 'Asia/Kolkata', 2000, 'scheduled')`,
          ['Overlapping Client', 'overlap@example.in', '30-min Advisory Call', overlappingStart, overlappingEnd],
        ),
      ).rejects.toThrow(/Double-booking prevented/);

      // Once cancelled, the slot is released and a new booking succeeds
      await executeSql(`update appointments set status = 'cancelled' where id = $1::uuid`, [
        firstInsert.rows[0].id,
      ]);

      const secondInsert = await executeSql<{ id: string }>(
        `insert into appointments (
           client_name, client_email, service_title, starts_at, ends_at, timezone, fee_amount, status
         ) values ($1, $2, $3, $4::timestamptz, $5::timestamptz, 'Asia/Kolkata', 2000, 'scheduled')
         returning id`,
        ['Replacement Client', 'replace@example.in', '30-min Advisory Call', overlappingStart, overlappingEnd],
      );
      expect(secondInsert.rows[0]?.id).toBeTruthy();
    });
  });

  describe('Module 15: Inventory & Stock Tracker Engine + Postgres Persistence & Outbox', () => {
    const sampleSku: StockItem = {
      id: 'st-test-1',
      sku: 'FW-APPLIANCE-4G',
      barcode: '890123499001',
      name: '4-Port Edge Firewall Appliance',
      category: 'security',
      supplierName: 'SecureNet India',
      locationBin: 'RACK-D2',
      stock: 6,
      reorderLevel: 5,
      unitCostInr: 18000,
      unitPriceInr: 24500,
      unitsSold: 4,
    };

    it('computes exact Decimal.js stock valuation, records stock movements, and round-trips CSV', () => {
      const valBefore = computeInventoryValuation([sampleSku]);
      expect(valBefore.retailValuationInr).toBe(147000);
      expect(valBefore.costValuationInr).toBe(108000);
      expect(valBefore.recordedRevenueInr).toBe(98000);
      expect(valBefore.estimatedMarginInr).toBe(26000);
      expect(valBefore.lowStockCount).toBe(0);

      // Sell 2 units -> stock drops from 6 to 4 (<= reorderLevel 5), unitsSold increases from 4 to 6
      const { updatedItem, movement } = applyStockMovement(sampleSku, 'stock_out', 2, 'Client Order #402');
      expect(updatedItem.stock).toBe(4);
      expect(updatedItem.unitsSold).toBe(6);
      expect(movement.quantityDelta).toBe(-2);
      expect(deriveStockStatus(updatedItem.stock, updatedItem.reorderLevel)).toBe('low_stock');

      const csv = exportStockItemsToCsv([updatedItem]);
      const parsed = parseStockItemsCsv(csv);
      expect(parsed).toHaveLength(1);
      expect(parsed[0].sku).toBe('FW-APPLIANCE-4G');
      expect(parsed[0].stock).toBe(4);
      expect(parsed[0].unitsSold).toBe(6);
    });

    it('persists Business records in Postgres and triggers daily outbox reminders and moduleRegistry attention hooks', async () => {
      // 1. Insert overdue GST tax invoice
      const overdueDoc: GstDoc = {
        id: 'inv-overdue-pg',
        docType: 'Tax Invoice',
        docNumber: 'JB/2026-27/999',
        issueDate: '2026-11-01',
        dueDate: '2026-11-15',
        supplierName: 'Jyotirmoy Bhowmik Consulting',
        supplierGstin: '29ABCDE1234F1Z5',
        supplierStateCode: '29',
        clientName: 'Overdue Enterprise Client',
        clientEmail: 'billing@overdue.in',
        clientGstin: '27AAACR5055K1Z2',
        clientStateCode: '27',
        status: 'Sent',
        lines: [{ id: 'l1', description: 'Security Audit', hsnSac: '998313', qty: 1, rate: 50000, gstPct: 18 }],
      };
      const invPayload = mapGstDocToPgPayload(overdueDoc);
      const invRes = await executeSql<Record<string, unknown>>(
        `insert into gst_invoices (
           doc_type, invoice_number, issue_date, due_date, seller_name, seller_gstin, seller_state_code,
           buyer_name, buyer_gstin, buyer_state_code, supply_type, taxable_subtotal, cgst_amount, sgst_amount,
           igst_amount, total_amount, status, line_items, meta
         ) values ($1, $2, $3::date, $4::date, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::jsonb, $19::jsonb)
         returning id, doc_type as "docType", invoice_number as "invoiceNumber", issue_date::text as "issueDate",
                   due_date::text as "dueDate", seller_name as "sellerName", seller_gstin as "sellerGstin",
                   seller_state_code as "sellerStateCode", buyer_name as "buyerName", buyer_gstin as "buyerGstin",
                   buyer_state_code as "buyerStateCode", status, line_items as "lineItems", meta`,
        [
          invPayload.docType,
          invPayload.invoiceNumber,
          invPayload.issueDate,
          invPayload.dueDate,
          invPayload.sellerName,
          invPayload.sellerGstin,
          invPayload.sellerStateCode,
          invPayload.buyerName,
          invPayload.buyerGstin,
          invPayload.buyerStateCode,
          invPayload.supplyType,
          invPayload.taxableSubtotal,
          invPayload.cgstAmount,
          invPayload.sgstAmount,
          invPayload.igstAmount,
          invPayload.totalAmount,
          invPayload.status,
          JSON.stringify(invPayload.lineItems),
          JSON.stringify(invPayload.meta),
        ],
      );
      const mappedDoc = mapPgRowToGstDoc(invRes.rows[0]);
      expect(mappedDoc.docNumber).toBe('JB/2026-27/999');

      // 2. Insert low-stock SKU + movement into Postgres
      const lowSku: StockItem = { ...sampleSku, stock: 2, reorderLevel: 5 };
      const skuPayload = mapStockItemToPgPayload(lowSku);
      const skuRes = await executeSql<Record<string, unknown>>(
        `insert into inventory_skus (
           sku_code, name, category, quantity_on_hand, reorder_point, unit_cost, retail_price, stock_status, meta
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         returning id, sku_code as "skuCode", name, category, quantity_on_hand as "quantityOnHand",
                   reorder_point as "reorderPoint", unit_cost as "unitCost", retail_price as "retailPrice", meta`,
        [
          skuPayload.skuCode,
          skuPayload.name,
          skuPayload.category,
          skuPayload.quantityOnHand,
          skuPayload.reorderPoint,
          skuPayload.unitCost,
          skuPayload.retailPrice,
          skuPayload.stockStatus,
          JSON.stringify(skuPayload.meta),
        ],
      );
      const mappedSku = mapPgRowToStockItem(skuRes.rows[0]);
      expect(mappedSku.stock).toBe(2);

      // 3. Verify outbox worker emits GST Invoice Due and Low Stock (Inventory)
      const reminderJob = await runDailyAlertScanAndDigest({
        nowMs: new Date('2026-12-10T09:00:00+05:30').getTime(),
      });
      const categories = reminderJob.alerts.map((a) => a.category);
      expect(categories).toContain('GST Invoice Due');
      expect(categories).toContain('Low Stock (Inventory)');

      // 4. Verify moduleRegistry attention hooks
      const gstMod = MODULE_REGISTRY_BY_ID['gst-invoice'];
      const gstAlerts = gstMod?.getAttentionItems?.({ activeId: overdueDoc.id, docs: [overdueDoc] }) ?? [];
      expect(gstAlerts.length).toBeGreaterThan(0);
      expect(gstAlerts[0].severity).toBe('high');

      const apptMod = MODULE_REGISTRY_BY_ID['appointment-booking'];
      const todayIso = new Date().toISOString().slice(0, 10);
      const apptPayload = mapBookingToPgPayload({
        ...sampleSku,
        id: 'bk-today',
        clientName: 'Today Client',
        clientContact: 'today@example.in',
        service: '30-min Advisory Call',
        feeInr: 2000,
        date: todayIso,
        timeSlot: '15:00 IST',
        status: 'Confirmed',
      });
      expect(apptPayload.timezone).toBe('Asia/Kolkata');
      const mappedBooking = mapPgRowToBooking({
        id: '00000000-0000-0000-0000-000000000099',
        clientName: 'Today Client',
        serviceTitle: '30-min Advisory Call',
        feeAmount: '2000.00',
        status: 'confirmed',
        meta: { legacyId: 'bk-today', date: todayIso, timeSlot: '15:00 IST', clientContact: 'today@example.in' },
      });
      const apptAlerts = apptMod?.getAttentionItems?.([mappedBooking]) ?? [];
      expect(apptAlerts.length).toBe(1);
    });
  });
});
