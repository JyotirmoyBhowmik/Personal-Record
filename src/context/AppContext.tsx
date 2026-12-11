import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getSetting, setSetting, toggleFavoriteModule } from '../lib/db';
import {
  apiFetch,
  clearClientCsrfToken,
  clearClientDbError,
  getClientDbError,
  reportClientDbError,
  setClientCsrfToken,
} from '../lib/csrf-client';
import { MODULE_REGISTRY_BY_ID } from '../core/moduleRegistry';
import { clearOfflineCacheOnLogout } from '../core/repository';
import {
  runDexieToPostgresImport,
  type DexieImportSummary,
} from '../lib/dexie-postgres-importer';
import type { FeatureFlagState } from '../lib/feature-flags-types';

export type ThemeMode = 'light' | 'dark';

export interface NotificationPrefs {
  email: string;
  whatsappNumber: string;
  telegramChatId: string;
}

export interface HomeSectionVisibility {
  quickAdd: boolean;
  pinned: boolean;
  recent: boolean;
  needsAttention: boolean;
  showPlannedModules: boolean;
}

export interface HomePreferences {
  defaultLandingRoute: string;
  visibleSections: HomeSectionVisibility;
}

export interface ServerLevel2Status {
  loaded: boolean;
  unlocked: boolean;
  expired: boolean;
  configured: boolean;
  expiresAt: string | null;
  remainingSeconds: number;
}

export interface ServerLevel3Status {
  elevated: boolean;
  expired: boolean;
  expiresAt: string | null;
  remainingSeconds: number;
  adminPasswordConfigured: boolean;
}

export const DEFAULT_HOME_PREFS: HomePreferences = {
  defaultLandingRoute: '/',
  visibleSections: {
    quickAdd: true,
    pinned: true,
    recent: true,
    needsAttention: true,
    showPlannedModules: true,
  },
};

const DEFAULT_LEVEL2_STATUS: ServerLevel2Status = {
  loaded: false,
  unlocked: false,
  expired: false,
  configured: false,
  expiresAt: null,
  remainingSeconds: 0,
};

const DEFAULT_LEVEL3_STATUS: ServerLevel3Status = {
  elevated: false,
  expired: false,
  expiresAt: null,
  remainingSeconds: 0,
  adminPasswordConfigured: true,
};

interface AppContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  siteName: string;
  siteDomain: string;
  dbError: string | null;
  clearDbError: () => void;
  dexieImportSummary: DexieImportSummary | null;
  dismissDexieImportSummary: () => void;
  retryDexieImport: () => Promise<void>;
  logoutSite: () => Promise<void>;
  lockNow: () => Promise<void>;
  idleLockMinutes: number;
  blurSensitiveValues: boolean;
  toggleBlurSensitiveValues: () => void;
  setBlurSensitiveValues: (blur: boolean) => void;
  csrfToken: string | null;
  level2Status: ServerLevel2Status;
  level3Status: ServerLevel3Status;
  refreshAuthSession: () => Promise<void>;
  unlockSensitiveModules: (code: string) => Promise<{ ok: boolean; error?: string; status?: number }>;
  lockSensitiveModules: () => Promise<void>;
  notificationPrefs: NotificationPrefs;
  saveNotificationPrefs: (prefs: NotificationPrefs) => Promise<void>;
  homePrefs: HomePreferences;
  homePrefsLoaded: boolean;
  saveHomePrefs: (prefs: HomePreferences) => Promise<void>;
  collapsedGroups: Record<string, boolean>;
  toggleGroupCollapsed: (groupId: string) => void;
  pinnedIds: string[];
  togglePinModule: (moduleId: string) => Promise<boolean>;
  reorderPinnedModules: (fromIndex: number, toIndex: number) => Promise<void>;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  focusGlobalSearch: () => void;
  mobileAddOpen: boolean;
  setMobileAddOpen: (open: boolean) => void;
  featureFlags: Record<string, FeatureFlagState>;
  refreshFeatureFlags: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

const DEFAULT_NOTIF: NotificationPrefs = {
  email: '',
  whatsappNumber: '',
  telegramChatId: '',
};

