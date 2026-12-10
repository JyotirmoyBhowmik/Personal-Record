// In-browser Config & Log Analyzer Engine
// Supports Cisco IOS, Syslog, FortiGate, nginx/Apache, and Application Stack Traces.
// Includes error clustering, timeline & spike detection, comment/timestamp-ignoring config diff,
// security config lint rules, and sensitive-value redaction before optional AI summary.

export type LogFormat =
  | 'cisco_ios'
  | 'fortigate'
  | 'nginx'
  | 'apache'
  | 'syslog'
  | 'application';

export type LogSeverity = 'critical' | 'error' | 'warn' | 'info' | 'debug';

export interface ParsedLogEntry {
  lineNumber: number;
  timestamp: string | null;
  bucketKey: string;
  severity: LogSeverity;
  host: string | null;
  message: string;
  stackTrace?: string[];
  raw: string;
}

export interface LogErrorCluster {
  signature: string;
  count: number;
  severity: LogSeverity;
  sampleLine: string;
  firstLine: number;
}

export interface TimelineBucket {
  bucket: string;
  total: number;
  errors: number;
  warnings: number;
  isSpike: boolean;
}

export interface LogAnalysisResult {
  detectedFormat: LogFormat;
  totalLines: number;
  entries: ParsedLogEntry[];
  counts: {
    critical: number;
    error: number;
    warn: number;
    info: number;
    debug: number;
  };
  clusters: LogErrorCluster[];
  timeline: TimelineBucket[];
  spikes: TimelineBucket[];
  uniqueIps: string[];
  localCauses: string[];
}

export interface ConfigDiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
  leftLine?: number;
  rightLine?: number;
}

export interface ConfigLintFinding {
  id: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  rule: string;
  line?: number;
  detail: string;
  remediation: string;
}

