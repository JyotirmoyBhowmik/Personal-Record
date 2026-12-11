import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  assertPublicHostname,
  checkRateLimit,
  parseHostAndPort,
} from './security';
import { analyzeUrlStatically } from '../../src/lib/engines/phishingEngine';
import { getResolvedSetting } from '../../src/lib/admin-settings';

import { executeSql } from '../../src/db/index';
import { redactAiInput } from '../../src/lib/ai-redaction';

const aiRequestSchema = z.object({
  task: z.enum([
    'language_tutor',
    'inbox_triage',
    'runbook',
    'log_analyzer',
    'meeting_actions',
    'cert_prep',
    'summarise',
    'rewrite',
  ]),
  input: z.string().min(1).max(200_000),
  redact: z.boolean().optional(),
  moduleId: z.string().min(1).max(64).optional(),
  options: z.record(z.string(), z.string()).optional(),
  pdfBase64: z.string().max(6_000_000).optional(),
});

const certRequestSchema = z.object({
  hostname: z.string().min(3).max(260),
  port: z.number().int().min(1).max(65535).optional(),
  previousDns: z
    .object({
      a: z.array(z.string()).optional(),
      aaaa: z.array(z.string()).optional(),
      mx: z.array(z.string()).optional(),
      ns: z.array(z.string()).optional(),
      txt: z.array(z.string()).optional(),
      dmarc: z.array(z.string()).optional(),
    })
    .optional(),
});

const urlRequestSchema = z.object({
  url: z.string().url().max(2048),
  checkReputation: z.boolean().optional(),
});

const notifyRequestSchema = z.object({
  channel: z.enum(['telegram']),
  chatId: z.string().regex(/^(?:-?\d{1,32}|@[a-zA-Z0-9_]{5,32})$/, 'Invalid Telegram chat ID format.'),
  message: z.string().min(1).max(1000),
});

// Simple per-day fallback counters when DB is unavailable
const aiDailyUsage = new Map<string, number>();
const aiDailyTokensFallback = new Map<string, number>();

function checkAiDailyQuota(limit = 100): { allowed: boolean; used: number; limit: number } {
  const dayKey = new Date().toISOString().slice(0, 10);
  const used = aiDailyUsage.get(dayKey) ?? 0;
  if (used >= limit) {
    return { allowed: false, used, limit };
  }
  aiDailyUsage.set(dayKey, used + 1);
  return { allowed: true, used: used + 1, limit };
}

async function getTodayTokenUsage(): Promise<number> {
  const dayKey = new Date().toISOString().slice(0, 10);
  try {
    const result = await executeSql<{ total?: number }>(
      `select coalesce(sum(total_tokens), 0)::int as total from ai_usage_logs where usage_date = current_date and archived_at is null`,
    );
    const total = Number(result.rows[0]?.total ?? 0);
    if (Number.isFinite(total)) return total;
  } catch {
    // Fallback to in-memory counter if DB is unavailable
  }
  return aiDailyTokensFallback.get(dayKey) ?? 0;
}

async function recordAiUsageLog(entry: {
  moduleId: string;
  taskMode: string;
  model: string;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  redacted: boolean;
}): Promise<void> {
  const dayKey = new Date().toISOString().slice(0, 10);
  aiDailyTokensFallback.set(dayKey, (aiDailyTokensFallback.get(dayKey) ?? 0) + entry.totalTokens);
  try {
    await executeSql(
      `insert into ai_usage_logs (module_id, task_mode, model, prompt_tokens, output_tokens, total_tokens, redacted, usage_date)
       values ($1, $2, $3, $4, $5, $6, $7, current_date)`,
      [
        entry.moduleId,
        entry.taskMode,
        entry.model,
        entry.promptTokens,
        entry.outputTokens,
        entry.totalTokens,
        entry.redacted,
      ],
    );
  } catch {
    // Best-effort log; never leak prompt/response text
  }
}

