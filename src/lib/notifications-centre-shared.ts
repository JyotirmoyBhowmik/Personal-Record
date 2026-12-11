export interface NotificationModuleRule {
  enabled: boolean;
  inApp: boolean;
  email: boolean;
  push: boolean;
  telegram: boolean;
}

export interface QuietHoursConfig {
  enabled: boolean;
  start: string; // HH:MM (24h)
  end: string; // HH:MM (24h)
  timezone: string;
}

export interface NotificationPreferencesV2 {
  dailyDigestEnabled: boolean;
  weeklyDigestEnabled: boolean;
  webPushEnabled: boolean;
  telegramEnabled: boolean; // Strictly off by default
  quietHours: QuietHoursConfig;
  perModuleRules: Record<string, NotificationModuleRule>;
}

export interface InAppNotificationItem {
  id: string;
  sourceKey: string;
  moduleSlug: string;
  recordId: string | null;
  title: string;
  body: string;
  severity: 'critical' | 'warning' | 'info';
  deepLink: string;
  sensitive: boolean;
  readAt: string | null;
  snoozedUntil: string | null;
  createdAt: string;
}

export const NOTIFICATION_RULE_MODULES: Array<{ slug: string; label: string }> = [
  { slug: 'bills', label: 'Bills & Subscriptions' },
  { slug: 'insurance', label: 'Insurance Policies' },
  { slug: 'loans', label: 'Loans & Lending' },
  { slug: 'vault', label: 'Vault & Expiring Documents' },
  { slug: 'assets-items', label: 'Assets & Warranties' },
  { slug: 'gst-invoice', label: 'GST Invoices' },
  { slug: 'kitchen', label: 'Kitchen & Pantry' },
  { slug: 'risk-compliance', label: 'Risk & Compliance' },
  { slug: 'operations', label: 'Operations & DR' },
  { slug: 'certifications-cpe', label: 'Certifications & CPE' },
  { slug: 'calendar-reminders', label: 'Calendar & Tasks' },
];

export const DEFAULT_NOTIFICATION_PREFS_V2: NotificationPreferencesV2 = {
  dailyDigestEnabled: true,
  weeklyDigestEnabled: true,
  webPushEnabled: false,
  telegramEnabled: false,
  quietHours: {
    enabled: true,
    start: '22:00',
    end: '07:00',
    timezone: 'Asia/Kolkata',
  },
  perModuleRules: Object.fromEntries(
    NOTIFICATION_RULE_MODULES.map((m) => [
      m.slug,
      { enabled: true, inApp: true, email: true, push: false, telegram: false },
    ]),
  ),
};

export function normalizeNotificationPrefsV2(raw: unknown): NotificationPreferencesV2 {
  if (!raw || typeof raw !== 'object') {
    return structuredClone(DEFAULT_NOTIFICATION_PREFS_V2);
  }
  const obj = raw as Partial<NotificationPreferencesV2>;
  const quiet = obj.quietHours ?? DEFAULT_NOTIFICATION_PREFS_V2.quietHours;
  const start = /^\d{2}:\d{2}$/.test(String(quiet.start ?? '')) ? String(quiet.start) : '22:00';
  const end = /^\d{2}:\d{2}$/.test(String(quiet.end ?? '')) ? String(quiet.end) : '07:00';

  const mergedRules: Record<string, NotificationModuleRule> = {};
  for (const mod of NOTIFICATION_RULE_MODULES) {
    const incoming = obj.perModuleRules?.[mod.slug];
    mergedRules[mod.slug] = {
      enabled: typeof incoming?.enabled === 'boolean' ? incoming.enabled : true,
      inApp: typeof incoming?.inApp === 'boolean' ? incoming.inApp : true,
      email: typeof incoming?.email === 'boolean' ? incoming.email : true,
      push: typeof incoming?.push === 'boolean' ? incoming.push : false,
      telegram: typeof incoming?.telegram === 'boolean' ? incoming.telegram : false,
    };
  }

  return {
    dailyDigestEnabled:
      typeof obj.dailyDigestEnabled === 'boolean' ? obj.dailyDigestEnabled : true,
    weeklyDigestEnabled:
      typeof obj.weeklyDigestEnabled === 'boolean' ? obj.weeklyDigestEnabled : true,
    webPushEnabled: typeof obj.webPushEnabled === 'boolean' ? obj.webPushEnabled : false,
    telegramEnabled: typeof obj.telegramEnabled === 'boolean' ? obj.telegramEnabled : false,
    quietHours: {
      enabled: typeof quiet.enabled === 'boolean' ? quiet.enabled : true,
      start,
      end,
      timezone: typeof quiet.timezone === 'string' && quiet.timezone.trim() ? quiet.timezone.trim() : 'Asia/Kolkata',
    },
    perModuleRules: mergedRules,
  };
}

function parseHhMmToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

/**
 * Evaluates whether `now` falls inside configured quiet hours (supports overnight windows like 22:00–07:00).
 */
export function isWithinQuietHours(config: QuietHoursConfig, now: Date = new Date()): boolean {
  if (!config.enabled) return false;

  let currentMinutes: number;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: config.timezone || 'Asia/Kolkata',
    }).formatToParts(now);
    const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? now.getUTCHours());
    const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? now.getUTCMinutes());
    currentMinutes = (hh % 24) * 60 + mm;
  } catch {
    currentMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  }

  const startMin = parseHhMmToMinutes(config.start);
  const endMin = parseHhMmToMinutes(config.end);
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return currentMinutes >= startMin && currentMinutes < endMin;
  }
  // Overnight span (e.g. 22:00 to 07:00)
  return currentMinutes >= startMin || currentMinutes < endMin;
}
