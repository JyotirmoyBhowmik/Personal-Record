export type TriageUrgency = 'low' | 'medium' | 'high' | 'critical';
export type TriageQuadrant = 'do_first' | 'schedule' | 'delegate' | 'eliminate';
export type TriageStatus = 'untriaged' | 'action_needed' | 'waiting' | 'replied' | 'done';

export interface TriageActionItem {
  id: string;
  task: string;
  owner: string;
  done: boolean;
}

export interface TriageDeadline {
  label: string;
  date: string; // YYYY-MM-DD or ''
}

export interface RedactionResult {
  redactedText: string;
  emailCount: number;
  phoneCount: number;
  idCount: number;
  totalRedactions: number;
  placeholders: Record<string, string>;
}

export interface TriageAnalysis {
  subject: string;
  sender: string;
  summary: string[];
  urgency: TriageUrgency;
  quadrant: TriageQuadrant;
  deadlines: TriageDeadline[];
  dueDate: string; // YYYY-MM-DD or ''
  actionItems: TriageActionItem[];
  draftReply: string;
  provider: 'gemini' | 'local';
  warning?: string;
}

export interface SavedInboxTriageItem {
  id: string;
  sender: string;
  subject: string;
  snippet: string; // Always redacted when redaction is enabled
  tone: string;
  urgency: TriageUrgency;
  quadrant: TriageQuadrant;
  priorityScore: number;
  dueDate: string; // YYYY-MM-DD or ''
  summary: string[];
  deadlines: TriageDeadline[];
  actionItems: TriageActionItem[];
  suggestedReply: string;
  status: TriageStatus;
  redactionSummary: string;
  provider: 'gemini' | 'local';
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface WritingSample {
  id: string;
  title: string;
  tone: string;
  sampleText: string;
  createdAt: string;
  updatedAt: string;
}

export interface InboxTriageModuleState {
  savedItems: SavedInboxTriageItem[];
  writingSamples: WritingSample[];
  autoRedactPii: boolean;
  redactIndianIds: boolean;
}

export const DEFAULT_INBOX_TRIAGE_STATE: InboxTriageModuleState = {
  savedItems: [],
  writingSamples: [],
  autoRedactPii: true,
  redactIndianIds: true,
};

export const TRIAGE_TONES = [
  'Direct & Architectural',
  'Executive Brief',
  'Warm & Diplomatic',
  'Firm Boundary / Decline',
] as const;

export const STARTER_WRITING_SAMPLES: Array<{ title: string; tone: string; sampleText: string }> = [
  {
    title: 'Concise Architecture Update',
    tone: 'Direct & Architectural',
    sampleText:
      'Hi team,\n\nReviewed the rollout checklist. Two blockers before sign-off:\n1. Confirm rollback script timing on staging.\n2. Share updated latency baselines by Thursday 4 PM IST.\n\nOnce confirmed, we are good for the Friday window.\n\nRegards,\nJyotirmoy',
  },
  {
    title: 'Polite Schedule Reschedule',
    tone: 'Warm & Diplomatic',
    sampleText:
      'Hi,\n\nThanks for reaching out. I am tied up with a production review during the proposed slot — could we move this to tomorrow at 11:30 AM IST instead?\n\nAppreciate your flexibility.\n\nBest,\nJyotirmoy',
  },
  {
    title: 'Clear Vendor / Billing Follow-up',
    tone: 'Executive Brief',
    sampleText:
      'Hello,\n\nFollowing up on the revised GST invoice shared last week. Please confirm the corrected HSN code and updated total so we can clear payment before Friday.\n\nThanks,\nJyotirmoy',
  },
];

export const EXAMPLE_EMAIL_THREAD = `From: Rohan Deshmukh <rohan.deshmukh@acme-infra.in>
To: jyotirmoy@example.com
Subject: Urgent: Firewall Change Window & Vendor AMC Renewal by 2026-12-14

Hi Jyotirmoy,

Quick update before the weekend maintenance window:
1. Can you approve the updated NAT rule set by 2026-12-12 so Ops can stage it?
2. Our DC vendor sent the annual AMC renewal quote (INR 1,85,000 + GST) and asked for confirmation by 2026-12-14.
3. If you need to coordinate directly with the vendor engineer, reach him at +91 98450 11223 or support.india@netvendor.co.in.

Please let me know if we should proceed or defer to next Tuesday.

Thanks,
Rohan`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canSyncWithServer(): boolean {
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

function makeUuid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// ---------------------------------------------------------------------------
// 1. Client-Side PII Redaction (Runs strictly in the browser BEFORE AI calls)
// ---------------------------------------------------------------------------

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
// Matches +91 / international phones, 10-digit Indian mobile numbers (6-9 start), and formatted landline numbers
const PHONE_RE =
  /(?:\+91[\s.-]?[6-9]\d{4}[\s.-]?\d{5}\b|\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?\d[\d\s.-]{7,13}\d\b|\b0\d{2,4}[\s.-]\d{6,8}\b|\b[6-9]\d{9}\b)/g;
const PAN_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
const AADHAAR_RE = /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g;

export function redactEmailThreadPii(
  rawText: string,
  options: { redactEmailsAndPhones?: boolean; redactIndianIds?: boolean } = {},
): RedactionResult {
  const redactEmailsAndPhones = options.redactEmailsAndPhones ?? true;
  const redactIndianIds = options.redactIndianIds ?? true;

  if (!redactEmailsAndPhones && !redactIndianIds) {
    return {
      redactedText: rawText,
      emailCount: 0,
      phoneCount: 0,
      idCount: 0,
      totalRedactions: 0,
      placeholders: {},
    };
  }

  const valueToToken = new Map<string, string>();
  const placeholders: Record<string, string> = {};
  let emailIdx = 0;
  let phoneIdx = 0;
  let idIdx = 0;
  let emailCount = 0;
  let phoneCount = 0;
  let idCount = 0;

  let text = rawText;

  if (redactEmailsAndPhones) {
    text = text.replace(EMAIL_RE, (match) => {
      emailCount += 1;
      const key = `email:${match.toLowerCase()}`;
      let token = valueToToken.get(key);
      if (!token) {
        emailIdx += 1;
        token = `[EMAIL_${emailIdx}]`;
        valueToToken.set(key, token);
        placeholders[token] = match;
      }
      return token;
    });

    text = text.replace(PHONE_RE, (match) => {
      // Avoid redacting ISO dates like 2026-12-14
      if (/^\d{4}-\d{2}-\d{2}$/.test(match.trim())) return match;
      phoneCount += 1;
      const normalized = match.replace(/[\s.-]+/g, '');
      const key = `phone:${normalized}`;
      let token = valueToToken.get(key);
      if (!token) {
        phoneIdx += 1;
        token = `[PHONE_${phoneIdx}]`;
        valueToToken.set(key, token);
        placeholders[token] = match;
      }
      return token;
    });
  }

  if (redactIndianIds) {
    text = text.replace(PAN_RE, (match) => {
      idCount += 1;
      const key = `pan:${match}`;
      let token = valueToToken.get(key);
      if (!token) {
        idIdx += 1;
        token = `[PAN_${idIdx}]`;
        valueToToken.set(key, token);
        placeholders[token] = match;
      }
      return token;
    });

    text = text.replace(AADHAAR_RE, (match) => {
      idCount += 1;
      const key = `id:${match.replace(/[\s-]+/g, '')}`;
      let token = valueToToken.get(key);
      if (!token) {
        idIdx += 1;
        token = `[ID_${idIdx}]`;
        valueToToken.set(key, token);
        placeholders[token] = match;
      }
      return token;
    });
  }

  return {
    redactedText: text,
    emailCount,
    phoneCount,
    idCount,
    totalRedactions: emailCount + phoneCount + idCount,
    placeholders,
  };
}

export function formatWritingSamplesForPrompt(samples: WritingSample[]): string {
  return samples
    .slice(0, 5)
    .map(
      (s, i) =>
        `Sample ${i + 1} (${s.title} — ${s.tone}):\n${s.sampleText.trim().slice(0, 600)}`,
    )
    .join('\n\n---\n\n');
}

// ---------------------------------------------------------------------------
// 2. Parsing AI Structured Output & Transparent Local Offline Triage
// ---------------------------------------------------------------------------

function normalizeUrgency(raw: unknown): TriageUrgency {
  const s = String(raw ?? 'medium').toLowerCase().trim();
  if (s === 'critical' || s === 'high' || s === 'medium' || s === 'low') return s;
  if (s.includes('urg') || s.includes('crit')) return 'critical';
  return 'medium';
}

function normalizeQuadrant(raw: unknown, urgency: TriageUrgency): TriageQuadrant {
  const s = String(raw ?? '').toLowerCase().trim();
  if (s === 'do_first' || s === 'schedule' || s === 'delegate' || s === 'eliminate') return s;
  if (urgency === 'critical' || urgency === 'high') return 'do_first';
  if (urgency === 'medium') return 'schedule';
  return 'eliminate';
}

export function urgencyToPriorityScore(urgency: TriageUrgency): number {
  switch (urgency) {
    case 'critical':
      return 95;
    case 'high':
      return 80;
    case 'medium':
      return 55;
    default:
      return 25;
  }
}

function extractHeaders(text: string): { subject: string; sender: string } {
  const subjMatch = text.match(/^subject:\s*(.+)$/im);
  const fromMatch = text.match(/^from:\s*(.+)$/im);
  const firstNonEmpty =
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 4 && !/^(from|to|cc|date):/i.test(l)) ?? 'Email Thread';
  return {
    subject: (subjMatch?.[1] ?? firstNonEmpty).trim().slice(0, 140),
    sender: (fromMatch?.[1] ?? '').trim().slice(0, 100),
  };
}

function extractIsoDates(text: string): TriageDeadline[] {
  const out: TriageDeadline[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const isoMatches = line.match(/\b(20\d{2}-\d{2}-\d{2})\b/g);
    if (isoMatches) {
      for (const date of isoMatches) {
        if (!seen.has(date)) {
          seen.add(date);
          out.push({ label: line.trim().slice(0, 90), date });
        }
      }
    }
  }
  return out.slice(0, 5);
}

export function parseAiTriageResponse(
  rawText: string,
  redactedThread: string,
): TriageAnalysis | null {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    const headers = extractHeaders(redactedThread);
    const urgency = normalizeUrgency(parsed.urgency);
    const quadrant = normalizeQuadrant(parsed.quadrant, urgency);

    const summary = Array.isArray(parsed.summary)
      ? parsed.summary.map((s) => String(s).trim()).filter(Boolean).slice(0, 6)
      : [];

    const deadlines: TriageDeadline[] = Array.isArray(parsed.deadlines)
      ? parsed.deadlines
          .map((d) => {
            if (typeof d === 'string') return { label: d, date: '' };
            const obj = d as Record<string, unknown>;
            const dateStr = String(obj.date ?? '').trim();
            return {
              label: String(obj.label ?? dateStr).trim(),
              date: /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : '',
            };
          })
          .filter((d) => Boolean(d.label))
      : extractIsoDates(redactedThread);

    const actionItems: TriageActionItem[] = Array.isArray(parsed.actionItems)
      ? parsed.actionItems
          .map((a, idx) => {
            if (typeof a === 'string') {
              return { id: `act-${idx + 1}`, task: a.trim(), owner: 'Me', done: false };
            }
            const obj = a as Record<string, unknown>;
            return {
              id: `act-${idx + 1}`,
              task: String(obj.task ?? obj.title ?? '').trim(),
              owner: String(obj.owner ?? 'Me').trim() || 'Me',
              done: Boolean(obj.done),
            };
          })
          .filter((a) => Boolean(a.task))
      : [];

    const firstDate = deadlines.find((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date))?.date ?? '';

    return {
      subject: String(parsed.subject ?? '').trim() || headers.subject,
      sender: headers.sender,
      summary: summary.length > 0 ? summary : ['Reviewed pasted email thread.'],
      urgency,
      quadrant,
      deadlines,
      dueDate: firstDate,
      actionItems,
      draftReply: String(parsed.draftReply ?? '').trim(),
      provider: 'gemini',
    };
  } catch {
    return null;
  }
}

