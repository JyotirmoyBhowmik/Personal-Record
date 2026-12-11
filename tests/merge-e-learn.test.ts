import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import {
  REGISTRY_BY_ID,
  resolveCanonicalModuleId,
  resolveLegacyRedirect,
} from '../src/core/registry';
import {
  computeDeckLeitnerStats,
  getDueQueueForDeck,
  reviewUnifiedLearnCard,
  type UnifiedLearnCard,
} from '../src/modules/merged/learnUnifiedEngine';

describe('Merge E — Learn (Language Companion + Certification Prep + Custom Decks)', () => {
  it('migrates language_flashcards, cert_prep_tracks, and cert_prep_flashcards into learn_custom_decks/cards idempotently', async () => {
    const pg = new PGlite();
    const migrationsDir = path.join(process.cwd(), 'db', 'migrations');
    const files = (await fs.readdir(migrationsDir))
      .filter((f) => /^\d{4}_.+\.sql$/i.test(f))
      .sort((a, b) => a.localeCompare(b));

    for (const f of files.filter((f) => f <= '0023_security_hardening.sql' || f === '0024_merge_personal_domain.sql' || f === '0025_merge_professional_and_learn.sql')) {
      const sql = (await fs.readFile(path.join(migrationsDir, f), 'utf8')).replace(
        /^\s*create\s+extension\s+if\s+not\s+exists\s+pgcrypto\s*;\s*/gim,
        '',
      );
      await pg.exec(sql);
    }

    const langId = crypto.randomUUID();
    const trackId = crypto.randomUUID();
    const certCardId = crypto.randomUUID();

    await pg.query(
      `insert into language_flashcards (id, language_code, topic, front_text, back_text, phonetic, status)
       values ($1, 'bn', 'Greetings', 'নমস্কার', 'Hello / Greetings', 'Nomoshkar', 'learning')`,
      [langId],
    );
    await pg.query(
      `insert into cert_prep_tracks (id, exam_code, exam_title, provider, readiness_pct, status)
       values ($1, 'SAA-C03', 'AWS Solutions Architect', 'aws', 72, 'studying')`,
      [trackId],
    );
    await pg.query(
      `insert into cert_prep_flashcards (id, track_id, domain_name, question, answer, choices, correct_index, status)
       values ($1, $2, 'Networking', 'Max VPC CIDR block size?', '/16', '["/8","/16","/24","/32"]'::jsonb, 1, 'active')`,
      [certCardId, trackId],
    );

    const m32 = await fs.readFile(path.join(migrationsDir, '0032_merge_learn_unified.sql'), 'utf8');
    await pg.exec(m32);
    await pg.exec(m32); // Re-run idempotently

    const deckCount = Number((await pg.query<{ c: string }>('select count(*)::text as c from learn_custom_decks')).rows[0].c);
    const cardCount = Number((await pg.query<{ c: string }>('select count(*)::text as c from learn_custom_cards')).rows[0].c);
    expect(deckCount).toBe(2); // bn seeded deck + cert track
    expect(cardCount).toBe(2); // 1 language card + 1 cert card

    await expect(
      pg.query(`insert into language_flashcards (language_code, topic, front_text, back_text) values ('hi', 'A', 'B', 'C')`),
    ).rejects.toThrow(/read-only/i);
    await expect(
      pg.query(`insert into cert_prep_tracks (exam_code, exam_title) values ('X', 'Blocked')`),
    ).rejects.toThrow(/read-only/i);

    await pg.close();
  }, 45_000);

  it('runs unified Leitner spacing, due queue, streaks, and per-deck stats across Language, Certification, and Custom decks', () => {
    const today = '2026-12-11';
    const cards: UnifiedLearnCard[] = [
      {
        id: 'c1',
        deckId: 'd-lang',
        deckType: 'language',
        frontText: 'ধন্যবাদ',
        backText: 'Thank you',
        leitnerBox: 1,
        easeFactor: 2.5,
        intervalDays: 1,
        nextReviewDate: '2026-12-11',
        reviewCount: 0,
        correctStreak: 0,
        status: 'active',
      },
      {
        id: 'c2',
        deckId: 'd-cert',
        deckType: 'certification',
        frontText: 'Which AWS service manages KMS keys?',
        backText: 'AWS KMS',
        choices: ['S3', 'AWS KMS', 'IAM', 'EC2'],
        correctIndex: 1,
        leitnerBox: 4,
        easeFactor: 2.5,
        intervalDays: 8,
        nextReviewDate: '2026-12-10',
        reviewCount: 3,
        correctStreak: 3,
        status: 'active',
      },
      {
        id: 'c3',
        deckId: 'd-custom',
        deckType: 'custom',
        frontText: 'CAP Theorem',
        backText: 'Consistency, Availability, Partition Tolerance',
        leitnerBox: 5,
        easeFactor: 2.6,
        intervalDays: 16,
        nextReviewDate: '2026-12-28',
        reviewCount: 6,
        correctStreak: 6,
        status: 'mastered',
      },
    ];

    const langDue = getDueQueueForDeck(cards, 'd-lang', 'language', today);
    expect(langDue).toHaveLength(1);
    const advanced = reviewUnifiedLearnCard(langDue[0], 'good', Date.parse('2026-12-11T10:00:00Z'));
    expect(advanced.leitnerBox).toBe(2);
    expect(advanced.correctStreak).toBe(1);

    const reset = reviewUnifiedLearnCard(cards[1], 'again', Date.parse('2026-12-11T10:00:00Z'));
    expect(reset.leitnerBox).toBe(1);
    expect(reset.correctStreak).toBe(0);

    const stats = computeDeckLeitnerStats(cards, ['2026-12-09', '2026-12-10', '2026-12-11'], today);
    expect(stats.totalCards).toBe(3);
    expect(stats.dueToday).toBe(2);
    expect(stats.masteredCount).toBe(1);
    expect(stats.streakDays).toBe(3);
  });

  it('exposes Language, Certification, Custom Deck tabs, alias IDs, and 1-hop redirects for learn', () => {
    const entry = REGISTRY_BY_ID['learn'];
    expect(entry.subItems.map((s) => s.id)).toEqual(['languages', 'certifications', 'custom-decks']);
    expect(resolveCanonicalModuleId('language-companion')).toBe('learn');
    expect(resolveCanonicalModuleId('cert-prep')).toBe('learn');
    expect(resolveLegacyRedirect('/personal/language-companion')).toBe('/personal/plan-learn/learn?tab=languages');
    expect(resolveLegacyRedirect('/professional/cert-prep')).toBe('/personal/plan-learn/learn?tab=certifications');
  });
});
