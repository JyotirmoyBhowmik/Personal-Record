import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Keyboard,
  LayoutDashboard,
  Lock,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { useApp, type HomeSectionVisibility } from '../context/AppContext';
import { db } from '../lib/db';
import {
  applyBackupImport,
  exportVersionedBackup,
  previewBackupImport,
  type BackupImportPreview,
  type BackupImportStrategy,
} from '../core/backup';
import { EXISTING_MODULES, MODULE_REGISTRY } from '../core/moduleRegistry';
import { downloadTextFile } from '../lib/utils';
import { Button, Card, Input, Label, SegmentedTabs, Select, StatusText } from '../components/ui/primitives';
import { PWAInstallButton } from '../components/layout/AppLayout';

const HOME_SECTION_LABELS: { key: keyof HomeSectionVisibility; label: string; desc: string }[] = [
  { key: 'quickAdd', label: 'Quick Add row', desc: 'Large action buttons for Notes, Shopping, Kitchen, Wardrobe, and Home Inventory.' },
  { key: 'pinned', label: 'Pinned modules row', desc: 'Starred modules with drag-to-reorder support.' },
  { key: 'recent', label: 'Recent records card', desc: 'Last 6 records opened or edited across all modules.' },
  { key: 'needsAttention', label: 'Needs attention card', desc: 'Unchecked items, low stock, laundry/repairs, and expiring warranties.' },
  { key: 'showPlannedModules', label: 'Upcoming module slots', desc: 'Display any future upcoming module slots in groups.' },
];

