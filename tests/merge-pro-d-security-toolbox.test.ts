import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import {
  allocateVlsm,
  calculateCidr,
  checkSubnetOverlaps,
  computeSha256Hex,
  decodeBase64,
  decodeHex,
  decodeJwtToken,
  decodePemInput,
  decodeUrl,
  encodeBase64,
  encodeHex,
  encodeUrl,
  evaluatePasswordStrength,
  explainCronExpression,
  testRegexPattern,
} from '../src/modules/merged/securityToolboxEngine';
import {
  LEGACY_ROUTE_REDIRECTS,
  resolveLegacyRedirect,
} from '../src/core/redirects';
import { MODULE_ID_ALIASES } from '../src/lib/sensitive-modules';
import { extractLegacyExportRecords } from '../src/db/import-tool';
import { buildIndexedDocuments, GlobalSearchEngine } from '../src/core/search';
import { BACKUP_SCHEMA_VERSION } from '../src/core/backup';

async function setupToolboxDb(): Promise<PGlite> {
  const db = new PGlite();
  const dir = path.resolve(process.cwd(), 'db/migrations');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const num = Number(file.slice(0, 4));
    if (num <= 23) {
      const sql = fs
        .readFileSync(path.join(dir, file), 'utf8')
        .replace(/^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim, '');
      await db.exec(sql);
    }
  }
  return db;
}

