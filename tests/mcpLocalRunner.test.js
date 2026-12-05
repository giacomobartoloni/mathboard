/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('local MCP runner fails cleanly and removes temporary persistence when a service cannot spawn', () => {
  const root = mkdtempSync(join(tmpdir(), 'mathboard-runner-test-'))
  try {
    mkdirSync(join(root, 'tools'))
    copyFileSync(new URL('../tools/mcp-local.mjs', import.meta.url), join(root, 'tools', 'mcp-local.mjs'))
    // No Wrangler executable in this fixture; the sibling service must still be stopped.
    writeFileSync(join(root, 'tools', 'mcp-viewer-server.mjs'), 'setInterval(() => {}, 1000)\n')
    const result = spawnSync(process.execPath, [
      join(root, 'tools', 'mcp-local.mjs'), 'e2e', '--skip-build',
    ], {
      env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root },
      encoding: 'utf8',
      timeout: 10000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /A local service stopped before becoming ready/)
    assert.equal(readdirSync(root).some(name => name.startsWith('mathboard-mcp-local-')), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
