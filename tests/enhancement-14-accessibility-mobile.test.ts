import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { getAdaptiveMobileNavModel } from '../src/lib/mobile-navigation';
import { handleFocusTrapKeyDown } from '../src/hooks/useDialogFocus';

function hexRelativeLuminance(hex: string): number {
  const clean = hex.trim().replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => `${c}${c}`)
          .join('')
      : clean;
  const channels = [0, 2, 4].map((offset) => {
    const c = parseInt(full.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(hexA: string, hexB: string): number {
  const lA = hexRelativeLuminance(hexA);
  const lB = hexRelativeLuminance(hexB);
  const lighter = Math.max(lA, lB);
  const darker = Math.min(lA, lB);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseCssThemeVars(cssText: string, selectorRegex: RegExp): Record<string, string> {
  const match = cssText.match(selectorRegex);
  if (!match) {
    throw new Error(`Theme block matching ${selectorRegex} not found in src/index.css`);
  }
  const vars: Record<string, string> = {};
  const varRegex = /--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = varRegex.exec(match[1])) !== null) {
    vars[m[1]] = m[2];
  }
  return vars;
}

describe('Enhancement 14 — Accessibility (WCAG AA, Focus Management, Reduced Motion) & Mobile Navigation', () => {
  it('enforces >= 4.5:1 WCAG AA contrast across both light and dark themes in src/index.css', async () => {
    const css = await fs.readFile(path.join(process.cwd(), 'src/index.css'), 'utf8');
    const light = parseCssThemeVars(css, /:root\s*\{([\s\S]*?)\}/);
    const dark = parseCssThemeVars(css, /\.dark\s*\{([\s\S]*?)\}/);

    for (const [themeName, tokens] of [
      ['light', light],
      ['dark', dark],
    ] as const) {
      const pairs: Array<[string, string, string]> = [
        ['foreground on background', tokens.foreground, tokens.background],
        ['foreground on card', tokens.foreground, tokens.card],
        ['muted-foreground on background', tokens['muted-foreground'], tokens.background],
        ['muted-foreground on card', tokens['muted-foreground'], tokens.card],
        ['muted-foreground on muted', tokens['muted-foreground'], tokens.muted],
        ['primary on background', tokens.primary, tokens.background],
        ['primary on card', tokens.primary, tokens.card],
        ['primary-foreground on primary', tokens['primary-foreground'], tokens.primary],
        ['destructive on background', tokens.destructive, tokens.background],
        ['destructive on card', tokens.destructive, tokens.card],
        ['destructive-foreground on destructive', tokens['destructive-foreground'], tokens.destructive],
      ];

      for (const [label, fg, bg] of pairs) {
        const ratio = contrastRatio(fg, bg);
        expect(
          ratio,
          `${themeName} theme "${label}" (${fg} vs ${bg}) has contrast ${ratio.toFixed(2)} < 4.5:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('includes prefers-reduced-motion media query and global :focus-visible rules', async () => {
    const css = await fs.readFile(path.join(process.cwd(), 'src/index.css'), 'utf8');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('animation-duration: 0.01ms !important');
    expect(css).toContain('transition-duration: 0.01ms !important');
    expect(css).toContain('scroll-behavior: auto !important');
    expect(css).toContain(':focus-visible');
    expect(css).toContain('outline: 2px solid var(--ring)');
  });

  it('wires focus traps, escape handling, skip-to-main link, and 44px mobile touch targets across dialogs & primitives', async () => {
    const [appLayoutSrc, primitivesSrc, sessionsModalSrc, receiptModalSrc, notifSrc, syncSrc] =
      await Promise.all([
        fs.readFile(path.join(process.cwd(), 'src/components/layout/AppLayout.tsx'), 'utf8'),
        fs.readFile(path.join(process.cwd(), 'src/components/ui/primitives.tsx'), 'utf8'),
        fs.readFile(path.join(process.cwd(), 'src/components/privacy/SessionsPrivacyModal.tsx'), 'utf8'),
        fs.readFile(path.join(process.cwd(), 'src/components/capture/ReceiptCaptureModal.tsx'), 'utf8'),
        fs.readFile(path.join(process.cwd(), 'src/components/notifications/NotificationCentreDrawer.tsx'), 'utf8'),
        fs.readFile(path.join(process.cwd(), 'src/components/pwa/OfflineSyncIndicator.tsx'), 'utf8'),
      ]);

    // Skip-to-main link and main landmark
    expect(appLayoutSrc).toContain('href="#main-content"');
    expect(appLayoutSrc).toContain('id="main-content"');
    expect(appLayoutSrc).toContain('<GlobalDialogFocusManager />');

    // Focus management wired into all core dialogs & drawers
    expect(appLayoutSrc).toContain('useDialogFocus');
    expect(sessionsModalSrc).toContain('useDialogFocus');
    expect(receiptModalSrc).toContain('useDialogFocus');
    expect(notifSrc).toContain('useDialogFocus');
    expect(syncSrc).toContain('useDialogFocus');

    // >= 44px minimum touch targets on mobile controls & primitives
    expect(primitivesSrc).toContain('min-h-[44px]');
    expect(primitivesSrc).toContain("e.key === 'ArrowRight'");
    expect(primitivesSrc).toContain("e.key === 'ArrowLeft'");
    expect(appLayoutSrc).toContain('min-h-[44px] min-w-[44px]');
    expect(appLayoutSrc).toContain('h-11 w-11');
  });

  it('traps Tab/Shift+Tab focus within a dialog container and handles Escape cleanly', () => {
    const focusFirst = vi.fn();
    const focusLast = vi.fn();
    const onEscape = vi.fn();

    const makeFocusableEl = (focusFn: () => void) =>
      ({
        hasAttribute: () => false,
        getAttribute: () => null,
        focus: focusFn,
      }) as unknown as HTMLElement;

    const first = makeFocusableEl(focusFirst);
    const last = makeFocusableEl(focusLast);

    // Mock global HTMLElement check for Node environment
    const origHtmlElement = (globalThis as { HTMLElement?: unknown }).HTMLElement;
    (globalThis as { HTMLElement: unknown }).HTMLElement = class {};

    try {
      // Simulate focusable nodes in container
      const container = {
        querySelectorAll: () => [first, last],
        contains: (el: unknown) => el === first || el === last,
        focus: vi.fn(),
      } as unknown as HTMLElement;

      // Tab at last -> wraps to first
      const preventForward = vi.fn();
      const handledForward = handleFocusTrapKeyDown(
        { key: 'Tab', shiftKey: false, preventDefault: preventForward },
        container,
        last as unknown as Element,
        onEscape,
      );
      expect(handledForward).toBe(true);
      expect(preventForward).toHaveBeenCalledTimes(1);
      expect(focusFirst).toHaveBeenCalledTimes(1);

      // Shift+Tab at first -> wraps to last
      const preventBack = vi.fn();
      const handledBack = handleFocusTrapKeyDown(
        { key: 'Tab', shiftKey: true, preventDefault: preventBack },
        container,
        first as unknown as Element,
        onEscape,
      );
      expect(handledBack).toBe(true);
      expect(preventBack).toHaveBeenCalledTimes(1);
      expect(focusLast).toHaveBeenCalledTimes(1);

      // Escape invokes onClose
      const preventEsc = vi.fn();
      const handledEsc = handleFocusTrapKeyDown(
        { key: 'Escape', shiftKey: false, preventDefault: preventEsc },
        container,
        first as unknown as Element,
        onEscape,
      );
      expect(handledEsc).toBe(true);
      expect(onEscape).toHaveBeenCalledTimes(1);
    } finally {
      if (origHtmlElement === undefined) {
        delete (globalThis as { HTMLElement?: unknown }).HTMLElement;
      } else {
        (globalThis as { HTMLElement: unknown }).HTMLElement = origHtmlElement;
      }
    }
  });

  it('adapts mobile bottom navigation contextually between Personal and Professional groups', () => {
    const homeNav = getAdaptiveMobileNavModel('/');
    expect(homeNav.activeSection).toBe('home');
    expect(homeNav.tabs).toHaveLength(5);
    expect(homeNav.tabs.find((t) => t.id === 'home')?.active).toBe(true);
    expect(homeNav.personalRoute).toBe('/personal/money');
    expect(homeNav.professionalRoute).toBe('/professional/network-security');

    const vaultNav = getAdaptiveMobileNavModel('/personal/vault-health/vault');
    expect(vaultNav.activeSection).toBe('personal');
    expect(vaultNav.drawerDefaultSection).toBe('personal');
    const personalTabOnVault = vaultNav.tabs.find((t) => t.id === 'personal');
    expect(personalTabOnVault?.active).toBe(true);
    expect(personalTabOnVault?.href).toBe('/personal/vault-health');
    expect(personalTabOnVault?.label).toBe('Vault');
    expect(vaultNav.tabs.find((t) => t.id === 'professional')?.href).toBe('/professional/network-security');

    const opsNav = getAdaptiveMobileNavModel('/professional/cloud-platform/operations');
    expect(opsNav.activeSection).toBe('professional');
    expect(opsNav.drawerDefaultSection).toBe('professional');
    const proTabOnOps = opsNav.tabs.find((t) => t.id === 'professional');
    expect(proTabOnOps?.active).toBe(true);
    expect(proTabOnOps?.href).toBe('/professional/cloud-platform');
    expect(proTabOnOps?.label).toBe('Cloud');
    expect(opsNav.tabs.find((t) => t.id === 'personal')?.href).toBe('/personal/money');

    const bizNav = getAdaptiveMobileNavModel('/professional/business/gst-invoice');
    expect(bizNav.tabs.find((t) => t.id === 'professional')?.label).toBe('Business');
    expect(bizNav.tabs.find((t) => t.id === 'professional')?.href).toBe('/professional/business');
  });
});