// Build a minimal valid DER X.509 v3 certificate in memory to test pure-JS ASN.1 decoder
function derLen(len: number): number[] {
  if (len < 128) return [len];
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return [0x80 | bytes.length, ...bytes];
}
function derNode(tag: number, content: number[]): number[] {
  return [tag, ...derLen(content.length), ...content];
}
function derStr(tag: number, s: string): number[] {
  return derNode(tag, Array.from(new TextEncoder().encode(s)));
}
function buildSamplePemCertificate(): string {
  const oidCn = derNode(0x06, [0x55, 0x04, 0x03]); // 2.5.4.3
  const oidSha256Rsa = derNode(0x06, [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]);
  const oidRsa = derNode(0x06, [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]);
  const rdn = (cn: string) =>
    derNode(0x30, derNode(0x31, derNode(0x30, [...oidCn, ...derStr(0x0c, cn)])));
  const algSeq = derNode(0x30, [...oidSha256Rsa, 0x05, 0x00]);
  const validity = derNode(0x30, [...derStr(0x17, '260101000000Z'), ...derStr(0x17, '270101000000Z')]);
  const spki = derNode(0x30, [
    ...derNode(0x30, [...oidRsa, 0x05, 0x00]),
    ...derNode(0x03, [0x00, ...new Array(260).fill(0xab)]),
  ]);
  const tbs = derNode(0x30, [
    ...derNode(0xa0, derNode(0x02, [0x02])), // v3
    ...derNode(0x02, [0x01, 0x02, 0x03]), // serial
    ...algSeq,
    ...rdn('Test Root CA'),
    ...validity,
    ...rdn('app.example.com'),
    ...spki,
  ]);
  const cert = derNode(0x30, [...tbs, ...algSeq, ...derNode(0x03, [0x00, 0x01, 0x02])]);
  const b64 = Buffer.from(cert).toString('base64');
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----`;
}

describe('Merge D — Security Toolbox (Phishing + Secrets + 8 Browser-Only Utilities)', () => {
  it('computes CIDR details, VLSM allocations, and subnet overlaps', () => {
    const cidr = calculateCidr('10.20.0.0/22');
    expect(cidr?.network).toBe('10.20.0.0');
    expect(cidr?.broadcast).toBe('10.20.3.255');
    expect(cidr?.usableHosts).toBe(1022);

    const vlsm = allocateVlsm('10.20.0.0/24', [
      { name: 'App', hosts: 100 },
      { name: 'DB', hosts: 50 },
      { name: 'Mgmt', hosts: 10 },
    ]);
    expect(vlsm.error).toBeUndefined();
    expect(vlsm.allocations.map((a) => a.allocatedCidr)).toEqual([
      '10.20.0.0/25',
      '10.20.0.128/26',
      '10.20.0.192/28',
    ]);

    const overlaps = checkSubnetOverlaps('10.0.0.0/16\n10.0.5.0/24\n192.168.1.0/24');
    expect(overlaps.overlaps).toHaveLength(1);
    expect(overlaps.overlaps[0].relationship).toBe('contains');
  });

  it('decodes JWT claims without verification keys and encodes/hashes locally', async () => {
    const hdr = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const pay = Buffer.from(JSON.stringify({ sub: 'u-1', exp: 1893456000 })).toString('base64url');
    const jwt = decodeJwtToken(`${hdr}.${pay}.sigbytes`, 1700000000);
    expect(jwt.validFormat).toBe(true);
    expect(jwt.algorithm).toBe('HS256');
    expect(jwt.isExpired).toBe(false);

    expect(decodeBase64(encodeBase64('hello-world'))).toBe('hello-world');
    expect(decodeHex(encodeHex('hello-world'))).toBe('hello-world');
    expect(decodeUrl(encodeUrl('a=1&b=hello world'))).toBe('a=1&b=hello world');
    expect(await computeSha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('decodes PEM X.509 certificates, tests regexes, explains cron schedules, and scores passwords', async () => {
    const pemInfo = await decodePemInput(buildSamplePemCertificate());
    expect(pemInfo.error).toBeUndefined();
    expect(pemInfo.pemType).toBe('CERTIFICATE');
    expect(pemInfo.subject).toContain('CN=app.example.com');
    expect(pemInfo.issuer).toContain('CN=Test Root CA');
    expect(pemInfo.publicKeyAlgorithm).toBe('RSA');
    expect(pemInfo.sha256Fingerprint).toContain(':');

    const re = testRegexPattern('(\\d+)', 'g', 'port 22 and port 443');
    expect(re.valid).toBe(true);
    expect(re.matches.map((m) => m.match)).toEqual(['22', '443']);

    const cron = explainCronExpression('0 9 * * 1-5', new Date('2026-12-11T08:00:00Z'));
    expect(cron.valid).toBe(true);
    expect(cron.summary).toContain('09:00 UTC');
    expect(cron.nextRunsUtc).toHaveLength(5);

    const weak = evaluatePasswordStrength('password123');
    const strong = evaluatePasswordStrength('C0rrect!H0rse#Battery$99');
    expect(weak.score).toBeLessThanOrEqual(1);
    expect(strong.score).toBe(4);
  });

  it('runs Migration 0036 idempotently, backfills phishing + secret audits, and freezes legacy tables read-only', async () => {
    const db = await setupToolboxDb();
    await db.query(
      `insert into phishing_inspections (target_url, hostname, verdict, risk_score)
       values ('https://login-verify.example.net', 'login-verify.example.net', 'suspicious', 65)`,
    );
    await db.query(
      `insert into secret_scan_audits (scan_label, source_type, finding_count, highest_severity)
       values ('CI Env Audit', 'env_file', 2, 'high')`,
    );

    const sql0036 = fs.readFileSync(
      path.resolve(process.cwd(), 'db/migrations/0036_merge_security_toolbox_unified.sql'),
      'utf8',
    );
    await db.exec(sql0036);
    await db.exec(sql0036);

    const counts = await db.query<{ audit_kind: string; cnt: number }>(
      `select audit_kind, count(*)::int as cnt from security_toolbox_audits group by audit_kind order by audit_kind`,
    );
    expect(counts.rows).toEqual([
      { audit_kind: 'phishing', cnt: 1 },
      { audit_kind: 'secrets', cnt: 1 },
    ]);

    await expect(
      db.query(`insert into phishing_inspections (target_url) values ('https://blocked.test')`),
    ).rejects.toThrow(/read-only/i);
    await expect(
      db.query(`insert into secret_scan_audits (scan_label) values ('blocked')`),
    ).rejects.toThrow(/read-only/i);
  });

  it('maintains 1-hop redirects and alias IDs for phishing-checker and secrets-scanner', () => {
    expect(resolveLegacyRedirect('/professional/network-security/phishing-checker')).toBe(
      '/professional/network-security/security-toolbox?tab=phishing',
    );
    expect(resolveLegacyRedirect('/professional/network-security/secrets-scanner')).toBe(
      '/professional/network-security/security-toolbox?tab=secrets',
    );
    expect(MODULE_ID_ALIASES['phishing-checker']).toBe('security-toolbox');
    expect(MODULE_ID_ALIASES['secrets-scanner']).toBe('security-toolbox');
    for (const target of Object.values(LEGACY_ROUTE_REDIRECTS)) {
      expect(LEGACY_ROUTE_REDIRECTS[target.split('?')[0]]).toBeUndefined();
    }
  });

  it('maps legacy Professional export tables cleanly on import and indexes new tools in global search', () => {
    expect(BACKUP_SCHEMA_VERSION).toBe(4);
    const extracted = extractLegacyExportRecords({
      tables: {
        firewall_reviews: [{ rulesetName: 'Edge FW' }],
        log_analyses: [{ title: 'BGP Flap' }],
        phishing_inspections: [{ targetUrl: 'https://phish.example' }],
        secret_scan_audits: [{ scanLabel: 'Env Scan' }],
        suppliers: [{ clientName: 'Fiber Optic Supply' }],
      },
    });
    expect(extracted.map((e) => e.moduleSlug)).toEqual([
      'firewall-reviewer',
      'config-log-analyzer',
      'phishing-checker',
      'secrets-scanner',
      'suppliers',
    ]);

    const docs = buildIndexedDocuments({ moduleStates: [], vaultItems: [] });
    const search = new GlobalSearchEngine(docs);
    expect(search.search('vlsm').groups.some((g) => g.moduleId === 'security-toolbox')).toBe(true);
    expect(search.search('cron').groups.some((g) => g.moduleId === 'security-toolbox')).toBe(true);
    expect(search.search('palo alto').groups.some((g) => g.moduleId === 'config-analyzer')).toBe(true);
    expect(search.search('suppliers').groups.some((g) => g.moduleId === 'clients-projects')).toBe(true);
  });
});
