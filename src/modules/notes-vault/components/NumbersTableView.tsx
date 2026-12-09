import React, { useEffect, useState } from 'react';
import { Copy, Edit3, Eye, EyeOff, Lock } from 'lucide-react';
import type { NoteEntry } from '../types';
import { maskSecretValue } from '../engine';
import { Card, EmptyState } from '../../../components/ui/primitives';

interface NumbersTableViewProps {
  entries: NoteEntry[];
  isVaultUnlocked: boolean;
  onEdit: (entry: NoteEntry) => void;
  onCopy: (text: string, opts?: { sensitive?: boolean; label?: string }) => Promise<void>;
  onAddNumber: () => void;
}

const NumberRow: React.FC<{
  entry: NoteEntry;
  isLocked: boolean;
  onEdit: (entry: NoteEntry) => void;
  onCopy: (text: string, opts?: { sensitive?: boolean; label?: string }) => Promise<void>;
}> = ({ entry, isLocked, onEdit, onCopy }) => {
  const [revealedSec, setRevealedSec] = useState(0);

  useEffect(() => {
    if (revealedSec <= 0) return;
    const id = window.setInterval(() => {
      setRevealedSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [revealedSec]);

  const val = entry.numberData?.value ?? '';

  return (
    <tr className="border-b border-border/70 last:border-b-0 hover:bg-muted/40 transition-colors">
      <td className="px-4 py-3 font-medium text-foreground">
        <div className="flex items-center gap-2">
          {entry.sensitive && <Lock className="h-3.5 w-3.5 text-primary shrink-0" aria-label="Encrypted" />}
          <span>{entry.numberData?.label || entry.title}</span>
        </div>
      </td>
      <td className="px-4 py-3 text-muted-foreground">{entry.numberData?.category || entry.category}</td>
      <td className="px-4 py-3 font-mono tabular-nums text-foreground">
        {isLocked ? (
          <span className="text-xs text-muted-foreground">Locked — unlock vault</span>
        ) : revealedSec > 0 ? (
          val
        ) : (
          maskSecretValue(val)
        )}
      </td>
      <td className="px-4 py-3 text-xs text-muted-foreground max-w-xs truncate">
        {isLocked ? '—' : entry.numberData?.notes || '—'}
      </td>
      <td className="px-4 py-3 text-right whitespace-nowrap">
        <div className="inline-flex items-center gap-1">
          {!isLocked && val && (
            <>
              <button
                type="button"
                onClick={() => setRevealedSec((s) => (s > 0 ? 0 : 10))}
                aria-label={revealedSec > 0 ? 'Hide number' : 'Reveal number for 10 seconds'}
                className="inline-flex h-8 items-center gap-1 rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                {revealedSec > 0 ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="font-mono tabular-nums">{revealedSec}s</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reveal</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() =>
                  void onCopy(val, { sensitive: true, label: entry.numberData?.label || entry.title })
                }
                aria-label={`Copy ${entry.title}`}
                className="inline-flex h-8 items-center gap-1 rounded px-2 text-xs font-medium text-primary hover:bg-muted cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy</span>
              </button>
            </>
          )}
          <button
            type="button"
            disabled={isLocked}
            onClick={() => onEdit(entry)}
            aria-label={`Edit ${entry.title}`}
            className="inline-flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 cursor-pointer"
          >
            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </td>
    </tr>
  );
};

export const NumbersTableView: React.FC<NumbersTableViewProps> = ({
  entries,
  isVaultUnlocked,
  onEdit,
  onCopy,
  onAddNumber,
}) => {
  const numbers = entries.filter((e) => e.type === 'number');

  if (numbers.length === 0) {
    return (
      <EmptyState
        title="No Number entries yet"
        description="Save passport numbers, policy IDs, locker codes, or intercom numbers with automatic masking, 10-second reveal, and 30-second clipboard clear."
        actionLabel="Add Number"
        onAction={onAddNumber}
      />
    );
  }

  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
              <th className="px-4 py-2.5">Label</th>
              <th className="px-4 py-2.5">Category</th>
              <th className="px-4 py-2.5">Value</th>
              <th className="px-4 py-2.5">Notes</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {numbers.map((entry) => (
              <NumberRow
                key={entry.id}
                entry={entry}
                isLocked={Boolean(entry.sensitive && entry.encryptedPayload && !isVaultUnlocked)}
                onEdit={onEdit}
                onCopy={onCopy}
              />
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
};
