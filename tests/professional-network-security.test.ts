import { beforeAll, describe, expect, it } from 'vitest';
import {
  assertPublicHostname,
  checkRateLimit,
  clearRateLimitBucketsForTests,
  isPrivateOrReservedIp,
  parseHostAndPort,
} from '../api/_lib/security';
import { diffDnsSnapshots, type DnsSnapshot } from '../api/_lib/handlers';
import { executeSql } from '../src/db/index';
import { runDatabaseMigrations } from '../src/db/migrate';
import {
  createOrUpsertModuleRecordServer,
  listModuleRecordsServer,
} from '../src/db/repository-server';
import { runDailyAlertScanAndDigest } from '../src/lib/outbox-worker';
import {
  auditFirewallConfig,
  buildFirewallAuditMarkdown,
} from '../src/lib/engines/firewallParser';
import {
  buildChangeCommsDraft,
  buildChangeIcsCalendar,
  buildChangeMarkdownReport,
  createChangeFromTemplate,
  type NetworkChangeRecord,
} from '../src/lib/engines/networkChangeEngine';
import {
  analyzeEmailHeaders,
  analyzeUrlStatically,
} from '../src/lib/engines/phishingEngine';
import {
  computeSecretFingerprintSync,
  generateGithubActionsWorkflow,
  generatePreCommitHookScript,
  scanForSecrets,
} from '../src/lib/engines/secretsScanner';
import {
  analyzeLogs,
  detectLogFormat,
  diffConfigsIgnoringNoise,
  lintDeviceConfig,
  normalizeLogMessageForClustering,
  redactSensitiveLogText,
} from '../src/lib/engines/configLogEngine';

beforeAll(async () => {
  process.env.DATABASE_URL = 'postgresql://pglite@pglite.local:5432/personal_record';
  await runDatabaseMigrations({ applySeed: true, forceReapply: true });
});

