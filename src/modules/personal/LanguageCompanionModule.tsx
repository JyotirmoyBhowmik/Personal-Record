import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  Check,
  Download,
  Flame,
  GraduationCap,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  SegmentedTabs,
  Select,
} from '../../components/ui/primitives';
import { useModuleState } from '../../hooks/useModuleState';
import { callAiEndpoint } from '../../lib/aiClient';
import { downloadTextFile } from '../../lib/utils';
import {
  AI_PRACTICE_SCENARIOS,
  DEFAULT_LANGUAGE_STATE,
  LANGUAGE_PHRASEBOOK,
  PHRASE_TOPICS,
  computeFlashcardProgress,
  computeStudyStreak,
  deleteFlashcardFromPostgres,
  exportLanguageFlashcardsCsv,
  fetchFlashcardsFromPostgres,
  getPhraseOfTheDay,
  isFlashcardDue,
  parseLanguageFlashcardsCsv,
  reviewLanguageFlashcard,
  syncFlashcardToPostgres,
  todayIsoDate,
  type LangCode,
  type LanguageChatMsg,
  type LanguageCompanionState,
  type LanguageFlashcard,
  type PhraseItem,
  type PhraseTopic,
} from '../../lib/engines/languageCompanionEngine';

type ActiveTab = 'phrases' | 'flashcards' | 'practice';

