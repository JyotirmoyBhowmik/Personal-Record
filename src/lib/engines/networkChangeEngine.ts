// Network Change Planner Engine: Templates, RFC 5545 .ics export, Markdown report & Comms Drafts

export type ChangePhase = 'Pre-Check' | 'Execution' | 'Post-Check' | 'Rollback';

export type ChangeStatus =
  | 'draft'
  | 'cab_review'
  | 'approved'
  | 'in_progress'
  | 'completed'
  | 'rolled_back'
  | 'cancelled';

export interface ChangeCheckStep {
  id: string;
  phase: ChangePhase;
  description: string;
  command: string;
  done: boolean;
  completedAt?: string;
  evidenceNote?: string;
}

export interface NetworkChangeRecord {
  id: string;
  rfcNumber: string;
  title: string;
  systems: string;
  environment: 'production' | 'staging' | 'core_wan' | 'datacenter' | 'cloud_vpc' | 'dr';
  windowStart: string; // ISO datetime-local e.g. 2026-12-13T01:00
  windowEnd: string; // ISO datetime-local e.g. 2026-12-13T04:00
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  owner: string;
  approver: string;
  status: ChangeStatus;
  rollbackTrigger: string;
  steps: ChangeCheckStep[];
  createdAt?: string;
  updatedAt?: string;
}

export const CHANGE_PHASES: ChangePhase[] = ['Pre-Check', 'Execution', 'Post-Check', 'Rollback'];

export const CHANGE_STATUSES: Array<{ value: ChangeStatus; label: string }> = [
  { value: 'draft', label: 'Draft' },
  { value: 'cab_review', label: 'CAB Review' },
  { value: 'approved', label: 'Approved' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'rolled_back', label: 'Rolled Back' },
  { value: 'cancelled', label: 'Cancelled' },
];

export type ChangeTemplateKey = 'firewall-rule-add' | 'vlan-change' | 'router-switch-upgrade';

function nextRfcNumber(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return `CHG-${10000 + (buf[0] % 90000)}`;
}

