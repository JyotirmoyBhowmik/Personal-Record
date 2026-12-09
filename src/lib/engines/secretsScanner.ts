// In-browser Secrets & Credential Scanner (Regex + Shannon Entropy)

export interface SecretFinding {
  line: number;
  type: string;
  severity: 'Critical' | 'High' | 'Medium';
  redactedMatch: string;
  entropy: number;
  recommendation: string;
}

export function shannonEntropy(str: string): number {
  if (!str) return 0;
  const freq: Record<string, number> = {};
  for (const ch of str) {
    freq[ch] = (freq[ch] || 0) + 1;
  }
  let entropy = 0;
  const len = str.length;
  for (const count of Object.values(freq)) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function redact(secret: string): string {
  if (secret.length <= 8) return '********';
  return `${secret.slice(0, 4)}...${secret.slice(-4)}`;
}

interface RulePattern {
  type: string;
  severity: SecretFinding['severity'];
  regex: RegExp;
  recommendation: string;
}

const PATTERNS: RulePattern[] = [
  {
    type: 'AWS Access Key ID',
    severity: 'Critical',
    regex: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
    recommendation: 'Revoke this IAM key immediately in AWS IAM and migrate to IAM roles / OIDC.',
  },
  {
    type: 'Google / Gemini API Key',
    severity: 'Critical',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    recommendation: 'Rotate key in Google Cloud Console and restrict to server-side environment variables.',
  },
  {
    type: 'GitHub Personal Access Token',
    severity: 'Critical',
    regex: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g,
    recommendation: 'Revoke the token in GitHub Settings -> Developer Settings and use short-lived tokens.',
  },
  {
    type: 'Private Key Block (PEM)',
    severity: 'Critical',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
    recommendation: 'Never commit private keys. Revoke and reissue the keypair/certificate immediately.',
  },
  {
    type: 'Stripe Live / Restricted Secret Key',
    severity: 'Critical',
    regex: /\b(sk_live|rk_live)_[0-9a-zA-Z]{20,}\b/g,
    recommendation: 'Roll the Stripe key immediately and inject via server-side environment secrets.',
  },
  {
    type: 'Slack Bot / Webhook Token',
    severity: 'High',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,48}\b/g,
    recommendation: 'Revoke the Slack OAuth token and restrict bot scopes.',
  },
  {
    type: 'Database Connection String with Credentials',
    severity: 'Critical',
    regex: /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s/]+:[^@\s/]+@[^\s'"]+/gi,
    recommendation: 'Rotate database password and load DATABASE_URL from a secrets manager.',
  },
  {
    type: 'JSON Web Token (JWT)',
    severity: 'Medium',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    recommendation: 'Remove hardcoded bearer/JWT tokens from source files and logs.',
  },
];

const GENERIC_ASSIGNMENT_RE =
  /\b[a-z0-9_-]*(?:api[_-]?key|secret|password|passwd|pwd|token|auth[_-]?token|private[_-]?key|client[_-]?secret)\b\s*[:=]\s*["']?([A-Za-z0-9/+_=@#!$%^&*-]{16,})["']?/gi;

export function scanForSecrets(content: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = content.split(/\r?\n/);

  lines.forEach((lineText, idx) => {
    const lineNum = idx + 1;
    const matchedOffsets = new Set<string>();

    for (const pattern of PATTERNS) {
      pattern.regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.regex.exec(lineText)) !== null) {
        const val = match[0];
        matchedOffsets.add(val);
        findings.push({
          line: lineNum,
          type: pattern.type,
          severity: pattern.severity,
          redactedMatch: redact(val),
          entropy: Number(shannonEntropy(val).toFixed(2)),
          recommendation: pattern.recommendation,
        });
      }
    }

    // Generic high-entropy secret assignment check
    GENERIC_ASSIGNMENT_RE.lastIndex = 0;
    let gm: RegExpExecArray | null;
    while ((gm = GENERIC_ASSIGNMENT_RE.exec(lineText)) !== null) {
      const candidate = gm[1];
      if (!candidate || matchedOffsets.has(candidate)) continue;
      if (/^(example|placeholder|changeme|your[_-]|my[_-]|xxxx)/i.test(candidate)) continue;
      const ent = shannonEntropy(candidate);
      if (ent >= 3.8) {
        findings.push({
          line: lineNum,
          type: 'High-Entropy Secret Assignment',
          severity: ent >= 4.4 ? 'High' : 'Medium',
          redactedMatch: redact(candidate),
          entropy: Number(ent.toFixed(2)),
          recommendation: 'Move this credential to an environment variable and rotate if exposed in Git history.',
        });
      }
    }
  });

  return findings;
}
