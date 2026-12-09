import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  BellRing,
  Boxes,
  CheckCircle2,
  ChevronRight,
  CloudUpload,
  Database,
  Download,
  KeyRound,
  LayoutDashboard,
  Lock,
  MailCheck,
  RefreshCw,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  ACCENT_SURFACE_CLASSES,
  ADMIN_NAV_ITEMS,
  REGISTRY,
  TARGET_GROUPS_BY_ID,
  getDisabledModuleIds,
  setModuleEnabledState,
  type TopSection,
} from '../core/registry';
import {
  clearAuditEvents,
  getStorageDiagnostics,
  listAuditEvents,
  recordAuditEvent,
  type AuditCategory,
  type AuditLogEntry,
} from '../core/audit';
import { syncLocalDatabaseToPostgres } from '../core/repository';
import { SettingsPage } from './SettingsPage';
import { Button, Card, Input } from '../components/ui/primitives';
import { cn, downloadTextFile } from '../lib/utils';

type AdminTabId =
  | 'admin-dashboard'
  | 'admin-settings'
  | 'admin-alerts'
  | 'admin-security'
  | 'admin-modules'
  | 'admin-data'
  | 'admin-audit';

function resolveAdminTab(pathname: string): AdminTabId {
  if (pathname === '/admin/settings') return 'admin-settings';
  if (pathname === '/admin/email-alerts') return 'admin-alerts';
  if (pathname === '/admin/security') return 'admin-security';
  if (pathname === '/admin/modules') return 'admin-modules';
  if (pathname === '/admin/data') return 'admin-data';
  if (pathname === '/admin/audit-log') return 'admin-audit';
  return 'admin-dashboard';
}

