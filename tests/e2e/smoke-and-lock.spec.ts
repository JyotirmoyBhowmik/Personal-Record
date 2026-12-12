import { expect, test } from '@playwright/test';

const SITE_PASS = process.env.E2E_SITE_PASSWORD || 'E2eSitePass!2026';
const ADMIN_PASS = process.env.E2E_ADMIN_PASSWORD || 'E2eAdminPass!2026';

async function loginOnLockPage(page: import('@playwright/test').Page, nextRoute = '/'): Promise<void> {
  const target = nextRoute.startsWith('/') ? `/lock?next=${encodeURIComponent(nextRoute)}` : '/lock';
  await page.goto(target);
  await page.locator('input[name="password"]').fill(SITE_PASS);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/lock'), { timeout: 20_000 });
}

test.describe('Lock Page Layout, Latency HUD, 9 Canonical Groups & Admin Go-Live Diagnostics', () => {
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

  test('Latency HUD, Plan & Learn (create/reload/search/export), Knowledge Base (create/reload/FTS search), Canonical 9 Groups & /admin/golive', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginOnLockPage(page, '/');

    // 1. Verify Top-Right Latency Icon Button + hover full-path breakdown (A→DB, A→C, C→DB)
    const hud = page.getByTestId('latency-hud');
    await expect(hud).toBeVisible();
    await hud.hover();
    await expect(hud).toContainText('Full Request Path');
    await expect(hud).toContainText('A→DB');
    await expect(hud).toContainText('A→C');
    await expect(hud).toContainText('C→DB');
    await expect(hud).toContainText(/\d+ms/);

    // 2. Plan & Learn -> Calendar & Reminders: create event, reload, search, export .ics
    const runTag = Date.now().toString(36);
    await page.goto('/personal/plan-learn/calendar-reminders');
    await page.getByRole('button', { name: /Manage Events & Recurring/i }).click();
    await page.getByRole('button', { name: 'Add Event', exact: true }).first().click();
    const calTitle = `E2E-PlanLearn-Review-${runTag}`;
    await page.locator('#field-title').fill(calTitle);
    await page.locator('#field-startsAt').fill('2026-12-20T10:30');
    await page.getByRole('button', { name: 'Save Record', exact: true }).click();
    await expect(page.getByRole('main').getByText(calTitle).first()).toBeVisible();

    await page.reload();
    await page.getByRole('button', { name: /Manage Events & Recurring/i }).click();
    await expect(page.getByRole('main').getByText(calTitle).first()).toBeVisible();

    await page.getByPlaceholder('Search events...').fill(`Review-${runTag}`);
    await expect(page.getByRole('main').getByText(calTitle).first()).toBeVisible();

    const [icsDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: /Export \.ics/i }).click(),
    ]);
    expect(icsDownload.suggestedFilename()).toContain('.ics');

    // 3. Productivity & Knowledge -> Knowledge Base: create article, reload, FTS search
    await page.goto('/professional/productivity-knowledge/knowledge-base');
    await page.getByRole('button', { name: /BLANK/i }).first().click();
    const kbTitle = `E2E-KB-Architecture-${runTag}`;
    await page.getByPlaceholder('Article Title').fill(kbTitle);
    await page.getByRole('button', { name: 'Create Article', exact: true }).click();
    await expect(page.getByRole('main').getByText(kbTitle).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(kbTitle).first()).toBeVisible();

    await page
      .getByPlaceholder('Postgres full-text search (tsvector) across titles, tags & markdown...')
      .fill(runTag);
    await page.getByRole('button', { name: 'Search FTS', exact: true }).click();
    await expect(page.getByRole('main').getByText(kbTitle).first()).toBeVisible();

    // 4. Canonical group routes across remaining Personal & Professional groups
    const canonicalGroupRoutes = [
      '/personal/money',
      '/personal/home-things',
      '/personal/kitchen-food',
      '/personal/vault-health',
      '/personal/plan-learn',
      '/professional/network-security',
      '/professional/cloud-platform',
      '/professional/productivity-knowledge',
      '/professional/business',
    ];
    for (const route of canonicalGroupRoutes) {
      await page.goto(route);
      await expect(page.getByRole('main')).toBeVisible();
    }

    // 5. Elevate to Level 3 Admin and verify /admin/golive 9 diagnostic checks
    await page.goto('/admin/golive');
    const adminPassInput = page.getByPlaceholder('Enter admin password...');
    const goLivePanel = page.getByTestId('admin-golive-panel');
    await adminPassInput.or(goLivePanel).waitFor({ state: 'visible' });
    if (await adminPassInput.isVisible()) {
      await adminPassInput.fill(ADMIN_PASS);
      await page.getByRole('button', { name: /Elevate Admin/i }).click();
    }
    await expect(goLivePanel).toBeVisible();

    const expectedCheckIds = [
      'env_vars',
      'region_alignment',
      'blob_privacy',
      'backup_freshness',
      'vapid_keys',
      'test_email',
      'cron_last_run',
      'db_size',
      'table_counts',
    ];
    for (const id of expectedCheckIds) {
      await expect(page.getByTestId(`golive-check-${id}`)).toBeVisible();
    }
  });
});
