import { expect, test, type Page } from '@playwright/test';

const SITE_PASS = process.env.E2E_SITE_PASSWORD || 'E2eSitePass!2026';
const ADMIN_PASS = process.env.E2E_ADMIN_PASSWORD || 'E2eAdminPass!2026';
const LEVEL2_PASS = process.env.E2E_LEVEL2_PASSWORD || 'E2eLevel2Unlock!2026';

async function loginOnLockPage(page: Page, nextRoute = '/'): Promise<void> {
  const target = nextRoute.startsWith('/') ? `/lock?next=${encodeURIComponent(nextRoute)}` : '/lock';
  await page.goto(target);
  await page.locator('input[name="password"]').fill(SITE_PASS);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/lock'), { timeout: 20_000 });
}

async function ensureAdminAndLevel2Configured(page: Page): Promise<void> {
  // Elevate to Level 3 Admin cleanly using the verified /admin/golive gate
  await page.goto('/admin/golive');
  const adminPassInput = page.getByPlaceholder('Enter admin password...');
  const goLivePanel = page.getByTestId('admin-golive-panel');
  await adminPassInput.or(goLivePanel).waitFor({ state: 'visible', timeout: 20_000 });
  if (await adminPassInput.isVisible()) {
    await adminPassInput.fill(ADMIN_PASS);
    await page.getByRole('button', { name: /Elevate Admin/i }).click();
    await expect(goLivePanel).toBeVisible({ timeout: 20_000 });
  }

  // Configure Level 2 unlock code via server API with step-up password (idempotent)
  const setRes = await page.evaluate(
    async ({ adminPassword, level2Code }) => {
      const sessRes = await fetch('/api/auth/session', { credentials: 'include' });
      const sess = (await sessRes.json()) as { csrfToken?: string };
      const csrf = sess.csrfToken || '';
      const res = await fetch('/api/admin/security', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
        },
        body: JSON.stringify({
          action: 'set-sensitive-unlock-code',
          newCode: level2Code,
          stepUpPassword: adminPassword,
        }),
      });
      return { status: res.status, ok: res.ok, body: await res.text() };
    },
    { adminPassword: ADMIN_PASS, level2Code: LEVEL2_PASS },
  );
  expect(setRes.ok, `Setting Level 2 code failed: ${setRes.body}`).toBe(true);
}

async function unlockRelocationLevel2(page: Page): Promise<void> {
  await page.goto('/personal/life-events/relocation');
  const level2Input = page.getByPlaceholder('Enter Level 2 sensitive unlock code');
  const workspaceReady = page.getByRole('button', { name: /New Move Wizard|Launch 10-Question Wizard/i }).first();
  await level2Input.or(workspaceReady).waitFor({ state: 'visible', timeout: 20_000 });
  if (await level2Input.isVisible()) {
    await level2Input.fill(LEVEL2_PASS);
    await page.getByRole('button', { name: /Unlock Sensitive Modules/i }).click();
    await expect(workspaceReady).toBeVisible({ timeout: 20_000 });
  }
}

