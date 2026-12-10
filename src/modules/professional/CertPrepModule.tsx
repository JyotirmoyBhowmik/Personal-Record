import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Flag,
  Layers,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  Upload,
} from 'lucide-react';
import { ModuleShell } from '../../components/layout/ModuleShell';
import {
  Badge,
  Button,
  Card,
  Input,
  Select,
  StatusText,
  Textarea,
} from '../../components/ui/primitives';
import { useDbModuleCollection } from '../../hooks/useDbModuleCollection';
import {
  computeTrackReadiness,
  generateLocalStudyCards,
  getTodayIso,
  gradeCertFlashcard,
  parseAiStudyCards,
  redactStudyNotesForAi,
  scoreMockExam,
  STARTER_CERT_FLASHCARDS,
  STARTER_CERT_TRACKS,
  type CertCardStatus,
  type CertFlashcardRecord,
  type CertProvider,
  type CertTrackRecord,
  type CertTrackStatus,
  type GeneratedStudyCardDraft,
  type MockExamAttempt,
  type SpacedRepetitionRating,
} from '../../lib/engines/certPrepEngine';

type ActiveTab = 'study' | 'mock' | 'deck' | 'generate';

const MAX_PDF_BYTES = 4 * 1024 * 1024;

function StatTile({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'ok' | 'warn' | 'danger' | 'neutral';
}) {
  const valClass =
    tone === 'danger'
      ? 'text-rose-600 dark:text-rose-400'
      : tone === 'warn'
        ? 'text-amber-600 dark:text-amber-400'
        : tone === 'ok'
          ? 'text-emerald-600 dark:text-emerald-400'
          : 'text-foreground';
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={`mt-1 text-2xl font-bold tracking-tight ${valClass}`}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{hint}</p>}
    </Card>
  );
}

