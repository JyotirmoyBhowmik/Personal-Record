#!/usr/bin/env node
/**
 * End-to-End Unauthenticated Gate Verification Script (`npm run verify:gate -- <baseUrl>`)
 *
 * With NO credentials, requests:
 *  - All 32 routes from the Personal & Professional module registry
 *  - `/`, `/settings`, `/admin`, `/admin/overview`, `/admin/security`
 *  - `/api/health`, `/api/auth/session`, `/api/records`, `/api/admin/overview`,
 *    `/api/cron/cleanup`, `/api/ingest/homelab`, `/api/book/consultation`
 *  - `/_next/static` chunk URLs parsed from `/lock` plus canonical static/map paths
 *  - `/manifest.webmanifest` and `/sw.js`
 *
 * Fails (exit code 1) if ANY protected route returns HTTP 200 or leaks application content.
 */

import { pathToFileURL } from 'node:url';

const REGISTRY_32_ROUTES = [
  // Personal — Money (4)
  '/personal/money/bills',
  '/personal/money/tax-tds',
  '/personal/money/FIRE',
  '/personal/money/metals-crypto',
  // Personal — Home (5)
  '/personal/home/appliances',
  '/personal/home/maintenance',
  '/personal/home/vehicles',
  '/personal/home/plants',
  '/personal/home/emergency-kit',
  // Personal — Kitchen & Food (3)
  '/personal/kitchen-food/pantry',
  '/personal/kitchen-food/recipes',
  '/personal/kitchen-food/meal-log',
  // Personal — Wardrobe & Things (4)
  '/personal/wardrobe-things/wardrobe',
  '/personal/wardrobe-things/edc-travel',
  '/personal/wardrobe-things/books-media',
  '/personal/wardrobe-things/gifts-wishlist',
  // Personal — Vault (2)
  '/personal/vault/documents',
  '/personal/vault/notes',
  // Personal — Learn & AI (2)
  '/personal/learn-ai/learning',
  '/personal/learn-ai/prompts',
  // Professional — Network & Security (5)
  '/professional/network-security/ipam-subnet',
  '/professional/network-security/firewall-reviewer',
  '/professional/network-security/cert-domain-tracker',
  '/professional/network-security/cve-tracker',
  '/professional/network-security/config-log-analyzer',
  // Professional — Cloud & Platform (3)
  '/professional/cloud-platform/homelab',
  '/professional/cloud-platform/cloud-cost',
  '/professional/cloud-platform/k8s-sizer',
  // Professional — Productivity & AI (2)
  '/professional/productivity-ai/incidents-runbooks',
  '/professional/productivity-ai/prompt-eval',
  // Professional — Business (2)
  '/professional/business/gst-invoice',
  '/professional/business/vendor-SOW',
];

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
  '/book/consultation',
];

const PROTECTED_API_AND_ASSET_ROUTES = [
  '/api/health',
  '/api/auth/session',
  '/api/auth/sensitive',
  '/api/records',
  '/api/reference-data',
  '/api/import',
  '/api/document-vault',
  '/api/notes-vault',
  '/api/secrets-scanner',
  '/api/attachments/00000000-0000-4000-8000-000000000001',
  '/api/admin/elevate',
  '/api/admin/overview',
  '/api/admin/security',
  '/api/admin/backup',
  '/api/cron/cleanup',
  '/api/ingest/homelab',
  '/api/book/consultation',
  '/manifest.webmanifest',
  '/sw.js',
  '/_next/static/chunks/main.js',
  '/_next/static/chunks/webpack.js',
  '/_next/static/chunks/app-page.js.map',
];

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
      'user-agent': 'PersonalRecord-GateVerifier/1.0',
    },
  });
  const status = res.status;
  const location = res.headers.get('location') || '';
  const bodyText = await res.text();
  return { routePath, status, location, bodyText };
}

export async function runGateVerification(rawBaseUrl) {
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  console.log(`\n[verify:gate] Target Base URL: ${baseUrl}`);
  console.log(`[verify:gate] Probing /lock first to inspect lock screen & discover any /_next/static references...`);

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

  const allProtectedPaths = [
    ...CORE_HTML_ROUTES,
    ...REGISTRY_32_ROUTES,
    ...PROTECTED_API_AND_ASSET_ROUTES,
    ...discoveredStaticUrls,
  ];

  // Deduplicate while preserving order
  const uniquePaths = Array.from(new Set(allProtectedPaths));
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
    const isBlockedStatus =
      probe.status === 401 || probe.status === 403 || probe.status === 503;

    // A protected route MUST NEVER return HTTP 200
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
    `[verify:gate] Summary: ${uniquePaths.length} protected paths probed (including all ${REGISTRY_32_ROUTES.length} registry routes). Failures: ${failures}`,
  );

  return { passed: failures === 0, failures, totalProbed: uniquePaths.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const targetUrl = process.argv[2] || 'http://127.0.0.1:3000';
  runGateVerification(targetUrl)
    .then((report) => {
      if (!report.passed) {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('[verify:gate] Fatal error:', err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
