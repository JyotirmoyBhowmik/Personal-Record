import React from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
  verifySessionToken,
} from '../../src/lib/auth-token';
import { isDatabaseSessionActive } from '../../src/lib/auth-server';
import { isLocalDevNoGateAllowed } from '../../src/lib/gate-decision';
import { ClientApp } from '../../src/ClientApp';

export const dynamic = 'force-dynamic';

export default async function CatchAllHubPage({
  params,
}: {
  params: Promise<{ slug?: string[] }>;
}) {
  if (!isLocalDevNoGateAllowed(process.env)) {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(token);
    const active = session?.sid ? await isDatabaseSessionActive(session.sid) : false;

    if (!session || !active) {
      const resolved = await params;
      const rawPath = resolved.slug?.length ? `/${resolved.slug.join('/')}` : '/';
      const safeNext = sanitizeRedirectPath(rawPath);
      redirect(safeNext !== '/' ? `/lock?next=${encodeURIComponent(safeNext)}` : '/lock');
    }
  }

  return <ClientApp />;
}
