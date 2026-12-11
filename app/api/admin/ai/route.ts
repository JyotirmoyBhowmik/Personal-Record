import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireApiAccess } from '../../../../src/lib/api-guard';
import { saveAdminSettingsBatch } from '../../../../src/lib/admin-settings';
import { writeDatabaseAuditLog } from '../../../../src/lib/auth-server';
import {
  ALLOWED_AI_MODELS,
  clearAiResponseCacheServer,
  getAiGovernanceDashboard,
} from '../../../../src/lib/ai-governance';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UpdateAiGovernanceSchema = z.object({
  action: z.literal('update-settings'),
  enabled: z.boolean().optional(),
  selectedModel: z.string().trim().optional(),
  dailyLimit: z.number().int().min(1).max(10000).optional(),
  dailyTokenBudget: z.number().int().min(1000).max(50000000).optional(),
  monthlyLimit: z.number().int().min(1).max(200000).optional(),
  monthlyTokenBudget: z.number().int().min(1000).max(500000000).optional(),
  maxRequestChars: z.number().int().min(500).max(200000).optional(),
  cacheEnabled: z.boolean().optional(),
  cacheTtlHours: z.number().int().min(1).max(720).optional(),
});

export async function GET(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: false,
    routeKey: 'admin-ai-get',
    maxPerMinute: 60,
  });
  if (!guard.ok) return guard.response;

  const dashboard = await getAiGovernanceDashboard();
  return NextResponse.json(
    { ok: true, dashboard },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: NextRequest) {
  const guard = await requireApiAccess(request, {
    level: 3,
    requireCsrf: true,
    routeKey: 'admin-ai-post',
    maxPerMinute: 30,
  });
  if (!guard.ok) return guard.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (body.action === 'clear-cache') {
    const deletedCount = await clearAiResponseCacheServer();
    await writeDatabaseAuditLog({
      actor: 'admin',
      action: 'ai.cache_cleared',
      target: 'ai_response_cache',
      meta: { deletedCount },
      ip: guard.ip,
    });
    const dashboard = await getAiGovernanceDashboard();
    return NextResponse.json(
      { ok: true, deletedCount, dashboard },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const parsed = UpdateAiGovernanceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid AI governance payload.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const d = parsed.data;
  if (d.selectedModel !== undefined && !ALLOWED_AI_MODELS.has(d.selectedModel)) {
    return NextResponse.json(
      { error: `Unsupported Gemini model: ${d.selectedModel}` },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const entries: Array<{ key: string; value: string; isSecret?: boolean }> = [];
  if (d.enabled !== undefined) entries.push({ key: 'ai.enabled', value: String(d.enabled) });
  if (d.selectedModel !== undefined) entries.push({ key: 'ai.selected_model', value: d.selectedModel });
  if (d.dailyLimit !== undefined) entries.push({ key: 'ai.daily_limit', value: String(d.dailyLimit) });
  if (d.dailyTokenBudget !== undefined) entries.push({ key: 'ai.daily_token_budget', value: String(d.dailyTokenBudget) });
  if (d.monthlyLimit !== undefined) entries.push({ key: 'ai.monthly_limit', value: String(d.monthlyLimit) });
  if (d.monthlyTokenBudget !== undefined) entries.push({ key: 'ai.monthly_token_budget', value: String(d.monthlyTokenBudget) });
  if (d.maxRequestChars !== undefined) entries.push({ key: 'ai.max_request_chars', value: String(d.maxRequestChars) });
  if (d.cacheEnabled !== undefined) entries.push({ key: 'ai.cache_enabled', value: String(d.cacheEnabled) });
  if (d.cacheTtlHours !== undefined) entries.push({ key: 'ai.cache_ttl_hours', value: String(d.cacheTtlHours) });

  if (entries.length > 0) {
    await saveAdminSettingsBatch({
      entries,
      actor: 'admin',
      ip: guard.ip,
    });
  }

  const dashboard = await getAiGovernanceDashboard();
  return NextResponse.json(
    { ok: true, dashboard },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
