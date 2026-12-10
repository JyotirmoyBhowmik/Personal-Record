import React from 'react';

export default function NotFoundPage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-background text-foreground p-6">
      <div className="w-full max-w-md rounded-lg border border-border bg-card p-6 space-y-4">
        <div className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
          404 · Not Found
        </div>
        <h1 className="text-lg font-bold text-foreground">Page not found</h1>
        <p className="text-xs text-muted-foreground leading-relaxed">
          The requested route does not exist or has moved to the hierarchical Personal or
          Professional workspace structure.
        </p>
        <div className="pt-2">
          <a
            href="/"
            className="inline-flex rounded-md bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:opacity-90"
          >
            Go to Workspace Home
          </a>
        </div>
      </div>
    </main>
  );
}
