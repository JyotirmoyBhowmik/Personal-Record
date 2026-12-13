import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Download, type Page } from '@playwright/test';

const SITE_PASS = process.env.E2E_SITE_PASSWORD || 'E2eSitePass!2026';
const ADMIN_PASS = process.env.E2E_ADMIN_PASSWORD || 'E2eAdminPass!2026';
const LEVEL2_CODE = 'Unlock#2026';

async function loginOnLockPage(page: Page, nextRoute = '/'): Promise<void> {
  const target = nextRoute.startsWith('/') ? `/lock?next=${encodeURIComponent(nextRoute)}` : '/lock';
  await page.goto(target);
  await page.locator('input[name="password"]').fill(SITE_PASS);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/lock'), { timeout: 20_000 });
}

async function unlockLevel2IfPrompted(page: Page): Promise<void> {
  const input = page.getByLabel('Sensitive module unlock code');
  await expect(input).toBeVisible({ timeout: 15_000 });
  await input.fill(LEVEL2_CODE);
  await page.getByRole('button', { name: /Unlock Sensitive Modules/i }).click();
  await expect(input).toHaveCount(0, { timeout: 15_000 });
}

async function openSecondSessionAndVerify(
  browser: Browser,
  route: string,
  verifyFn: (page2: Page) => Promise<void>,
): Promise<void> {
  const context2: BrowserContext = await browser.newContext();
  const page2 = await context2.newPage();
  try {
    await loginOnLockPage(page2, route);
    await page2.goto(route);
    await verifyFn(page2);
  } finally {
    await context2.close();
  }
}

async function readDownloadText(download: Download): Promise<{ filePath: string; content: string }> {
  const suggested = download.suggestedFilename() || `export-${Date.now()}.json`;
  const tempPath = path.join(test.info().outputDir, `${Date.now()}-${suggested}`);
  await fs.mkdir(path.dirname(tempPath), { recursive: true });
  await download.saveAs(tempPath);
  const content = await fs.readFile(tempPath, 'utf8');
  return { filePath: tempPath, content };
}

function unwrapExport<T>(raw: string): T {
  const parsed = JSON.parse(raw) as unknown;
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    'schemaVersion' in parsed &&
    'data' in parsed
  ) {
    return (parsed as { data: T }).data;
  }
  return parsed as T;
}

