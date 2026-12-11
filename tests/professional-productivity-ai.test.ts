import { beforeAll, describe, expect, it } from 'vitest';
import { executeSql } from '../src/db/index';
import { ensureDatabaseMigrated } from '../src/db/migrate';
import {
  createOrUpsertModuleRecordServer,
  getModuleRecordServer,
} from '../src/db/repository-server';
const SAMPLE_MEETING_NOTES = `Meeting: Core WAN & Azure Hub-Spoke CAB Sync
Attendees: Jyotirmoy, Rahul, Priya, Sneha, Vikram
Decision: Approve BGP dual-homed cutover for Mumbai DC during Saturday 02:00 IST maintenance window.
Decision: Standardize FortiGate IPSec IKEv2 profiles across all 14 branch sites.
Risk: Secondary ISP fiber termination in Pune branch is still awaiting handoff confirmation.
- [ ] Rahul to validate Palo Alto HA failover script and upload rollback checklist by 2026-12-18 (high)
- [ ] Priya will update Azure Route Server UDRs for prod-spoke-02 before Friday (critical)
- [ ] @Sneha verify TLS 1.3 cipher policy on gateway ingress by tomorrow
Action: Vikram needs to share vendor SLA credit memo with finance by next week (low)
- [ ] Jyotirmoy to publish final CAB minutes and notify NOC team today`;

import {
  buildMeetingMinutesMarkdown,
  evaluateActionDueState,
  extractMeetingStructure,
  normalizeDueDateExpression,
  redactMeetingNotesForAi,
} from '../src/lib/engines/meetingActionsEngine';
import {
  computeTrackReadiness,
  generateLocalStudyCards,
  gradeCertFlashcard,
  parseAiStudyCards,
  redactStudyNotesForAi,
  scoreMockExam,
  type CertFlashcardRecord,
} from '../src/lib/engines/certPrepEngine';
import { runDailyAlertScanAndDigest, setMockOutboxTransport } from '../src/lib/outbox-worker';

describe('Professional Productivity & AI — Meeting-to-Action Engine', () => {
  it('extracts title, attendees, decisions, risks, owners, priorities, and due dates locally', () => {
    const res = extractMeetingStructure(SAMPLE_MEETING_NOTES, { meetingDate: '2026-12-10' });

    expect(res.title).toContain('Core WAN');
    expect(res.attendees).toEqual(expect.arrayContaining(['Jyotirmoy', 'Rahul', 'Priya', 'Sneha', 'Vikram']));
    expect(res.decisions.length).toBe(2);
    expect(res.risks.length).toBe(1);
    expect(res.actions.length).toBeGreaterThanOrEqual(5);

    const rahulAct = res.actions.find((a) => a.ownerName === 'Rahul');
    expect(rahulAct).toBeDefined();
    expect(rahulAct?.dueDate).toBe('2026-12-18');
    expect(rahulAct?.priority).toBe('high');

    const priyaAct = res.actions.find((a) => a.ownerName === 'Priya');
    expect(priyaAct?.priority).toBe('critical');
    expect(priyaAct?.dueDate).toBe('2026-12-11'); // Next Friday from Thu 2026-12-10

    const snehaAct = res.actions.find((a) => a.ownerName === 'Sneha');
    expect(snehaAct?.dueDate).toBe('2026-12-11'); // tomorrow

    expect(res.followUpEmail).toContain('Subject: Recap & Action Items');
    expect(res.followUpEmail).toContain('Key Decisions:');
    expect(res.summaryMarkdown).toContain('# Core WAN');
  });

  it('normalizes relative and explicit due dates and evaluates overdue status', () => {
    expect(normalizeDueDateExpression('Finish by 15/12/2026', '2026-12-10')).toBe('2026-12-15');
    expect(normalizeDueDateExpression('Deliver in 3 days', '2026-12-10')).toBe('2026-12-13');
    expect(normalizeDueDateExpression('Complete today', '2026-12-10')).toBe('2026-12-10');

    const nowMs = new Date('2026-12-10T12:00:00Z').getTime();
    expect(evaluateActionDueState('2026-12-07', 'open', nowMs).state).toBe('overdue');
    expect(evaluateActionDueState('2026-12-11', 'open', nowMs).state).toBe('due_soon');
    expect(evaluateActionDueState('2026-12-07', 'done', nowMs).state).toBe('done');
  });

  it('redacts sensitive IPs, emails, tokens, phone numbers, and PANs locally before AI calls', () => {
    const raw =
      'Call +91 9876543210, check firewall 10.20.30.40 with Bearer sk_live_abc1234567890, PAN ABCDE1234F, email admin@corp.internal';
    const { redacted, redactions } = redactMeetingNotesForAi(raw);

    expect(redactions).toBeGreaterThanOrEqual(4);
    expect(redacted).not.toContain('9876543210');
    expect(redacted).not.toContain('10.20.30.40');
    expect(redacted).not.toContain('ABCDE1234F');
    expect(redacted).not.toContain('admin@corp.internal');
  });

  it('builds downloadable Markdown minutes cleanly', () => {
    const md = buildMeetingMinutesMarkdown(
      {
        title: 'Weekly SRE Sync',
        meetingDate: '2026-12-10',
        attendees: ['Jyotirmoy', 'Rahul'],
        decisions: ['Enable TLS 1.3 everywhere'],
        meta: { risks: ['Legacy client compatibility'] },
      },
      [
        {
          title: 'Audit ingress gateway',
          ownerName: 'Rahul',
          dueDate: '2026-12-14',
          priority: 'high',
          status: 'open',
        },
      ],
    );
    expect(md).toContain('# Weekly SRE Sync');
    expect(md).toContain('| Rahul | Audit ingress gateway | 2026-12-14 | high | open |');
    expect(md).toContain('Legacy client compatibility');
  });
});

