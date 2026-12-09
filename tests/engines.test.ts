import { describe, expect, it } from 'vitest';
import { calculateHraExemption, calculateIndiaTax, type TaxInput } from '../src/lib/engines/taxEngine';
import { auditFirewallConfig } from '../src/lib/engines/firewallParser';
import { scanForSecrets, shannonEntropy } from '../src/lib/engines/secretsScanner';
import { parseSubscriptionMessage } from '../src/lib/engines/subscriptionParser';
import { isPrivateOrReservedIp } from '../api/_lib/security';

describe('India Tax & TDS Engine', () => {
  const base: TaxInput = {
    basicSalary: 600_000,
    hraReceived: 240_000,
    specialAllowance: 360_000,
    bonusAndOther: 0,
    rentPaidAnnual: 240_000,
    isMetroCity: true,
    employerNps80CCD2: 0,
    section80C: 150_000,
    section80D: 25_000,
    section80CCD1B: 50_000,
    homeLoanInterest24b: 0,
    otherDeductions: 0,
    tdsAlreadyPaid: 0,
    monthsRemaining: 12,
  };

  it('applies full Section 87A rebate under New Regime up to ₹12L taxable income', () => {
    const res = calculateIndiaTax(base); // Gross 12L - 75k std ded = 11.25L taxable
    expect(res.newRegime.taxableIncome).toBe(1_125_000);
    expect(res.newRegime.totalTax).toBe(0);
    expect(res.recommended).toBe('new');
  });

  it('computes HRA exemption accurately for metro vs non-metro cities', () => {
    // Basic 6L, HRA 3.5L, Rent 3.6L -> rent-10% = 3L; metro 50% = 3L; non-metro 40% = 2.4L
    expect(calculateHraExemption(600_000, 350_000, 360_000, true)).toBe(300_000);
    expect(calculateHraExemption(600_000, 350_000, 360_000, false)).toBe(240_000);
  });

  it('compares high-income Old vs New regime with deductions and cess', () => {
    const highIncome = calculateIndiaTax({
      ...base,
      basicSalary: 1_500_000,
      hraReceived: 600_000,
      specialAllowance: 900_000,
      rentPaidAnnual: 600_000,
      homeLoanInterest24b: 200_000,
    });
    expect(highIncome.newRegime.totalTax).toBeGreaterThan(0);
    expect(highIncome.oldRegime.totalTax).toBeGreaterThan(0);
    expect(highIncome.oldRegime.hraExemption).toBe(450_000);
    expect(highIncome.annualSavings).toBe(
      Math.abs(highIncome.newRegime.totalTax - highIncome.oldRegime.totalTax),
    );
  });
});

describe('Firewall Rule Reviewer Parser', () => {
  it('flags overly permissive SSH and shadowed rules in Azure NSG JSON', () => {
    const nsg = JSON.stringify({
      properties: {
        securityRules: [
          {
            name: 'Allow-Any-All',
            properties: {
              priority: 100,
              direction: 'Inbound',
              access: 'Allow',
              protocol: '*',
              sourceAddressPrefix: '0.0.0.0/0',
              destinationAddressPrefix: '*',
              destinationPortRange: '*',
            },
          },
          {
            name: 'Deny-SSH-Shadowed',
            properties: {
              priority: 200,
              direction: 'Inbound',
              access: 'Deny',
              protocol: 'Tcp',
              sourceAddressPrefix: '0.0.0.0/0',
              destinationAddressPrefix: '10.0.0.5',
              destinationPortRange: '22',
            },
          },
        ],
      },
    });
    const res = auditFirewallConfig(nsg, 'auto');
    expect(res.detectedFormat).toBe('azure-nsg');
    expect(res.rules).toHaveLength(2);
    expect(res.findings.some((f) => f.category === 'Overly Permissive' && f.severity === 'Critical')).toBe(true);
    expect(res.findings.some((f) => f.category === 'Shadowed Rule' && f.ruleName === 'Deny-SSH-Shadowed')).toBe(true);
  });

  it('parses Fortinet FortiGate CLI and flags RDP + disabled rules', () => {
    const cli = `
config firewall policy
  edit 1
    set name "Expose-RDP"
    set srcaddr "all"
    set dstaddr "10.1.1.10"
    set action accept
    set service "RDP"
  next
  edit 2
    set name "Old-Disabled"
    set srcaddr "all"
    set dstaddr "all"
    set action accept
    set status disable
    set service "ALL"
  next
end`;
    const res = auditFirewallConfig(cli, 'auto');
    expect(res.detectedFormat).toBe('fortinet');
    expect(res.findings.some((f) => f.ruleName === 'Expose-RDP' && f.severity === 'Critical')).toBe(true);
    expect(res.findings.some((f) => f.ruleName === 'Old-Disabled' && f.category === 'Unused / Disabled')).toBe(true);
  });

  it('parses AWS Security Group JSON exposing PostgreSQL to 0.0.0.0/0', () => {
    const sg = JSON.stringify({
      SecurityGroups: [
        {
          GroupName: 'db-prod',
          IpPermissions: [
            { IpProtocol: 'tcp', FromPort: 5432, ToPort: 5432, IpRanges: [{ CidrIp: '0.0.0.0/0' }] },
          ],
        },
      ],
    });
    const res = auditFirewallConfig(sg);
    expect(res.detectedFormat).toBe('aws-sg');
    expect(res.summary.critical).toBe(1);
  });
});

describe('Secrets & Credential Scanner', () => {
  it('detects synthetic AWS keys, DB URLs, and PEM blocks while redacting output', () => {
    const sample = [
      'AWS_KEY=' + ['AKIA', 'IOSFODNN7EXAMPLE'].join(''),
      'DB=postgres://admin:SuperSecretPass99!@db.internal:5432/prod',
      '-----BEGIN ' + 'PRIVATE KEY-----',
      'api_secret = "xK9#mP2vQ8nL5zR1wT4yB7cF0hJ3"',
    ].join('\n');

    const findings = scanForSecrets(sample);
    expect(findings.length).toBeGreaterThanOrEqual(4);
    expect(findings.some((f) => f.type === 'AWS Access Key ID')).toBe(true);
    expect(findings.some((f) => f.type === 'Database Connection String with Credentials')).toBe(true);
    expect(findings.some((f) => f.type === 'Private Key Block (PEM)')).toBe(true);
    expect(findings.every((f) => !f.redactedMatch.includes('SuperSecretPass99!'))).toBe(true);
  });

  it('returns zero findings for normal non-secret code and computes entropy', () => {
    expect(scanForSecrets('const greeting = "Hello India";\nconst port = 3000;')).toHaveLength(0);
    expect(shannonEntropy('aaaaaaaaaa')).toBe(0);
    expect(shannonEntropy('aB3$xK9!mP2@qR7#')).toBeGreaterThan(3.5);
  });
});

describe('Subscription SMS Parser & SSRF Guard', () => {
  it('parses Indian UPI AutoPay SMS alerts', () => {
    const parsed = parseSubscriptionMessage(
      'Rs. 649.00 debited via UPI AutoPay mandate towards Netflix India on 2026-12-09. Monthly plan.',
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.amount).toBe(649);
    expect(parsed?.cycle).toBe('Monthly');
    expect(parsed?.paymentMethod).toBe('UPI AutoPay');
  });

  it('blocks loopback, RFC1918 private, and cloud metadata IPs while allowing public IPs', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.20.30.40')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('1.1.1.1')).toBe(false);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
  });
});