export function buildLocalTriageFallback(
  redactedThread: string,
  tone: string,
  writingSamples: WritingSample[],
  warning?: string,
): TriageAnalysis {
  const headers = extractHeaders(redactedThread);
  const lower = redactedThread.toLowerCase();

  let urgency: TriageUrgency = 'medium';
  if (/\b(critical|outage|sev-?1|breach|immediate|overdue)\b/.test(lower)) {
    urgency = 'critical';
  } else if (/\b(urgent|asap|eod|today|deadline|approve|blocker|action required)\b/.test(lower)) {
    urgency = 'high';
  } else if (/\b(fyi|newsletter|no action|optional|for your info)\b/.test(lower)) {
    urgency = 'low';
  }

  const quadrant = normalizeQuadrant('', urgency);
  const deadlines = extractIsoDates(redactedThread);
  const dueDate = deadlines[0]?.date ?? '';

  const bodyLines = redactedThread
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 10 && !/^(from|to|cc|subject|date):/i.test(l));

  const actionLines = bodyLines.filter(
    (l) =>
      /\?$/.test(l) ||
      /^\d+[.)]\s+/.test(l) ||
      /^[-*•]\s+/.test(l) ||
      /\b(please|can you|could you|need|approve|confirm|send|share|review|follow up)\b/i.test(l),
  );

  const actionItems: TriageActionItem[] = (actionLines.length ? actionLines : bodyLines.slice(0, 2))
    .slice(0, 5)
    .map((line, idx) => ({
      id: `local-act-${idx + 1}`,
      task: line.replace(/^(?:\d+[.)]|[-*•])\s*/, '').slice(0, 160),
      owner: 'Me',
      done: false,
    }));

  const summary = [
    `Thread "${headers.subject}" contains ${bodyLines.length} content line(s) and ${actionItems.length} detected action/question item(s).`,
    ...(deadlines.length > 0
      ? [`Earliest detected date: ${deadlines[0].date} (${deadlines[0].label.slice(0, 70)}).`]
      : ['No explicit ISO deadline date detected in the thread.']),
    ...(bodyLines[0] ? [`Opening context: ${bodyLines[0].slice(0, 140)}`] : []),
  ];

  // Borrow greeting & closing from matching writing sample if present
  const matchedSample =
    writingSamples.find((s) => s.tone === tone) ?? writingSamples[0] ?? null;
  const sampleLines = matchedSample
    ? matchedSample.sampleText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    : [];
  const greeting = sampleLines[0]?.length && sampleLines[0].length <= 24 ? sampleLines[0] : 'Hi,';
  const closing =
    sampleLines.length >= 2 && sampleLines[sampleLines.length - 2].length <= 24
      ? `${sampleLines[sampleLines.length - 2]}\n${sampleLines[sampleLines.length - 1]}`
      : 'Best regards,\nJyotirmoy';

  const toneLine =
    tone === 'Executive Brief'
      ? 'Thanks for the note. Key next steps from my side:'
      : tone === 'Warm & Diplomatic'
        ? 'Thanks for sharing the details — happy to help move this forward:'
        : tone === 'Firm Boundary / Decline'
          ? 'Thanks for reaching out. Sharing clear availability and constraints below:'
          : 'Reviewed the thread. Confirming next steps:';

  const draftReply = [
    greeting,
    '',
    toneLine,
    ...actionItems.slice(0, 3).map((a, i) => `${i + 1}. ${a.task}`),
    ...(dueDate ? ['', `Targeting completion by ${dueDate}.`] : []),
    '',
    closing,
  ].join('\n');

  return {
    subject: headers.subject,
    sender: headers.sender,
    summary,
    urgency,
    quadrant,
    deadlines,
    dueDate,
    actionItems,
    draftReply,
    provider: 'local',
    warning,
  };
}

