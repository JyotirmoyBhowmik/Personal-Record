import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { getSetting, setSetting } from '../lib/db';
import { hashPin, verifyPin } from '../lib/crypto';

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

interface AppContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  pinConfig: PinConfig | null;
  pinUnlocked: boolean;
  setPin: (newPin: string) => Promise<void>;
  disablePin: () => Promise<void>;
  unlockWithPin: (candidatePin: string) => Promise<boolean>;
  lockSession: () => void;
  notificationPrefs: NotificationPrefs;
  saveNotificationPrefs: (prefs: NotificationPrefs) => Promise<void>;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const DEFAULT_NOTIF: NotificationPrefs = {
  email: '',
  whatsappNumber: '',
  telegramChatId: '',
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('jb_theme');
      if (saved === 'dark' || saved === 'light') return saved;
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'dark';
    }
  });

  const [pinConfig, setPinConfig] = useState<PinConfig | null>(null);
  const [pinUnlocked, setPinUnlocked] = useState(false);
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPrefs>(DEFAULT_NOTIF);
  const [searchOpen, setSearchOpen] = useState(false);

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
    void setSetting('theme', theme);
  }, [theme]);

  useEffect(() => {
    void getSetting<PinConfig | null>('pinConfig', null).then((cfg) => {
      if (cfg && cfg.enabled) {
        setPinConfig(cfg);
      }
    });
    void getSetting<NotificationPrefs>('notificationPrefs', DEFAULT_NOTIF).then((p) => {
      setNotificationPrefs({ ...DEFAULT_NOTIF, ...p });
    });
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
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

  return (
    <AppContext.Provider
      value={{
        theme,
        toggleTheme,
        pinConfig,
        pinUnlocked,
        setPin,
        disablePin,
        unlockWithPin,
        lockSession,
        notificationPrefs,
        saveNotificationPrefs,
        searchOpen,
        setSearchOpen,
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
