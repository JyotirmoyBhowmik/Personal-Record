import { apiFetch } from './csrf-client';

/**
 * Quick Capture Rule-Based Parser + Optional Redacted AI Fallback
 *
 * Deterministic rules run first (instant, zero network cost):
 *  - "buy X" / "add X to shopping" -> Shopping (`shopping-items`)
 *  - "X expires 12 Mar 2031"       -> Documents (`document-vault` as draft needing review)
 *  - "pay Y on 5th"                -> Bills (`subscriptions`)
 *  - "call Z tomorrow" / fallback  -> Task (`calendar-reminders`)
 */

export type QuickCaptureTarget = 'shopping' | 'documents' | 'bills' | 'task' | 'relocation';

export type RelocationQuickCaptureAction =
  | 'set_anchor_lwd'
  | 'set_anchor_joining'
  | 'add_deposit_cost'
  | 'add_mover_quote';

export interface QuickCaptureParsed {
  rawInput: string;
  target: QuickCaptureTarget;
  title: string;
  date?: string; // YYYY-MM-DD
  amount?: number;
  draft?: boolean;
  needsReview?: boolean;
  confidence: 'rule' | 'ai' | 'fallback';
  matchedRule: string;
  relocationAction?: RelocationQuickCaptureAction;
  relocationVendor?: string;
}

export const QUICK_CAPTURE_TARGET_META: Record<
  QuickCaptureTarget,
  { label: string; route: string; apiSlug: string; description: string }
> = {
  shopping: {
    label: 'Shopping',
    route: '/personal/home/kitchen?tab=shopping',
    apiSlug: 'shopping-items',
    description: 'Adds item to Shopping List',
  },
  documents: {
    label: 'Documents (Draft)',
    route: '/personal/vault/documents',
    apiSlug: 'document-vault',
    description: 'Creates a draft document record flagged for review',
  },
  bills: {
    label: 'Bills & Subscriptions',
    route: '/personal/money/bills',
    apiSlug: 'subscriptions',
    description: 'Schedules a bill or recurring payment due date',
  },
  task: {
    label: 'Task / Reminder',
    route: '/personal/plan-learn/calendar-reminders',
    apiSlug: 'calendar-reminders',
    description: 'Adds a dated task or follow-up to Calendar & Reminders',
  },
  relocation: {
    label: 'Relocation (Level 2)',
    route: '/personal/life-events/relocation',
    apiSlug: 'relocation',
    description: 'Updates active relocation anchor date, deposit cost, or mover quote after preview',
  },
};

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function formatYmd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function addDaysUtc(base: Date, days: number): Date {
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + days));
}

export function extractNaturalDate(input: string, now = new Date()): {
  date?: string;
  stripped: string;
} {
  let working = input.trim();

  // 1. ISO date YYYY-MM-DD
  const isoMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(working);
  if (isoMatch) {
    return {
      date: isoMatch[1],
      stripped: working.replace(isoMatch[0], '').replace(/\s{2,}/g, ' ').trim(),
    };
  }

  // 2. "12 Mar 2031" or "12 March 2031" or "12 Mar"
  const dmyMatch =
    /\b(?:on\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+(\d{4}))?\b/i.exec(
      working,
    );
  if (dmyMatch) {
    const day = Math.min(Math.max(Number(dmyMatch[1]), 1), 31);
    const monthIdx = MONTHS[dmyMatch[2].toLowerCase()];
    const year = dmyMatch[3] ? Number(dmyMatch[3]) : now.getUTCFullYear();
    const dt = new Date(Date.UTC(year, monthIdx, day));
    return {
      date: formatYmd(dt),
      stripped: working.replace(dmyMatch[0], '').replace(/\s{2,}/g, ' ').trim(),
    };
  }

  // 3. "Mar 12 2031" or "March 12, 2031"
  const mdyMatch =
    /\b(?:on\s+)?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/i.exec(
      working,
    );
  if (mdyMatch) {
    const monthIdx = MONTHS[mdyMatch[1].toLowerCase()];
    const day = Math.min(Math.max(Number(mdyMatch[2]), 1), 31);
    const year = mdyMatch[3] ? Number(mdyMatch[3]) : now.getUTCFullYear();
    const dt = new Date(Date.UTC(year, monthIdx, day));
    return {
      date: formatYmd(dt),
      stripped: working.replace(mdyMatch[0], '').replace(/\s{2,}/g, ' ').trim(),
    };
  }

  // 4. Relative words: today / tomorrow / next week
  if (/\btomorrow\b/i.test(working)) {
    return {
      date: formatYmd(addDaysUtc(now, 1)),
      stripped: working.replace(/\btomorrow\b/i, '').replace(/\s{2,}/g, ' ').trim(),
    };
  }
  if (/\btoday\b/i.test(working)) {
    return {
      date: formatYmd(now),
      stripped: working.replace(/\btoday\b/i, '').replace(/\s{2,}/g, ' ').trim(),
    };
  }
  if (/\bnext week\b/i.test(working)) {
    return {
      date: formatYmd(addDaysUtc(now, 7)),
      stripped: working.replace(/\bnext week\b/i, '').replace(/\s{2,}/g, ' ').trim(),
    };
  }

  // 5. Ordinal day of month: "on 5th", "on the 5th", "5th"
  const ordinalMatch = /\b(?:on\s+(?:the\s+)?)?(\d{1,2})(?:st|nd|rd|th)\b/i.exec(working);
  if (ordinalMatch) {
    const day = Math.min(Math.max(Number(ordinalMatch[1]), 1), 28);
    let candidate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day));
    if (candidate.getTime() < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) {
      candidate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, day));
    }
    return {
      date: formatYmd(candidate),
      stripped: working.replace(ordinalMatch[0], '').replace(/\s{2,}/g, ' ').trim(),
    };
  }

  return { stripped: working };
}

