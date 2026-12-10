import { z } from 'zod';
import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import {
  decryptServerConfig,
  encryptServerConfig,
  writeDatabaseAuditLog,
} from './auth-server';

export type SettingSource = 'db' | 'env' | 'default';

export const ENV_ONLY_KEYS = [
  'DATABASE_URL',
  'SESSION_SECRET',
  'SITE_PASSWORD_HASH',
  'ADMIN_PASSWORD_HASH',
  'CONFIG_ENCRYPTION_KEY',
  'CRON_SECRET',
] as const;

export type EnvOnlyKey = (typeof ENV_ONLY_KEYS)[number];

export interface MaskedSecretInfo {
  isSet: boolean;
  last2: string | null;
  masked: string;
}

/**
 * Write-only secret masking: returns `set` or `not set` and the last 2 characters,
 * never the plaintext or raw ciphertext.
 */
export function maskSecretValue(plaintext: string | null | undefined): MaskedSecretInfo {
  const cleaned = typeof plaintext === 'string' ? plaintext.trim() : '';
  if (!cleaned) {
    return {
      isSet: false,
      last2: null,
      masked: 'not set',
    };
  }
  const last2 = cleaned.length >= 2 ? cleaned.slice(-2) : cleaned;
  return {
    isSet: true,
    last2,
    masked: `set (••${last2})`,
  };
}

/**
 * Safely decrypts an `app_settings` secret value if encrypted (`v1:iv:tag:ciphertext`),
 * or returns raw string if stored unencrypted in a local test environment without a key.
 */
export function unwrapStoredSecretValue(storedValue: string | null | undefined): string {
  const raw = typeof storedValue === 'string' ? storedValue.trim() : '';
  if (!raw) return '';
  if (raw.startsWith('v1:') || raw.startsWith('v1.')) {
    try {
      return decryptServerConfig(raw);
    } catch {
      return '';
    }
  }
  return raw;
}

/**
 * Encrypts a secret value before persisting to `app_settings` using AES-256-GCM
 * (`v1:iv:tag:ciphertext`). Requires `CONFIG_ENCRYPTION_KEY` in environment.
 */
export function wrapSecretValueForStorage(plaintext: string): string {
  return encryptServerConfig(plaintext);
}

export interface SettingDefinition {
  key: string;
  envVar?: string;
  defaultValue: string;
  isSecret: boolean;
  description: string;
}

export interface AlertRulesConfig {
  certificateExpiry: { enabled: boolean; leadDays: number[] };
  domainExpiry: { enabled: boolean; leadDays: number[] };
  documentExpiry: { enabled: boolean; leadDays: number[] };
  warrantyExpiry: { enabled: boolean; leadDays: number[] };
  subscriptionRenewal: { enabled: boolean; leadDays: number[] };
  creditCardDue: { enabled: boolean; leadDays: number[] };
  maintenanceDue: { enabled: boolean; leadDays: number[] };
  drTestOverdue: { enabled: boolean; leadDays: number[] };
  appointmentReminders: { enabled: boolean; leadDays: number[] };
  lowStock: { enabled: boolean };
  shoppingReminders: { enabled: boolean };
}

export const DEFAULT_ALERT_RULES: AlertRulesConfig = {
  certificateExpiry: { enabled: true, leadDays: [30, 14, 7, 1] },
  domainExpiry: { enabled: true, leadDays: [60, 30, 7] },
  documentExpiry: { enabled: true, leadDays: [90, 30, 7] },
  warrantyExpiry: { enabled: true, leadDays: [60, 30] },
  subscriptionRenewal: { enabled: true, leadDays: [7, 1] },
  creditCardDue: { enabled: true, leadDays: [5, 1] },
  maintenanceDue: { enabled: true, leadDays: [7, 1] },
  drTestOverdue: { enabled: true, leadDays: [14, 3] },
  appointmentReminders: { enabled: true, leadDays: [1] },
  lowStock: { enabled: true },
  shoppingReminders: { enabled: true },
};

