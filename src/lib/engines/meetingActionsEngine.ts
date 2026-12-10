import { redactSensitiveLogText } from './configLogEngine';

export type ActionPriority = 'low' | 'medium' | 'high' | 'critical';
export type ActionStatus = 'open' | 'in_progress' | 'blocked' | 'done';
export type MeetingStatus = 'draft' | 'actions_open' | 'completed';

export interface ParsedActionDraft {
  id: string;
  title: string;
  ownerName: string;
  dueDate: string;
  priority: ActionPriority;
  status: ActionStatus;
}

export interface MeetingExtractionResult {
  title: string;
  meetingDate: string;
  attendees: string[];
  decisions: string[];
  risks: string[];
  actions: ParsedActionDraft[];
  summaryMarkdown: string;
  followUpEmail: string;
}

export interface MeetingRecordModel {
  id: string;
  title: string;
  meetingDate: string;
  attendees: string[];
  transcriptText?: string | null;
  summaryMarkdown?: string | null;
  decisions: string[];
  status: MeetingStatus;
  meta?: {
    risks?: string[];
    followUpEmail?: string;
    redactionCount?: number;
    aiEnhanced?: boolean;
  };
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface MeetingActionRecordModel {
  id: string;
  meetingId?: string | null;
  title: string;
  ownerName: string;
  dueDate?: string | null;
  priority: ActionPriority;
  status: ActionStatus;
  meta?: {
    meetingTitle?: string;
    notes?: string;
  };
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export const SAMPLE_MEETING_NOTES = `Meeting: Core WAN & Azure Hub-Spoke CAB Sync
Attendees: Jyotirmoy, Rahul, Priya, Sneha, Vikram
Decision: Approve BGP dual-homed cutover for Mumbai DC during Saturday 02:00 IST maintenance window.
Decision: Standardize FortiGate IPSec IKEv2 profiles across all 14 branch sites.
Risk: Secondary ISP fiber termination in Pune branch is still awaiting handoff confirmation.
- [ ] Rahul to validate Palo Alto HA failover script and upload rollback checklist by 2026-12-18 (high)
- [ ] Priya will update Azure Route Server UDRs for prod-spoke-02 before Friday (critical)
- [ ] @Sneha verify TLS 1.3 cipher policy on gateway ingress by tomorrow
Action: Vikram needs to share vendor SLA credit memo with finance by next week (low)
- [ ] Jyotirmoy to publish final CAB minutes and notify NOC team today`;

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizeDueDateExpression(rawText: string, baseDateIso?: string): string {
  const base =
    baseDateIso && /^\d{4}-\d{2}-\d{2}$/.test(baseDateIso)
      ? new Date(`${baseDateIso}T00:00:00`)
      : new Date();
  const lower = rawText.toLowerCase();

  // Explicit ISO YYYY-MM-DD
  const isoMatch = rawText.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  // Explicit DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = rawText.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
  if (dmyMatch) {
    const dd = dmyMatch[1].padStart(2, '0');
    const mm = dmyMatch[2].padStart(2, '0');
    const yyyy = dmyMatch[3];
    return `${yyyy}-${mm}-${dd}`;
  }

  // Relative phrases
  if (/\b(today|eod|end of day|asap)\b/.test(lower)) {
    return toIsoDate(base);
  }
  if (/\btomorrow\b/.test(lower)) {
    const next = new Date(base);
    next.setDate(next.getDate() + 1);
    return toIsoDate(next);
  }
  if (/\b(next week|in a week)\b/.test(lower)) {
    const next = new Date(base);
    next.setDate(next.getDate() + 7);
    return toIsoDate(next);
  }
  if (/\b(eow|end of week)\b/.test(lower)) {
    const next = new Date(base);
    const diff = (5 - next.getDay() + 7) % 7 || 7;
    next.setDate(next.getDate() + diff);
    return toIsoDate(next);
  }
  const inDaysMatch = lower.match(/\bin\s+(\d{1,2})\s+days?\b/);
  if (inDaysMatch) {
    const next = new Date(base);
    next.setDate(next.getDate() + Number(inDaysMatch[1]));
    return toIsoDate(next);
  }

  // Weekday names (e.g., "by Friday", "before Monday")
  for (const [dayName, targetDow] of Object.entries(WEEKDAYS)) {
    const regex = new RegExp(`\\b(?:by|before|on|next)?\\s*${dayName}\\b`, 'i');
    if (regex.test(lower)) {
      const next = new Date(base);
      let diff = (targetDow - next.getDay() + 7) % 7;
      if (diff === 0) diff = 7;
      next.setDate(next.getDate() + diff);
      return toIsoDate(next);
    }
  }

  return '';
}

export function inferActionPriority(text: string): ActionPriority {
  const lower = text.toLowerCase();
  if (/\b(critical|urgent|blocker|sev-?1|p0|asap|immediately|emergency)\b/.test(lower)) {
    return 'critical';
  }
  if (/\b(high|important|p1|sev-?2|today|eod|priority)\b/.test(lower)) {
    return 'high';
  }
  if (/\b(low|minor|optional|nice to have|p3|when free)\b/.test(lower)) {
    return 'low';
  }
  return 'medium';
}

function cleanActionTitle(line: string): string {
  return line
    .replace(/^\s*[-*•]\s*(\[[ xX]\]\s*)?/, '')
    .replace(/^\s*\d+\.\s*/, '')
    .replace(/^(?:action(?:\s+item)?|todo|task|follow[- ]?up)\s*:\s*/i, '')
    .replace(/\((?:critical|high|medium|low|p[0-3]|urgent)\)\s*$/i, '')
    .trim();
}

export function extractMeetingStructure(
  rawNotes: string,
  options?: { title?: string; meetingDate?: string },
): MeetingExtractionResult {
  const lines = rawNotes
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const meetingDate =
    options?.meetingDate && /^\d{4}-\d{2}-\d{2}$/.test(options.meetingDate)
      ? options.meetingDate
      : toIsoDate(new Date());

  let detectedTitle = (options?.title || '').trim();
  const attendeeSet = new Set<string>();
  const decisions: string[] = [];
  const risks: string[] = [];
  const actions: ParsedActionDraft[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Title header
    const titleMatch = line.match(/^(?:meeting|title|subject|topic)\s*:\s*(.+)$/i);
    if (titleMatch && !detectedTitle) {
      detectedTitle = titleMatch[1].trim();
      continue;
    }

    // Attendees header
    const attendeesMatch = line.match(/^(?:attendees|participants|present|people)\s*:\s*(.+)$/i);
    if (attendeesMatch) {
      attendeesMatch[1]
        .split(/[,;&]/)
        .map((s) => s.replace(/^@/, '').trim())
        .filter((s) => s.length >= 2 && s.length <= 40)
        .forEach((a) => attendeeSet.add(a));
      continue;
    }

    // Decisions
    const decisionMatch = line.match(/^(?:[-*•]\s*)?(?:decision|decided|agreed|resolved|approved|conclusion)\s*:\s*(.+)$/i);
    if (decisionMatch) {
      decisions.push(decisionMatch[1].trim());
      continue;
    }

    // Risks / blockers
    const riskMatch = line.match(/^(?:[-*•]\s*)?(?:risk|blocker|concern|issue|warning)\s*:\s*(.+)$/i);
    if (riskMatch) {
      risks.push(riskMatch[1].trim());
      continue;
    }

    // Action items detection
    const isCheckbox = /^[-*•]\s*\[([ xX])\]\s+/.test(line);
    const isExplicitAction = /^(?:[-*•]\s*)?(?:action(?:\s+item)?|todo|task|follow[- ]?up)\s*:\s*/i.test(line);
    const hasMention = /@([A-Z][a-zA-Z0-9._-]{1,24})\b/.test(line);
    const hasOwnerVerb =
      /^[-*•]?\s*([A-Z][a-zA-Z]{1,20}(?:\s+[A-Z][a-zA-Z]{1,20})?)\s+(?:to|will|shall|needs to|should|must)\s+(.+)/.test(
        line,
      );

    if (isCheckbox || isExplicitAction || hasMention || hasOwnerVerb) {
      const done = /^[-*•]\s*\[[xX]\]/.test(line);
      const cleaned = cleanActionTitle(line);
      let ownerName = 'Unassigned';
      let taskText = cleaned;

      // Pattern 1: @Owner
      const mentionMatch = cleaned.match(/@([A-Za-z][A-Za-z0-9._-]{1,24})\b/);
      // Pattern 2: "Owner to/will/shall/needs to/should/must ..."
      const verbMatch = cleaned.match(
        /^([A-Z][a-zA-Z]{1,20}(?:\s+[A-Z][a-zA-Z]{1,20})?)\s+(?:to|will|shall|needs to|should|must)\s+(.+)/,
      );
      // Pattern 3: "Owner: task"
      const colonOwnerMatch = cleaned.match(/^([A-Z][a-zA-Z]{1,20})\s*[-–:]\s+(.+)/);

      if (mentionMatch) {
        ownerName = mentionMatch[1];
        taskText = cleaned.replace(mentionMatch[0], '').replace(/^[:\-\s]+/, '').trim();
      } else if (verbMatch) {
        ownerName = verbMatch[1].trim();
        taskText = verbMatch[2].trim();
      } else if (colonOwnerMatch && !/^(Note|Summary|Context|Update)$/i.test(colonOwnerMatch[1])) {
        ownerName = colonOwnerMatch[1].trim();
        taskText = colonOwnerMatch[2].trim();
      }

      if (ownerName !== 'Unassigned') {
        attendeeSet.add(ownerName);
      }

      const dueDate = normalizeDueDateExpression(cleaned, meetingDate);
      const priority = inferActionPriority(line);

      // Strip trailing date clauses cleanly only if taskText remains descriptive
      const normalizedTitle = taskText.replace(/\s+/g, ' ').trim();
      if (normalizedTitle.length >= 3) {
        actions.push({
          id: `draft-${i}-${Date.now().toString(36)}`,
          title: normalizedTitle,
          ownerName,
          dueDate,
          priority,
          status: done ? 'done' : 'open',
        });
      }
    }
  }

  const title = detectedTitle || 'Architecture & Operations Sync';
  const attendees = Array.from(attendeeSet);

  const summaryMarkdown = buildMeetingMinutesMarkdown(
    {
      title,
      meetingDate,
      attendees,
      decisions,
      meta: { risks },
    },
    actions,
  );

  const followUpEmail = buildFollowUpEmail({
    title,
    meetingDate,
    attendees,
    decisions,
    risks,
    actions,
  });

  return {
    title,
    meetingDate,
    attendees,
    decisions,
    risks,
    actions,
    summaryMarkdown,
    followUpEmail,
  };
}

export function buildFollowUpEmail(input: {
  title: string;
  meetingDate: string;
  attendees: string[];
  decisions: string[];
  risks: string[];
  actions: Array<{ title: string; ownerName: string; dueDate?: string | null; priority: ActionPriority; status: ActionStatus }>;
  signOff?: string;
}): string {
  const lines: string[] = [
    `Subject: Recap & Action Items — ${input.title} (${input.meetingDate})`,
    '',
    `Hi ${input.attendees.length ? input.attendees.join(', ') : 'Team'},`,
    '',
    `Thanks for joining today's ${input.title}. Here is the structured recap of decisions, risks, and next steps:`,
    '',
  ];

  if (input.decisions.length > 0) {
    lines.push('Key Decisions:');
    input.decisions.forEach((d, idx) => lines.push(`${idx + 1}. ${d}`));
    lines.push('');
  }

  if (input.actions.length > 0) {
    lines.push('Action Items:');
    input.actions.forEach((a) => {
      const dueStr = a.dueDate ? `Due ${a.dueDate}` : 'TBD';
      const statusTag = a.status === 'done' ? '[DONE] ' : '';
      lines.push(`- ${statusTag}${a.ownerName}: ${a.title} (${dueStr} · ${a.priority.toUpperCase()})`);
    });
    lines.push('');
  }

  if (input.risks.length > 0) {
    lines.push('Risks & Open Blockers:');
    input.risks.forEach((r) => lines.push(`- ${r}`));
    lines.push('');
  }

  lines.push('Please flag any corrections or timeline shifts before EOD.');
  lines.push('');
  lines.push('Regards,');
  lines.push(input.signOff || 'Jyotirmoy');

  return lines.join('\n');
}

export function buildMeetingMinutesMarkdown(
  meeting: Pick<MeetingRecordModel, 'title' | 'meetingDate' | 'attendees' | 'decisions' | 'meta'>,
  actions: Array<Pick<MeetingActionRecordModel, 'title' | 'ownerName' | 'dueDate' | 'priority' | 'status'>>,
): string {
  const risks = meeting.meta?.risks ?? [];
  const lines: string[] = [
    `# ${meeting.title}`,
    '',
    `- **Date:** ${meeting.meetingDate}`,
    `- **Attendees:** ${meeting.attendees.length ? meeting.attendees.join(', ') : '—'}`,
    '',
    '## Key Decisions',
    ...(meeting.decisions.length ? meeting.decisions.map((d) => `- ${d}`) : ['- None recorded']),
    '',
    '## Action Items',
    '| Owner | Action Item | Due Date | Priority | Status |',
    '| --- | --- | --- | --- | --- |',
    ...(actions.length
      ? actions.map(
          (a) =>
            `| ${a.ownerName || 'Unassigned'} | ${a.title.replace(/\|/g, '/')} | ${a.dueDate || '—'} | ${a.priority} | ${a.status} |`,
        )
      : ['| — | No actions logged | — | — | — |']),
  ];

  if (risks.length > 0) {
    lines.push('', '## Risks & Blockers', ...risks.map((r) => `- ${r}`));
  }

  return lines.join('\n');
}

export function redactMeetingNotesForAi(rawText: string): {
  redacted: string;
  redactions: number;
} {
  const base = redactSensitiveLogText(rawText);
  let text = base.redacted;
  let count = base.replacements;

  // Also mask Indian mobile numbers / PAN / Aadhaar-like patterns if pasted in notes
  const extraPatterns: Array<[RegExp, string]> = [
    [/\b(?:\+91[-\s]?)?[6-9]\d{9}\b/g, '[REDACTED_PHONE]'],
    [/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[REDACTED_PAN]'],
    [/\b\d{4}[-\s]\d{4}[-\s]\d{4}\b/g, '[REDACTED_ID]'],
  ];

  for (const [regex, placeholder] of extraPatterns) {
    const matches = text.match(regex);
    if (matches && matches.length > 0) {
      count += matches.length;
      text = text.replace(regex, placeholder);
    }
  }

  return { redacted: text, redactions: count };
}

export function evaluateActionDueState(
  dueDate: string | null | undefined,
  status: ActionStatus,
  nowMs: number = Date.now(),
): {
  state: 'done' | 'overdue' | 'due_soon' | 'upcoming' | 'no_date';
  daysDelta: number | null;
} {
  if (status === 'done') return { state: 'done', daysDelta: null };
  if (!dueDate) return { state: 'no_date', daysDelta: null };
  const targetMs = new Date(`${dueDate.slice(0, 10)}T23:59:59`).getTime();
  if (!Number.isFinite(targetMs)) return { state: 'no_date', daysDelta: null };
  const daysDelta = Math.floor((targetMs - nowMs) / (24 * 3600 * 1000));
  if (daysDelta < 0) return { state: 'overdue', daysDelta };
  if (daysDelta <= 2) return { state: 'due_soon', daysDelta };
  return { state: 'upcoming', daysDelta };
}
