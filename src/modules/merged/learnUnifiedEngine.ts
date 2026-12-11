import { computeStudyStreak } from '../../lib/engines/languageCompanionEngine';
import {
  gradeCertFlashcard,
  getTodayIso,
  type SpacedRepetitionRating,
} from '../../lib/engines/certPrepEngine';

export type UnifiedDeckType = 'language' | 'certification' | 'custom';

export interface UnifiedLearnDeck {
  id: string;
  deckType: UnifiedDeckType;
  title: string;
  topic: string;
  description?: string | null;
  languageCode?: string | null;
  examCode?: string | null;
  provider?: string | null;
  targetExamDate?: string | null;
  readinessPct?: number;
  status: string;
  domains?: string[];
  streakDays?: number;
  studyDates?: string[];
  meta?: Record<string, unknown>;
  archivedAt?: string | null;
}

export interface UnifiedLearnCard {
  id: string;
  deckId?: string | null;
  deckType: UnifiedDeckType;
  languageCode?: string | null;
  domainOrTopic?: string | null;
  frontText: string;
  backText: string;
  hint?: string | null;
  phonetic?: string | null;
  exampleSentence?: string | null;
  choices?: string[];
  correctIndex?: number;
  leitnerBox: number;
  easeFactor: number;
  intervalDays: number;
  nextReviewDate: string;
  reviewCount: number;
  correctStreak: number;
  status: string;
  archivedAt?: string | null;
}

export interface UnifiedDeckStats {
  totalCards: number;
  dueToday: number;
  masteredCount: number;
  accuracyOrMasteryPct: number;
  boxCounts: Record<1 | 2 | 3 | 4 | 5, number>;
  streakDays: number;
}

/**
 * Single shared Leitner + SM-2 engine used across ALL Learn decks
 * (Language, Certification, Custom).
 */
export function reviewUnifiedLearnCard(
  card: UnifiedLearnCard,
  rating: SpacedRepetitionRating,
  nowMs: number = Date.now(),
): UnifiedLearnCard {
  const graded = gradeCertFlashcard(
    {
      leitnerBox: card.leitnerBox || 1,
      easeFactor: Number(card.easeFactor || 2.5),
      intervalDays: Number(card.intervalDays || 1),
      reviewCount: Number(card.reviewCount || 0),
      status: card.status === 'mastered' ? 'mastered' : 'active',
    },
    rating,
    nowMs,
  );
  const nextStreak = rating === 'again' ? 0 : (card.correctStreak || 0) + 1;

  return {
    ...card,
    leitnerBox: graded.leitnerBox,
    easeFactor: graded.easeFactor,
    intervalDays: graded.intervalDays,
    nextReviewDate: graded.nextReviewDate,
    reviewCount: graded.reviewCount,
    correctStreak: nextStreak,
    status: graded.status === 'mastered' ? 'mastered' : 'active',
  };
}

export function getDueQueueForDeck(
  cards: UnifiedLearnCard[],
  deckId: string | null,
  deckType?: UnifiedDeckType,
  todayIso: string = getTodayIso(),
): UnifiedLearnCard[] {
  return cards
    .filter((c) => !c.archivedAt && c.status !== 'mastered' && c.status !== 'paused')
    .filter((c) => (deckId ? c.deckId === deckId : deckType ? c.deckType === deckType : true))
    .filter((c) => !c.nextReviewDate || c.nextReviewDate.slice(0, 10) <= todayIso)
    .sort((a, b) => (a.leitnerBox || 1) - (b.leitnerBox || 1));
}

export function computeDeckLeitnerStats(
  cards: UnifiedLearnCard[],
  studyDates: string[],
  todayIso: string = getTodayIso(),
): UnifiedDeckStats {
  const active = cards.filter((c) => !c.archivedAt);
  const boxCounts: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let dueToday = 0;
  let masteredCount = 0;

  for (const c of active) {
    const box = Math.max(1, Math.min(5, Math.round(Number(c.leitnerBox) || 1))) as 1 | 2 | 3 | 4 | 5;
    boxCounts[box] += 1;
    if (c.status === 'mastered') {
      masteredCount += 1;
    } else if (!c.nextReviewDate || c.nextReviewDate.slice(0, 10) <= todayIso) {
      dueToday += 1;
    }
  }

  const accuracyOrMasteryPct =
    active.length > 0 ? Math.round((masteredCount / active.length) * 100) : 0;

  return {
    totalCards: active.length,
    dueToday,
    masteredCount,
    accuracyOrMasteryPct,
    boxCounts,
    streakDays: computeStudyStreak(studyDates, todayIso).currentStreak,
  };
}