export interface ReferenceDataConfig {
  taxSlabs: Array<{
    fy: string;
    regime: 'new' | 'old';
    minIncome: number;
    maxIncome: number | null;
    ratePct: number;
  }>;
  cessAndRebate: {
    fy: string;
    healthEducationCessPct: number;
    newRegime87ALimit: number;
    newRegimeMaxRebate: number;
    oldRegime87ALimit: number;
    oldRegimeMaxRebate: number;
    standardDeductionNew: number;
    standardDeductionOld: number;
  };
  gstRates: Array<{
    ratePct: number;
    category: string;
    hsnSacExamples: string;
    defaultActive: boolean;
  }>;
  cloudPricing: Array<{
    provider: 'AWS' | 'GCP' | 'Azure' | 'Homelab';
    sku: string;
    vcpu: number;
    ramGb: number;
    monthlyUsd: number;
    monthlyInr: number;
  }>;
  patternLibraries: {
    secretPatterns: Array<{
      id: string;
      name: string;
      regex: string;
      severity: 'critical' | 'high' | 'medium';
      enabled: boolean;
    }>;
    phishingPatterns: Array<{
      id: string;
      indicator: string;
      type: 'tld' | 'keyword' | 'header';
      weight: number;
      enabled: boolean;
    }>;
  };
  changeHistory: Array<{
    id: string;
    section: string;
    actor: string;
    summary: string;
    changedAt: string;
  }>;
}

export const DEFAULT_REFERENCE_DATA: ReferenceDataConfig = {
  taxSlabs: [
    { fy: '2025-26', regime: 'new', minIncome: 0, maxIncome: 400000, ratePct: 0 },
    { fy: '2025-26', regime: 'new', minIncome: 400000, maxIncome: 800000, ratePct: 5 },
    { fy: '2025-26', regime: 'new', minIncome: 800000, maxIncome: 1200000, ratePct: 10 },
    { fy: '2025-26', regime: 'new', minIncome: 1200000, maxIncome: 1600000, ratePct: 15 },
    { fy: '2025-26', regime: 'new', minIncome: 1600000, maxIncome: 2000000, ratePct: 20 },
    { fy: '2025-26', regime: 'new', minIncome: 2000000, maxIncome: 2400000, ratePct: 25 },
    { fy: '2025-26', regime: 'new', minIncome: 2400000, maxIncome: null, ratePct: 30 },
    { fy: '2025-26', regime: 'old', minIncome: 0, maxIncome: 250000, ratePct: 0 },
    { fy: '2025-26', regime: 'old', minIncome: 250000, maxIncome: 500000, ratePct: 5 },
    { fy: '2025-26', regime: 'old', minIncome: 500000, maxIncome: 1000000, ratePct: 20 },
    { fy: '2025-26', regime: 'old', minIncome: 1000000, maxIncome: null, ratePct: 30 },
  ],
  cessAndRebate: {
    fy: '2025-26',
    healthEducationCessPct: 4,
    newRegime87ALimit: 1200000,
    newRegimeMaxRebate: 60000,
    oldRegime87ALimit: 500000,
    oldRegimeMaxRebate: 12500,
    standardDeductionNew: 75000,
    standardDeductionOld: 50000,
  },
  gstRates: [
    { ratePct: 0, category: 'Exempt / Essential Goods', hsnSacExamples: '0401, 1001', defaultActive: true },
    { ratePct: 5, category: 'Transport & Basic Inputs', hsnSacExamples: '9964, 8501', defaultActive: true },
    { ratePct: 12, category: 'Processed Goods & Work Contracts', hsnSacExamples: '8471, 9954', defaultActive: true },
    { ratePct: 18, category: 'IT Consulting, SaaS & Cloud Architecture', hsnSacExamples: '998313, 998314, 998315', defaultActive: true },
    { ratePct: 28, category: 'Luxury & High-Tariff Hardware', hsnSacExamples: '8528, 8703', defaultActive: true },
  ],
  cloudPricing: [
    { provider: 'AWS', sku: 't3.medium (ap-south-1)', vcpu: 2, ramGb: 4, monthlyUsd: 33.8, monthlyInr: 2840 },
    { provider: 'AWS', sku: 'm6i.large (ap-south-1)', vcpu: 2, ramGb: 8, monthlyUsd: 76.5, monthlyInr: 6425 },
    { provider: 'GCP', sku: 'e2-standard-2 (asia-south1)', vcpu: 2, ramGb: 8, monthlyUsd: 54.2, monthlyInr: 4550 },
    { provider: 'Azure', sku: 'B2s (centralindia)', vcpu: 2, ramGb: 4, monthlyUsd: 34.9, monthlyInr: 2930 },
    { provider: 'Homelab', sku: 'Proxmox Node KVM (Self-Hosted)', vcpu: 4, ramGb: 16, monthlyUsd: 8.5, monthlyInr: 715 },
  ],
  patternLibraries: {
    secretPatterns: [
      { id: 'aws-akid', name: 'AWS Access Key ID', regex: 'AKIA[0-9A-Z]{16}', severity: 'critical', enabled: true },
      { id: 'gh-pat', name: 'GitHub Personal Access Token', regex: 'gh[pousr]_[A-Za-z0-9_]{36,255}', severity: 'critical', enabled: true },
      { id: 'priv-key', name: 'PEM Private Key Header', regex: '-----BEGIN (RSA|EC|OPENSSH|PRIVATE) KEY-----', severity: 'critical', enabled: true },
      { id: 'slack-tok', name: 'Slack Bot/Webhook Token', regex: 'xox[baprs]-[0-9A-Za-z-]{10,48}', severity: 'high', enabled: true },
      { id: 'pg-uri', name: 'Postgres Connection URI with Password', regex: 'postgres(?:ql)?:\\/\\/[^:\\s]+:[^@\\s]+@[^\\s]+', severity: 'critical', enabled: true },
    ],
    phishingPatterns: [
      { id: 'tld-zip', indicator: '.zip / .mov executable TLD', type: 'tld', weight: 35, enabled: true },
      { id: 'tld-top', indicator: '.top / .xyz / .click high-abuse TLD', type: 'tld', weight: 25, enabled: true },
      { id: 'kw-kyc', indicator: 'Urgent PAN / Aadhaar / KYC suspension notice', type: 'keyword', weight: 30, enabled: true },
      { id: 'hdr-dmarc', indicator: 'DMARC fail or Reply-To domain mismatch', type: 'header', weight: 40, enabled: true },
    ],
  },
  changeHistory: [
    {
      id: 'seed-initial',
      section: 'all',
      actor: 'system',
      summary: 'Initialized FY 2025-26 Indian tax slabs, GST SAC codes, cloud SKUs, and security pattern libraries.',
      changedAt: '2026-04-01T00:00:00.000Z',
    },
  ],
};