const COLLAPSED_LS_KEY = 'pr_collapsed_groups';
const BLUR_SENSITIVE_LS_KEY = 'pr_blur_sensitive_values';

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('jb_theme');
      if (saved === 'dark' || saved === 'light') return saved;
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [csrfToken, setCsrfToken] = useState<string | null>(null);
  const [siteName, setSiteName] = useState<string>('Personal Hub');
  const [siteDomain, setSiteDomain] = useState<string>('');
  const [idleLockMinutes, setIdleLockMinutes] = useState<number>(30);
  const [blurSensitiveValues, setBlurSensitiveValuesState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(BLUR_SENSITIVE_LS_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [dbError, setDbError] = useState<string | null>(() => getClientDbError());
  const [dexieImportSummary, setDexieImportSummary] = useState<DexieImportSummary | null>(null);
  const [level2Status, setLevel2Status] = useState<ServerLevel2Status>(DEFAULT_LEVEL2_STATUS);
  const [level3Status, setLevel3Status] = useState<ServerLevel3Status>(DEFAULT_LEVEL3_STATUS);
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPrefs>(DEFAULT_NOTIF);
  const [homePrefs, setHomePrefs] = useState<HomePreferences>(DEFAULT_HOME_PREFS);
  const [homePrefsLoaded, setHomePrefsLoaded] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(COLLAPSED_LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed as Record<string, boolean>;
      }
    } catch {
      // ignore
    }
    return {};
  });
  const [pinnedOrder, setPinnedOrder] = useState<string[]>([]);
  const [featureFlags, setFeatureFlags] = useState<Record<string, FeatureFlagState>>({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileAddOpen, setMobileAddOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const importRunningRef = useRef(false);
  const lastImportedL2Ref = useRef<boolean | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  const refreshFeatureFlags = useCallback(async () => {
    try {
      const res = await fetch('/api/feature-flags', {
        method: 'GET',
        credentials: 'include',
        headers: { 'X-Requested-With': 'fetch' },
      });
      if (!res.ok) return;
      const json = (await res.json()) as { flags?: Record<string, FeatureFlagState> };
      if (json.flags && typeof json.flags === 'object') {
        setFeatureFlags(json.flags);
      }
    } catch {
      // Best-effort refresh; modules default to enabled
    }
  }, []);

  const executeDexieImport = useCallback(async (includeSensitive: boolean, force = false) => {
    if (typeof window === 'undefined') return;
    if (importRunningRef.current) return;
    if (!force && lastImportedL2Ref.current === includeSensitive) return;
    if (!force && lastImportedL2Ref.current === true && !includeSensitive) return;
    importRunningRef.current = true;
    try {
      const summary = await runDexieToPostgresImport({ includeSensitive });
      lastImportedL2Ref.current = includeSensitive;
      if (summary.hasChangesOrErrors || summary.lockedCollections.length > 0) {
        setDexieImportSummary(summary);
      }
    } catch {
      // ignore transient importer errors; hook level handles dbError
    } finally {
      importRunningRef.current = false;
    }
  }, []);

  const favorites = useLiveQuery(() => db.favorites.toArray(), [], []);

  const refreshAuthSession = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/session', {
        method: 'GET',
        credentials: 'include',
        headers: { 'X-Requested-With': 'fetch' },
      });
      if (res.status === 503) {
        const errBody = (await res.clone().json().catch(() => ({}))) as { error?: string };
        const msg =
          errBody.error ||
          'Database unreachable or DATABASE_URL missing. Writes are disabled.';
        reportClientDbError(msg);
        setDbError(msg);
        setLevel2Status({ ...DEFAULT_LEVEL2_STATUS, loaded: true });
        return;
      }
      if (!res.ok) {
        clearClientCsrfToken();
        setCsrfToken(null);
        setLevel2Status({ ...DEFAULT_LEVEL2_STATUS, loaded: true });
        setLevel3Status(DEFAULT_LEVEL3_STATUS);
        if (res.status === 401) {
          lastImportedL2Ref.current = null;
          void clearOfflineCacheOnLogout().catch(() => {});
        }
        return;
      }
      const data = (await res.json()) as {
        csrfToken?: string | null;
        siteName?: string;
        siteDomain?: string;
        idleLockMinutes?: number;
        dbConnected?: boolean;
        level2?: Partial<ServerLevel2Status> | null;
        level3?: Partial<ServerLevel3Status> | null;
      };
      if (data.dbConnected === false) {
        const msg = 'Database unreachable or DATABASE_URL missing. Writes are disabled.';
        reportClientDbError(msg);
        setDbError(msg);
      } else {
        clearClientDbError();
        setDbError(null);
      }
      if (typeof data.siteName === 'string' && data.siteName.trim()) {
        setSiteName(data.siteName.trim());
      }
      if (typeof data.siteDomain === 'string') {
        setSiteDomain(data.siteDomain.trim());
      }
      if (typeof data.idleLockMinutes === 'number' && Number.isFinite(data.idleLockMinutes)) {
        setIdleLockMinutes(Math.max(0, Math.round(data.idleLockMinutes)));
      }
      const tok = typeof data.csrfToken === 'string' && data.csrfToken ? data.csrfToken : null;
      setClientCsrfToken(tok);
      setCsrfToken(tok);
      if (tok) {
        void refreshFeatureFlags();
        // Hydrate UI favorites from Postgres module_states
        void fetch('/api/module-state/ui-favorites', {
          method: 'GET',
          credentials: 'include',
          headers: { 'X-Requested-With': 'fetch' },
        })
          .then((r) => (r.ok ? r.json() : null))
          .then(async (favJson: { hasState?: boolean; data?: { pinnedOrder?: string[] } } | null) => {
            if (favJson?.hasState && Array.isArray(favJson.data?.pinnedOrder)) {
              const ids = favJson.data.pinnedOrder.map(String);
              setPinnedOrder(ids);
              await setSetting('pinnedOrder', ids);
              await db.favorites.clear();
              if (ids.length > 0) {
                await db.favorites.bulkPut(
                  ids.map((id) => ({ moduleId: id, addedAt: new Date().toISOString() })),
                );
              }
            }
          })
          .catch(() => {});
      }
      if (data.level2) {
        setLevel2Status({
          loaded: true,
          unlocked: Boolean(data.level2.unlocked),
          expired: Boolean(data.level2.expired),
          configured: Boolean(data.level2.configured),
          expiresAt: data.level2.expiresAt ?? null,
          remainingSeconds: Number(data.level2.remainingSeconds ?? 0),
        });
      } else {
        setLevel2Status({ ...DEFAULT_LEVEL2_STATUS, loaded: true });
      }
      if (data.level3) {
        setLevel3Status({
          elevated: Boolean(data.level3.elevated),
          expired: Boolean(data.level3.expired),
          expiresAt: data.level3.expiresAt ?? null,
          remainingSeconds: Number(data.level3.remainingSeconds ?? 0),
          adminPasswordConfigured: data.level3.adminPasswordConfigured !== false,
        });
      }
      if (tok && data.dbConnected !== false) {
        void executeDexieImport(Boolean(data.level2?.unlocked));
      }
    } catch {
      reportClientDbError('Cannot reach backend server or database. Writes are disabled.');
      setDbError('Cannot reach backend server or database. Writes are disabled.');
      setLevel2Status((prev) => ({ ...prev, loaded: true }));
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('jb_theme', theme);
    } catch {
      // ignore
    }
    void setSetting('theme', theme).catch(() => {});
  }, [theme]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.blurSensitive = blurSensitiveValues ? 'true' : 'false';
    }
    try {
      localStorage.setItem(BLUR_SENSITIVE_LS_KEY, blurSensitiveValues ? 'true' : 'false');
    } catch {
      // ignore
    }
  }, [blurSensitiveValues]);

  useEffect(() => {
    // Purge legacy client-side PIN storage from browser IndexedDB
    void db.settings.delete('pinConfig').catch(() => {});
    void refreshAuthSession();

    const onLevel2Required = () => {
      setLevel2Status((prev) => ({
        ...prev,
        loaded: true,
        unlocked: false,
        expired: true,
        expiresAt: null,
        remainingSeconds: 0,
      }));
      void refreshAuthSession();
    };
    const onLevel3Required = () => {
      setLevel3Status((prev) => ({
        ...prev,
        elevated: false,
        expired: true,
        expiresAt: null,
        remainingSeconds: 0,
      }));
    };

    const onDbError = (ev: Event) => {
      const custom = ev as CustomEvent<{ message?: string }>;
      setDbError(
        custom.detail?.message ||
          'Database unreachable or DATABASE_URL missing. Writes are disabled.',
      );
    };
    const onDbRecovered = () => {
      setDbError(null);
    };
    const onLevel2Unlocked = () => {
      void executeDexieImport(true, true);
    };

    window.addEventListener('pr:level2-required', onLevel2Required);
    window.addEventListener('pr:level2-unlocked', onLevel2Unlocked);
    window.addEventListener('pr:level3-required', onLevel3Required);
    window.addEventListener('pr:db-error', onDbError);
    window.addEventListener('pr:db-recovered', onDbRecovered);
    return () => {
      window.removeEventListener('pr:level2-required', onLevel2Required);
      window.removeEventListener('pr:level2-unlocked', onLevel2Unlocked);
      window.removeEventListener('pr:level3-required', onLevel3Required);
      window.removeEventListener('pr:db-error', onDbError);
      window.removeEventListener('pr:db-recovered', onDbRecovered);
    };
  }, [executeDexieImport, refreshAuthSession]);

  // Enforce 5-minute idle re-prompt timer on client side synced with server expiry
  useEffect(() => {
    if (!level2Status.unlocked || !level2Status.expiresAt) return;
    const expiryMs = Date.parse(level2Status.expiresAt);
    if (!Number.isFinite(expiryMs)) return;
    const delay = Math.max(250, expiryMs - Date.now() + 250);
    const timer = window.setTimeout(() => {
      void refreshAuthSession();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [level2Status.unlocked, level2Status.expiresAt, refreshAuthSession]);

  useEffect(() => {
    void getSetting<NotificationPrefs>('notificationPrefs', DEFAULT_NOTIF)
      .then((p) => {
        setNotificationPrefs({ ...DEFAULT_NOTIF, ...p });
      })
      .catch(() => {});
    void getSetting<HomePreferences>('homePreferences', DEFAULT_HOME_PREFS)
      .then((hp) => {
        setHomePrefs({
          defaultLandingRoute: hp?.defaultLandingRoute || '/',
          visibleSections: { ...DEFAULT_HOME_PREFS.visibleSections, ...(hp?.visibleSections ?? {}) },
        });
        setHomePrefsLoaded(true);
      })
      .catch(() => {
        setHomePrefsLoaded(true);
      });
    void getSetting<Record<string, boolean>>('collapsedGroups', {})
      .then((cg) => {
        if (cg && typeof cg === 'object' && Object.keys(cg).length > 0) {
          setCollapsedGroups(cg);
        }
      })
      .catch(() => {});
    void getSetting<string[]>('pinnedOrder', [])
      .then((order) => {
        if (Array.isArray(order)) setPinnedOrder(order);
      })
      .catch(() => {});
  }, []);

  // Reconcile pinned order with Dexie favorites table
  const pinnedIds = React.useMemo(() => {
    const favSet = new Set(favorites.map((f) => f.moduleId).filter((id) => Boolean(MODULE_REGISTRY_BY_ID[id])));
    const ordered = pinnedOrder.filter((id) => favSet.has(id));
    const orderedSet = new Set(ordered);
    for (const f of favorites) {
      if (favSet.has(f.moduleId) && !orderedSet.has(f.moduleId)) {
        ordered.push(f.moduleId);
      }
    }
    return ordered;
  }, [favorites, pinnedOrder]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setTheme(mode);
  }, []);

  const unlockSensitiveModules = useCallback(
    async (code: string): Promise<{ ok: boolean; error?: string; status?: number }> => {
      try {
        const res = await apiFetch('/api/auth/sensitive', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          expiresAt?: string;
          remainingSeconds?: number;
        };
        if (res.ok && data.ok) {
          setLevel2Status({
            loaded: true,
            unlocked: true,
            expired: false,
            configured: true,
            expiresAt: data.expiresAt ?? null,
            remainingSeconds: Number(data.remainingSeconds ?? 300),
          });
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('pr:level2-unlocked'));
          }
          return { ok: true };
        }
        return {
          ok: false,
          status: res.status,
          error: data.error || 'Incorrect sensitive module unlock code.',
        };
      } catch {
        return { ok: false, error: 'Could not reach server to verify unlock code.' };
      }
    },
    [],
  );

  const lockSensitiveModules = useCallback(async () => {
    try {
      await apiFetch('/api/auth/sensitive', { method: 'DELETE' });
    } catch {
      // ignore network error; still lock UI immediately
    }
    setLevel2Status((prev) => ({
      ...prev,
      loaded: true,
      unlocked: false,
      expired: false,
      expiresAt: null,
      remainingSeconds: 0,
    }));
  }, []);

  const dismissDexieImportSummary = useCallback(() => {
    setDexieImportSummary(null);
  }, []);

  const retryDexieImport = useCallback(async () => {
    await executeDexieImport(level2Status.unlocked, true);
  }, [executeDexieImport, level2Status.unlocked]);

  const purgeBrowserCachesAndRedirect = useCallback(async () => {
    try {
      await clearOfflineCacheOnLogout();
    } catch {
      // ignore IndexedDB cleanup failure
    }
    try {
      if (typeof window !== 'undefined' && 'caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
    } catch {
      // ignore Cache API cleanup failure
    }
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
    } catch {
      // ignore
    }
    lastImportedL2Ref.current = null;
    clearClientCsrfToken();
    setCsrfToken(null);
    setDexieImportSummary(null);
    setLevel2Status({ ...DEFAULT_LEVEL2_STATUS, loaded: true });
    setLevel3Status(DEFAULT_LEVEL3_STATUS);
    if (typeof window !== 'undefined') {
      window.location.assign('/lock');
    }
  }, []);

  const logoutSite = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // proceed with client purge regardless
    }
    await purgeBrowserCachesAndRedirect();
  }, [purgeBrowserCachesAndRedirect]);

  const lockNow = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revokeAll: true }),
      });
    } catch {
      // proceed with client purge regardless
    }
    await purgeBrowserCachesAndRedirect();
  }, [purgeBrowserCachesAndRedirect]);

  // Configurable idle auto-lock timer: revokes sessions & purges caches after N minutes idle
  useEffect(() => {
    if (!csrfToken || idleLockMinutes <= 0 || typeof window === 'undefined') return;
    lastActivityRef.current = Date.now();
    const markActive = () => {
      lastActivityRef.current = Date.now();
    };
    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'touchstart',
      'wheel',
    ];
    for (const ev of events) {
      window.addEventListener(ev, markActive, { passive: true });
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        const idleMs = Date.now() - lastActivityRef.current;
        if (idleMs >= idleLockMinutes * 60_000) {
          void lockNow();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= idleLockMinutes * 60_000) {
        void lockNow();
      }
    }, 15_000);
    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, markActive);
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [csrfToken, idleLockMinutes, lockNow]);

  const toggleBlurSensitiveValues = useCallback(() => {
    setBlurSensitiveValuesState((prev) => !prev);
  }, []);

  const setBlurSensitiveValues = useCallback((blur: boolean) => {
    setBlurSensitiveValuesState(blur);
  }, []);

  const saveNotificationPrefs = useCallback(async (prefs: NotificationPrefs) => {
    setNotificationPrefs(prefs);
    await setSetting('notificationPrefs', prefs);
  }, []);

  const saveHomePrefs = useCallback(async (prefs: HomePreferences) => {
    setHomePrefs(prefs);
    await setSetting('homePreferences', prefs);
  }, []);

  const toggleGroupCollapsed = useCallback((groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      try {
        localStorage.setItem(COLLAPSED_LS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      void setSetting('collapsedGroups', next);
      return next;
    });
  }, []);

  const togglePinModule = useCallback(
    async (moduleId: string) => {
      const nowPinned = await toggleFavoriteModule(moduleId);
      let updatedOrder: string[] = [];
      setPinnedOrder((prev) => {
        const next = nowPinned
          ? prev.includes(moduleId)
            ? prev
            : [...prev, moduleId]
          : prev.filter((id) => id !== moduleId);
        updatedOrder = next;
        void setSetting('pinnedOrder', next);
        return next;
      });
      void apiFetch('/api/module-state/ui-favorites', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: { pinnedOrder: updatedOrder } }),
      }).catch(() => {});
      return nowPinned;
    },
    [],
  );

  const reorderPinnedModules = useCallback(
    async (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
      const current = [...pinnedIds];
      if (fromIndex >= current.length || toIndex >= current.length) return;
      const [moved] = current.splice(fromIndex, 1);
      current.splice(toIndex, 0, moved);
      setPinnedOrder(current);
      await setSetting('pinnedOrder', current);
      await apiFetch('/api/module-state/ui-favorites', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: { pinnedOrder: current } }),
      });
    },
    [pinnedIds],
  );

  const focusGlobalSearch = useCallback(() => {
    if (searchInputRef.current && searchInputRef.current.offsetParent !== null) {
      searchInputRef.current.focus();
      searchInputRef.current.select();
    } else {
      setSearchOpen(true);
    }
  }, []);

  return (
    <AppContext.Provider
      value={{
        theme,
        toggleTheme,
        setThemeMode,
        siteName,
        siteDomain,
        dbError,
        clearDbError: () => {
          clearClientDbError();
          setDbError(null);
        },
        dexieImportSummary,
        dismissDexieImportSummary,
        retryDexieImport,
        logoutSite,
        lockNow,
        idleLockMinutes,
        blurSensitiveValues,
        toggleBlurSensitiveValues,
        setBlurSensitiveValues,
        csrfToken,
        level2Status,
        level3Status,
        refreshAuthSession,
        unlockSensitiveModules,
        lockSensitiveModules,
        notificationPrefs,
        saveNotificationPrefs,
        homePrefs,
        homePrefsLoaded,
        saveHomePrefs,
        collapsedGroups,
        toggleGroupCollapsed,
        pinnedIds,
        togglePinModule,
        reorderPinnedModules,
        searchOpen,
        setSearchOpen,
        searchInputRef,
        focusGlobalSearch,
        mobileAddOpen,
        setMobileAddOpen,
        featureFlags,
        refreshFeatureFlags,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
