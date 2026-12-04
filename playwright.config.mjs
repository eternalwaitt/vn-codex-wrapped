import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  timeout: 30_000,
  expect: { timeout: 8_000 },
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: { viewport: { width: 1280, height: 900 }, acceptDownloads: true, screenshot: 'only-on-failure' },
  projects: ['chromium', 'firefox', 'webkit'].map(browserName => ({ name: browserName, use: { browserName } })),
});
