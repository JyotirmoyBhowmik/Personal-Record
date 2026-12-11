// In-browser Firewall Rule Parser & Auditor
// Supports Palo Alto (XML, set-format, CSV), Fortinet FortiGate CLI, Azure NSG JSON, AWS Security Group JSON, and Cisco IOS ACLs
// 100% client-side — sensitive configs never leave the browser.

export type FirewallFormat =
  | 'auto'
  | 'paloalto-xml'
  | 'paloalto-set'
  | 'paloalto-csv'
  | 'fortinet'
  | 'azure-nsg'
  | 'aws-sg'
  | 'cisco-ios';

export interface NormalizedRule {
  id: string;
  index: number;
  name: string;
  vendor: string;
  direction: 'inbound' | 'outbound' | 'any';
  action: 'allow' | 'deny';
  source: string;
  destination: string;
  service: string;
  port: string;
  protocol: string;
  enabled: boolean;
  hitCount?: number;
  logging?: boolean;
  comment?: string;
  priority?: number;
}

export type FindingCategory =
  | 'Any-Any Rule'
  | 'Internet Inbound (0.0.0.0/0)'
  | 'Risky Port Exposed'
  | 'Overly Broad CIDR'
  | 'Shadowed Rule'
  | 'Redundant Rule'
  | 'Rule Overlap'
  | 'Unused / Zero-Hit'
  | 'Disabled / Stale Rule'
  | 'Missing Logging'
  | 'Missing Description'
  | 'Insecure Protocol';

export type FindingSeverity = 'Critical' | 'High' | 'Medium' | 'Low';

export interface FirewallFinding {
  id: string;
  ruleIndex: number;
  ruleId: string;
  ruleName: string;
  category: FindingCategory;
  severity: FindingSeverity;
  explanation: string;
  remediation: string;
}

export interface FirewallAuditResult {
  detectedFormat: string;
  dbPlatform: string;
  rules: NormalizedRule[];
  findings: FirewallFinding[];
  riskScore: number;
  summary: {
    totalRules: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
}

const RISKY_PORTS: Array<{ port: number; label: string; aliases: string[] }> = [
  { port: 21, label: 'FTP', aliases: ['ftp'] },
  { port: 22, label: 'SSH', aliases: ['ssh'] },
  { port: 23, label: 'Telnet', aliases: ['telnet'] },
  { port: 161, label: 'SNMP', aliases: ['snmp'] },
  { port: 389, label: 'LDAP', aliases: ['ldap'] },
  { port: 445, label: 'SMB', aliases: ['smb', 'microsoft-ds'] },
  { port: 1433, label: 'MSSQL', aliases: ['mssql', 'ms-sql-s'] },
  { port: 1521, label: 'Oracle DB', aliases: ['oracle'] },
  { port: 2375, label: 'Docker API', aliases: ['docker'] },
  { port: 3306, label: 'MySQL', aliases: ['mysql'] },
  { port: 3389, label: 'RDP', aliases: ['rdp', 'ms-rdp'] },
  { port: 5432, label: 'PostgreSQL', aliases: ['postgres', 'postgresql'] },
  { port: 5900, label: 'VNC', aliases: ['vnc'] },
  { port: 6379, label: 'Redis', aliases: ['redis'] },
  { port: 9200, label: 'Elasticsearch', aliases: ['elasticsearch'] },
  { port: 27017, label: 'MongoDB', aliases: ['mongodb'] },
];

// ---------------------------------------------------------------------------
// CIDR & Port Range Math Helpers
// ---------------------------------------------------------------------------

interface Ipv4Range {
  start: number;
  end: number;
  prefix: number;
}

function parseIpv4Cidr(token: string): Ipv4Range | null {
  const clean = token.trim();
  const m = clean.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/);
  if (!m) return null;
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (octets.some((o) => o < 0 || o > 255)) return null;
  const prefix = m[5] !== undefined ? Number(m[5]) : 32;
  if (prefix < 0 || prefix > 32) return null;
  const ipInt = ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const start = (ipInt & mask) >>> 0;
  const end = (start | (~mask >>> 0)) >>> 0;
  return { start, end, prefix };
}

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
    v === '0-65535' ||
    v === '1-65535' ||
    v === 'application-default' && false
  );
}

function isInternetCidr(val: string): boolean {
  return val
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .some((t) => t === '0.0.0.0/0' || t === '::/0' || t === 'internet' || t === '*' || t === 'any' || t === 'all');
}

