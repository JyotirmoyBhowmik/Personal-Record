import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAnalyzeUrlRequest } from './_lib/handlers';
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
  const rl = checkRateLimit(ip, 'analyze-url', 20, 60_000);
  if (!rl.allowed) {
    res.statusCode = 429;
    res.setHeader('Retry-After', String(rl.retryAfterSec));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Rate limit exceeded.' }));
    return;
  }
  const result = await handleAnalyzeUrlRequest(req.body);
  res.statusCode = result.status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(result.json));
}
