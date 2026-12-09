import dns from 'node:dns/promises';
import tls from 'node:tls';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { assertPublicHostname } from './security';

const aiRequestSchema = z.object({
  task: z.enum([
    'language_tutor',
    'inbox_triage',
    'runbook',
    'log_analyzer',
    'meeting_actions',
    'cert_prep',
  ]),
  input: z.string().min(1).max(20_000),
  options: z.record(z.string(), z.string()).optional(),
  pdfBase64: z.string().max(6_000_000).optional(),
});

const certRequestSchema = z.object({
  hostname: z.string().min(3).max(253),
});

const urlRequestSchema = z.object({
  url: z.string().url().max(2048),
});

const notifyRequestSchema = z.object({
  channel: z.enum(['telegram']),
  chatId: z.string().regex(/^(?:-?\d{1,32}|@[a-zA-Z0-9_]{5,32})$/, 'Invalid Telegram chat ID format.'),
  message: z.string().min(1).max(1000),
});

function buildPrompt(task: z.infer<typeof aiRequestSchema>['task'], input: string, options: Record<string, string> = {}) {
  switch (task) {
    case 'language_tutor':
      return {
        system: `You are a friendly Indian language tutor for ${options.language || 'Hindi'}. Reply concisely in ${options.language || 'Hindi'} script, followed by Roman transliteration, English translation, and one brief grammar tip.`,
        contents: input,
      };
    case 'inbox_triage':
      return {
        system: `Summarize the email thread in 3 concise bullet points, list explicit action items, and draft a reply in a "${options.tone || 'Direct & Architectural'}" tone signed "Jyotirmoy".`,
        contents: input,
      };
    case 'runbook':
      return {
        system: `You are a Principal SRE & Network Architect. Convert these raw incident notes into a clean Markdown ${options.kind || 'Runbook'} titled "${options.title || 'Incident'}" with sections: Symptoms & Detection, Immediate Triage Commands, Mitigation Steps, and Prevention Follow-ups.`,
        contents: input,
      };
    case 'log_analyzer':
      return {
        system: 'You are a Network & Security Architect. Summarize these logs, identify likely root causes ranked by probability, and provide exact CLI verification/remediation steps.',
        contents: input,
      };
    case 'meeting_actions':
      return {
        system: `Convert these meeting notes for "${options.title || 'Architecture Sync'}" into a crisp follow-up email with Subject line, Key Decisions, and Action Items (Task, Owner, Due Date), signed "Jyotirmoy".`,
        contents: input,
      };
    case 'cert_prep':
      return {
        system: `Generate 4 realistic multiple-choice exam questions for ${options.track || 'CISSP'} from the provided study material. Return ONLY a JSON array of objects with keys: "question" (string), "answer" (string explanation), "choices" (array of 4 strings), "correctIndex" (0-3 integer).`,
        contents: input,
      };
  }
}

export async function handleAiRequest(body: unknown) {
  const parsed = aiRequestSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, json: { error: 'Invalid AI request payload.', details: parsed.error.flatten() } };
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      status: 200,
      json: {
        provider: 'fallback',
        text: '',
        warning: 'GEMINI_API_KEY is not configured on the server; client fallback active.',
      },
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const prompt = buildPrompt(parsed.data.task, parsed.data.input, parsed.data.options);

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

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction: prompt.system,
      },
    });
    return {
      status: 200,
      json: {
        provider: 'gemini',
        text: response.text || '',
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gemini request failed.';
    return {
      status: 502,
      json: { error: msg, provider: 'fallback', fallbackText: '' },
    };
  }
}

function getRegistrableDomain(hostname: string): string {
  const parts = hostname.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const secondLevelCc = new Set(['co', 'in', 'org', 'net', 'gov', 'ac', 'edu', 'com']);
  if (parts[parts.length - 1].length === 2 && secondLevelCc.has(parts[parts.length - 2]) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

interface RdapInfo {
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

function inspectTlsCert(
  hostname: string,
  resolvedIp?: string,
): Promise<{
  subject: string;
  issuer: string;
  validFrom: string;
  validTo: string;
} | null> {
  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host: resolvedIp || hostname,
        port: 443,
        servername: hostname,
        rejectUnauthorized: false,
        timeout: 6000,
      },
      () => {
        const cert = socket.getPeerCertificate();
        socket.end();
        if (!cert || !cert.valid_to) {
          resolve(null);
          return;
        }
        const pick = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
        resolve({
          subject: pick(cert.subject?.CN) || hostname,
          issuer: pick(cert.issuer?.O) || pick(cert.issuer?.CN) || 'Unknown CA',
          validFrom: cert.valid_from,
          validTo: cert.valid_to,
        });
      },
    );
    socket.on('error', () => resolve(null));
    socket.on('timeout', () => {
      socket.destroy();
      resolve(null);
    });
  });
}