describe('1. Firewall Rule Reviewer — All 5 Vendor Fixtures & Order-Aware Checks', () => {
  it('parses Palo Alto XML and detects Any-Any, 0.0.0.0/0 risky ports, shadowed, redundant, unused, disabled, missing logging & description', () => {
    const panXml = `
<config>
  <devices><entry name="localhost.localdomain"><vsys><entry name="vsys1">
    <rulebase><security><rules>
      <entry name="ALLOW-ALL-TEMP">
        <from><member>untrust</member></from>
        <to><member>trust</member></to>
        <source><member>any</member></source>
        <destination><member>any</member></destination>
        <service><member>any</member></service>
        <action>allow</action>
        <log-end>no</log-end>
        <hit-count>0</hit-count>
      </entry>
      <entry name="DENY-BAD-HOST">
        <from><member>untrust</member></from>
        <to><member>trust</member></to>
        <source><member>198.51.100.25/32</member></source>
        <destination><member>10.10.1.5/32</member></destination>
        <service><member>tcp-22</member></service>
        <action>deny</action>
        <description>Shadowed by ALLOW-ALL-TEMP</description>
        <log-end>yes</log-end>
      </entry>
      <entry name="REDUNDANT-WEB">
        <from><member>untrust</member></from>
        <to><member>trust</member></to>
        <source><member>10.0.0.0/8</member></source>
        <destination><member>10.10.1.5/32</member></destination>
        <service><member>tcp-443</member></service>
        <action>allow</action>
        <description>Redundant allow</description>
        <log-end>yes</log-end>
      </entry>
      <entry name="OLD-DISABLED-SSH">
        <source><member>0.0.0.0/0</member></source>
        <destination><member>10.20.0.10</member></destination>
        <service><member>tcp-22</member></service>
        <action>allow</action>
        <disabled>yes</disabled>
      </entry>
    </rules></security></rulebase>
  </entry></vsys></entry></devices>
</config>`;

    const audit = auditFirewallConfig(panXml, 'auto');
    expect(audit.detectedFormat).toBe('paloalto-xml');
    expect(audit.rules).toHaveLength(4);
    const categories = new Set(audit.findings.map((f) => f.category));
    expect(categories.has('Any-Any Rule')).toBe(true);
    expect(categories.has('Shadowed Rule')).toBe(true);
    expect(categories.has('Redundant Rule')).toBe(true);
    expect(categories.has('Unused / Zero-Hit')).toBe(true);
    expect(categories.has('Disabled / Stale Rule')).toBe(true);
    expect(categories.has('Missing Logging')).toBe(true);
    expect(categories.has('Missing Description')).toBe(true);
    expect(audit.riskScore).toBeGreaterThanOrEqual(50);

    const md = buildFirewallAuditMarkdown('DC-FW01', audit);
    expect(md).toContain('# Firewall Rule Review — DC-FW01');
    expect(md).toContain('ALLOW-ALL-TEMP');
  });

  it('parses Palo Alto set-format CLI and flags 0.0.0.0/0 RDP/DB exposure and overly broad CIDRs', () => {
    const panSet = `
set rulebase security rules EXPOSE-RDP source 0.0.0.0/0
set rulebase security rules EXPOSE-RDP destination 10.20.1.50
set rulebase security rules EXPOSE-RDP service tcp-3389
set rulebase security rules EXPOSE-RDP action allow
set rulebase security rules EXPOSE-RDP log-end no
set rulebase security rules BROAD-DB source 10.0.0.0/8
set rulebase security rules BROAD-DB destination 10.20.2.10
set rulebase security rules BROAD-DB service tcp-5432
set rulebase security rules BROAD-DB action allow
set rulebase security rules BROAD-DB description "App DB access"
set rulebase security rules BROAD-DB log-end yes`;

    const audit = auditFirewallConfig(panSet, 'auto');
    expect(audit.detectedFormat).toBe('paloalto-set');
    expect(audit.rules).toHaveLength(2);
    expect(audit.findings.some((f) => f.category === 'Internet Inbound (0.0.0.0/0)')).toBe(true);
    expect(audit.findings.some((f) => f.category === 'Risky Port Exposed' && f.ruleName === 'EXPOSE-RDP')).toBe(true);
    expect(audit.findings.some((f) => f.category === 'Overly Broad CIDR' && f.ruleName === 'BROAD-DB')).toBe(true);
  });

  it('parses FortiGate CLI config and flags insecure telnet, disabled rule, and missing logging', () => {
    const fgConfig = `
config firewall policy
  edit 10
    set name "INTERNET-TELNET-ADMIN"
    set srcintf "wan1"
    set dstintf "lan"
    set srcaddr "all"
    set dstaddr "10.50.0.10/32"
    set action accept
    set service "TELNET"
    set logtraffic disable
  next
  edit 11
    set name "LEGACY-SMB-RULE"
    set srcaddr "10.0.0.0/8"
    set dstaddr "10.50.0.20/32"
    set action accept
    set service "SMB"
    set status disable
    set comments "Decommissioned file server"
  next
end`;

    const audit = auditFirewallConfig(fgConfig, 'auto');
    expect(audit.detectedFormat).toBe('fortinet');
    expect(audit.rules).toHaveLength(2);
    expect(audit.findings.some((f) => f.category === 'Risky Port Exposed')).toBe(true);
    expect(audit.findings.some((f) => f.category === 'Missing Logging')).toBe(true);
    expect(audit.findings.some((f) => f.category === 'Disabled / Stale Rule')).toBe(true);
  });

  it('parses Azure NSG JSON in priority order and detects overlap/shadowing + risky port 1433', () => {
    const azureNsg = JSON.stringify({
      properties: {
        securityRules: [
          {
            name: 'Deny-SQL-Subnet',
            properties: {
              priority: 200,
              direction: 'Inbound',
              access: 'Deny',
              protocol: 'Tcp',
              sourceAddressPrefix: '10.40.1.0/24',
              destinationAddressPrefix: '10.40.5.10/32',
              destinationPortRange: '1433',
            },
          },
          {
            name: 'Allow-Internet-SQL',
            properties: {
              priority: 100,
              direction: 'Inbound',
              access: 'Allow',
              protocol: 'Tcp',
              sourceAddressPrefix: '*',
              destinationAddressPrefix: '10.40.5.10/32',
              destinationPortRange: '1433',
              description: 'Emergency SQL access',
            },
          },
        ],
      },
    });

    const audit = auditFirewallConfig(azureNsg, 'auto');
    expect(audit.detectedFormat).toBe('azure-nsg');
    expect(audit.rules[0].name).toBe('Allow-Internet-SQL'); // sorted by priority 100 before 200
    expect(audit.findings.some((f) => f.category === 'Risky Port Exposed')).toBe(true);
    expect(audit.findings.some((f) => f.category === 'Shadowed Rule' && f.ruleName === 'Deny-SQL-Subnet')).toBe(true);
  });

  it('parses AWS Security Group JSON and flags 0.0.0.0/0 SSH (22) and MySQL (3306)', () => {
    const awsSg = JSON.stringify({
      SecurityGroups: [
        {
          GroupId: 'sg-0abc12345',
          GroupName: 'prod-web-sg',
          IpPermissions: [
            {
              IpProtocol: 'tcp',
              FromPort: 22,
              ToPort: 22,
              IpRanges: [{ CidrIp: '0.0.0.0/0', Description: 'Temp SSH' }],
            },
            {
              IpProtocol: 'tcp',
              FromPort: 3306,
              ToPort: 3306,
              IpRanges: [{ CidrIp: '0.0.0.0/0' }],
            },
          ],
        },
      ],
    });

    const audit = auditFirewallConfig(awsSg, 'auto');
    expect(audit.detectedFormat).toBe('aws-sg');
    expect(audit.rules).toHaveLength(2);
    expect(audit.findings.filter((f) => f.category === 'Risky Port Exposed').length).toBeGreaterThanOrEqual(2);
    expect(audit.findings.some((f) => f.category === 'Internet Inbound (0.0.0.0/0)')).toBe(true);
  });
});

