import dns from 'node:dns/promises';
import net from 'node:net';
import {
  checkDatabaseRateLimit,
  clearDatabaseRateLimitsForTests,
} from '../../src/lib/rate-limit';

export async function checkRateLimit(
  clientKey: string,
  route: string,
  maxRequests = 30,
  windowMs = 60_000,
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const res = await checkDatabaseRateLimit(clientKey, route, maxRequests, windowMs);
  return { allowed: res.allowed, retryAfterSec: res.retryAfterSec };
}

export async function clearRateLimitBucketsForTests(): Promise<void> {
  await clearDatabaseRateLimitsForTests();
}

/**
 * Expands any valid IPv6 address (including embedded dotted IPv4 like `::ffff:127.0.0.1`)
 * into 8 x 16-bit big-endian words (`0..0xffff`).
 */
function parseIpv6Hextets(rawIp: string): number[] | null {
  let addr = rawIp.trim().replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (!net.isIPv6(addr)) return null;

  // Convert trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1) into 2 hex hextets
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const v4 = addr.slice(lastColon + 1);
    const octets = v4.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const dblIdx = addr.indexOf('::');
  let head: string[] = [];
  let tail: string[] = [];
  if (dblIdx !== -1) {
    const left = addr.slice(0, dblIdx);
    const right = addr.slice(dblIdx + 2);
    head = left ? left.split(':') : [];
    tail = right ? right.split(':') : [];
    const fillCount = 8 - (head.length + tail.length);
    if (fillCount < 1) return null;
    const expanded = [...head, ...Array(fillCount).fill('0'), ...tail];
    return expanded.map((h) => parseInt(h, 16));
  }
  const parts = addr.split(':');
  if (parts.length !== 8) return null;
  return parts.map((h) => parseInt(h, 16));
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '').toLowerCase();
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8 "this network"
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol assignments
    if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
    if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
    if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
    return false;
  }

  const words = parseIpv6Hextets(ip);
  if (words) {
    const isZeroPrefix5 = words[0] === 0 && words[1] === 0 && words[2] === 0 && words[3] === 0 && words[4] === 0;
    // :: (unspecified) and ::1 (loopback)
    if (isZeroPrefix5 && words[5] === 0 && words[6] === 0 && (words[7] === 0 || words[7] === 1)) {
      return true;
    }
    // IPv4-mapped IPv6 (::ffff:0:0/96) — handles both dotted and hex forms like ::ffff:7f00:1
    if (isZeroPrefix5 && words[5] === 0xffff) {
      const v4 = `${words[6] >> 8}.${words[6] & 0xff}.${words[7] >> 8}.${words[7] & 0xff}`;
      return isPrivateOrReservedIp(v4);
    }
    // IPv4-compatible IPv6 (::/96)
    if (isZeroPrefix5 && words[5] === 0 && (words[6] !== 0 || words[7] > 1)) {
      const v4 = `${words[6] >> 8}.${words[6] & 0xff}.${words[7] >> 8}.${words[7] & 0xff}`;
      return isPrivateOrReservedIp(v4);
    }
    // NAT64 (64:ff9b::/96 and 64:ff9b:1::/48 local-use)
    if (words[0] === 0x0064 && words[1] === 0xff9b) {
      if (words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0) return true;
      if (words[2] === 0x0001) return true;
    }
    // 6to4 (2002::/16 — embeds IPv4 in words[1], words[2] or blocks whole 2002::/16 tunnel range)
    if (words[0] === 0x2002) {
      return true;
    }
    // ULA fc00::/7
    if ((words[0] & 0xfe00) === 0xfc00) return true;
    // Link-local fe80::/10
    if ((words[0] & 0xffc0) === 0xfe80) return true;
    // Multicast ff00::/8
    if ((words[0] & 0xff00) === 0xff00) return true;
    // Discard-only 100::/64
    if (words[0] === 0x0100 && words[1] === 0 && words[2] === 0 && words[3] === 0) return true;
    // Documentation 2001:db8::/32
    if (words[0] === 0x2001 && words[1] === 0x0db8) return true;
    return false;
  }
  return true;
}

const HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
  'metadata.azure.com',
]);

export function parseHostAndPort(
  input: string,
  explicitPort?: number,
): { hostname: string; port: number } {
  const raw = input.trim().replace(/^https?:\/\//i, '').split('/')[0].trim();
  if (!raw) throw new Error('Hostname is required.');

  let hostname = raw;
  let port = explicitPort ?? 443;

  // Handle [ipv6]:port or host:port
  if (raw.startsWith('[')) {
    const closeIdx = raw.indexOf(']');
    if (closeIdx === -1) throw new Error('Invalid bracketed host syntax.');
    hostname = raw.slice(1, closeIdx);
    const rest = raw.slice(closeIdx + 1);
    if (rest.startsWith(':')) {
      const parsedPort = Number(rest.slice(1));
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        throw new Error('Port must be between 1 and 65535.');
      }
      port = parsedPort;
    }
  } else {
    const colonCount = (raw.match(/:/g) || []).length;
    if (colonCount === 1) {
      const [h, p] = raw.split(':');
      hostname = h;
      const parsedPort = Number(p);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        throw new Error('Port must be between 1 and 65535.');
      }
      port = parsedPort;
    }
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Port must be between 1 and 65535.');
  }

  return { hostname: hostname.toLowerCase().replace(/\.$/, ''), port };
}

export async function assertPublicHostname(
  hostname: string,
  resolver: (host: string) => Promise<Array<{ address: string; family?: number }>> = (h) =>
    dns.lookup(h, { all: true }),
): Promise<{ hostname: string; addresses: string[] }> {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    !clean ||
    BLOCKED_HOSTNAMES.has(clean) ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal') ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.home.arpa')
  ) {
    throw new Error('Blocked local, internal, or cloud metadata hostname.');
  }

  if (net.isIP(clean)) {
    if (isPrivateOrReservedIp(clean)) {
      throw new Error('Blocked private, loopback, link-local, or metadata IP address.');
    }
    return { hostname: clean, addresses: [clean] };
  }

  // Reject decimal/octal/hex obfuscated IPv4 literals (e.g. 2130706433, 0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(clean)) {
    throw new Error('Blocked numeric IP literal.');
  }

  if (!HOSTNAME_RE.test(clean)) {
    throw new Error('Invalid public hostname format.');
  }

  const resolved = await resolver(clean);
  if (!resolved.length) {
    throw new Error('Hostname could not be resolved.');
  }
  for (const rec of resolved) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Blocked target resolving to a private, loopback, link-local, or reserved IP address.');
    }
  }
  return { hostname: clean, addresses: resolved.map((r) => r.address) };
}

export function getClientIp(
  headers: Record<string, string | string[] | undefined>,
  fallback = 'unknown',
): string {
  const vercelFwd = headers['x-vercel-forwarded-for'];
  if (typeof vercelFwd === 'string' && vercelFwd.trim()) return vercelFwd.split(',')[0].trim();
  const realIp = headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
  const xff = headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  if (Array.isArray(xff) && xff[0]) return xff[0].split(',')[0].trim();
  return fallback;
}
