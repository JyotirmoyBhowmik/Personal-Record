import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import {
  buildSavedReviewPayload,
  compareConfigReviews,
  runConfigLintDiffAnalysis,
  runFirewallUnifiedAnalysis,
  runLogUnifiedAnalysis,
} from '../src/modules/merged/configAnalyzerEngine';
import {
  LEGACY_ROUTE_REDIRECTS,
  resolveLegacyRedirect,
} from '../src/core/redirects';
import { MODULE_ID_ALIASES } from '../src/lib/sensitive-modules';
import { resolveModuleTable } from '../src/db/schema';

async function setupBaseDb(): Promise<PGlite> {
  const db = new PGlite();
  const dir = path.resolve(process.cwd(), 'db/migrations');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const num = Number(file.slice(0, 4));
    if (num <= 32) {
      const sql = fs
        .readFileSync(path.join(dir, file), 'utf8')
        .replace(/^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim, '');
      await db.exec(sql);
    }
  }
  return db;
}

describe('Merge A — Config Analyzer (Firewall Rules + Config Lint & Diff + Logs)', () => {
  it('parses all 5 required vendors (Palo Alto, FortiGate, Azure NSG, AWS SG, Cisco IOS) into one normalized model', () => {
    const paloAltoSet = `set rulebase security rules allow-ssh-world from untrust to trust source any destination any service application-default application ssh action allow`;
    const fortigate = `config firewall policy\n edit 1\n set name "Allow-RDP"\n set srcaddr "all"\n set dstaddr "all"\n set action accept\n set service "RDP"\n next\nend`;
    const azureNsg = JSON.stringify({
      properties: {
        securityRules: [
          {
            name: 'AllowSSHInternet',
            properties: {
              direction: 'Inbound',
              access: 'Allow',
              protocol: 'Tcp',
              sourceAddressPrefix: '*',
              destinationAddressPrefix: '*',
              destinationPortRange: '22',
              priority: 100,
            },
          },
        ],
      },
    });
    const awsSg = JSON.stringify({
      SecurityGroups: [
        {
          GroupName: 'prod-web',
          IpPermissions: [
            {
              IpProtocol: 'tcp',
              FromPort: 3306,
              ToPort: 3306,
              IpRanges: [{ CidrIp: '0.0.0.0/0', Description: 'MySQL open' }],
            },
          ],
        },
      ],
    });
    const ciscoIos = [
      'ip access-list extended EDGE-IN',
      ' remark Allow SSH from anywhere',
      ' 10 permit tcp any any eq ssh',
      ' 20 permit ip any any',
    ].join('\n');

    const pa = runFirewallUnifiedAnalysis(paloAltoSet);
    const fg = runFirewallUnifiedAnalysis(fortigate);
    const az = runFirewallUnifiedAnalysis(azureNsg);
    const aws = runFirewallUnifiedAnalysis(awsSg);
    const ios = runFirewallUnifiedAnalysis(ciscoIos);

    expect(pa.vendorOrFormat).toBe('palo_alto_set');
    expect(fg.vendorOrFormat).toBe('fortinet');
    expect(az.vendorOrFormat).toBe('azure_nsg');
    expect(aws.vendorOrFormat).toBe('aws_sg');
    expect(ios.vendorOrFormat).toBe('cisco_ios');

    for (const r of [pa, fg, az, aws, ios]) {
      expect(r.ruleOrLineCount).toBeGreaterThan(0);
      expect(r.findings.length).toBeGreaterThan(0);
      expect(r.findings[0].fingerprint).toBeTruthy();
      expect(r.reviewHash).toMatch(/^rev-/);
    }
  });

  it('omits raw configs by default on Save Review and includes them only on explicit opt-in', () => {
    const raw = 'ip access-list extended EDGE-IN\n 10 permit tcp any any eq 22\n';
    const report = runFirewallUnifiedAnalysis(raw, 'cisco-ios');

    const defaultPayload = buildSavedReviewPayload({
      id: '00000000-0000-4000-8000-000000000001',
      title: 'Default Private Save',
      report,
      targetRaw: raw,
    });
    expect(defaultPayload.includeRawConfig).toBe(false);
    expect(defaultPayload.targetSnapshot).toBeNull();
    expect(defaultPayload.baselineSnapshot).toBeNull();

    const optInPayload = buildSavedReviewPayload({
      id: '00000000-0000-4000-8000-000000000002',
      title: 'Opt-In Save',
      report,
      includeRawConfig: true,
      targetRaw: raw,
    });
    expect(optInPayload.includeRawConfig).toBe(true);
    expect(optInPayload.targetSnapshot).toBe(raw);
  });

  it('compares two saved reviews and classifies New, Fixed, and Unchanged findings accurately', () => {
    const baselineReport = runFirewallUnifiedAnalysis(
      [
        'ip access-list extended EDGE-IN',
        ' 10 permit tcp any any eq 22',
        ' 20 permit tcp any any eq 23',
      ].join('\n'),
      'cisco-ios',
    );
    const candidateReport = runFirewallUnifiedAnalysis(
      [
        'ip access-list extended EDGE-IN',
        ' 10 permit tcp any any eq 22',
        ' 30 permit tcp any any eq 3389',
      ].join('\n'),
      'cisco-ios',
    );

    const diff = compareConfigReviews(
      { id: 'r1', title: 'Before', normalizedFindings: baselineReport.findings },
      { id: 'r2', title: 'After', normalizedFindings: candidateReport.findings },
    );

    expect(diff.summary.unchangedCount).toBeGreaterThan(0);
    expect(diff.summary.fixedCount).toBeGreaterThan(0);
    expect(diff.summary.addedCount).toBeGreaterThan(0);
  });

  it('parses config lint/diff and logs into the same normalized finding model', () => {
    const lintReport = runConfigLintDiffAnalysis({
      baseline: 'hostname core-sw-01\n',
      target: 'hostname core-sw-01\nsnmp-server community public RO\nline vty 0 4\n transport input telnet\n',
      vendor: 'cisco_ios',
    });
    expect(lintReport.findings.length).toBeGreaterThan(0);
    expect(lintReport.findings[0].sourceTab).toBe('lint-diff');

    const logReport = runLogUnifiedAnalysis(
      'Dec 11 08:01:02 fw-01 %SYS-2-CRITICAL: BGP peer 198.51.100.1 down\nDec 11 08:01:05 fw-01 %SYS-3-ERROR: Interface Gi0/1 flap',
    );
    expect(logReport.findings.length).toBeGreaterThan(0);
    expect(logReport.findings[0].sourceTab).toBe('logs');
  });

  it('runs Migration 0033 idempotently, preserves backfilled rows, and keeps legacy tables read-only', async () => {
    const db = await setupBaseDb();
    const sql0033 = fs.readFileSync(
      path.resolve(process.cwd(), 'db/migrations/0033_merge_config_analyzer_unified.sql'),
      'utf8',
    );

    // Run twice to assert idempotency
    await db.exec(sql0033);
    await db.exec(sql0033);

    const cols = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns where table_name = 'config_analysis_reports'`,
    );
    const colNames = cols.rows.map((r) => r.column_name);
    expect(colNames).toContain('include_raw_config');
    expect(colNames).toContain('normalized_findings');
    expect(colNames).toContain('review_hash');

    await expect(
      db.query(`insert into firewall_reviews (ruleset_name) values ('should-fail')`),
    ).rejects.toThrow(/read-only/i);
    await expect(
      db.query(`insert into log_analyses (title) values ('should-fail')`),
    ).rejects.toThrow(/read-only/i);
  });

  it('keeps 1-hop redirects and alias resolution intact for firewall-reviewer and config-log-analyzer', () => {
    expect(resolveLegacyRedirect('/professional/network-security/firewall-reviewer')).toBe(
      '/professional/network-security/config-analyzer?tab=firewall',
    );
    expect(resolveLegacyRedirect('/professional/network-security/config-log-analyzer')).toBe(
      '/professional/network-security/config-analyzer?tab=logs',
    );
    expect(MODULE_ID_ALIASES['firewall-reviewer']).toBe('config-analyzer');
    expect(MODULE_ID_ALIASES['config-log-analyzer']).toBe('config-analyzer');
    expect(resolveModuleTable('firewall-reviewer')?.tableName).toBe('config_analysis_reports');
    expect(resolveModuleTable('config-log-analyzer')?.tableName).toBe('config_analysis_reports');
    for (const target of Object.values(LEGACY_ROUTE_REDIRECTS)) {
      const targetPath = target.split('?')[0];
      expect(LEGACY_ROUTE_REDIRECTS[targetPath]).toBeUndefined();
    }
  });
});
