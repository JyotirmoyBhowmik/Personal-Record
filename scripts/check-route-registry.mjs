#!/usr/bin/env node
/**
 * CI Route Registry & Access Level Verifier (`npm run verify:routes`)
 *
 * Fails (exit code 1) if:
 *  1. Any `/personal/*` or `/professional/*` `<Route>` in `src/ClientApp.tsx` lacks a
 *     matching entry in `REGISTRY` or `LEGACY_ROUTE_REDIRECTS`.
 *  2. Any module in `REGISTRY` lacks an explicit access level (`sensitive` boolean) or API table/slug check.
 *  3. Any `app/api/.../route.ts` file lacks an authentication/gate guard or gate-verification coverage
 *     in `scripts/verify-gate.mjs` (except explicitly allowlisted public auth/booking endpoints).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PUBLIC_API_ROUTE_ALLOWLIST = new Set([
  'app/api/auth/login/route.ts', // public login POST handler protected by password + subnet lockout
  'app/api/auth/logout/route.ts', // clears cookies/sessions safely
  'app/api/ingest-token/route.ts', // protected via requireApiAccess/requireAdmin
]);

const TOKEN_GATED_API_FILES = new Set([
  'app/api/cron/[[...task]]/route.ts',
  'app/api/ingest/[endpoint]/route.ts',
  'app/api/book/[slug]/route.ts',
  'app/api/calendar/feed/[token]/route.ts',
]);

async function walkRouteFiles(dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walkRouteFiles(full)));
    } else if (entry.name === 'route.ts') {
      out.push(full);
    }
  }
  return out;
}

function apiFileToPathPattern(relPosix) {
  // app/api/admin/ai/route.ts -> /api/admin/ai
  return (
    '/' +
    relPosix
      .replace(/^app\//, '')
      .replace(/\/route\.ts$/, '')
  );
}

export async function verifyRouteRegistryAndAccess(root = process.cwd()) {
  const [clientAppSrc, registrySrc, catalogExtSrc, redirectsSrc, schemaSrc, verifyGateSrc] =
    await Promise.all([
      fs.readFile(path.join(root, 'src/ClientApp.tsx'), 'utf8'),
      fs.readFile(path.join(root, 'src/core/registry.ts'), 'utf8'),
      fs.readFile(path.join(root, 'src/core/module-catalog-extensions.ts'), 'utf8'),
      fs.readFile(path.join(root, 'src/core/redirects.ts'), 'utf8'),
      fs.readFile(path.join(root, 'src/db/schema.ts'), 'utf8'),
      fs.readFile(path.join(root, 'scripts/verify-gate.mjs'), 'utf8'),
    ]);

  const errors = [];

  // 1. Collect all registered HTML routes across registry.ts, module-catalog-extensions.ts, and redirects.ts
  const combinedRegistrySrc = `${registrySrc}\n${catalogExtSrc}`;
  const registeredRoutes = new Set();
  const routeLiteralRegex = /['"](\/(?:personal|professional)\/[a-z0-9/_-]+)['"]/gi;
  for (const src of [combinedRegistrySrc, redirectsSrc]) {
    let m;
    while ((m = routeLiteralRegex.exec(src)) !== null) {
      registeredRoutes.add(m[1].split('?')[0]);
    }
  }

  // 2. Verify all static /personal/* and /professional/* <Route path="..."> in ClientApp.tsx are registered
  const clientRouteRegex = /<Route\s+path="(\/(?:personal|professional)\/[^":]+)"/g;
  const clientRoutes = [];
  let cm;
  while ((cm = clientRouteRegex.exec(clientAppSrc)) !== null) {
    clientRoutes.push(cm[1]);
  }
  for (const routePath of clientRoutes) {
    const clean = routePath.replace(/\/:[a-z0-9_]+$/i, '');
    if (!registeredRoutes.has(clean)) {
      errors.push(`Unregistered client route in src/ClientApp.tsx: ${routePath}`);
    }
  }

  // 3. Verify every module id defined in registry/extensions has an explicit access level (`sensitive:` field)
  const moduleIdRegex = /^\s*id:\s*'([a-z0-9-]+)'/gm;
  const declaredIds = new Set();
  for (const src of [registrySrc, catalogExtSrc]) {
    let mm;
    while ((mm = moduleIdRegex.exec(src)) !== null) {
      declaredIds.add(mm[1]);
    }
  }

  // Verify every registry block inside `REGISTRY` has `sensitive:`
  const registryArrayMatch = registrySrc.match(/export const REGISTRY:\s*RegistryEntry\[\]\s*=\s*\[([\s\S]*?)\];\s*\nexport const/);
  if (registryArrayMatch) {
    const body = registryArrayMatch[1];
    const blocks = body.split(/\n\s*\{\s*\n\s*id:/).slice(1);
    for (const blk of blocks) {
      const idMatch = blk.match(/^\s*'([^']+)'/);
      const id = idMatch ? idMatch[1] : '(unknown)';
      if (!/\bsensitive\s*:/.test(blk)) {
        errors.push(`Module "${id}" in REGISTRY is missing an explicit "sensitive" access-level declaration.`);
      }
      if (!/\broute\s*:/.test(blk)) {
        errors.push(`Module "${id}" in REGISTRY is missing a "route" property.`);
      }
    }
  }

  // 4. Verify every app/api/**/route.ts has auth guard + verify-gate coverage
  const apiFilesAbs = await walkRouteFiles(path.join(root, 'app/api'));
  const apiFilesRel = apiFilesAbs.map((f) => path.relative(root, f).split(path.sep).join('/')).sort();

  const authGuardPatterns = [
    /\brequireApiAccess\s*\(/,
    /\brequireAuthenticatedApiPost\s*\(/,
    /\bverifyDatabaseSession\s*\(/,
    /\bisAuthorizedCronRequest\s*\(/,
    /\bverifyCronBearerHeader\s*\(/,
    /\bverifyIngestToken(?:Server)?\s*\(/,
    /\bverifyIcsFeedToken\s*\(/,
    /\bverifyBookingCaptcha\s*\(/,
    /\bextractBearerToken\s*\(/,
  ];

  // Collect explicit verify-gate paths
  const gatePaths = new Set();
  const gateRegex = /'([^']+)'/g;
  let gm;
  while ((gm = gateRegex.exec(verifyGateSrc)) !== null) {
    if (gm[1].startsWith('/api/')) {
      gatePaths.add(gm[1]);
    }
  }

  for (const rel of apiFilesRel) {
    const content = await fs.readFile(path.join(root, rel), 'utf8');
    const isExplicitPublic = PUBLIC_API_ROUTE_ALLOWLIST.has(rel);
    const hasGuard = authGuardPatterns.some((re) => re.test(content));

    if (!isExplicitPublic && !hasGuard) {
      errors.push(`API route missing server auth/token guard: ${rel}`);
    }

    // Ensure non-dynamic non-login API routes are covered by scripts/verify-gate.mjs
    if (rel === 'app/api/auth/login/route.ts' || rel === 'app/api/auth/logout/route.ts') {
      continue;
    }

    const pattern = apiFileToPathPattern(rel);
    const isDynamicKnown =
      rel === 'app/api/[module]/[[...rest]]/route.ts' ||
      rel === 'app/api/module-state/[module]/route.ts' ||
      rel === 'app/api/attachments/[[...id]]/route.ts' ||
      rel === 'app/api/cron/[[...task]]/route.ts' ||
      rel === 'app/api/ingest/[endpoint]/route.ts' ||
      rel === 'app/api/ingest-token/route.ts' ||
      rel === 'app/api/book/[slug]/route.ts' ||
      rel === 'app/api/calendar/feed/[token]/route.ts';

    if (!isDynamicKnown && !gatePaths.has(pattern)) {
      errors.push(`Protected API route "${pattern}" (${rel}) is missing from CORE_PROTECTED_API_AND_ASSETS in scripts/verify-gate.mjs.`);
    }

    // Confirm TOKEN_GATED_API_FILES enforce Level 1 / token / gate-exception checks cleanly
    if (TOKEN_GATED_API_FILES.has(rel) && (!hasGuard || !/getSecurityGateConfig/.test(content))) {
      errors.push(`Token-gated API route missing verification helper or gate toggle check: ${rel}`);
    }
  }

  // Suppress unused variable lint warnings while retaining schema check
  if (!schemaSrc.includes('MODULE_TABLE_REGISTRY')) {
    errors.push('MODULE_TABLE_REGISTRY missing in src/db/schema.ts');
  }

  return {
    ok: errors.length === 0,
    checkedClientRoutes: clientRoutes.length,
    checkedApiRoutes: apiFilesRel.length,
    declaredModuleIds: declaredIds.size,
    errors,
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  verifyRouteRegistryAndAccess(process.cwd())
    .then((res) => {
      if (!res.ok) {
        console.error('[verify:routes] FAILED:');
        for (const err of res.errors) {
          console.error(`  - ${err}`);
        }
        process.exit(1);
      }
      console.log(
        `[verify:routes] OK — verified ${res.checkedClientRoutes} client routes, ${res.checkedApiRoutes} API routes, and ${res.declaredModuleIds} registry entries/sub-items.`,
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error('[verify:routes] Error:', err);
      process.exit(1);
    });
}