test.describe('Relocation Playbook Full E2E Flow', () => {
  test('Wizard -> Tasks & Dates -> Anchor Recompute -> Complete Task -> Create Cost -> Export Binder', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Login, configure Level 2, and unlock Relocation
    await loginOnLockPage(page, '/');
    await ensureAdminAndLevel2Configured(page);
    await unlockRelocationLevel2(page);

    // Verify first-use inline disclaimer ("How this is not legal or tax advice")
    const disclaimerRegion = page.getByRole('region', { name: /How this is not legal or tax advice/i });
    if (await disclaimerRegion.isVisible()) {
      await expect(disclaimerRegion).toContainText(/not legal, tax/i);
      await disclaimerRegion.getByRole('button', { name: 'I understand' }).click();
    }

    // 2. Run the 10-question wizard
    const planName = `E2E Bengaluru to Pune ${Date.now().toString(36)}`;
    await page.getByRole('button', { name: /New Move Wizard|Launch 10-Question Wizard/i }).first().click();
    const wizard = page.getByRole('dialog', { name: 'Relocation Setup Wizard' });
    await expect(wizard).toBeVisible();

    // Step 1: choose preset
    await wizard.getByRole('button', { name: /New employer, new city/i }).click();
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();

    // Step 2: plan name & cities
    await wizard.locator('#reloc-plan-title').fill(planName);
    await wizard.locator('#reloc-origin-city').fill('Bengaluru');
    await wizard.locator('#reloc-origin-state').selectOption('Karnataka');
    await wizard.locator('#reloc-dest-city').fill('Pune');
    await wizard.locator('#reloc-dest-state').selectOption('Maharashtra');
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();

    // Steps 3..8: advance with preset defaults
    for (let s = 3; s <= 8; s += 1) {
      await wizard.getByRole('button', { name: 'Next', exact: true }).click();
    }

    // Step 9: anchor dates
    await wizard.locator('#anchor-last_working_day').fill('2026-06-30');
    await wizard.locator('#anchor-move_out_date').fill('2026-07-05');
    await wizard.locator('#anchor-move_in_date').fill('2026-07-10');
    await wizard.locator('#anchor-joining_date').fill('2026-07-13');
    await wizard.getByRole('button', { name: 'Next', exact: true }).click();

    // Step 10: verify tailored preview & generate
    await expect(wizard).toContainText(/tailored tasks across 9 active phases/i);
    await wizard.getByRole('button', { name: 'Generate Playbook' }).click();
    await expect(wizard).toBeHidden({ timeout: 25_000 });

    // 3. See tasks & computed dates + confidence meter
    await expect(page.getByText('9-Phase Confidence Meter & Readiness')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('2026-06-30').first()).toBeVisible();

    // Verify offline cache contains ONLY generic templates & glossary (NEVER personal plan title)
    const offlineCheck = await page.evaluate((secretPlanTitle) => {
      const raw = window.localStorage.getItem('pr_relocation_playbook_reference_v1') || '';
      return {
        hasCache: raw.length > 1000,
        leaksPersonalTitle: raw.includes(secretPlanTitle),
      };
    }, planName);
    expect(offlineCheck.hasCache).toBe(true);
    expect(offlineCheck.leaksPersonalTitle).toBe(false);

    // Switch to Playbook tab and verify tasks + Beginner Mode "If skipped:" copy
    await page.getByRole('tab', { name: /^Playbook \(/i }).click();
    const statusSelects = page.locator('select[aria-label^="Status for "]');
    await expect(statusSelects.first()).toBeVisible({ timeout: 15_000 });
    expect(await statusSelects.count()).toBeGreaterThanOrEqual(50);
    await expect(page.getByText('If skipped:').first()).toBeVisible();

    // 4. Change an anchor date and confirm before-and-after recompute diff
    await page.getByRole('button', { name: 'Edit Anchors' }).click();
    const anchorDialog = page.getByRole('dialog', { name: 'Edit Plan and Anchor Dates' });
    await expect(anchorDialog).toBeVisible();
    await anchorDialog.locator('#edit-anchor-move_out_date').fill('2026-07-12');
    await anchorDialog.getByRole('button', { name: 'Preview Date Diff' }).click();
    await expect(anchorDialog.getByText('Before-and-After Recompute Preview')).toBeVisible({
      timeout: 15_000,
    });
    await anchorDialog.getByRole('button', { name: /Confirm & Apply/i }).click();
    await expect(anchorDialog).toBeHidden({ timeout: 15_000 });

    // 5. Complete a task in the Playbook
    const firstStatusSelect = statusSelects.first();
    await firstStatusSelect.selectOption('done');
    await expect(firstStatusSelect).toHaveValue('done', { timeout: 15_000 });

    // Verify Overview reflects non-zero completion
    await page.getByRole('tab', { name: /^Overview \(/i }).click();
    await expect(page.getByText(/Overall: [1-9]\d*%/).first()).toBeVisible({ timeout: 10_000 });

    // 6. Create a relocation cost
    await page.getByRole('tab', { name: /^Costs & Claims \(/i }).click();
    await page.getByRole('button', { name: /Add Cost/i }).first().click();
    await page.locator('#cost-item').fill('E2E Packers and Movers Quote');
    await page.locator('#cost-est').fill('32000');
    await page.locator('#cost-actual').fill('31500');
    await page.getByRole('button', { name: 'Save Cost Item' }).click();
    await expect(page.getByText('E2E Packers and Movers Quote').first()).toBeVisible({ timeout: 15_000 });

    // 7. Export the Relocation Binder (Printable preview + encrypted ZIP download)
    await page.getByRole('button', { name: 'Relocation Binder' }).click();
    const binderDialog = page.getByRole('dialog', { name: 'Export Relocation Binder' });
    await expect(binderDialog).toBeVisible();
    await binderDialog.getByRole('button', { name: 'Load Printable Binder Preview' }).click();
    await expect(binderDialog.getByText('1. Key Timeline Anchors')).toBeVisible({ timeout: 15_000 });
    await expect(binderDialog.getByText('2. Budget & Cash-Flow Summary')).toBeVisible();
    await expect(binderDialog.getByText('7. Playbook Checklists')).toBeVisible();

    // Encrypted ZIP download
    await binderDialog.locator('#binder-passphrase').fill('E2eBinderExport!2026');
    await binderDialog.locator('#binder-passphrase-confirm').fill('E2eBinderExport!2026');
    const [zipDownload] = await Promise.all([
      page.waitForEvent('download'),
      binderDialog.getByRole('button', { name: 'Download Encrypted Binder ZIP' }).click(),
    ]);
    expect(zipDownload.suggestedFilename()).toContain('encrypted-binder.zip');
    await binderDialog.getByRole('button', { name: 'Close binder export modal' }).click();

    // 8. Mobile viewport check (zero horizontal overflow across Costs, Playbook, and Overview)
    await page.setViewportSize({ width: 390, height: 844 });
    for (const tabPattern of [null, /^Playbook \(/i, /^Overview \(/i]) {
      if (tabPattern) {
        await page.getByRole('tab', { name: tabPattern }).click();
      }
      await expect
        .poll(
          () =>
            page.evaluate(() => ({
              overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
              scrollWidth: document.documentElement.scrollWidth,
              clientWidth: document.documentElement.clientWidth,
            })),
          { timeout: 5_000 },
        )
        .toEqual({ overflow: false, scrollWidth: 390, clientWidth: 390 });
    }
    expect(pageErrors).toEqual([]);
  });
});
