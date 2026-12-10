import React from 'react';
import { Link } from 'react-router-dom';
import { Keyboard, LayoutDashboard, Lock, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useApp, type HomeSectionVisibility } from '../context/AppContext';
import { EXISTING_MODULES } from '../core/moduleRegistry';
import { Card, Label, SegmentedTabs, Select } from '../components/ui/primitives';
import { PWAInstallButton } from '../components/layout/AppLayout';

const HOME_SECTION_LABELS: { key: keyof HomeSectionVisibility; label: string; desc: string }[] = [
  {
    key: 'quickAdd',
    label: 'Quick Add row',
    desc: 'Large action buttons for Notes, Shopping, Kitchen, Wardrobe, and Home Inventory.',
  },
  {
    key: 'pinned',
    label: 'Pinned modules row',
    desc: 'Starred modules with drag-to-reorder support.',
  },
  {
    key: 'recent',
    label: 'Recent records card',
    desc: 'Last 6 records opened or edited across all modules.',
  },
  {
    key: 'needsAttention',
    label: 'Needs attention card',
    desc: 'Unchecked items, low stock, laundry/repairs, and expiring warranties.',
  },
  {
    key: 'showPlannedModules',
    label: 'Upcoming module slots',
    desc: 'Display any future upcoming module slots in groups.',
  },
];

export const SettingsPage: React.FC = () => {
  const { theme, setThemeMode, homePrefs, saveHomePrefs } = useApp();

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

  return (
    <div className="space-y-6">
      {/* Appearance & Landing Page */}
      <Card className="p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Appearance &amp; Installable App
            </h2>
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
            Opens automatically on a fresh visit; clicking <strong>Home</strong> always returns to
            the launcher.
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
          Toggle which launcher sections are visible on the Home screen. Group collapse states are
          saved automatically.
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

      {/* Server-Enforced Security Notice */}
      <Card className="p-5 space-y-2 border-primary/20 bg-primary/5">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>Server-Enforced Security, Backup &amp; Unlock Codes</span>
        </div>
        <p className="text-xs text-muted-foreground">
          Client-side PIN storage in browser storage has been removed. Level 2 sensitive unlock
          codes are hashed in Postgres under{' '}
          <Link to="/admin/security" className="text-primary font-medium hover:underline">
            Admin → Security
          </Link>
          , and passphrase-encrypted full backups live under{' '}
          <Link to="/admin/backup" className="text-primary font-medium hover:underline">
            Admin → Backup &amp; Restore
          </Link>
          .
        </p>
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
            <span className="text-muted-foreground">Open Admin Settings (Level 3)</span>
            <kbd className="font-mono text-foreground">Alt+S</kbd>
          </div>
          <div className="flex items-center justify-between border-b border-border/60 py-1.5 sm:col-span-2">
            <span className="text-muted-foreground flex items-center gap-1.5">
              <Lock className="h-3 w-3" /> Level 2 Sensitive Module Timeout
            </span>
            <span className="font-mono text-foreground">5 minutes idle</span>
          </div>
        </div>
      </Card>
    </div>
  );
};
