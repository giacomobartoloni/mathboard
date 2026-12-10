/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { createTestHarness } from 'wrangler'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { AppBridge } from '@modelcontextprotocol/ext-apps/app-bridge'

const configPath = new URL('../../tests/integration/wrangler.mcp-pilot.json', import.meta.url)
const fixture = JSON.parse(await readFile(configPath, 'utf8'))
const assetOrigin = fixture.vars.MCP_SERVER_ORIGIN
const hostOrigin = 'https://host.example.test'
const sandboxOrigin = 'https://sandbox.example.test'

test('remote build expands a short inline iframe and renders a plot in an external sandbox', async ({ page }) => {
  const harness = createTestHarness({ root: process.cwd(), workers: [{ configPath }] })
  const client = new Client({ name: 'External sandbox test', version: '1.0.0' })
  let bridge
  try {
    await harness.listen()
    const worker = harness.getWorker()
    await client.connect(new StreamableHTTPClientTransport(new URL(assetOrigin + '/mcp'), {
      fetch: async (input, init) => {
        const request = new Request(input, init)
        const headers = new Headers(request.headers)
        headers.set('Authorization', 'Bearer ' + fixture.vars.MCP_PILOT_TOKEN)
        return worker.fetch(request.url, {
          method: request.method, headers: Object.fromEntries(headers),
          body: request.body ? await request.arrayBuffer() : undefined,
        })
      },
    }))
    const call = async (name, args) => {
      const result = await client.callTool({ name, arguments: args })
      expect(result.isError).toBeUndefined()
      return result
    }
    const created = (await call('mathboard_boards_create', { title: 'External sandbox' })).structuredContent
    await call('mathboard_create_many', {
      ref: created.ref, expectedVersion: created.version,
      specs: [
        { type: 'formula', latex: 'x^2-4=0', fill: '#c62828', mathboardInkMode: 'fixed', left: 10, top: 10 },
        { type: 'plot', syntax: 'latex-v1', latex: 'x^2-4',
          mathWindow: { xMin: -5, xMax: 5, yMin: -6, yMax: 8 },
          frame: { width: 360, height: 240 }, axes: true, grid: true,
          color: '#2563eb', left: 10, top: 70 },
      ],
    })
    const shown = await call('mathboard_show_board', { ref: created.ref })
    const { tools } = await client.listTools()
    const uri = tools.find(tool => tool.name === 'mathboard_show_board')._meta.ui.resourceUri
    const { contents } = await client.readResource({ uri })
    const html = contents[0].text
    expect(contents[0]._meta.ui.csp.resourceDomains).toEqual([assetOrigin])

    // No browser request leaves the synthetic fixture. Assets are delivered by the
    // real Worker binding; the sandbox origin and CSP differ from the asset origin.
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin === hostOrigin) {
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Synthetic MCP host</title>' })
      }
      if (url.origin === sandboxOrigin) {
        const csp = [
          "default-src 'none'", `script-src 'self' 'unsafe-eval' blob: data: ${assetOrigin}`,
          `style-src 'self' 'unsafe-inline' ${assetOrigin}`, `font-src data: ${assetOrigin}`,
          `img-src data: blob: ${assetOrigin}`, "worker-src blob:", "base-uri 'self'",
          "object-src 'none'", `frame-ancestors ${hostOrigin}`,
        ].join('; ')
        return route.fulfill({ contentType: 'text/html', headers: { 'Content-Security-Policy': csp }, body: html })
      }
      if (url.origin === assetOrigin && url.pathname.startsWith('/assets/')) {
        const response = await worker.fetch(url.href, { headers: { Origin: sandboxOrigin } })
        return route.fulfill({
          status: response.status, headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        })
      }
      return route.abort()
    })
    const errors = []
    const workerUrls = []
    page.on('pageerror', () => errors.push('pageerror'))
    page.on('worker', item => workerUrls.push(item.url()))
    await page.goto(hostOrigin)
    // Relay only the known iframe's messages into the official host-side SDK.
    // The test transport replaces the browser window adapter, not the MCP handshake.
    const transport = {
      async start() {},
      async close() { this.onclose?.() },
      async send(message) {
        await page.evaluate(({ message, sandboxOrigin }) => {
          document.querySelector('iframe').contentWindow.postMessage(message, sandboxOrigin)
        }, { message, sandboxOrigin })
      },
    }
    await page.exposeFunction('relayMcpMessage', message => { transport.onmessage?.(message) })
    bridge = new AppBridge(null, { name: 'Synthetic external host', version: '1.0.0' }, {
      serverTools: {},
    }, { hostContext: {
      displayMode: 'inline', availableDisplayModes: ['inline'],
      theme: 'light', containerDimensions: { width: 800, maxHeight: 480 },
    } })
    bridge.onsizechange = async ({ height }) => {
      if (!Number.isFinite(height) || height <= 0) return
      await page.evaluate(value => {
        const frame = document.querySelector('iframe')
        frame.style.height = Math.min(480, Math.ceil(value)) + 'px'
      }, height)
    }
    bridge.oninitialized = async () => {
      await bridge.sendToolInput({ arguments: { ref: created.ref } })
      await bridge.sendToolResult(shown)
    }
    await bridge.connect(transport)
    await page.evaluate(sandboxOrigin => {
      const frame = document.createElement('iframe')
      frame.title = 'External MCP sandbox'
      frame.style.cssText = 'display:block;border:0;width:800px;height:150px'
      frame.sandbox = 'allow-scripts allow-same-origin'
      window.addEventListener('message', event => {
        if (event.source === frame.contentWindow && event.origin === sandboxOrigin) {
          window.relayMcpMessage(event.data)
        }
      })
      frame.src = sandboxOrigin + '/viewer'
      document.body.append(frame)
    }, sandboxOrigin)
    const frame = page.frameLocator('iframe[title="External MCP sandbox"]')
    const canvas = frame.getByRole('img', { name: 'External sandbox rendered board' })
    await expect(canvas).toBeVisible({ timeout: 30000 })
    await expect.poll(() => page.locator('iframe').evaluate(element => element.clientHeight)).toBeGreaterThanOrEqual(400)
    const hasColor = rgb => canvas.evaluate((element, expected) => {
      const pixels = element.getContext('2d').getImageData(0, 0, element.width, element.height).data
      let count = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 240 && expected.every((value, channel) => Math.abs(pixels[i + channel] - value) < 12)) count++
      }
      return count
    }, rgb)
    await expect.poll(() => hasColor([198, 40, 40])).toBeGreaterThan(10)
    await expect.poll(() => hasColor([37, 99, 235])).toBeGreaterThan(10)
    expect(workerUrls.some(url => url.startsWith('blob:' + sandboxOrigin))).toBe(true)
    expect(errors).toEqual([])
    await bridge.teardownResource({})
  } finally {
    await bridge?.close()
    await client.close()
    await harness.close()
  }
})
