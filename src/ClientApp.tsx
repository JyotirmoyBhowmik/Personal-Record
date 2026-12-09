'use client';

import React, { useEffect, useState } from 'react';
import App from './App';

/**
 * Client-only mount boundary for the IndexedDB-backed 33-module Personal-Record
 * application inside Next.js App Router.
 */
export function ClientApp() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div
        className="min-h-screen bg-background text-foreground flex items-center justify-center p-6"
        aria-label="Loading Personal Record"
      >
        <div className="w-full max-w-md space-y-3 animate-pulse">
          <div className="h-7 w-48 rounded bg-muted" />
          <div className="h-24 w-full rounded-lg bg-muted" />
        </div>
      </div>
    );
  }

  return <App />;
}