export async function handleAiUsageSummary() {
  let dailyTokenBudget = 100_000;
  let maxRequestChars = 16_000;
  let dailyLimit = 100;
  try {
    const [b, m, l] = await Promise.all([
      getResolvedSetting('ai.daily_token_budget'),
      getResolvedSetting('ai.max_request_chars'),
      getResolvedSetting('ai.daily_limit'),
    ]);
    if (b?.value && Number.isFinite(Number(b.value))) {
      dailyTokenBudget = Math.max(1000, Math.min(10_000_000, Number(b.value)));
    }
    if (m?.value && Number.isFinite(Number(m.value))) {
      maxRequestChars = Math.max(500, Math.min(200_000, Number(m.value)));
    }
    if (l?.value && Number.isFinite(Number(l.value))) {
      dailyLimit = Math.max(5, Math.min(5000, Number(l.value)));
    }
  } catch {
    // Use defaults
  }

  const usedTokensToday = await getTodayTokenUsage();
  let logs: Array<{
    id: string;
    moduleId: string;
    taskMode: string;
    model: string;
    totalTokens: number;
    redacted: boolean;
    usageDate: string;
    createdAt: string;
  }> = [];

  try {
    const result = await executeSql<Record<string, unknown>>(
      `select id, module_id, task_mode, model, total_tokens, redacted, usage_date, created_at
       from ai_usage_logs
       where archived_at is null
       order by created_at desc
       limit 50`,
    );
    logs = result.rows.map((r) => ({
      id: String(r.id),
      moduleId: String(r.module_id),
      taskMode: String(r.task_mode),
      model: String(r.model),
      totalTokens: Number(r.total_tokens ?? 0),
      redacted: Boolean(r.redacted),
      usageDate: String(r.usage_date ?? '').slice(0, 10),
      createdAt: String(r.created_at ?? ''),
    }));
  } catch {
    logs = [];
  }

  return {
    status: 200,
    json: {
      dailyTokenBudget,
      usedTokensToday,
      remainingTokens: Math.max(0, dailyTokenBudget - usedTokensToday),
      maxRequestChars,
      dailyLimit,
      logs,
    },
  };
}

function buildPrompt(
  task: z.infer<typeof aiRequestSchema>['task'],
  input: string,
  options: Record<string, string> = {},
) {
  switch (task) {
    case 'language_tutor': {
      const langName = options.language || 'Hindi';
      const isCorrection = options.mode === 'correction';
      const showTranslit = options.transliteration !== 'off';
      const topic = options.topic ? ` Scenario/topic: "${options.topic}".` : '';
      const translitRule = showTranslit
        ? 'Include natural Roman transliteration right after each native-script sentence.'
        : 'Respond primarily in native script and English; omit Roman transliteration unless needed to clarify pronunciation.';
      const system = isCorrection
        ? `You are a supportive Indian language coach for ${langName} in strict Correction Mode.${topic} Inspect the learner's message for grammar, gender agreement, verb conjugation, word choice, and politeness register (aap/tum/apni/tumi). Structure your reply cleanly with: 1) Corrected ${langName} version, 2) What changed & why (1-2 crisp bullets), 3) Natural conversational reply to keep the dialogue going. ${translitRule}`
        : `You are a friendly Indian language tutor for ${langName} (India context).${topic} Reply concisely in natural ${langName} script, followed by English translation and one short practical tip or follow-up question. ${translitRule}`;
      return {
        system,
        contents: input,
        responseMimeType: undefined as string | undefined,
      };
    }
    case 'inbox_triage': {
      const tone = options.tone || 'Direct & Architectural';
      const samples = (options.writingSamples || '').trim().slice(0, 3500);
      const sampleSection = samples
        ? `\n\nMatch the voice, greeting, sentence length, and closing style of these personal writing samples:\n${samples}`
        : '';

      if (options.format === 'json') {
        return {
          system:
            `You are an executive inbox assistant. Analyze the provided (already PII-redacted) email thread and return ONLY valid JSON with these exact keys:\n` +
            `- "subject": concise inferred subject (string)\n` +
            `- "summary": array of 2 to 4 crisp bullet strings\n` +
            `- "urgency": one of "low", "medium", "high", "critical"\n` +
            `- "quadrant": one of "do_first", "schedule", "delegate", "eliminate"\n` +
            `- "deadlines": array of objects { "label": string, "date": "YYYY-MM-DD" or "" }\n` +
            `- "actionItems": array of objects { "task": string, "owner": string, "done": false }\n` +
            `- "draftReply": ready-to-send reply string in a "${tone}" tone preserving any [REDACTED_*] / [EMAIL_n] / [PHONE_n] placeholders without inventing real contact info.` +
            sampleSection,
          contents: input,
          responseMimeType: 'application/json' as string | undefined,
        };
      }

      return {
        system:
          `Summarize the email thread in 3 concise bullet points, list explicit action items and deadlines, state urgency (Low/Medium/High/Critical), and draft a reply in a "${tone}" tone.` +
          sampleSection,
        contents: input,
        responseMimeType: undefined as string | undefined,
      };
    }
    case 'runbook':
      return {
        system: `You are a Principal SRE & Network Architect. Convert these raw incident notes into a clean Markdown ${options.kind || 'Runbook'} titled "${options.title || 'Incident'}" with sections: Symptoms & Detection, Immediate Triage Commands, Mitigation Steps, Rollback, and Prevention Follow-ups.`,
        contents: input,
        responseMimeType: undefined as string | undefined,
      };
    case 'log_analyzer':
      return {
        system:
          'You are a Principal Network & Security Architect. Summarize the provided logs/config findings, rank probable root causes by likelihood, and provide exact CLI verification and remediation steps. Keep it structured and actionable.',
        contents: input,
        responseMimeType: undefined as string | undefined,
      };
    case 'meeting_actions':
      return {
        system: `Convert these meeting notes for "${options.title || 'Architecture Sync'}" into a crisp follow-up email with Subject line, Key Decisions, and Action Items (Task, Owner, Due Date), signed concisely.`,
        contents: input,
        responseMimeType: undefined as string | undefined,
      };
    case 'cert_prep':
      return {
        system: `Generate 4 realistic multiple-choice exam questions for ${options.track || 'CISSP'} from the provided study material. Return ONLY a JSON array of objects with keys: "question" (string), "answer" (string explanation), "choices" (array of 4 strings), "correctIndex" (0-3 integer).`,
        contents: input,
        responseMimeType: undefined as string | undefined,
      };
    case 'summarise': {
      const style = options.tone || 'executive_bullets';
      return {
        system: `Summarize the provided text in "${style}" style. Preserve concrete numbers, dates, owners, decisions, and any [REDACTED_*] tokens verbatim without inventing personal details.`,
        contents: input,
        responseMimeType: undefined as string | undefined,
      };
    }
    case 'rewrite': {
      const tone = options.tone || 'crisp_professional';
      return {
        system: `Rewrite the provided message in a "${tone}" tone while keeping all factual details, commitments, and any [REDACTED_*] tokens completely intact.`,
        contents: input,
        responseMimeType: undefined as string | undefined,
      };
    }
  }
}