export function detectLogFormat(raw: string): LogFormat {
  const sample = raw.slice(0, 4000);
  if (/%[A-Z0-9_]+-[0-7]-[A-Z0-9_]+:/i.test(sample)) return 'cisco_ios';
  if (/\bdate=\d{4}-\d{2}-\d{2}\s+time=\d{2}:\d{2}:\d{2}\b/i.test(sample) && /\blogid=/i.test(sample)) {
    return 'fortigate';
  }
  if (/\b(?:GET|POST|PUT|DELETE|HEAD)\s+\/\S*\s+HTTP\/[12](?:\.\d)?"\s+\d{3}\b/i.test(sample)) {
    return /nginx/i.test(sample) ? 'nginx' : 'apache';
  }
  if (/(?:^\s+at\s+\S+\s*\(|Traceback \(most recent call last\)|Exception:|Error:)/m.test(sample)) {
    return 'application';
  }
  if (/^(?:<\d{1,3}>)?(?:[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})/m.test(sample)) {
    return 'syslog';
  }
  return 'application';
}

function classifySeverity(line: string, format: LogFormat): LogSeverity {
  if (format === 'cisco_ios') {
    const m = line.match(/%[A-Z0-9_]+-([0-7])-[A-Z0-9_]+:/i);
    if (m) {
      const lvl = Number(m[1]);
      if (lvl <= 2) return 'critical';
      if (lvl === 3) return 'error';
      if (lvl === 4) return 'warn';
      if (lvl <= 6) return 'info';
      return 'debug';
    }
  }
  if (format === 'fortigate') {
    const m = line.match(/\blevel="?([a-z]+)"?/i);
    if (m) {
      const lv = m[1].toLowerCase();
      if (lv === 'emergency' || lv === 'alert' || lv === 'critical') return 'critical';
      if (lv === 'error') return 'error';
      if (lv === 'warning') return 'warn';
      if (lv === 'debug') return 'debug';
      return 'info';
    }
  }
  if (format === 'nginx' || format === 'apache') {
    const statusMatch = line.match(/"\s+(\d{3})\s+/);
    if (statusMatch) {
      const code = Number(statusMatch[1]);
      if (code >= 500) return 'error';
      if (code >= 400) return 'warn';
      return 'info';
    }
  }
  if (/\b(fatal|emerg|alert|crit|critical|panic|segfault)\b/i.test(line)) return 'critical';
  if (/\b(err|error|exception|failed|failure|down|expired|denied|refused|timeout|timed out|traceback)\b/i.test(line)) {
    return 'error';
  }
  if (/\b(warn|warning|flap|retry|degraded|slow|high latency)\b/i.test(line)) return 'warn';
  if (/\b(debug|trace)\b/i.test(line)) return 'debug';
  return 'info';
}

function extractTimestampAndBucket(line: string): { timestamp: string | null; bucket: string } {
  // ISO 8601: 2026-12-09T02:14:01Z or 2026-12-09 02:14:01
  const iso = line.match(/(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2})(?::\d{2})?/);
  if (iso) {
    return { timestamp: iso[0], bucket: iso[1].replace('T', ' ') };
  }
  // FortiGate: date=2026-12-09 time=02:14:01
  const fg = line.match(/date=(\d{4}-\d{2}-\d{2})\s+time=(\d{2}:\d{2}):\d{2}/);
  if (fg) {
    return { timestamp: `${fg[1]} ${fg[2]}`, bucket: `${fg[1]} ${fg[2]}` };
  }
  // Syslog / Cisco: Dec 09 02:14:01
  const sys = line.match(/\b([A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2})(?::\d{2})?\b/);
  if (sys) {
    return { timestamp: sys[0], bucket: sys[1] };
  }
  // nginx / Apache: [09/Dec/2026:02:14:01 +0530]
  const web = line.match(/\[(\d{2}\/[A-Z][a-z]{2}\/\d{4}:\d{2}:\d{2}):\d{2}/);
  if (web) {
    return { timestamp: web[1], bucket: web[1] };
  }
  return { timestamp: null, bucket: 'Unstamped' };
}

export function normalizeLogMessageForClustering(message: string): string {
  return message
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<UUID>')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g, '<IP>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<HEX>')
    .replace(/\b[0-9a-f]{16,}\b/gi, '<HASH>')
    .replace(/\b(?:id|req|pid|port|session|seq|tid|user|uid|fd)[=:#]\s*[A-Za-z0-9_-]+/gi, (m) => {
      const key = m.split(/[=:#]/)[0];
      return `${key}=<ID>`;
    })
    .replace(/\b\d+(?:\.\d+)?\b/g, '<NUM>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function analyzeLogs(raw: string): LogAnalysisResult {
  const detectedFormat = detectLogFormat(raw);
  const rawLines = raw.split(/\r?\n/);
  const entries: ParsedLogEntry[] = [];
  const uniqueIps = new Set<string>();

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Fold indented stack trace continuation lines onto previous entry
    const isStackFrame =
      /^\s+(?:at\s+|File\s+"|Caused by:|\.\.\.\s+\d+\s+more)/i.test(line) &&
      entries.length > 0;
    if (isStackFrame) {
      const prev = entries[entries.length - 1];
      if (!prev.stackTrace) prev.stackTrace = [];
      prev.stackTrace.push(trimmed);
      continue;
    }

    const { timestamp, bucket } = extractTimestampAndBucket(trimmed);
    const severity = classifySeverity(trimmed, detectedFormat);
    const ips = trimmed.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g);
    if (ips) ips.forEach((ip) => uniqueIps.add(ip));

    // Strip leading timestamp and host to get core message
    let msg = trimmed;
    if (timestamp && msg.startsWith(timestamp)) {
      msg = msg.slice(timestamp.length).trim();
    }
    let host: string | null = null;
    if (detectedFormat === 'cisco_ios' || detectedFormat === 'syslog') {
      const hm = msg.match(/^([a-zA-Z0-9._-]+)\s+(.*)$/);
      if (hm && !hm[1].startsWith('%')) {
        host = hm[1];
        msg = hm[2];
      }
    }

    entries.push({
      lineNumber: i + 1,
      timestamp,
      bucketKey: bucket,
      severity,
      host,
      message: msg,
      raw: trimmed,
    });
  }

  const counts = {
    critical: entries.filter((e) => e.severity === 'critical').length,
    error: entries.filter((e) => e.severity === 'error').length,
    warn: entries.filter((e) => e.severity === 'warn').length,
    info: entries.filter((e) => e.severity === 'info').length,
    debug: entries.filter((e) => e.severity === 'debug').length,
  };

  // Cluster errors & criticals (and warnings if no errors exist)
  const clusterMap = new Map<string, LogErrorCluster>();
  const clusterCandidates = entries.filter(
    (e) => e.severity === 'critical' || e.severity === 'error' || e.severity === 'warn',
  );
  for (const e of clusterCandidates) {
    const sig = normalizeLogMessageForClustering(e.message);
    const existing = clusterMap.get(sig);
    if (existing) {
      existing.count++;
      if (e.severity === 'critical') existing.severity = 'critical';
    } else {
      clusterMap.set(sig, {
        signature: sig,
        count: 1,
        severity: e.severity,
        sampleLine: e.raw,
        firstLine: e.lineNumber,
      });
    }
  }
  const clusters = Array.from(clusterMap.values()).sort((a, b) => b.count - a.count);

  // Build timeline buckets & detect spikes
  const bucketMap = new Map<string, { total: number; errors: number; warnings: number }>();
  for (const e of entries) {
    const curr = bucketMap.get(e.bucketKey) || { total: 0, errors: 0, warnings: 0 };
    curr.total++;
    if (e.severity === 'critical' || e.severity === 'error') curr.errors++;
    if (e.severity === 'warn') curr.warnings++;
    bucketMap.set(e.bucketKey, curr);
  }
  const bucketEntries = Array.from(bucketMap.entries());
  const totalErrorSum = bucketEntries.reduce((s, [, b]) => s + b.errors, 0);

  const timeline: TimelineBucket[] = bucketEntries.map(([bucket, stats]) => {
    const otherCount = bucketEntries.length - 1;
    const otherAvg = otherCount > 0 ? (totalErrorSum - stats.errors) / otherCount : 0;
    const baseline = Math.max(1, otherAvg);
    return {
      bucket,
      ...stats,
      isSpike: bucketEntries.length >= 2 && stats.errors >= 3 && stats.errors >= baseline * 2,
    };
  });
  const spikes = timeline.filter((t) => t.isSpike);

  // Instant deterministic local root-cause heuristics
  const localCauses: string[] = [];
  if (/bgp.*hold time expired/i.test(raw)) {
    localCauses.push('BGP Hold Timer expired — check Layer-1 optics/transceiver health, MTU mismatch, or CoPP throttling.');
  }
  if (/lineproto.*down|changed state to down|link down/i.test(raw)) {
    localCauses.push('Interface / Line protocol flap detected — run `show interfaces transceiver detail` and check CRC counters.');
  }
  if (/ospf.*dead timer|from full to down/i.test(raw)) {
    localCauses.push('OSPF adjacency lost — correlate with upstream interface flap or hello/dead timer mismatch.');
  }
  if (/brute-force|failed password|authentication fail|invalid user/i.test(raw)) {
    localCauses.push('Repeated authentication failures — verify source IP legitimacy and enforce ACL / rate-limiting on management plane.');
  }
  if (/upstream timed out|502 bad gateway|504 gateway/i.test(raw)) {
    localCauses.push('HTTP 502/504 upstream timeout — inspect backend saturation, connection pool limits, and proxy_read_timeout.');
  }
  if (/out of memory|oom|java\.lang\.outofmemoryerror|heap/i.test(raw)) {
    localCauses.push('Memory exhaustion / OOM event — inspect heap limits, memory leaks, and container cgroup limits.');
  }
  if (spikes.length > 0) {
    localCauses.push(
      `Error spike detected in ${spikes.length} time bucket(s): ${spikes.map((s) => `${s.bucket} (${s.errors} errors)`).join(', ')}.`,
    );
  }

  return {
    detectedFormat,
    totalLines: entries.length,
    entries,
    counts,
    clusters,
    timeline,
    spikes,
    uniqueIps: Array.from(uniqueIps),
    localCauses,
  };
}

// ---------------------------------------------------------------------------
// Config Diff (Ignoring Comments & Timestamps)
// ---------------------------------------------------------------------------

function normalizeConfigLines(configText: string): Array<{ origLine: number; text: string }> {
  const out: Array<{ origLine: number; text: string }> = [];
  const lines = configText.split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    // Ignore comments (!, #, //, --)
    if (
      trimmed.startsWith('!') ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('//') ||
      trimmed.startsWith('--')
    ) {
      return;
    }
    // Ignore volatile metadata / timestamps (Cisco IOS, FortiGate, etc.)
    if (
      /^(?:Last configuration change|NVRAM config last updated|ntp clock-period|Current configuration\s*:|Building configuration|#config-version|set uuid\s|set conf_file_ver)/i.test(
        trimmed,
      )
    ) {
      return;
    }
    out.push({ origLine: idx + 1, text: trimmed });
  });
  return out;
}

export function diffConfigsIgnoringNoise(baseline: string, target: string): {
  lines: ConfigDiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
} {
  const left = normalizeConfigLines(baseline);
  const right = normalizeConfigLines(target);

  // LCS dynamic programming for clean order-preserving diff
  const m = left.length;
  const n = right.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (left[i].text === right[j].text) dp[i][j] = 1 + dp[i + 1][j + 1];
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const diff: ConfigDiffLine[] = [];
  let i = 0;
  let j = 0;
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;

  while (i < m && j < n) {
    if (left[i].text === right[j].text) {
      diff.push({
        type: 'same',
        text: left[i].text,
        leftLine: left[i].origLine,
        rightLine: right[j].origLine,
      });
      unchangedCount++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diff.push({ type: 'removed', text: left[i].text, leftLine: left[i].origLine });
      removedCount++;
      i++;
    } else {
      diff.push({ type: 'added', text: right[j].text, rightLine: right[j].origLine });
      addedCount++;
      j++;
    }
  }
  while (i < m) {
    diff.push({ type: 'removed', text: left[i].text, leftLine: left[i].origLine });
    removedCount++;
    i++;
  }
  while (j < n) {
    diff.push({ type: 'added', text: right[j].text, rightLine: right[j].origLine });
    addedCount++;
    j++;
  }

  return { lines: diff, addedCount, removedCount, unchangedCount };
}

// ---------------------------------------------------------------------------
// Config Security Linter (Cisco IOS, FortiGate, General Network Devices)
// ---------------------------------------------------------------------------

export function lintDeviceConfig(configText: string): ConfigLintFinding[] {
  const findings: ConfigLintFinding[] = [];
  if (!configText.trim()) return findings;
  const lines = configText.split(/\r?\n/);

  const findLine = (re: RegExp): number | undefined => {
    const idx = lines.findIndex((l) => re.test(l));
    return idx >= 0 ? idx + 1 : undefined;
  };

  // 1. Telnet enabled (Cisco IOS or FortiGate allowaccess)
  const telnetLine = findLine(/(?:transport input[^\n]*\btelnet\b|set allowaccess[^\n]*\btelnet\b)/i);
  if (telnetLine) {
    findings.push({
      id: 'lint-telnet',
      severity: 'Critical',
      rule: 'Telnet Enabled',
      line: telnetLine,
      detail: 'Cleartext Telnet management access is enabled.',
      remediation: 'Restrict VTY lines to `transport input ssh` (or remove `telnet` from FortiGate `set allowaccess`).',
    });
  }

  // 2. Weak SNMP community strings (public / private)
  const snmpLine = findLine(/snmp-server community\s+(?:public|private)\b|set name\s+"?(?:public|private)"?/i);
  if (snmpLine) {
    findings.push({
      id: 'lint-snmp',
      severity: 'Critical',
      rule: 'Weak SNMP Community String',
      line: snmpLine,
      detail: 'Default/weak SNMP v1/v2c community ("public" or "private") configured.',
      remediation: 'Remove default communities and migrate to SNMPv3 with authPriv (SHA-256 + AES-128).',
    });
  }

  // 3. Unencrypted HTTP management server
  const httpLine = findLine(/^\s*ip http server\b|set allowaccess[^\n]*\bhttp\b/i);
  if (httpLine && !/^\s*no ip http server\b/im.test(configText)) {
    findings.push({
      id: 'lint-http',
      severity: 'High',
      rule: 'Unencrypted HTTP Management',
      line: httpLine,
      detail: 'Plaintext HTTP management interface is enabled.',
      remediation: 'Disable HTTP (`no ip http server`) and enforce HTTPS with TLS 1.2+.',
    });
  }

  // 4. Weak password encryption / Type 0 or Type 7 passwords
  const pwdLine = findLine(/no service password-encryption|password\s+[07]\s+\S+/i);
  if (pwdLine) {
    findings.push({
      id: 'lint-pwd-enc',
      severity: 'High',
      rule: 'Weak or Cleartext Password Storage',
      line: pwdLine,
      detail: 'Configuration disables password encryption or uses reversible Type 0/7 passwords.',
      remediation: 'Enable `service password-encryption` and use `enable secret` / Type 8 or 9 (scrypt/PBKDF2) hashes.',
    });
  }

  // 5. SSH v1 enabled
  const ssh1Line = findLine(/ip ssh version\s+1\b/i);
  if (ssh1Line) {
    findings.push({
      id: 'lint-ssh1',
      severity: 'High',
      rule: 'Legacy SSHv1 Configured',
      line: ssh1Line,
      detail: 'Deprecated SSH version 1 is configured.',
      remediation: 'Enforce `ip ssh version 2` with strong ciphers.',
    });
  }

  // 6. Missing remote logging / syslog host
  const hasLogging =
    /\blogging\s+(?:host\s+)?\d+\.\d+\.\d+\.\d+|\bconfig log syslogd\b|\baccess_log\b|\berror_log\b/i.test(
      configText,
    );
  if (!hasLogging) {
    findings.push({
      id: 'lint-no-logging',
      severity: 'Medium',
      rule: 'No Remote Syslog / Logging Configured',
      detail: 'No external syslog server or remote logging destination was found in the configuration.',
      remediation: 'Configure `logging host <siem-ip>` (or FortiGate `config log syslogd setting`) for centralized audit retention.',
    });
  }

  // 7. Missing NTP server
  const hasNtp = /\bntp server\b|\bconfig system ntp\b|\bset ntpsync enable\b/i.test(configText);
  if (!hasNtp) {
    findings.push({
      id: 'lint-no-ntp',
      severity: 'Medium',
      rule: 'No NTP Time Synchronization',
      detail: 'No NTP server configuration detected — inaccurate timestamps impair incident correlation and TLS checks.',
      remediation: 'Add redundant authenticated NTP servers (`ntp server <ip>`).',
    });
  }

  return findings;
}

// ---------------------------------------------------------------------------
// Redaction Before Optional AI Summary
// ---------------------------------------------------------------------------

export function redactSensitiveLogText(text: string): {
  redacted: string;
  replacements: number;
} {
  let replacements = 0;
  let out = text;

  // Mask emails
  out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, () => {
    replacements++;
    return '[REDACTED_EMAIL]';
  });

  // Mask IPv4 addresses
  out = out.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, () => {
    replacements++;
    return '[REDACTED_IP]';
  });

  // Mask IPv6 addresses
  out = out.replace(/\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b/gi, () => {
    replacements++;
    return '[REDACTED_IPV6]';
  });

  // Mask internal hostnames (e.g. core-sw-01.corp.internal, dc-blr-fw01)
  out = out.replace(
    /\b(?:[a-z0-9-]+\.)+(?:internal|local|corp|lan|intranet|home\.arpa)\b/gi,
    () => {
      replacements++;
      return '[REDACTED_HOST]';
    },
  );
  out = out.replace(
    /\b(?:core|edge|dc|fw|sw|rtr|srv|db|prod|stg)-[a-z0-9-]{2,}\b/gi,
    () => {
      replacements++;
      return '[REDACTED_HOST]';
    },
  );

  // Mask Bearer tokens / passwords
  out = out.replace(/(?:Bearer\s+|password[=:]\s*)\S+/gi, () => {
    replacements++;
    return '[REDACTED_SECRET]';
  });

  return { redacted: out, replacements };
}