export const LanguageCompanionModule: React.FC = () => {
  const { data, setData, replace } = useModuleState<LanguageCompanionState>(
    'language-companion',
    DEFAULT_LANGUAGE_STATE,
  );
  const [tab, setTab] = useState<ActiveTab>('phrases');
  const [topicFilter, setTopicFilter] = useState<PhraseTopic | 'All'>('All');
  const [phraseSearch, setPhraseSearch] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [aiWarning, setAiWarning] = useState<string | null>(null);

  // Flashcard review, search, edit, archive & add form state
  const [showAnswer, setShowAnswer] = useState(false);
  const [addingCard, setAddingCard] = useState(false);
  const [cardSearch, setCardSearch] = useState('');
  const [showArchivedCards, setShowArchivedCards] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editFront, setEditFront] = useState('');
  const [editBack, setEditBack] = useState('');
  const [newFront, setNewFront] = useState('');
  const [newBack, setNewBack] = useState('');
  const [newPhonetic, setNewPhonetic] = useState('');
  const [newTopic, setNewTopic] = useState<string>('Daily');
  const [newExample, setNewExample] = useState('');
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const lang: LangCode = data.language === 'bn' ? 'bn' : 'hi';
  const showTranslit = data.showTransliteration ?? true;
  const tutorMode = data.tutorMode ?? 'correction';
  const flashcards = useMemo(() => (Array.isArray(data.flashcards) ? data.flashcards : []), [data.flashcards]);
  const studyDates = useMemo(() => (Array.isArray(data.studyDates) ? data.studyDates : []), [data.studyDates]);
  const chat = data.history?.[lang] || [];
  const todayIso = todayIsoDate();

  // Hydrate flashcards strictly from Postgres on mount
  useEffect(() => {
    let active = true;
    void fetchFlashcardsFromPostgres()
      .then((pgCards) => {
        if (!active) return;
        setData((prev) => ({
          ...prev,
          flashcards: pgCards,
        }));
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'Failed to load flashcards from database.');
      });
    return () => {
      active = false;
    };
  }, [setData]);

  const phraseOfDay = useMemo(() => getPhraseOfTheDay(lang, todayIso), [lang, todayIso]);
  const streak = useMemo(() => computeStudyStreak(studyDates, todayIso), [studyDates, todayIso]);
  const activeFlashcards = useMemo(() => flashcards.filter((c) => !c.archived), [flashcards]);
  const progress = useMemo(
    () => computeFlashcardProgress(activeFlashcards, lang, todayIso),
    [activeFlashcards, lang, todayIso],
  );

  const langCards = useMemo(
    () => flashcards.filter((c) => c.languageCode === lang && !c.archived),
    [flashcards, lang],
  );
  const filteredLangCards = useMemo(() => {
    const q = cardSearch.trim().toLowerCase();
    return flashcards.filter((c) => {
      if (c.languageCode !== lang) return false;
      if (showArchivedCards ? !c.archived : c.archived) return false;
      if (!q) return true;
      return (
        c.frontText.toLowerCase().includes(q) ||
        c.backText.toLowerCase().includes(q) ||
        c.phonetic.toLowerCase().includes(q) ||
        c.topic.toLowerCase().includes(q)
      );
    });
  }, [flashcards, lang, showArchivedCards, cardSearch]);
  const dueCards = useMemo(
    () =>
      langCards
        .filter((c) => isFlashcardDue(c, todayIso))
        .sort((a, b) => a.leitnerBox - b.leitnerBox || a.nextReviewDate.localeCompare(b.nextReviewDate)),
    [langCards, todayIso],
  );
  const activeReviewCard = dueCards[0] ?? null;

  const filteredPhrases = useMemo(() => {
    const q = phraseSearch.trim().toLowerCase();
    return LANGUAGE_PHRASEBOOK[lang].filter((p) => {
      if (topicFilter !== 'All' && p.topic !== topicFilter) return false;
      if (!q) return true;
      return (
        p.native.toLowerCase().includes(q) ||
        p.translit.toLowerCase().includes(q) ||
        p.english.toLowerCase().includes(q) ||
        p.topic.toLowerCase().includes(q)
      );
    });
  }, [lang, topicFilter, phraseSearch]);

  const markStudiedToday = (prevDates: string[]): string[] => {
    if (prevDates.includes(todayIso)) return prevDates;
    return [...prevDates, todayIso].sort();
  };

  const speak = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      toast.info('Browser speech synthesis is unavailable on this device.');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === 'hi' ? 'hi-IN' : 'bn-IN';
    u.rate = 0.92;
    window.speechSynthesis.speak(u);
  };

  const addPhraseToFlashcards = async (p: PhraseItem) => {
    const exists = flashcards.some(
      (c) => c.languageCode === p.lang && c.frontText.trim() === p.native.trim(),
    );
    if (exists) {
      toast.info('This phrase is already in your Leitner deck.');
      return;
    }
    const now = new Date().toISOString();
    const card: LanguageFlashcard = {
      id:
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `card-${Date.now()}`,
      languageCode: p.lang,
      topic: p.topic,
      frontText: p.native,
      backText: p.english,
      phonetic: p.translit,
      exampleSentence: p.note,
      leitnerBox: 1,
      nextReviewDate: todayIso,
      reviewCount: 0,
      correctStreak: 0,
      status: 'learning',
      archived: false,
      tags: [p.lang, p.topic.toLowerCase()],
      createdAt: now,
      updatedAt: now,
    };
    try {
      await syncFlashcardToPostgres(card);
      await setData((prev) => ({
        ...prev,
        flashcards: [card, ...(prev.flashcards ?? [])],
      }));
      toast.success('Added to your Leitner flashcard deck.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused adding flashcard.');
    }
  };

  const handleAddCustomCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFront.trim() || !newBack.trim()) return;
    const now = new Date().toISOString();
    const card: LanguageFlashcard = {
      id:
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `card-${Date.now()}`,
      languageCode: lang,
      topic: newTopic.trim() || 'Daily',
      frontText: newFront.trim(),
      backText: newBack.trim(),
      phonetic: newPhonetic.trim(),
      exampleSentence: newExample.trim(),
      leitnerBox: 1,
      nextReviewDate: todayIso,
      reviewCount: 0,
      correctStreak: 0,
      status: 'learning',
      archived: false,
      tags: [lang, (newTopic.trim() || 'daily').toLowerCase()],
      createdAt: now,
      updatedAt: now,
    };
    try {
      await syncFlashcardToPostgres(card);
      await setData((prev) => ({
        ...prev,
        flashcards: [card, ...(prev.flashcards ?? [])],
      }));
      setNewFront('');
      setNewBack('');
      setNewPhonetic('');
      setNewExample('');
      setAddingCard(false);
      toast.success('Flashcard saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused saving flashcard.');
    }
  };

  const handleSaveCardEdit = async (card: LanguageFlashcard) => {
    const f = editFront.trim();
    const b = editBack.trim();
    if (!f || !b) return;
    const updated: LanguageFlashcard = {
      ...card,
      frontText: f,
      backText: b,
      updatedAt: new Date().toISOString(),
    };
    try {
      await syncFlashcardToPostgres(updated);
      await setData((prev) => ({
        ...prev,
        flashcards: (prev.flashcards ?? []).map((c) => (c.id === card.id ? updated : c)),
      }));
      setEditingCardId(null);
      toast.success('Updated flashcard.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused flashcard edit.');
    }
  };

  const handleToggleCardArchive = async (card: LanguageFlashcard) => {
    const updated: LanguageFlashcard = {
      ...card,
      archived: !card.archived,
      updatedAt: new Date().toISOString(),
    };
    try {
      await syncFlashcardToPostgres(updated);
      await setData((prev) => ({
        ...prev,
        flashcards: (prev.flashcards ?? []).map((c) => (c.id === card.id ? updated : c)),
      }));
      toast.success(updated.archived ? 'Archived flashcard.' : 'Restored flashcard.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused archive/restore.');
    }
  };

  const handleGradeCard = async (knewIt: boolean) => {
    if (!activeReviewCard) return;
    const updated = reviewLanguageFlashcard(activeReviewCard, knewIt, todayIso);
    try {
      await syncFlashcardToPostgres(updated);
      await setData((prev) => ({
        ...prev,
        studyDates: markStudiedToday(prev.studyDates ?? []),
        flashcards: (prev.flashcards ?? []).map((c) => (c.id === updated.id ? updated : c)),
      }));
      setShowAnswer(false);
      toast.success(
        knewIt
          ? `Moved to Box ${updated.leitnerBox} · Next review ${updated.nextReviewDate}`
          : `Reset to Box 1 · Review tomorrow (${updated.nextReviewDate})`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused saving card review.');
    }
  };

  const handleDeleteCard = async (id: string) => {
    try {
      await deleteFlashcardFromPostgres(id);
      await setData((prev) => ({
        ...prev,
        flashcards: (prev.flashcards ?? []).filter((c) => c.id !== id),
      }));
      toast.success('Flashcard removed.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Database refused deleting flashcard.');
    }
  };

  const handleSend = async (e: React.FormEvent, overridePrompt?: string) => {
    e.preventDefault();
    const trimmed = (overridePrompt ?? message).trim();
    if (!trimmed || loading) return;
    if (!overridePrompt) setMessage('');
    setLoading(true);
    setAiWarning(null);

    const userMsg: LanguageChatMsg = {
      role: 'user',
      text: trimmed,
      mode: tutorMode,
      createdAt: new Date().toISOString(),
    };
    const nextHistory = [...chat, userMsg];
    setData((prev) => ({
      ...prev,
      studyDates: markStudiedToday(prev.studyDates ?? []),
      history: { ...(prev.history ?? { hi: [], bn: [] }), [lang]: nextHistory },
    }));

    const res = await callAiEndpoint('language_tutor', trimmed, {
      language: lang === 'hi' ? 'Hindi' : 'Bengali',
      mode: tutorMode,
      transliteration: showTranslit ? 'on' : 'off',
      topic: topicFilter === 'All' ? 'Everyday Indian Conversation' : topicFilter,
    });

    if (res.provider === 'gemini' && res.text) {
      setData((prev) => ({
        ...prev,
        history: {
          ...(prev.history ?? { hi: [], bn: [] }),
          [lang]: [
            ...nextHistory,
            { role: 'tutor', text: res.text, mode: tutorMode, createdAt: new Date().toISOString() },
          ],
        },
      }));
    } else {
      setAiWarning(
        res.warning ||
          'AI conversation practice requires a Gemini API key configured on the server. Offline phrasebooks, audio pronunciation, and Leitner flashcards remain fully active.',
      );
    }
    setLoading(false);
  };

  const handleCsvExport = () => {
    const csv = exportLanguageFlashcardsCsv(flashcards);
    downloadTextFile(`language-flashcards-${todayIso}.csv`, csv);
    toast.success(`Exported ${flashcards.length} flashcard(s) to CSV.`);
  };

  const handleCsvImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseLanguageFlashcardsCsv(text);
      if (imported.length === 0) {
        toast.error('No valid flashcards found in CSV.');
        return;
      }
      for (const c of imported) {
        await syncFlashcardToPostgres(c);
      }
      await setData((prev) => {
        const map = new Map((prev.flashcards ?? []).map((c) => [c.id, c]));
        for (const c of imported) map.set(c.id, c);
        return { ...prev, flashcards: Array.from(map.values()) };
      });
      toast.success(`Imported ${imported.length} flashcard(s).`);
    } catch {
      toast.error('Failed to import CSV file.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <ModuleShell
      moduleId="language-companion"
      exportData={data}
      onImportData={async (inc) => {
        if (inc && typeof inc === 'object' && ('history' in inc || 'flashcards' in inc)) {
          const parsed = { ...DEFAULT_LANGUAGE_STATE, ...(inc as Partial<LanguageCompanionState>) };
          for (const c of parsed.flashcards ?? []) {
            await syncFlashcardToPostgres(c);
          }
          await replace(parsed);
        }
      }}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs
            value={lang}
            onChange={(v) => {
              setShowAnswer(false);
              setData((p) => ({ ...p, language: v }));
            }}
            options={[
              { value: 'hi', label: 'Hindi (हिन्दी)' },
              { value: 'bn', label: 'Bengali (বাংলা)' },
            ]}
          />
          <Button
            variant={showTranslit ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setData((p) => ({ ...p, showTransliteration: !(p.showTransliteration ?? true) }))}
          >
            Transliteration: {showTranslit ? 'On' : 'Off'}
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Top Row: Phrase of the Day + Streak & Leitner Progress */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-7 p-5 space-y-2.5 border-primary/25 bg-primary/[0.03]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                <span className="text-xs font-semibold uppercase tracking-wide text-primary">
                  Phrase of the Day · {phraseOfDay.topic}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="ghost" size="sm" onClick={() => speak(phraseOfDay.native)}>
                  <Volume2 className="h-3.5 w-3.5" />
                  Listen
                </Button>
                <Button variant="outline" size="sm" onClick={() => addPhraseToFlashcards(phraseOfDay)}>
                  <Plus className="h-3.5 w-3.5" />
                  Flashcard
                </Button>
              </div>
            </div>
            <div className="text-lg font-semibold text-foreground">{phraseOfDay.native}</div>
            {showTranslit && (
              <div className="text-sm font-mono text-primary">{phraseOfDay.translit}</div>
            )}
            <div className="text-sm text-muted-foreground">
              {phraseOfDay.english} <span className="text-xs">({phraseOfDay.note})</span>
            </div>
          </Card>

          <Card className="lg:col-span-5 p-5 flex flex-col justify-between space-y-3">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-lg border border-border bg-muted/30 p-2.5">
                <div className="flex items-center justify-center gap-1 text-lg font-bold font-mono tabular-nums text-foreground">
                  <Flame className="h-4 w-4 text-amber-500" />
                  {streak.currentStreak}d
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Streak (Best {streak.longestStreak}d)
                </div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-2.5">
                <div className="text-lg font-bold font-mono tabular-nums text-primary">
                  {progress.due}
                </div>
                <div className="text-[11px] text-muted-foreground">Due Today</div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-2.5">
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {progress.mastered}/{progress.total}
                </div>
                <div className="text-[11px] text-muted-foreground">Mastered</div>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground pt-1">
              <span>Leitner Boxes:</span>
              <div className="flex items-center gap-1.5 font-mono tabular-nums">
                {([1, 2, 3, 4, 5] as const).map((b) => (
                  <span
                    key={b}
                    className="rounded border border-border bg-background px-1.5 py-0.5 text-[11px]"
                    title={`Box ${b} count`}
                  >
                    B{b}:{progress.boxCounts[b]}
                  </span>
                ))}
              </div>
            </div>
          </Card>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SegmentedTabs
            value={tab}
            onChange={setTab}
            options={[
              { value: 'phrases', label: `Topic Phrases (${LANGUAGE_PHRASEBOOK[lang].length})` },
              {
                value: 'flashcards',
                label: `Leitner Deck (${progress.due} due)`,
              },
              { value: 'practice', label: 'AI Practice' },
            ]}
          />
          {tab === 'flashcards' && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleCsvExport}>
                <Download className="h-3.5 w-3.5" />
                CSV Export
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => csvInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" />
                CSV Import
              </Button>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => void handleCsvImport(e)}
              />
              <Button size="sm" onClick={() => setAddingCard((v) => !v)}>
                <Plus className="h-3.5 w-3.5" />
                New Card
              </Button>
            </div>
          )}
        </div>

        {/* TAB 1: TOPIC PHRASE SETS */}
        {tab === 'phrases' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
              <div className="flex flex-wrap gap-1.5">
                {(['All', ...PHRASE_TOPICS] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTopicFilter(t)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      topicFilter === t
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <Input
                value={phraseSearch}
                onChange={(e) => setPhraseSearch(e.target.value)}
                placeholder="Search script, transliteration, or English..."
                className="sm:w-64"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredPhrases.map((p) => {
                const inDeck = flashcards.some(
                  (c) => c.languageCode === p.lang && c.frontText.trim() === p.native.trim(),
                );
                return (
                  <Card key={p.id} className="p-4 space-y-2 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <Badge tone="neutral">{p.topic}</Badge>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => speak(p.native)}
                            aria-label={`Pronounce ${p.english}`}
                            className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                          </button>
                          <Button
                            variant={inDeck ? 'ghost' : 'outline'}
                            size="sm"
                            onClick={() => addPhraseToFlashcards(p)}
                          >
                            {inDeck ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                In Deck
                              </>
                            ) : (
                              <>
                                <Plus className="h-3.5 w-3.5" />
                                Add
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                      <div className="text-base font-semibold text-foreground">{p.native}</div>
                      {showTranslit && (
                        <div className="text-xs font-mono text-primary">{p.translit}</div>
                      )}
                      <div className="text-sm text-foreground/90">{p.english}</div>
                    </div>
                    <div className="text-xs text-muted-foreground pt-1 border-t border-border/60">
                      Tip: {p.note}
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 2: LEITNER FLASHCARDS */}
        {tab === 'flashcards' && (
          <div className="space-y-5">
            {addingCard && (
              <Card className="p-5">
                <form onSubmit={handleAddCustomCard} className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="fc-front">
                      {lang === 'hi' ? 'Hindi' : 'Bengali'} Phrase / Word
                    </Label>
                    <Input
                      id="fc-front"
                      value={newFront}
                      onChange={(e) => setNewFront(e.target.value)}
                      placeholder={lang === 'hi' ? 'e.g., धन्यवाद' : 'e.g., ধন্যবাদ'}
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="fc-back">English Meaning</Label>
                    <Input
                      id="fc-back"
                      value={newBack}
                      onChange={(e) => setNewBack(e.target.value)}
                      placeholder="e.g., Thank you"
                      required
                    />
                  </div>
                  <div>
                    <Label htmlFor="fc-phonetic">Roman Transliteration</Label>
                    <Input
                      id="fc-phonetic"
                      value={newPhonetic}
                      onChange={(e) => setNewPhonetic(e.target.value)}
                      placeholder={lang === 'hi' ? 'Dhanyavaad' : 'Dhonyobad'}
                    />
                  </div>
                  <div>
                    <Label htmlFor="fc-topic">Topic</Label>
                    <Select
                      id="fc-topic"
                      value={newTopic}
                      onChange={(e) => setNewTopic(e.target.value)}
                    >
                      {PHRASE_TOPICS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                      <option value="Daily">Daily</option>
                    </Select>
                  </div>
                  <div className="md:col-span-2">
                    <Label htmlFor="fc-example">Usage Note / Example Sentence</Label>
                    <Input
                      id="fc-example"
                      value={newExample}
                      onChange={(e) => setNewExample(e.target.value)}
                      placeholder="Optional context or cultural note..."
                    />
                  </div>
                  <div className="md:col-span-2 flex items-center justify-end gap-2">
                    <Button type="button" variant="ghost" onClick={() => setAddingCard(false)}>
                      Cancel
                    </Button>
                    <Button type="submit">Save Flashcard</Button>
                  </div>
                </form>
              </Card>
            )}

            {/* Interactive Review Card */}
            {langCards.length === 0 ? (
              <Card className="p-8 text-center space-y-3">
                <GraduationCap className="h-8 w-8 text-muted-foreground mx-auto" />
                <h3 className="text-sm font-semibold text-foreground">
                  No data yet
                </h3>
                <p className="text-xs text-muted-foreground max-w-md mx-auto">
                  Create a custom {lang === 'hi' ? 'Hindi' : 'Bengali'} flashcard or promote phrases from the Topic Phrases tab.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <Button size="sm" onClick={() => setAddingCard(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    Create Custom Card
                  </Button>
                </div>
              </Card>
            ) : activeReviewCard ? (
              <Card className="p-6 space-y-4 border-primary/30">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    Review Queue · <strong className="text-foreground">{dueCards.length}</strong> due today
                  </span>
                  <div className="flex items-center gap-2">
                    <Badge tone="neutral">Box {activeReviewCard.leitnerBox} / 5</Badge>
                    <Badge tone="neutral">{activeReviewCard.topic}</Badge>
                  </div>
                </div>

                <div className="py-6 text-center space-y-2.5">
                  <div className="text-2xl font-semibold text-foreground">
                    {activeReviewCard.frontText}
                  </div>
                  {showTranslit && activeReviewCard.phonetic && (
                    <div className="text-sm font-mono text-primary">
                      {activeReviewCard.phonetic}
                    </div>
                  )}
                  <div className="pt-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => speak(activeReviewCard.frontText)}
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      Pronounce
                    </Button>
                  </div>

                  {showAnswer && (
                    <div className="mt-4 pt-4 border-t border-border space-y-1.5">
                      <div className="text-lg font-medium text-emerald-700 dark:text-emerald-400">
                        {activeReviewCard.backText}
                      </div>
                      {activeReviewCard.exampleSentence && (
                        <div className="text-xs text-muted-foreground">
                          {activeReviewCard.exampleSentence}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-center gap-3">
                  {!showAnswer ? (
                    <Button onClick={() => setShowAnswer(true)}>Reveal Meaning</Button>
                  ) : (
                    <>
                      <Button variant="outline" onClick={() => handleGradeCard(false)}>
                        <RotateCcw className="h-4 w-4" />
                        Again (Box 1 · 1d)
                      </Button>
                      <Button onClick={() => handleGradeCard(true)}>
                        <Check className="h-4 w-4" />
                        Knew It (Box {Math.min(5, activeReviewCard.leitnerBox + 1)})
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            ) : (
              <Card className="p-6 text-center space-y-2 border-emerald-500/30 bg-emerald-500/[0.03]">
                <Check className="h-6 w-6 text-emerald-600 mx-auto" />
                <div className="text-sm font-semibold text-foreground">
                  All caught up for {lang === 'hi' ? 'Hindi' : 'Bengali'} today!
                </div>
                <p className="text-xs text-muted-foreground">
                  You have {langCards.length} cards scheduled across Leitner boxes 1–5. Add more phrases or practice live dialogue.
                </p>
              </Card>
            )}

            {/* Deck Table */}
            {flashcards.some((c) => c.languageCode === lang) && (
              <Card className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-foreground">
                    Saved {lang === 'hi' ? 'Hindi' : 'Bengali'} Cards ({filteredLangCards.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <Input
                        aria-label="Search flashcards"
                        value={cardSearch}
                        onChange={(e) => setCardSearch(e.target.value)}
                        placeholder="Search flashcards..."
                        className="pl-7 h-8 w-44 text-xs"
                      />
                    </div>
                    <Button
                      variant={showArchivedCards ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => setShowArchivedCards((v) => !v)}
                    >
                      {showArchivedCards ? 'Viewing Archived' : 'Show Archived'}
                    </Button>
                  </div>
                </div>
                {filteredLangCards.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-3">
                    No matching flashcards in this view.
                  </p>
                ) : (
                  <div className="divide-y divide-border">
                    {filteredLangCards.map((c) => {
                      const due = isFlashcardDue(c, todayIso);
                      const isEditing = editingCardId === c.id;
                      return (
                        <div
                          key={c.id}
                          className="py-2.5 flex items-center justify-between gap-3 text-sm"
                        >
                          <div className="min-w-0 space-y-0.5 flex-1">
                            {isEditing ? (
                              <div className="flex flex-wrap gap-2">
                                <Input
                                  aria-label={`Edit front for ${c.frontText}`}
                                  value={editFront}
                                  onChange={(e) => setEditFront(e.target.value)}
                                  className="h-7 text-xs w-44"
                                />
                                <Input
                                  aria-label={`Edit meaning for ${c.frontText}`}
                                  value={editBack}
                                  onChange={(e) => setEditBack(e.target.value)}
                                  className="h-7 text-xs w-44"
                                />
                              </div>
                            ) : (
                              <>
                                <div className="font-medium text-foreground truncate">{c.frontText}</div>
                                {showTranslit && c.phonetic && (
                                  <div className="text-xs font-mono text-primary truncate">{c.phonetic}</div>
                                )}
                                <div className="text-xs text-muted-foreground truncate">
                                  {c.backText} · {c.topic}
                                  {c.archived ? ' · Archived' : ''}
                                </div>
                              </>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {isEditing ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleSaveCardEdit(c)}
                                  aria-label={`Save card ${c.frontText}`}
                                  className="rounded p-1.5 text-emerald-600 hover:bg-muted cursor-pointer"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingCardId(null)}
                                  aria-label="Cancel card edit"
                                  className="rounded p-1.5 text-muted-foreground hover:bg-muted cursor-pointer"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </>
                            ) : (
                              <>
                                <Badge tone={due ? 'warn' : 'neutral'}>
                                  Box {c.leitnerBox} · {due ? 'Due' : c.nextReviewDate}
                                </Badge>
                                <button
                                  type="button"
                                  onClick={() => speak(c.frontText)}
                                  aria-label="Pronounce card"
                                  className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                                >
                                  <Volume2 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCardId(c.id);
                                    setEditFront(c.frontText);
                                    setEditBack(c.backText);
                                  }}
                                  aria-label={`Edit card ${c.frontText}`}
                                  className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleCardArchive(c)}
                                  aria-label={c.archived ? `Restore card ${c.frontText}` : `Archive card ${c.frontText}`}
                                  className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                                >
                                  {c.archived ? (
                                    <ArchiveRestore className="h-3.5 w-3.5 text-primary" />
                                  ) : (
                                    <Archive className="h-3.5 w-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteCard(c.id)}
                                  aria-label="Delete flashcard"
                                  className="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            )}
          </div>
        )}

        {/* TAB 3: AI CONVERSATION PRACTICE WITH CORRECTION MODE */}
        {tab === 'practice' && (
          <Card className="p-5 flex flex-col justify-between min-h-[460px] space-y-4">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                    <MessageSquare className="h-4 w-4 text-primary" />
                    AI Conversation Practice ({lang === 'hi' ? 'Hindi' : 'Bengali'})
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Write in English, Roman transliteration, or {lang === 'hi' ? 'Devanagari' : 'Bengali'} script.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <SegmentedTabs
                    value={tutorMode}
                    onChange={(v) => setData((p) => ({ ...p, tutorMode: v }))}
                    options={[
                      { value: 'correction', label: 'Correction Mode' },
                      { value: 'conversation', label: 'Free Dialogue' },
                    ]}
                  />
                  {chat.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setData((p) => ({
                          ...p,
                          history: { ...(p.history ?? { hi: [], bn: [] }), [lang]: [] },
                        }))
                      }
                    >
                      Clear
                    </Button>
                  )}
                </div>
              </div>

              {/* Scenario quick-start chips */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">Scenarios:</span>
                {AI_PRACTICE_SCENARIOS[lang].map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    disabled={loading}
                    onClick={(e) => void handleSend(e, s.prompt)}
                    className="rounded-md border border-border bg-muted/40 px-2.5 py-1 text-xs text-foreground hover:bg-muted cursor-pointer disabled:opacity-50"
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {aiWarning && (
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground">
                  <AlertCircle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>{aiWarning}</span>
                </div>
              )}

              <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                {chat.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-10 text-center">
                    Pick a scenario above or type a sentence in {lang === 'hi' ? 'Hindi' : 'Bengali'} — in{' '}
                    <strong>Correction Mode</strong>, the tutor highlights grammar &amp; politeness fixes before continuing the chat.
                  </p>
                ) : (
                  chat.map((m, i) => (
                    <div
                      key={i}
                      className={`rounded-lg px-3.5 py-2.5 text-sm whitespace-pre-wrap ${
                        m.role === 'user'
                          ? 'bg-primary/10 text-foreground ml-6 sm:ml-12'
                          : 'bg-muted/60 text-foreground mr-6 sm:mr-12 border border-border'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground mb-1">
                        <span>
                          {m.role === 'user'
                            ? 'You'
                            : m.mode === 'correction'
                              ? 'Language Coach (Correction Mode)'
                              : 'Language Tutor'}
                        </span>
                        {m.role === 'tutor' && (
                          <button
                            type="button"
                            onClick={() => speak(m.text)}
                            className="hover:text-foreground cursor-pointer"
                            aria-label="Read tutor reply aloud"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      {m.text}
                    </div>
                  ))
                )}
              </div>
            </div>

            <form
              onSubmit={(e) => void handleSend(e)}
              className="flex items-center gap-2 pt-3 border-t border-border"
            >
              <Input
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={
                  tutorMode === 'correction'
                    ? `Write a ${lang === 'hi' ? 'Hindi' : 'Bengali'} sentence for grammar correction...`
                    : `Chat in ${lang === 'hi' ? 'Hindi' : 'Bengali'} or ask for a translation...`
                }
                disabled={loading}
              />
              <Button type="submit" disabled={loading || !message.trim()}>
                <Send className="h-4 w-4" />
                {loading ? 'Sending...' : 'Send'}
              </Button>
            </form>
          </Card>
        )}
      </div>
    </ModuleShell>
  );
};