export const AdminModulesPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const activeTab = useMemo(() => resolveAdminTab(location.pathname), [location.pathname]);

  const [disabledIds, setDisabledIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [sectionFilter, setSectionFilter] = useState<'all' | TopSection>('all');

  // Diagnostics, DB status & Audit log state
  const [storageDiag, setStorageDiag] = useState<{
    totalTables: number;
    tableCounts: Record<string, number>;
    totalRecords: number;
  }>({ totalTables: 13, tableCounts: {}, totalRecords: 0 });
  const [dbStatus, setDbStatus] = useState<{
    configured: boolean;
    storageMode: string;
    collections?: Array<{ collection: string; count: number }>;
  }>({ configured: false, storageMode: 'indexeddb-local' });
  const [authStatus, setAuthStatus] = useState<{
    authenticated: boolean;
    role: string | null;
    needsFirstRunSetup: boolean;
    source: string;
  } | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [auditCategoryFilter, setAuditCategoryFilter] = useState<'all' | AuditCategory>('all');
  const [syncingDb, setSyncingDb] = useState(false);

  // Email & Alerts state
  const [alertEmail, setAlertEmail] = useState('');
  const [alertSubject, setAlertSubject] = useState('Personal-Record Alert Verification');
  const [sendingAlert, setSendingAlert] = useState(false);

  // Security first-run password claim state
  const [claimPass, setClaimPass] = useState('');
  const [claiming, setClaiming] = useState(false);

  const refreshAdminData = async () => {
    const [disabled, diag, audit] = await Promise.all([
      getDisabledModuleIds(),
      getStorageDiagnostics(),
      listAuditEvents(150),
    ]);
    setDisabledIds(disabled);
    setStorageDiag(diag);
    setAuditEntries(audit);

    try {
      const [recRes, sessRes] = await Promise.all([
        fetch('/api/records', { headers: { 'X-Requested-With': 'fetch' } }),
        fetch('/api/auth/session', { headers: { 'X-Requested-With': 'fetch' } }),
      ]);
      if (recRes.ok) {
        const recData = (await recRes.json()) as typeof dbStatus;
        setDbStatus(recData);
      }
      if (sessRes.ok) {
        const sessData = (await sessRes.json()) as typeof authStatus;
        setAuthStatus(sessData);
      }
    } catch {
      // Offline mode
    }
  };

  useEffect(() => {
    void refreshAdminData();
  }, [location.pathname]);

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return REGISTRY.filter((m) => {
      if (sectionFilter !== 'all' && m.section !== sectionFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q) ||
        m.route.toLowerCase().includes(q) ||
        m.keywords.some((k) => k.toLowerCase().includes(q))
      );
    }).sort((a, b) => a.order - b.order);
  }, [query, sectionFilter]);

  const filteredAudit = useMemo(() => {
    if (auditCategoryFilter === 'all') return auditEntries;
    return auditEntries.filter((e) => e.category === auditCategoryFilter);
  }, [auditEntries, auditCategoryFilter]);

  const handleToggleModule = async (
    moduleId: string,
    title: string,
    currentlyEnabled: boolean,
  ) => {
    const nextDisabled = await setModuleEnabledState(moduleId, !currentlyEnabled);
    setDisabledIds(new Set(nextDisabled));
    await recordAuditEvent({
      category: 'module',
      action: !currentlyEnabled ? 'Module Enabled' : 'Module Hidden',
      detail: `${title} (${moduleId})`,
    });
    setAuditEntries(await listAuditEvents(150));
    toast.success(`${!currentlyEnabled ? 'Enabled' : 'Hidden'} ${title}`);
  };

  const handleSyncPostgres = async () => {
    setSyncingDb(true);
    try {
      const res = await syncLocalDatabaseToPostgres();
      await recordAuditEvent({
        category: 'database',
        action: 'Postgres Snapshot Sync',
        detail: res.configured
          ? `Synced ${res.syncedCount} records to Neon Postgres`
          : 'DATABASE_URL not set; local IndexedDB verified',
      });
      if (res.configured) {
        toast.success(`Synced ${res.syncedCount} records to Neon Postgres`);
      } else {
        toast.info('Local IndexedDB active. Set DATABASE_URL in Vercel to enable Neon sync.');
      }
      await refreshAdminData();
    } catch {
      toast.error('Database sync failed.');
    } finally {
      setSyncingDb(false);
    }
  };

  const handleSendTestAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!alertEmail.trim()) return;
    setSendingAlert(true);
    try {
      const res = await fetch('/api/notify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
        body: JSON.stringify({
          to: alertEmail.trim(),
          subject: alertSubject.trim() || 'Personal-Record Alert Verification',
          items: [
            {
              title: 'Admin Test Notification',
              module: 'Admin · Email & Alerts',
              dueDate: new Date().toISOString().slice(0, 10),
              detail: 'Verified alert delivery from Personal-Record.',
            },
          ],
        }),
      });
      const data = (await res.json()) as { error?: string; ok?: boolean };
      if (res.ok && data.ok) {
        await recordAuditEvent({
          category: 'alerts',
          action: 'Test Email Dispatched',
          detail: `Sent to ${alertEmail.trim()}`,
        });
        toast.success(`Test alert sent to ${alertEmail.trim()}`);
      } else {
        await recordAuditEvent({
          category: 'alerts',
          action: 'Test Email Attempted',
          detail: data.error || 'RESEND_API_KEY not configured on server',
        });
        toast.info(data.error || 'Configure RESEND_API_KEY in Vercel to send live emails.');
      }
      setAuditEntries(await listAuditEvents(150));
    } catch {
      toast.error('Could not reach /api/notify');
    } finally {
      setSendingAlert(false);
    }
  };

  const handleClaimPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (claimPass.length < 8) {
      toast.error('Password must be at least 8 characters.');
      return;
    }
    setClaiming(true);
    try {
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
        body: JSON.stringify({ password: claimPass }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        await recordAuditEvent({
          category: 'security',
          action: 'Password Gate Claimed',
          detail: 'First-run scrypt password hash locked on server',
        });
        setClaimPass('');
        toast.success('Server password hash claimed and session issued.');
        await refreshAdminData();
      } else {
        toast.error(data.error || 'Password setup already claimed or env hash active.');
      }
    } catch {
      toast.error('Failed to call /api/auth/setup.');
    } finally {
      setClaiming(false);
    }
  };

  const activeNavItem =
    ADMIN_NAV_ITEMS.find((i) => i.id === activeTab) ?? ADMIN_NAV_ITEMS[0];
  const ActiveIcon = activeNavItem.icon;

  return (
    <div className="space-y-6">
      {/* Admin Console Header & 7-Tab Navigation Bar */}
      <div className="border-b border-border pb-4 space-y-3">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs text-muted-foreground"
        >
          <Link to="/" className="hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <Link to="/admin" className="hover:text-foreground">
            Admin
          </Link>
          <ChevronRight className="h-3.5 w-3.5" />
          <span className="font-medium text-foreground">{activeNavItem.title}</span>
        </nav>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <ActiveIcon className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                Admin · {activeNavItem.title}
              </h1>
              <p className="text-xs text-muted-foreground">{activeNavItem.description}</p>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => void refreshAdminData()}
            className="self-start sm:self-auto"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh Diagnostics</span>
          </Button>
        </div>

        {/* 7 Hidden Admin Section Tabs */}
        <div
          role="tablist"
          aria-label="Admin sections"
          className="flex flex-wrap items-center gap-1.5 pt-2"
        >
          {ADMIN_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeTab;
            return (
              <Link
                key={item.id}
                to={item.route}
                role="tab"
                aria-selected={active}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.title}</span>
              </Link>
            );
          })}
        </div>
      </div>

      {/* ===================================================================
          TAB 1: DASHBOARD (/admin)
         =================================================================== */}
      {activeTab === 'admin-dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Registered Modules</span>
                <Boxes className="h-4 w-4 text-primary" />
              </div>
              <div className="text-2xl font-bold text-foreground">
                {REGISTRY.length - disabledIds.size} / {REGISTRY.length}
              </div>
              <div className="text-[11px] text-muted-foreground">
                10 groups (6 Personal · 4 Professional)
              </div>
            </Card>

            <Card className="p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Local IndexedDB Records</span>
                <Database className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="text-2xl font-bold text-foreground">
                {storageDiag.totalRecords}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Across {storageDiag.totalTables} Dexie object stores
              </div>
            </Card>

            <Card className="p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Server Database Adapter</span>
                <Activity className="h-4 w-4 text-cyan-500" />
              </div>
              <div className="text-lg font-bold text-foreground">
                {dbStatus.configured ? 'Neon Postgres Connected' : 'IndexedDB Offline-First'}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Mode: <code>{dbStatus.storageMode}</code>
              </div>
            </Card>

            <Card className="p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Password Gate &amp; Vault</span>
                <ShieldCheck className="h-4 w-4 text-violet-500" />
              </div>
              <div className="text-lg font-bold text-foreground">
                {authStatus?.source && authStatus.source !== 'none'
                  ? `Active (${authStatus.source})`
                  : 'Sandbox Preview Mode'}
              </div>
              <div className="text-[11px] text-muted-foreground">
                3 sensitive modules PIN-protectable
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-foreground">
                  Repository Storage Breakdown
                </h2>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleSyncPostgres()}
                  disabled={syncingDb}
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  <span>{syncingDb ? 'Syncing...' : 'Sync to Neon Postgres'}</span>
                </Button>
              </div>
              <div className="divide-y divide-border text-xs">
                {Object.entries(storageDiag.tableCounts).map(([table, count]) => (
                  <div key={table} className="flex items-center justify-between py-2">
                    <span className="font-mono text-muted-foreground">{table}</span>
                    <span className="font-mono font-semibold text-foreground">{count}</span>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-foreground">Recent Audit Events</h2>
                <Link
                  to="/admin/audit-log"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  View all ({auditEntries.length})
                </Link>
              </div>
              {auditEntries.length === 0 ? (
                <p className="text-xs text-muted-foreground py-6 text-center">
                  No audit events recorded yet. Actions on modules, backups, and security appear here.
                </p>
              ) : (
                <div className="divide-y divide-border text-xs">
                  {auditEntries.slice(0, 6).map((entry) => (
                    <div key={entry.id} className="py-2 flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-foreground">{entry.action}</div>
                        <div className="text-muted-foreground">{entry.detail}</div>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                        {new Date(entry.timestamp).toLocaleTimeString('en-IN', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* ===================================================================
          TAB 2, 6: SETTINGS (/admin/settings) & DATA (/admin/data)
         =================================================================== */}
      {(activeTab === 'admin-settings' || activeTab === 'admin-data') && (
        <div className="space-y-6">
          {activeTab === 'admin-data' && (
            <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-bold text-foreground">
                  Repository Layer · IndexedDB ↔ Neon Postgres Sync
                </h2>
                <p className="text-xs text-muted-foreground mt-1">
                  All modules persist via <code>RecordRepository&lt;T&gt;</code> (<code>src/core/repository.ts</code>). Push a full local snapshot to <code>/api/records</code> or export a versioned JSON backup below.
                </p>
              </div>
              <Button
                size="sm"
                onClick={() => void handleSyncPostgres()}
                disabled={syncingDb}
              >
                <CloudUpload className="h-3.5 w-3.5" />
                <span>{syncingDb ? 'Syncing Snapshot...' : 'Sync Snapshot to Postgres'}</span>
              </Button>
            </Card>
          )}
          <SettingsPage />
        </div>
      )}

      {/* ===================================================================
          TAB 3: EMAIL & ALERTS (/admin/email-alerts)
         =================================================================== */}
      {activeTab === 'admin-alerts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <MailCheck className="h-5 w-5 text-primary" />
              <div>
                <h2 className="text-base font-bold text-foreground">
                  Test Resend Email Dispatcher (<code>/api/notify</code>)
                </h2>
                <p className="text-xs text-muted-foreground">
                  Dispatches an immediate verification digest through your server-side Resend integration.
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleSendTestAlert(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Recipient Email
                </label>
                <Input
                  type="email"
                  required
                  value={alertEmail}
                  onChange={(e) => setAlertEmail(e.target.value)}
                  placeholder="jyotirmoy.bhowmik@gmail.com"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Subject Line
                </label>
                <Input
                  value={alertSubject}
                  onChange={(e) => setAlertSubject(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={sendingAlert}>
                <BellRing className="h-3.5 w-3.5" />
                <span>{sendingAlert ? 'Sending...' : 'Send Verification Alert'}</span>
              </Button>
            </form>
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-base font-bold text-foreground">
              Shared Reminders Engine Offsets (<code>src/core/engines.ts</code>)
            </h2>
            <p className="text-xs text-muted-foreground">
              All modules with due dates (Bills, FD Maturity, Document Vault, Cert &amp; Domain Tracker, Maintenance Log, DR Drills) share configurable reminder windows:
            </p>
            <ul className="space-y-2 text-xs">
              <li className="flex items-center justify-between rounded-md bg-muted/60 px-3 py-2">
                <span className="font-medium text-foreground">Info Window</span>
                <span className="font-mono text-muted-foreground">30 days before due date</span>
              </li>
              <li className="flex items-center justify-between rounded-md bg-amber-500/10 px-3 py-2">
                <span className="font-medium text-amber-700 dark:text-amber-400">Warning Window</span>
                <span className="font-mono text-amber-700 dark:text-amber-400">14 &amp; 7 days before due date</span>
              </li>
              <li className="flex items-center justify-between rounded-md bg-rose-500/10 px-3 py-2">
                <span className="font-medium text-rose-700 dark:text-rose-400">Critical / Overdue Window</span>
                <span className="font-mono text-rose-700 dark:text-rose-400">≤ 3 days or past due</span>
              </li>
            </ul>
          </Card>
        </div>
      )}

      {/* ===================================================================
          TAB 4: SECURITY (/admin/security)
         =================================================================== */}
      {activeTab === 'admin-security' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-4">
              <div className="flex items-center gap-2.5">
                <KeyRound className="h-5 w-5 text-primary" />
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    Server-Side Password Gate (<code>proxy.ts</code>)
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Salted <code>scrypt</code> verification + HMAC-SHA256 <code>HttpOnly</code> session cookie with global <code>SESSION_VERSION</code> revocation.
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Gate Source:</span>
                  <span className="font-mono font-semibold text-foreground">
                    {authStatus?.source ?? 'checking...'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">First-Run Claim Available:</span>
                  <span className="font-mono font-semibold text-foreground">
                    {authStatus?.needsFirstRunSetup ? 'Yes' : 'Locked'}
                  </span>
                </div>
              </div>

              {authStatus?.needsFirstRunSetup && (
                <form onSubmit={(e) => void handleClaimPassword(e)} className="space-y-3">
                  <label className="block text-xs font-medium text-foreground">
                    Claim Initial Server Password (8+ chars)
                  </label>
                  <div className="flex gap-2">
                    <Input
                      type="password"
                      value={claimPass}
                      onChange={(e) => setClaimPass(e.target.value)}
                      placeholder="Enter initial site password..."
                    />
                    <Button type="submit" disabled={claiming}>
                      {claiming ? 'Locking...' : 'Claim'}
                    </Button>
                  </div>
                </form>
              )}

              <div className="pt-2 flex items-center gap-3 text-xs">
                <Link to="/login" className="text-primary font-semibold hover:underline">
                  Open /login Gate Screen →
                </Link>
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <h2 className="text-base font-bold text-foreground">
                Client-Side Encryption &amp; Sensitive Modules
              </h2>
              <p className="text-xs text-muted-foreground">
                Modules marked <code>sensitive: true</code> in <code>src/core/registry.ts</code> require your local PIN when session lock is enabled:
              </p>
              <ul className="divide-y divide-border text-xs">
                {REGISTRY.filter((m) => m.sensitive).map((m) => (
                  <li key={m.id} className="py-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Lock className="h-3.5 w-3.5 text-violet-500" />
                      <Link to={m.route} className="font-semibold text-foreground hover:text-primary">
                        {m.title}
                      </Link>
                    </div>
                    <span className="font-mono text-muted-foreground">{m.route}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}

      {/* ===================================================================
          TAB 5: MODULES (/admin/modules)
         =================================================================== */}
      {activeTab === 'admin-modules' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter registry by title, route, or keyword..."
                className="pl-9"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal className="h-4 w-4 text-muted-foreground mr-1" />
              {(['all', 'personal', 'professional'] as const).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setSectionFilter(sec)}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors cursor-pointer',
                    sectionFilter === sec
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:text-foreground',
                  )}
                >
                  {sec}
                </button>
              ))}
            </div>
          </div>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/50 text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-semibold">#</th>
                    <th className="px-4 py-3 font-semibold">Module</th>
                    <th className="px-4 py-3 font-semibold">Group</th>
                    <th className="px-4 py-3 font-semibold">Canonical Route &amp; 301 Legacy</th>
                    <th className="px-4 py-3 font-semibold">Sub-Items</th>
                    <th className="px-4 py-3 font-semibold text-right">Enabled</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredModules.map((mod) => {
                    const Icon = mod.icon;
                    const group = TARGET_GROUPS_BY_ID[mod.group];
                    const isEnabled = mod.enabled && !disabledIds.has(mod.id);
                    return (
                      <tr key={mod.id} className="hover:bg-muted/30">
                        <td className="px-4 py-3 font-mono text-muted-foreground">{mod.order}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={cn(
                                'flex h-8 w-8 items-center justify-center rounded-md shrink-0',
                                ACCENT_SURFACE_CLASSES[mod.accent],
                              )}
                            >
                              <Icon className="h-4 w-4" />
                            </span>
                            <div>
                              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                                <Link to={mod.route} className="hover:text-primary hover:underline">
                                  {mod.title}
                                </Link>
                                {mod.sensitive && (
                                  <Lock
                                    className="h-3 w-3 text-violet-500"
                                    aria-label="Sensitive / PIN-protectable"
                                  />
                                )}
                              </div>
                              <div className="text-[11px] text-muted-foreground line-clamp-1 max-w-xs">
                                {mod.description}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            to={group.route}
                            className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 font-medium text-foreground hover:text-primary"
                          >
                            <span className="capitalize text-muted-foreground">{mod.section}</span>
                            <span>/</span>
                            <span>{group.title}</span>
                          </Link>
                        </td>
                        <td className="px-4 py-3 font-mono">
                          <div className="text-foreground">{mod.route}</div>
                          {mod.legacyRoutes.map((lr) => (
                            <div key={lr} className="text-[11px] text-muted-foreground">
                              301 ← {lr}
                            </div>
                          ))}
                        </td>
                        <td className="px-4 py-3">
                          {mod.subItems.length === 0 ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {mod.subItems.map((s) => (
                                <Link
                                  key={s.id}
                                  to={s.route}
                                  className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-foreground hover:text-primary"
                                >
                                  {s.title}
                                </Link>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={isEnabled}
                            onClick={() => void handleToggleModule(mod.id, mod.title, isEnabled)}
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer',
                              isEnabled
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                : 'bg-muted text-muted-foreground',
                            )}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{isEnabled ? 'Enabled' : 'Hidden'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* ===================================================================
          TAB 7: AUDIT LOG (/admin/audit-log)
         =================================================================== */}
      {activeTab === 'admin-audit' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                ['all', 'module', 'database', 'security', 'alerts', 'backup', 'auth'] as const
              ).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setAuditCategoryFilter(cat)}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors cursor-pointer',
                    auditCategoryFilter === cat
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:text-foreground',
                  )}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  downloadTextFile(
                    `personal-record-audit-${new Date().toISOString().slice(0, 10)}.json`,
                    JSON.stringify(auditEntries, null, 2),
                  );
                  toast.success('Exported audit log JSON');
                }}
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export JSON</span>
              </Button>
              {auditEntries.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void clearAuditEvents().then(() => {
                      setAuditEntries([]);
                      toast.success('Cleared local audit log');
                    });
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear</span>
                </Button>
              )}
            </div>
          </div>

          <Card className="overflow-hidden">
            {filteredAudit.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                No audit events match the selected filter.
              </div>
            ) : (
              <div className="divide-y divide-border text-xs">
                {filteredAudit.map((entry) => (
                  <div
                    key={entry.id}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                          {entry.category}
                        </span>
                        <span className="font-semibold text-foreground">{entry.action}</span>
                      </div>
                      <p className="text-muted-foreground">{entry.detail}</p>
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground shrink-0">
                      {new Date(entry.timestamp).toLocaleString('en-IN')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
};