// ---------------------------------------------------------------------------
// 3. Postgres Mappers & Sync (`/api/inbox-triage` & `/api/inbox-writing-samples`)
// ---------------------------------------------------------------------------

export function mapTriageItemToPgPayload(item: SavedInboxTriageItem): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    sender: item.sender || null,
    subject: item.subject,
    snippet: item.snippet || null,
    quadrant: item.quadrant,
    urgency: item.urgency,
    priorityScore: item.priorityScore,
    dueDate: item.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate) ? item.dueDate : null,
    suggestedReply: item.suggestedReply || null,
    actionItems: item.actionItems,
    status: item.status,
    tags: item.tags ?? [],
    meta: {
      legacyId: item.id,
      tone: item.tone,
      summary: item.summary,
      deadlines: item.deadlines,
      redactionSummary: item.redactionSummary,
      provider: item.provider,
    },
  };
  if (UUID_RE.test(item.id)) payload.id = item.id;
  return payload;
}

export function mapPgRowToTriageItem(row: Record<string, unknown>): SavedInboxTriageItem {
  const meta =
    row.meta && typeof row.meta === 'object' && !Array.isArray(row.meta)
      ? (row.meta as Record<string, unknown>)
      : {};
  const id = typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : String(row.id);
  const urgency = normalizeUrgency(row.urgency);
  const quadrant = normalizeQuadrant(row.quadrant, urgency);
  const rawStatus = String(row.status ?? 'action_needed');
  const validStatuses: TriageStatus[] = ['untriaged', 'action_needed', 'waiting', 'replied', 'done'];
  const status: TriageStatus = validStatuses.includes(rawStatus as TriageStatus)
    ? (rawStatus as TriageStatus)
    : 'action_needed';

  const rawActions = row.actionItems ?? row.action_items;
  const actionItems: TriageActionItem[] = Array.isArray(rawActions)
    ? rawActions.map((a, idx) => {
        const obj = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
        return {
          id: String(obj.id ?? `act-${idx + 1}`),
          task: String(obj.task ?? ''),
          owner: String(obj.owner ?? 'Me'),
          done: Boolean(obj.done),
        };
      })
    : [];

  const toDateStr = (v: unknown) => {
    if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
    if (typeof v === 'string' && v.trim()) return v.slice(0, 10);
    return '';
  };
  const toTs = (v: unknown) => {
    if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString();
    if (typeof v === 'string' && v.trim()) return v;
    return new Date().toISOString();
  };

  return {
    id,
    sender: String(row.sender ?? ''),
    subject: String(row.subject ?? 'Untitled Thread'),
    snippet: String(row.snippet ?? ''),
    tone: String(meta.tone ?? 'Direct & Architectural'),
    urgency,
    quadrant,
    priorityScore: Number(row.priorityScore ?? row.priority_score ?? urgencyToPriorityScore(urgency)),
    dueDate: toDateStr(row.dueDate ?? row.due_date),
    summary: Array.isArray(meta.summary) ? meta.summary.map(String) : [],
    deadlines: Array.isArray(meta.deadlines) ? (meta.deadlines as TriageDeadline[]) : [],
    actionItems,
    suggestedReply: String(row.suggestedReply ?? row.suggested_reply ?? ''),
    status,
    redactionSummary: String(meta.redactionSummary ?? ''),
    provider: meta.provider === 'gemini' ? 'gemini' : 'local',
    tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    createdAt: toTs(row.createdAt ?? row.created_at),
    updatedAt: toTs(row.updatedAt ?? row.updated_at),
  };
}

