import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/ui',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  timeout: 30000,
  use: {
    baseURL: 'http://127.0.0.1:3099',
    headless: true,
    launchOptions: process.env.PLAYWRIGHT_USE_BUNDLED ? {} : { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' },
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  webServer: { command: 'node scripts/ui-server.mjs', url: 'http://127.0.0.1:3099/api/health', reuseExistingServer: false, timeout: 15000 },
});