export function CertPrepModule() {
  const {
    items: tracks,
    loaded: tracksLoaded,
    createItem: createTrack,
    updateItem: updateTrack,
    deleteItem: deleteTrack,
    importItems: importTracks,
  } = useDbModuleCollection<CertTrackRecord>({ moduleId: 'cert-prep' });

  const {
    items: flashcards,
    loaded: cardsLoaded,
    createItem: createCard,
    updateItem: updateCard,
    deleteItem: deleteCard,
    importItems: importCards,
  } = useDbModuleCollection<CertFlashcardRecord>({
    moduleId: 'cert-prep-flashcards',
    apiSlug: 'cert-prep-flashcards',
  });

  const [tab, setTab] = useState<ActiveTab>('study');
  const [selectedTrackId, setSelectedTrackId] = useState<string>('');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'danger'; text: string } | null>(null);
  const [seeding, setSeeding] = useState(false);

  const [showNewTrack, setShowNewTrack] = useState(false);
  const [newExamCode, setNewExamCode] = useState('');
  const [newExamTitle, setNewExamTitle] = useState('');
  const [newProvider, setNewProvider] = useState<CertProvider>('aws');
  const [newExamDate, setNewExamDate] = useState('');
  const [newDomainsText, setNewDomainsText] = useState('');

  const [flipped, setFlipped] = useState(false);
  const [studyDomainFilter, setStudyDomainFilter] = useState<string>('all');

  const [mockActive, setMockActive] = useState(false);
  const [mockQuestions, setMockQuestions] = useState<CertFlashcardRecord[]>([]);
  const [mockAnswers, setMockAnswers] = useState<Record<string, number>>({});
  const [mockSecondsLeft, setMockSecondsLeft] = useState(0);
  const [mockTotalSeconds, setMockTotalSeconds] = useState(600);
  const [mockResult, setMockResult] = useState<MockExamAttempt | null>(null);

  const [deckSearch, setDeckSearch] = useState('');
  const [deckStatusFilter, setDeckStatusFilter] = useState<'all' | CertCardStatus>('all');
  const [manualDomain, setManualDomain] = useState('');
  const [manualQuestion, setManualQuestion] = useState('');
  const [manualAnswer, setManualAnswer] = useState('');
  const [manualChoices, setManualChoices] = useState(['', '', '', '']);
  const [manualCorrectIdx, setManualCorrectIdx] = useState(0);

  const [sourceNotes, setSourceNotes] = useState('');
  const [genDomain, setGenDomain] = useState('General');
  const [pdfName, setPdfName] = useState('');
  const [pdfBase64, setPdfBase64] = useState('');
  const [redactNotes, setRedactNotes] = useState(true);
  const [generating, setGenerating] = useState(false);

  const activeTrack = useMemo(() => {
    if (selectedTrackId) {
      const found = tracks.find((t) => t.id === selectedTrackId);
      if (found) return found;
    }
    return tracks[0] || null;
  }, [tracks, selectedTrackId]);

  const trackCards = useMemo(() => {
    if (!activeTrack) return flashcards;
    return flashcards.filter(
      (c) => c.trackId === activeTrack.id || c.meta?.trackCode === activeTrack.examCode,
    );
  }, [flashcards, activeTrack]);

  const readiness = useMemo(
    () =>
      computeTrackReadiness(
        trackCards,
        activeTrack?.meta?.mockAttempts || [],
        activeTrack?.targetExamDate,
      ),
    [trackCards, activeTrack],
  );

  const dueQueue = useMemo(() => {
    const today = getTodayIso();
    return trackCards
      .filter((c) => (studyDomainFilter === 'all' ? true : (c.domainName || 'General') === studyDomainFilter))
      .filter((c) => c.status !== 'mastered' && (!c.nextReviewDate || c.nextReviewDate.slice(0, 10) <= today))
      .sort((a, b) => (a.leitnerBox || 1) - (b.leitnerBox || 1));
  }, [trackCards, studyDomainFilter]);

  const currentStudyCard = dueQueue[0] || null;

  useEffect(() => {
    if (!mockActive || mockSecondsLeft <= 0) return;
    const timer = setInterval(() => {
      setMockSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [mockActive, mockSecondsLeft]);

  useEffect(() => {
    if (mockActive && mockSecondsLeft === 0 && mockQuestions.length > 0 && !mockResult) {
      void handleSubmitMockExam();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mockActive, mockSecondsLeft]);

  async function handleSeedStarterBank(examCode?: string) {
    setSeeding(true);
    setNotice(null);
    try {
      const templates = examCode
        ? STARTER_CERT_TRACKS.filter((t) => t.examCode === examCode)
        : STARTER_CERT_TRACKS.slice(0, 3);

      let createdTracks = 0;
      let createdCards = 0;
      let firstTrackId = '';

      for (const tpl of templates) {
        let track = tracks.find((t) => t.examCode.toUpperCase() === tpl.examCode.toUpperCase());
        if (!track) {
          track =
            (await createTrack({
              examCode: tpl.examCode,
              examTitle: tpl.examTitle,
              provider: tpl.provider,
              readinessPct: 0,
              status: 'studying',
              domains: tpl.domains,
              meta: { passThresholdPct: tpl.passThresholdPct, mockAttempts: [] },
              tags: ['starter'],
            })) || undefined;
          if (track) createdTracks++;
        }
        if (track && !firstTrackId) firstTrackId = track.id;

        const seedCards = STARTER_CERT_FLASHCARDS.filter((c) => c.examCode === tpl.examCode);
        for (const sc of seedCards) {
          const exists = flashcards.some(
            (existing) => existing.question.trim().toLowerCase() === sc.question.trim().toLowerCase(),
          );
          if (!exists && track) {
            await createCard({
              trackId: track.id,
              domainName: sc.domainName,
              question: sc.question,
              answer: sc.answer,
              choices: sc.choices,
              correctIndex: sc.correctIndex,
              leitnerBox: 1,
              easeFactor: 2.5,
              intervalDays: 1,
              nextReviewDate: getTodayIso(),
              reviewCount: 0,
              status: 'active',
              meta: { trackCode: tpl.examCode, source: 'starter' },
              tags: [tpl.examCode.toLowerCase()],
            });
            createdCards++;
          }
        }
      }

      if (firstTrackId) setSelectedTrackId(firstTrackId);
      setNotice({
        tone: 'ok',
        text: `Loaded ${createdTracks} track(s) and ${createdCards} starter flashcard(s) into Postgres.`,
      });
    } finally {
      setSeeding(false);
    }
  }

  async function handleCreateTrack(e: React.FormEvent) {
    e.preventDefault();
    if (!newExamCode.trim() || !newExamTitle.trim()) return;
    const domains = newDomainsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const created = await createTrack({
      examCode: newExamCode.trim().toUpperCase(),
      examTitle: newExamTitle.trim(),
      provider: newProvider,
      targetExamDate: newExamDate || null,
      readinessPct: 0,
      status: newExamDate ? 'scheduled' : 'studying',
      domains: domains.length > 0 ? domains : ['Core Architecture', 'Security', 'Operations'],
      meta: { passThresholdPct: 70, mockAttempts: [] },
      tags: ['custom'],
    });
    if (created?.id) setSelectedTrackId(created.id);
    setNewExamCode('');
    setNewExamTitle('');
    setNewExamDate('');
    setNewDomainsText('');
    setShowNewTrack(false);
    setNotice({ tone: 'ok', text: `Created certification track ${newExamCode.trim().toUpperCase()}.` });
  }

  async function handleRateCard(card: CertFlashcardRecord, rating: SpacedRepetitionRating) {
    const next = gradeCertFlashcard(card, rating);
    await updateCard(card.id, {
      ...next,
      meta: {
        ...(card.meta || {}),
        lastRatedAt: new Date().toISOString(),
        lastRating: rating,
      },
    });
    setFlipped(false);

    if (activeTrack) {
      const updatedList = trackCards.map((c) => (c.id === card.id ? { ...c, ...next } : c));
      const newSummary = computeTrackReadiness(
        updatedList,
        activeTrack.meta?.mockAttempts || [],
        activeTrack.targetExamDate,
      );
      await updateTrack(activeTrack.id, { readinessPct: newSummary.readinessPct });
    }
  }

  function handleStartMockExam(minutes: number) {
    const eligible = trackCards.filter((c) => Array.isArray(c.choices) && c.choices.length >= 2);
    if (eligible.length === 0) {
      setNotice({
        tone: 'warn',
        text: 'Add or generate at least one multiple-choice question in this track to start a timed mock exam.',
      });
      return;
    }
    const pool = [...eligible];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const chosen = pool.slice(0, Math.min(20, pool.length));
    setMockQuestions(chosen);
    setMockAnswers({});
    setMockResult(null);
    setMockTotalSeconds(minutes * 60);
    setMockSecondsLeft(minutes * 60);
    setMockActive(true);
  }

  async function handleSubmitMockExam() {
    if (!activeTrack || mockQuestions.length === 0) return;
    const passThreshold = activeTrack.meta?.passThresholdPct ?? 70;
    const scored = scoreMockExam(mockQuestions, mockAnswers, passThreshold);
    const attempt: MockExamAttempt = {
      id: `mock-${Date.now()}`,
      takenAt: new Date().toISOString(),
      totalQuestions: scored.total,
      correctCount: scored.correct,
      scorePct: scored.scorePct,
      passed: scored.passed,
      durationSec: Math.max(1, mockTotalSeconds - mockSecondsLeft),
      domainScores: scored.domainScores,
    };

    const prevAttempts = activeTrack.meta?.mockAttempts || [];
    const nextAttempts = [attempt, ...prevAttempts].slice(0, 15);
    const updatedReadiness = computeTrackReadiness(trackCards, nextAttempts, activeTrack.targetExamDate);

    await updateTrack(activeTrack.id, {
      readinessPct: updatedReadiness.readinessPct,
      meta: {
        ...(activeTrack.meta || {}),
        mockAttempts: nextAttempts,
      },
    });

    setMockResult(attempt);
    setMockActive(false);
    setNotice({
      tone: scored.passed ? 'ok' : 'warn',
      text: `Mock exam submitted: ${scored.correct}/${scored.total} (${scored.scorePct}% — ${scored.passed ? 'PASS' : 'NEEDS REVIEW'}).`,
    });
  }

  async function handleAddManualCard(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTrack || !manualQuestion.trim() || !manualAnswer.trim()) return;
    const cleanChoices = manualChoices.map((c) => c.trim()).filter(Boolean);
    await createCard({
      trackId: activeTrack.id,
      domainName: manualDomain.trim() || activeTrack.domains?.[0] || 'General',
      question: manualQuestion.trim(),
      answer: manualAnswer.trim(),
      choices: cleanChoices.length >= 2 ? cleanChoices : [manualAnswer.trim().slice(0, 100), 'None of the above'],
      correctIndex: Math.min(manualCorrectIdx, Math.max(0, cleanChoices.length - 1)),
      leitnerBox: 1,
      easeFactor: 2.5,
      intervalDays: 1,
      nextReviewDate: getTodayIso(),
      reviewCount: 0,
      status: 'active',
      meta: { trackCode: activeTrack.examCode, source: 'manual' },
      tags: [activeTrack.examCode.toLowerCase()],
    });
    setManualQuestion('');
    setManualAnswer('');
    setManualChoices(['', '', '', '']);
    setNotice({ tone: 'ok', text: 'Added flashcard to deck.' });
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      if (file.size > MAX_PDF_BYTES) {
        setNotice({ tone: 'danger', text: 'PDF exceeds 4 MB limit. Please split or paste text notes instead.' });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const b64 = result.includes(',') ? result.split(',')[1] : result;
        setPdfBase64(b64);
        setPdfName(file.name);
        setNotice({
          tone: 'ok',
          text: `Loaded PDF "${file.name}" (${Math.round(file.size / 1024)} KB) for AI question generation.`,
        });
      };
      reader.readAsDataURL(file);
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        setSourceNotes(String(reader.result || ''));
        setPdfBase64('');
        setPdfName('');
        setNotice({ tone: 'ok', text: `Loaded text file "${file.name}" locally in browser.` });
      };
      reader.readAsText(file);
    }
  }

  async function handleGenerateCards(mode: 'local' | 'ai') {
    if (!activeTrack) {
      setNotice({ tone: 'warn', text: 'Create or load a certification track first.' });
      return;
    }
    if (mode === 'local' && !sourceNotes.trim()) {
      setNotice({ tone: 'warn', text: 'Paste Markdown/bullet study notes for offline generation.' });
      return;
    }
    if (mode === 'ai' && !sourceNotes.trim() && !pdfBase64) {
      setNotice({ tone: 'warn', text: 'Paste study notes or attach a PDF (<= 4 MB) first.' });
      return;
    }

    setGenerating(true);
    setNotice(null);
    try {
      let drafts: GeneratedStudyCardDraft[] = [];
      let sourceKind: 'local-notes' | 'ai-generated' = 'local-notes';

      if (mode === 'local') {
        drafts = generateLocalStudyCards(sourceNotes, genDomain || activeTrack.domains?.[0] || 'General');
      } else {
        const safeText = redactNotes
          ? redactStudyNotesForAi(sourceNotes || `Generate questions from uploaded PDF ${pdfName}`).redacted
          : sourceNotes;
        const res = await fetch('/api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            task: 'cert_prep',
            input: safeText || `Study guide for ${activeTrack.examCode}`,
            pdfBase64: pdfBase64 || undefined,
            options: { track: `${activeTrack.examCode} (${activeTrack.examTitle})` },
          }),
        });
        const data = (await res.json()) as { text?: string; warning?: string; error?: string };
        if (res.ok && data.text) {
          drafts = parseAiStudyCards(data.text, genDomain || activeTrack.domains?.[0] || 'General');
          sourceKind = 'ai-generated';
        }
        if (drafts.length === 0) {
          if (sourceNotes.trim()) {
            drafts = generateLocalStudyCards(sourceNotes, genDomain || activeTrack.domains?.[0] || 'General');
            setNotice({
              tone: 'warn',
              text: data.warning || 'AI unavailable or returned invalid JSON — generated cards locally instead.',
            });
          } else {
            setNotice({
              tone: 'warn',
              text: data.warning || data.error || 'Gemini API key is not configured on the server.',
            });
            setGenerating(false);
            return;
          }
        }
      }

      for (const d of drafts) {
        await createCard({
          trackId: activeTrack.id,
          domainName: d.domainName,
          question: d.question,
          answer: d.answer,
          choices: d.choices,
          correctIndex: d.correctIndex,
          leitnerBox: 1,
          easeFactor: 2.5,
          intervalDays: 1,
          nextReviewDate: getTodayIso(),
          reviewCount: 0,
          status: 'active',
          meta: { trackCode: activeTrack.examCode, source: sourceKind },
          tags: [activeTrack.examCode.toLowerCase(), sourceKind],
        });
      }

      setNotice({
        tone: 'ok',
        text: `Generated and saved ${drafts.length} study card(s) into ${activeTrack.examCode}.`,
      });
      setTab('study');
    } finally {
      setGenerating(false);
    }
  }

  const filteredDeck = useMemo(() => {
    const q = deckSearch.trim().toLowerCase();
    return trackCards
      .filter((c) => (deckStatusFilter === 'all' ? true : c.status === deckStatusFilter))
      .filter((c) =>
        q
          ? c.question.toLowerCase().includes(q) ||
            c.answer.toLowerCase().includes(q) ||
            (c.domainName || '').toLowerCase().includes(q)
          : true,
      );
  }, [trackCards, deckSearch, deckStatusFilter]);

  const exportPayload = useMemo(() => ({ tracks, flashcards }), [tracks, flashcards]);

  async function handleImportJson(data: unknown) {
    if (!data || typeof data !== 'object') return;
    const obj = data as { tracks?: CertTrackRecord[]; flashcards?: CertFlashcardRecord[] };
    if (Array.isArray(obj.tracks) && obj.tracks.length > 0) {
      await importTracks(obj.tracks);
    }
    if (Array.isArray(obj.flashcards) && obj.flashcards.length > 0) {
      await importCards(obj.flashcards);
    }
    setNotice({ tone: 'ok', text: 'Imported certification tracks and flashcards.' });
  }

  function getCsvRows() {
    return flashcards.map((c) => ({
      id: c.id,
      trackCode: c.meta?.trackCode || activeTrack?.examCode || '',
      domainName: c.domainName || 'General',
      question: c.question,
      answer: c.answer,
      choices: (c.choices || []).join(' | '),
      correctIndex: c.correctIndex,
      leitnerBox: c.leitnerBox,
      nextReviewDate: c.nextReviewDate,
      status: c.status,
    }));
  }

  async function handleImportCsv(rows: Array<Record<string, string>>) {
    const mapped = rows
      .filter((r) => (r.question || '').trim() && (r.answer || '').trim())
      .map((r) => {
        const choices = (r.choices || '')
          .split('|')
          .map((s) => s.trim())
          .filter(Boolean);
        return {
          trackId: activeTrack?.id ?? null,
          domainName: (r.domainName || 'General').trim(),
          question: r.question.trim(),
          answer: r.answer.trim(),
          choices: choices.length >= 2 ? choices : [r.answer.trim().slice(0, 100), 'None of the above'],
          correctIndex: Number.isFinite(Number(r.correctIndex)) ? Number(r.correctIndex) : 0,
          leitnerBox: Math.max(1, Math.min(5, Number(r.leitnerBox) || 1)),
          easeFactor: 2.5,
          intervalDays: 1,
          nextReviewDate: (r.nextReviewDate || getTodayIso()).slice(0, 10),
          reviewCount: 0,
          status: (['active', 'mastered', 'flagged'].includes(r.status || '') ? r.status : 'active') as CertCardStatus,
          meta: { trackCode: (r.trackCode || activeTrack?.examCode || 'CUSTOM').trim(), source: 'manual' as const },
          tags: ['csv-import'],
        };
      });
    if (mapped.length > 0) {
      await importCards(mapped as CertFlashcardRecord[]);
      setNotice({ tone: 'ok', text: `Imported ${mapped.length} flashcard(s) from CSV.` });
    }
  }

  const loading = !tracksLoaded || !cardsLoaded;
  const formattedTimer = `${String(Math.floor(mockSecondsLeft / 60)).padStart(2, '0')}:${String(mockSecondsLeft % 60).padStart(2, '0')}`;

  return (
    <ModuleShell
      moduleId="cert-prep"
      exportData={exportPayload}
      onImportData={handleImportJson}
      getCsvRows={getCsvRows}
      onImportCsv={handleImportCsv}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => handleSeedStarterBank()} disabled={seeding}>
            <Award className="mr-1.5 h-4 w-4" /> {seeding ? 'Loading...' : 'Load Starter Decks'}
          </Button>
          <Button size="sm" onClick={() => setShowNewTrack((v) => !v)}>
            <Plus className="mr-1.5 h-4 w-4" /> New Track
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {showNewTrack && (
          <Card className="space-y-3 p-4">
            <h3 className="text-base font-semibold">Add Certification Track</h3>
            <form onSubmit={handleCreateTrack} className="grid gap-3 sm:grid-cols-12">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-muted-foreground">Exam Code</label>
                <Input
                  value={newExamCode}
                  onChange={(e) => setNewExamCode(e.target.value)}
                  placeholder="CISSP"
                  required
                />
              </div>
              <div className="sm:col-span-4">
                <label className="mb-1 block text-xs text-muted-foreground">Exam Title</label>
                <Input
                  value={newExamTitle}
                  onChange={(e) => setNewExamTitle(e.target.value)}
                  placeholder="Certified Information Systems Security Professional"
                  required
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-muted-foreground">Provider</label>
                <Select value={newProvider} onChange={(e) => setNewProvider(e.target.value as CertProvider)}>
                  <option value="cisco">Cisco</option>
                  <option value="azure">Microsoft Azure</option>
                  <option value="isc2">ISC2</option>
                  <option value="aws">AWS</option>
                  <option value="cncf">CNCF</option>
                  <option value="gcp">GCP</option>
                  <option value="comp_tia">CompTIA</option>
                  <option value="other">Other</option>
                </Select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-muted-foreground">Target Exam Date</label>
                <Input type="date" value={newExamDate} onChange={(e) => setNewExamDate(e.target.value)} />
              </div>
              <div className="flex items-end sm:col-span-2">
                <Button type="submit" className="w-full">
                  Create Track
                </Button>
              </div>
              <div className="sm:col-span-12">
                <label className="mb-1 block text-xs text-muted-foreground">
                  Exam Domains (comma-separated)
                </label>
                <Input
                  value={newDomainsText}
                  onChange={(e) => setNewDomainsText(e.target.value)}
                  placeholder="Architecture, Security, Networking, Automation"
                />
              </div>
            </form>
          </Card>
        )}

        {tracks.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
            <div className="flex flex-wrap items-center gap-2">
              {tracks.map((t) => (
                <Button
                  key={t.id}
                  size="sm"
                  variant={activeTrack?.id === t.id ? 'default' : 'outline'}
                  onClick={() => {
                    setSelectedTrackId(t.id);
                    setFlipped(false);
                    setStudyDomainFilter('all');
                  }}
                >
                  {t.examCode}
                </Button>
              ))}
            </div>
            {activeTrack && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-muted-foreground">Target date:</span>
                <Input
                  type="date"
                  value={activeTrack.targetExamDate ? activeTrack.targetExamDate.slice(0, 10) : ''}
                  onChange={(e) =>
                    updateTrack(activeTrack.id, {
                      targetExamDate: e.target.value || null,
                      status: (e.target.value ? 'scheduled' : 'studying') as CertTrackStatus,
                    })
                  }
                  className="h-7 w-36 text-xs"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    await deleteTrack(activeTrack.id);
                    setSelectedTrackId('');
                  }}
                  aria-label="Delete track"
                >
                  <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                </Button>
              </div>
            )}
          </div>
        )}

        {!loading && tracks.length === 0 && (
          <Card className="flex flex-col items-center gap-3 p-8 text-center">
            <Award className="h-10 w-10 text-primary" />
            <h3 className="text-base font-semibold">Start Your Certification Track</h3>
            <p className="max-w-md text-sm text-muted-foreground">
              Load starter decks for CCNP ENCOR, Microsoft AZ-305, and CISSP, or create a custom exam track to begin spaced repetition and timed mock exams.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => handleSeedStarterBank()} disabled={seeding}>
                Load CCNP + AZ-305 + CISSP Starters
              </Button>
              <Button variant="outline" onClick={() => setShowNewTrack(true)}>
                Create Custom Track
              </Button>
            </div>
          </Card>
        )}

        {activeTrack && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatTile
                label="Exam Readiness"
                value={`${readiness.readinessPct}%`}
                tone={readiness.readinessPct >= 75 ? 'ok' : readiness.readinessPct >= 45 ? 'warn' : 'danger'}
                hint={activeTrack.examTitle}
              />
              <StatTile
                label="Due Today"
                value={String(readiness.dueTodayCount)}
                tone={readiness.dueTodayCount > 0 ? 'warn' : 'ok'}
                hint={`${readiness.totalCards} cards in track`}
              />
              <StatTile
                label="Mastered (Box 5)"
                value={String(readiness.masteredCount)}
                tone="ok"
                hint={`${readiness.flaggedCount} flagged`}
              />
              <StatTile
                label="Exam Countdown"
                value={
                  readiness.daysToExam === null
                    ? 'Unscheduled'
                    : readiness.daysToExam < 0
                      ? 'Past date'
                      : `${readiness.daysToExam}d`
                }
                tone={readiness.daysToExam !== null && readiness.daysToExam <= 14 ? 'warn' : 'neutral'}
                hint={activeTrack.targetExamDate ? activeTrack.targetExamDate.slice(0, 10) : 'Set target date above'}
              />
            </div>

            {readiness.domainStats.length > 0 && (
              <Card className="p-3.5">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Target className="h-3.5 w-3.5" /> Domain Readiness Breakdown
                  </span>
                  {readiness.weakestDomains.length > 0 && (
                    <Badge tone="warn">
                      Focus area: {readiness.weakestDomains[0].domain} ({readiness.weakestDomains[0].readinessPct}%)
                    </Badge>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {readiness.domainStats.map((d) => (
                    <div key={d.domain} className="rounded-lg border border-border p-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-foreground">{d.domain}</span>
                        <Badge tone={d.readinessPct >= 75 ? 'ok' : d.readinessPct >= 50 ? 'warn' : 'danger'}>
                          {d.readinessPct}%
                        </Badge>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${Math.max(4, d.readinessPct)}%` }}
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {d.cardCount} cards · Avg Box {d.avgBox}
                        {d.mockAccuracyPct !== null ? ` · Mock ${d.mockAccuracyPct}%` : ''}
                      </p>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            <div className="flex flex-wrap gap-2 border-b border-border pb-2">
              <Button variant={tab === 'study' ? 'default' : 'ghost'} size="sm" onClick={() => setTab('study')}>
                <BookOpen className="mr-1.5 h-4 w-4" /> Spaced Repetition ({dueQueue.length})
              </Button>
              <Button variant={tab === 'mock' ? 'default' : 'ghost'} size="sm" onClick={() => setTab('mock')}>
                <Clock className="mr-1.5 h-4 w-4" /> Timed Mock Exam
              </Button>
              <Button variant={tab === 'deck' ? 'default' : 'ghost'} size="sm" onClick={() => setTab('deck')}>
                <Layers className="mr-1.5 h-4 w-4" /> Deck &amp; Cards ({trackCards.length})
              </Button>
              <Button variant={tab === 'generate' ? 'default' : 'ghost'} size="sm" onClick={() => setTab('generate')}>
                <Sparkles className="mr-1.5 h-4 w-4" /> Notes / PDF Generator
              </Button>
            </div>

            {notice && (
              <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
                <StatusText tone={notice.tone}>{notice.text}</StatusText>
              </div>
            )}

            {tab === 'study' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Select
                    value={studyDomainFilter}
                    onChange={(e) => {
                      setStudyDomainFilter(e.target.value);
                      setFlipped(false);
                    }}
                    className="w-60"
                  >
                    <option value="all">All Domains ({trackCards.length})</option>
                    {readiness.domainStats.map((d) => (
                      <option key={d.domain} value={d.domain}>
                        {d.domain} ({d.dueCount} due)
                      </option>
                    ))}
                  </Select>
                  <span className="text-xs text-muted-foreground">
                    Leitner Box 1–5 + SM-2 ease scheduler · Persisted to Postgres
                  </span>
                </div>

                {currentStudyCard ? (
                  <Card className="mx-auto max-w-3xl space-y-5 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="neutral">{currentStudyCard.domainName || 'General'}</Badge>
                        <Badge tone={currentStudyCard.leitnerBox >= 4 ? 'ok' : 'warn'}>
                          Box {currentStudyCard.leitnerBox}/5
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          Reviews: {currentStudyCard.reviewCount} · Ease:{' '}
                          {Number(currentStudyCard.easeFactor || 2.5).toFixed(2)}
                        </span>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          updateCard(currentStudyCard.id, {
                            status: currentStudyCard.status === 'flagged' ? 'active' : 'flagged',
                          })
                        }
                      >
                        <Flag
                          className={`h-4 w-4 ${
                            currentStudyCard.status === 'flagged' ? 'text-amber-500' : 'text-muted-foreground'
                          }`}
                        />
                      </Button>
                    </div>

                    <div className="rounded-xl border border-border bg-muted/20 p-5">
                      <p className="text-base font-medium leading-relaxed text-foreground">
                        {currentStudyCard.question}
                      </p>
                      {Array.isArray(currentStudyCard.choices) && currentStudyCard.choices.length > 0 && (
                        <ul className="mt-4 space-y-1.5 text-sm text-muted-foreground">
                          {currentStudyCard.choices.map((ch, idx) => (
                            <li
                              key={idx}
                              className={`rounded-md border px-3 py-1.5 ${
                                flipped && idx === currentStudyCard.correctIndex
                                  ? 'border-emerald-500/60 bg-emerald-500/10 font-medium text-foreground'
                                  : 'border-border/60'
                              }`}
                            >
                              {String.fromCharCode(65 + idx)}. {ch}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {!flipped ? (
                      <Button className="w-full" onClick={() => setFlipped(true)}>
                        Reveal Answer &amp; Explanation
                      </Button>
                    ) : (
                      <div className="space-y-4">
                        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm text-foreground">
                          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                            Explanation
                          </p>
                          <p>{currentStudyCard.answer}</p>
                        </div>

                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          <Button variant="destructive" onClick={() => handleRateCard(currentStudyCard, 'again')}>
                            <RotateCcw className="mr-1 h-3.5 w-3.5" /> Again (1d)
                          </Button>
                          <Button variant="outline" onClick={() => handleRateCard(currentStudyCard, 'hard')}>
                            Hard
                          </Button>
                          <Button variant="secondary" onClick={() => handleRateCard(currentStudyCard, 'good')}>
                            Good
                          </Button>
                          <Button onClick={() => handleRateCard(currentStudyCard, 'easy')}>
                            Easy
                          </Button>
                        </div>
                      </div>
                    )}
                  </Card>
                ) : (
                  <Card className="flex flex-col items-center gap-2 p-8 text-center">
                    <CheckCircle2 className="h-9 w-9 text-emerald-500" />
                    <p className="font-semibold text-foreground">All caught up for today!</p>
                    <p className="text-sm text-muted-foreground">
                      No flashcards are due right now in {activeTrack.examCode}. Try a Timed Mock Exam or generate new scenario cards.
                    </p>
                    <div className="mt-2 flex gap-2">
                      <Button size="sm" onClick={() => setTab('mock')}>
                        Start Timed Mock
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setTab('generate')}>
                        Add From Notes
                      </Button>
                    </div>
                  </Card>
                )}
              </div>
            )}

            {tab === 'mock' && (
              <div className="space-y-4">
                {!mockActive ? (
                  <div className="grid gap-4 lg:grid-cols-12">
                    <Card className="space-y-4 p-4 lg:col-span-6">
                      <h3 className="text-base font-semibold">Launch Timed Mock Exam</h3>
                      <p className="text-sm text-muted-foreground">
                        Draws up to 20 randomized multiple-choice questions from <strong>{activeTrack.examCode}</strong> ({trackCards.length} available). Passing score: {activeTrack.meta?.passThresholdPct ?? 70}%.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button onClick={() => handleStartMockExam(10)}>
                          <Play className="mr-1.5 h-4 w-4" /> Quick Sprint (10 min)
                        </Button>
                        <Button variant="secondary" onClick={() => handleStartMockExam(25)}>
                          <Clock className="mr-1.5 h-4 w-4" /> Full Practice (25 min)
                        </Button>
                      </div>

                      {mockResult && (
                        <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-4">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-semibold">Latest Exam Result</span>
                            <Badge tone={mockResult.passed ? 'ok' : 'danger'}>
                              {mockResult.scorePct}% ({mockResult.passed ? 'PASSED' : 'FAILED'})
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {mockResult.correctCount} / {mockResult.totalQuestions} correct in{' '}
                            {Math.round(mockResult.durationSec / 60)}m {mockResult.durationSec % 60}s
                          </p>
                          <div className="space-y-1 pt-1">
                            {Object.entries(mockResult.domainScores).map(([dom, st]) => (
                              <div key={dom} className="flex justify-between text-xs">
                                <span>{dom}</span>
                                <span className="font-medium">
                                  {st.correct}/{st.total} ({st.pct}%)
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </Card>

                    <Card className="space-y-2 p-4 lg:col-span-6">
                      <h3 className="text-base font-semibold">Mock Exam History</h3>
                      {(activeTrack.meta?.mockAttempts || []).length === 0 ? (
                        <p className="text-sm text-muted-foreground">No mock attempts recorded yet.</p>
                      ) : (
                        (activeTrack.meta?.mockAttempts || []).map((att) => (
                          <div
                            key={att.id}
                            className="flex items-center justify-between rounded-lg border border-border p-2.5 text-xs"
                          >
                            <div>
                              <p className="font-medium text-foreground">
                                {att.correctCount}/{att.totalQuestions} correct
                              </p>
                              <p className="text-muted-foreground">{att.takenAt.slice(0, 16).replace('T', ' ')}</p>
                            </div>
                            <Badge tone={att.passed ? 'ok' : 'danger'}>
                              {att.scorePct}% · {att.passed ? 'PASS' : 'REVIEW'}
                            </Badge>
                          </div>
                        ))
                      )}
                    </Card>
                  </div>
                ) : (
                  <Card className="space-y-5 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-semibold">
                        {activeTrack.examCode} Timed Exam ({Object.keys(mockAnswers).length}/{mockQuestions.length} answered)
                      </h3>
                      <Badge tone={mockSecondsLeft < 60 ? 'danger' : 'warn'}>
                        <Clock className="mr-1 inline h-3.5 w-3.5" /> {formattedTimer}
                      </Badge>
                    </div>
                    {mockQuestions.map((q, qIdx) => (
                      <div key={q.id} className="space-y-2 rounded-lg border border-border p-4">
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>Question {qIdx + 1}</span>
                          <span>{q.domainName || 'General'}</span>
                        </div>
                        <p className="text-sm font-medium text-foreground">{q.question}</p>
                        <div className="space-y-1.5 pt-1">
                          {(q.choices || []).map((ch, cIdx) => {
                            const selected = mockAnswers[q.id] === cIdx;
                            return (
                              <button
                                key={cIdx}
                                type="button"
                                onClick={() => setMockAnswers((prev) => ({ ...prev, [q.id]: cIdx }))}
                                className={`w-full rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                                  selected
                                    ? 'border-primary bg-primary/10 font-medium text-foreground'
                                    : 'border-border hover:bg-muted/40'
                                }`}
                              >
                                {String.fromCharCode(65 + cIdx)}. {ch}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => setMockActive(false)}>
                        Cancel
                      </Button>
                      <Button onClick={handleSubmitMockExam}>Submit Mock Exam</Button>
                    </div>
                  </Card>
                )}
              </div>
            )}

            {tab === 'deck' && (
              <div className="space-y-4">
                <Card className="space-y-3 p-4">
                  <h3 className="text-base font-semibold">Add Manual Flashcard / MCQ</h3>
                  <form onSubmit={handleAddManualCard} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Input
                        value={manualDomain}
                        onChange={(e) => setManualDomain(e.target.value)}
                        placeholder={`Domain (e.g., ${activeTrack.domains?.[0] || 'Architecture'})`}
                      />
                      <div className="sm:col-span-2">
                        <Input
                          value={manualQuestion}
                          onChange={(e) => setManualQuestion(e.target.value)}
                          placeholder="Scenario or conceptual question..."
                          required
                        />
                      </div>
                    </div>
                    <Textarea
                      rows={2}
                      value={manualAnswer}
                      onChange={(e) => setManualAnswer(e.target.value)}
                      placeholder="Correct answer and architectural explanation..."
                      required
                    />
                    <div className="grid gap-2 sm:grid-cols-2">
                      {manualChoices.map((ch, idx) => (
                        <Input
                          key={idx}
                          value={ch}
                          onChange={(e) =>
                            setManualChoices((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                          }
                          placeholder={`Option ${String.fromCharCode(65 + idx)}${idx === manualCorrectIdx ? ' (Correct)' : ''}`}
                        />
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-muted-foreground">Correct Option:</span>
                        <Select
                          value={String(manualCorrectIdx)}
                          onChange={(e) => setManualCorrectIdx(Number(e.target.value))}
                          className="h-8 w-24 text-xs"
                        >
                          <option value="0">Option A</option>
                          <option value="1">Option B</option>
                          <option value="2">Option C</option>
                          <option value="3">Option D</option>
                        </Select>
                      </div>
                      <Button type="submit" size="sm">
                        <Plus className="mr-1 h-4 w-4" /> Save Card
                      </Button>
                    </div>
                  </form>
                </Card>

                <div className="flex flex-wrap gap-2">
                  <Input
                    value={deckSearch}
                    onChange={(e) => setDeckSearch(e.target.value)}
                    placeholder="Search questions, answers, domains..."
                    className="max-w-xs"
                  />
                  <Select
                    value={deckStatusFilter}
                    onChange={(e) => setDeckStatusFilter(e.target.value as 'all' | CertCardStatus)}
                    className="w-40"
                  >
                    <option value="all">All cards</option>
                    <option value="active">Active</option>
                    <option value="mastered">Mastered</option>
                    <option value="flagged">Flagged</option>
                  </Select>
                </div>

                <Card className="divide-y divide-border">
                  {filteredDeck.length === 0 ? (
                    <p className="p-6 text-center text-sm text-muted-foreground">No matching flashcards.</p>
                  ) : (
                    filteredDeck.map((c) => (
                      <div key={c.id} className="flex items-start justify-between gap-3 p-3.5">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone="neutral">{c.domainName || 'General'}</Badge>
                            <Badge tone={c.status === 'mastered' ? 'ok' : c.status === 'flagged' ? 'warn' : 'neutral'}>
                              Box {c.leitnerBox} · {c.status}
                            </Badge>
                            <span className="text-xs text-muted-foreground">
                              Next: {c.nextReviewDate?.slice(0, 10)}
                            </span>
                          </div>
                          <p className="text-sm font-medium text-foreground">{c.question}</p>
                          <p className="text-xs text-muted-foreground">{c.answer}</p>
                        </div>
                        <div className="flex gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              updateCard(c.id, { status: c.status === 'flagged' ? 'active' : 'flagged' })
                            }
                            aria-label="Flag card"
                          >
                            <Flag
                              className={`h-4 w-4 ${c.status === 'flagged' ? 'text-amber-500' : 'text-muted-foreground'}`}
                            />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => deleteCard(c.id)}
                            aria-label="Delete card"
                          >
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </Card>
              </div>
            )}

            {tab === 'generate' && (
              <Card className="space-y-4 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">Generate Study Cards from Notes or PDF</h3>
                  <Badge tone="ok">Local Parser + Optional Gemini AI</Badge>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">Target Domain</label>
                    <Input
                      value={genDomain}
                      onChange={(e) => setGenDomain(e.target.value)}
                      placeholder={activeTrack.domains?.[0] || 'Architecture'}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Upload .md / .txt or PDF (max 4 MB)
                    </label>
                    <label className="flex h-10 cursor-pointer items-center gap-2 rounded-md border border-dashed border-border px-3 text-xs text-muted-foreground hover:bg-muted/40">
                      <Upload className="h-4 w-4" />
                      <span className="truncate">{pdfName || 'Choose study file...'}</span>
                      <input
                        type="file"
                        accept=".md,.txt,.pdf,application/pdf,text/plain,text/markdown"
                        onChange={handleFileUpload}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Paste Study Notes (use &quot;## Domain&quot; and &quot;Term: Definition&quot; bullets for crisp offline cards)
                  </label>
                  <Textarea
                    rows={9}
                    value={sourceNotes}
                    onChange={(e) => setSourceNotes(e.target.value)}
                    placeholder={`## BGP Routing\n- Local Preference: Well-known discretionary attribute used within an AS to choose the outbound exit path (higher preferred).\n- MED: Optional non-transitive attribute hinting external neighbors which inbound path to prefer (lower preferred).`}
                    className="font-mono text-xs"
                  />
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={redactNotes}
                    onChange={(e) => setRedactNotes(e.target.checked)}
                    className="rounded border-border"
                  />
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Redact internal IPs, hostnames, and secrets locally before sending text to Gemini AI</span>
                </label>

                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => handleGenerateCards('local')} disabled={generating}>
                    <BookOpen className="mr-1.5 h-4 w-4" /> Generate Offline from Notes
                  </Button>
                  <Button variant="secondary" onClick={() => handleGenerateCards('ai')} disabled={generating}>
                    <Sparkles className="mr-1.5 h-4 w-4" /> {generating ? 'Generating...' : 'Generate Exam MCQs with AI'}
                  </Button>
                </div>
              </Card>
            )}
          </>
        )}
      </div>
    </ModuleShell>
  );
}
