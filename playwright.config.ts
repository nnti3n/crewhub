import { defineConfig, devices } from '@playwright/test'

/**
 * Smoke tests against a running app and the local Supabase stack (`pnpm db:start`,
 * then `pnpm db:reset` for fresh seed data). Set E2E_BASE_URL to test a server that is
 * already running; otherwise Playwright builds the app and serves it
 * with `vite preview` on port 5173 (the production bundle, as deployed).
 */
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173'
const isCI = !!process.env.CI

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  // Each test signs in once; GoTrue allows 30 sign-ins per 5 minutes per IP.
  workers: isCI ? 2 : 4,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'phone',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 375, height: 800 },
      },
    },
    {
      name: 'tablet',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 768, height: 1024 },
      },
    },
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command:
          'pnpm exec vite build && pnpm exec vite preview --port 5173 --strictPort',
        url: baseURL,
        reuseExistingServer: !isCI,
        timeout: 60_000,
      },
})
