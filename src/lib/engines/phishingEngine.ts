// Shared Phishing, URL Lookalike & Email Header Analysis Engine
// Safe for both browser and Node.js runtimes — never fetches attachments or renders remote HTML.

export interface UrlHeuristicFinding {
  code: string;
  weight: number;
  severity: 'High' | 'Medium' | 'Low';
  reason: string;
}

export interface UrlStaticAnalysis {
  normalizedUrl: string;
  hostname: string;
  protocol: string;
  score: number;
  verdict: 'Low Risk' | 'Suspicious' | 'High Risk';
  findings: UrlHeuristicFinding[];
}

export interface EmailHeaderAnalysis {
  score: number;
  verdict: 'Low Risk' | 'Suspicious' | 'High Risk';
  spf: string;
  dkim: string;
  dmarc: string;
  fromAddress: string | null;
  replyToAddress: string | null;
  returnPath: string | null;
  receivedHops: number;
  signals: Array<{ severity: 'High' | 'Medium' | 'Low'; reason: string; weight: number }>;
  extractedUrls: string[];
}

const URL_SHORTENERS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'buff.ly',
  'rb.gy',
  'cutt.ly',
  'shorturl.at',
  'tiny.cc',
  'rebrand.ly',
  'lnkd.in',
  's.id',
]);

const SUSPICIOUS_TLDS = new Set([
  'xyz',
  'top',
  'tk',
  'ml',
  'ga',
  'cf',
  'gq',
  'click',
  'zip',
  'mov',
  'loan',
  'work',
  'country',
  'gq',
  'cam',
  'icu',
  'buzz',
]);

const PROTECTED_BRANDS = [
  { name: 'HDFC Bank', domain: 'hdfcbank.com', keywords: ['hdfcbank', 'hdfc'] },
  { name: 'ICICI Bank', domain: 'icicibank.com', keywords: ['icicibank', 'icici'] },
  { name: 'State Bank of India', domain: 'onlinesbi.sbi', keywords: ['onlinesbi', 'sbionline'] },
  { name: 'Axis Bank', domain: 'axisbank.com', keywords: ['axisbank'] },
  { name: 'Income Tax India', domain: 'incometax.gov.in', keywords: ['incometax', 'epfindia'] },
  { name: 'UIDAI / Aadhaar', domain: 'uidai.gov.in', keywords: ['uidai', 'aadhaar'] },
  { name: 'Paytm', domain: 'paytm.com', keywords: ['paytm'] },
  { name: 'PhonePe', domain: 'phonepe.com', keywords: ['phonepe'] },
  { name: 'Zerodha', domain: 'zerodha.com', keywords: ['zerodha', 'kite'] },
  { name: 'IRCTC', domain: 'irctc.co.in', keywords: ['irctc'] },
  { name: 'Google', domain: 'google.com', keywords: ['google', 'gmail'] },
  { name: 'Microsoft', domain: 'microsoft.com', keywords: ['microsoft', 'office365', 'outlook'] },
  { name: 'Apple', domain: 'apple.com', keywords: ['apple', 'icloud'] },
  { name: 'Amazon', domain: 'amazon.in', keywords: ['amazon'] },
  { name: 'PayPal', domain: 'paypal.com', keywords: ['paypal'] },
  { name: 'GitHub', domain: 'github.com', keywords: ['github'] },
];

const CONFUSABLE_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'l',
  '3': 'e',
  '5': 's',
  '4': 'a',
  'rn': 'm',
  'vv': 'w',
  '\u0430': 'a', // Cyrillic а
  '\u0435': 'e', // Cyrillic е
  '\u043e': 'o', // Cyrillic о
  '\u0440': 'p', // Cyrillic р
  '\u0441': 'c', // Cyrillic с
  '\u0443': 'y', // Cyrillic у
  '\u0445': 'x', // Cyrillic х
  '\u0456': 'i', // Cyrillic і
  '\u03bf': 'o', // Greek ο
  '\u03b1': 'a', // Greek α
};

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function normalizeConfusables(input: string): string {
  let out = input.toLowerCase();
  for (const [k, v] of Object.entries(CONFUSABLE_MAP)) {
    out = out.split(k).join(v);
  }
  return out;
}

