import { apiFetch } from '../csrf-client';
import {
  deleteRecordFromPostgresApi,
  fetchCollectionFromPostgresApi,
} from '../postgres-sync-helper';

export interface Booking {
  id: string;
  pgId?: string;
  clientName: string;
  clientContact: string;
  service: string;
  feeInr: number;
  date: string;
  timeSlot: string;
  durationMinutes?: number;
  startsAt?: string;
  endsAt?: string;
  status: 'Confirmed' | 'Pending' | 'Completed' | 'Cancelled';
  paymentStatus?: 'unpaid' | 'paid' | 'waived' | 'refunded';
  meetingLink?: string;
  notes?: string;
}

export interface ServicePreset {
  title: string;
  slug: string;
  durationMinutes: number;
  feeInr: number;
}

export const APPOINTMENT_SERVICES: ReadonlyArray<ServicePreset> = [
  {
    title: '30-min Advisory Call',
    slug: 'consultation',
    durationMinutes: 30,
    feeInr: 2_000,
  },
  {
    title: '60-min Security Architecture Audit',
    slug: 'architecture-review',
    durationMinutes: 60,
    feeInr: 4_500,
  },
  {
    title: '90-min Firewall & Cloud Deep Dive',
    slug: 'firewall-cloud-deep-dive',
    durationMinutes: 90,
    feeInr: 7_500,
  },
];

export const APPOINTMENT_SLOTS: ReadonlyArray<string> = [
  '10:00 IST',
  '11:30 IST',
  '15:00 IST',
  '17:00 IST',
  '19:30 IST',
];

export function inferDurationMinutes(serviceTitle: string, explicitDuration?: number): number {
  if (explicitDuration && explicitDuration > 0) return explicitDuration;
  if (serviceTitle.includes('30-min') || serviceTitle.includes('30 min')) return 30;
  if (serviceTitle.includes('90-min') || serviceTitle.includes('90 min')) return 90;
  if (serviceTitle.includes('45-min') || serviceTitle.includes('45 min')) return 45;
  return 60;
}

export function computeAppointmentWindow(
  dateStr: string,
  timeSlot: string,
  durationMinutes = 60,
): { startsAtIso: string; endsAtIso: string; startMs: number; endMs: number } {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())
    ? dateStr.trim()
    : new Date().toISOString().slice(0, 10);
  const match = timeSlot.match(/(\d{1,2}):(\d{2})/);
  const hh = match ? match[1].padStart(2, '0') : '10';
  const mm = match ? match[2].padStart(2, '0') : '00';
  const istStart = new Date(`${cleanDate}T${hh}:${mm}:00+05:30`);
  const startMs = Number.isNaN(istStart.getTime()) ? Date.now() : istStart.getTime();
  const endMs = startMs + Math.max(15, durationMinutes) * 60_000;
  return {
    startsAtIso: new Date(startMs).toISOString(),
    endsAtIso: new Date(endMs).toISOString(),
    startMs,
    endMs,
  };
}

export function hasSlotConflict(
  existingBookings: Booking[],
  candidate: Pick<Booking, 'id' | 'date' | 'timeSlot' | 'service' | 'durationMinutes' | 'startsAt' | 'endsAt'>,
): { conflict: boolean; conflictingBooking?: Booking } {
  const candDuration = inferDurationMinutes(candidate.service, candidate.durationMinutes);
  const candWin =
    candidate.startsAt && candidate.endsAt
      ? {
          startMs: new Date(candidate.startsAt).getTime(),
          endMs: new Date(candidate.endsAt).getTime(),
        }
      : computeAppointmentWindow(candidate.date, candidate.timeSlot, candDuration);

  for (const b of existingBookings) {
    if (b.id === candidate.id) continue;
    if (b.status === 'Cancelled') continue;
    const bDuration = inferDurationMinutes(b.service, b.durationMinutes);
    const bWin =
      b.startsAt && b.endsAt
        ? {
            startMs: new Date(b.startsAt).getTime(),
            endMs: new Date(b.endsAt).getTime(),
          }
        : computeAppointmentWindow(b.date, b.timeSlot, bDuration);

    if (candWin.startMs < bWin.endMs && candWin.endMs > bWin.startMs) {
      return { conflict: true, conflictingBooking: b };
    }
  }
  return { conflict: false };
}

function formatIcsUtcTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function generateAppointmentIcs(booking: Booking): string {
  const dur = inferDurationMinutes(booking.service, booking.durationMinutes);
  const win = computeAppointmentWindow(booking.date, booking.timeSlot, dur);
  const dtStart = formatIcsUtcTimestamp(win.startMs);
  const dtEnd = formatIcsUtcTimestamp(win.endMs);
  const dtStamp = formatIcsUtcTimestamp(Date.now());
  const uid = `${booking.id}@personal-record.local`;
  const summary = `${booking.service} — ${booking.clientName}`.replace(/[\r\n]+/g, ' ');
  const description = [
    `Client: ${booking.clientName} (${booking.clientContact})`,
    `Service: ${booking.service}`,
    `Fee: INR ${booking.feeInr}`,
    booking.meetingLink ? `Meeting Link: ${booking.meetingLink}` : '',
    booking.notes ? `Notes: ${booking.notes}` : '',
  ]
    .filter(Boolean)
    .join('\\n');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Workspace//Appointment Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    `STATUS:${booking.status === 'Cancelled' ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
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

export function exportBookingsToCsv(bookings: Booking[]): string {
  const header = [
    'clientName',
    'clientContact',
    'service',
    'feeInr',
    'date',
    'timeSlot',
    'status',
    'paymentStatus',
    'meetingLink',
    'notes',
  ].join(',');

  const rows = bookings.map((b) =>
    [
      escapeCsvCell(b.clientName),
      escapeCsvCell(b.clientContact),
      escapeCsvCell(b.service),
      escapeCsvCell(b.feeInr),
      escapeCsvCell(b.date),
      escapeCsvCell(b.timeSlot),
      escapeCsvCell(b.status),
      escapeCsvCell(b.paymentStatus ?? 'unpaid'),
      escapeCsvCell(b.meetingLink ?? ''),
      escapeCsvCell(b.notes ?? ''),
    ].join(','),
  );
  return [header, ...rows].join('\n');
}

export function parseBookingsCsv(csvText: string): Booking[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const result: Booking[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i]);
    if (cols.length < 6) continue;
    const clientName = unescapeCsvFormula(cols[0]) || `Client ${i}`;
    const clientContact = unescapeCsvFormula(cols[1]) || '';
    const service = unescapeCsvFormula(cols[2]) || '60-min Security Architecture Audit';
    const feeInr = Number(unescapeCsvFormula(cols[3])) || 0;
    const date = unescapeCsvFormula(cols[4]) || new Date().toISOString().slice(0, 10);
    const timeSlot = unescapeCsvFormula(cols[5]) || '11:30 IST';
    const rawStatus = unescapeCsvFormula(cols[6] || 'Confirmed');
    const status: Booking['status'] =
      rawStatus === 'Pending' || rawStatus === 'Completed' || rawStatus === 'Cancelled'
        ? rawStatus
        : 'Confirmed';
    const rawPay = unescapeCsvFormula(cols[7] || 'unpaid');
    const paymentStatus: Booking['paymentStatus'] =
      rawPay === 'paid' || rawPay === 'waived' || rawPay === 'refunded' ? rawPay : 'unpaid';
    const meetingLink = unescapeCsvFormula(cols[8] || '');
    const notes = unescapeCsvFormula(cols[9] || '');

    result.push({
      id: `bk-csv-${i}-${Date.now().toString(36)}`,
      clientName,
      clientContact,
      service,
      feeInr,
      date,
      timeSlot,
      status,
      paymentStatus,
      meetingLink,
      notes,
    });
  }
  return result;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function mapStatusToPg(status: Booking['status']): string {
  switch (status) {
    case 'Pending':
      return 'scheduled';
    case 'Completed':
      return 'completed';
    case 'Cancelled':
      return 'cancelled';
    default:
      return 'confirmed';
  }
}

function mapPgToStatus(pgStatus: string): Booking['status'] {
  switch (pgStatus) {
    case 'scheduled':
      return 'Pending';
    case 'completed':
      return 'Completed';
    case 'cancelled':
    case 'no_show':
      return 'Cancelled';
    default:
      return 'Confirmed';
  }
}

export function mapBookingToPgPayload(b: Booking): Record<string, unknown> {
  const dur = inferDurationMinutes(b.service, b.durationMinutes);
  const win = computeAppointmentWindow(b.date, b.timeSlot, dur);
  const isEmail = b.clientContact.includes('@');
  const payload: Record<string, unknown> = {
    clientName: b.clientName,
    clientEmail: isEmail ? b.clientContact : null,
    clientPhone: isEmail ? null : b.clientContact || null,
    serviceTitle: b.service,
    startsAt: b.startsAt || win.startsAtIso,
    endsAt: b.endsAt || win.endsAtIso,
    timezone: 'Asia/Kolkata',
    feeAmount: Number(b.feeInr || 0).toFixed(2),
    paymentStatus: b.paymentStatus ?? (b.status === 'Completed' ? 'paid' : 'unpaid'),
    status: mapStatusToPg(b.status),
    meetingLink: b.meetingLink || null,
    notes: b.notes || null,
    meta: {
      legacyId: b.id,
      date: b.date,
      timeSlot: b.timeSlot,
      clientContact: b.clientContact,
      durationMinutes: dur,
    },
  };
  const candidateId = b.pgId || (UUID_RE.test(b.id) ? b.id : undefined);
  if (candidateId) {
    payload.id = candidateId;
  }
  return payload;
}