export function createChangeFromTemplate(
  template: ChangeTemplateKey,
  idPrefix: string,
): Omit<NetworkChangeRecord, 'id'> {
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000);
  const datePart = tomorrow.toISOString().slice(0, 10);

  if (template === 'firewall-rule-add') {
    return {
      rfcNumber: nextRfcNumber(),
      title: 'Firewall Rule Addition — App-to-DB Least Privilege Policy',
      systems: 'DC-BLR-FW01 / DC-BLR-FW02 (PAN-OS HA Pair)',
      environment: 'production',
      windowStart: `${datePart}T02:00`,
      windowEnd: `${datePart}T03:00`,
      riskLevel: 'medium',
      owner: 'Change Owner',
      approver: 'SecOps Lead',
      status: 'draft',
      rollbackTrigger: 'Any unexpected drop on existing production flows or policy commit validation error.',
      steps: [
        {
          id: `${idPrefix}-1`,
          phase: 'Pre-Check',
          description: 'Export running XML config snapshot and confirm HA state is synchronized',
          command: 'show high-availability state; save config to pre-rule-chg.xml',
          done: false,
        },
        {
          id: `${idPrefix}-2`,
          phase: 'Pre-Check',
          description: 'Verify current security policy match shows implicit deny for target flow',
          command: 'test security-policy-match from trust to dmz source 10.20.1.0/24 destination 10.20.5.10 protocol 6 destination-port 5432',
          done: false,
        },
        {
          id: `${idPrefix}-3`,
          phase: 'Execution',
          description: 'Add scoped security rule with session-end logging and change ticket description',
          command: 'set rulebase security rules ALLOW-APP-PGSQL source 10.20.1.0/24 destination 10.20.5.10 service tcp-5432 action allow log-end yes',
          done: false,
        },
        {
          id: `${idPrefix}-4`,
          phase: 'Execution',
          description: 'Validate and commit candidate configuration',
          command: 'validate full; commit description "RFC firewall rule add"',
          done: false,
        },
        {
          id: `${idPrefix}-5`,
          phase: 'Post-Check',
          description: 'Confirm application connectivity and verify traffic logs show allowed sessions',
          command: 'show log traffic direction equal backward nlogs 10',
          done: false,
        },
        {
          id: `${idPrefix}-6`,
          phase: 'Rollback',
          description: 'Load pre-change config snapshot and commit to restore prior policy state',
          command: 'load config from pre-rule-chg.xml; commit',
          done: false,
        },
      ],
    };
  }

  if (template === 'vlan-change') {
    return {
      rfcNumber: nextRfcNumber(),
      title: 'VLAN Provisioning & Trunk Allowed-List Update',
      systems: 'DIST-SW-01, DIST-SW-02, ACCESS-SW-04',
      environment: 'datacenter',
      windowStart: `${datePart}T01:30`,
      windowEnd: `${datePart}T03:00`,
      riskLevel: 'medium',
      owner: 'Change Owner',
      approver: 'Network Lead',
      status: 'draft',
      rollbackTrigger: 'STP topology change storm, loss of SVI reachability, or trunk flapping > 30 seconds.',
      steps: [
        {
          id: `${idPrefix}-1`,
          phase: 'Pre-Check',
          description: 'Save startup config and record Spanning Tree root bridge + active trunk VLANs',
          command: 'write memory; show spanning-tree summary; show interfaces trunk',
          done: false,
        },
        {
          id: `${idPrefix}-2`,
          phase: 'Execution',
          description: 'Create new VLAN ID and append to uplink trunks using ADD keyword (never overwrite)',
          command: 'vlan 240; name APP-WORKLOAD; interface Po10; switchport trunk allowed vlan add 240',
          done: false,
        },
        {
          id: `${idPrefix}-3`,
          phase: 'Execution',
          description: 'Configure HSRP/VRRP SVI gateway on distribution switches',
          command: 'interface Vlan240; ip address 10.240.0.2 255.255.255.0; standby 240 ip 10.240.0.1',
          done: false,
        },
        {
          id: `${idPrefix}-4`,
          phase: 'Post-Check',
          description: 'Verify HSRP active/standby, ARP learning, and east-west ping from test host',
          command: 'show standby brief; show mac address-table vlan 240; show ip arp vlan 240',
          done: false,
        },
        {
          id: `${idPrefix}-5`,
          phase: 'Rollback',
          description: 'Remove VLAN 240 from trunk allowed list and shut SVI',
          command: 'interface Po10; switchport trunk allowed vlan remove 240; interface Vlan240; shutdown',
          done: false,
        },
      ],
    };
  }

  // router-switch-upgrade
  return {
    rfcNumber: nextRfcNumber(),
    title: 'Core Router / Switch Firmware Upgrade & HA Failover',
    systems: 'CORE-RTR-01 / CORE-RTR-02 (BGP + OSPF Dual-Homed)',
    environment: 'core_wan',
    windowStart: `${datePart}T01:00`,
    windowEnd: `${datePart}T04:00`,
    riskLevel: 'high',
    owner: 'Change Owner',
    approver: 'Infrastructure CAB',
    status: 'draft',
    rollbackTrigger: 'Packet loss > 2% for 5 minutes or BGP peer fails to reach Established within 10 minutes.',
    steps: [
      {
        id: `${idPrefix}-1`,
        phase: 'Pre-Check',
        description: 'Verify SHA-256 image checksum on flash and archive running-config off-box',
        command: 'verify /sha256 flash:firmware.bin; copy running-config scp://backup/pre-upg.cfg',
        done: false,
      },
      {
        id: `${idPrefix}-2`,
        phase: 'Pre-Check',
        description: 'Capture BGP neighbor counts, OSPF adjacencies, and interface error baselines',
        command: 'show bgp all summary; show ip ospf neighbor; show interfaces status',
        done: false,
      },
      {
        id: `${idPrefix}-3`,
        phase: 'Execution',
        description: 'Drain traffic off secondary peer (BGP graceful shutdown / max-metric) and install upgrade',
        command: 'install add file flash:firmware.bin activate commit',
        done: false,
      },
      {
        id: `${idPrefix}-4`,
        phase: 'Execution',
        description: 'Verify upgraded peer returns cleanly, then repeat on primary peer',
        command: 'show version; show bgp all summary',
        done: false,
      },
      {
        id: `${idPrefix}-5`,
        phase: 'Post-Check',
        description: 'Confirm prefix count matches baseline, zero critical syslog errors, synthetic probes green',
        command: 'show ip route summary; show logging last 50',
        done: false,
      },
      {
        id: `${idPrefix}-6`,
        phase: 'Rollback',
        description: 'Boot previous software package and restore pre-upgrade startup configuration',
        command: 'install rollback to committed; reload',
        done: false,
      },
    ],
  };
}

