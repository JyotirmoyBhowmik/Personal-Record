import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BellRing,
  Boxes,
  CheckCircle2,
  ChevronRight,
  Clock,
  CloudUpload,
  Database,
  Download,
  FileArchive,
  FileSpreadsheet,
  KeyRound,
  Lock,
  LogOut,
  MailCheck,
  Pin,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unlock,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  ACCENT_SURFACE_CLASSES,
  ADMIN_NAV_ITEMS,
  REGISTRY,
  TARGET_GROUPS,
  TARGET_GROUPS_BY_ID,
  getDisabledModuleIds,
  getModuleOverridesMap,
  setModuleEnabledState,
  setModuleOverridesMap,
  type ModuleOverrideEntry,
  type TargetGroupId,
  type TopSection,
} from '../core/registry';
import {
  clearAuditEvents,
  getStorageDiagnostics,
  listAuditEvents,
  recordAuditEvent,
  type AuditLogEntry,
} from '../core/audit';
import { SettingsPage } from './SettingsPage';
import { Button, Card, Input } from '../components/ui/primitives';
import { useApp } from '../context/AppContext';
import { apiFetch } from '../lib/csrf-client';
import { DEFAULT_SENSITIVE_MODULE_IDS } from '../lib/sensitive-modules';
import { cn, downloadTextFile } from '../lib/utils';
import {
  DEFAULT_ALERT_RULES,
  DEFAULT_REFERENCE_DATA,
  type AlertRulesConfig,
  type ReferenceDataConfig,
  type SettingSource,
} from '../lib/admin-types';
import { RecordHistoryAdminCard } from '../components/admin/RecordHistoryAdminCard';
import { DataQualityPanel } from '../components/admin/DataQualityPanel';
import { NotificationRulesPanel } from '../components/admin/NotificationRulesPanel';
import { ScheduledBackupPanel } from '../components/admin/ScheduledBackupPanel';
import { RelocationReferenceDataEditor } from '../components/admin/RelocationReferenceDataEditor';
import { DEFAULT_RELOCATION_REFERENCE_TABLES } from '../lib/relocation-reference-data';
import { AiGovernancePanel } from '../components/admin/AiGovernancePanel';
import { FeatureFlagsPanel } from '../components/admin/FeatureFlagsPanel';
import { ObservabilityPanel, type ClientErrorAuditEntry } from '../components/admin/ObservabilityPanel';
import { GoLivePanel } from '../components/admin/GoLivePanel';
import type { DbObservabilitySnapshot } from '../lib/observability';

type AdminTabId =
  | 'admin-dashboard'
  | 'admin-settings'
  | 'admin-backup'
  | 'admin-security'
  | 'admin-alerts'
  | 'admin-modules'
  | 'admin-data'
  | 'admin-audit'
  | 'admin-reference-data'
  | 'admin-golive';

function resolveAdminTab(pathname: string): AdminTabId {
  if (pathname === '/admin/settings') return 'admin-settings';
  if (pathname === '/admin/backup') return 'admin-backup';
  if (pathname === '/admin/security') return 'admin-security';
  if (pathname === '/admin/email' || pathname === '/admin/email-alerts') return 'admin-alerts';
  if (pathname === '/admin/modules') return 'admin-modules';
  if (pathname === '/admin/data') return 'admin-data';
  if (pathname === '/admin/audit' || pathname === '/admin/audit-log') return 'admin-audit';
  if (pathname === '/admin/reference-data') return 'admin-reference-data';
  if (pathname === '/admin/golive') return 'admin-golive';
  return 'admin-dashboard';
}

interface SerializedSetting {
  key: string;
  value: string;
  source: SettingSource;
  isSecret: boolean;
  isSet: boolean;
  last2: string | null;
  masked: string;
}

const SourceBadge: React.FC<{ source?: SettingSource }> = ({ source = 'default' }) => {
  const styles: Record<SettingSource, string> = {
    db: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    env: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
    default: 'bg-muted text-muted-foreground border-border',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase',
        styles[source],
      )}
      title={`Effective value source: ${source}`}
    >
      source: {source}
    </span>
  );
};

