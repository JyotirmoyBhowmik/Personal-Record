import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAiRequest } from './_lib/handlers';
import { checkRateLimit, getClientIp } from './_lib/security';

export default async function handler(
  req: IncomingMessage & { body?: unknown; method?: string },
  res: ServerResponse & { status?: (c: number) => { json: (d: unknown) => void } },
) {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }
  const ip = getClientIp(req.headers);
  const rl = checkRateLimit(ip, 'ai', 20, 60_000);
  if (!rl.allowed) {
    res.statusCode = 429;
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Rate limit exceeded. Please wait before retrying.' }));
    return;
  }
  const result = await handleAiRequest(req.body);
  res.statusCode = result.status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(result.json));
}
