import { NextRequest } from 'next/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import { handleAiRequest, handleAiUsageSummary } from '../api/_lib/handlers';
import {
  computeRedactedCacheKey,
  estimateAiCostUsd,
  storeCachedAiResponse,
} from '../src/lib/ai-governance';
import { redactAiInput } from '../src/lib/ai-redaction';
import { saveAdminSettingsBatch } from '../src/lib/admin-settings';
import { SESSION_COOKIE_NAME, signSessionToken } from '../src/lib/auth-token';
import { createDatabaseSessionOnLogin } from '../src/lib/auth-server';
import { GET as adminAiGet, POST as adminAiPost } from '../app/api/admin/ai/route';

let adminSid = '';
let adminCsrf = '';
let userSid = '';

describe('Enhancement 10 — AI Governance, Caps, Model Selection, Caching & Kill Switch', () => {
  beforeAll(async () => {
    process.env.SESSION_SECRET = 'test-session-secret-enhancement-10-32chars!';
    process.env.SITE_PASSWORD = 'site-password-test-10';
    process.env.ADMIN_PASSWORD = 'admin-password-test-10';
    process.env.CONFIG_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    delete process.env.POSTGRES_URL;
    delete process.env.DATABASE_URL;
    await ensureDatabaseMigrated();

    const adminSess = await createDatabaseSessionOnLogin({
      role: 'admin',
      rawIp: '203.0.113.55',
      userAgent: 'Vitest',
    });
    adminSid = adminSess.sid;
    adminCsrf = adminSess.csrfToken;

    const userSess = await createDatabaseSessionOnLogin({
      role: 'user',
      rawIp: '203.0.113.56',
      userAgent: 'Vitest',
    });
    userSid = userSess.sid;
  });

  it('estimates per-model USD cost accurately and preserves zero-text columns in ai_usage_logs', async () => {
    const costHyd = estimateAiCostUsd('gemini-4-hydrogen', 1_000_000, 1_000_000);
    const costNeon = estimateAiCostUsd('gemini-4-neon', 1_000_000, 1_000_000);
    expect(costHyd).toBeCloseTo(0.75, 4);
    expect(costNeon).toBeGreaterThan(costHyd);

    const colsRes = await executeSql<{ column_name: string }>(
      `select column_name from information_schema.columns where table_name = 'ai_usage_logs'`,
    );
    const names = colsRes.rows.map((r) => r.column_name);
    expect(names).toContain('estimated_cost_usd');
    expect(names).toContain('cache_hit');
    expect(names).toContain('blocked_reason');
    expect(names).not.toContain('prompt');
    expect(names).not.toContain('prompt_text');
    expect(names).not.toContain('response_text');
  });

  it('caches identical redacted inputs and returns cached response without spending tokens', async () => {
    const raw1 = 'Review firewall log for alice@example.com on host 10.10.20.5.';
    const raw2 = 'Review firewall log for bob@corp.internal on host 192.168.1.99.';
    const red1 = redactAiInput(raw1).redactedText;
    const red2 = redactAiInput(raw2).redactedText;
    // Different emails/IPs normalize to identical redacted prompt!
    expect(red1).toBe(red2);

    const cacheKey = computeRedactedCacheKey({
      model: 'gemini-4-hydrogen',
      task: 'summarise',
      redactedInput: red1,
    });
    await storeCachedAiResponse({
      cacheKey,
      moduleId: 'ai-assistant',
      taskMode: 'summarise',
      model: 'gemini-4-hydrogen',
      responseText: 'Cached summary: host traffic inspected cleanly.',
      promptTokens: 45,
      outputTokens: 18,
      ttlHours: 24,
    });

    const hitRes = await handleAiRequest({
      task: 'summarise',
      input: raw2,
      redact: true,
      moduleId: 'config-analyzer',
    });
    expect(hitRes.status).toBe(200);
    expect(hitRes.json.provider).toBe('cache');
    expect((hitRes.json as Record<string, unknown>).cached).toBe(true);
    expect(hitRes.json.text).toBe('Cached summary: host traffic inspected cleanly.');
    expect((hitRes.json.usage as { estimatedCostUsd: number }).estimatedCostUsd).toBe(0);
  });

  it('enforces daily & monthly hard-stop caps and global disable switch', async () => {
    await executeSql(
      `insert into ai_usage_logs (module_id, task_mode, model, prompt_tokens, output_tokens, total_tokens, estimated_cost_usd, cache_hit, redacted, usage_date)
       values ('work-journal', 'summarise', 'gemini-4-neon', 300, 200, 500, 0.001375, false, true, current_date)`,
    );

    await saveAdminSettingsBatch({
      entries: [
        { key: 'ai.monthly_limit', value: '1', isSecret: false },
        { key: 'ai.selected_model', value: 'gemini-4-neon', isSecret: false },
      ],
      actor: 'admin',
      ip: '127.0.0.1',
    });

    const capped = await handleAiRequest({
      task: 'summarise',
      input: 'Short note that should hit monthly hard cap.',
      redact: true,
    });
    expect(capped.status).toBe(429);
    expect((capped.json as Record<string, unknown>).code).toBe('MONTHLY_CALL_CAP');

    await saveAdminSettingsBatch({
      entries: [{ key: 'ai.enabled', value: 'false', isSecret: false }],
      actor: 'admin',
      ip: '127.0.0.1',
    });

    const disabled = await handleAiRequest({
      task: 'summarise',
      input: 'Should be blocked by global switch.',
      redact: true,
    });
    expect(disabled.status).toBe(403);
    expect((disabled.json as Record<string, unknown>).code).toBe('AI_DISABLED');

    const summary = await handleAiUsageSummary();
    expect(summary.status).toBe(200);
    const gov = (summary.json as { governance?: { perModule: Array<{ moduleId: string }>; config: { enabled: boolean } } }).governance;
    expect(gov?.config.enabled).toBe(false);
    expect(gov?.perModule.some((m) => m.moduleId === 'work-journal')).toBe(true);
  });

  it('enforces Level 3 auth on /api/admin/ai and allows model selection & cache clearing', async () => {
    const userToken = await signSessionToken('user', { sid: userSid, maxAgeSeconds: 3600 });
    const unauthReq = new NextRequest('https://personal.jyotirmoyb.com/api/admin/ai');
    const unauthRes = await adminAiGet(unauthReq);
    expect(unauthRes.status).toBe(401);

    const userReq = new NextRequest('https://personal.jyotirmoyb.com/api/admin/ai', {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${userToken}` },
    });
    const userRes = await adminAiGet(userReq);
    expect(userRes.status).toBe(403);

    const adminToken = await signSessionToken('admin', { sid: adminSid, maxAgeSeconds: 3600 });
    const postRes = await adminAiPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/admin/ai', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://personal.jyotirmoyb.com',
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          'x-csrf-token': adminCsrf,
        },
        body: JSON.stringify({
          action: 'update-settings',
          enabled: true,
          selectedModel: 'gemini-3.5-flash-lite',
          monthlyLimit: 2000,
        }),
      }),
    );
    expect(postRes.status).toBe(200);
    const postJson = await postRes.json();
    expect(postJson.dashboard.config.enabled).toBe(true);
    expect(postJson.dashboard.config.selectedModel).toBe('gemini-3.5-flash-lite');

    const clearRes = await adminAiPost(
      new NextRequest('https://personal.jyotirmoyb.com/api/admin/ai', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://personal.jyotirmoyb.com',
          cookie: `${SESSION_COOKIE_NAME}=${adminToken}`,
          'x-csrf-token': adminCsrf,
        },
        body: JSON.stringify({ action: 'clear-cache' }),
      }),
    );
    expect(clearRes.status).toBe(200);
    const clearJson = await clearRes.json();
    expect(clearJson.deletedCount).toBeGreaterThanOrEqual(1);
  });
});
