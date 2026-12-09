import React from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
  verifySessionToken,
} from '../../src/lib/auth-token';
import { isPasswordGateEnforced } from '../../proxy';
import { ClientApp } from '../../src/ClientApp';

export const dynamic = 'force-dynamic';

export default async function CatchAllHubPage({
  params,
}: {
  params: Promise<{ slug?: string[] }>;
}) {
  if (isPasswordGateEnforced()) {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const session = await verifySessionToken(token);

    if (!session) {
      const resolved = await params;
      const rawPath = resolved.slug?.length ? `/${resolved.slug.join('/')}` : '/';
      const safeNext = sanitizeRedirectPath(rawPath);
      redirect(safeNext !== '/' ? `/login?next=${encodeURIComponent(safeNext)}` : '/login');
    }
  }

  return <ClientApp />;
}