function splitTokens(val: string): string[] {
  return val
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function addressCovers(broad: string, specific: string): boolean {
  if (isAnyValue(broad)) return true;
  if (isAnyValue(specific)) return false;
  const bTokens = splitTokens(broad);
  const sTokens = splitTokens(specific);
  return sTokens.every((st) =>
    bTokens.some((bt) => {
      if (bt.toLowerCase() === st.toLowerCase()) return true;
      const br = parseIpv4Cidr(bt);
      const sr = parseIpv4Cidr(st);
      if (br && sr) {
        return br.start <= sr.start && br.end >= sr.end;
      }
      return false;
    }),
  );
}

function addressOverlaps(a: string, b: string): boolean {
  if (isAnyValue(a) || isAnyValue(b)) return true;
  const aTokens = splitTokens(a);
  const bTokens = splitTokens(b);
  for (const at of aTokens) {
    for (const bt of bTokens) {
      if (at.toLowerCase() === bt.toLowerCase()) return true;
      const ar = parseIpv4Cidr(at);
      const br = parseIpv4Cidr(bt);
      if (ar && br && ar.start <= br.end && br.start <= ar.end) return true;
    }
  }
  return false;
}

interface PortRange {
  from: number;
  to: number;
}

const NAMED_PORT_MAP: Record<string, number> = {
  ftp: 21,
  ssh: 22,
  telnet: 23,
  smtp: 25,
  dns: 53,
  http: 80,
  https: 443,
  snmp: 161,
  ldap: 389,
  smb: 445,
  mssql: 1433,
  oracle: 1521,
  mysql: 3306,
  rdp: 3389,
  postgres: 5432,
  postgresql: 5432,
  vnc: 5900,
  redis: 6379,
  mongodb: 27017,
};

function parsePortRanges(portSpec: string): PortRange[] {
  if (isAnyValue(portSpec)) return [{ from: 0, to: 65535 }];
  const ranges: PortRange[] = [];
  for (const tok of splitTokens(portSpec)) {
    const clean = tok.toLowerCase().replace(/^(?:tcp|udp|service)[/_-]/, '');
    const rangeMatch = clean.match(/^(\d{1,5})\s*[-:]\s*(\d{1,5})$/);
    if (rangeMatch) {
      const f = Number(rangeMatch[1]);
      const t = Number(rangeMatch[2]);
      if (f <= t && t <= 65535) ranges.push({ from: f, to: t });
      continue;
    }
    const singleMatch = clean.match(/^(\d{1,5})$/);
    if (singleMatch) {
      const p = Number(singleMatch[1]);
      if (p <= 65535) ranges.push({ from: p, to: p });
      continue;
    }
    if (NAMED_PORT_MAP[clean] !== undefined) {
      ranges.push({ from: NAMED_PORT_MAP[clean], to: NAMED_PORT_MAP[clean] });
    }
  }
  return ranges;
}

function portCovers(broad: string, specific: string): boolean {
  if (isAnyValue(broad)) return true;
  if (isAnyValue(specific)) return false;
  if (broad.trim().toLowerCase() === specific.trim().toLowerCase()) return true;
  const bRanges = parsePortRanges(broad);
  const sRanges = parsePortRanges(specific);
  if (bRanges.length === 0 || sRanges.length === 0) return false;
  return sRanges.every((sr) => bRanges.some((br) => br.from <= sr.from && br.to >= sr.to));
}

function portOverlaps(a: string, b: string): boolean {
  if (isAnyValue(a) || isAnyValue(b)) return true;
  if (a.trim().toLowerCase() === b.trim().toLowerCase()) return true;
  const aRanges = parsePortRanges(a);
  const bRanges = parsePortRanges(b);
  for (const ar of aRanges) {
    for (const br of bRanges) {
      if (ar.from <= br.to && br.from <= ar.to) return true;
    }
  }
  return false;
}

function findExposedRiskyPorts(portSpec: string): string[] {
  const ranges = parsePortRanges(portSpec);
  const lower = portSpec.toLowerCase();
  const hits: string[] = [];
  for (const rp of RISKY_PORTS) {
    const inRange = ranges.some((r) => !(r.from === 0 && r.to === 65535) && r.from <= rp.port && r.to >= rp.port);
    const byAlias = rp.aliases.some((a) => new RegExp(`\\b${a}\\b`, 'i').test(lower));
    if (inRange || byAlias) {
      hits.push(`${rp.port}/${rp.label}`);
    }
  }
  return hits;
}

function findOverlyBroadCidrs(src: string): string[] {
  const broad: string[] = [];
  for (const tok of splitTokens(src)) {
    const r = parseIpv4Cidr(tok);
    if (r && r.prefix > 0 && r.prefix < 16) {
      broad.push(tok);
    }
  }
  return broad;
}

// ---------------------------------------------------------------------------
// Vendor Parsers
// ---------------------------------------------------------------------------

function parseAwsSecurityGroup(json: unknown): NormalizedRule[] {
  const rules: NormalizedRule[] = [];
  const root = json as Record<string, unknown>;
  const groups = Array.isArray(root?.SecurityGroups)
    ? (root.SecurityGroups as Record<string, unknown>[])
    : [root];

  let idx = 1;
  const extractPerms = (
    perms: Record<string, unknown>[],
    groupName: string,
    groupId: string,
    direction: 'inbound' | 'outbound',
  ) => {
    for (const p of perms) {
      const proto = String(p.IpProtocol ?? 'all');
      const from = p.FromPort !== undefined && p.FromPort !== null ? String(p.FromPort) : 'any';
      const to = p.ToPort !== undefined && p.ToPort !== null ? String(p.ToPort) : from;
      const port = proto === '-1' ? 'any' : from === to ? from : `${from}-${to}`;

      const entries: Array<{ cidr: string; desc: string }> = [];
      if (Array.isArray(p.IpRanges)) {
        for (const r of p.IpRanges as Record<string, unknown>[]) {
          entries.push({ cidr: String(r.CidrIp || ''), desc: String(r.Description || '') });
        }
      }
      if (Array.isArray(p.Ipv6Ranges)) {
        for (const r of p.Ipv6Ranges as Record<string, unknown>[]) {
          entries.push({ cidr: String(r.CidrIpv6 || ''), desc: String(r.Description || '') });
        }
      }
      if (Array.isArray(p.UserIdGroupPairs)) {
        for (const r of p.UserIdGroupPairs as Record<string, unknown>[]) {
          entries.push({ cidr: String(r.GroupId || 'sg-referenced'), desc: String(r.Description || '') });
        }
      }
      if (entries.length === 0) {
        entries.push({ cidr: 'sg-referenced', desc: '' });
      }

      for (const entry of entries) {
        const ruleNum = idx++;
        rules.push({
          id: `${groupId}-${direction === 'inbound' ? 'in' : 'out'}-${ruleNum}`,
          index: ruleNum,
          name: `${groupName}-${direction === 'inbound' ? 'in' : 'out'}-${ruleNum}`,
          vendor: 'AWS Security Group',
          direction,
          action: 'allow',
          source: direction === 'inbound' ? entry.cidr : groupName,
          destination: direction === 'inbound' ? groupName : entry.cidr,
          service: port,
          port,
          protocol: proto === '-1' ? 'any' : proto,
          enabled: true,
          logging: undefined, // AWS VPC Flow Logs are configured at VPC level
          comment: entry.desc || undefined,
        });
      }
    }
  };

  for (const g of groups) {
    const groupName = String(g.GroupName || g.GroupId || 'aws-sg');
    const groupId = String(g.GroupId || groupName);
    if (Array.isArray(g.IpPermissions)) {
      extractPerms(g.IpPermissions as Record<string, unknown>[], groupName, groupId, 'inbound');
    }
    if (Array.isArray(g.IpPermissionsEgress)) {
      extractPerms(g.IpPermissionsEgress as Record<string, unknown>[], groupName, groupId, 'outbound');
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
      const src =
        String(p.sourceAddressPrefix || '') ||
        (Array.isArray(p.sourceAddressPrefixes) ? p.sourceAddressPrefixes.join(', ') : '*');
      const dst =
        String(p.destinationAddressPrefix || '') ||
        (Array.isArray(p.destinationAddressPrefixes) ? p.destinationAddressPrefixes.join(', ') : '*');
      const port =
        String(p.destinationPortRange || '') ||
        (Array.isArray(p.destinationPortRanges) ? p.destinationPortRanges.join(', ') : '*');
      const priority = Number(p.priority) || (i + 1) * 100;
      const desc = typeof p.description === 'string' ? p.description.trim() : '';

      return {
        id: String(r.id || r.name || `nsg-${priority}`),
        index: i + 1,
        name: String(r.name || `nsg-rule-${i + 1}`),
        vendor: 'Azure NSG',
        direction: dir.includes('out') ? ('outbound' as const) : ('inbound' as const),
        action: access === 'deny' ? ('deny' as const) : ('allow' as const),
        source: src || '*',
        destination: dst || '*',
        service: port || '*',
        port: port || '*',
        protocol: String(p.protocol || '*'),
        enabled: String(p.provisioningState || '').toLowerCase() !== 'disabled',
        logging: undefined,
        comment: desc || undefined,
        priority,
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
    const logtraffic = getField('logtraffic').toLowerCase();
    const comments = getField('comments');
    const hitRaw = getField('hit-count') || getField('hit_count');
    const hitCount = hitRaw !== '' && Number.isFinite(Number(hitRaw)) ? Number(hitRaw) : undefined;
    const srcIntf = getField('srcintf').toLowerCase();

    rules.push({
      id: `fg-${id}`,
      index: rules.length + 1,
      name,
      vendor: 'Fortinet FortiGate',
      direction: srcIntf.includes('wan') || srcIntf.includes('untrust') ? 'inbound' : 'any',
      action: actionRaw === 'deny' ? 'deny' : 'allow',
      source: src,
      destination: dst,
      service,
      port: service,
      protocol: service.toLowerCase() === 'all' ? 'any' : service,
      enabled: statusRaw !== 'disable',
      hitCount,
      logging: logtraffic === '' ? false : logtraffic !== 'disable',
      comment: comments || undefined,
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
    const logEnd = /<log-end>\s*yes\s*<\/log-end>/i.test(body);
    const logStart = /<log-start>\s*yes\s*<\/log-start>/i.test(body);
    const logSetting = /<log-setting>/i.test(body);
    const desc = extractMembers(body, 'description');
    const hitRaw = extractMembers(body, 'hit-count');
    const hitCount = hitRaw !== '' && Number.isFinite(Number(hitRaw)) ? Number(hitRaw) : undefined;
    const fromZone = extractMembers(body, 'from').toLowerCase();
    const service = extractMembers(body, 'service') || extractMembers(body, 'application') || 'any';

    rules.push({
      id: `pan-xml-${rules.length + 1}`,
      index: rules.length + 1,
      name,
      vendor: 'Palo Alto PAN-OS (XML)',
      direction: fromZone.includes('untrust') || fromZone.includes('internet') ? 'inbound' : 'any',
      action: action === 'deny' || action === 'drop' || action === 'reset-both' ? 'deny' : 'allow',
      source: extractMembers(body, 'source') || 'any',
      destination: extractMembers(body, 'destination') || 'any',
      service,
      port: service,
      protocol: extractMembers(body, 'application') || 'any',
      enabled: !disabled,
      hitCount,
      logging: logEnd || logStart || logSetting,
      comment: desc || undefined,
    });
  }
  return rules;
}

function parsePaloAltoSetFormat(text: string): NormalizedRule[] {
  const byName = new Map<
    string,
    {
      name: string;
      from: string[];
      source: string[];
      destination: string[];
      service: string[];
      application: string[];
      action: string;
      disabled: boolean;
      logging: boolean;
      comment: string;
      hitCount?: number;
    }
  >();

  const lines = text.split(/\r?\n/);
  const lineRe =
    /^set\s+(?:vsys\s+\S+\s+)?(?:rulebase|pre-rulebase|post-rulebase)\s+security\s+rules\s+(?:"([^"]+)"|(\S+))\s+(\S+)\s+(.+)$/i;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(lineRe);
    if (!m) continue;
    const ruleName = (m[1] || m[2] || '').trim();
    const field = m[3].toLowerCase();
    const rawVal = m[4].trim();

    if (!byName.has(ruleName)) {
      byName.set(ruleName, {
        name: ruleName,
        from: [],
        source: [],
        destination: [],
        service: [],
        application: [],
        action: 'allow',
        disabled: false,
        logging: false,
        comment: '',
      });
    }
    const entry = byName.get(ruleName)!;

    const parseValues = (val: string): string[] => {
      const bracketed = val.match(/^\[(.*)\]$/);
      const inner = bracketed ? bracketed[1] : val;
      return inner
        .trim()
        .split(/\s+/)
        .map((t) => t.replace(/^["']|["']$/g, ''))
        .filter(Boolean);
    };

    if (field === 'from') entry.from.push(...parseValues(rawVal));
    else if (field === 'source') entry.source.push(...parseValues(rawVal));
    else if (field === 'destination') entry.destination.push(...parseValues(rawVal));
    else if (field === 'service') entry.service.push(...parseValues(rawVal));
    else if (field === 'application') entry.application.push(...parseValues(rawVal));
    else if (field === 'action') entry.action = rawVal.replace(/^["']|["']$/g, '').toLowerCase();
    else if (field === 'disabled') entry.disabled = rawVal.toLowerCase() === 'yes';
    else if (field === 'log-end' || field === 'log-start') {
      if (rawVal.toLowerCase() === 'yes') entry.logging = true;
    } else if (field === 'log-setting') {
      entry.logging = true;
    } else if (field === 'description') {
      entry.comment = rawVal.replace(/^["']|["']$/g, '').trim();
    } else if (field === 'hit-count') {
      const n = Number(rawVal);
      if (Number.isFinite(n)) entry.hitCount = n;
    }
  }

  return Array.from(byName.values()).map((e, i) => {
    const svc = e.service.length > 0 ? e.service.join(', ') : e.application.join(', ') || 'any';
    const fromStr = e.from.join(' ').toLowerCase();
    return {
      id: `pan-set-${i + 1}`,
      index: i + 1,
      name: e.name,
      vendor: 'Palo Alto PAN-OS (set)',
      direction: fromStr.includes('untrust') || fromStr.includes('internet') ? 'inbound' : 'any',
      action: e.action === 'deny' || e.action === 'drop' || e.action === 'reset-both' ? 'deny' : 'allow',
      source: e.source.join(', ') || 'any',
      destination: e.destination.join(', ') || 'any',
      service: svc,
      port: svc,
      protocol: e.application.join(', ') || 'any',
      enabled: !e.disabled,
      hitCount: e.hitCount,
      logging: e.logging,
      comment: e.comment || undefined,
    };
  });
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
  const logIdx = col(['log']);
  const descIdx = col(['desc', 'comment', 'note']);

  const rules: NormalizedRule[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    const actionStr = (cols[actIdx] || 'allow').toLowerCase();
    const disStr = disIdx >= 0 ? (cols[disIdx] || '').toLowerCase() : '';
    const disabled = disStr === 'yes' || disStr === 'true' || disStr === 'disabled';
    const hitCount = hitIdx >= 0 && cols[hitIdx] !== '' ? Number(cols[hitIdx]) : undefined;
    const logStr = logIdx >= 0 ? (cols[logIdx] || '').toLowerCase() : '';
    const logging = logIdx >= 0 ? !(logStr === 'no' || logStr === 'false' || logStr === 'none' || logStr === '') : undefined;
    const comment = descIdx >= 0 ? cols[descIdx] || undefined : undefined;
    const svc = cols[svcIdx] || 'any';

    rules.push({
      id: `pan-csv-${i}`,
      index: i,
      name: cols[nameIdx] || `Rule-${i}`,
      vendor: 'Palo Alto CSV',
      direction: 'any',
      action: actionStr.includes('deny') || actionStr.includes('drop') ? 'deny' : 'allow',
      source: cols[srcIdx] || 'any',
      destination: cols[dstIdx] || 'any',
      service: svc,
      port: svc,
      protocol: 'any',
      enabled:
        disIdx >= 0 && headers[disIdx].includes('enabled')
          ? disStr !== 'false' && disStr !== 'no'
          : !disabled,
      hitCount: Number.isFinite(hitCount) ? hitCount : undefined,
      logging,
      comment,
    });
  }
  return rules;
}

const CISCO_PORT_NAMES: Record<string, string> = {
  www: '80',
  http: '80',
  https: '443',
  ssh: '22',
  telnet: '23',
  ftp: '21',
  smtp: '25',
  domain: '53',
  snmp: '161',
  bgp: '179',
  ldap: '389',
  syslog: '514',
  rdp: '3389',
  mysql: '3306',
  postgres: '5432',
};

function wildcardToCidr(ip: string, wildcard: string): string {
  const parts = wildcard.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return `${ip} ${wildcard}`;
  }
  const maskBits = parts.reduce((acc, octet) => {
    const inv = (~octet) & 0xff;
    return acc + inv.toString(2).split('1').length - 1;
  }, 0);
  if (ip === '0.0.0.0' && maskBits === 0) return '0.0.0.0/0';
  return `${ip}/${maskBits}`;
}

function consumeCiscoEndpoint(tokens: string[], startIdx: number): { value: string; nextIdx: number } {
  const tok = tokens[startIdx];
  if (!tok) return { value: 'any', nextIdx: startIdx };
  const lower = tok.toLowerCase();
  if (lower === 'any' || lower === 'any4' || lower === 'any6') {
    return { value: '0.0.0.0/0', nextIdx: startIdx + 1 };
  }
  if (lower === 'host' && tokens[startIdx + 1]) {
    return { value: `${tokens[startIdx + 1]}/32`, nextIdx: startIdx + 2 };
  }
  if ((lower === 'object-group' || lower === 'object') && tokens[startIdx + 1]) {
    return { value: `${lower}:${tokens[startIdx + 1]}`, nextIdx: startIdx + 2 };
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(tok)) {
    const next = tokens[startIdx + 1];
    if (next && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(next)) {
      return { value: wildcardToCidr(tok, next), nextIdx: startIdx + 2 };
    }
    return { value: `${tok}/32`, nextIdx: startIdx + 1 };
  }
  return { value: tok, nextIdx: startIdx + 1 };
}

function parseCiscoIosAcl(text: string): NormalizedRule[] {
  const rules: NormalizedRule[] = [];
  let currentAclName = 'IOS-ACL';
  let currentAclType: 'extended' | 'standard' = 'extended';
  let pendingRemark = '';
  let idx = 1;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('!')) continue;

    const namedHeader = line.match(/^ip\s+access-list\s+(extended|standard)\s+(\S+)/i);
    if (namedHeader) {
      currentAclType = namedHeader[1].toLowerCase() === 'standard' ? 'standard' : 'extended';
      currentAclName = namedHeader[2];
      pendingRemark = '';
      continue;
    }

    const remarkMatch = line.match(/^(?:access-list\s+\S+\s+)?remark\s+(.+)$/i);
    if (remarkMatch) {
      pendingRemark = remarkMatch[1].trim();
      continue;
    }

    // Match numbered ACL or named ACL ACE line
    let aclName = currentAclName;
    let body = line;
    let seqNum: number | undefined;
    const numberedMatch = line.match(/^access-list\s+(\S+)\s+(permit|deny)\s+(.+)$/i);
    if (numberedMatch) {
      aclName = `ACL-${numberedMatch[1]}`;
      const numId = Number(numberedMatch[1]);
      currentAclType = Number.isFinite(numId) && numId >= 1 && numId <= 99 ? 'standard' : 'extended';
      body = `${numberedMatch[2]} ${numberedMatch[3]}`;
    } else {
      const seqMatch = line.match(/^(?:(\d+)\s+)?(permit|deny)\s+(.+)$/i);
      if (!seqMatch) continue;
      if (seqMatch[1]) seqNum = Number(seqMatch[1]);
      body = `${seqMatch[2]} ${seqMatch[3]}`;
    }

    // Extract optional match counter "(123 matches)"
    let hitCount: number | undefined;
    const hitMatch = body.match(/\((\d+)\s+match(?:es)?\)/i);
    if (hitMatch) {
      hitCount = Number(hitMatch[1]);
      body = body.replace(hitMatch[0], '').trim();
    }

    const tokens = body.split(/\s+/).filter(Boolean);
    const action = tokens[0]?.toLowerCase() === 'deny' ? 'deny' : 'allow';
    const logging = tokens.some((t) => /^log(?:-input)?$/i.test(t));
    const filteredTokens = tokens.filter((t) => !/^log(?:-input)?$/i.test(t));

    let protocol = 'ip';
    let source = '0.0.0.0/0';
    let destination = '0.0.0.0/0';
    let port = 'any';

    if (currentAclType === 'standard' && filteredTokens.length <= 3) {
      const srcParsed = consumeCiscoEndpoint(filteredTokens, 1);
      source = srcParsed.value;
      destination = 'any';
      protocol = 'ip';
      port = 'any';
    } else {
      protocol = (filteredTokens[1] || 'ip').toLowerCase();
      const srcParsed = consumeCiscoEndpoint(filteredTokens, 2);
      source = srcParsed.value;
      let cursor = srcParsed.nextIdx;

      // Optional source port operator (skip to dst)
      if (filteredTokens[cursor] && /^(eq|gt|lt|neq)$/i.test(filteredTokens[cursor])) {
        cursor += 2;
      } else if (filteredTokens[cursor] && /^range$/i.test(filteredTokens[cursor])) {
        cursor += 3;
      }

      const dstParsed = consumeCiscoEndpoint(filteredTokens, cursor);
      destination = dstParsed.value;
      cursor = dstParsed.nextIdx;

      const rest = filteredTokens.slice(cursor);
      const eqIdx = rest.findIndex((t) => /^eq$/i.test(t));
      const rangeIdx = rest.findIndex((t) => /^range$/i.test(t));
      if (eqIdx >= 0 && rest[eqIdx + 1]) {
        const rawPort = rest[eqIdx + 1].toLowerCase();
        port = CISCO_PORT_NAMES[rawPort] || rest[eqIdx + 1];
      } else if (rangeIdx >= 0 && rest[rangeIdx + 1] && rest[rangeIdx + 2]) {
        const p1 = CISCO_PORT_NAMES[rest[rangeIdx + 1].toLowerCase()] || rest[rangeIdx + 1];
        const p2 = CISCO_PORT_NAMES[rest[rangeIdx + 2].toLowerCase()] || rest[rangeIdx + 2];
        port = `${p1}-${p2}`;
      } else if (protocol === 'icmp') {
        port = 'icmp';
      } else {
        port = 'any';
      }
    }

    rules.push({
      id: `ios-${idx}`,
      index: idx++,
      name: seqNum ? `${aclName} #${seqNum}` : `${aclName} ACE-${idx - 1}`,
      vendor: 'Cisco IOS',
      direction: /out/i.test(aclName) ? 'outbound' : 'inbound',
      action,
      source,
      destination,
      service: port === 'any' ? protocol : `${protocol}/${port}`,
      port,
      protocol,
      enabled: true,
      hitCount,
      logging,
      comment: pendingRemark || undefined,
      priority: seqNum,
    });
    pendingRemark = '';
  }

  return rules;
}

function mapFormatToDbPlatform(fmt: string): string {
  switch (fmt) {
    case 'paloalto-xml':
      return 'palo_alto_xml';
    case 'paloalto-set':
      return 'palo_alto_set';
    case 'paloalto-csv':
      return 'palo_alto_csv';
    case 'fortinet':
      return 'fortinet';
    case 'azure-nsg':
      return 'azure_nsg';
    case 'aws-sg':
      return 'aws_sg';
    case 'cisco-ios':
      return 'cisco_ios';
    default:
      return 'generic';
  }
}

// ---------------------------------------------------------------------------
// Comprehensive Auditor Engine
// ---------------------------------------------------------------------------

export function auditFirewallConfig(
  rawInput: string,
  format: FirewallFormat = 'auto',
): FirewallAuditResult {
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
      } else if (/^set\s+(?:vsys\s+\S+\s+)?(?:rulebase|pre-rulebase|post-rulebase)\s+security\s+rules\b/im.test(trimmed)) {
        detectedFormat = 'paloalto-set';
        rules = parsePaloAltoSetFormat(trimmed);
      } else if (/config\s+firewall\s+policy/i.test(trimmed) || /\bedit\s+\d+/i.test(trimmed)) {
        detectedFormat = 'fortinet';
        rules = parseFortinetCli(trimmed);
      } else if (
        /^ip\s+access-list\s+(?:extended|standard)\b/im.test(trimmed) ||
        /^access-list\s+\S+\s+(?:permit|deny)\b/im.test(trimmed) ||
        /^\s*(?:\d+\s+)?(?:permit|deny)\s+(?:ip|tcp|udp|icmp)\s+/im.test(trimmed)
      ) {
        detectedFormat = 'cisco-ios';
        rules = parseCiscoIosAcl(trimmed);
      } else {
        detectedFormat = 'paloalto-csv';
        rules = parsePaloAltoCsv(trimmed);
      }
    } else if (format === 'aws-sg') {
      try {
        rules = parseAwsSecurityGroup(JSON.parse(trimmed));
      } catch {
        rules = [];
      }
    } else if (format === 'azure-nsg') {
      try {
        rules = parseAzureNsg(JSON.parse(trimmed));
      } catch {
        rules = [];
      }
    } else if (format === 'fortinet') {
      rules = parseFortinetCli(trimmed);
    } else if (format === 'cisco-ios') {
      rules = parseCiscoIosAcl(trimmed);
    } else if (format === 'paloalto-xml') {
      rules = parsePaloAltoXml(trimmed);
    } else if (format === 'paloalto-set') {
      rules = parsePaloAltoSetFormat(trimmed);
    } else {
      rules = parsePaloAltoCsv(trimmed);
    }
  }

  const findings: FirewallFinding[] = [];
  let fid = 1;
  const pushFinding = (
    r: NormalizedRule,
    category: FindingCategory,
    severity: FindingSeverity,
    explanation: string,
    remediation: string,
  ) => {
    findings.push({
      id: `fwf-${fid++}`,
      ruleIndex: r.index,
      ruleId: r.id,
      ruleName: r.name,
      category,
      severity,
      explanation,
      remediation,
    });
  };

  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];

    // 1. Disabled / Stale rules
    if (!r.enabled) {
      pushFinding(
        r,
        'Disabled / Stale Rule',
        'Low',
        `Rule "${r.name}" is disabled and still sitting in the policy table.`,
        'Verify with change management and purge disabled rules older than 30 days to reduce policy sprawl.',
      );
      continue;
    }

    if (r.comment && /\b(temp|temporary|legacy|deprecated|remove after|expired|202[0-4])\b/i.test(r.comment)) {
      pushFinding(
        r,
        'Disabled / Stale Rule',
        'Low',
        `Rule "${r.name}" comment ("${r.comment}") indicates a temporary or legacy exception.`,
        'Review whether this temporary access is still required and revoke if expired.',
      );
    }

    // 2. Unused rules when hit counts are present
    if (r.hitCount === 0) {
      pushFinding(
        r,
        'Unused / Zero-Hit',
        'Low',
        `Rule "${r.name}" has 0 recorded hits.`,
        'Confirm with the application owner over a 90-day observation window and decommission if obsolete.',
      );
    }

    // 3. Missing logging
    if (r.logging === false) {
      pushFinding(
        r,
        'Missing Logging',
        'Medium',
        `Rule "${r.name}" does not log traffic (log-end / logtraffic is disabled).`,
        'Enable session-end logging and forward logs to your SIEM/syslog collector for incident forensics.',
      );
    }

    // 4. Missing description / comment
    if (!r.comment || !r.comment.trim()) {
      pushFinding(
        r,
        'Missing Description',
        'Low',
        `Rule "${r.name}" has no description, ticket reference, or owner comment.`,
        'Add a change ticket ID (e.g. CHG00123) and business owner in the rule description.',
      );
    }

    // 5. Permissive & Exposure Checks (for ALLOW rules)
    if (r.action === 'allow') {
      const anySrc = isAnyValue(r.source);
      const anyDst = isAnyValue(r.destination);
      const anyPort = isAnyValue(r.port);
      const internetInbound = isInternetCidr(r.source) && r.direction !== 'outbound';
      const riskyPorts = findExposedRiskyPorts(r.port);
      const broadCidrs = findOverlyBroadCidrs(r.source);

      if (anySrc && anyDst && anyPort && r.direction !== 'outbound') {
        pushFinding(
          r,
          'Any-Any Rule',
          'Critical',
          `Rule "${r.name}" allows ANY source (${r.source}) to ANY destination (${r.destination}) on ALL ports (${r.port}).`,
          'Replace with least-privilege source/destination address groups and explicit application/port services.',
        );
      } else {
        if (internetInbound && riskyPorts.length > 0) {
          pushFinding(
            r,
            'Risky Port Exposed',
            'Critical',
            `Rule "${r.name}" exposes sensitive admin/database port(s) (${riskyPorts.join(', ')}) directly to the internet (${r.source}).`,
            'Remove 0.0.0.0/0 / any source; restrict access to a bastion host, corporate VPN CIDR, or zero-trust proxy.',
          );
          pushFinding(
            r,
            'Internet Inbound (0.0.0.0/0)',
            'Medium',
            `Rule "${r.name}" permits inbound traffic from ${r.source} (entire internet) to ${r.destination}.`,
            'Restrict source CIDRs to known corporate/VPN egress IPs instead of 0.0.0.0/0.',
          );
        } else if (internetInbound && anyPort) {
          pushFinding(
            r,
            'Internet Inbound (0.0.0.0/0)',
            'Critical',
            `Rule "${r.name}" permits unrestricted internet inbound (${r.source}) on all ports to ${r.destination}.`,
            'Limit destination ports strictly to required public services (e.g. 443) behind a WAF/load balancer.',
          );
        } else if (internetInbound) {
          pushFinding(
            r,
            'Internet Inbound (0.0.0.0/0)',
            'Medium',
            `Rule "${r.name}" permits inbound traffic from 0.0.0.0/0 (entire internet) on port/service ${r.port} to ${r.destination}.`,
            'Confirm this service is intentionally internet-facing; if internal, restrict to RFC1918 or partner IPs.',
          );
        }

        if (!internetInbound && riskyPorts.length > 0 && anyDst) {
          pushFinding(
            r,
            'Risky Port Exposed',
            'High',
            `Rule "${r.name}" exposes sensitive port(s) (${riskyPorts.join(', ')}) toward wildcard destination (${r.destination}).`,
            'Scope destination strictly to specific management or database host/subnet objects.',
          );
        }

        if (broadCidrs.length > 0 && r.direction !== 'outbound') {
          pushFinding(
            r,
            'Overly Broad CIDR',
            'High',
            `Rule "${r.name}" uses an overly broad source CIDR (${broadCidrs.join(', ')}, prefix shorter than /16).`,
            'Narrow source subnets to the exact /24 or host-level CIDRs required by the workload.',
          );
        }
      }

      // Cleartext / legacy protocols
      if (/\b(23|telnet|21|ftp|161|snmp)\b/i.test(r.port)) {
        pushFinding(
          r,
          'Insecure Protocol',
          'Medium',
          `Rule "${r.name}" permits cleartext/legacy protocol (${r.port}).`,
          'Migrate from Telnet/FTP/SNMPv2c to SSH, SFTP, or SNMPv3 with authentication and encryption.',
        );
      }
    }

    // 6. Order-aware Shadowed, Redundant, and Overlap checks
    for (let prevIdx = 0; prevIdx < i; prevIdx++) {
      const earlier = rules[prevIdx];
      if (!earlier.enabled) continue;
      if (
        earlier.direction !== r.direction &&
        earlier.direction !== 'any' &&
        r.direction !== 'any'
      ) {
        continue;
      }

      const fullCover =
        addressCovers(earlier.source, r.source) &&
        addressCovers(earlier.destination, r.destination) &&
        portCovers(earlier.port, r.port);

      if (fullCover) {
        if (earlier.action !== r.action) {
          pushFinding(
            r,
            'Shadowed Rule',
            'High',
            `Rule "${r.name}" (#${r.index}, ${r.action.toUpperCase()}) is completely shadowed by earlier broader rule "${earlier.name}" (#${earlier.index}, ${earlier.action.toUpperCase()}) and will never be matched.`,
            `Move "${r.name}" above "${earlier.name}" if this ${r.action.toUpperCase()} exception is intended.`,
          );
        } else {
          pushFinding(
            r,
            'Redundant Rule',
            'Medium',
            `Rule "${r.name}" (#${r.index}, ${r.action.toUpperCase()}) is redundant because earlier rule "${earlier.name}" (#${earlier.index}) already permits/denies the same or broader traffic.`,
            `Consolidate or remove duplicate rule "${r.name}" to simplify policy evaluation.`,
          );
        }
        break;
      }

      // Partial overlap with conflicting action
      const partialOverlap =
        addressOverlaps(earlier.source, r.source) &&
        addressOverlaps(earlier.destination, r.destination) &&
        portOverlaps(earlier.port, r.port);

      if (partialOverlap && earlier.action !== r.action) {
        pushFinding(
          r,
          'Rule Overlap',
          'Medium',
          `Rule "${r.name}" (#${r.index}, ${r.action.toUpperCase()}) partially overlaps earlier conflicting rule "${earlier.name}" (#${earlier.index}, ${earlier.action.toUpperCase()}).`,
          `Audit evaluation order between "${earlier.name}" and "${r.name}" and make CIDR/port scopes disjoint where possible.`,
        );
        break;
      }
    }
  }

  const critical = findings.filter((f) => f.severity === 'Critical').length;
  const high = findings.filter((f) => f.severity === 'High').length;
  const medium = findings.filter((f) => f.severity === 'Medium').length;
  const low = findings.filter((f) => f.severity === 'Low').length;

  const riskScore = Math.min(100, critical * 25 + high * 12 + medium * 5 + low * 2);

  return {
    detectedFormat,
    dbPlatform: mapFormatToDbPlatform(detectedFormat),
    rules,
    findings,
    riskScore,
    summary: {
      totalRules: rules.length,
      critical,
      high,
      medium,
      low,
    },
  };
}

export function buildFirewallAuditMarkdown(rulesetName: string, audit: FirewallAuditResult): string {
  const lines = [
    `# Firewall Rule Review — ${rulesetName}`,
    '',
    `- **Detected Format:** ${audit.detectedFormat}`,
    `- **Rules Parsed:** ${audit.summary.totalRules}`,
    `- **Risk Score:** ${audit.riskScore}/100`,
    `- **Findings:** ${audit.summary.critical} Critical · ${audit.summary.high} High · ${audit.summary.medium} Medium · ${audit.summary.low} Low`,
    '',
    `## Findings (${audit.findings.length})`,
    '',
  ];

  if (audit.findings.length === 0) {
    lines.push('No policy issues detected.');
  } else {
    for (const f of audit.findings) {
      lines.push(`### [${f.severity}] #${f.ruleIndex} ${f.ruleName} — ${f.category}`);
      lines.push(`- **Issue:** ${f.explanation}`);
      lines.push(`- **Suggested Fix:** ${f.remediation}`);
      lines.push('');
    }
  }

  lines.push('## Normalized Rules');
  lines.push('');
  lines.push('| # | Name | Direction | Action | Source | Destination | Service/Port | Enabled | Hit Count | Comment |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of audit.rules) {
    lines.push(
      `| ${r.index} | ${r.name} | ${r.direction} | ${r.action.toUpperCase()} | ${r.source} | ${r.destination} | ${r.port} | ${r.enabled ? 'Yes' : 'No'} | ${r.hitCount ?? '—'} | ${r.comment ?? '—'} |`,
    );
  }
  return lines.join('\n');
}
