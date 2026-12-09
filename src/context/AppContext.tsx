import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getSetting, setSetting, toggleFavoriteModule } from '../lib/db';
import { hashPin, verifyPin } from '../lib/crypto';
import { MODULE_REGISTRY_BY_ID } from '../core/moduleRegistry';

export type ThemeMode = 'light' | 'dark';

export interface PinConfig {
  enabled: boolean;
  hash: string;
  salt: string;
}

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

interface AppContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  setThemeMode: (mode: ThemeMode) => void;
  pinConfig: PinConfig | null;
  pinUnlocked: boolean;
  setPin: (newPin: string) => Promise<void>;
  disablePin: () => Promise<void>;
  unlockWithPin: (candidatePin: string) => Promise<boolean>;
  lockSession: () => void;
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
}

const AppContext = createContext<AppContextValue | null>(null);

const DEFAULT_NOTIF: NotificationPrefs = {
  email: '',
  whatsappNumber: '',
  telegramChatId: '',
};

const COLLAPSED_LS_KEY = 'pr_collapsed_groups';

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

  const [pinConfig, setPinConfig] = useState<PinConfig | null>(null);
  const [pinUnlocked, setPinUnlocked] = useState(false);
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileAddOpen, setMobileAddOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const favorites = useLiveQuery(() => db.favorites.toArray(), [], []);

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
    void getSetting<PinConfig | null>('pinConfig', null)
      .then((cfg) => {
        if (cfg && cfg.enabled) {
          setPinConfig(cfg);
        }
      })
      .catch(() => {});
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

  const setPin = useCallback(async (newPin: string) => {
    if (!/^\d{4,8}$/.test(newPin)) {
      throw new Error('PIN must be 4 to 8 digits.');
    }
    const { hash, salt } = await hashPin(newPin);
    const cfg: PinConfig = { enabled: true, hash, salt };
    await setSetting('pinConfig', cfg);
    setPinConfig(cfg);
    setPinUnlocked(true);
  }, []);

  const disablePin = useCallback(async () => {
    await setSetting('pinConfig', null);
    setPinConfig(null);
    setPinUnlocked(false);
  }, []);

  const unlockWithPin = useCallback(
    async (candidatePin: string) => {
      if (!pinConfig || !pinConfig.enabled) return true;
      const ok = await verifyPin(candidatePin, pinConfig.hash, pinConfig.salt);
      if (ok) setPinUnlocked(true);
      return ok;
    },
    [pinConfig],
  );

  const lockSession = useCallback(() => {
    setPinUnlocked(false);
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
      setPinnedOrder((prev) => {
        const next = nowPinned
          ? prev.includes(moduleId)
            ? prev
            : [...prev, moduleId]
          : prev.filter((id) => id !== moduleId);
        void setSetting('pinnedOrder', next);
        return next;
      });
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
        pinConfig,
        pinUnlocked,
        setPin,
        disablePin,
        unlockWithPin,
        lockSession,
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
