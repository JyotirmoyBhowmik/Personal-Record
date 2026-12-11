import crypto from 'node:crypto';
import { executeSql } from '../db/index';
import { ensureDatabaseMigrated } from '../db/migrate';
import { getResolvedSetting } from './admin-settings';

export interface AiModelInfo {
  id: string;
  label: string;
  tier: 'balanced' | 'reasoning' | 'multimodal' | 'lite';
  inputUsdPer1M: number;
  outputUsdPer1M: number;
  notes: string;
}

export const AI_MODEL_CATALOG: readonly AiModelInfo[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (Default)',
    tier: 'balanced',
    inputUsdPer1M: 0.15,
    outputUsdPer1M: 0.6,
    notes: 'Fast everyday reasoning, triage, summarization, and structured extraction.',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon',
    tier: 'reasoning',
    inputUsdPer1M: 1.25,
    outputUsdPer1M: 5.0,
    notes: 'High-depth architectural & incident root-cause synthesis.',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon',
    tier: 'reasoning',
    inputUsdPer1M: 2.5,
    outputUsdPer1M: 10.0,
    notes: 'Maximum depth analysis for complex post-incident & compliance drafts.',
  },
  {
    id: 'gemini-4-argon',
    label: 'Gemini 4 Argon',
    tier: 'multimodal',
    inputUsdPer1M: 0.3,
    outputUsdPer1M: 1.2,
    notes: 'Multimodal documents, PDFs, and mixed technical notes.',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    tier: 'lite',
    inputUsdPer1M: 0.075,
    outputUsdPer1M: 0.3,
    notes: 'Lowest-cost option for lightweight rewrites and short notes.',
  },
] as const;

export const ALLOWED_AI_MODELS = new Set(AI_MODEL_CATALOG.map((m) => m.id));

export function normalizeAllowedAiModel(raw?: string | null): string {
  const candidate = (raw || '').trim();
  if (ALLOWED_AI_MODELS.has(candidate)) return candidate;
  return 'gemini-4-hydrogen';
}

export function estimateAiCostUsd(
  model: string,
  promptTokens: number,
  outputTokens: number,
): number {
  const info = AI_MODEL_CATALOG.find((m) => m.id === model) ?? AI_MODEL_CATALOG[0];
  const inCost = (Math.max(0, promptTokens) / 1_000_000) * info.inputUsdPer1M;
  const outCost = (Math.max(0, outputTokens) / 1_000_000) * info.outputUsdPer1M;
  return Number((inCost + outCost).toFixed(6));
}

export interface AiGovernanceConfig {
  enabled: boolean;
  selectedModel: string;
  dailyLimit: number;
  dailyTokenBudget: number;
  monthlyLimit: number;
  monthlyTokenBudget: number;
  maxRequestChars: number;
  cacheEnabled: boolean;
  cacheTtlHours: number;
}

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (!raw || raw.trim() === '') return fallback;
  return raw.trim().toLowerCase() !== 'false' && raw.trim() !== '0';
}

function parseBoundedInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export async function getAiGovernanceConfig(): Promise<AiGovernanceConfig> {
  try {
    const [
      enabledRes,
      modelRes,
      dailyLimitRes,
      dailyBudgetRes,
      monthlyLimitRes,
      monthlyBudgetRes,
      maxCharsRes,
      cacheEnabledRes,
      cacheTtlRes,
    ] = await Promise.all([
      getResolvedSetting('ai.enabled'),
      getResolvedSetting('ai.selected_model'),
      getResolvedSetting('ai.daily_limit'),
      getResolvedSetting('ai.daily_token_budget'),
      getResolvedSetting('ai.monthly_limit'),
      getResolvedSetting('ai.monthly_token_budget'),
      getResolvedSetting('ai.max_request_chars'),
      getResolvedSetting('ai.cache_enabled'),
      getResolvedSetting('ai.cache_ttl_hours'),
    ]);

    return {
      enabled: parseBool(enabledRes?.value, true),
      selectedModel: normalizeAllowedAiModel(modelRes?.value),
      dailyLimit: parseBoundedInt(dailyLimitRes?.value, 100, 1, 10_000),
      dailyTokenBudget: parseBoundedInt(dailyBudgetRes?.value, 100_000, 1_000, 50_000_000),
      monthlyLimit: parseBoundedInt(monthlyLimitRes?.value, 1500, 1, 200_000),
      monthlyTokenBudget: parseBoundedInt(monthlyBudgetRes?.value, 2_000_000, 1_000, 500_000_000),
      maxRequestChars: parseBoundedInt(maxCharsRes?.value, 16_000, 500, 200_000),
      cacheEnabled: parseBool(cacheEnabledRes?.value, true),
      cacheTtlHours: parseBoundedInt(cacheTtlRes?.value, 168, 1, 720),
    };
  } catch {
    return {
      enabled: parseBool(process.env.AI_ENABLED, true),
      selectedModel: normalizeAllowedAiModel(process.env.AI_SELECTED_MODEL),
      dailyLimit: parseBoundedInt(process.env.AI_DAILY_LIMIT, 100, 1, 10_000),
      dailyTokenBudget: parseBoundedInt(process.env.AI_DAILY_TOKEN_BUDGET, 100_000, 1_000, 50_000_000),
      monthlyLimit: parseBoundedInt(process.env.AI_MONTHLY_LIMIT, 1500, 1, 200_000),
      monthlyTokenBudget: parseBoundedInt(process.env.AI_MONTHLY_TOKEN_BUDGET, 2_000_000, 1_000, 500_000_000),
      maxRequestChars: parseBoundedInt(process.env.AI_MAX_REQUEST_CHARS, 16_000, 500, 200_000),
      cacheEnabled: true,
      cacheTtlHours: 168,
    };
  }
}

