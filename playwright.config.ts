import fs from 'node:fs';
import { defineConfig } from '@playwright/test';

const chromePath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const hasSystemChrome = fs.existsSync(chromePath);
const port = Number(process.env.E2E_PORT || 3105);
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [['list'], ['json', { outputFile: 'playwright-results.json' }]],
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    headless: true,
    launchOptions: hasSystemChrome
      ? {
          executablePath: chromePath,
        }
      : undefined,
  },
  webServer: {
    command: 'node scripts/e2e-server.mjs',
    url: `${baseURL}/lock`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
