'use client';

import React from 'react';

export default function GlobalErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-background text-foreground p-6">
      <div className="w-full max-w-md rounded-lg border border-border bg-card p-6 space-y-4">
        <div className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
          Application Error
        </div>
        <h1 className="text-lg font-bold text-foreground">Something went wrong</h1>
        <p className="text-xs text-muted-foreground leading-relaxed">
          The page encountered an unexpected issue. Your data remains safely stored in Postgres and
          encrypted local vaults.
        </p>
        {error?.digest && (
          <div className="text-[11px] font-mono text-muted-foreground">
            Reference: {error.digest}
          </div>
        )}
        <div className="flex items-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-md bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:opacity-90 cursor-pointer"
          >
            Try Again
          </button>
          <a
            href="/"
            className="rounded-md border border-border px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted"
          >
            Return Home
          </a>
        </div>
      </div>
    </main>
  );
}