export async function handleAiRequest(body: unknown) {
  const parsed = aiRequestSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, json: { error: 'Invalid AI request payload.', details: parsed.error.flatten() } };
  }

  let apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  let dailyLimit = 100;
  let dailyTokenBudget = 100_000;
  let maxRequestChars = 16_000;
  try {
    const [dbKey, dbLimit, dbBudget, dbMaxChars] = await Promise.all([
      getResolvedSetting('ai.gemini_api_key'),
      getResolvedSetting('ai.daily_limit'),
      getResolvedSetting('ai.daily_token_budget'),
      getResolvedSetting('ai.max_request_chars'),
    ]);
    if (dbKey?.value?.trim()) apiKey = dbKey.value.trim();
    if (dbLimit?.value && Number.isFinite(Number(dbLimit.value))) {
      dailyLimit = Math.max(5, Math.min(5000, Number(dbLimit.value)));
    }
    if (dbBudget?.value && Number.isFinite(Number(dbBudget.value))) {
      dailyTokenBudget = Math.max(1000, Math.min(10_000_000, Number(dbBudget.value)));
    }
    if (dbMaxChars?.value && Number.isFinite(Number(dbMaxChars.value))) {
      maxRequestChars = Math.max(500, Math.min(200_000, Number(dbMaxChars.value)));
    }
  } catch {
    // Fallback cleanly to env/defaults when DB is unavailable
  }

  // Enforce per-request input size limit (Admin setting ai.max_request_chars)
  if (parsed.data.input.length > maxRequestChars) {
    return {
      status: 413,
      json: {
        error: `Input exceeds per-request size limit (${parsed.data.input.length.toLocaleString()} / ${maxRequestChars.toLocaleString()} chars). Shorten the text or raise ai.max_request_chars in Admin.`,
        maxRequestChars,
      },
    };
  }

  // Enforce daily token budget before calling upstream Gemini API
  const usedTokensBefore = await getTodayTokenUsage();
  if (usedTokensBefore >= dailyTokenBudget) {
    return {
      status: 429,
      json: {
        error: `Daily AI token budget reached (${usedTokensBefore.toLocaleString()}/${dailyTokenBudget.toLocaleString()} tokens). Try again tomorrow or raise ai.daily_token_budget in Admin.`,
        usedTokensToday: usedTokensBefore,
        dailyTokenBudget,
      },
    };
  }

  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      status: 200,
      json: {
        provider: 'fallback',
        text: '',
        warning:
          'AI assistant is not configured yet (no Gemini API key set on server). Local features and offline analysis remain fully active.',
      },
    };
  }

  const quota = checkAiDailyQuota(dailyLimit);
  if (!quota.allowed) {
    return {
      status: 429,
      json: {
        error: `Daily AI request quota reached (${quota.used}/${quota.limit}). Try again tomorrow or raise ai.daily_limit in Admin.`,
      },
    };
  }

  const shouldRedact = parsed.data.redact !== false;
  const redaction = shouldRedact
    ? redactAiInput(parsed.data.input)
    : { redactedText: parsed.data.input, counts: { emails: 0, phones: 0, ips: 0, hostnames: 0, total: 0 } };
  const effectiveModuleId = parsed.data.moduleId || (parsed.data.task === 'inbox_triage' || parsed.data.task === 'meeting_actions' || parsed.data.task === 'summarise' || parsed.data.task === 'rewrite' ? 'ai-assistant' : parsed.data.task);

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const prompt = buildPrompt(parsed.data.task, redaction.redactedText, parsed.data.options);

    const contents =
      parsed.data.task === 'cert_prep' && parsed.data.pdfBase64
        ? {
            parts: [
              {
                inlineData: {
                  mimeType: 'application/pdf',
                  data: parsed.data.pdfBase64,
                },
              },
              { text: prompt.contents },
            ],
          }
        : prompt.contents;

    const modelName = 'gemini-4-hydrogen';
    const response = await ai.models.generateContent({
      model: modelName,
      contents,
      config: {
        systemInstruction: prompt.system,
        ...(prompt.responseMimeType ? { responseMimeType: prompt.responseMimeType } : {}),
      },
    });

    const outText = response.text || '';
    const usageMeta = (response as unknown as {
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
    }).usageMetadata;
    const promptTokens = Number(usageMeta?.promptTokenCount ?? Math.ceil((prompt.system.length + redaction.redactedText.length) / 4));
    const outputTokens = Number(usageMeta?.candidatesTokenCount ?? Math.ceil(outText.length / 4));
    const totalTokens = Number(usageMeta?.totalTokenCount ?? promptTokens + outputTokens);

    await recordAiUsageLog({
      moduleId: effectiveModuleId,
      taskMode: parsed.data.task,
      model: modelName,
      promptTokens,
      outputTokens,
      totalTokens,
      redacted: shouldRedact,
    });

    return {
      status: 200,
      json: {
        provider: 'gemini',
        text: outText,
        redacted: shouldRedact,
        redactionCounts: redaction.counts,
        usage: {
          promptTokens,
          outputTokens,
          totalTokens,
          usedTokensToday: usedTokensBefore + totalTokens,
          dailyTokenBudget,
        },
        quota: { used: quota.used, limit: quota.limit },
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gemini request failed.';
    return {
      status: 502,
      json: { error: msg, provider: 'error' },
    };
  }
}

