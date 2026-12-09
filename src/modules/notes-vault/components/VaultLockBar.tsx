import React, { useState } from 'react';
import { AlertTriangle, KeyRound, Lock, Unlock } from 'lucide-react';
import { Button, Card, Input, Label } from '../../../components/ui/primitives';

interface VaultLockBarProps {
  hasPassphrase: boolean;
  isUnlocked: boolean;
  sensitiveCount: number;
  idleRemainingSec: number;
  onSetupPassphrase: (passphrase: string) => Promise<void>;
  onUnlock: (passphrase: string) => Promise<boolean>;
  onLock: () => void;
}

export const VaultLockBar: React.FC<VaultLockBarProps> = ({
  hasPassphrase,
  isUnlocked,
  sensitiveCount,
  idleRemainingSec,
  onSetupPassphrase,
  onUnlock,
  onLock,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [pass, setPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const mins = Math.floor(idleRemainingSec / 60);
  const secs = idleRemainingSec % 60;
  const countdown = `${mins}:${String(secs).padStart(2, '0')}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!hasPassphrase) {
      if (pass.length < 6) {
        setError('Passphrase must be at least 6 characters.');
        return;
      }
      if (pass !== confirmPass) {
        setError('Passphrases do not match.');
        return;
      }
      setBusy(true);
      try {
        await onSetupPassphrase(pass);
        setPass('');
        setConfirmPass('');
        setExpanded(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not set passphrase.');
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      const ok = await onUnlock(pass);
      if (!ok) {
        setError('Incorrect vault passphrase. Please try again.');
      } else {
        setPass('');
        setExpanded(false);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          {isUnlocked ? (
            <Unlock className="h-4 w-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" aria-hidden="true" />
          ) : (
            <Lock className="h-4 w-4 text-primary mt-0.5 shrink-0" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="text-sm font-medium text-foreground">
              {isUnlocked
                ? `Sensitive Vault Unlocked · Auto-locks in ${countdown}`
                : hasPassphrase
                  ? `Sensitive Vault Locked${sensitiveCount > 0 ? ` · ${sensitiveCount} encrypted` : ''}`
                  : 'Sensitive Entry Encryption Not Yet Configured'}
            </div>
            <p className="text-xs text-muted-foreground">
              {isUnlocked
                ? 'Sensitive numbers and notes are decrypted in memory only (AES-256-GCM, PBKDF2 310,000 iterations).'
                : hasPassphrase
                  ? 'Non-sensitive notes stay open and searchable. Unlock to read or add encrypted entries.'
                  : 'Set a vault passphrase once to encrypt sensitive IDs, account numbers, or private notes locally.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isUnlocked ? (
            <Button variant="outline" size="sm" onClick={onLock}>
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Lock Now
            </Button>
          ) : (
            <Button
              variant={expanded ? 'outline' : 'default'}
              size="sm"
              onClick={() => {
                setExpanded((v) => !v);
                setError('');
              }}
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              {hasPassphrase ? 'Unlock Sensitive Notes' : 'Set Vault Passphrase'}
            </Button>
          )}
        </div>
      </div>

      {expanded && !isUnlocked && (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 pt-4 border-t border-border space-y-3">
          {!hasPassphrase && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-foreground">
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>Important:</strong> Your passphrase is never stored anywhere. If you forget it, encrypted entries cannot be recovered.
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <Label htmlFor="nv-passphrase">
                {hasPassphrase ? 'Enter Vault Passphrase' : 'New Vault Passphrase (min 6 chars)'}
              </Label>
              <Input
                id="nv-passphrase"
                type="password"
                autoFocus
                value={pass}
                onChange={(e) => setPass(e.target.value)}
                placeholder="Enter strong passphrase"
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'nv-pass-err' : undefined}
              />
            </div>

            {!hasPassphrase && (
              <div>
                <Label htmlFor="nv-passphrase-confirm">Confirm Passphrase</Label>
                <Input
                  id="nv-passphrase-confirm"
                  type="password"
                  value={confirmPass}
                  onChange={(e) => setConfirmPass(e.target.value)}
                  placeholder="Re-enter passphrase"
                  aria-invalid={Boolean(error)}
                />
              </div>
            )}

            <div className="flex items-center gap-2">
              <Button type="submit" size="sm" disabled={busy}>
                {busy ? 'Deriving key...' : hasPassphrase ? 'Unlock' : 'Save & Unlock'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setExpanded(false);
                  setPass('');
                  setConfirmPass('');
                  setError('');
                }}
              >
                Cancel
              </Button>
            </div>
          </div>

          {error && (
            <p id="nv-pass-err" role="alert" className="text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </form>
      )}
    </Card>
  );
};
