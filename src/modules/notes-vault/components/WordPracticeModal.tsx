import React, { useMemo, useState } from 'react';
import { BookA, Check, RotateCcw, X } from 'lucide-react';
import type { NoteEntry } from '../types';
import { isWordDueForReview, scheduleLeitnerReview } from '../engine';
import { Button, Card } from '../../../components/ui/primitives';

interface WordPracticeModalProps {
  open: boolean;
  wordEntries: NoteEntry[];
  onRecordPractice: (entry: NoteEntry, knewIt: boolean) => Promise<void>;
  onClose: () => void;
}

export const WordPracticeModal: React.FC<WordPracticeModalProps> = ({
  open,
  wordEntries,
  onRecordPractice,
  onClose,
}) => {
  const [practiceAll, setPracticeAll] = useState(false);
  const [flipped, setFlipped] = useState(false);
  const [index, setIndex] = useState(0);
  const [sessionStats, setSessionStats] = useState({ knew: 0, missed: 0 });

  const deck = useMemo(() => {
    const unlockedWords = wordEntries.filter((e) => e.type === 'word' && Boolean(e.wordData?.term));
    if (practiceAll) return unlockedWords;
    const due = unlockedWords.filter((e) => isWordDueForReview(e));
    return due.length > 0 ? due : unlockedWords;
  }, [wordEntries, practiceAll]);

  if (!open) return null;

  const current = deck[index];

  const handleAnswer = async (knewIt: boolean) => {
    if (!current) return;
    await onRecordPractice(current, knewIt);
    setSessionStats((s) => ({
      knew: s.knew + (knewIt ? 1 : 0),
      missed: s.missed + (knewIt ? 0 : 1),
    }));
    setFlipped(false);
    setIndex((i) => i + 1);
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Word practice flashcards"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-border bg-card shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2">
            <BookA className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-base font-semibold text-foreground">Word Practice (Leitner Boxes)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close practice mode"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {deck.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm font-medium text-foreground">No Word entries to practice yet</p>
              <p className="text-xs text-muted-foreground">
                Add Word entries with terms and meanings to practice with spaced repetition.
              </p>
            </div>
          ) : !current ? (
            <div className="py-8 text-center space-y-3">
              <p className="text-base font-semibold text-foreground">Session Complete</p>
              <p className="text-sm text-muted-foreground font-mono tabular-nums">
                Knew it: {sessionStats.knew} · Review again: {sessionStats.missed}
              </p>
              <div className="flex justify-center gap-2 pt-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPracticeAll(true);
                    setIndex(0);
                    setFlipped(false);
                    setSessionStats({ knew: 0, missed: 0 });
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Practice All Words
                </Button>
                <Button size="sm" onClick={onClose}>
                  Done
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between text-xs text-muted-foreground font-mono tabular-nums">
                <span>
                  Card {index + 1} of {deck.length}
                </span>
                <span>
                  Box {current.wordData?.practice?.box ?? 1}/5
                  {current.wordData?.language ? ` · ${current.wordData.language}` : ''}
                </span>
              </div>

              <Card className="p-6 text-center space-y-3 bg-muted/25">
                <h3 className="text-2xl font-bold text-foreground">{current.wordData?.term}</h3>
                {current.wordData?.pronunciationNote && (
                  <p className="text-xs font-mono text-muted-foreground">
                    /{current.wordData.pronunciationNote}/
                  </p>
                )}

                {flipped ? (
                  <div className="pt-4 border-t border-border space-y-2 text-left">
                    <p className="text-sm text-foreground leading-relaxed">{current.wordData?.meaning}</p>
                    {current.wordData?.exampleSentence && (
                      <p className="text-xs italic text-muted-foreground">
                        &ldquo;{current.wordData.exampleSentence}&rdquo;
                      </p>
                    )}
                    {current.wordData?.source && (
                      <p className="text-xs text-muted-foreground">Source: {current.wordData.source}</p>
                    )}
                  </div>
                ) : (
                  <div className="pt-3">
                    <Button variant="outline" size="sm" onClick={() => setFlipped(true)}>
                      Reveal Meaning
                    </Button>
                  </div>
                )}
              </Card>

              {flipped && (
                <div className="grid grid-cols-2 gap-3">
                  <Button
                    variant="outline"
                    onClick={() => void handleAnswer(false)}
                  >
                    Didn&apos;t Know (Box 1)
                  </Button>
                  <Button onClick={() => void handleAnswer(true)}>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    Knew It (Box {scheduleLeitnerReview(current.wordData?.practice, true).box})
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
