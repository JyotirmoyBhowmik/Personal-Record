import dagre from 'dagre';

// =============================================================================
// Shared Sanitization & CSV / Simple PDF Utilities
// =============================================================================

export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const needsFormulaGuard = /^[=+\-@\t\r]/.test(raw);
  const safe = needsFormulaGuard ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvDocument(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(sanitizeCsvCell).join(','));
  }
  return lines.join('\n');
}

function escapePdfText(input: string): string {
  return input
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Generates a standards-compliant, zero-dependency PDF 1.4 document (multi-page)
 * using built-in Helvetica & Helvetica-Bold fonts. Works offline and inside sandboxed iframes
 * without requiring window.open().
 */
export function generateSimplePdfBytes(title: string, subtitle: string, lines: string[]): Uint8Array {
  const pageWidth = 595;
  const pageHeight = 842;
  const marginX = 42;
  const maxCharsPerLine = 92;

  const wrapped: string[] = [];
  for (const rawLine of lines) {
    const clean = rawLine.replace(/\r?\n/g, ' ').trim();
    if (!clean) {
      wrapped.push('');
      continue;
    }
    if (clean.length <= maxCharsPerLine) {
      wrapped.push(clean);
    } else {
      let rest = clean;
      while (rest.length > maxCharsPerLine) {
        let cut = rest.lastIndexOf(' ', maxCharsPerLine);
        if (cut < 30) cut = maxCharsPerLine;
        wrapped.push(rest.slice(0, cut));
        rest = rest.slice(cut).trim();
      }
      if (rest) wrapped.push(rest);
    }
  }

  const linesPerPage = 48;
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(1, wrapped.length); i += linesPerPage) {
    pages.push(wrapped.slice(i, i + linesPerPage));
  }

  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font Regular, 4: Font Bold
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj');
  const pageObjIds: number[] = [];
  const baseObjId = 5;
  for (let p = 0; p < pages.length; p++) {
    pageObjIds.push(baseObjId + p * 2);
  }
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj`,
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj');

  for (let p = 0; p < pages.length; p++) {
    const pageObjId = baseObjId + p * 2;
    const contentObjId = pageObjId + 1;
    const streamLines: string[] = [];
    streamLines.push('BT');
    streamLines.push(`/F2 14 Tf ${marginX} ${pageHeight - 44} Td (${escapePdfText(title)}) Tj`);
    streamLines.push(`/F1 9 Tf 0 -16 Td (${escapePdfText(`${subtitle}  |  Page ${p + 1} of ${pages.length}`)}) Tj`);
    streamLines.push('/F1 9 Tf 0 -22 Td');
    for (const line of pages[p]) {
      const isHeading = line.startsWith('## ');
      if (isHeading) {
        streamLines.push(`/F2 10 Tf (${escapePdfText(line.slice(3))}) Tj /F1 9 Tf 0 -14 Td`);
      } else {
        streamLines.push(`(${escapePdfText(line)}) Tj 0 -14 Td`);
      }
    }
    streamLines.push('ET');
    const stream = streamLines.join('\n');
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj`,
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj`,
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += `${obj}\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return new TextEncoder().encode(pdf);
}

// =============================================================================
// 1. IPAM & VLAN PLANNER ENGINE
// =============================================================================

export interface ParsedCidr {
  cidr: string;
  normalizedCidr: string;
  networkInt: number;
  broadcastInt: number;
  prefix: number;
  maskString: string;
  networkIp: string;
  broadcastIp: string;
  firstHostIp: string;
  lastHostIp: string;
  totalAddresses: number;
  usableHosts: number;
}

export function parseIpv4ToInt(ip: string): number | null {
  const trimmed = ip.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) return null;
    result = ((result << 8) | num) >>> 0;
  }
  return result >>> 0;
}