export function computeRedactedCacheKey(params: {
  model: string;
  task: string;
  redactedInput: string;
  options?: Record<string, string>;
}): string {
  const canonicalOptions = Object.keys(params.options || {})
    .sort()
    .reduce<Record<string, string>>((acc, key) => {
      acc[key] = String(params.options![key]);
      return acc;
    }, {});

  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        v: 1,
        model: params.model,
        task: params.task,
        input: params.redactedInput,
        options: canonicalOptions,
      }),
    )
    .digest('hex');
}

export interface AiCapCheckResult {
  allowed: boolean;
  status?: number;
  code?: string;
  error?: string;
  dailyCalls: number;
  dailyTokens: number;
  monthlyCalls: number;
  monthlyTokens: number;
}

const fallbackDailyCalls = new Map<string, number>();
const fallbackDailyTokens = new Map<string, number>();
const fallbackMonthlyCalls = new Map<string, number>();
const fallbackMonthlyTokens = new Map<string, number>();

export async function checkAiGovernanceCaps(cfg: AiGovernanceConfig): Promise<AiCapCheckResult> {
  if (!cfg.enabled) {
    return {
      allowed: false,
      status: 403,
      code: 'AI_DISABLED',
      error: 'AI assistant is globally disabled by Admin policy.',
      dailyCalls: 0,
      dailyTokens: 0,
      monthlyCalls: 0,
      monthlyTokens: 0,
    };
  }

  const dayKey = new Date().toISOString().slice(0, 10);
  const monthKey = dayKey.slice(0, 7);

  let dailyCalls = fallbackDailyCalls.get(dayKey) ?? 0;
  let dailyTokens = fallbackDailyTokens.get(dayKey) ?? 0;
  let monthlyCalls = fallbackMonthlyCalls.get(monthKey) ?? 0;
  let monthlyTokens = fallbackMonthlyTokens.get(monthKey) ?? 0;

  try {
    await ensureDatabaseMigrated();
    const res = await executeSql<{
      daily_calls: number;
      daily_tokens: number;
      monthly_calls: number;
      monthly_tokens: number;
    }>(
      `select
         count(*) filter (where usage_date = current_date and cache_hit = false and blocked_reason is null)::int as daily_calls,
         coalesce(sum(total_tokens) filter (where usage_date = current_date and blocked_reason is null), 0)::int as daily_tokens,
         count(*) filter (where date_trunc('month', usage_date) = date_trunc('month', current_date) and cache_hit = false and blocked_reason is null)::int as monthly_calls,
         coalesce(sum(total_tokens) filter (where date_trunc('month', usage_date) = date_trunc('month', current_date) and blocked_reason is null), 0)::int as monthly_tokens
       from ai_usage_logs
       where archived_at is null`,
    );
    if (res.rows[0]) {
      dailyCalls = Number(res.rows[0].daily_calls ?? 0);
      dailyTokens = Number(res.rows[0].daily_tokens ?? 0);
      monthlyCalls = Number(res.rows[0].monthly_calls ?? 0);
      monthlyTokens = Number(res.rows[0].monthly_tokens ?? 0);
    }
  } catch {
    // Use fallback counters when DB unavailable
  }

  if (dailyCalls >= cfg.dailyLimit) {
    return {
      allowed: false,
      status: 429,
      code: 'DAILY_CALL_CAP',
      error: `Hard stop: daily AI call limit reached (${dailyCalls}/${cfg.dailyLimit}).`,
      dailyCalls,
      dailyTokens,
      monthlyCalls,
      monthlyTokens,
    };
  }
  if (dailyTokens >= cfg.dailyTokenBudget) {
    return {
      allowed: false,
      status: 429,
      code: 'DAILY_TOKEN_CAP',
      error: `Hard stop: daily AI token budget reached (${dailyTokens.toLocaleString()}/${cfg.dailyTokenBudget.toLocaleString()} tokens).`,
      dailyCalls,
      dailyTokens,
      monthlyCalls,
      monthlyTokens,
    };
  }
  if (monthlyCalls >= cfg.monthlyLimit) {
    return {
      allowed: false,
      status: 429,
      code: 'MONTHLY_CALL_CAP',
      error: `Hard stop: monthly AI call limit reached (${monthlyCalls}/${cfg.monthlyLimit}).`,
      dailyCalls,
      dailyTokens,
      monthlyCalls,
      monthlyTokens,
    };
  }
  if (monthlyTokens >= cfg.monthlyTokenBudget) {
    return {
      allowed: false,
      status: 429,
      code: 'MONTHLY_TOKEN_CAP',
      error: `Hard stop: monthly AI token budget reached (${monthlyTokens.toLocaleString()}/${cfg.monthlyTokenBudget.toLocaleString()} tokens).`,
      dailyCalls,
      dailyTokens,
      monthlyCalls,
      monthlyTokens,
    };
  }

  return {
    allowed: true,
    dailyCalls,
    dailyTokens,
    monthlyCalls,
    monthlyTokens,
  };
}