test.describe.serial('End-to-End Persistence Verification across All 9 Canonical Module Groups', () => {
  test('0. Health endpoint auth parity, Admin dashboard health metrics, Level 2 setup, and 503 DB-unavailable guard', async ({
    page,
    request,
    browser,
  }) => {
    // 1. Unauthenticated /api/health matches /api/bills response code & JSON shape
    const unauthHealth = await request.get('/api/health');
    const unauthBills = await request.get('/api/bills');
    expect(unauthHealth.status()).toBe(401);
    expect(unauthBills.status()).toBe(401);
    const healthErr = await unauthHealth.json();
    const billsErr = await unauthBills.json();
    expect(Object.keys(healthErr).sort()).toEqual(Object.keys(billsErr).sort());

    // 2. Login via UI -> /api/health returns 200 with DB, migration version, cron & outbox
    await loginOnLockPage(page, '/admin');
    const healthRes = await page.request.get('/api/health');
    expect(healthRes.status()).toBe(200);
    const healthData = await healthRes.json();
    expect(healthData.status).toBe('ok');
    expect(healthData.dbConnected).toBe(true);
    expect(healthData.schemaVersion).toBe('0054_relocation_settle_in_joining.sql');
    expect(healthData.lastCronRun).toBeDefined();
    expect(healthData.outboxBacklog).toBeDefined();

    // 3. Elevate to Level 3 in /admin and verify Health strip renders on dashboard
    await page.getByPlaceholder('Enter admin password...').fill(ADMIN_PASS);
    await page.getByRole('button', { name: /Elevate Admin/i }).click();
    await expect(page.getByText(/Level 3 Elevated/i).first()).toBeVisible();
    await expect(page.getByText('DB Connectivity', { exact: true })).toBeVisible();
    await expect(page.getByText(/Connected \(/i).first()).toBeVisible();
    await expect(page.getByText('Pending Outbox Count', { exact: true })).toBeVisible();

    // 4. Configure Level 2 Sensitive Unlock Code on /admin/security with step-up
    await page.goto('/admin/security');
    await expect(page.getByText(/Level 2 Sensitive Module Unlock Code/i).first()).toBeVisible();
    await page.getByPlaceholder('New Level 2 unlock code (min 4 chars)').fill(LEVEL2_CODE);
    await page.getByPlaceholder('Confirm new unlock code').fill(LEVEL2_CODE);
    await page.getByPlaceholder('Step-up admin password (required)').fill(ADMIN_PASS);
    await page.getByRole('button', { name: 'Set Level 2 Unlock Code' }).click();
    await expect(page.getByText('Configured in DB', { exact: true })).toBeVisible();

    // 5. Simulate DB unreachable (503 DB_UNAVAILABLE) on a fresh context & assert clear banner + refused write
    const errCtx = await browser.newContext();
    const errPage = await errCtx.newPage();
    try {
      await loginOnLockPage(errPage, '/personal/money/bills');
      await errPage.route('**/api/module-state/subscriptions**', async (route) => {
        if (route.request().method() === 'POST' || route.request().method() === 'PUT') {
          await route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({
              ok: false,
              code: 'DB_UNAVAILABLE',
              error: 'PostgreSQL unreachable — refusing write.',
            }),
          });
          return;
        }
        await route.continue();
      });
      await errPage.locator('#sub-name').fill('ShouldFail503');
      await errPage.locator('#sub-amt').fill('499');
      await errPage.getByRole('button', { name: 'Add Subscription' }).click();
      await expect(errPage.getByRole('alert').filter({ hasText: /PostgreSQL unreachable/i })).toBeVisible();
      await expect(errPage.getByRole('button', { name: 'Retry Connection' })).toBeVisible();
      await expect(errPage.getByText('ShouldFail503')).toHaveCount(0);
    } finally {
      await errCtx.close();
    }
  });

  test('1. Group [money] (/personal/money/bills): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const initialName = 'E2E-Money-Sub-Initial';
    const editedName = 'E2E-Money-Sub-Edited';

    await loginOnLockPage(page, '/personal/money/bills');
    await expect(page.locator('#sub-name')).toBeVisible();
    await expect(page.getByText('Netflix India')).toHaveCount(0);

    await page.locator('#sub-name').fill(initialName);
    await page.locator('#sub-cat').fill('Cloud');
    await page.locator('#sub-amt').fill('799');
    await page.getByRole('button', { name: 'Add Subscription' }).click();
    await expect(page.getByText(initialName)).toBeVisible();

    await page.reload();
    await expect(page.getByText(initialName)).toBeVisible();

    await openSecondSessionAndVerify(browser, '/personal/money/bills', async (page2) => {
      await expect(page2.getByText(initialName)).toBeVisible();
    });

    const searchInput = page.getByLabel('Search subscriptions');
    await searchInput.fill('NoMatchXYZ');
    await expect(page.getByText(initialName)).toHaveCount(0);
    await searchInput.fill('Money-Sub');
    await expect(page.getByText(initialName)).toBeVisible();
    await searchInput.fill('');

    await page.getByRole('button', { name: `Edit ${initialName}` }).click();
    await page.getByLabel(`Edit name for ${initialName}`).fill(editedName);
    await page.getByRole('button', { name: `Save ${initialName}` }).click();
    await expect(page.getByText(editedName)).toBeVisible();

    await page.getByRole('button', { name: `Archive ${editedName}` }).click();
    await expect(page.getByText(editedName)).toHaveCount(0);
    await page.getByRole('button', { name: /^Archived \(1\)/i }).click();
    await expect(page.getByText(editedName)).toBeVisible();
    await page.getByRole('button', { name: `Restore ${editedName}` }).click();
    await page.getByRole('button', { name: /^Active \(1\)/i }).click();
    await expect(page.getByText(editedName)).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const { content } = await readDownloadText(download);
    const parsed = unwrapExport<Array<Record<string, unknown>>>(content);
    expect(parsed.some((r) => r.name === editedName)).toBe(true);

    const importedName = 'E2E-Money-Sub-Imported';
    const importFile = path.join(test.info().outputDir, 'money-import.json');
    await fs.writeFile(
      importFile,
      JSON.stringify([
        {
          id: 'e2e-money-imp-1',
          name: importedName,
          category: 'SaaS',
          amount: 299,
          cycle: 'Monthly',
          nextBillingDate: '2026-12-28',
          paymentMethod: 'UPI AutoPay',
          autoRenew: true,
          archived: false,
        },
      ]),
      'utf8',
    );
    await page.locator('input[type="file"][accept*="json"]').first().setInputFiles(importFile);
    await expect(page.getByText(importedName).first()).toBeVisible();
  });

  test('2. Group [home-things] (/personal/home-things/assets-items, Level 2): unlock, create, reload, 2nd session, search, export', async ({
    page,
    browser,
  }) => {
    const roomName = 'E2E-Home-Study';
    const assetName = 'E2E-Asset-Synology-NAS';

    await loginOnLockPage(page, '/personal/home-things/assets-items');
    await unlockLevel2IfPrompted(page);

    await page.locator('#room-name').fill(roomName);
    await page.getByRole('button', { name: 'Add Room', exact: true }).click();
    await expect(page.locator('#room-filter')).toContainText(roomName);

    await page.locator('#as-name').fill(assetName);
    await page.locator('#as-price').fill('54000');
    await page.getByRole('button', { name: 'Save Asset', exact: true }).click();
    await expect(page.getByRole('main').getByText(assetName).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(assetName).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/personal/home-things/assets-items', async (page2) => {
      await unlockLevel2IfPrompted(page2);
      await expect(page2.getByRole('main').getByText(assetName).first()).toBeVisible();
    });

    const search = page.locator('#asset-search');
    await search.fill('NoMatchingAsset999');
    await expect(page.getByRole('main').getByText(assetName)).toHaveCount(0);
    await search.fill('Synology-NAS');
    await expect(page.getByRole('main').getByText(assetName).first()).toBeVisible();
    await search.fill('');

    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'CSV', exact: true }).click(),
    ]);
    const { content: csvText } = await readDownloadText(csvDownload);
    expect(csvText).toContain(assetName);
  });

  test('3. Group [kitchen-food] (/personal/kitchen-food/kitchen?tab=pantry): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const itemName = 'E2E-Kitchen-Rice-Initial';
    const editedName = 'E2E-Kitchen-Rice-Edited';

    await loginOnLockPage(page, '/personal/kitchen-food/kitchen?tab=pantry');
    await page.getByRole('tab', { name: /Inventory/i }).click();
    await expect(page.getByLabel('Search kitchen inventory')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Item', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Add First Item' }).click();
    await page.locator('#k-add-name').fill(itemName);
    await page.getByRole('dialog', { name: 'Add Kitchen Item' }).locator('button[type="submit"]').click();

    await expect(page.getByRole('main').getByText(itemName).first()).toBeVisible();

    await page.reload();
    await page.getByRole('tab', { name: /Inventory/i }).click();
    await expect(page.getByRole('main').getByText(itemName).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/personal/kitchen-food/kitchen?tab=pantry', async (page2) => {
      await page2.getByRole('tab', { name: /Inventory/i }).click();
      await expect(page2.getByRole('main').getByText(itemName).first()).toBeVisible();
    });

    const search = page.getByLabel('Search kitchen inventory');
    await search.fill('MissingSpice999');
    await expect(page.getByRole('main').getByText(itemName)).toHaveCount(0);
    await search.fill('Kitchen-Rice');
    await expect(page.getByRole('main').getByText(itemName).first()).toBeVisible();
    await search.fill('');

    await page.getByRole('button', { name: `Edit ${itemName}` }).click();
    await page.locator('#k-edit-name').fill(editedName);
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('main').getByText(editedName).first()).toBeVisible();

    await page.getByRole('button', { name: `Edit ${editedName}` }).click();
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByRole('main').getByText(editedName)).toHaveCount(0);
    await page.getByLabel(/Show archived/i).check();
    await expect(page.getByRole('main').getByText(editedName).first()).toBeVisible();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.getByRole('main').getByText(editedName).first()).toBeVisible();

    await page.getByRole('button', { name: /Export \/ Import/i }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /JSON Backup/i }).click(),
    ]);
    const { filePath, content } = await readDownloadText(download);
    const parsed = unwrapExport<{ items: Array<Record<string, unknown>> }>(content);
    expect(parsed.items.some((i) => i.name === editedName)).toBe(true);

    const importedKitchenName = 'E2E-Kitchen-Dal-Imported';
    const extraItem = { ...parsed.items[0], id: 'e2e-kitchen-imp-1', name: importedKitchenName };
    const importPath = path.join(path.dirname(filePath), 'kitchen-import.json');
    await fs.writeFile(
      importPath,
      JSON.stringify({
        moduleId: 'kitchen',
        schemaVersion: 1,
        data: { ...parsed, items: [...parsed.items, extraItem] },
      }),
      'utf8',
    );
    await page.getByRole('dialog').locator('input[type="file"][accept*="json"]').first().setInputFiles(importPath);
    await expect(page.getByRole('main').getByText(importedKitchenName).first()).toBeVisible();
  });

  test('4. Group [vault-health] (/personal/vault-health/vault?tab=notes, Level 2): unlock, create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const noteTitle = 'E2E-Vault-Note-Initial';
    const editedTitle = 'E2E-Vault-Note-Edited';

    await loginOnLockPage(page, '/personal/vault-health/vault?tab=notes');
    await unlockLevel2IfPrompted(page);
    await expect(page.getByRole('button', { name: 'New Entry' })).toBeVisible();

    await page.getByRole('button', { name: 'New Entry' }).click();
    await page.getByPlaceholder('Short descriptive title').fill(noteTitle);
    await page.getByRole('button', { name: 'Create Entry' }).click();
    await expect(page.getByRole('main').getByText(noteTitle).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(noteTitle).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/personal/vault-health/vault?tab=notes', async (page2) => {
      await unlockLevel2IfPrompted(page2);
      await expect(page2.getByRole('main').getByText(noteTitle).first()).toBeVisible();
    });

    const search = page.locator('#notes-search-input');
    await search.fill('NoMatchingNote777');
    await expect(page.getByRole('main').getByText(noteTitle)).toHaveCount(0);
    await search.fill('Vault-Note');
    await expect(page.getByRole('main').getByText(noteTitle).first()).toBeVisible();
    await search.fill('');

    await page.getByRole('button', { name: `Edit ${noteTitle}` }).click();
    await page.getByPlaceholder('Short descriptive title').fill(editedTitle);
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();

    await page.getByRole('button', { name: `Archive ${editedTitle}` }).click();
    await expect(page.getByRole('main').getByText(editedTitle)).toHaveCount(0);
    await page.getByRole('tab', { name: /^Archived \(1\)/i }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await page.getByRole('tab', { name: /^Active/i }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();

    await page.getByRole('button', { name: 'Import / Export' }).click();
    await page.getByRole('dialog').getByRole('tab', { name: /Export/i }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('dialog').getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const { filePath, content } = await readDownloadText(download);
    expect(content).toContain(editedTitle);

    const importedNoteTitle = 'E2E-Vault-Note-Imported';
    const entries = unwrapExport<Array<Record<string, unknown>>>(content);
    const baseEntry = entries[0] ?? {};
    const importPath = path.join(path.dirname(filePath), 'notes-import.json');
    await fs.writeFile(
      importPath,
      JSON.stringify({
        moduleId: 'notes-vault',
        schemaVersion: 1,
        data: [{ ...baseEntry, id: 'e2e-note-imp-1', title: importedNoteTitle, body: 'Imported vault check' }],
      }),
      'utf8',
    );
    await page.getByRole('tab', { name: /Import/i }).click();
    await page.getByRole('dialog').locator('input[type="file"][accept*="json"]').first().setInputFiles(importPath);
    await expect(page.getByRole('main').getByText(importedNoteTitle).first()).toBeVisible();
  });

  test('5. Group [plan-learn] (/personal/plan-learn/calendar-reminders): create, reload, 2nd session, search, edit, archive, restore, .ics export', async ({
    page,
    browser,
  }) => {
    const eventTitle = 'E2E-PlanLearn-Event-Initial';
    const editedTitle = 'E2E-PlanLearn-Event-Updated';

    await loginOnLockPage(page, '/personal/plan-learn/calendar-reminders');
    await page.getByRole('button', { name: /Manage Events & Recurring/i }).click();
    await page.getByRole('button', { name: 'Add Event', exact: true }).first().click();
    await page.locator('#field-title').fill(eventTitle);
    await page.locator('#field-startsAt').fill('2026-12-22T11:00');
    await page.getByRole('button', { name: 'Save Record', exact: true }).click();
    await expect(page.getByRole('main').getByText(eventTitle).first()).toBeVisible();

    await page.reload();
    await page.getByRole('button', { name: /Manage Events & Recurring/i }).click();
    await expect(page.getByRole('main').getByText(eventTitle).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/personal/plan-learn/calendar-reminders', async (page2) => {
      await page2.getByRole('button', { name: /Manage Events & Recurring/i }).click();
      await expect(page2.getByRole('main').getByText(eventTitle).first()).toBeVisible();
    });

    const search = page.getByPlaceholder('Search events...');
    await search.fill('NoEventMatch999');
    await expect(page.getByRole('main').getByText(eventTitle)).toHaveCount(0);
    await search.fill('PlanLearn-Event');
    await expect(page.getByRole('main').getByText(eventTitle).first()).toBeVisible();
    await search.fill('');

    await page.getByRole('button', { name: `Edit ${eventTitle}`, exact: true }).click();
    await page.locator('#field-title').fill(editedTitle);
    await page.getByRole('button', { name: 'Update Record', exact: true }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();

    await page.getByRole('button', { name: `Archive ${editedTitle}`, exact: true }).click();
    await expect(page.getByRole('main').getByText(editedTitle)).toHaveCount(0);
    await page.getByRole('button', { name: 'Archived', exact: true }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();
    await page.getByRole('button', { name: `Restore ${editedTitle}`, exact: true }).click();
    await page.getByRole('button', { name: 'Viewing Archived', exact: true }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();

    const [icsDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: /Export \.ics/i }).click(),
    ]);
    const { content: icsContent } = await readDownloadText(icsDownload);
    expect(icsContent).toContain('BEGIN:VCALENDAR');
  });

  test('6. Group [network-security] (/professional/network-security/cert-domain-tracker): create, reload, 2nd session, export, import', async ({
    page,
    browser,
  }) => {
    const host = 'e2e-portal.example.com';

    await loginOnLockPage(page, '/professional/network-security/cert-domain-tracker');
    await page.locator('#cd-host').fill(host);
    await page.locator('#cd-exp').fill('2027-06-15');
    await page.getByRole('button', { name: 'Add Asset', exact: true }).click();
    await expect(page.getByRole('main').getByText(host).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(host).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/professional/network-security/cert-domain-tracker', async (page2) => {
      await expect(page2.getByRole('main').getByText(host).first()).toBeVisible();
    });

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const { filePath, content } = await readDownloadText(download);
    const parsed = unwrapExport<Array<Record<string, unknown>>>(content);
    expect(parsed.some((r) => r.hostname === host)).toBe(true);

    const importedHost = 'e2e-api.example.com';
    const importPath = path.join(path.dirname(filePath), 'certs-import.json');
    await fs.writeFile(
      importPath,
      JSON.stringify([
        {
          id: 'e2e-cert-imp-1',
          hostname: importedHost,
          port: 443,
          domainExpiry: '2027-09-01',
          alertThresholdDays: 30,
          status: 'healthy',
        },
      ]),
      'utf8',
    );
    await page.locator('input[type="file"][accept*="json"]').first().setInputFiles(importPath);
    await expect(page.getByRole('main').getByText(importedHost).first()).toBeVisible();
  });

  test('7. Group [cloud-platform] (/professional/cloud-platform/homelab-dashboard, Level 2): unlock, create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const nodeName = 'e2e-pve-node-01';
    const editedNode = 'e2e-pve-node-updated';

    await loginOnLockPage(page, '/professional/cloud-platform/homelab-dashboard');
    await unlockLevel2IfPrompted(page);

    await page.getByPlaceholder('e.g. pve-node-01').fill(nodeName);
    await page.getByPlaceholder('10.10.10.11').fill('10.10.20.44');
    await page.getByRole('button', { name: 'Add Node' }).click();
    await expect(page.getByRole('main').getByText(nodeName).first()).toBeVisible();
    await expect(page.getByRole('main').getByText('No data yet').first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(nodeName).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/professional/cloud-platform/homelab-dashboard', async (page2) => {
      await unlockLevel2IfPrompted(page2);
      await expect(page2.getByRole('main').getByText(nodeName).first()).toBeVisible();
    });

    const search = page.getByLabel('Search homelab nodes');
    await search.fill('NoNodeXYZ');
    await expect(page.getByRole('button', { name: `Edit ${nodeName}` })).toHaveCount(0);
    await search.fill('pve-node');
    await expect(page.getByRole('button', { name: `Edit ${nodeName}` })).toBeVisible();
    await search.fill('');

    await page.getByRole('button', { name: `Edit ${nodeName}` }).click();
    await page.getByLabel(`Edit name for ${nodeName}`).fill(editedNode);
    await page.getByRole('button', { name: `Save ${nodeName}` }).click();
    await expect(page.getByRole('button', { name: `Edit ${editedNode}` })).toBeVisible();

    await page.getByRole('button', { name: `Archive ${editedNode}` }).click();
    await expect(page.getByRole('button', { name: `Edit ${editedNode}` })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show Archived Nodes' }).click();
    await expect(page.getByRole('button', { name: `Restore ${editedNode}` })).toBeVisible();
    await page.getByRole('button', { name: `Restore ${editedNode}` }).click();
    await page.getByRole('button', { name: 'Viewing Archived Nodes' }).click();
    await expect(page.getByRole('button', { name: `Edit ${editedNode}` })).toBeVisible();

    // Level-2 sensitive modules intentionally refuse plain JSON export; verify that guard and test CSV export + JSON import.
    await page.getByRole('button', { name: 'JSON', exact: true }).click();
    await expect(page.getByText(/Plain JSON export is disabled for sensitive modules/i)).toBeVisible();

    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'CSV', exact: true }).click(),
    ]);
    const { filePath, content: csvContent } = await readDownloadText(csvDownload);
    expect(csvContent).toContain(editedNode);

    const importedNode = 'e2e-pve-node-imported';
    const importPath = path.join(path.dirname(filePath), 'homelab-import.json');
    await fs.writeFile(
      importPath,
      JSON.stringify([
        {
          nodeName: importedNode,
          nodeRole: 'Virtualization Host',
          ipAddress: '10.10.20.55',
          status: 'unknown',
          archived: false,
        },
      ]),
      'utf8',
    );
    await page.locator('input[type="file"][accept*="json"]').first().setInputFiles(importPath);
    await expect(page.getByRole('button', { name: `Edit ${importedNode}` })).toBeVisible();
  });

  test('8. Group [productivity-knowledge] (/professional/productivity-knowledge/work-journal): create, reload, 2nd session, search, review pack export', async ({
    page,
    browser,
  }) => {
    const headline = 'E2E-Journal-Cutover-Latency-Fix';

    await loginOnLockPage(page, '/professional/productivity-knowledge/work-journal');
    await page.getByPlaceholder('What I did / headline...').fill(headline);
    await page.getByPlaceholder('Details: what I shipped, unblocked, or decided...').fill('Moved runtime region to sin1 and added advisory lock.');
    await page.getByRole('button', { name: 'Capture', exact: true }).click();
    await expect(page.getByRole('main').getByText(headline).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(headline).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/professional/productivity-knowledge/work-journal', async (page2) => {
      await expect(page2.getByRole('main').getByText(headline).first()).toBeVisible();
    });

    const filterInput = page.getByPlaceholder('Filter entries by title, metric, tag, or project...');
    await filterInput.fill('NoMatchJournal999');
    await expect(page.getByRole('main').getByText(headline)).toHaveCount(0);
    await filterInput.fill('Cutover-Latency');
    await expect(page.getByRole('main').getByText(headline).first()).toBeVisible();
    await filterInput.fill('');

    await page.getByRole('button', { name: /Appraisal Review Pack/i }).click();
    const [mdDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Download \.md/i }).click(),
    ]);
    const { content: mdText } = await readDownloadText(mdDownload);
    expect(mdText).toContain(headline);
  });

  test('9. Group [business] (/professional/business/inventory-tracker): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const skuCode = 'SKU-E2E-01';
    const skuName = 'E2E-Business-Switch-Initial';
    const editedSkuName = 'E2E-Business-Switch-Updated';

    await loginOnLockPage(page, '/professional/business/inventory-tracker');
    await page.locator('#iv-sku').fill(skuCode);
    await page.locator('#iv-name').fill(skuName);
    await page.locator('#iv-qty').fill('12');
    await page.locator('#iv-prc').fill('4500');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('main').getByText(skuName).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(skuName).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/professional/business/inventory-tracker', async (page2) => {
      await expect(page2.getByRole('main').getByText(skuName).first()).toBeVisible();
    });

    const search = page.getByLabel('Search SKUs');
    await search.fill('NoSkuXYZ');
    await expect(page.getByRole('main').getByText(skuName)).toHaveCount(0);
    await search.fill('Business-Switch');
    await expect(page.getByRole('main').getByText(skuName).first()).toBeVisible();
    await search.fill('');

    await page.getByRole('button', { name: `Edit ${skuCode}` }).click();
    await page.getByLabel(`Edit name for ${skuName}`).fill(editedSkuName);
    await page.getByRole('button', { name: `Save ${skuCode}` }).click();
    await expect(page.getByRole('main').getByText(editedSkuName).first()).toBeVisible();

    await page.getByRole('button', { name: `Archive ${skuCode}` }).click();
    await expect(page.getByRole('main').getByText(editedSkuName)).toHaveCount(0);
    await page.getByRole('button', { name: /^Archived \(1\)/i }).click();
    await expect(page.getByRole('main').getByText(editedSkuName).first()).toBeVisible();
    await page.getByRole('button', { name: `Restore ${skuCode}` }).click();
    await page.getByRole('button', { name: /^Active \(1\)/i }).click();
    await expect(page.getByRole('main').getByText(editedSkuName).first()).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const { filePath, content } = await readDownloadText(download);
    const parsed = unwrapExport<Array<Record<string, unknown>>>(content);
    expect(parsed.some((i) => i.name === editedSkuName)).toBe(true);

    const importedSkuName = 'E2E-Business-Switch-Imported';
    const importPath = path.join(path.dirname(filePath), 'inventory-import.json');
    await fs.writeFile(
      importPath,
      JSON.stringify([
        {
          ...parsed[0],
          id: 'e2e-sku-imp-1',
          pgId: undefined,
          sku: 'SKU-E2E-IMP',
          name: importedSkuName,
          archived: false,
        },
      ]),
      'utf8',
    );
    await page.locator('input[type="file"][accept*="json"]').first().setInputFiles(importPath);
    await expect(page.getByRole('main').getByText(importedSkuName).first()).toBeVisible();
  });
});
