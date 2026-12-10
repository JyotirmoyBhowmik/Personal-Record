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

test.describe.serial('End-to-End Persistence Verification across All 10 Module Groups', () => {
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
    expect(healthData.schemaVersion).toBe('0022_module_states_and_site_config.sql');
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

    // Empty state initially ("No data yet" / no demo rows)
    await expect(page.getByText('Netflix India')).toHaveCount(0);

    // Create
    await page.locator('#sub-name').fill(initialName);
    await page.locator('#sub-cat').fill('Cloud');
    await page.locator('#sub-amt').fill('799');
    await page.getByRole('button', { name: 'Add Subscription' }).click();
    await expect(page.getByText(initialName)).toBeVisible();

    // Reload same session
    await page.reload();
    await expect(page.getByText(initialName)).toBeVisible();

    // 2nd browser session after independent login
    await openSecondSessionAndVerify(browser, '/personal/money/bills', async (page2) => {
      await expect(page2.getByText(initialName)).toBeVisible();
    });

    // Search
    const searchInput = page.getByLabel('Search subscriptions');
    await searchInput.fill('NoMatchXYZ');
    await expect(page.getByText(initialName)).toHaveCount(0);
    await searchInput.fill('Money-Sub');
    await expect(page.getByText(initialName)).toBeVisible();
    await searchInput.fill('');

    // Edit
    await page.getByRole('button', { name: `Edit ${initialName}` }).click();
    await page.getByLabel(`Edit name for ${initialName}`).fill(editedName);
    await page.getByRole('button', { name: `Save ${initialName}` }).click();
    await expect(page.getByText(editedName)).toBeVisible();

    // Archive -> appears under Archived -> Restore -> back in Active
    await page.getByRole('button', { name: `Archive ${editedName}` }).click();
    await expect(page.getByText(editedName)).toHaveCount(0);
    await page.getByRole('button', { name: /^Archived \(1\)/i }).click();
    await expect(page.getByText(editedName)).toBeVisible();
    await page.getByRole('button', { name: `Restore ${editedName}` }).click();
    await page.getByRole('button', { name: /^Active \(1\)/i }).click();
    await expect(page.getByText(editedName)).toBeVisible();

    // Export JSON + modify & Import JSON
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

  test('2. Group [home] (/personal/home/rooms-items): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const roomName = 'E2E Study Room';
    const itemName = 'E2E-Home-UPS-Initial';
    const editedItemName = 'E2E-Home-UPS-Edited';

    await loginOnLockPage(page, '/personal/home/rooms-items');
    await expect(page.getByRole('button', { name: /Add Room/i }).first()).toBeVisible();

    // Create Room first
    await page.getByRole('button', { name: /Add Room/i }).first().click();
    await page.locator('#hi-room-name').fill(roomName);
    await page.locator('#hi-room-type').selectOption('study');
    await page.getByRole('dialog').locator('button[type="submit"]').click();
    await expect(page.getByRole('main').getByText(roomName).first()).toBeVisible();

    // Create Home Item
    await page.getByRole('button', { name: 'Add Item', exact: true }).click();
    await page.locator('#qa-home-name').fill(itemName);
    await page.getByRole('dialog').locator('button[type="submit"]').click();

    // Navigate to All Items tab, verify search & persistence
    await page.getByRole('button', { name: /All Items/i }).click();
    await expect(page.getByRole('main').getByText(itemName).first()).toBeVisible();

    await page.reload();
    await page.getByRole('button', { name: /All Items/i }).click();
    await expect(page.getByRole('main').getByText(itemName).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/personal/home/rooms-items?tab=items', async (page2) => {
      await expect(page2.getByRole('main').getByText(itemName).first()).toBeVisible();
    });

    // Search
    const search = page.getByLabel('Search all home items');
    await search.fill('NoSuchHomeItem');
    await expect(page.getByRole('main').getByText(itemName)).toHaveCount(0);
    await search.fill('Home-UPS');
    await expect(page.getByRole('main').getByText(itemName).first()).toBeVisible();
    await search.fill('');

    // Open item detail -> Edit -> Save Changes
    await page.getByRole('main').getByText(itemName).first().click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByPlaceholder('e.g. Daikin 1.5T Inverter AC, MikroTik RB5009 Router').fill(editedItemName);
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('heading', { name: editedItemName })).toBeVisible();

    // Archive -> Show archived -> Restore
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(page.getByRole('main').getByText(editedItemName)).toHaveCount(0);
    await page.getByLabel('Show archived').check();
    await expect(page.getByRole('main').getByText(editedItemName).first()).toBeVisible();
    await page.getByRole('main').getByText(editedItemName).first().click();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByLabel('Show archived').uncheck();
    await expect(page.getByRole('main').getByText(editedItemName).first()).toBeVisible();

    // Export JSON + Import JSON via HomeImportExportModal
    await page.getByRole('button', { name: /Export \/ Import/i }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /JSON Data Only/i }).click(),
    ]);
    const { filePath, content } = await readDownloadText(download);
    const json = JSON.parse(content) as { items?: Array<{ name: string }> };
    expect(json.items?.some((it) => it.name === editedItemName)).toBe(true);

    // Modify copy and import back
    const importedHomeName = 'E2E-Home-Imported-Router';
    const importedBundle = JSON.parse(content) as {
      rooms: Array<{ id: string }>;
      items: Array<Record<string, unknown>>;
    };
    const cloneItem = {
      ...importedBundle.items[0],
      id: 'e2e-home-imported-item-1',
      name: importedHomeName,
    };
    const importPath = path.join(path.dirname(filePath), 'home-import-extra.json');
    await fs.writeFile(
      importPath,
      JSON.stringify({ ...importedBundle, items: [...importedBundle.items, cloneItem] }),
      'utf8',
    );
    await page.locator('[aria-labelledby="home-io-modal-title"] input[type="file"]').setInputFiles(importPath);
    await expect(page.getByText(importedHomeName).first()).toBeVisible();
  });

  test('3. Group [kitchen-food] (/personal/kitchen-food/pantry): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const itemName = 'E2E-Kitchen-Rice-Initial';
    const editedName = 'E2E-Kitchen-Rice-Edited';

    await loginOnLockPage(page, '/personal/kitchen-food/pantry?tab=inventory');
    await expect(page.getByLabel('Search kitchen inventory')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Item', exact: true })).toBeVisible();

    // Create item via Add Item (re-click if SSR hydration was completing on initial mount)
    await page.getByRole('button', { name: 'Add First Item' }).click();
    await page.locator('#k-add-name').fill(itemName);
    await page.getByRole('dialog', { name: 'Add Kitchen Item' }).locator('button[type="submit"]').click();

    await page.getByRole('tab', { name: /Inventory/i }).click();
    await expect(page.getByRole('main').getByText(itemName).first()).toBeVisible();

    await page.reload();
    await page.getByRole('tab', { name: /Inventory/i }).click();
    await expect(page.getByRole('main').getByText(itemName).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/personal/kitchen-food/pantry?tab=inventory', async (page2) => {
      await expect(page2.getByRole('main').getByText(itemName).first()).toBeVisible();
    });

    // Search
    const search = page.getByLabel('Search kitchen inventory');
    await search.fill('MissingSpice999');
    await expect(page.getByRole('main').getByText(itemName)).toHaveCount(0);
    await search.fill('Kitchen-Rice');
    await expect(page.getByRole('main').getByText(itemName).first()).toBeVisible();
    await search.fill('');

    // Edit
    await page.getByRole('button', { name: `Edit ${itemName}` }).click();
    await page.locator('#k-edit-name').fill(editedName);
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('main').getByText(editedName).first()).toBeVisible();

    // Archive -> Show archived -> Restore
    await page.getByRole('button', { name: `Edit ${editedName}` }).click();
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByRole('main').getByText(editedName)).toHaveCount(0);
    await page.getByLabel(/Show archived/i).check();
    await expect(page.getByRole('main').getByText(editedName).first()).toBeVisible();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.getByRole('main').getByText(editedName).first()).toBeVisible();

    // Export JSON & Import JSON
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

  test('4. Group [wardrobe-things] (/personal/wardrobe-things/wardrobe): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const garmentName = 'E2E-Wardrobe-Shirt-Initial';
    const editedGarment = 'E2E-Wardrobe-Shirt-Edited';

    await loginOnLockPage(page, '/personal/wardrobe-things/wardrobe');
    await expect(page.getByRole('button', { name: 'Add Item', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Add Item', exact: true }).click();
    await page.locator('#qa-w-name').fill(garmentName);
    await page.getByRole('dialog', { name: 'Quick add wardrobe item' }).locator('button[type="submit"]').click();
    await expect(page.getByRole('main').getByText(garmentName).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(garmentName).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/personal/wardrobe-things/wardrobe', async (page2) => {
      await expect(page2.getByRole('main').getByText(garmentName).first()).toBeVisible();
    });

    // Search
    const search = page.getByLabel('Search wardrobe');
    await search.fill('NonexistentJacket');
    await expect(page.getByRole('main').getByText(garmentName)).toHaveCount(0);
    await search.fill('Wardrobe-Shirt');
    await expect(page.getByRole('main').getByText(garmentName).first()).toBeVisible();
    await search.fill('');

    // Open item details -> Edit -> Save Changes
    await page.getByLabel(`View details for ${garmentName}`).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('#edit-w-name').fill(editedGarment);
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('main').getByText(editedGarment).first()).toBeVisible();

    // Archive -> Expand Filters -> Show archived items -> Restore
    await page.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByRole('main').getByText(editedGarment)).toHaveCount(0);
    await page.getByRole('button', { name: /^Filters/i }).click();
    await page.getByLabel('Show archived items').check();
    await expect(page.getByRole('main').getByText(editedGarment).first()).toBeVisible();
    await page.getByLabel(`View details for ${editedGarment}`).click();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await page.getByRole('button', { name: 'Back to Gallery' }).click();
    await expect(page.getByRole('main').getByText(editedGarment).first()).toBeVisible();

    // Export JSON + Import JSON
    await page.getByRole('button', { name: /Backup \/ ZIP/i }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('dialog', { name: /Import and export Wardrobe data/i }).getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const { filePath, content } = await readDownloadText(download);
    const parsed = unwrapExport<{ items: Array<Record<string, unknown>> }>(content);
    expect(parsed.items.some((i) => i.name === editedGarment)).toBe(true);

    const importedWardrobe = 'E2E-Wardrobe-Kurta-Imported';
    const extraItem = { ...parsed.items[0], id: 'e2e-wardrobe-imp-1', name: importedWardrobe };
    const importPath = path.join(path.dirname(filePath), 'wardrobe-import.json');
    await fs.writeFile(
      importPath,
      JSON.stringify({
        moduleId: 'wardrobe',
        schemaVersion: 1,
        data: { ...parsed, items: [...parsed.items, extraItem] },
      }),
      'utf8',
    );
    await page
      .getByRole('dialog', { name: /Import and export Wardrobe data/i })
      .locator('input[type="file"]')
      .setInputFiles(importPath);
    await expect(page.getByRole('main').getByText(importedWardrobe).first()).toBeVisible();
  });

  test('5. Group [vault] (/personal/vault/notes, Level 2 server-gated): unlock, create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const noteTitle = 'E2E-Vault-Note-Initial';
    const editedTitle = 'E2E-Vault-Note-Edited';

    await loginOnLockPage(page, '/personal/vault/notes');
    await expect(page.getByLabel('Sensitive module unlock code')).toBeVisible();
    await page.getByLabel('Sensitive module unlock code').fill(LEVEL2_CODE);
    await page.getByRole('button', { name: /Unlock Sensitive Modules/i }).click();
    await expect(page.getByRole('button', { name: 'New Entry' })).toBeVisible();

    // Create note
    await page.getByRole('button', { name: 'New Entry' }).click();
    await page.getByPlaceholder('Short descriptive title').fill(noteTitle);
    await page.getByRole('button', { name: 'Create Entry' }).click();
    await expect(page.getByRole('main').getByText(noteTitle).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(noteTitle).first()).toBeVisible();

    // 2nd independent browser session: Level 1 login + Level 2 unlock -> verify persisted note
    await openSecondSessionAndVerify(browser, '/personal/vault/notes', async (page2) => {
      await page2.getByLabel('Sensitive module unlock code').fill(LEVEL2_CODE);
      await page2.getByRole('button', { name: /Unlock Sensitive Modules/i }).click();
      await expect(page2.getByRole('main').getByText(noteTitle).first()).toBeVisible();
    });

    // Search
    const search = page.locator('#notes-search-input');
    await search.fill('NoMatchingNote777');
    await expect(page.getByRole('main').getByText(noteTitle)).toHaveCount(0);
    await search.fill('Vault-Note');
    await expect(page.getByRole('main').getByText(noteTitle).first()).toBeVisible();
    await search.fill('');

    // Edit
    await page.getByRole('button', { name: `Edit ${noteTitle}` }).click();
    await page.getByPlaceholder('Short descriptive title').fill(editedTitle);
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();

    // Archive -> Archived tab -> Restore
    await page.getByRole('button', { name: `Archive ${editedTitle}` }).click();
    await expect(page.getByRole('main').getByText(editedTitle)).toHaveCount(0);
    await page.getByRole('tab', { name: /^Archived \(1\)/i }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await page.getByRole('tab', { name: /^Active/i }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();

    // Export JSON + Import JSON via Import / Export dialog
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

  test('6. Group [learn-ai] (/personal/learn-ai/language-companion): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const front = 'E2E-Card-Front';
    const editedFront = 'E2E-Card-Front-Updated';

    await loginOnLockPage(page, '/personal/learn-ai/language-companion');
    await page.getByRole('tab', { name: /Leitner Deck/i }).click();
    await page.getByRole('button', { name: 'Create Custom Card' }).click();
    await page.getByPlaceholder('e.g., धन्यवाद').fill(front);
    await page.getByPlaceholder('e.g., Thank you').fill('Testing Meaning');
    await page.getByRole('button', { name: 'Save Flashcard' }).click();
    await expect(page.getByRole('main').getByText(front).first()).toBeVisible();

    await page.reload();
    await page.getByRole('tab', { name: /Leitner Deck/i }).click();
    await expect(page.getByRole('main').getByText(front).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/personal/learn-ai/language-companion', async (page2) => {
      await page2.getByRole('tab', { name: /Leitner Deck/i }).click();
      await expect(page2.getByRole('main').getByText(front).first()).toBeVisible();
    });

    // Search
    const search = page.getByLabel('Search flashcards');
    await search.fill('NoCardXYZ');
    await expect(page.getByText('No matching flashcards in this view.')).toBeVisible();
    await expect(page.getByRole('button', { name: `Edit card ${front}` })).toHaveCount(0);
    await search.fill('Card-Front');
    await expect(page.getByRole('button', { name: `Edit card ${front}` })).toBeVisible();
    await search.fill('');

    // Edit
    await page.getByRole('button', { name: `Edit card ${front}` }).click();
    await page.getByLabel(`Edit front for ${front}`).fill(editedFront);
    await page.getByRole('button', { name: `Save card ${front}` }).click();
    await expect(page.getByRole('main').getByText(editedFront).first()).toBeVisible();

    // Archive -> Show Archived -> Restore
    await page.getByRole('button', { name: `Archive card ${editedFront}` }).click();
    await expect(page.getByRole('main').getByText(editedFront)).toHaveCount(0);
    await page.getByRole('button', { name: 'Show Archived' }).click();
    await expect(page.getByRole('main').getByText(editedFront).first()).toBeVisible();
    await page.getByRole('button', { name: `Restore card ${editedFront}` }).click();
    await page.getByRole('button', { name: 'Viewing Archived' }).click();
    await expect(page.getByRole('main').getByText(editedFront).first()).toBeVisible();

    // Export JSON & Import JSON via ModuleShell
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const { filePath, content } = await readDownloadText(download);
    const parsed = unwrapExport<{ flashcards: Array<Record<string, unknown>> }>(content);
    expect(parsed.flashcards.some((c) => c.frontText === editedFront)).toBe(true);

    const importedFront = 'E2E-Card-Imported';
    const importPath = path.join(path.dirname(filePath), 'learn-import.json');
    await fs.writeFile(
      importPath,
      JSON.stringify({
        ...parsed,
        flashcards: [
          ...parsed.flashcards,
          { ...parsed.flashcards[0], id: undefined, frontText: importedFront, backText: 'Imported Back' },
        ],
      }),
      'utf8',
    );
    await page.locator('input[type="file"][accept*="json"]').first().setInputFiles(importPath);
    await expect(page.getByRole('main').getByText(importedFront).first()).toBeVisible();
  });

  test('7. Group [network-security] (/professional/network-security/firewall-reviewer): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const fwName = 'e2e-fw-prod-01';
    const editedFwName = 'e2e-fw-prod-01-updated';

    await loginOnLockPage(page, '/professional/network-security/firewall-reviewer');
    await page.getByPlaceholder('e.g. dc-blr-fw01-prod').fill(fwName);
    await page
      .getByPlaceholder(/Paste Palo Alto/i)
      .fill('set rulebase security rules allow-web from trust to untrust application web-browsing action allow');
    await page.getByRole('button', { name: 'Save Review to History' }).click();
    await expect(page.getByRole('main').getByText(fwName).first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(fwName).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/professional/network-security/firewall-reviewer', async (page2) => {
      await expect(page2.getByRole('main').getByText(fwName).first()).toBeVisible();
    });

    // Search
    const search = page.getByLabel('Search firewall reviews');
    await search.fill('NoFwXYZ');
    await expect(page.getByRole('main').getByText(fwName)).toHaveCount(0);
    await search.fill('fw-prod');
    await expect(page.getByRole('main').getByText(fwName).first()).toBeVisible();
    await search.fill('');

    // Edit
    await page.getByRole('button', { name: `Edit review ${fwName}` }).click();
    await page.getByLabel(`Edit ruleset name for ${fwName}`).fill(editedFwName);
    await page.getByRole('button', { name: `Save review ${fwName}` }).click();
    await expect(page.getByRole('main').getByText(editedFwName).first()).toBeVisible();

    // Archive -> Show Archived -> Restore
    await page.getByRole('button', { name: `Archive review ${editedFwName}` }).click();
    await expect(page.getByRole('main').getByText(editedFwName)).toHaveCount(0);
    await page.getByRole('button', { name: 'Show Archived' }).click();
    await expect(page.getByRole('main').getByText(editedFwName).first()).toBeVisible();
    await page.getByRole('button', { name: `Restore review ${editedFwName}` }).click();
    await page.getByRole('button', { name: 'Viewing Archived' }).click();
    await expect(page.getByRole('main').getByText(editedFwName).first()).toBeVisible();

    // Export & Import JSON
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const { filePath, content } = await readDownloadText(download);
    const parsed = unwrapExport<{ savedReviews: Array<Record<string, unknown>> }>(content);
    expect(parsed.savedReviews.some((r) => r.rulesetName === editedFwName)).toBe(true);

    const importedFw = 'e2e-fw-imported-02';
    const importPath = path.join(path.dirname(filePath), 'fw-import.json');
    await fs.writeFile(
      importPath,
      JSON.stringify([
        {
          ...parsed.savedReviews[0],
          id: undefined,
          rulesetName: importedFw,
          archived: false,
          archivedAt: null,
        },
      ]),
      'utf8',
    );
    await page.locator('input[type="file"][accept*="json"]').first().setInputFiles(importPath);
    await expect(page.getByRole('main').getByText(importedFw).first()).toBeVisible();
  });

  test('8. Group [cloud-platform] (/professional/cloud-platform/homelab-dashboard): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const nodeName = 'e2e-pve-node-01';
    const editedNode = 'e2e-pve-node-updated';

    await loginOnLockPage(page, '/professional/cloud-platform/homelab-dashboard');
    await page.getByPlaceholder('e.g. pve-node-01').fill(nodeName);
    await page.getByPlaceholder('10.10.10.11').fill('10.10.20.44');
    await page.getByRole('button', { name: 'Add Node' }).click();
    await expect(page.getByRole('main').getByText(nodeName).first()).toBeVisible();
    // Must show honest "No data yet" instead of fake 100% uptime
    await expect(page.getByRole('main').getByText('No data yet').first()).toBeVisible();

    await page.reload();
    await expect(page.getByRole('main').getByText(nodeName).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/professional/cloud-platform/homelab-dashboard', async (page2) => {
      await expect(page2.getByRole('main').getByText(nodeName).first()).toBeVisible();
    });

    // Search
    const search = page.getByLabel('Search homelab nodes');
    await search.fill('NoNodeXYZ');
    await expect(page.getByRole('main').getByText(nodeName)).toHaveCount(0);
    await search.fill('pve-node');
    await expect(page.getByRole('main').getByText(nodeName).first()).toBeVisible();
    await search.fill('');

    // Edit
    await page.getByRole('button', { name: `Edit ${nodeName}` }).click();
    await page.getByLabel(`Edit name for ${nodeName}`).fill(editedNode);
    await page.getByRole('button', { name: `Save ${nodeName}` }).click();
    await expect(page.getByRole('main').getByText(editedNode).first()).toBeVisible();

    // Archive -> Show Archived Nodes -> Restore
    await page.getByRole('button', { name: `Archive ${editedNode}` }).click();
    await expect(page.getByRole('main').getByText(editedNode)).toHaveCount(0);
    await page.getByRole('button', { name: 'Show Archived Nodes' }).click();
    await expect(page.getByRole('main').getByText(editedNode).first()).toBeVisible();
    await page.getByRole('button', { name: `Restore ${editedNode}` }).click();
    await page.getByRole('button', { name: 'Viewing Archived Nodes' }).click();
    await expect(page.getByRole('main').getByText(editedNode).first()).toBeVisible();

    // Export & Import JSON
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const { filePath, content } = await readDownloadText(download);
    const parsed = unwrapExport<Array<Record<string, unknown>>>(content);
    expect(parsed.some((n) => n.nodeName === editedNode)).toBe(true);

    const importedNode = 'e2e-pve-node-imported';
    const importPath = path.join(path.dirname(filePath), 'homelab-import.json');
    await fs.writeFile(
      importPath,
      JSON.stringify([{ ...parsed[0], id: undefined, nodeName: importedNode, archived: false, archivedAt: null }]),
      'utf8',
    );
    await page.locator('input[type="file"][accept*="json"]').first().setInputFiles(importPath);
    await expect(page.getByRole('main').getByText(importedNode).first()).toBeVisible();
  });

  test('9. Group [productivity-ai] (/professional/productivity-ai/meeting-actions): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
    page,
    browser,
  }) => {
    const actionTitle = 'E2E-Meeting-Action-Initial';
    const editedTitle = 'E2E-Meeting-Action-Updated';

    await loginOnLockPage(page, '/professional/productivity-ai/meeting-actions');
    await page.getByRole('button', { name: /Action Tracker/i }).click();
    await page.getByPlaceholder('Follow-up action description...').fill(actionTitle);
    await page.getByPlaceholder('Owner', { exact: true }).fill('OpsOwner');
    await page.locator('form:has(input[placeholder="Follow-up action description..."]) button[type="submit"]').click();
    await expect(page.getByRole('main').getByText(actionTitle).first()).toBeVisible();

    await page.reload();
    await page.getByRole('button', { name: /Action Tracker/i }).click();
    await expect(page.getByRole('main').getByText(actionTitle).first()).toBeVisible();

    await openSecondSessionAndVerify(browser, '/professional/productivity-ai/meeting-actions', async (page2) => {
      await page2.getByRole('button', { name: /Action Tracker/i }).click();
      await expect(page2.getByRole('main').getByText(actionTitle).first()).toBeVisible();
    });

    // Search
    const search = page.getByPlaceholder('Search task, owner, or meeting...');
    await search.fill('NoActionXYZ');
    await expect(page.getByRole('main').getByText(actionTitle)).toHaveCount(0);
    await search.fill('Meeting-Action');
    await expect(page.getByRole('main').getByText(actionTitle).first()).toBeVisible();
    await search.fill('');

    // Edit
    await page.getByRole('button', { name: `Edit action ${actionTitle}` }).click();
    await page.getByLabel(`Edit action ${actionTitle}`).fill(editedTitle);
    await page.getByRole('button', { name: `Save action ${actionTitle}` }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();

    // Archive -> Show Archived -> Restore
    await page.getByRole('button', { name: `Archive action ${editedTitle}` }).click();
    await expect(page.getByRole('main').getByText(editedTitle)).toHaveCount(0);
    await page.getByRole('button', { name: 'Show Archived' }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();
    await page.getByRole('button', { name: `Restore action ${editedTitle}` }).click();
    await page.getByRole('button', { name: 'Viewing Archived' }).click();
    await expect(page.getByRole('main').getByText(editedTitle).first()).toBeVisible();

    // Export & Import JSON
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const { filePath, content } = await readDownloadText(download);
    const parsed = unwrapExport<{ actions: Array<Record<string, unknown>> }>(content);
    expect(parsed.actions.some((a) => a.title === editedTitle)).toBe(true);

    const importedAction = 'E2E-Meeting-Action-Imported';
    const importPath = path.join(path.dirname(filePath), 'meeting-import.json');
    await fs.writeFile(
      importPath,
      JSON.stringify({
        meetings: [],
        actions: [{ ...parsed.actions[0], id: undefined, title: importedAction, archived: false, archivedAt: null }],
      }),
      'utf8',
    );
    await page.locator('input[type="file"][accept*="json"]').first().setInputFiles(importPath);
    await expect(page.getByRole('main').getByText(importedAction).first()).toBeVisible();
  });

  test('10. Group [business] (/professional/business/inventory-tracker): create, reload, 2nd session, edit, archive, restore, export, import, search', async ({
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

    // Search
    const search = page.getByLabel('Search SKUs');
    await search.fill('NoSkuXYZ');
    await expect(page.getByRole('main').getByText(skuName)).toHaveCount(0);
    await search.fill('Business-Switch');
    await expect(page.getByRole('main').getByText(skuName).first()).toBeVisible();
    await search.fill('');

    // Edit
    await page.getByRole('button', { name: `Edit ${skuCode}` }).click();
    await page.getByLabel(`Edit name for ${skuName}`).fill(editedSkuName);
    await page.getByRole('button', { name: `Save ${skuCode}` }).click();
    await expect(page.getByRole('main').getByText(editedSkuName).first()).toBeVisible();

    // Archive -> Archived tab -> Restore
    await page.getByRole('button', { name: `Archive ${skuCode}` }).click();
    await expect(page.getByRole('main').getByText(editedSkuName)).toHaveCount(0);
    await page.getByRole('button', { name: /^Archived \(1\)/i }).click();
    await expect(page.getByRole('main').getByText(editedSkuName).first()).toBeVisible();
    await page.getByRole('button', { name: `Restore ${skuCode}` }).click();
    await page.getByRole('button', { name: /^Active \(1\)/i }).click();
    await expect(page.getByRole('main').getByText(editedSkuName).first()).toBeVisible();

    // Export & Import JSON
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
