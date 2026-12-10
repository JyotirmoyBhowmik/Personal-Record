import Decimal from 'decimal.js';

export interface InvoiceLine {
  id: string;
  description: string;
  hsnSac: string;
  qty: number;
  rate: number;
  gstPct: number;
  discountPct?: number;
}

export interface PaymentEntry {
  id: string;
  date: string;
  amount: number;
  mode: 'UPI' | 'NEFT/RTGS' | 'IMPS' | 'Cheque' | 'Card';
  reference: string;
}

export interface GstDoc {
  id: string;
  pgId?: string;
  docType: 'Tax Invoice' | 'Quotation' | 'Proforma' | 'Credit Note';
  docNumber: string;
  issueDate: string;
  dueDate: string;
  supplierName: string;
  supplierGstin: string;
  supplierStateCode: string;
  supplierAddress?: string;
  clientName: string;
  clientEmail: string;
  clientGstin: string;
  clientStateCode: string;
  clientAddress?: string;
  status: 'Draft' | 'Sent' | 'Paid' | 'Overdue' | 'Cancelled';
  notes?: string;
  lines: InvoiceLine[];
  payments?: PaymentEntry[];
}

export interface GstDocTotals {
  isInterState: boolean;
  supplyType: 'intra_state' | 'inter_state';
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
  grandTotal: number;
  paidAmount: number;
  balanceDue: number;
}

export const INDIAN_STATE_CODES: ReadonlyArray<{ code: string; name: string }> = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
];

export const HSN_SAC_PRESETS: ReadonlyArray<{ code: string; label: string; gstPct: number }> = [
  { code: '998313', label: 'IT Consulting & Network Architecture Services (SAC 998313)', gstPct: 18 },
  { code: '998314', label: 'Information Technology Design & Development (SAC 998314)', gstPct: 18 },
  { code: '998315', label: 'Cloud & Infrastructure Hosting Services (SAC 998315)', gstPct: 18 },
  { code: '998316', label: 'IT Infrastructure & Security Management (SAC 998316)', gstPct: 18 },
  { code: '851762', label: 'Enterprise Routers, Switches & Firewalls (HSN 851762)', gstPct: 18 },
  { code: '847150', label: 'Servers & Compute Processing Units (HSN 847150)', gstPct: 18 },
];

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function getIndianStateName(stateCode: string): string {
  const clean = stateCode.trim().padStart(2, '0');
  return INDIAN_STATE_CODES.find((s) => s.code === clean)?.name ?? `State ${clean}`;
}

export function validateIndianGstin(gstin: string, expectedStateCode?: string): {
  valid: boolean;
  reason?: string;
  stateCode?: string;
} {
  const clean = gstin.trim().toUpperCase();
  if (!clean) {
    return { valid: true, reason: 'Unregistered / B2C' };
  }
  if (!GSTIN_REGEX.test(clean)) {
    return {
      valid: false,
      reason: 'GSTIN must be 15 chars: 2-digit state code + 10-char PAN + entity code + Z + check digit',
    };
  }
  const prefix = clean.slice(0, 2);
  if (expectedStateCode && expectedStateCode.trim().padStart(2, '0') !== prefix) {
    return {
      valid: false,
      stateCode: prefix,
      reason: `GSTIN prefix (${prefix}) does not match selected state code (${expectedStateCode.trim().padStart(2, '0')})`,
    };
  }
  return { valid: true, stateCode: prefix };
}

