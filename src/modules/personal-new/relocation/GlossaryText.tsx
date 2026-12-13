import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BookOpen, Search, X } from 'lucide-react';
import { Card, Input } from '../../../components/ui/primitives';
import {
  RELOCATION_GLOSSARY_TERMS,
  type RelocationGlossaryTerm,
} from '../../../lib/relocation-glossary';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface CompiledMatch {
  regex: RegExp;
  lookup: Map<string, RelocationGlossaryTerm>;
}

const COMPILED_GLOSSARY: CompiledMatch = (() => {
  const lookup = new Map<string, RelocationGlossaryTerm>();
  const phrases: string[] = [];

  for (const entry of RELOCATION_GLOSSARY_TERMS) {
    for (const phrase of entry.matchTerms) {
      const normalized = phrase.toLowerCase();
      if (!lookup.has(normalized)) {
        lookup.set(normalized, entry);
        phrases.push(phrase);
      }
    }
  }

  // Longest phrases first so "notice period buyout" matches before "buyout"
  phrases.sort((a, b) => b.length - a.length);
  const pattern = phrases
    .map((p) => {
      const escaped = escapeRegex(p);
      // Avoid matching inside words while supporting symbols like "&"
      const prefix = /^[a-z0-9]/i.test(p) ? '\\b' : '(?<![a-z0-9])';
      const suffix = /[a-z0-9]$/i.test(p) ? '\\b' : '(?![a-z0-9])';
      return `${prefix}${escaped}${suffix}`;
    })
    .join('|');

  return {
    regex: new RegExp(`(${pattern})`, 'gi'),
    lookup,
  };
})();

interface GlossaryTermChipProps {
  matchedText: string;
  entry: RelocationGlossaryTerm;
}

const GlossaryTermChip: React.FC<GlossaryTermChipProps> = ({ matchedText, entry }) => {
  const [open, setOpen] = useState(false);
  const tooltipId = useId();
  const wrapperRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <span
      ref={wrapperRef}
      className="relative inline-block"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          if (!wrapperRef.current?.contains(e.relatedTarget as Node | null)) {
            setOpen(false);
          }
        }}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        className="inline underline decoration-dotted decoration-primary/70 underline-offset-2 font-medium text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs cursor-help"
      >
        {matchedText}
      </button>

      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className="absolute left-0 top-full z-50 mt-1.5 w-72 max-w-[80vw] rounded-lg border border-border bg-popover p-3 text-left shadow-lg text-xs text-popover-foreground"
        >
          <span className="block font-semibold text-foreground">
            {entry.term} — {entry.fullName}
          </span>
          <span className="block mt-1 leading-relaxed text-muted-foreground">
            {entry.plainMeaning}
          </span>
          <span className="block mt-1.5 pt-1.5 border-t border-border/70 leading-relaxed text-foreground">
            <strong className="font-semibold">Why it matters:</strong> {entry.whyItMatters}
          </span>
        </span>
      )}
    </span>
  );
};

interface GlossaryTextProps {
  text: string;
  enabled?: boolean;
  className?: string;
}

/**
 * Pure React text renderer that highlights Indian relocation jargon terms with
 * hover + keyboard/tap interactive tooltips. Zero dangerouslySetInnerHTML.
 */
export const GlossaryText: React.FC<GlossaryTextProps> = ({
  text,
  enabled = true,
  className,
}) => {
  const segments = useMemo(() => {
    if (!enabled || !text) return null;
    const parts: Array<{ key: string; text: string; entry?: RelocationGlossaryTerm }> = [];
    const seenTermIds = new Set<string>();
    let lastIndex = 0;

    // Fresh RegExp instance per scan so lastIndex is isolated
    const scanner = new RegExp(COMPILED_GLOSSARY.regex.source, 'gi');
    let match: RegExpExecArray | null = scanner.exec(text);
    while (match !== null) {
      const idx = match.index;
      const foundText = match[0];
      const entry = COMPILED_GLOSSARY.lookup.get(foundText.toLowerCase());

      if (idx > lastIndex) {
        parts.push({ key: `t-${lastIndex}`, text: text.slice(lastIndex, idx) });
      }

      // Highlight first occurrence of each glossary term per paragraph to avoid visual clutter
      if (entry && !seenTermIds.has(entry.id)) {
        seenTermIds.add(entry.id);
        parts.push({ key: `g-${idx}-${entry.id}`, text: foundText, entry });
      } else {
        parts.push({ key: `p-${idx}`, text: foundText });
      }

      lastIndex = idx + foundText.length;
      match = scanner.exec(text);
    }

    if (lastIndex < text.length) {
      parts.push({ key: `e-${lastIndex}`, text: text.slice(lastIndex) });
    }
    return parts;
  }, [text, enabled]);

  if (!enabled || !segments) {
    return <span className={className}>{text}</span>;
  }

  return (
    <span className={className}>
      {segments.map((seg) =>
        seg.entry ? (
          <GlossaryTermChip key={seg.key} matchedText={seg.text} entry={seg.entry} />
        ) : (
          <React.Fragment key={seg.key}>{seg.text}</React.Fragment>
        ),
      )}
    </span>
  );
};

interface RelocationGlossaryModalProps {
  open: boolean;
  onClose: () => void;
}

export const RelocationGlossaryModal: React.FC<RelocationGlossaryModalProps> = ({
  open,
  onClose,
}) => {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return RELOCATION_GLOSSARY_TERMS;
    return RELOCATION_GLOSSARY_TERMS.filter(
      (item) =>
        item.term.toLowerCase().includes(q) ||
        item.fullName.toLowerCase().includes(q) ||
        item.plainMeaning.toLowerCase().includes(q) ||
        item.whyItMatters.toLowerCase().includes(q),
    );
  }, [query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Relocation Plain-Language Glossary"
      onClick={onClose}
    >
      <Card
        className="w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-primary" />
            <div>
              <h2 className="text-base font-semibold text-foreground">
                Relocation Plain-Language Glossary ({RELOCATION_GLOSSARY_TERMS.length} terms)
              </h2>
              <p className="text-xs text-muted-foreground">
                Underlined words in your Playbook open these quick explanations on hover or tap.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label="Close glossary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-border">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search terms (e.g., F&F, UAN, Form 13, lock-in, CTC)..."
              className="pl-8"
              aria-label="Search relocation glossary"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-border px-5">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No glossary terms match &ldquo;{query}&rdquo;.
            </p>
          ) : (
            filtered.map((item) => (
              <div key={item.id} className="py-4 space-y-1.5">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-sm font-semibold text-foreground">{item.term}</span>
                  <span className="text-xs text-muted-foreground">— {item.fullName}</span>
                </div>
                <p className="text-sm text-foreground leading-relaxed">{item.plainMeaning}</p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  <strong className="text-foreground">Why it matters:</strong> {item.whyItMatters}
                </p>
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  );
};