export const SettingsPage: React.FC = () => {
  const {
    theme,
    setThemeMode,
    pinConfig,
    setPin,
    disablePin,
    notificationPrefs,
    saveNotificationPrefs,
    homePrefs,
    saveHomePrefs,
  } = useApp();

  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState('');

  const [exportPassphrase, setExportPassphrase] = useState('');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [importPreview, setImportPreview] = useState<BackupImportPreview | null>(null);
  const [importStrategy, setImportStrategy] = useState<BackupImportStrategy>('merge');
  const [importBusy, setImportBusy] = useState(false);

  const [notifForm, setNotifForm] = useState(notificationPrefs);
  const [confirmClear, setConfirmClear] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  const sensitiveModuleNames = useMemo(
    () => MODULE_REGISTRY.filter((m) => m.sensitive).map((m) => m.title),
    [],
  );

  const handleToggleSection = (key: keyof HomeSectionVisibility) => {
    const next = {
      ...homePrefs,
      visibleSections: {
        ...homePrefs.visibleSections,
        [key]: !homePrefs.visibleSections[key],
      },
    };
    void saveHomePrefs(next);
  };

  const handleDefaultLandingChange = (route: string) => {
    void saveHomePrefs({ ...homePrefs, defaultLandingRoute: route });
    toast.success('Default landing page saved.');
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    if (!/^\d{4,8}$/.test(newPin)) {
      setPinError('PIN must be 4 to 8 digits.');
      return;
    }
    if (newPin !== confirmPin) {
      setPinError('PINs do not match.');
      return;
    }
    try {
      await setPin(newPin);
      setNewPin('');
      setConfirmPin('');
      toast.success('Security PIN enabled for sensitive modules.');
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Failed to save PIN.');
    }
  };

  const handleExportBackup = async () => {
    try {
      const json = await exportVersionedBackup(exportPassphrase.trim() || undefined);
      const suffix = exportPassphrase.trim() ? 'encrypted' : 'plain';
      downloadTextFile(
        `personal-record-backup-v2-${suffix}-${new Date().toISOString().slice(0, 10)}.json`,
        json,
      );
      toast.success(
        exportPassphrase.trim()
          ? 'Encrypted AES-256-GCM versioned backup downloaded.'
          : 'Versioned JSON backup downloaded.',
      );
      setExportPassphrase('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const preview = await previewBackupImport(text, importPassphrase.trim() || undefined);
      setImportPreview(preview);
      setImportStrategy('merge');
      toast.info('Backup analyzed. Review the preview below before confirming import.');
    } catch (err) {
      setImportPreview(null);
      toast.error(err instanceof Error ? err.message : 'Could not parse backup file.');
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    setImportBusy(true);
    try {
      const res = await applyBackupImport(importPreview, importStrategy);
      toast.success(
        `Import complete: ${res.added} added, ${res.updated} updated, ${res.skipped} skipped.`,
      );
      setImportPreview(null);
      setImportPassphrase('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImportBusy(false);
    }
  };

  const handleSaveNotif = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveNotificationPrefs(notifForm);
    toast.success('Notification defaults saved locally.');
  };

  const handleClearAllData = async () => {
    await db.transaction(
      'rw',
      [
        db.moduleStates,
        db.favorites,
        db.recents,
        db.vaultItems,
        db.notesEntries,
        db.shoppingLists,
        db.shoppingItems,
        db.shoppingCatalogue,
        db.shoppingTrips,
        db.shoppingWishlist,
        db.wardrobeItems,
        db.wardrobeOutfits,
        db.wardrobeWearLogs,
        db.wardrobeWishlist,
        db.wardrobePhotos,
        db.kitchenItems,
        db.kitchenLogs,
        db.kitchenLpgEntries,
        db.kitchenRecipes,
        db.personalThings,
        db.personalThingLends,
        db.personalThingChecklists,
        db.personalThingWishlist,
        db.personalThingAttachments,
        db.homeRooms,
        db.homeItems,
        db.homeMaintenanceTasks,
        db.homeMoveLogs,
        db.homeWishlists,
        db.homeAttachments,
      ],
      async () => {
        await db.moduleStates.clear();
        await db.favorites.clear();
        await db.recents.clear();
        await db.vaultItems.clear();
        await db.notesEntries.clear();
        await db.shoppingLists.clear();
        await db.shoppingItems.clear();
        await db.shoppingCatalogue.clear();
        await db.shoppingTrips.clear();
        await db.shoppingWishlist.clear();
        await db.wardrobeItems.clear();
        await db.wardrobeOutfits.clear();
        await db.wardrobeWearLogs.clear();
        await db.wardrobeWishlist.clear();
        await db.wardrobePhotos.clear();
        await db.kitchenItems.clear();
        await db.kitchenLogs.clear();
        await db.kitchenLpgEntries.clear();
        await db.kitchenRecipes.clear();
        await db.personalThings.clear();
        await db.personalThingLends.clear();
        await db.personalThingChecklists.clear();
        await db.personalThingWishlist.clear();
        await db.personalThingAttachments.clear();
        await db.homeRooms.clear();
        await db.homeItems.clear();
        await db.homeMaintenanceTasks.clear();
        await db.homeMoveLogs.clear();
        await db.homeWishlists.clear();
        await db.homeAttachments.clear();
      },
    );
    setConfirmClear(false);
    toast.success('All local module data cleared.');
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="border-b border-border pb-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Settings &amp; Local Backup</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Customize your Home launcher, configure PIN protection for sensitive modules, and export or preview-restore all IndexedDB data.
        </p>
      </div>

      {/* Appearance & Landing Page */}
      <Card className="p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">Appearance &amp; Installable App</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Choose Light or Dark theme and install Personal Record for offline access.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PWAInstallButton />
            <SegmentedTabs
              value={theme}
              onChange={setThemeMode}
              options={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </div>
        </div>

        <div className="pt-4 border-t border-border grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
          <div>
            <Label htmlFor="default-landing">Default landing page (new browser session)</Label>
            <Select
              id="default-landing"
              value={homePrefs.defaultLandingRoute}
              onChange={(e) => handleDefaultLandingChange(e.target.value)}
            >
              <option value="/">Home Launcher (/)</option>
              {EXISTING_MODULES.map((m) => (
                <option key={m.id} value={m.route}>
                  {m.title} ({m.route})
                </option>
              ))}
            </Select>
          </div>
          <p className="text-xs text-muted-foreground">
            Opens automatically on a fresh visit; clicking <strong>Home</strong> always returns to the launcher.
          </p>
        </div>
      </Card>

      {/* Home Screen Section Visibility */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <LayoutDashboard className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="text-base font-semibold text-foreground">Home Screen Sections</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Toggle which launcher sections are visible on the Home screen. Group collapse states are saved automatically.
        </p>

        <div className="divide-y divide-border/70">
          {HOME_SECTION_LABELS.map((item) => {
            const checked = homePrefs.visibleSections[item.key];
            const inputId = `toggle-home-${item.key}`;
            return (
              <label
                key={item.key}
                htmlFor={inputId}
                className="flex items-start justify-between gap-4 py-3 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground">{item.label}</div>
                  <div className="text-xs text-muted-foreground">{item.desc}</div>
                </div>
                <input
                  id={inputId}
                  type="checkbox"
                  checked={checked}
                  onChange={() => handleToggleSection(item.key)}
                  className="mt-1 h-4 w-4 rounded border-input accent-primary cursor-pointer shrink-0"
                />
              </label>
            );
          })}
        </div>
      </Card>

      {/* Versioned Backup & Previewed Restore */}
      <Card className="p-5 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-base font-semibold text-foreground">Full Data Backup &amp; Safe Restore</h2>
          </div>
          <span className="text-xs font-mono text-muted-foreground">Schema v2</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-3">
            <h3 className="text-sm font-medium text-foreground">Export All Modules</h3>
            <p className="text-xs text-muted-foreground">
              Exports every module dataset, encrypted vault items, pins, and settings into one versioned JSON file. Add an optional passphrase for AES-256-GCM encryption.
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
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Download Backup JSON
            </Button>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-medium text-foreground">Import with Diff Preview</h3>
            <p className="text-xs text-muted-foreground">
              Selecting a backup file never overwrites silently — you will see every record that will be added, updated, or skipped before confirming.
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
              onChange={(e) => void handleSelectBackupFile(e)}
              className="hidden"
            />
            <Button variant="outline" size="sm" onClick={() => importRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Preview Backup File
            </Button>
          </div>
        </div>

        {/* Non-destructive Import Preview Panel */}
        {importPreview && (
          <div className="mt-4 rounded-lg border border-border bg-muted/40 p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-border pb-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Import Preview Ready</h3>
                <p className="text-xs text-muted-foreground">
                  Backup v{importPreview.schemaVersion} · Exported{' '}
                  {new Date(importPreview.exportedAt).toLocaleString('en-IN')}
                  {importPreview.encrypted ? ' · Decrypted' : ''}
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                <StatusText tone="ok">+{importPreview.totals.added} add</StatusText>
                <StatusText tone="warn">~{importPreview.totals.updated} update</StatusText>
                <StatusText tone="neutral">{importPreview.totals.skipped} skip</StatusText>
              </div>
            </div>

            {importPreview.modules.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-foreground">Module Datasets</div>
                <div className="max-h-48 overflow-y-auto rounded-md border border-border bg-card divide-y divide-border/70">
                  {importPreview.modules.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-foreground">{item.label}</span>
                        <span className="text-muted-foreground ml-2">{item.detail}</span>
                      </div>
                      <StatusText
                        tone={
                          item.status === 'added'
                            ? 'ok'
                            : item.status === 'updated'
                              ? 'warn'
                              : 'neutral'
                        }
                      >
                        {item.status === 'added'
                          ? 'Add'
                          : item.status === 'updated'
                            ? importStrategy === 'add-only'
                              ? 'Skip (add-only)'
                              : 'Update'
                            : 'Skip'}
                      </StatusText>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {importPreview.vaultItems.length > 0 && (
              <div className="text-xs text-muted-foreground">
                Document Vault: {importPreview.vaultItems.filter((v) => v.status === 'added').length} added,{' '}
                {importPreview.vaultItems.filter((v) => v.status === 'updated').length} updated,{' '}
                {importPreview.vaultItems.filter((v) => v.status === 'skipped').length} unchanged.
              </div>
            )}

            {importPreview.notesEntries.length > 0 && (
              <div className="text-xs text-muted-foreground">
                Notes Vault: {importPreview.notesEntries.filter((n) => n.status === 'added').length} added,{' '}
                {importPreview.notesEntries.filter((n) => n.status === 'updated').length} updated,{' '}
                {importPreview.notesEntries.filter((n) => n.status === 'skipped').length} unchanged.
              </div>
            )}

            {importPreview.shoppingRecords.length > 0 && (
              <div className="text-xs text-muted-foreground">
                Shopping: {importPreview.shoppingRecords.filter((s) => s.status === 'added').length} added,{' '}
                {importPreview.shoppingRecords.filter((s) => s.status === 'updated').length} updated,{' '}
                {importPreview.shoppingRecords.filter((s) => s.status === 'skipped').length} unchanged.
              </div>
            )}

            {importPreview.wardrobeRecords.length > 0 && (
              <div className="text-xs text-muted-foreground">
                Wardrobe: {importPreview.wardrobeRecords.filter((w) => w.status === 'added').length} added,{' '}
                {importPreview.wardrobeRecords.filter((w) => w.status === 'updated').length} updated,{' '}
                {importPreview.wardrobeRecords.filter((w) => w.status === 'skipped').length} unchanged.
              </div>
            )}

            {importPreview.kitchenRecords.length > 0 && (
              <div className="text-xs text-muted-foreground">
                Kitchen: {importPreview.kitchenRecords.filter((k) => k.status === 'added').length} added,{' '}
                {importPreview.kitchenRecords.filter((k) => k.status === 'updated').length} updated,{' '}
                {importPreview.kitchenRecords.filter((k) => k.status === 'skipped').length} unchanged.
              </div>
            )}

            {importPreview.personalThingsRecords.length > 0 && (
              <div className="text-xs text-muted-foreground">
                Personal Things: {importPreview.personalThingsRecords.filter((p) => p.status === 'added').length} added,{' '}
                {importPreview.personalThingsRecords.filter((p) => p.status === 'updated').length} updated,{' '}
                {importPreview.personalThingsRecords.filter((p) => p.status === 'skipped').length} unchanged.
              </div>
            )}

            {importPreview.homeInventoryRecords.length > 0 && (
              <div className="text-xs text-muted-foreground">
                Home Inventory: {importPreview.homeInventoryRecords.filter((h) => h.status === 'added').length} added,{' '}
                {importPreview.homeInventoryRecords.filter((h) => h.status === 'updated').length} updated,{' '}
                {importPreview.homeInventoryRecords.filter((h) => h.status === 'skipped').length} unchanged.
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t border-border">
              <SegmentedTabs
                value={importStrategy}
                onChange={setImportStrategy}
                options={[
                  { value: 'merge', label: 'Add & Update Changed' },
                  { value: 'add-only', label: 'Add New Only (No Overwrites)' },
                ]}
              />
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setImportPreview(null)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={importBusy}
                  onClick={() => void handleConfirmImport()}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {importBusy ? 'Importing...' : 'Confirm Import'}
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* PIN Lock */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-base font-semibold text-foreground">Sensitive Module PIN Lock</h2>
          </div>
          <span className="text-xs font-medium text-muted-foreground">
            {pinConfig?.enabled ? 'Active (PBKDF2-SHA256)' : 'Disabled'}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          Protects sensitive modules ({sensitiveModuleNames.join(', ')}) against casual access.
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
              aria-invalid={Boolean(pinError)}
              aria-describedby={pinError ? 'pin-error-msg' : undefined}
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
              aria-invalid={Boolean(pinError)}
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
          {pinError && (
            <p id="pin-error-msg" role="alert" className="sm:col-span-3 text-xs text-red-600 dark:text-red-400">
              {pinError}
            </p>
          )}
        </form>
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
          <Keyboard className="h-4 w-4 text-primary" aria-hidden="true" />
          <h2 className="text-base font-semibold text-foreground">Keyboard Shortcuts</h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div className="flex items-center justify-between border-b border-border/60 py-1.5">
            <span className="text-muted-foreground">Focus Global Search</span>
            <kbd className="font-mono text-foreground">/</kbd>
          </div>
          <div className="flex items-center justify-between border-b border-border/60 py-1.5">
            <span className="text-muted-foreground">Open Command Palette &amp; Quick Add</span>
            <kbd className="font-mono text-foreground">Ctrl+K / Cmd+K</kbd>
          </div>
          <div className="flex items-center justify-between border-b border-border/60 py-1.5">
            <span className="text-muted-foreground">Go to Home Launcher</span>
            <kbd className="font-mono text-foreground">Alt+H</kbd>
          </div>
          <div className="flex items-center justify-between border-b border-border/60 py-1.5">
            <span className="text-muted-foreground">Open Settings &amp; Backup</span>
            <kbd className="font-mono text-foreground">Alt+S</kbd>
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
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Clear Local Data
          </Button>
        )}
      </Card>
    </div>
  );
};
