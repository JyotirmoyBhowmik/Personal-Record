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
    const enableHmr = process.env.ENABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: enableHmr,
        ...(enableHmr ? {} : { ws: false as const }),
      },
      appType: 'spa',
    });

    if (!enableHmr) {
      // Vite 8 still serves /@vite/client with a hardcoded port-24678 WebSocket even
      // when hmr/ws are disabled. Provide the exact style & hot-context exports without
      // opening a WebSocket so proxied preview environments never hit WS connection errors.
      const NO_WS_VITE_CLIENT = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = void 0; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}
class ErrorOverlay extends HTMLElement {}
export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`;
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(NO_WS_VITE_CLIENT);
      });
    }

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