export async function lookupCachedAiResponse(cacheKey: string): Promise<{
  responseText: string;
  model: string;
  promptTokens: number;
  outputTokens: number;
  hitCount: number;
} | null> {
  try {
    await ensureDatabaseMigrated();
    const res = await executeSql<{
      response_text: string;
      model: string;
      prompt_tokens: number;
      output_tokens: number;
      hit_count: number;
    }>(
      `update ai_response_cache
       set hit_count = hit_count + 1,
           tokens_saved = tokens_saved + prompt_tokens + output_tokens,
           last_hit_at = now()
       where cache_key = $1
         and expires_at > now()
       returning response_text, model, prompt_tokens, output_tokens, hit_count`,
      [cacheKey],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      responseText: row.response_text,
      model: row.model,
      promptTokens: Number(row.prompt_tokens ?? 0),
      outputTokens: Number(row.output_tokens ?? 0),
      hitCount: Number(row.hit_count ?? 1),
    };
  } catch {
    return null;
  }
}

export async function storeCachedAiResponse(entry: {
  cacheKey: string;
  moduleId: string;
  taskMode: string;
  model: string;
  responseText: string;
  promptTokens: number;
  outputTokens: number;
  ttlHours: number;
}): Promise<void> {
  if (!entry.responseText.trim()) return;
  try {
    await ensureDatabaseMigrated();
    const expiresAt = new Date(Date.now() + entry.ttlHours * 3600 * 1000).toISOString();
    await executeSql(
      `insert into ai_response_cache (
         cache_key, module_id, task_mode, model, response_text,
         prompt_tokens, output_tokens, tokens_saved, hit_count, expires_at
       )
       values ($1, $2, $3, $4, $5, $6, $7, 0, 0, $8::timestamptz)
       on conflict (cache_key) do update set
         response_text = excluded.response_text,
         prompt_tokens = excluded.prompt_tokens,
         output_tokens = excluded.output_tokens,
         expires_at = excluded.expires_at`,
      [
        entry.cacheKey,
        entry.moduleId,
        entry.taskMode,
        entry.model,
        entry.responseText,
        entry.promptTokens,
        entry.outputTokens,
        expiresAt,
      ],
    );
  } catch {
    // Cache write is best-effort
  }
}

export async function clearAiResponseCacheServer(): Promise<number> {
  await ensureDatabaseMigrated();
  const res = await executeSql(`delete from ai_response_cache`);
  return res.rowCount;
}

