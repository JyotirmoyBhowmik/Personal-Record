import {
  getRegisteredReminderSources,
  registerReminderSource,
  type ReminderItem,
  type ReminderKind,
  type ReminderRange,
  type ReminderSeverity,
  type ReminderSource,
} from '../core/engines';
import { executeSql } from '../db';
import { ensureDatabaseMigrated } from '../db/migrate';
import { getResolvedSetting } from './admin-settings';
import { DEFAULT_ALERT_RULES, DEFAULT_EXIT_SETTLEMENT_REFERENCE, type AlertRulesConfig } from './admin-types';
import { addDaysIso } from './relocation-engine';
import {
  computeExitClocks,
  type ClockAStartMode,
  type ExitTaxDocumentItem,
  type InsuranceBenefitsState,
} from './relocation-exit-engine';
import {
  computeDepositSummary,
  computeNoticeDueDate,
  normalizeAgreementMoveIn,
  normalizeOldHomeExit,
} from './relocation-housing-engine';
import {
  normalizeInsuranceClaimsPlan,
  normalizeMoverMeta,
  normalizePackingMeta,
  normalizeTempStayPlan,
  normalizeTransportPlan,
} from './relocation-move-engine';
import {
  normalizeLocalLifePlan,
  normalizeUtilitiesServicesPlan,
} from './relocation-settle-in-engine';
import {
  computeAccessRequestSla,
  normalizeBgvTracker,
  normalizePlan306090,
  type AccessRequestStatus,
} from './relocation-joining-engine';
import { isSensitiveModuleSlug, type ModuleOverrideEntry } from './sensitive-modules';

/**
 * Cross-Module Reminder Source Engine (Server-Side)
 *
 * Registers all 17 built-in ReminderSource providers (one parameterized query per source)
 * and aggregates them concurrently via `Promise.all` with pagination, advance-notice rules,
 * Level 2 sensitive-module redaction, and direct source-record write-back for Mark Done / Snooze.
 */

export const BUILTIN_REMINDER_SOURCE_IDS = [
  'bills-subscriptions',
  'card-dues',
  'fd-sip-maturities',
  'insurance-renewals',
  'loan-emis',
  'documents-certificates',
  'warranties',
  'maintenance',
  'lending-returns',
  'pantry-lpg',
  'dr-tests',
  'change-windows',
  'appointments',
  'invoices-overdue',
  'tasks',
  'birthdays-occasions',
  'vehicle-service-insurance',
] as const;

export type BuiltinReminderSourceId = (typeof BUILTIN_REMINDER_SOURCE_IDS)[number];

function toDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(base: Date, days: number): Date {
  const copy = new Date(base.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function parseDateValue(raw: string | Date | null | undefined): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  const str = String(raw).trim();
  if (!str) return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(str) ? `${str}T00:00:00Z` : str;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function daysBetween(targetDate: Date, now: Date): number {
  const startNow = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const startTarget = Date.UTC(
    targetDate.getUTCFullYear(),
    targetDate.getUTCMonth(),
    targetDate.getUTCDate(),
  );
  return Math.round((startTarget - startNow) / (1000 * 60 * 60 * 24));
}

function computeSeverity(daysUntil: number, leadDays = 7): ReminderSeverity {
  if (daysUntil < 0) return 'critical';
  if (daysUntil <= 2) return 'high';
  if (daysUntil <= Math.max(leadDays, 7)) return 'medium';
  return 'low';
}

function isWithinRange(
  dateStr: string,
  range: ReminderRange,
  now: Date,
): { include: boolean; overdue: boolean; daysUntil: number } {
  const parsed = parseDateValue(dateStr);
  if (!parsed) return { include: false, overdue: false, daysUntil: 9999 };
  const fromDate = parseDateValue(range.from) ?? now;
  const toDate = parseDateValue(range.to) ?? addDays(now, 30);
  const dUntil = daysBetween(parsed, now);
  const overdue = dUntil < 0;

  if (overdue && range.includeOverdue !== false) {
    return { include: true, overdue: true, daysUntil: dUntil };
  }
  const targetDay = Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
  const fromDay = Date.UTC(fromDate.getUTCFullYear(), fromDate.getUTCMonth(), fromDate.getUTCDate());
  const toDay = Date.UTC(toDate.getUTCFullYear(), toDate.getUTCMonth(), toDate.getUTCDate());
  return {
    include: targetDay >= fromDay && targetDay <= toDay,
    overdue,
    daysUntil: dUntil,
  };
}

function parseAmount(raw: unknown): number | undefined {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function nextAnnualOccurrence(dateStr: string, refNow: Date): string | null {
  const parsed = parseDateValue(dateStr);
  if (!parsed) return null;
  const month = parsed.getUTCMonth();
  const day = parsed.getUTCDate();
  const thisYear = new Date(Date.UTC(refNow.getUTCFullYear(), month, day));
  const diff = daysBetween(thisYear, refNow);
  // If more than 14 days in the past, project to next year; keep recently-past within 14d visible
  const chosen = diff < -14 ? new Date(Date.UTC(refNow.getUTCFullYear() + 1, month, day)) : thisYear;
  return toDateOnly(chosen);
}

function computeNextDayOfMonth(dueDay: number, refNow: Date): string {
  const clamped = Math.min(Math.max(Math.round(dueDay || 5), 1), 28);
  const candidate = new Date(Date.UTC(refNow.getUTCFullYear(), refNow.getUTCMonth(), clamped));
  // Keep recently-due within 7 days so overdue bills are caught; otherwise move to next month
  if (daysBetween(candidate, refNow) < -7) {
    return toDateOnly(new Date(Date.UTC(refNow.getUTCFullYear(), refNow.getUTCMonth() + 1, clamped)));
  }
  return toDateOnly(candidate);
}

function getAdvanceNoticeForSource(sourceId: string, rules: AlertRulesConfig): number {
  const maxLead = (arr?: number[], fallback = 7) =>
    arr && arr.length > 0 ? Math.max(...arr) : fallback;
  switch (sourceId) {
    case 'bills-subscriptions':
      return maxLead(rules.subscriptionRenewal?.leadDays, 7);
    case 'card-dues':
      return maxLead(rules.creditCardDue?.leadDays, 5);
    case 'fd-sip-maturities':
      return maxLead(rules.fdMaturity?.leadDays, 30);
    case 'documents-certificates':
      return maxLead(rules.documentExpiry?.leadDays, 30);
    case 'warranties':
      return maxLead(rules.warrantyExpiry?.leadDays, 30);
    case 'maintenance':
      return maxLead(rules.maintenanceDue?.leadDays, 7);
    case 'dr-tests':
      return maxLead(rules.drTestOverdue?.leadDays, 14);
    case 'appointments':
      return maxLead(rules.appointmentReminders?.leadDays, 1);
    case 'insurance-renewals':
      return 60;
    case 'vehicle-service-insurance':
      return 30;
    case 'health-reminders':
      return 7;
    case 'travel-trips':
      return 14;
    default:
      return 7;
  }
}

// =============================================================================
// 17 BUILT-IN REMINDER SOURCES (1 SQL query each)
// =============================================================================

function createBuiltinSources(): ReminderSource[] {
  return [
    // 1. Bills & Subscriptions (subscriptions + utility_meter_readings)
    {
      id: 'bills-subscriptions',
      label: 'Bills & Subscriptions',
      sourceModule: 'bills',
      sensitive: false,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          due_date: string;
          amount: string | null;
          status: string;
          action_target: string;
        }>(
          `select id::text, name || coalesce(' (' || provider || ')', '') as title,
                  next_due_date::text as due_date, amount::text as amount, status,
                  'subscriptions' as action_target
           from subscriptions
           where archived_at is null and status not in ('cancelled', 'paused', 'paid', 'done')
             and next_due_date is not null and next_due_date <= $1::date
           union all
           select id::text, initcap(utility_type) || ' bill (' || meter_identifier || ')' as title,
                  due_date::text as due_date, bill_amount::text as amount, status,
                  'utility_meter_readings' as action_target
           from utility_meter_readings
           where archived_at is null and status not in ('paid', 'done', 'settled')
             and due_date is not null and due_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.due_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'bills',
              sourceLabel: 'Bills & Subscriptions',
              sourceId: 'bills-subscriptions',
              recordId: row.id,
              title: row.title,
              date: row.due_date.slice(0, 10),
              kind: 'due' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 7),
              amountOptional: parseAmount(row.amount),
              deepLink: `/personal/money/bills?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: false,
              actionTarget: row.action_target,
            },
          ];
        });
      },
    },

    // 2. Credit Card Dues
    {
      id: 'card-dues',
      label: 'Credit Card Dues',
      sourceModule: 'credit-cards',
      sensitive: false,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          card_name: string;
          bank_name: string;
          due_day: number;
          current_spend: string | null;
          status: string;
          state_json: string | null;
        }>(
          `select c.id::text, c.card_name, c.bank_name, c.due_day, c.current_spend::text, c.status,
                  s.value as state_json
           from credit_cards c
           left join app_settings s on s.key = 'calendar.card_due_state.' || c.id::text
           where c.archived_at is null and c.status = 'active'`,
        );
        return res.rows.flatMap((row) => {
          let state: Record<string, unknown> | null = null;
          if (row.state_json) {
            try {
              state = JSON.parse(row.state_json) as Record<string, unknown>;
            } catch {
              state = null;
            }
          }
          const snoozedTo = typeof state?.snoozedUntil === 'string' ? state.snoozedUntil : null;
          const paidCycle = typeof state?.lastPaidCycle === 'string' ? state.lastPaidCycle : null;
          const currentCycle = toDateOnly(now).slice(0, 7);
          if (paidCycle === currentCycle && !snoozedTo) return [];
          const dueDate = snoozedTo || computeNextDayOfMonth(row.due_day, now);
          const check = isWithinRange(dueDate, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'credit-cards',
              sourceLabel: 'Credit Card Dues',
              sourceId: 'card-dues',
              recordId: row.id,
              title: `${row.bank_name} ${row.card_name} Bill Due`,
              date: dueDate.slice(0, 10),
              kind: 'due' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 5),
              amountOptional: parseAmount(row.current_spend),
              deepLink: `/personal/money/credit-cards?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: false,
              actionTarget: 'credit_cards',
            },
          ];
        });
      },
    },

    // 3. FD & SIP Maturities
    {
      id: 'fd-sip-maturities',
      label: 'FD & SIP Maturities',
      sourceModule: 'investments',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          due_date: string;
          amount: string | null;
          status: string;
          action_target: string;
        }>(
          `select id::text, name || ' (' || upper(kind) || ')' as title,
                  maturity_date::text as due_date,
                  coalesce(nullif(maturity_amount, 0), principal_or_invested)::text as amount,
                  status, 'investment_accounts' as action_target
           from investment_accounts
           where archived_at is null and status not in ('matured', 'closed', 'redeemed')
             and maturity_date is not null and maturity_date <= $1::date
           union all
           select id::text, name || ' (' || upper(instrument_type) || ')' as title,
                  maturity_date::text as due_date,
                  coalesce(nullif(maturity_amount, 0), principal_amount)::text as amount,
                  status, 'fd_sip_instruments' as action_target
           from fd_sip_instruments
           where archived_at is null and status not in ('matured', 'closed', 'redeemed')
             and maturity_date is not null and maturity_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.due_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'investments',
              sourceLabel: 'FD & SIP Maturities',
              sourceId: 'fd-sip-maturities',
              recordId: row.id,
              title: `${row.title} Maturity`,
              date: row.due_date.slice(0, 10),
              kind: 'expiry' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 30),
              amountOptional: parseAmount(row.amount),
              deepLink: `/personal/money/investments?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: true,
              actionTarget: row.action_target,
            },
          ];
        });
      },
    },

    // 4. Insurance Renewals
    {
      id: 'insurance-renewals',
      label: 'Insurance Renewals',
      sourceModule: 'insurance',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          insurer: string;
          policy_type: string;
          renewal_date: string;
          premium_amount: string | null;
          status: string;
        }>(
          `select id::text, insurer, policy_type, renewal_date::text, premium_amount::text, status
           from insurance_policies
           where archived_at is null and status not in ('cancelled', 'expired', 'closed')
             and renewal_date is not null and renewal_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.renewal_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'insurance',
              sourceLabel: 'Insurance Renewals',
              sourceId: 'insurance-renewals',
              recordId: row.id,
              title: `${row.insurer} (${row.policy_type}) Renewal`,
              date: row.renewal_date.slice(0, 10),
              kind: 'expiry' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 60),
              amountOptional: parseAmount(row.premium_amount),
              deepLink: `/personal/money/insurance?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: true,
              actionTarget: 'insurance_policies',
            },
          ];
        });
      },
    },

    // 5. Loan EMIs
    {
      id: 'loan-emis',
      label: 'Loan EMIs',
      sourceModule: 'loans',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          counterparty: string;
          loan_type: string;
          next_due_date: string;
          emi_amount: string | null;
          status: string;
        }>(
          `select id::text, counterparty, loan_type, next_due_date::text, emi_amount::text, status
           from loan_accounts
           where archived_at is null and status not in ('closed', 'paid_off', 'settled')
             and next_due_date is not null and next_due_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.next_due_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'loans',
              sourceLabel: 'Loan EMIs',
              sourceId: 'loan-emis',
              recordId: row.id,
              title: `${row.counterparty} (${row.loan_type}) EMI Due`,
              date: row.next_due_date.slice(0, 10),
              kind: 'due' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 7),
              amountOptional: parseAmount(row.emi_amount),
              deepLink: `/personal/money/loans?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: true,
              actionTarget: 'loan_accounts',
            },
          ];
        });
      },
    },

    // 6. Document & Certificate Expiries
    {
      id: 'documents-certificates',
      label: 'Documents & Certificates',
      sourceModule: 'document-vault',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          expiry_date: string;
          source_module: string;
          deep_link: string;
          is_sensitive: boolean;
          status: string;
          action_target: string;
        }>(
          `select id::text, title, expiry_date::text as expiry_date,
                  'document-vault' as source_module,
                  '/personal/vault/documents?record=' || id::text as deep_link,
                  true as is_sensitive, status, 'vault_documents' as action_target
           from vault_documents
           where archived_at is null and status not in ('renewed', 'archived')
             and expiry_date is not null and expiry_date <= $1::date
           union all
           select id::text, 'TLS Cert: ' || hostname as title,
                  valid_to::date::text as expiry_date,
                  'cert-tracker' as source_module,
                  '/professional/security/certs?record=' || id::text as deep_link,
                  false as is_sensitive, status, 'tracked_certificates' as action_target
           from tracked_certificates
           where archived_at is null and status not in ('retired', 'renewed')
             and valid_to is not null and valid_to::date <= $1::date
           union all
           select id::text, certification_name || ' (' || provider || ') Renewal' as title,
                  renewal_date::text as expiry_date,
                  'certifications-cpe' as source_module,
                  '/professional/knowledge/certifications-cpe?record=' || id::text as deep_link,
                  false as is_sensitive, status, 'cert_cpe_entries' as action_target
           from cert_cpe_entries
           where archived_at is null and status not in ('renewed', 'expired')
             and renewal_date is not null and renewal_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.expiry_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: row.source_module,
              sourceLabel: 'Documents & Certificates',
              sourceId: 'documents-certificates',
              recordId: row.id,
              title: row.title,
              date: row.expiry_date.slice(0, 10),
              kind: 'expiry' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 30),
              deepLink: row.deep_link,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: Boolean(row.is_sensitive),
              actionTarget: row.action_target,
            },
          ];
        });
      },
    },

    // 7. Warranties (asset_items)
    {
      id: 'warranties',
      label: 'Asset Warranties',
      sourceModule: 'assets-items',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          name: string;
          warranty_expiry_date: string;
          status: string;
        }>(
          `select id::text, name, warranty_expiry_date::text, status
           from asset_items
           where archived_at is null and status not in ('disposed', 'sold')
             and warranty_expiry_date is not null and warranty_expiry_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.warranty_expiry_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'assets-items',
              sourceLabel: 'Asset Warranties',
              sourceId: 'warranties',
              recordId: row.id,
              title: `${row.name} Warranty Expiry`,
              date: row.warranty_expiry_date.slice(0, 10),
              kind: 'expiry' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 30),
              deepLink: `/personal/home/assets-items?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: true,
              actionTarget: 'asset_items',
            },
          ];
        });
      },
    },

    // 8. Maintenance (asset_maintenance_tasks)
    {
      id: 'maintenance',
      label: 'Maintenance Tasks',
      sourceModule: 'assets-items',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          next_due_date: string;
          estimated_cost: string | null;
          status: string;
        }>(
          `select id::text, title, next_due_date::text, estimated_cost::text, status
           from asset_maintenance_tasks
           where archived_at is null and status not in ('completed', 'done', 'cancelled')
             and next_due_date is not null and next_due_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.next_due_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'assets-items',
              sourceLabel: 'Maintenance Tasks',
              sourceId: 'maintenance',
              recordId: row.id,
              title: row.title,
              date: row.next_due_date.slice(0, 10),
              kind: 'maintenance' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 7),
              amountOptional: parseAmount(row.estimated_cost),
              deepLink: `/personal/home/assets-items?tab=maintenance&record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: true,
              actionTarget: 'asset_maintenance_tasks',
            },
          ];
        });
      },
    },

    // 9. Lending Returns (asset_lends)
    {
      id: 'lending-returns',
      label: 'Lending Returns',
      sourceModule: 'assets-items',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          person: string;
          direction: string;
          item_name: string | null;
          expected_return_date: string;
        }>(
          `select l.id::text, l.person, l.direction, i.name as item_name, l.expected_return_date::text
           from asset_lends l
           left join asset_items i on i.id = l.item_id
           where l.archived_at is null and l.returned_on is null
             and l.expected_return_date is not null and l.expected_return_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.expected_return_date, range, now);
          if (!check.include) return [];
          const dirLabel = row.direction === 'borrowed' ? 'Return to' : 'Collect from';
          return [
            {
              sourceModule: 'assets-items',
              sourceLabel: 'Lending Returns',
              sourceId: 'lending-returns',
              recordId: row.id,
              title: `${dirLabel} ${row.person}: ${row.item_name || 'Item'}`,
              date: row.expected_return_date.slice(0, 10),
              kind: 'follow-up' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 7),
              deepLink: `/personal/home/assets-items?tab=lending&record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: 'open',
              sensitive: true,
              actionTarget: 'asset_lends',
            },
          ];
        });
      },
    },

    // 10. Pantry Expiry & LPG
    {
      id: 'pantry-lpg',
      label: 'Pantry Expiry & LPG',
      sourceModule: 'kitchen',
      sensitive: false,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          due_date: string;
          kind: string;
          action_target: string;
        }>(
          `select id::text, name || ' (' || storage_zone || ') expires' as title,
                  expiry_date::text as due_date, 'expiry' as kind, 'kitchen_items' as action_target
           from kitchen_items
           where archived_at is null and expiry_date is not null and expiry_date <= $1::date
           union all
           select l.id::text, l.cylinder_label || ' LPG refill check' as title,
                  coalesce(nullif(s.value, ''), (l.connected_date + interval '45 days')::date::text) as due_date,
                  'maintenance' as kind, 'kitchen_lpg_logs' as action_target
           from kitchen_lpg_logs l
           left join app_settings s on s.key = 'calendar.lpg_due.' || l.id::text
           where l.archived_at is null and l.status = 'active' and l.depleted_date is null`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.due_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'kitchen',
              sourceLabel: 'Pantry Expiry & LPG',
              sourceId: 'pantry-lpg',
              recordId: row.id,
              title: row.title,
              date: row.due_date.slice(0, 10),
              kind: (row.kind === 'maintenance' ? 'maintenance' : 'expiry') as ReminderKind,
              severity: computeSeverity(check.daysUntil, 7),
              deepLink: `/personal/home/kitchen?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: 'active',
              sensitive: false,
              actionTarget: row.action_target,
            },
          ];
        });
      },
    },

    // 11. DR Tests Due (dr_services)
    {
      id: 'dr-tests',
      label: 'DR Drills Due',
      sourceModule: 'operations',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          service_name: string;
          next_drill_date: string;
          status: string;
        }>(
          `select id::text, service_name, next_drill_date::text, status
           from dr_services
           where archived_at is null and status not in ('retired', 'decommissioned')
             and next_drill_date is not null and next_drill_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.next_drill_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'operations',
              sourceLabel: 'DR Drills Due',
              sourceId: 'dr-tests',
              recordId: row.id,
              title: `DR Test: ${row.service_name}`,
              date: row.next_drill_date.slice(0, 10),
              kind: 'maintenance' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 14),
              deepLink: `/professional/ops/operations?tab=dr&record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: true,
              actionTarget: 'dr_services',
            },
          ];
        });
      },
    },

    // 12. Change Windows (network_changes)
    {
      id: 'change-windows',
      label: 'Change Windows',
      sourceModule: 'operations',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          rfc_number: string;
          title: string;
          scheduled_start: string;
          status: string;
        }>(
          `select id::text, rfc_number, title, scheduled_start::text, status
           from network_changes
           where archived_at is null and status not in ('completed', 'closed', 'cancelled', 'rolled_back')
             and scheduled_start is not null and scheduled_start::date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.scheduled_start, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'operations',
              sourceLabel: 'Change Windows',
              sourceId: 'change-windows',
              recordId: row.id,
              title: `${row.rfc_number}: ${row.title}`,
              date: row.scheduled_start,
              kind: 'maintenance' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 3),
              deepLink: `/professional/ops/operations?tab=changes&record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: true,
              actionTarget: 'network_changes',
            },
          ];
        });
      },
    },

    // 13. Appointments
    {
      id: 'appointments',
      label: 'Appointments',
      sourceModule: 'appointments',
      sensitive: false,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          client_name: string;
          service_title: string;
          starts_at: string;
          fee_amount: string | null;
          status: string;
        }>(
          `select id::text, client_name, service_title, starts_at::text, fee_amount::text, status
           from appointments
           where archived_at is null and status not in ('completed', 'cancelled', 'no_show')
             and starts_at::date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.starts_at, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'appointments',
              sourceLabel: 'Appointments',
              sourceId: 'appointments',
              recordId: row.id,
              title: `${row.service_title} — ${row.client_name}`,
              date: row.starts_at,
              kind: 'appointment' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 1),
              amountOptional: parseAmount(row.fee_amount),
              deepLink: `/professional/business/appointments?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: false,
              actionTarget: 'appointments',
            },
          ];
        });
      },
    },

    // 14. Invoices Overdue / Due (gst_invoices)
    {
      id: 'invoices-overdue',
      label: 'Invoices Due & Overdue',
      sourceModule: 'gst-invoices',
      sensitive: false,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          invoice_number: string;
          buyer_name: string;
          due_date: string;
          total_amount: string | null;
          status: string;
        }>(
          `select id::text, invoice_number, buyer_name, due_date::text, total_amount::text, status
           from gst_invoices
           where archived_at is null and status not in ('paid', 'cancelled', 'void')
             and due_date is not null and due_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.due_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'gst-invoices',
              sourceLabel: 'Invoices Due & Overdue',
              sourceId: 'invoices-overdue',
              recordId: row.id,
              title: `Invoice ${row.invoice_number} (${row.buyer_name})`,
              date: row.due_date.slice(0, 10),
              kind: 'due' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 7),
              amountOptional: parseAmount(row.total_amount),
              deepLink: `/professional/business/gst-invoices?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: false,
              actionTarget: 'gst_invoices',
            },
          ];
        });
      },
    },

    // 15. Tasks (calendar_events + recurring_reminders + meeting_action_items)
    {
      id: 'tasks',
      label: 'Tasks & Reminders',
      sourceModule: 'calendar-reminders',
      sensitive: false,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          due_date: string;
          kind: string;
          status: string;
          source_module: string;
          deep_link: string;
          action_target: string;
        }>(
          `select id::text, title, starts_at::text as due_date,
                  case when category in ('appointment', 'meeting') then 'appointment' else 'follow-up' end as kind,
                  status, 'calendar-reminders' as source_module,
                  '/personal/plan-learn/calendar-reminders?record=' || id::text as deep_link,
                  'calendar_events' as action_target
           from calendar_events
           where archived_at is null and status not in ('completed', 'done', 'cancelled')
             and starts_at::date <= $1::date
           union all
           select id::text, title, due_date::text as due_date,
                  'due' as kind, status, 'calendar-reminders' as source_module,
                  '/personal/plan-learn/calendar-reminders?tab=reminders&record=' || id::text as deep_link,
                  'recurring_reminders' as action_target
           from recurring_reminders
           where archived_at is null and status not in ('completed', 'done', 'cancelled')
             and due_date <= $1::date
           union all
           select id::text, title || ' (' || owner_name || ')' as title, due_date::text as due_date,
                  'follow-up' as kind, status, 'ai-assistant' as source_module,
                  '/professional/productivity/ai-assistant?tab=meetings&record=' || id::text as deep_link,
                  'meeting_action_items' as action_target
           from meeting_action_items
           where archived_at is null and status not in ('done', 'completed', 'cancelled')
             and due_date is not null and due_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.due_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: row.source_module,
              sourceLabel: 'Tasks & Reminders',
              sourceId: 'tasks',
              recordId: row.id,
              title: row.title,
              date: row.due_date,
              kind: (row.kind as ReminderKind) || 'follow-up',
              severity: computeSeverity(check.daysUntil, 3),
              deepLink: row.deep_link,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: false,
              actionTarget: row.action_target,
            },
          ];
        });
      },
    },

    // 16. Birthdays & Occasions (people_directory + occasion_reminders)
    {
      id: 'birthdays-occasions',
      label: 'Birthdays & Occasions',
      sourceModule: 'people-occasions',
      sensitive: false,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          raw_date: string;
          recurring_annual: boolean;
          amount: string | null;
          action_target: string;
        }>(
          `select id::text, full_name || '''s Birthday' as title, birthday::text as raw_date,
                  true as recurring_annual, null::text as amount, 'people_directory' as action_target
           from people_directory
           where archived_at is null and birthday is not null
           union all
           select id::text, full_name || '''s Anniversary' as title, anniversary::text as raw_date,
                  true as recurring_annual, null::text as amount, 'people_directory' as action_target
           from people_directory
           where archived_at is null and anniversary is not null
           union all
           select id::text, title, occasion_date::text as raw_date,
                  false as recurring_annual, gift_budget::text as amount, 'occasion_reminders' as action_target
           from occasion_reminders
           where archived_at is null and gift_status not in ('done', 'completed', 'gifted')`,
        );
        return res.rows.flatMap((row) => {
          const effectiveDate = row.recurring_annual
            ? nextAnnualOccurrence(row.raw_date, now)
            : row.raw_date.slice(0, 10);
          if (!effectiveDate) return [];
          const check = isWithinRange(effectiveDate, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'people-occasions',
              sourceLabel: 'Birthdays & Occasions',
              sourceId: 'birthdays-occasions',
              recordId: row.id,
              title: row.title,
              date: effectiveDate,
              kind: 'follow-up' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 7),
              amountOptional: parseAmount(row.amount),
              deepLink: `/personal/plan-learn/people-occasions?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: 'upcoming',
              sensitive: false,
              actionTarget: row.action_target,
            },
          ];
        });
      },
    },

    // 17. Vehicle Service & Insurance (vehicles + vehicle_service_logs)
    {
      id: 'vehicle-service-insurance',
      label: 'Vehicle Service & Insurance',
      sourceModule: 'vehicles',
      sensitive: false,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          due_date: string;
          kind: string;
          amount: string | null;
          action_target: string;
        }>(
          `select id::text, name || ' Insurance Expiry' as title,
                  insurance_expiry_date::text as due_date, 'expiry' as kind,
                  null::text as amount, 'vehicles:insurance' as action_target
           from vehicles
           where archived_at is null and status = 'active'
             and insurance_expiry_date is not null and insurance_expiry_date <= $1::date
           union all
           select id::text, name || ' PUC Expiry' as title,
                  puc_expiry_date::text as due_date, 'expiry' as kind,
                  null::text as amount, 'vehicles:puc' as action_target
           from vehicles
           where archived_at is null and status = 'active'
             and puc_expiry_date is not null and puc_expiry_date <= $1::date
           union all
           select s.id::text, coalesce(v.name, 'Vehicle') || ' ' || initcap(s.service_type) || ' Service' as title,
                  s.next_service_date::text as due_date, 'maintenance' as kind,
                  s.cost_inr::text as amount, 'vehicle_service_logs' as action_target
           from vehicle_service_logs s
           left join vehicles v on v.id = s.vehicle_id
           where s.archived_at is null and s.next_service_date is not null
             and s.next_service_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.due_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'vehicles',
              sourceLabel: 'Vehicle Service & Insurance',
              sourceId: 'vehicle-service-insurance',
              recordId: row.id,
              title: row.title,
              date: row.due_date.slice(0, 10),
              kind: (row.kind === 'maintenance' ? 'maintenance' : 'expiry') as ReminderKind,
              severity: computeSeverity(check.daysUntil, 14),
              amountOptional: parseAmount(row.amount),
              deepLink: `/personal/home-things/vehicles?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: 'active',
              sensitive: true,
              actionTarget: row.action_target,
            },
          ];
        });
      },
    },
  ];
}

function createPersonalExtensionSources(): ReminderSource[] {
  return [
    // 18. Health Medicine Schedules, Vaccinations & Visits (Level 2)
    {
      id: 'health-reminders',
      label: 'Health Medicines & Checkups',
      sourceModule: 'health',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          due_date: string;
          kind: string;
          action_target: string;
        }>(
          `select p.id::text,
                  coalesce(h.member_name, 'Member') || ': ' || p.medication_name ||
                    case when coalesce(array_length(p.reminder_times, 1), 0) > 0
                         then ' (' || array_to_string(p.reminder_times, ', ') || ')'
                         else ' (Refill / Schedule)' end as title,
                  coalesce(p.next_refill_date, p.end_date, current_date)::text as due_date,
                  'due' as kind,
                  'health_prescriptions' as action_target
           from health_prescriptions p
           left join health_profiles h on h.id = p.profile_id
           where p.archived_at is null and p.status = 'active'
             and coalesce(p.next_refill_date, p.end_date, current_date) <= $1::date
           union all
           select v.id::text,
                  coalesce(h.member_name, 'Member') || ': ' || v.vaccine_name || ' due' as title,
                  v.next_due_date::text as due_date,
                  'appointment' as kind,
                  'health_vaccinations' as action_target
           from health_vaccinations v
           left join health_profiles h on h.id = v.profile_id
           where v.archived_at is null and v.next_due_date is not null and v.next_due_date <= $1::date
           union all
           select c.id::text,
                  coalesce(h.member_name, 'Member') || ': ' || c.checkup_title as title,
                  c.next_due_date::text as due_date,
                  'appointment' as kind,
                  'health_checkups' as action_target
           from health_checkups c
           left join health_profiles h on h.id = c.profile_id
           where c.archived_at is null and c.next_due_date is not null and c.next_due_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.due_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'health',
              sourceLabel: 'Health Medicines & Checkups',
              sourceId: 'health-reminders',
              recordId: row.id,
              title: row.title,
              date: row.due_date.slice(0, 10),
              kind: (row.kind === 'appointment' ? 'appointment' : 'due') as ReminderKind,
              severity: computeSeverity(check.daysUntil, 7),
              deepLink: `/personal/vault-health/health?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: 'active',
              sensitive: true,
              actionTarget: row.action_target,
            },
          ];
        });
      },
    },

    // 19. Travel Trips & Pre-Trip Document Expiry Checks (Level 2)
    {
      id: 'travel-trips',
      label: 'Travel Trips',
      sourceModule: 'travel',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          trip_name: string;
          destination: string;
          start_date: string;
          budget_inr: string | null;
          status: string;
        }>(
          `select id::text, trip_name, destination, start_date::text, budget_inr::text, status
           from travel_trips
           where archived_at is null and status not in ('completed', 'cancelled')
             and start_date is not null and start_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.start_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'travel',
              sourceLabel: 'Travel Trips',
              sourceId: 'travel-trips',
              recordId: row.id,
              title: `Trip: ${row.trip_name} (${row.destination})`,
              date: row.start_date.slice(0, 10),
              kind: 'appointment' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 14),
              amountOptional: parseAmount(row.budget_inr),
              deepLink: `/personal/plan-learn/travel?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: true,
              actionTarget: 'travel_trips',
            },
          ];
        });
      },
    },

    // 19a. Relocation Core (Tasks, Anchor Dates: Notice/LWD/Move/Joining, Claim Deadlines) — Level 2
    {
      id: 'relocation',
      label: 'Relocation',
      sourceModule: 'relocation',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const items: ReminderItem[] = [];

        const [plansRes, tasksRes, claimsRes] = await Promise.all([
          executeSql<{
            id: string;
            title: string;
            notice_given_on: string | null;
            last_working_day: string | null;
            move_out_date: string | null;
            move_in_date: string | null;
            joining_date: string | null;
            status: string;
          }>(
            `select id::text, title,
                    notice_given_on::text, last_working_day::text,
                    move_out_date::text, move_in_date::text, joining_date::text, status
             from relocation_plans
             where archived_at is null and status in ('planning', 'in_progress')`,
          ).catch(() => ({ rows: [] })),
          executeSql<{
            id: string;
            plan_id: string;
            plan_title: string;
            title: string;
            phase: number;
            due_date: string;
            status: string;
            risk_level: string;
          }>(
            `select t.id::text, t.plan_id::text, p.title as plan_title, t.title, t.phase,
                    t.due_date::text, t.status, t.risk_level
             from relocation_tasks t
             inner join relocation_plans p on p.id = t.plan_id
             where t.archived_at is null and p.archived_at is null
               and p.status in ('planning', 'in_progress')
               and t.status in ('todo', 'doing', 'blocked')
               and t.due_date is not null`,
          ).catch(() => ({ rows: [] })),
          executeSql<{
            id: string;
            plan_id: string;
            plan_title: string;
            item: string;
            actual: string;
            estimate: string;
            claim_status: string;
            claim_deadline: string;
          }>(
            `select c.id::text, c.plan_id::text, p.title as plan_title, c.item,
                    c.actual::text, c.estimate::text, c.claim_status, c.claim_deadline::text
             from relocation_costs c
             inner join relocation_plans p on p.id = c.plan_id
             where c.archived_at is null and p.archived_at is null
               and p.status in ('planning', 'in_progress')
               and c.reimbursable = true
               and c.claim_status not in ('reimbursed', 'rejected', 'not_applicable')
               and c.claim_deadline is not null`,
          ).catch(() => ({ rows: [] })),
        ]);

        const pushAnchor = (
          planId: string,
          suffix: string,
          title: string,
          isoDate: string | null,
          tab: string,
          kind: ReminderKind = 'due',
          lead = 14,
        ) => {
          if (!isoDate) return;
          const dateOnly = isoDate.slice(0, 10);
          const check = isWithinRange(dateOnly, range, now);
          if (!check.include) return;
          items.push({
            sourceId: 'relocation',
            sourceLabel: 'Relocation',
            sourceModule: 'relocation',
            recordId: `${planId}:${suffix}`,
            title,
            date: dateOnly,
            daysUntil: check.daysUntil,
            overdue: check.overdue,
            kind,
            severity: computeSeverity(check.daysUntil, lead),
            deepLink: `/personal/life-events/relocation?tab=${tab}`,
            sensitive: true,
          });
        };

        for (const plan of plansRes.rows) {
          pushAnchor(plan.id, 'notice', `Notice Date (${plan.title})`, plan.notice_given_on, 'exit', 'due', 7);
          pushAnchor(plan.id, 'lwd', `Last Working Day (${plan.title})`, plan.last_working_day, 'exit', 'due', 14);
          pushAnchor(plan.id, 'move-out', `Move-Out Day (${plan.title})`, plan.move_out_date, 'move', 'due', 14);
          pushAnchor(plan.id, 'move-in', `Move-In Day (${plan.title})`, plan.move_in_date, 'housing', 'due', 14);
          pushAnchor(plan.id, 'joining', `Joining Day (${plan.title})`, plan.joining_date, 'joining', 'due', 14);
        }

        for (const task of tasksRes.rows) {
          const dateOnly = task.due_date ? task.due_date.slice(0, 10) : '';
          if (!dateOnly) continue;
          const check = isWithinRange(dateOnly, range, now);
          if (!check.include) continue;
          items.push({
            sourceId: 'relocation',
            sourceLabel: 'Relocation',
            sourceModule: 'relocation',
            recordId: task.id,
            title: `Relocation Task (P${task.phase}): ${task.title}`,
            date: dateOnly,
            daysUntil: check.daysUntil,
            overdue: check.overdue,
            kind: 'follow-up',
            severity: task.status === 'blocked' || task.risk_level === 'high' ? computeSeverity(check.daysUntil, 10) : computeSeverity(check.daysUntil, 7),
            deepLink: `/personal/life-events/relocation?tab=playbook&record=${task.id}`,
            status: task.status,
            sensitive: true,
            actionTarget: 'relocation_tasks',
          });
        }

        for (const claim of claimsRes.rows) {
          const dateOnly = claim.claim_deadline ? claim.claim_deadline.slice(0, 10) : '';
          if (!dateOnly) continue;
          const check = isWithinRange(dateOnly, range, now);
          if (!check.include) continue;
          const amt = Number(claim.actual || 0) || Number(claim.estimate || 0) || undefined;
          items.push({
            sourceId: 'relocation',
            sourceLabel: 'Relocation',
            sourceModule: 'relocation',
            recordId: claim.id,
            title: `Reimbursement Claim Deadline: ${claim.item} (${claim.plan_title})`,
            date: dateOnly,
            daysUntil: check.daysUntil,
            overdue: check.overdue,
            kind: 'due',
            severity: computeSeverity(check.daysUntil, 10),
            amountOptional: amt,
            deepLink: `/personal/life-events/relocation?tab=costs&record=${claim.id}`,
            status: claim.claim_status,
            sensitive: true,
          });
        }

        return items;
      },
    },

    // 19b. Relocation — Exit & Settlement (Notice, LWD, Two Clocks, Handover, Documents, Insurance Gap) — Level 2
    {
      id: 'relocation-exit-settlement',
      label: 'Relocation Exit & Settlement',
      sourceModule: 'relocation',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const todayIso = toDateOnly(now);
        const items: ReminderItem[] = [];

        const [exitRes, handoverRes] = await Promise.all([
          executeSql<{
            id: string;
            plan_id: string;
            plan_title: string;
            resignation_letter_date: string | null;
            last_working_day: string | null;
            relieving_date: string | null;
            company_fnf_policy_days: number;
            clock_a_start_mode: string;
            clock_a_custom_start: string | null;
            gratuity_payable_date: string | null;
            tax_documents: ExitTaxDocumentItem[] | null;
            insurance_benefits: Partial<InsuranceBenefitsState> | null;
          }>(
            `select e.id::text, e.plan_id::text, p.title as plan_title,
                    e.resignation_letter_date::text, e.last_working_day::text, e.relieving_date::text,
                    e.company_fnf_policy_days, e.clock_a_start_mode, e.clock_a_custom_start::text,
                    e.gratuity_payable_date::text, e.tax_documents, e.insurance_benefits
             from relocation_exit_plans e
             join relocation_plans p on p.id = e.plan_id
             where e.archived_at is null and p.archived_at is null and p.status <> 'archived'`,
          ),
          executeSql<{
            id: string;
            plan_id: string;
            title: string;
            receiver_name: string;
            status: string;
            due_date: string;
          }>(
            `select h.id::text, h.plan_id::text, h.title, h.receiver_name, h.status, h.due_date::text
             from relocation_handover_items h
             join relocation_plans p on p.id = h.plan_id
             where h.archived_at is null and p.archived_at is null
               and h.status not in ('handed_over', 'verified')
               and h.due_date is not null and h.due_date <= $1::date`,
            [range.to.slice(0, 10)],
          ),
        ]);

        const pushMilestone = (
          recordId: string,
          title: string,
          dateStr: string | null | undefined,
          kind: ReminderKind,
          leadDays = 7,
          status = 'pending',
          actionTarget = 'relocation_exit_plans',
        ) => {
          if (!dateStr) return;
          const clean = dateStr.slice(0, 10);
          const check = isWithinRange(clean, range, now);
          if (!check.include) return;
          items.push({
            sourceModule: 'relocation',
            sourceLabel: 'Relocation Exit & Settlement',
            sourceId: 'relocation-exit-settlement',
            recordId,
            title,
            date: clean,
            kind,
            severity: computeSeverity(check.daysUntil, leadDays),
            deepLink: `/personal/life-events/relocation?tab=exit`,
            overdue: check.overdue,
            daysUntil: check.daysUntil,
            status,
            sensitive: true,
            actionTarget,
          });
        };

        for (const row of exitRes.rows) {
          const prefix = `Exit (${row.plan_title})`;
          pushMilestone(
            `${row.id}:notice`,
            `${prefix}: Resignation / Transfer Notice Date`,
            row.resignation_letter_date,
            'due',
            7,
          );
          pushMilestone(
            `${row.id}:lwd`,
            `${prefix}: Last Working Day`,
            row.last_working_day,
            'due',
            14,
          );
          pushMilestone(
            `${row.id}:relieving`,
            `${prefix}: Relieving Date`,
            row.relieving_date,
            'due',
            7,
          );

          const clocks = computeExitClocks(
            {
              lastWorkingDay: row.last_working_day ? row.last_working_day.slice(0, 10) : null,
              relievingDate: row.relieving_date ? row.relieving_date.slice(0, 10) : null,
              clockAStartMode: (row.clock_a_start_mode as ClockAStartMode) || 'last_working_day',
              clockACustomStart: row.clock_a_custom_start
                ? row.clock_a_custom_start.slice(0, 10)
                : null,
              gratuityPayableDate: row.gratuity_payable_date
                ? row.gratuity_payable_date.slice(0, 10)
                : null,
              companyFnfPolicyDays: Number(row.company_fnf_policy_days ?? 45),
            },
            todayIso,
            DEFAULT_EXIT_SETTLEMENT_REFERENCE,
          );

          pushMilestone(
            `${row.id}:clock-a`,
            `${prefix}: Clock A — Statutory Wages Due (Code on Wages s.17(2))`,
            clocks.clockA.dueDate,
            'due',
            3,
          );
          pushMilestone(
            `${row.id}:clock-a-policy`,
            `${prefix}: Company Stated F&F Policy Deadline`,
            clocks.clockA.companyPolicyDueDate ?? null,
            'due',
            7,
          );
          pushMilestone(
            `${row.id}:clock-b`,
            `${prefix}: Clock B — Gratuity 30-Day Statutory Window`,
            clocks.clockB.dueDate,
            'due',
            7,
          );

          // Missing Exit & Tax Documents
          const lwdBase = row.last_working_day ? row.last_working_day.slice(0, 10) : null;
          if (lwdBase && Array.isArray(row.tax_documents)) {
            for (const doc of row.tax_documents) {
              if (!doc || doc.status === 'received_in_vault') continue;
              const docDue = addDaysIso(lwdBase, Number(doc.dueAfterLwdDays ?? 14));
              pushMilestone(
                `${row.id}:doc:${doc.key}`,
                `${prefix}: Collect ${doc.label}`,
                docDue,
                'expiry',
                7,
                doc.status || 'missing',
              );
            }
          }

          // Insurance gap cover & new employer enrolment deadlines
          if (row.insurance_benefits && typeof row.insurance_benefits === 'object') {
            pushMilestone(
              `${row.id}:ins-health-end`,
              `${prefix}: Group Health Cover Ends (Arrange Gap Cover)`,
              row.insurance_benefits.groupHealthEndDate,
              'expiry',
              14,
            );
            pushMilestone(
              `${row.id}:ins-new-enrol`,
              `${prefix}: New Employer Insurance Enrolment Deadline`,
              row.insurance_benefits.newEmployerEnrolmentDeadline,
              'due',
              7,
            );
          }
        }

        for (const h of handoverRes.rows) {
          pushMilestone(
            h.id,
            `Handover: ${h.title}${h.receiver_name ? ` → ${h.receiver_name}` : ''}`,
            h.due_date,
            'due',
            5,
            h.status,
            'relocation_handover_items',
          );
        }

        return items;
      },
    },

    // 19c. Relocation — Housing (Landlord Notice, Deposit Refund, Scheduled Visits, Agreement Milestones) — Level 2
    {
      id: 'relocation-housing',
      label: 'Relocation Housing',
      sourceModule: 'relocation',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const todayIso = toDateOnly(now);
        const items: ReminderItem[] = [];

        const [housingRes, visitsRes] = await Promise.all([
          executeSql<{
            id: string;
            plan_id: string;
            plan_title: string;
            dest_state: string;
            move_out_date: string | null;
            old_home_exit: Record<string, unknown> | null;
            agreement_move_in: Record<string, unknown> | null;
          }>(
            `select h.id::text, h.plan_id::text, p.title as plan_title, p.dest_state,
                    p.move_out_date::text, h.old_home_exit, h.agreement_move_in
             from relocation_housing_plans h
             join relocation_plans p on p.id = h.plan_id
             where h.archived_at is null and p.archived_at is null and p.status <> 'archived'`,
          ),
          executeSql<{
            id: string;
            plan_id: string;
            plan_title: string;
            title: string;
            locality: string;
            stage: string;
            visit_scheduled_at: string;
          }>(
            `select l.id::text, l.plan_id::text, p.title as plan_title, l.title, l.locality,
                    l.stage, l.visit_scheduled_at::text
             from relocation_housing_listings l
             join relocation_plans p on p.id = l.plan_id
             where l.archived_at is null and p.archived_at is null and p.status <> 'archived'
               and l.stage not in ('rejected')
               and l.visit_scheduled_at is not null
               and l.visit_scheduled_at::date <= $1::date`,
            [range.to.slice(0, 10)],
          ),
        ]);

        const pushHousingItem = (
          recordId: string,
          title: string,
          dateStr: string | null | undefined,
          kind: ReminderKind,
          leadDays = 7,
          amountOptional?: number,
          status = 'pending',
        ) => {
          if (!dateStr) return;
          const clean = dateStr.slice(0, 10);
          const check = isWithinRange(clean, range, now);
          if (!check.include) return;
          items.push({
            sourceModule: 'relocation',
            sourceLabel: 'Relocation Housing',
            sourceId: 'relocation-housing',
            recordId,
            title,
            date: clean,
            kind,
            severity: computeSeverity(check.daysUntil, leadDays),
            amountOptional,
            deepLink: `/personal/life-events/relocation?tab=housing`,
            overdue: check.overdue,
            daysUntil: check.daysUntil,
            status,
            sensitive: true,
            actionTarget: 'relocation_housing_plans',
          });
        };

        for (const row of housingRes.rows) {
          const prefix = `Housing (${row.plan_title})`;
          const exitState = normalizeOldHomeExit(row.old_home_exit);
          const agreementState = normalizeAgreementMoveIn(row.agreement_move_in, row.dest_state);

          // 1. Landlord notice deadline (only if not yet sent or acknowledged)
          if (!exitState.noticeSentDate && !exitState.noticeAcknowledged) {
            const notice = computeNoticeDueDate({
              moveOutDate: row.move_out_date ? row.move_out_date.slice(0, 10) : null,
              leaseNoticePeriodDays: exitState.leaseNoticePeriodDays,
              customNoticeDueDate: exitState.customNoticeDueDate,
              noticeSentDate: exitState.noticeSentDate,
              noticeAcknowledged: exitState.noticeAcknowledged,
              todayIso,
            });
            if (notice.effectiveDueDate) {
              pushHousingItem(
                `${row.id}:landlord-notice`,
                `${prefix}: Landlord Notice Deadline${exitState.landlordName ? ` (${exitState.landlordName})` : ''}`,
                notice.effectiveDueDate,
                'due',
                7,
              );
            }
          }

          // 2. Old Home deposit refund expected date
          if (exitState.deposit.status !== 'received' && exitState.deposit.expectedRefundDate) {
            const depSummary = computeDepositSummary(exitState.deposit);
            pushHousingItem(
              `${row.id}:deposit-refund`,
              `${prefix}: Security Deposit Refund Expected`,
              exitState.deposit.expectedRefundDate,
              'due',
              7,
              depSummary.outstandingReceivableInr > 0
                ? depSummary.outstandingReceivableInr
                : undefined,
              exitState.deposit.status,
            );
          }

          // 3. Agreement & move-in milestones
          if (!agreementState.policeVerificationDone && agreementState.policeVerificationDueDate) {
            pushHousingItem(
              `${row.id}:police-verification`,
              `${prefix}: Tenant Police Verification Due`,
              agreementState.policeVerificationDueDate,
              'due',
              7,
            );
          }
          if (agreementState.registrationDate) {
            pushHousingItem(
              `${row.id}:agreement-registration`,
              `${prefix}: Lease Stamp Duty & Registration`,
              agreementState.registrationDate,
              'due',
              7,
            );
          }
          if (agreementState.lockInEndDate) {
            pushHousingItem(
              `${row.id}:lock-in-end`,
              `${prefix}: Lease Lock-In Period Ends`,
              agreementState.lockInEndDate,
              'expiry',
              14,
            );
          }
          if (agreementState.renewalOrEscalationDate) {
            pushHousingItem(
              `${row.id}:lease-renewal`,
              `${prefix}: Lease Renewal / Rent Escalation Milestone`,
              agreementState.renewalOrEscalationDate,
              'expiry',
              30,
            );
          }
          if (agreementState.societyMoveIn.liftBookingDate && !agreementState.societyMoveIn.liftBooked) {
            pushHousingItem(
              `${row.id}:lift-booking`,
              `${prefix}: Society Move-In Lift Booking`,
              agreementState.societyMoveIn.liftBookingDate,
              'appointment',
              3,
            );
          }
        }

        // 4. Scheduled property visits
        for (const v of visitsRes.rows) {
          pushHousingItem(
            `${v.id}:visit`,
            `Home Visit (${v.plan_title}): ${v.title}${v.locality ? ` · ${v.locality}` : ''}`,
            v.visit_scheduled_at,
            'appointment',
            3,
            undefined,
            v.stage,
          );
        }

        return items;
      },
    },
    // 19e. Relocation Move & Transport Milestones (Level 2: packing, movers, travel, temp-stay checkout, claim deadlines)
    {
      id: 'relocation-move',
      label: 'Relocation Move & Transport',
      sourceModule: 'relocation',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const items: ReminderItem[] = [];

        const moveRes = await executeSql<{
          id: string;
          plan_id: string;
          plan_title: string;
          packing_meta: unknown;
          mover_meta: unknown;
          transport_plan: unknown;
          temp_stay_plan: unknown;
          insurance_claims: unknown;
        }>(
          `select mp.id::text, mp.plan_id::text, p.title as plan_title,
                  mp.packing_meta, mp.mover_meta, mp.transport_plan,
                  mp.temp_stay_plan, mp.insurance_claims
           from relocation_move_plans mp
           join relocation_plans p on p.id = mp.plan_id
           where mp.archived_at is null and p.archived_at is null and p.status <> 'archived'`,
        );

        const pushMoveItem = (
          recordId: string,
          title: string,
          dateStr: string | null | undefined,
          kind: ReminderKind,
          leadDays = 7,
          amountOptional?: number,
          status = 'pending',
        ) => {
          if (!dateStr) return;
          const clean = dateStr.slice(0, 10);
          const check = isWithinRange(clean, range, now);
          if (!check.include) return;
          items.push({
            sourceModule: 'relocation',
            sourceLabel: 'Relocation Move & Transport',
            sourceId: 'relocation-move',
            recordId,
            title,
            date: clean,
            kind,
            severity: computeSeverity(check.daysUntil, leadDays),
            amountOptional,
            deepLink: `/personal/life-events/relocation?tab=move`,
            overdue: check.overdue,
            daysUntil: check.daysUntil,
            status,
            sensitive: true,
            actionTarget: 'relocation_move_plans',
          });
        };

        for (const row of moveRes.rows) {
          const prefix = `Move (${row.plan_title})`;
          const packing = normalizePackingMeta(row.packing_meta);
          const mover = normalizeMoverMeta(row.mover_meta);
          const transport = normalizeTransportPlan(row.transport_plan);
          const tempStay = normalizeTempStayPlan(row.temp_stay_plan);
          const insurance = normalizeInsuranceClaimsPlan(row.insurance_claims);

          // 1. Packing milestones
          if (packing.packingStartDate) {
            pushMoveItem(
              `${row.id}:packing-start`,
              `${prefix}: Start Room-by-Room Packing`,
              packing.packingStartDate,
              'follow-up',
              5,
            );
          }
          if (packing.packingCompleteTargetDate) {
            pushMoveItem(
              `${row.id}:packing-cutoff`,
              `${prefix}: Packing Completion Cutoff`,
              packing.packingCompleteTargetDate,
              'due',
              3,
            );
          }

          // 2. Mover dates & pending payments
          if (mover.surveyDate) {
            pushMoveItem(
              `${row.id}:mover-survey`,
              `${prefix}: Mover Pre-Move Survey`,
              mover.surveyDate,
              'appointment',
              3,
            );
          }
          if (mover.pickupDate) {
            pushMoveItem(
              `${row.id}:mover-pickup`,
              `${prefix}: Movers Pickup & Loading Day`,
              mover.pickupDate,
              'appointment',
              5,
            );
          }
          if (mover.expectedDeliveryDate) {
            pushMoveItem(
              `${row.id}:mover-delivery`,
              `${prefix}: Movers Expected Delivery`,
              mover.expectedDeliveryDate,
              'appointment',
              3,
            );
          }
          for (const pay of mover.payments) {
            if (pay.status !== 'paid' && pay.dueDate) {
              pushMoveItem(
                `${row.id}:mover-pay:${pay.id}`,
                `${prefix}: Mover Payment Due — ${pay.milestone}`,
                pay.dueDate,
                'due',
                3,
                pay.amount > 0 ? pay.amount : undefined,
              );
            }
          }

          // 3. Transport dates (people, vehicle, pets)
          for (const tkt of transport.peopleTickets) {
            if (tkt.departDate) {
              pushMoveItem(
                `${row.id}:travel:${tkt.id}`,
                `${prefix}: Travel (${tkt.travellerName} · ${tkt.mode.toUpperCase()})`,
                tkt.departDate,
                'appointment',
                3,
                tkt.costInr > 0 ? tkt.costInr : undefined,
              );
            }
          }
          if (transport.ownVehicle.mode !== 'none' && transport.ownVehicle.dispatchDate) {
            pushMoveItem(
              `${row.id}:vehicle-dispatch`,
              `${prefix}: Vehicle Dispatch (${transport.ownVehicle.vehicleLabel || transport.ownVehicle.mode})`,
              transport.ownVehicle.dispatchDate,
              'appointment',
              4,
            );
          }
          if (transport.pets.hasPets && transport.pets.fitToFlyCertDate) {
            pushMoveItem(
              `${row.id}:pet-cert`,
              `${prefix}: Pet Fit-to-Travel Vet Certificate`,
              transport.pets.fitToFlyCertDate,
              'due',
              5,
            );
          }

          // 4. Temporary stay check-in & checkout dates
          for (const opt of tempStay.options) {
            if (!opt.chosen) continue;
            if (opt.checkIn) {
              pushMoveItem(
                `${row.id}:stay-checkin:${opt.id}`,
                `${prefix}: Temporary Stay Check-In (${opt.name})`,
                opt.checkIn,
                'appointment',
                3,
              );
            }
            if (opt.checkOut) {
              pushMoveItem(
                `${row.id}:stay-checkout:${opt.id}`,
                `${prefix}: Temporary Stay Check-Out (${opt.name})`,
                opt.checkOut,
                'due',
                3,
              );
            }
          }

          // 5. Transit insurance damage claim deadlines
          for (const dmg of insurance.damageLog) {
            if (dmg.status !== 'settled' && dmg.status !== 'rejected' && dmg.claimDeadlineDate) {
              pushMoveItem(
                `${row.id}:damage-claim:${dmg.id}`,
                `${prefix}: Transit Insurance Claim Deadline — ${dmg.itemOrBoxRef || dmg.description}`,
                dmg.claimDeadlineDate,
                'due',
                5,
                dmg.estimatedLossInr > 0 ? dmg.estimatedLossInr : undefined,
                dmg.status,
              );
            }
          }
        }

        return items;
      },
    },

    // 23. Relocation Settle-in (KYC deadlines, utility start dates, school admission milestones) (Level 2)
    {
      id: 'relocation-settle-in',
      label: 'Relocation Settle-in',
      sourceModule: 'relocation',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const items: ReminderItem[] = [];

        const pushSettleItem = (
          recordId: string,
          title: string,
          dueDate: string | null | undefined,
          kind: ReminderKind,
          warnDays = 5,
          amountOptional?: number,
          actionTarget = 'relocation_settle_in_plans',
        ) => {
          if (!dueDate) return;
          const dateOnly = dueDate.slice(0, 10);
          const check = isWithinRange(dateOnly, range, now);
          if (!check.include) return;
          items.push({
            sourceModule: 'relocation',
            sourceLabel: 'Relocation Settle-in',
            sourceId: 'relocation-settle-in',
            recordId,
            title,
            date: dateOnly,
            kind,
            severity: computeSeverity(check.daysUntil, warnDays),
            amountOptional,
            deepLink: `/personal/life-events/relocation?tab=settle-in`,
            overdue: check.overdue,
            daysUntil: check.daysUntil,
            status: 'active',
            sensitive: true,
            actionTarget,
          });
        };

        // 1. Open KYC/address update deadlines
        const kycRes = await executeSql<{
          id: string;
          entity_name: string;
          due_date: string;
          plan_title: string;
        }>(
          `select k.id::text, k.entity_name, k.due_date::text, p.title as plan_title
           from relocation_kyc_entries k
           join relocation_plans p on p.id = k.plan_id
           where k.archived_at is null and p.archived_at is null and p.status <> 'archived'
             and k.status not in ('verified', 'not_applicable')
             and k.due_date is not null and k.due_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        for (const r of kycRes.rows) {
          pushSettleItem(
            r.id,
            `${r.plan_title}: KYC / Address Update — ${r.entity_name}`,
            r.due_date,
            'due',
            5,
            undefined,
            'relocation_kyc_entries',
          );
        }

        // 2. Utility start dates & school admission milestones from settle-in plan
        const spRes = await executeSql<{
          id: string;
          plan_title: string;
          utilities_services: unknown;
          local_life: unknown;
        }>(
          `select sp.id::text, p.title as plan_title, sp.utilities_services, sp.local_life
           from relocation_settle_in_plans sp
           join relocation_plans p on p.id = sp.plan_id
           where sp.archived_at is null and p.archived_at is null and p.status <> 'archived'`,
        );
        for (const row of spRes.rows) {
          const utils = normalizeUtilitiesServicesPlan(row.utilities_services);
          for (const svc of utils.services) {
            if (svc.status !== 'active' && svc.status !== 'not_applicable' && svc.startDate) {
              pushSettleItem(
                `${row.id}:util:${svc.key}`,
                `${row.plan_title}: Utility Setup — ${svc.label}`,
                svc.startDate,
                'due',
                3,
                svc.monthlyCost > 0 ? svc.monthlyCost : undefined,
              );
            }
          }
          const local = normalizeLocalLifePlan(row.local_life);
          if (local.school.applicable) {
            for (const ms of local.school.milestones) {
              if (ms.status !== 'done' && ms.status !== 'not_applicable' && ms.dueDate) {
                pushSettleItem(
                  `${row.id}:school:${ms.key}`,
                  `${row.plan_title}: School Milestone — ${ms.label}`,
                  ms.dueDate,
                  'due',
                  7,
                );
              }
            }
          }
        }

        return items;
      },
    },

    // 24. Relocation Joining & Access (BGV target, insurance cut-off, Access SLA / Overdue Escalation, 30-60-90) (Level 2)
    {
      id: 'relocation-joining',
      label: 'Relocation Joining & Access',
      sourceModule: 'relocation',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const todayIso = toDateOnly(now);
        const items: ReminderItem[] = [];

        const pushJoinItem = (
          recordId: string,
          title: string,
          dueDate: string | null | undefined,
          kind: ReminderKind,
          warnDays = 5,
          actionTarget = 'relocation_joining_plans',
        ) => {
          if (!dueDate) return;
          const dateOnly = dueDate.slice(0, 10);
          const check = isWithinRange(dateOnly, range, now);
          if (!check.include) return;
          items.push({
            sourceModule: 'relocation',
            sourceLabel: 'Relocation Joining & Access',
            sourceId: 'relocation-joining',
            recordId,
            title,
            date: dateOnly,
            kind,
            severity: computeSeverity(check.daysUntil, warnDays),
            deepLink: `/personal/life-events/relocation?tab=joining`,
            overdue: check.overdue,
            daysUntil: check.daysUntil,
            status: 'active',
            sensitive: true,
            actionTarget,
          });
        };

        // 1. Insurance enrolment cut-off, BGV target date, and 30-60-90 check-in dates
        const jpRes = await executeSql<{
          id: string;
          plan_title: string;
          insurance_enrolment_deadline: string | null;
          bgv_tracker: unknown;
          plan_30_60_90: unknown;
        }>(
          `select jp.id::text, p.title as plan_title, jp.insurance_enrolment_deadline::text,
                  jp.bgv_tracker, jp.plan_30_60_90
           from relocation_joining_plans jp
           join relocation_plans p on p.id = jp.plan_id
           where jp.archived_at is null and p.archived_at is null and p.status <> 'archived'`,
        );

        for (const row of jpRes.rows) {
          if (row.insurance_enrolment_deadline) {
            pushJoinItem(
              `${row.id}:ins-cutoff`,
              `${row.plan_title}: Group Insurance Enrolment Cut-Off (Add Dependants)`,
              row.insurance_enrolment_deadline,
              'due',
              7,
            );
          }
          const bgv = normalizeBgvTracker(row.bgv_tracker);
          if (bgv.status !== 'cleared' && bgv.targetCompletionDate) {
            pushJoinItem(
              `${row.id}:bgv-target`,
              `${row.plan_title}: BGV Target Completion (${bgv.vendorName || 'Vendor'})`,
              bgv.targetCompletionDate,
              'follow-up',
              5,
            );
          }
          const p306090 = normalizePlan306090(row.plan_30_60_90);
          const phases: Array<[string, string, typeof p306090.day30]> = [
            ['day30', 'Day 30 Check-in', p306090.day30],
            ['day60', 'Day 60 Check-in', p306090.day60],
            ['day90', 'Day 90 Check-in', p306090.day90],
          ];
          for (const [k, label, ph] of phases) {
            if (!ph.completed && ph.checkinDate) {
              pushJoinItem(
                `${row.id}:${k}`,
                `${row.plan_title}: ${label}`,
                ph.checkinDate,
                'appointment',
                5,
              );
            }
          }
        }

        // 2. Access requests SLA due dates & overdue escalation alerts
        const arRes = await executeSql<{
          id: string;
          system_name: string;
          ticket_id: string;
          requested_on: string;
          sla_days: number;
          sla_due_date: string | null;
          status: AccessRequestStatus;
          escalated_on: string | null;
          plan_title: string;
        }>(
          `select a.id::text, a.system_name, a.ticket_id, a.requested_on::text, a.sla_days,
                  a.sla_due_date::text, a.status, a.escalated_on::text, p.title as plan_title
           from relocation_access_requests a
           join relocation_plans p on p.id = a.plan_id
           where a.archived_at is null and p.archived_at is null and p.status <> 'archived'
             and a.status not in ('provisioned', 'rejected')`,
        );

        for (const r of arRes.rows) {
          const sla = computeAccessRequestSla({
            requestedOn: r.requested_on,
            slaDays: r.sla_days,
            slaDueDate: r.sla_due_date,
            status: r.status,
            escalatedOn: r.escalated_on,
            todayIso,
          });
          const ticketPart = r.ticket_id ? ` [${r.ticket_id}]` : '';
          const escTag = sla.needsEscalation ? ' — OVERDUE ESCALATE' : '';
          pushJoinItem(
            r.id,
            `${r.plan_title}: Access SLA — ${r.system_name}${ticketPart}${escTag}`,
            sla.effectiveDueDate,
            'follow-up',
            2,
            'relocation_access_requests',
          );
        }

        return items;
      },
    },
  ];
}

