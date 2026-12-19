/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createTestHarness } from 'wrangler'

test('the production Worker and production assets do not expose the local MCP endpoint or viewer', async () => {
  const configPath = new URL('../../wrangler.json', import.meta.url)
  const config = JSON.parse(await readFile(configPath, 'utf8'))
  assert.equal(config.main, 'worker/index.js')
  assert.equal(config.assets.directory, './dist')
  assert.ok(config.r2_buckets.every(binding => binding.remote !== true))

  // The harness runs workerd locally; no deployment or remote bindings.
  const harness = createTestHarness({
    root: process.cwd(),
    workers: [{ configPath }],
  })
  try {
    await harness.listen()
    const worker = harness.getWorker()
    const origin = 'http://mathboard-production-isolation.test'
    const home = await worker.fetch(origin + '/')
    assert.equal(home.status, 200, 'the production build must be served')

    const initialize = await worker.fetch(origin + '/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'production-isolation-test', version: '1.0.0' },
        },
      }),
    })
    assert.ok([404, 405].includes(initialize.status), 'production must reject MCP initialization')
    assert.doesNotMatch(initialize.headers.get('Content-Type') || '', /text\/event-stream/i)

    for (const path of ['/mcp', '/mcp/', '/mcp/viewer.html', '/mcp/dev-host.html', '/mcp/proxy.html']) {
      const response = await worker.fetch(origin + path)
      assert.equal(response.status, 404, `production must not serve ${path}`)
    }
  } finally {
    await harness.close()
  }
})