export async function recordAiUsageEvent(entry: {
  moduleId: string;
  taskMode: string;
  model: string;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  redacted: boolean;
  cacheHit?: boolean;
  inputHash?: string;
  blockedReason?: string | null;
}): Promise<number> {
  const estimatedCostUsd =
    entry.cacheHit || entry.blockedReason
      ? 0
      : estimateAiCostUsd(entry.model, entry.promptTokens, entry.outputTokens);

  if (!entry.cacheHit && !entry.blockedReason) {
    const dayKey = new Date().toISOString().slice(0, 10);
    const monthKey = dayKey.slice(0, 7);
    fallbackDailyCalls.set(dayKey, (fallbackDailyCalls.get(dayKey) ?? 0) + 1);
    fallbackDailyTokens.set(dayKey, (fallbackDailyTokens.get(dayKey) ?? 0) + entry.totalTokens);
    fallbackMonthlyCalls.set(monthKey, (fallbackMonthlyCalls.get(monthKey) ?? 0) + 1);
    fallbackMonthlyTokens.set(monthKey, (fallbackMonthlyTokens.get(monthKey) ?? 0) + entry.totalTokens);
  }

  try {
    await ensureDatabaseMigrated();
    await executeSql(
      `insert into ai_usage_logs (
         module_id, task_mode, model, prompt_tokens, output_tokens, total_tokens,
         estimated_cost_usd, cache_hit, input_hash, blocked_reason, redacted, usage_date
       )
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, current_date)`,
      [
        entry.moduleId,
        entry.taskMode,
        entry.model,
        entry.promptTokens,
        entry.outputTokens,
        entry.totalTokens,
        estimatedCostUsd,
        Boolean(entry.cacheHit),
        entry.inputHash ?? null,
        entry.blockedReason ?? null,
        entry.redacted,
      ],
    );
  } catch {
    // Best-effort log; never leak prompt/response text
  }

  return estimatedCostUsd;
}

