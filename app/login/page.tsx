import React from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getPasswordGateStatus } from '../../src/lib/auth-server';
import {
  SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
  verifySessionToken,
} from '../../src/lib/auth-token';
import { LoginClient } from './LoginClient';

import { isPasswordGateEnforced } from '../../proxy';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const nextPath = sanitizeRedirectPath(rawNext);

  if (!isPasswordGateEnforced()) {
    redirect(nextPath || '/');
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const existingSession = await verifySessionToken(token);
  if (existingSession) {
    redirect(nextPath);
  }

  const gate = await getPasswordGateStatus();

  return (
    <LoginClient
      needsFirstRunSetup={gate.needsFirstRunSetup}
      nextPath={nextPath}
    />
  );
}
