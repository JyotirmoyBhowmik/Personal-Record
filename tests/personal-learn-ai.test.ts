import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  LANGUAGE_PHRASEBOOK,
  PHRASE_TOPICS,
  computeFlashcardProgress,
  computeStudyStreak,
  createStarterFlashcards,
  exportLanguageFlashcardsCsv,
  getPhraseOfTheDay,
  mapFlashcardToPgPayload,
  mapPgRowToFlashcard,
  parseLanguageFlashcardsCsv,
  reviewLanguageFlashcard,
  type LanguageFlashcard,
} from '../src/lib/engines/languageCompanionEngine';
const EXAMPLE_EMAIL_THREAD = `From: Rohan Deshmukh <rohan.deshmukh@acme-infra.in>
To: jyotirmoy@example.com
Subject: Urgent: Firewall Change Window & Vendor AMC Renewal by 2026-12-14

Hi Jyotirmoy,

Quick update before the weekend maintenance window:
1. Can you approve the updated NAT rule set by 2026-12-12 so Ops can stage it?
2. Our DC vendor sent the annual AMC renewal quote (INR 1,85,000 + GST) and asked for confirmation by 2026-12-14.
3. If you need to coordinate directly with the vendor engineer, reach him at +91 98450 11223 or support.india@netvendor.co.in.

Please let me know if we should proceed or defer to next Tuesday.

Thanks,
Rohan`;

const STARTER_WRITING_SAMPLES: Array<{ title: string; tone: string; sampleText: string }> = [
  {
    title: 'Concise Architecture Update',
    tone: 'Direct & Architectural',
    sampleText:
      'Hi team,\n\nReviewed the rollout checklist. Two blockers before sign-off:\n1. Confirm rollback script timing on staging.\n2. Share updated latency baselines by Thursday 4 PM IST.\n\nOnce confirmed, we are good for the Friday window.\n\nRegards,\nJyotirmoy',
  },
  {
    title: 'Polite Schedule Reschedule',
    tone: 'Warm & Diplomatic',
    sampleText:
      'Hi,\n\nThanks for reaching out. I am tied up with a production review during the proposed slot — could we move this to tomorrow at 11:30 AM IST instead?\n\nAppreciate your flexibility.\n\nBest,\nJyotirmoy',
  },
  {
    title: 'Clear Vendor / Billing Follow-up',
    tone: 'Executive Brief',
    sampleText:
      'Hello,\n\nFollowing up on the revised GST invoice shared last week. Please confirm the corrected HSN code and updated total so we can clear payment before Friday.\n\nThanks,\nJyotirmoy',
  },
];

import {
  buildLocalTriageFallback,
  exportInboxTriageCsv,
  formatWritingSamplesForPrompt,
  mapPgRowToTriageItem,
  mapPgRowToWritingSample,
  mapTriageItemToPgPayload,
  mapWritingSampleToPgPayload,
  parseAiTriageResponse,
  parseInboxTriageCsv,
  redactEmailThreadPii,
  type SavedInboxTriageItem,
  type WritingSample,
} from '../src/lib/engines/inboxTriageEngine';
import { handleAiRequest } from '../api/_lib/handlers';
import { executeSql } from '../src/db/index';
import { runDatabaseMigrations } from '../src/db/migrate';
import {
  createOrUpsertModuleRecordServer,
  getModuleRecordServer,
} from '../src/db/repository-server';
import { runDailyAlertScanAndDigest } from '../src/lib/outbox-worker';