function extractAmount(input: string): { amount?: number; stripped: string } {
  const m = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/i.exec(input);
  if (!m) return { stripped: input };
  const val = Number(m[1].replace(/,/g, ''));
  return {
    amount: Number.isFinite(val) && val > 0 ? val : undefined,
    stripped: input.replace(m[0], '').replace(/\s{2,}/g, ' ').trim(),
  };
}

/**
 * Deterministic rule-based parser for Quick Capture.
 */
export function parseQuickCaptureInput(rawInput: string, now = new Date()): QuickCaptureParsed {
  const text = String(rawInput || '').trim();
  if (!text) {
    return {
      rawInput: '',
      target: 'task',
      title: '',
      confidence: 'fallback',
      matchedRule: 'empty',
    };
  }

  // Rule 0: Relocation quick capture rules
  // 0a. "last day 31 Jan" / "last working day 2026-01-31" / "lwd 31 Jan"
  const lwdMatch = /^(?:last\s+(?:working\s+)?day|lwd)(?:\s*(?::|is|on))?\s+(.+)$/i.exec(text);
  if (lwdMatch) {
    const { date } = extractNaturalDate(lwdMatch[1], now);
    if (date) {
      return {
        rawInput: text,
        target: 'relocation',
        title: `Set Last Working Day → ${date}`,
        date,
        confidence: 'rule',
        matchedRule: 'relocation-lwd',
        relocationAction: 'set_anchor_lwd',
      };
    }
  }

  // 0b. "joining 2 Mar" / "joining date 2026-03-02" / "join on 2 Mar"
  const joiningMatch = /^(?:joining(?:\s+date)?|join(?:\s+on)?)(?:\s*(?::|is|on))?\s+(.+)$/i.exec(text);
  if (joiningMatch) {
    const { date } = extractNaturalDate(joiningMatch[1], now);
    if (date) {
      return {
        rawInput: text,
        target: 'relocation',
        title: `Set Joining Date → ${date}`,
        date,
        confidence: 'rule',
        matchedRule: 'relocation-joining',
        relocationAction: 'set_anchor_joining',
      };
    }
  }

  // 0c. "mover quote 28000 Acme" or "mover quote Acme 28000"
  const moverQuoteMatch = /^mover\s+quote(?:\s*:)?\s+(.+)$/i.exec(text);
  if (moverQuoteMatch) {
    const rest = moverQuoteMatch[1].trim();
    const numMatch = /(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(rest);
    const amt = numMatch ? Number(numMatch[1].replace(/,/g, '')) : undefined;
    const vendor = (numMatch ? rest.replace(numMatch[0], '') : rest)
      .replace(/^[\s\-:]+|[\s\-:]+$/g, '')
      .trim();
    if (amt && amt > 0) {
      return {
        rawInput: text,
        target: 'relocation',
        title: `Mover Quote: ${vendor || 'Mover'}`,
        amount: amt,
        confidence: 'rule',
        matchedRule: 'relocation-mover-quote',
        relocationAction: 'add_mover_quote',
        relocationVendor: vendor || 'Mover',
      };
    }
  }

  // 0d. "deposit 60000" / "security deposit 60000" / "deposit ₹60,000"
  const depositMatch = /^(?:security\s+)?deposit(?:\s*:)?\s+(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)(?:\s+(.*))?$/i.exec(
    text,
  );
  if (depositMatch) {
    const amt = Number(depositMatch[1].replace(/,/g, ''));
    const extra = (depositMatch[2] || '').trim();
    if (Number.isFinite(amt) && amt > 0) {
      return {
        rawInput: text,
        target: 'relocation',
        title: extra ? `Housing Deposit (${extra})` : 'Housing Security Deposit',
        amount: amt,
        confidence: 'rule',
        matchedRule: 'relocation-deposit',
        relocationAction: 'add_deposit_cost',
      };
    }
  }

  // Rule 1: Shopping ("buy X", "add X to shopping", "shopping: X")
  const addShoppingMatch = /^add\s+(.+?)\s+to\s+(?:my\s+)?shopping(?:\s+list)?$/i.exec(text);
  if (addShoppingMatch) {
    return {
      rawInput: text,
      target: 'shopping',
      title: addShoppingMatch[1].trim(),
      confidence: 'rule',
      matchedRule: 'add-to-shopping',
    };
  }
  const buyMatch = /^(?:buy|purchase|shop(?:\s+for)?)\s+(.+)$/i.exec(text);
  if (buyMatch) {
    const { amount, stripped } = extractAmount(buyMatch[1]);
    return {
      rawInput: text,
      target: 'shopping',
      title: stripped || buyMatch[1].trim(),
      amount,
      confidence: 'rule',
      matchedRule: 'buy-prefix',
    };
  }

  // Rule 2: Document expiry ("X expires 12 Mar 2031", "passport expiry 2031-03-12")
  const expiryMatch = /^(.+?)\s+(?:expires?|expiring|expiry(?:\s+(?:on|date))?)\s+(.+)$/i.exec(text);
  if (expiryMatch) {
    const docName = expiryMatch[1].trim();
    const { date } = extractNaturalDate(expiryMatch[2], now);
    return {
      rawInput: text,
      target: 'documents',
      title: docName || text,
      date: date || formatYmd(addDaysUtc(now, 30)),
      draft: true,
      needsReview: true,
      confidence: 'rule',
      matchedRule: 'document-expiry',
    };
  }

  // Rule 3: Bills ("pay Y on 5th", "bill Y due 15th")
  const payMatch = /^(?:pay|bill|renew)\s+(.+)$/i.exec(text);
  if (payMatch) {
    const { amount, stripped: noAmt } = extractAmount(payMatch[1]);
    const { date, stripped } = extractNaturalDate(noAmt, now);
    return {
      rawInput: text,
      target: 'bills',
      title: stripped.replace(/\s+(?:on|by|due)$/i, '').trim() || payMatch[1].trim(),
      date: date || formatYmd(now),
      amount,
      confidence: 'rule',
      matchedRule: 'pay-bill',
    };
  }

  // Rule 4: Task / Follow-up ("call Z tomorrow", "email Z", "remind me to ...")
  const taskMatch = /^(?:call|email|ping|follow\s*up(?:\s+with)?|remind(?:\s+me)?(?:\s+to)?|todo:?|task:?)\s+(.+)$/i.exec(
    text,
  );
  if (taskMatch) {
    const { date, stripped } = extractNaturalDate(text, now);
    return {
      rawInput: text,
      target: 'task',
      title: stripped.replace(/^(?:remind(?:\s+me)?\s+to|todo:?|task:?)\s+/i, '').trim() || text,
      date: date || formatYmd(now),
      confidence: 'rule',
      matchedRule: 'task-verb',
    };
  }

  // Fallback: dated task
  const { date, stripped } = extractNaturalDate(text, now);
  return {
    rawInput: text,
    target: 'task',
    title: stripped || text,
    date: date || formatYmd(now),
    confidence: 'fallback',
    matchedRule: 'default-task',
  };
}

/**
 * Optional AI-assisted parser via `/api/ai` proxy with redaction enabled.
 */
export async function parseQuickCaptureWithAi(rawInput: string): Promise<QuickCaptureParsed> {
  const ruleParsed = parseQuickCaptureInput(rawInput);
  try {
    const res = await apiFetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskMode: 'quick-capture',
        redactSensitive: true,
        prompt: [
          'Classify this quick-capture note into strict JSON with keys: target ("shopping"|"documents"|"bills"|"task"), title (string), date (YYYY-MM-DD or null), amount (number or null), draft (boolean).',
          `Today is ${new Date().toISOString().slice(0, 10)}.`,
          `Input: ${rawInput}`,
          'Respond with JSON only.',
        ].join('\n'),
      }),
    });
    if (!res.ok) return ruleParsed;
    const json = (await res.json()) as { text?: string; output?: string };
    const rawText = String(json.text || json.output || '').trim();
    const match = /\{[\s\S]*\}/.exec(rawText);
    if (!match) return ruleParsed;
    const parsed = JSON.parse(match[0]) as Partial<QuickCaptureParsed>;
    const validTarget: QuickCaptureTarget =
      parsed.target === 'shopping' ||
      parsed.target === 'documents' ||
      parsed.target === 'bills' ||
      parsed.target === 'task'
        ? parsed.target
        : ruleParsed.target;

    return {
      rawInput,
      target: validTarget,
      title: (typeof parsed.title === 'string' && parsed.title.trim()) || ruleParsed.title,
      date: typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
        ? parsed.date
        : ruleParsed.date,
      amount: typeof parsed.amount === 'number' && parsed.amount > 0 ? parsed.amount : ruleParsed.amount,
      draft: validTarget === 'documents' ? true : Boolean(parsed.draft),
      needsReview: validTarget === 'documents',
      confidence: 'ai',
      matchedRule: 'ai-proxy-redacted',
    };
  } catch {
    return ruleParsed;
  }
}