describe('2. Certificate & Domain Tracker — SSRF Protection, host:port, DNS Diff & Rate Limit', () => {
  it('blocks private, loopback, link-local, cloud metadata, IPv6 ULA, and DNS-rebinding targets', async () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.20.30.40')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('100.64.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('fd00:ec2::254')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::1')).toBe(true);
    expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);

    await expect(assertPublicHostname('localhost')).rejects.toThrow(/Blocked/i);
    await expect(assertPublicHostname('metadata.google.internal')).rejects.toThrow(/Blocked/i);
    await expect(assertPublicHostname('169.254.169.254')).rejects.toThrow(/Blocked/i);
    await expect(assertPublicHostname('fd00:ec2::254')).rejects.toThrow(/Blocked/i);
    await expect(assertPublicHostname('2130706433')).rejects.toThrow(/Blocked/i);
    await expect(assertPublicHostname('0x7f000001')).rejects.toThrow(/Blocked/i);

    // DNS resolving to a private IP must be rejected before connecting
    await expect(
      assertPublicHostname('internal-rebind.example.com', async () => [{ address: '10.0.0.8', family: 4 }]),
    ).rejects.toThrow(/Blocked/i);

    // Public DNS passes cleanly
    const ok = await assertPublicHostname('example.com', async () => [{ address: '93.184.216.34', family: 4 }]);
    expect(ok.addresses).toEqual(['93.184.216.34']);
  });

  it('parses host:port cleanly and rejects invalid ports', () => {
    expect(parseHostAndPort('https://mail.example.com:993/status')).toEqual({
      hostname: 'mail.example.com',
      port: 993,
    });
    expect(parseHostAndPort('example.com')).toEqual({ hostname: 'example.com', port: 443 });
    expect(() => parseHostAndPort('example.com:70000')).toThrow(/Port/i);
  });

  it('detects DNS record changes across snapshots and enforces per-asset rate limits', async () => {
    const prev: Partial<DnsSnapshot> = {
      a: ['93.184.216.34'],
      mx: ['10 mail.example.com'],
      caa: ['issue "letsencrypt.org"'],
    };
    const next: DnsSnapshot = {
      a: ['93.184.216.99'],
      aaaa: [],
      mx: ['10 mail.example.com'],
      ns: ['ns1.example.com'],
      txt: ['v=spf1 -all'],
      spf: 'v=spf1 -all',
      dmarc: ['v=DMARC1; p=reject'],
      caa: ['issue "letsencrypt.org"'],
    };
    const diff = diffDnsSnapshots(prev, next);
    expect(diff.changed).toBe(true);
    expect(diff.added.some((x) => x.includes('93.184.216.99'))).toBe(true);
    expect(diff.removed.some((x) => x.includes('93.184.216.34'))).toBe(true);

    await clearRateLimitBucketsForTests();
    for (let i = 0; i < 6; i++) {
      expect((await checkRateLimit('example.com:443', 'check-cert-asset', 6, 60_000)).allowed).toBe(true);
    }
    expect((await checkRateLimit('example.com:443', 'check-cert-asset', 6, 60_000)).allowed).toBe(false);
  });

  it('blocks NAT64 (64:ff9b::/96), 6to4 (2002::/16), and IPv4-mapped IPv6 hex addresses in SSRF guard', () => {
    // IPv4-mapped IPv6 in hex form (127.0.0.1, 10.0.0.1, 169.254.169.254)
    expect(isPrivateOrReservedIp('::ffff:7f00:1')).toBe(true);
    expect(isPrivateOrReservedIp('0:0:0:0:0:ffff:7f00:0001')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:0a00:0001')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:a9fe:a9fe')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:0101:0101')).toBe(false); // 1.1.1.1 public

    // NAT64 (64:ff9b::/96 & 64:ff9b:1::/48)
    expect(isPrivateOrReservedIp('64:ff9b::7f00:1')).toBe(true);
    expect(isPrivateOrReservedIp('64:ff9b::10.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('64:ff9b:1::192.168.1.1')).toBe(true);

    // 6to4 (2002::/16)
    expect(isPrivateOrReservedIp('2002:7f00:1::')).toBe(true);
    expect(isPrivateOrReservedIp('2002:c0a8:0101::1')).toBe(true);

    // Public global unicast IPv6 remains allowed
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
  });
});

