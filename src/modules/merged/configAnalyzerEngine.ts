/**
 * Merge A — Unified Config Analyzer Parser Layer & Normalized Model
 *
 * Wraps Firewall Rules (Palo Alto XML/set/CSV, FortiGate CLI, Azure NSG JSON,
 * AWS SG JSON, Cisco IOS ACLs), Config Lint & Diff, and Log Analysis into one
 * normalized finding model, privacy-first review payload builder (omitting raw
 * configs by default), and saved-review comparison engine (new / fixed / unchanged).
 *
 * 100% browser-only parsing — raw configs never leave the client unless the user
 * explicitly opts in when saving a review.
 */

import {
  auditFirewallConfig,
  type FirewallAuditResult,
  type FirewallFormat,
} from '../../lib/engines/firewallParser';
import {
  analyzeLogs,
  diffConfigsIgnoringNoise,
  lintDeviceConfig,
  type ConfigDiffLine,
  type LogAnalysisResult,
} from '../../lib/engines/configLogEngine';

export interface ConfigDiffSummary {
  lines: ConfigDiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
}

export type ConfigAnalyzerTab = 'firewall' | 'lint-diff' | 'logs';
export type NormalizedSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export interface NormalizedConfigFinding {
  /** Stable fingerprint used to compare two saved reviews (new / fixed / unchanged). */
  fingerprint: string;
  sourceTab: ConfigAnalyzerTab;
  severity: NormalizedSeverity;
  category: string;
  location: string;
  title: string;
  detail: string;
  remediation: string;
}

export interface UnifiedAnalysisReport {
  analysisKind: 'firewall_audit' | 'config_lint_diff' | 'syslog';
  vendorOrFormat: string;
  ruleOrLineCount: number;
  criticalCount: number;
  highOrErrorCount: number;
  warnCount: number;
  riskScore: number;
  findings: NormalizedConfigFinding[];
  reviewHash: string;
  summary: string;
  firewallAudit?: FirewallAuditResult;
  configDiff?: ConfigDiffSummary;
  logAnalysis?: LogAnalysisResult;
}

export interface SavedConfigReview {
  id: string;
  title: string;
  analysisKind?: string;
  vendorOrFormat?: string;
  riskScore?: number | string;
  includeRawConfig?: boolean;
  baselineSnapshot?: string | null;
  targetSnapshot?: string | null;
  normalizedFindings?: NormalizedConfigFinding[];
  findings?: unknown[];
  createdAt?: string;
}

export interface ReviewComparisonResult {
  added: NormalizedConfigFinding[];
  fixed: NormalizedConfigFinding[];
  unchanged: NormalizedConfigFinding[];
  summary: {
    addedCount: number;
    fixedCount: number;
    unchangedCount: number;
    baselineTotal: number;
    candidateTotal: number;
  };
}

function normalizeSeverity(raw: string): NormalizedSeverity {
  const s = (raw || '').toLowerCase();
  if (s === 'critical' || s === 'emerg' || s === 'alert' || s === 'fatal') return 'critical';
  if (s === 'high' || s === 'error' || s === 'err') return 'high';
  if (s === 'medium' || s === 'warn' || s === 'warning') return 'medium';
  if (s === 'low') return 'low';
  return 'info';
}

function stableSlug(parts: string[]): string {
  return parts
    .map((p) =>
      String(p || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64),
    )
    .filter(Boolean)
    .join('::');
}

function simpleHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `rev-${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeReviewHash(findings: NormalizedConfigFinding[]): string {
  const sorted = [...findings]
    .map((f) => `${f.fingerprint}|${f.severity}`)
    .sort()
    .join('\n');
  return simpleHash(sorted);
}

/**
 * Shared parser layer for Firewall Rules (all 5 vendors: Palo Alto, FortiGate,
 * Azure NSG, AWS SG, Cisco IOS).
 */
export function runFirewallUnifiedAnalysis(
  rawInput: string,
  format: FirewallFormat = 'auto',
): UnifiedAnalysisReport {
  const audit = auditFirewallConfig(rawInput, format);
  const findings: NormalizedConfigFinding[] = audit.findings.map((f) => ({
    fingerprint: stableSlug(['firewall', audit.dbPlatform, f.category, f.ruleName]),
    sourceTab: 'firewall',
    severity: normalizeSeverity(f.severity),
    category: f.category,
    location: `Rule #${f.ruleIndex} (${f.ruleName})`,
    title: `${f.category}: ${f.ruleName}`,
    detail: f.explanation,
    remediation: f.remediation,
  }));

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const highOrErrorCount = findings.filter((f) => f.severity === 'high').length;
  const warnCount = findings.filter((f) => f.severity === 'medium' || f.severity === 'low').length;

  return {
    analysisKind: 'firewall_audit',
    vendorOrFormat: audit.dbPlatform,
    ruleOrLineCount: audit.summary.totalRules,
    criticalCount,
    highOrErrorCount,
    warnCount,
    riskScore: audit.riskScore,
    findings,
    reviewHash: computeReviewHash(findings),
    summary: `${audit.summary.totalRules} rules (${audit.detectedFormat}) · ${criticalCount} critical, ${highOrErrorCount} high, ${warnCount} warn/low`,
    firewallAudit: audit,
  };
}