export function computeGstDocTotals(doc: Pick<GstDoc, 'supplierStateCode' | 'clientStateCode' | 'lines' | 'payments' | 'status'>): GstDocTotals {
  const supplierState = (doc.supplierStateCode || '27').trim().padStart(2, '0');
  const clientState = (doc.clientStateCode || '27').trim().padStart(2, '0');
  const isInterState = supplierState !== clientState;

  let taxableDec = new Decimal(0);
  let totalGstDec = new Decimal(0);

  for (const line of doc.lines) {
    const qty = new Decimal(Number.isFinite(line.qty) ? line.qty : 0);
    const rate = new Decimal(Number.isFinite(line.rate) ? line.rate : 0);
    const discPct = new Decimal(Number.isFinite(line.discountPct) ? line.discountPct! : 0).clamp(0, 100);
    const gross = qty.mul(rate);
    const discount = gross.mul(discPct).div(100);
    const lineTaxable = gross.minus(discount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const gstPct = new Decimal(Number.isFinite(line.gstPct) ? line.gstPct : 0);
    const lineGst = lineTaxable.mul(gstPct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    taxableDec = taxableDec.plus(lineTaxable);
    totalGstDec = totalGstDec.plus(lineGst);
  }

  let cgstDec = new Decimal(0);
  let sgstDec = new Decimal(0);
  let igstDec = new Decimal(0);

  if (isInterState) {
    igstDec = totalGstDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  } else {
    cgstDec = totalGstDec.div(2).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    sgstDec = totalGstDec.minus(cgstDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }

  const grandTotalDec = taxableDec.plus(cgstDec).plus(sgstDec).plus(igstDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  let paidDec = new Decimal(0);
  if (Array.isArray(doc.payments) && doc.payments.length > 0) {
    for (const p of doc.payments) {
      paidDec = paidDec.plus(new Decimal(Number.isFinite(p.amount) ? p.amount : 0));
    }
  } else if (doc.status === 'Paid') {
    paidDec = grandTotalDec;
  }

  const balanceDec = Decimal.max(0, grandTotalDec.minus(paidDec)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    isInterState,
    supplyType: isInterState ? 'inter_state' : 'intra_state',
    taxable: taxableDec.toNumber(),
    cgst: cgstDec.toNumber(),
    sgst: sgstDec.toNumber(),
    igst: igstDec.toNumber(),
    totalGst: totalGstDec.toNumber(),
    grandTotal: grandTotalDec.toNumber(),
    paidAmount: paidDec.toDecimalPlaces(2).toNumber(),
    balanceDue: balanceDec.toNumber(),
  };
}

export function inrWords(num: number): string {
  const safe = Number.isFinite(num) ? Math.max(0, num) : 0;
  const dec = new Decimal(safe).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const rupees = dec.floor().toNumber();
  const paise = dec.minus(rupees).mul(100).round().toNumber();

  if (rupees === 0 && paise === 0) return 'Zero Rupees Only';

  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const twoDigits = (n: number) =>
    n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ' ' + ones[n % 10] : ''}`;

  const parts: string[] = [];
  const crore = Math.floor(rupees / 10_000_000);
  const lakh = Math.floor((rupees % 10_000_000) / 100_000);
  const thousand = Math.floor((rupees % 100_000) / 1000);
  const hundred = Math.floor((rupees % 1000) / 100);
  const rem = rupees % 100;

  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (hundred) parts.push(`${ones[hundred]} Hundred`);
  if (rem) parts.push(twoDigits(rem));

  const rupeePart = parts.length > 0 ? `Rupees ${parts.join(' ')}` : 'Zero Rupees';
  const paisePart = paise > 0 ? ` and ${twoDigits(paise)} Paise` : '';
  return `${rupeePart}${paisePart} Only`;
}

export function convertQuotationToTaxInvoice(quote: GstDoc, nextInvoiceNumber: string, nowIsoDate?: string): GstDoc {
  const issueDate = nowIsoDate ?? new Date().toISOString().slice(0, 10);
  const dueDate = new Date(new Date(issueDate).getTime() + 15 * 86_400_000).toISOString().slice(0, 10);
  return {
    ...quote,
    id: `inv-${Date.now().toString(36)}`,
    pgId: undefined,
    docType: 'Tax Invoice',
    docNumber: nextInvoiceNumber,
    issueDate,
    dueDate,
    status: 'Draft',
    notes: `Converted from ${quote.docType} ${quote.docNumber}${quote.notes ? ` — ${quote.notes}` : ''}`,
    payments: [],
  };
}

export function exportGstDocToMarkdown(doc: GstDoc): string {
  const totals = computeGstDocTotals(doc);
  const linesMd = doc.lines
    .map((l, idx) => {
      const sub = new Decimal(l.qty).mul(l.rate).toDecimalPlaces(2).toFixed(2);
      return `| ${idx + 1} | ${l.description.replace(/\|/g, '/')} | ${l.hsnSac} | ${l.qty} | ₹${l.rate.toFixed(2)} | ${l.gstPct}% | ₹${sub} |`;
    })
    .join('\n');

  const taxBreakdown = totals.isInterState
    ? `- **IGST (Inter-State):** ₹${totals.igst.toFixed(2)}`
    : `- **CGST (Intra-State):** ₹${totals.cgst.toFixed(2)}\n- **SGST (Intra-State):** ₹${totals.sgst.toFixed(2)}`;

  return [
    `# ${doc.docType.toUpperCase()} — ${doc.docNumber}`,
    ``,
    `**Status:** ${doc.status}  `,
    `**Issue Date:** ${doc.issueDate} | **Due Date:** ${doc.dueDate}`,
    ``,
    `## Supplier (From)`,
    `- **Name:** ${doc.supplierName}`,
    `- **GSTIN:** ${doc.supplierGstin || 'Unregistered'}`,
    `- **State:** ${doc.supplierStateCode} (${getIndianStateName(doc.supplierStateCode)})`,
    ``,
    `## Buyer (Bill To)`,
    `- **Name:** ${doc.clientName}`,
    `- **Email:** ${doc.clientEmail || '—'}`,
    `- **GSTIN:** ${doc.clientGstin || 'Unregistered / B2C'}`,
    `- **Place of Supply:** ${doc.clientStateCode} (${getIndianStateName(doc.clientStateCode)}) — ${
      totals.isInterState ? 'Inter-State (IGST)' : 'Intra-State (CGST + SGST)'
    }`,
    ``,
    `## Line Items`,
    `| # | Description | HSN/SAC | Qty | Rate (INR) | GST % | Taxable (INR) |`,
    `|---|-------------|---------|-----|------------|-------|---------------|`,
    linesMd,
    ``,
    `## Tax & Totals (INR)`,
    `- **Taxable Subtotal:** ₹${totals.taxable.toFixed(2)}`,
    taxBreakdown,
    `- **Grand Total:** **₹${totals.grandTotal.toFixed(2)}**`,
    `- **Amount in Words:** *${inrWords(totals.grandTotal)}*`,
  ].join('\n');
}

function escapeCsvCell(val: string | number | undefined | null): string {
  const raw = String(val ?? '');
  const formulaSafe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

function unescapeCsvFormula(val: string): string {
  const trimmed = val.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && /^[=+\-@]/.test(trimmed.slice(1))) {
    return trimmed.slice(1);
  }
  return trimmed;
}

function parseCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function exportGstDocsToCsv(docs: GstDoc[]): string {
  const header = [
    'docNumber',
    'docType',
    'issueDate',
    'dueDate',
    'supplierName',
    'supplierGstin',
    'supplierStateCode',
    'clientName',
    'clientEmail',
    'clientGstin',
    'clientStateCode',
    'status',
    'taxableSubtotal',
    'cgstAmount',
    'sgstAmount',
    'igstAmount',
    'grandTotal',
    'linesJson',
  ].join(',');

  const rows = docs.map((d) => {
    const t = computeGstDocTotals(d);
    return [
      escapeCsvCell(d.docNumber),
      escapeCsvCell(d.docType),
      escapeCsvCell(d.issueDate),
      escapeCsvCell(d.dueDate),
      escapeCsvCell(d.supplierName),
      escapeCsvCell(d.supplierGstin),
      escapeCsvCell(d.supplierStateCode),
      escapeCsvCell(d.clientName),
      escapeCsvCell(d.clientEmail),
      escapeCsvCell(d.clientGstin),
      escapeCsvCell(d.clientStateCode),
      escapeCsvCell(d.status),
      escapeCsvCell(t.taxable.toFixed(2)),
      escapeCsvCell(t.cgst.toFixed(2)),
      escapeCsvCell(t.sgst.toFixed(2)),
      escapeCsvCell(t.igst.toFixed(2)),
      escapeCsvCell(t.grandTotal.toFixed(2)),
      escapeCsvCell(JSON.stringify(d.lines)),
    ].join(',');
  });

  return [header, ...rows].join('\n');
}

export function parseGstDocsCsv(csvText: string): GstDoc[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const result: GstDoc[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i]);
    if (cols.length < 12) continue;

    const docNumber = unescapeCsvFormula(cols[0]) || `INV-${i}`;
    const rawDocType = unescapeCsvFormula(cols[1]);
    const docType: GstDoc['docType'] =
      rawDocType === 'Quotation' || rawDocType === 'Proforma' || rawDocType === 'Credit Note'
        ? rawDocType
        : 'Tax Invoice';
    const issueDate = unescapeCsvFormula(cols[2]) || new Date().toISOString().slice(0, 10);
    const dueDate = unescapeCsvFormula(cols[3]) || issueDate;
    const supplierName = unescapeCsvFormula(cols[4]) || 'Consulting Practice';
    const supplierGstin = unescapeCsvFormula(cols[5]);
    const supplierStateCode = unescapeCsvFormula(cols[6]) || '27';
    const clientName = unescapeCsvFormula(cols[7]) || 'Client';
    const clientEmail = unescapeCsvFormula(cols[8]);
    const clientGstin = unescapeCsvFormula(cols[9]);
    const clientStateCode = unescapeCsvFormula(cols[10]) || '27';
    const rawStatus = unescapeCsvFormula(cols[11]);
    const status: GstDoc['status'] =
      rawStatus === 'Sent' || rawStatus === 'Paid' || rawStatus === 'Overdue' || rawStatus === 'Cancelled'
        ? rawStatus
        : 'Draft';

    let parsedLines: InvoiceLine[] = [];
    if (cols[17]) {
      try {
        const rawJson = JSON.parse(unescapeCsvFormula(cols[17]));
        if (Array.isArray(rawJson)) {
          parsedLines = rawJson.map((item, idx) => ({
            id: String(item.id || `line-${idx + 1}`),
            description: String(item.description || 'Service Item'),
            hsnSac: String(item.hsnSac || '998313'),
            qty: Number(item.qty) || 1,
            rate: Number(item.rate) || 0,
            gstPct: Number(item.gstPct) || 18,
          }));
        }
      } catch {
        // fallback below
      }
    }
    if (parsedLines.length === 0) {
      const fallbackTaxable = Number(cols[12]) || 0;
      parsedLines = [
        {
          id: `line-${i}-1`,
          description: 'Imported Service Item',
          hsnSac: '998313',
          qty: 1,
          rate: fallbackTaxable,
          gstPct: 18,
        },
      ];
    }

    result.push({
      id: `inv-csv-${i}-${Date.now().toString(36)}`,
      docType,
      docNumber,
      issueDate,
      dueDate,
      supplierName,
      supplierGstin,
      supplierStateCode,
      clientName,
      clientEmail,
      clientGstin,
      clientStateCode,
      status,
      lines: parsedLines,
    });
  }
  return result;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapDocTypeToPg(docType: GstDoc['docType']): string {
  switch (docType) {
    case 'Quotation':
      return 'quotation';
    case 'Proforma':
      return 'proforma';
    case 'Credit Note':
      return 'credit_note';
    default:
      return 'tax_invoice';
  }
}

function mapPgToDocType(pgDocType: string): GstDoc['docType'] {
  switch (pgDocType) {
    case 'quotation':
      return 'Quotation';
    case 'proforma':
      return 'Proforma';
    case 'credit_note':
      return 'Credit Note';
    default:
      return 'Tax Invoice';
  }
}

function mapStatusToPg(status: GstDoc['status']): string {
  switch (status) {
    case 'Sent':
      return 'sent';
    case 'Paid':
      return 'paid';
    case 'Overdue':
      return 'overdue';
    case 'Cancelled':
      return 'cancelled';
    default:
      return 'draft';
  }
}

function mapPgToStatus(pgStatus: string): GstDoc['status'] {
  switch (pgStatus) {
    case 'sent':
      return 'Sent';
    case 'paid':
      return 'Paid';
    case 'overdue':
      return 'Overdue';
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'Draft';
  }
}

export function mapGstDocToPgPayload(doc: GstDoc): Record<string, unknown> {
  const totals = computeGstDocTotals(doc);
  const payload: Record<string, unknown> = {
    docType: mapDocTypeToPg(doc.docType),
    invoiceNumber: doc.docNumber,
    issueDate: doc.issueDate,
    dueDate: doc.dueDate || null,
    sellerName: doc.supplierName,
    sellerGstin: doc.supplierGstin || null,
    sellerStateCode: (doc.supplierStateCode || '27').trim().padStart(2, '0'),
    buyerName: doc.clientName,
    buyerGstin: doc.clientGstin || null,
    buyerStateCode: (doc.clientStateCode || '27').trim().padStart(2, '0'),
    supplyType: totals.supplyType,
    taxableSubtotal: totals.taxable.toFixed(2),
    cgstAmount: totals.cgst.toFixed(2),
    sgstAmount: totals.sgst.toFixed(2),
    igstAmount: totals.igst.toFixed(2),
    totalAmount: totals.grandTotal.toFixed(2),
    status: mapStatusToPg(doc.status),
    lineItems: doc.lines,
    notes: doc.notes ?? null,
    meta: {
      legacyId: doc.id,
      clientEmail: doc.clientEmail || '',
      supplierAddress: doc.supplierAddress || '',
      clientAddress: doc.clientAddress || '',
      payments: doc.payments ?? [],
    },
  };
  const candidateId = doc.pgId || (UUID_RE.test(doc.id) ? doc.id : undefined);
  if (candidateId) {
    payload.id = candidateId;
  }
  return payload;
}

export function mapPgRowToGstDoc(row: Record<string, unknown>): GstDoc {
  const meta =
    row.meta && typeof row.meta === 'object' ? (row.meta as Record<string, unknown>) : {};
  const rawLines = Array.isArray(row.lineItems) ? row.lineItems : [];
  const lines: InvoiceLine[] = rawLines.map((item, idx) => {
    const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    return {
      id: String(obj.id ?? `l-${idx + 1}`),
      description: String(obj.description ?? 'Service Item'),
      hsnSac: String(obj.hsnSac ?? '998313'),
      qty: Number(obj.qty) || 1,
      rate: Number(obj.rate) || 0,
      gstPct: Number(obj.gstPct ?? 18),
      discountPct: obj.discountPct !== undefined ? Number(obj.discountPct) : undefined,
    };
  });

  const pgId = String(row.id ?? '');
  return {
    id: typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : pgId,
    pgId,
    docType: mapPgToDocType(String(row.docType ?? 'tax_invoice')),
    docNumber: String(row.invoiceNumber ?? 'JB/2026-27/001'),
    issueDate: String(row.issueDate ?? new Date().toISOString().slice(0, 10)).slice(0, 10),
    dueDate: String(row.dueDate ?? row.issueDate ?? new Date().toISOString().slice(0, 10)).slice(0, 10),
    supplierName: String(row.sellerName ?? 'Consulting Practice'),
    supplierGstin: String(row.sellerGstin ?? ''),
    supplierStateCode: String(row.sellerStateCode ?? '27'),
    supplierAddress: typeof meta.supplierAddress === 'string' ? meta.supplierAddress : '',
    clientName: String(row.buyerName ?? 'Client'),
    clientEmail: typeof meta.clientEmail === 'string' ? meta.clientEmail : '',
    clientGstin: String(row.buyerGstin ?? ''),
    clientStateCode: String(row.buyerStateCode ?? '27'),
    clientAddress: typeof meta.clientAddress === 'string' ? meta.clientAddress : '',
    status: mapPgToStatus(String(row.status ?? 'draft')),
    notes: typeof row.notes === 'string' ? row.notes : '',
    lines,
    payments: Array.isArray(meta.payments) ? (meta.payments as PaymentEntry[]) : [],
  };
}

export async function hydrateGstDocsFromPg(): Promise<GstDoc[] | null> {
  if (typeof window === 'undefined') return null;
  try {
    const res = await fetch('/api/gst-invoice', { credentials: 'include' });
    if (!res.ok) return null;
    const body = (await res.json()) as { rows?: Array<Record<string, unknown>> };
    if (!Array.isArray(body.rows) || body.rows.length === 0) return [];
    return body.rows.map(mapPgRowToGstDoc);
  } catch {
    return null;
  }
}

export async function syncGstDocToPg(doc: GstDoc): Promise<GstDoc | null> {
  if (typeof window === 'undefined') return null;
  try {
    const payload = mapGstDocToPgPayload(doc);
    const hasUuid = Boolean(payload.id);
    const res = await fetch('/api/gst-invoice', {
      method: hasUuid ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    if (!res.ok && hasUuid && res.status === 404) {
      const retry = await fetch('/api/gst-invoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (!retry.ok) return null;
      const retryBody = (await retry.json()) as { row?: Record<string, unknown> };
      return retryBody.row ? mapPgRowToGstDoc(retryBody.row) : null;
    }
    if (!res.ok) return null;
    const body = (await res.json()) as { row?: Record<string, unknown> };
    return body.row ? mapPgRowToGstDoc(body.row) : null;
  } catch {
    return null;
  }
}

export async function deleteGstDocFromPg(doc: Pick<GstDoc, 'id' | 'pgId'>): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const targetId = doc.pgId || (UUID_RE.test(doc.id) ? doc.id : '');
  if (!targetId) return false;
  try {
    const res = await fetch(`/api/gst-invoice?id=${encodeURIComponent(targetId)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    return res.ok;
  } catch {
    return false;
  }
}