function createProfessionalExtensionSources(): ReminderSource[] {
  return [
    // 20. Risk & Compliance Overdue / Upcoming Reviews (Level 2)
    {
      id: 'risk-overdue',
      label: 'Risk & Compliance Reviews',
      sourceModule: 'risk-compliance',
      sensitive: true,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          due_date: string;
          status: string;
          risk_score: number;
          action_target: string;
        }>(
          `select id::text, title, review_due_date::text as due_date, status, risk_score,
                  'risk_register_items' as action_target
           from risk_register_items
           where archived_at is null and status not in ('closed', 'mitigated')
             and review_due_date is not null and review_due_date <= $1::date
           union all
           select id::text, framework || ' ' || control_code || ': ' || title as title,
                  next_review_date::text as due_date, status, 12 as risk_score,
                  'compliance_controls' as action_target
           from compliance_controls
           where archived_at is null and status not in ('not_applicable')
             and next_review_date is not null and next_review_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.due_date, range, now);
          if (!check.include) return [];
          const baseSeverity = computeSeverity(check.daysUntil, 14);
          return [
            {
              sourceModule: 'risk-compliance',
              sourceLabel: 'Risk & Compliance Reviews',
              sourceId: 'risk-overdue',
              recordId: row.id,
              title: row.title,
              date: row.due_date.slice(0, 10),
              kind: 'due' as ReminderKind,
              severity: Number(row.risk_score) >= 15 || check.overdue ? 'high' : baseSeverity,
              deepLink: `/professional/network-security/risk-compliance?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: true,
              actionTarget: row.action_target,
            },
          ];
        });
      },
    },

    // 21. Certifications & CPE Renewals
    {
      id: 'cert-renewals',
      label: 'Certification & CPE Renewals',
      sourceModule: 'certifications-cpe',
      sensitive: false,
      async getItems(range) {
        const now = range.now ?? new Date();
        const res = await executeSql<{
          id: string;
          title: string;
          due_date: string;
          amount: string | null;
          status: string;
          action_target: string;
        }>(
          `select id::text, name || ' (' || issuer || ') Expiry' as title,
                  expiry_date::text as due_date, renewal_cost_inr::text as amount, status,
                  'certifications_held' as action_target
           from certifications_held
           where archived_at is null and status <> 'retired'
             and expiry_date is not null and expiry_date <= $1::date
           union all
           select id::text, certification_name || ' CPE Cycle Renewal' as title,
                  renewal_date::text as due_date, renewal_cost_inr::text as amount, status,
                  'cert_cpe_entries' as action_target
           from cert_cpe_entries
           where archived_at is null and renewal_date is not null and renewal_date <= $1::date`,
          [range.to.slice(0, 10)],
        );
        return res.rows.flatMap((row) => {
          const check = isWithinRange(row.due_date, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'certifications-cpe',
              sourceLabel: 'Certification & CPE Renewals',
              sourceId: 'cert-renewals',
              recordId: row.id,
              title: row.title,
              date: row.due_date.slice(0, 10),
              kind: 'expiry' as ReminderKind,
              severity: computeSeverity(check.daysUntil, 30),
              amountOptional: parseAmount(row.amount),
              deepLink: `/professional/productivity-knowledge/certifications-cpe?record=${row.id}`,
              overdue: check.overdue,
              daysUntil: check.daysUntil,
              status: row.status,
              sensitive: false,
              actionTarget: row.action_target,
            },
          ];
        });
      },
    },

    // 22. FinOps Budget Threshold & Forecast Alerts
    {
      id: 'finops-budgets',
      label: 'FinOps Budget Alerts',
      sourceModule: 'iac-drift-cost',
      sensitive: false,
      async getItems(range) {
        const now = range.now ?? new Date();
        const todayStr = toDateOnly(now);
        const res = await executeSql<{
          id: string;
          budget_name: string;
          provider: string;
          period_month: string;
          monthly_limit_usd: string;
          current_spend_usd: string;
          forecast_spend_usd: string;
          alert_threshold_pct: number;
          status: string;
        }>(
          `select id::text, budget_name, provider, period_month,
                  monthly_limit_usd::text, current_spend_usd::text,
                  forecast_spend_usd::text, alert_threshold_pct, status
           from finops_budgets
           where archived_at is null
             and (
               status in ('warning', 'breached')
               or (
                 monthly_limit_usd > 0
                 and (
                   (current_spend_usd / monthly_limit_usd * 100) >= alert_threshold_pct
                   or (forecast_spend_usd / monthly_limit_usd * 100) >= alert_threshold_pct
                 )
               )
             )`,
        );
        return res.rows.flatMap((row) => {
          const limit = Number(row.monthly_limit_usd || 0);
          const actual = Number(row.current_spend_usd || 0);
          const forecast = Number(row.forecast_spend_usd || actual);
          const pct = limit > 0 ? Math.round((Math.max(actual, forecast) / limit) * 100) : 0;
          const isBreached = row.status === 'breached' || pct >= 100;
          const check = isWithinRange(todayStr, range, now);
          if (!check.include) return [];
          return [
            {
              sourceModule: 'iac-drift-cost',
              sourceLabel: 'FinOps Budget Alerts',
              sourceId: 'finops-budgets',
              recordId: row.id,
              title: `${row.budget_name} (${row.provider.toUpperCase()}) ${isBreached ? 'BREACHED' : 'WARNING'}: $${actual.toFixed(0)} actual / $${forecast.toFixed(0)} forecast vs $${limit.toFixed(0)} (${pct}%)`,
              date: todayStr,
              kind: 'due' as ReminderKind,
              severity: isBreached ? 'high' : 'medium',
              amountOptional: actual,
              deepLink: `/professional/cloud-platform/iac-drift-cost?tab=budgets&record=${row.id}`,
              overdue: isBreached,
              daysUntil: 0,
              status: row.status,
              sensitive: false,
              actionTarget: 'finops_budgets',
            },
          ];
        });
      },
    },
  ];
}

