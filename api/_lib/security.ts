import dns from 'node:dns/promises';
import net from 'node:net';

// Sliding-window in-memory rate limiter for API routes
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

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.replace(/^::ffff:/i, '').toLowerCase();
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast & reserved
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (normalized.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export async function assertPublicHostname(hostname: string): Promise<{ hostname: string; addresses: string[] }> {
  const clean = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!clean || clean === 'localhost' || clean.endsWith('.local') || clean.endsWith('.internal')) {
    throw new Error('Blocked local or internal hostname.');
  }

  if (net.isIP(clean)) {
    if (isPrivateOrReservedIp(clean)) {
      throw new Error('Blocked private, loopback, or metadata IP address.');
    }
    return { hostname: clean, addresses: [clean] };
  }

  if (!HOSTNAME_RE.test(clean)) {
    throw new Error('Invalid public hostname format.');
  }

  const resolved = await dns.lookup(clean, { all: true });
  if (!resolved.length) {
    throw new Error('Hostname could not be resolved.');
  }
  for (const rec of resolved) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Blocked target resolving to a private or reserved IP address.');
    }
  }
  return { hostname: clean, addresses: resolved.map((r) => r.address) };
}

export function getClientIp(headers: Record<string, string | string[] | undefined>, fallback = 'unknown'): string {
  const xff = headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  if (Array.isArray(xff) && xff[0]) return xff[0].split(',')[0].trim();
  const realIp = headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
  return fallback;
}
