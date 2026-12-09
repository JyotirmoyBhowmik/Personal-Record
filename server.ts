import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  handleAiRequest,
  handleAnalyzeUrlRequest,
  handleCheckCertRequest,
  handleNotifyRequest,
} from './api/_lib/handlers';
import { checkRateLimit, getClientIp } from './api/_lib/security';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));

  // Baseline security headers (CSP relaxed slightly in dev for Vite inline scripts, strict in prod/vercel.json)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(), microphone=()');
    if (isProd) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self';",
      );
    }
    next();
  });

  const withRateLimit = (route: string, limit: number) =>
    (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const ip = getClientIp(req.headers, req.ip || 'unknown');
      const rl = checkRateLimit(ip, route, limit, 60_000);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
        return;
      }
      next();
    };

  app.post('/api/ai', withRateLimit('ai', 20), async (req, res) => {
    const out = await handleAiRequest(req.body);
    res.status(out.status).json(out.json);
  });

  app.post('/api/check-cert', withRateLimit('check-cert', 25), async (req, res) => {
    const out = await handleCheckCertRequest(req.body);
    res.status(out.status).json(out.json);
  });

  app.post('/api/analyze-url', withRateLimit('analyze-url', 20), async (req, res) => {
    const out = await handleAnalyzeUrlRequest(req.body);
    res.status(out.status).json(out.json);
  });

  app.post('/api/notify', withRateLimit('notify', 10), async (req, res) => {
    const out = await handleNotifyRequest(req.body);
    res.status(out.status).json(out.json);
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.ENABLE_HMR === 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`personal.jyotirmoyb.com server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