export const AdminModulesPage: React.FC = () => {
  const location = useLocation();
  const { refreshAuthSession } = useApp();
  const activeTab = useMemo(() => resolveAdminTab(location.pathname), [location.pathname]);

  // 15-Minute Admin Elevation state (defaults un-elevated until server confirms Level 3)
  const [elevation, setElevation] = useState<{
    loaded: boolean;
    elevated: boolean;
    expired: boolean;
    expiresAt: string | null;
    remainingSeconds: number;
    adminPasswordConfigured: boolean;
  }>({
    loaded: false,
    elevated: false,
    expired: false,
    expiresAt: null,
    remainingSeconds: 0,
    adminPasswordConfigured: true,
  });
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [elevating, setElevating] = useState(false);

  // Settings & Step-Up state
  const [sensitiveUnlockConfigured, setSensitiveUnlockConfigured] = useState(false);
  const [newUnlockCode, setNewUnlockCode] = useState('');
  const [confirmUnlockCode, setConfirmUnlockCode] = useState('');
  const [unlockStepUpPassword, setUnlockStepUpPassword] = useState('');
  const [savingUnlockCode, setSavingUnlockCode] = useState(false);
  const [subnetStepUpPassword, setSubnetStepUpPassword] = useState('');
  const [siteNameInput, setSiteNameInput] = useState('');
  const [siteDomainInput, setSiteDomainInput] = useState('');
  const [geminiApiKeyInput, setGeminiApiKeyInput] = useState('');
  const [virusTotalKeyInput, setVirusTotalKeyInput] = useState('');
  const [aiDailyLimitInput, setAiDailyLimitInput] = useState('40');
  const [aiDailyTokenBudgetInput, setAiDailyTokenBudgetInput] = useState('100000');
  const [aiMaxRequestCharsInput, setAiMaxRequestCharsInput] = useState('16000');
  const [savingConfigSettings, setSavingConfigSettings] = useState(false);

  // Server Backup & Step-Up Restore state
  const [backupExportPassphrase, setBackupExportPassphrase] = useState('');
  const [backupExportStepUp, setBackupExportStepUp] = useState('');
  const [backupImportRaw, setBackupImportRaw] = useState<string>('');
  const [backupImportPassphrase, setBackupImportPassphrase] = useState('');
  const [backupRestoreStepUp, setBackupRestoreStepUp] = useState('');
  const [backupRestoreStrategy, setBackupRestoreStrategy] = useState<'skip_existing' | 'update_existing'>('skip_existing');
  const [backupPreviewReport, setBackupPreviewReport] = useState<{
    totals: { adds: number; updates: number; skips: number; totalProcessed: number };
    byModule: Array<{ moduleSlug: string; tableName: string; adds: number; updates: number; skips: number }>;
    encrypted: boolean;
  } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const backupFileRef = useRef<HTMLInputElement>(null);

  // Purge / Delete All Data step-up state
  const [purgeStepUpPassword, setPurgeStepUpPassword] = useState('');
  const [deleteAllConfirmText, setDeleteAllConfirmText] = useState('');
  const [deleteAllStepUpPassword, setDeleteAllStepUpPassword] = useState('');
  const [deletingAllData, setDeletingAllData] = useState(false);
  const [auditLevelFilter, setAuditLevelFilter] = useState<'all' | 'level2' | 'level3'>('all');

  // Overview API state
  const [dashboard, setDashboard] = useState<{
    dbConnected: boolean;
    dbDriver: string;
    dbLatencyMs: number;
    lastCronRun: {
      ranAt: string | null;
      alertsFound?: number;
      outboxQueued?: number;
      sent?: number;
      failed?: number;
    };
    pendingOutboxCount: number;
    failedOutboxCount: number;
    sentOutboxCount: number;
    activeIpBlocksCount: number;
    activeSessionsCount: number;
    lastBackupAt: string | null;
    appVersion: string;
    schemaVersion: string;
  }>({
    dbConnected: true,
    dbDriver: 'neon-postgres',
    dbLatencyMs: 2,
    lastCronRun: { ranAt: null },
    pendingOutboxCount: 0,
    failedOutboxCount: 0,
    sentOutboxCount: 0,
    activeIpBlocksCount: 0,
    activeSessionsCount: 1,
    lastBackupAt: null,
    appVersion: '2.4.0-postgres',
    schemaVersion: '0011_professional_business.sql',
  });

  const [settingsMap, setSettingsMap] = useState<Record<string, SerializedSetting>>({});
  const [envOnlyKeys, setEnvOnlyKeys] = useState<
    Array<{ key: string; isSet: boolean; note: string }>
  >([]);
  const [outboxItems, setOutboxItems] = useState<
    Array<{
      id: string;
      channel: string;
      recipient: string;
      subject: string | null;
      status: string;
      attempts: number;
      last_error: string | null;
      scheduled_for: string;
      sent_at: string | null;
      created_at: string;
    }>
  >([]);
  const [tableStats, setTableStats] = useState<
    Array<{ table: string; activeCount: number; trashCount: number }>
  >([]);
  const [migrations, setMigrations] = useState<Array<{ version: string; applied_at: string }>>([]);
  const [observability, setObservability] = useState<DbObservabilitySnapshot | null>(null);
  const [clientErrors, setClientErrors] = useState<ClientErrorAuditEntry[]>([]);

  // Email & Alerts form state
  const [provider, setProvider] = useState<'smtp' | 'resend'>('smtp');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(587);
  const [smtpSecurity, setSmtpSecurity] = useState<'tls' | 'starttls' | 'none'>('starttls');
  const [smtpUsername, setSmtpUsername] = useState('');
  const [smtpPasswordInput, setSmtpPasswordInput] = useState('');
  const [resendApiKeyInput, setResendApiKeyInput] = useState('');
  const [fromName, setFromName] = useState('Personal Hub');
  const [emailFrom, setEmailFrom] = useState('');
  const [replyTo, setReplyTo] = useState('');
  const [emailTo, setEmailTo] = useState('');
  const [emailChannelEnabled, setEmailChannelEnabled] = useState(true);
  const [telegramChannelEnabled, setTelegramChannelEnabled] = useState(false);
  const [telegramBotTokenInput, setTelegramBotTokenInput] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [webPushChannelEnabled, setWebPushChannelEnabled] = useState(false);
  const [quietHoursStart, setQuietHoursStart] = useState('22:00');
  const [quietHoursEnd, setQuietHoursEnd] = useState('07:00');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [dailyDigestTime, setDailyDigestTime] = useState('08:00');
  const [alertRules, setAlertRules] = useState<AlertRulesConfig>(DEFAULT_ALERT_RULES);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [testEmailRecipient, setTestEmailRecipient] = useState('');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [testEmailFeedback, setTestEmailFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Security tab state
  const [secData, setSecData] = useState<{
    currentSessionId?: string;
    config: {
      maxLoginAttempts: number;
      failureWindowMinutes: number;
      lockoutHours: number;
      sessionLifetimeHours: number;
      idleLockMinutes?: number;
      cronExceptionEnabled: boolean;
      ingestExceptionEnabled: boolean;
      publicBookingExceptionEnabled: boolean;
      icsFeedExceptionEnabled?: boolean;
    };
    icsFeedToken?: {
      id: string;
      label: string;
      tokenPrefix: string;
      createdAt: string;
      lastUsedAt: string | null;
    } | null;
    ipAllowlist: Array<{ subnet: string; label: string | null; created_at: string }>;
    ipBlocks: Array<{
      subnet: string;
      reason: string;
      blocked_at: string;
      blocked_until: string | null;
      strike_count: number;
      released_at: string | null;
      released_by: string | null;
    }>;
    recentAttempts: Array<{
      id: number;
      ip: string;
      subnet: string;
      success: boolean;
      scope: string;
      created_at: string;
    }>;
    activeSessions: Array<{
      id: string;
      is_admin: boolean;
      ip: string | null;
      user_agent: string | null;
      device_label?: string | null;
      last_seen_at?: string | null;
      created_at: string;
      expires_at: string;
      revoked_at: string | null;
    }>;
    ingestDevices: Array<{
      id: string;
      label: string;
      endpoint: string;
      createdAt: string;
    }>;
  } | null>(null);
  const [newIcsFeedUrlOnce, setNewIcsFeedUrlOnce] = useState<string | null>(null);
  const [icsFeedBusy, setIcsFeedBusy] = useState(false);
  const [policyAttempts, setPolicyAttempts] = useState(3);
  const [policyWindowMin, setPolicyWindowMin] = useState(60);
  const [policyLockHours, setPolicyLockHours] = useState(24);
  const [policySessionHours, setPolicySessionHours] = useState(12);
  const [policyIdleLockMinutes, setPolicyIdleLockMinutes] = useState(30);
  const [newAllowSubnet, setNewAllowSubnet] = useState('');
  const [newAllowLabel, setNewAllowLabel] = useState('');
  const [newDeviceLabel, setNewDeviceLabel] = useState('');
  const [newDeviceEndpoint, setNewDeviceEndpoint] = useState<
    'homelab-heartbeat' | 'dr-readiness' | 'all'
  >('homelab-heartbeat');
  const [createdDeviceToken, setCreatedDeviceToken] = useState<string | null>(null);

  // Modules tab state
  const [disabledIds, setDisabledIds] = useState<Set<string>>(new Set());
  const [moduleOverrides, setModuleOverrides] = useState<Record<string, ModuleOverrideEntry>>({});
  const [query, setQuery] = useState('');
  const [sectionFilter, setSectionFilter] = useState<'all' | TopSection>('all');

  // Data tab state
  const [storageDiag, setStorageDiag] = useState<{
    totalTables: number;
    tableCounts: Record<string, number>;
    totalRecords: number;
  }>({ totalTables: 13, tableCounts: {}, totalRecords: 0 });
  const [syncingDb, setSyncingDb] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [purgeDays, setPurgeDays] = useState(30);
  const [purgingTrash, setPurgingTrash] = useState(false);

  // Audit Log tab state
  const [dbAuditLogs, setDbAuditLogs] = useState<
    Array<{
      id: number;
      actor: string;
      action: string;
      target: string | null;
      meta: Record<string, unknown> | null;
      ip: string | null;
      created_at: string;
    }>
  >([]);
  const [localAuditEntries, setLocalAuditEntries] = useState<AuditLogEntry[]>([]);
  const [auditActorFilter, setAuditActorFilter] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditDateFrom, setAuditDateFrom] = useState('');
  const [auditDateTo, setAuditDateTo] = useState('');

  // Reference Data tab state
  const [referenceData, setReferenceData] = useState<ReferenceDataConfig>(DEFAULT_REFERENCE_DATA);
  const [activeRefSection, setActiveRefSection] = useState<
    | 'taxSlabs'
    | 'cessAndRebate'
    | 'gstRates'
    | 'cloudPricing'
    | 'patternLibraries'
    | 'relocationReferenceTables'
  >('taxSlabs');
  const [refChangeSummary, setRefChangeSummary] = useState('');
  const [savingRefData, setSavingRefData] = useState(false);

  const hydrateEmailSettingsFromMap = (
    map: Record<string, SerializedSetting>,
    rules: AlertRulesConfig,
  ) => {
    setProvider(map['alerts.provider']?.value === 'resend' ? 'resend' : 'smtp');
    setSmtpHost(map['alerts.smtp.host']?.value || 'smtp.gmail.com');
    setSmtpPort(Number(map['alerts.smtp.port']?.value) || 587);
    const sec = map['alerts.smtp.security']?.value;
    setSmtpSecurity(sec === 'tls' || sec === 'none' ? sec : 'starttls');
    setSmtpUsername(map['alerts.smtp.username']?.value || '');
    setFromName(map['alerts.from_name']?.value || 'Personal Hub');
    setEmailFrom(map['alerts.email_from']?.value || '');
    setReplyTo(map['alerts.reply_to']?.value || '');
    setEmailTo(map['alerts.email_to']?.value || '');
    setEmailChannelEnabled(map['alerts.channels.email_enabled']?.value !== 'false');
    setTelegramChannelEnabled(map['alerts.channels.telegram_enabled']?.value === 'true');
    setTelegramChatId(map['alerts.telegram.chat_id']?.value || '');
    setWebPushChannelEnabled(map['alerts.channels.web_push_enabled']?.value === 'true');
    setQuietHoursStart(map['alerts.quiet_hours_start']?.value || '22:00');
    setQuietHoursEnd(map['alerts.quiet_hours_end']?.value || '07:00');
    setTimezone(map['alerts.timezone']?.value || 'Asia/Kolkata');
    setDailyDigestTime(map['alerts.daily_digest_time']?.value || '08:00');
    setAlertRules(rules || DEFAULT_ALERT_RULES);
  };

  const refreshAdminData = async () => {
    try {
      const elevRes = await apiFetch('/api/admin/elevate');
      if (!elevRes.ok) {
        setElevation((prev) => ({ ...prev, loaded: true, elevated: false }));
        return;
      }
      const elevData = (await elevRes.json()) as {
        elevated?: boolean;
        expired?: boolean;
        expiresAt?: string | null;
        remainingSeconds?: number;
        adminPasswordConfigured?: boolean;
      };
      setElevation({
        loaded: true,
        elevated: Boolean(elevData.elevated),
        expired: Boolean(elevData.expired),
        expiresAt: elevData.expiresAt ?? null,
        remainingSeconds: Number(elevData.remainingSeconds ?? 0),
        adminPasswordConfigured: elevData.adminPasswordConfigured !== false,
      });
      if (!elevData.elevated) {
        return;
      }

      const [disabled, localOverrides, diag, localAudit] = await Promise.all([
        getDisabledModuleIds(),
        getModuleOverridesMap(),
        getStorageDiagnostics(),
        listAuditEvents(150),
      ]);
      setDisabledIds(disabled);
      setModuleOverrides(localOverrides);
      setStorageDiag(diag);
      setLocalAuditEntries(localAudit);

      const qs = new URLSearchParams();
      if (auditActorFilter.trim()) qs.set('actor', auditActorFilter.trim());
      if (auditActionFilter.trim()) qs.set('action', auditActionFilter.trim());
      if (auditDateFrom.trim()) qs.set('from', auditDateFrom.trim());
      if (auditDateTo.trim()) qs.set('to', auditDateTo.trim());

      const [ovRes, secRes, healthRes] = await Promise.all([
        apiFetch(`/api/admin/overview?${qs.toString()}`),
        apiFetch('/api/admin/security'),
        apiFetch('/api/health'),
      ]);

      if (healthRes.ok) {
        const hData = (await healthRes.json()) as {
          dbConnected?: boolean;
          dbDriver?: string;
          dbLatencyMs?: number;
          schemaVersion?: string;
          lastCronRun?: typeof dashboard.lastCronRun;
          outboxBacklog?: {
            pending?: number;
            sending?: number;
            failed?: number;
            sent?: number;
            totalPending?: number;
          };
        };
        setDashboard((prev) => ({
          ...prev,
          dbConnected: Boolean(hData.dbConnected),
          dbDriver: hData.dbDriver || prev.dbDriver,
          dbLatencyMs: Number(hData.dbLatencyMs ?? prev.dbLatencyMs),
          schemaVersion: hData.schemaVersion || prev.schemaVersion,
          lastCronRun: hData.lastCronRun || prev.lastCronRun,
          pendingOutboxCount: Number(hData.outboxBacklog?.totalPending ?? prev.pendingOutboxCount),
          failedOutboxCount: Number(hData.outboxBacklog?.failed ?? prev.failedOutboxCount),
          sentOutboxCount: Number(hData.outboxBacklog?.sent ?? prev.sentOutboxCount),
        }));
      }

      if (ovRes.status === 403 || secRes.status === 403) {
        setElevation((prev) => ({ ...prev, loaded: true, elevated: false, expired: true }));
        return;
      }

      if (ovRes.ok) {
        const ovData = await ovRes.json();
        if (ovData.elevation) {
          setElevation((prev) => ({ ...prev, loaded: true, ...ovData.elevation }));
        }
        if (ovData.dashboard) setDashboard(ovData.dashboard);
        if (typeof ovData.sensitiveUnlockConfigured === 'boolean') {
          setSensitiveUnlockConfigured(ovData.sensitiveUnlockConfigured);
        }
        if (ovData.settings) {
          setSettingsMap(ovData.settings);
          hydrateEmailSettingsFromMap(ovData.settings, ovData.alertRules);
          setSiteNameInput(ovData.settings['app.site_name']?.value || 'Personal Hub');
          setSiteDomainInput(ovData.settings['app.site_domain']?.value || '');
          setAiDailyLimitInput(ovData.settings['ai.daily_limit']?.value || '40');
          setAiDailyTokenBudgetInput(ovData.settings['ai.daily_token_budget']?.value || '100000');
          setAiMaxRequestCharsInput(ovData.settings['ai.max_request_chars']?.value || '16000');
        }
        if (ovData.referenceData) setReferenceData(ovData.referenceData);
        if (ovData.envOnlyKeys) setEnvOnlyKeys(ovData.envOnlyKeys);
        if (ovData.outboxItems) setOutboxItems(ovData.outboxItems);
        if (ovData.tableStats) setTableStats(ovData.tableStats);
        if (ovData.migrations) setMigrations(ovData.migrations);
        if (ovData.auditLogs) setDbAuditLogs(ovData.auditLogs);
        if (ovData.observability) setObservability(ovData.observability);
        if (Array.isArray(ovData.clientErrors)) setClientErrors(ovData.clientErrors);
        if (ovData.moduleOverrides && Object.keys(ovData.moduleOverrides).length > 0) {
          setModuleOverrides(ovData.moduleOverrides);
          await setModuleOverridesMap(ovData.moduleOverrides);
        }
      }

      if (secRes.ok) {
        const sData = await secRes.json();
        setSecData(sData);
        if (typeof sData.sensitiveUnlockConfigured === 'boolean') {
          setSensitiveUnlockConfigured(sData.sensitiveUnlockConfigured);
        }
        if (sData.config) {
          setPolicyAttempts(sData.config.maxLoginAttempts);
          setPolicyWindowMin(sData.config.failureWindowMinutes);
          setPolicyLockHours(sData.config.lockoutHours);
          setPolicySessionHours(sData.config.sessionLifetimeHours);
          if (typeof sData.config.idleLockMinutes === 'number') {
            setPolicyIdleLockMinutes(sData.config.idleLockMinutes);
          }
        }
      }
    } catch {
      setElevation((prev) => ({ ...prev, loaded: true }));
    }
  };

  useEffect(() => {
    void refreshAdminData();
    const onLevel3Required = () => {
      setElevation((prev) => ({ ...prev, loaded: true, elevated: false, expired: true }));
    };
    window.addEventListener('pr:level3-required', onLevel3Required);
    return () => window.removeEventListener('pr:level3-required', onLevel3Required);
  }, [location.pathname]);

  const handleElevateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminPasswordInput.trim()) return;
    setElevating(true);
    try {
      const res = await apiFetch('/api/admin/elevate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: adminPasswordInput }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        expiresAt?: string;
        remainingSeconds?: number;
      };
      if (res.ok && data.ok) {
        setAdminPasswordInput('');
        toast.success('Admin session elevated for 15 minutes of activity.');
        await refreshAuthSession();
        await refreshAdminData();
      } else {
        toast.error(data.error || 'Incorrect admin password.');
      }
    } catch {
      toast.error('Failed to verify admin elevation.');
    } finally {
      setElevating(false);
    }
  };

  const handleDropElevation = async () => {
    await apiFetch('/api/admin/elevate', { method: 'DELETE' });
    setElevation((prev) => ({ ...prev, elevated: false, expired: false, expiresAt: null, remainingSeconds: 0 }));
    toast.info('Admin elevation dropped.');
    await refreshAuthSession();
  };

  const handleSaveEmailAlerts = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAlerts(true);
    try {
      const res = await apiFetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save-email-alerts',
          payload: {
            provider,
            smtpHost,
            smtpPort,
            smtpSecurity,
            smtpUsername,
            ...(smtpPasswordInput.trim() ? { smtpPassword: smtpPasswordInput.trim() } : {}),
            ...(resendApiKeyInput.trim() ? { resendApiKey: resendApiKeyInput.trim() } : {}),
            fromName,
            emailFrom,
            replyTo,
            emailTo,
            emailChannelEnabled,
            telegramChannelEnabled,
            ...(telegramBotTokenInput.trim()
              ? { telegramBotToken: telegramBotTokenInput.trim() }
              : {}),
            telegramChatId,
            webPushChannelEnabled,
            quietHoursStart,
            quietHoursEnd,
            timezone,
            dailyDigestTime,
            alertRules,
          },
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setSmtpPasswordInput('');
        setResendApiKeyInput('');
        setTelegramBotTokenInput('');
        toast.success('Email, channel, and alert rule settings saved to app_settings.');
        await refreshAdminData();
      } else {
        toast.error(data.error || 'Failed to save email settings.');
      }
    } catch {
      toast.error('Network error while saving settings.');
    } finally {
      setSavingAlerts(false);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingTestEmail(true);
    setTestEmailFeedback(null);
    try {
      const res = await apiFetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send-test-email',
          recipient: testEmailRecipient.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        recipient?: string;
        provider?: string;
        messageId?: string;
        error?: string;
      };
      if (res.ok && data.ok) {
        const msg = `Test email sent via ${(data.provider || provider).toUpperCase()} to ${data.recipient} (${data.messageId || 'delivered'}).`;
        setTestEmailFeedback({ ok: true, message: msg });
        toast.success(msg);
      } else {
        const errMsg = data.error || 'Test email dispatch failed.';
        setTestEmailFeedback({ ok: false, message: errMsg });
        toast.error(errMsg);
      }
      await refreshAdminData();
    } catch {
      setTestEmailFeedback({ ok: false, message: 'Could not reach test email endpoint.' });
    } finally {
      setSendingTestEmail(false);
    }
  };

  const getEffectiveModuleEntry = (mod: (typeof REGISTRY)[number]) => {
    const ov = moduleOverrides[mod.id] || {};
    const enabled =
      ov.enabled !== undefined ? ov.enabled : mod.enabled && !disabledIds.has(mod.id);
    const order = ov.order !== undefined ? ov.order : mod.order;
    const group = (ov.group as TargetGroupId) || mod.group;
    const pinned = Boolean(ov.pinned);
    const sensitive = ov.sensitive !== undefined ? ov.sensitive : mod.sensitive;
    return { enabled, order, group, pinned, sensitive };
  };

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...REGISTRY]
      .filter((m) => {
        if (sectionFilter !== 'all' && m.section !== sectionFilter) return false;
        if (!q) return true;
        return (
          m.title.toLowerCase().includes(q) ||
          m.id.toLowerCase().includes(q) ||
          m.route.toLowerCase().includes(q) ||
          m.keywords.some((k) => k.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const oa = moduleOverrides[a.id]?.order ?? a.order;
        const ob = moduleOverrides[b.id]?.order ?? b.order;
        return oa - ob;
      });
  }, [query, sectionFilter, moduleOverrides, disabledIds]);

  const persistModuleOverrides = async (
    nextOverrides: Record<string, ModuleOverrideEntry>,
    auditDetail: string,
  ) => {
    setModuleOverrides(nextOverrides);
    await setModuleOverridesMap(nextOverrides);
    try {
      await apiFetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save-module-overrides',
          overrides: nextOverrides,
        }),
      });
    } catch {
      // Offline mode
    }
    await recordAuditEvent({
      category: 'module',
      action: 'Module Registry Updated',
      detail: auditDetail,
    });
  };

  const handleUpdateModuleOverride = async (
    moduleId: string,
    title: string,
    patch: Partial<ModuleOverrideEntry>,
  ) => {
    const current = moduleOverrides[moduleId] || {};
    const nextEntry: ModuleOverrideEntry = { ...current, ...patch };
    const nextMap = { ...moduleOverrides, [moduleId]: nextEntry };

    if (patch.enabled !== undefined) {
      const nextDisabled = await setModuleEnabledState(moduleId, patch.enabled);
      setDisabledIds(new Set(nextDisabled));
    }

    await persistModuleOverrides(nextMap, `${title} (${moduleId})`);
    toast.success(`Updated ${title}`);
  };

  const handleExportEncryptedBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (backupExportPassphrase.trim().length < 8) {
      toast.error('Enter an encryption passphrase of at least 8 characters.');
      return;
    }
    if (!backupExportStepUp.trim()) {
      toast.error('Step-up admin password is required to export full backup.');
      return;
    }
    setExportingZip(true);
    try {
      const res = await apiFetch('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'export',
          passphrase: backupExportPassphrase.trim(),
          stepUpPassword: backupExportStepUp,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        backup?: unknown;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.backup) {
        toast.error(data.error || 'Failed to generate encrypted backup.');
        return;
      }
      const dateStamp = new Date().toISOString().slice(0, 10);
      downloadTextFile(
        `personal-record-encrypted-backup-${dateStamp}.json`,
        JSON.stringify(data.backup, null, 2),
      );
      setBackupExportPassphrase('');
      setBackupExportStepUp('');
      toast.success('AES-256-GCM PBKDF2 encrypted full backup downloaded.');
      await refreshAdminData();
    } catch {
      toast.error('Failed to build encrypted backup.');
    } finally {
      setExportingZip(false);
    }
  };

  const handlePreviewServerBackup = async () => {
    if (!backupImportRaw.trim()) {
      toast.error('Select a backup file first.');
      return;
    }
    setBackupBusy(true);
    try {
      const res = await apiFetch('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'preview',
          backup: backupImportRaw,
          passphrase: backupImportPassphrase.trim(),
          strategy: backupRestoreStrategy,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        encrypted?: boolean;
        totals?: { adds: number; updates: number; skips: number; totalProcessed: number };
        byModule?: Array<{ moduleSlug: string; tableName: string; adds: number; updates: number; skips: number }>;
        error?: string;
      };
      if (res.ok && data.ok && data.totals && data.byModule) {
        setBackupPreviewReport({
          totals: data.totals,
          byModule: data.byModule,
          encrypted: Boolean(data.encrypted),
        });
        toast.info('Backup decrypted and previewed cleanly.');
      } else {
        setBackupPreviewReport(null);
        toast.error(data.error || 'Could not preview backup file.');
      }
    } catch {
      toast.error('Network error previewing backup.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreServerBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backupImportRaw.trim()) return;
    if (!backupRestoreStepUp.trim()) {
      toast.error('Step-up admin password is required to restore backup.');
      return;
    }
    setBackupBusy(true);
    try {
      const res = await apiFetch('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'restore',
          backup: backupImportRaw,
          passphrase: backupImportPassphrase.trim(),
          strategy: backupRestoreStrategy,
          stepUpPassword: backupRestoreStepUp,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        totals?: { adds: number; updates: number; skips: number };
        error?: string;
      };
      if (res.ok && data.ok) {
        toast.success(
          `Restored: ${data.totals?.adds ?? 0} added, ${data.totals?.updates ?? 0} updated, ${data.totals?.skips ?? 0} skipped.`,
        );
        setBackupPreviewReport(null);
        setBackupImportRaw('');
        setBackupImportPassphrase('');
        setBackupRestoreStepUp('');
        await refreshAdminData();
      } else {
        toast.error(data.error || 'Restore failed.');
      }
    } catch {
      toast.error('Network error restoring backup.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleSaveServerSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfigSettings(true);
    try {
      const entries: Array<{ key: string; value: string; isSecret?: boolean; clearIfEmpty?: boolean }> = [
        { key: 'app.site_name', value: siteNameInput.trim() || 'Personal Hub', isSecret: false },
        { key: 'app.site_domain', value: siteDomainInput.trim(), isSecret: false },
        { key: 'ai.daily_limit', value: aiDailyLimitInput.trim() || '40', isSecret: false },
        { key: 'ai.daily_token_budget', value: aiDailyTokenBudgetInput.trim() || '100000', isSecret: false },
        { key: 'ai.max_request_chars', value: aiMaxRequestCharsInput.trim() || '16000', isSecret: false },
      ];
      if (geminiApiKeyInput.trim()) {
        entries.push({ key: 'ai.gemini_api_key', value: geminiApiKeyInput.trim(), isSecret: true });
      }
      if (virusTotalKeyInput.trim()) {
        entries.push({ key: 'security.virustotal_api_key', value: virusTotalKeyInput.trim(), isSecret: true });
      }
      const res = await apiFetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save-settings', entries }),
      });
      await refreshAuthSession();
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setGeminiApiKeyInput('');
        setVirusTotalKeyInput('');
        toast.success('Settings saved & encrypted in Postgres.');
        await refreshAdminData();
      } else {
        toast.error(data.error || 'Failed to save settings.');
      }
    } catch {
      toast.error('Failed to save settings.');
    } finally {
      setSavingConfigSettings(false);
    }
  };

  const handleSaveSensitiveUnlockCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newUnlockCode.length < 4) {
      toast.error('Unlock code must be at least 4 characters.');
      return;
    }
    if (newUnlockCode !== confirmUnlockCode) {
      toast.error('Unlock codes do not match.');
      return;
    }
    if (!unlockStepUpPassword) {
      toast.error('Enter your admin step-up password.');
      return;
    }
    setSavingUnlockCode(true);
    try {
      const res = await apiFetch('/api/admin/security', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set-sensitive-unlock-code',
          newCode: newUnlockCode,
          stepUpPassword: unlockStepUpPassword,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setNewUnlockCode('');
        setConfirmUnlockCode('');
        setUnlockStepUpPassword('');
        toast.success('Level 2 unlock code hashed and saved in Postgres.');
        await refreshAuthSession();
        await refreshAdminData();
      } else {
        toast.error(data.error || 'Failed to update Level 2 unlock code.');
      }
    } finally {
      setSavingUnlockCode(false);
    }
  };

  const handlePurgeTrash = async () => {
    if (!purgeStepUpPassword) {
      toast.error('Enter admin step-up password to purge trash.');
      return;
    }
    setPurgingTrash(true);
    try {
      const res = await apiFetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'purge-trash',
          olderThanDays: purgeDays,
          stepUpPassword: purgeStepUpPassword,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        totalPurged?: number;
        olderThanDays?: number;
        error?: string;
      };
      if (res.ok && data.ok) {
        setPurgeStepUpPassword('');
        toast.success(
          `Purged ${data.totalPurged ?? 0} soft-deleted record(s) older than ${data.olderThanDays} days.`,
        );
        await refreshAdminData();
      } else {
        toast.error(data.error || 'Failed to purge trash.');
      }
    } catch {
      toast.error('Network error while purging trash.');
    } finally {
      setPurgingTrash(false);
    }
  };

  const handleDeleteAllData = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleteAllConfirmText.trim() !== 'DELETE ALL DATA') {
      toast.error('Type "DELETE ALL DATA" to confirm.');
      return;
    }
    if (!deleteAllStepUpPassword) {
      toast.error('Step-up admin password required to delete all data.');
      return;
    }
    setDeletingAllData(true);
    try {
      const res = await apiFetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete-all-data',
          confirmText: deleteAllConfirmText.trim(),
          stepUpPassword: deleteAllStepUpPassword,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; totalDeleted?: number; error?: string };
      if (res.ok && data.ok) {
        setDeleteAllConfirmText('');
        setDeleteAllStepUpPassword('');
        toast.success(`Deleted ${data.totalDeleted ?? 0} Postgres record(s).`);
        await refreshAdminData();
      } else {
        toast.error(data.error || 'Failed to delete all data.');
      }
    } finally {
      setDeletingAllData(false);
    }
  };

  const handleSaveReferenceData = async () => {
    setSavingRefData(true);
    try {
      const res = await apiFetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save-reference-data',
          section: activeRefSection,
          summary:
            refChangeSummary.trim() || `Updated ${activeRefSection} in Admin Reference Data`,
          referenceData,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        if (data.referenceData) setReferenceData(data.referenceData);
        setRefChangeSummary('');
        toast.success(`Saved ${activeRefSection} and recorded change history.`);
      } else {
        toast.error(data.error || 'Failed to save reference data.');
      }
    } catch {
      toast.error('Failed to save reference data.');
    } finally {
      setSavingRefData(false);
    }
  };

  const handleExportAuditCsv = () => {
    const headers = ['ID', 'Timestamp', 'Actor', 'Action', 'Target', 'IP', 'MetadataKeys'];
    const rows = dbAuditLogs.map((row) => [
      String(row.id),
      row.created_at,
      row.actor,
      row.action,
      row.target || '',
      row.ip || '',
      JSON.stringify(row.meta || {}).replace(/"/g, '""'),
    ]);
    const csv = [
      headers.join(','),
      ...rows.map((r) => r.map((cell) => `"${cell}"`).join(',')),
    ].join('\n');
    downloadTextFile(
      `personal-record-audit-${new Date().toISOString().slice(0, 10)}.csv`,
      csv,
      'text/csv',
    );
    toast.success('Exported audit log CSV.');
  };

  const activeNavItem =
    ADMIN_NAV_ITEMS.find((i) => i.id === activeTab) ?? ADMIN_NAV_ITEMS[0];
  const ActiveIcon = activeNavItem.icon;

  return (
    <div className="space-y-6">
      {/* Admin Console Header & 7-Page Navigation Bar */}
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

          <div className="flex flex-wrap items-center gap-2">
            {elevation.elevated ? (
              <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  Level 3 Elevated ({Math.max(1, Math.ceil(elevation.remainingSeconds / 60))}m activity window)
                </span>
                <button
                  type="button"
                  onClick={() => void handleDropElevation()}
                  className="ml-1 underline hover:opacity-80 cursor-pointer"
                >
                  Lock
                </button>
              </div>
            ) : (
              <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                <Lock className="h-3.5 w-3.5" />
                <span>Level 3 Elevation Required</span>
              </div>
            )}

            {elevation.elevated && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refreshAdminData()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Refresh</span>
              </Button>
            )}
          </div>
        </div>

        {/* Strict Server-Enforced Level 3 Gate: hide all tabs/config until elevated */}
        {!elevation.loaded ? (
          <Card className="p-6 text-sm text-muted-foreground">
            Verifying Level 3 Admin elevation with server...
          </Card>
        ) : !elevation.elevated ? (
          <Card className="p-6 max-w-xl border-amber-500/40 bg-amber-500/5 space-y-4">
            <div className="space-y-1">
              <h2 className="text-base font-bold text-foreground flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-amber-500" />
                <span>
                  {elevation.expired
                    ? 'Admin Elevation Expired (15m Inactivity)'
                    : 'Level 3 Admin Elevation Required'}
                </span>
              </h2>
              <p className="text-xs text-muted-foreground">
                Settings, backups, security configuration, reference tables, and audit logs require server-verified elevation against <code>ADMIN_PASSWORD_HASH</code> for 15 minutes of activity. Wrong attempts count toward your <code>/24</code> · <code>/64</code> subnet lockout.
              </p>
            </div>
            <form onSubmit={(e) => void handleElevateAdmin(e)} className="flex flex-col sm:flex-row gap-2">
              <Input
                type="password"
                required
                autoFocus
                value={adminPasswordInput}
                onChange={(e) => setAdminPasswordInput(e.target.value)}
                placeholder="Enter admin password..."
                className="flex-1"
              />
              <Button type="submit" size="sm" disabled={elevating}>
                <Unlock className="h-3.5 w-3.5" />
                <span>{elevating ? 'Verifying...' : 'Elevate Admin (15m)'}</span>
              </Button>
            </form>
          </Card>
        ) : (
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
        )}
      </div>

      {!elevation.elevated ? null : (
        <>

      {/* ===================================================================
          PAGE 1: DASHBOARD (/admin)
         =================================================================== */}
      {activeTab === 'admin-dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>DB Connectivity</span>
                <Database className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="text-lg font-bold text-foreground">
                {dashboard.dbConnected ? 'Connected' : 'Unreachable'} ({dashboard.dbLatencyMs} ms)
              </div>
              <div className="text-[11px] text-muted-foreground">
                Driver: <code>{dashboard.dbDriver}</code>
              </div>
            </Card>

            <Card className="p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Last Cron Run (<code>/api/cron/daily</code>)</span>
                <Clock className="h-4 w-4 text-primary" />
              </div>
              <div className="text-lg font-bold text-foreground">
                {dashboard.lastCronRun.ranAt
                  ? new Date(dashboard.lastCronRun.ranAt).toLocaleString('en-IN', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })
                  : 'Not run yet'}
              </div>
              <div className="text-[11px] text-muted-foreground flex items-center justify-between">
                <span>Alerts: {dashboard.lastCronRun.alertsFound ?? 0}</span>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await apiFetch('/api/admin/overview', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'run-daily-digest-now' }),
                    });
                    if (res.ok) {
                      toast.success('Executed daily alert scan & outbox worker.');
                      await refreshAdminData();
                    }
                  }}
                  className="text-primary hover:underline cursor-pointer font-medium"
                >
                  Run now →
                </button>
              </div>
            </Card>

            <Card className="p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Pending Outbox Count</span>
                <MailCheck className="h-4 w-4 text-amber-500" />
              </div>
              <div className="text-2xl font-bold text-foreground">
                {dashboard.pendingOutboxCount}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Sent: {dashboard.sentOutboxCount} · Failed: {dashboard.failedOutboxCount}
              </div>
            </Card>

            <Card className="p-4 space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Active IP Blocks &amp; Sessions</span>
                <ShieldCheck className="h-4 w-4 text-violet-500" />
              </div>
              <div className="text-lg font-bold text-foreground">
                {dashboard.activeIpBlocksCount} Blocks · {dashboard.activeSessionsCount} Sessions
              </div>
              <div className="text-[11px] text-muted-foreground">
                Last backup:{' '}
                {dashboard.lastBackupAt
                  ? new Date(dashboard.lastBackupAt).toLocaleDateString('en-IN')
                  : 'Never'}{' '}
                · v{dashboard.appVersion}
              </div>
            </Card>
          </div>

          <ObservabilityPanel observability={observability} clientErrors={clientErrors} />

          {/* Env-Only Keys Notice Card */}
          <Card className="p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-foreground">
                  Environment-Only Secrets (Managed Exclusively in Vercel)
                </h2>
                <p className="text-xs text-muted-foreground">
                  These variables are never stored in <code>app_settings</code> and are never editable in this UI. To rotate them, update your Vercel Project Environment Variables and redeploy. This app deliberately holds no Vercel API token.
                </p>
              </div>
              <span className="rounded bg-muted px-2.5 py-1 font-mono text-[11px] text-muted-foreground shrink-0">
                Schema: {dashboard.schemaVersion}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {envOnlyKeys.map((item) => (
                <div
                  key={item.key}
                  className="rounded-lg border border-border bg-muted/30 p-3 flex items-start justify-between gap-2"
                >
                  <div>
                    <div className="font-mono font-bold text-foreground">{item.key}</div>
                    <div className="text-[11px] text-muted-foreground">{item.note}</div>
                  </div>
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 font-mono text-[10px] uppercase shrink-0',
                      item.isSet
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                    )}
                  >
                    {item.isSet ? 'set (env)' : 'not set'}
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-foreground">
                  Database Table Row Counts
                </h2>
                <Link to="/admin/data" className="text-xs font-medium text-primary hover:underline">
                  Manage Data &amp; Backups →
                </Link>
              </div>
              <div className="divide-y divide-border text-xs max-h-64 overflow-y-auto">
                {tableStats.slice(0, 12).map((row) => (
                  <div key={row.table} className="flex items-center justify-between py-2">
                    <span className="font-mono text-muted-foreground">{row.table}</span>
                    <span className="font-mono font-semibold text-foreground">
                      {row.activeCount} active
                      {row.trashCount > 0 ? ` (${row.trashCount} trash)` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-foreground">Recent Audit Log</h2>
                <Link
                  to="/admin/audit"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Full Audit Log →
                </Link>
              </div>
              {dbAuditLogs.length === 0 ? (
                <p className="text-xs text-muted-foreground py-6 text-center">
                  No audit events recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-border text-xs">
                  {dbAuditLogs.slice(0, 6).map((entry) => (
                    <div key={entry.id} className="py-2 flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-foreground">
                          [{entry.actor}] {entry.action}
                        </div>
                        <div className="text-muted-foreground font-mono text-[11px]">
                          {entry.target || 'system'}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                        {new Date(entry.created_at).toLocaleTimeString('en-IN', {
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
          PAGE 2: SETTINGS (/admin/settings)
         =================================================================== */}
      {activeTab === 'admin-settings' && (
        <div className="space-y-6">
          <Card className="p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-foreground">
                Runtime Configuration &amp; Encrypted Secrets (DB &gt; Env &gt; Default)
              </h2>
              <p className="text-xs text-muted-foreground">
                Database values override Vercel environment variables and built-in defaults. Secrets are encrypted at rest with the server AES-256-GCM key, stored write-only, and shown masked.
              </p>
            </div>
            <form onSubmit={(e) => void handleSaveServerSettings(e)} className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-foreground">Workspace Name (Sidebar Label)</label>
                  <SourceBadge source={settingsMap['app.site_name']?.source} />
                </div>
                <Input
                  value={siteNameInput}
                  onChange={(e) => setSiteNameInput(e.target.value)}
                  placeholder="Personal Hub"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-foreground">Workspace Domain (Optional)</label>
                  <SourceBadge source={settingsMap['app.site_domain']?.source} />
                </div>
                <Input
                  value={siteDomainInput}
                  onChange={(e) => setSiteDomainInput(e.target.value)}
                  placeholder="hub.example.com"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-foreground">AI Daily Call Limit</label>
                  <SourceBadge source={settingsMap['ai.daily_limit']?.source} />
                </div>
                <Input
                  type="number"
                  min={1}
                  max={5000}
                  value={aiDailyLimitInput}
                  onChange={(e) => setAiDailyLimitInput(e.target.value)}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-foreground">AI Daily Token Budget</label>
                  <SourceBadge source={settingsMap['ai.daily_token_budget']?.source} />
                </div>
                <Input
                  type="number"
                  min={1000}
                  max={10000000}
                  value={aiDailyTokenBudgetInput}
                  onChange={(e) => setAiDailyTokenBudgetInput(e.target.value)}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-foreground">AI Max Request Size (chars)</label>
                  <SourceBadge source={settingsMap['ai.max_request_chars']?.source} />
                </div>
                <Input
                  type="number"
                  min={500}
                  max={200000}
                  value={aiMaxRequestCharsInput}
                  onChange={(e) => setAiMaxRequestCharsInput(e.target.value)}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-foreground">Gemini API Key (secret)</label>
                  <SourceBadge source={settingsMap['ai.gemini_api_key']?.source} />
                </div>
                <Input
                  type="password"
                  value={geminiApiKeyInput}
                  onChange={(e) => setGeminiApiKeyInput(e.target.value)}
                  placeholder={settingsMap['ai.gemini_api_key']?.masked || 'Enter new key (write-only)'}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-foreground">VirusTotal API Key (secret)</label>
                  <SourceBadge source={settingsMap['security.virustotal_api_key']?.source} />
                </div>
                <Input
                  type="password"
                  value={virusTotalKeyInput}
                  onChange={(e) => setVirusTotalKeyInput(e.target.value)}
                  placeholder={settingsMap['security.virustotal_api_key']?.masked || 'Enter new key (write-only)'}
                />
              </div>
              <div className="md:col-span-3 flex items-center justify-between">
                <span className="text-xs text-muted-foreground">
                  Email provider ID &amp; SMTP/Resend secrets are configured in{' '}
                  <Link to="/admin/email" className="text-primary font-medium hover:underline">
                    Admin → Email &amp; Alerts
                  </Link>
                  .
                </span>
                <Button type="submit" size="sm" disabled={savingConfigSettings}>
                  {savingConfigSettings ? 'Encrypting & Saving...' : 'Save Server Settings'}
                </Button>
              </div>
            </form>
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-bold text-foreground">
              Environment-Only Values (Managed Exclusively in Vercel)
            </h2>
            <p className="text-xs text-muted-foreground">
              These secrets never leave the server environment and are never editable or revealed here.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {envOnlyKeys.map((item) => (
                <div key={item.key} className="rounded border border-border p-3 flex items-center justify-between gap-2 bg-muted/20">
                  <div>
                    <div className="font-mono font-semibold text-foreground">{item.key}</div>
                    <div className="text-[11px] text-muted-foreground">{item.note}</div>
                  </div>
                  <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                    Managed in Vercel
                  </span>
                </div>
              ))}
            </div>
          </Card>

          <AiGovernancePanel />

          <SettingsPage />
        </div>
      )}

      {/* ===================================================================
          PAGE 3: BACKUP & RESTORE (/admin/backup)
         =================================================================== */}
      {activeTab === 'admin-backup' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-foreground">
                  Passphrase-Encrypted Full Backup (AES-256-GCM, PBKDF2)
                </h2>
                <p className="text-xs text-muted-foreground">
                  Exports all Postgres domain records encrypted with your export-time passphrase. Plain JSON exports of sensitive modules are permanently blocked. Requires step-up admin verification.
                </p>
              </div>
              <form onSubmit={(e) => void handleExportEncryptedBackup(e)} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1">
                    Backup Encryption Passphrase (min 8 chars)
                  </label>
                  <Input
                    type="password"
                    required
                    minLength={8}
                    value={backupExportPassphrase}
                    onChange={(e) => setBackupExportPassphrase(e.target.value)}
                    placeholder="Enter strong export passphrase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-foreground mb-1">
                    Step-Up Admin Password
                  </label>
                  <Input
                    type="password"
                    required
                    value={backupExportStepUp}
                    onChange={(e) => setBackupExportStepUp(e.target.value)}
                    placeholder="Re-enter admin password"
                  />
                </div>
                <Button type="submit" size="sm" disabled={exportingZip}>
                  <Download className="h-3.5 w-3.5" />
                  <span>{exportingZip ? 'Encrypting Export...' : 'Export Encrypted Backup'}</span>
                </Button>
              </form>
            </Card>

            <Card className="p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-foreground">
                  Preview &amp; Step-Up Import Restore
                </h2>
                <p className="text-xs text-muted-foreground">
                  Decrypts and previews record counts non-destructively before applying changes. Confirming restore requires your admin password (step-up).
                </p>
              </div>
              <div className="space-y-3">
                <input
                  ref={backupFileRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const text = await f.text();
                    setBackupImportRaw(text);
                    setBackupPreviewReport(null);
                    toast.info(`Loaded ${f.name}. Enter passphrase (if encrypted) and click Preview.`);
                  }}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => backupFileRef.current?.click()}>
                    Choose Backup JSON
                  </Button>
                  {backupImportRaw && (
                    <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
                      File ready ({Math.round(backupImportRaw.length / 1024)} KB)
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Input
                    type="password"
                    value={backupImportPassphrase}
                    onChange={(e) => setBackupImportPassphrase(e.target.value)}
                    placeholder="Backup decryption passphrase"
                  />
                  <select
                    value={backupRestoreStrategy}
                    onChange={(e) => setBackupRestoreStrategy(e.target.value as 'skip_existing' | 'update_existing')}
                    className="h-9 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  >
                    <option value="skip_existing">Skip Existing IDs</option>
                    <option value="update_existing">Overwrite Matching IDs</option>
                  </select>
                </div>
                <Button type="button" variant="outline" size="sm" disabled={!backupImportRaw || backupBusy} onClick={() => void handlePreviewServerBackup()}>
                  {backupBusy ? 'Analyzing...' : 'Preview Backup Diff'}
                </Button>
              </div>

              {backupPreviewReport && (
                <form onSubmit={(e) => void handleRestoreServerBackup(e)} className="border-t border-border pt-3 space-y-3">
                  <div className="rounded bg-muted/50 p-3 text-xs space-y-1">
                    <div className="font-semibold text-foreground">
                      Preview Summary ({backupPreviewReport.encrypted ? 'Encrypted' : 'Non-Sensitive'} · {backupPreviewReport.totals.totalProcessed} records):
                    </div>
                    <div className="font-mono">
                      +{backupPreviewReport.totals.adds} adds · ~{backupPreviewReport.totals.updates} updates · ={backupPreviewReport.totals.skips} skips
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input
                      type="password"
                      required
                      value={backupRestoreStepUp}
                      onChange={(e) => setBackupRestoreStepUp(e.target.value)}
                      placeholder="Step-up admin password to confirm restore"
                    />
                    <Button type="submit" size="sm" disabled={backupBusy}>
                      Confirm Restore
                    </Button>
                  </div>
                </form>
              )}
            </Card>
          </div>
          <ScheduledBackupPanel />
        </div>
      )}

      {/* ===================================================================
          PAGE 4: EMAIL AND ALERTS (/admin/email)
         =================================================================== */}
      {activeTab === 'admin-alerts' && (
        <div className="space-y-6">
          <NotificationRulesPanel />

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="p-5 space-y-4 lg:col-span-2">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    Email Provider &amp; Channel Configuration
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Resolution order: <code>database (app_settings)</code> → <code>environment variable</code> → <code>built-in default</code>. Secrets are encrypted with AES-256-GCM (<code>v1:iv:tag:ciphertext</code>) and shown masked only.
                  </p>
                </div>
                <SourceBadge source={settingsMap['alerts.provider']?.source} />
              </div>

              <form onSubmit={(e) => void handleSaveEmailAlerts(e)} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                      <span>Provider</span>
                      <SourceBadge source={settingsMap['alerts.provider']?.source} />
                    </label>
                    <select
                      value={provider}
                      onChange={(e) => setProvider(e.target.value as 'smtp' | 'resend')}
                      className="h-9 w-full rounded-md border border-input bg-background px-3 text-xs text-foreground"
                    >
                      <option value="smtp">SMTP (Gmail App Password / Custom Relay)</option>
                      <option value="resend">Resend HTTP API</option>
                    </select>
                  </div>

                  <div>
                    <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                      <span>Recipient List (comma-separated)</span>
                      <SourceBadge source={settingsMap['alerts.email_to']?.source} />
                    </label>
                    <Input
                      value={emailTo}
                      onChange={(e) => setEmailTo(e.target.value)}
                      placeholder="owner@example.com, ops@example.com"
                    />
                  </div>
                </div>

                {provider === 'smtp' ? (
                  <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-3">
                    <div className="text-xs font-bold text-foreground">SMTP Server Settings</div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                          <span>SMTP Host</span>
                          <SourceBadge source={settingsMap['alerts.smtp.host']?.source} />
                        </label>
                        <Input
                          value={smtpHost}
                          onChange={(e) => setSmtpHost(e.target.value)}
                          placeholder="smtp.gmail.com"
                        />
                      </div>
                      <div>
                        <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                          <span>Port</span>
                          <SourceBadge source={settingsMap['alerts.smtp.port']?.source} />
                        </label>
                        <Input
                          type="number"
                          value={smtpPort}
                          onChange={(e) => setSmtpPort(Number(e.target.value) || 587)}
                        />
                      </div>
                      <div>
                        <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                          <span>Security</span>
                          <SourceBadge source={settingsMap['alerts.smtp.security']?.source} />
                        </label>
                        <select
                          value={smtpSecurity}
                          onChange={(e) =>
                            setSmtpSecurity(e.target.value as 'tls' | 'starttls' | 'none')
                          }
                          className="h-9 w-full rounded-md border border-input bg-background px-3 text-xs text-foreground"
                        >
                          <option value="starttls">STARTTLS (Port 587)</option>
                          <option value="tls">Implicit TLS/SSL (Port 465)</option>
                          <option value="none">None (Plain)</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                          <span>SMTP Username</span>
                          <SourceBadge source={settingsMap['alerts.smtp.username']?.source} />
                        </label>
                        <Input
                          value={smtpUsername}
                          onChange={(e) => setSmtpUsername(e.target.value)}
                          placeholder="you@gmail.com"
                        />
                      </div>
                      <div>
                        <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                          <span>
                            SMTP Password ({settingsMap['alerts.smtp.password']?.masked || 'not set'})
                          </span>
                          <SourceBadge source={settingsMap['alerts.smtp.password']?.source} />
                        </label>
                        <Input
                          type="password"
                          value={smtpPasswordInput}
                          onChange={(e) => setSmtpPasswordInput(e.target.value)}
                          placeholder="Write-only: enter new password to replace..."
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-3">
                    <div className="text-xs font-bold text-foreground">Resend API Settings</div>
                    <div>
                      <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                        <span>
                          Resend API Key ({settingsMap['alerts.resend.api_key']?.masked || 'not set'})
                        </span>
                        <SourceBadge source={settingsMap['alerts.resend.api_key']?.source} />
                      </label>
                      <Input
                        type="password"
                        value={resendApiKeyInput}
                        onChange={(e) => setResendApiKeyInput(e.target.value)}
                        placeholder="Write-only: re_... (leave blank to keep current)"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                      <span>From Name</span>
                      <SourceBadge source={settingsMap['alerts.from_name']?.source} />
                    </label>
                    <Input
                      value={fromName}
                      onChange={(e) => setFromName(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                      <span>From Address</span>
                      <SourceBadge source={settingsMap['alerts.email_from']?.source} />
                    </label>
                    <Input
                      value={emailFrom}
                      onChange={(e) => setEmailFrom(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                      <span>Reply-To (optional)</span>
                      <SourceBadge source={settingsMap['alerts.reply_to']?.source} />
                    </label>
                    <Input
                      value={replyTo}
                      onChange={(e) => setReplyTo(e.target.value)}
                      placeholder="reply@example.com"
                    />
                  </div>
                </div>

                {/* Delivery Channels: Email (on by default), Telegram (off by default), Web Push (off by default) */}
                <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-3">
                  <div className="text-xs font-bold text-foreground">Notification Channels</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <label className="flex items-center gap-2 rounded-md border border-border bg-background p-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={emailChannelEnabled}
                        onChange={(e) => setEmailChannelEnabled(e.target.checked)}
                      />
                      <span className="font-semibold text-foreground">Email (On by default)</span>
                    </label>
                    <label className="flex items-center gap-2 rounded-md border border-border bg-background p-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={telegramChannelEnabled}
                        onChange={(e) => setTelegramChannelEnabled(e.target.checked)}
                      />
                      <span className="font-semibold text-foreground">Telegram Adapter (Off by default)</span>
                    </label>
                    <label className="flex items-center gap-2 rounded-md border border-border bg-background p-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={webPushChannelEnabled}
                        onChange={(e) => setWebPushChannelEnabled(e.target.checked)}
                      />
                      <span className="font-semibold text-foreground">Web Push (Off by default)</span>
                    </label>
                  </div>

                  {telegramChannelEnabled && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                      <div>
                        <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                          <span>
                            Telegram Bot Token ({settingsMap['alerts.telegram.bot_token']?.masked || 'not set'})
                          </span>
                          <SourceBadge source={settingsMap['alerts.telegram.bot_token']?.source} />
                        </label>
                        <Input
                          type="password"
                          value={telegramBotTokenInput}
                          onChange={(e) => setTelegramBotTokenInput(e.target.value)}
                          placeholder="Write-only: 123456:ABC-DEF..."
                        />
                      </div>
                      <div>
                        <label className="flex items-center justify-between text-xs font-medium text-foreground mb-1">
                          <span>Telegram Chat ID</span>
                          <SourceBadge source={settingsMap['alerts.telegram.chat_id']?.source} />
                        </label>
                        <Input
                          value={telegramChatId}
                          onChange={(e) => setTelegramChatId(e.target.value)}
                          placeholder="-1001234567890"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Quiet Hours, Timezone & Daily Digest Time */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-foreground mb-1">
                      Timezone
                    </label>
                    <Input
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      placeholder="Asia/Kolkata"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-foreground mb-1">
                      Daily Digest Time
                    </label>
                    <Input
                      type="time"
                      value={dailyDigestTime}
                      onChange={(e) => setDailyDigestTime(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-foreground mb-1">
                      Quiet Hours Start
                    </label>
                    <Input
                      type="time"
                      value={quietHoursStart}
                      onChange={(e) => setQuietHoursStart(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-foreground mb-1">
                      Quiet Hours End
                    </label>
                    <Input
                      type="time"
                      value={quietHoursEnd}
                      onChange={(e) => setQuietHoursEnd(e.target.value)}
                    />
                  </div>
                </div>

                {/* Alert Rules & Lead Times */}
                <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2.5">
                  <div className="text-xs font-bold text-foreground">
                    Alert Rules &amp; Lead Times (Days Before Due/Expiry)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                    {(
                      [
                        ['certificateExpiry', 'Certificate Expiry (30, 14, 7, 1d)', true],
                        ['domainExpiry', 'Domain Expiry (60, 30, 7d)', true],
                        ['documentExpiry', 'Document Expiry (90, 30, 7d)', true],
                        ['warrantyExpiry', 'Warranty Expiry (60, 30d)', true],
                        ['subscriptionRenewal', 'Subscription Renewal (7, 1d)', true],
                        ['creditCardDue', 'Credit Card Due Date (5, 1d)', true],
                        ['maintenanceDue', 'Home Maintenance Due', true],
                        ['drTestOverdue', 'DR Test Overdue', true],
                        ['appointmentReminders', 'Appointment Reminders', true],
                        ['lowStock', 'Low Stock (Kitchen & Inventory)', false],
                        ['shoppingReminders', 'Shopping List Reminders', false],
                      ] as const
                    ).map(([ruleKey, label, hasLead]) => {
                      const entry = alertRules[ruleKey] as {
                        enabled: boolean;
                        leadDays?: number[];
                      };
                      return (
                        <div
                          key={ruleKey}
                          className="rounded-md border border-border bg-background p-2.5 flex items-center justify-between gap-2"
                        >
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(entry?.enabled)}
                              onChange={(e) =>
                                setAlertRules((prev) => ({
                                  ...prev,
                                  [ruleKey]: { ...prev[ruleKey], enabled: e.target.checked },
                                }))
                              }
                            />
                            <span className="font-medium text-foreground">{label}</span>
                          </label>
                          {hasLead && (
                            <input
                              type="text"
                              value={(entry?.leadDays || []).join(', ')}
                              onChange={(e) => {
                                const nums = e.target.value
                                  .split(',')
                                  .map((s) => Number(s.trim()))
                                  .filter((n) => Number.isFinite(n) && n >= 0);
                                setAlertRules((prev) => ({
                                  ...prev,
                                  [ruleKey]: { ...prev[ruleKey], leadDays: nums },
                                }));
                              }}
                              className="w-28 rounded border border-input bg-muted/40 px-2 py-1 font-mono text-[11px] text-right text-foreground"
                              title="Comma-separated lead days"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <Button type="submit" disabled={savingAlerts}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{savingAlerts ? 'Encrypting & Saving...' : 'Save Email & Alert Settings'}</span>
                </Button>
              </form>
            </Card>

            {/* Right column: Built-in Gmail App Password Guide & Send Test Email */}
            <div className="space-y-6">
              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-bold text-foreground">
                  How to Create a Gmail App Password
                </h2>
                <p className="text-xs text-muted-foreground">
                  Google requires <strong>2-Step Verification</strong> enabled on your Google Account before creating an App Password:
                </p>
                <ol className="list-decimal list-inside space-y-1.5 text-xs text-muted-foreground">
                  <li>
                    Open your <strong className="text-foreground">Google Account → Security</strong> settings.
                  </li>
                  <li>
                    Under &ldquo;How you sign in to Google&rdquo;, verify <strong className="text-foreground">2-Step Verification</strong> is ON.
                  </li>
                  <li>
                    Search for or select <strong className="text-foreground">App passwords</strong>.
                  </li>
                  <li>
                    Enter an app name (e.g. <code>Personal-Record Hub</code>) and click <strong className="text-foreground">Create</strong>.
                  </li>
                  <li>
                    Copy the 16-character password (without spaces) into <strong className="text-foreground">SMTP Password</strong> using host <code>smtp.gmail.com</code>, port <code>587</code> (<code>STARTTLS</code>) or <code>465</code> (<code>TLS</code>).
                  </li>
                </ol>
              </Card>

              <Card className="p-5 space-y-3">
                <h2 className="text-sm font-bold text-foreground">Send Test Email</h2>
                <p className="text-xs text-muted-foreground">
                  Dispatches an immediate verification message through the active provider and logs to <code>notifications_outbox</code>.
                </p>
                <form onSubmit={(e) => void handleSendTestEmail(e)} className="space-y-2.5">
                  <Input
                    type="email"
                    value={testEmailRecipient}
                    onChange={(e) => setTestEmailRecipient(e.target.value)}
                    placeholder={emailTo.split(',')[0]?.trim() || 'recipient@example.com'}
                  />
                  <Button type="submit" size="sm" disabled={sendingTestEmail} className="w-full">
                    <MailCheck className="h-3.5 w-3.5" />
                    <span>{sendingTestEmail ? 'Sending Test Email...' : 'Send Test Email'}</span>
                  </Button>
                </form>
                {testEmailFeedback && (
                  <div
                    className={cn(
                      'rounded-md border p-2.5 text-xs',
                      testEmailFeedback.ok
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
                    )}
                  >
                    {testEmailFeedback.message}
                  </div>
                )}
              </Card>

              <Card className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-foreground">
                    Outbox Queue (<code>notifications_outbox</code>)
                  </h2>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const res = await apiFetch('/api/admin/overview', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ action: 'run-outbox-worker' }),
                      });
                      if (res.ok) {
                        toast.success('Outbox worker processed pending items.');
                        await refreshAdminData();
                      }
                    }}
                  >
                    Retry Outbox
                  </Button>
                </div>
                {outboxItems.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Outbox queue is empty.</p>
                ) : (
                  <div className="divide-y divide-border text-xs max-h-56 overflow-y-auto">
                    {outboxItems.slice(0, 8).map((item) => (
                      <div key={item.id} className="py-2 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-foreground">{item.recipient}</span>
                          <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-muted">
                            {item.status} (#{item.attempts})
                          </span>
                        </div>
                        {item.last_error && (
                          <div className="text-[11px] text-rose-500">{item.last_error}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================
          PAGE 3: SECURITY (/admin/security)
         =================================================================== */}
      {activeTab === 'admin-security' && (
        <div className="space-y-6">
          {/* Level 2 Unlock Code & Site Password Hint (Step-Up Required) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-4 border-primary/30">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    Level 2 Sensitive Module Unlock Code (Postgres Hash)
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Required for Vault, Secure Notes &amp; Numbers, Documents, Secrets Scanner, and any module marked sensitive. Re-prompts after 5 minutes idle. Separate from Site Password &amp; Admin Password.
                  </p>
                </div>
                <span
                  className={cn(
                    'rounded px-2 py-0.5 font-mono text-[10px] uppercase shrink-0',
                    sensitiveUnlockConfigured
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                  )}
                >
                  {sensitiveUnlockConfigured ? 'Configured in DB' : 'Not Set'}
                </span>
              </div>
              <form onSubmit={(e) => void handleSaveSensitiveUnlockCode(e)} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  type="password"
                  required
                  minLength={4}
                  value={newUnlockCode}
                  onChange={(e) => setNewUnlockCode(e.target.value)}
                  placeholder="New Level 2 unlock code (min 4 chars)"
                />
                <Input
                  type="password"
                  required
                  minLength={4}
                  value={confirmUnlockCode}
                  onChange={(e) => setConfirmUnlockCode(e.target.value)}
                  placeholder="Confirm new unlock code"
                />
                <Input
                  type="password"
                  required
                  value={unlockStepUpPassword}
                  onChange={(e) => setUnlockStepUpPassword(e.target.value)}
                  placeholder="Step-up admin password (required)"
                />
                <Button type="submit" size="sm" disabled={savingUnlockCode}>
                  {savingUnlockCode ? 'Saving Hash...' : 'Set Level 2 Unlock Code'}
                </Button>
              </form>
            </Card>

          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    Subnet Lockout Policy &amp; Prefix Rules
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Read-only CIDR prefix lengths: <strong><code>/24</code> for IPv4</strong> and <strong><code>/64</code> for IPv6</strong>. Strike count doubles lockout duration up to 7 days (168 hours).
                  </p>
                </div>
                <SourceBadge source={settingsMap['security.max_login_attempts']?.source} />
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await apiFetch('/api/admin/security', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      action: 'update-config',
                      maxLoginAttempts: policyAttempts,
                      failureWindowMinutes: policyWindowMin,
                      lockoutHours: policyLockHours,
                      sessionLifetimeHours: policySessionHours,
                      idleLockMinutes: policyIdleLockMinutes,
                    }),
                  });
                  if (res.ok) {
                    toast.success('Updated lock & idle auto-lock policy in app_settings.');
                    await Promise.all([refreshAdminData(), refreshAuthSession()]);
                  } else {
                    const d = await res.json().catch(() => ({}));
                    toast.error(d.error || 'Elevation required to update security policy.');
                  }
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                  <div>
                    <label className="block font-medium text-foreground mb-1">
                      Max Attempts
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={policyAttempts}
                      onChange={(e) => setPolicyAttempts(Number(e.target.value) || 3)}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-foreground mb-1">
                      Window (min)
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={1440}
                      value={policyWindowMin}
                      onChange={(e) => setPolicyWindowMin(Number(e.target.value) || 60)}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-foreground mb-1">
                      Base Lock (hrs)
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={168}
                      value={policyLockHours}
                      onChange={(e) => setPolicyLockHours(Number(e.target.value) || 24)}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-foreground mb-1">
                      Session (hrs)
                    </label>
                    <Input
                      type="number"
                      min={1}
                      max={720}
                      value={policySessionHours}
                      onChange={(e) => setPolicySessionHours(Number(e.target.value) || 12)}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-foreground mb-1">
                      Idle Auto-Lock (min, 0=off)
                    </label>
                    <Input
                      type="number"
                      min={0}
                      max={1440}
                      value={policyIdleLockMinutes}
                      onChange={(e) => setPolicyIdleLockMinutes(Math.max(0, Number(e.target.value) || 0))}
                    />
                  </div>
                </div>
                <Button type="submit" size="sm">
                  Save Lock Policy
                </Button>
              </form>
            </Card>

            <Card className="p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-foreground">
                  Explicit Gate Exceptions (4 Toggles)
                </h2>
                <p className="text-xs text-muted-foreground">
                  Stored in <code>app_settings</code>. Default OFF except <code>/api/cron/*</code>.
                </p>
              </div>

              <div className="divide-y divide-border text-xs">
                {[
                  {
                    key: 'cronExceptionEnabled' as const,
                    settingKey: 'security.exception_cron_enabled',
                    label: '/api/cron/* (CRON_SECRET Bearer Header)',
                    desc: 'Daily alert scan & outbox dispatch',
                    enabled: secData?.config.cronExceptionEnabled ?? true,
                  },
                  {
                    key: 'ingestExceptionEnabled' as const,
                    settingKey: 'security.exception_ingest_enabled',
                    label: '/api/ingest/* (Hashed Per-Device Tokens)',
                    desc: 'DR readiness webhook & homelab heartbeat',
                    enabled: secData?.config.ingestExceptionEnabled ?? false,
                  },
                  {
                    key: 'publicBookingExceptionEnabled' as const,
                    settingKey: 'security.exception_booking_enabled',
                    label: '/book/<slug> (Rate Limited + Turnstile/hCaptcha)',
                    desc: 'Public appointment booking slot page',
                    enabled: secData?.config.publicBookingExceptionEnabled ?? false,
                  },
                  {
                    key: 'icsFeedExceptionEnabled' as const,
                    settingKey: 'security.exception_ics_feed_enabled',
                    label: '/api/calendar/feed/<token>.ics (256-bit Hashed Token)',
                    desc: 'Titles & dates only · zero amounts, numbers, or Level 2 sensitive modules · 404 on error',
                    enabled: secData?.config.icsFeedExceptionEnabled ?? false,
                  },
                ].map((item) => (
                  <div key={item.key} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-foreground">{item.label}</span>
                        <SourceBadge source={settingsMap[item.settingKey]?.source} />
                      </div>
                      <div className="text-muted-foreground">{item.desc}</div>
                    </div>
                    <Button
                      size="sm"
                      variant={item.enabled ? 'default' : 'outline'}
                      onClick={async () => {
                        const res = await apiFetch('/api/admin/security', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            action: 'update-config',
                            [item.key]: !item.enabled,
                          }),
                        });
                        if (res.ok) {
                          toast.success(`Updated ${item.label}`);
                          await refreshAdminData();
                        }
                      }}
                    >
                      {item.enabled ? 'Enabled' : 'Disabled'}
                    </Button>
                  </div>
                ))}
              </div>

              {/* Optional ICS Subscription Feed Token Controls */}
              <div className="rounded-lg border border-border bg-muted/30 p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-foreground">
                      ICS Subscription Feed Token (256-bit SHA-256 Hashed)
                    </div>
                    <div className="text-muted-foreground">
                      {secData?.icsFeedToken
                        ? `Active prefix: ${secData.icsFeedToken.tokenPrefix}… · Last used: ${secData.icsFeedToken.lastUsedAt || 'Never'}`
                        : 'No active feed token minted.'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={icsFeedBusy}
                      onClick={async () => {
                        setIcsFeedBusy(true);
                        try {
                          const res = await apiFetch('/api/admin/security', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ action: 'rotate-ics-feed-token' }),
                          });
                          if (res.ok) {
                            const data = (await res.json()) as { feedPath?: string };
                            const fullUrl =
                              typeof window !== 'undefined' && data.feedPath
                                ? `${window.location.origin}${data.feedPath}`
                                : data.feedPath || '';
                            setNewIcsFeedUrlOnce(fullUrl);
                            toast.success('Minted new 256-bit ICS feed token (shown once below).');
                            await refreshAdminData();
                          }
                        } finally {
                          setIcsFeedBusy(false);
                        }
                      }}
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>{secData?.icsFeedToken ? 'Rotate Token' : 'Generate Token'}</span>
                    </Button>
                    {secData?.icsFeedToken && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={icsFeedBusy}
                        onClick={async () => {
                          setIcsFeedBusy(true);
                          try {
                            const res = await apiFetch('/api/admin/security', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'revoke-ics-feed-token' }),
                            });
                            if (res.ok) {
                              setNewIcsFeedUrlOnce(null);
                              toast.success('Revoked ICS feed token and disabled feed exception.');
                              await refreshAdminData();
                            }
                          } finally {
                            setIcsFeedBusy(false);
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Revoke</span>
                      </Button>
                    )}
                  </div>
                </div>

                {newIcsFeedUrlOnce && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-1.5">
                    <div className="font-semibold text-amber-800 dark:text-amber-300">
                      Copy this subscription URL now — it will never be shown again:
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 break-all rounded bg-background px-2 py-1 font-mono text-[11px] text-foreground">
                        {newIcsFeedUrlOnce}
                      </code>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          void navigator.clipboard?.writeText(newIcsFeedUrlOnce);
                          toast.success('Copied ICS subscription feed URL');
                        }}
                      >
                        Copy
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* Allowlist CRUD & Active Blocks */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-foreground">
                  Allowlist CRUD (<code>ip_allowlist</code>)
                </h2>
                <p className="text-xs text-muted-foreground">
                  Allowlisted ranges bypass subnet lockouts while still requiring the gate password.
                </p>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newAllowSubnet.trim()) return;
                  const res = await apiFetch('/api/admin/security', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      action: 'add-allowlist',
                      subnet: newAllowSubnet.trim(),
                      label: newAllowLabel.trim() || 'Trusted network',
                    }),
                  });
                  if (res.ok) {
                    setNewAllowSubnet('');
                    setNewAllowLabel('');
                    toast.success('Added subnet to ip_allowlist');
                    await refreshAdminData();
                  } else {
                    toast.error('Invalid CIDR subnet (use e.g. 203.0.113.0/24)');
                  }
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <Input
                  value={newAllowSubnet}
                  onChange={(e) => setNewAllowSubnet(e.target.value)}
                  placeholder="CIDR (e.g. 203.0.113.0/24)"
                />
                <Input
                  value={newAllowLabel}
                  onChange={(e) => setNewAllowLabel(e.target.value)}
                  placeholder="Label (e.g. Home Fiber)"
                />
                <Button type="submit" size="sm">
                  Add
                </Button>
              </form>

              <div className="divide-y divide-border text-xs">
                {(secData?.ipAllowlist ?? []).map((row) => (
                  <div key={row.subnet} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-foreground">{row.subnet}</span>
                      {row.label && (
                        <span className="ml-2 text-muted-foreground">({row.label})</span>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await apiFetch('/api/admin/security', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            action: 'remove-allowlist',
                            subnet: row.subnet,
                          }),
                        });
                        toast.success(`Removed ${row.subnet}`);
                        await refreshAdminData();
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-foreground">
                  Active Subnet Blocks (<code>ip_blocks</code>) &amp; Unlock (Step-Up)
                </h2>
                <p className="text-xs text-muted-foreground">
                  Releasing a <code>/24</code> or <code>/64</code> block requires re-entering your admin password.
                </p>
              </div>

              <Input
                type="password"
                value={subnetStepUpPassword}
                onChange={(e) => setSubnetStepUpPassword(e.target.value)}
                placeholder="Step-up admin password before clicking Unlock"
              />

              {(secData?.ipBlocks ?? []).length === 0 ? (
                <p className="text-xs text-muted-foreground">No blocked subnets in ip_blocks.</p>
              ) : (
                <div className="divide-y divide-border text-xs">
                  {(secData?.ipBlocks ?? []).map((b) => (
                    <div key={b.subnet} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-foreground">{b.subnet}</span>
                        <span className="ml-2 text-muted-foreground">
                          strikes: {b.strike_count} · {b.released_at ? 'released' : 'LOCKED'}
                        </span>
                      </div>
                      {!b.released_at && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            if (!subnetStepUpPassword) {
                              toast.error('Enter your step-up admin password first.');
                              return;
                            }
                            const res = await apiFetch('/api/admin/security', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                action: 'unlock-subnet',
                                subnet: b.subnet,
                                stepUpPassword: subnetStepUpPassword,
                              }),
                            });
                            if (res.ok) {
                              setSubnetStepUpPassword('');
                              toast.success(`Unlocked ${b.subnet}`);
                              await refreshAdminData();
                            } else {
                              const d = (await res.json().catch(() => ({}))) as { error?: string };
                              toast.error(d.error || 'Step-up verification failed.');
                            }
                          }}
                        >
                          Unlock
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="border-t border-border pt-3 space-y-2">
                <div className="text-xs font-semibold text-foreground">
                  Issue Hashed Ingest Device Token (<code>/api/ingest/*</code>)
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const res = await apiFetch('/api/admin/security', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        action: 'create-device-token',
                        label: newDeviceLabel.trim() || 'Homelab Node',
                        endpoint: newDeviceEndpoint,
                      }),
                    });
                    const data = (await res.json()) as { plaintextToken?: string };
                    if (res.ok && data.plaintextToken) {
                      setCreatedDeviceToken(data.plaintextToken);
                      setNewDeviceLabel('');
                      toast.success('Device token generated (copy now; stored as scrypt hash)');
                      await refreshAdminData();
                    }
                  }}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <Input
                    value={newDeviceLabel}
                    onChange={(e) => setNewDeviceLabel(e.target.value)}
                    placeholder="Device label (e.g. pve-node-01)"
                  />
                  <select
                    value={newDeviceEndpoint}
                    onChange={(e) =>
                      setNewDeviceEndpoint(
                        e.target.value as 'homelab-heartbeat' | 'dr-readiness' | 'all',
                      )
                    }
                    className="h-9 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  >
                    <option value="homelab-heartbeat">homelab-heartbeat</option>
                    <option value="dr-readiness">dr-readiness</option>
                    <option value="all">all ingest endpoints</option>
                  </select>
                  <Button type="submit" size="sm">
                    Create Token
                  </Button>
                </form>
                {createdDeviceToken && (
                  <div className="rounded-md bg-emerald-500/10 border border-emerald-500/30 p-2.5 text-xs font-mono break-all">
                    New token (shown once): <strong>{createdDeviceToken}</strong>
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* Sessions List with Revoke & Sign Out Everywhere + Recent Attempts Table */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    Sessions (<code>sessions</code>)
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Revoke individual sessions or sign out everywhere immediately.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const res = await apiFetch('/api/admin/security', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'revoke-all-sessions' }),
                    });
                    if (res.ok) {
                      toast.success('Signed out all active sessions across all devices.');
                      await refreshAdminData();
                    }
                  }}
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out Everywhere</span>
                </Button>
              </div>

              <div className="divide-y divide-border text-xs max-h-64 overflow-y-auto">
                {(secData?.activeSessions ?? []).map((sess) => {
                  const isRevoked = Boolean(sess.revoked_at);
                  const isCurrent = sess.id === secData?.currentSessionId;
                  return (
                    <div key={sess.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-mono font-semibold text-foreground flex flex-wrap items-center gap-1.5">
                          <span>{sess.device_label || sess.id.slice(0, 8)}</span>
                          {sess.is_admin && (
                            <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-700 dark:text-violet-300">
                              is_admin
                            </span>
                          )}
                          {isCurrent && (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                              current
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          IP: {sess.ip || 'local'} · Last seen:{' '}
                          {new Date(sess.last_seen_at || sess.created_at).toLocaleString('en-IN')} · Created:{' '}
                          {new Date(sess.created_at).toLocaleString('en-IN')}
                        </div>
                      </div>
                      {isRevoked ? (
                        <span className="font-mono text-[11px] text-muted-foreground">Revoked</span>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await apiFetch('/api/admin/security', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                action: 'revoke-session',
                                sessionId: sess.id,
                              }),
                            });
                            toast.success(`Revoked session ${sess.id.slice(0, 8)}`);
                            await refreshAdminData();
                          }}
                        >
                          Revoke
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <div>
                <h2 className="text-base font-bold text-foreground">
                  Recent Authentication Attempts (<code>auth_attempts</code>)
                </h2>
                <p className="text-xs text-muted-foreground">
                  Both site gate and 15-minute admin elevation attempts are recorded by subnet.
                </p>
              </div>

              <div className="divide-y divide-border text-xs max-h-64 overflow-y-auto">
                {(secData?.recentAttempts ?? []).length === 0 ? (
                  <p className="text-xs text-muted-foreground py-4">No auth attempts recorded.</p>
                ) : (
                  (secData?.recentAttempts ?? []).map((att) => (
                    <div key={att.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span
                          className={cn(
                            'inline-block rounded px-1.5 py-0.5 font-mono text-[10px] uppercase mr-2',
                            att.success
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                          )}
                        >
                          {att.success ? 'PASS' : 'FAIL'} ({att.scope})
                        </span>
                        <span className="font-mono text-foreground">{att.subnet}</span>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {new Date(att.created_at).toLocaleString('en-IN')}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* ===================================================================
          PAGE 4: MODULES (/admin/modules)
         =================================================================== */}
      {activeTab === 'admin-modules' && (
        <div className="space-y-4">
          <FeatureFlagsPanel />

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
                    <th className="px-3 py-3 font-semibold">Order</th>
                    <th className="px-3 py-3 font-semibold">Module</th>
                    <th className="px-3 py-3 font-semibold">Move Group</th>
                    <th className="px-3 py-3 font-semibold">Pin to Home</th>
                    <th className="px-3 py-3 font-semibold">Sensitive (Vault Lock)</th>
                    <th className="px-3 py-3 font-semibold text-right">Enabled</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredModules.map((mod) => {
                    const Icon = mod.icon;
                    const eff = getEffectiveModuleEntry(mod);
                    return (
                      <tr key={mod.id} className="hover:bg-muted/30">
                        <td className="px-3 py-3 font-mono text-muted-foreground">
                          <div className="flex items-center gap-1">
                            <span>{eff.order}</span>
                            <button
                              type="button"
                              title="Move up"
                              onClick={() =>
                                void handleUpdateModuleOverride(mod.id, mod.title, {
                                  order: Math.max(1, eff.order - 1),
                                })
                              }
                              className="rounded p-1 hover:bg-muted cursor-pointer"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              title="Move down"
                              onClick={() =>
                                void handleUpdateModuleOverride(mod.id, mod.title, {
                                  order: eff.order + 1,
                                })
                              }
                              className="rounded p-1 hover:bg-muted cursor-pointer"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                        <td className="px-3 py-3">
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
                                {eff.sensitive && (
                                  <Lock
                                    className="h-3 w-3 text-violet-500"
                                    aria-label="Sensitive / PIN-protectable"
                                  />
                                )}
                              </div>
                              <div className="font-mono text-[11px] text-muted-foreground">
                                {mod.route}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <select
                            value={eff.group}
                            onChange={(e) =>
                              void handleUpdateModuleOverride(mod.id, mod.title, {
                                group: e.target.value as TargetGroupId,
                              })
                            }
                            className="h-8 rounded border border-input bg-background px-2 text-xs text-foreground"
                          >
                            {TARGET_GROUPS.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.section.toUpperCase()} / {g.title} ({ TARGET_GROUPS_BY_ID[g.id]?.slug })
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateModuleOverride(mod.id, mod.title, {
                                pinned: !eff.pinned,
                              })
                            }
                            className={cn(
                              'inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium cursor-pointer',
                              eff.pinned
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-muted text-muted-foreground',
                            )}
                          >
                            <Pin className="h-3 w-3" />
                            <span>{eff.pinned ? 'Pinned' : 'Pin'}</span>
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            disabled={DEFAULT_SENSITIVE_MODULE_IDS.has(mod.id)}
                            onClick={() =>
                              void handleUpdateModuleOverride(mod.id, mod.title, {
                                sensitive: !eff.sensitive,
                              })
                            }
                            className={cn(
                              'inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium',
                              DEFAULT_SENSITIVE_MODULE_IDS.has(mod.id)
                                ? 'cursor-not-allowed opacity-80 bg-violet-500/15 text-violet-700 dark:text-violet-300'
                                : cn(
                                    'cursor-pointer',
                                    eff.sensitive
                                      ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                                      : 'bg-muted text-muted-foreground',
                                  ),
                            )}
                          >
                            <Lock className="h-3 w-3" />
                            <span>
                              {DEFAULT_SENSITIVE_MODULE_IDS.has(mod.id)
                                ? 'Core L2 Locked'
                                : eff.sensitive
                                  ? 'Sensitive (L2)'
                                  : 'Standard (L1)'}
                            </span>
                          </button>
                        </td>
                        <td className="px-3 py-3 text-right">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={eff.enabled}
                            onClick={() =>
                              void handleUpdateModuleOverride(mod.id, mod.title, {
                                enabled: !eff.enabled,
                              })
                            }
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer',
                              eff.enabled
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                : 'bg-muted text-muted-foreground',
                            )}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{eff.enabled ? 'Enabled' : 'Hidden'}</span>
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
          PAGE 7: DATA & DANGER ZONE (/admin/data)
         =================================================================== */}
      {activeTab === 'admin-data' && (
        <div className="space-y-6">
          <DataQualityPanel />

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Trash2 className="h-5 w-5 text-amber-500" />
                <h2 className="text-sm font-bold text-foreground">
                  Purge Archived Trash Older Than N Days (Step-Up)
                </h2>
              </div>
              <p className="text-xs text-muted-foreground">
                Hard-deletes soft-deleted rows (<code>archived_at IS NOT NULL</code>) older than the threshold. Requires admin step-up verification.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={0}
                    max={3650}
                    value={purgeDays}
                    onChange={(e) => setPurgeDays(Number(e.target.value) || 0)}
                    className="w-24"
                  />
                  <span className="text-xs text-muted-foreground">days</span>
                </div>
                <Input
                  type="password"
                  value={purgeStepUpPassword}
                  onChange={(e) => setPurgeStepUpPassword(e.target.value)}
                  placeholder="Step-up admin password"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handlePurgeTrash()}
                  disabled={purgingTrash}
                >
                  {purgingTrash ? 'Purging...' : 'Purge Trash'}
                </Button>
              </div>
            </Card>

            <Card className="p-5 space-y-3 border-rose-500/40 bg-rose-500/5">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-5 w-5 text-rose-500" />
                <h2 className="text-sm font-bold text-rose-700 dark:text-rose-300">
                  Danger Zone · Delete All Domain Data (Step-Up)
                </h2>
              </div>
              <p className="text-xs text-muted-foreground">
                Irreversibly wipes all Postgres domain tables and outbox queue. Export an encrypted backup in{' '}
                <Link to="/admin/backup" className="text-primary font-medium hover:underline">
                  Admin → Backup &amp; Restore
                </Link>{' '}
                first.
              </p>
              <form onSubmit={(e) => void handleDeleteAllData(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Input
                  value={deleteAllConfirmText}
                  onChange={(e) => setDeleteAllConfirmText(e.target.value)}
                  placeholder='Type "DELETE ALL DATA"'
                />
                <Input
                  type="password"
                  required
                  value={deleteAllStepUpPassword}
                  onChange={(e) => setDeleteAllStepUpPassword(e.target.value)}
                  placeholder="Step-up admin password"
                />
                <Button type="submit" size="sm" variant="destructive" disabled={deletingAllData}>
                  {deletingAllData ? 'Deleting...' : 'Delete All Data'}
                </Button>
              </form>
            </Card>
          </div>

          <RecordHistoryAdminCard />

          {/* Database Stats & Migration Status */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-bold text-foreground">
                Postgres Table Statistics ({tableStats.length} domain tables)
              </h2>
              <div className="divide-y divide-border text-xs max-h-72 overflow-y-auto">
                {tableStats.map((t) => (
                  <div key={t.table} className="py-2 flex items-center justify-between">
                    <span className="font-mono text-muted-foreground">{t.table}</span>
                    <div className="font-mono">
                      <span className="font-semibold text-foreground">{t.activeCount} rows</span>
                      {t.trashCount > 0 && (
                        <span className="ml-2 text-rose-500">({t.trashCount} archived)</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-bold text-foreground">
                Migration Status (<code>schema_migrations</code>)
              </h2>
              <div className="divide-y divide-border text-xs max-h-72 overflow-y-auto">
                {migrations.map((m) => (
                  <div key={m.version} className="py-2 flex items-center justify-between">
                    <span className="font-mono font-semibold text-foreground">{m.version}</span>
                    <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                      Applied {new Date(m.applied_at).toLocaleDateString('en-IN')}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* ===================================================================
          PAGE 8: AUDIT LOG (/admin/audit)
         =================================================================== */}
      {activeTab === 'admin-audit' && (
        <div className="space-y-4">
          <Card className="p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void refreshAdminData();
              }}
              className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Access Level
                </label>
                <select
                  value={auditLevelFilter}
                  onChange={(e) => setAuditLevelFilter(e.target.value as 'all' | 'level2' | 'level3')}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                >
                  <option value="all">All Events</option>
                  <option value="level2">Level 2 (Sensitive)</option>
                  <option value="level3">Level 3 (Admin / Security)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Filter by Actor
                </label>
                <Input
                  value={auditActorFilter}
                  onChange={(e) => setAuditActorFilter(e.target.value)}
                  placeholder="admin, cron, owner..."
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Filter by Action
                </label>
                <Input
                  value={auditActionFilter}
                  onChange={(e) => setAuditActionFilter(e.target.value)}
                  placeholder="settings, auth, data..."
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  From Date
                </label>
                <Input
                  type="date"
                  value={auditDateFrom}
                  onChange={(e) => setAuditDateFrom(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  To Date
                </label>
                <Input
                  type="date"
                  value={auditDateTo}
                  onChange={(e) => setAuditDateTo(e.target.value)}
                />
              </div>
              <div className="flex items-center gap-2">
                <Button type="submit" size="sm">
                  Apply Filter
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleExportAuditCsv}
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV</span>
                </Button>
              </div>
            </form>
          </Card>

          <Card className="overflow-hidden">
            {dbAuditLogs.length === 0 && localAuditEntries.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">
                No audit events match the selected filter.
              </div>
            ) : (
              <div className="divide-y divide-border text-xs">
                {dbAuditLogs
                  .filter((entry) => {
                    if (auditLevelFilter === 'level2') return entry.action.startsWith('level2.');
                    if (auditLevelFilter === 'level3') {
                      return (
                        entry.actor === 'admin' ||
                        entry.action.startsWith('admin.') ||
                        entry.action.startsWith('auth.admin') ||
                        entry.action.startsWith('security.') ||
                        entry.action.startsWith('data.') ||
                        entry.action.startsWith('settings.') ||
                        entry.action.startsWith('alerts.')
                      );
                    }
                    return true;
                  })
                  .map((entry) => (
                  <div
                    key={`db-${entry.id}`}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-primary">
                          {entry.actor}
                        </span>
                        <span className="font-mono font-semibold text-foreground">
                          {entry.action}
                        </span>
                        {entry.target && (
                          <span className="font-mono text-muted-foreground">
                            → {entry.target}
                          </span>
                        )}
                      </div>
                      {entry.meta && Object.keys(entry.meta).length > 0 && (
                        <div className="font-mono text-[11px] text-muted-foreground">
                          meta: {JSON.stringify(entry.meta)}
                        </div>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground shrink-0">
                      {entry.ip ? `${entry.ip} · ` : ''}
                      {new Date(entry.created_at).toLocaleString('en-IN')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ===================================================================
          PAGE 7: REFERENCE DATA (/admin/reference-data)
         =================================================================== */}
      {activeTab === 'admin-reference-data' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['taxSlabs', '1. Indian Income Tax Slabs (FY 2026-27)'],
                  ['cessAndRebate', '2. Cess & Section 87A Rebate'],
                  ['gstRates', '3. GST Rate List & SAC Codes'],
                  ['cloudPricing', '4. IaC Cloud Price Table'],
                  ['patternLibraries', '5. Scanner Pattern Libraries'],
                  ['relocationReferenceTables', '6. Relocation India Reference Tables'],
                ] as const
              ).map(([secId, label]) => (
                <button
                  key={secId}
                  type="button"
                  onClick={() => setActiveRefSection(secId)}
                  className={cn(
                    'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                    activeRefSection === secId
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <SourceBadge source={settingsMap['reference.data_json']?.source} />
          </div>

          <Card className="p-5 space-y-4">
            {/* 1. Indian Income Tax Slabs */}
            {activeRefSection === 'taxSlabs' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-foreground">
                    Indian Income Tax Slabs per FY (Used by Tax &amp; TDS Planner)
                  </h2>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setReferenceData((prev) => ({
                        ...prev,
                        taxSlabs: [
                          ...prev.taxSlabs,
                          {
                            fy: '2026-27',
                            regime: 'new',
                            minIncome: 0,
                            maxIncome: null,
                            ratePct: 10,
                          },
                        ],
                      }))
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Slab</span>
                  </Button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-muted-foreground">
                      <tr>
                        <th className="py-2 pr-2">FY</th>
                        <th className="py-2 px-2">Regime</th>
                        <th className="py-2 px-2">Min Income (₹)</th>
                        <th className="py-2 px-2">Max Income (₹ or blank)</th>
                        <th className="py-2 px-2">Rate (%)</th>
                        <th className="py-2 pl-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {referenceData.taxSlabs.map((slab, idx) => (
                        <tr key={idx}>
                          <td className="py-2 pr-2">
                            <Input
                              value={slab.fy}
                              onChange={(e) => {
                                const next = [...referenceData.taxSlabs];
                                next[idx] = { ...slab, fy: e.target.value };
                                setReferenceData({ ...referenceData, taxSlabs: next });
                              }}
                              className="h-8"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <select
                              value={slab.regime}
                              onChange={(e) => {
                                const next = [...referenceData.taxSlabs];
                                next[idx] = {
                                  ...slab,
                                  regime: e.target.value as 'new' | 'old',
                                };
                                setReferenceData({ ...referenceData, taxSlabs: next });
                              }}
                              className="h-8 rounded border border-input bg-background px-2 text-xs"
                            >
                              <option value="new">New Regime</option>
                              <option value="old">Old Regime</option>
                            </select>
                          </td>
                          <td className="py-2 px-2">
                            <Input
                              type="number"
                              value={slab.minIncome}
                              onChange={(e) => {
                                const next = [...referenceData.taxSlabs];
                                next[idx] = { ...slab, minIncome: Number(e.target.value) || 0 };
                                setReferenceData({ ...referenceData, taxSlabs: next });
                              }}
                              className="h-8"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <Input
                              type="number"
                              value={slab.maxIncome ?? ''}
                              placeholder="No upper limit"
                              onChange={(e) => {
                                const next = [...referenceData.taxSlabs];
                                next[idx] = {
                                  ...slab,
                                  maxIncome: e.target.value === '' ? null : Number(e.target.value),
                                };
                                setReferenceData({ ...referenceData, taxSlabs: next });
                              }}
                              className="h-8"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <Input
                              type="number"
                              value={slab.ratePct}
                              onChange={(e) => {
                                const next = [...referenceData.taxSlabs];
                                next[idx] = { ...slab, ratePct: Number(e.target.value) || 0 };
                                setReferenceData({ ...referenceData, taxSlabs: next });
                              }}
                              className="h-8 w-20"
                            />
                          </td>
                          <td className="py-2 pl-2 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                const next = referenceData.taxSlabs.filter((_, i) => i !== idx);
                                setReferenceData({ ...referenceData, taxSlabs: next });
                              }}
                              className="text-rose-500 hover:underline cursor-pointer"
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 2. Cess & Section 87A Rebate */}
            {activeRefSection === 'cessAndRebate' && (
              <div className="space-y-3">
                <h2 className="text-sm font-bold text-foreground">
                  Health &amp; Education Cess, Standard Deduction &amp; Section 87A Rebate Rules
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block font-medium mb-1">Financial Year</label>
                    <Input
                      value={referenceData.cessAndRebate.fy}
                      onChange={(e) =>
                        setReferenceData({
                          ...referenceData,
                          cessAndRebate: { ...referenceData.cessAndRebate, fy: e.target.value },
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Health &amp; Education Cess (%)</label>
                    <Input
                      type="number"
                      value={referenceData.cessAndRebate.healthEducationCessPct}
                      onChange={(e) =>
                        setReferenceData({
                          ...referenceData,
                          cessAndRebate: {
                            ...referenceData.cessAndRebate,
                            healthEducationCessPct: Number(e.target.value) || 4,
                          },
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">New Regime 87A Limit (₹)</label>
                    <Input
                      type="number"
                      value={referenceData.cessAndRebate.newRegime87ALimit}
                      onChange={(e) =>
                        setReferenceData({
                          ...referenceData,
                          cessAndRebate: {
                            ...referenceData.cessAndRebate,
                            newRegime87ALimit: Number(e.target.value) || 0,
                          },
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">New Regime Max Rebate (₹)</label>
                    <Input
                      type="number"
                      value={referenceData.cessAndRebate.newRegimeMaxRebate}
                      onChange={(e) =>
                        setReferenceData({
                          ...referenceData,
                          cessAndRebate: {
                            ...referenceData.cessAndRebate,
                            newRegimeMaxRebate: Number(e.target.value) || 0,
                          },
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Standard Deduction New (₹)</label>
                    <Input
                      type="number"
                      value={referenceData.cessAndRebate.standardDeductionNew}
                      onChange={(e) =>
                        setReferenceData({
                          ...referenceData,
                          cessAndRebate: {
                            ...referenceData.cessAndRebate,
                            standardDeductionNew: Number(e.target.value) || 0,
                          },
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Standard Deduction Old (₹)</label>
                    <Input
                      type="number"
                      value={referenceData.cessAndRebate.standardDeductionOld}
                      onChange={(e) =>
                        setReferenceData({
                          ...referenceData,
                          cessAndRebate: {
                            ...referenceData.cessAndRebate,
                            standardDeductionOld: Number(e.target.value) || 0,
                          },
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            )}

            {/* 3. GST Rate List */}
            {activeRefSection === 'gstRates' && (
              <div className="space-y-3">
                <h2 className="text-sm font-bold text-foreground">
                  GST Rate List &amp; HSN/SAC Categories (Used by GST Invoice Studio)
                </h2>
                <div className="divide-y divide-border text-xs">
                  {referenceData.gstRates.map((rate, idx) => (
                    <div key={idx} className="py-2.5 grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
                      <Input
                        type="number"
                        value={rate.ratePct}
                        onChange={(e) => {
                          const next = [...referenceData.gstRates];
                          next[idx] = { ...rate, ratePct: Number(e.target.value) || 0 };
                          setReferenceData({ ...referenceData, gstRates: next });
                        }}
                      />
                      <Input
                        value={rate.category}
                        onChange={(e) => {
                          const next = [...referenceData.gstRates];
                          next[idx] = { ...rate, category: e.target.value };
                          setReferenceData({ ...referenceData, gstRates: next });
                        }}
                        className="sm:col-span-2"
                      />
                      <Input
                        value={rate.hsnSacExamples}
                        onChange={(e) => {
                          const next = [...referenceData.gstRates];
                          next[idx] = { ...rate, hsnSacExamples: e.target.value };
                          setReferenceData({ ...referenceData, gstRates: next });
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 4. IaC Cloud Pricing */}
            {activeRefSection === 'cloudPricing' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-foreground">
                    Cloud Price Table for IaC Cost Guard (AWS / GCP / Azure / Homelab)
                  </h2>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setReferenceData((prev) => ({
                        ...prev,
                        cloudPricing: [
                          ...prev.cloudPricing,
                          {
                            provider: 'AWS',
                            sku: 't3.large (ap-south-1)',
                            vcpu: 2,
                            ramGb: 8,
                            monthlyUsd: 67.5,
                            monthlyInr: 5670,
                          },
                        ],
                      }))
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add SKU</span>
                  </Button>
                </div>
                <div className="divide-y divide-border text-xs">
                  {referenceData.cloudPricing.map((row, idx) => (
                    <div key={idx} className="py-2 grid grid-cols-1 sm:grid-cols-5 gap-2 items-center">
                      <Input
                        value={row.provider}
                        onChange={(e) => {
                          const next = [...referenceData.cloudPricing];
                          next[idx] = {
                            ...row,
                            provider: e.target.value as 'AWS' | 'GCP' | 'Azure' | 'Homelab',
                          };
                          setReferenceData({ ...referenceData, cloudPricing: next });
                        }}
                      />
                      <Input
                        value={row.sku}
                        onChange={(e) => {
                          const next = [...referenceData.cloudPricing];
                          next[idx] = { ...row, sku: e.target.value };
                          setReferenceData({ ...referenceData, cloudPricing: next });
                        }}
                        className="sm:col-span-2"
                      />
                      <Input
                        type="number"
                        value={row.monthlyUsd}
                        onChange={(e) => {
                          const next = [...referenceData.cloudPricing];
                          next[idx] = { ...row, monthlyUsd: Number(e.target.value) || 0 };
                          setReferenceData({ ...referenceData, cloudPricing: next });
                        }}
                        placeholder="USD/mo"
                      />
                      <Input
                        type="number"
                        value={row.monthlyInr}
                        onChange={(e) => {
                          const next = [...referenceData.cloudPricing];
                          next[idx] = { ...row, monthlyInr: Number(e.target.value) || 0 };
                          setReferenceData({ ...referenceData, cloudPricing: next });
                        }}
                        placeholder="INR/mo"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 5. Pattern Libraries */}
            {activeRefSection === 'patternLibraries' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-sm font-bold text-foreground mb-2">
                    Secrets Scanner Regex Signatures
                  </h2>
                  <div className="divide-y divide-border text-xs">
                    {referenceData.patternLibraries.secretPatterns.map((pat, idx) => (
                      <div key={pat.id} className="py-2 grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <Input
                          value={pat.name}
                          onChange={(e) => {
                            const next = [...referenceData.patternLibraries.secretPatterns];
                            next[idx] = { ...pat, name: e.target.value };
                            setReferenceData({
                              ...referenceData,
                              patternLibraries: {
                                ...referenceData.patternLibraries,
                                secretPatterns: next,
                              },
                            });
                          }}
                        />
                        <Input
                          value={pat.regex}
                          onChange={(e) => {
                            const next = [...referenceData.patternLibraries.secretPatterns];
                            next[idx] = { ...pat, regex: e.target.value };
                            setReferenceData({
                              ...referenceData,
                              patternLibraries: {
                                ...referenceData.patternLibraries,
                                secretPatterns: next,
                              },
                            });
                          }}
                          className="font-mono sm:col-span-2"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h2 className="text-sm font-bold text-foreground mb-2">
                    Phishing Checker Heuristics &amp; Suspicious TLDs
                  </h2>
                  <div className="divide-y divide-border text-xs">
                    {referenceData.patternLibraries.phishingPatterns.map((pat, idx) => (
                      <div key={pat.id} className="py-2 grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <Input
                          value={pat.indicator}
                          onChange={(e) => {
                            const next = [...referenceData.patternLibraries.phishingPatterns];
                            next[idx] = { ...pat, indicator: e.target.value };
                            setReferenceData({
                              ...referenceData,
                              patternLibraries: {
                                ...referenceData.patternLibraries,
                                phishingPatterns: next,
                              },
                            });
                          }}
                          className="sm:col-span-2"
                        />
                        <Input
                          type="number"
                          value={pat.weight}
                          onChange={(e) => {
                            const next = [...referenceData.patternLibraries.phishingPatterns];
                            next[idx] = { ...pat, weight: Number(e.target.value) || 10 };
                            setReferenceData({
                              ...referenceData,
                              patternLibraries: {
                                ...referenceData.patternLibraries,
                                phishingPatterns: next,
                              },
                            });
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 6. Relocation India Reference Tables */}
            {activeRefSection === 'relocationReferenceTables' && (
              <RelocationReferenceDataEditor
                tables={
                  referenceData.relocationReferenceTables ?? DEFAULT_RELOCATION_REFERENCE_TABLES
                }
                onChange={(nextTables) =>
                  setReferenceData((prev) => ({
                    ...prev,
                    relocationReferenceTables: nextTables,
                  }))
                }
              />
            )}

            <div className="border-t border-border pt-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <Input
                value={refChangeSummary}
                onChange={(e) => setRefChangeSummary(e.target.value)}
                placeholder="Change summary for version history (e.g. Updated FY 2026-27 rebate limit)..."
                className="max-w-lg"
              />
              <Button onClick={() => void handleSaveReferenceData()} disabled={savingRefData}>
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>{savingRefData ? 'Saving...' : 'Save Reference Data'}</span>
              </Button>
            </div>
          </Card>

          {/* Reference Data Change History */}
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-bold text-foreground">
              Reference Data Change History
            </h2>
            <div className="divide-y divide-border text-xs">
              {(referenceData.changeHistory || []).map((h) => (
                <div key={h.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase mr-2">
                      {h.section}
                    </span>
                    <span className="font-semibold text-foreground">{h.summary}</span>
                    <span className="ml-2 text-muted-foreground">by {h.actor}</span>
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {new Date(h.changedAt).toLocaleString('en-IN')}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* ===================================================================
          PAGE 8: GO-LIVE READINESS (/admin/golive)
         =================================================================== */}
      {activeTab === 'admin-golive' && <GoLivePanel />}
        </>
      )}
    </div>
  );
};