export const SETTING_DEFINITIONS: Record<string, SettingDefinition> = {
  'alerts.provider': {
    key: 'alerts.provider',
    envVar: 'ALERT_PROVIDER',
    defaultValue: 'smtp',
    isSecret: false,
    description: 'Active email transport provider (smtp or resend)',
  },
  'alerts.smtp.host': {
    key: 'alerts.smtp.host',
    envVar: 'SMTP_HOST',
    defaultValue: 'smtp.gmail.com',
    isSecret: false,
    description: 'SMTP server hostname',
  },
  'alerts.smtp.port': {
    key: 'alerts.smtp.port',
    envVar: 'SMTP_PORT',
    defaultValue: '587',
    isSecret: false,
    description: 'SMTP port (465 for implicit TLS, 587 for STARTTLS)',
  },
  'alerts.smtp.security': {
    key: 'alerts.smtp.security',
    envVar: 'SMTP_SECURITY',
    defaultValue: 'starttls',
    isSecret: false,
    description: 'SMTP connection security (tls, starttls, none)',
  },
  'alerts.smtp.username': {
    key: 'alerts.smtp.username',
    envVar: 'SMTP_USERNAME',
    defaultValue: '',
    isSecret: false,
    description: 'SMTP authentication username / email address',
  },
  'alerts.smtp.password': {
    key: 'alerts.smtp.password',
    envVar: 'SMTP_PASSWORD',
    defaultValue: '',
    isSecret: true,
    description: 'SMTP password or 16-character Gmail App Password (encrypted AES-256-GCM)',
  },
  'alerts.resend.api_key': {
    key: 'alerts.resend.api_key',
    envVar: 'RESEND_API_KEY',
    defaultValue: '',
    isSecret: true,
    description: 'Resend API key (encrypted AES-256-GCM)',
  },
  'alerts.from_name': {
    key: 'alerts.from_name',
    envVar: 'ALERT_FROM_NAME',
    defaultValue: 'Personal-Record Hub',
    isSecret: false,
    description: 'Sender display name for alert and digest emails',
  },
  'alerts.email_from': {
    key: 'alerts.email_from',
    envVar: 'ALERT_EMAIL_FROM',
    defaultValue: 'alerts@personal.jyotirmoyb.com',
    isSecret: false,
    description: 'Sender From email address',
  },
  'alerts.reply_to': {
    key: 'alerts.reply_to',
    envVar: 'ALERT_REPLY_TO',
    defaultValue: '',
    isSecret: false,
    description: 'Optional Reply-To email address',
  },
  'alerts.email_to': {
    key: 'alerts.email_to',
    envVar: 'ALERT_EMAIL_TO',
    defaultValue: '',
    isSecret: false,
    description: 'Comma-separated recipient email list',
  },
  'alerts.channels.email_enabled': {
    key: 'alerts.channels.email_enabled',
    envVar: 'ALERT_CHANNEL_EMAIL_ENABLED',
    defaultValue: 'true',
    isSecret: false,
    description: 'Enable Email notification channel (on by default)',
  },
  'alerts.channels.telegram_enabled': {
    key: 'alerts.channels.telegram_enabled',
    envVar: 'ALERT_CHANNEL_TELEGRAM_ENABLED',
    defaultValue: 'false',
    isSecret: false,
    description: 'Enable Telegram notification adapter (off by default)',
  },
  'alerts.telegram.bot_token': {
    key: 'alerts.telegram.bot_token',
    envVar: 'TELEGRAM_BOT_TOKEN',
    defaultValue: '',
    isSecret: true,
    description: 'Telegram Bot API token (encrypted AES-256-GCM)',
  },
  'alerts.telegram.chat_id': {
    key: 'alerts.telegram.chat_id',
    envVar: 'TELEGRAM_CHAT_ID',
    defaultValue: '',
    isSecret: false,
    description: 'Telegram destination chat ID',
  },
  'alerts.channels.web_push_enabled': {
    key: 'alerts.channels.web_push_enabled',
    envVar: 'ALERT_CHANNEL_WEB_PUSH_ENABLED',
    defaultValue: 'false',
    isSecret: false,
    description: 'Enable Web Push notification channel (optional, off by default)',
  },
  'alerts.quiet_hours_start': {
    key: 'alerts.quiet_hours_start',
    envVar: 'ALERT_QUIET_HOURS_START',
    defaultValue: '22:00',
    isSecret: false,
    description: 'Quiet hours start time (HH:mm)',
  },
  'alerts.quiet_hours_end': {
    key: 'alerts.quiet_hours_end',
    envVar: 'ALERT_QUIET_HOURS_END',
    defaultValue: '07:00',
    isSecret: false,
    description: 'Quiet hours end time (HH:mm)',
  },
  'alerts.timezone': {
    key: 'alerts.timezone',
    envVar: 'ALERT_TIMEZONE',
    defaultValue: 'Asia/Kolkata',
    isSecret: false,
    description: 'Alert and digest scheduling timezone',
  },
  'alerts.daily_digest_time': {
    key: 'alerts.daily_digest_time',
    envVar: 'ALERT_DAILY_DIGEST_TIME',
    defaultValue: '08:00',
    isSecret: false,
    description: 'Daily digest dispatch time (HH:mm in configured timezone)',
  },
  'alerts.rules_json': {
    key: 'alerts.rules_json',
    defaultValue: JSON.stringify(DEFAULT_ALERT_RULES),
    isSecret: false,
    description: 'Alert rules and lead times JSON configuration',
  },
  'reference.data_json': {
    key: 'reference.data_json',
    defaultValue: JSON.stringify(DEFAULT_REFERENCE_DATA),
    isSecret: false,
    description: 'Reference Data tables (Tax slabs, Cess/87A, GST rates, Cloud prices, Pattern libraries)',
  },
  'security.max_login_attempts': {
    key: 'security.max_login_attempts',
    envVar: 'SECURITY_MAX_LOGIN_ATTEMPTS',
    defaultValue: '3',
    isSecret: false,
    description: 'Failed password attempts before subnet lockout',
  },
  'security.failure_window_minutes': {
    key: 'security.failure_window_minutes',
    envVar: 'SECURITY_FAILURE_WINDOW_MINUTES',
    defaultValue: '60',
    isSecret: false,
    description: 'Rolling failure observation window in minutes',
  },
  'security.lockout_hours': {
    key: 'security.lockout_hours',
    envVar: 'SECURITY_LOCKOUT_HOURS',
    defaultValue: '24',
    isSecret: false,
    description: 'Base subnet lockout duration in hours',
  },
  'security.session_lifetime_hours': {
    key: 'security.session_lifetime_hours',
    envVar: 'SESSION_MAX_AGE_HOURS',
    defaultValue: '12',
    isSecret: false,
    description: 'Authenticated session lifetime in hours',
  },
  'security.exception_cron_enabled': {
    key: 'security.exception_cron_enabled',
    defaultValue: 'true',
    isSecret: false,
    description: 'Allow /api/cron/* with CRON_SECRET Bearer header',
  },
  'security.exception_ingest_enabled': {
    key: 'security.exception_ingest_enabled',
    defaultValue: 'false',
    isSecret: false,
    description: 'Allow /api/ingest/* with per-device token',
  },
  'security.exception_booking_enabled': {
    key: 'security.exception_booking_enabled',
    defaultValue: 'false',
    isSecret: false,
    description: 'Allow public /book/<slug> booking page',
  },
};

