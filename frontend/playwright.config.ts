import { defineConfig, devices } from '@playwright/test';

const env = (
  globalThis as { process?: { env?: Record<string, string | undefined> } }
).process?.env;

const isCI = Boolean(env?.CI);
const baseURL = env?.E2E_BASE_URL ?? 'http://127.0.0.1:4188';
const usePreview = env?.E2E_SERVER_MODE === 'preview';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 1 : 2,
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
  ],
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
      },
    },
  ],
  webServer: {
    command: usePreview
      ? 'npm run preview -- --host 127.0.0.1 --port 4188 --strictPort'
      : 'npm run dev -- --host 127.0.0.1 --port 4188 --strictPort',
    url: baseURL,
    reuseExistingServer: !isCI,
    timeout: 60_000,
  },
});
