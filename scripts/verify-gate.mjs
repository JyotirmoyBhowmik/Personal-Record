#!/usr/bin/env node
/**
 * End-to-End Unauthenticated Gate Verification Script (`npm run verify:gate -- <baseUrl>`)
 *
 * Dynamically derives active group routes, module routes, sub-item routes, legacy redirects,
 * and registered API module endpoints from `src/core/registry.ts`, `src/core/redirects.ts`,
 * and `src/db/schema.ts`, ensuring every newly merged or added module is automatically covered.
 *
 * Fails (exit code 1) if ANY protected route returns HTTP 200 or leaks application content.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CORE_HTML_ROUTES = [
  '/',
  '/settings',
  '/settings/backup',
  '/admin',
  '/admin/settings',
  '/admin/backup',
  '/admin/security',
  '/admin/email',
  '/admin/modules',
  '/admin/data',
  '/admin/audit',
  '/admin/reference-data',
  '/admin/golive',
  '/book/consultation',
];

const CORE_PROTECTED_API_AND_ASSETS = [
  '/api/health',
  '/api/auth/session',
  '/api/auth/sessions',
  '/api/auth/sensitive',
  '/api/records',
  '/api/reference-data',
  '/api/import',
  '/api/attachments/00000000-0000-4000-8000-000000000001',
  '/api/admin/elevate',
  '/api/admin/overview',
  '/api/admin/security',
  '/api/admin/backup',
  '/api/admin/golive',
  '/api/admin/ai',
  '/api/ai',
  '/api/cron/cleanup',
  '/api/ingest/homelab',
  '/api/book/consultation',
  '/api/calendar/reminders',
  '/api/calendar/ics',
  '/api/calendar/feed/invalid-token.ics',
  '/api/links',
  '/api/tags',
  '/api/needs-attention',
  '/api/net-worth/live',
  '/api/loans/import',
  '/api/kb/search',
  '/api/compliance/reference-controls',
  '/api/projects/create-invoice',
  '/api/finops/import-costs',
  '/api/dashboard/widgets',
  '/api/search',
  '/api/record-versions',
  '/api/data-quality',
  '/api/notifications',
  '/api/feature-flags',
  '/api/telemetry/client-error',
  '/api/analyze-url',
  '/api/check-cert',
  '/api/notify',
  '/api/portfolio-nav',
  '/api/relocation',
  '/api/relocation/exit',
  '/api/relocation/role-pay',
  '/api/relocation/housing',
  '/api/relocation/move-transport',
  '/api/relocation/settle-in',
  '/api/relocation/joining',
  '/api/relocation/quick-capture',
  '/api/relocation/integrations',
  '/api/relocation/binder',
  '/manifest.webmanifest',
  '/sw.js',
  '/_next/static/chunks/main.js',
  '/_next/static/chunks/webpack.js',
  '/_next/static/chunks/app-page.js.map',
];

async function loadRegistryDerivedPaths() {
  const root = process.cwd();
  const [registrySrc, redirectsSrc, schemaSrc] = await Promise.all([
    fs.readFile(path.join(root, 'src', 'core', 'registry.ts'), 'utf8'),
    fs.readFile(path.join(root, 'src', 'core', 'redirects.ts'), 'utf8'),
    fs.readFile(path.join(root, 'src', 'db', 'schema.ts'), 'utf8'),
  ]);

  const htmlPaths = new Set();

  // Extract all /personal/... and /professional/... routes from registry.ts (group, module & subItem routes)
  const routeRegex = /['"](\/(?:personal|professional)\/[a-z0-9/_-]+)['"]/gi;
  for (const src of [registrySrc, redirectsSrc]) {
    let m;
    while ((m = routeRegex.exec(src)) !== null) {
      htmlPaths.add(m[1]);
    }
  }

  // Extract all canonical & alias module slugs from MODULE_TABLE_REGISTRY in schema.ts
  const apiPaths = new Set();
  const slugRegex = /^\s*(?:'([a-z0-9-]+)'|([a-z0-9-]+)):\s*\{\s*slug:/gm;
  let sm;
  while ((sm = slugRegex.exec(schemaSrc)) !== null) {
    const slug = sm[1] || sm[2];
    if (slug && slug !== 'file-attachments') {
      apiPaths.add(`/api/${slug}`);
    }
  }

  return {
    htmlRoutes: Array.from(htmlPaths),
    apiRoutes: Array.from(apiPaths),
  };
}

function extractStaticAssetUrlsFromHtml(html) {
  const found = new Set();
  const regex = /(?:src|href)=["'](\/_next\/static\/[^"']+)["']/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    found.add(match[1]);
  }
  return Array.from(found);
}

async function probeUrl(baseUrl, routePath) {
  const url = new URL(routePath, baseUrl).toString();
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      accept: routePath.startsWith('/api/') ? 'application/json' : 'text/html,*/*',
      'user-agent': 'PersonalRecord-GateVerifier/2.0',
    },
  });
  const status = res.status;
  const location = res.headers.get('location') || '';
  const bodyText = await res.text();
  return { routePath, status, location, bodyText };
}

