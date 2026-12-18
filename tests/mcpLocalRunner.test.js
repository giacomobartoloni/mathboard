/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

function runnerFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'mathboard-runner-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const wrangler = join(root, 'node_modules', 'wrangler')
  mkdirSync(wrangler, { recursive: true })
  writeFileSync(join(wrangler, 'package.json'), JSON.stringify({ bin: { wrangler: './cli.cjs' } }))
  mkdirSync(join(root, 'agent', 'tools'), { recursive: true })
  const runner = join(root, 'agent', 'tools', 'mcp-local.mjs')
  copyFileSync(new URL('../agent/tools/mcp-local.mjs', import.meta.url), runner)
  writeFileSync(join(root, 'agent', 'tools', 'mcp-viewer-server.mjs'), 'setInterval(() => {}, 1000)\n')
  return {
    root, wrangler, args: [runner, 'e2e', '--skip-build'],
    env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root },
  }
}

test('local MCP runner stops its services and removes persistence when a service fails', t => {
  const { root, args, env } = runnerFixture(t)
  // The missing Wrangler entrypoint makes its Node process exit during startup.
  const result = spawnSync(process.execPath, args, { env, encoding: 'utf8', timeout: 10000 })
  assert.ifError(result.error)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /A local service stopped before becoming ready/)
  assert.equal(readdirSync(root).some(name => name.startsWith('mathboard-mcp-local-')), false)
})

test('interrupting the local MCP test runner reports failure and removes persistence',
  { skip: process.platform === 'win32' }, async t => {
    const { root, wrangler, args, env } = runnerFixture(t)
    writeFileSync(join(wrangler, 'cli.cjs'), 'console.log("service started"); setInterval(() => {}, 1000)\n')
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'ignore'] })
    const closed = once(child, 'close')
    t.after(() => { if (child.exitCode === null) child.kill() })
    await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) })
    child.kill('SIGTERM')
    assert.deepEqual(await closed, [143, null])
    assert.equal(readdirSync(root).some(name => name.startsWith('mathboard-mcp-local-')), false)
  })