export interface ResolvedSettingValue {
  key: string;
  value: string;
  source: SettingSource;
  isSecret: boolean;
  secretMeta?: MaskedSecretInfo;
}

/**
 * Resolves a setting in strict precedence order:
 *   1. Database (`app_settings`)
 *   2. Environment variable (`process.env`)
 *   3. Built-in default
 */
export function resolveSettingWithPrecedence(
  key: string,
  dbValues: Map<string, { value: string | null; isSecret?: boolean }>,
  envOverride?: NodeJS.ProcessEnv,
): ResolvedSettingValue {
  const def = SETTING_DEFINITIONS[key];
  const env = envOverride ?? process.env;
  const isSecret = Boolean(def?.isSecret || dbValues.get(key)?.isSecret);

  const dbEntry = dbValues.get(key);
  const rawDbVal = dbEntry?.value !== undefined && dbEntry?.value !== null ? String(dbEntry.value).trim() : '';

  if (rawDbVal !== '') {
    const effective = isSecret ? unwrapStoredSecretValue(rawDbVal) : rawDbVal;
    if (effective !== '') {
      return {
        key,
        value: effective,
        source: 'db',
        isSecret,
        secretMeta: isSecret ? maskSecretValue(effective) : undefined,
      };
    }
  }

  const envVarName = def?.envVar;
  const rawEnvVal = envVarName && env[envVarName] ? String(env[envVarName]).trim() : '';
  if (rawEnvVal !== '') {
    return {
      key,
      value: rawEnvVal,
      source: 'env',
      isSecret,
      secretMeta: isSecret ? maskSecretValue(rawEnvVal) : undefined,
    };
  }

  const fallback = def?.defaultValue ?? '';
  return {
    key,
    value: fallback,
    source: 'default',
    isSecret,
    secretMeta: isSecret ? maskSecretValue(fallback) : undefined,
  };
}

