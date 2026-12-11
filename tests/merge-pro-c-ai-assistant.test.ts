import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { redactAiInput } from '../src/lib/ai-redaction';
import { handleAiRequest } from '../api/_lib/handlers';
import {
  LEGACY_ROUTE_REDIRECTS,
  resolveLegacyRedirect,
} from '../src/core/redirects';
import { MODULE_ID_ALIASES } from '../src/lib/sensitive-modules';
import { SETTING_DEFINITIONS } from '../src/lib/admin-settings';

async function setupAiDb(): Promise<PGlite> {
  const db = new PGlite();
  const dir = path.resolve(process.cwd(), 'db/migrations');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const num = Number(file.slice(0, 4));
    if (num <= 23 || file === '0026_new_personal_modules.sql') {
      const sql = fs
        .readFileSync(path.join(dir, file), 'utf8')
        .replace(/^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim, '');
      await db.exec(sql);
    }
  }
  return db;
}

describe('Merge C — AI Assistant (Inbox Triage + Meeting Actions + Summarise + Rewrite)', () => {
  it('redacts emails, phone numbers, IPv4/IPv6 addresses, and hostnames before AI calls', () => {
    const raw =
      'Contact alice.smith@acme-corp.com or +91 98765 43210 about fw-edge-01.corp.local (10.24.0.15 / 2001:db8::1) at 14:30:00.';
    const res = redactAiInput(raw);

    expect(res.redactedText).not.toContain('alice.smith@acme-corp.com');
    expect(res.redactedText).not.toContain('98765');
    expect(res.redactedText).not.toContain('10.24.0.15');
    expect(res.redactedText).not.toContain('2001:db8::1');
    expect(res.redactedText).not.toContain('fw-edge-01.corp.local');
    // Timestamps should NOT be mangled as IPv6
    expect(res.redactedText).toContain('14:30:00');
    expect(res.counts.emails).toBe(1);
    expect(res.counts.phones).toBe(1);
    expect(res.counts.ips).toBe(2);
    expect(res.counts.hostnames).toBe(1);
  });

  it('registers Admin settings for daily token budget and per-request size limit and enforces size limit', async () => {
    expect(SETTING_DEFINITIONS['ai.daily_token_budget']?.defaultValue).toBe('100000');
    expect(SETTING_DEFINITIONS['ai.max_request_chars']?.defaultValue).toBe('16000');

    const oversized = await handleAiRequest({
      task: 'summarise',
      input: 'a'.repeat(17_000),
      redact: true,
    });
    expect(oversized.status).toBe(413);
  });

  it('runs Migration 0035 idempotently, creates zero-text ai_usage_logs, and adds calendar_event_id link', async () => {
    const db = await setupAiDb();
    const sql0035 = fs.readFileSync(
      path.resolve(process.cwd(), 'db/migrations/0035_merge_ai_assistant_unified.sql'),
      'utf8',
    );
    await db.exec(sql0035);
    await db.exec(sql0035);

    const cols = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_name = 'ai_usage_logs'`,
    );
    const names = cols.rows.map((r) => r.column_name);
    expect(names).toContain('module_id');
    expect(names).toContain('total_tokens');
    expect(names).toContain('usage_date');
    // Privacy invariant: NEVER store prompt or response text in ai_usage_logs
    expect(names).not.toContain('prompt');
    expect(names).not.toContain('prompt_text');
    expect(names).not.toContain('response_text');
    expect(names).not.toContain('output_text');

    await db.query(
      `insert into ai_usage_logs (module_id, task_mode, prompt_tokens, output_tokens, total_tokens, redacted)
       values ('ai-assistant', 'summarise', 120, 80, 200, true)`,
    );
    const count = await db.query<{ total: number }>(`select sum(total_tokens)::int as total from ai_usage_logs`);
    expect(count.rows[0].total).toBe(200);

    // Calendar hub link on meeting_action_items
    const cal = await db.query<{ id: string }>(
      `insert into calendar_events (title, category) values ('[Action] Review DR plan', 'work') returning id`,
    );
    const item = await db.query<{ id: string }>(
      `insert into meeting_action_items (title, owner_name, calendar_event_id) values ('Review DR plan', 'Alex', $1::uuid) returning id`,
      [cal.rows[0].id],
    );
    expect(item.rows[0].id).toBeTruthy();
  });

  it('preserves 1-hop redirects and alias IDs for inbox-triage and meeting-actions', () => {
    expect(resolveLegacyRedirect('/personal/learn-ai/inbox-triage')).toBe(
      '/professional/productivity-knowledge/ai-assistant?tab=inbox',
    );
    expect(resolveLegacyRedirect('/professional/productivity-ai/meeting-actions')).toBe(
      '/professional/productivity-knowledge/ai-assistant?tab=meetings',
    );
    expect(MODULE_ID_ALIASES['inbox-triage']).toBe('ai-assistant');
    expect(MODULE_ID_ALIASES['meeting-actions']).toBe('ai-assistant');
    for (const target of Object.values(LEGACY_ROUTE_REDIRECTS)) {
      expect(LEGACY_ROUTE_REDIRECTS[target.split('?')[0]]).toBeUndefined();
    }
  });
});
