import {
  NOTES_VAULT_SCHEMA_VERSION,
  type NoteEntry,
  type NoteEntryDraft,
  type NoteEntryType,
  type NoteListItem,
  type WordPracticeState,
} from './types';

// ---------------------------------------------------------------------------
// 1. Quick-Capture Type Detection
// ---------------------------------------------------------------------------

export interface QuickCaptureResult {
  detectedType: NoteEntryType;
  draft: NoteEntryDraft;
  reason: string;
}

const DIGITS_ONLY_RE = /^[\d\s\-+()./]{4,32}$/;
const LABEL_VALUE_NUMBER_RE = /^([A-Za-z][A-Za-z0-9\s/()&-]{1,40})\s*[:=]\s*([A-Z0-9\s\-+/#.]{3,36})$/i;
const WORD_DEFINITION_RE = /^([^\s:–—-]{2,32})\s*(?:—|–|\s-\s|:\s)\s*(.{3,})$/;
const LIST_LINE_RE = /^\s*(?:[-*•]|\d+[.)]|\[[ xX]\])\s+(.+)$/;

export function detectQuickCapture(rawInput: string, overrideType?: NoteEntryType): QuickCaptureResult {
  const trimmed = rawInput.trim();
  const lines = trimmed.split(/\r?\n/).map((l) => l.trimEnd());
  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);

  let detectedType: NoteEntryType = 'mixed';
  let reason = 'Free-form note';

  const listMatches = nonEmptyLines.filter((l) => LIST_LINE_RE.test(l));
  const labelNumMatch = nonEmptyLines.length === 1 ? trimmed.match(LABEL_VALUE_NUMBER_RE) : null;
  const wordDefMatch = nonEmptyLines.length === 1 ? trimmed.match(WORD_DEFINITION_RE) : null;

  if (nonEmptyLines.length > 0 && listMatches.length >= 1 && listMatches.length >= nonEmptyLines.length - 1) {
    detectedType = 'list';
    reason = 'Lines start with list markers';
  } else if (DIGITS_ONLY_RE.test(trimmed)) {
    detectedType = 'number';
    reason = 'Digits-only code or number';
  } else if (labelNumMatch && /\d/.test(labelNumMatch[2])) {
    detectedType = 'number';
    reason = 'Label: value with digits';
  } else if (
    nonEmptyLines.length === 1 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith('“') && trimmed.endsWith('”')) ||
      trimmed.includes(' — ') ||
      trimmed.includes(' - ')) &&
    trimmed.length >= 28 &&
    !wordDefMatch
  ) {
    detectedType = 'sentence';
    reason = 'Quote or snippet';
  } else if (wordDefMatch && !/\d{4,}/.test(wordDefMatch[2])) {
    detectedType = 'word';
    reason = 'Term and meaning pair';
  } else if (nonEmptyLines.length === 1 && !trimmed.includes(' ') && trimmed.length >= 2 && trimmed.length <= 28 && !/\d/.test(trimmed)) {
    detectedType = 'word';
    reason = 'Single word term';
  } else if (nonEmptyLines.length <= 2 && trimmed.length >= 20 && trimmed.length <= 240 && /[.!?]$/.test(trimmed)) {
    detectedType = 'sentence';
    reason = 'Sentence or snippet';
  }

  const finalType = overrideType ?? detectedType;

  // Build smart pre-populated draft for the chosen type
  const base: NoteEntryDraft = {
    type: finalType,
    title: '',
    body: '',
    tags: [],
    category: 'General',
    colorLabel: 'none',
    pinned: false,
    sensitive: false,
  };

  if (finalType === 'number') {
    if (labelNumMatch) {
      const label = labelNumMatch[1].trim();
      const value = labelNumMatch[2].trim();
      base.title = label;
      base.numberData = { label, value, category: 'General', notes: '' };
    } else {
      base.title = 'Quick Number';
      base.numberData = { label: 'Quick Number', value: trimmed, category: 'General', notes: '' };
    }
    base.category = 'Identity & Docs';
  } else if (finalType === 'list') {
    const firstIsHeading = nonEmptyLines.length > 1 && !LIST_LINE_RE.test(nonEmptyLines[0]);
    const title = firstIsHeading ? nonEmptyLines[0].replace(/:$/, '').trim() : 'Quick List';
    const itemLines = firstIsHeading ? nonEmptyLines.slice(1) : nonEmptyLines;
    const ordered = itemLines.some((l) => /^\s*\d+[.)]\s+/.test(l));
    const items: NoteListItem[] = itemLines.map((line, i) => {
      const m = line.match(LIST_LINE_RE);
      const text = (m ? m[1] : line).trim();
      const checked = /^\s*\[[xX]\]/.test(line);
      return { id: `item-${i + 1}-${Date.now()}`, text, checked };
    });
    base.title = title;
    base.listData = { ordered, items: items.length ? items : [{ id: `item-1-${Date.now()}`, text: trimmed, checked: false }] };
  } else if (finalType === 'word') {
    if (wordDefMatch) {
      const term = wordDefMatch[1].trim();
      const meaning = wordDefMatch[2].trim();
      base.title = term;
      base.body = meaning;
      base.wordData = {
        term,
        meaning,
        language: '',
        exampleSentence: '',
        pronunciationNote: '',
        source: '',
      };
    } else {
      base.title = trimmed || 'New Word';
      base.wordData = {
        term: trimmed,
        meaning: '',
        language: '',
        exampleSentence: '',
        pronunciationNote: '',
        source: '',
      };
    }
    base.category = 'Learning';
  } else if (finalType === 'sentence') {
    const cleaned = trimmed.replace(/^[“"]|[”"]$/g, '');
    const title = cleaned.slice(0, 56) + (cleaned.length > 56 ? '…' : '');
    base.title = title || 'Quick Snippet';
    base.body = cleaned;
    base.sentenceData = {
      text: cleaned,
      sourceOrAuthor: '',
      purpose: 'quote',
    };
  } else {
    const firstLine = (nonEmptyLines[0] ?? 'Quick Note').replace(/^#+\s*/, '').trim();
    base.title = firstLine.slice(0, 72) || 'Quick Note';
    base.body = nonEmptyLines.length > 1 ? nonEmptyLines.slice(1).join('\n') : trimmed;
  }

  return { detectedType, draft: base, reason };
}