/**
 * Masks any resolved setting for safe client/API transmission:
 * secret values NEVER expose their plaintext value.
 */
export function serializeResolvedSettingForClient(resolved: ResolvedSettingValue): {
  key: string;
  value: string;
  source: SettingSource;
  isSecret: boolean;
  isSet: boolean;
  last2: string | null;
  masked: string;
} {
  if (resolved.isSecret) {
    const meta = resolved.secretMeta ?? maskSecretValue(resolved.value);
    return {
      key: resolved.key,
      value: '', // Never send secret value to client
      source: resolved.source,
      isSecret: true,
      isSet: meta.isSet,
      last2: meta.last2,
      masked: meta.masked,
    };
  }
  return {
    key: resolved.key,
    value: resolved.value,
    source: resolved.source,
    isSecret: false,
    isSet: resolved.value.trim().length > 0,
    last2: null,
    masked: resolved.value,
  };
}

export function getEnvOnlyKeysStatus(envOverride?: NodeJS.ProcessEnv): Array<{
  key: EnvOnlyKey;
  isSet: boolean;
  note: string;
}> {
  const env = envOverride ?? process.env;
  const notes: Record<EnvOnlyKey, string> = {
    DATABASE_URL: 'Neon Postgres connection string (server-only)',
    SESSION_SECRET: '32-byte HS256 JWT signing secret',
    SITE_PASSWORD_HASH: 'scrypt site gate hash',
    ADMIN_PASSWORD_HASH: 'scrypt 15-minute admin elevation hash',
    CONFIG_ENCRYPTION_KEY: '32-byte AES-256-GCM key for app_settings secrets',
    CRON_SECRET: 'Bearer secret for /api/cron/daily',
  };

  return ENV_ONLY_KEYS.map((key) => {
    const val = (env[key] || '').trim();
    return {
      key,
      isSet: val.length > 0,
      note: notes[key],
    };
  });
}