function getRegistrableDomain(hostname: string): string {
  const parts = hostname.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const secondLevelCc = new Set(['co', 'in', 'org', 'net', 'gov', 'ac', 'edu', 'com']);
  if (
    parts[parts.length - 1].length === 2 &&
    secondLevelCc.has(parts[parts.length - 2]) &&
    parts.length >= 3
  ) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

export interface RdapInfo {
  domain: string;
  registeredAt: string | null;
  expiresAt: string | null;
  ageDays: number | null;
  registrar: string | null;
}

async function fetchRdapInfo(hostname: string): Promise<RdapInfo> {
  const rootDomain = getRegistrableDomain(hostname);
  const empty: RdapInfo = {
    domain: rootDomain,
    registeredAt: null,
    expiresAt: null,
    ageDays: null,
    registrar: null,
  };
  if (net.isIP(hostname)) return empty;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(rootDomain)}`, {
        signal: controller.signal,
        headers: { Accept: 'application/rdap+json, application/json' },
      });
      if (!res.ok) return empty;
      const data = (await res.json()) as {
        events?: { eventAction?: string; eventDate?: string }[];
        entities?: { roles?: string[]; vcardArray?: unknown[] }[];
      };

      const regEvent = data.events?.find((e) => e.eventAction === 'registration');
      const expEvent = data.events?.find((e) => e.eventAction === 'expiration');
      const registeredAt = regEvent?.eventDate ? regEvent.eventDate.slice(0, 10) : null;
      const expiresAt = expEvent?.eventDate ? expEvent.eventDate.slice(0, 10) : null;
      const ageDays = registeredAt
        ? Math.max(0, Math.floor((Date.now() - new Date(registeredAt).getTime()) / (1000 * 60 * 60 * 24)))
        : null;

      let registrar: string | null = null;
      const regEntity = data.entities?.find((e) => e.roles?.includes('registrar'));
      if (regEntity && Array.isArray(regEntity.vcardArray) && Array.isArray(regEntity.vcardArray[1])) {
        const fnField = (regEntity.vcardArray[1] as unknown[][]).find((f) => Array.isArray(f) && f[0] === 'fn');
        if (fnField && typeof fnField[3] === 'string') registrar = fnField[3];
      }

      return { domain: rootDomain, registeredAt, expiresAt, ageDays, registrar };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return empty;
  }
}

export interface TlsInspectionResult {
  subject: string;
  issuer: string;
  sans: string[];
  validFrom: string;
  validTo: string;
  daysRemaining: number;
  certAgeDays: number;
  serialNumber: string;
  protocol: string | null;
  cipher: string | null;
  chain: Array<{ subject: string; issuer: string; validTo: string }>;
}

function inspectTlsCert(
  hostname: string,
  resolvedIp: string,
  port = 443,
): Promise<TlsInspectionResult | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val: TlsInspectionResult | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const socket = tls.connect(
      {
        host: resolvedIp,
        port,
        servername: net.isIP(hostname) ? undefined : hostname,
        rejectUnauthorized: false,
        timeout: 5500,
      },
      () => {
        try {
          const cert = socket.getPeerCertificate(true);
          const protocol = socket.getProtocol() || null;
          const cipherInfo = socket.getCipher();
          socket.end();

          if (!cert || !cert.valid_to) {
            done(null);
            return;
          }

          const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
          const sans = (cert.subjectaltname || '')
            .split(',')
            .map((s) => s.trim().replace(/^DNS:|^IP Address:/i, ''))
            .filter(Boolean);

          const validToMs = Date.parse(cert.valid_to);
          const validFromMs = Date.parse(cert.valid_from);
          const daysRemaining = Number.isFinite(validToMs)
            ? Math.ceil((validToMs - Date.now()) / (24 * 3600 * 1000))
            : 0;
          const certAgeDays = Number.isFinite(validFromMs)
            ? Math.max(0, Math.floor((Date.now() - validFromMs) / (24 * 3600 * 1000)))
            : 0;

          // Walk certificate chain safely (max 6 links, guard against self-signed cycles)
          const chain: Array<{ subject: string; issuer: string; validTo: string }> = [];
          const seenFingerprints = new Set<string>();
          let cursor: tls.DetailedPeerCertificate | undefined = cert;
          for (let depth = 0; depth < 6 && cursor && cursor.subject; depth++) {
            const fp = cursor.fingerprint256 || cursor.serialNumber || `${depth}`;
            if (seenFingerprints.has(fp)) break;
            seenFingerprints.add(fp);
            chain.push({
              subject: pick(cursor.subject?.CN) || pick(cursor.subject?.O) || 'Unknown',
              issuer: pick(cursor.issuer?.O) || pick(cursor.issuer?.CN) || 'Unknown CA',
              validTo: cursor.valid_to || '',
            });
            cursor = cursor.issuerCertificate;
          }

          done({
            subject: pick(cert.subject?.CN) || hostname,
            issuer: pick(cert.issuer?.O) || pick(cert.issuer?.CN) || 'Unknown CA',
            sans,
            validFrom: cert.valid_from,
            validTo: cert.valid_to,
            daysRemaining,
            certAgeDays,
            serialNumber: cert.serialNumber || '',
            protocol,
            cipher: cipherInfo?.name || null,
            chain,
          });
        } catch {
          done(null);
        }
      },
    );
    socket.on('error', () => done(null));
    socket.on('timeout', () => {
      socket.destroy();
      done(null);
    });
  });
}

export interface DnsSnapshot {
  a: string[];
  aaaa: string[];
  mx: string[];
  ns: string[];
  txt: string[];
  spf: string | null;
  dmarc: string[];
  caa: string[];
}

async function resolveDnsRecords(hostname: string): Promise<DnsSnapshot> {
  if (net.isIP(hostname)) {
    return { a: [hostname], aaaa: [], mx: [], ns: [], txt: [], spf: null, dmarc: [], caa: [] };
  }
  const root = getRegistrableDomain(hostname);
  const [a, aaaa, mx, txt, ns, dmarc, caa] = await Promise.all([
    dns.resolve4(hostname).catch(() => [] as string[]),
    dns.resolve6(hostname).catch(() => [] as string[]),
    dns
      .resolveMx(hostname)
      .then((r) => r.sort((x, y) => x.priority - y.priority).map((x) => `${x.priority} ${x.exchange}`))
      .catch(() => [] as string[]),
    dns
      .resolveTxt(hostname)
      .then((r) => r.map((chunks) => chunks.join('')).slice(0, 12))
      .catch(() => [] as string[]),
    dns.resolveNs(root).catch(() => [] as string[]),
    dns
      .resolveTxt(`_dmarc.${root}`)
      .then((r) => r.map((c) => c.join('')))
      .catch(() => [] as string[]),
    dns
      .resolveCaa(root)
      .then((r) =>
        r.map((c) => `${c.critical ? 'critical ' : ''}${c.issue || c.issuewild || c.iodef || ''}`.trim()),
      )
      .catch(() => [] as string[]),
  ]);
  const spf = txt.find((t) => /^v=spf1\b/i.test(t.trim())) ?? null;
  return { a, aaaa, mx, ns, txt, spf, dmarc, caa };
}

export function diffDnsSnapshots(
  prev: Partial<DnsSnapshot> | undefined,
  next: DnsSnapshot,
): { changed: boolean; added: string[]; removed: string[] } {
  if (!prev) return { changed: false, added: [], removed: [] };
  const keys: Array<keyof Pick<DnsSnapshot, 'a' | 'aaaa' | 'mx' | 'ns' | 'txt' | 'dmarc'>> = [
    'a',
    'aaaa',
    'mx',
    'ns',
    'txt',
    'dmarc',
  ];
  const added: string[] = [];
  const removed: string[] = [];
  for (const k of keys) {
    const oldSet = new Set((prev[k] || []).map((v) => v.trim()));
    const newSet = new Set((next[k] || []).map((v) => v.trim()));
    for (const v of newSet) {
      if (!oldSet.has(v)) added.push(`${k.toUpperCase()}: +${v}`);
    }
    for (const v of oldSet) {
      if (!newSet.has(v)) removed.push(`${k.toUpperCase()}: -${v}`);
    }
  }
  return { changed: added.length > 0 || removed.length > 0, added, removed };
}

export async function handleCheckCertRequest(body: unknown) {
  const parsed = certRequestSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, json: { error: 'Please provide a valid public hostname (optional :port).' } };
  }

  try {
    const { hostname: cleanHost, port } = parseHostAndPort(parsed.data.hostname, parsed.data.port);

    // Per-asset rate limit: max 6 live checks per minute per host:port
    const assetLimit = await checkRateLimit(`${cleanHost}:${port}`, 'check-cert-asset', 6, 60_000);
    if (!assetLimit.allowed) {
      return {
        status: 429,
        json: {
          error: `Per-asset rate limit exceeded for ${cleanHost}:${port}. Retry in ${assetLimit.retryAfterSec}s.`,
        },
      };
    }

    const { hostname, addresses } = await assertPublicHostname(cleanHost);
    const [cert, dnsRecords, rdap] = await Promise.all([
      inspectTlsCert(hostname, addresses[0], port),
      resolveDnsRecords(hostname),
      fetchRdapInfo(hostname),
    ]);
    const dnsChanges = diffDnsSnapshots(parsed.data.previousDns, dnsRecords);

    return {
      status: 200,
      json: {
        hostname,
        port,
        resolvedIp: addresses[0],
        cert,
        dns: dnsRecords,
        dnsChanges,
        rdap,
        checkedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return { status: 400, json: { error: err instanceof Error ? err.message : 'Host check rejected.' } };
  }
}

/**
 * Performs a single HEAD request pinned directly to a pre-validated resolved IP
 * so DNS rebinding between assertPublicHostname() and connect() is impossible.
 * Never reads body bytes or executes scripts.
 */
function safePinnedHeadRequest(
  targetUrl: URL,
  resolvedIp: string,
  timeoutMs = 5000,
): Promise<{ status: number; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const isHttps = targetUrl.protocol === 'https:';
    const port = targetUrl.port ? Number(targetUrl.port) : isHttps ? 443 : 80;
    const ipFamily = net.isIP(resolvedIp) === 6 ? 6 : 4;

    const reqOptions: https.RequestOptions = {
      protocol: targetUrl.protocol,
      hostname: targetUrl.hostname,
      port,
      path: `${targetUrl.pathname || '/'}${targetUrl.search || ''}`,
      method: 'HEAD',
      headers: {
        Host: targetUrl.host,
        'User-Agent': 'personal-hub-link-inspector/1.0',
        Accept: 'text/html,*/*;q=0.1',
      },
      timeout: timeoutMs,
      lookup: (_h, _opts, cb) => {
        cb(null, resolvedIp, ipFamily);
      },
    };

    const mod = isHttps ? https : http;
    const req = mod.request(reqOptions, (res) => {
      res.destroy(); // Never download response body or attachments
      resolve({ status: res.statusCode || 0, headers: res.headers });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Request timed out while inspecting URL.'));
    });
    req.on('error', (err) => reject(err));
    req.end();
  });
}

async function optionalReputationLookup(targetUrl: string): Promise<{
  enabled: boolean;
  provider: string;
  maliciousCount?: number;
  suspiciousCount?: number;
  summary?: string;
}> {
  let vtKey = '';
  try {
    const setting = await getResolvedSetting('security.virustotal_api_key');
    vtKey = setting?.value?.trim() || '';
  } catch {
    vtKey = '';
  }
  if (!vtKey) {
    return { enabled: false, provider: 'none' };
  }
  try {
    const urlId = Buffer.from(targetUrl).toString('base64url').replace(/=+$/, '');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`https://www.virustotal.com/api/v3/urls/${encodeURIComponent(urlId)}`, {
        signal: controller.signal,
        headers: { 'x-apikey': vtKey },
      });
      if (!res.ok) {
        return { enabled: true, provider: 'virustotal', summary: 'No prior VirusTotal record found.' };
      }
      const data = (await res.json()) as {
        data?: { attributes?: { last_analysis_stats?: { malicious?: number; suspicious?: number } } };
      };
      const stats = data.data?.attributes?.last_analysis_stats;
      const maliciousCount = stats?.malicious ?? 0;
      const suspiciousCount = stats?.suspicious ?? 0;
      return {
        enabled: true,
        provider: 'virustotal',
        maliciousCount,
        suspiciousCount,
        summary: `VirusTotal: ${maliciousCount} malicious, ${suspiciousCount} suspicious engines.`,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { enabled: true, provider: 'virustotal', summary: 'Reputation lookup timed out.' };
  }
}

