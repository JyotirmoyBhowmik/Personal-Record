import React from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isPasswordGateEnforced } from '../../proxy';
import { isDatabaseRuntimeReady, isDatabaseUnavailableError } from '../../src/db/index';
import { getResolvedSiteBranding } from '../../src/lib/admin-settings';
import {
  getPasswordGateStatus,
  isDatabaseIpBlocked,
} from '../../src/lib/auth-server';
import {
  LEGACY_SESSION_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
  verifySessionToken,
} from '../../src/lib/auth-token';
import { getTrustedClientIp } from '../../src/lib/ip-subnet';
import { LockClient } from './LockClient';

export const dynamic = 'force-dynamic';

export default async function LockPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; scope?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const rawScope = Array.isArray(params.scope) ? params.scope[0] : params.scope;
  const nextPath = sanitizeRedirectPath(rawNext);
  const scope = rawScope === 'admin' ? 'admin' : 'site';

  if (!isPasswordGateEnforced()) {
    redirect(nextPath || '/');
  }

  const [cookieStore, reqHeaders] = await Promise.all([cookies(), headers()]);
  const token =
    cookieStore.get(SESSION_COOKIE_NAME)?.value ??
    cookieStore.get(LEGACY_SESSION_COOKIE_NAME)?.value;
  const existingSession = await verifySessionToken(token);
  if (existingSession && (scope !== 'admin' || existingSession.role === 'admin')) {
    redirect(nextPath);
  }

  const clientIp = getTrustedClientIp(reqHeaders);
  let dbUnavailable = !isDatabaseRuntimeReady();
  let gate = { needsFirstRunSetup: false };
  let blocked = false;
  let siteName = process.env.SITE_NAME?.trim() || 'Personal Hub';

  if (!dbUnavailable) {
    try {
      const [g, b, branding] = await Promise.all([
        getPasswordGateStatus(),
        isDatabaseIpBlocked(clientIp),
        getResolvedSiteBranding(reqHeaders),
      ]);
      gate = g;
      blocked = b;
      siteName = branding.siteName;
    } catch (err) {
      if (isDatabaseUnavailableError(err)) {
        dbUnavailable = true;
      } else {
        throw err;
      }
    }
  }

  return (
    <LockClient
      needsFirstRunSetup={gate.needsFirstRunSetup}
      nextPath={nextPath}
      isSubnetLocked={blocked}
      scope={scope}
      siteName={siteName}
      dbUnavailable={dbUnavailable}
    />
  );
}