let builtinsRegistered = false;

export function ensureBuiltinReminderSourcesRegistered(): void {
  if (builtinsRegistered) {
    // Re-ensure all builtins exist even if tests called clearReminderSources()
    const existing = new Set(getRegisteredReminderSources().map((s) => s.id));
    if (
      BUILTIN_REMINDER_SOURCE_IDS.every((id) => existing.has(id)) &&
      existing.has('health-reminders') &&
      existing.has('travel-trips') &&
      existing.has('relocation') &&
      existing.has('relocation-exit-settlement') &&
      existing.has('relocation-housing') &&
      existing.has('relocation-move') &&
      existing.has('relocation-settle-in') &&
      existing.has('relocation-joining') &&
      existing.has('risk-overdue') &&
      existing.has('cert-renewals') &&
      existing.has('finops-budgets')
    ) {
      return;
    }
  }
  for (const src of createBuiltinSources()) {
    registerReminderSource(src);
  }
  for (const src of createPersonalExtensionSources()) {
    registerReminderSource(src);
  }
  for (const src of createProfessionalExtensionSources()) {
    registerReminderSource(src);
  }
  builtinsRegistered = true;
}

export interface AggregateRemindersOptions {
  from?: string;
  to?: string;
  includeOverdue?: boolean;
  moduleFilter?: string;
  kindFilter?: ReminderKind | 'all';
  onlyOverdue?: boolean;
  page?: number;
  pageSize?: number;
  level2Unlocked?: boolean;
  sensitiveModuleOverrides?: Record<string, ModuleOverrideEntry> | null;
  now?: Date;
}

