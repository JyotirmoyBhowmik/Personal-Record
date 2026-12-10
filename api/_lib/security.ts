import dns from 'node:dns/promises';
import net from 'node:net';

// Sliding-window in-memory rate limiter for API routes and per-asset checks
const buckets = new Map<string, number[]>();

export function checkRateLimit(
  clientKey: string,
  route: string,
  maxRequests = 30,
  windowMs = 60_000,
): { allowed: boolean; retryAfterSec: number } {
  const key = `${route}:${clientKey}`;
  const now = Date.now();
  const timestamps = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
    buckets.set(key, timestamps);
    return { allowed: false, retryAfterSec };
  }
  timestamps.push(now);
  buckets.set(key, timestamps);
  return { allowed: true, retryAfterSec: 0 };
}

export function clearRateLimitBucketsForTests(): void {
  buckets.clear();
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
  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::' || normalized === '0:0:0:0:0:0:0:1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7 (includes fd00:ec2::254)
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true; // fe80::/10 link-local
    }
    if (normalized.startsWith('ff')) return true; // multicast
    if (normalized.startsWith('100::')) return true; // discard-only
    if (normalized.startsWith('2001:db8')) return true; // documentation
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
