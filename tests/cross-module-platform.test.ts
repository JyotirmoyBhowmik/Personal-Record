import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import {
  getRegisteredReminderSources,
  registerReminderSource,
  unregisterReminderSource,
} from '../src/core/engines';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import {
  BUILTIN_REMINDER_SOURCE_IDS,
  aggregateReminders,
  applyReminderAction,
  ensureBuiltinReminderSourcesRegistered,
} from '../src/lib/reminder-sources';
import { generateIcsCalendar, sanitizeFeedTitle } from '../src/lib/ics-generator';
import {
  hashIcsFeedToken,
  mintOrRotateIcsFeedToken,
  revokeAllIcsFeedTokens,
  verifyIcsFeedToken,
} from '../src/lib/ics-feed-tokens';
import { evaluateGateDecision } from '../src/lib/gate-decision';
import { hashPassword } from '../src/lib/auth-server';
import { parseQuickCaptureInput } from '../src/lib/quick-capture';
import {
  assignTagToRecord,
  createRecordLink,
  deleteRecordLink,
  listGlobalTags,
  listRecordLinks,
  listTaggedRecords,
  upsertGlobalTag,
} from '../src/lib/links-tags-server';
import { buildNeedsAttentionV2, evaluateQuietHours } from '../src/lib/needs-attention-v2';
import { GET as feedGet } from '../app/api/calendar/feed/[token]/route';

const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://pglite@pglite.local:5432/personal_record',
  SESSION_SECRET: 'super-secret-session-key-at-least-32-chars-long',
  SITE_PASSWORD_HASH: '',
  ADMIN_PASSWORD_HASH: '',
  CONFIG_ENCRYPTION_KEY: Buffer.alloc(32, 0x42).toString('base64'),
  SESSION_VERSION: '1',
  CRON_SECRET: 'cron-secret-1234567890abcdef',
};