describe('3. Network Change Planner — Templates, .ics Calendar, Markdown Report & Comms Drafts', () => {
  it('generates all 3 templates, valid RFC 5545 .ics calendar, timestamped Markdown report, and comms drafts', () => {
    const fw = createChangeFromTemplate('firewall-rule-add', 'fw');
    const vlan = createChangeFromTemplate('vlan-change', 'vl');
    const upg = createChangeFromTemplate('router-switch-upgrade', 'up');

    expect(fw.steps.some((s) => s.phase === 'Rollback')).toBe(true);
    expect(vlan.steps.some((s) => s.phase === 'Pre-Check')).toBe(true);
    expect(upg.riskLevel).toBe('high');

    const record: NetworkChangeRecord = {
      ...fw,
      id: 'chg-test-1',
      steps: fw.steps.map((s, idx) =>
        idx === 0 ? { ...s, done: true, completedAt: '2026-12-10 02:05:00 UTC', evidenceNote: 'HA synced' } : s,
      ),
    };

    const ics = buildChangeIcsCalendar(record);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain(`SUMMARY:[${record.rfcNumber}]`);
    expect(ics).toContain('END:VCALENDAR');

    const md = buildChangeMarkdownReport(record);
    expect(md).toContain(`# Network Change Report — ${record.rfcNumber}`);
    expect(md).toContain('Verified at 2026-12-10 02:05:00 UTC');
    expect(md).toContain('Evidence: HA synced');

    const advance = buildChangeCommsDraft(record, 'advance-notice');
    const rolledBack = buildChangeCommsDraft(record, 'rolled-back');
    expect(advance).toContain('[Scheduled Maintenance]');
    expect(rolledBack).toContain('[ROLLED BACK]');
  });
});