describe('Professional Productivity & AI — Certification Prep Engine', () => {
  it('applies SM-2 + Leitner scheduling across again/hard/good/easy ratings', () => {
    const nowMs = new Date('2026-12-10T10:00:00Z').getTime();
    const fresh = {
      leitnerBox: 1,
      easeFactor: 2.5,
      intervalDays: 1,
      reviewCount: 0,
      status: 'active' as const,
    };

    const good1 = gradeCertFlashcard(fresh, 'good', nowMs);
    expect(good1.leitnerBox).toBe(2);
    expect(good1.intervalDays).toBe(2);
    expect(good1.nextReviewDate).toBe('2026-12-12');
    expect(good1.reviewCount).toBe(1);

    const easy2 = gradeCertFlashcard(good1, 'easy', nowMs);
    expect(easy2.leitnerBox).toBe(4);
    expect(easy2.easeFactor).toBeGreaterThan(2.5);
    expect(easy2.intervalDays).toBeGreaterThanOrEqual(6);

    const mastered = gradeCertFlashcard(easy2, 'good', nowMs);
    expect(mastered.leitnerBox).toBe(5);
    expect(mastered.status).toBe('mastered');

    const lapse = gradeCertFlashcard(mastered, 'again', nowMs);
    expect(lapse.leitnerBox).toBe(1);
    expect(lapse.intervalDays).toBe(1);
    expect(lapse.status).toBe('active');
    expect(lapse.easeFactor).toBeLessThan(mastered.easeFactor);
  });

  it('computes domain readiness, weakest domains, and timed mock exam scores', () => {
    const nowMs = new Date('2026-12-10T10:00:00Z').getTime();
    const cards: CertFlashcardRecord[] = [
      {
        id: 'c1',
        domainName: 'BGP & Routing',
        question: 'Q1',
        answer: 'A1',
        choices: ['A', 'B', 'C', 'D'],
        correctIndex: 1,
        leitnerBox: 5,
        easeFactor: 2.6,
        intervalDays: 20,
        nextReviewDate: '2026-12-30',
        reviewCount: 4,
        status: 'mastered',
      },
      {
        id: 'c2',
        domainName: 'Security',
        question: 'Q2',
        answer: 'A2',
        choices: ['A', 'B', 'C', 'D'],
        correctIndex: 2,
        leitnerBox: 1,
        easeFactor: 2.3,
        intervalDays: 1,
        nextReviewDate: '2026-12-10',
        reviewCount: 1,
        status: 'active',
      },
    ];

    const mockScore = scoreMockExam(cards, { c1: 1, c2: 0 }, 70);
    expect(mockScore.correct).toBe(1);
    expect(mockScore.total).toBe(2);
    expect(mockScore.scorePct).toBe(50);
    expect(mockScore.passed).toBe(false);
    expect(mockScore.domainScores['BGP & Routing'].pct).toBe(100);
    expect(mockScore.domainScores['Security'].pct).toBe(0);

    const summary = computeTrackReadiness(
      cards,
      [
        {
          id: 'm1',
          takenAt: '2026-12-10T09:00:00Z',
          totalQuestions: 2,
          correctCount: 1,
          scorePct: 50,
          passed: false,
          durationSec: 90,
          domainScores: mockScore.domainScores,
        },
      ],
      '2026-12-20',
      nowMs,
    );

    expect(summary.dueTodayCount).toBe(1);
    expect(summary.masteredCount).toBe(1);
    expect(summary.daysToExam).toBe(10);
    expect(summary.weakestDomains[0]?.domain).toBe('Security');
  });

  it('generates offline study cards from Markdown notes and parses Gemini JSON responses safely', () => {
    const notes = `## OSPF Routing
- Area 0: Backbone area to which all other OSPF areas must connect directly or via virtual link.
- DR Election: Designated Router elected on multi-access segments based on highest priority then Router ID.`;

    const localCards = generateLocalStudyCards(notes, 'Networking');
    expect(localCards.length).toBe(2);
    expect(localCards[0].domainName).toBe('OSPF Routing');
    expect(localCards[0].choices.length).toBe(4);

    const aiJson = `\`\`\`json
[
  {
    "question": "Which protocol enforces Layer 2 port-based authentication?",
    "answer": "IEEE 802.1X authenticates supplicants via RADIUS/EAP.",
    "choices": ["STP", "IEEE 802.1X", "LLDP", "VTP"],
    "correctIndex": 1
  }
]
\`\`\``;
    const aiCards = parseAiStudyCards(aiJson, 'Security');
    expect(aiCards.length).toBe(1);
    expect(aiCards[0].correctIndex).toBe(1);
    expect(aiCards[0].domainName).toBe('Security');

    const redacted = redactStudyNotesForAi('Router loopback 10.10.10.1 password supersecret');
    expect(redacted.redacted).not.toContain('10.10.10.1');
  });
});