export interface AiGovernanceDashboardData {
  config: AiGovernanceConfig & {
    apiKeyConfigured: boolean;
    modelCatalog: readonly AiModelInfo[];
  };
  today: {
    calls: number;
    cacheHits: number;
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
  month: {
    calls: number;
    cacheHits: number;
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
  perModule: Array<{
    moduleId: string;
    calls: number;
    cacheHits: number;
    totalTokens: number;
    estimatedCostUsd: number;
  }>;
  cacheStats: {
    activeEntries: number;
    totalHits: number;
    totalTokensSaved: number;
  };
  recentLogs: Array<{
    id: string;
    moduleId: string;
    taskMode: string;
    model: string;
    promptTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    cacheHit: boolean;
    blockedReason: string | null;
    redacted: boolean;
    usageDate: string;
    createdAt: string;
  }>;
}

export async function getAiGovernanceDashboard(): Promise<AiGovernanceDashboardData> {
  const cfg = await getAiGovernanceConfig();
  let apiKeyConfigured = Boolean(
    process.env.GEMINI_API_KEY?.trim() && process.env.GEMINI_API_KEY.trim() !== 'MY_GEMINI_API_KEY',
  );
  try {
    const dbKey = await getResolvedSetting('ai.gemini_api_key');
    if (dbKey?.value?.trim() && dbKey.value.trim() !== 'MY_GEMINI_API_KEY') {
      apiKeyConfigured = true;
    }
  } catch {
    // Ignore
  }

  const emptySummary = {
    calls: 0,
    cacheHits: 0,
    promptTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
  };

  try {
    await ensureDatabaseMigrated();
    const [todayRes, monthRes, moduleRes, cacheRes, logsRes] = await Promise.all([
      executeSql<{
        calls: number;
        cache_hits: number;
        prompt_tokens: number;
        output_tokens: number;
        total_tokens: number;
        estimated_cost_usd: string | number;
      }>(
        `select
           count(*) filter (where cache_hit = false and blocked_reason is null)::int as calls,
           count(*) filter (where cache_hit = true)::int as cache_hits,
           coalesce(sum(prompt_tokens) filter (where blocked_reason is null), 0)::int as prompt_tokens,
           coalesce(sum(output_tokens) filter (where blocked_reason is null), 0)::int as output_tokens,
           coalesce(sum(total_tokens) filter (where blocked_reason is null), 0)::int as total_tokens,
           coalesce(sum(estimated_cost_usd) filter (where blocked_reason is null), 0)::numeric as estimated_cost_usd
         from ai_usage_logs
         where usage_date = current_date and archived_at is null`,
      ),
      executeSql<{
        calls: number;
        cache_hits: number;
        prompt_tokens: number;
        output_tokens: number;
        total_tokens: number;
        estimated_cost_usd: string | number;
      }>(
        `select
           count(*) filter (where cache_hit = false and blocked_reason is null)::int as calls,
           count(*) filter (where cache_hit = true)::int as cache_hits,
           coalesce(sum(prompt_tokens) filter (where blocked_reason is null), 0)::int as prompt_tokens,
           coalesce(sum(output_tokens) filter (where blocked_reason is null), 0)::int as output_tokens,
           coalesce(sum(total_tokens) filter (where blocked_reason is null), 0)::int as total_tokens,
           coalesce(sum(estimated_cost_usd) filter (where blocked_reason is null), 0)::numeric as estimated_cost_usd
         from ai_usage_logs
         where date_trunc('month', usage_date) = date_trunc('month', current_date)
           and archived_at is null`,
      ),
      executeSql<{
        module_id: string;
        calls: number;
        cache_hits: number;
        total_tokens: number;
        estimated_cost_usd: string | number;
      }>(
        `select
           module_id,
           count(*) filter (where cache_hit = false and blocked_reason is null)::int as calls,
           count(*) filter (where cache_hit = true)::int as cache_hits,
           coalesce(sum(total_tokens) filter (where blocked_reason is null), 0)::int as total_tokens,
           coalesce(sum(estimated_cost_usd) filter (where blocked_reason is null), 0)::numeric as estimated_cost_usd
         from ai_usage_logs
         where date_trunc('month', usage_date) = date_trunc('month', current_date)
           and archived_at is null
         group by module_id
         order by total_tokens desc, calls desc`,
      ),
      executeSql<{
        active_entries: number;
        total_hits: number;
        total_tokens_saved: number;
      }>(
        `select
           count(*) filter (where expires_at > now())::int as active_entries,
           coalesce(sum(hit_count), 0)::int as total_hits,
           coalesce(sum(tokens_saved), 0)::int as total_tokens_saved
         from ai_response_cache`,
      ),
      executeSql<Record<string, unknown>>(
        `select id, module_id, task_mode, model, prompt_tokens, output_tokens,
                total_tokens, estimated_cost_usd, cache_hit, blocked_reason,
                redacted, usage_date, created_at
         from ai_usage_logs
         where archived_at is null
         order by created_at desc
         limit 50`,
      ),
    ]);

    const t = todayRes.rows[0];
    const m = monthRes.rows[0];
    const c = cacheRes.rows[0];

    return {
      config: {
        ...cfg,
        apiKeyConfigured,
        modelCatalog: AI_MODEL_CATALOG,
      },
      today: t
        ? {
            calls: Number(t.calls ?? 0),
            cacheHits: Number(t.cache_hits ?? 0),
            promptTokens: Number(t.prompt_tokens ?? 0),
            outputTokens: Number(t.output_tokens ?? 0),
            totalTokens: Number(t.total_tokens ?? 0),
            estimatedCostUsd: Number(Number(t.estimated_cost_usd ?? 0).toFixed(6)),
          }
        : emptySummary,
      month: m
        ? {
            calls: Number(m.calls ?? 0),
            cacheHits: Number(m.cache_hits ?? 0),
            promptTokens: Number(m.prompt_tokens ?? 0),
            outputTokens: Number(m.output_tokens ?? 0),
            totalTokens: Number(m.total_tokens ?? 0),
            estimatedCostUsd: Number(Number(m.estimated_cost_usd ?? 0).toFixed(6)),
          }
        : emptySummary,
      perModule: moduleRes.rows.map((r) => ({
        moduleId: String(r.module_id),
        calls: Number(r.calls ?? 0),
        cacheHits: Number(r.cache_hits ?? 0),
        totalTokens: Number(r.total_tokens ?? 0),
        estimatedCostUsd: Number(Number(r.estimated_cost_usd ?? 0).toFixed(6)),
      })),
      cacheStats: {
        activeEntries: Number(c?.active_entries ?? 0),
        totalHits: Number(c?.total_hits ?? 0),
        totalTokensSaved: Number(c?.total_tokens_saved ?? 0),
      },
      recentLogs: logsRes.rows.map((r) => ({
        id: String(r.id),
        moduleId: String(r.module_id),
        taskMode: String(r.task_mode),
        model: String(r.model),
        promptTokens: Number(r.prompt_tokens ?? 0),
        outputTokens: Number(r.output_tokens ?? 0),
        totalTokens: Number(r.total_tokens ?? 0),
        estimatedCostUsd: Number(Number(r.estimated_cost_usd ?? 0).toFixed(6)),
        cacheHit: Boolean(r.cache_hit),
        blockedReason: r.blocked_reason ? String(r.blocked_reason) : null,
        redacted: Boolean(r.redacted),
        usageDate: String(r.usage_date ?? '').slice(0, 10),
        createdAt: String(r.created_at ?? ''),
      })),
    };
  } catch {
    return {
      config: {
        ...cfg,
        apiKeyConfigured,
        modelCatalog: AI_MODEL_CATALOG,
      },
      today: emptySummary,
      month: emptySummary,
      perModule: [],
      cacheStats: { activeEntries: 0, totalHits: 0, totalTokensSaved: 0 },
      recentLogs: [],
    };
  }
}
