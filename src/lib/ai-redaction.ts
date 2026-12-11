/**
 * Merge C — AI Input Redaction Utility
 *
 * Redacts emails, phone numbers, IPv4/IPv6 addresses, and hostnames/FQDNs
 * before sending text to the server-side AI proxy. Runs both client-side (preview)
 * and server-side (defense-in-depth when `redact !== false`).
 */

export interface RedactionCounts {
  emails: number;
  phones: number;
  ips: number;
  hostnames: number;
  total: number;
}

export interface RedactionResult {
  redactedText: string;
  counts: RedactionCounts;
}

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const IPV4_RE = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\/(?:3[0-2]|[12]?\d))?\b/g;
const IPV6_RE =
  /(?:^|(?<=[\s(\['",;/]))(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:|(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,5}(?::[0-9a-fA-F]{1,4}){1,2}|(?:[0-9a-fA-F]{1,4}:){1,4}(?::[0-9a-fA-F]{1,4}){1,3}|(?:[0-9a-fA-F]{1,4}:){1,3}(?::[0-9a-fA-F]{1,4}){1,4}|(?:[0-9a-fA-F]{1,4}:){1,2}(?::[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:(?::[0-9a-fA-F]{1,4}){1,6}|:(?::[0-9a-fA-F]{1,4}){1,7}|::)(?:\/(?:12[0-8]|1[01]\d|[1-9]?\d))?(?=$|[\s)\]'\",;/])/g;
// Matches international & Indian/US phone formats while avoiding plain 4-digit years or port numbers
const PHONE_RE = /(?<!\w)(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)?\d{3,5}[\s.-]\d{3,5}(?:[\s.-]\d{2,4})?(?!\w)|\b(?:\+91[\s-]?)?[6-9]\d{9}\b/g;
// Matches FQDNs / internal hostnames (e.g. fw-prod-01.corp.local, db.example.com) without clobbering decimal numbers
const HOSTNAME_RE = /\b(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+(?:com|net|org|io|dev|app|cloud|co|in|gov|edu|local|internal|corp|lan|home|arpa|intra|svc|cluster|aws|azure|gcp)\b/gi;

export function redactAiInput(input: string): RedactionResult {
  if (!input) {
    return {
      redactedText: '',
      counts: { emails: 0, phones: 0, ips: 0, hostnames: 0, total: 0 },
    };
  }

  let emails = 0;
  let phones = 0;
  let ips = 0;
  let hostnames = 0;

  let text = input.replace(EMAIL_RE, () => {
    emails += 1;
    return '[REDACTED_EMAIL]';
  });

  text = text.replace(IPV4_RE, () => {
    ips += 1;
    return '[REDACTED_IP]';
  });

  text = text.replace(IPV6_RE, (match) => {
    // Skip timestamps like 12:34:56
    if (/^\d{1,2}:\d{2}:\d{2}$/.test(match)) return match;
    ips += 1;
    return '[REDACTED_IP]';
  });

  text = text.replace(HOSTNAME_RE, () => {
    hostnames += 1;
    return '[REDACTED_HOST]';
  });

  text = text.replace(PHONE_RE, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) return match;
    phones += 1;
    return '[REDACTED_PHONE]';
  });

  return {
    redactedText: text,
    counts: {
      emails,
      phones,
      ips,
      hostnames,
      total: emails + phones + ips + hostnames,
    },
  };
}
