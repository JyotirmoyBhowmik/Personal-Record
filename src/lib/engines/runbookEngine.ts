import { redactSensitiveLogText } from './configLogEngine';

export interface RunbookVersion {
  version: number;
  savedAt: string;
  note: string;
  title: string;
  symptoms: string;
  bodyMarkdown: string;
}

export interface RunbookRecord {
  id: string;
  slug: string;
  title: string;
  serviceName: string;
  severityTier: 'sev1' | 'sev2' | 'sev3' | 'sev4' | 'maintenance';
  kind: 'Runbook' | 'Post-Incident Report';
  summary: string;
  symptoms: string;
  bodyMarkdown: string;
  status: 'active' | 'draft' | 'deprecated';
  lastReviewedAt: string;
  versions: RunbookVersion[];
  tags: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface RunbookSearchMatch {
  runbook: RunbookRecord;
  score: number;
  matchedTerms: string[];
}

export interface RunbookReviewStatus {
  daysSinceReview: number;
  isStale: boolean;
  dueSoon: boolean;
  label: string;
  tone: 'ok' | 'warn' | 'danger';
}

export function slugifyRunbookTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || `runbook-${Date.now()}`;
}

function buildTrigrams(text: string): Set<string> {
  const norm = `  ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const set = new Set<string>();
  for (let i = 0; i <= norm.length - 3; i++) {
    set.add(norm.slice(i, i + 3));
  }
  return set;
}

function trigramSimilarity(a: string, b: string): number {
  const ta = buildTrigrams(a);
  const tb = buildTrigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const g of ta) {
    if (tb.has(g)) inter++;
  }
  return inter / Math.max(ta.size, tb.size);
}

/**
 * Ranks runbooks using combined exact token matching, phrase boost, and character
 * trigram similarity so typo-tolerant symptom queries ("bpg flap", "servfal") match reliably.
 */
export function searchRunbooksBySymptom(
  runbooks: RunbookRecord[],
  query: string,
): RunbookSearchMatch[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return runbooks.map((runbook) => ({ runbook, score: 1, matchedTerms: [] }));
  }

  const tokens = trimmed.split(/\s+/).filter((t) => t.length >= 2);
  const matches: RunbookSearchMatch[] = [];

  for (const rb of runbooks) {
    const titleLower = (rb.title || '').toLowerCase();
    const symLower = (rb.symptoms || rb.summary || '').toLowerCase();
    const serviceLower = (rb.serviceName || '').toLowerCase();
    const bodyLower = (rb.bodyMarkdown || '').toLowerCase();
    const tagsLower = (rb.tags || []).join(' ').toLowerCase();
    const combined = `${titleLower} ${serviceLower} ${symLower} ${tagsLower} ${bodyLower}`;

    let score = 0;
    const matchedTerms: string[] = [];

    if (titleLower.includes(trimmed)) score += 60;
    if (symLower.includes(trimmed)) score += 50;
    if (serviceLower.includes(trimmed)) score += 35;
    if (bodyLower.includes(trimmed)) score += 25;

    for (const token of tokens) {
      if (titleLower.includes(token)) {
        score += 22;
        matchedTerms.push(token);
      } else if (symLower.includes(token)) {
        score += 20;
        matchedTerms.push(token);
      } else if (serviceLower.includes(token) || tagsLower.includes(token)) {
        score += 14;
        matchedTerms.push(token);
      } else if (bodyLower.includes(token)) {
        score += 9;
        matchedTerms.push(token);
      } else {
        // Typo-tolerant trigram check against individual words in title/symptoms/service
        const candidateWords = `${titleLower} ${symLower} ${serviceLower}`.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
        let bestWordSim = 0;
        for (const w of candidateWords) {
          const sim = trigramSimilarity(token, w);
          if (sim > bestWordSim) bestWordSim = sim;
        }
        if (bestWordSim >= 0.34) {
          score += Math.round(bestWordSim * 24);
          matchedTerms.push(`~${token}`);
        }
      }
    }

    const overallTrigram = trigramSimilarity(trimmed, `${titleLower} ${symLower} ${serviceLower}`);
    score += Math.round(overallTrigram * 25);

    // Filter out unrelated noise
    if (score >= 12 || (tokens.length > 0 && matchedTerms.length > 0 && combined.length > 0)) {
      matches.push({
        runbook: rb,
        score,
        matchedTerms: Array.from(new Set(matchedTerms)),
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score);
}

/**
 * Evaluates 180-day review freshness for an SRE runbook.
 */
export function getRunbookReviewStatus(
  lastReviewedAt: string | null | undefined,
  nowMs: number = Date.now(),
): RunbookReviewStatus {
  const parsed = lastReviewedAt ? new Date(lastReviewedAt).getTime() : NaN;
  if (!Number.isFinite(parsed)) {
    return {
      daysSinceReview: 999,
      isStale: true,
      dueSoon: false,
      label: 'Never reviewed',
      tone: 'danger',
    };
  }
  const daysSinceReview = Math.max(0, Math.floor((nowMs - parsed) / (24 * 3600 * 1000)));
  if (daysSinceReview > 180) {
    return {
      daysSinceReview,
      isStale: true,
      dueSoon: false,
      label: `Stale (${daysSinceReview}d since review)`,
      tone: 'danger',
    };
  }
  if (daysSinceReview >= 150) {
    return {
      daysSinceReview,
      isStale: false,
      dueSoon: true,
      label: `Review due soon (${daysSinceReview}d)`,
      tone: 'warn',
    };
  }
  return {
    daysSinceReview,
    isStale: false,
    dueSoon: false,
    label: `Reviewed ${daysSinceReview}d ago`,
    tone: 'ok',
  };
}

/**
 * Appends a version snapshot (keeping the latest 25 revisions) before mutating a runbook.
 */
export function appendRunbookVersion(
  existingVersions: RunbookVersion[],
  snapshot: { title: string; symptoms: string; bodyMarkdown: string },
  note = 'Manual edit',
): RunbookVersion[] {
  const nextVersionNum =
    existingVersions.length > 0
      ? Math.max(...existingVersions.map((v) => v.version)) + 1
      : 1;
  const entry: RunbookVersion = {
    version: nextVersionNum,
    savedAt: new Date().toISOString(),
    note,
    title: snapshot.title,
    symptoms: snapshot.symptoms,
    bodyMarkdown: snapshot.bodyMarkdown,
  };
  return [entry, ...existingVersions].slice(0, 25);
}

export interface DiffLine {
  kind: 'unchanged' | 'added' | 'removed';
  text: string;
}

export function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const a = beforeText.split('\n');
  const b = afterText.split('\n');
  const aSet = new Set(a);
  const bSet = new Set(b);
  const out: DiffLine[] = [];

  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i++) {
    const la = a[i];
    const lb = b[i];
    if (la === lb && la !== undefined) {
      out.push({ kind: 'unchanged', text: la });
    } else {
      if (la !== undefined && !bSet.has(la)) {
        out.push({ kind: 'removed', text: la });
      }
      if (lb !== undefined && !aSet.has(lb)) {
        out.push({ kind: 'added', text: lb });
      } else if (la !== undefined && lb !== undefined && la !== lb && bSet.has(la) && aSet.has(lb)) {
        out.push({ kind: 'unchanged', text: lb });
      }
    }
  }
  return out;
}

export function buildLocalRunbookTemplate(params: {
  title: string;
  kind: 'Runbook' | 'Post-Incident Report';
  serviceName: string;
  symptoms: string;
  rawNotes: string;
}): string {
  const bullets = params.rawNotes
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => `- ${l}`)
    .join('\n');

  if (params.kind === 'Post-Incident Report') {
    return [
      `# Post-Incident Report: ${params.title || 'Untitled Incident'}`,
      '',
      `**Service:** ${params.serviceName || 'Core Platform'}  `,
      `**Date:** ${new Date().toISOString().slice(0, 10)}`,
      '',
      '## 1. Impact & Symptoms',
      params.symptoms || 'Document customer-visible impact and alert triggers.',
      '',
      '## 2. Timeline & Root Cause Notes',
      bullets || '- Add chronological UTC/IST timestamps.',
      '',
      '## 3. Mitigation & Recovery',
      '- Verify service SLIs returned to baseline.',
      '- Confirm zero residual alerts across monitoring dashboards.',
      '',
      '## 4. Preventive Action Items',
      '- [ ] Add automated regression check or alert threshold.',
      '- [ ] Schedule follow-up DR / failover rehearsal.',
    ].join('\n');
  }

  return [
    `# Runbook: ${params.title || 'Untitled Procedure'}`,
    '',
    `**Service:** ${params.serviceName || 'Core Platform'}  `,
    `**Symptoms:** ${params.symptoms || 'Define alert signatures and log error codes'}`,
    '',
    '## 1. Detection & Triage Commands',
    bullets || '- Check service health, error rates, and recent deployments.',
    '',
    '## 2. Immediate Mitigation Steps',
    '1. Confirm blast radius and notify on-call channel.',
    '2. Apply safe traffic drain / circuit breaker or rollback recent change.',
    '3. Validate recovery metrics for 10 minutes.',
    '',
    '## 3. Rollback & Escalation',
    '- Escalate to primary service owner if mitigation does not stabilize within 15 minutes.',
  ].join('\n');
}

export function redactForRunbookAi(rawText: string): { redacted: string; redactions: number } {
  const res = redactSensitiveLogText(rawText);
  return { redacted: res.redacted, redactions: res.replacements };
}