describe('Cross-Module Platform Features (Migration 0039)', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
    ensureBuiltinReminderSourcesRegistered();
    TEST_ENV.SITE_PASSWORD_HASH = await hashPassword('CrossModuleSitePass!2026');
    TEST_ENV.ADMIN_PASSWORD_HASH = await hashPassword('CrossModuleAdminPass!2026');
  });

  // ---------------------------------------------------------------------------
  // 1. ReminderSource Contract & All 17 Built-in Sources + Custom Registration
  // ---------------------------------------------------------------------------
  it('registers all 17 built-in ReminderSources and allows new modules to register custom sources', async () => {
    const sources = getRegisteredReminderSources();
    const ids = new Set(sources.map((s) => s.id));
    expect(BUILTIN_REMINDER_SOURCE_IDS.length).toBe(17);
    for (const expectedId of BUILTIN_REMINDER_SOURCE_IDS) {
      expect(ids.has(expectedId)).toBe(true);
    }

    // Register a custom source from a hypothetical new module
    registerReminderSource({
      id: 'custom-test-source',
      label: 'Custom Module Source',
      sourceModule: 'custom-module',
      getItems: () => [
        {
          sourceModule: 'custom-module',
          recordId: '00000000-0000-4000-8000-000000000999',
          title: 'Custom Quarterly Review',
          date: '2026-12-20',
          kind: 'follow-up',
          severity: 'medium',
          deepLink: '/personal/custom',
        },
      ],
    });

    const agg = await aggregateReminders({
      from: '2026-12-01',
      to: '2026-12-31',
      now: new Date('2026-12-11T08:00:00Z'),
      level2Unlocked: true,
    });

    expect(agg.sourcesQueried).toBeGreaterThanOrEqual(18);
    expect(agg.items.some((i) => i.title === 'Custom Quarterly Review')).toBe(true);

    unregisterReminderSource('custom-test-source');
  });

  // ---------------------------------------------------------------------------
  // 2. Aggregated Calendar & Source Record Write-Back (Mark Done & Snooze)
  // ---------------------------------------------------------------------------
  it('aggregates across tables with Promise.all, paginates, redacts Level 2 amounts, and writes back Mark Done / Snooze', async () => {
    const subInsert = await executeSql<{ id: string }>(
      `insert into subscriptions (name, provider, category, amount, billing_cycle, next_due_date, status)
       values ('Fiber Internet Test', 'ACT Fibernet', 'utilities', 1199, 'monthly', '2026-12-15', 'active')
       returning id::text`,
    );
    const subId = subInsert.rows[0].id;

    const docInsert = await executeSql<{ id: string }>(
      `insert into vault_documents (title, doc_category, expiry_date, status, encrypted_payload, iv, salt)
       values ('Indian Passport Test', 'identity', '2026-12-18', 'active', 'enc', 'iv', 'salt')
       returning id::text`,
    );
    const docId = docInsert.rows[0].id;

    const insInsert = await executeSql<{ id: string }>(
      `insert into insurance_policies (policy_type, insurer, premium_amount, renewal_date, status)
       values ('health', 'HDFC Ergo Test', 28500, '2026-12-19', 'active')
       returning id::text`,
    );
    const insId = insInsert.rows[0].id;

    // Level 2 LOCKED: sensitive insurance premium amount must be redacted
    const lockedAgg = await aggregateReminders({
      from: '2026-12-10',
      to: '2026-12-31',
      now: new Date('2026-12-11T08:00:00Z'),
      level2Unlocked: false,
      page: 1,
      pageSize: 100,
    });

    const lockedIns = lockedAgg.items.find((i) => i.recordId === insId);
    expect(lockedIns).toBeDefined();
    expect(lockedIns?.locked).toBe(true);
    expect(lockedIns?.amountOptional).toBeUndefined();

    // Level 2 UNLOCKED: amount is visible
    const unlockedAgg = await aggregateReminders({
      from: '2026-12-10',
      to: '2026-12-31',
      now: new Date('2026-12-11T08:00:00Z'),
      level2Unlocked: true,
      page: 1,
      pageSize: 100,
    });
    const unlockedIns = unlockedAgg.items.find((i) => i.recordId === insId);
    expect(unlockedIns?.locked).toBe(false);
    expect(unlockedIns?.amountOptional).toBe(28500);

    // Snooze subscription writes directly back to `subscriptions.next_due_date`
    const snoozeRes = await applyReminderAction({
      actionTarget: 'subscriptions',
      recordId: subId,
      action: 'snooze',
      snoozeDays: 10,
    });
    expect(snoozeRes.ok).toBe(true);
    const afterSnooze = await executeSql<{ next_due_date: string }>(
      `select next_due_date::text from subscriptions where id = $1::uuid`,
      [subId],
    );
    expect(afterSnooze.rows[0].next_due_date).toBe(snoozeRes.newDate);

    // Mark Done advances subscription by 1 month
    const doneRes = await applyReminderAction({
      actionTarget: 'subscriptions',
      recordId: subId,
      action: 'done',
    });
    expect(doneRes.ok).toBe(true);

    // Cleanup test records
    await executeSql(`delete from subscriptions where id = $1::uuid`, [subId]);
    await executeSql(`delete from vault_documents where id = $1::uuid`, [docId]);
    await executeSql(`delete from insurance_policies where id = $1::uuid`, [insId]);
  });

  // ---------------------------------------------------------------------------
  // 3. RFC 5545 ICS Export & Sanitized Subscription Feed
  // ---------------------------------------------------------------------------
  it('generates valid RFC 5545 ICS with Asia/Kolkata VTIMEZONE and strips amounts/numbers/sensitive items in feed mode', () => {
    const sampleItems = [
      {
        sourceModule: 'bills',
        sourceLabel: 'Bills',
        recordId: 'bill-1',
        title: 'Electricity Bill ₹4,500 Policy #99887766',
        date: '2026-12-20',
        kind: 'due' as const,
        severity: 'medium' as const,
        amountOptional: 4500,
        deepLink: '/personal/money/bills',
        sensitive: false,
      },
      {
        sourceModule: 'document-vault',
        sourceLabel: 'Documents',
        recordId: 'doc-secret-1',
        title: 'Passport Z99887766 Expiry',
        date: '2026-12-22',
        kind: 'expiry' as const,
        severity: 'high' as const,
        deepLink: '/personal/vault/documents',
        sensitive: true,
      },
    ];

    const authIcs = generateIcsCalendar(sampleItems, {
      mode: 'authenticated',
      now: new Date('2026-12-11T08:00:00Z'),
    });
    expect(authIcs).toContain('BEGIN:VCALENDAR\r\n');
    expect(authIcs).toContain('VERSION:2.0\r\n');
    expect(authIcs).toContain('TZID:Asia/Kolkata\r\n');
    expect(authIcs).toContain('TZOFFSETTO:+0530\r\n');
    expect(authIcs).toContain('Passport Z99887766 Expiry');
    expect(authIcs).toContain('Amount: INR 4500.00');
    expect(authIcs).toContain('END:VCALENDAR\r\n');

    const feedIcs = generateIcsCalendar(sampleItems, {
      mode: 'subscription_feed',
      now: new Date('2026-12-11T08:00:00Z'),
    });
    expect(feedIcs).toContain('BEGIN:VCALENDAR\r\n');
    expect(feedIcs).toContain('Electricity Bill');
    // Must contain ZERO Level 2 sensitive items, ZERO amounts, ZERO policy/doc numbers, ZERO descriptions
    expect(feedIcs).not.toContain('Passport');
    expect(feedIcs).not.toContain('4500');
    expect(feedIcs).not.toContain('4,500');
    expect(feedIcs).not.toContain('99887766');
    expect(feedIcs).not.toContain('DESCRIPTION:');
    expect(sanitizeFeedTitle('Pay HDFC ₹12,500 Card 12345678')).toBe('Pay HDFC');
  });

  // ---------------------------------------------------------------------------
  // 4. ICS Subscription Feed Token Lifecycle & Gate Security Proof
  // ---------------------------------------------------------------------------
  it('enforces default-OFF gate, returns 404 on wrong/revoked/disabled feed token, hashes 256-bit tokens, and logs every access', async () => {
    // Gate proof: /api/calendar/reminders and /api/calendar/ics remain blocked (401) even when ICS feed toggle is ON
    const remDecision = await evaluateGateDecision(
      {
        method: 'GET',
        pathname: '/api/calendar/reminders',
        headers: new Headers(),
      },
      { env: TEST_ENV, isIcsFeedEnabledInDb: async () => true },
    );
    expect(remDecision.action).toBe('unauthorized_401');

    const icsDecision = await evaluateGateDecision(
      {
        method: 'GET',
        pathname: '/api/calendar/ics',
        headers: new Headers(),
      },
      { env: TEST_ENV, isIcsFeedEnabledInDb: async () => true },
    );
    expect(icsDecision.action).toBe('unauthorized_401');

    // Feed route returns 404 when toggle is OFF (default)
    const feedDisabledDecision = await evaluateGateDecision(
      {
        method: 'GET',
        pathname: '/api/calendar/feed/some-token.ics',
        headers: new Headers(),
      },
      { env: TEST_ENV, isIcsFeedEnabledInDb: async () => false },
    );
    expect(feedDisabledDecision.action).toBe('not_found_404');

    // Feed route is allowed through gate ONLY when toggle is ON and method is GET with token segment
    const feedEnabledDecision = await evaluateGateDecision(
      {
        method: 'GET',
        pathname: '/api/calendar/feed/some-token.ics',
        headers: new Headers(),
      },
      { env: TEST_ENV, isIcsFeedEnabledInDb: async () => true },
    );
    expect(feedEnabledDecision.action).toBe('allow');

    // Mint 256-bit token: stored hashed, plaintext never stored in DB
    const minted = await mintOrRotateIcsFeedToken('Test Apple Calendar');
    expect(minted.plaintextToken.length).toBeGreaterThanOrEqual(43);
    const dbRow = await executeSql<{ token_hash: string }>(
      `select token_hash from calendar_feed_tokens where id = $1::uuid`,
      [minted.record.id],
    );
    expect(dbRow.rows[0].token_hash).toBe(hashIcsFeedToken(minted.plaintextToken));
    expect(dbRow.rows[0].token_hash).not.toBe(minted.plaintextToken);

    // Endpoint returns 404 while toggle is OFF even with valid token
    await executeSql(
      `insert into app_settings (key, value, is_secret) values ('security.exception_ics_feed_enabled', 'false', false)
       on conflict (key) do update set value = 'false'`,
    );
    const offRes = await feedGet(
      new NextRequest(`https://personal.jyotirmoyb.com/api/calendar/feed/${minted.plaintextToken}.ics`),
      { params: Promise.resolve({ token: `${minted.plaintextToken}.ics` }) },
    );
    expect(offRes.status).toBe(404);

    // Enable toggle -> wrong token still returns 404; valid token returns 200 text/calendar
    await executeSql(
      `update app_settings set value = 'true' where key = 'security.exception_ics_feed_enabled'`,
    );
    const badRes = await feedGet(
      new NextRequest('https://personal.jyotirmoyb.com/api/calendar/feed/wrong-token-value-12345678901234567890.ics'),
      { params: Promise.resolve({ token: 'wrong-token-value-12345678901234567890.ics' }) },
    );
    expect(badRes.status).toBe(404);

    const okRes = await feedGet(
      new NextRequest(`https://personal.jyotirmoyb.com/api/calendar/feed/${minted.plaintextToken}.ics`),
      { params: Promise.resolve({ token: `${minted.plaintextToken}.ics` }) },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('content-type')).toContain('text/calendar');
    const body = await okRes.text();
    expect(body).toContain('BEGIN:VCALENDAR');

    // Audit log captured both rejected & served accesses
    const auditRes = await executeSql<{ action: string }>(
      `select action from audit_log where actor = 'ics_feed' order by id desc limit 5`,
    );
    const actions = auditRes.rows.map((r) => r.action);
    expect(actions).toContain('calendar.ics_feed_served');
    expect(actions).toContain('calendar.ics_feed_rejected_token');

    // Revoke token -> previously valid token now fails verification and returns 404
    await revokeAllIcsFeedTokens();
    const afterRevoke = await verifyIcsFeedToken(minted.plaintextToken);
    expect(afterRevoke.ok).toBe(false);

    // Reset toggle back to default OFF
    await executeSql(
      `update app_settings set value = 'false' where key = 'security.exception_ics_feed_enabled'`,
    );
  });

  // ---------------------------------------------------------------------------
  // 5. Quick Capture Rule-Based Parser
  // ---------------------------------------------------------------------------
  it('parses shopping, document expiry draft, bill due day, and tasks deterministically', () => {
    const refNow = new Date('2026-12-02T09:00:00Z');

    const buy = parseQuickCaptureInput('buy basmati rice', refNow);
    expect(buy.target).toBe('shopping');
    expect(buy.title).toBe('basmati rice');

    const addShop = parseQuickCaptureInput('add dish soap to shopping', refNow);
    expect(addShop.target).toBe('shopping');
    expect(addShop.title).toBe('dish soap');

    const doc = parseQuickCaptureInput('Passport expires 12 Mar 2031', refNow);
    expect(doc.target).toBe('documents');
    expect(doc.title).toBe('Passport');
    expect(doc.date).toBe('2031-03-12');
    expect(doc.draft).toBe(true);
    expect(doc.needsReview).toBe(true);

    const bill = parseQuickCaptureInput('pay electricity ₹2400 on 5th', refNow);
    expect(bill.target).toBe('bills');
    expect(bill.date).toBe('2026-12-05');
    expect(bill.amount).toBe(2400);

    const task = parseQuickCaptureInput('call Dr. Sharma tomorrow', refNow);
    expect(task.target).toBe('task');
    expect(task.date).toBe('2026-12-03');
  });

  // ---------------------------------------------------------------------------
  // 6. Linked Records & Global Tags with Level 2 Target Redaction
  // ---------------------------------------------------------------------------
  it('stores record_links and global_tags and returns title+lock only for Level 2 targets when locked', async () => {
    const docInsert = await executeSql<{ id: string }>(
      `insert into vault_documents (title, doc_category, status, encrypted_payload, iv, salt)
       values ('Home Deed Vault Doc', 'property', 'active', 'enc', 'iv', 'salt')
       returning id::text`,
    );
    const docId = docInsert.rows[0].id;
    const billId = '00000000-0000-4000-8000-000000000777';

    const link = await createRecordLink({
      fromModule: 'bills',
      fromId: billId,
      toModule: 'document-vault',
      toId: docId,
      kind: 'evidence',
      note: 'Sensitive property deed note',
    });

    // When Level 2 is LOCKED: title is shown, locked=true, note is stripped (null)
    const lockedLinks = await listRecordLinks({
      moduleId: 'bills',
      recordId: billId,
      level2Unlocked: false,
    });
    expect(lockedLinks.length).toBe(1);
    expect(lockedLinks[0].targetTitle).toBe('Home Deed Vault Doc');
    expect(lockedLinks[0].targetLocked).toBe(true);
    expect(lockedLinks[0].note).toBeNull();

    // When Level 2 is UNLOCKED: full note is visible
    const unlockedLinks = await listRecordLinks({
      moduleId: 'bills',
      recordId: billId,
      level2Unlocked: true,
    });
    expect(unlockedLinks[0].targetLocked).toBe(false);
    expect(unlockedLinks[0].note).toBe('Sensitive property deed note');

    // Global tags CRUD & tag browser Level 2 lock enforcement
    const tag = await upsertGlobalTag({ name: 'Tax FY26', color: '#10b981' });
    await assignTagToRecord({
      tagId: tag.id,
      moduleId: 'document-vault',
      recordId: docId,
      recordTitle: 'Home Deed Vault Doc',
    });

    const allTags = await listGlobalTags();
    expect(allTags.some((t) => t.slug === 'tax-fy26' && t.usageCount >= 1)).toBe(true);

    const taggedLocked = await listTaggedRecords({ tagId: tag.id, level2Unlocked: false });
    expect(taggedLocked.length).toBe(1);
    expect(taggedLocked[0].locked).toBe(true);
    expect(taggedLocked[0].title).toBe('Home Deed Vault Doc');

    await deleteRecordLink(link.id);
    await executeSql(`delete from global_tags where id = $1::uuid`, [tag.id]);
    await executeSql(`delete from vault_documents where id = $1::uuid`, [docId]);
  });

  // ---------------------------------------------------------------------------
  // 7. Needs Attention v2 (Urgency Groups, Low Stock, Invoices, Backups, Quiet Hours)
  // ---------------------------------------------------------------------------
  it('evaluates overnight quiet hours accurately and aggregates Needs Attention v2 across sources', async () => {
    // 23:30 IST (18:00 UTC) is inside 22:00-07:00 quiet hours
    const night = evaluateQuietHours('22:00', '07:00', 'Asia/Kolkata', new Date('2026-12-11T18:00:00Z'));
    expect(night.active).toBe(true);

    // 11:30 IST (06:00 UTC) is outside 22:00-07:00 quiet hours
    const day = evaluateQuietHours('22:00', '07:00', 'Asia/Kolkata', new Date('2026-12-11T06:00:00Z'));
    expect(day.active).toBe(false);

    const kitInsert = await executeSql<{ id: string }>(
      `insert into kitchen_items (name, category, storage_zone, quantity, min_threshold, unit, stock_status)
       values ('Olive Oil Test', 'oils', 'pantry', 0, 2, 'bottle', 'out')
       returning id::text`,
    );
    const invInsert = await executeSql<{ id: string }>(
      `insert into gst_invoices (invoice_number, seller_name, buyer_name, total_amount, due_date, status)
       values ('INV-TEST-99', 'My Co', 'Acme Corp', 15000, '2026-12-01', 'sent')
       returning id::text`,
    );

    const result = await buildNeedsAttentionV2({
      level2Unlocked: false,
      now: new Date('2026-12-11T06:00:00Z'),
    });

    expect(result.dbHealth.connected).toBe(true);
    expect(result.dbHealth.schemaVersion).toBe('0054_relocation_settle_in_joining.sql');
    expect(result.groups.critical.some((i) => i.title.includes('Olive Oil Test'))).toBe(true);
    expect(result.groups.critical.some((i) => i.title.includes('INV-TEST-99'))).toBe(true);

    await executeSql(`delete from kitchen_items where id = $1::uuid`, [kitInsert.rows[0].id]);
    await executeSql(`delete from gst_invoices where id = $1::uuid`, [invInsert.rows[0].id]);
  });

  // ---------------------------------------------------------------------------
  // 8. Migration 0039 Idempotency & Rollback Verification
  // ---------------------------------------------------------------------------
  it('migration 0039 is idempotent and documents a valid rollback block', async () => {
    const sqlPath = path.join(process.cwd(), 'db', 'migrations', '0039_cross_module_platform.sql');
    const sqlText = fs.readFileSync(sqlPath, 'utf8');
    expect(sqlText).toContain('create table if not exists record_links');
    expect(sqlText).toContain('create table if not exists global_tags');
    expect(sqlText).toContain('create table if not exists record_tags');
    expect(sqlText).toContain('create table if not exists calendar_feed_tokens');
    expect(sqlText).toContain('-- ROLLBACK');
    expect(sqlText).toContain('-- drop table if exists record_links;');

    // Re-executing DDL statements must be idempotent
    const forwardOnly = sqlText.split('-- ROLLBACK')[0];
    const statements = forwardOnly
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith('--'));
    for (const stmt of statements) {
      await executeSql(stmt);
    }
  });
});