export interface AnalyzeUrlDeps {
  resolver?: (host: string) => Promise<Array<{ address: string; family?: number }>>;
  headFetcher?: (
    targetUrl: URL,
    resolvedIp: string,
    timeoutMs?: number,
  ) => Promise<{ status: number; headers: http.IncomingHttpHeaders }>;
}

export async function handleAnalyzeUrlRequest(body: unknown, deps: AnalyzeUrlDeps = {}) {
  const parsed = urlRequestSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, json: { error: 'Please enter a valid http:// or https:// URL.' } };
  }

  let initialUrl: URL;
  try {
    initialUrl = new URL(parsed.data.url);
  } catch {
    return { status: 400, json: { error: 'Invalid URL format.' } };
  }
  if (initialUrl.protocol !== 'http:' && initialUrl.protocol !== 'https:') {
    return { status: 400, json: { error: 'Only http:// and https:// URLs are allowed.' } };
  }

  try {
    const staticCheck = analyzeUrlStatically(parsed.data.url);
    let currentUrl = initialUrl;

    const redirects: { url: string; status: number; resolvedIp?: string }[] = [];
    const signals: string[] = staticCheck.findings.map((f) => f.reason);
    let riskScore = staticCheck.score;
    let securityHeaders: Record<string, string | null> = {};
    let finalResolvedIp = '';

    const runHead = deps.headFetcher ?? safePinnedHeadRequest;

    for (let hop = 0; hop < 5; hop++) {
      const checked = await assertPublicHostname(currentUrl.hostname, deps.resolver);
      finalResolvedIp = checked.addresses[0];

      let res: { status: number; headers: http.IncomingHttpHeaders };
      try {
        res = await runHead(currentUrl, finalResolvedIp, 5000);
      } catch {
        redirects.push({ url: currentUrl.toString(), status: 0, resolvedIp: finalResolvedIp });
        signals.push(`Hop ${hop + 1} (${currentUrl.hostname}) did not respond to HEAD within timeout.`);
        break;
      }

      redirects.push({
        url: currentUrl.toString(),
        status: res.status,
        resolvedIp: finalResolvedIp,
      });

      const headerVal = (name: string) => {
        const v = res.headers[name];
        return Array.isArray(v) ? v.join('; ') : typeof v === 'string' ? v : null;
      };

      securityHeaders = {
        'strict-transport-security': headerVal('strict-transport-security'),
        'content-security-policy': headerVal('content-security-policy'),
        'x-frame-options': headerVal('x-frame-options'),
      };

      if (res.status >= 300 && res.status < 400) {
        const loc = headerVal('location');
        if (!loc) break;
        currentUrl = new URL(loc, currentUrl);
        if (currentUrl.protocol !== 'http:' && currentUrl.protocol !== 'https:') {
          throw new Error(`Blocked redirect to non-HTTP scheme (${currentUrl.protocol}).`);
        }
        // Re-validate redirect destination immediately before next hop (blocks redirect to private IP / DNS rebinding)
        await assertPublicHostname(currentUrl.hostname, deps.resolver);
      } else {
        break;
      }
    }

    const finalHost = currentUrl.hostname.toLowerCase();
    const finalPort = currentUrl.port
      ? Number(currentUrl.port)
      : currentUrl.protocol === 'https:'
        ? 443
        : 80;

    const [dnsRecords, rdap, cert, reputation] = await Promise.all([
      resolveDnsRecords(finalHost),
      fetchRdapInfo(finalHost),
      currentUrl.protocol === 'https:' && finalResolvedIp
        ? inspectTlsCert(finalHost, finalResolvedIp, finalPort)
        : Promise.resolve(null),
      parsed.data.checkReputation
        ? optionalReputationLookup(currentUrl.toString())
        : Promise.resolve<{
            enabled: boolean;
            provider: string;
            maliciousCount?: number;
            suspiciousCount?: number;
            summary?: string;
          }>({ enabled: false, provider: 'none' }),
    ]);

    if (rdap.ageDays !== null && rdap.ageDays < 30) {
      riskScore += 35;
      signals.push(
        `Newly registered domain (${rdap.ageDays} days old, created ${rdap.registeredAt}) — high phishing correlation.`,
      );
    } else if (rdap.ageDays !== null && rdap.ageDays < 180) {
      riskScore += 15;
      signals.push(`Relatively young domain (${rdap.ageDays} days old, created ${rdap.registeredAt}).`);
    }

    if (cert && cert.certAgeDays < 14) {
      riskScore += 15;
      signals.push(`Very recently issued TLS certificate (${cert.certAgeDays} days old, issuer: ${cert.issuer}).`);
    }

    if (redirects.length >= 3) {
      riskScore += 20;
      signals.push(`Multi-hop redirect chain (${redirects.length} hops) detected.`);
    }

    if (currentUrl.protocol === 'https:' && !securityHeaders['strict-transport-security']) {
      riskScore += 5;
      signals.push('No Strict-Transport-Security (HSTS) header observed.');
    }

    if (reputation.enabled && (reputation.maliciousCount ?? 0) > 0) {
      riskScore += 50;
      signals.push(reputation.summary || 'Flagged malicious by reputation provider.');
    }

    const finalScore = Math.min(100, riskScore);
    if (signals.length === 0) {
      signals.push('HTTPS verified with established DNS/RDAP history and no suspicious redirect hops.');
    }

    const verdict = finalScore >= 50 ? 'High Risk' : finalScore >= 20 ? 'Suspicious' : 'Low Risk';
    return {
      status: 200,
      json: {
        url: parsed.data.url,
        finalUrl: currentUrl.toString(),
        riskScore: finalScore,
        verdict,
        redirects,
        dns: dnsRecords,
        rdap,
        cert: cert
          ? {
              issuer: cert.issuer,
              validFrom: cert.validFrom,
              validTo: cert.validTo,
              certAgeDays: cert.certAgeDays,
              daysRemaining: cert.daysRemaining,
              protocol: cert.protocol,
            }
          : null,
        reputation,
        securityHeaders,
        signals,
        checkedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return { status: 400, json: { error: err instanceof Error ? err.message : 'URL inspection failed.' } };
  }
}

export async function handleNotifyRequest(body: unknown) {
  const parsed = notifyRequestSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, json: { error: 'Provide channel, chatId, and message.' } };
  }

  let botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  try {
    const dbTok = await getResolvedSetting('alerts.telegram.bot_token');
    if (dbTok?.value?.trim()) botToken = dbTok.value.trim();
  } catch {
    // Fallback to env
  }

  if (!botToken) {
    return {
      status: 501,
      json: { error: 'Telegram bot token is not configured in Admin or server environment variables.' },
    };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: parsed.data.chatId,
        text: parsed.data.message,
      }),
    });
    if (!res.ok) {
      return { status: 502, json: { error: 'Telegram Bot API rejected the alert.' } };
    }
    return { status: 200, json: { ok: true } };
  } catch {
    return { status: 502, json: { error: 'Failed to reach Telegram Bot API.' } };
  }
}