describe('Personal Group 6: Language Companion — Phrasebooks, Leitner, Streaks & CSV', () => {
  it('provides rich India-only Hindi and Bengali topic phrasebooks and deterministic Phrase of the Day', () => {
    expect(LANGUAGE_PHRASEBOOK.hi.length).toBeGreaterThanOrEqual(24);
    expect(LANGUAGE_PHRASEBOOK.bn.length).toBeGreaterThanOrEqual(24);
    for (const topic of PHRASE_TOPICS) {
      expect(LANGUAGE_PHRASEBOOK.hi.some((p) => p.topic === topic)).toBe(true);
      expect(LANGUAGE_PHRASEBOOK.bn.some((p) => p.topic === topic)).toBe(true);
    }

    const combinedText = JSON.stringify(LANGUAGE_PHRASEBOOK).toLowerCase();
    expect(combinedText).not.toContain('nepal');

    const p1 = getPhraseOfTheDay('hi', '2026-12-10');
    const p2 = getPhraseOfTheDay('hi', '2026-12-10');
    expect(p1.id).toBe(p2.id);
    expect(p1.lang).toBe('hi');
  });

  it('advances Leitner boxes 1->5, resets to box 1 on miss, computes streaks, and round-trips Postgres & formula-safe CSV', () => {
    const today = '2026-12-10';
    const starters = createStarterFlashcards('bn', today);
    expect(starters.length).toBe(6);

    let card: LanguageFlashcard = {
      ...starters[0],
      id: '11111111-1212-4111-8111-111111111111',
      frontText: '=নমস্কার',
    };

    card = reviewLanguageFlashcard(card, true, today);
    expect(card.leitnerBox).toBe(2);
    expect(card.nextReviewDate).toBe('2026-12-13');
    expect(card.correctStreak).toBe(1);

    card = reviewLanguageFlashcard(card, true, '2026-12-13');
    expect(card.leitnerBox).toBe(3);
    card = reviewLanguageFlashcard(card, true, '2026-12-20');
    expect(card.leitnerBox).toBe(4);
    card = reviewLanguageFlashcard(card, true, '2027-01-03');
    expect(card.leitnerBox).toBe(5);
    expect(card.status).toBe('mastered');

    const missed = reviewLanguageFlashcard(card, false, '2027-02-02');
    expect(missed.leitnerBox).toBe(1);
    expect(missed.correctStreak).toBe(0);
    expect(missed.status).toBe('learning');

    const streak = computeStudyStreak(
      ['2026-12-01', '2026-12-02', '2026-12-08', '2026-12-09', '2026-12-10'],
      today,
    );
    expect(streak.currentStreak).toBe(3);
    expect(streak.longestStreak).toBe(3);
    expect(streak.studiedToday).toBe(true);

    const progress = computeFlashcardProgress([card, ...starters.slice(1)], 'bn', today);
    expect(progress.total).toBe(6);
    expect(progress.mastered).toBe(1);
    expect(progress.due).toBe(5);

    const pgPayload = mapFlashcardToPgPayload(card);
    const restored = mapPgRowToFlashcard({
      ...pgPayload,
      created_at: card.createdAt,
      updated_at: card.updatedAt,
    });
    expect(restored.id).toBe(card.id);
    expect(restored.languageCode).toBe('bn');
    expect(restored.leitnerBox).toBe(5);
    expect(restored.status).toBe('mastered');

    const csv = exportLanguageFlashcardsCsv([card]);
    expect(csv).toContain("'=নমস্কার");
    const parsed = parseLanguageFlashcardsCsv(csv);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].frontText).toBe('=নমস্কার');
    expect(parsed[0].leitnerBox).toBe(5);
  });
});

