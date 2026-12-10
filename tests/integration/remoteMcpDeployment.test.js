/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { createTestHarness } from 'wrangler'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { handleShareRequest } from '../../worker/index.js'
import { decryptSharedBoard } from '../../src/share/boardShareCrypto.js'

const candidateConfig = new URL('../../wrangler.mcp.json', import.meta.url)
const fixtureConfig = new URL('./wrangler.mcp-pilot.json', import.meta.url)
const previewConfig = new URL('./wrangler.mcp-preview.json', import.meta.url)
const fixture = JSON.parse(await readFile(fixtureConfig, 'utf8'))
const previewFixture = JSON.parse(await readFile(previewConfig, 'utf8'))

async function withWorker(configPath, callback) {
  const harness = createTestHarness({ root: process.cwd(), workers: [{ configPath }] })
  try {
    await harness.listen()
    await callback(harness.getWorker())
  } finally {
    await harness.close()
  }
}

async function authenticatedFetch(worker, token, input, init) {
  // All SDK requests are routed to isolated local workerd, not the public Internet.
  const request = new Request(input, init)
  const headers = new Headers(request.headers)
  headers.set('Authorization', 'Bearer ' + token)
  // Wrangler's Miniflare uses its own Request class; cross the boundary with primitives.
  return worker.fetch(request.url, {
    method: request.method,
    headers: Object.fromEntries(headers),
    body: request.body ? await request.arrayBuffer() : undefined,
  })
}

test('the candidate Wrangler configuration defaults to disabled, including matching static assets', async () => {
  const config = JSON.parse(await readFile(candidateConfig, 'utf8'))
  assert.equal(config.vars.MCP_ENABLED, 'false')
  assert.equal(config.vars.MCP_ANALYTICS_ENABLED, 'false')
  assert.equal(config.vars.MCP_SERVER_ANALYTICS_ENABLED, 'false')
  assert.equal(config.vars.MATHBOARD_APP_ORIGIN, '')
  assert.equal(Object.hasOwn(config.vars, 'MCP_PILOT_TOKEN'), false)
  assert.equal(config.assets.run_worker_first, true)
  assert.equal(config.workers_dev, false)
  assert.equal(config.preview_urls, true)
  assert.deepEqual(config.version_metadata, { binding: 'MCP_VERSION_METADATA' })
  assert.deepEqual(config.previews.version_metadata, config.version_metadata)
  assert.equal(config.previews.vars.MCP_ENABLED, 'true')
  assert.equal(config.previews.vars.MCP_PREVIEW_MODE, 'true')
  assert.equal(config.previews.vars.MCP_ANALYTICS_ENABLED, 'false')
  assert.equal(config.previews.vars.MCP_SERVER_ANALYTICS_ENABLED, 'false')
  assert.equal(Object.hasOwn(config.previews.vars, 'MCP_PILOT_TOKEN'), false)
  assert.equal(Object.hasOwn(config.previews.vars, 'MCP_PREVIEW_ORIGIN'), false)
  assert.equal(config.previews.observability.enabled, false)
  assert.equal(config.previews.r2_buckets[0].remote, false)
  const editor = JSON.parse(await readFile(new URL('../../wrangler.json', import.meta.url), 'utf8'))
  assert.equal(config.previews.r2_buckets[0].bucket_name, editor.previews.r2_buckets[0].bucket_name)
  assert.notEqual(config.previews.r2_buckets[0].bucket_name, editor.r2_buckets[0].bucket_name)
  assert.notEqual(config.previews.r2_buckets[0].bucket_name, config.r2_buckets[0].bucket_name)
  const productionNamespaces = [...editor.ratelimits, ...editor.previews.ratelimits, ...config.ratelimits]
    .map(binding => binding.namespace_id)
  assert.ok(config.previews.ratelimits.every(binding => !productionNamespaces.includes(binding.namespace_id)))
  assert.equal(config.observability.enabled, false)
  assert.equal(config.r2_buckets[0].remote, false)
  assert.notEqual(config.r2_buckets[0].bucket_name, 'mathboard-board-shares')

  await withWorker(candidateConfig, async worker => {
    const origin = config.vars.MCP_SERVER_ORIGIN
    for (const path of ['/mcp', '/mcp/viewer.html', '/assets/unknown.js']) {
      const response = await worker.fetch(origin + path)
      assert.equal(response.status, 404)
      assert.equal(response.headers.get('Cache-Control'), 'no-store')
    }
  })
})

