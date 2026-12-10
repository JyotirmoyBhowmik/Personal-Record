// 100% Client-Side Secrets & Credential Scanner
// Regex rules (AWS, GCP, Azure, GitHub, Slack, Stripe, JWT, PEM, DB URLs) + Shannon Entropy + Hash-only Suppression

export interface SecretFinding {
  id: string;
  file: string;
  line: number;
  type: string;
  severity: 'Critical' | 'High' | 'Medium';
  redactedMatch: string;
  fingerprint: string; // Hash only — raw secret is never stored
  entropy: number;
  recommendation: string;
  remediationSteps: string[];
}

export interface SecretSuppressionEntry {
  fingerprint: string;
  type: string;
  note: string;
  addedAt: string;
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
  const clean = secret.trim();
  if (clean.length <= 8) return '********';
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

/**
 * Deterministic non-reversible fingerprint hash (FNV-1a 128-bit style hex) for synchronous
 * suppression checks — never retains or exposes the raw secret value.
 */
export function computeSecretFingerprintSync(type: string, rawSecret: string): string {
  const input = `pr-secret-v1:${type}:${rawSecret}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  let h3 = 0xdeadbeef;
  let h4 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ (ch + 17), 0x27d4eb2f) >>> 0;
  }
  return [h1, h2, h3, h4].map((x) => x.toString(16).padStart(8, '0')).join('');
}

/**
 * Async SHA-256 fingerprint using Web Crypto API (returns 64-char hex digest).
 */
export async function computeSecretFingerprintSha256(
  type: string,
  rawSecret: string,
): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(`pr-secret-sha256:${type}:${rawSecret}`);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return computeSecretFingerprintSync(type, rawSecret);
}

interface RulePattern {
  type: string;
  severity: SecretFinding['severity'];
  regex: RegExp;
  recommendation: string;
  remediationSteps: string[];
}

const PATTERNS: RulePattern[] = [
  {
    type: 'AWS Access Key ID',
    severity: 'Critical',
    regex: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g,
    recommendation: 'Deactivate and delete this IAM key immediately in AWS IAM; migrate to IAM roles or OIDC.',
    remediationSteps: [
      'AWS Console -> IAM -> Users -> Security credentials -> Deactivate & Delete key.',
      'Audit CloudTrail for unauthorized API calls made with this AccessKeyId.',
      'Purge from git history: git filter-repo --replace-text replacements.txt --force',
    ],
  },
  {
    type: 'AWS Secret Access Key',
    severity: 'Critical',
    regex: /\baws[_-]?secret[_-]?(?:access[_-]?)?key\b\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})["']?/gi,
    recommendation: 'Rotate the paired AWS IAM access key immediately and move secrets to AWS Secrets Manager.',
    remediationSteps: [
      'Rotate IAM key pair immediately in AWS IAM.',
      'Review CloudTrail activity for the compromised key.',
      'Purge from git history using git filter-repo --replace-text.',
    ],
  },
  {
    type: 'GCP / Google API Key',
    severity: 'Critical',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    recommendation: 'Rotate key in Google Cloud Console and add HTTP referrer / API restrictions.',
    remediationSteps: [
      'Google Cloud Console -> APIs & Services -> Credentials -> Regenerate or Delete key.',
      'Store server-only keys in Vercel / server environment secrets, never client bundles.',
      'Purge from git history: git filter-repo --replace-text replacements.txt',
    ],
  },
  {
    type: 'GCP Service Account Private Key',
    severity: 'Critical',
    regex: /"private_key_id"\s*:\s*"[a-f0-9]{20,}"/gi,
    recommendation: 'Delete the service account JSON key in GCP IAM and switch to Workload Identity Federation.',
    remediationSteps: [
      'GCP Console -> IAM & Admin -> Service Accounts -> Keys -> Delete compromised key.',
      'Enable Workload Identity Federation instead of downloadable JSON keys.',
      'Remove file from history: git filter-repo --invert-paths --path <keyfile.json>',
    ],
  },
  {
    type: 'Azure Storage Account Key / Connection String',
    severity: 'Critical',
    regex: /\b(?:AccountKey|SharedAccessKey)\s*=\s*[A-Za-z0-9+/=]{32,}\b/g,
    recommendation: 'Regenerate Storage Account keys in Azure Portal and prefer Managed Identities + Azure Key Vault.',
    remediationSteps: [
      'Azure Portal -> Storage Account -> Access keys -> Rotate Key1/Key2.',
      'Switch workloads to Entra ID Managed Identity with RBAC.',
      'Purge from git history using git filter-repo --replace-text.',
    ],
  },
  {
    type: 'Azure SAS Token',
    severity: 'High',
    regex: /[?&]sig=[A-Za-z0-9%+/=]{24,}(?:&|$)/g,
    recommendation: 'Revoke the Stored Access Policy or rotate the underlying storage key to invalidate the SAS URL.',
    remediationSteps: [
      'Revoke the Stored Access Policy or rotate the Azure Storage Account key.',
      'Issue short-lived User Delegation SAS tokens only when required.',
      'Purge committed URLs via git filter-repo.',
    ],
  },
  {
    type: 'GitHub Personal Access Token',
    severity: 'Critical',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/g,
    recommendation: 'Revoke the token in GitHub Settings -> Developer Settings and use fine-grained short-lived tokens.',
    remediationSteps: [
      'GitHub -> Settings -> Developer settings -> Personal access tokens -> Delete.',
      'Inspect GitHub Audit Log for unexpected repository clones or pushes.',
      'Scrub git history with git filter-repo --replace-text and force-push.',
    ],
  },
  {
    type: 'Private Key Block (PEM)',
    severity: 'Critical',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/g,
    recommendation: 'Never commit private keys. Revoke and reissue the SSH keypair or TLS certificate immediately.',
    remediationSteps: [
      'Revoke the certificate with your CA or remove the public key from authorized_keys.',
      'Generate a fresh Ed25519 / ECDSA P-256 keypair outside the repository.',
      'Purge file from history: git filter-repo --invert-paths --path <keyfile>',
    ],
  },
  {
    type: 'Stripe Live / Webhook Secret',
    severity: 'Critical',
    regex: /\b(?:sk_live|rk_live|whsec)_[0-9a-zA-Z]{20,}\b/g,
    recommendation: 'Roll the Stripe secret immediately in the Stripe Dashboard and load via server-side env vars.',
    remediationSteps: [
      'Stripe Dashboard -> Developers -> API keys / Webhooks -> Roll secret immediately.',
      'Audit Stripe event logs for unexpected charges or payouts.',
      'Purge from git history with git filter-repo.',
    ],
  },
  {
    type: 'Slack Bot Token / Incoming Webhook',
    severity: 'High',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,48}\b|https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/g,
    recommendation: 'Revoke the Slack OAuth token or webhook URL in Slack App Management.',
    remediationSteps: [
      'Slack API Portal -> Your Apps -> OAuth & Permissions / Incoming Webhooks -> Revoke.',
      'Scope replacement tokens to minimum required channels.',
      'Scrub from git history with git filter-repo.',
    ],
  },
  {
    type: 'Database URL with Credentials',
    severity: 'Critical',
    regex: /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|rediss|mssql):\/\/[^:\s/]+:[^@\s/]+@[^\s'"]+/gi,
    recommendation: 'Rotate the database user password immediately and inject DATABASE_URL only from server env.',
    remediationSteps: [
      'Rotate password in Neon / Postgres / MongoDB Atlas immediately.',
      'Update DATABASE_URL in Vercel Environment Variables and redeploy.',
      'Purge leaked string from git history: git filter-repo --replace-text replacements.txt',
    ],
  },
  {
    type: 'JSON Web Token (JWT)',
    severity: 'Medium',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    recommendation: 'Remove hardcoded JWTs from source/logs and rotate signing secret if long-lived.',
    remediationSteps: [
      'Invalidate the session or bump SESSION_VERSION / signing key.',
      'Ensure Authorization headers are scrubbed from application logs.',
      'Purge from git history with git filter-repo --replace-text if committed.',
    ],
  },
];

const GENERIC_ASSIGNMENT_RE =
  /\b[a-z0-9_-]*(?:api[_-]?key|secret|password|passwd|pwd|token|auth[_-]?token|private[_-]?key|client[_-]?secret|signing[_-]?key)\b\s*[:=]\s*["']?([A-Za-z0-9/+_=@#!$%^&*-]{16,})["']?/gi;

export function scanForSecrets(
  content: string,
  fileName = 'pasted-text',
  suppressedFingerprints: Set<string> = new Set(),
): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = content.split(/\r?\n/);

  lines.forEach((lineText, idx) => {
    const lineNum = idx + 1;
    const matchedValues = new Set<string>();

    for (const pattern of PATTERNS) {
      pattern.regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.regex.exec(lineText)) !== null) {
        const val = match[1] && pattern.type === 'AWS Secret Access Key' ? match[1] : match[0];
        matchedValues.add(val);
        const fingerprint = computeSecretFingerprintSync(pattern.type, val);
        if (suppressedFingerprints.has(fingerprint)) continue;
        findings.push({
          id: `${fileName}:${lineNum}:${fingerprint.slice(0, 8)}`,
          file: fileName,
          line: lineNum,
          type: pattern.type,
          severity: pattern.severity,
          redactedMatch: redact(val),
          fingerprint,
          entropy: Number(shannonEntropy(val).toFixed(2)),
          recommendation: pattern.recommendation,
          remediationSteps: pattern.remediationSteps,
        });
      }
    }

    // Generic high-entropy secret assignment with keyword context
    GENERIC_ASSIGNMENT_RE.lastIndex = 0;
    let gm: RegExpExecArray | null;
    while ((gm = GENERIC_ASSIGNMENT_RE.exec(lineText)) !== null) {
      const candidate = gm[1];
      if (!candidate || matchedValues.has(candidate)) continue;
      if (/^(example|placeholder|changeme|your[_-]|my[_-]|xxxx|test[_-]|dummy|redacted)/i.test(candidate)) {
        continue;
      }
      const ent = shannonEntropy(candidate);
      if (ent >= 3.8) {
        const type = 'High-Entropy Secret Assignment';
        const fingerprint = computeSecretFingerprintSync(type, candidate);
        if (suppressedFingerprints.has(fingerprint)) continue;
        findings.push({
          id: `${fileName}:${lineNum}:${fingerprint.slice(0, 8)}`,
          file: fileName,
          line: lineNum,
          type,
          severity: ent >= 4.4 ? 'High' : 'Medium',
          redactedMatch: redact(candidate),
          fingerprint,
          entropy: Number(ent.toFixed(2)),
          recommendation: 'Move this credential to a server-side environment variable and rotate if committed.',
          remediationSteps: [
            'Rotate the secret with the issuing service.',
            'Move value to `.env.local` (gitignored) and production secret manager.',
            'Purge from git history: git filter-repo --replace-text replacements.txt',
          ],
        });
      }
    }
  });

  return findings;
}

export function generatePreCommitHookScript(): string {
  return `#!/usr/bin/env bash
# .git/hooks/pre-commit — Lightweight local secrets blocker (generated by Personal-Record)
set -euo pipefail

STAGED=$(git diff --cached --unified=0 --diff-filter=ACM)
if [ -z "$STAGED" ]; then
  exit 0
fi

PATTERNS=(
  'AKIA[0-9A-Z]{16}'
  'ASIA[0-9A-Z]{16}'
  'AIza[0-9A-Za-z_-]{35}'
  'gh[pousr]_[A-Za-z0-9]{36,}'
  'github_pat_[A-Za-z0-9_]{30,}'
  'sk_live_[0-9a-zA-Z]{20,}'
  'xox[baprs]-[0-9A-Za-z-]{10,48}'
  '-----BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----'
  '(postgres|postgresql|mysql|mongodb|redis)://[^[:space:]:/]+:[^[:space:]@/]+@'
)

FOUND=0
for pat in "\${PATTERNS[@]}"; do
  if printf '%s\\n' "$STAGED" | grep -E "^\\+" | grep -Ev "^\\+\\+\\+" | grep -qE "$pat"; then
    echo "[BLOCKED] Potential secret matched pattern: $pat" >&2
    FOUND=1
  fi
done

if [ "$FOUND" -ne 0 ]; then
  echo "Commit aborted. Remove hardcoded secrets or rotate them before committing." >&2
  exit 1
fi
`;
}

export function generateGithubActionsWorkflow(): string {
  return `name: Secrets & Credential Guard

on:
  push:
    branches: [ main ]
  pull_request:

permissions:
  contents: read

jobs:
  secret-scan:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Run Gitleaks secret scanner
        uses: gitleaks/gitleaks-action@v2
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
`;
}
