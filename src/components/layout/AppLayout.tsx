import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Home,
  LayoutGrid,
  Lock,
  LogOut,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  HOME_QUICK_ADD_ACTIONS,
} from '../../core/moduleRegistry';
import {
  ACCENT_ICON_CLASSES,
  ACCENT_SURFACE_CLASSES,
  TARGET_GROUPS_BY_ID,
  canonicalizeRoute,
  findRegistryEntryByRouteOrId,
  getDisabledModuleIds,
  getRegistrySections,
} from '../../core/registry';
import { useOnlineStatus, usePWAInstall } from '../../hooks/usePWAInstall';
import { cn } from '../../lib/utils';
import { Button } from '../ui/primitives';
import { CommandPalette, GlobalSearchInput } from './GlobalSearch';
import { PwaUpdatePrompt } from './PwaUpdatePrompt';
import { NotificationCentreButton } from '../notifications/NotificationCentreDrawer';
import { OfflineSyncIndicator } from '../pwa/OfflineSyncIndicator';

const QuickAddNoteSheet = lazy(() =>
  import('../../modules/notes-vault/components/QuickAddNoteSheet').then((m) => ({
    default: m.QuickAddNoteSheet,
  })),
);
const QuickAddShoppingSheet = lazy(() =>
  import('../../modules/shopping/components/QuickAddShoppingSheet').then((m) => ({
    default: m.QuickAddShoppingSheet,
  })),
);
const QuickAddWardrobeSheet = lazy(() =>
  import('../../modules/wardrobe/components/QuickAddWardrobeSheet').then((m) => ({
    default: m.QuickAddWardrobeSheet,
  })),
);
const QuickAddKitchenSheet = lazy(() =>
  import('../../modules/kitchen/components/QuickAddKitchenSheet').then((m) => ({
    default: m.QuickAddKitchenSheet,
  })),
);
const QuickAddHomeItemSheet = lazy(() =>
  import('../../modules/home-inventory/components/QuickAddHomeItemSheet').then((m) => ({
    default: m.QuickAddHomeItemSheet,
  })),
);
const ReceiptCaptureModal = lazy(() =>
  import('../capture/ReceiptCaptureModal').then((m) => ({
    default: m.ReceiptCaptureModal,
  })),
);

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <Button variant="outline" size="sm" onClick={() => void install()}>
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        Install App
      </Button>
    );
  }

  if (isIOS) {
    return (
      <>
        <Button variant="outline" size="sm" onClick={() => setShowIOSGuide(true)}>
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Install iOS
        </Button>
        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Install on iPhone or iPad"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-lg border border-border bg-card p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-base font-semibold text-foreground">Install on iPhone / iPad</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                1. Tap the <strong>Share</strong> icon in Safari.
                <br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.
              </p>
              <div className="mt-5 flex justify-end">
                <Button size="sm" onClick={() => setShowIOSGuide(false)}>
                  Close
                </Button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    theme,
    toggleTheme,
    siteName,
    dbError,
    dexieImportSummary,
    dismissDexieImportSummary,
    retryDexieImport,
    logoutSite,
    refreshAuthSession,
    level2Status,
    lockSensitiveModules,
    collapsedGroups,
    toggleGroupCollapsed,
    searchOpen,
    setSearchOpen,
    searchInputRef,
    focusGlobalSearch,
    mobileAddOpen,
    setMobileAddOpen,
  } = useApp();
  const isOnline = useOnlineStatus();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [disabledIds, setDisabledIds] = useState<Set<string>>(new Set());
  const [quickNoteOpen, setQuickNoteOpen] = useState(false);
  const [quickShoppingOpen, setQuickShoppingOpen] = useState(false);
  const [quickWardrobeOpen, setQuickWardrobeOpen] = useState(false);
  const [quickKitchenOpen, setQuickKitchenOpen] = useState(false);
  const [quickHomeItemOpen, setQuickHomeItemOpen] = useState(false);
  const [receiptCaptureOpen, setReceiptCaptureOpen] = useState(false);
  const mobileSheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOpenReceipt = () => setReceiptCaptureOpen(true);
    window.addEventListener('pr:open-receipt-capture', onOpenReceipt);
    return () => window.removeEventListener('pr:open-receipt-capture', onOpenReceipt);
  }, []);

  useEffect(() => {
    void getDisabledModuleIds().then(setDisabledIds);
  }, [location.pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(!searchOpen);
      } else if (e.key === '/' && !inInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        focusGlobalSearch();
      } else if (e.key === 'Escape') {
        if (searchOpen) setSearchOpen(false);
        if (mobileAddOpen) setMobileAddOpen(false);
        if (mobileMenuOpen) setMobileMenuOpen(false);
        if (quickNoteOpen) setQuickNoteOpen(false);
        if (quickShoppingOpen) setQuickShoppingOpen(false);
        if (quickWardrobeOpen) setQuickWardrobeOpen(false);
        if (quickKitchenOpen) setQuickKitchenOpen(false);
        if (quickHomeItemOpen) setQuickHomeItemOpen(false);
      } else if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        navigate('/');
      } else if (e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        navigate('/admin/settings');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    focusGlobalSearch,
    mobileAddOpen,
    mobileMenuOpen,
    navigate,
    quickHomeItemOpen,
    quickKitchenOpen,
    quickNoteOpen,
    quickShoppingOpen,
    quickWardrobeOpen,
    searchOpen,
    setMobileAddOpen,
    setSearchOpen,
  ]);

  useEffect(() => {
    setMobileMenuOpen(false);
    setMobileAddOpen(false);
    setQuickNoteOpen(false);
    setQuickShoppingOpen(false);
    setQuickWardrobeOpen(false);
    setQuickKitchenOpen(false);
    setQuickHomeItemOpen(false);
  }, [location.pathname, setMobileAddOpen]);

  const activeModule = useMemo(
    () => findRegistryEntryByRouteOrId(location.pathname),
    [location.pathname],
  );
  const activeGroup = activeModule ? TARGET_GROUPS_BY_ID[activeModule.group] : undefined;

  const registrySections = useMemo(() => getRegistrySections(disabledIds), [disabledIds]);

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between border-b border-border px-4 shrink-0">
        <Link
          to="/"
          className="font-display text-sm font-bold tracking-tight text-foreground whitespace-nowrap truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
        >
          Personal Record
        </Link>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Close modules drawer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5" aria-label="Module navigation">
        <div className="space-y-1">
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )
            }
          >
            <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Home</span>
          </NavLink>
        </div>

        {/* Two Top-Level Sections: Personal then Professional */}
        {registrySections.map((sec) => (
          <div key={sec.section} className="space-y-2.5">
            <div className="px-2.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              {sec.title}
            </div>
            <div className="space-y-2">
              {sec.groups.map(({ group, modules: mods }) => {
                if (mods.length === 0) return null;
                const collapsed = Boolean(collapsedGroups[group.id]);
                return (
                  <div key={group.id}>
                    <div className="flex items-center justify-between rounded-md px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-muted/70 transition-colors">
                      <Link
                        to={group.route}
                        className="truncate flex-1 hover:text-primary transition-colors"
                      >
                        {group.title}
                      </Link>
                      <button
                        type="button"
                        onClick={() => toggleGroupCollapsed(group.id)}
                        aria-expanded={!collapsed}
                        aria-label={`Toggle ${group.title}`}
                        className="flex items-center gap-1 text-muted-foreground hover:text-foreground cursor-pointer pl-2"
                      >
                        <span className="font-mono tabular-nums text-[11px]">{mods.length}</span>
                        {collapsed ? (
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {!collapsed && (
                      <div className="mt-1 space-y-0.5 pl-1">
                        {mods.map((m) => {
                          const Icon = m.icon;
                          const isActiveRoute =
                            location.pathname === m.route ||
                            m.subItems.some((s) => location.pathname === s.route.split('?')[0]);
                          return (
                            <NavLink
                              key={m.id}
                              to={m.route}
                              className={() =>
                                cn(
                                  'flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                                  isActiveRoute
                                    ? 'bg-primary/10 text-primary'
                                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                                )
                              }
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <Icon
                                  className={cn('h-3.5 w-3.5 shrink-0', ACCENT_ICON_CLASSES[m.accent])}
                                  aria-hidden="true"
                                />
                                <span className="truncate">{m.title}</span>
                              </span>
                            </NavLink>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-border p-3 flex items-center justify-between text-xs text-muted-foreground shrink-0">
        <span className="truncate">{siteName}</span>
        <Link
          to="/admin"
          className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
          title="Admin Console (requires Level 3 elevation)"
        >
          <Boxes className="h-3.5 w-3.5" />
          <span>Admin</span>
        </Link>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background text-foreground flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Desktop collapsible sidebar */}
      {!sidebarCollapsed && (
        <aside
          aria-label="Sidebar"
          className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-border bg-card"
        >
          {renderSidebarContent()}
        </aside>
      )}

      {/* Mobile modules drawer */}
      {mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Modules menu"
        >
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-card border-r border-border">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div
        className={cn(
          'flex-1 flex flex-col min-w-0 transition-[padding] duration-150',
          !sidebarCollapsed && 'lg:pl-64',
        )}
      >
        {/* Top bar */}
        <header className="no-print sticky top-0 z-30 flex h-12 lg:h-14 items-center justify-between gap-3 border-b border-border bg-card/95 backdrop-blur-xs px-3 sm:px-4 lg:px-8">
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Open modules navigation"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              className="hidden lg:inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <Link
              to="/"
              className="lg:hidden font-display text-sm font-bold tracking-tight text-foreground whitespace-nowrap shrink-0"
            >
              {siteName}
            </Link>
            <div className="hidden lg:flex items-center gap-2 text-sm min-w-0">
              <Link
                to="/"
                className="font-display font-semibold text-foreground hover:text-primary transition-colors whitespace-nowrap shrink-0"
              >
                Home
              </Link>
              {activeGroup && (
                <>
                  <span className="text-muted-foreground" aria-hidden="true">
                    /
                  </span>
                  <Link
                    to={activeGroup.route}
                    className="font-medium text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap"
                  >
                    {activeGroup.title}
                  </Link>
                </>
              )}
              {activeModule && (
                <>
                  <span className="text-muted-foreground" aria-hidden="true">
                    /
                  </span>
                  <span className="font-medium text-foreground truncate max-w-[220px]">
                    {activeModule.title}
                  </span>
                </>
              )}
              {(location.pathname === '/admin' || location.pathname.startsWith('/admin/')) && (
                <>
                  <span className="text-muted-foreground" aria-hidden="true">
                    /
                  </span>
                  <span className="font-medium text-muted-foreground whitespace-nowrap">
                    Admin
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Inline global search field */}
          <div className="hidden sm:flex flex-1 justify-center min-w-0 px-2">
            <GlobalSearchInput
              inputRef={searchInputRef}
              onOpenPalette={() => setSearchOpen(true)}
            />
          </div>

          {/* Right controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="sm:hidden inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Search modules and records"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
            </button>

            <div className="hidden md:inline-flex">
              <PWAInstallButton />
            </div>

            <OfflineSyncIndicator />
            <NotificationCentreButton />

            {level2Status.unlocked && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void lockSensitiveModules()}
                title="Lock Level 2 sensitive modules"
                aria-label="Lock sensitive modules"
              >
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden md:inline">Lock Vault</span>
              </Button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => void logoutSite()}
              title="Sign out and clear local offline cache"
              aria-label="Sign out and clear offline cache"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">Sign Out</span>
            </Button>
          </div>
        </header>

        {dbError && (
          <div
            role="alert"
            className="no-print border-b border-destructive/40 bg-destructive/15 px-4 py-2.5 text-xs font-medium text-destructive flex flex-wrap items-center justify-between gap-2"
          >
            <span>{dbError}</span>
            <button
              type="button"
              onClick={() => void refreshAuthSession()}
              className="underline font-semibold hover:opacity-80 cursor-pointer"
            >
              Retry Connection
            </button>
          </div>
        )}

        {dexieImportSummary && (
          <div
            role="status"
            aria-live="polite"
            className={cn(
              'no-print border-b px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2',
              dexieImportSummary.totalFailed > 0 || dexieImportSummary.lockedCollections.length > 0
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
            )}
          >
            <div className="flex items-center gap-2 min-w-0">
              {dexieImportSummary.totalFailed > 0 || dexieImportSummary.lockedCollections.length > 0 ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                Local-to-Postgres migration summary: {dexieImportSummary.totalUploaded} uploaded,{' '}
                {dexieImportSummary.totalUpdated} updated, {dexieImportSummary.totalSkipped} unchanged
                {dexieImportSummary.totalFailed > 0
                  ? `, ${dexieImportSummary.totalFailed} failed (retained locally)`
                  : ''}
                {dexieImportSummary.lockedCollections.length > 0
                  ? `. Unlock Level 2 to sync ${dexieImportSummary.lockedCollections.length} sensitive collection(s)`
                  : ''}
                .
              </span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {(dexieImportSummary.totalFailed > 0 || dexieImportSummary.lockedCollections.length > 0) && (
                <button
                  type="button"
                  onClick={() => void retryDexieImport()}
                  className="inline-flex items-center gap-1 underline font-semibold hover:opacity-80 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  Retry Sync
                </button>
              )}
              <button
                type="button"
                onClick={dismissDexieImportSummary}
                className="underline font-medium hover:opacity-80 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 px-4 pt-5 pb-20 lg:px-8 lg:py-8 max-w-[1360px] w-full mx-auto focus:outline-none"
        >
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar: Home, Search, Add, Modules */}
      <nav
        aria-label="Mobile navigation"
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 border-t border-border bg-card/95 backdrop-blur-md"
      >
        <div className="grid h-full grid-cols-4 items-center">
          <Link
            to="/"
            aria-current={location.pathname === '/' ? 'page' : undefined}
            className={cn(
              'flex flex-col items-center justify-center min-h-[44px] gap-0.5 text-[11px] font-medium transition-colors',
              location.pathname === '/' ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Home className="h-5 w-5" aria-hidden="true" />
            <span>Home</span>
          </Link>

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className={cn(
              'flex flex-col items-center justify-center min-h-[44px] gap-0.5 text-[11px] font-medium transition-colors cursor-pointer',
              searchOpen ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Search className="h-5 w-5" aria-hidden="true" />
            <span>Search</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileAddOpen(true)}
            className={cn(
              'flex flex-col items-center justify-center min-h-[44px] gap-0.5 text-[11px] font-medium transition-colors cursor-pointer',
              mobileAddOpen ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
            <span>Add</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={cn(
              'flex flex-col items-center justify-center min-h-[44px] gap-0.5 text-[11px] font-medium transition-colors cursor-pointer',
              mobileMenuOpen ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <LayoutGrid className="h-5 w-5" aria-hidden="true" />
            <span>Modules</span>
          </button>
        </div>
      </nav>

      {/* Mobile Quick Add Bottom Sheet */}
      {mobileAddOpen && (
        <div
          className="no-print lg:hidden fixed inset-0 z-50 flex items-end bg-black/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Quick add item"
          onClick={() => setMobileAddOpen(false)}
        >
          <div
            ref={mobileSheetRef}
            className="w-full rounded-t-2xl border-t border-border bg-card p-5 pb-8 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-border" aria-hidden="true" />
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-foreground">Quick Add</h2>
              <button
                type="button"
                onClick={() => setMobileAddOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                aria-label="Close quick add sheet"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2">
              {HOME_QUICK_ADD_ACTIONS.map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.moduleId}
                    type="button"
                    onClick={() => {
                      setMobileAddOpen(false);
                      if (action.moduleId === 'notes-vault') {
                        setQuickNoteOpen(true);
                      } else if (action.moduleId === 'shopping') {
                        setQuickShoppingOpen(true);
                      } else if (action.moduleId === 'wardrobe') {
                        setQuickWardrobeOpen(true);
                      } else if (action.moduleId === 'kitchen') {
                        setQuickKitchenOpen(true);
                      } else if (action.moduleId === 'home-inventory') {
                        setQuickHomeItemOpen(true);
                      } else {
                        navigate(canonicalizeRoute(action.route));
                      }
                    }}
                    className="flex min-h-[48px] items-center gap-3 rounded-lg border border-border bg-background px-4 py-3 text-left text-sm font-medium text-foreground hover:bg-muted transition-colors cursor-pointer"
                  >
                    <span
                      className={cn(
                        'flex h-8 w-8 items-center justify-center rounded-md shrink-0',
                        ACCENT_SURFACE_CLASSES[action.accentColor],
                      )}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="truncate">{action.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Offline indicator */}
      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="no-print fixed bottom-16 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-600 px-3 py-2 text-xs font-medium text-white shadow-sm"
        >
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Offline Mode — Local modules remain available.</span>
        </div>
      )}

      <PwaUpdatePrompt />
      <CommandPalette open={searchOpen} onClose={() => setSearchOpen(false)} />

      <Suspense fallback={null}>
        {quickNoteOpen && (
          <QuickAddNoteSheet open={quickNoteOpen} onClose={() => setQuickNoteOpen(false)} />
        )}
        {quickShoppingOpen && (
          <QuickAddShoppingSheet
            open={quickShoppingOpen}
            onClose={() => setQuickShoppingOpen(false)}
          />
        )}
        {quickWardrobeOpen && (
          <QuickAddWardrobeSheet
            open={quickWardrobeOpen}
            onClose={() => setQuickWardrobeOpen(false)}
            showOpenModuleLink
          />
        )}
        {quickKitchenOpen && (
          <QuickAddKitchenSheet
            open={quickKitchenOpen}
            onClose={() => setQuickKitchenOpen(false)}
            showOpenModuleLink
          />
        )}
        {quickHomeItemOpen && (
          <QuickAddHomeItemSheet
            open={quickHomeItemOpen}
            onClose={() => setQuickHomeItemOpen(false)}
            showOpenModuleLink
          />
        )}
        {receiptCaptureOpen && (
          <ReceiptCaptureModal
            open={receiptCaptureOpen}
            onClose={() => setReceiptCaptureOpen(false)}
          />
        )}
      </Suspense>
    </div>
  );
};