export function intToIpv4(num: number): string {
  const n = num >>> 0;
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

export function parseCidr(cidrInput: string): ParsedCidr | null {
  const trimmed = cidrInput.trim();
  const slashIdx = trimmed.indexOf('/');
  if (slashIdx <= 0) return null;
  const ipPart = trimmed.slice(0, slashIdx);
  const prefixPart = trimmed.slice(slashIdx + 1);
  if (!/^\d{1,2}$/.test(prefixPart)) return null;
  const prefix = Number(prefixPart);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const ipInt = parseIpv4ToInt(ipPart);
  if (ipInt === null) return null;

  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const networkInt = (ipInt & mask) >>> 0;
  const hostBits = 32 - prefix;
  const totalAddresses = Math.pow(2, hostBits);
  const broadcastInt = (networkInt + totalAddresses - 1) >>> 0;

  let firstHostInt = networkInt;
  let lastHostInt = broadcastInt;
  let usableHosts = totalAddresses;
  if (prefix <= 30) {
    firstHostInt = (networkInt + 1) >>> 0;
    lastHostInt = (broadcastInt - 1) >>> 0;
    usableHosts = Math.max(0, totalAddresses - 2);
  }

  return {
    cidr: trimmed,
    normalizedCidr: `${intToIpv4(networkInt)}/${prefix}`,
    networkInt,
    broadcastInt,
    prefix,
    maskString: intToIpv4(mask),
    networkIp: intToIpv4(networkInt),
    broadcastIp: intToIpv4(broadcastInt),
    firstHostIp: intToIpv4(firstHostInt),
    lastHostIp: intToIpv4(lastHostInt),
    totalAddresses,
    usableHosts,
  };
}

export function cidrsOverlap(cidrA: string, cidrB: string): boolean {
  const a = parseCidr(cidrA);
  const b = parseCidr(cidrB);
  if (!a || !b) return false;
  return a.networkInt <= b.broadcastInt && b.networkInt <= a.broadcastInt;
}

export function isCidrWithinSupernet(subnetCidr: string, supernetCidr: string): boolean {
  const sub = parseCidr(subnetCidr);
  const sup = parseCidr(supernetCidr);
  if (!sub || !sup) return false;
  return sub.networkInt >= sup.networkInt && sub.broadcastInt <= sup.broadcastInt;
}

export function isIpWithinCidr(ip: string, cidr: string): boolean {
  const ipInt = parseIpv4ToInt(ip);
  const parsed = parseCidr(cidr);
  if (ipInt === null || !parsed) return false;
  return ipInt >= parsed.networkInt && ipInt <= parsed.broadcastInt;
}

export interface SubnetOverlapIssue {
  subnetAId: string;
  subnetAName: string;
  cidrA: string;
  subnetBId: string;
  subnetBName: string;
  cidrB: string;
}

export function detectSubnetOverlaps(
  subnets: Array<{ id: string; subnetName: string; cidrBlock: string }>,
): SubnetOverlapIssue[] {
  const issues: SubnetOverlapIssue[] = [];
  for (let i = 0; i < subnets.length; i++) {
    for (let j = i + 1; j < subnets.length; j++) {
      if (cidrsOverlap(subnets[i].cidrBlock, subnets[j].cidrBlock)) {
        issues.push({
          subnetAId: subnets[i].id,
          subnetAName: subnets[i].subnetName,
          cidrA: subnets[i].cidrBlock,
          subnetBId: subnets[j].id,
          subnetBName: subnets[j].subnetName,
          cidrB: subnets[j].cidrBlock,
        });
      }
    }
  }
  return issues;
}

export interface FreeCidrSlot {
  cidr: string;
  firstHostIp: string;
  lastHostIp: string;
  usableHosts: number;
}

/**
 * Finds available aligned CIDR blocks of `desiredPrefix` inside `supernetCidr`
 * that do not overlap any existing `allocatedSubnets`.
 */
export function findFreeSubnetsInSupernet(
  supernetCidr: string,
  allocatedSubnets: string[],
  desiredPrefix: number,
  maxResults = 32,
): FreeCidrSlot[] {
  const sup = parseCidr(supernetCidr);
  if (!sup || desiredPrefix < sup.prefix || desiredPrefix > 32) return [];

  const allocated = allocatedSubnets
    .map(parseCidr)
    .filter((c): c is ParsedCidr => c !== null)
    .sort((a, b) => a.networkInt - b.networkInt);

  const blockSize = Math.pow(2, 32 - desiredPrefix);
  const results: FreeCidrSlot[] = [];

  for (
    let cursor = sup.networkInt;
    cursor <= sup.broadcastInt && results.length < maxResults;
    cursor += blockSize
  ) {
    const end = cursor + blockSize - 1;
    if (end > sup.broadcastInt) break;
    const conflict = allocated.some((a) => cursor <= a.broadcastInt && a.networkInt <= end);
    if (!conflict) {
      const candidate = parseCidr(`${intToIpv4(cursor)}/${desiredPrefix}`);
      if (candidate) {
        results.push({
          cidr: candidate.normalizedCidr,
          firstHostIp: candidate.firstHostIp,
          lastHostIp: candidate.lastHostIp,
          usableHosts: candidate.usableHosts,
        });
      }
    }
  }
  return results;
}

/**
 * Finds free host IPs inside a given subnet, skipping gateway, existing allocations,
 * and optional DHCP pool bounds.
 */
export function findFreeIpsInSubnet(
  subnetCidr: string,
  allocatedIps: string[],
  options?: { gatewayIp?: string | null; dhcpStartIp?: string | null; dhcpEndIp?: string | null; limit?: number },
): string[] {
  const parsed = parseCidr(subnetCidr);
  if (!parsed) return [];

  const usedSet = new Set<number>();
  for (const ip of allocatedIps) {
    const n = parseIpv4ToInt(ip);
    if (n !== null) usedSet.add(n);
  }
  if (options?.gatewayIp) {
    const gw = parseIpv4ToInt(options.gatewayIp);
    if (gw !== null) usedSet.add(gw);
  }
  const dhcpStart = options?.dhcpStartIp ? parseIpv4ToInt(options.dhcpStartIp) : null;
  const dhcpEnd = options?.dhcpEndIp ? parseIpv4ToInt(options.dhcpEndIp) : null;

  const startHost = parsed.prefix <= 30 ? parsed.networkInt + 1 : parsed.networkInt;
  const endHost = parsed.prefix <= 30 ? parsed.broadcastInt - 1 : parsed.broadcastInt;
  const limit = options?.limit ?? 24;

  const free: string[] = [];
  for (let ip = startHost; ip <= endHost && free.length < limit; ip++) {
    if (usedSet.has(ip)) continue;
    if (dhcpStart !== null && dhcpEnd !== null && ip >= dhcpStart && ip <= dhcpEnd) continue;
    free.push(intToIpv4(ip));
  }
  return free;
}

export interface IpamExportPayload {
  sites: Array<{ name: string; code?: string; location?: string | null; status?: string }>;
  supernets: Array<{ name: string; cidrBlock: string; description?: string | null }>;
  vlans: Array<{ vlanId: number; name: string; site?: string; purpose?: string | null; status?: string }>;
  subnets: Array<{
    subnetName: string;
    cidrBlock: string;
    gatewayIp?: string | null;
    dhcpStartIp?: string | null;
    dhcpEndIp?: string | null;
    dhcpRange?: string | null;
    environment?: string;
  }>;
  allocations: Array<{
    ipAddress: string;
    hostname: string;
    macAddress?: string | null;
    assignmentType?: string;
    deviceSource?: string;
    status?: string;
  }>;
}

export function exportIpamToCsv(data: IpamExportPayload): string {
  const headers = ['Section', 'Name / Hostname', 'CIDR / IP / VLAN ID', 'Detail / MAC / Gateway', 'Pool / Purpose', 'Status'];
  const rows: Array<Array<unknown>> = [];
  for (const s of data.sites) {
    rows.push(['Site', s.name, s.code || '', s.location || '', '', s.status || 'active']);
  }
  for (const sp of data.supernets) {
    rows.push(['Supernet', sp.name, sp.cidrBlock, sp.description || '', '', 'active']);
  }
  for (const v of data.vlans) {
    rows.push(['VLAN', v.name, `VLAN ${v.vlanId}`, v.site || '', v.purpose || '', v.status || 'active']);
  }
  for (const sn of data.subnets) {
    const dhcp = sn.dhcpStartIp && sn.dhcpEndIp ? `${sn.dhcpStartIp}-${sn.dhcpEndIp}` : sn.dhcpRange || '';
    rows.push(['Subnet', sn.subnetName, sn.cidrBlock, sn.gatewayIp || '', dhcp, sn.environment || '']);
  }
  for (const a of data.allocations) {
    rows.push(['IP Allocation', a.hostname, a.ipAddress, a.macAddress || '', a.deviceSource || a.assignmentType || 'static', a.status || 'assigned']);
  }
  return buildCsvDocument(headers, rows);
}

export function exportIpamToMarkdown(data: IpamExportPayload): string {
  const lines: string[] = ['# IPAM & VLAN Plan Export', ''];

  lines.push('## Sites');
  lines.push('| Code | Name | Location | Status |');
  lines.push('| --- | --- | --- | --- |');
  for (const s of data.sites) {
    lines.push(`| ${s.code || '—'} | ${s.name} | ${s.location || '—'} | ${s.status || 'active'} |`);
  }
  lines.push('');

  lines.push('## Supernets');
  lines.push('| Name | CIDR | Description |');
  lines.push('| --- | --- | --- |');
  for (const sp of data.supernets) {
    lines.push(`| ${sp.name} | \`${sp.cidrBlock}\` | ${sp.description || '—'} |`);
  }
  lines.push('');

  lines.push('## VLANs');
  lines.push('| VLAN ID | Name | Site | Purpose | Status |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const v of data.vlans) {
    lines.push(`| ${v.vlanId} | ${v.name} | ${v.site || '—'} | ${v.purpose || '—'} | ${v.status || 'active'} |`);
  }
  lines.push('');

  lines.push('## Subnets');
  lines.push('| Subnet | CIDR | Gateway | DHCP Range | Environment |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const sn of data.subnets) {
    const dhcp = sn.dhcpStartIp && sn.dhcpEndIp ? `${sn.dhcpStartIp} - ${sn.dhcpEndIp}` : sn.dhcpRange || '—';
    lines.push(`| ${sn.subnetName} | \`${sn.cidrBlock}\` | ${sn.gatewayIp || '—'} | ${dhcp} | ${sn.environment || '—'} |`);
  }
  lines.push('');

  lines.push('## IP Allocations');
  lines.push('| IP Address | Hostname | MAC | Source | Type | Status |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const a of data.allocations) {
    lines.push(
      `| \`${a.ipAddress}\` | ${a.hostname} | ${a.macAddress || '—'} | ${a.deviceSource || 'manual'} | ${a.assignmentType || 'static'} | ${a.status || 'assigned'} |`,
    );
  }
  return lines.join('\n');
}

// =============================================================================
// 2. RISK & COMPLIANCE ENGINE
// =============================================================================

export type RiskSeverity = 'low' | 'medium' | 'high' | 'critical';

export function deriveSeverityFromScore(score: number): RiskSeverity {
  if (score >= 20) return 'critical';
  if (score >= 12) return 'high';
  if (score >= 6) return 'medium';
  return 'low';
}

export interface RiskRegisterEntry {
  id: string;
  title: string;
  description?: string | null;
  category?: string;
  severity?: string;
  likelihood: number;
  impact: number;
  riskScore: number;
  owner?: string | null;
  reviewDueDate?: string | null;
  status: string;
  evidenceLink?: string | null;
  mitigationPlan?: string | null;
  controlCodes?: string[];
  sourceModule?: string;
  sourceRecordId?: string | null;
}

export interface RiskMatrixCell {
  likelihood: number;
  impact: number;
  score: number;
  severity: RiskSeverity;
  items: RiskRegisterEntry[];
}

export function buildRiskMatrix(items: RiskRegisterEntry[]): RiskMatrixCell[][] {
  const openItems = items.filter((r) => r.status !== 'closed');
  const rows: RiskMatrixCell[][] = [];
  for (let likelihood = 5; likelihood >= 1; likelihood--) {
    const row: RiskMatrixCell[] = [];
    for (let impact = 1; impact <= 5; impact++) {
      const score = likelihood * impact;
      row.push({
        likelihood,
        impact,
        score,
        severity: deriveSeverityFromScore(score),
        items: openItems.filter(
          (r) => Math.round(Number(r.likelihood)) === likelihood && Math.round(Number(r.impact)) === impact,
        ),
      });
    }
    rows.push(row);
  }
  return rows;
}

export function buildRiskPayloadFromConfigReview(params: {
  reviewId: string;
  reviewTitle: string;
  vendorOrFormat?: string;
  findingTitle: string;
  findingSeverity: string;
  findingDetail: string;
  remediation?: string;
  owner?: string;
}): Record<string, unknown> {
  const sev = params.findingSeverity.toLowerCase();
  const likelihood = sev === 'critical' ? 5 : sev === 'high' ? 4 : sev === 'medium' ? 3 : 2;
  const impact = sev === 'critical' ? 5 : sev === 'high' ? 4 : sev === 'medium' ? 3 : 2;
  const riskScore = likelihood * impact;
  const due = new Date();
  due.setUTCDate(due.getUTCDate() + (sev === 'critical' || sev === 'high' ? 14 : 30));

  return {
    title: `[Config Audit] ${params.findingTitle}`,
    description: `Source review: ${params.reviewTitle} (${params.vendorOrFormat || 'network config'}). ${params.findingDetail}`,
    category: 'Network Security',
    severity: deriveSeverityFromScore(riskScore),
    likelihood,
    impact,
    riskScore,
    owner: params.owner || 'Security Engineering',
    mitigationPlan: params.remediation || 'Apply least-privilege rule tightening and re-run Config Analyzer verification.',
    evidenceLink: `/professional/network-security/config-analyzer?record=${params.reviewId}`,
    controlCodes: ['A.8.20', 'A.8.9', 'CIS 4', 'CIS 12'],
    sourceModule: 'config-analyzer',
    sourceRecordId: params.reviewId,
    reviewDueDate: due.toISOString().slice(0, 10),
    status: 'open',
  };
}

export function exportRisksToCsv(items: RiskRegisterEntry[]): string {
  const headers = [
    'Title',
    'Category',
    'Severity',
    'Likelihood',
    'Impact',
    'Score',
    'Owner',
    'Due Date',
    'Status',
    'Controls (ISO/CIS)',
    'Source',
    'Evidence Link',
    'Mitigation Plan',
  ];
  const rows = items.map((r) => [
    r.title,
    r.category || 'Security',
    r.severity || deriveSeverityFromScore(r.riskScore),
    r.likelihood,
    r.impact,
    r.riskScore,
    r.owner || '',
    r.reviewDueDate || '',
    r.status,
    (r.controlCodes || []).join('; '),
    r.sourceModule || 'manual',
    r.evidenceLink || '',
    r.mitigationPlan || '',
  ]);
  return buildCsvDocument(headers, rows);
}

export function exportRisksToPdfBytes(items: RiskRegisterEntry[]): Uint8Array {
  const lines: string[] = [];
  const openCount = items.filter((r) => r.status === 'open').length;
  const critHighCount = items.filter((r) => r.status === 'open' && Number(r.riskScore) >= 12).length;
  lines.push(`Summary: ${items.length} total risks | ${openCount} open | ${critHighCount} high/critical open`);
  lines.push('');
  for (const r of items) {
    lines.push(`## [${String(r.severity || deriveSeverityFromScore(r.riskScore)).toUpperCase()} - Score ${r.riskScore}] ${r.title}`);
    lines.push(
      `Status: ${r.status} | Owner: ${r.owner || 'Unassigned'} | Due: ${r.reviewDueDate || 'N/A'} | Source: ${r.sourceModule || 'manual'}`,
    );
    if (r.controlCodes && r.controlCodes.length > 0) {
      lines.push(`Mapped Controls: ${r.controlCodes.join(', ')}`);
    }
    if (r.description) {
      lines.push(`Detail: ${r.description}`);
    }
    if (r.mitigationPlan) {
      lines.push(`Mitigation: ${r.mitigationPlan}`);
    }
    lines.push('');
  }
  return generateSimplePdfBytes(
    'Risk & Compliance Register',
    `Generated ${new Date().toISOString().slice(0, 10)}`,
    lines,
  );
}

// =============================================================================
// 3. KNOWLEDGE BASE ENGINE (Templates + Strictly Sanitised Mermaid Parser)
// =============================================================================

export type KbTemplateKind = 'blank' | 'hld' | 'lld' | 'adr' | 'pir';

export const KB_TEMPLATES: Record<KbTemplateKind, { label: string; category: string; body: string }> = {
  blank: {
    label: 'Blank Note',
    category: 'General',
    body: '# Title\n\n## Summary\n\nWrite concise architecture or operational notes here.\n',
  },
  hld: {
    label: 'High-Level Design (HLD)',
    category: 'Architecture',
    body: `# High-Level Design: <System Name>

## 1. Context & Business Goals
- Problem statement and scope boundaries
- Non-functional targets (availability, RTO/RPO, security level)

## 2. System Topology
\`\`\`mermaid
flowchart LR
  User[Client / Operator] --> Edge[WAF & Reverse Proxy]
  Edge --> App[App Service]
  App --> DB[(Primary Postgres)]
  App --> Cache[Session Store]
\`\`\`

## 3. Trust Boundaries & Security Controls
- Authentication & authorization model
- Encryption in transit (TLS 1.3) and at rest

## 4. Risks & Open Questions
- List key architectural trade-offs and mitigation owners.
`,
  },
  lld: {
    label: 'Low-Level Design (LLD)',
    category: 'Engineering',
    body: `# Low-Level Design: <Component Name>

## 1. Component Sequence
\`\`\`mermaid
sequenceDiagram
  participant Client
  participant API
  participant DB
  Client->>API: POST /api/resource (CSRF + Session)
  API->>DB: Parameterized INSERT
  DB-->>API: Row UUID
  API-->>Client: 201 Created
\`\`\`

## 2. Data Model & Contracts
- Tables, indexes, validation rules, and idempotency keys

## 3. Failure Modes & Observability
- Timeouts, retry budgets, dead-letter handling, and audit logging
`,
  },
  adr: {
    label: 'Architecture Decision Record (ADR)',
    category: 'Decisions',
    body: `# ADR-001: <Decision Title>

- **Status:** Proposed / Accepted / Superseded
- **Date:** ${new Date().toISOString().slice(0, 10)}

## Context
What architectural force or constraint drove this decision?

## Decision
State the chosen option clearly and unambiguously.

## Alternatives Considered
1. Option A — Pros / Cons
2. Option B — Pros / Cons

## Consequences
Positive outcomes, operational trade-offs, and follow-up actions.
`,
  },
  pir: {
    label: 'Post-Incident Review (PIR)',
    category: 'Operations',
    body: `# Post-Incident Review: <Incident ID & Title>

- **Severity:** SEV-2
- **Duration:** Start UTC -> Resolved UTC
- **Customer / Service Impact:** Describe user-visible impact

## Timeline
- 00:00 — Detection alert triggered
- 00:12 — Root cause isolated
- 00:25 — Mitigation verified

## Root Cause & Contributing Factors
Explain the technical root cause without blame.

## Action Items
- [ ] Preventive fix (Owner, Due Date)
- [ ] Detection / alerting improvement (Owner, Due Date)
- [ ] Runbook update linked below
`,
  },
};

export interface SanitisedFlowNode {
  id: string;
  label: string;
  shape: 'rect' | 'rounded' | 'diamond' | 'circle' | 'database';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SanitisedFlowEdge {
  from: string;
  to: string;
  label?: string;
  dashed: boolean;
  points: Array<{ x: number; y: number }>;
}

export interface SanitisedSequenceMessage {
  from: string;
  to: string;
  label: string;
  dashed: boolean;
}

export type ParsedMermaidDiagram =
  | {
      kind: 'flowchart';
      direction: 'TB' | 'TD' | 'LR' | 'RL' | 'BT';
      nodes: SanitisedFlowNode[];
      edges: SanitisedFlowEdge[];
      width: number;
      height: number;
      warnings: string[];
    }
  | {
      kind: 'sequence';
      participants: Array<{ id: string; label: string }>;
      messages: SanitisedSequenceMessage[];
      width: number;
      height: number;
      warnings: string[];
    }
  | {
      kind: 'unsupported';
      reason: string;
      warnings: string[];
    };

export function sanitizeMermaidSource(raw: string): { clean: string; warnings: string[] } {
  const warnings: string[] = [];
  const filteredLines: string[] = [];

  for (const originalLine of raw.split(/\r?\n/)) {
    const line = originalLine.trim();
    if (!line || line.startsWith('%%')) {
      if (line.includes('init')) warnings.push('Stripped Mermaid init directive for safety.');
      continue;
    }
    if (/^(click|linkStyle|classDef|style)\b/i.test(line)) {
      warnings.push(`Blocked unsafe Mermaid directive: "${line.slice(0, 32)}"`);
      continue;
    }
    if (/javascript:|<script|<iframe|on\w+\s*=/i.test(line)) {
      warnings.push('Stripped potentially unsafe script/handler content from diagram.');
      continue;
    }
    // Strip any HTML tags completely
    const stripped = line.replace(/<[^>]*>/g, '');
    filteredLines.push(stripped);
  }
  return { clean: filteredLines.join('\n'), warnings };
}

function parseNodeToken(token: string): { id: string; label: string; shape: SanitisedFlowNode['shape'] } {
  const clean = token.trim();
  const dbMatch = clean.match(/^([A-Za-z0-9_-]+)\[\(([^)]+)\)\]$/);
  if (dbMatch) return { id: dbMatch[1], label: dbMatch[2].trim(), shape: 'database' };
  const circleMatch = clean.match(/^([A-Za-z0-9_-]+)\(\(([^)]+)\)\)$/);
  if (circleMatch) return { id: circleMatch[1], label: circleMatch[2].trim(), shape: 'circle' };
  const diamondMatch = clean.match(/^([A-Za-z0-9_-]+)\{([^}]+)\}$/);
  if (diamondMatch) return { id: diamondMatch[1], label: diamondMatch[2].trim(), shape: 'diamond' };
  const roundMatch = clean.match(/^([A-Za-z0-9_-]+)\(([^)]+)\)$/);
  if (roundMatch) return { id: roundMatch[1], label: roundMatch[2].trim(), shape: 'rounded' };
  const rectMatch = clean.match(/^([A-Za-z0-9_-]+)\[([^\]]+)\]$/);
  if (rectMatch) return { id: rectMatch[1], label: rectMatch[2].trim(), shape: 'rect' };
  const bare = clean.replace(/[^A-Za-z0-9_-]/g, '') || 'node';
  return { id: bare, label: bare, shape: 'rect' };
}