/**
 * Shared parser layer for Config Lint & Diff.
 */
export function runConfigLintDiffAnalysis(params: {
  baseline: string;
  target: string;
  vendor?: string;
  ignoreNoise?: boolean;
}): UnifiedAnalysisReport {
  const vendor = params.vendor || 'cisco_ios';
  const diff = diffConfigsIgnoringNoise(params.baseline, params.target);
  const lintIssues = lintDeviceConfig(params.target || params.baseline);

  const findings: NormalizedConfigFinding[] = lintIssues.map((issue) => ({
    fingerprint: stableSlug(['lint', vendor, issue.id, issue.rule, String(issue.line ?? '')]),
    sourceTab: 'lint-diff',
    severity: normalizeSeverity(issue.severity),
    category: 'Config Security Lint',
    location: issue.line ? `Line ${issue.line}` : 'Device Config',
    title: issue.rule,
    detail: issue.detail,
    remediation: issue.remediation,
  }));

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const highOrErrorCount = findings.filter((f) => f.severity === 'high').length;
  const warnCount = findings.filter((f) => f.severity === 'medium' || f.severity === 'low').length;
  const riskScore = Math.min(100, criticalCount * 25 + highOrErrorCount * 15 + warnCount * 5);

  return {
    analysisKind: 'config_lint_diff',
    vendorOrFormat: vendor,
    ruleOrLineCount: (params.target || params.baseline).split(/\r?\n/).filter((l) => l.trim()).length,
    criticalCount,
    highOrErrorCount,
    warnCount,
    riskScore,
    findings,
    reviewHash: computeReviewHash(findings),
    summary: `+${diff.addedCount} added / -${diff.removedCount} removed · ${findings.length} lint findings`,
    configDiff: diff,
  };
}

/**
 * Shared parser layer for Logs (Cisco IOS, FortiGate, nginx/Apache, syslog, app logs).
 */
export function runLogUnifiedAnalysis(rawLogs: string): UnifiedAnalysisReport {
  const analysis = analyzeLogs(rawLogs);
  const findings: NormalizedConfigFinding[] = analysis.clusters
    .filter((c) => c.severity === 'critical' || c.severity === 'error' || c.severity === 'warn')
    .map((cluster) => ({
      fingerprint: stableSlug(['logs', analysis.detectedFormat, cluster.severity, cluster.signature.slice(0, 80)]),
      sourceTab: 'logs',
      severity: normalizeSeverity(cluster.severity),
      category: `Log Cluster (${cluster.severity.toUpperCase()})`,
      location: `${cluster.count} occurrences (first line ${cluster.firstLine})`,
      title: cluster.signature.slice(0, 120),
      detail: `Sample: ${cluster.sampleLine.slice(0, 180)}`,
      remediation: 'Inspect correlated host/IP activity and remediate recurring error signature.',
    }));

  const criticalCount = analysis.counts.critical;
  const highOrErrorCount = analysis.counts.error;
  const warnCount = analysis.counts.warn;
  const riskScore = Math.min(100, criticalCount * 20 + highOrErrorCount * 8 + warnCount * 2);

  return {
    analysisKind: 'syslog',
    vendorOrFormat: analysis.detectedFormat,
    ruleOrLineCount: analysis.totalLines,
    criticalCount,
    highOrErrorCount,
    warnCount,
    riskScore,
    findings,
    reviewHash: computeReviewHash(findings),
    summary: `${analysis.totalLines} lines (${analysis.detectedFormat}) · ${criticalCount} critical, ${highOrErrorCount} errors, ${warnCount} warnings`,
    logAnalysis: analysis,
  };
}

/**
 * Builds the API payload for saving a review.
 * Raw config snapshots are NEVER included unless `includeRawConfig === true`.
 */