describe('Professional Productivity & AI — Postgres Persistence & Daily Digest Alerts', () => {
  beforeAll(async () => {
    await ensureDatabaseMigrated();
    setMockOutboxTransport({
      async sendEmail() {
        return { messageId: 'mock-prod-ai-email' };
      },
      async sendTelegram() {
        return { messageId: 'mock-prod-ai-tg' };
      },
    });
  });

  it('persists meeting records, action items, cert tracks, and flashcards with migration 0014 columns', async () => {
    const meeting = await createOrUpsertModuleRecordServer('meeting-actions', {
      title: 'Q4 Zero Trust Architecture Review',
      meetingDate: '2026-12-10',
      attendees: ['Jyotirmoy', 'Priya'],
      decisions: ['Mandate hardware FIDO2 keys for admin elevation'],
      status: 'actions_open',
      meta: {
        risks: ['Legacy VPN client EOL'],
        followUpEmail: 'Subject: Recap — Zero Trust Review',
      },
      tags: ['cab'],
    });

    const fetchedMeeting = await getModuleRecordServer('meeting-actions', String(meeting.id));
    expect(fetchedMeeting?.title).toBe('Q4 Zero Trust Architecture Review');
    expect((fetchedMeeting?.meta as { followUpEmail?: string })?.followUpEmail).toContain('Zero Trust');

    const action = await createOrUpsertModuleRecordServer('meeting-action-items', {
      meetingId: String(meeting.id),
      title: 'Roll out FIDO2 keys to SRE team',
      ownerName: 'Priya',
      dueDate: '2026-12-08', // overdue relative to 2026-12-10
      priority: 'critical',
      status: 'open',
      meta: { meetingTitle: 'Q4 Zero Trust Architecture Review' },
    });
    expect(action.id).toBeTruthy();

    const track = await createOrUpsertModuleRecordServer('cert-prep', {
      examCode: 'CISSP',
      examTitle: 'ISC2 CISSP',
      provider: 'isc2',
      targetExamDate: '2026-12-18', // 8 days out
      readinessPct: 68,
      status: 'scheduled',
      domains: ['IAM', 'Security Operations'],
      meta: { passThresholdPct: 70, mockAttempts: [] },
    });

    const card = await createOrUpsertModuleRecordServer('cert-prep-flashcards', {
      trackId: String(track.id),
      domainName: 'IAM',
      question: 'What is Kerberos TGT?',
      answer: 'Ticket Granting Ticket issued by the Authentication Service.',
      choices: ['TGT', 'SAML', 'JWT', 'OTP'],
      correctIndex: 0,
      leitnerBox: 2,
      easeFactor: 2.5,
      intervalDays: 2,
      nextReviewDate: '2026-12-10', // due today
      reviewCount: 1,
      status: 'active',
      meta: { trackCode: 'CISSP', source: 'manual' },
    });

    const fetchedCard = await getModuleRecordServer('cert-prep-flashcards', String(card.id));
    expect(fetchedCard?.choices).toEqual(['TGT', 'SAML', 'JWT', 'OTP']);
    expect(Number(fetchedCard?.easeFactor)).toBeCloseTo(2.5, 1);
    expect(Number(fetchedCard?.intervalDays)).toBe(2);

    // Trigger daily digest scan at 2026-12-10 and verify Productivity & AI alerts are emitted
    const digest = await runDailyAlertScanAndDigest({
      nowMs: new Date('2026-12-10T08:00:00Z').getTime(),
    });

    const categories = digest.alerts.map((a) => a.category);
    expect(categories).toContain('Overdue Meeting Action');
    expect(categories).toContain('Certification Exam Countdown');
    expect(categories).toContain('Certification Study Queue');

    // Cleanup test rows
    await executeSql(`delete from meeting_records where id = $1::uuid`, [meeting.id]);
    await executeSql(`delete from learn_custom_decks where id = $1::uuid`, [track.id]);
  });
});
