import React, { useEffect, useRef, type RefObject } from 'react';

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
  }
  return true;
}

/**
 * Returns keyboard-focusable elements within `container` in DOM order.
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => isElementVisible(el));
}

/**
 * Handles `Escape` and `Tab` / `Shift+Tab` keyboard focus trapping inside a dialog container.
 * Returns `true` if the event was handled.
 */
export function handleFocusTrapKeyDown(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault'>,
  container: HTMLElement,
  activeElement: Element | null,
  onEscape?: () => void,
): boolean {
  if (event.key === 'Escape') {
    if (onEscape) {
      event.preventDefault();
      onEscape();
      return true;
    }
    return false;
  }

  if (event.key !== 'Tab') {
    return false;
  }

  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    event.preventDefault();
    container.focus();
    return true;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const current = activeElement instanceof HTMLElement ? activeElement : null;
  const insideContainer = current ? container.contains(current) : false;

  if (event.shiftKey) {
    if (!insideContainer || current === first || current === container) {
      event.preventDefault();
      last.focus();
      return true;
    }
  } else if (!insideContainer || current === last) {
    event.preventDefault();
    first.focus();
    return true;
  }

  return false;
}

export interface UseDialogFocusOptions {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

/**
 * Reusable dialog/sheet focus manager:
 * - Captures trigger focus before opening
 * - Moves focus inside the dialog when opened
 * - Traps Tab / Shift+Tab inside the dialog container
 * - Calls `onClose` on Escape
 * - Restores focus back to the trigger element when closed
 */
export function useDialogFocus({
  open,
  containerRef,
  onClose,
  initialFocusRef,
}: UseDialogFocusOptions): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const rafId = window.requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;

      const currentActive = document.activeElement;
      if (currentActive && container.contains(currentActive)) {
        return;
      }

      if (initialFocusRef?.current && isElementVisible(initialFocusRef.current)) {
        initialFocusRef.current.focus();
        return;
      }

      const focusables = getFocusableElements(container);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        if (!container.hasAttribute('tabindex')) {
          container.setAttribute('tabindex', '-1');
        }
        container.focus();
      }
    });

    const onKeyDown = (event: KeyboardEvent) => {
      const container = containerRef.current;
      if (!container) return;
      handleFocusTrapKeyDown(event, container, document.activeElement, () => {
        onCloseRef.current();
      });
    };

    document.addEventListener('keydown', onKeyDown, true);

    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('keydown', onKeyDown, true);
      const prev = previousFocusRef.current;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus();
      }
      previousFocusRef.current = null;
    };
  }, [open, containerRef, initialFocusRef]);
}

/**
 * Fallback focus-trap & focus-restoration manager across ALL `[role="dialog"][aria-modal="true"]`
 * surfaces mounted anywhere in the React tree (including module sub-sheets and edit drawers).
 */
export const GlobalDialogFocusManager: React.FC = () => {
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;

    const stack: Array<{ dialog: HTMLElement; trigger: HTMLElement | null }> = [];

    const syncDialogs = () => {
      const activeDialogs = Array.from(
        document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'),
      ).filter((el) => isElementVisible(el));

      // Pop closed dialogs from top and restore trigger focus if needed
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        const entry = stack[i];
        if (!activeDialogs.includes(entry.dialog)) {
          stack.splice(i, 1);
          const cur = document.activeElement;
          const focusLostToBody = !cur || cur === document.body || !cur.isConnected;
          if (focusLostToBody && entry.trigger && entry.trigger.isConnected) {
            entry.trigger.focus();
          }
        }
      }

      // Push newly opened dialogs
      for (const dialog of activeDialogs) {
        if (!stack.some((entry) => entry.dialog === dialog)) {
          const trigger =
            document.activeElement instanceof HTMLElement && !dialog.contains(document.activeElement)
              ? document.activeElement
              : null;
          stack.push({ dialog, trigger });

          window.requestAnimationFrame(() => {
            if (!dialog.isConnected) return;
            const cur = document.activeElement;
            if (cur && dialog.contains(cur)) return;
            const focusables = getFocusableElements(dialog);
            if (focusables.length > 0) {
              focusables[0].focus();
            }
          });
        }
      }
    };

    const observer = new MutationObserver(() => {
      syncDialogs();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || stack.length === 0) return;
      const top = stack[stack.length - 1];
      if (!top.dialog.isConnected) return;
      handleFocusTrapKeyDown(event, top.dialog, document.activeElement);
    };

    document.addEventListener('keydown', onKeyDown);
    syncDialogs();

    return () => {
      observer.disconnect();
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return null;
};
