/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { countCanvasInk } from './canvasInk.js'
import { BOARD_THEMES } from '../../src/config/themes.js'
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
        { type: 'text', text: 'Equazioni di secondo grado', left: 10, top: 330, fontSize: 24, fill: '#ff00ff' },
        { type: 'text', text: 'Il discriminante', left: 90, top: 330, fontSize: 22, fill: '#ff00ff' },
        ...['Caso b = 0', 'Esempio risolto', 'Controllo per fattorizzazione', 'La parabola'].map((text, i) =>
          ({ type: 'text', text, left: 400, top: 20 + i * 90 })),
        ...['ax^2+bx+c=0', 'x^2=-c/a', '\\Delta=b^2-4ac', '\\Delta>0', '\\Delta=0',
          '\\Delta<0', 'x=2'].map((latex, i) => ({ type: 'formula', latex, left: 600, top: i * 60 })),
      ],
    })
    const shown = await call('mathboard_show_board', { ref: created.ref })
    const [formula, plot, heading, label] = shown.structuredContent.document.objects
    expect(formula).toMatchObject({ type: 'formula', fill: '#c62828', mathboardInkMode: 'fixed' })
    expect(plot).toMatchObject({ type: 'plot', color: '#2563eb' })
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
    let layout
    bridge = new AppBridge(null, { name: 'Synthetic external host', version: '1.0.0' }, {
      serverTools: {}, updateModelContext: { structuredContent: {} },
    }, { hostContext: {
      displayMode: 'inline', availableDisplayModes: ['inline'],
      theme: 'light', containerDimensions: { width: 800, maxHeight: 480 },
    } })
    bridge.onupdatemodelcontext = async ({ structuredContent }) => {
      layout = structuredContent
      return {}
    }
    bridge.oncalltool = async params => {
      expect(params.name).toBe('mathboard_get_document')
      return call(params.name, params.arguments)
    }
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
    await expect(frame.getByRole('note')).toContainText('Formula: x^2-4=0')
    await expect(frame.getByRole('note')).toContainText('Plot: y = x^2-4')
    await expect(frame.locator('.logo')).toHaveCount(0)
    await expect(frame.getByRole('button', { name: 'Refresh' })).toBeVisible()
    await expect(frame.getByRole('button', { name: 'Open in MathBoard' })).toBeVisible()
    const measure = () => canvas.evaluate(async element => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const root = element.closest('main')
      const bounds = node => {
        const { x, y, width, height } = node.getBoundingClientRect()
        return { x, y, width, height }
      }
      const pixels = element.getContext('2d').getImageData(0, 0, element.width, element.height).data
      const red = [198, 40, 40], blue = [37, 99, 235]
      let redCount = 0, blueCount = 0, reddish = 0, bluish = 0, dark = 0, transparent = 0
      const matches = (i, expected) => expected.every((value, channel) => Math.abs(pixels[i + channel] - value) < 12)
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] <= 240) { transparent++; continue }
        if (matches(i, red)) redCount++
        if (matches(i, blue)) blueCount++
        if (pixels[i] > pixels[i + 1] + 20 && pixels[i] > pixels[i + 2] + 20) reddish++
        if (pixels[i + 2] > pixels[i] + 20 && pixels[i + 2] > pixels[i + 1] + 20) bluish++
        if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) < 120) dark++
      }
      return {
        redCount, blueCount, reddish, bluish, dark, transparent,
        dpr: devicePixelRatio,
        backing: { width: element.width, height: element.height },
        canvas: bounds(element), root: bounds(root),
        viewport: bounds(root.querySelector('.viewer__viewport')),
        header: bounds(root.querySelector('.viewer__header')),
        controls: bounds(root.querySelector('.zoom-panel')),
        footer: bounds(root.querySelector('.viewer__footer')),
        zoom: root.querySelector('.zoom-button.reset').textContent.trim(),
        renderError: Boolean(root.querySelector('.viewer__status--error')),
      }
    })
    let lastFrame
    try {
      await expect.poll(async () => {
        lastFrame = await measure()
        // At fractional zoom, thin vector strokes may contain no pixels close
        // to the nominal RGB value. The neutral light board/grid cannot produce
        // these chromatic signals; verify visible ink rather than exact rasterization.
        return Math.min(lastFrame.reddish, lastFrame.bluish)
      }).toBeGreaterThan(10)
    } catch (error) {
      // Report aggregate geometry/paint only; never emit capabilities or tool payloads.
      const automatic = lastFrame
      await frame.getByRole('button', { name: 'Fit to board' }).click()
      const afterFit = await measure()
      const message = [created.ref.id, created.ref.key, fixture.vars.MCP_PILOT_TOKEN]
        .filter(Boolean).reduce((value, secret) => value.replaceAll(secret, '[redacted]'), error.message)
      // eslint-disable-next-line preserve-caught-error -- Raw Playwright errors may contain synthetic capabilities.
      throw new Error(`${message}\nExternal sandbox diagnostics: ${JSON.stringify({
        automatic, afterFit, blobWorker: workerUrls.some(url => url.startsWith('blob:' + sandboxOrigin)),
        pageErrorCount: errors.length,
      })}`)
    }
    expect(lastFrame.reddish).toBeGreaterThan(10)
    expect(lastFrame.bluish).toBeGreaterThan(10)
    expect(lastFrame.renderError).toBe(false)
    expect(workerUrls.some(url => url.startsWith('blob:' + sandboxOrigin))).toBe(true)
    expect(errors).toEqual([])
    const timings = await canvas.evaluate(() => performance.getEntriesByType('measure')
      .filter(entry => entry.name.startsWith('mathboard.viewer.'))
      .map(entry => ({ phase: entry.name, ms: Math.round(entry.duration) })))
    for (const phase of ['dependencies', 'formula', 'plot', 'plot_worker', 'plot_worker_overhead', 'plot_parse',
       'plot_sample', 'plot_geometry', 'plot_fabric', 'materialize', 'preflight', 'commit', 'total']) {
      expect(timings.some(entry => entry.phase === 'mathboard.viewer.' + phase && entry.ms >= 0)).toBe(true)
    }
    // Synthetic timing evidence only; no hard wall-clock budget on shared CI runners.
    console.info('External sandbox render timings (ms):', JSON.stringify(timings))
    await test.step('Repair overlapping fixed labels using the measured frame and one atomic edit', async () => {
      await expect.poll(() => layout?.version).toBe(shown.structuredContent.version)
      expect(layout.type).toBe('mathboard_layout')
      expect(layout.truncated).toBe(false)
      expect(layout.objects.map(box => box.id)).toEqual(shown.structuredContent.document.objects.map(object => object.id))
      expect(layout.objects.slice(0, 4).map(box => box.id)).toEqual([formula.id, plot.id, heading.id, label.id])
      const box = object => layout.objects.find(item => item.id === object.id)
      expect(box(heading).left + box(heading).width).toBeGreaterThan(box(label).left)
      expect(box(heading).top).toBeCloseTo(box(label).top)
      const below = Math.ceil(box(heading).top + box(heading).height) + 12
      const updated = await call('mathboard_update_many', {
        ref: created.ref, expectedVersion: layout.version,
        updates: [
          { objectId: heading.id, patch: { mathboardInkMode: 'auto' } },
          { objectId: label.id, patch: { mathboardInkMode: 'auto', top: below, left: 10 } },
        ],
      })
      await frame.getByRole('button', { name: /Theme: Light/ }).click()
      await frame.getByRole('button', { name: /Theme: Dark/ }).click()
      const fixedPixels = () => countCanvasInk(canvas, '#ff00ff')
      await expect.poll(fixedPixels).toBeGreaterThan(50)
      const chalkPixels = () => countCanvasInk(canvas, BOARD_THEMES.chalkboard.defaultInk)
      await frame.getByRole('button', { name: 'Refresh' }).click()
      await expect.poll(() => layout?.version).toBe(updated.structuredContent.version)
      expect(box(label).top).toBeGreaterThan(box(heading).top + box(heading).height)
      await expect.poll(fixedPixels).toBe(0)
      await expect.poll(chalkPixels).toBeGreaterThan(50)
    })
    await bridge.teardownResource({})
  } finally {
    await bridge?.close()
    await client.close()
    await harness.close()
  }
})
