import type { ReminderItem } from '../core/engines';
import { isSensitiveModuleSlug, type ModuleOverrideEntry } from './sensitive-modules';

/**
 * RFC 5545 compliant ICS (iCalendar) generator with Asia/Kolkata VTIMEZONE.
 *
 * Two modes:
 * - `authenticated`: Full authenticated download for a date range (includes notes, category, deepLink, optional amount).
 * - `subscription_feed`: Strictly sanitized unauthenticated subscription feed:
 *     - Excludes ALL Level 2 sensitive modules (`isSensitiveModuleSlug`).
 *     - Contains ONLY summary title (sanitized of numbers/currency/doc IDs) and date.
 *     - ZERO amounts, ZERO document numbers, ZERO serial numbers, ZERO notes.
 */

export interface IcsBuildOptions {
  calendarName?: string;
  mode: 'authenticated' | 'subscription_feed';
  sensitiveModuleOverrides?: Record<string, ModuleOverrideEntry> | null;
  now?: Date;
}

/**
 * Escape text according to RFC 5545 §3.3.11.
 */
export function escapeIcsText(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\\n')
    .replace(/\r/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * Fold content lines to max 75 octets per RFC 5545 §3.1 using CRLF + single space.
 */
export function foldIcsLine(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;

  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of line) {
    const chBytes = new TextEncoder().encode(ch).length;
    const limit = chunks.length === 0 ? 75 : 74; // Continuation lines have leading space (1 octet)
    if (currentBytes + chBytes > limit && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks.join('\r\n ');
}

function formatUtcTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`
  );
}

function parseIsoDateToYmd(isoOrDate: string): { ymd: string; hasTime: boolean; istLocal?: string; nextYmd: string } | null {
  const trimmed = String(isoOrDate || '').trim();
  if (!trimmed) return null;

  // Date-only YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const ymd = trimmed.replace(/-/g, '');
    const d = new Date(`${trimmed}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return null;
    d.setUTCDate(d.getUTCDate() + 1);
    const nextYmd = d.toISOString().slice(0, 10).replace(/-/g, '');
    return { ymd, hasTime: false, nextYmd };
  }

  // Full ISO timestamp — convert to Asia/Kolkata (+05:30)
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  const istMs = parsed.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const ymd = `${ist.getUTCFullYear()}${pad(ist.getUTCMonth() + 1)}${pad(ist.getUTCDate())}`;
  const istLocal = `${ymd}T${pad(ist.getUTCHours())}${pad(ist.getUTCMinutes())}${pad(ist.getUTCSeconds())}`;
  const nextDay = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1));
  const nextYmd = `${nextDay.getUTCFullYear()}${pad(nextDay.getUTCMonth() + 1)}${pad(nextDay.getUTCDate())}`;
  return { ymd, hasTime: true, istLocal, nextYmd };
}

/**
 * Scrub currency figures, serial numbers, and document identifiers from titles
 * before emitting to the unauthenticated subscription feed.
 */
export function sanitizeFeedTitle(rawTitle: string): string {
  return String(rawTitle || 'Reminder')
    // Strip INR/USD/EUR currency amounts
    .replace(/(?:₹|Rs\.?|INR|USD|\$|€|£)\s*[\d,]+(?:\.\d{1,2})?/gi, '')
    // Strip explicit serial / policy / doc / account / invoice IDs (e.g., #INV-1234, SN: ABC123, Policy 987654)
    .replace(/\b(?:SN|S\/N|Serial|Policy|Doc|ID|No\.?|Acct|Account|PAN|Aadhaar|GSTIN|Passport|Card)\s*[:#-]?\s*[A-Z0-9-]{4,}/gi, '')
    // Strip standalone long digit strings (5+ digits like account/policy/phone numbers)
    .replace(/\b\d{5,}\b/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim() || 'Scheduled Reminder';
}

/**
 * Filter and build an RFC 5545 .ics string.
 */
export function generateIcsCalendar(items: ReminderItem[], options: IcsBuildOptions): string {
  const now = options.now ?? new Date();
  const dtstamp = formatUtcTimestamp(now);
  const calName = options.calendarName || 'Personal Record Calendar';

  const filteredItems =
    options.mode === 'subscription_feed'
      ? items.filter((item) => {
          if (item.sensitive) return false;
          if (isSensitiveModuleSlug(item.sourceModule, options.sensitiveModuleOverrides)) {
            return false;
          }
          return true;
        })
      : items;

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Personal Record//Calendar & Reminders//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
    'X-WR-TIMEZONE:Asia/Kolkata',
    'BEGIN:VTIMEZONE',
    'TZID:Asia/Kolkata',
    'X-LIC-LOCATION:Asia/Kolkata',
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0530',
    'TZOFFSETTO:+0530',
    'TZNAME:IST',
    'DTSTART:19700101T000000',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  for (const item of filteredItems) {
    const dt = parseIsoDateToYmd(item.date);
    if (!dt) continue;

    const uidBase = `${item.sourceModule}-${item.recordId}`.replace(/[^a-zA-Z0-9._-]/g, '_');
    const uid = `${uidBase}@personal-record.local`;

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${dtstamp}`);

    if (options.mode === 'subscription_feed') {
      // Strictly titles and dates ONLY — all-day VALUE=DATE, no amounts, no notes, no URLs
      lines.push(`DTSTART;VALUE=DATE:${dt.ymd}`);
      lines.push(`DTEND;VALUE=DATE:${dt.nextYmd}`);
      lines.push(`SUMMARY:${escapeIcsText(sanitizeFeedTitle(item.title))}`);
    } else {
      if (dt.hasTime && dt.istLocal) {
        lines.push(`DTSTART;TZID=Asia/Kolkata:${dt.istLocal}`);
        // Default 30-minute duration for timed appointments/events
        const parsed = new Date(item.date);
        const endIst = new Date(parsed.getTime() + (5.5 * 60 + 30) * 60 * 1000);
        const pad = (n: number) => String(n).padStart(2, '0');
        const endLocal = `${endIst.getUTCFullYear()}${pad(endIst.getUTCMonth() + 1)}${pad(endIst.getUTCDate())}T${pad(endIst.getUTCHours())}${pad(endIst.getUTCMinutes())}${pad(endIst.getUTCSeconds())}`;
        lines.push(`DTEND;TZID=Asia/Kolkata:${endLocal}`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${dt.ymd}`);
        lines.push(`DTEND;VALUE=DATE:${dt.nextYmd}`);
      }
      lines.push(`SUMMARY:${escapeIcsText(item.title)}`);
      lines.push(`CATEGORIES:${escapeIcsText(item.kind.toUpperCase())},${escapeIcsText(item.sourceModule)}`);
      const descParts = [
        `Module: ${item.sourceLabel || item.sourceModule}`,
        `Kind: ${item.kind}`,
        `Severity: ${item.severity}`,
      ];
      if (typeof item.amountOptional === 'number' && item.amountOptional > 0) {
        descParts.push(`Amount: INR ${item.amountOptional.toFixed(2)}`);
      }
      if (item.deepLink) {
        descParts.push(`Link: ${item.deepLink}`);
      }
      lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    }

    lines.push('STATUS:CONFIRMED');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}
