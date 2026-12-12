import { defineConfig } from '@playwright/test';

const useChannelChrome = process.env.PW_USE_CHROMIUM !== '1';

export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.spec\.ts$/,
  timeout: 45_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'list' : 'line',
  use: {
    baseURL: 'http://127.0.0.1:4175',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    ...(useChannelChrome ? { channel: 'chrome' } : {}),
    headless: true,
  },
  webServer: {
    command: 'npx vite preview --host 127.0.0.1 --port 4175 --strictPort',
    url: 'http://127.0.0.1:4175',
    reuseExistingServer: !process.env.CI,
    timeout: 15_000,
  },
});