// ---------------------------------------------------------------------------
// 2. List Item Reorder (Pure)
// ---------------------------------------------------------------------------

export function reorderListItems<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

// ---------------------------------------------------------------------------
// 3. Leitner Box Spaced Repetition (Word Practice Mode)
// ---------------------------------------------------------------------------

/** Days until next review per Leitner box (1..5). */
export const LEITNER_INTERVAL_DAYS: Record<1 | 2 | 3 | 4 | 5, number> = {
  1: 1,
  2: 3,
  3: 7,
  4: 14,
  5: 30,
};

export function scheduleLeitnerReview(
  current: WordPracticeState | undefined,
  knewIt: boolean,
  now: Date = new Date(),
): WordPracticeState {
  const prevBox = current?.box ?? 1;
  const nextBox = (knewIt ? Math.min(5, prevBox + 1) : 1) as 1 | 2 | 3 | 4 | 5;
  const intervalDays = LEITNER_INTERVAL_DAYS[nextBox];
  const nextDate = new Date(now.getTime() + intervalDays * 24 * 60 * 60 * 1000);

  return {
    box: nextBox,
    nextReviewAt: nextDate.toISOString(),
    lastReviewedAt: now.toISOString(),
    correctCount: (current?.correctCount ?? 0) + (knewIt ? 1 : 0),
    wrongCount: (current?.wrongCount ?? 0) + (knewIt ? 0 : 1),
  };
}

export function isWordDueForReview(entry: NoteEntry, now: Date = new Date()): boolean {
  if (entry.type !== 'word' || entry.archived || entry.deletedAt) return false;
  const nextReviewAt = entry.wordData?.practice?.nextReviewAt;
  if (!nextReviewAt) return true;
  const target = new Date(nextReviewAt).getTime();
  return Number.isNaN(target) || target <= now.getTime();
}

// ---------------------------------------------------------------------------
// 4. Masking & Formatting / Copy Text
// ---------------------------------------------------------------------------