/**
 * Parses Mermaid `flowchart`/`graph` and `sequenceDiagram` blocks into pure,
 * layout-computed SVG geometry. Never executes HTML/JS or injects raw SVG markup.
 */
export function parseMermaidDiagram(rawSource: string): ParsedMermaidDiagram {
  const { clean, warnings } = sanitizeMermaidSource(rawSource);
  const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    return { kind: 'unsupported', reason: 'Empty diagram block.', warnings };
  }

  const header = lines[0];
  if (/^sequenceDiagram\b/i.test(header)) {
    const participantsMap = new Map<string, string>();
    const messages: SanitisedSequenceMessage[] = [];
    for (const line of lines.slice(1)) {
      const pMatch = line.match(/^(?:participant|actor)\s+([A-Za-z0-9_-]+)(?:\s+as\s+(.+))?$/i);
      if (pMatch) {
        participantsMap.set(pMatch[1], (pMatch[2] || pMatch[1]).trim());
        continue;
      }
      const mMatch = line.match(/^([A-Za-z0-9_-]+?)\s*(-->>|->>|-->|->)\s*([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (mMatch) {
        const from = mMatch[1];
        const arrow = mMatch[2];
        const to = mMatch[3];
        const label = mMatch[4].trim();
        if (!participantsMap.has(from)) participantsMap.set(from, from);
        if (!participantsMap.has(to)) participantsMap.set(to, to);
        messages.push({ from, to, label, dashed: arrow.startsWith('--') });
      }
    }
    const participants = Array.from(participantsMap.entries()).map(([id, label]) => ({ id, label }));
    const width = Math.max(420, participants.length * 160 + 40);
    const height = Math.max(160, 90 + messages.length * 46);
    return { kind: 'sequence', participants, messages, width, height, warnings };
  }

  const flowMatch = header.match(/^(?:flowchart|graph)\s+(TB|TD|LR|RL|BT)\b/i);
  if (flowMatch) {
    const direction = flowMatch[1].toUpperCase() as 'TB' | 'TD' | 'LR' | 'RL' | 'BT';
    const g = new dagre.graphlib.Graph();
    g.setGraph({ rankdir: direction === 'TD' ? 'TB' : direction, nodesep: 38, ranksep: 54, marginx: 24, marginy: 24 });
    g.setDefaultEdgeLabel(() => ({}));

    const nodeMeta = new Map<string, { id: string; label: string; shape: SanitisedFlowNode['shape'] }>();
    const rawEdges: Array<{ from: string; to: string; label?: string; dashed: boolean }> = [];

    const ensureNode = (tok: { id: string; label: string; shape: SanitisedFlowNode['shape'] }) => {
      const existing = nodeMeta.get(tok.id);
      if (!existing || (existing.label === existing.id && tok.label !== tok.id)) {
        nodeMeta.set(tok.id, tok);
      }
    };

    for (const line of lines.slice(1)) {
      const edgeMatch = line.match(
        /^(.+?)\s*(-->|-\.->|==>|---)\s*(?:\|([^|]+)\|\s*)?(.+)$/,
      );
      if (edgeMatch) {
        const left = parseNodeToken(edgeMatch[1]);
        const arrow = edgeMatch[2];
        const label = edgeMatch[3]?.trim();
        const right = parseNodeToken(edgeMatch[4]);
        ensureNode(left);
        ensureNode(right);
        rawEdges.push({ from: left.id, to: right.id, label, dashed: arrow === '-.->' });
      } else if (/^[A-Za-z0-9_-]+[\[\(\{]/.test(line)) {
        ensureNode(parseNodeToken(line));
      }
    }

    for (const n of nodeMeta.values()) {
      const width = Math.min(220, Math.max(110, n.label.length * 7.2 + 28));
      const height = n.shape === 'diamond' ? 54 : 42;
      g.setNode(n.id, { label: n.label, width, height });
    }
    for (const e of rawEdges) {
      g.setEdge(e.from, e.to, { label: e.label || '' });
    }

    dagre.layout(g);

    const nodes: SanitisedFlowNode[] = [];
    for (const n of nodeMeta.values()) {
      const laid = g.node(n.id);
      if (!laid) continue;
      nodes.push({
        ...n,
        x: laid.x,
        y: laid.y,
        width: laid.width,
        height: laid.height,
      });
    }

    const edges: SanitisedFlowEdge[] = rawEdges.map((e) => {
      const laidEdge = g.edge(e.from, e.to);
      return {
        ...e,
        points: laidEdge?.points ?? [],
      };
    });

    const graphBounds = g.graph();
    return {
      kind: 'flowchart',
      direction,
      nodes,
      edges,
      width: Math.max(360, Math.ceil((graphBounds.width ?? 360) + 40)),
      height: Math.max(180, Math.ceil((graphBounds.height ?? 180) + 40)),
      warnings,
    };
  }

  return {
    kind: 'unsupported',
    reason: 'Supported Mermaid types: flowchart/graph (TD, LR, TB, RL) and sequenceDiagram.',
    warnings,
  };
}

// =============================================================================
// 4. CERTIFICATIONS & CPE ENGINE
// =============================================================================

export interface CertificationSummary {
  certificationId: string;
  name: string;
  issuer: string;
  requiredCredits: number;
  earnedVerifiedCredits: number;
  plannedCredits: number;
  remainingCredits: number;
  completionPct: number;
  daysUntilExpiry: number | null;
  computedStatus: 'active' | 'expiring_soon' | 'expired' | 'retired';
  renewalCostInr: number;
}

export function computeCertificationSummary(
  cert: {
    id: string;
    name: string;
    issuer: string;
    expiryDate?: string | null;
    requiredCpeCredits?: number | string;
    renewalCostInr?: number | string;
    status?: string;
  },
  cpeEntries: Array<{
    certificationId?: string | null;
    certificationName?: string;
    cpeCredits?: number | string;
    status?: string;
  }>,
  now = new Date(),
): CertificationSummary {
  const matching = cpeEntries.filter(
    (e) =>
      (e.certificationId && e.certificationId === cert.id) ||
      (e.certificationName && e.certificationName.trim().toLowerCase() === cert.name.trim().toLowerCase()),
  );

  const earnedVerifiedCredits = matching
    .filter((e) => e.status === 'verified' || e.status === 'submitted')
    .reduce((sum, e) => sum + Number(e.cpeCredits ?? 0), 0);
  const plannedCredits = matching
    .filter((e) => e.status === 'planned')
    .reduce((sum, e) => sum + Number(e.cpeCredits ?? 0), 0);
  const requiredCredits = Math.max(0, Number(cert.requiredCpeCredits ?? 0));
  const remainingCredits = Math.max(0, Number((requiredCredits - earnedVerifiedCredits).toFixed(2)));
  const completionPct =
    requiredCredits > 0 ? Math.min(100, Math.round((earnedVerifiedCredits / requiredCredits) * 100)) : 100;

  let daysUntilExpiry: number | null = null;
  let computedStatus: CertificationSummary['computedStatus'] =
    cert.status === 'retired' ? 'retired' : 'active';
  if (cert.expiryDate && cert.status !== 'retired') {
    const exp = new Date(`${cert.expiryDate.slice(0, 10)}T00:00:00Z`);
    const todayUtc = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
    daysUntilExpiry = Math.round((exp.getTime() - todayUtc.getTime()) / 86_400_000);
    if (daysUntilExpiry < 0) computedStatus = 'expired';
    else if (daysUntilExpiry <= 90) computedStatus = 'expiring_soon';
  }

  return {
    certificationId: cert.id,
    name: cert.name,
    issuer: cert.issuer,
    requiredCredits,
    earnedVerifiedCredits: Number(earnedVerifiedCredits.toFixed(2)),
    plannedCredits: Number(plannedCredits.toFixed(2)),
    remainingCredits,
    completionPct,
    daysUntilExpiry,
    computedStatus,
    renewalCostInr: Number(cert.renewalCostInr ?? 0),
  };
}

// =============================================================================
// 5. WORK JOURNAL ENGINE (Redaction + Review Pack Compiler)
// =============================================================================

export interface WorkJournalRecord {
  id: string;
  entryDate: string;
  entryKind: string;
  title: string;
  body: string;
  outcomes?: string | null;
  metrics?: string | null;
  incidents?: string | null;
  projectName?: string | null;
  tags?: string[];
}

export function redactSensitiveTextForAi(input: string): { redacted: string; redactionCount: number } {
  let count = 0;
  let text = input;

  const patterns: Array<[RegExp, string]> = [
    [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
    [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED_TOKEN]'],
    [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
    [/\bBearer\s+[A-Za-z0-9._-]{12,}\b/gi, 'Bearer [REDACTED_TOKEN]'],
    [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]'],
    [/\b(?:\+91[-\s]?)?[6-9]\d{9}\b/g, '[REDACTED_PHONE]'],
    [/\b(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?\b/g, '[REDACTED_IP]'],
    [/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[REDACTED_PAN]'],
    [/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[REDACTED_ID]'],
    [/(?:password|secret|api[_-]?key|token)\s*[:=]\s*['"]?[^\s,'"]{6,}/gi, '[REDACTED_SECRET]'],
  ];

  for (const [re, replacement] of patterns) {
    text = text.replace(re, () => {
      count += 1;
      return replacement;
    });
  }
  return { redacted: text, redactionCount: count };
}

export interface ReviewPackOutput {
  periodFrom: string;
  periodTo: string;
  entryCount: number;
  winsCount: number;
  incidentsCount: number;
  projectsCovered: string[];
  topTags: Array<{ tag: string; count: number }>;
  markdown: string;
}

export function compileWorkJournalReviewPack(
  entries: WorkJournalRecord[],
  fromDate: string,
  toDate: string,
): ReviewPackOutput {
  const filtered = entries
    .filter((e) => {
      const d = (e.entryDate || '').slice(0, 10);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    })
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate));

  const projects = Array.from(
    new Set(filtered.map((e) => e.projectName?.trim()).filter((p): p is string => Boolean(p))),
  );
  const tagCounts = new Map<string, number>();
  for (const e of filtered) {
    for (const t of e.tags ?? []) {
      const key = t.trim().toLowerCase();
      if (key) tagCounts.set(key, (tagCounts.get(key) ?? 0) + 1);
    }
  }
  const topTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([tag, count]) => ({ tag, count }));

  const wins = filtered.filter((e) => e.entryKind === 'win' || Boolean(e.outcomes?.trim()));
  const metricEntries = filtered.filter((e) => Boolean(e.metrics?.trim()));
  const incidentEntries = filtered.filter(
    (e) => e.entryKind === 'incident_note' || Boolean(e.incidents?.trim()),
  );
  const decisions = filtered.filter((e) => e.entryKind === 'adr');

  const lines: string[] = [
    `# Performance Review Pack (${fromDate || 'Start'} to ${toDate || 'Present'})`,
    '',
    '## Overview',
    `- **Total Journal Entries:** ${filtered.length}`,
    `- **Outcomes & Wins Captured:** ${wins.length}`,
    `- **Incidents Handled / Documented:** ${incidentEntries.length}`,
    `- **Systems & Projects:** ${projects.length > 0 ? projects.join(', ') : 'General Engineering'}`,
    `- **Top Themes:** ${topTags.length > 0 ? topTags.map((t) => `${t.tag} (${t.count})`).join(', ') : 'None tagged'}`,
    '',
  ];

  lines.push('## Key Outcomes & Wins');
  if (wins.length === 0) {
    lines.push('- No wins or outcomes recorded in this period.');
  } else {
    for (const w of wins) {
      lines.push(`- **${w.entryDate} — ${w.title}**${w.projectName ? ` (${w.projectName})` : ''}: ${w.outcomes || w.body}`);
    }
  }
  lines.push('');

  lines.push('## Quantified Metrics & Impact');
  if (metricEntries.length === 0) {
    lines.push('- No explicit metrics logged in this period.');
  } else {
    for (const m of metricEntries) {
      lines.push(`- **${m.entryDate} — ${m.title}:** ${m.metrics}`);
    }
  }
  lines.push('');

  lines.push('## Incidents & Reliability Contributions');
  if (incidentEntries.length === 0) {
    lines.push('- No incident notes logged in this period.');
  } else {
    for (const inc of incidentEntries) {
      lines.push(`- **${inc.entryDate} — ${inc.title}:** ${inc.incidents || inc.body}`);
    }
  }
  lines.push('');

  if (decisions.length > 0) {
    lines.push('## Architecture & Technical Decisions');
    for (const d of decisions) {
      lines.push(`- **${d.entryDate} — ${d.title}:** ${d.body}`);
    }
    lines.push('');
  }

  lines.push('## Chronological Work Log');
  for (const e of filtered) {
    lines.push(`- **${e.entryDate}** [${e.entryKind}] **${e.title}** — ${e.body}`);
  }

  return {
    periodFrom: fromDate,
    periodTo: toDate,
    entryCount: filtered.length,
    winsCount: wins.length,
    incidentsCount: incidentEntries.length,
    projectsCovered: projects,
    topTags,
    markdown: lines.join('\n'),
  };
}

// =============================================================================
// 6. CLIENTS & PROJECTS ENGINE (Time Tracking + 1-Click GST Invoice)
// =============================================================================

export interface TimeEntryLike {
  id: string;
  projectId?: string | null;
  description: string;
  startedAt: string;
  durationMinutes: number;
  billable: boolean;
  hourlyRateInr?: number | string;
  invoicedInvoiceId?: string | null;
  status?: string;
}

export interface ProjectBillingSummary {
  totalHours: number;
  billableHours: number;
  unbilledHours: number;
  unbilledAmountInr: number;
  invoicedHours: number;
  invoicedAmountInr: number;
}

export function computeProjectBillingSummary(
  projectHourlyRateInr: number,
  entries: TimeEntryLike[],
): ProjectBillingSummary {
  let totalMin = 0;
  let billableMin = 0;
  let unbilledMin = 0;
  let unbilledAmt = 0;
  let invoicedMin = 0;
  let invoicedAmt = 0;

  for (const e of entries) {
    const mins = Math.max(0, Number(e.durationMinutes ?? 0));
    const rate = Number(e.hourlyRateInr ?? 0) > 0 ? Number(e.hourlyRateInr) : projectHourlyRateInr;
    const amt = (mins / 60) * rate;
    totalMin += mins;
    if (e.billable) {
      billableMin += mins;
      if (e.invoicedInvoiceId || e.status === 'invoiced') {
        invoicedMin += mins;
        invoicedAmt += amt;
      } else {
        unbilledMin += mins;
        unbilledAmt += amt;
      }
    }
  }

  return {
    totalHours: Number((totalMin / 60).toFixed(2)),
    billableHours: Number((billableMin / 60).toFixed(2)),
    unbilledHours: Number((unbilledMin / 60).toFixed(2)),
    unbilledAmountInr: Number(unbilledAmt.toFixed(2)),
    invoicedHours: Number((invoicedMin / 60).toFixed(2)),
    invoicedAmountInr: Number(invoicedAmt.toFixed(2)),
  };
}

export function buildGstInvoiceFromTimeEntries(params: {
  projectName: string;
  projectHourlyRateInr: number;
  gstRatePct: number;
  hsnSacCode: string;
  client: { id?: string | null; clientName: string; company?: string | null; gstin?: string | null; stateCode?: string | null };
  entries: TimeEntryLike[];
  sellerName: string;
  sellerGstin?: string;
  sellerStateCode: string;
  dueDays: number;
  notes?: string;
}) {
  const issueDate = new Date().toISOString().slice(0, 10);
  const due = new Date();
  due.setUTCDate(due.getUTCDate() + params.dueDays);
  const dueDate = due.toISOString().slice(0, 10);

  const buyerStateCode = (params.client.stateCode || params.client.gstin?.slice(0, 2) || params.sellerStateCode).trim();
  const supplyType = buyerStateCode === params.sellerStateCode ? 'intra_state' : 'inter_state';

  const lineItems = params.entries.map((entry) => {
    const hours = Number((Math.max(1, Number(entry.durationMinutes || 0)) / 60).toFixed(2));
    const rate =
      Number(entry.hourlyRateInr ?? 0) > 0 ? Number(entry.hourlyRateInr) : params.projectHourlyRateInr;
    const amount = Number((hours * rate).toFixed(2));
    return {
      description: `${params.projectName}: ${entry.description}`,
      hsnSac: params.hsnSacCode || '998314',
      quantity: hours,
      unit: 'hrs',
      rate,
      gstRate: params.gstRatePct,
      amount,
      timeEntryId: entry.id,
    };
  });

  const taxableSubtotal = Number(lineItems.reduce((s, li) => s + li.amount, 0).toFixed(2));
  const gstTotal = Number(((taxableSubtotal * params.gstRatePct) / 100).toFixed(2));
  const cgstAmount = supplyType === 'intra_state' ? Number((gstTotal / 2).toFixed(2)) : 0;
  const sgstAmount = supplyType === 'intra_state' ? Number((gstTotal - cgstAmount).toFixed(2)) : 0;
  const igstAmount = supplyType === 'inter_state' ? gstTotal : 0;
  const totalAmount = Number((taxableSubtotal + cgstAmount + sgstAmount + igstAmount).toFixed(2));

  const suffix = String(Date.now()).slice(-5);
  const invoiceNumber = `INV-${issueDate.slice(0, 7).replace('-', '')}-${suffix}`;

  return {
    clientId: params.client.id ?? null,
    docType: 'tax_invoice',
    invoiceNumber,
    issueDate,
    dueDate,
    sellerName: params.sellerName,
    sellerGstin: params.sellerGstin || null,
    sellerStateCode: params.sellerStateCode,
    buyerName: params.client.company
      ? `${params.client.clientName} (${params.client.company})`
      : params.client.clientName,
    buyerGstin: params.client.gstin || null,
    buyerStateCode,
    supplyType,
    taxableSubtotal,
    cgstAmount,
    sgstAmount,
    igstAmount,
    totalAmount,
    status: 'draft',
    lineItems,
    notes: params.notes || `Generated from ${params.entries.length} unbilled time entries for ${params.projectName}.`,
  };
}

// =============================================================================
// 7. BUSINESS EXPENSES ENGINE (Monthly/Annual Summaries + Accountant CSV)
// =============================================================================

export interface BusinessExpenseLike {
  id: string;
  vendor: string;
  category: string;
  expenseDate: string;
  amountInr: number | string;
  gstAmountInr: number | string;
  itcEligible: boolean;
  paymentMode: string;
  reimbursable: boolean;
  receiptFileName?: string | null;
  attachmentEncrypted?: boolean;
  status: string;
  notes?: string | null;
}

export function getIndianFinancialYear(isoDate: string): string {
  const y = Number(isoDate.slice(0, 4));
  const m = Number(isoDate.slice(5, 7));
  if (!Number.isFinite(y) || !Number.isFinite(m)) return 'FY Unknown';
  const startYear = m >= 4 ? y : y - 1;
  return `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

export function summarizeBusinessExpenses(expenses: BusinessExpenseLike[]) {
  const monthlyMap = new Map<string, { month: string; totalInr: number; gstInr: number; itcInr: number; count: number }>();
  const annualMap = new Map<string, { fy: string; totalInr: number; gstInr: number; itcInr: number; count: number }>();
  const categoryMap = new Map<string, number>();

  let totalInr = 0;
  let totalGstInr = 0;
  let eligibleItcInr = 0;
  let reimbursableInr = 0;

  for (const e of expenses) {
    const amt = Number(e.amountInr ?? 0);
    const gst = Number(e.gstAmountInr ?? 0);
    const itc = e.itcEligible ? gst : 0;
    const month = (e.expenseDate || '').slice(0, 7) || 'Unknown';
    const fy = getIndianFinancialYear(e.expenseDate || '');

    totalInr += amt;
    totalGstInr += gst;
    eligibleItcInr += itc;
    if (e.reimbursable) reimbursableInr += amt;

    const mBucket = monthlyMap.get(month) ?? { month, totalInr: 0, gstInr: 0, itcInr: 0, count: 0 };
    mBucket.totalInr += amt;
    mBucket.gstInr += gst;
    mBucket.itcInr += itc;
    mBucket.count += 1;
    monthlyMap.set(month, mBucket);

    const yBucket = annualMap.get(fy) ?? { fy, totalInr: 0, gstInr: 0, itcInr: 0, count: 0 };
    yBucket.totalInr += amt;
    yBucket.gstInr += gst;
    yBucket.itcInr += itc;
    yBucket.count += 1;
    annualMap.set(fy, yBucket);

    const cat = e.category || 'Uncategorized';
    categoryMap.set(cat, (categoryMap.get(cat) ?? 0) + amt);
  }

  return {
    totalInr: Number(totalInr.toFixed(2)),
    totalGstInr: Number(totalGstInr.toFixed(2)),
    eligibleItcInr: Number(eligibleItcInr.toFixed(2)),
    reimbursableInr: Number(reimbursableInr.toFixed(2)),
    monthly: Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
    annual: Array.from(annualMap.values()).sort((a, b) => b.fy.localeCompare(a.fy)),
    byCategory: Array.from(categoryMap.entries())
      .map(([category, amountInr]) => ({ category, amountInr: Number(amountInr.toFixed(2)) }))
      .sort((a, b) => b.amountInr - a.amountInr),
  };
}

export function exportBusinessExpensesAccountantCsv(expenses: BusinessExpenseLike[]): string {
  const headers = [
    'Financial Year',
    'Month',
    'Expense Date',
    'Vendor',
    'Category',
    'Payment Mode',
    'Taxable Base (INR)',
    'GST Amount (INR)',
    'Total Amount (INR)',
    'ITC Eligible',
    'Eligible ITC (INR)',
    'Reimbursable',
    'Receipt Attached',
    'Status',
    'Notes',
  ];
  const rows = expenses
    .slice()
    .sort((a, b) => a.expenseDate.localeCompare(b.expenseDate))
    .map((e) => {
      const total = Number(e.amountInr ?? 0);
      const gst = Number(e.gstAmountInr ?? 0);
      const base = Math.max(0, Number((total - gst).toFixed(2)));
      return [
        getIndianFinancialYear(e.expenseDate),
        (e.expenseDate || '').slice(0, 7),
        e.expenseDate,
        e.vendor,
        e.category,
        e.paymentMode,
        base.toFixed(2),
        gst.toFixed(2),
        total.toFixed(2),
        e.itcEligible ? 'YES' : 'NO',
        (e.itcEligible ? gst : 0).toFixed(2),
        e.reimbursable ? 'YES' : 'NO',
        e.receiptFileName ? `${e.receiptFileName}${e.attachmentEncrypted ? ' (AES-256-GCM)' : ''}` : 'No',
        e.status,
        e.notes || '',
      ];
    });
  return buildCsvDocument(headers, rows);
}

// =============================================================================
// 8. FINOPS BUDGETS ENGINE (Cost Export Parser + Simple Run-Rate Forecast)
// =============================================================================

export interface ParsedCostLine {
  date?: string;
  service: string;
  account?: string;
  tag?: string;
  amountUsd: number;
}

export interface ParsedCostImport {
  rowCount: number;
  totalUsd: number;
  byService: Array<{ service: string; amountUsd: number }>;
  lines: ParsedCostLine[];
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cols.push(current.trim());
  return cols;
}

export function parseFinopsCostExport(format: 'csv' | 'json', rawContent: string): ParsedCostImport {
  const lines: ParsedCostLine[] = [];

  if (format === 'json') {
    const parsed = JSON.parse(rawContent) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).items)
        ? ((parsed as Record<string, unknown>).items as unknown[])
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).rows)
          ? ((parsed as Record<string, unknown>).rows as unknown[])
          : [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const rawAmt =
        obj.amountUsd ?? obj.amount_usd ?? obj.cost ?? obj.unblendedCost ?? obj.unblended_cost ?? obj.amount ?? 0;
      const amountUsd = Number(String(rawAmt).replace(/[$,]/g, ''));
      if (!Number.isFinite(amountUsd)) continue;
      lines.push({
        date: obj.date ? String(obj.date) : obj.usageDate ? String(obj.usageDate) : undefined,
        service: String(obj.service ?? obj.product ?? obj.resource ?? 'Cloud Service'),
        account: obj.account ? String(obj.account) : obj.accountId ? String(obj.accountId) : undefined,
        tag: obj.tag ? String(obj.tag) : obj.costTag ? String(obj.costTag) : undefined,
        amountUsd: Number(amountUsd.toFixed(4)),
      });
    }
  } else {
    const textLines = rawContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (textLines.length >= 2) {
      const headers = splitCsvLine(textLines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
      const amtIdx = headers.findIndex((h) =>
        ['amountusd', 'costusd', 'unblendedcost', 'cost', 'amount', 'total', 'spend'].includes(h),
      );
      const svcIdx = headers.findIndex((h) =>
        ['service', 'servicename', 'product', 'productname', 'resource', 'category'].includes(h),
      );
      const dateIdx = headers.findIndex((h) => ['date', 'usagedate', 'day', 'billingdate'].includes(h));
      const acctIdx = headers.findIndex((h) => ['account', 'accountid', 'cloudaccount', 'project'].includes(h));
      const tagIdx = headers.findIndex((h) => ['tag', 'costtag', 'environment', 'team'].includes(h));

      if (amtIdx >= 0) {
        for (const rowLine of textLines.slice(1)) {
          const cols = splitCsvLine(rowLine);
          const rawVal = (cols[amtIdx] ?? '').replace(/[$,]/g, '');
          const amountUsd = Number(rawVal);
          if (!Number.isFinite(amountUsd)) continue;
          lines.push({
            date: dateIdx >= 0 ? cols[dateIdx] : undefined,
            service: svcIdx >= 0 && cols[svcIdx] ? cols[svcIdx] : 'Cloud Service',
            account: acctIdx >= 0 ? cols[acctIdx] : undefined,
            tag: tagIdx >= 0 ? cols[tagIdx] : undefined,
            amountUsd: Number(amountUsd.toFixed(4)),
          });
        }
      }
    }
  }

  const serviceMap = new Map<string, number>();
  let totalUsd = 0;
  for (const l of lines) {
    totalUsd += l.amountUsd;
    serviceMap.set(l.service, (serviceMap.get(l.service) ?? 0) + l.amountUsd);
  }

  return {
    rowCount: lines.length,
    totalUsd: Number(totalUsd.toFixed(2)),
    byService: Array.from(serviceMap.entries())
      .map(([service, amountUsd]) => ({ service, amountUsd: Number(amountUsd.toFixed(2)) }))
      .sort((a, b) => b.amountUsd - a.amountUsd),
    lines,
  };
}

export interface FinopsForecastResult {
  actualSpendUsd: number;
  monthlyLimitUsd: number;
  dailyRunRateUsd: number;
  forecastSpendUsd: number;
  utilizationPct: number;
  forecastPct: number;
  varianceUsd: number;
  status: 'healthy' | 'warning' | 'breached';
}

export function computeFinopsRunRateForecast(params: {
  actualSpendUsd: number;
  monthlyLimitUsd: number;
  alertThresholdPct: number;
  dayOfMonth: number;
  daysInMonth: number;
}): FinopsForecastResult {
  const actual = Math.max(0, Number(params.actualSpendUsd || 0));
  const limit = Math.max(0, Number(params.monthlyLimitUsd || 0));
  const threshold = Math.min(100, Math.max(1, Number(params.alertThresholdPct || 80)));
  const day = Math.min(31, Math.max(1, Math.round(params.dayOfMonth || 1)));
  const totalDays = Math.min(31, Math.max(day, Math.round(params.daysInMonth || 30)));

  const dailyRunRateUsd = Number((actual / day).toFixed(2));
  const forecastSpendUsd = Number((dailyRunRateUsd * totalDays).toFixed(2));
  const utilizationPct = limit > 0 ? Number(((actual / limit) * 100).toFixed(1)) : 0;
  const forecastPct = limit > 0 ? Number(((forecastSpendUsd / limit) * 100).toFixed(1)) : 0;
  const varianceUsd = Number((limit - forecastSpendUsd).toFixed(2));

  let status: 'healthy' | 'warning' | 'breached' = 'healthy';
  if (utilizationPct >= 100 || forecastPct >= 110) {
    status = 'breached';
  } else if (utilizationPct >= threshold || forecastPct >= threshold) {
    status = 'warning';
  }

  return {
    actualSpendUsd: Number(actual.toFixed(2)),
    monthlyLimitUsd: Number(limit.toFixed(2)),
    dailyRunRateUsd,
    forecastSpendUsd,
    utilizationPct,
    forecastPct,
    varianceUsd,
    status,
  };
}
