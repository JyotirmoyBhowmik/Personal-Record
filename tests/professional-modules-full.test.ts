import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import {
  buildGstInvoiceFromTimeEntries,
  buildRiskMatrix,
  buildRiskPayloadFromConfigReview,
  cidrsOverlap,
  compileWorkJournalReviewPack,
  computeCertificationSummary,
  computeFinopsRunRateForecast,
  computeProjectBillingSummary,
  detectSubnetOverlaps,
  exportBusinessExpensesAccountantCsv,
  exportIpamToCsv,
  exportIpamToMarkdown,
  exportRisksToCsv,
  exportRisksToPdfBytes,
  findFreeIpsInSubnet,
  findFreeSubnetsInSupernet,
  isCidrWithinSupernet,
  isIpWithinCidr,
  parseCidr,
  parseFinopsCostExport,
  parseMermaidDiagram,
  redactSensitiveTextForAi,
  sanitizeMermaidSource,
  summarizeBusinessExpenses,
} from '../src/lib/engines/professionalModulesEngine';
import { aggregateReminders, ensureBuiltinReminderSourcesRegistered } from '../src/lib/reminder-sources';
import { isSensitiveModuleSlug, resolveCanonicalModuleId } from '../src/lib/sensitive-modules';

describe('Professional Modules — Pure Domain Engines', () => {
  it('validates IPv4 CIDR, detects overlaps, finds free subnets & host IPs, and exports CSV/Markdown safely', () => {
    const parsed = parseCidr('10.10.20.15/24');
    expect(parsed?.normalizedCidr).toBe('10.10.20.0/24');
    expect(parsed?.usableHosts).toBe(254);
    expect(parsed?.firstHostIp).toBe('10.10.20.1');
    expect(parsed?.lastHostIp).toBe('10.10.20.254');
    expect(parseCidr('999.1.1.0/24')).toBeNull();
    expect(parseCidr('10.0.0.0/33')).toBeNull();

    expect(cidrsOverlap('10.10.0.0/23', '10.10.1.0/24')).toBe(true);
    expect(cidrsOverlap('10.10.0.0/24', '10.10.1.0/24')).toBe(false);
    expect(isCidrWithinSupernet('10.10.20.0/24', '10.10.0.0/16')).toBe(true);
    expect(isCidrWithinSupernet('10.20.0.0/24', '10.10.0.0/16')).toBe(false);
    expect(isIpWithinCidr('10.10.20.42', '10.10.20.0/24')).toBe(true);

    const overlaps = detectSubnetOverlaps([
      { id: '1', subnetName: 'Core', cidrBlock: '10.10.0.0/23' },
      { id: '2', subnetName: 'Overlap', cidrBlock: '10.10.1.0/24' },
      { id: '3', subnetName: 'Clean', cidrBlock: '10.10.5.0/24' },
    ]);
    expect(overlaps).toHaveLength(1);

    const freeSlots = findFreeSubnetsInSupernet('10.10.0.0/22', ['10.10.0.0/24', '10.10.2.0/24'], 24, 10);
    expect(freeSlots.map((s) => s.cidr)).toEqual(['10.10.1.0/24', '10.10.3.0/24']);

    const freeIps = findFreeIpsInSubnet('10.10.20.0/28', ['10.10.20.2'], {
      gatewayIp: '10.10.20.1',
      dhcpStartIp: '10.10.20.5',
      dhcpEndIp: '10.10.20.10',
      limit: 10,
    });
    expect(freeIps).toContain('10.10.20.3');
    expect(freeIps).toContain('10.10.20.4');
    expect(freeIps).not.toContain('10.10.20.1');
    expect(freeIps).not.toContain('10.10.20.2');
    expect(freeIps).not.toContain('10.10.20.7');

    const csv = exportIpamToCsv({
      sites: [{ name: '=CMD()Site', code: 'S1' }],
      supernets: [{ name: 'Core', cidrBlock: '10.10.0.0/16' }],
      vlans: [{ vlanId: 10, name: 'MGMT' }],
      subnets: [{ subnetName: 'MGMT-NET', cidrBlock: '10.10.10.0/24', gatewayIp: '10.10.10.1' }],
      allocations: [{ ipAddress: '10.10.10.5', hostname: 'fw-01' }],
    });
    expect(csv).toContain("'=CMD()Site");
    const md = exportIpamToMarkdown({
      sites: [{ name: 'Mumbai DC', code: 'BOM' }],
      supernets: [{ name: 'Core', cidrBlock: '10.10.0.0/16' }],
      vlans: [{ vlanId: 10, name: 'MGMT' }],
      subnets: [{ subnetName: 'MGMT-NET', cidrBlock: '10.10.10.0/24' }],
      allocations: [{ ipAddress: '10.10.10.5', hostname: 'fw-01' }],
    });
    expect(md).toContain('# IPAM & VLAN Plan Export');
    expect(md).toContain('`10.10.10.0/24`');
  });

  it('builds 5x5 risk matrix, promotes Config Analyzer findings, and exports CSV + real PDF bytes', () => {
    const sample = [
      {
        id: 'r1',
        title: 'Any-to-Any SSH Allowed',
        likelihood: 5,
        impact: 4,
        riskScore: 20,
        severity: 'critical',
        status: 'open',
        controlCodes: ['A.8.20', 'CIS 12'],
      },
      {
        id: 'r2',
        title: 'Closed Low Risk',
        likelihood: 1,
        impact: 2,
        riskScore: 2,
        severity: 'low',
        status: 'closed',
      },
    ];
    const matrix = buildRiskMatrix(sample);
    expect(matrix).toHaveLength(5);
    // Row 0 is likelihood=5, col 3 is impact=4
    expect(matrix[0][3].items).toHaveLength(1);
    expect(matrix[0][3].severity).toBe('critical');

    const promoted = buildRiskPayloadFromConfigReview({
      reviewId: 'rev-1',
      reviewTitle: 'Edge FW Audit',
      vendorOrFormat: 'paloalto',
      findingTitle: 'Permissive 0.0.0.0/0 rule',
      findingSeverity: 'high',
      findingDetail: 'Rule 4 allows any to port 22.',
    });
    expect(promoted.sourceModule).toBe('config-analyzer');
    expect(promoted.riskScore).toBe(16);
    expect(promoted.controlCodes).toContain('A.8.20');

    const csv = exportRisksToCsv(sample);
    expect(csv).toContain('Any-to-Any SSH Allowed');
    const pdfBytes = exportRisksToPdfBytes(sample);
    const pdfHeader = new TextDecoder().decode(pdfBytes.slice(0, 8));
    expect(pdfHeader).toBe('%PDF-1.4');
  });

  it('strictly sanitises Mermaid diagrams and lays out flowcharts and sequence diagrams safely', () => {
    const dirty = `
      %%{init: {'theme': 'dark'}}%%
      flowchart LR
        A[<b>Client</b>] --> B[API]
        click A "javascript:alert(1)" "xss"
        B --> C[(Postgres)]
        <script>alert(1)</script>
    `;
    const { clean, warnings } = sanitizeMermaidSource(dirty);
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<b>');
    expect(warnings.length).toBeGreaterThanOrEqual(2);

    const parsedFlow = parseMermaidDiagram(dirty);
    expect(parsedFlow.kind).toBe('flowchart');
    if (parsedFlow.kind === 'flowchart') {
      expect(parsedFlow.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['A', 'B', 'C']));
      expect(parsedFlow.edges).toHaveLength(2);
    }

    const parsedSeq = parseMermaidDiagram(`
      sequenceDiagram
        participant U as User
        participant S as Server
        U->>S: Login
        S-->>U: Session Cookie
    `);
    expect(parsedSeq.kind).toBe('sequence');
    if (parsedSeq.kind === 'sequence') {
      expect(parsedSeq.participants).toHaveLength(2);
      expect(parsedSeq.messages).toHaveLength(2);
    }
  });

  it('computes certification CPE completion, redacts secrets before AI, and compiles Work Journal review pack', () => {
    const certSummary = computeCertificationSummary(
      {
        id: 'c1',
        name: 'CISSP',
        issuer: 'ISC2',
        expiryDate: '2026-12-30',
        requiredCpeCredits: 40,
        renewalCostInr: 12000,
      },
      [
        { certificationId: 'c1', cpeCredits: 15, status: 'verified' },
        { certificationId: 'c1', cpeCredits: 5, status: 'planned' },
      ],
      new Date('2026-12-11T00:00:00Z'),
    );
    expect(certSummary.earnedVerifiedCredits).toBe(15);
    expect(certSummary.remainingCredits).toBe(25);
    expect(certSummary.computedStatus).toBe('expiring_soon');

    const fakeAwsKey = ['AKIA', '1234567890', 'ABCDEF'].join('');
    const { redacted, redactionCount } = redactSensitiveTextForAi(
      `Fixed VPN at 10.20.30.40 for alice@example.com with key ${fakeAwsKey} and PAN ABCDE1234F`,
    );
    expect(redactionCount).toBeGreaterThanOrEqual(4);
    expect(redacted).not.toContain('alice@example.com');
    expect(redacted).not.toContain('10.20.30.40');
    expect(redacted).not.toContain(fakeAwsKey);
    expect(redacted).not.toContain('ABCDE1234F');

    const pack = compileWorkJournalReviewPack(
      [
        {
          id: 'j1',
          entryDate: '2026-11-15',
          entryKind: 'win',
          title: 'Zero-downtime Neon migration',
          body: 'Cut over primary database.',
          outcomes: 'Zero customer impact',
          metrics: 'P95 latency -38%',
          projectName: 'Core Platform',
          tags: ['db', 'reliability'],
        },
      ],
      '2026-11-01',
      '2026-12-31',
    );
    expect(pack.entryCount).toBe(1);
    expect(pack.winsCount).toBe(1);
    expect(pack.markdown).toContain('Zero-downtime Neon migration');
    expect(pack.markdown).toContain('P95 latency -38%');
  });

  it('computes project billable summaries, GST invoice splits, business expense FY summaries, and FinOps run-rate forecast', () => {
    const billing = computeProjectBillingSummary(2000, [
      { id: 't1', description: 'Design', startedAt: '2026-12-01', durationMinutes: 90, billable: true },
      { id: 't2', description: 'Internal', startedAt: '2026-12-02', durationMinutes: 60, billable: false },
      { id: 't3', description: 'Prior', startedAt: '2026-11-10', durationMinutes: 60, billable: true, status: 'invoiced' },
    ]);
    expect(billing.unbilledHours).toBe(1.5);
    expect(billing.unbilledAmountInr).toBe(3000);
    expect(billing.invoicedAmountInr).toBe(2000);

    const inv = buildGstInvoiceFromTimeEntries({
      projectName: 'Security Audit',
      projectHourlyRateInr: 2000,
      gstRatePct: 18,
      hsnSacCode: '998314',
      client: { id: null, clientName: 'Acme Corp', stateCode: '29' },
      entries: [{ id: 't1', description: 'Audit', startedAt: '2026-12-01', durationMinutes: 120, billable: true }],
      sellerName: 'Consultant',
      sellerStateCode: '27',
      dueDays: 15,
    });
    expect(inv.supplyType).toBe('inter_state');
    expect(inv.taxableSubtotal).toBe(4000);
    expect(inv.igstAmount).toBe(720);
    expect(inv.totalAmount).toBe(4720);

    const expSummary = summarizeBusinessExpenses([
      {
        id: 'e1',
        vendor: 'AWS India',
        category: 'Software & Cloud',
        expenseDate: '2026-05-10',
        amountInr: 11800,
        gstAmountInr: 1800,
        itcEligible: true,
        paymentMode: 'card',
        reimbursable: false,
        status: 'recorded',
      },
    ]);
    expect(expSummary.eligibleItcInr).toBe(1800);
    expect(expSummary.annual[0]?.fy).toBe('FY 2026-27');
    const expCsv = exportBusinessExpensesAccountantCsv([
      {
        id: 'e1',
        vendor: '=AWS',
        category: 'Cloud',
        expenseDate: '2026-05-10',
        amountInr: 11800,
        gstAmountInr: 1800,
        itcEligible: true,
        paymentMode: 'card',
        reimbursable: false,
        status: 'recorded',
      },
    ]);
    expect(expCsv).toContain("'=AWS");

    const parsedCsv = parseFinopsCostExport('csv', 'service,cost\nEC2,300\nRDS,150');
    expect(parsedCsv.totalUsd).toBe(450);
    expect(parsedCsv.rowCount).toBe(2);

    const parsedJson = parseFinopsCostExport('json', JSON.stringify([{ service: 'CloudRun', amount_usd: 120.5 }]));
    expect(parsedJson.totalUsd).toBe(120.5);

    const forecast = computeFinopsRunRateForecast({
      actualSpendUsd: 450,
      monthlyLimitUsd: 1000,
      alertThresholdPct: 80,
      dayOfMonth: 15,
      daysInMonth: 30,
    });
    expect(forecast.dailyRunRateUsd).toBe(30);
    expect(forecast.forecastSpendUsd).toBe(900);
    expect(forecast.status).toBe('warning');
  });
});

