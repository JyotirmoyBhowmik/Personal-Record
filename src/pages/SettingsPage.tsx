import React, { useRef, useState } from 'react';
import { Download, Keyboard, Lock, Shield, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useApp } from '../context/AppContext';
import { db, exportAllData, importAllData } from '../lib/db';
import { downloadTextFile } from '../lib/utils';
import { Button, Card, Input, Label } from '../components/ui/primitives';
import { PWAInstallButton } from '../components/layout/AppLayout';

export const SettingsPage: React.FC = () => {
  const {
    theme,
    toggleTheme,
    pinConfig,
    setPin,
    disablePin,
    notificationPrefs,
    saveNotificationPrefs,
  } = useApp();

  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [notifForm, setNotifForm] = useState(notificationPrefs);
  const [confirmClear, setConfirmClear] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPin !== confirmPin) {
      toast.error('PINs do not match.');
      return;
    }
    try {
      await setPin(newPin);
      setNewPin('');
      setConfirmPin('');
      toast.success('Security PIN enabled for sensitive modules.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save PIN.');
    }
  };

  const handleExportBackup = async () => {
    try {
      const json = await exportAllData(exportPassphrase.trim() || undefined);
      const suffix = exportPassphrase.trim() ? 'encrypted' : 'plain';
      downloadTextFile(`personal-jyotirmoyb-backup-${suffix}-${new Date().toISOString().slice(0, 10)}.json`, json);
      toast.success(
        exportPassphrase.trim()
          ? 'Encrypted AES-256-GCM backup downloaded.'
          : 'Unencrypted JSON backup downloaded.',
      );
      setExportPassphrase('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importAllData(text, importPassphrase.trim() || undefined);
      toast.success(`Restored ${res.importedModules} module datasets and ${res.importedVault} vault entries.`);
      setImportPassphrase('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  };

  const handleSaveNotif = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveNotificationPrefs(notifForm);
    toast.success('Notification defaults saved locally.');
  };

  const handleClearAllData = async () => {
    await db.transaction('rw', [db.moduleStates, db.favorites, db.recents, db.vaultItems], async () => {
      await db.moduleStates.clear();
      await db.favorites.clear();
      await db.recents.clear();
      await db.vaultItems.clear();
    });
    setConfirmClear(false);
    toast.success('All local module data cleared.');
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="border-b border-border pb-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Settings &amp; Local Backup</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          All application data stays inside your browser&apos;s IndexedDB. Configure PIN protection, encrypted backups, and alert destinations here.
        </p>
      </div>

      {/* Appearance & PWA */}
      <Card className="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-foreground">Appearance &amp; Installable App</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Current theme: <span className="capitalize font-medium text-foreground">{theme}</span> · Progressive Web App offline support enabled.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PWAInstallButton />
          <Button variant="outline" size="sm" onClick={toggleTheme}>
            Switch to {theme === 'dark' ? 'Light' : 'Dark'} Mode
          </Button>
        </div>
      </Card>

      {/* PIN Lock */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-primary" />
            <h2 className="text-base font-semibold text-foreground">Sensitive Module PIN Lock</h2>
          </div>
          <span className="text-xs font-medium text-muted-foreground">
            {pinConfig?.enabled ? 'Active (PBKDF2-SHA256)' : 'Disabled'}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          Protects Tax &amp; TDS, FD/SIP Ladder, Portfolio, Credit Cards, Document Vault, Firewall Reviewer, Secrets Scanner, and GST Invoices against casual shoulder-surfing.
        </p>

        <form onSubmit={(e) => void handleSavePin(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <Label htmlFor="pin-new">New PIN (4–8 digits)</Label>
            <Input
              id="pin-new"
              type="password"
              inputMode="numeric"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              placeholder="e.g. 2468"
            />
          </div>
          <div>
            <Label htmlFor="pin-confirm">Confirm PIN</Label>
            <Input
              id="pin-confirm"
              type="password"
              inputMode="numeric"
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value)}
              placeholder="Re-enter PIN"
            />
          </div>
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" className="flex-1">
              {pinConfig?.enabled ? 'Update PIN' : 'Enable PIN'}
            </Button>
            {pinConfig?.enabled && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  void disablePin();
                  toast.success('PIN lock disabled.');
                }}
              >
                Disable
              </Button>
            )}
          </div>
        </form>
      </Card>

      {/* Encrypted Backup & Restore */}
      <Card className="p-5 space-y-5">
        <div className="flex items-center gap-2">
          <Shield className="h-4 w-4 text-primary" />
          <h2 className="text-base font-semibold text-foreground">Full Data Backup &amp; Restore</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-3">
            <h3 className="text-sm font-medium text-foreground">Export Everything</h3>
            <p className="text-xs text-muted-foreground">
              Add an optional passphrase to encrypt the JSON export with AES-256-GCM before downloading.
            </p>
            <div>
              <Label htmlFor="export-pass">Encryption Passphrase (optional)</Label>
              <Input
                id="export-pass"
                type="password"
                value={exportPassphrase}
                onChange={(e) => setExportPassphrase(e.target.value)}
                placeholder="Leave blank for plain JSON"
              />
            </div>
            <Button size="sm" onClick={() => void handleExportBackup()}>
              <Download className="h-3.5 w-3.5" />
              Download Backup JSON
            </Button>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-medium text-foreground">Restore from Backup</h3>
            <p className="text-xs text-muted-foreground">
              If restoring an encrypted backup, enter its passphrase first, then choose the `.json` file.
            </p>
            <div>
              <Label htmlFor="import-pass">Decryption Passphrase (if encrypted)</Label>
              <Input
                id="import-pass"
                type="password"
                value={importPassphrase}
                onChange={(e) => setImportPassphrase(e.target.value)}
                placeholder="Required only for encrypted backups"
              />
            </div>
            <input
              ref={importRef}
              type="file"
              accept="application/json,.json"
              onChange={(e) => void handleImportBackup(e)}
              className="hidden"
            />
            <Button variant="outline" size="sm" onClick={() => importRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" />
              Select Backup File
            </Button>
          </div>
        </div>
      </Card>

      {/* Alert Notification Destinations */}
      <Card className="p-5 space-y-4">
        <h2 className="text-base font-semibold text-foreground">Alert Destinations (Certs, Renewals &amp; Bookings)</h2>
        <form onSubmit={(e) => void handleSaveNotif(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <Label htmlFor="notif-email">Alert Email</Label>
            <Input
              id="notif-email"
              type="email"
              value={notifForm.email}
              onChange={(e) => setNotifForm({ ...notifForm, email: e.target.value })}
              placeholder="name@jyotirmoyb.com"
            />
          </div>
          <div>
            <Label htmlFor="notif-wa">WhatsApp Number (with country code)</Label>
            <Input
              id="notif-wa"
              value={notifForm.whatsappNumber}
              onChange={(e) => setNotifForm({ ...notifForm, whatsappNumber: e.target.value })}
              placeholder="9198XXXXXXXX"
            />
          </div>
          <div>
            <Label htmlFor="notif-tg">Telegram Chat ID</Label>
            <Input
              id="notif-tg"
              value={notifForm.telegramChatId}
              onChange={(e) => setNotifForm({ ...notifForm, telegramChatId: e.target.value })}
              placeholder="123456789"
            />
          </div>
          <div className="sm:col-span-3 flex justify-end">
            <Button type="submit" size="sm">
              Save Alert Preferences
            </Button>
          </div>
        </form>
      </Card>

      {/* Keyboard shortcuts */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Keyboard className="h-4 w-4 text-primary" />
          <h2 className="text-base font-semibold text-foreground">Keyboard Shortcuts</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div className="flex items-center justify-between border-b border-border/60 py-1.5">
            <span className="text-muted-foreground">Quick Jump / Search Modules</span>
            <kbd className="font-mono text-foreground">Ctrl+K or /</kbd>
          </div>
          <div className="flex items-center justify-between border-b border-border/60 py-1.5">
            <span className="text-muted-foreground">Go to Home Dashboard</span>
            <kbd className="font-mono text-foreground">Alt+H</kbd>
          </div>
          <div className="flex items-center justify-between border-b border-border/60 py-1.5">
            <span className="text-muted-foreground">Open Settings &amp; Backup</span>
            <kbd className="font-mono text-foreground">Alt+S</kbd>
          </div>
          <div className="flex items-center justify-between border-b border-border/60 py-1.5">
            <span className="text-muted-foreground">Close Search Dialog</span>
            <kbd className="font-mono text-foreground">Esc</kbd>
          </div>
        </div>
      </Card>

      {/* Danger zone */}
      <Card className="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-red-500/30">
        <div>
          <h2 className="text-sm font-semibold text-red-600 dark:text-red-400">Clear Local IndexedDB Data</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Permanently wipes all saved module datasets and encrypted vault items in this browser.
          </p>
        </div>
        {confirmClear ? (
          <div className="flex items-center gap-2">
            <Button variant="destructive" size="sm" onClick={() => void handleClearAllData()}>
              Confirm Wipe
            </Button>
            <Button variant="outline" size="sm" onClick={() => setConfirmClear(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setConfirmClear(true)}>
            <Trash2 className="h-3.5 w-3.5" />
            Clear Local Data
          </Button>
        )}
      </Card>
    </div>
  );
};