describe('Personal Group 6: Smart Inbox Triage — Client-Side PII Redaction, Writing Samples, AI Parsing & CSV', () => {
  it('automatically scrubs emails, Indian mobile numbers, and PAN/IDs client-side before AI while preserving ISO dates', () => {
    const raw = `${EXAMPLE_EMAIL_THREAD}\nPAN: ABCDE1234F | Alternate mobile: 9876543210 | Aadhaar: 2345 6789 0123`;
    const result = redactEmailThreadPii(raw, {
      redactEmailsAndPhones: true,
      redactIndianIds: true,
    });

    expect(result.emailCount).toBe(3);
    expect(result.phoneCount).toBe(2);
    expect(result.idCount).toBe(2);
    expect(result.redactedText).not.toContain('rohan.deshmukh@acme-infra.in');
    expect(result.redactedText).not.toContain('support.india@netvendor.co.in');
    expect(result.redactedText).not.toContain('98450 11223');
    expect(result.redactedText).not.toContain('9876543210');
    expect(result.redactedText).not.toContain('ABCDE1234F');
    expect(result.redactedText).not.toContain('2345 6789 0123');
    expect(result.redactedText).toContain('[EMAIL_1]');
    expect(result.redactedText).toContain('[PHONE_1]');
    expect(result.redactedText).toContain('[PAN_1]');
    expect(result.redactedText).toContain('[ID_2]');
    // ISO deadlines must survive untouched
    expect(result.redactedText).toContain('2026-12-14');
    expect(result.redactedText).toContain('2026-12-12');
  });

  it('parses structured Gemini JSON output, runs local fallback with writing samples, and round-trips Postgres & CSV', () => {
    const samples: WritingSample[] = STARTER_WRITING_SAMPLES.map((s, i) => ({
      id: `22222222-2222-4222-8222-22222222220${i + 1}`,
      title: s.title,
      tone: s.tone,
      sampleText: s.sampleText,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    }));
    expect(formatWritingSamplesForPrompt(samples)).toContain('Concise Architecture Update');

    const redacted = redactEmailThreadPii(EXAMPLE_EMAIL_THREAD).redactedText;
    const aiJson = JSON.stringify({
      subject: 'Firewall Change Window & Vendor AMC Renewal',
      summary: ['Approve NAT rule set by 2026-12-12.', 'Confirm AMC renewal quote (INR 1,85,000 + GST) by 2026-12-14.'],
      urgency: 'high',
      quadrant: 'do_first',
      deadlines: [{ label: 'Approve NAT rule set', date: '2026-12-12' }],
      actionItems: [{ task: 'Review and approve NAT rule set', owner: 'Me', done: false }],
      draftReply: 'Hi Rohan,\n\nApproved for staging. Will review AMC tomorrow.\n\nRegards,\nJyotirmoy',
    });

    const parsedAi = parseAiTriageResponse(`\`\`\`json\n${aiJson}\n\`\`\``, redacted);
    expect(parsedAi).not.toBeNull();
    expect(parsedAi!.urgency).toBe('high');
    expect(parsedAi!.dueDate).toBe('2026-12-12');
    expect(parsedAi!.actionItems).toHaveLength(1);

    const localFallback = buildLocalTriageFallback(redacted, 'Direct & Architectural', samples);
    expect(localFallback.provider).toBe('local');
    expect(localFallback.urgency).toBe('high');
    expect(localFallback.dueDate).toBe('2026-12-14');
    expect(localFallback.draftReply).toContain('Hi team,');

    const savedItem: SavedInboxTriageItem = {
      id: '33333333-3333-4333-8333-333333333333',
      sender: 'Rohan <[EMAIL_1]>',
      subject: '=Urgent: AMC Renewal',
      snippet: redacted.slice(0, 120),
      tone: 'Direct & Architectural',
      urgency: 'high',
      quadrant: 'do_first',
      priorityScore: 80,
      dueDate: '2026-12-12',
      summary: parsedAi!.summary,
      deadlines: parsedAi!.deadlines,
      actionItems: parsedAi!.actionItems,
      suggestedReply: parsedAi!.draftReply,
      status: 'action_needed',
      redactionSummary: 'Redacted 3 email(s), 1 phone(s)',
      provider: 'gemini',
      tags: ['high', 'do_first'],
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    };

    const pgItem = mapTriageItemToPgPayload(savedItem);
    const restoredItem = mapPgRowToTriageItem({
      ...pgItem,
      created_at: savedItem.createdAt,
      updated_at: savedItem.updatedAt,
    });
    expect(restoredItem.subject).toBe('=Urgent: AMC Renewal');
    expect(restoredItem.urgency).toBe('high');
    expect(restoredItem.dueDate).toBe('2026-12-12');
    expect(restoredItem.actionItems).toHaveLength(1);

    const pgSample = mapWritingSampleToPgPayload(samples[0]);
    const restoredSample = mapPgRowToWritingSample({
      ...pgSample,
      created_at: samples[0].createdAt,
      updated_at: samples[0].updatedAt,
    });
    expect(restoredSample.title).toBe(samples[0].title);

    const csv = exportInboxTriageCsv([savedItem]);
    expect(csv).toContain("'=Urgent: AMC Renewal");
    const reimported = parseInboxTriageCsv(csv);
    expect(reimported).toHaveLength(1);
    expect(reimported[0].subject).toBe('=Urgent: AMC Renewal');
    expect(reimported[0].urgency).toBe('high');
  });
});