describe('4. Phishing & Link Checker — URL Lookalikes & Email Header Triage', () => {
  it('flags punycode, Cyrillic homographs, brand lookalikes, userinfo tricks, raw IP, shorteners & deep subdomains', () => {
    const lookalike = analyzeUrlStatically('http://secure.login.hdfcbank.verify-kyc.xyz/update-pan');
    expect(lookalike.verdict).toBe('High Risk');
    expect(lookalike.findings.some((f) => f.code.startsWith('brand_lookalike_'))).toBe(true);
    expect(lookalike.findings.some((f) => f.code === 'suspicious_tld')).toBe(true);
    expect(lookalike.findings.some((f) => f.code === 'deep_subdomains')).toBe(true);

    const puny = analyzeUrlStatically('https://xn--hdfcbnk-9za.com/login');
    expect(puny.findings.some((f) => f.code === 'homograph_punycode')).toBe(true);

    const userinfo = analyzeUrlStatically('https://hdfcbank.com@198.51.100.44/login');
    expect(userinfo.findings.some((f) => f.code === 'userinfo_trick')).toBe(true);
    expect(userinfo.findings.some((f) => f.code === 'ip_host')).toBe(true);

    const shortener = analyzeUrlStatically('https://bit.ly/3x9abc');
    expect(shortener.findings.some((f) => f.code === 'url_shortener')).toBe(true);

    const legit = analyzeUrlStatically('https://www.hdfcbank.com/personal/ways-to-bank');
    expect(legit.verdict).toBe('Low Risk');
  });

  it('parses RFC 5322 headers for SPF/DKIM/DMARC failures, From vs Reply-To mismatch, and Received chain anomalies', () => {
    const rawHeaders = `Return-Path: <mailer@phish-alerts.xyz>
Received: from dynamic-host.broadband.net (unknown [198.51.100.12]) by mx.example.com; Tue, 09 Dec 2026 07:00:00 +0000
Received: from relay.phish-alerts.xyz by edge.example.com; Tue, 09 Dec 2026 09:00:00 +0000
Authentication-Results: mx.example.com; spf=fail; dkim=fail; dmarc=fail
From: "ICICI Alerts" <alerts@icicibank.com>
Reply-To: support@icici-verify.xyz
Subject: Urgent KYC update required

Visit https://icicibank-kyc.phish-alerts.xyz/login immediately.`;

    const res = analyzeEmailHeaders(rawHeaders);
    expect(res.spf).toBe('fail');
    expect(res.dkim).toBe('fail');
    expect(res.dmarc).toBe('fail');
    expect(res.verdict).toBe('High Risk');
    expect(res.signals.some((s) => s.reason.includes('Reply-To'))).toBe(true);
    expect(res.signals.some((s) => s.reason.includes('timestamp anomaly'))).toBe(true);
    expect(res.extractedUrls).toHaveLength(1);
  });
});

describe('5. Secrets & Credential Scanner — Rules, Hash-Only Suppression & Hook Generators', () => {
  it('detects AWS, GCP, Azure, GitHub, Slack, Stripe, JWT, PEM, DB URLs and supports hash-only suppression', () => {
    const fakeAws = 'AKIA' + 'IOSFODNN7EXAMPLE';
    const fakeGcp = 'AIza' + 'SyD4ExampleKey1234567890abcdef12345';
    const fakeGh = 'ghp_' + '1234567890abcdefghijklmnopqrstuvwxyzABCD';
    const fakeStripe = 'sk_live_' + '51AbcdefGhijKlmnOpqrStuvWxyz';
    const fakeDb = 'postgresql://admin:SuperSecretPass99@db.internal:5432/prod';
    const fakeJwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    const fakePem = '-----BEGIN OPENSSH PRIVATE KEY-----';

    const snippet = [
      `AWS_ACCESS_KEY_ID=${fakeAws}`,
      `GOOGLE_KEY=${fakeGcp}`,
      `GITHUB_TOKEN=${fakeGh}`,
      `STRIPE_KEY=${fakeStripe}`,
      `DATABASE_URL=${fakeDb}`,
      `AUTH_TOKEN=${fakeJwt}`,
      fakePem,
    ].join('\n');

    const findings = scanForSecrets(snippet, '.env.test');
    const types = new Set(findings.map((f) => f.type));
    expect(types.has('AWS Access Key ID')).toBe(true);
    expect(types.has('GCP / Google API Key')).toBe(true);
    expect(types.has('GitHub Personal Access Token')).toBe(true);
    expect(types.has('Stripe Live / Webhook Secret')).toBe(true);
    expect(types.has('Database URL with Credentials')).toBe(true);
    expect(types.has('JSON Web Token (JWT)')).toBe(true);
    expect(types.has('Private Key Block (PEM)')).toBe(true);

    // Ensure raw secrets never appear in redactedMatch or fingerprint
    for (const f of findings) {
      expect(f.redactedMatch).not.toBe(fakeAws);
      expect(f.fingerprint).toMatch(/^[0-9a-f]{32}$/);
      expect(f.remediationSteps.some((s) => s.includes('git filter-repo'))).toBe(true);
    }

    // Hash-only suppression hides the suppressed AWS key without storing raw text
    const awsFp = computeSecretFingerprintSync('AWS Access Key ID', fakeAws);
    const afterSuppress = scanForSecrets(snippet, '.env.test', new Set([awsFp]));
    expect(afterSuppress.some((f) => f.type === 'AWS Access Key ID')).toBe(false);
    expect(afterSuppress.length).toBe(findings.length - 1);

    expect(generatePreCommitHookScript()).toContain('#!/usr/bin/env bash');
    expect(generateGithubActionsWorkflow()).toContain('gitleaks/gitleaks-action');
  });
});

