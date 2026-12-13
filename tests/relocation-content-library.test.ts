import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RELOCATION_SCENARIO,
  RELOCATION_PHASES,
  RELOCATION_SCENARIO_PRESETS,
  RELOCATION_SEED_TEMPLATES,
  matchesAppliesIf,
} from '../src/lib/relocation-engine';
import { RELOCATION_GLOSSARY_TERMS } from '../src/lib/relocation-glossary';
import {
  DEFAULT_RELOCATION_REFERENCE_TABLES,
  REFERENCE_STALE_DAYS,
  auditRelocationReferenceTables,
  isReferenceRowStale,
  validateOfficialGovernmentUrl,
} from '../src/lib/relocation-reference-data';
import { lintRelocationTemplateLibrary } from '../src/lib/relocation-template-linter';
import { ensureFullRelocationTemplatesSeeded } from '../src/lib/relocation-template-sync';
import { executeSql } from '../src/db/index';

describe('Relocation Content Library, Reference Data & Beginner Mode', () => {
  it('passes template library lint rules: >=150 tasks, all 9 phases, 0 cycles, verified official gov URLs', () => {
    const report = lintRelocationTemplateLibrary([...RELOCATION_SEED_TEMPLATES], {
      minTotal: 150,
      todayIso: '2026-12-13',
    });
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.totalCount).toBeGreaterThanOrEqual(150);

    // Every canonical phase 0..8 has substantial coverage
    for (const phase of RELOCATION_PHASES) {
      expect(report.countsByPhase[phase.id], `Phase ${phase.id} count`).toBeGreaterThanOrEqual(15);
    }
    expect(report.verifiedLinksCount).toBeGreaterThan(0);
  });

  it('produces distinct, tailored playbooks for all 6 scenario presets', () => {
    expect(RELOCATION_SCENARIO_PRESETS).toHaveLength(6);
    const countsByPreset: Record<string, number> = {};

    for (const preset of RELOCATION_SCENARIO_PRESETS) {
      const scenario = { ...DEFAULT_RELOCATION_SCENARIO, ...preset.scenario };
      const matched = RELOCATION_SEED_TEMPLATES.filter((t) =>
        matchesAppliesIf(t.applies_if ?? {}, scenario),
      );
      countsByPreset[preset.id] = matched.length;
      // Every preset should produce a meaningful multi-phase checklist
      expect(matched.length, `Preset ${preset.id}`).toBeGreaterThanOrEqual(70);
      const phasesCovered = new Set(matched.map((t) => t.phase));
      expect(phasesCovered.size, `Preset ${preset.id} phases`).toBe(9);
    }

    // Family with children/elders + vehicle should have more tasks than solo fresh start
    expect(countsByPreset.with_children_or_elders).toBeGreaterThan(countsByPreset.solo);
    // Job switch should have more tasks than same-employer internal move
    expect(countsByPreset.new_employer_new_city).toBeGreaterThan(
      countsByPreset.same_employer_new_city,
    );
  });

  it('validates official Indian government/regulator URLs and rejects unsafe or non-gov domains', () => {
    expect(validateOfficialGovernmentUrl('').ok).toBe(true);
    expect(validateOfficialGovernmentUrl('https://unifiedportal-mem.epfindia.gov.in/').ok).toBe(true);
    expect(validateOfficialGovernmentUrl('https://myaadhaar.uidai.gov.in/').ok).toBe(true);
    expect(validateOfficialGovernmentUrl('https://www.incometax.gov.in/iec/foportal/').ok).toBe(true);
    expect(validateOfficialGovernmentUrl('https://parivahan.gov.in/').ok).toBe(true);
    expect(validateOfficialGovernmentUrl('https://www.rbi.org.in/').ok).toBe(true);

    // Reject non-HTTPS, javascript:, and unofficial commercial blogs
    expect(validateOfficialGovernmentUrl('http://parivahan.gov.in/').ok).toBe(false);
    expect(validateOfficialGovernmentUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateOfficialGovernmentUrl('https://example-relocation-blog.com/hra').ok).toBe(false);
    expect(validateOfficialGovernmentUrl('https://not-gov.in.evil.com/').ok).toBe(false);
  });

  it('audits all 7 admin reference tables cleanly and detects >90-day staleness', () => {
    const tables = DEFAULT_RELOCATION_REFERENCE_TABLES;
    expect(tables.statutoryClocks.length).toBeGreaterThanOrEqual(2);
    expect(tables.gratuityRules.length).toBeGreaterThanOrEqual(2);
    expect(tables.hraCities.length).toBeGreaterThanOrEqual(9); // 8 x 50% cities + others 40%
    expect(tables.stateData.length).toBeGreaterThanOrEqual(10);
    expect(tables.taxFormsByYear.length).toBeGreaterThanOrEqual(5);
    expect(tables.pfUanSteps.length).toBeGreaterThanOrEqual(5);
    expect(tables.aadhaarKycSteps.length).toBeGreaterThanOrEqual(6);

    const audit = auditRelocationReferenceTables(tables, '2026-12-13');
    expect(audit.invalidUrls).toEqual([]);
    expect(audit.totalRows).toBeGreaterThanOrEqual(40);
    expect(audit.verifiedRows).toBeGreaterThan(0);
    expect(audit.unverifiedRows).toBeGreaterThan(0);
    // Unverified rows carry an older verification date (>90d), so they are flagged stale until verified
    expect(audit.staleRows).toBe(audit.unverifiedRows);

    // 90-day staleness threshold test
    expect(REFERENCE_STALE_DAYS).toBe(90);
    expect(isReferenceRowStale('2026-09-15', '2026-12-13').stale).toBe(false); // 89 days old
    expect(isReferenceRowStale('2026-09-13', '2026-12-13').stale).toBe(true); // 91 days old
    expect(isReferenceRowStale('', '2026-12-13').stale).toBe(true);

    // Audited 95 days in the future flags all rows as stale
    const futureAudit = auditRelocationReferenceTables(tables, '2027-03-20');
    expect(futureAudit.staleRows).toBe(futureAudit.totalRows);
  });

  it('includes all 13 required plain-language glossary terms', () => {
    const requiredIds = [
      'ff',
      'uan',
      'form-13',
      'lwd',
      'notice-buyout',
      'lock-in',
      'security-deposit',
      'stamp-duty',
      'noc',
      'consignment-note',
      'transit-insurance',
      'probation',
      'ctc',
    ];
    const ids = RELOCATION_GLOSSARY_TERMS.map((t) => t.id);
    for (const req of requiredIds) {
      expect(ids).toContain(req);
    }
    for (const term of RELOCATION_GLOSSARY_TERMS) {
      expect(term.plainMeaning.trim().length).toBeGreaterThan(25);
      expect(term.whyItMatters.trim().length).toBeGreaterThan(20);
      expect(term.matchTerms.length).toBeGreaterThan(0);
    }
  });

  it('seeds all 156 canonical templates idempotently into Postgres relocation_templates', async () => {
    const first = await ensureFullRelocationTemplatesSeeded();
    expect(first).toBe(RELOCATION_SEED_TEMPLATES.length);

    const countRes = await executeSql<{ cnt: string }>(
      `select count(*)::text as cnt from relocation_templates where archived_at is null`,
    );
    expect(Number(countRes.rows[0]?.cnt ?? 0)).toBe(RELOCATION_SEED_TEMPLATES.length);

    // Second run is a no-op / idempotent
    const second = await ensureFullRelocationTemplatesSeeded();
    expect(second).toBe(RELOCATION_SEED_TEMPLATES.length);
  });
});
