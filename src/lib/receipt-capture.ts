import { redactEmailThreadPii } from './engines/inboxTriageEngine';
import { apiFetch } from './csrf-client';

export type ReceiptTargetModule = 'assets-items' | 'business-expenses' | 'bills' | 'insurance';

export interface ReceiptExtractionDraft {
  merchant: string;
  itemTitle: string;
  date: string; // YYYY-MM-DD
  amount: number;
  gstAmount: number;
  gstRatePct: number | null;
  gstin: string;
  invoiceNumber: string;
  warrantyMonths: number;
  warrantyExpiryDate: string; // YYYY-MM-DD or ''
  category: string;
  suggestedTarget: ReceiptTargetModule;
  confidence: 'high' | 'medium' | 'low';
  rawText: string;
  extractionSource: 'rules' | 'ai-redacted';
  redactionCount: number;
}

export interface TargetModulePrefill {
  endpoint: string;
  moduleSlug: ReceiptTargetModule;
  moduleRoute: string;
  payload: Record<string, unknown>;
}

/**
 * Pure TypeScript PDF text extractor for text-based PDFs (works in browser & Node without heavy workers).
 * Extracts literal text strings inside `BT ... ET` / `( ... ) Tj` or `TJ` operators and falls back to printable ASCII lines.
 */
export function extractTextFromPdfBuffer(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const latin = new TextDecoder('latin1').decode(bytes);
  const chunks: string[] = [];

  // Extract parenthesized PDF text literals inside Tj/TJ operations
  const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
  let match: RegExpExecArray | null;
  while ((match = tjRegex.exec(latin)) !== null) {
    const cleaned = match[1]
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\([()\\])/g, '$1')
      .trim();
    if (cleaned.length >= 2) chunks.push(cleaned);
  }

  // Extract TJ array strings: [(Hello) -20 (World)] TJ
  const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
  while ((match = tjArrayRegex.exec(latin)) !== null) {
    const inner = match[1];
    const parts: string[] = [];
    const strRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let sm: RegExpExecArray | null;
    while ((sm = strRegex.exec(inner)) !== null) {
      parts.push(sm[1].replace(/\\([()\\])/g, '$1'));
    }
    const joined = parts.join('').trim();
    if (joined.length >= 2) chunks.push(joined);
  }

  if (chunks.length > 0) {
    return chunks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // Fallback: pull readable ASCII sequences if PDF uses uncompressed plain stream text
  const fallbackLines = latin
    .split(/[\r\n]+/)
    .map((line) => line.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= 4 && /[A-Za-z0-9]/.test(line) && !line.startsWith('%PDF') && !/^\d+\s+\d+\s+obj/.test(line));

  return fallbackLines.slice(0, 120).join('\n');
}

/**
 * Loads `tesseract.js` strictly on demand in the browser to avoid adding OCR weight to the initial bundle.
 */
export async function extractTextWithTesseract(
  file: File | Blob | string,
  onProgress?: (pct: number, status: string) => void,
): Promise<string> {
  onProgress?.(5, 'Loading OCR engine on demand...');
  const tesseractMod = await import('tesseract.js');
  const recognize =
    tesseractMod.recognize ??
    (tesseractMod.default as { recognize?: typeof tesseractMod.recognize } | undefined)?.recognize;

  if (typeof recognize !== 'function') {
    throw new Error('OCR engine could not be initialized in this browser.');
  }

  const result = await recognize(file, 'eng', {
    logger: (m: { status?: string; progress?: number }) => {
      if (typeof m.progress === 'number') {
        onProgress?.(Math.min(99, Math.round(10 + m.progress * 88)), m.status || 'Recognizing text...');
      }
    },
  });

  onProgress?.(100, 'Text extracted');
  return String(result?.data?.text ?? '').trim();
}

export function addMonthsToIsoDate(isoDate: string, months: number): string {
  if (!isoDate || !Number.isFinite(months) || months <= 0) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + Math.round(months), Number(m[3])));
  return dt.toISOString().slice(0, 10);
}

