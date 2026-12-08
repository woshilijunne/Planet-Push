import { defineConfig } from '@playwright/test';
import { resolve } from 'node:path';

export default defineConfig({
  testDir: './test/browser', fullyParallel: false, workers: 1, retries: 0, timeout: 60000,
  expect: { timeout: 12000 },
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:8807', browserName: 'chromium', channel: process.env.PW_CHANNEL || 'msedge',
    headless: true, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 960 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: { command: 'node scripts/build-ui.mjs && node scripts/dev.mjs', url: 'http://127.0.0.1:8807/health',
    timeout: 90000, reuseExistingServer: false,
    env: { DEV_PORT: '8807', DEV_SAFE_TEST: 'true', DEV_TEST_TOKEN: 'browser-test-admin-token-0000000000000000',
      DEV_PERSIST_PATH: resolve('.wrangler/browser-tests'), WRANGLER_SEND_METRICS: 'false' } },
});
