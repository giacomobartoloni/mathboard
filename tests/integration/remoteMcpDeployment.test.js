/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { createTestHarness } from 'wrangler'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { handleShareRequest } from '../../worker/index.js'
import { decryptSharedBoard } from '../../src/share/boardShareCrypto.js'

const candidateConfig = new URL('../../wrangler.mcp.json', import.meta.url)
const disabledConfig = new URL('./wrangler.mcp-disabled.json', import.meta.url)
const fixtureConfig = new URL('./wrangler.mcp-pilot.json', import.meta.url)
const previewConfig = new URL('./wrangler.mcp-preview.json', import.meta.url)
const fixture = JSON.parse(await readFile(fixtureConfig, 'utf8'))
const packageInfo = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
const previewFixture = JSON.parse(await readFile(previewConfig, 'utf8'))
const anonymousConfig = new URL('./wrangler.mcp-anonymous.json', import.meta.url)
const anonymousPreviewConfig = new URL('./wrangler.mcp-anonymous-preview.json', import.meta.url)
const anonymousFixture = JSON.parse(await readFile(anonymousConfig, 'utf8'))
const anonymousPreviewFixture = JSON.parse(await readFile(anonymousPreviewConfig, 'utf8'))

async function withWorker(configPath, callback) {
  const harness = createTestHarness({ root: process.cwd(), workers: [{ configPath }] })
  try {
    await harness.listen()
    await callback(harness.getWorker())
  } finally {
    await harness.close()
  }
}

async function withProductionProtocolWorker(config, callback) {
  // The local Wrangler proxy substitutes a loopback Host. Reuse the existing
  // test-only authority adapter, without changing production Host validation.
  const directory = await mkdtemp(fileURLToPath(new URL('../../.mcp-production-test-', import.meta.url)))
  try {
    const configPath = pathToFileURL(join(directory, 'wrangler.json'))
    const localConfig = {
      ...config,
      main: '../tests/integration/mcpPilotWorker.js',
      assets: { ...config.assets, directory: '../dist-mcp' },
      r2_buckets: config.r2_buckets.map(binding => ({ ...binding, remote: false })),
    }
    await writeFile(configPath, JSON.stringify(localConfig))
    await withWorker(configPath, callback)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function deploymentFetch(worker, token, input, init) {
  // All SDK requests are routed to isolated local workerd, not the public Internet.
  const request = new Request(input, init)
  const headers = new Headers(request.headers)
  if (token) headers.set('Authorization', 'Bearer ' + token)
  // Wrangler's Miniflare uses its own Request class; cross the boundary with primitives.
  const response = await worker.fetch(request.url, {
    method: request.method,
    headers: Object.fromEntries(headers),
    body: request.body ? await request.arrayBuffer() : undefined,
  })
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null)
  assert.equal(response.headers.get('Access-Control-Allow-Credentials'), null)
  return response
}

async function assertGlamaVerification(worker, origin) {
  const endpoint = origin + '/mcp/.well-known/glama.json'
  for (const headers of [{}, { Origin: 'https://other.example', Authorization: 'Bearer invalid' }]) {
    const response = await worker.fetch(endpoint, { headers, redirect: 'manual' })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Content-Type'), 'application/json')
    assert.equal(response.headers.get('Location'), null)
    assert.deepEqual(await response.json(), {
      $schema: 'https://glama.ai/mcp/schemas/connector.json',
      claim: 'glama_claim_frXqH-WYpb-xTAud4wHtoHj3UkTKNkX4',
    })
  }
  assert.equal((await worker.fetch(endpoint, { method: 'POST' })).status, 404)
  assert.equal((await worker.fetch(endpoint + '.other')).status, 404)
}

test('the production MCP configuration enables anonymous admission with isolated Previews', async () => {
  const config = JSON.parse(await readFile(candidateConfig, 'utf8'))
  assert.equal(config.main, 'agent/worker/mcp.js')
  assert.equal(config.assets.directory, './dist-mcp')
  assert.equal(config.vars.MCP_ENABLED, 'true')
  assert.equal(config.vars.MCP_SERVER_ORIGIN, 'https://mcp.mathboard.app')
  assert.equal(config.vars.MCP_VIEWER_ORIGIN, config.vars.MCP_SERVER_ORIGIN)
  assert.equal(config.vars.MCP_AUTH_MODE, 'anonymous')
  assert.equal(Object.hasOwn(config.previews.vars, 'MCP_AUTH_MODE'), false)
  for (const deployment of [config, config.previews]) {
    assert.deepEqual(deployment.ratelimits.find(item => item.name === 'MCP_ALLOCATION_RATE_LIMITER').simple, { limit: 20, period: 60 })
  }
  assert.equal(config.vars.MCP_ANALYTICS_ENABLED, 'false')
  assert.equal(config.vars.MCP_SERVER_ANALYTICS_ENABLED, 'false')
  assert.equal(config.vars.MATHBOARD_APP_ORIGIN, 'https://mathboard.app')
  assert.deepEqual(config.routes, [{ pattern: 'mcp.mathboard.app', custom_domain: true }])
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
  assert.equal(config.r2_buckets[0].remote ?? false, false)
  assert.equal(config.r2_buckets[0].binding, 'BOARD_SHARES')
  assert.equal(config.r2_buckets[0].bucket_name, 'mathboard-board-shares')
  assert.equal(config.r2_buckets[0].bucket_name, editor.r2_buckets[0].bucket_name)
  assert.equal(new Set(productionNamespaces).size, productionNamespaces.length)
})

test('the enabled production configuration serves only the intended MCP surface in local workerd', async () => {
  const config = JSON.parse(await readFile(candidateConfig, 'utf8'))
  assert.equal(config.r2_buckets[0].remote ?? false, false)
  await withWorker(candidateConfig, async worker => {
    const origin = config.vars.MCP_SERVER_ORIGIN
    await assertGlamaVerification(worker, origin)
    const viewer = await worker.fetch(origin + '/mcp/viewer.html')
    assert.equal(viewer.status, 200)
    assert.equal(viewer.headers.get('Access-Control-Allow-Origin'), '*')
    await viewer.body.cancel()
    assert.equal((await worker.fetch(origin + '/')).status, 404)
    assert.equal((await worker.fetch(origin + '/api/shares')).status, 404)
    assert.equal((await worker.fetch('https://other.example/mcp/viewer.html')).status, 403)
  })

  await withProductionProtocolWorker(config, async worker => {
    const origin = config.vars.MCP_SERVER_ORIGIN
    const foreign = await worker.fetch(origin + '/mcp', {
      method: 'POST', headers: { Origin: 'https://other.example' },
    })
    assert.equal(foreign.status, 403)
    assert.equal(foreign.headers.get('Access-Control-Allow-Origin'), null)
    const client = new Client({ name: 'Production configuration test', version: '1.0.0' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(origin + '/mcp'), {
        fetch: (input, init) => deploymentFetch(worker, null, input, init),
      }))
      const { tools } = await client.listTools()
      assert.ok(tools.length > 0)
      for (const tool of tools) assert.deepEqual(tool._meta.securitySchemes, [{ type: 'noauth' }])
      const initialize = await deploymentFetch(worker, null, origin + '/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'version',
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'Version test', version: '1.0.0' },
          },
        }),
      })
      assert.equal(initialize.status, 200)
      const message = (await initialize.text()).split('\n')
        .filter(line => line.startsWith('data:'))
        .map(line => JSON.parse(line.slice(5)))
        .find(item => item.id === 'version')
      assert.equal(message.result.serverInfo.version, packageInfo.version)
    } finally {
      await client.close()
    }
  })
})

