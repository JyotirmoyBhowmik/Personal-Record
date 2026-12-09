import React, { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Download,
  Home,
  Lock,
  Menu,
  Moon,
  Search,
  Settings,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { MODULES, PERSONAL_CATEGORIES, PROFESSIONAL_CATEGORIES } from '../../lib/modules';
import { useOnlineStatus, usePWAInstall } from '../../hooks/usePWAInstall';
import { cn } from '../../lib/utils';
import { Button } from '../ui/primitives';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <Button variant="outline" size="sm" onClick={() => void install()}>
        <Download className="h-3.5 w-3.5" />
        Install App
      </Button>
    );
  }

  if (isIOS) {
    return (
      <>
        <Button variant="outline" size="sm" onClick={() => setShowIOSGuide(true)}>
          <Download className="h-3.5 w-3.5" />
          Install iOS
        </Button>
        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Install on iPhone or iPad"
          >
            <div className="w-full max-w-sm rounded-lg border border-border bg-card p-6">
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
  const { theme, toggleTheme, pinConfig, pinUnlocked, lockSession, searchOpen, setSearchOpen } = useApp();
  const isOnline = useOnlineStatus();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [query, setQuery] = useState('');

  // Global keyboard shortcuts: Cmd/Ctrl+K or '/' opens quick jump; Escape closes; Alt+H Home; Alt+S Settings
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
      } else if (e.key === '/' && !inInput) {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
      } else if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        navigate('/');
      } else if (e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        navigate('/settings');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, searchOpen, setSearchOpen]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const activeModule = useMemo(
    () => MODULES.find((m) => location.pathname === m.route),
    [location.pathname],
  );

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return MODULES;
    return MODULES.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.shortDesc.toLowerCase().includes(q) ||
        m.section.includes(q),
    );
  }, [query]);

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between border-b border-border px-4 shrink-0">
        <Link
          to="/"
          className="font-display text-sm font-bold tracking-tight text-foreground whitespace-nowrap truncate"
        >
          personal.jyotirmoyb.com
        </Link>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Main navigation">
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
            <Home className="h-4 w-4 shrink-0" />
            <span>Dashboard</span>
          </NavLink>
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )
            }
          >
            <Settings className="h-4 w-4 shrink-0" />
            <span>Settings &amp; Backup</span>
          </NavLink>
        </div>

        {/* Section A: Personal */}
        <div>
          <p className="px-2.5 text-xs font-semibold text-foreground">Personal</p>
          <div className="mt-2 space-y-3">
            {PERSONAL_CATEGORIES.map((cat) => (
              <div key={cat}>
                <p className="px-2.5 text-[11px] font-medium text-muted-foreground">{cat}</p>
                <div className="mt-1 space-y-0.5">
                  {MODULES.filter((m) => m.section === 'personal' && m.category === cat).map((m) => {
                    const Icon = m.icon;
                    return (
                      <NavLink
                        key={m.id}
                        to={m.route}
                        className={({ isActive }) =>
                          cn(
                            'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                            isActive
                              ? 'bg-primary/10 text-primary'
                              : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                          )
                        }
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{m.title}</span>
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Section B: Professional */}
        <div>
          <p className="px-2.5 text-xs font-semibold text-foreground">Professional</p>
          <div className="mt-2 space-y-3">
            {PROFESSIONAL_CATEGORIES.map((cat) => (
              <div key={cat}>
                <p className="px-2.5 text-[11px] font-medium text-muted-foreground">{cat}</p>
                <div className="mt-1 space-y-0.5">
                  {MODULES.filter((m) => m.section === 'professional' && m.category === cat).map((m) => {
                    const Icon = m.icon;
                    return (
                      <NavLink
                        key={m.id}
                        to={m.route}
                        className={({ isActive }) =>
                          cn(
                            'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                            isActive
                              ? 'bg-primary/10 text-primary'
                              : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                          )
                        }
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{m.title}</span>
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </nav>

      <div className="border-t border-border p-3 flex items-center justify-between text-xs text-muted-foreground shrink-0">
        <span>Local IndexedDB</span>
        <span>India · INR</span>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background text-foreground flex">
      {/* Desktop sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-border bg-card">
        {renderSidebarContent()}
      </aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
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
      <div className="flex-1 flex flex-col lg:pl-64 min-w-0">
        {/* Top bar */}
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-border bg-card/95 backdrop-blur-xs px-4 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <Link
                to="/"
                className="text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap shrink-0"
              >
                Hub
              </Link>
              {activeModule ? (
                <>
                  <span className="text-muted-foreground" aria-hidden="true">/</span>
                  <span className="text-muted-foreground capitalize hidden sm:inline whitespace-nowrap shrink-0">
                    {activeModule.section}
                  </span>
                  <span className="text-muted-foreground hidden sm:inline" aria-hidden="true">/</span>
                  <span className="font-medium text-foreground truncate">{activeModule.title}</span>
                </>
              ) : location.pathname === '/settings' ? (
                <>
                  <span className="text-muted-foreground" aria-hidden="true">/</span>
                  <span className="font-medium text-foreground whitespace-nowrap">Settings</span>
                </>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-2 h-9 rounded-md border border-border bg-background px-3 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              aria-label="Search modules"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline whitespace-nowrap">Search modules</span>
              <kbd className="hidden md:inline font-mono text-[11px] text-muted-foreground">Ctrl K</kbd>
            </button>

            <PWAInstallButton />

            {pinConfig?.enabled && pinUnlocked && (
              <Button
                variant="outline"
                size="sm"
                onClick={lockSession}
                title="Lock sensitive modules"
              >
                <Lock className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Lock</span>
              </Button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border bg-background text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 lg:px-8 lg:py-8 max-w-[1280px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Offline indicator */}
      {!isOnline && (
        <div
          role="status"
          className="no-print fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-600 px-3 py-2 text-xs font-medium text-white shadow-sm"
        >
          <WifiOff className="h-3.5 w-3.5" />
          <span>Offline Mode — Local personal modules remain available.</span>
        </div>
      )}

      {/* Command palette quick jump */}
      {searchOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-16 px-4"
          role="dialog"
          aria-modal="true"
          aria-label="Quick module search"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-lg border border-border bg-card shadow-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center border-b border-border px-3">
              <Search className="h-4 w-4 text-muted-foreground shrink-0" />
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Jump to module (e.g. tax, firewall, vault, gst)..."
                className="h-12 w-full bg-transparent px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="rounded p-1 text-muted-foreground hover:text-foreground"
                aria-label="Close search"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-border">
              {filteredModules.length === 0 ? (
                <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                  No modules match &ldquo;{query}&rdquo;.
                </p>
              ) : (
                filteredModules.map((m) => {
                  const Icon = m.icon;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setSearchOpen(false);
                        setQuery('');
                        navigate(m.route);
                      }}
                      className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-muted transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon className="h-4 w-4 text-primary shrink-0" />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-foreground truncate">{m.title}</div>
                          <div className="text-xs text-muted-foreground truncate">{m.shortDesc}</div>
                        </div>
                      </div>
                      <span className="text-xs text-muted-foreground capitalize whitespace-nowrap shrink-0">
                        {m.section}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
