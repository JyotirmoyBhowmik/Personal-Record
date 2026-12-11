import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff, Laptop, Lock, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card } from '../ui/primitives';
import { useApp } from '../../context/AppContext';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { apiFetch } from '../../lib/csrf-client';
import { cn } from '../../lib/utils';

interface SessionRow {
  id: string;
  deviceLabel: string;
  ipMasked: string;
  isAdmin: boolean;
  isCurrent: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

interface SessionsPrivacyModalProps {
  open: boolean;
  onClose: () => void;
}

export const SessionsPrivacyModal: React.FC<SessionsPrivacyModalProps> = ({ open, onClose }) => {
  const {
    idleLockMinutes,
    blurSensitiveValues,
    toggleBlurSensitiveValues,
    lockNow,
  } = useApp();
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useDialogFocus({
    open,
    containerRef: dialogRef,
    onClose,
  });

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/sessions');
      if (res.ok) {
        const data = (await res.json()) as { sessions?: SessionRow[] };
        if (Array.isArray(data.sessions)) {
          setSessions(data.sessions);
        }
      }
    } catch {
      // ignore transient offline error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadSessions();
    }
  }, [open, loadSessions]);

  if (!open) return null;

  const handleRevokeSession = async (sessionId: string, isCurrent: boolean) => {
    if (isCurrent) {
      await lockNow();
      return;
    }
    setBusyId(sessionId);
    try {
      const res = await apiFetch('/api/auth/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'revoke-session', sessionId }),
      });
      if (res.ok) {
        const data = (await res.json()) as { sessions?: SessionRow[] };
        if (Array.isArray(data.sessions)) setSessions(data.sessions);
        toast.success('Revoked remote session.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeOthers = async () => {
    setBusyId('others');
    try {
      const res = await apiFetch('/api/auth/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'revoke-others' }),
      });
      if (res.ok) {
        const data = (await res.json()) as { revokedCount?: number; sessions?: SessionRow[] };
        if (Array.isArray(data.sessions)) setSessions(data.sessions);
        toast.success(`Revoked ${Number(data.revokedCount ?? 0)} other active session(s).`);
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Privacy Controls and Active Sessions"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-xl max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <Card className="w-full flex-1 min-h-0 flex flex-col overflow-hidden p-0 shadow-xl">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <div className="flex items-center gap-2">
              <Laptop className="h-4 w-4 text-primary" aria-hidden="true" />
              <h2 className="text-base font-bold text-foreground">
                Privacy Controls &amp; Active Sessions
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              aria-label="Close privacy dialog"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Quick privacy toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-lg border border-border bg-muted/30 p-3 flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-foreground">Blur Sensitive Values</div>
                <div className="text-muted-foreground">Hide balances &amp; Level 2 values on screen share</div>
              </div>
              <Button
                size="sm"
                variant={blurSensitiveValues ? 'default' : 'outline'}
                onClick={toggleBlurSensitiveValues}
                aria-pressed={blurSensitiveValues}
              >
                {blurSensitiveValues ? (
                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{blurSensitiveValues ? 'Blurred' : 'Visible'}</span>
              </Button>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3 flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-foreground">Idle Auto-Lock</div>
                <div className="text-muted-foreground">
                  {idleLockMinutes > 0
                    ? `Locks after ${idleLockMinutes} min idle`
                    : 'Disabled (manual lock)'}
                </div>
              </div>
              <Link
                to="/admin/security"
                onClick={onClose}
                className="font-medium text-primary hover:underline shrink-0"
              >
                Configure
              </Link>
            </div>
          </div>

          {/* Active sessions list */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Active Sessions ({sessions.length})
                </h3>
                <p className="text-muted-foreground">
                  Device browser, network prefix, last seen activity, and instant revoke.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void loadSessions()}
                  disabled={loading}
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} aria-hidden="true" />
                  <span>Refresh</span>
                </Button>
                {sessions.length > 1 && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyId === 'others'}
                    onClick={() => void handleRevokeOthers()}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Revoke Others</span>
                  </Button>
                )}
              </div>
            </div>

            {loading && sessions.length === 0 ? (
              <div className="py-6 text-center text-muted-foreground">Loading active sessions...</div>
            ) : sessions.length === 0 ? (
              <div className="py-6 text-center text-muted-foreground">No active database sessions found.</div>
            ) : (
              <div className="divide-y divide-border rounded-lg border border-border">
                {sessions.map((sess) => (
                  <div
                    key={sess.id}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                        <span>{sess.deviceLabel}</span>
                        {sess.isCurrent && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                            this device
                          </span>
                        )}
                        {sess.isAdmin && (
                          <span className="rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] text-violet-700 dark:text-violet-300">
                            admin elevated
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground font-mono">
                        Subnet: {sess.ipMasked} · Last seen:{' '}
                        {new Date(sess.lastSeenAt).toLocaleString('en-IN')} · Signed in:{' '}
                        {new Date(sess.createdAt).toLocaleString('en-IN')}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant={sess.isCurrent ? 'destructive' : 'outline'}
                      disabled={busyId === sess.id}
                      onClick={() => void handleRevokeSession(sess.id, sess.isCurrent)}
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{sess.isCurrent ? 'Lock Now' : 'Revoke'}</span>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-border bg-muted/20 px-5 py-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">
            Lock Now revokes every session, purges browser caches, and returns to /lock.
          </span>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => void lockNow()}
          >
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Lock Now (All Devices)</span>
          </Button>
        </div>
        </Card>
      </div>
    </div>
  );
};
