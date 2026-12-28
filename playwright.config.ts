import { defineConfig, devices } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { E2E_ADMIN_TOKEN } from './e2e/helpers/admin-token'
import { E2E_INVITE_CODE } from './e2e/helpers/invite-code'

const PORT = Number(process.env.E2E_PORT) || 3300
const baseURL = `http://localhost:${PORT}`
const e2eDbFile = fileURLToPath(new URL('./e2e-data/e2e.db', import.meta.url))

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      // Chromium sends `Accept-Language: en-US` by default; pin German so the
      // German assertions don't depend on the browser once Accept-Language
      // detection is switched on (ADR 0014).
      use: { ...devices['Desktop Chrome'], locale: 'de-DE' },
    },
  ],
  webServer: {
    command: 'node .output/server/index.mjs',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      PORT: String(PORT),
      NUXT_DB_FILE_PATH: e2eDbFile,
      NUXT_BETTER_AUTH_SECRET: 'e2e-test-secret-not-for-production-use-only',
      NUXT_PUBLIC_BETTER_AUTH_URL: baseURL,
      NUXT_E2E_SEED_CATALOG: '1',
      // Switches the prices on (ADR 0043); the ones shown come with the catalog
      // above, and nothing is downloaded.
      NUXT_CARD_PRICES_TIME: '05:00',
      NUXT_ASSISTANT_PROVIDER: 'fake',
      // A usage budget (#203) no ordinary spec comes near: a turn of the fake
      // costs about 2 % of the 5 hours, "teure antwort" all of it (and only of
      // that window). Every test registers its own user, so none blocks another.
      NUXT_ASSISTANT_PRICES: '{"*":{"input":1,"cachedInput":0.1,"output":2}}',
      NUXT_ASSISTANT_LIMITS_BUDGET_5H: '0.05',
      NUXT_ASSISTANT_LIMITS_BUDGET_WEEK: '5',
      NUXT_ASSISTANT_LIMITS_BUDGET_MONTH: '50',
      // Sign-up is invite-only whenever a code is set (ADR 0027); the E2E
      // helper types it in, so every test registers through the real check.
      NUXT_INVITE_CODE: E2E_INVITE_CODE,
      NUXT_ADMIN_TOKEN: E2E_ADMIN_TOKEN,
    },
  },
})