describe('Professional Modules — Database Migration 0041, FTS, Sensitivity & Reminders', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
    ensureBuiltinReminderSourcesRegistered();
  });

  it('applies migration 0041 with rollback block and seeds ISO 27001 Annex A & CIS Controls v8', async () => {
    const sqlPath = path.join(process.cwd(), 'db', 'migrations', '0041_professional_modules_full.sql');
    const sqlText = await fs.readFile(sqlPath, 'utf8');
    expect(sqlText).toContain('-- ROLLBACK');

    const refRes = await executeSql<{ framework: string; cnt: string }>(
      `select framework, count(*)::text as cnt from compliance_reference_controls group by framework order by framework`,
    );
    const byFw = Object.fromEntries(refRes.rows.map((r) => [r.framework, Number(r.cnt)]));
    expect(byFw['ISO 27001:2022 Annex A']).toBeGreaterThanOrEqual(20);
    expect(byFw['CIS Controls v8']).toBe(18);
  });

  it('enforces Level 2 sensitivity mappings for IPAM, Risk, and Business Expenses sub-slugs', () => {
    expect(resolveCanonicalModuleId('ipam-sites')).toBe('ipam-vlan');
    expect(resolveCanonicalModuleId('ipam-supernets')).toBe('ipam-vlan');
    expect(resolveCanonicalModuleId('compliance-reference-controls')).toBe('risk-compliance');
    expect(resolveCanonicalModuleId('project-time-entries')).toBe('clients-projects');
    expect(isSensitiveModuleSlug('ipam-sites')).toBe(true);
    expect(isSensitiveModuleSlug('compliance-reference-controls')).toBe(true);
    expect(isSensitiveModuleSlug('business-expenses')).toBe(true);
    expect(isSensitiveModuleSlug('knowledge-base')).toBe(false);
  });

  it('indexes kb_articles with Postgres tsvector and persists kb_article_versions snapshots', async () => {
    const inserted = await executeSql<{ id: string }>(
      `insert into kb_articles (title, category, template_kind, body_markdown, tags)
       values ('BGP EVPN Spine Leaf HLD', 'Networking', 'hld', 'Multi-tenant VXLAN EVPN fabric design with Anycast gateway.', array['bgp','evpn'])
       returning id::text`,
    );
    const articleId = inserted.rows[0].id;

    const searchRes = await executeSql<{ id: string; rank: number }>(
      `select id::text, ts_rank(search_vector, websearch_to_tsquery('english', $1)) as rank
       from kb_articles
       where search_vector @@ websearch_to_tsquery('english', $1)`,
      ['VXLAN EVPN'],
    );
    expect(searchRes.rows.some((r) => r.id === articleId)).toBe(true);

    await executeSql(
      `insert into kb_article_versions (article_id, version_number, title, body_markdown, change_summary)
       values ($1::uuid, 1, 'BGP EVPN Spine Leaf HLD', 'Initial v1 body', 'Baseline snapshot')`,
      [articleId],
    );
    const verRes = await executeSql<{ cnt: string }>(
      `select count(*)::text as cnt from kb_article_versions where article_id = $1::uuid`,
      [articleId],
    );
    expect(Number(verRes.rows[0].cnt)).toBe(1);

    await executeSql(`delete from kb_articles where id = $1::uuid`, [articleId]);
  });

  it('surfaces Risk overdue, Certification renewals, and FinOps budget alerts in Reminder Engine', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const in10Days = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);

    const riskRow = await executeSql<{ id: string }>(
      `insert into risk_register_items (title, likelihood, impact, risk_score, review_due_date, status)
       values ('Overdue Firewall Audit Finding', 4, 4, 16, $1::date, 'open') returning id::text`,
      [yesterday],
    );
    const certRow = await executeSql<{ id: string }>(
      `insert into certifications_held (name, issuer, expiry_date, required_cpe_credits, renewal_cost_inr)
       values ('CKS', 'CNCF', $1::date, 30, 25000) returning id::text`,
      [in10Days],
    );
    const finopsRow = await executeSql<{ id: string }>(
      `insert into finops_budgets (budget_name, provider, monthly_limit_usd, current_spend_usd, forecast_spend_usd, alert_threshold_pct, status)
       values ('Prod AWS Core', 'aws', 1000, 880, 1250, 80, 'breached') returning id::text`,
    );

    const agg = await aggregateReminders({
      from: today,
      to: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
      includeOverdue: true,
      level2Unlocked: true,
      pageSize: 200,
    });

    expect(agg.items.some((i) => i.sourceId === 'risk-overdue' && i.recordId === riskRow.rows[0].id)).toBe(true);
    expect(agg.items.some((i) => i.sourceId === 'cert-renewals' && i.recordId === certRow.rows[0].id)).toBe(true);
    expect(agg.items.some((i) => i.sourceId === 'finops-budgets' && i.recordId === finopsRow.rows[0].id)).toBe(true);

    await executeSql(`delete from risk_register_items where id = $1::uuid`, [riskRow.rows[0].id]);
    await executeSql(`delete from certifications_held where id = $1::uuid`, [certRow.rows[0].id]);
    await executeSql(`delete from finops_budgets where id = $1::uuid`, [finopsRow.rows[0].id]);
  });
});
