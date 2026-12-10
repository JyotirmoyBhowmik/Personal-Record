import React from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
  verifySessionToken,
} from '../../src/lib/auth-token';
import { isDatabaseRuntimeReady, isDatabaseUnavailableError } from '../../src/db/index';
import { isDatabaseSessionActive } from '../../src/lib/auth-server';
import { isLocalDevNoGateAllowed } from '../../src/lib/gate-decision';
import { ClientApp } from '../../src/ClientApp';

export const dynamic = 'force-dynamic';

function DatabaseUnavailablePage({ message }: { message: string }) {
  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
      <div className="max-w-lg w-full rounded-xl border border-destructive/40 bg-destructive/10 p-6 space-y-3">
        <h1 className="text-lg font-bold text-destructive">Database Unavailable</h1>
        <p className="text-sm text-foreground">{message}</p>
        <p className="text-xs text-muted-foreground">
          All reads and writes require a live PostgreSQL / Neon connection. Silent local or mock fallback is disabled.
        </p>
      </div>
    </main>
  );
}

export default async function CatchAllHubPage({
  params,
}: {
  params: Promise<{ slug?: string[] }>;
}) {
  if (!isDatabaseRuntimeReady()) {
    return (
      <DatabaseUnavailablePage message="DATABASE_URL is not configured in the server environment. Configure Neon Postgres before using the application." />
    );
  }

  try {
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
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return (
        <DatabaseUnavailablePage message="The server cannot reach the PostgreSQL database (DATABASE_URL unreachable). Writes are refused until database connectivity is restored." />
      );
    }
    throw err;
  }

  return <ClientApp />;
}