export function maskSecretValue(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '••••';
  if (trimmed.length <= 4) return '•'.repeat(Math.max(4, trimmed.length));
  return `${'•'.repeat(Math.min(8, trimmed.length - 4))} ${trimmed.slice(-4)}`;
}

export function formatEntryAsPlainText(entry: NoteEntry): string {
  const lines: string[] = [entry.title];
  if (entry.type === 'word' && entry.wordData) {
    lines.push(`Term: ${entry.wordData.term}`);
    if (entry.wordData.language) lines.push(`Language: ${entry.wordData.language}`);
    if (entry.wordData.pronunciationNote) lines.push(`Pronunciation: ${entry.wordData.pronunciationNote}`);
    lines.push(`Meaning: ${entry.wordData.meaning}`);
    if (entry.wordData.exampleSentence) lines.push(`Example: ${entry.wordData.exampleSentence}`);
    if (entry.wordData.source) lines.push(`Source: ${entry.wordData.source}`);
  } else if (entry.type === 'number' && entry.numberData) {
    lines.push(`${entry.numberData.label}: ${entry.numberData.value}`);
    if (entry.numberData.notes) lines.push(`Notes: ${entry.numberData.notes}`);
  } else if (entry.type === 'list' && entry.listData) {
    entry.listData.items.forEach((item, i) => {
      const prefix = entry.listData?.ordered ? `${i + 1}.` : '-';
      const box = item.checked ? '[x]' : '[ ]';
      lines.push(`${prefix} ${box} ${item.text}${item.note ? ` (${item.note})` : ''}`);
    });
  } else if (entry.type === 'sentence' && entry.sentenceData) {
    lines.push(entry.sentenceData.text);
    if (entry.sentenceData.sourceOrAuthor) lines.push(`— ${entry.sentenceData.sourceOrAuthor}`);
  } else if (entry.body) {
    lines.push(entry.body);
  }
  if (entry.tags.length > 0) {
    lines.push(`Tags: ${entry.tags.join(', ')}`);
  }
  return lines.join('\n');
}

export function formatListAsPlainText(entry: NoteEntry): string {
  if (!entry.listData) return formatEntryAsPlainText(entry);
  return entry.listData.items
    .map((item, idx) => {
      const prefix = entry.listData?.ordered ? `${idx + 1}.` : '-';
      const check = item.checked ? '[x]' : '[ ]';
      return `${prefix} ${check} ${item.text}${item.note ? ` — ${item.note}` : ''}`;
    })
    .join('\n');
}

// ---------------------------------------------------------------------------
// 5. Export (JSON, CSV, Markdown) & Bulk Import (Text / CSV)
// ---------------------------------------------------------------------------

/**
 * Exports entries as versioned JSON.
 * IMPORTANT: Always pass stored Dexie entries so sensitive entries keep their
 * `encryptedPayload` ciphertext intact and never leak decrypted plaintext.
 */
export function exportNotesAsJson(entries: NoteEntry[]): string {
  return JSON.stringify(
    {
      moduleId: 'notes-vault',
      schemaVersion: NOTES_VAULT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data: entries,
    },
    null,
    2,
  );
}

