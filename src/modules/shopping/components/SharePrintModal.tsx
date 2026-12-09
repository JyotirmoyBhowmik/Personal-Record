import React, { useMemo, useState } from 'react';
import { Copy, Printer, Share2, X } from 'lucide-react';
import { toast } from 'sonner';
import { formatListForShare } from '../engine';
import type { ShoppingItem, ShoppingList } from '../types';
import { Button } from '../../../components/ui/primitives';

interface SharePrintModalProps {
  open: boolean;
  list: ShoppingList | null;
  items: ShoppingItem[];
  groupMode: 'category' | 'aisle';
  aisleOrder: string[];
  onClose: () => void;
}

export const SharePrintModal: React.FC<SharePrintModalProps> = ({
  open,
  list,
  items,
  groupMode,
  aisleOrder,
  onClose,
}) => {
  const [includeChecked, setIncludeChecked] = useState(false);

  const formattedText = useMemo(() => {
    if (!list) return '';
    return formatListForShare(list, items, { groupMode, aisleOrder, includeChecked });
  }, [list, items, groupMode, aisleOrder, includeChecked]);

  if (!open || !list) return null;

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formattedText);
      toast.success('Clean WhatsApp-ready shopping list copied.');
    } catch {
      toast.error('Clipboard access unavailable in this browser.');
    }
  };

  const handleNativeShare = async () => {
    try {
      await navigator.share({ title: list.name, text: formattedText });
    } catch {
      // User dismissed share sheet
    }
  };

  const handlePrint = () => {
    onClose();
    window.setTimeout(() => window.print(), 120);
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Share or print shopping list"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl border border-border bg-card p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-foreground">Share &amp; Print · {list.name}</h3>
            <p className="text-xs text-muted-foreground">
              Clean emoji-free formatting ready for WhatsApp, SMS, or printing.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
            aria-label="Close share dialog"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={includeChecked}
            onChange={(e) => setIncludeChecked(e.target.checked)}
            className="h-4 w-4 accent-primary cursor-pointer"
          />
          <span>Include checked items already in cart</span>
        </label>

        <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3.5 text-xs font-mono text-foreground leading-relaxed">
          {formattedText}
        </pre>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-border">
          <Button variant="outline" size="sm" onClick={handlePrint}>
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Print View</span>
          </Button>
          {canNativeShare && (
            <Button variant="outline" size="sm" onClick={() => void handleNativeShare()}>
              <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Share</span>
            </Button>
          )}
          <Button size="sm" onClick={() => void handleCopy()}>
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Copy Text</span>
          </Button>
        </div>
      </div>
    </div>
  );
};