/**
 * Persists the confirmed Quick Capture item to its target module API.
 */
export async function saveQuickCaptureItem(
  parsed: QuickCaptureParsed,
): Promise<{ ok: boolean; recordId?: string; route: string; error?: string }> {
  const meta = QUICK_CAPTURE_TARGET_META[parsed.target];
  const title = parsed.title.trim();
  if (!title) {
    return { ok: false, route: meta.route, error: 'Title cannot be empty.' };
  }

  let endpoint = '/api/calendar-reminders';
  let payload: Record<string, unknown> = {};

  switch (parsed.target) {
    case 'shopping':
      endpoint = '/api/shopping-items';
      payload = {
        name: title,
        category: 'Quick Capture',
        quantity: 1,
        unit: 'pcs',
        estimatedPrice: parsed.amount ?? 0,
        status: 'pending',
        sourceModule: 'quick-capture',
      };
      break;

    case 'documents':
      endpoint = '/api/document-vault';
      payload = {
        title,
        docCategory: 'identity',
        expiryDate: parsed.date || null,
        status: 'draft',
        encryptedPayload: 'DRAFT_PENDING_CLIENT_ENCRYPTION',
        iv: 'draft',
        salt: 'draft',
        searchSummary: `${title} (Quick Capture draft - needs review)`,
        meta: { draft: true, needsReview: true, capturedFrom: 'quick-capture' },
      };
      break;

    case 'bills':
      endpoint = '/api/subscriptions';
      payload = {
        name: title,
        category: 'bill',
        amount: parsed.amount ?? 0,
        currency: 'INR',
        billingCycle: 'monthly',
        nextDueDate: parsed.date || new Date().toISOString().slice(0, 10),
        status: 'active',
        meta: { capturedFrom: 'quick-capture' },
      };
      break;

    case 'relocation':
      endpoint = '/api/relocation/quick-capture';
      payload = {
        mode: 'commit',
        rawInput: parsed.rawInput,
        relocationAction: parsed.relocationAction,
        title,
        date: parsed.date ?? null,
        amount: parsed.amount ?? null,
        vendor: parsed.relocationVendor ?? null,
        allowUpdateExisting: true,
      };
      break;

    case 'task':
    default:
      endpoint = '/api/calendar-reminders';
      payload = {
        title,
        category: 'task',
        startsAt: parsed.date
          ? `${parsed.date}T09:00:00+05:30`
          : new Date().toISOString(),
        allDay: true,
        status: 'scheduled',
        notes: 'Created via Quick Capture',
      };
      break;
  }

  const res = await apiFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    return {
      ok: false,
      route: meta.route,
      error: errJson.error || `Failed to save (${res.status})`,
    };
  }

  const saved = (await res.json().catch(() => ({}))) as { item?: { id?: string }; id?: string };
  return {
    ok: true,
    recordId: saved.item?.id || saved.id,
    route: meta.route,
  };
}