function formatIcsUtc(isoLocal: string): string {
  const dt = new Date(isoLocal);
  if (Number.isNaN(dt.getTime())) {
    const fallback = new Date(Date.now() + 24 * 3600 * 1000);
    return fallback.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }
  return dt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(val: string): string {
  return val
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function buildChangeIcsCalendar(plan: NetworkChangeRecord): string {
  const uid = `${plan.rfcNumber || plan.id}@personal-record.local`;
  const dtStamp = formatIcsUtc(new Date().toISOString());
  const dtStart = formatIcsUtc(plan.windowStart);
  const dtEnd = formatIcsUtc(plan.windowEnd);
  const desc = [
    `RFC: ${plan.rfcNumber}`,
    `Systems: ${plan.systems}`,
    `Risk: ${plan.riskLevel.toUpperCase()}`,
    `Owner: ${plan.owner}`,
    `Status: ${plan.status}`,
    `Rollback Trigger: ${plan.rollbackTrigger}`,
  ].join('\n');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Personal-Record//Network Change Planner//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(`[${plan.rfcNumber}] ${plan.title}`)}`,
    `DESCRIPTION:${escapeIcsText(desc)}`,
    `LOCATION:${escapeIcsText(plan.systems || plan.environment)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export function buildChangeMarkdownReport(plan: NetworkChangeRecord): string {
  const completedCount = plan.steps.filter((s) => s.done).length;
  const lines = [
    `# Network Change Report — ${plan.rfcNumber}`,
    '',
    `- **Title:** ${plan.title}`,
    `- **Status:** ${plan.status.toUpperCase()}`,
    `- **Environment:** ${plan.environment}`,
    `- **Systems / Scope:** ${plan.systems}`,
    `- **Window:** ${plan.windowStart} to ${plan.windowEnd}`,
    `- **Risk Level:** ${plan.riskLevel.toUpperCase()}`,
    `- **Owner / Implementer:** ${plan.owner}`,
    `- **Approver:** ${plan.approver || 'Pending'}`,
    `- **Checklist Progress:** ${completedCount}/${plan.steps.length} steps verified`,
    '',
    `## Rollback Trigger Criteria`,
    plan.rollbackTrigger || 'Not specified.',
    '',
  ];

  for (const phase of CHANGE_PHASES) {
    lines.push(`## ${phase}`);
    const phaseSteps = plan.steps.filter((s) => s.phase === phase);
    if (phaseSteps.length === 0) {
      lines.push('_No steps recorded._');
    } else {
      for (const s of phaseSteps) {
        const ts = s.completedAt ? ` — Verified at ${s.completedAt}` : '';
        lines.push(`- [${s.done ? 'x' : ' '}] **${s.description}**${ts}`);
        if (s.command) lines.push(`  - Command: \`${s.command}\``);
        if (s.evidenceNote) lines.push(`  - Evidence: ${s.evidenceNote}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function buildChangeCommsDraft(
  plan: NetworkChangeRecord,
  stage: 'advance-notice' | 'starting' | 'completed' | 'rolled-back',
): string {
  const windowStr = `${plan.windowStart.replace('T', ' ')} to ${plan.windowEnd.replace('T', ' ')}`;
  if (stage === 'advance-notice') {
    return [
      `Subject: [Scheduled Maintenance] ${plan.rfcNumber}: ${plan.title}`,
      '',
      'Hi Team,',
      '',
      `This is an advance notice for planned network maintenance (${plan.rfcNumber}).`,
      `- Change: ${plan.title}`,
      `- Affected Systems: ${plan.systems}`,
      `- Maintenance Window: ${windowStr}`,
      `- Risk Level: ${plan.riskLevel.toUpperCase()}`,
      `- Implementer: ${plan.owner}`,
      '',
      'A full pre-check, post-validation, and rollback plan has been prepared. Please reply if you have any freeze conflicts.',
      '',
      `Regards,\n${plan.owner}`,
    ].join('\n');
  }
  if (stage === 'starting') {
    return [
      `Subject: [STARTING] ${plan.rfcNumber}: ${plan.title}`,
      '',
      `Maintenance for ${plan.rfcNumber} (${plan.title}) on ${plan.systems} is starting now (${windowStr}).`,
      'Pre-checks and configuration backups have been captured. We will send an update upon completion.',
      '',
      `— ${plan.owner}`,
    ].join('\n');
  }
  if (stage === 'rolled-back') {
    return [
      `Subject: [ROLLED BACK] ${plan.rfcNumber}: ${plan.title}`,
      '',
      `Maintenance ${plan.rfcNumber} (${plan.title}) has been rolled back to its pre-change state.`,
      `- Trigger: ${plan.rollbackTrigger}`,
      `- Affected Systems: ${plan.systems}`,
      'All baseline services and monitoring checks are confirmed healthy. A follow-up root cause review will be scheduled.',
      '',
      `— ${plan.owner}`,
    ].join('\n');
  }
  const verified = plan.steps.filter((s) => s.done).length;
  return [
    `Subject: [COMPLETED] ${plan.rfcNumber}: ${plan.title}`,
    '',
    `Maintenance ${plan.rfcNumber} (${plan.title}) on ${plan.systems} has completed successfully.`,
    `- Verification: ${verified}/${plan.steps.length} checklist steps verified with post-checks green.`,
    '- Impact: No lingering alerts observed.',
    '',
    `Regards,\n${plan.owner}`,
  ].join('\n');
}
