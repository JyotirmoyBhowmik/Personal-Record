import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleCheckCertRequest } from './_lib/handlers';
import { checkRateLimit, getClientIp } from './_lib/security';

export default async function handler(
  req: IncomingMessage & { body?: unknown; method?: string },
  res: ServerResponse,
) {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }
  const ip = getClientIp(req.headers);
  const rl = checkRateLimit(ip, 'check-cert', 25, 60_000);
  if (!rl.allowed) {
    res.statusCode = 429;
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Rate limit exceeded.' }));
    return;
  }
  const result = await handleCheckCertRequest(req.body);
  res.statusCode = result.status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(result.json));
}