export function mapWritingSampleToPgPayload(sample: WritingSample): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    title: sample.title,
    tone: sample.tone || 'Direct & Architectural',
    sampleText: sample.sampleText,
    tags: [],
  };
  if (UUID_RE.test(sample.id)) payload.id = sample.id;
  return payload;
}

export function mapPgRowToWritingSample(row: Record<string, unknown>): WritingSample {
  const toTs = (v: unknown) => {
    if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString();
    if (typeof v === 'string' && v.trim()) return v;
    return new Date().toISOString();
  };
  return {
    id: String(row.id ?? makeUuid('ws')),
    title: String(row.title ?? 'Writing Sample'),
    tone: String(row.tone ?? 'Direct & Architectural'),
    sampleText: String(row.sampleText ?? row.sample_text ?? ''),
    createdAt: toTs(row.createdAt ?? row.created_at),
    updatedAt: toTs(row.updatedAt ?? row.updated_at),
  };
}

export async function syncTriageItemToPostgres(item: SavedInboxTriageItem): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    const payload = mapTriageItemToPgPayload(item);
    const id = payload.id ? encodeURIComponent(String(payload.id)) : '';
    if (id) {
      const patchRes = await fetch(`/api/inbox-triage/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (patchRes.ok) return;
      if (patchRes.status !== 404) return;
    }
    await fetch('/api/inbox-triage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
  } catch {
    // Offline-safe
  }
}

export async function deleteTriageItemFromPostgres(id: string): Promise<void> {
  if (!canSyncWithServer() || !UUID_RE.test(id)) return;
  try {
    await fetch(`/api/inbox-triage/${encodeURIComponent(id)}?hard=true`, {
      method: 'DELETE',
      credentials: 'include',
    });
  } catch {
    // Offline-safe
  }
}

export async function fetchTriageItemsFromPostgres(): Promise<SavedInboxTriageItem[] | null> {
  if (!canSyncWithServer()) return null;
  try {
    const res = await fetch('/api/inbox-triage?limit=300', { credentials: 'include' });
    if (!res.ok) return null;
    const json = (await res.json()) as { items?: Record<string, unknown>[] };
    if (!Array.isArray(json.items)) return null;
    return json.items.map(mapPgRowToTriageItem);
  } catch {
    return null;
  }
}

export async function syncWritingSampleToPostgres(sample: WritingSample): Promise<void> {
  if (!canSyncWithServer()) return;
  try {
    const payload = mapWritingSampleToPgPayload(sample);
    const id = payload.id ? encodeURIComponent(String(payload.id)) : '';
    if (id) {
      const patchRes = await fetch(`/api/inbox-writing-samples/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (patchRes.ok) return;
      if (patchRes.status !== 404) return;
    }
    await fetch('/api/inbox-writing-samples', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
  } catch {
    // Offline-safe
  }
}