export function getRegistrableDomainSimple(hostname: string): string {
  const parts = hostname.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const secondLevel = new Set(['co', 'in', 'org', 'net', 'gov', 'ac', 'edu', 'com']);
  if (parts[parts.length - 1].length === 2 && secondLevel.has(parts[parts.length - 2]) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

export function analyzeUrlStatically(rawUrl: string): UrlStaticAnalysis {
  const trimmed = rawUrl.trim();
  const findings: UrlHeuristicFinding[] = [];
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return {
      normalizedUrl: trimmed,
      hostname: '',
      protocol: '',
      score: 50,
      verdict: 'High Risk',
      findings: [
        {
          code: 'invalid_url',
          weight: 50,
          severity: 'High',
          reason: 'Malformed URL syntax — do not open.',
        },
      ],
    };
  }

  const host = parsed.hostname.toLowerCase();
  const rootDomain = getRegistrableDomainSimple(host);
  const labels = host.split('.').filter(Boolean);
  const tld = labels[labels.length - 1] || '';

  // 1. Non-HTTPS
  if (parsed.protocol === 'http:') {
    findings.push({
      code: 'plaintext_http',
      weight: 20,
      severity: 'Medium',
      reason: 'Link uses unencrypted HTTP instead of HTTPS.',
    });
  }

  // 2. Userinfo trick (https://trusted.com@evil.xyz)
  if (parsed.username || parsed.password || /^https?:\/\/[^/]*@/i.test(trimmed)) {
    findings.push({
      code: 'userinfo_trick',
      weight: 45,
      severity: 'High',
      reason: `URL contains embedded credentials/userinfo ("@" trick) masking the true host (${host}).`,
    });
  }

  // 3. Raw IP address host
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) {
    findings.push({
      code: 'ip_host',
      weight: 35,
      severity: 'High',
      reason: `URL targets a raw IP address (${host}) instead of a registered domain name.`,
    });
  }

  // 4. Punycode / IDN Homograph lookalike
  const hasNonAscii = /[^\x20-\x7e]/.test(trimmed);
  const hasCyrillicOrGreek = /[\u0400-\u04FF\u0370-\u03FF]/.test(trimmed);
  if (host.includes('xn--') || hasCyrillicOrGreek || hasNonAscii) {
    findings.push({
      code: 'homograph_punycode',
      weight: 40,
      severity: 'High',
      reason: hasCyrillicOrGreek
        ? 'Mixed-script Cyrillic/Greek homograph characters detected in hostname.'
        : 'Punycode (xn-- / IDN) domain detected — common in visual lookalike phishing.',
    });
  }

  // 5. URL Shortener
  if (URL_SHORTENERS.has(rootDomain) || URL_SHORTENERS.has(host)) {
    findings.push({
      code: 'url_shortener',
      weight: 20,
      severity: 'Medium',
      reason: `URL uses a link shortener (${rootDomain}) that hides the final destination.`,
    });
  }

  // 6. Deep subdomains (>= 4 labels)
  if (labels.length >= 4 && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) {
    findings.push({
      code: 'deep_subdomains',
      weight: 20,
      severity: 'Medium',
      reason: `Unusually deep subdomain chain (${labels.length} labels: ${host}) often used to disguise the registrable domain (${rootDomain}).`,
    });
  }

  // 7. Suspicious / high-abuse TLD
  if (SUSPICIOUS_TLDS.has(tld)) {
    findings.push({
      code: 'suspicious_tld',
      weight: 25,
      severity: 'Medium',
      reason: `High-abuse top-level domain (.${tld}) frequently seen in credential phishing campaigns.`,
    });
  }

  // 8. Brand lookalike / typosquatting detection
  const sld = labels.length >= 2 ? labels[labels.length - 2] : host;
  const normalizedHost = normalizeConfusables(host);
  const normalizedSld = normalizeConfusables(sld);

  for (const brand of PROTECTED_BRANDS) {
    const isLegit = rootDomain === brand.domain || host.endsWith(`.${brand.domain}`);
    if (isLegit) continue;

    const brandKeywordMatched = brand.keywords.some((kw) => {
      if (normalizedHost.includes(kw)) return true;
      if (kw.length >= 5 && Math.abs(normalizedSld.length - kw.length) <= 2) {
        return levenshtein(normalizedSld, kw) <= 1;
      }
      return false;
    });

    if (brandKeywordMatched) {
      findings.push({
        code: `brand_lookalike_${brand.domain}`,
        weight: 40,
        severity: 'High',
        reason: `Domain "${host}" mimics "${brand.name}" (official domain: ${brand.domain}).`,
      });
      break;
    }
  }

  // 9. Credential-lure path keywords
  if (/\b(login|signin|verify|kyc|update-pan|account-suspended|secure-auth|webscr)\b/i.test(parsed.pathname + parsed.search)) {
    findings.push({
      code: 'lure_path',
      weight: 10,
      severity: 'Low',
      reason: 'URL path contains sensitive account/KYC verification keywords.',
    });
  }

  const score = Math.min(
    100,
    findings.reduce((s, f) => s + f.weight, 0),
  );
  const verdict: UrlStaticAnalysis['verdict'] =
    score >= 50 ? 'High Risk' : score >= 20 ? 'Suspicious' : 'Low Risk';

  return {
    normalizedUrl: parsed.toString(),
    hostname: host,
    protocol: parsed.protocol,
    score,
    verdict,
    findings,
  };
}