export async function runGateVerification(rawBaseUrl) {
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  const { htmlRoutes, apiRoutes } = await loadRegistryDerivedPaths();
  console.log(`\n[verify:gate] Target Base URL: ${baseUrl}`);
  console.log(
    `[verify:gate] Loaded ${htmlRoutes.length} registry/redirect HTML routes and ${apiRoutes.length} API routes dynamically.`,
  );

  const lockProbe = await probeUrl(baseUrl, '/lock');
  const discoveredStaticUrls = extractStaticAssetUrlsFromHtml(lockProbe.bodyText);

  const isVercelSsoOnLock =
    (lockProbe.status === 302 || lockProbe.status === 307) &&
    lockProbe.location.includes('vercel.com/sso-api');

  const lockOk =
    (lockProbe.status === 200 && lockProbe.bodyText.includes('action="/api/auth/login"')) ||
    (lockProbe.status === 503 && lockProbe.bodyText.includes('Service not configured')) ||
    isVercelSsoOnLock;

  console.log(
    `[verify:gate] GET /lock -> HTTP ${lockProbe.status} | Standalone form present: ${lockProbe.bodyText.includes('action="/api/auth/login"')} | /_next/static refs on /lock: ${discoveredStaticUrls.length}`,
  );

  const uniquePaths = Array.from(
    new Set([
      ...CORE_HTML_ROUTES,
      ...htmlRoutes,
      ...CORE_PROTECTED_API_AND_ASSETS,
      ...apiRoutes,
      ...discoveredStaticUrls,
    ]),
  );

  const results = [];
  let failures = 0;

  if (!lockOk) {
    failures += 1;
  }

  for (const routePath of uniquePaths) {
    const probe = await probeUrl(baseUrl, routePath);
    const isRedirectToLock =
      (probe.status === 307 || probe.status === 302 || probe.status === 303 || probe.status === 308) &&
      (probe.location.includes('/lock') || probe.location.includes('vercel.com/sso-api'));
    const isFeedNotFound =
      routePath.startsWith('/api/calendar/feed/') && probe.status === 404;
    const isBlockedStatus =
      probe.status === 401 || probe.status === 403 || probe.status === 503 || isFeedNotFound;

    const passed = probe.status !== 200 && (isRedirectToLock || isBlockedStatus);
    if (!passed) {
      failures += 1;
    }

    results.push({
      path: routePath,
      status: probe.status,
      location: probe.location || '-',
      result: passed ? 'PASS (BLOCKED)' : 'FAIL (EXPOSED)',
    });
  }

  console.log('\nPath                                                   | Status | Location                                 | Result');
  console.log('-------------------------------------------------------+--------+------------------------------------------+----------------');
  console.log(
    `${'/lock (public login screen)'.padEnd(54)} | ${String(lockProbe.status).padEnd(6)} | ${'-'.padEnd(40)} | ${lockOk ? 'PASS (LOCK UI)' : 'FAIL (BROKEN)'}`,
  );
  for (const row of results) {
    console.log(
      `${row.path.padEnd(54)} | ${String(row.status).padEnd(6)} | ${row.location.slice(0, 40).padEnd(40)} | ${row.result}`,
    );
  }
  console.log('-------------------------------------------------------+--------+------------------------------------------+----------------');
  console.log(
    `[verify:gate] Summary: ${results.length - failures}/${results.length} protected checks blocked | Failures: ${failures}\n`,
  );

  return { total: results.length, failures, results };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const targetUrl = process.argv[2] || process.env.VERIFY_BASE_URL || 'http://127.0.0.1:3000';
  runGateVerification(targetUrl)
    .then(({ failures }) => {
      if (failures > 0) {
        process.exit(1);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('[verify:gate] Error probing target:', err);
      process.exit(1);
    });
}