function parseDateToIso(rawText: string, fallbackIso: string): string {
  // Match YYYY-MM-DD
  const iso = /\b(20\d{2})[-/](0[1-9]|1[0-2])[-/](0[1-9]|[12]\d|3[01])\b/.exec(rawText);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  // Match DD/MM/YYYY or DD-MM-YYYY (India standard)
  const dmy = /\b(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|1[0-2])[-/.](20\d{2})\b/.exec(rawText);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }

  // Match DD Mon YYYY (e.g., 14 Nov 2026)
  const months: Record<string, string> = {
    jan: '01',
    feb: '02',
    mar: '03',
    apr: '04',
    may: '05',
    jun: '06',
    jul: '07',
    aug: '08',
    sep: '09',
    oct: '10',
    nov: '11',
    dec: '12',
  };
  const dMonY = /\b(0?[1-9]|[12]\d|3[01])\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s,]+(20\d{2})\b/i.exec(
    rawText,
  );
  if (dMonY) {
    const mm = months[dMonY[2].slice(0, 3).toLowerCase()];
    if (mm) return `${dMonY[3]}-${mm}-${dMonY[1].padStart(2, '0')}`;
  }

  return fallbackIso;
}

function parseMoneyValue(raw: string): number {
  const cleaned = raw.replace(/,/g, '').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

/**
 * Deterministic rule-based parser for Indian receipts, tax invoices, bills, and insurance premium receipts.
 */
export function parseReceiptOrInvoiceText(
  rawText: string,
  now: Date = new Date(),
): ReceiptExtractionDraft {
  const text = rawText.replace(/\r/g, '').trim();
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const lower = text.toLowerCase();
  const todayIso = now.toISOString().slice(0, 10);

  // 1. Merchant extraction: look for explicit Vendor/Merchant/From/Seller or top non-generic header line
  let merchant = '';
  const explicitMerchant = /(?:merchant|vendor|seller|sold\s+by|insurer|provider|biller)\s*[:\-]\s*([A-Za-z0-9 &.,'()-]{2,80})/i.exec(
    text,
  );
  if (explicitMerchant) {
    merchant = explicitMerchant[1].trim();
  } else {
    const candidateLine = lines.find(
      (line) =>
        line.length >= 3 &&
        line.length <= 70 &&
        !/^(tax\s+invoice|invoice|receipt|bill|gstin|date|total|amount|page\s+\d)/i.test(line) &&
        !/^\d{2}[A-Z]{5}\d{4}[A-Z]/.test(line),
    );
    merchant = candidateLine ?? 'Unknown Merchant';
  }

  // 2. Date extraction
  const date = parseDateToIso(text, todayIso);

  // 3. Invoice / Receipt / Policy Number
  const invMatch = /(?:invoice|inv|receipt|bill|policy)\s*(?:no|number|#)\.?\s*[:\-]?\s*([A-Z0-9/-]{3,32})/i.exec(
    text,
  );
  const invoiceNumber = invMatch ? invMatch[1].trim() : '';

  // 4. GSTIN extraction (15-char Indian GSTIN)
  const gstinMatch = /\b(\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z])\b/.exec(text);
  const gstin = gstinMatch ? gstinMatch[1] : '';

  // 5. Total Amount extraction (prioritize Grand Total / Total Payable / Net Amount / Premium Paid)
  let amount = 0;
  const totalRegexes = [
    /(?:grand\s+total|total\s+payable|net\s+payable|invoice\s+total|total\s+amount|premium\s+paid|amount\s+paid|total)\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/gi,
    /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/gi,
  ];
  for (const re of totalRegexes) {
    let m: RegExpExecArray | null;
    const found: number[] = [];
    while ((m = re.exec(text)) !== null) {
      const val = parseMoneyValue(m[1]);
      if (val > 0) found.push(val);
    }
    if (found.length > 0) {
      amount = Math.max(...found);
      break;
    }
  }

  // 6. GST amount & rate extraction (IGST or CGST + SGST or generic GST)
  let gstAmount = 0;
  const cgstMatch = /cgst(?:\s*@?\s*(\d{1,2}(?:\.\d+)?)\s*%)?\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(
    text,
  );
  const sgstMatch = /sgst(?:\s*@?\s*(\d{1,2}(?:\.\d+)?)\s*%)?\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(
    text,
  );
  const igstMatch = /igst(?:\s*@?\s*(\d{1,2}(?:\.\d+)?)\s*%)?\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(
    text,
  );
  const genericGstMatch = /(?:total\s+)?gst(?:\s*@?\s*(\d{1,2}(?:\.\d+)?)\s*%)?\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(
    text,
  );

  let gstRatePct: number | null = null;
  if (cgstMatch || sgstMatch) {
    gstAmount =
      (cgstMatch ? parseMoneyValue(cgstMatch[2]) : 0) +
      (sgstMatch ? parseMoneyValue(sgstMatch[2]) : 0);
    const cRate = cgstMatch?.[1] ? Number(cgstMatch[1]) : 0;
    const sRate = sgstMatch?.[1] ? Number(sgstMatch[1]) : 0;
    if (cRate + sRate > 0) gstRatePct = cRate + sRate;
  } else if (igstMatch) {
    gstAmount = parseMoneyValue(igstMatch[2]);
    if (igstMatch[1]) gstRatePct = Number(igstMatch[1]);
  } else if (genericGstMatch) {
    gstAmount = parseMoneyValue(genericGstMatch[2]);
    if (genericGstMatch[1]) gstRatePct = Number(genericGstMatch[1]);
  }
  gstAmount = Math.round(gstAmount * 100) / 100;

  // 7. Warranty period extraction ("1 year warranty", "24 months warranty", "warranty: 2 yrs")
  let warrantyMonths = 0;
  const warrantyYr =
    /(?:(\d{1,2})\s*(?:year|yr)s?\s+warranty|warranty\s*(?:period)?\s*[:\-]?\s*(\d{1,2})\s*(?:year|yr)s?)/i.exec(
      text,
    );
  const warrantyMo =
    /(?:(\d{1,3})\s*(?:month|mo)s?\s+warranty|warranty\s*(?:period)?\s*[:\-]?\s*(\d{1,3})\s*(?:month|mo)s?)/i.exec(
      text,
    );
  if (warrantyYr) {
    warrantyMonths = Number(warrantyYr[1] || warrantyYr[2]) * 12;
  } else if (warrantyMo) {
    warrantyMonths = Number(warrantyMo[1] || warrantyMo[2]);
  }
  const warrantyExpiryDate = warrantyMonths > 0 ? addMonthsToIsoDate(date, warrantyMonths) : '';

  // 8. Suggest target module based on document signals
  let suggestedTarget: ReceiptTargetModule = 'business-expenses';
  let category = 'General';
  if (/\b(insurance|policy\s+no|sum\s+assured|premium|health\s+cover|motor\s+policy|lic|hdfc\s+ergo|icici\s+lombard|star\s+health)\b/i.test(lower)) {
    suggestedTarget = 'insurance';
    category = /\b(health|mediclaim)\b/i.test(lower)
      ? 'health'
      : /\b(motor|car|bike|vehicle)\b/i.test(lower)
        ? 'motor'
        : /\b(term|life)\b/i.test(lower)
          ? 'term'
          : 'other';
  } else if (warrantyMonths > 0 || /\b(laptop|macbook|monitor|phone|iphone|appliance|serial\s+no|imei|router|ssd|camera|fridge|washing\s+machine)\b/i.test(lower)) {
    suggestedTarget = 'assets-items';
    category = 'Electronics';
  } else if (/\b(electricity|broadband|fiber|postpaid|subscription|monthly\s+plan|water\s+bill|gas\s+bill|airtel|jio|bescom|tata\s+power|netflix|spotify)\b/i.test(lower)) {
    suggestedTarget = 'bills';
    category = 'utilities';
  } else {
    suggestedTarget = 'business-expenses';
    category = gstin || gstAmount > 0 ? 'Software & Cloud' : 'Operations';
  }

  // Item title
  const itemMatch = /(?:item|description|product|plan|policy\s+name)\s*[:\-]\s*([^\n]{3,90})/i.exec(text);
  const itemTitle = itemMatch ? itemMatch[1].trim() : merchant;

  // Confidence scoring
  const scoreSignals = [
    merchant !== 'Unknown Merchant',
    amount > 0,
    date !== todayIso || text.includes(todayIso),
    Boolean(gstin || gstAmount > 0 || invoiceNumber || warrantyMonths > 0),
  ].filter(Boolean).length;

  const confidence: 'high' | 'medium' | 'low' =
    scoreSignals >= 3 ? 'high' : scoreSignals >= 2 ? 'medium' : 'low';

  return {
    merchant,
    itemTitle,
    date,
    amount,
    gstAmount,
    gstRatePct,
    gstin,
    invoiceNumber,
    warrantyMonths,
    warrantyExpiryDate,
    category,
    suggestedTarget,
    confidence,
    rawText: text,
    extractionSource: 'rules',
    redactionCount: 0,
  };
}

/**
 * Prepares OCR text for optional AI extraction respecting the user's redaction setting.
 */
export function prepareReceiptTextForAi(
  rawText: string,
  redactSensitive: boolean,
): { textForAi: string; redactionCount: number } {
  if (!redactSensitive) {
    return { textForAi: rawText.slice(0, 6000), redactionCount: 0 };
  }
  const redacted = redactEmailThreadPii(rawText.slice(0, 6000), {
    redactEmailsAndPhones: true,
    redactIndianIds: true,
  });
  return {
    textForAi: redacted.redactedText,
    redactionCount: redacted.totalRedactions,
  };
}

/**
 * Optional AI-assisted receipt extraction via `/api/ai` using the configured redaction setting.
 */
export async function extractReceiptWithOptionalAi(
  rawText: string,
  baseDraft: ReceiptExtractionDraft,
  redactSensitive: boolean,
): Promise<ReceiptExtractionDraft> {
  const { textForAi, redactionCount } = prepareReceiptTextForAi(rawText, redactSensitive);
  const prompt = [
    'Extract receipt/invoice fields as strict JSON with keys:',
    'merchant (string), itemTitle (string), date (YYYY-MM-DD), amount (number), gstAmount (number),',
    'gstin (string), invoiceNumber (string), warrantyMonths (number), category (string),',
    'suggestedTarget ("assets-items" | "business-expenses" | "bills" | "insurance").',
    'Return ONLY valid JSON without markdown fences.',
    '---',
    textForAi,
  ].join('\n');

  const res = await apiFetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      task: 'receipt-extraction',
      redacted: redactSensitive,
    }),
  });

  if (!res.ok) {
    throw new Error('AI extraction is unavailable; review the rule-based fields below.');
  }

  const data = (await res.json()) as { text?: string; reply?: string; output?: string };
  const replyText = String(data.text ?? data.reply ?? data.output ?? '').trim();
  const jsonStart = replyText.indexOf('{');
  const jsonEnd = replyText.lastIndexOf('}');
  if (jsonStart < 0 || jsonEnd <= jsonStart) {
    return { ...baseDraft, extractionSource: 'ai-redacted', redactionCount };
  }

  try {
    const parsed = JSON.parse(replyText.slice(jsonStart, jsonEnd + 1)) as Partial<ReceiptExtractionDraft>;
    const date = typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
      ? parsed.date
      : baseDraft.date;
    const warrantyMonths =
      typeof parsed.warrantyMonths === 'number' && parsed.warrantyMonths >= 0
        ? Math.round(parsed.warrantyMonths)
        : baseDraft.warrantyMonths;
    const validTargets: ReceiptTargetModule[] = ['assets-items', 'business-expenses', 'bills', 'insurance'];
    const suggestedTarget =
      parsed.suggestedTarget && validTargets.includes(parsed.suggestedTarget)
        ? parsed.suggestedTarget
        : baseDraft.suggestedTarget;

    return {
      ...baseDraft,
      merchant: typeof parsed.merchant === 'string' && parsed.merchant.trim() ? parsed.merchant.trim() : baseDraft.merchant,
      itemTitle: typeof parsed.itemTitle === 'string' && parsed.itemTitle.trim() ? parsed.itemTitle.trim() : baseDraft.itemTitle,
      date,
      amount: typeof parsed.amount === 'number' && parsed.amount >= 0 ? parsed.amount : baseDraft.amount,
      gstAmount: typeof parsed.gstAmount === 'number' && parsed.gstAmount >= 0 ? parsed.gstAmount : baseDraft.gstAmount,
      gstin: typeof parsed.gstin === 'string' ? parsed.gstin.trim() : baseDraft.gstin,
      invoiceNumber:
        typeof parsed.invoiceNumber === 'string' ? parsed.invoiceNumber.trim() : baseDraft.invoiceNumber,
      warrantyMonths,
      warrantyExpiryDate:
        warrantyMonths > 0 ? addMonthsToIsoDate(date, warrantyMonths) : baseDraft.warrantyExpiryDate,
      category: typeof parsed.category === 'string' && parsed.category.trim() ? parsed.category.trim() : baseDraft.category,
      suggestedTarget,
      extractionSource: 'ai-redacted',
      redactionCount,
    };
  } catch {
    return { ...baseDraft, extractionSource: 'ai-redacted', redactionCount };
  }
}

