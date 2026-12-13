import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Home,
  Laptop,
  LayoutGrid,
  Lock,
  LogOut,
  Menu,
  Moon,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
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
import { GlobalDialogFocusManager, useDialogFocus } from '../../hooks/useDialogFocus';
import { getAdaptiveMobileNavModel } from '../../lib/mobile-navigation';
import { cn } from '../../lib/utils';
import { Button } from '../ui/primitives';
import { CommandPalette, GlobalSearchInput } from './GlobalSearch';
import { LatencyIndicator } from './LatencyIndicator';
import { PwaUpdatePrompt } from './PwaUpdatePrompt';
import { NotificationCentreButton } from '../notifications/NotificationCentreDrawer';
import { OfflineSyncIndicator } from '../pwa/OfflineSyncIndicator';
import { SessionsPrivacyModal } from '../privacy/SessionsPrivacyModal';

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

const TOPBAR_TOOLTIP_CLASS =
  'pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150 absolute right-0 top-full mt-2 z-50 whitespace-nowrap rounded-md border border-border bg-popover px-2.5 py-1.5 text-[11px] font-medium text-popover-foreground shadow-lg';

const TopBarIconButton: React.FC<{
  onClick: () => void;
  tooltip: string;
  ariaLabel: string;
  ariaPressed?: boolean;
  className?: string;
  wrapperClassName?: string;
  children: React.ReactNode;
}> = ({ onClick, tooltip, ariaLabel, ariaPressed, className, wrapperClassName, children }) => (
  <div className={cn('relative group', wrapperClassName)}>
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={ariaPressed}
      className={cn(
        'inline-flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      {children}
    </button>
    <div role="tooltip" className={TOPBAR_TOOLTIP_CLASS}>
      {tooltip}
    </div>
  </div>
);

export const PWAInstallButton: React.FC<{ iconOnly?: boolean }> = ({ iconOnly = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const iosDialogRef = useRef<HTMLDivElement>(null);

  useDialogFocus({
    open: showIOSGuide,
    containerRef: iosDialogRef,
    onClose: () => setShowIOSGuide(false),
  });

  if (isInstalled) return null;

  if (isInstallable) {
    if (iconOnly) {
      return (
        <TopBarIconButton
          onClick={() => void install()}
          tooltip="Install App — add to desktop or home screen"
          ariaLabel="Install app"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
        </TopBarIconButton>
      );
    }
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
        {iconOnly ? (
          <TopBarIconButton
            onClick={() => setShowIOSGuide(true)}
            tooltip="Install on iOS — view Safari Add to Home Screen guide"
            ariaLabel="Install app on iOS"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
          </TopBarIconButton>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setShowIOSGuide(true)}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Install iOS
          </Button>
        )}
        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Install on iPhone or iPad"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              ref={iosDialogRef}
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
    lockNow,
    blurSensitiveValues,
    toggleBlurSensitiveValues,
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
    featureFlags,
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
  const [sessionsModalOpen, setSessionsModalOpen] = useState(false);
  const mobileDrawerRef = useRef<HTMLDivElement>(null);
  const mobileSheetRef = useRef<HTMLDivElement>(null);

  const adaptiveNav = useMemo(
    () => getAdaptiveMobileNavModel(location.pathname),
    [location.pathname],
  );
  const [mobileDrawerSection, setMobileDrawerSection] = useState<'all' | 'personal' | 'professional'>('all');

  useEffect(() => {
    if (mobileMenuOpen) {
      setMobileDrawerSection(adaptiveNav.drawerDefaultSection);
    }
  }, [mobileMenuOpen, adaptiveNav.drawerDefaultSection]);

  useDialogFocus({
    open: mobileMenuOpen,
    containerRef: mobileDrawerRef,
    onClose: () => setMobileMenuOpen(false),
  });

  useDialogFocus({
    open: mobileAddOpen,
    containerRef: mobileSheetRef,
    onClose: () => setMobileAddOpen(false),
  });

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
        if (sessionsModalOpen) setSessionsModalOpen(false);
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

  const effectiveDisabledIds = useMemo(() => {
    const next = new Set(disabledIds);
    for (const [key, state] of Object.entries(featureFlags)) {
      if (state === 'hidden') {
        next.add(key);
      }
    }
    return next;
  }, [disabledIds, featureFlags]);

  const registrySections = useMemo(
    () => getRegistrySections(effectiveDisabledIds),
    [effectiveDisabledIds],
  );

  const renderSidebarContent = (isMobileDrawer = false) => {
    const visibleSections =
      isMobileDrawer && mobileDrawerSection !== 'all'
        ? registrySections.filter((sec) => sec.section === mobileDrawerSection)
        : registrySections;

    return (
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
          className="lg:hidden inline-flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Close modules drawer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {isMobileDrawer && (
        <div
          role="tablist"
          aria-label="Filter modules section"
          className="grid grid-cols-3 gap-1 border-b border-border bg-muted/30 p-2 shrink-0"
        >
          {(['personal', 'professional', 'all'] as const).map((secKey) => {
            const selected = mobileDrawerSection === secKey;
            const label =
              secKey === 'personal' ? 'Personal' : secKey === 'professional' ? 'Pro' : 'All';
            return (
              <button
                key={secKey}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setMobileDrawerSection(secKey)}
                className={cn(
                  'min-h-[44px] rounded-md px-2 text-xs font-semibold transition-colors cursor-pointer',
                  selected
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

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
        {visibleSections.map((sec) => (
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
                        className="truncate flex-1 min-h-[44px] lg:min-h-0 flex items-center hover:text-primary transition-colors"
                      >
                        {group.title}
                      </Link>
                      <button
                        type="button"
                        onClick={() => toggleGroupCollapsed(group.id)}
                        aria-expanded={!collapsed}
                        aria-label={`Toggle ${group.title}`}
                        className="flex min-h-[44px] min-w-[44px] lg:min-h-0 lg:min-w-0 items-center justify-end gap-1 text-muted-foreground hover:text-foreground cursor-pointer pl-2"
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
                                  'flex items-center justify-between gap-2 rounded-md px-2.5 py-2 lg:py-1.5 min-h-[44px] lg:min-h-0 text-xs font-medium transition-colors',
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
                              {featureFlags[m.id] === 'beta' && (
                                <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-300">
                                  Beta
                                </span>
                              )}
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
          className="inline-flex min-h-[44px] lg:min-h-0 items-center gap-1 hover:text-foreground transition-colors px-1"
          title="Admin Console (requires Level 3 elevation)"
        >
          <Boxes className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Admin</span>
        </Link>
      </div>
    </div>
    );
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex">
      <GlobalDialogFocusManager />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Desktop collapsible sidebar */}
      {!sidebarCollapsed && (
        <aside
          aria-label="Sidebar"
          className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-border bg-card"
        >
          {renderSidebarContent(false)}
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
          <aside
            ref={mobileDrawerRef}
            className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-card border-r border-border"
          >
            {renderSidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div
        className={cn(
          'flex-1 flex flex-col min-w-0 lg:transition-[padding] lg:duration-150',
          !sidebarCollapsed && 'lg:pl-64',
        )}
      >
        {/* Top bar */}
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-2 sm:gap-3 border-b border-border bg-card/95 backdrop-blur-xs px-2.5 sm:px-4 lg:px-6 max-w-full overflow-x-clip">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink overflow-hidden">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Open modules navigation"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              className="hidden lg:inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <Link
              to="/"
              className="hidden sm:inline-block lg:hidden font-display text-sm font-bold tracking-tight text-foreground whitespace-nowrap truncate max-w-[130px]"
            >
              {siteName}
            </Link>
            <div className="hidden lg:flex items-center gap-1.5 text-sm min-w-0 overflow-hidden">
              <Link
                to="/"
                className="font-display font-semibold text-foreground hover:text-primary transition-colors whitespace-nowrap shrink-0"
              >
                Home
              </Link>
              {activeGroup && (
                <>
                  <span className="text-muted-foreground shrink-0" aria-hidden="true">
                    /
                  </span>
                  <Link
                    to={activeGroup.route}
                    className="font-medium text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap shrink-0"
                  >
                    {activeGroup.title}
                  </Link>
                </>
              )}
              {activeModule && (
                <>
                  <span className="text-muted-foreground shrink-0" aria-hidden="true">
                    /
                  </span>
                  <span className="font-medium text-foreground truncate min-w-0">
                    {activeModule.title}
                  </span>
                </>
              )}
              {(location.pathname === '/admin' || location.pathname.startsWith('/admin/')) && (
                <>
                  <span className="text-muted-foreground shrink-0" aria-hidden="true">
                    /
                  </span>
                  <span className="font-medium text-muted-foreground whitespace-nowrap shrink-0">
                    Admin
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Inline global search field */}
          <div className="hidden sm:flex flex-1 justify-center min-w-[180px] max-w-md px-1">
            <GlobalSearchInput
              inputRef={searchInputRef}
              onOpenPalette={() => setSearchOpen(true)}
            />
          </div>

          {/* Right icon-only controls with instant hover tooltips */}
          <div className="flex items-center gap-1.5 shrink-0">
            <TopBarIconButton
              onClick={() => setSearchOpen(true)}
              tooltip="Search modules & records (Ctrl+K)"
              ariaLabel="Search modules and records"
              wrapperClassName="sm:hidden"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
            </TopBarIconButton>

            <div className="hidden md:inline-flex">
              <PWAInstallButton iconOnly />
            </div>

            <LatencyIndicator />
            <div className="hidden sm:inline-flex">
              <OfflineSyncIndicator />
            </div>
            <NotificationCentreButton />

            <TopBarIconButton
              onClick={toggleBlurSensitiveValues}
              ariaPressed={blurSensitiveValues}
              wrapperClassName="hidden sm:inline-flex"
              tooltip={
                blurSensitiveValues
                  ? 'Sensitive values blurred — click to reveal'
                  : 'Privacy Blur — click to mask sensitive values for screen sharing'
              }
              ariaLabel={
                blurSensitiveValues ? 'Show sensitive values' : 'Blur sensitive values for screen sharing'
              }
              className={
                blurSensitiveValues
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                  : undefined
              }
            >
              {blurSensitiveValues ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </TopBarIconButton>

            <TopBarIconButton
              onClick={() => setSessionsModalOpen(true)}
              tooltip="Active Sessions — click to view devices & privacy controls"
              ariaLabel="Active sessions and privacy controls"
              wrapperClassName="hidden sm:inline-flex"
            >
              <Laptop className="h-4 w-4" aria-hidden="true" />
            </TopBarIconButton>

            {level2Status.unlocked && (
              <TopBarIconButton
                onClick={() => void lockSensitiveModules()}
                tooltip="Lock Vault — click to immediately lock Level 2 sensitive modules"
                ariaLabel="Lock sensitive modules"
                className="border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/15"
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
              </TopBarIconButton>
            )}

            <TopBarIconButton
              onClick={toggleTheme}
              tooltip={
                theme === 'dark'
                  ? 'Light Theme — click to switch to light mode'
                  : 'Dark Theme — click to switch to dark mode'
              }
              ariaLabel={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </TopBarIconButton>

            <TopBarIconButton
              onClick={() => void lockNow()}
              tooltip="Lock Now — click to revoke all sessions, clear caches & lock"
              ariaLabel="Lock now and revoke all sessions"
              className="border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 hover:text-rose-700 dark:hover:text-rose-300"
            >
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            </TopBarIconButton>

            <TopBarIconButton
              onClick={() => void logoutSite()}
              tooltip="Sign Out — click to end session & clear local offline cache"
              ariaLabel="Sign out and clear offline cache"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </TopBarIconButton>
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
          className="flex-1 px-4 pt-5 pb-24 lg:px-8 lg:py-8 max-w-[1360px] w-full mx-auto focus:outline-none"
        >
          {children}
        </main>
      </div>

      {/* Adaptive Mobile Bottom Navigation Bar across Personal & Professional groups */}
      <nav
        aria-label="Mobile navigation"
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 min-h-16 pb-[env(safe-area-inset-bottom)] border-t border-border bg-card/95 backdrop-blur-md"
      >
        <div className="grid h-16 grid-cols-5 items-center">
          {adaptiveNav.tabs.map((tab) => {
            const Icon =
              tab.id === 'home'
                ? Home
                : tab.id === 'personal'
                  ? Home
                  : tab.id === 'professional'
                    ? Boxes
                    : tab.id === 'add'
                      ? Plus
                      : LayoutGrid;

            if (tab.href) {
              return (
                <Link
                  key={tab.id}
                  to={tab.href}
                  aria-label={tab.ariaLabel}
                  aria-current={tab.active ? 'page' : undefined}
                  className={cn(
                    'flex flex-col items-center justify-center min-h-[44px] min-w-[44px] px-1 gap-0.5 text-[11px] font-medium transition-colors',
                    tab.active ? 'text-primary font-semibold' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  <span className="truncate max-w-full">{tab.label}</span>
                </Link>
              );
            }

            const isPressed =
              (tab.action === 'add' && mobileAddOpen) ||
              (tab.action === 'modules' && mobileMenuOpen);

            return (
              <button
                key={tab.id}
                type="button"
                aria-label={tab.ariaLabel}
                aria-pressed={isPressed}
                onClick={() => {
                  if (tab.action === 'add') setMobileAddOpen(true);
                  else setMobileMenuOpen(true);
                }}
                className={cn(
                  'flex flex-col items-center justify-center min-h-[44px] min-w-[44px] px-1 gap-0.5 text-[11px] font-medium transition-colors cursor-pointer',
                  isPressed || tab.active
                    ? 'text-primary font-semibold'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="truncate max-w-full">{tab.label}</span>
              </button>
            );
          })}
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
            className="w-full max-h-[85vh] overflow-y-auto rounded-t-2xl border-t border-border bg-card p-5 pb-8 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-border" aria-hidden="true" />
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-foreground">Quick Add</h2>
              <button
                type="button"
                onClick={() => setMobileAddOpen(false)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                aria-label="Close quick add sheet"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2">
              {adaptiveNav.contextualQuickAdd && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileAddOpen(false);
                    navigate(canonicalizeRoute(adaptiveNav.contextualQuickAdd!.route));
                  }}
                  className="flex min-h-[48px] items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/10 px-4 py-3 text-left text-sm font-semibold text-primary hover:bg-primary/15 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {adaptiveNav.contextualQuickAdd.label} ({adaptiveNav.contextualQuickAdd.moduleTitle})
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                </button>
              )}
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
      <SessionsPrivacyModal open={sessionsModalOpen} onClose={() => setSessionsModalOpen(false)} />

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