test('the deployment build contains only viewer HTML and first-party assets', async () => {
  const root = new URL('../../dist-mcp/', import.meta.url)
  assert.deepEqual((await readdir(root)).sort(), ['assets', 'mcp'])
  assert.deepEqual(await readdir(new URL('mcp/', root)), ['viewer.html'])
  const html = await readFile(new URL('mcp/viewer.html', root), 'utf8')
  assert.match(html, /MathBoard viewer/)
  assert.match(html, /src="\.\.\/assets\/[^"]+\.js"/)
  assert.doesNotMatch(html, /dev-host|proxy\.html|\/src\/mcp\/viewer/)
})

for (const deployment of [
  { name: 'pilot', config: fixtureConfig, vars: fixture.vars,
    mcpOrigin: fixture.vars.MCP_SERVER_ORIGIN, editorOrigin: fixture.vars.MATHBOARD_APP_ORIGIN },
  { name: 'Preview', config: previewConfig, vars: previewFixture.vars,
    mcpOrigin: 'https://feature-preview-mathboard-mcp.synthetic-account.workers.dev',
    editorOrigin: 'https://feature-preview-mathboard.synthetic-account.workers.dev' },
]) {
  test(`the enabled synthetic ${deployment.name} gates MCP and publishes to the paired editor origin`, async () => {
    const { mcpOrigin, editorOrigin } = deployment
    const token = deployment.vars.MCP_PILOT_TOKEN
    const endpoint = mcpOrigin + '/mcp'
    await withWorker(deployment.config, async worker => {
      const missing = await worker.fetch(endpoint, { method: 'POST' })
      assert.equal(missing.status, 401)
      assert.match(missing.headers.get('WWW-Authenticate'), /^Bearer/)
      assert.equal(missing.headers.get('Access-Control-Allow-Origin'), null)

      const wrong = await worker.fetch(endpoint, {
        method: 'POST', headers: { Authorization: 'Bearer ' + 'x'.repeat(token.length) },
      })
      assert.equal(wrong.status, 401)

      const foreign = await worker.fetch(endpoint, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, Origin: 'https://other.example' },
      })
      assert.equal(foreign.status, 403)

      const alternate = await worker.fetch('https://other.example/mcp', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token },
      })
      assert.equal(alternate.status, 403)

      if (deployment.name === 'Preview') {
        for (const origin of [
          'https://mcp.mathboard.app',
          'https://other-mathboard-mcp.synthetic-account.workers.dev',
          'https://feature-preview-mathboard-mcp.other-account.workers.dev',
          editorOrigin,
        ]) {
          assert.equal((await worker.fetch(origin + '/mcp', {
            method: 'POST', headers: { Authorization: 'Bearer ' + token },
          })).status, 403)
          assert.equal((await worker.fetch(origin + '/mcp/viewer.html')).status, 403)
        }
      }

      for (const path of ['/', '/mcp/dev-host.html', '/mcp/proxy.html', '/api/shares']) {
        assert.equal((await worker.fetch(mcpOrigin + path)).status, 404)
      }
      const asset = await worker.fetch(mcpOrigin + '/mcp/viewer.html', {
        headers: { Origin: 'null' },
      })
      assert.equal(asset.status, 200)
      assert.equal(asset.headers.get('Access-Control-Allow-Origin'), '*')
      assert.equal(asset.headers.get('Access-Control-Allow-Credentials'), null)
      const html = await asset.text()
      const modulePath = /src="\.\.(\/assets\/[^"]+\.js)"/.exec(html)?.[1]
      assert.ok(modulePath)
      const moduleResponse = await worker.fetch(mcpOrigin + modulePath, { headers: { Origin: 'null' } })
      assert.equal(moduleResponse.status, 200)
      assert.equal(moduleResponse.headers.get('Access-Control-Allow-Origin'), '*')
      await moduleResponse.body.cancel()
      assert.equal((await worker.fetch(mcpOrigin + modulePath, { method: 'POST' })).status, 405)

      const oversized = await authenticatedFetch(worker, token, endpoint, {
        method: 'POST', body: 'x'.repeat(140 * 1024),
      })
      assert.equal(oversized.status, 413)

      const client = new Client({ name: 'Isolated pilot test', version: '1.0.0' }, {
        capabilities: {
          extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } },
        },
      })
      try {
        await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), {
          fetch: (input, init) => authenticatedFetch(worker, token, input, init),
        }))
        const tools = await client.listTools()
        assert.equal(tools.tools.some(tool => tool.name === 'mathboard_record_viewer_event'), false)
        const uri = tools.tools.find(tool => tool.name === 'mathboard_show_board')._meta.ui.resourceUri
        assert.match(uri, /^ui:\/\/mathboard\/board-[a-f0-9-]{36}\.html$/i)
        const listed = await client.listResources()
        assert.deepEqual(listed.resources.map(resource => resource.uri), [uri])
        const read = await client.readResource({ uri })
        const resource = read.contents[0]
        assert.doesNotMatch(resource.text, /<base\b/i)
        assert.doesNotMatch(resource.text, /mathboard-mcp-analytics/)
        assert.deepEqual(resource._meta.ui.csp, { resourceDomains: [mcpOrigin] })
        const refs = [...resource.text.matchAll(/\b(?:src|href)="([^"]+)"/g)].map(match => match[1])
        assert.ok(refs.some(url => url.endsWith('.js')))
        assert.ok(refs.some(url => url.endsWith('.css')))
        // Every entry asset must resolve independently of the external host document URL.
        for (const url of refs) {
          assert.ok(url.startsWith(mcpOrigin + '/assets/'))
          const response = await worker.fetch(url, { headers: { Origin: 'https://sandbox.example' } })
          assert.equal(response.status, 200)
          assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*')
          await response.body.cancel()
        }

        const call = async (name, args, modelOnly = false) => {
          const result = await client.callTool({ name, arguments: args })
          assert.equal(result.isError, undefined)
          if (modelOnly) {
            // Simulate an LLM host that consumes only unstructured text content.
            assert.equal(result.content.length, 2)
            assert.equal(result.content[1].type, 'text')
            const parsed = JSON.parse(result.content[1].text)
            assert.deepEqual(parsed, result.structuredContent)
            return parsed
          }
          // Viewer and app-only tools retain their concise text and structured payload.
          assert.equal(result.content.length, 1)
          return result.structuredContent
        }
        const help = await call('mathboard_help', {}, true)
        assert.ok(help.supportedTypes.includes('formula'))
        const created = await call('mathboard_boards_create', { title: 'Synthetic pilot board' }, true)
        const added = await call('mathboard_create_many', {
          ref: created.ref, expectedVersion: created.version,
          specs: [{ type: 'formula', latex: 'x^2-4=0' }, { type: 'text', text: 'Temporary' }],
        }, true)
        const updated = await call('mathboard_update', {
          ref: created.ref, expectedVersion: added.version,
          objectId: added.objects[1].id, patch: { text: 'Updated' },
        }, true)
        assert.equal(updated.object.text, 'Updated')
        const committed = await call('mathboard_delete', {
          ref: created.ref, expectedVersion: updated.version, objectId: added.objects[1].id,
        }, true)
        assert.equal(committed.deletedId, added.objects[1].id)
        const observed = await call('mathboard_observe', { ref: created.ref }, true)
        assert.equal(observed.version, committed.version)
        assert.equal(observed.objects.length, 1)
        assert.equal(observed.objects[0].latex, 'x^2-4=0')
        const shown = await call('mathboard_show_board', { ref: created.ref })
        assert.equal(shown.version, committed.version)
        assert.deepEqual(shown.document.objects, observed.objects)
        const refreshed = await call('mathboard_get_document', { ref: created.ref })
        assert.deepEqual(refreshed, shown)
        const published = await call('mathboard_publish_share', {
          ref: created.ref, expectedVersion: committed.version,
        })
        const link = new URL(published.shareUrl)
        assert.equal(link.origin, editorOrigin)
        assert.equal(link.pathname, '/')
        const [id, key] = link.hash.slice(3).split(',')
        const recovered = await call('mathboard_check_publication', {
          sourceBoardId: created.ref.id, expectedVersion: committed.version,
          publication: { id, key },
        })
        assert.equal(recovered.published, true)
        assert.equal(recovered.shareUrl, published.shareUrl)

        // Exercise the existing editor share API against the same isolated R2 binding.
        const env = await worker.getEnv()
        const share = await handleShareRequest(new Request(editorOrigin + '/api/shares/' + id), {
          BOARD_SHARES: env.BOARD_SHARES,
          SHARE_RATE_LIMITER: env.MCP_RATE_LIMITER,
        })
        assert.equal(share.status, 200)
        assert.equal(share.headers.get('X-MathBoard-Share-Source'), 'mcp')
        const document = await decryptSharedBoard(new Uint8Array(await share.arrayBuffer()), key)
        assert.equal(document.objects[0].latex, 'x^2-4=0')
      } finally {
        await client.close()
      }
    })
  })
}

test('misconfigured Preview returns fixed diagnostic categories without leaking values', async () => {
  const invalidConfig = new URL('./wrangler.mcp-preview-invalid.json', import.meta.url)
  const origin = previewFixture.vars.MCP_PREVIEW_ORIGIN
  await withWorker(invalidConfig, async worker => {
    const response = await worker.fetch(origin + '/mcp')
    assert.equal(response.status, 503)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.equal(response.headers.get('X-MathBoard-Preview-Config'), 'origin, token, storage, rate-limit')
    assert.equal(await response.text(), '')
    const asset = await worker.fetch(origin + '/mcp/viewer.html')
    assert.equal(asset.status, 503)
    assert.equal(asset.headers.get('X-MathBoard-Preview-Config'), null)
  })
})
