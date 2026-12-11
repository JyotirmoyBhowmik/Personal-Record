import { describe, expect, it } from 'vitest';
import {
  buildTargetModulePrefill,
  extractTextFromPdfBuffer,
  parseReceiptOrInvoiceText,
  prepareReceiptTextForAi,
} from '../src/lib/receipt-capture';

describe('Enhancement 3 — Receipt and Invoice Capture (OCR, PDF, Review & Prefill)', () => {
  it('extracts merchant, date, amount, GST, GSTIN, invoice number, and warranty from GST invoice text', () => {
    const sample = `
      TAX INVOICE
      Seller: Croma Electronics Pvt Ltd
      GSTIN: 27AAACC1206D1ZM
      Invoice No: CRM-2026-8841
      Date: 15/11/2026
      Item: Lenovo ThinkPad X1 Carbon Gen 12
      CGST @ 9%: Rs. 11,700.00
      SGST @ 9%: Rs. 11,700.00
      Grand Total: ₹1,53,400.00
      2 years warranty included from date of purchase.
    `;

    const parsed = parseReceiptOrInvoiceText(sample, new Date('2026-12-11T00:00:00Z'));
    expect(parsed.merchant).toContain('Croma Electronics');
    expect(parsed.date).toBe('2026-11-15');
    expect(parsed.amount).toBe(153400);
    expect(parsed.gstAmount).toBe(23400);
    expect(parsed.gstRatePct).toBe(18);
    expect(parsed.gstin).toBe('27AAACC1206D1ZM');
    expect(parsed.invoiceNumber).toBe('CRM-2026-8841');
    expect(parsed.warrantyMonths).toBe(24);
    expect(parsed.warrantyExpiryDate).toBe('2028-11-15');
    expect(parsed.suggestedTarget).toBe('assets-items');
    expect(parsed.confidence).toBe('high');
  });

  it('extracts readable text from a minimal PDF stream buffer', () => {
    const fakePdf = `%PDF-1.4\n1 0 obj <<>> stream\nBT\n(Airtel Broadband Fiber Bill) Tj\n(Invoice No: AIR-9921) Tj\n(Total Payable: Rs. 1499.00) Tj\nET\nendstream\nendobj`;
    const bytes = new TextEncoder().encode(fakePdf);
    const extracted = extractTextFromPdfBuffer(bytes);
    expect(extracted).toContain('Airtel Broadband Fiber Bill');
    expect(extracted).toContain('1499.00');

    const parsed = parseReceiptOrInvoiceText(extracted);
    expect(parsed.suggestedTarget).toBe('bills');
    expect(parsed.amount).toBe(1499);
  });

  it('redacts sensitive PII before optional AI extraction when redaction is enabled', () => {
    const raw =
      'Insurer: HDFC ERGO Health\nEmail: owner@example.com\nPhone: +91 98765 43210\nPAN: ABCDE1234F\nPremium Paid: Rs. 24,500';
    const redacted = prepareReceiptTextForAi(raw, true);
    expect(redacted.redactionCount).toBeGreaterThan(0);
    expect(redacted.textForAi).not.toContain('owner@example.com');
    expect(redacted.textForAi).not.toContain('ABCDE1234F');
    expect(redacted.textForAi).toContain('24,500');

    const unredacted = prepareReceiptTextForAi(raw, false);
    expect(unredacted.redactionCount).toBe(0);
    expect(unredacted.textForAi).toContain('owner@example.com');
  });

  it('maps reviewed receipt fields cleanly to all 4 target modules', () => {
    const draft = parseReceiptOrInvoiceText(
      'Vendor: AWS India\nDate: 2026-12-01\nGST @ 18%: ₹1,800\nGrand Total: ₹11,800\n12 months warranty',
    );

    const exp = buildTargetModulePrefill('business-expenses', draft);
    expect(exp.endpoint).toBe('/api/business-expenses');
    expect(exp.payload.vendor).toBe('AWS India');
    expect(exp.payload.amountInr).toBe('11800');
    expect(exp.payload.gstAmountInr).toBe('1800');

    const asset = buildTargetModulePrefill('assets-items', draft);
    expect(asset.endpoint).toBe('/api/assets-items');
    expect(asset.payload.warrantyExpiryDate).toBe('2027-12-01');

    const bill = buildTargetModulePrefill('bills', draft);
    expect(bill.endpoint).toBe('/api/bills');
    expect(bill.payload.amount).toBe('11800');

    const ins = buildTargetModulePrefill('insurance', draft);
    expect(ins.endpoint).toBe('/api/insurance');
    expect(ins.payload.renewalDate).toBe('2027-12-01');
  });
});