export async function loadAllResolvedSettings(): Promise<{
  rawMap: Map<string, ResolvedSettingValue>;
  clientMap: Record<string, ReturnType<typeof serializeResolvedSettingForClient>>;
  alertRules: AlertRulesConfig;
  referenceData: ReferenceDataConfig;
  envOnlyKeys: ReturnType<typeof getEnvOnlyKeysStatus>;
}> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{ key: string; value: string | null; is_secret: boolean }>(
    'select key, value, is_secret from app_settings',
  );
  const dbValues = new Map<string, { value: string | null; isSecret?: boolean }>();
  for (const row of res.rows) {
    dbValues.set(row.key, { value: row.value, isSecret: row.is_secret });
  }

  const rawMap = new Map<string, ResolvedSettingValue>();
  const clientMap: Record<string, ReturnType<typeof serializeResolvedSettingForClient>> = {};

  for (const key of Object.keys(SETTING_DEFINITIONS)) {
    const resolved = resolveSettingWithPrecedence(key, dbValues);
    rawMap.set(key, resolved);
    clientMap[key] = serializeResolvedSettingForClient(resolved);
  }

  let alertRules: AlertRulesConfig = DEFAULT_ALERT_RULES;
  try {
    const rawRules = rawMap.get('alerts.rules_json')?.value;
    if (rawRules) {
      alertRules = { ...DEFAULT_ALERT_RULES, ...JSON.parse(rawRules) };
    }
  } catch {
    alertRules = DEFAULT_ALERT_RULES;
  }

  let referenceData: ReferenceDataConfig = DEFAULT_REFERENCE_DATA;
  try {
    const rawRef = rawMap.get('reference.data_json')?.value;
    if (rawRef) {
      const parsed = JSON.parse(rawRef) as Partial<ReferenceDataConfig>;
      referenceData = {
        taxSlabs: Array.isArray(parsed.taxSlabs) ? parsed.taxSlabs : DEFAULT_REFERENCE_DATA.taxSlabs,
        cessAndRebate: parsed.cessAndRebate
          ? { ...DEFAULT_REFERENCE_DATA.cessAndRebate, ...parsed.cessAndRebate }
          : DEFAULT_REFERENCE_DATA.cessAndRebate,
        gstRates: Array.isArray(parsed.gstRates) ? parsed.gstRates : DEFAULT_REFERENCE_DATA.gstRates,
        cloudPricing: Array.isArray(parsed.cloudPricing)
          ? parsed.cloudPricing
          : DEFAULT_REFERENCE_DATA.cloudPricing,
        patternLibraries: parsed.patternLibraries
          ? {
              secretPatterns: Array.isArray(parsed.patternLibraries.secretPatterns)
                ? parsed.patternLibraries.secretPatterns
                : DEFAULT_REFERENCE_DATA.patternLibraries.secretPatterns,
              phishingPatterns: Array.isArray(parsed.patternLibraries.phishingPatterns)
                ? parsed.patternLibraries.phishingPatterns
                : DEFAULT_REFERENCE_DATA.patternLibraries.phishingPatterns,
            }
          : DEFAULT_REFERENCE_DATA.patternLibraries,
        changeHistory: Array.isArray(parsed.changeHistory)
          ? parsed.changeHistory
          : DEFAULT_REFERENCE_DATA.changeHistory,
      };
    }
  } catch {
    referenceData = DEFAULT_REFERENCE_DATA;
  }

  return {
    rawMap,
    clientMap,
    alertRules,
    referenceData,
    envOnlyKeys: getEnvOnlyKeysStatus(),
  };
}