export async function deleteWritingSampleFromPostgres(id: string): Promise<void> {
  if (!canSyncWithServer() || !UUID_RE.test(id)) return;
  try {
    await fetch(`/api/inbox-writing-samples/${encodeURIComponent(id)}?hard=true`, {
      method: 'DELETE',
      credentials: 'include',
    });
  } catch {
    // Offline-safe
  }
}

export async function fetchWritingSamplesFromPostgres(): Promise<WritingSample[] | null> {
  if (!canSyncWithServer()) return null;
  try {
    const res = await fetch('/api/inbox-writing-samples?limit=20', { credentials: 'include' });
    if (!res.ok) return null;
    const json = (await res.json()) as { items?: Record<string, unknown>[] };
    if (!Array.isArray(json.items)) return null;
    return json.items.map(mapPgRowToWritingSample);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 4. Formula-Safe CSV Export & Re-Import
// ---------------------------------------------------------------------------

function csvCell(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function exportInboxTriageCsv(items: SavedInboxTriageItem[]): string {
  const headers = [
    'id',
    'subject',
    'sender',
    'urgency',
    'quadrant',
    'status',
    'dueDate',
    'tone',
    'summary',
    'actionItems',
    'suggestedReply',
    'createdAt',
  ];
  const lines = [
    headers.join(','),
    ...items.map((item) =>
      [
        item.id,
        item.subject,
        item.sender,
        item.urgency,
        item.quadrant,
        item.status,
        item.dueDate,
        item.tone,
        item.summary.join(' | '),
        item.actionItems.map((a) => `${a.done ? '[x]' : '[ ]'} ${a.task}`).join('; '),
        item.suggestedReply,
        item.createdAt,
      ]
        .map(csvCell)
        .join(','),
    ),
  ];
  return lines.join('\n');
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export function parseInboxTriageCsv(csvText: string): SavedInboxTriageItem[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const col = (r: string[], names: string[]) => {
    for (const n of names) {
      const idx = headers.indexOf(n);
      if (idx >= 0 && r[idx] !== undefined) return r[idx].replace(/^'(?=[=+\-@\t\r])/, '').trim();
    }
    return '';
  };

  const now = new Date().toISOString();
  const out: SavedInboxTriageItem[] = [];

  for (const r of rows.slice(1)) {
    const subject = col(r, ['subject', 'title']);
    if (!subject) continue;
    const rawId = col(r, ['id']);
    const id = rawId && UUID_RE.test(rawId) ? rawId : makeUuid('triage');
    const urgency = normalizeUrgency(col(r, ['urgency']));
    const quadrant = normalizeQuadrant(col(r, ['quadrant']), urgency);
    const rawStatus = col(r, ['status']).toLowerCase();
    const validStatuses: TriageStatus[] = ['untriaged', 'action_needed', 'waiting', 'replied', 'done'];
    const status: TriageStatus = validStatuses.includes(rawStatus as TriageStatus)
      ? (rawStatus as TriageStatus)
      : 'action_needed';

    const rawActions = col(r, ['actionitems', 'actions']);
    const actionItems: TriageActionItem[] = rawActions
      ? rawActions
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s, idx) => ({
            id: `csv-act-${idx + 1}`,
            done: /^\[x\]/i.test(s),
            task: s.replace(/^\[[ xX]\]\s*/, '').trim(),
            owner: 'Me',
          }))
      : [];

    out.push({
      id,
      subject,
      sender: col(r, ['sender']),
      snippet: subject,
      tone: col(r, ['tone']) || 'Direct & Architectural',
      urgency,
      quadrant,
      priorityScore: urgencyToPriorityScore(urgency),
      dueDate: col(r, ['duedate', 'due']),
      summary: col(r, ['summary'])
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean),
      deadlines: [],
      actionItems,
      suggestedReply: col(r, ['suggestedreply', 'reply', 'draftreply']),
      status,
      redactionSummary: 'Imported via CSV',
      provider: 'local',
      tags: [],
      createdAt: col(r, ['createdat']) || now,
      updatedAt: now,
    });
  }
  return out;
}
