import { defineConfig } from '@playwright/test';

// Uses a browser that is already installed: Edge in Windows, and Chrome in the machines of GitHub.
export default defineConfig({
  testDir: 'test/e2e',
  testMatch: '*.spec.mjs',
  globalSetup: './test/e2e/support/global-setup.mjs',
  // They share one API and one database, and one of them watches the locks.
  workers: 1,
  use: { channel: process.platform === 'win32' ? 'msedge' : 'chrome' },
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
});
