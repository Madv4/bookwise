import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';
process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve('.cache/playwright');
const env = {
  ...process.env,
  NODE_ENV: 'development',
  API_PORT: '4100',
  WORKER_PORT: '4101',
  WEB_URL: 'http://127.0.0.1:3100',
  API_URL: 'http://127.0.0.1:4100',
  NEXT_PUBLIC_API_URL: 'http://127.0.0.1:4100',
  AUTH_URL: 'http://127.0.0.1:3100',
  AUTH_TRUST_HOST: 'true',
};
Object.assign(process.env, env);
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120000,
  globalTimeout: 300000,
  expect: { timeout: 15000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: env.WEB_URL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  globalSetup: './e2e/global-setup.ts',
});
