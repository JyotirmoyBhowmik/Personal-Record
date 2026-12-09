import React from 'react';
import { BookA, FileText, Hash, ListChecks, Quote } from 'lucide-react';
import type { NoteEntryType } from '../types';
import { cn } from '../../../lib/utils';
import { sanitizeExternalUrl } from '../../../lib/sanitize';

export const NoteTypeIcon: React.FC<{
  type: NoteEntryType;
  className?: string;
}> = ({ type, className = 'h-4 w-4' }) => {
  switch (type) {
    case 'word':
      return <BookA className={className} aria-hidden="true" />;
    case 'number':
      return <Hash className={className} aria-hidden="true" />;
    case 'list':
      return <ListChecks className={className} aria-hidden="true" />;
    case 'sentence':
      return <Quote className={className} aria-hidden="true" />;
    default:
      return <FileText className={className} aria-hidden="true" />;
  }
};

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const tokenRe = /(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  const parts = text.split(tokenRe);
  return parts.map((part, i) => {
    if (part.startsWith('[') && part.endsWith(')')) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
      if (m) {
        const safeHref = sanitizeExternalUrl(m[2]);
        if (safeHref) {
          return (
            <a
              key={i}
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-2 hover:opacity-80"
            >
              {m[1]}
            </a>
          );
        }
        // Unsafe scheme (e.g. javascript:, data:) renders strictly as plain text
        return <React.Fragment key={i}>{m[1]}</React.Fragment>;
      }
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={i} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em] text-foreground">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

/**
 * Pure React markdown renderer (zero dangerouslySetInnerHTML).
 * Supports headings, bullet items, blockquotes, inline bold/italic/code, and line breaks.
 */
export const SafeMarkdown: React.FC<{ content: string; className?: string }> = ({
  content,
  className,
}) => {
  if (!content.trim()) return null;
  const lines = content.split(/\r?\n/);

  return (
    <div className={cn('space-y-1.5 text-sm leading-relaxed text-muted-foreground', className)}>
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1" aria-hidden="true" />;
        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={idx} className="text-xs font-semibold text-foreground">
              {renderInlineMarkdown(trimmed.slice(4))}
            </h4>
          );
        }
        if (trimmed.startsWith('## ') || trimmed.startsWith('# ')) {
          return (
            <h3 key={idx} className="text-sm font-semibold text-foreground">
              {renderInlineMarkdown(trimmed.replace(/^#+\s+/, ''))}
            </h3>
          );
        }
        if (trimmed.startsWith('> ')) {
          return (
            <blockquote key={idx} className="pl-3 text-foreground/90 italic border-l border-border">
              {renderInlineMarkdown(trimmed.slice(2))}
            </blockquote>
          );
        }
        if (/^[-*]\s+/.test(trimmed)) {
          return (
            <div key={idx} className="flex items-start gap-2">
              <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-muted-foreground/60 shrink-0" aria-hidden="true" />
              <span>{renderInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''))}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineMarkdown(trimmed)}</p>;
      })}
    </div>
  );
};
