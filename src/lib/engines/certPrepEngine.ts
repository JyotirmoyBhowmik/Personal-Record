import { redactSensitiveLogText } from './configLogEngine';

export type CertProvider = 'aws' | 'isc2' | 'cncf' | 'cisco' | 'gcp' | 'azure' | 'comp_tia' | 'other';
export type CertTrackStatus = 'studying' | 'scheduled' | 'passed' | 'paused';
export type CertCardStatus = 'active' | 'mastered' | 'flagged';
export type SpacedRepetitionRating = 'again' | 'hard' | 'good' | 'easy';

export interface MockExamAttempt {
  id: string;
  takenAt: string;
  totalQuestions: number;
  correctCount: number;
  scorePct: number;
  passed: boolean;
  durationSec: number;
  domainScores: Record<string, { correct: number; total: number; pct: number }>;
}

export interface CertTrackRecord {
  id: string;
  examCode: string;
  examTitle: string;
  provider: CertProvider;
  targetExamDate?: string | null;
  readinessPct: number;
  status: CertTrackStatus;
  domains: string[];
  meta?: {
    passThresholdPct?: number;
    mockAttempts?: MockExamAttempt[];
    notes?: string;
  };
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface CertFlashcardRecord {
  id: string;
  trackId?: string | null;
  domainName?: string | null;
  question: string;
  answer: string;
  choices: string[];
  correctIndex: number;
  leitnerBox: number;
  easeFactor: number;
  intervalDays: number;
  nextReviewDate: string;
  reviewCount: number;
  status: CertCardStatus;
  meta?: {
    trackCode?: string;
    source?: 'starter' | 'manual' | 'local-notes' | 'ai-generated';
    lastRatedAt?: string;
    lastRating?: SpacedRepetitionRating;
  };
  tags?: string[];
  createdAt?: string;
  updatedAt?: string;
}

function addDaysIso(baseMs: number, days: number): string {
  const d = new Date(baseMs + Math.max(0, Math.round(days)) * 24 * 3600 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getTodayIso(nowMs: number = Date.now()): string {
  return addDaysIso(nowMs, 0);
}

/**
 * Combined Leitner Box (1..5) + SM-2 Spaced Repetition scheduler.
 */
export function gradeCertFlashcard(
  card: Pick<CertFlashcardRecord, 'leitnerBox' | 'easeFactor' | 'intervalDays' | 'reviewCount' | 'status'>,
  rating: SpacedRepetitionRating,
  nowMs: number = Date.now(),
): {
  leitnerBox: number;
  easeFactor: number;
  intervalDays: number;
  nextReviewDate: string;
  reviewCount: number;
  status: CertCardStatus;
} {
  const prevBox = Math.max(1, Math.min(5, Math.round(Number(card.leitnerBox) || 1)));
  const prevEase = Math.max(1.3, Math.min(3.0, Number(card.easeFactor) || 2.5));
  const prevInterval = Math.max(1, Math.round(Number(card.intervalDays) || 1));
  const reviewCount = (Number(card.reviewCount) || 0) + 1;

  let nextBox = prevBox;
  let nextEase = prevEase;
  let nextInterval = 1;

  if (rating === 'again') {
    nextBox = 1;
    nextEase = Math.max(1.3, Number((prevEase - 0.2).toFixed(2)));
    nextInterval = 1;
  } else if (rating === 'hard') {
    nextBox = Math.max(1, Math.min(5, prevBox));
    nextEase = Math.max(1.3, Number((prevEase - 0.15).toFixed(2)));
    nextInterval = prevInterval === 1 ? 2 : Math.max(2, Math.round(prevInterval * 1.2));
  } else if (rating === 'good') {
    nextBox = Math.min(5, prevBox + 1);
    nextEase = Number(Math.min(3.0, prevEase).toFixed(2));
    if (reviewCount === 1) {
      nextInterval = 2;
    } else if (reviewCount === 2) {
      nextInterval = 6;
    } else {
      nextInterval = Math.max(3, Math.round(prevInterval * nextEase));
    }
  } else {
    // easy
    nextBox = Math.min(5, prevBox + 2);
    nextEase = Number(Math.min(3.0, prevEase + 0.15).toFixed(2));
    nextInterval =
      reviewCount === 1 ? 4 : Math.max(6, Math.round(prevInterval * nextEase * 1.3));
  }

  const nextReviewDate = addDaysIso(nowMs, nextInterval);
  const status: CertCardStatus =
    card.status === 'flagged'
      ? 'flagged'
      : nextBox >= 5 && (rating === 'good' || rating === 'easy')
        ? 'mastered'
        : 'active';

  return {
    leitnerBox: nextBox,
    easeFactor: nextEase,
    intervalDays: nextInterval,
    nextReviewDate,
    reviewCount,
    status,
  };
}

export interface DomainReadinessStat {
  domain: string;
  cardCount: number;
  masteredCount: number;
  dueCount: number;
  avgBox: number;
  mockAccuracyPct: number | null;
  readinessPct: number;
}

export interface TrackReadinessSummary {
  totalCards: number;
  dueTodayCount: number;
  masteredCount: number;
  flaggedCount: number;
  readinessPct: number;
  daysToExam: number | null;
  domainStats: DomainReadinessStat[];
  weakestDomains: DomainReadinessStat[];
}

export function computeTrackReadiness(
  cards: CertFlashcardRecord[],
  mockAttempts: MockExamAttempt[] = [],
  targetExamDate?: string | null,
  nowMs: number = Date.now(),
): TrackReadinessSummary {
  const todayIso = getTodayIso(nowMs);
  const dueTodayCount = cards.filter(
    (c) => c.status !== 'mastered' && (!c.nextReviewDate || c.nextReviewDate.slice(0, 10) <= todayIso),
  ).length;
  const masteredCount = cards.filter((c) => c.status === 'mastered' || c.leitnerBox >= 5).length;
  const flaggedCount = cards.filter((c) => c.status === 'flagged').length;

  // Aggregate mock accuracy by domain across recent 5 attempts
  const mockDomainAgg = new Map<string, { correct: number; total: number }>();
  for (const attempt of mockAttempts.slice(0, 5)) {
    for (const [dom, stat] of Object.entries(attempt.domainScores || {})) {
      const prev = mockDomainAgg.get(dom) || { correct: 0, total: 0 };
      prev.correct += Number(stat.correct || 0);
      prev.total += Number(stat.total || 0);
      mockDomainAgg.set(dom, prev);
    }
  }

  // Group cards by domain
  const domainMap = new Map<string, CertFlashcardRecord[]>();
  for (const c of cards) {
    const dom = (c.domainName || 'General').trim() || 'General';
    const arr = domainMap.get(dom) || [];
    arr.push(c);
    domainMap.set(dom, arr);
  }

  const domainStats: DomainReadinessStat[] = [];
  for (const [domain, list] of domainMap.entries()) {
    const avgBox =
      list.reduce((sum, c) => sum + Math.max(1, Math.min(5, Number(c.leitnerBox) || 1)), 0) /
      Math.max(1, list.length);
    // Box 1 -> 20%, Box 5 -> 100%, damped if card has never been reviewed
    const cardScore =
      list.reduce((sum, c) => {
        const boxPct = ((Math.max(1, Math.min(5, Number(c.leitnerBox) || 1)) - 1) / 4) * 100;
        return sum + (c.reviewCount > 0 ? Math.max(20, boxPct) : 10);
      }, 0) / Math.max(1, list.length);

    const mockAgg = mockDomainAgg.get(domain);
    const mockAccuracyPct =
      mockAgg && mockAgg.total > 0 ? Math.round((mockAgg.correct / mockAgg.total) * 100) : null;

    const readinessPct = Math.round(
      mockAccuracyPct !== null ? cardScore * 0.55 + mockAccuracyPct * 0.45 : cardScore,
    );

    domainStats.push({
      domain,
      cardCount: list.length,
      masteredCount: list.filter((c) => c.status === 'mastered' || c.leitnerBox >= 5).length,
      dueCount: list.filter(
        (c) => c.status !== 'mastered' && (!c.nextReviewDate || c.nextReviewDate.slice(0, 10) <= todayIso),
      ).length,
      avgBox: Number(avgBox.toFixed(1)),
      mockAccuracyPct,
      readinessPct: Math.max(0, Math.min(100, readinessPct)),
    });
  }

  domainStats.sort((a, b) => a.readinessPct - b.readinessPct);

  const overallReadiness =
    domainStats.length > 0
      ? Math.round(domainStats.reduce((sum, d) => sum + d.readinessPct, 0) / domainStats.length)
      : 0;

  let daysToExam: number | null = null;
  if (targetExamDate) {
    const targetMs = new Date(`${targetExamDate.slice(0, 10)}T00:00:00`).getTime();
    if (Number.isFinite(targetMs)) {
      daysToExam = Math.ceil((targetMs - nowMs) / (24 * 3600 * 1000));
    }
  }

  return {
    totalCards: cards.length,
    dueTodayCount,
    masteredCount,
    flaggedCount,
    readinessPct: overallReadiness,
    daysToExam,
    domainStats,
    weakestDomains: domainStats.filter((d) => d.readinessPct < 70).slice(0, 3),
  };
}

export function scoreMockExam(
  questions: Array<{ id: string; domainName?: string | null; correctIndex: number }>,
  answers: Record<string, number>,
  passThresholdPct: number = 70,
): {
  total: number;
  correct: number;
  scorePct: number;
  passed: boolean;
  domainScores: Record<string, { correct: number; total: number; pct: number }>;
} {
  const total = questions.length;
  let correct = 0;
  const domainScores: Record<string, { correct: number; total: number; pct: number }> = {};

  for (const q of questions) {
    const dom = (q.domainName || 'General').trim() || 'General';
    if (!domainScores[dom]) {
      domainScores[dom] = { correct: 0, total: 0, pct: 0 };
    }
    domainScores[dom].total += 1;
    if (answers[q.id] === q.correctIndex) {
      correct += 1;
      domainScores[dom].correct += 1;
    }
  }

  for (const dom of Object.keys(domainScores)) {
    const stat = domainScores[dom];
    stat.pct = stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0;
  }

  const scorePct = total > 0 ? Math.round((correct / total) * 100) : 0;
  return {
    total,
    correct,
    scorePct,
    passed: scorePct >= passThresholdPct,
    domainScores,
  };
}

export interface GeneratedStudyCardDraft {
  domainName: string;
  question: string;
  answer: string;
  choices: string[];
  correctIndex: number;
}

/**
 * Deterministic offline flashcard/MCQ generator from pasted study notes (Markdown / bullet definitions).
 */
export function generateLocalStudyCards(
  rawNotes: string,
  defaultDomain: string = 'General',
): GeneratedStudyCardDraft[] {
  const lines = rawNotes
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let currentDomain = defaultDomain;
  const pairs: Array<{ term: string; definition: string; domain: string }> = [];

  for (const line of lines) {
    const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      currentDomain = headingMatch[1].trim().slice(0, 60);
      continue;
    }

    const clean = line.replace(/^[-*•]\s+/, '').replace(/\*\*/g, '').trim();
    const defMatch = clean.match(/^([^:–-]{3,80})\s*(?::|–|-)\s+(.{12,})$/);
    if (defMatch) {
      pairs.push({
        term: defMatch[1].trim(),
        definition: defMatch[2].trim(),
        domain: currentDomain,
      });
    }
  }

  if (pairs.length === 0) {
    const sentences = rawNotes
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 25);
    return sentences.slice(0, 5).map((s, idx) => ({
      domainName: defaultDomain,
      question: `Concept Check #${idx + 1}: Explain the key architecture rule described in your study notes regarding "${s.split(' ').slice(0, 5).join(' ')}..."?`,
      answer: s,
      choices: [
        s.slice(0, 110),
        'Applies only to legacy single-region deployments without encryption.',
        'Disables authentication controls to reduce latency.',
        'Requires manual failover without automated health probes.',
      ],
      correctIndex: 0,
    }));
  }

  return pairs.slice(0, 12).map((p, idx) => {
    const distractors = pairs
      .filter((_, j) => j !== idx)
      .slice(0, 3)
      .map((other) => other.definition.slice(0, 120));

    while (distractors.length < 3) {
      distractors.push(
        [
          'Used strictly for physical Layer 1 cabling diagnostics.',
          'Bypasses zero-trust verification and policy checks.',
          'Deprecated protocol replaced by static manual configuration.',
        ][distractors.length],
      );
    }

    const correctPos = idx % 4;
    const choices = [...distractors];
    choices.splice(correctPos, 0, p.definition.slice(0, 120));

    return {
      domainName: p.domain,
      question: `Which statement accurately describes ${p.term}?`,
      answer: `${p.term}: ${p.definition}`,
      choices: choices.slice(0, 4),
      correctIndex: correctPos,
    };
  });
}

/**
 * Parses Gemini JSON array response safely into study cards.
 */
export function parseAiStudyCards(
  rawText: string,
  defaultDomain: string = 'General',
): GeneratedStudyCardDraft[] {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
  if (!arrayMatch) return [];

  try {
    const parsed = JSON.parse(arrayMatch[0]) as Array<Record<string, unknown>>;
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((item) => typeof item.question === 'string' && typeof item.answer === 'string')
      .map((item) => {
        const rawChoices = Array.isArray(item.choices)
          ? item.choices.map((c) => String(c).trim()).filter(Boolean).slice(0, 4)
          : [];
        const choices =
          rawChoices.length >= 2
            ? rawChoices
            : [String(item.answer).slice(0, 110), 'None of the above'];
        const rawIdx = Number(item.correctIndex);
        const correctIndex =
          Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < choices.length ? rawIdx : 0;

        return {
          domainName:
            typeof item.domainName === 'string' && item.domainName.trim()
              ? item.domainName.trim()
              : defaultDomain,
          question: String(item.question).trim(),
          answer: String(item.answer).trim(),
          choices,
          correctIndex,
        };
      });
  } catch {
    return [];
  }
}

export function redactStudyNotesForAi(rawText: string): {
  redacted: string;
  redactions: number;
} {
  const res = redactSensitiveLogText(rawText);
  return { redacted: res.redacted, redactions: res.replacements };
}
