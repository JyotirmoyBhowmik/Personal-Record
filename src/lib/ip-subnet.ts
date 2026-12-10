/**
 * Edge- and Node-compatible IP normalization, Vercel trusted client IP extraction,
 * and subnet derivation (/24 for IPv4, /64 for IPv6).
 */

function isValidIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number(part);
    if (n < 0 || n > 255) return false;
  }
  return true;
}

function expandIpv6Hextets(rawIpv6: string): number[] | null {
  const zoneStripped = rawIpv6.split('%')[0].trim().toLowerCase();
  if (!zoneStripped || zoneStripped.includes('.')) return null;

  const doubleColonParts = zoneStripped.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (const tok of tokens) {
      if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
      out.push(parseInt(tok, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const hextets = parseSide(doubleColonParts[0]);
    return hextets && hextets.length === 8 ? hextets : null;
  }

  const left = parseSide(doubleColonParts[0]);
  const right = parseSide(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isValidInetIp(rawIp?: string | null): boolean {
  if (!rawIp || typeof rawIp !== 'string') return false;
  const candidate = rawIp.trim().replace(/^::ffff:/i, '');
  if (isValidIpv4(candidate)) return true;
  return expandIpv6Hextets(candidate) !== null;
}

export function normalizeInetIp(rawIp?: string | null): string {
  const candidate = (rawIp || '').trim().replace(/^::ffff:/i, '');
  if (isValidIpv4(candidate)) {
    return candidate
      .split('.')
      .map((p) => String(Number(p)))
      .join('.');
  }
  const hextets = expandIpv6Hextets(candidate);
  if (hextets) {
    return candidate.split('%')[0].trim().toLowerCase();
  }
  return '127.0.0.1';
}

/**
 * Derives the canonical locking subnet for an IP address:
 * - IPv4 -> `/24` (e.g. `203.0.113.5` -> `203.0.113.0/24`)
 * - IPv6 -> `/64` (e.g. `2001:db8:abcd:0012:1:2:3:4` -> `2001:db8:abcd:12::/64`)
 */
export function deriveClientSubnet(rawIp: string): string {
  const normalized = normalizeInetIp(rawIp);
  if (isValidIpv4(normalized)) {
    const octets = normalized.split('.').map((p) => Number(p));
    return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`;
  }

  const hextets = expandIpv6Hextets(normalized);
  if (!hextets) {
    return '127.0.0.0/24';
  }

  const prefix64 = hextets.slice(0, 4);
  // Collapse trailing zero hextets in the first 4 hextets for canonical CIDR notation
  let end = 4;
  while (end > 1 && prefix64[end - 1] === 0) {
    end--;
  }
  const rendered = prefix64
    .slice(0, end)
    .map((h) => h.toString(16))
    .join(':');
  return `${rendered}::/64`;
}

function extractRightmostValidIp(headerVal: string | null): string | null {
  if (!headerVal || !headerVal.trim()) return null;
  const parts = headerVal
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const clean = parts[i].replace(/^::ffff:/i, '');
    if (isValidInetIp(clean)) {
      return normalizeInetIp(clean);
    }
  }
  return null;
}

/**
 * Determines the trustworthy client IP on Vercel without trusting a client-spoofed
 * X-Forwarded-For prefix:
 * 1. `x-vercel-forwarded-for` — overwritten at the Vercel Edge with the true client IP.
 * 2. `x-real-ip` — overwritten by Vercel / reverse proxy with the connecting socket IP.
 * 3. `x-forwarded-for` — only if platform headers are absent, reads the RIGHTMOST valid IP
 *    appended by the proxy (never the attacker-controlled leftmost spoofed IP).
 */
export function getTrustedClientIp(headers: Headers): string {
  const vercelIp = extractRightmostValidIp(headers.get('x-vercel-forwarded-for'));
  if (vercelIp) return vercelIp;

  const realIp = extractRightmostValidIp(headers.get('x-real-ip'));
  if (realIp) return realIp;

  const xffRightmost = extractRightmostValidIp(headers.get('x-forwarded-for'));
  if (xffRightmost) return xffRightmost;

  return '127.0.0.1';
}