export interface AggregatedRemindersResult {
  items: ReminderItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sourcesQueried: number;
  range: { from: string; to: string };
}

/**
 * Queries all registered ReminderSources concurrently via `Promise.all` (one query per source),
 * applies admin advance-notice rules, enforces Level 2 sensitive redaction when locked,
 * and returns a paginated, sorted list.
 */
export async function aggregateReminders(
  options: AggregateRemindersOptions = {},
): Promise<AggregatedRemindersResult> {
  await ensureDatabaseMigrated();
  ensureBuiltinReminderSourcesRegistered();

  const now = options.now ?? new Date();
  const from = options.from || toDateOnly(now);
  const to = options.to || toDateOnly(addDays(now, 30));
  const range: ReminderRange = {
    from,
    to,
    includeOverdue: options.includeOverdue ?? true,
    now,
  };

  let alertRules: AlertRulesConfig = DEFAULT_ALERT_RULES;
  try {
    const resolved = await getResolvedSetting('alerts.rules');
    if (resolved?.value) {
      const parsed = JSON.parse(resolved.value) as Partial<AlertRulesConfig>;
      alertRules = { ...DEFAULT_ALERT_RULES, ...parsed };
    }
  } catch {
    alertRules = DEFAULT_ALERT_RULES;
  }

  const sources = getRegisteredReminderSources();
  const perSourceArrays = await Promise.all(
    sources.map(async (source) => {
      try {
        const raw = await source.getItems(range);
        const leadDays = getAdvanceNoticeForSource(source.id, alertRules);
        return raw.map((item) => {
          const isSens =
            Boolean(item.sensitive) ||
            Boolean(source.sensitive) ||
            isSensitiveModuleSlug(item.sourceModule, options.sensitiveModuleOverrides);
          const dUntil =
            typeof item.daysUntil === 'number'
              ? item.daysUntil
              : daysBetween(parseDateValue(item.date) ?? now, now);
          const severity = computeSeverity(dUntil, leadDays);
          const locked = isSens && !options.level2Unlocked;

          return {
            ...item,
            sourceId: item.sourceId || source.id,
            sourceLabel: item.sourceLabel || source.label,
            title:
              locked && source.id === 'relocation'
                ? 'Relocation reminder (Level 2 locked)'
                : locked && source.id === 'relocation-exit-settlement'
                  ? 'Exit & Settlement reminder (Level 2 locked)'
                  : locked && source.id === 'relocation-housing'
                    ? 'Relocation Housing reminder (Level 2 locked)'
                    : locked && source.id === 'relocation-move'
                      ? 'Relocation Move & Transport reminder (Level 2 locked)'
                      : locked && source.id === 'relocation-settle-in'
                        ? 'Relocation Settle-in reminder (Level 2 locked)'
                        : locked && source.id === 'relocation-joining'
                          ? 'Relocation Joining & Access reminder (Level 2 locked)'
                          : item.title,
            daysUntil: dUntil,
            overdue: dUntil < 0,
            advanceNoticeDays: leadDays,
            severity,
            sensitive: isSens,
            locked,
            // Enforce Level 2: hide sensitive financial amounts when locked
            amountOptional: locked ? undefined : item.amountOptional,
          };
        });
      } catch {
        return [] as ReminderItem[];
      }
    }),
  );

  let combined = perSourceArrays.flat();

  if (options.moduleFilter && options.moduleFilter !== 'all') {
    const mod = options.moduleFilter.trim().toLowerCase();
    combined = combined.filter(
      (i) =>
        i.sourceModule.toLowerCase() === mod ||
        (i.sourceId && i.sourceId.toLowerCase() === mod),
    );
  }

  if (options.kindFilter && options.kindFilter !== 'all') {
    combined = combined.filter((i) => i.kind === options.kindFilter);
  }

  if (options.onlyOverdue) {
    combined = combined.filter((i) => Boolean(i.overdue));
  }

  // Sort chronologically (most overdue first, then earliest upcoming)
  combined.sort((a, b) => {
    const ta = parseDateValue(a.date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const tb = parseDateValue(b.date)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    return a.title.localeCompare(b.title);
  });

  const pageSize = Math.min(Math.max(Math.round(options.pageSize ?? 50), 1), 500);
  const page = Math.max(Math.round(options.page ?? 1), 1);
  const total = combined.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const offset = (page - 1) * pageSize;

  return {
    items: combined.slice(offset, offset + pageSize),
    total,
    page,
    pageSize,
    totalPages,
    sourcesQueried: sources.length,
    range: { from, to },
  };
}

export interface ReminderActionInput {
  actionTarget: string;
  recordId: string;
  action: 'done' | 'snooze';
  snoozeDays?: number;
}

/**
 * Writes back Mark Done or Snooze directly to the authoritative Postgres source record.
 */
export async function applyReminderAction(input: ReminderActionInput): Promise<{
  ok: boolean;
  updatedTable?: string;
  newDate?: string;
  error?: string;
}> {
  await ensureDatabaseMigrated();
  const { actionTarget, recordId, action } = input;
  const snoozeDays = Math.min(Math.max(Math.round(input.snoozeDays ?? 7), 1), 365);

  if (!/^[0-9a-f-]{36}$/i.test(recordId)) {
    return { ok: false, error: 'Invalid record UUID.' };
  }

  const snoozeDate = toDateOnly(addDays(new Date(), snoozeDays));
  const today = toDateOnly(new Date());

  switch (actionTarget) {
    case 'subscriptions': {
      if (action === 'done') {
        const res = await executeSql<{ next_due_date: string }>(
          `update subscriptions
           set next_due_date = case
                 when billing_cycle = 'yearly' then (coalesce(next_due_date, current_date) + interval '1 year')::date
                 when billing_cycle = 'quarterly' then (coalesce(next_due_date, current_date) + interval '3 months')::date
                 when billing_cycle = 'weekly' then (coalesce(next_due_date, current_date) + interval '7 days')::date
                 else (coalesce(next_due_date, current_date) + interval '1 month')::date
               end,
               updated_at = now()
           where id = $1::uuid
           returning next_due_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'subscriptions', newDate: res.rows[0]?.next_due_date };
      }
      const res = await executeSql(
        `update subscriptions set next_due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'subscriptions', newDate: snoozeDate };
    }

    case 'utility_meter_readings': {
      if (action === 'done') {
        const res = await executeSql(
          `update utility_meter_readings set status = 'paid', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'utility_meter_readings' };
      }
      const res = await executeSql(
        `update utility_meter_readings set due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'utility_meter_readings', newDate: snoozeDate };
    }

    case 'credit_cards': {
      const existsRes = await executeSql<{ id: string }>(
        `select id::text from credit_cards where id = $1::uuid`,
        [recordId],
      );
      if (existsRes.rowCount === 0) {
        return { ok: false, updatedTable: 'credit_cards', error: 'Credit card not found' };
      }
      const cycle = today.slice(0, 7);
      const patch =
        action === 'done'
          ? JSON.stringify({ lastPaidCycle: cycle, snoozedUntil: null })
          : JSON.stringify({ snoozedUntil: snoozeDate });
      await executeSql(
        `insert into app_settings (key, value, value_type, is_secret, updated_by, updated_at)
         values ($1, $2, 'json', false, 'calendar', now())
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [`calendar.card_due_state.${recordId}`, patch],
      );
      return { ok: true, updatedTable: 'credit_cards', newDate: action === 'snooze' ? snoozeDate : undefined };
    }

    case 'investment_accounts': {
      if (action === 'done') {
        const res = await executeSql(
          `update investment_accounts set status = 'matured', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'investment_accounts' };
      }
      const res = await executeSql(
        `update investment_accounts set maturity_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'investment_accounts', newDate: snoozeDate };
    }

    case 'fd_sip_instruments': {
      if (action === 'done') {
        const res = await executeSql(
          `update fd_sip_instruments set status = 'matured', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'fd_sip_instruments' };
      }
      const res = await executeSql(
        `update fd_sip_instruments set maturity_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'fd_sip_instruments', newDate: snoozeDate };
    }

    case 'insurance_policies': {
      if (action === 'done') {
        const res = await executeSql<{ renewal_date: string }>(
          `update insurance_policies
           set renewal_date = (coalesce(renewal_date, current_date) + interval '1 year')::date,
               updated_at = now()
           where id = $1::uuid
           returning renewal_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'insurance_policies', newDate: res.rows[0]?.renewal_date };
      }
      const res = await executeSql(
        `update insurance_policies set renewal_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'insurance_policies', newDate: snoozeDate };
    }

    case 'loan_accounts': {
      if (action === 'done') {
        const res = await executeSql<{ next_due_date: string }>(
          `update loan_accounts
           set next_due_date = (coalesce(next_due_date, current_date) + interval '1 month')::date,
               updated_at = now()
           where id = $1::uuid
           returning next_due_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'loan_accounts', newDate: res.rows[0]?.next_due_date };
      }
      const res = await executeSql(
        `update loan_accounts set next_due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'loan_accounts', newDate: snoozeDate };
    }

    case 'vault_documents': {
      if (action === 'done') {
        const res = await executeSql(
          `update vault_documents set status = 'renewed', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'vault_documents' };
      }
      const res = await executeSql(
        `update vault_documents set expiry_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'vault_documents', newDate: snoozeDate };
    }

    case 'tracked_certificates': {
      if (action === 'done') {
        const res = await executeSql(
          `update tracked_certificates set status = 'renewed', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'tracked_certificates' };
      }
      const res = await executeSql(
        `update tracked_certificates set valid_to = $2::date::timestamptz, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'tracked_certificates', newDate: snoozeDate };
    }

    case 'cert_cpe_entries': {
      if (action === 'done') {
        const res = await executeSql(
          `update cert_cpe_entries set status = 'renewed', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'cert_cpe_entries' };
      }
      const res = await executeSql(
        `update cert_cpe_entries set renewal_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'cert_cpe_entries', newDate: snoozeDate };
    }

    case 'asset_items': {
      const targetDate = action === 'done' ? null : snoozeDate;
      const res = await executeSql(
        `update asset_items set warranty_expiry_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, targetDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'asset_items', newDate: targetDate ?? undefined };
    }

    case 'asset_maintenance_tasks': {
      if (action === 'done') {
        const res = await executeSql<{ next_due_date: string }>(
          `update asset_maintenance_tasks
           set last_completed_date = current_date,
               next_due_date = (current_date + (greatest(coalesce(frequency_days, 90), 1) || ' days')::interval)::date,
               status = 'scheduled',
               updated_at = now()
           where id = $1::uuid
           returning next_due_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'asset_maintenance_tasks', newDate: res.rows[0]?.next_due_date };
      }
      const res = await executeSql(
        `update asset_maintenance_tasks set next_due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'asset_maintenance_tasks', newDate: snoozeDate };
    }

    case 'asset_lends': {
      if (action === 'done') {
        const res = await executeSql(
          `update asset_lends set returned_on = current_date, updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'asset_lends' };
      }
      const res = await executeSql(
        `update asset_lends set expected_return_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'asset_lends', newDate: snoozeDate };
    }

    case 'kitchen_items': {
      const targetDate = action === 'done' ? null : snoozeDate;
      const res = await executeSql(
        `update kitchen_items set expiry_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, targetDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'kitchen_items', newDate: targetDate ?? undefined };
    }

    case 'kitchen_lpg_logs': {
      if (action === 'done') {
        const res = await executeSql(
          `update kitchen_lpg_logs set status = 'empty', depleted_date = current_date, updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'kitchen_lpg_logs' };
      }
      const existsRes = await executeSql<{ id: string }>(
        `select id::text from kitchen_lpg_logs where id = $1::uuid`,
        [recordId],
      );
      if (existsRes.rowCount === 0) {
        return { ok: false, updatedTable: 'kitchen_lpg_logs', error: 'LPG log not found' };
      }
      await executeSql(
        `insert into app_settings (key, value, value_type, is_secret, updated_by, updated_at)
         values ($1, $2, 'string', false, 'calendar', now())
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [`calendar.lpg_due.${recordId}`, snoozeDate],
      );
      return { ok: true, updatedTable: 'kitchen_lpg_logs', newDate: snoozeDate };
    }

    case 'dr_services': {
      if (action === 'done') {
        const res = await executeSql<{ next_drill_date: string }>(
          `update dr_services
           set last_drill_date = current_date,
               next_drill_date = (current_date + interval '90 days')::date,
               status = 'compliant',
               updated_at = now()
           where id = $1::uuid
           returning next_drill_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'dr_services', newDate: res.rows[0]?.next_drill_date };
      }
      const res = await executeSql(
        `update dr_services set next_drill_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'dr_services', newDate: snoozeDate };
    }

    case 'network_changes': {
      if (action === 'done') {
        const res = await executeSql(
          `update network_changes set status = 'completed', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'network_changes' };
      }
      const res = await executeSql(
        `update network_changes set scheduled_start = $2::date::timestamptz, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'network_changes', newDate: snoozeDate };
    }

    case 'appointments': {
      if (action === 'done') {
        const res = await executeSql(
          `update appointments set status = 'completed', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'appointments' };
      }
      const res = await executeSql(
        `update appointments
         set starts_at = starts_at + ($2::integer || ' days')::interval,
             ends_at = ends_at + ($2::integer || ' days')::interval,
             updated_at = now()
         where id = $1::uuid`,
        [recordId, snoozeDays],
      );
      return { ok: res.rowCount > 0, updatedTable: 'appointments', newDate: snoozeDate };
    }

    case 'gst_invoices': {
      if (action === 'done') {
        const res = await executeSql(
          `update gst_invoices set status = 'paid', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'gst_invoices' };
      }
      const res = await executeSql(
        `update gst_invoices set due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'gst_invoices', newDate: snoozeDate };
    }

    case 'calendar_events': {
      if (action === 'done') {
        const res = await executeSql(
          `update calendar_events set status = 'completed', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'calendar_events' };
      }
      const res = await executeSql(
        `update calendar_events
         set starts_at = starts_at + ($2::integer || ' days')::interval,
             ends_at = case when ends_at is not null then ends_at + ($2::integer || ' days')::interval else null end,
             updated_at = now()
         where id = $1::uuid`,
        [recordId, snoozeDays],
      );
      return { ok: res.rowCount > 0, updatedTable: 'calendar_events', newDate: snoozeDate };
    }

    case 'recurring_reminders': {
      if (action === 'done') {
        const res = await executeSql<{ due_date: string }>(
          `update recurring_reminders
           set status = case when cadence = 'once' then 'completed' else 'pending' end,
               due_date = case
                 when cadence = 'daily' then (coalesce(due_date, current_date) + interval '1 day')::date
                 when cadence = 'weekly' then (coalesce(due_date, current_date) + interval '7 days')::date
                 when cadence = 'quarterly' then (coalesce(due_date, current_date) + interval '3 months')::date
                 when cadence = 'yearly' then (coalesce(due_date, current_date) + interval '1 year')::date
                 when cadence = 'monthly' then (coalesce(due_date, current_date) + interval '1 month')::date
                 else due_date
               end,
               updated_at = now()
           where id = $1::uuid
           returning due_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'recurring_reminders', newDate: res.rows[0]?.due_date };
      }
      const res = await executeSql(
        `update recurring_reminders set due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'recurring_reminders', newDate: snoozeDate };
    }

    case 'meeting_action_items': {
      if (action === 'done') {
        const res = await executeSql(
          `update meeting_action_items set status = 'done', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'meeting_action_items' };
      }
      const res = await executeSql(
        `update meeting_action_items set due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'meeting_action_items', newDate: snoozeDate };
    }

    case 'occasion_reminders': {
      if (action === 'done') {
        const res = await executeSql(
          `update occasion_reminders set gift_status = 'done', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'occasion_reminders' };
      }
      const res = await executeSql(
        `update occasion_reminders set occasion_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'occasion_reminders', newDate: snoozeDate };
    }

    case 'vehicles:insurance': {
      if (action === 'done') {
        const res = await executeSql<{ insurance_expiry_date: string }>(
          `update vehicles
           set insurance_expiry_date = (coalesce(insurance_expiry_date, current_date) + interval '1 year')::date,
               updated_at = now()
           where id = $1::uuid
           returning insurance_expiry_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'vehicles', newDate: res.rows[0]?.insurance_expiry_date };
      }
      const res = await executeSql(
        `update vehicles set insurance_expiry_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'vehicles', newDate: snoozeDate };
    }

    case 'vehicles:puc': {
      if (action === 'done') {
        const res = await executeSql<{ puc_expiry_date: string }>(
          `update vehicles
           set puc_expiry_date = (coalesce(puc_expiry_date, current_date) + interval '6 months')::date,
               updated_at = now()
           where id = $1::uuid
           returning puc_expiry_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'vehicles', newDate: res.rows[0]?.puc_expiry_date };
      }
      const res = await executeSql(
        `update vehicles set puc_expiry_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'vehicles', newDate: snoozeDate };
    }

    case 'vehicle_service_logs': {
      if (action === 'done') {
        const res = await executeSql<{ next_service_date: string }>(
          `update vehicle_service_logs
           set next_service_date = (current_date + interval '6 months')::date,
               updated_at = now()
           where id = $1::uuid
           returning next_service_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'vehicle_service_logs', newDate: res.rows[0]?.next_service_date };
      }
      const res = await executeSql(
        `update vehicle_service_logs set next_service_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'vehicle_service_logs', newDate: snoozeDate };
    }

    case 'health_prescriptions': {
      if (action === 'done') {
        const res = await executeSql(
          `update health_prescriptions set next_refill_date = (current_date + interval '30 days')::date, updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'health_prescriptions' };
      }
      const res = await executeSql(
        `update health_prescriptions set next_refill_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'health_prescriptions', newDate: snoozeDate };
    }

    case 'health_vaccinations': {
      if (action === 'done') {
        const res = await executeSql(
          `update health_vaccinations set administered_date = current_date, next_due_date = null, updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'health_vaccinations' };
      }
      const res = await executeSql(
        `update health_vaccinations set next_due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'health_vaccinations', newDate: snoozeDate };
    }

    case 'health_checkups': {
      if (action === 'done') {
        const res = await executeSql(
          `update health_checkups set next_due_date = null, updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'health_checkups' };
      }
      const res = await executeSql(
        `update health_checkups set next_due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'health_checkups', newDate: snoozeDate };
    }

    case 'travel_trips': {
      if (action === 'done') {
        const res = await executeSql(
          `update travel_trips set status = 'completed', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'travel_trips' };
      }
      const res = await executeSql(
        `update travel_trips set start_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'travel_trips', newDate: snoozeDate };
    }

    case 'risk_register_items': {
      if (action === 'done') {
        const res = await executeSql(
          `update risk_register_items set status = 'mitigated', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'risk_register_items' };
      }
      const res = await executeSql(
        `update risk_register_items set review_due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'risk_register_items', newDate: snoozeDate };
    }

    case 'compliance_controls': {
      if (action === 'done') {
        const res = await executeSql<{ next_review_date: string }>(
          `update compliance_controls
           set status = 'compliant',
               last_assessed_date = current_date,
               next_review_date = (current_date + interval '90 days')::date,
               updated_at = now()
           where id = $1::uuid
           returning next_review_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'compliance_controls', newDate: res.rows[0]?.next_review_date };
      }
      const res = await executeSql(
        `update compliance_controls set next_review_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'compliance_controls', newDate: snoozeDate };
    }

    case 'certifications_held': {
      if (action === 'done') {
        const res = await executeSql<{ expiry_date: string }>(
          `update certifications_held
           set expiry_date = (coalesce(expiry_date, current_date) + interval '3 years')::date,
               status = 'active',
               updated_at = now()
           where id = $1::uuid
           returning expiry_date::text`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'certifications_held', newDate: res.rows[0]?.expiry_date };
      }
      const res = await executeSql(
        `update certifications_held set expiry_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'certifications_held', newDate: snoozeDate };
    }

    case 'cert_cpe_entries': {
      if (action === 'done') {
        const res = await executeSql(
          `update cert_cpe_entries set status = 'verified', renewal_date = null, updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'cert_cpe_entries' };
      }
      const res = await executeSql(
        `update cert_cpe_entries set renewal_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'cert_cpe_entries', newDate: snoozeDate };
    }

    case 'finops_budgets': {
      const res = await executeSql(
        `update finops_budgets set status = 'healthy', updated_at = now() where id = $1::uuid`,
        [recordId],
      );
      return { ok: res.rowCount > 0, updatedTable: 'finops_budgets' };
    }

    case 'relocation_handover_items': {
      if (action === 'done') {
        const res = await executeSql(
          `update relocation_handover_items set status = 'handed_over', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'relocation_handover_items' };
      }
      const res = await executeSql(
        `update relocation_handover_items set due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'relocation_handover_items', newDate: snoozeDate };
    }

    case 'relocation_kyc_entries': {
      if (action === 'done') {
        const res = await executeSql(
          `update relocation_kyc_entries set status = 'verified', updated_on = current_date, updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'relocation_kyc_entries' };
      }
      const res = await executeSql(
        `update relocation_kyc_entries set due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'relocation_kyc_entries', newDate: snoozeDate };
    }

    case 'relocation_access_requests': {
      if (action === 'done') {
        const res = await executeSql(
          `update relocation_access_requests set status = 'provisioned', updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'relocation_access_requests' };
      }
      const res = await executeSql(
        `update relocation_access_requests set sla_due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'relocation_access_requests', newDate: snoozeDate };
    }

    case 'relocation_tasks': {
      if (action === 'done') {
        const res = await executeSql(
          `update relocation_tasks set status = 'done', completed_at = now(), updated_at = now() where id = $1::uuid`,
          [recordId],
        );
        return { ok: res.rowCount > 0, updatedTable: 'relocation_tasks' };
      }
      const res = await executeSql(
        `update relocation_tasks set due_date = $2::date, updated_at = now() where id = $1::uuid`,
        [recordId, snoozeDate],
      );
      return { ok: res.rowCount > 0, updatedTable: 'relocation_tasks', newDate: snoozeDate };
    }

    default:
      return { ok: false, error: `Unsupported reminder action target: ${actionTarget}` };
  }
}