describe('6. Config & Log Analyzer — Formats, Clustering, Spikes, Diff, Lint & Redaction', () => {
  it('auto-detects formats, folds stack traces, clusters errors, and detects error spikes', () => {
    const ciscoLogs = `Dec 09 02:14:01 core-sw-01 %BGP-3-NOTIFICATION: sent to neighbor 203.0.113.2 4/0 (hold time expired)
Dec 09 02:15:01 edge-fw-01 %SEC-3-LOGIN: failed from 198.51.100.10 to 10.0.0.1
Dec 09 02:15:02 edge-fw-01 %SEC-3-LOGIN: failed from 198.51.100.11 to 10.0.0.1
Dec 09 02:15:03 edge-fw-01 %SEC-3-LOGIN: failed from 198.51.100.12 to 10.0.0.1
Dec 09 02:15:04 edge-fw-01 %SEC-3-LOGIN: failed from 198.51.100.13 to 10.0.0.1
Dec 09 02:15:05 edge-fw-01 %SEC-3-LOGIN: failed from 198.51.100.14 to 10.0.0.1`;

    expect(detectLogFormat(ciscoLogs)).toBe('cisco_ios');
    const res = analyzeLogs(ciscoLogs);
    expect(res.clusters[0].count).toBe(5);
    expect(res.spikes.length).toBeGreaterThanOrEqual(1);
    expect(res.localCauses.some((c) => c.includes('BGP Hold Timer'))).toBe(true);

    const fgLog = `date=2026-12-09 time=02:14:01 logid="0001000014" type="traffic" level="error" msg="deny"`;
    expect(detectLogFormat(fgLog)).toBe('fortigate');

    const nginxLog = `198.51.100.1 - - [09/Dec/2026:02:14:01 +0530] "GET /api/health HTTP/1.1" 502 154 "-" "nginx"`;
    expect(detectLogFormat(nginxLog)).toBe('nginx');

    const stackLog = `2026-12-09T02:14:01Z Error: Connection refused to 10.0.0.5
    at Socket.connect (net.js:120:14)
    at Pool.query (pg.js:88:9)`;
    const appRes = analyzeLogs(stackLog);
    expect(appRes.entries).toHaveLength(1);
    expect(appRes.entries[0].stackTrace).toHaveLength(2);
    expect(normalizeLogMessageForClustering('Timeout on 10.0.0.5 req=abc12345')).toContain('<IP>');
  });

  it('diffs configs ignoring comments & timestamps, lints security baseline issues, and redacts sensitive fields', () => {
    const left = `! Comment line
! Last configuration change at 01:00:00 UTC
hostname CORE-01
ntp server 10.0.0.1`;
    const right = `! Different comment
! Last configuration change at 02:00:00 UTC
hostname CORE-01
ntp server 10.0.0.1
logging host 10.0.0.5`;

    const diff = diffConfigsIgnoringNoise(left, right);
    expect(diff.addedCount).toBe(1);
    expect(diff.removedCount).toBe(0);
    expect(diff.lines.some((l) => l.type === 'added' && l.text === 'logging host 10.0.0.5')).toBe(true);

    const badCfg = `hostname INSECURE-SW
no service password-encryption
snmp-server community public RO
ip http server
ip ssh version 1
line vty 0 4
 transport input telnet ssh`;

    const lint = lintDeviceConfig(badCfg);
    const rules = new Set(lint.map((f) => f.rule));
    expect(rules.has('Telnet Enabled')).toBe(true);
    expect(rules.has('Weak SNMP Community String')).toBe(true);
    expect(rules.has('Unencrypted HTTP Management')).toBe(true);
    expect(rules.has('Weak or Cleartext Password Storage')).toBe(true);
    expect(rules.has('Legacy SSHv1 Configured')).toBe(true);
    expect(rules.has('No Remote Syslog / Logging Configured')).toBe(true);
    expect(rules.has('No NTP Time Synchronization')).toBe(true);

    const redacted = redactSensitiveLogText(
      'Alert from core-sw-01 (10.20.30.40) for admin@corp.example.com with Bearer secretToken123',
    );
    expect(redacted.redacted).not.toContain('10.20.30.40');
    expect(redacted.redacted).not.toContain('admin@corp.example.com');
    expect(redacted.redacted).not.toContain('secretToken123');
    expect(redacted.replacements).toBeGreaterThanOrEqual(3);
  });
});