/**
 * Builds the exact Postgres API payload for each of the 4 supported target modules.
 */
export function buildTargetModulePrefill(
  target: ReceiptTargetModule,
  reviewed: ReceiptExtractionDraft,
): TargetModulePrefill {
  if (target === 'assets-items') {
    const warrantyExpiry =
      reviewed.warrantyExpiryDate ||
      (reviewed.warrantyMonths > 0 ? addMonthsToIsoDate(reviewed.date, reviewed.warrantyMonths) : '');
    return {
      endpoint: '/api/assets-items',
      moduleSlug: 'assets-items',
      moduleRoute: '/personal/home-things/assets-items',
      payload: {
        scope: 'personal',
        name: reviewed.itemTitle || reviewed.merchant,
        brand: reviewed.merchant,
        category: reviewed.category || 'Electronics',
        purchaseDate: reviewed.date,
        purchasePrice: String(reviewed.amount || 0),
        currentValue: String(reviewed.amount || 0),
        warrantyExpiryDate: warrantyExpiry || null,
        meta: {
          capturedVia: 'receipt-ocr',
          invoiceNumber: reviewed.invoiceNumber || null,
          gstin: reviewed.gstin || null,
          gstAmountInr: reviewed.gstAmount || 0,
          warrantyMonths: reviewed.warrantyMonths || 0,
        },
        tags: ['receipt-capture', ...(reviewed.warrantyMonths > 0 ? ['warranty'] : [])],
      },
    };
  }

  if (target === 'bills') {
    const nextDue = addMonthsToIsoDate(reviewed.date, 1) || reviewed.date;
    return {
      endpoint: '/api/bills',
      moduleSlug: 'bills',
      moduleRoute: '/personal/money/bills',
      payload: {
        name: reviewed.itemTitle || reviewed.merchant,
        provider: reviewed.merchant,
        category: reviewed.category || 'utilities',
        amount: String(reviewed.amount || 0),
        currency: 'INR',
        billingCycle: 'monthly',
        nextDueDate: nextDue,
        autoPay: false,
        status: 'active',
        meta: {
          capturedVia: 'receipt-ocr',
          invoiceNumber: reviewed.invoiceNumber || null,
          gstAmountInr: reviewed.gstAmount || 0,
          lastBillDate: reviewed.date,
        },
        tags: ['receipt-capture', 'bill'],
      },
    };
  }

  if (target === 'insurance') {
    const policyType = ['life', 'term', 'health', 'motor', 'home', 'travel', 'other'].includes(
      reviewed.category.toLowerCase(),
    )
      ? reviewed.category.toLowerCase()
      : 'other';
    const renewalDate = addMonthsToIsoDate(reviewed.date, 12) || reviewed.date;
    return {
      endpoint: '/api/insurance',
      moduleSlug: 'insurance',
      moduleRoute: '/personal/money/insurance',
      payload: {
        policyType,
        insurer: reviewed.merchant,
        premiumAmount: String(reviewed.amount || 0),
        premiumFrequency: 'yearly',
        startDate: reviewed.date,
        renewalDate,
        status: 'active',
        meta: {
          capturedVia: 'receipt-ocr',
          receiptNumber: reviewed.invoiceNumber || null,
          gstAmountInr: reviewed.gstAmount || 0,
        },
        tags: ['receipt-capture', 'insurance'],
      },
    };
  }

  // Default: business-expenses
  return {
    endpoint: '/api/business-expenses',
    moduleSlug: 'business-expenses',
    moduleRoute: '/professional/business/business-expenses',
    payload: {
      vendor: reviewed.merchant,
      category: reviewed.category || 'Software & Cloud',
      expenseDate: reviewed.date,
      amountInr: String(reviewed.amount || 0),
      gstAmountInr: String(reviewed.gstAmount || 0),
      itcEligible: Boolean(reviewed.gstAmount > 0 || reviewed.gstin),
      paymentMode: 'upi',
      status: 'recorded',
      meta: {
        capturedVia: 'receipt-ocr',
        invoiceNumber: reviewed.invoiceNumber || null,
        gstin: reviewed.gstin || null,
        itemTitle: reviewed.itemTitle || null,
      },
      tags: ['receipt-capture', ...(reviewed.gstAmount > 0 ? ['gst-itc'] : [])],
    },
  };
}
