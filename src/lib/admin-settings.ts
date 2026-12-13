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

export {
  DEFAULT_ALERT_RULES,
  DEFAULT_REFERENCE_DATA,
  DEFAULT_STATE_STAMP_DUTY_REFERENCE,
  DEFAULT_SURCHARGE_SLABS,
  type AlertRulesConfig,
  type ReferenceDataConfig,
  type StateStampDutyEntry,
  type SurchargeSlab,
} from './admin-types';
import {
  DEFAULT_ALERT_RULES,
  DEFAULT_REFERENCE_DATA,
  type AlertRulesConfig,
  type ReferenceDataConfig,
} from './admin-types';

export const SETTING_DEFINITIONS: Record<string, SettingDefinition> = {
  'app.site_name': {
    key: 'app.site_name',
    envVar: 'SITE_NAME',
    defaultValue: 'Personal Hub',
    isSecret: false,
    description: 'Sidebar and gate display name (replaces any hardcoded domain label)',
  },
  'app.site_domain': {
    key: 'app.site_domain',
    envVar: 'SITE_DOMAIN',
    defaultValue: '',
    isSecret: false,
    description: 'Optional domain name used for calendar UIDs and alert headers (defaults to request host / APP_URL)',
  },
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
    defaultValue: '',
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
  'ai.gemini_api_key': {
    key: 'ai.gemini_api_key',
    envVar: 'GEMINI_API_KEY',
    defaultValue: '',
    isSecret: true,
    description: 'Optional Gemini API key for server-side AI features',
  },
  'ai.daily_limit': {
    key: 'ai.daily_limit',
    envVar: 'AI_DAILY_LIMIT',
    defaultValue: '100',
    isSecret: false,
    description: 'Daily request limit for /api/ai proxy',
  },
  'ai.daily_token_budget': {
    key: 'ai.daily_token_budget',
    envVar: 'AI_DAILY_TOKEN_BUDGET',
    defaultValue: '100000',
    isSecret: false,
    description: 'Daily total token budget across all AI proxy requests',
  },
  'ai.monthly_limit': {
    key: 'ai.monthly_limit',
    envVar: 'AI_MONTHLY_LIMIT',
    defaultValue: '1500',
    isSecret: false,
    description: 'Monthly request cap (hard stop) for /api/ai proxy',
  },
  'ai.monthly_token_budget': {
    key: 'ai.monthly_token_budget',
    envVar: 'AI_MONTHLY_TOKEN_BUDGET',
    defaultValue: '2000000',
    isSecret: false,
    description: 'Monthly total token budget (hard stop) across all AI proxy requests',
  },
  'ai.selected_model': {
    key: 'ai.selected_model',
    envVar: 'AI_SELECTED_MODEL',
    defaultValue: 'gemini-4-hydrogen',
    isSecret: false,
    description: 'Active Gemini model configured in Admin AI Governance',
  },
  'ai.enabled': {
    key: 'ai.enabled',
    envVar: 'AI_ENABLED',
    defaultValue: 'true',
    isSecret: false,
    description: 'Global switch enabling or hard-disabling all AI proxy features',
  },
  'ai.cache_enabled': {
    key: 'ai.cache_enabled',
    defaultValue: 'true',
    isSecret: false,
    description: 'Enable response caching for identical redacted AI inputs',
  },
  'ai.cache_ttl_hours': {
    key: 'ai.cache_ttl_hours',
    defaultValue: '168',
    isSecret: false,
    description: 'TTL in hours for cached redacted AI responses',
  },
  'ai.max_request_chars': {
    key: 'ai.max_request_chars',
    envVar: 'AI_MAX_REQUEST_CHARS',
    defaultValue: '16000',
    isSecret: false,
    description: 'Maximum input character size allowed per /api/ai request',
  },
  'security.virustotal_api_key': {
    key: 'security.virustotal_api_key',
    envVar: 'VIRUSTOTAL_API_KEY',
    defaultValue: '',
    isSecret: true,
    description: 'Optional VirusTotal API key for opt-in URL reputation lookup',
  },
  'backup.schedule_passphrase': {
    key: 'backup.schedule_passphrase',
    envVar: 'BACKUP_ENCRYPTION_PASSPHRASE',
    defaultValue: '',
    isSecret: true,
    description: 'Passphrase used to encrypt scheduled automated backups (write-only AES-256-GCM)',
  },
  'backup.schedule_enabled': {
    key: 'backup.schedule_enabled',
    defaultValue: 'true',
    isSecret: false,
    description: 'Enable scheduled encrypted backup cron job',
  },
  'backup.email_notify_enabled': {
    key: 'backup.email_notify_enabled',
    defaultValue: 'true',
    isSecret: false,
    description: 'Send link-less email notifications on scheduled backup completion/failure',
  },
  'backup.monthly_restore_test_enabled': {
    key: 'backup.monthly_restore_test_enabled',
    defaultValue: 'true',
    isSecret: false,
    description: 'Enable monthly automatic restore test against temporary Neon branch',
  },
  'backup.neon_project_id': {
    key: 'backup.neon_project_id',
    envVar: 'NEON_PROJECT_ID',
    defaultValue: '',
    isSecret: false,
    description: 'Optional Neon Project ID used with NEON_API_KEY to run monthly restore tests on temporary branches',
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
        verificationNotice:
          typeof parsed.verificationNotice === 'string' && parsed.verificationNotice.trim()
            ? parsed.verificationNotice
            : DEFAULT_REFERENCE_DATA.verificationNotice,
        taxFramework: parsed.taxFramework
          ? { ...DEFAULT_REFERENCE_DATA.taxFramework!, ...parsed.taxFramework }
          : DEFAULT_REFERENCE_DATA.taxFramework,
        hraCityClassification: parsed.hraCityClassification
          ? { ...DEFAULT_REFERENCE_DATA.hraCityClassification!, ...parsed.hraCityClassification }
          : DEFAULT_REFERENCE_DATA.hraCityClassification,
        statePayrollDeductions: Array.isArray(parsed.statePayrollDeductions) && parsed.statePayrollDeductions.length > 0
          ? parsed.statePayrollDeductions
          : DEFAULT_REFERENCE_DATA.statePayrollDeductions,
        stateStampDutyRegistration:
          Array.isArray(parsed.stateStampDutyRegistration) && parsed.stateStampDutyRegistration.length > 0
            ? parsed.stateStampDutyRegistration
            : DEFAULT_REFERENCE_DATA.stateStampDutyRegistration,
        stateLocalRules:
          Array.isArray(parsed.stateLocalRules) && parsed.stateLocalRules.length > 0
            ? parsed.stateLocalRules
            : DEFAULT_REFERENCE_DATA.stateLocalRules,
        exitSettlement: parsed.exitSettlement
          ? { ...DEFAULT_REFERENCE_DATA.exitSettlement!, ...parsed.exitSettlement }
          : DEFAULT_REFERENCE_DATA.exitSettlement,
        relocationReferenceTables: parsed.relocationReferenceTables
          ? {
              ...DEFAULT_REFERENCE_DATA.relocationReferenceTables!,
              ...parsed.relocationReferenceTables,
            }
          : DEFAULT_REFERENCE_DATA.relocationReferenceTables,
        taxSlabs: Array.isArray(parsed.taxSlabs) ? parsed.taxSlabs : DEFAULT_REFERENCE_DATA.taxSlabs,
        surchargeSlabs: Array.isArray(parsed.surchargeSlabs)
          ? parsed.surchargeSlabs
          : DEFAULT_REFERENCE_DATA.surchargeSlabs,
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

/**
 * Resolves a single setting key with strict DB -> Env -> Default precedence.
 */
export async function getResolvedSetting(key: string): Promise<ResolvedSettingValue | null> {
  await ensureDatabaseMigrated();
  const res = await executeSql<{ key: string; value: string | null; is_secret: boolean }>(
    'select key, value, is_secret from app_settings where key = $1 limit 1',
    [key],
  );
  const dbValues = new Map<string, { value: string | null; isSecret?: boolean }>();
  if (res.rows[0]) {
    dbValues.set(res.rows[0].key, {
      value: res.rows[0].value,
      isSecret: res.rows[0].is_secret,
    });
  }
  return resolveSettingWithPrecedence(key, dbValues);
}

/**
 * Resolves configurable UI site branding (`app.site_name`, `app.site_domain`)
 * from Postgres settings with env / request-host fallback and no hardcoded personal domain.
 */
export async function getResolvedSiteBranding(requestHeaders?: Headers): Promise<{
  siteName: string;
  siteDomain: string;
}> {
  let dbSiteName = '';
  let dbSiteDomain = '';
  try {
    const [nameSetting, domainSetting] = await Promise.all([
      getResolvedSetting('app.site_name'),
      getResolvedSetting('app.site_domain'),
    ]);
    dbSiteName = nameSetting?.value?.trim() || '';
    dbSiteDomain = domainSetting?.value?.trim() || '';
  } catch {
    // Fallback strictly to env/request host if branding query runs pre-migration
  }

  let hostFromReq = '';
  const forwardedHost = requestHeaders?.get('x-forwarded-host') || requestHeaders?.get('host') || '';
  if (forwardedHost) {
    hostFromReq = forwardedHost.split(',')[0].trim().split(':')[0];
  }
  let hostFromAppUrl = '';
  if (process.env.APP_URL?.trim()) {
    try {
      hostFromAppUrl = new URL(process.env.APP_URL.trim()).hostname;
    } catch {
      hostFromAppUrl = '';
    }
  }

  const siteDomain = dbSiteDomain || hostFromAppUrl || hostFromReq || 'localhost';
  const siteName =
    dbSiteName && dbSiteName !== 'Personal Hub'
      ? dbSiteName
      : process.env.SITE_NAME?.trim() || (dbSiteDomain || 'Personal Hub');
  return { siteName, siteDomain };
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