describe('7. Postgres Persistence (Migration 0012) & Outbox Reminders for Network & Security', () => {
  it('persists firewall reviews, certs, network changes, phishing inspections & log analyses and queues outbox alerts', async () => {
    const fwRec = await createOrUpsertModuleRecordServer('firewall-reviewer', {
      rulesetName: 'Unit Test PAN-OS',
      platform: 'palo_alto_xml',
      ruleCount: 4,
      criticalCount: 1,
      highCount: 2,
      riskScore: 65,
      status: 'open',
      findings: [{ category: 'Any-Any Rule' }],
      meta: { vendor: 'paloalto-xml', rawIncluded: false },
    });
    expect(fwRec.id).toBeTruthy();

    const soonIso = new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString();
    await createOrUpsertModuleRecordServer('cert-domain-tracker', {
      hostname: 'expiring-unit.example.com',
      port: 8443,
      issuer: 'Let\'s Encrypt',
      validTo: soonIso,
      daysRemaining: 5,
      status: 'expiring_soon',
      meta: {
        domainExpiry: soonIso.slice(0, 10),
        lastDnsDiff: { changed: true, added: ['A:1.2.3.4'], removed: [] },
      },
    });

    const changeStart = new Date(Date.now() + 4 * 3600 * 1000).toISOString();
    await createOrUpsertModuleRecordServer('network-change-planner', {
      rfcNumber: 'CHG-99101',
      title: 'Emergency Core BGP Filter Update',
      environment: 'core_wan',
      riskLevel: 'high',
      scheduledStart: changeStart,
      status: 'approved',
      meta: { systems: 'CORE-RTR-01', steps: [] },
    });

    await createOrUpsertModuleRecordServer('config-log-analyzer', {
      title: 'Cisco IOS BGP Flap',
      logSource: 'cisco_ios',
      totalLines: 12,
      errorCount: 6,
      warnCount: 2,
      criticalCount: 1,
      status: 'analyzed',
      meta: { spikeCount: 1 },
    });

    const certs = await listModuleRecordsServer('cert-domain-tracker');
    expect(certs.items.some((c) => c.hostname === 'expiring-unit.example.com')).toBe(true);

    // Run daily alert scan and confirm outbox picks up TLS expiry, DNS change & upcoming network change
    await executeSql('delete from notifications_outbox');
    const scanRes = await runDailyAlertScanAndDigest();
    expect(scanRes.alertsFound).toBeGreaterThanOrEqual(3);
    expect(scanRes.alerts.some((a) => a.title.includes('expiring-unit.example.com'))).toBe(true);
    expect(scanRes.alerts.some((a) => a.category.includes('Network Change'))).toBe(true);
  });
});