function extractEmailAddress(headerLine: string | null): string | null {
  if (!headerLine) return null;
  const angle = headerLine.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angle) return angle[1].toLowerCase();
  const bare = headerLine.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  return bare ? bare[0].toLowerCase() : null;
}

function domainOfEmail(addr: string | null): string | null {
  if (!addr || !addr.includes('@')) return null;
  return getRegistrableDomainSimple(addr.split('@')[1]);
}

export function analyzeEmailHeaders(raw: string): EmailHeaderAnalysis {
  const signals: EmailHeaderAnalysis['signals'] = [];
  const extractedUrls = Array.from(new Set(raw.match(/https?:\/\/[^\s<>"')]+/gi) || []));

  if (!raw.trim()) {
    return {
      score: 0,
      verdict: 'Low Risk',
      spf: 'not-found',
      dkim: 'not-found',
      dmarc: 'not-found',
      fromAddress: null,
      replyToAddress: null,
      returnPath: null,
      receivedHops: 0,
      signals: [],
      extractedUrls: [],
    };
  }

  // Unfold RFC 5322 multiline headers
  const unfolded = raw.replace(/\r?\n[ \t]+/g, ' ');
  const lines = unfolded.split(/\r?\n/);

  const getHeader = (name: string): string | null => {
    const re = new RegExp(`^${name}:\\s*(.+)$`, 'i');
    for (const line of lines) {
      const m = line.match(re);
      if (m) return m[1].trim();
    }
    return null;
  };

  const authResults = lines
    .filter((l) => /^authentication-results:/i.test(l))
    .join(' ; ');
  const receivedLines = lines.filter((l) => /^received:/i.test(l));

  const parseAuth = (mech: 'spf' | 'dkim' | 'dmarc'): string => {
    const m = authResults.match(new RegExp(`\\b${mech}=(pass|fail|softfail|neutral|none|temperror|permerror)\\b`, 'i'));
    if (m) return m[1].toLowerCase();
    const fallback = raw.match(new RegExp(`\\b${mech}=(pass|fail|softfail|neutral|none)\\b`, 'i'));
    return fallback ? fallback[1].toLowerCase() : 'not-found';
  };

  const spf = parseAuth('spf');
  const dkim = parseAuth('dkim');
  const dmarc = parseAuth('dmarc');

  if (spf === 'fail' || spf === 'softfail') {
    signals.push({
      severity: spf === 'fail' ? 'High' : 'Medium',
      weight: spf === 'fail' ? 35 : 20,
      reason: `SPF ${spf.toUpperCase()} — sending mail server is not authorized by sender's domain.`,
    });
  }
  if (dkim === 'fail') {
    signals.push({
      severity: 'High',
      weight: 30,
      reason: 'DKIM signature verification FAILED — message may have been altered or spoofed.',
    });
  }
  if (dmarc === 'fail') {
    signals.push({
      severity: 'High',
      weight: 35,
      reason: 'DMARC alignment FAILED — header From domain does not align with authenticated sender.',
    });
  }

  const fromAddress = extractEmailAddress(getHeader('From'));
  const replyToAddress = extractEmailAddress(getHeader('Reply-To'));
  const returnPath = extractEmailAddress(getHeader('Return-Path'));

  const fromDom = domainOfEmail(fromAddress);
  const replyDom = domainOfEmail(replyToAddress);
  const returnDom = domainOfEmail(returnPath);

  if (fromDom && replyDom && fromDom !== replyDom) {
    signals.push({
      severity: 'High',
      weight: 35,
      reason: `From (${fromAddress}) vs Reply-To (${replyToAddress}) domain mismatch — replies are redirected to a different domain.`,
    });
  }

  if (fromDom && returnDom && fromDom !== returnDom && dmarc !== 'pass') {
    signals.push({
      severity: 'Medium',
      weight: 15,
      reason: `Envelope Return-Path (${returnPath}) differs from visible From domain (${fromDom}).`,
    });
  }

  // Received chain oddities
  if (receivedLines.length > 0) {
    const timestamps: number[] = [];
    let flaggedDynamic = false;
    for (const rl of receivedLines) {
      const semi = rl.lastIndexOf(';');
      if (semi !== -1) {
        const dt = Date.parse(rl.slice(semi + 1).trim());
        if (Number.isFinite(dt)) timestamps.push(dt);
      }
      if (/from\s+\[?(?:10\.|192\.168\.|127\.0\.0\.1|localhost)/i.test(rl) && receivedLines.length === 1) {
        signals.push({
          severity: 'Medium',
          weight: 15,
          reason: 'Single Received hop originates from a private/localhost address.',
        });
      }
      if (!flaggedDynamic && /unknown|dynamic|dsl|broadband/i.test(rl)) {
        flaggedDynamic = true;
        signals.push({
          severity: 'Medium',
          weight: 15,
          reason: 'Received chain includes a residential/dynamic IP or unverified HELO hostname.',
        });
      }
    }
    // Received headers are newest-first; if an earlier (lower-index) hop is >10m older than next hop -> clock skew / forged header
    for (let i = 0; i < timestamps.length - 1; i++) {
      if (timestamps[i] < timestamps[i + 1] - 10 * 60 * 1000) {
        signals.push({
          severity: 'Medium',
          weight: 20,
          reason: 'Received-chain timestamp anomaly detected (out-of-order hop timestamps suggest header tampering or severe clock skew).',
        });
        break;
      }
    }
  }

  // Urgency / credential-harvesting language
  if (
    /\b(urgent|verify your account|account suspended|kyc update|pan blocked|click immediately|wire transfer|otp|immediately suspended|action required)\b/i.test(
      raw,
    )
  ) {
    signals.push({
      severity: 'Medium',
      weight: 20,
      reason: 'High-urgency / credential-harvesting lure phrasing detected.',
    });
  }

  // Inspect embedded URLs statically
  for (const url of extractedUrls.slice(0, 5)) {
    const urlCheck = analyzeUrlStatically(url);
    if (urlCheck.score >= 25) {
      signals.push({
        severity: urlCheck.score >= 50 ? 'High' : 'Medium',
        weight: Math.min(35, Math.round(urlCheck.score * 0.6)),
        reason: `Embedded link "${urlCheck.hostname || url}" flagged: ${urlCheck.findings[0]?.reason ?? 'suspicious URL'}.`,
      });
    }
  }

  const score = Math.min(
    100,
    signals.reduce((acc, s) => acc + s.weight, 0),
  );
  const verdict: EmailHeaderAnalysis['verdict'] =
    score >= 50 ? 'High Risk' : score >= 20 ? 'Suspicious' : 'Low Risk';

  return {
    score,
    verdict,
    spf,
    dkim,
    dmarc,
    fromAddress,
    replyToAddress,
    returnPath,
    receivedHops: receivedLines.length,
    signals,
    extractedUrls,
  };
}