export const EmailAlertsWriteSchema = z.object({
  provider: z.enum(['smtp', 'resend']).optional(),
  smtpHost: z.string().trim().max(255).optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpSecurity: z.enum(['tls', 'starttls', 'none']).optional(),
  smtpUsername: z.string().trim().max(255).optional(),
  smtpPassword: z.string().max(512).optional(),
  resendApiKey: z.string().max(512).optional(),
  fromName: z.string().trim().max(120).optional(),
  emailFrom: z.string().trim().max(255).optional(),
  replyTo: z.string().trim().max(255).optional(),
  emailTo: z.string().trim().max(2000).optional(),
  emailChannelEnabled: z.boolean().optional(),
  telegramChannelEnabled: z.boolean().optional(),
  telegramBotToken: z.string().max(512).optional(),
  telegramChatId: z.string().trim().max(120).optional(),
  webPushChannelEnabled: z.boolean().optional(),
  quietHoursStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  quietHoursEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  timezone: z.string().trim().min(2).max(80).optional(),
  dailyDigestTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  alertRules: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Writes validated settings to `app_settings`, encrypting secrets with AES-256-GCM
 * (`v1:iv:tag:ciphertext`) and recording ONLY key names in `audit_log` (never values).
 */
export async function saveAdminSettingsBatch(params: {
  entries: Array<{ key: string; value: string; isSecret?: boolean; clearIfEmpty?: boolean }>;
  actor: string;
  ip?: string | null;
}): Promise<{ updatedKeys: string[] }> {
  await ensureDatabaseMigrated();
  const updatedKeys: string[] = [];

  for (const item of params.entries) {
    const key = item.key.trim();
    if (!key) continue;

    // Reject env-only keys from ever being stored in the database
    if ((ENV_ONLY_KEYS as readonly string[]).includes(key.toUpperCase())) {
      throw new Error(`Key ${key} is environment-only and cannot be stored in the database.`);
    }

    const def = SETTING_DEFINITIONS[key];
    const isSecret = Boolean(item.isSecret ?? def?.isSecret);
    const trimmed = item.value.trim();

    // For write-only secrets, an empty string without clearIfEmpty means "keep existing secret"
    if (isSecret && trimmed === '' && !item.clearIfEmpty) {
      continue;
    }

    let storedValue = trimmed;
    if (isSecret && trimmed !== '') {
      storedValue = wrapSecretValueForStorage(trimmed);
    }

    await executeSql(
      `insert into app_settings (key, value, is_secret, updated_by, updated_at)
       values ($1, $2, $3, $4, now())
       on conflict (key) do update set
         value = excluded.value,
         is_secret = excluded.is_secret,
         updated_by = excluded.updated_by,
         updated_at = now()`,
      [key, storedValue, isSecret, params.actor],
    );
    updatedKeys.push(key);
  }

  if (updatedKeys.length > 0) {
    await writeDatabaseAuditLog({
      actor: params.actor,
      action: 'admin.settings_updated',
      target: 'app_settings',
      // CRITICAL: Store key names only, never secret or raw setting values
      meta: { keys: updatedKeys },
      ip: params.ip ?? null,
    });
  }

  return { updatedKeys };
}