async function resolveDnsRecords(hostname: string) {
  const [a, mx, txt, ns, dmarc] = await Promise.all([
    dns.resolve4(hostname).catch(() => [] as string[]),
    dns.resolveMx(hostname).then((r) => r.map((x) => `${x.priority} ${x.exchange}`)).catch(() => [] as string[]),
    dns.resolveTxt(hostname).then((r) => r.map((chunks) => chunks.join('')).slice(0, 6)).catch(() => [] as string[]),
    dns.resolveNs(getRegistrableDomain(hostname)).catch(() => [] as string[]),
    dns.resolveTxt(`_dmarc.${getRegistrableDomain(hostname)}`).then((r) => r.map((c) => c.join(''))).catch(() => [] as string[]),
  ]);
  return { a, mx, txt, ns, dmarc };
}

export async function handleCheckCertRequest(body: unknown) {
  const parsed = certRequestSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, json: { error: 'Please provide a valid public hostname.' } };
  }

  try {
    const { hostname, addresses } = await assertPublicHostname(parsed.data.hostname);
    const [cert, dnsRecords, rdap] = await Promise.all([
      inspectTlsCert(hostname, addresses[0]),
      resolveDnsRecords(hostname),
      fetchRdapInfo(hostname),
    ]);
    return {
      status: 200,
      json: { hostname, cert, dns: dnsRecords, rdap, checkedAt: new Date().toISOString() },
    };
  } catch (err) {
    return { status: 400, json: { error: err instanceof Error ? err.message : 'Host check rejected.' } };
  }
}

export async function handleAnalyzeUrlRequest(body: unknown) {
  const parsed = urlRequestSchema.safeParse(body);
  if (!parsed.success) {
    return { status: 400, json: { error: 'Please enter a valid http:// or https:// URL.' } };
  }

  try {
    let currentUrl = new URL(parsed.data.url);
    if (currentUrl.protocol !== 'http:' && currentUrl.protocol !== 'https:') {
      return { status: 400, json: { error: 'Only http:// and https:// URLs are allowed.' } };
    }

    const redirects: { url: string; status: number }[] = [];
    const signals: string[] = [];
    let securityHeaders: Record<string, string | null> = {};

    for (let hop = 0; hop < 5; hop++) {
      await assertPublicHostname(currentUrl.hostname);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      let res: Response;
      try {
        res = await fetch(currentUrl.toString(), {
          method: 'HEAD',
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'User-Agent': 'personal.jyotirmoyb.com-link-inspector/1.0' },
        });
      } finally {
        clearTimeout(timer);
      }

      redirects.push({ url: currentUrl.toString(), status: res.status });
      securityHeaders = {
        'strict-transport-security': res.headers.get('strict-transport-security'),
        'content-security-policy': res.headers.get('content-security-policy'),
        'x-frame-options': res.headers.get('x-frame-options'),
      };

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) break;
        currentUrl = new URL(loc, currentUrl);
        if (currentUrl.protocol !== 'http:' && currentUrl.protocol !== 'https:') {
          signals.push(`Blocked redirect to unsupported scheme: ${currentUrl.protocol}`);
          break;
        }
      } else {
        break;
      }
    }

    const finalHost = currentUrl.hostname.toLowerCase();
    const [dnsRecords, rdap] = await Promise.all([resolveDnsRecords(finalHost), fetchRdapInfo(finalHost)]);

    let riskScore = 0;
    if (currentUrl.protocol === 'http:') {
      riskScore += 30;
      signals.push('Final destination does not enforce HTTPS.');
    }
    if (finalHost.includes('xn--')) {
      riskScore += 35;
      signals.push('Punycode (IDN) domain detected — inspect carefully for lookalike characters.');
    }
    if (rdap.ageDays !== null && rdap.ageDays < 30) {
      riskScore += 35;
      signals.push(`Newly registered domain (${rdap.ageDays} days old, created ${rdap.registeredAt}) — high phishing correlation.`);
    } else if (rdap.ageDays !== null && rdap.ageDays < 180) {
      riskScore += 15;
      signals.push(`Relatively young domain (${rdap.ageDays} days old, created ${rdap.registeredAt}).`);
    }
    if (redirects.length >= 3) {
      riskScore += 20;
      signals.push(`Multi-hop redirect chain (${redirects.length} hops) detected.`);
    }
    if (!securityHeaders['strict-transport-security']) {
      riskScore += 10;
      signals.push('No Strict-Transport-Security (HSTS) header observed.');
    }
    if (/\.(xyz|top|tk|ml|click|zip)$/i.test(finalHost)) {
      riskScore += 25;
      signals.push('Destination uses a high-abuse top-level domain.');
    }
    if (signals.length === 0) {
      signals.push('HTTPS verified with established DNS/RDAP history and no suspicious redirect loops.');
    }

    const verdict = riskScore >= 50 ? 'High Risk' : riskScore >= 20 ? 'Suspicious' : 'Low Risk';
    return {
      status: 200,
      json: {
        url: parsed.data.url,
        finalUrl: currentUrl.toString(),
        redirects,
        dns: dnsRecords,
        rdap,
        securityHeaders,
        verdict,
        signals,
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

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    return {
      status: 501,
      json: { error: 'TELEGRAM_BOT_TOKEN is not configured in server environment variables.' },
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
