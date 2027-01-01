import { defineConfig } from '@playwright/test';

// The API has no screens: these tests only send HTTP requests, so no browser has to be installed.
export default defineConfig({
  testDir: 'test/e2e',
  testMatch: '*.spec.mjs',
  globalSetup: './test/e2e/support/global-setup.mjs',
  // They share one API and one database, and one of them watches the locks.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
});
