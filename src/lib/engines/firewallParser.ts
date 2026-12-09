// In-browser Firewall Rule Parser & Auditor
// Supports Palo Alto (CSV / XML), Fortinet FortiGate CLI, Azure NSG JSON, AWS Security Group JSON

export type FirewallFormat = 'auto' | 'paloalto-csv' | 'paloalto-xml' | 'fortinet' | 'azure-nsg' | 'aws-sg';

export interface NormalizedRule {
  index: number;
  name: string;
  vendor: string;
  direction: 'inbound' | 'outbound' | 'any';
  action: 'allow' | 'deny';
  source: string;
  destination: string;
  port: string;
  protocol: string;
  enabled: boolean;
  hitCount?: number;
  priority?: number;
}

export type FindingCategory = 'Overly Permissive' | 'Shadowed Rule' | 'Unused / Disabled' | 'Insecure Protocol';
export type FindingSeverity = 'Critical' | 'High' | 'Medium' | 'Low';

export interface FirewallFinding {
  ruleIndex: number;
  ruleName: string;
  category: FindingCategory;
  severity: FindingSeverity;
  explanation: string;
  remediation: string;
}

export interface FirewallAuditResult {
  detectedFormat: string;
  rules: NormalizedRule[];
  findings: FirewallFinding[];
  summary: {
    totalRules: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
}

const ADMIN_PORTS = ['22', '23', '3389', '445', '1433', '3306', '5432', '6379', '27017', '5900'];

function isAnyValue(val: string): boolean {
  const v = (val || '').trim().toLowerCase();
  return (
    v === '' ||
    v === 'any' ||
    v === '*' ||
    v === 'all' ||
    v === '0.0.0.0/0' ||
    v === '::/0' ||
    v === 'internet' ||
    v === '0-65535'
  );
}

function covers(broad: string, specific: string): boolean {
  if (isAnyValue(broad)) return true;
  return broad.trim().toLowerCase() === specific.trim().toLowerCase();
}

function parseAwsSecurityGroup(json: unknown): NormalizedRule[] {
  const rules: NormalizedRule[] = [];
  const root = json as Record<string, unknown>;
  const groups = Array.isArray(root?.SecurityGroups)
    ? (root.SecurityGroups as Record<string, unknown>[])
    : [root];

  let idx = 1;
  for (const g of groups) {
    const groupName = String(g.GroupName || g.GroupId || 'aws-sg');
    const perms = Array.isArray(g.IpPermissions) ? (g.IpPermissions as Record<string, unknown>[]) : [];
    for (const p of perms) {
      const proto = String(p.IpProtocol || 'all');
      const from = p.FromPort !== undefined ? String(p.FromPort) : 'any';
      const to = p.ToPort !== undefined ? String(p.ToPort) : from;
      const port = proto === '-1' ? 'any' : from === to ? from : `${from}-${to}`;
      const ranges = [
        ...(Array.isArray(p.IpRanges) ? (p.IpRanges as Record<string, unknown>[]).map((r) => String(r.CidrIp || '')) : []),
        ...(Array.isArray(p.Ipv6Ranges) ? (p.Ipv6Ranges as Record<string, unknown>[]).map((r) => String(r.CidrIpv6 || '')) : []),
      ];
      if (ranges.length === 0) ranges.push('sg-referenced');
      for (const cidr of ranges) {
        rules.push({
          index: idx++,
          name: `${groupName}-in-${idx - 1}`,
          vendor: 'AWS Security Group',
          direction: 'inbound',
          action: 'allow',
          source: cidr,
          destination: groupName,
          port,
          protocol: proto === '-1' ? 'any' : proto,
          enabled: true,
        });
      }
    }
  }
  return rules;
}

function parseAzureNsg(json: unknown): NormalizedRule[] {
  const root = json as Record<string, unknown>;
  const props = (root.properties as Record<string, unknown>) || root;
  const rawRules = Array.isArray(props.securityRules)
    ? (props.securityRules as Record<string, unknown>[])
    : Array.isArray(root)
      ? (root as Record<string, unknown>[])
      : [];

  return rawRules
    .map((r, i) => {
      const p = (r.properties as Record<string, unknown>) || r;
      const access = String(p.access || 'Allow').toLowerCase();
      const dir = String(p.direction || 'Inbound').toLowerCase();
      return {
        index: i + 1,
        name: String(r.name || `nsg-rule-${i + 1}`),
        vendor: 'Azure NSG',
        direction: dir.includes('out') ? ('outbound' as const) : ('inbound' as const),
        action: access === 'deny' ? ('deny' as const) : ('allow' as const),
        source: String(p.sourceAddressPrefix || (Array.isArray(p.sourceAddressPrefixes) ? p.sourceAddressPrefixes.join(',') : '*')),
        destination: String(p.destinationAddressPrefix || '*'),
        port: String(p.destinationPortRange || (Array.isArray(p.destinationPortRanges) ? p.destinationPortRanges.join(',') : '*')),
        protocol: String(p.protocol || '*'),
        enabled: true,
        priority: Number(p.priority) || (i + 1) * 100,
      };
    })
    .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
    .map((r, i) => ({ ...r, index: i + 1 }));
}

function parseFortinetCli(text: string): NormalizedRule[] {
  const rules: NormalizedRule[] = [];
  const blocks = text.split(/\bedit\s+(\d+)\b/i);
  for (let i = 1; i < blocks.length; i += 2) {
    const id = blocks[i];
    const body = blocks[i + 1] || '';
    const getField = (key: string) => {
      const m = body.match(new RegExp(`set\\s+${key}\\s+([^\\n\\r]+)`, 'i'));
      return m ? m[1].replace(/["']/g, '').trim() : '';
    };
    const name = getField('name') || `policy-${id}`;
    const actionRaw = getField('action').toLowerCase();
    const statusRaw = getField('status').toLowerCase();
    const src = getField('srcaddr') || 'all';
    const dst = getField('dstaddr') || 'all';
    const service = getField('service') || 'ALL';

    rules.push({
      index: rules.length + 1,
      name,
      vendor: 'Fortinet FortiGate',
      direction: 'any',
      action: actionRaw === 'deny' ? 'deny' : 'allow',
      source: src,
      destination: dst,
      port: service,
      protocol: service.toLowerCase() === 'all' ? 'any' : service,
      enabled: statusRaw !== 'disable',
    });
  }
  return rules;
}

function parsePaloAltoXml(text: string): NormalizedRule[] {
  const rules: NormalizedRule[] = [];
  const entryRegex = /<entry\s+name="([^"]+)">([\s\S]*?)<\/entry>/gi;
  let m: RegExpExecArray | null;
  const extractMembers = (block: string, tag: string) => {
    const tagMatch = block.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'));
    if (!tagMatch) return '';
    const members = [...tagMatch[1].matchAll(/<member>([^<]+)<\/member>/gi)].map((x) => x[1].trim());
    return members.length > 0 ? members.join(', ') : tagMatch[1].replace(/<[^>]+>/g, '').trim();
  };
  while ((m = entryRegex.exec(text)) !== null) {
    const name = m[1];
    const body = m[2];
    if (!/<action>/i.test(body)) continue;
    const action = extractMembers(body, 'action').toLowerCase();
    const disabled = /<disabled>\s*yes\s*<\/disabled>/i.test(body);
    rules.push({
      index: rules.length + 1,
      name,
      vendor: 'Palo Alto PAN-OS',
      direction: 'any',
      action: action === 'deny' || action === 'drop' ? 'deny' : 'allow',
      source: extractMembers(body, 'source') || 'any',
      destination: extractMembers(body, 'destination') || 'any',
      port: extractMembers(body, 'service') || extractMembers(body, 'application') || 'any',
      protocol: extractMembers(body, 'application') || 'any',
      enabled: !disabled,
    });
  }
  return rules;
}

function parsePaloAltoCsv(text: string): NormalizedRule[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map((h) => h.replace(/["']/g, '').trim().toLowerCase());
  const col = (candidates: string[]) => headers.findIndex((h) => candidates.some((c) => h.includes(c)));

  const nameIdx = col(['name', 'rule']);
  const srcIdx = col(['source', 'src']);
  const dstIdx = col(['destination', 'dest', 'dst']);
  const svcIdx = col(['service', 'port', 'app']);
  const actIdx = col(['action']);
  const hitIdx = col(['hit', 'count']);
  const disIdx = col(['disabled', 'enabled', 'status']);

  const rules: NormalizedRule[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    const actionStr = (cols[actIdx] || 'allow').toLowerCase();
    const disStr = disIdx >= 0 ? (cols[disIdx] || '').toLowerCase() : '';
    const disabled = disStr === 'yes' || disStr === 'true' || disStr === 'disabled' || disStr === 'false';
    const hitCount = hitIdx >= 0 && cols[hitIdx] !== '' ? Number(cols[hitIdx]) : undefined;

    rules.push({
      index: i,
      name: cols[nameIdx] || `Rule-${i}`,
      vendor: 'Palo Alto CSV',
      direction: 'any',
      action: actionStr.includes('deny') || actionStr.includes('drop') ? 'deny' : 'allow',
      source: cols[srcIdx] || 'any',
      destination: cols[dstIdx] || 'any',
      port: cols[svcIdx] || 'any',
      protocol: 'any',
      enabled: disIdx >= 0 && headers[disIdx].includes('enabled') ? disStr !== 'false' && disStr !== 'no' : !disabled,
      hitCount: Number.isFinite(hitCount) ? hitCount : undefined,
    });
  }
  return rules;
}

export function auditFirewallConfig(rawInput: string, format: FirewallFormat = 'auto'): FirewallAuditResult {
  const trimmed = rawInput.trim();
  let detectedFormat = format;
  let rules: NormalizedRule[] = [];

  if (trimmed) {
    if (format === 'auto') {
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(trimmed);
          const s = JSON.stringify(parsed);
          if (s.includes('IpPermissions') || s.includes('SecurityGroups')) {
            detectedFormat = 'aws-sg';
            rules = parseAwsSecurityGroup(parsed);
          } else {
            detectedFormat = 'azure-nsg';
            rules = parseAzureNsg(parsed);
          }
        } catch {
          rules = [];
        }
      } else if (trimmed.includes('<entry') && trimmed.includes('<action>')) {
        detectedFormat = 'paloalto-xml';
        rules = parsePaloAltoXml(trimmed);
      } else if (/config\s+firewall\s+policy/i.test(trimmed) || /\bedit\s+\d+/i.test(trimmed)) {
        detectedFormat = 'fortinet';
        rules = parseFortinetCli(trimmed);
      } else {
        detectedFormat = 'paloalto-csv';
        rules = parsePaloAltoCsv(trimmed);
      }
    } else if (format === 'aws-sg') {
      rules = parseAwsSecurityGroup(JSON.parse(trimmed));
    } else if (format === 'azure-nsg') {
      rules = parseAzureNsg(JSON.parse(trimmed));
    } else if (format === 'fortinet') {
      rules = parseFortinetCli(trimmed);
    } else if (format === 'paloalto-xml') {
      rules = parsePaloAltoXml(trimmed);
    } else {
      rules = parsePaloAltoCsv(trimmed);
    }
  }

  const findings: FirewallFinding[] = [];

  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];

    // 1. Disabled / Unused check
    if (!r.enabled) {
      findings.push({
        ruleIndex: r.index,
        ruleName: r.name,
        category: 'Unused / Disabled',
        severity: 'Low',
        explanation: `Rule "${r.name}" is disabled and still present in the policy base.`,
        remediation: 'Archive in change control and remove stale disabled rules during cleanup windows.',
      });
      continue;
    }

    if (r.hitCount === 0) {
      findings.push({
        ruleIndex: r.index,
        ruleName: r.name,
        category: 'Unused / Disabled',
        severity: 'Low',
        explanation: `Rule "${r.name}" reports 0 hits, suggesting it may be obsolete or unreachable.`,
        remediation: 'Confirm with the application owner over a 90-day window and decommission if no longer required.',
      });
    }

    // 2. Overly Permissive checks
    if (r.action === 'allow') {
      const anySrc = isAnyValue(r.source);
      const anyDst = isAnyValue(r.destination);
      const anyPort = isAnyValue(r.port);
      const exposesAdminPort = ADMIN_PORTS.some((p) =>
        new RegExp(`(^|[^0-9])${p}([^0-9]|$)`).test(r.port) ||
        /\b(ssh|rdp|telnet|smb|mysql|postgres)\b/i.test(r.port),
      );

      if (anySrc && anyPort && r.direction !== 'outbound') {
        findings.push({
          ruleIndex: r.index,
          ruleName: r.name,
          category: 'Overly Permissive',
          severity: 'Critical',
          explanation: `Rule "${r.name}" permits traffic from any source (${r.source}) to all ports (${r.port}) toward ${r.destination}.`,
          remediation: 'Restrict source CIDRs to trusted management/app subnets and specify explicit destination ports.',
        });
      } else if (anySrc && exposesAdminPort && r.direction !== 'outbound') {
        findings.push({
          ruleIndex: r.index,
          ruleName: r.name,
          category: 'Overly Permissive',
          severity: 'Critical',
          explanation: `Rule "${r.name}" exposes sensitive management/database port (${r.port}) directly to the entire internet (${r.source}).`,
          remediation: 'Place administrative access behind a VPN, Azure Bastion, or Zero-Trust proxy and restrict source IPs.',
        });
      } else if (anySrc && anyDst && r.direction !== 'outbound') {
        findings.push({
          ruleIndex: r.index,
          ruleName: r.name,
          category: 'Overly Permissive',
          severity: 'High',
          explanation: `Rule "${r.name}" uses wildcard source (${r.source}) and wildcard destination (${r.destination}).`,
          remediation: 'Scope both source and destination to specific address groups or CIDR blocks.',
        });
      }

      if (/\b(23|telnet|21|ftp|80\b)/i.test(r.port) && /\b(23|telnet|21|ftp)\b/i.test(r.port)) {
        findings.push({
          ruleIndex: r.index,
          ruleName: r.name,
          category: 'Insecure Protocol',
          severity: 'Medium',
          explanation: `Rule "${r.name}" allows cleartext legacy protocol (${r.port}).`,
          remediation: 'Replace Telnet/FTP with SSH/SFTP or TLS-encrypted equivalents.',
        });
      }
    }

    // 3. Shadowed Rule check (earlier enabled rule in same direction covers src, dst, port)
    for (let prevIdx = 0; prevIdx < i; prevIdx++) {
      const earlier = rules[prevIdx];
      if (!earlier.enabled) continue;
      if (earlier.direction !== r.direction && earlier.direction !== 'any' && r.direction !== 'any') continue;

      if (
        covers(earlier.source, r.source) &&
        covers(earlier.destination, r.destination) &&
        covers(earlier.port, r.port)
      ) {
        findings.push({
          ruleIndex: r.index,
          ruleName: r.name,
          category: 'Shadowed Rule',
          severity: earlier.action !== r.action ? 'High' : 'Medium',
          explanation: `Rule "${r.name}" (#${r.index}, ${r.action.toUpperCase()}) is shadowed by earlier broader rule "${earlier.name}" (#${earlier.index}, ${earlier.action.toUpperCase()}) and will never be evaluated.`,
          remediation:
            earlier.action !== r.action
              ? `Move "${r.name}" above "${earlier.name}" if this ${r.action.toUpperCase()} exception is intended.`
              : `Remove duplicate rule "${r.name}" or tighten "${earlier.name}".`,
        });
        break;
      }
    }
  }

  return {
    detectedFormat,
    rules,
    findings,
    summary: {
      totalRules: rules.length,
      critical: findings.filter((f) => f.severity === 'Critical').length,
      high: findings.filter((f) => f.severity === 'High').length,
      medium: findings.filter((f) => f.severity === 'Medium').length,
      low: findings.filter((f) => f.severity === 'Low').length,
    },
  };
}
