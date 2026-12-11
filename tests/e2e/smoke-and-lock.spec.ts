import { expect, test } from '@playwright/test';

const SITE_PASS = process.env.E2E_SITE_PASSWORD || 'E2eSitePass!2026';

async function loginOnLockPage(page: import('@playwright/test').Page, nextRoute = '/'): Promise<void> {
  const target = nextRoute.startsWith('/') ? `/lock?next=${encodeURIComponent(nextRoute)}` : '/lock';
  await page.goto(target);
  await page.locator('input[name="password"]').fill(SITE_PASS);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/lock'), { timeout: 20_000 });
}

test.describe('Enhancement 13 — Lock Page Visual Checks & Extended Module Group Smoke Suite', () => {
  test('Visual & layout check of /lock page on desktop and mobile', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    for (const vp of [
      { width: 1440, height: 900, label: 'desktop' },
      { width: 390, height: 844, label: 'mobile' },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/lock');

      const passwordInput = page.locator('input[name="password"]');
      const submitBtn = page.locator('button[type="submit"]');
      await expect(passwordInput).toBeVisible();
      await expect(submitBtn).toBeVisible();

      // Zero app chrome leaked on /lock
      await expect(page.getByRole('navigation', { name: 'Module navigation' })).toHaveCount(0);

      // No horizontal overflow
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow, `/lock horizontal overflow on ${vp.label}`).toBe(false);

      // Touch target size & clean bounding boxes
      const btnBox = await submitBtn.boundingBox();
      const inputBox = await passwordInput.boundingBox();
      expect(btnBox).not.toBeNull();
      expect(inputBox).not.toBeNull();
      expect(btnBox!.height).toBeGreaterThanOrEqual(40);
      expect(inputBox!.height).toBeGreaterThanOrEqual(40);
      expect(inputBox!.y).toBeLessThan(btnBox!.y);
    }

    expect(errors).toEqual([]);
  });

  test('Smoke: Plan & Learn Calendar + Professional Operations + Knowledge Base (login, create, reload, search, export)', async ({
    page,
  }) => {
    await loginOnLockPage(page, '/professional/productivity-knowledge/knowledge-base');

    // 1. Knowledge Base: create, reload, search, export
    const kbTitle = 'E2E-KB-Architecture-Note';
    await page.getByRole('button', { name: /New Note|Add Note|Create Note/i }).first().click();
    await page.getByPlaceholder(/Note title|Title/i).first().fill(kbTitle);
    await page.getByRole('button', { name: /Save Note|Create/i }).first().click();
    await expect(page.getByRole('main').getByText(kbTitle).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(kbTitle).first()).toBeVisible();

    const kbSearch = page.getByPlaceholder(/Search knowledge|Search notes/i).first();
    await kbSearch.fill('Architecture');
    await expect(page.getByRole('main').getByText(kbTitle).first()).toBeVisible();

    const [kbDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    expect(kbDownload.suggestedFilename()).toContain('knowledge-base');

    // 2. Plan & Learn -> Calendar & Reminders
    await page.goto('/personal/plan-learn/calendar-reminders');
    await expect(page.getByRole('heading', { name: /Calendar/i }).first()).toBeVisible();

    // 3. Professional -> Network & Security -> Config Analyzer
    await page.goto('/professional/network-security/config-analyzer');
    await expect(page.getByRole('heading', { name: /Config Analyzer/i }).first()).toBeVisible();

    // 4. Professional -> Business -> Clients & Projects
    await page.goto('/professional/business/clients-projects');
    await expect(page.getByRole('heading', { name: /Clients/i }).first()).toBeVisible();
  });
});
