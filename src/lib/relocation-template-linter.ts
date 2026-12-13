import {
  DEFAULT_RELOCATION_SCENARIO,
  RELOCATION_PHASES,
  detectDependencyCycles,
  type RelocationTemplateRecord,
} from './relocation-engine';
import {
  isReferenceRowStale,
  validateOfficialGovernmentUrl,
} from './relocation-reference-data';

export interface TemplateLintIssue {
  severity: 'error' | 'warning';
  code: string;
  key?: string;
  message: string;
}

export interface TemplateLintReport {
  ok: boolean;
  totalCount: number;
  countsByPhase: Record<number, number>;
  verifiedLinksCount: number;
  blankUnverifiedLinksCount: number;
  staleTemplatesCount: number;
  errors: TemplateLintIssue[];
  warnings: TemplateLintIssue[];
  unverifiedLinkKeys: Array<{ key: string; phase: number; title: string; source: string }>;
  staleTemplateKeys: Array<{ key: string; phase: number; title: string; last_verified: string | null }>;
}

const VALID_SCENARIO_KEYS = new Set<string>(Object.keys(DEFAULT_RELOCATION_SCENARIO));

export function lintRelocationTemplateLibrary(
  templates: RelocationTemplateRecord[],
  options?: { minTotal?: number; todayIso?: string },
): TemplateLintReport {
  const minTotal = options?.minTotal ?? 150;
  const todayIso = options?.todayIso ?? new Date().toISOString().slice(0, 10);

  const errors: TemplateLintIssue[] = [];
  const warnings: TemplateLintIssue[] = [];
  const countsByPhase: Record<number, number> = {};
  for (const ph of RELOCATION_PHASES) {
    countsByPhase[ph.id] = 0;
  }

  if (templates.length < minTotal) {
    errors.push({
      severity: 'error',
      code: 'MIN_TEMPLATE_COUNT',
      message: `Template library has ${templates.length} tasks; minimum required is ${minTotal}.`,
    });
  }

  const keySet = new Set<string>();
  const unverifiedLinkKeys: TemplateLintReport['unverifiedLinkKeys'] = [];
  const staleTemplateKeys: TemplateLintReport['staleTemplateKeys'] = [];
  let verifiedLinksCount = 0;
  let blankUnverifiedLinksCount = 0;
  let staleTemplatesCount = 0;

  for (const t of templates) {
    if (!t.key || typeof t.key !== 'string') {
      errors.push({
        severity: 'error',
        code: 'MISSING_KEY',
        message: `Template "${t.title}" is missing a valid key.`,
      });
    } else if (keySet.has(t.key)) {
      errors.push({
        severity: 'error',
        code: 'DUPLICATE_KEY',
        key: t.key,
        message: `Duplicate template key "${t.key}".`,
      });
    } else {
      keySet.add(t.key);
    }

    if (typeof t.phase !== 'number' || !(t.phase in countsByPhase)) {
      errors.push({
        severity: 'error',
        code: 'INVALID_PHASE',
        key: t.key,
        message: `Template "${t.key}" has invalid phase "${String(t.phase)}" (expected 0..8).`,
      });
    } else {
      countsByPhase[t.phase] += 1;
    }

    // Validate owner_default and risk_level against Postgres CHECK constraints
    if (!['me', 'family', 'hr', 'landlord', 'mover', 'other'].includes(t.owner_default)) {
      errors.push({
        severity: 'error',
        code: 'INVALID_OWNER_DEFAULT',
        key: t.key,
        message: `Template "${t.key}" has invalid owner_default "${String(t.owner_default)}".`,
      });
    }
    if (!['low', 'medium', 'high'].includes(t.risk_level)) {
      errors.push({
        severity: 'error',
        code: 'INVALID_RISK_LEVEL',
        key: t.key,
        message: `Template "${t.key}" has invalid risk_level "${String(t.risk_level)}".`,
      });
    }

    // Validate applies_if keys strictly against defined RelocationScenario keys
    for (const condKey of Object.keys(t.applies_if ?? {})) {
      if (!VALID_SCENARIO_KEYS.has(condKey)) {
        errors.push({
          severity: 'error',
          code: 'UNKNOWN_APPLIES_IF_KEY',
          key: t.key,
          message: `Template "${t.key}" references undefined applies_if flag "${condKey}".`,
        });
      }
    }

    // Required Beginner-mode plain-language fields
    if (!t.title?.trim()) {
      errors.push({ severity: 'error', code: 'EMPTY_TITLE', key: t.key, message: `Empty title on ${t.key}` });
    }
    if (!t.why?.trim()) {
      errors.push({ severity: 'error', code: 'EMPTY_WHY', key: t.key, message: `Empty why on ${t.key}` });
    }
    if (!Array.isArray(t.how_steps) || t.how_steps.length === 0) {
      errors.push({ severity: 'error', code: 'EMPTY_STEPS', key: t.key, message: `Empty how_steps on ${t.key}` });
    }
    if (!Array.isArray(t.docs_needed) || t.docs_needed.length === 0) {
      errors.push({ severity: 'error', code: 'EMPTY_DOCS', key: t.key, message: `Empty docs_needed on ${t.key}` });
    }
    if (!Array.isArray(t.mistakes) || t.mistakes.length === 0) {
      errors.push({ severity: 'error', code: 'EMPTY_MISTAKES', key: t.key, message: `Empty mistakes on ${t.key}` });
    }
    if (!t.skip_consequence?.trim()) {
      errors.push({
        severity: 'error',
        code: 'EMPTY_SKIP_CONSEQUENCE',
        key: t.key,
        message: `Empty "What happens if I skip this" (skip_consequence) on ${t.key}`,
      });
    }
    if (!t.ask_hr_script?.trim()) {
      errors.push({
        severity: 'error',
        code: 'EMPTY_ASK_HR_SCRIPT',
        key: t.key,
        message: `Empty ask_hr_script on ${t.key}`,
      });
    }

    // Official URL verification rule: either null/blank OR verified official Indian gov/regulator domain
    const rawUrl = (t.official_link ?? '').trim();
    if (!rawUrl) {
      blankUnverifiedLinksCount += 1;
      if (t.link_verified) {
        errors.push({
          severity: 'error',
          code: 'VERIFIED_FLAG_WITHOUT_URL',
          key: t.key,
          message: `Template "${t.key}" has link_verified=true but official_link is blank.`,
        });
      }
      unverifiedLinkKeys.push({
        key: t.key,
        phase: t.phase,
        title: t.title,
        source: t.source,
      });
    } else {
      const check = validateOfficialGovernmentUrl(rawUrl);
      if (!check.ok) {
        errors.push({
          severity: 'error',
          code: 'NON_OFFICIAL_URL',
          key: t.key,
          message: `Template "${t.key}" official_link rejected: ${check.reason}`,
        });
      }
      if (!t.link_verified) {
        errors.push({
          severity: 'error',
          code: 'UNVERIFIED_OFFICIAL_LINK',
          key: t.key,
          message: `Template "${t.key}" includes an official_link (${rawUrl}) with link_verified=false. Leave blank until verified.`,
        });
      } else {
        verifiedLinksCount += 1;
      }
    }

    const stale = isReferenceRowStale(t.last_verified, todayIso);
    if (stale.stale) {
      staleTemplatesCount += 1;
      staleTemplateKeys.push({
        key: t.key,
        phase: t.phase,
        title: t.title,
        last_verified: t.last_verified,
      });
      warnings.push({
        severity: 'warning',
        code: 'STALE_TEMPLATE',
        key: t.key,
        message: `Template "${t.key}" last_verified (${t.last_verified ?? 'none'}) is older than 90 days.`,
      });
    }
  }

  // Every canonical phase 0..8 must be covered
  for (const ph of RELOCATION_PHASES) {
    if ((countsByPhase[ph.id] ?? 0) === 0) {
      errors.push({
        severity: 'error',
        code: 'EMPTY_PHASE',
        message: `Phase ${ph.id} (${ph.title}) has 0 templates.`,
      });
    }
  }

  // Validate every depends_on_keys target exists
  for (const t of templates) {
    for (const depKey of t.depends_on_keys ?? []) {
      if (!keySet.has(depKey)) {
        errors.push({
          severity: 'error',
          code: 'BROKEN_DEPENDENCY',
          key: t.key,
          message: `Template "${t.key}" depends on missing template key "${depKey}".`,
        });
      }
      if (depKey === t.key) {
        errors.push({
          severity: 'error',
          code: 'SELF_DEPENDENCY',
          key: t.key,
          message: `Template "${t.key}" depends on itself.`,
        });
      }
    }
  }

  // Cycle detection across the full graph
  const cycleResult = detectDependencyCycles(
    templates.map((t) => ({ id: t.key, dependsOn: t.depends_on_keys ?? [] })),
  );
  if (cycleResult.hasCycle) {
    errors.push({
      severity: 'error',
      code: 'DEPENDENCY_CYCLE',
      message: `Dependency cycle detected involving: ${cycleResult.cyclePath.join(' -> ')}`,
    });
  }

  return {
    ok: errors.length === 0,
    totalCount: templates.length,
    countsByPhase,
    verifiedLinksCount,
    blankUnverifiedLinksCount,
    staleTemplatesCount,
    errors,
    warnings,
    unverifiedLinkKeys,
    staleTemplateKeys,
  };
}