export function mapPgRowToBooking(row: Record<string, unknown>): Booking {
  const meta =
    row.meta && typeof row.meta === 'object' ? (row.meta as Record<string, unknown>) : {};
  const startsAt = typeof row.startsAt === 'string' ? row.startsAt : new Date().toISOString();
  const endsAt = typeof row.endsAt === 'string' ? row.endsAt : startsAt;
  const startObj = new Date(startsAt);
  const istMs = Number.isNaN(startObj.getTime()) ? Date.now() : startObj.getTime() + 5.5 * 3600_000;
  const istIso = new Date(istMs).toISOString();
  const fallbackDate = istIso.slice(0, 10);
  const fallbackSlot = `${istIso.slice(11, 16)} IST`;

  const pgId = String(row.id ?? '');
  const contact =
    (typeof meta.clientContact === 'string' && meta.clientContact) ||
    (typeof row.clientEmail === 'string' && row.clientEmail) ||
    (typeof row.clientPhone === 'string' && row.clientPhone) ||
    '';

  return {
    id: typeof meta.legacyId === 'string' && meta.legacyId ? meta.legacyId : pgId,
    pgId,
    clientName: String(row.clientName ?? 'Client'),
    clientContact: contact,
    service: String(row.serviceTitle ?? '60-min Security Architecture Audit'),
    feeInr: Number(row.feeAmount ?? 0),
    date: typeof meta.date === 'string' && meta.date ? meta.date : fallbackDate,
    timeSlot: typeof meta.timeSlot === 'string' && meta.timeSlot ? meta.timeSlot : fallbackSlot,
    durationMinutes:
      typeof meta.durationMinutes === 'number'
        ? meta.durationMinutes
        : inferDurationMinutes(String(row.serviceTitle ?? '')),
    startsAt,
    endsAt,
    status: mapPgToStatus(String(row.status ?? 'confirmed')),
    paymentStatus:
      row.paymentStatus === 'paid' || row.paymentStatus === 'waived' || row.paymentStatus === 'refunded'
        ? row.paymentStatus
        : 'unpaid',
    meetingLink: typeof row.meetingLink === 'string' ? row.meetingLink : '',
    notes: typeof row.notes === 'string' ? row.notes : '',
  };
}

export async function hydrateBookingsFromPg(): Promise<Booking[]> {
  if (typeof window === 'undefined') return [];
  const rows = await fetchCollectionFromPostgresApi('appointment-booking');
  if (!Array.isArray(rows) || rows.length === 0) return [];
  return rows.map(mapPgRowToBooking);
}

export async function syncBookingToPg(
  booking: Booking,
): Promise<{ ok: boolean; booking?: Booking; conflictError?: string }> {
  if (typeof window === 'undefined') {
    throw new Error('Appointments can only sync in a browser session.');
  }
  const payload = mapBookingToPgPayload(booking);
  const hasUuid = Boolean(payload.id);
  const url = hasUuid
    ? `/api/appointment-booking/${encodeURIComponent(String(payload.id))}`
    : '/api/appointment-booking';
  const res = await apiFetch(url, {
    method: hasUuid ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as {
      error?: string | { message?: string };
      detail?: string;
    };
    const errMsg = typeof errBody.error === 'string' ? errBody.error : errBody.error?.message || '';
    const errText = `${errMsg} ${errBody.detail || ''}`;
    if (
      res.status === 409 ||
      errText.includes('Double-booking prevented') ||
      errText.includes('23P01')
    ) {
      return {
        ok: false,
        conflictError: 'Time slot overlaps an existing scheduled/confirmed appointment in Postgres.',
      };
    }
    throw new Error(errMsg || `Failed to save appointment (${res.status}).`);
  }
  const body = (await res.json()) as {
    data?: Record<string, unknown>;
    row?: Record<string, unknown>;
  };
  const saved = body.data ?? body.row;
  return {
    ok: true,
    booking: saved ? mapPgRowToBooking(saved) : booking,
  };
}

export async function deleteBookingFromPg(b: Pick<Booking, 'id' | 'pgId'>): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const targetId = b.pgId || (UUID_RE.test(b.id) ? b.id : '');
  if (!targetId) return true;
  await deleteRecordFromPostgresApi('appointment-booking', targetId, true);
  return true;
}
