import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import {
  buildRiskEntryFromFailedDrTest,
  evaluateDrTestResult,
  parseEvidenceLinks,
} from '../src/modules/merged/operationsEngine';
import {
  LEGACY_ROUTE_REDIRECTS,
  resolveLegacyRedirect,
} from '../src/core/redirects';
import { MODULE_ID_ALIASES } from '../src/lib/sensitive-modules';

async function setupOperationsDb(): Promise<PGlite> {
  const db = new PGlite();
  const dir = path.resolve(process.cwd(), 'db/migrations');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const num = Number(file.slice(0, 4));
    if (num <= 23 || file === '0027_new_professional_modules.sql') {
      const sql = fs
        .readFileSync(path.join(dir, file), 'utf8')
        .replace(/^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim, '');
      await db.exec(sql);
    }
  }
  return db;
}

describe('Merge B — Operations Hub (Runbooks + Change Plans + DR Tests)', () => {
  it('evaluates DR Test RTO/RPO achieved vs target and detects failures', () => {
    const pass = evaluateDrTestResult({
      targetRtoMinutes: 60,
      actualRtoMinutes: 42,
      targetRpoMinutes: 15,
      actualRpoMinutes: 10,
    });
    expect(pass.rtoMet).toBe(true);
    expect(pass.rpoMet).toBe(true);
    expect(pass.passed).toBe(true);
    expect(pass.statusRecommendation).toBe('compliant');

    const fail = evaluateDrTestResult({
      targetRtoMinutes: 60,
      actualRtoMinutes: 95,
      targetRpoMinutes: 15,
      actualRpoMinutes: 25,
    });
    expect(fail.rtoMet).toBe(false);
    expect(fail.rpoMet).toBe(false);
    expect(fail.passed).toBe(false);
    expect(fail.rtoDeltaMinutes).toBe(35);
    expect(fail.statusRecommendation).toBe('at_risk');
  });

  it('builds a Risk & Compliance register entry from a failed DR test', () => {
    const risk = buildRiskEntryFromFailedDrTest({
      id: '00000000-0000-4000-8000-000000000099',
      drServiceId: '00000000-0000-4000-8000-000000000050',
      serviceName: 'Payments Postgres Primary',
      owner: 'Platform SRE',
      systems: 'pg-prod-01, pg-standby-02',
      targetRtoMinutes: 30,
      actualRtoMinutes: 75,
      targetRpoMinutes: 5,
      actualRpoMinutes: 12,
      runbookTitle: 'Postgres Failover Runbook',
      evidenceLinks: ['https://wiki.internal/dr-drill-2026'],
    });
    expect(risk.category).toBe('Resilience & DR');
    expect(risk.riskScore).toBe(20);
    expect(String(risk.title)).toContain('Payments Postgres Primary');
    expect(String(risk.mitigationPlan)).toContain('Postgres Failover Runbook');
    expect(parseEvidenceLinks('https://a.test, https://b.test\nhttps://c.test')).toEqual([
      'https://a.test',
      'https://b.test',
      'https://c.test',
    ]);
  });

  it('runs Migration 0034 idempotently, backfills shared fields, supports Runbook/Risk FKs, and preserves ingest_token_hash', async () => {
    const db = await setupOperationsDb();

    // Seed pre-migration records
    const rb = await db.query<{ id: string }>(
      `insert into sre_runbooks (slug, title, service_name) values ('pg-failover', 'Postgres Failover', 'Postgres') returning id`,
    );
    const ch = await db.query<{ id: string }>(
      `insert into network_changes (rfc_number, title, implementer) values ('RFC-204', 'Core BGP Cutover', 'NetOps') returning id`,
    );
    const dr = await db.query<{ id: string }>(
      `insert into dr_services (service_name, target_rto_minutes, actual_rto_minutes, target_rpo_minutes, actual_rpo_minutes, ingest_token_hash)
       values ('Payments DB', 30, 75, 5, 10, 'sha256-test-token-hash') returning id`,
    );
    const risk = await db.query<{ id: string }>(
      `insert into risk_register_items (title, category, likelihood, impact, risk_score)
       values ('DR Test Failure: Payments DB', 'Resilience & DR', 4, 5, 20) returning id`,
    );

    const sql0034 = fs.readFileSync(
      path.resolve(process.cwd(), 'db/migrations/0034_merge_operations_unified.sql'),
      'utf8',
    );
    await db.exec(sql0034);
    await db.exec(sql0034);

    // Link pre/post runbooks on change plan & runbook + risk on DR service
    await db.query(
      `update network_changes set pre_runbook_ids = array[$1::uuid], post_runbook_ids = array[$1::uuid] where id = $2::uuid`,
      [rb.rows[0].id, ch.rows[0].id],
    );
    await db.query(
      `update dr_services set runbook_id = $1::uuid, linked_risk_id = $2::uuid where id = $3::uuid`,
      [rb.rows[0].id, risk.rows[0].id, dr.rows[0].id],
    );

    const drRow = await db.query<{
      owner: string;
      systems: string;
      test_passed: boolean;
      runbook_id: string;
      linked_risk_id: string;
      ingest_token_hash: string;
    }>(`select owner, systems, test_passed, runbook_id, linked_risk_id, ingest_token_hash from dr_services where id = $1::uuid`, [
      dr.rows[0].id,
    ]);

    expect(drRow.rows[0].owner).toBe('DR Owner');
    expect(drRow.rows[0].systems).toBe('Payments DB');
    expect(drRow.rows[0].test_passed).toBe(false);
    expect(drRow.rows[0].runbook_id).toBe(rb.rows[0].id);
    expect(drRow.rows[0].linked_risk_id).toBe(risk.rows[0].id);
    expect(drRow.rows[0].ingest_token_hash).toBe('sha256-test-token-hash');
  });

  it('maintains 1-hop redirects and alias IDs for Runbooks, Change Plans, and DR Tests', () => {
    expect(resolveLegacyRedirect('/professional/cloud-platform/runbook-assistant')).toBe(
      '/professional/cloud-platform/operations?tab=runbooks',
    );
    expect(resolveLegacyRedirect('/professional/network-security/network-change-planner')).toBe(
      '/professional/cloud-platform/operations?tab=changes',
    );
    expect(resolveLegacyRedirect('/professional/cloud-platform/dr-readiness')).toBe(
      '/professional/cloud-platform/operations?tab=dr',
    );
    expect(MODULE_ID_ALIASES['runbook-assistant']).toBe('operations');
    expect(MODULE_ID_ALIASES['network-change-planner']).toBe('operations');
    expect(MODULE_ID_ALIASES['dr-readiness']).toBe('operations');
    for (const target of Object.values(LEGACY_ROUTE_REDIRECTS)) {
      expect(LEGACY_ROUTE_REDIRECTS[target.split('?')[0]]).toBeUndefined();
    }
  });
});
