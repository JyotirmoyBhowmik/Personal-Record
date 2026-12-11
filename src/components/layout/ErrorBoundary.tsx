import React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { Button, Card } from '../ui/primitives';
import { reportClientError } from '../../lib/client-error-reporter';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'object' && error !== null && 'message' in error
          ? String((error as { message: unknown }).message)
          : 'An unexpected error occurred while rendering this view.';
    return { hasError: true, message };
  }

  componentDidCatch(error: unknown): void {
    // Log only non-sensitive error type/message for debugging
    const label = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.error('[Personal Record UI Boundary]', label);
    void reportClientError(error, {
      source: 'react.error_boundary',
      route: typeof window !== 'undefined' ? window.location.pathname : '/',
    });
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="mx-auto max-w-lg py-12 px-4" role="alert">
        <Card className="p-6 space-y-4 border-red-500/30">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-500/10 text-red-600 dark:text-red-400">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-foreground">
                Something went wrong in this module
              </h1>
              <p className="mt-1 text-xs text-muted-foreground">
                Your local IndexedDB data is safe. You can retry this screen or return to the Home launcher.
              </p>
              {this.state.message && (
                <p className="mt-2 rounded bg-muted px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground break-words">
                  {this.state.message}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Button size="sm" onClick={this.handleReset}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Try Again
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.assign('/');
              }}
            >
              <Home className="h-3.5 w-3.5" aria-hidden="true" />
              Return Home
            </Button>
          </div>
        </Card>
      </div>
    );
  }
}
