import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import JSZip from 'jszip';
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
import { syncLocalDatabaseToPostgres } from '../core/repository';
import { exportVersionedBackup } from '../core/backup';
import { SettingsPage } from './SettingsPage';
import { Button, Card, Input } from '../components/ui/primitives';
import { cn, downloadTextFile } from '../lib/utils';
import {
  DEFAULT_ALERT_RULES,
  DEFAULT_REFERENCE_DATA,
  type AlertRulesConfig,
  type ReferenceDataConfig,
  type SettingSource,
} from '../lib/admin-types';

type AdminTabId =
  | 'admin-dashboard'
  | 'admin-alerts'
  | 'admin-security'
  | 'admin-modules'
  | 'admin-data'
  | 'admin-audit'
  | 'admin-reference-data';

function resolveAdminTab(pathname: string): AdminTabId {
  if (pathname === '/admin/email-alerts') return 'admin-alerts';
  if (pathname === '/admin/security') return 'admin-security';
  if (pathname === '/admin/modules') return 'admin-modules';
  if (pathname === '/admin/data' || pathname === '/admin/settings') return 'admin-data';
  if (pathname === '/admin/audit-log') return 'admin-audit';
  if (pathname === '/admin/reference-data') return 'admin-reference-data';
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
  const activeTab = useMemo(() => resolveAdminTab(location.pathname), [location.pathname]);

  // 15-Minute Admin Elevation state
  const [elevation, setElevation] = useState<{
    elevated: boolean;
    expired: boolean;
    expiresAt: string | null;
    remainingSeconds: number;
    adminPasswordConfigured: boolean;
  }>({
    elevated: true,
    expired: false,
    expiresAt: null,
    remainingSeconds: 900,
    adminPasswordConfigured: false,
  });
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [elevating, setElevating] = useState(false);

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

  // Email & Alerts form state
  const [provider, setProvider] = useState<'smtp' | 'resend'>('smtp');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(587);
  const [smtpSecurity, setSmtpSecurity] = useState<'tls' | 'starttls' | 'none'>('starttls');
  const [smtpUsername, setSmtpUsername] = useState('');
  const [smtpPasswordInput, setSmtpPasswordInput] = useState('');
  const [resendApiKeyInput, setResendApiKeyInput] = useState('');
  const [fromName, setFromName] = useState('Personal-Record Hub');
  const [emailFrom, setEmailFrom] = useState('alerts@personal.jyotirmoyb.com');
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
      cronExceptionEnabled: boolean;
      ingestExceptionEnabled: boolean;
      publicBookingExceptionEnabled: boolean;
    };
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
  const [policyAttempts, setPolicyAttempts] = useState(3);
  const [policyWindowMin, setPolicyWindowMin] = useState(60);
  const [policyLockHours, setPolicyLockHours] = useState(24);
  const [policySessionHours, setPolicySessionHours] = useState(12);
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
    'taxSlabs' | 'cessAndRebate' | 'gstRates' | 'cloudPricing' | 'patternLibraries'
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
    setFromName(map['alerts.from_name']?.value || 'Personal-Record Hub');
    setEmailFrom(map['alerts.email_from']?.value || 'alerts@personal.jyotirmoyb.com');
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

    try {
      const qs = new URLSearchParams();
      if (auditActorFilter.trim()) qs.set('actor', auditActorFilter.trim());
      if (auditActionFilter.trim()) qs.set('action', auditActionFilter.trim());
      if (auditDateFrom.trim()) qs.set('from', auditDateFrom.trim());
      if (auditDateTo.trim()) qs.set('to', auditDateTo.trim());

      const [ovRes, secRes] = await Promise.all([
        fetch(`/api/admin/overview?${qs.toString()}`, {
          headers: { 'X-Requested-With': 'fetch' },
        }),
        fetch('/api/admin/security', {
          headers: { 'X-Requested-With': 'fetch' },
        }),
      ]);

      if (ovRes.ok) {
        const ovData = await ovRes.json();
        if (ovData.elevation) setElevation(ovData.elevation);
        if (ovData.dashboard) setDashboard(ovData.dashboard);
        if (ovData.settings) {
          setSettingsMap(ovData.settings);
          hydrateEmailSettingsFromMap(ovData.settings, ovData.alertRules);
        }
        if (ovData.referenceData) setReferenceData(ovData.referenceData);
        if (ovData.envOnlyKeys) setEnvOnlyKeys(ovData.envOnlyKeys);
        if (ovData.outboxItems) setOutboxItems(ovData.outboxItems);
        if (ovData.tableStats) setTableStats(ovData.tableStats);
        if (ovData.migrations) setMigrations(ovData.migrations);
        if (ovData.auditLogs) setDbAuditLogs(ovData.auditLogs);
        if (ovData.moduleOverrides && Object.keys(ovData.moduleOverrides).length > 0) {
          setModuleOverrides(ovData.moduleOverrides);
          await setModuleOverridesMap(ovData.moduleOverrides);
        }
      }

      if (secRes.ok) {
        const sData = await secRes.json();
        setSecData(sData);
        if (sData.config) {
          setPolicyAttempts(sData.config.maxLoginAttempts);
          setPolicyWindowMin(sData.config.failureWindowMinutes);
          setPolicyLockHours(sData.config.lockoutHours);
          setPolicySessionHours(sData.config.sessionLifetimeHours);
        }
      }
    } catch {
      // Offline fallback
    }
  };

  useEffect(() => {
    void refreshAdminData();
  }, [location.pathname]);

  const handleElevateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminPasswordInput.trim()) return;
    setElevating(true);
    try {
      const res = await fetch('/api/admin/elevate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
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
    await fetch('/api/admin/elevate', {
      method: 'DELETE',
      headers: { 'X-Requested-With': 'fetch' },
    });
    toast.info('Admin elevation dropped.');
    await refreshAdminData();
  };

  const handleSaveEmailAlerts = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAlerts(true);
    try {
      const res = await fetch('/api/admin/overview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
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
      const res = await fetch('/api/admin/overview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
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
      await fetch('/api/admin/overview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'fetch',
        },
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

  const handleExportVersionedZip = async () => {
    setExportingZip(true);
    try {
      const backupJson = await exportVersionedBackup();
      const zip = new JSZip();
      const dateStamp = new Date().toISOString().slice(0, 10);

      zip.file(
        'manifest.json',
        JSON.stringify(
          {
            app: 'Personal-Record',
            version: dashboard.appVersion,
            schemaVersion: dashboard.schemaVersion,
            exportedAt: new Date().toISOString(),
            tableStats,
          },
          null,
          2,
        ),
      );
      zip.file('personal-record-backup.json', backupJson);
      zip.file('reference-data.json', JSON.stringify(referenceData, null, 2));
      zip.file('audit-log.json', JSON.stringify(dbAuditLogs, null, 2));

      const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `personal-record-backup-${dateStamp}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      await fetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({ action: 'record-backup-timestamp' }),
      });

      toast.success('Exported versioned JSON ZIP archive.');
      await refreshAdminData();
    } catch {
      toast.error('Failed to build ZIP export.');
    } finally {
      setExportingZip(false);
    }
  };

  const handlePurgeTrash = async () => {
    setPurgingTrash(true);
    try {
      const res = await fetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
        body: JSON.stringify({
          action: 'purge-trash',
          olderThanDays: purgeDays,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        totalPurged?: number;
        olderThanDays?: number;
        error?: string;
      };
      if (res.ok && data.ok) {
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

  const handleSaveReferenceData = async () => {
    setSavingRefData(true);
    try {
      const res = await fetch('/api/admin/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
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
                  Admin Elevated ({Math.max(1, Math.ceil(elevation.remainingSeconds / 60))}m window)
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
                <span>15m Admin Elevation Required</span>
              </div>
            )}

            <Button
              variant="outline"
              size="sm"
              onClick={() => void refreshAdminData()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </Button>
          </div>
        </div>

        {/* 15-Minute Admin Elevation Prompt Banner when not elevated */}
        {!elevation.elevated && (
          <Card className="p-4 border-amber-500/40 bg-amber-500/5">
            <form
              onSubmit={(e) => void handleElevateAdmin(e)}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <KeyRound className="h-4 w-4 text-amber-500" />
                  <span>
                    {elevation.expired
                      ? 'Admin elevation expired after 15 minutes of inactivity'
                      : 'Enter Admin Password (ADMIN_PASSWORD_HASH) to unlock write actions for 15 minutes'}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Recorded on <code>sessions.is_admin</code>. Failed attempts count toward the same <code>/24</code> IPv4 &amp; <code>/64</code> IPv6 subnet lockout.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  type="password"
                  required
                  value={adminPasswordInput}
                  onChange={(e) => setAdminPasswordInput(e.target.value)}
                  placeholder="Admin password..."
                  className="w-56"
                />
                <Button type="submit" size="sm" disabled={elevating}>
                  <Unlock className="h-3.5 w-3.5" />
                  <span>{elevating ? 'Verifying...' : 'Elevate (15m)'}</span>
                </Button>
              </div>
            </form>
          </Card>
        )}

        {/* 7 Admin Section Tabs */}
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
      </div>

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
                    const res = await fetch('/api/admin/overview', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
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
                  to="/admin/audit-log"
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
          PAGE 2: EMAIL AND ALERTS (/admin/email-alerts)
         =================================================================== */}
      {activeTab === 'admin-alerts' && (
        <div className="space-y-6">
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
                      placeholder="owner@jyotirmoyb.com, ops@jyotirmoyb.com"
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
                      placeholder="reply@jyotirmoyb.com"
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
                      const res = await fetch('/api/admin/overview', {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          'X-Requested-With': 'fetch',
                        },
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
                  const res = await fetch('/api/admin/security', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
                    body: JSON.stringify({
                      action: 'update-config',
                      maxLoginAttempts: policyAttempts,
                      failureWindowMinutes: policyWindowMin,
                      lockoutHours: policyLockHours,
                      sessionLifetimeHours: policySessionHours,
                    }),
                  });
                  if (res.ok) {
                    toast.success('Updated subnet lockout policy in app_settings.');
                    await refreshAdminData();
                  } else {
                    const d = await res.json().catch(() => ({}));
                    toast.error(d.error || 'Elevation required to update security policy.');
                  }
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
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
                </div>
                <Button type="submit" size="sm">
                  Save Lock Policy
                </Button>
              </form>
            </Card>

            <Card className="p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-foreground">
                  Explicit Gate Exceptions (3 Toggles)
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
                        const res = await fetch('/api/admin/security', {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            'X-Requested-With': 'fetch',
                          },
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
                  const res = await fetch('/api/admin/security', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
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
                        await fetch('/api/admin/security', {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            'X-Requested-With': 'fetch',
                          },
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
                  Active Subnet Blocks (<code>ip_blocks</code>) &amp; Unlock
                </h2>
                <p className="text-xs text-muted-foreground">
                  Release active <code>/24</code> or <code>/64</code> locks or issue hashed ingest device tokens.
                </p>
              </div>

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
                            await fetch('/api/admin/security', {
                              method: 'POST',
                              headers: {
                                'Content-Type': 'application/json',
                                'X-Requested-With': 'fetch',
                              },
                              body: JSON.stringify({
                                action: 'unlock-subnet',
                                subnet: b.subnet,
                              }),
                            });
                            toast.success(`Unlocked ${b.subnet}`);
                            await refreshAdminData();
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
                    const res = await fetch('/api/admin/security', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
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
                    const res = await fetch('/api/admin/security', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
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
                        <div className="font-mono font-semibold text-foreground flex items-center gap-1.5">
                          <span>{sess.id.slice(0, 8)}…</span>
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
                          IP: {sess.ip || 'local'} · Created:{' '}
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
                            await fetch('/api/admin/security', {
                              method: 'POST',
                              headers: {
                                'Content-Type': 'application/json',
                                'X-Requested-With': 'fetch',
                              },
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
                            onClick={() =>
                              void handleUpdateModuleOverride(mod.id, mod.title, {
                                sensitive: !eff.sensitive,
                              })
                            }
                            className={cn(
                              'inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium cursor-pointer',
                              eff.sensitive
                                ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300'
                                : 'bg-muted text-muted-foreground',
                            )}
                          >
                            <Lock className="h-3 w-3" />
                            <span>{eff.sensitive ? 'Sensitive' : 'Standard'}</span>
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
          PAGE 5: DATA (/admin/data)
         =================================================================== */}
      {activeTab === 'admin-data' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card className="p-5 space-y-3">
              <div className="flex items-center gap-2">
                <FileArchive className="h-5 w-5 text-primary" />
                <h2 className="text-sm font-bold text-foreground">
                  Versioned JSON ZIP Export
                </h2>
              </div>
              <p className="text-xs text-muted-foreground">
                Packages all records, settings, reference data, audit log, and schema manifest into a compressed <code>.zip</code> archive.
              </p>
              <Button
                size="sm"
                onClick={() => void handleExportVersionedZip()}
                disabled={exportingZip}
              >
                <Download className="h-3.5 w-3.5" />
                <span>{exportingZip ? 'Building ZIP...' : 'Export Versioned JSON ZIP'}</span>
              </Button>
            </Card>

            <Card className="p-5 space-y-3">
              <div className="flex items-center gap-2">
                <CloudUpload className="h-5 w-5 text-emerald-500" />
                <h2 className="text-sm font-bold text-foreground">
                  Browser Storage → Postgres Sync
                </h2>
              </div>
              <p className="text-xs text-muted-foreground">
                Syncs any local IndexedDB or legacy AI Studio records directly into the Neon Postgres tables via <code>/api/import</code>.
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  setSyncingDb(true);
                  try {
                    const res = await syncLocalDatabaseToPostgres();
                    toast.success(`Synced ${res.syncedCount} local record(s) to Postgres.`);
                    await refreshAdminData();
                  } finally {
                    setSyncingDb(false);
                  }
                }}
                disabled={syncingDb}
              >
                <CloudUpload className="h-3.5 w-3.5" />
                <span>{syncingDb ? 'Syncing...' : 'Sync Snapshot to Postgres'}</span>
              </Button>
            </Card>

            <Card className="p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Trash2 className="h-5 w-5 text-rose-500" />
                <h2 className="text-sm font-bold text-foreground">
                  Purge Trash Older Than N Days
                </h2>
              </div>
              <p className="text-xs text-muted-foreground">
                Hard-deletes soft-deleted rows (<code>archived_at IS NOT NULL</code>) older than the specified threshold.
              </p>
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
          </div>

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

          <SettingsPage />
        </div>
      )}

      {/* ===================================================================
          PAGE 6: AUDIT LOG (/admin/audit-log)
         =================================================================== */}
      {activeTab === 'admin-audit' && (
        <div className="space-y-4">
          <Card className="p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void refreshAdminData();
              }}
              className="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
            >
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
                {dbAuditLogs.map((entry) => (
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
                  ['taxSlabs', '1. Indian Income Tax Slabs (FY 2025-26)'],
                  ['cessAndRebate', '2. Cess & Section 87A Rebate'],
                  ['gstRates', '3. GST Rate List & SAC Codes'],
                  ['cloudPricing', '4. IaC Cloud Price Table'],
                  ['patternLibraries', '5. Scanner Pattern Libraries'],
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
                            fy: '2025-26',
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

            <div className="border-t border-border pt-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
              <Input
                value={refChangeSummary}
                onChange={(e) => setRefChangeSummary(e.target.value)}
                placeholder="Change summary for version history (e.g. Updated FY 2025-26 87A rebate limit)..."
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
    </div>
  );
};
