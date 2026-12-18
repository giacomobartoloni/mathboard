/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e/remote',
  testMatch: '**/*.spec.js',
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  expect: { timeout: 10000 },
  reporter: 'list',
  outputDir: '/tmp/mathboard-mcp-playwright-results',
  use: {
    baseURL: 'http://127.0.0.1:8787',
    viewport: { width: 1280, height: 900 },
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
})