describe('Personal Group 6: Postgres Migration 0019, AI Proxy Graceful Fallback & Outbox Alerts', () => {
  beforeAll(async () => {
    await runDatabaseMigrations();
  });

  it('persists flashcards, triage items, and writing samples in Postgres and triggers Learn & AI outbox alerts', async () => {
    const cardId = '44444444-1616-4444-8444-444444444444';
    const dueTriageId = '55555555-1616-4555-8555-555555555555';
    const doneTriageId = '66666666-1616-4666-8666-666666666666';
    const sampleId = '77777777-1616-4777-8777-777777777777';

    await createOrUpsertModuleRecordServer('language-companion', {
      id: cardId,
      languageCode: 'hi',
      topic: 'Dining & Tea',
      frontText: 'दो अदरक वाली चाय दीजिए।',
      backText: 'Two ginger teas please.',
      phonetic: 'Do adrak waali chai dijiye.',
      leitnerBox: 1,
      nextReviewDate: '2026-12-10',
      reviewCount: 0,
      correctStreak: 0,
      status: 'learning',
    });

    await createOrUpsertModuleRecordServer('inbox-triage', {
      id: dueTriageId,
      sender: '[EMAIL_1]',
      subject: 'Approve Firewall NAT Change Window',
      snippet: 'Redacted thread snippet',
      quadrant: 'do_first',
      urgency: 'high',
      priorityScore: 80,
      dueDate: '2026-12-12',
      suggestedReply: 'Approved for staging.',
      actionItems: [{ id: 'a1', task: 'Approve NAT rules', owner: 'Me', done: false }],
      status: 'action_needed',
      meta: { tone: 'Direct & Architectural', provider: 'local' },
    });

    await createOrUpsertModuleRecordServer('inbox-triage', {
      id: doneTriageId,
      sender: '[EMAIL_2]',
      subject: 'Already Replied Thread',
      quadrant: 'schedule',
      urgency: 'low',
      priorityScore: 25,
      dueDate: '2026-12-11',
      status: 'replied',
    });

    await createOrUpsertModuleRecordServer('inbox-writing-samples', {
      id: sampleId,
      title: 'Executive Brief Sample',
      tone: 'Executive Brief',
      sampleText: 'Hi,\n\nConfirmed on my end.\n\nBest,\nJyotirmoy',
    });

    const fetchedCard = await getModuleRecordServer('language-companion', cardId);
    expect(fetchedCard?.topic).toBe('Dining & Tea');

    const fetchedSample = await getModuleRecordServer('inbox-writing-samples', sampleId);
    expect(fetchedSample?.title).toBe('Executive Brief Sample');

    // Graceful AI proxy response when no Gemini API key is configured
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const aiRes = await handleAiRequest({
        task: 'language_tutor',
        input: 'Namaste',
        options: { language: 'Hindi', mode: 'correction', transliteration: 'on' },
      });
      expect(aiRes.status).toBe(200);
      expect((aiRes.json as { provider?: string }).provider).toBe('fallback');
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }

    const anchorMs = new Date('2026-12-10T08:00:00.000Z').getTime();
    const digest = await runDailyAlertScanAndDigest({ nowMs: anchorMs });

    expect(
      digest.alerts.some(
        (a) => a.category === 'Language Review Due' && a.detail.includes('Hindi'),
      ),
    ).toBe(true);
    expect(
      digest.alerts.some(
        (a) =>
          a.category === 'Inbox Triage Deadline' &&
          a.title === 'Approve Firewall NAT Change Window' &&
          a.detail.includes('[HIGH]'),
      ),
    ).toBe(true);
    expect(
      digest.alerts.some((a) => a.title === 'Already Replied Thread'),
    ).toBe(false);

    // Cleanup seeded rows
    await executeSql(`delete from language_flashcards where id = $1`, [cardId]);
    await executeSql(`delete from inbox_triage_items where id in ($1, $2)`, [dueTriageId, doneTriageId]);
    await executeSql(`delete from inbox_writing_samples where id = $1`, [sampleId]);
  });
});
