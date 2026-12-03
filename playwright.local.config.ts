import { defineConfig } from '@playwright/test'
import common from './playwright.config'

const url = process.env.TGS_TEST_URL ?? 'http://127.0.0.1:4183'

export default defineConfig({
  ...common,
  testMatch: /(?:boss-room-ui\.spec|demon-room\.spec|local\.playwright)\.ts$/,
  outputDir: 'test-results/local',
  use: { ...common.use, baseURL: url },
  webServer: process.env.TGS_TEST_URL ? undefined : {
    command: 'npm run serve -- --port 4183',
    url,
    reuseExistingServer: false,
  },
})
