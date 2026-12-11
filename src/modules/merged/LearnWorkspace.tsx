import React, { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Award,
  BookOpen,
  Flame,
  GraduationCap,
  Layers,
  MessageSquare,
  Play,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  Select,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import { useModuleState } from '../../hooks/useModuleState';
import { callAiEndpoint } from '../../lib/aiClient';
import {
  getTodayIso,
  scoreMockExam,
  type SpacedRepetitionRating,
} from '../../lib/engines/certPrepEngine';
import {
  AI_PRACTICE_SCENARIOS,
  LANGUAGE_PHRASEBOOK,
  type LangCode,
  type LanguageChatMsg,
} from '../../lib/engines/languageCompanionEngine';
import {
  computeDeckLeitnerStats,
  getDueQueueForDeck,
  reviewUnifiedLearnCard,
  type UnifiedDeckType,
  type UnifiedLearnCard,
  type UnifiedLearnDeck,
} from './learnUnifiedEngine';

type LearnTab = 'languages' | 'certifications' | 'custom-decks';

function resolveLearnTab(search: string): LearnTab {
  const tab = new URLSearchParams(search).get('tab');
  if (tab === 'certifications') return 'certifications';
  if (tab === 'custom-decks') return 'custom-decks';
  return 'languages';
}

function tabToDeckType(tab: LearnTab): UnifiedDeckType {
  if (tab === 'certifications') return 'certification';
  if (tab === 'custom-decks') return 'custom';
  return 'language';
}

export const LearnWorkspace: React.FC = () => {
  const location = useLocation();
  const activeTab = resolveLearnTab(location.search);
  const deckTypeFilter = tabToDeckType(activeTab);

  const decksCol = useDbModuleCollection<UnifiedLearnDeck>({
    moduleId: 'learn-custom-decks',
    apiSlug: 'learn-custom-decks',
  });
  const cardsCol = useDbModuleCollection<UnifiedLearnCard>({
    moduleId: 'learn-custom-cards',
    apiSlug: 'learn-custom-cards',
  });
  const studyLogState = useModuleState<{
    studyDates: string[];
    chatHistory: Record<LangCode, LanguageChatMsg[]>;
  }>('learn-unified-meta', {
    studyDates: [],
    chatHistory: { hi: [], bn: [] },
  });

  const todayIso = getTodayIso();
  const decksOfType = useMemo(
    () =>
      decksCol.items.filter(
        (d) => (d.deckType || 'custom') === deckTypeFilter && !d.archivedAt,
      ),
    [decksCol.items, deckTypeFilter],
  );

  const [selectedDeckId, setSelectedDeckId] = useState<string>('');
  const activeDeck = useMemo(() => {
    if (selectedDeckId && decksOfType.some((d) => d.id === selectedDeckId)) {
      return decksOfType.find((d) => d.id === selectedDeckId) ?? null;
    }
    return decksOfType[0] ?? null;
  }, [decksOfType, selectedDeckId]);

  const activeDeckCards = useMemo(() => {
    if (!activeDeck) {
      return cardsCol.items.filter((c) => (c.deckType || 'custom') === deckTypeFilter);
    }
    return cardsCol.items.filter((c) => c.deckId === activeDeck.id);
  }, [cardsCol.items, activeDeck, deckTypeFilter]);

  const deckStats = useMemo(
    () => computeDeckLeitnerStats(activeDeckCards, studyLogState.data.studyDates || [], todayIso),
    [activeDeckCards, studyLogState.data.studyDates, todayIso],
  );
  const dueQueue = useMemo(
    () => getDueQueueForDeck(cardsCol.items, activeDeck?.id ?? null, deckTypeFilter, todayIso),
    [cardsCol.items, activeDeck, deckTypeFilter, todayIso],
  );
  const currentCard = dueQueue[0] ?? null;

  const [flipped, setFlipped] = useState(false);

  // Language sub-tools: AI Conversation Practice (only shown under Language deck type) & Phrasebook
  const [practiceLang, setPracticeLang] = useState<LangCode>('hi');
  const [aiInput, setAiInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);

  // Certification Exam Simulator (only shown under Certification deck type)
  const [examActive, setExamActive] = useState(false);
  const [examAnswers, setExamAnswers] = useState<Record<string, number>>({});
  const [examResult, setExamResult] = useState<ReturnType<typeof scoreMockExam> | null>(null);

  // Create Deck & Create Card forms
  const [deckTitle, setDeckTitle] = useState('');
  const [deckMetaField, setDeckMetaField] = useState('');
  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');
  const [cardHint, setCardHint] = useState('');
  const [cardChoicesText, setCardChoicesText] = useState('');
  const [cardCorrectIdx, setCardCorrectIdx] = useState(0);

  const recordStudyDate = () => {
    studyLogState.setData((prev) => ({
      ...prev,
      studyDates: prev.studyDates?.includes(todayIso)
        ? prev.studyDates
        : [...(prev.studyDates || []), todayIso].sort(),
    }));
  };

  const handleRateCard = async (rating: SpacedRepetitionRating) => {
    if (!currentCard) return;
    const next = reviewUnifiedLearnCard(currentCard, rating);
    await cardsCol.updateItem(currentCard.id, {
      leitnerBox: next.leitnerBox,
      easeFactor: next.easeFactor,
      intervalDays: next.intervalDays,
      nextReviewDate: next.nextReviewDate,
      reviewCount: next.reviewCount,
      correctStreak: next.correctStreak,
      status: next.status,
    });
    recordStudyDate();
    setFlipped(false);
    toast.success(`Box ${next.leitnerBox} · Next review ${next.nextReviewDate}`);
  };

  const handleCreateDeck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deckTitle.trim()) return;
    const saved = await decksCol.createItem({
      deckType: deckTypeFilter,
      title: deckTitle.trim(),
      topic: deckTypeFilter === 'language' ? 'Language' : deckTypeFilter === 'certification' ? 'Certification' : 'Custom',
      languageCode: deckTypeFilter === 'language' ? (deckMetaField.trim() || practiceLang) : null,
      examCode: deckTypeFilter === 'certification' ? deckMetaField.trim().toUpperCase() || 'EXAM' : null,
      status: 'active',
    });
    if (saved) {
      setSelectedDeckId(saved.id);
      setDeckTitle('');
      setDeckMetaField('');
      toast.success(`Created ${deckTypeFilter} deck "${deckTitle}"`);
    }
  };

  const handleCreateCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cardFront.trim() || !cardBack.trim()) return;
    const choices = cardChoicesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const saved = await cardsCol.createItem({
      deckId: activeDeck?.id || null,
      deckType: deckTypeFilter,
      languageCode: deckTypeFilter === 'language' ? activeDeck?.languageCode || practiceLang : null,
      domainOrTopic: activeDeck?.title || deckTypeFilter,
      frontText: cardFront.trim(),
      backText: cardBack.trim(),
      hint: cardHint.trim() || null,
      choices,
      correctIndex: Math.max(0, Math.min(choices.length - 1, cardCorrectIdx)),
      leitnerBox: 1,
      easeFactor: 2.5,
      intervalDays: 1,
      nextReviewDate: todayIso,
      reviewCount: 0,
      correctStreak: 0,
      status: 'active',
    });
    if (saved) {
      setCardFront('');
      setCardBack('');
      setCardHint('');
      setCardChoicesText('');
      toast.success('Added card to shared Leitner queue');
    }
  };

  const handleSendLanguageAi = async (e: React.FormEvent, preset?: string) => {
    e.preventDefault();
    const prompt = (preset ?? aiInput).trim();
    if (!prompt || aiBusy) return;
    if (!preset) setAiInput('');
    setAiBusy(true);
    const prevMsgs = studyLogState.data.chatHistory?.[practiceLang] || [];
    const userMsg: LanguageChatMsg = {
      role: 'user',
      text: prompt,
      mode: 'correction',
      createdAt: new Date().toISOString(),
    };
    const res = await callAiEndpoint('language_tutor', prompt, {
      language: practiceLang === 'bn' ? 'Bengali' : 'Hindi',
      mode: 'correction',
      transliteration: 'on',
    });
    const botText =
      res.text ||
      res.warning ||
      'Gemini API key not configured on server — phrasebook and Leitner flashcards remain active offline.';
    const botMsg: LanguageChatMsg = {
      role: 'tutor',
      text: botText,
      mode: 'correction',
      createdAt: new Date().toISOString(),
    };
    studyLogState.setData((prev) => ({
      ...prev,
      chatHistory: {
        ...(prev.chatHistory || { hi: [], bn: [] }),
        [practiceLang]: [...prevMsgs, userMsg, botMsg],
      },
    }));
    recordStudyDate();
    setAiBusy(false);
  };

  const certMcqQuestions = useMemo(
    () => activeDeckCards.filter((c) => Array.isArray(c.choices) && c.choices.length >= 2),
    [activeDeckCards],
  );

  return (
    <ModuleShell
      moduleId="learn"
      exportData={{ decks: decksCol.items, cards: cardsCol.items }}
    >
      <div className="space-y-6">
        {(decksCol.dbError || cardsCol.dbError) && (
          <Card className="p-4 border-destructive/40 bg-destructive/5 text-sm text-destructive">
            Database unavailable: {decksCol.dbError || cardsCol.dbError}
          </Card>
        )}

        {/* Unified Per-Deck Stats, Streak & Due-Today Bar */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Active Deck Type</div>
            <div className="mt-1 text-lg font-bold capitalize text-foreground">{deckTypeFilter}</div>
            <div className="text-[11px] text-muted-foreground">{decksOfType.length} deck(s)</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Due Today</div>
            <div className="mt-1 text-lg font-bold font-mono text-primary">{deckStats.dueToday}</div>
            <div className="text-[11px] text-muted-foreground">{deckStats.totalCards} cards in deck</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Study Streak</div>
            <div className="mt-1 text-lg font-bold font-mono flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
              <Flame className="h-4 w-4" />
              {deckStats.streakDays}d
            </div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Mastered (Box 5)</div>
            <div className="mt-1 text-lg font-bold font-mono text-emerald-700 dark:text-emerald-400">
              {deckStats.masteredCount} ({deckStats.accuracyOrMasteryPct}%)
            </div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-muted-foreground">Leitner Boxes (1–5)</div>
            <div className="mt-1 text-xs font-mono text-foreground">
              {[1, 2, 3, 4, 5].map((b) => `B${b}:${deckStats.boxCounts[b as 1 | 2 | 3 | 4 | 5]}`).join(' · ')}
            </div>
          </Card>
        </div>

        {/* Deck Selector & Create Deck */}
        <Card className="p-4 flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-[220px] flex-1">
            <Label htmlFor="learn-deck-sel">Select {deckTypeFilter} Deck</Label>
            <Select
              id="learn-deck-sel"
              value={activeDeck?.id || ''}
              onChange={(e) => {
                setSelectedDeckId(e.target.value);
                setFlipped(false);
                setExamActive(false);
                setExamResult(null);
              }}
            >
              {decksOfType.length === 0 ? (
                <option value="">All {deckTypeFilter} cards</option>
              ) : (
                decksOfType.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} {d.examCode ? `(${d.examCode})` : d.languageCode ? `(${d.languageCode.toUpperCase()})` : ''}
                  </option>
                ))
              )}
            </Select>
          </div>
          <form onSubmit={(e) => void handleCreateDeck(e)} className="flex flex-wrap items-end gap-2">
            <div>
              <Label htmlFor="new-deck-title">New Deck Title</Label>
              <Input
                id="new-deck-title"
                value={deckTitle}
                onChange={(e) => setDeckTitle(e.target.value)}
                placeholder={deckTypeFilter === 'language' ? 'Hindi Verbs' : deckTypeFilter === 'certification' ? 'AWS SAA-C03' : 'System Design'}
              />
            </div>
            <div>
              <Label htmlFor="new-deck-code">
                {deckTypeFilter === 'language' ? 'Lang Code' : deckTypeFilter === 'certification' ? 'Exam Code' : 'Topic'}
              </Label>
              <Input
                id="new-deck-code"
                value={deckMetaField}
                onChange={(e) => setDeckMetaField(e.target.value)}
                placeholder={deckTypeFilter === 'language' ? 'hi / bn' : deckTypeFilter === 'certification' ? 'SAA-C03' : 'General'}
                className="w-28"
              />
            </div>
            <Button type="submit" variant="outline" size="sm">
              <Plus className="h-3.5 w-3.5" />
              Create Deck
            </Button>
          </form>
        </Card>

        {/* ONE Shared Unified Leitner Study Screen */}
        <Card className="p-6 space-y-4 border-primary/25">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Layers className="h-4 w-4 text-primary" />
              Unified Leitner Study Queue ({dueQueue.length} due today)
            </h2>
            {currentCard && (
              <Badge tone="neutral">
                Box {currentCard.leitnerBox} · Reviews: {currentCard.reviewCount}
              </Badge>
            )}
          </div>

          {!currentCard ? (
            <div className="rounded-lg bg-muted/40 p-6 text-center text-sm text-muted-foreground">
              All due cards in this {deckTypeFilter} deck are reviewed for today! Add new cards below.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-border bg-card p-6 text-center space-y-3">
                <div className="text-xs text-muted-foreground uppercase tracking-wide">
                  {currentCard.domainOrTopic || activeDeck?.title || deckTypeFilter}
                </div>
                <div className="text-xl font-semibold text-foreground">{currentCard.frontText}</div>
                {currentCard.phonetic && (
                  <div className="text-xs font-mono text-muted-foreground">{currentCard.phonetic}</div>
                )}
                {flipped ? (
                  <div className="pt-4 border-t border-border space-y-2">
                    <div className="text-base text-primary font-medium">{currentCard.backText}</div>
                    {currentCard.exampleSentence && (
                      <div className="text-xs text-muted-foreground italic">{currentCard.exampleSentence}</div>
                    )}
                  </div>
                ) : (
                  <Button type="button" variant="outline" size="sm" onClick={() => setFlipped(true)}>
                    Show Answer
                  </Button>
                )}
              </div>

              {flipped && (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => void handleRateCard('again')}>Again (Box 1)</Button>
                  <Button size="sm" variant="outline" onClick={() => void handleRateCard('hard')}>Hard</Button>
                  <Button size="sm" onClick={() => void handleRateCard('good')}>Good (Advance)</Button>
                  <Button size="sm" variant="secondary" onClick={() => void handleRateCard('easy')}>Easy</Button>
                </div>
              )}
            </div>
          )}
        </Card>

        {/* CERTIFICATION-ONLY SECTION: Exam Simulator */}
        {activeTab === 'certifications' && (
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <Award className="h-4 w-4 text-primary" />
                  Certification Exam Simulator
                </h2>
                <p className="text-xs text-muted-foreground">
                  Multiple-choice timed mock simulation scored across your Certification deck questions ({certMcqQuestions.length} MCQ ready).
                </p>
              </div>
              {!examActive && certMcqQuestions.length > 0 && (
                <Button
                  size="sm"
                  onClick={() => {
                    setExamAnswers({});
                    setExamResult(null);
                    setExamActive(true);
                  }}
                >
                  <Play className="h-3.5 w-3.5" />
                  Start Mock Exam ({certMcqQuestions.length} Qs)
                </Button>
              )}
            </div>

            {examActive && (
              <div className="space-y-4">
                {certMcqQuestions.map((q, idx) => (
                  <div key={q.id} className="rounded-lg border border-border p-4 space-y-2 text-xs">
                    <div className="font-semibold text-foreground">
                      Q{idx + 1}. {q.frontText}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(q.choices || []).map((choice, cIdx) => (
                        <label key={cIdx} className="flex items-center gap-2 rounded border border-border/70 p-2 cursor-pointer hover:bg-muted/40">
                          <input
                            type="radio"
                            name={`q-${q.id}`}
                            checked={examAnswers[q.id] === cIdx}
                            onChange={() => setExamAnswers((prev) => ({ ...prev, [q.id]: cIdx }))}
                          />
                          <span>{choice}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      const res = scoreMockExam(
                        certMcqQuestions.map((q) => ({
                          id: q.id,
                          domainName: q.domainOrTopic,
                          correctIndex: q.correctIndex ?? 0,
                        })),
                        examAnswers,
                        70,
                      );
                      setExamResult(res);
                      setExamActive(false);
                      recordStudyDate();
                      if (activeDeck) {
                        void decksCol.updateItem(activeDeck.id, { readinessPct: res.scorePct });
                      }
                    }}
                  >
                    Submit &amp; Score Exam
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setExamActive(false)}>Cancel</Button>
                </div>
              </div>
            )}

            {examResult && (
              <div className="rounded-lg bg-muted/40 p-4 text-xs space-y-1">
                <div className="font-semibold text-sm">
                  Result: {examResult.correct}/{examResult.total} ({examResult.scorePct}%) —{' '}
                  <StatusText tone={examResult.passed ? 'ok' : 'danger'}>
                    {examResult.passed ? 'PASSED' : 'NEEDS REVIEW (<70%)'}
                  </StatusText>
                </div>
              </div>
            )}
          </Card>
        )}

        {/* LANGUAGE-ONLY SECTION: AI Conversation Practice + Offline Phrasebook */}
        {activeTab === 'languages' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-primary" />
                  AI Conversation Practice (Language Deck)
                </h2>
                <Select
                  aria-label="Practice Language"
                  value={practiceLang}
                  onChange={(e) => setPracticeLang(e.target.value as LangCode)}
                  className="w-28"
                >
                  <option value="hi">Hindi</option>
                  <option value="bn">Bengali</option>
                </Select>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {AI_PRACTICE_SCENARIOS[practiceLang].map((sc) => (
                  <Button
                    key={sc.label}
                    size="sm"
                    variant="outline"
                    onClick={(e) => void handleSendLanguageAi(e, sc.prompt)}
                  >
                    {sc.label}
                  </Button>
                ))}
              </div>
              <div className="max-h-52 overflow-y-auto space-y-2 rounded-lg border border-border p-3 bg-muted/20 text-xs">
                {(studyLogState.data.chatHistory?.[practiceLang] || []).length === 0 ? (
                  <div className="text-muted-foreground">Pick a scenario or type a sentence in {practiceLang === 'bn' ? 'Bengali' : 'Hindi'} / English to practice.</div>
                ) : (
                  (studyLogState.data.chatHistory?.[practiceLang] || []).map((m, i) => (
                    <div key={i} className={m.role === 'user' ? 'text-right' : 'text-left'}>
                      <span className="inline-block rounded-lg px-2.5 py-1.5 bg-card border border-border">
                        {m.text}
                      </span>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={(e) => void handleSendLanguageAi(e)} className="flex gap-2">
                <Input
                  value={aiInput}
                  onChange={(e) => setAiInput(e.target.value)}
                  placeholder="Type a sentence or question for AI tutor..."
                />
                <Button type="submit" size="sm" disabled={aiBusy}>
                  <Send className="h-3.5 w-3.5" />
                </Button>
              </form>
            </Card>

            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-primary" />
                Quick Phrasebook ({practiceLang === 'bn' ? 'Bengali' : 'Hindi'})
              </h2>
              <div className="max-h-64 overflow-y-auto divide-y divide-border text-xs">
                {LANGUAGE_PHRASEBOOK[practiceLang].slice(0, 8).map((p, idx) => (
                  <div key={idx} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-foreground">{p.native}</div>
                      <div className="text-muted-foreground">{p.translit} — {p.english}</div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                          const u = new SpeechSynthesisUtterance(p.native);
                          u.lang = practiceLang === 'bn' ? 'bn-IN' : 'hi-IN';
                          window.speechSynthesis.speak(u);
                        }
                      }}
                      aria-label={`Speak ${p.english}`}
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}

        {/* Unified Add Flashcard Form */}
        <Card className="p-5">
          <h2 className="text-sm font-semibold text-foreground mb-3">
            Add Card to {activeDeck?.title || deckTypeFilter}
          </h2>
          <form onSubmit={(e) => void handleCreateCard(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
            <div>
              <Label htmlFor="lc-front">Front / Question *</Label>
              <Input id="lc-front" value={cardFront} onChange={(e) => setCardFront(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="lc-back">Back / Answer *</Label>
              <Input id="lc-back" value={cardBack} onChange={(e) => setCardBack(e.target.value)} required />
            </div>
            <div>
              <Label htmlFor="lc-hint">Hint / Phonetic</Label>
              <Input id="lc-hint" value={cardHint} onChange={(e) => setCardHint(e.target.value)} />
            </div>
            {activeTab === 'certifications' && (
              <div className="sm:col-span-2">
                <Label htmlFor="lc-choices">MCQ Choices for Simulator (comma-separated)</Label>
                <Input id="lc-choices" value={cardChoicesText} onChange={(e) => setCardChoicesText(e.target.value)} placeholder="Option A, Option B, Option C, Option D" />
              </div>
            )}
            <Button type="submit">
              <Plus className="h-4 w-4" />
              Add Flashcard
            </Button>
          </form>
        </Card>

        {/* Card Ledger */}
        {activeDeckCards.length === 0 ? (
          <EmptyState title="No flashcards in this deck yet" description="Add a card above to start reviewing with the shared Leitner queue." />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {activeDeckCards.map((c) => (
              <Card key={c.id} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-semibold text-foreground">{c.frontText}</div>
                  <div className="text-muted-foreground">{c.backText} · Box {c.leitnerBox} · Next {String(c.nextReviewDate).slice(0, 10)}</div>
                </div>
                <Button variant="ghost" size="sm" onClick={() => void cardsCol.deleteItem(c.id)} aria-label={`Archive ${c.frontText}`}>
                  <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                </Button>
              </Card>
            ))}
          </div>
        )}
      </div>
    </ModuleShell>
  );
};

export default LearnWorkspace;