export function buildSavedReviewPayload(params: {
  id: string;
  title: string;
  report: UnifiedAnalysisReport;
  includeRawConfig?: boolean;
  baselineRaw?: string;
  targetRaw?: string;
  tags?: string[];
}): Record<string, unknown> {
  const includeRawConfig = Boolean(params.includeRawConfig);
  return {
    id: params.id,
    analysisKind: params.report.analysisKind,
    title: params.title.trim() || 'Config Review',
    vendorOrFormat: params.report.vendorOrFormat,
    ruleOrLineCount: params.report.ruleOrLineCount,
    criticalCount: params.report.criticalCount,
    highOrErrorCount: params.report.highOrErrorCount,
    warnCount: params.report.warnCount,
    riskScore: params.report.riskScore,
    status: params.report.criticalCount > 0 || params.report.highOrErrorCount > 0 ? 'open' : 'remediated',
    includeRawConfig,
    baselineSnapshot: includeRawConfig ? (params.baselineRaw ?? null) : null,
    targetSnapshot: includeRawConfig ? (params.targetRaw ?? null) : null,
    findings: params.report.findings,
    normalizedFindings: params.report.findings,
    reviewHash: params.report.reviewHash,
    summary: params.report.summary,
    tags: params.tags ?? [params.report.analysisKind, params.report.vendorOrFormat],
  };
}

/**
 * Extracts normalized findings from any saved review row (including legacy rows
 * backfilled from firewall_reviews or log_analyses).
 */
export function extractNormalizedFindings(review: SavedConfigReview): NormalizedConfigFinding[] {
  const raw = Array.isArray(review.normalizedFindings) && review.normalizedFindings.length > 0
    ? review.normalizedFindings
    : Array.isArray(review.findings)
      ? review.findings
      : [];

  return raw.map((item, idx) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    if (typeof obj.fingerprint === 'string' && typeof obj.title === 'string') {
      return {
        fingerprint: obj.fingerprint,
        sourceTab: (obj.sourceTab as ConfigAnalyzerTab) || 'firewall',
        severity: normalizeSeverity(String(obj.severity || 'info')),
        category: String(obj.category || 'Finding'),
        location: String(obj.location || `Item #${idx + 1}`),
        title: obj.title,
        detail: String(obj.detail || ''),
        remediation: String(obj.remediation || ''),
      };
    }
    const category = String(obj.category || 'Policy Finding');
    const ruleName = String(obj.ruleName || obj.title || obj.message || `Finding #${idx + 1}`);
    const severity = normalizeSeverity(String(obj.severity || 'medium'));
    return {
      fingerprint: stableSlug([review.analysisKind || 'firewall', category, ruleName]),
      sourceTab:
        review.analysisKind === 'syslog' || review.analysisKind === 'log_analysis'
          ? 'logs'
          : review.analysisKind === 'config_lint_diff'
            ? 'lint-diff'
            : 'firewall',
      severity,
      category,
      location: obj.ruleIndex ? `Rule #${String(obj.ruleIndex)} (${ruleName})` : ruleName,
      title: `${category}: ${ruleName}`,
      detail: String(obj.explanation || obj.detail || obj.message || ''),
      remediation: String(obj.remediation || ''),
    };
  });
}

/**
 * Compares two saved reviews (baseline vs candidate) and classifies every finding
 * as `added` (new in candidate), `fixed` (resolved since baseline), or `unchanged`.
 */
export function compareConfigReviews(
  baseline: SavedConfigReview,
  candidate: SavedConfigReview,
): ReviewComparisonResult {
  const baseFindings = extractNormalizedFindings(baseline);
  const candFindings = extractNormalizedFindings(candidate);

  const baseMap = new Map<string, NormalizedConfigFinding>();
  for (const f of baseFindings) {
    baseMap.set(f.fingerprint, f);
  }
  const candMap = new Map<string, NormalizedConfigFinding>();
  for (const f of candFindings) {
    candMap.set(f.fingerprint, f);
  }

  const added: NormalizedConfigFinding[] = [];
  const unchanged: NormalizedConfigFinding[] = [];
  const fixed: NormalizedConfigFinding[] = [];

  for (const [fp, finding] of candMap.entries()) {
    if (baseMap.has(fp)) {
      unchanged.push(finding);
    } else {
      added.push(finding);
    }
  }
  for (const [fp, finding] of baseMap.entries()) {
    if (!candMap.has(fp)) {
      fixed.push(finding);
    }
  }

  return {
    added,
    fixed,
    unchanged,
    summary: {
      addedCount: added.length,
      fixedCount: fixed.length,
      unchangedCount: unchanged.length,
      baselineTotal: baseFindings.length,
      candidateTotal: candFindings.length,
    },
  };
}