test('the MCP kill switch blocks protocol and viewer assets in local workerd', async () => {
  const config = JSON.parse(await readFile(disabledConfig, 'utf8'))
  assert.equal(config.vars.MCP_ENABLED, 'false')
  assert.equal(config.r2_buckets[0].remote, false)

  await withWorker(disabledConfig, async worker => {
    const origin = config.vars.MCP_SERVER_ORIGIN
    await assertGlamaVerification(worker, origin)
    const html = await readFile(new URL('../../dist-mcp/mcp/viewer.html', import.meta.url), 'utf8')
    const modulePath = /src="\.\.(\/assets\/[^"]+\.js)"/.exec(html)?.[1]
    assert.ok(modulePath)
    for (const path of ['/mcp', '/mcp/viewer.html', modulePath, '/assets/unknown.js']) {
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
  { name: 'anonymous candidate', config: anonymousConfig, vars: anonymousFixture.vars,
    mcpOrigin: anonymousFixture.vars.MCP_SERVER_ORIGIN, editorOrigin: anonymousFixture.vars.MATHBOARD_APP_ORIGIN },
  { name: 'anonymous Preview', config: anonymousPreviewConfig, vars: anonymousPreviewFixture.vars,
    mcpOrigin: anonymousPreviewFixture.vars.MCP_PREVIEW_ORIGIN,
    editorOrigin: 'https://feature-preview-mathboard.synthetic-account.workers.dev' },
]) {
  test(`the enabled synthetic ${deployment.name} gates MCP and publishes to the paired editor origin`, async () => {
    const { mcpOrigin, editorOrigin } = deployment
    const token = deployment.vars.MCP_PILOT_TOKEN
    const anonymous = deployment.vars.MCP_AUTH_MODE === 'anonymous'
    assert.equal(Boolean(token), !anonymous)
    const endpoint = mcpOrigin + '/mcp'
    await withWorker(deployment.config, async worker => {
      await assertGlamaVerification(worker, mcpOrigin)
      const missing = await worker.fetch(endpoint, { method: 'POST' })
      assert.equal(missing.headers.get('Access-Control-Allow-Origin'), null)
      if (anonymous) {
        assert.notEqual(missing.status, 401)
        assert.equal(missing.headers.get('WWW-Authenticate'), null)
      } else {
        assert.equal(missing.status, 401)
        assert.match(missing.headers.get('WWW-Authenticate'), /^Bearer/)
        const wrong = await worker.fetch(endpoint, {
          method: 'POST', headers: { Authorization: 'Bearer ' + 'x'.repeat(token.length) },
        })
        assert.equal(wrong.status, 401)
      }

      const foreign = await worker.fetch(endpoint, {
        method: 'POST', headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), Origin: 'https://other.example' },
      })
      assert.equal(foreign.status, 403)
      assert.equal(foreign.headers.get('Access-Control-Allow-Origin'), null)
      const preflight = await worker.fetch(endpoint, {
        method: 'OPTIONS', headers: {
          Origin: 'https://other.example', 'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      })
      assert.equal(preflight.status, 403)
      assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), null)

      const alternate = await worker.fetch('https://other.example/mcp', {
        method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {},
      })
      assert.equal(alternate.status, 403)

      if (deployment.vars.MCP_PREVIEW_MODE === 'true') {
        for (const origin of [
          'https://mcp.mathboard.app',
          'https://other-mathboard-mcp.synthetic-account.workers.dev',
          'https://feature-preview-mathboard-mcp.other-account.workers.dev',
          editorOrigin,
        ]) {
          assert.equal((await worker.fetch(origin + '/mcp', {
            method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {},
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
      const etag = moduleResponse.headers.get('ETag')
      assert.ok(etag)
      await moduleResponse.body.cancel()
      const unchanged = await worker.fetch(mcpOrigin + modulePath, {
        headers: { Origin: 'null', 'If-None-Match': etag },
      })
      assert.equal(unchanged.status, 304)
      assert.equal(unchanged.headers.get('Access-Control-Allow-Origin'), '*')
      assert.equal((await worker.fetch(mcpOrigin + modulePath, { method: 'POST' })).status, 405)

      const oversized = await deploymentFetch(worker, token, endpoint, {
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
          fetch: (input, init) => deploymentFetch(worker, token, input, init),
        }))
        const { tools } = await client.listTools()
        for (const tool of tools) {
          assert.deepEqual(tool._meta.securitySchemes, anonymous ? [{ type: 'noauth' }] : undefined)
        }
        assert.equal(tools.some(tool => /boards_list|boards_search/.test(tool.name)), false)
        assert.equal(tools.some(tool => tool.name === 'mathboard_record_viewer_event'), false)
        const uri = tools.find(tool => tool.name === 'mathboard_show_board')?._meta?.ui?.resourceUri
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

        if (anonymous) {
          const denied = async (name, args, code) => {
            const result = await client.callTool({ name, arguments: args })
            assert.equal(result.isError, true)
            if (code) assert.equal(result.structuredContent.error.code, code)
          }
          await denied('mathboard_observe', {})
          const wrongRef = { ...created.ref, key: 'A'.repeat(43) }
          await denied('mathboard_observe', { ref: wrongRef }, 'invalid_capability')
          await denied('mathboard_create_many', {
            ref: wrongRef, expectedVersion: committed.version,
            specs: [{ type: 'text', text: 'Not authorized' }],
          }, 'invalid_capability')
          await denied('mathboard_create_many', {
            ref: created.ref, expectedVersion: created.version,
            specs: [{ type: 'text', text: 'Stale' }],
          }, 'stale_version')
          // Invalid publication consumes an attempt, not a stored object.
          await denied('mathboard_publish_share', {
            ref: wrongRef, expectedVersion: committed.version,
          }, 'invalid_capability')
          const second = await call('mathboard_boards_create', { title: 'Second isolated board' }, true)
          await denied('mathboard_observe', {
            ref: { id: created.ref.id, key: second.ref.key },
          }, 'invalid_capability')
          // Four allocation attempts: successful create, publish, invalid
          // publish and second create. The fifth and later are rejected.
          await denied('mathboard_boards_create', {}, 'rate_limited')
          await denied('mathboard_publish_share', {
            ref: created.ref, expectedVersion: committed.version,
          }, 'rate_limited')
          const unchanged = await call('mathboard_observe', { ref: created.ref }, true)
          assert.deepEqual(unchanged, observed)
          assert.equal((await env.BOARD_SHARES.list({ prefix: 'mcp-boards/' })).objects.length, 2)
          assert.equal((await env.BOARD_SHARES.list({ prefix: 'boards/' })).objects.length, 1)
        }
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

test('anonymous Preview fails closed without allocation rate limiting', async () => {
  const invalidConfig = new URL('./wrangler.mcp-anonymous-invalid.json', import.meta.url)
  const origin = anonymousPreviewFixture.vars.MCP_PREVIEW_ORIGIN
  await withWorker(invalidConfig, async worker => {
    const response = await worker.fetch(origin + '/mcp')
    assert.equal(response.status, 503)
    assert.equal(response.headers.get('X-MathBoard-Preview-Config'), 'allocation-rate-limit')
    assert.equal(response.headers.get('WWW-Authenticate'), null)
    assert.equal(await response.text(), '')
    assert.equal((await worker.fetch(origin + '/mcp/viewer.html')).status, 503)
  })
})