function csvCell(val: string): string {
  const neutralized = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
  const safe = neutralized.replace(/"/g, '""');
  return /[",\n\r]/.test(safe) ? `"${safe}"` : safe;
}

export function exportNotesAsCsv(entries: NoteEntry[]): string {
  const header = ['id', 'type', 'title', 'content', 'category', 'tags', 'pinned', 'sensitive', 'archived', 'updatedAt'];
  const rows = entries.map((e) => {
    const content = e.sensitive
      ? '[ENCRYPTED]'
      : e.type === 'word' && e.wordData
        ? `${e.wordData.term} — ${e.wordData.meaning}`
        : e.type === 'number' && e.numberData
          ? `${e.numberData.label}: ${e.numberData.value}`
          : e.type === 'list' && e.listData
            ? e.listData.items.map((i) => `${i.checked ? '[x]' : '[ ]'} ${i.text}`).join('; ')
            : e.type === 'sentence' && e.sentenceData
              ? e.sentenceData.text
              : e.body;

    return [
      e.id,
      e.type,
      e.title,
      content,
      e.category,
      e.tags.join(';'),
      String(e.pinned),
      String(e.sensitive),
      String(e.archived),
      e.updatedAt,
    ]
      .map(csvCell)
      .join(',');
  });
  return [header.join(','), ...rows].join('\n');
}

export function exportNotesAsMarkdown(entries: NoteEntry[]): string {
  const sections = entries.map((e) => {
    const meta = [e.type, e.category, e.tags.length ? `tags: ${e.tags.join(', ')}` : ''].filter(Boolean).join(' · ');
    const body = e.sensitive
      ? '_Encrypted sensitive entry (unlock in Notes Vault to view)_'
      : formatEntryAsPlainText(e).split('\n').slice(1).join('\n');
    return `## ${e.title}\n_${meta}_\n\n${body}\n`;
  });
  return `# Notes Vault Export\n\n${sections.join('\n---\n\n')}`;
}

/** RFC-4180 compliant minimal CSV row parser handling quoted commas and quotes. */
export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

/**
 * Bulk-parses either CSV (header: title,type,body/content,category,tags) or
 * plain text lines (each non-empty line or blank-line-separated block auto-detected).
 */
export function parseBulkImportText(rawText: string, mode: 'auto' | 'csv' | 'text' = 'auto'): NoteEntryDraft[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const firstLine = trimmed.split(/\r?\n/)[0].toLowerCase();
  const looksLikeCsv =
    mode === 'csv' ||
    (mode === 'auto' &&
      firstLine.includes(',') &&
      (firstLine.includes('title') || firstLine.includes('type') || firstLine.includes('term')));

  if (looksLikeCsv) {
    const rows = parseCsvRows(trimmed);
    if (rows.length < 2) return [];
    const headers = rows[0].map((h) => h.toLowerCase().trim());
    const col = (r: string[], names: string[]) => {
      for (const n of names) {
        const idx = headers.indexOf(n);
        if (idx >= 0 && r[idx] !== undefined) return r[idx].trim();
      }
      return '';
    };

    const drafts: NoteEntryDraft[] = [];
    for (const r of rows.slice(1)) {
      const rawType = col(r, ['type']).toLowerCase();
      const validType: NoteEntryType | undefined = (['word', 'number', 'list', 'sentence', 'mixed'] as const).includes(
        rawType as NoteEntryType,
      )
        ? (rawType as NoteEntryType)
        : undefined;
      const title = col(r, ['title', 'term', 'label', 'name']);
      const content = col(r, ['content', 'body', 'meaning', 'value', 'text']);
      if (!title && !content) continue;

      const category = col(r, ['category']) || 'General';
      const tags = col(r, ['tags'])
        .split(/[;|]/)
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);

      const detected = detectQuickCapture(title && content ? `${title}: ${content}` : title || content, validType);
      const draft: NoteEntryDraft = {
        ...detected.draft,
        title: title || detected.draft.title,
        category,
        tags,
      };
      if (draft.type === 'word' && draft.wordData) {
        draft.wordData = {
          ...draft.wordData,
          term: title || draft.wordData.term,
          meaning: content || draft.wordData.meaning || title,
          language: col(r, ['language']),
          exampleSentence: col(r, ['example', 'examplesentence']),
          pronunciationNote: col(r, ['pronunciation', 'pronunciationnote']),
          source: col(r, ['source']),
        };
      } else if (draft.type === 'number' && draft.numberData) {
        draft.numberData = {
          label: title || draft.numberData.label,
          value: content || draft.numberData.value,
          category,
          notes: col(r, ['notes']),
        };
      } else if (draft.type === 'sentence' && draft.sentenceData) {
        draft.sentenceData = {
          text: content || title,
          sourceOrAuthor: col(r, ['source', 'author']),
          purpose: 'quote',
        };
      } else if (draft.type === 'mixed') {
        draft.body = content;
      }
      drafts.push(draft);
    }
    return drafts;
  }

  // Plain text mode: split by blank lines if multi-paragraph, otherwise line by line
  const blocks = trimmed.includes('\n\n')
    ? trimmed.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean)
    : trimmed.split(/\r?\n/).map((b) => b.trim()).filter(Boolean);

  return blocks.map((block) => detectQuickCapture(block).draft);
}
