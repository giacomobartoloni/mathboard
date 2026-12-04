/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { decryptSharedBoard } from '../../src/share/boardShareCrypto.js'
import { BOARD_THEMES } from '../../src/config/themes.js'

const hostOrigin = 'http://127.0.0.1:8787'
const viewerOrigin = 'http://127.0.0.1:8788'
const artifactDirectory = '/tmp/mathboard-mcp-artifacts'

function parseMessages(responseText, contentType) {
  const chunks = contentType?.includes('text/event-stream')
    ? responseText.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim())
    : [responseText]
  return chunks.flatMap(chunk => {
    try { return [JSON.parse(chunk)] }
    catch { return [] }
  })
}

function safeDiagnostic(value) {
  return value.replace(/#b=[^\s"']+/g, '#b=[redacted]')
    .replace(/[A-Za-z0-9_-]{43}/g, '[key]')
    .replace(/[A-Za-z0-9_-]{22}/g, '[board-id]')
}

function findBoardRef(value) {
  if (!value || typeof value !== 'object') return null
  if (typeof value.id === 'string' && /^[A-Za-z0-9_-]{22}$/.test(value.id)
    && typeof value.key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value.key)) return value
  for (const child of Object.values(value)) {
    const ref = findBoardRef(child)
    if (ref) return ref
  }
  return null
}

async function openQuadraticViewer(page) {
  await page.goto('/mcp/dev-host.html')
  await expect(page.getByRole('status').filter({ hasText: 'Connected to local MCP' })).toBeVisible()
  await page.getByRole('button', { name: 'Create quadratic board' }).click()
  const proxy = page.frameLocator('iframe[title="MathBoard MCP sandbox"]')
  const viewer = proxy.frameLocator('iframe[title="MathBoard board viewer"]')
  await expect(viewer.getByRole('img', { name: 'Quadratic equations rendered board' })).toBeVisible()
  return viewer
}

function trackViewerCalls(page) {
  const calls = []
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/mcp' || request.method() !== 'POST') return
    let payload
    try { payload = request.postDataJSON() }
    catch { return }
    if (payload?.method !== 'tools/call') return
    calls.push({
      name: payload.params?.name,
      version: payload.params?.arguments?.expectedVersion,
    })
  })
  return calls
}

async function countCanvasInk(canvas, hexColor) {
  const rgb = hexColor.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
    ?.slice(1).map(value => Number.parseInt(value, 16))
  if (!rgb) throw new Error('invalid_test_color')
  return canvas.evaluate((element, expected) => {
    const context = element.getContext('2d')
    const pixels = context.getImageData(0, 0, element.width, element.height).data
    let matches = 0
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index + 3] < 240) continue
      if (Math.abs(pixels[index] - expected[0]) <= 10
        && Math.abs(pixels[index + 1] - expected[1]) <= 10
        && Math.abs(pixels[index + 2] - expected[2]) <= 10) matches++
    }
    return matches
  }, rgb)
}

async function observeWorkingBoard(ref) {
  const client = new Client({ name: 'MathBoard presentation audit', version: '1.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${hostOrigin}/mcp`)))
    return await client.callTool({ name: 'mathboard_observe', arguments: { ref } })
  } finally {
    await client.close()
  }
}

async function canvasFrameFingerprint(canvas) {
  return canvas.evaluate(element => {
    const pixels = element.getContext('2d').getImageData(0, 0, element.width, element.height).data
    let hash = 2166136261
    for (const pixel of pixels) hash = Math.imul(hash ^ pixel, 16777619)
    return `${element.width}x${element.height}:${hash >>> 0}`
  })
}

async function localBoardRecords(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('mathboard', 1)
    request.onerror = () => reject(new Error('local_board_database_unavailable'))
    request.onsuccess = () => {
      const database = request.result
      if (!database.objectStoreNames.contains('boards')) {
        database.close()
        resolve([])
        return
      }
      const transaction = database.transaction('boards', 'readonly')
      const rows = transaction.objectStore('boards').getAll()
      rows.onsuccess = () => {
        database.close()
        resolve(rows.result)
      }
      rows.onerror = () => {
        database.close()
        reject(new Error('local_board_read_failed'))
      }
    }
  }))
}

test('real MCP endpoint, Apps sandbox, versioned refresh, stale share, editable import, and local isolation', async ({ page }) => {
  const consoleErrors = []
  const consoleMessages = []
  const pendingConsoleCaptures = []
  const pageErrors = []
  const failedAssets = []
  const badResponses = []
  let workingRef = null
  let shareLink = ''
  let publishInvocations = 0
  const viewerToolCalls = trackViewerCalls(page)

  page.on('console', message => {
    pendingConsoleCaptures.push(Promise.all(message.args().map(argument =>
      argument.jsonValue().catch(() => '[unserializable]')))
      .then(argumentsList => consoleMessages.push(JSON.stringify(argumentsList))))
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('response', response => {
    if (response.status() < 400) return
    const url = new URL(response.url())
    badResponses.push({ path: url.pathname, method: response.request().method(), status: response.status() })
  })
  page.on('requestfailed', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/assets/') || path.includes('plot.worker')) failedAssets.push(path)
  })
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/mcp' || request.method() !== 'POST') return
    let payload
    try { payload = request.postDataJSON() }
    catch { return }
    if (payload?.method === 'tools/call' && payload.params?.name === 'mathboard_publish_share') {
      publishInvocations += 1
    }
  })
  page.on('response', async response => {
    if (new URL(response.url()).pathname !== '/mcp' || response.request().method() !== 'POST') return
    let requestData
    try { requestData = response.request().postDataJSON() }
    catch { return }
    if (requestData?.method !== 'tools/call' || requestData.params?.name !== 'mathboard_boards_create') return
    try {
      const text = await response.text()
      for (const message of parseMessages(text, response.headers()['content-type'])) {
        workingRef ||= findBoardRef(message)
      }
    } catch { /* The browser host still exercises the same server if no audit reference is captured. */ }
  })
  page.on('framenavigated', frame => {
    if (frame !== page.mainFrame()) return
    const current = frame.url()
    if (current.startsWith(`${hostOrigin}/#b=`)) shareLink ||= current
  })

  await page.goto('/mcp/dev-host.html')
  await expect(page.getByRole('status').filter({ hasText: 'Connected to local MCP' })).toBeVisible()
  await page.getByRole('button', { name: 'Create quadratic board' }).click()

  const proxy = page.frameLocator('iframe[title="MathBoard MCP sandbox"]')
  const viewer = proxy.frameLocator('iframe[title="MathBoard board viewer"]')
  const wordmark = viewer.getByText('MathBoard', { exact: true })
  const actions = viewer.getByRole('group', { name: 'Board actions' })
  const refresh = viewer.getByRole('button', { name: 'Refresh' })
  const openAction = viewer.getByRole('button', { name: 'Open in MathBoard' })
  try { await expect(viewer.getByRole('img', { name: 'Quadratic equations rendered board' })).toBeVisible() }
  catch (error) {
    const frames = await Promise.all(page.frames().map(async frame => ({
      path: (() => { const url = new URL(frame.url()); return url.origin + url.pathname })(),
      text: safeDiagnostic(await frame.locator('body').innerText().catch(() => '')),
    })))
    throw new Error(`${error.message}\nBrowser diagnostics: ${JSON.stringify({
      consoleErrors: consoleErrors.map(safeDiagnostic),
      pageErrors: pageErrors.map(safeDiagnostic),
      failedAssets,
      badResponses,
      frames,
    })}`)
  }
  await expect(viewer.getByText('MathBoard', { exact: true })).toBeVisible()
  const wordmarkFont = await viewer.locator('main').evaluate(async root => {
    await document.fonts.ready
    const wordmark = root.querySelector('.logo')
    const fontFiles = performance.getEntriesByType('resource')
      .map(entry => entry.name)
      .filter(name => /satisfy.*\.woff2?(?:\?|$)/i.test(name))
    return {
      text: wordmark?.textContent?.trim() || '',
      fontFamily: wordmark ? getComputedStyle(wordmark).fontFamily : '',
      loaded: document.fonts.check('24px Satisfy'),
      sameOriginFontRequest: fontFiles.some(name => new URL(name).origin === location.origin),
      externalFontRequests: fontFiles.filter(name => new URL(name).origin !== location.origin),
    }
  })
  expect(wordmarkFont.text).toBe('MathBoard')
  expect(wordmarkFont.fontFamily).toContain('Satisfy')
  expect(wordmarkFont.loaded).toBe(true)
  expect(wordmarkFont.sameOriginFontRequest).toBe(true)
  expect(wordmarkFont.externalFontRequests).toEqual([])
  const viewerLayout = await viewer.locator('main').evaluate(root => {
    const rect = element => {
      const bounds = element.getBoundingClientRect()
      return { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom }
    }
    return {
      root: rect(root),
      canvas: rect(root.querySelector('.viewer__viewport')),
      wordmark: rect(root.querySelector('.logo')),
      zoom: rect(root.querySelector('.zoom-panel')),
      actions: rect(root.querySelector('.viewer__actions')),
    }
  })
  expect(viewerLayout.canvas.left).toBe(viewerLayout.root.left)
  expect(viewerLayout.canvas.top).toBe(viewerLayout.root.top)
  expect(viewerLayout.canvas.right).toBe(viewerLayout.root.right)
  expect(viewerLayout.canvas.bottom).toBe(viewerLayout.root.bottom)
  expect(viewerLayout.wordmark.top - viewerLayout.canvas.top).toBeLessThan(80)
  expect(viewerLayout.actions.top - viewerLayout.canvas.top).toBeLessThan(120)
  expect(viewerLayout.zoom.bottom - viewerLayout.canvas.bottom).toBeGreaterThan(-90)
  await expect(viewer.getByRole('img', { name: 'Quadratic equations rendered board' })).toBeVisible()
  await expect(refresh.locator('svg')).toHaveAttribute('data-icon', 'arrows-rotate')
  await expect(refresh.locator('svg')).toHaveAttribute('aria-hidden', 'true')
  await expect(refresh).toHaveText('')
  await expect(openAction.locator('svg')).toHaveAttribute('data-icon', 'arrow-up-right-from-square')
  await expect(openAction.locator('svg')).toHaveAttribute('aria-hidden', 'true')
  await expect(openAction).toHaveText('')
  await expect(viewer.getByRole('heading', { name: 'Quadratic equations' })).toHaveCount(0)
  await expect(viewer.getByText('Version details')).toHaveCount(0)

  const hostThemeChoice = page.locator('#theme-choice')
  for (const theme of ['light', 'dark']) {
    await hostThemeChoice.selectOption(theme)
    await expect(viewer.locator('main')).toHaveAttribute('data-theme', theme)
    for (const action of [refresh, openAction]) {
      const backgroundBeforeHover = await action.evaluate(button => getComputedStyle(button).backgroundColor)
      await action.hover()
      const backgroundDuringHover = await action.evaluate(button => getComputedStyle(button).backgroundColor)
      expect(backgroundDuringHover).toBe(backgroundBeforeHover)
    }
    await page.mouse.move(0, 0)
  }
  await hostThemeChoice.selectOption('light')
  await expect(viewer.locator('main')).toHaveAttribute('data-theme', 'light')

  await page.setViewportSize({ width: 610, height: 900 })
  const [rootBounds, wordmarkBounds, actionsBounds, openBounds, zoomBounds] = await Promise.all([
    viewer.getByRole('main').boundingBox(),
    wordmark.boundingBox(),
    actions.boundingBox(),
    openAction.boundingBox(),
    viewer.getByRole('toolbar', { name: 'Board viewing controls' }).boundingBox(),
  ])
  expect(actionsBounds.y).toBeCloseTo(wordmarkBounds.y, 0)
  expect(actionsBounds.x).toBeGreaterThan(wordmarkBounds.x + wordmarkBounds.width)
  expect(actionsBounds.width).toBeLessThan(320)
  expect(openBounds.width).toBeLessThan(220)
  expect(zoomBounds.x).toBeCloseTo(rootBounds.x + 12, 0)
  expect(zoomBounds.width).toBeLessThan(rootBounds.width * 0.8)
  await page.setViewportSize({ width: 1280, height: 900 })

  await expect.poll(() => Boolean(workingRef?.id && workingRef?.key)).toBe(true)
  const boardBeforeViewControls = await observeWorkingBoard(workingRef)
  expect(boardBeforeViewControls.isError).toBeUndefined()
  const versionBeforeViewControls = boardBeforeViewControls.structuredContent.version
  const callsBeforeViewControls = viewerToolCalls.length

  const fitControl = viewer.getByRole('button', { name: 'Fit to board' })
  await expect(fitControl).toBeVisible()
  await expect(fitControl.locator('svg')).toHaveAttribute('data-icon', 'arrows-to-dot')
  await expect(fitControl).toHaveText('')
  await expect(viewer.getByRole('button', { name: 'Enter fullscreen' })).toBeVisible()
  const viewerShell = page.locator('#viewer-shell')
  expect(await viewer.locator('main').evaluate(root => root.ownerDocument.fullscreenEnabled)).toBe(true)
  await viewer.getByRole('button', { name: 'Enter fullscreen' }).click()
  await expect(viewer.locator('main')).toHaveClass(/viewer--fullscreen/)
  await expect(page.getByLabel('Display mode')).toHaveValue('fullscreen')
  await expect.poll(() => viewer.locator('main').evaluate(root => root.ownerDocument.fullscreenElement === root)).toBe(true)
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id || null)).toBe('mcp-proxy')
  await viewer.getByRole('button', { name: 'Exit fullscreen' }).click()
  await expect(viewer.locator('main')).toHaveClass(/viewer--inline/)
  await expect(page.getByLabel('Display mode')).toHaveValue('inline')
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
  await expect.poll(() => viewer.locator('main').evaluate(root => root.ownerDocument.fullscreenElement)).toBeNull()

  await viewer.getByRole('button', { name: 'Enter fullscreen' }).click()
  await expect.poll(() => viewer.locator('main').evaluate(root => root.ownerDocument.fullscreenElement === root)).toBe(true)
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id || null)).toBe('mcp-proxy')
  await page.evaluate(() => document.exitFullscreen())
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
  await expect.poll(() => viewer.locator('main').evaluate(root => root.ownerDocument.fullscreenElement)).toBeNull()
  await expect(viewer.locator('main')).toHaveClass(/viewer--inline/)
  await expect(page.getByLabel('Display mode')).toHaveValue('inline')

  await expect(viewer.getByText('Formula: x^2-4=0')).toHaveCount(1)
  await expect(viewer.getByText('Formula: (x-2)(x+2)=0')).toHaveCount(1)
  await expect(viewer.getByText('Formula: x=\\pm2')).toHaveCount(1)
  await expect(viewer.getByText('Plot: y = x^2-4')).toHaveCount(1)
  await expect(viewer.getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await expect(viewer.getByRole('button', { name: 'Redo' })).toHaveCount(0)
  await expect(viewer.getByRole('button', { name: 'Draw' })).toHaveCount(0)
  await expect(viewer.getByRole('button', { name: /Reset zoom to 100%/ })).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Fit to board' })).toBeVisible()
  await expect(viewer.getByRole('button', { name: /Theme: Light/ })).toBeVisible()
  await expect(viewer.getByRole('button', { name: /Reset zoom to 100%/ }))
    .toHaveAttribute('title', 'Reset zoom to 100%')
  const zoomOutControl = viewer.getByRole('button', { name: 'Zoom out' })
  const resetZoomControl = viewer.getByRole('button', { name: /Reset zoom to 100%/ })
  await zoomOutControl.focus()
  await zoomOutControl.press('Tab')
  await expect(resetZoomControl).toBeFocused()
  expect(await resetZoomControl.evaluate(button => getComputedStyle(button).outlineStyle)).toBe('solid')

  // Only synthetic rendered page content, never protocol traces or browser chrome.
  async function captureVisualEvidence(filename) {
    await expect.poll(() => Boolean(workingRef?.id && workingRef?.key)).toBe(true)
    const share = shareLink ? new URL(shareLink) : null
    const sensitiveValues = [workingRef.id, workingRef.key, shareLink, share?.hash,
      ...(share?.hash.slice(3).split(',') || [])].filter(Boolean)
    const frames = page.frames()
    const visibleText = await Promise.all(frames.map(frame => frame.locator('body').innerText()))
    expect(visibleText.some(text => sensitiveValues.some(value => text.includes(value))),
      'Screenshot page text must not contain capabilities or share fragments').toBe(false)
    expect(frames.some(frame => new URL(frame.url()).hash.startsWith('#b=')),
      'Share fragment must be cleared before capturing visual evidence').toBe(false)
    await mkdir(artifactDirectory, { recursive: true })
    await page.screenshot({ path: join(artifactDirectory, filename), fullPage: true })
  }

  const resetZoom = viewer.getByRole('button', { name: /Reset zoom to 100%/ })
  await viewer.getByRole('button', { name: 'Zoom out' }).click()
  await resetZoom.click()
  await expect(resetZoom).toHaveText('100%')
  await viewer.getByRole('button', { name: 'Zoom in' }).click()
  await resetZoom.click()
  await expect(resetZoom).toHaveText('100%')
  await viewer.getByRole('button', { name: 'Fit to board' }).click()
  expect(viewerToolCalls).toHaveLength(callsBeforeViewControls)

  const viewerCanvas = viewer.getByRole('img', { name: 'Quadratic equations rendered board' })
  expect(await countCanvasInk(viewerCanvas, '#c62828')).toBeGreaterThan(0)
  await viewerCanvas.click({ position: { x: 220, y: 180 } })
  await viewerCanvas.dblclick({ position: { x: 220, y: 180 } })
  await viewerCanvas.dragTo(viewerCanvas, {
    sourcePosition: { x: 220, y: 180 },
    targetPosition: { x: 250, y: 205 },
  })
  const initialCanvasFrame = await canvasFrameFingerprint(viewerCanvas)
  const readOnlyClient = new Client({ name: 'MathBoard read-only audit', version: '1.0.0' })
  try {
    await readOnlyClient.connect(new StreamableHTTPClientTransport(new URL(`${hostOrigin}/mcp`)))
    const observed = await readOnlyClient.callTool({ name: 'mathboard_observe', arguments: { ref: workingRef } })
    expect(observed.isError).toBeUndefined()
    expect(observed.structuredContent.objects).toHaveLength(7)
    expect(observed.structuredContent.version).toBe(versionBeforeViewControls)
  } finally {
    await readOnlyClient.close()
  }

  const viewerResponseMode = page.getByLabel('Viewer response (local test only)')
  await viewerResponseMode.selectOption('failed-refresh')
  await viewer.getByRole('button', { name: 'Refresh' }).click()
  await expect(viewer.getByRole('alert')).toContainText('last successfully rendered board is still displayed')
  expect(await canvasFrameFingerprint(viewerCanvas)).toBe(initialCanvasFrame)
  await viewerResponseMode.selectOption('invalid-plot')
  await viewer.getByRole('button', { name: 'Refresh' }).click()
  await expect(viewer.getByRole('alert')).toContainText('(unsupported_expression)')
  await expect(viewer.getByText('Formula: x^2-4=0')).toHaveCount(1)
  expect(await canvasFrameFingerprint(viewerCanvas)).toBe(initialCanvasFrame)
  await viewerResponseMode.selectOption('real')

  await page.getByRole('button', { name: 'Change equation through MCP' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'viewer stays on its displayed version' })).toBeVisible()
  await expect(viewer.getByText('Formula: x^2-4=0')).toHaveCount(1)
  expect(await canvasFrameFingerprint(viewerCanvas)).toBe(initialCanvasFrame)

  await viewer.getByRole('button', { name: 'Open in MathBoard' }).click()
  await expect(viewer.getByRole('alert')).toContainText('Refresh before publishing')
  await expect(viewer.getByRole('button', { name: 'Open in MathBoard' })).toBeEnabled()
  expect(publishInvocations).toBe(1)

  await viewer.getByRole('button', { name: 'Refresh' }).click()
  await expect(viewer.getByText('Formula: x^2=4')).toHaveCount(1)
  const boardBeforeAppearance = await observeWorkingBoard(workingRef)
  expect(boardBeforeAppearance.isError).toBeUndefined()
  expect(boardBeforeAppearance.structuredContent.version).not.toBe(versionBeforeViewControls)
  await captureVisualEvidence('quadratic-light-wide.png')
  const wideZoom = await viewer.getByText(/\d+%/).textContent()
  const viewCallsBeforeAppearance = viewerToolCalls.length
  const publicationsBeforeAppearance = publishInvocations

  await page.getByLabel('Theme').selectOption('dark')
  await expect(viewer.locator('main')).toHaveClass(/viewer--dark/)
  await expect(viewer.locator('main')).toHaveAttribute('data-theme', 'dark')
  expect(await countCanvasInk(viewerCanvas, BOARD_THEMES.dark.background)).toBeGreaterThan(0)
  expect(await countCanvasInk(viewerCanvas, BOARD_THEMES.dark.grid)).toBeGreaterThan(0)
  await captureVisualEvidence('quadratic-dark-wide.png')
  await expect(viewer.getByText(/\d+%/)).toHaveText(wideZoom)

  const pinnedThemeButton = viewer.getByRole('button', { name: /Theme: Dark/ })
  await pinnedThemeButton.click()
  await expect(viewer.locator('main')).toHaveClass(/viewer--chalkboard/)
  await expect(viewer.locator('main')).toHaveAttribute('data-theme', 'dark')
  expect(await countCanvasInk(viewerCanvas, BOARD_THEMES.chalkboard.background)).toBeGreaterThan(0)
  expect(await countCanvasInk(viewerCanvas, BOARD_THEMES.chalkboard.grid)).toBeGreaterThan(0)
  await captureVisualEvidence('quadratic-chalkboard-wide.png')
  await expect(viewer.getByText(/\d+%/)).toHaveText(wideZoom)

  await page.getByLabel('Theme').selectOption('light')
  await page.getByLabel('Display mode').selectOption('fullscreen')
  await expect(viewer.locator('main')).toHaveClass(/viewer--chalkboard/)
  await expect(viewer.locator('main')).toHaveClass(/viewer--fullscreen/)
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id || null)).toBe('viewer-shell')
  await page.evaluate(() => document.exitFullscreen())
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull()
  await expect(viewer.locator('main')).toHaveClass(/viewer--inline/)
  await expect(page.getByLabel('Display mode')).toHaveValue('inline')

  await page.setViewportSize({ width: 390, height: 844 })
  const compactHostWidth = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }))
  expect(compactHostWidth.scrollWidth <= compactHostWidth.clientWidth).toBe(true)
  await expect(viewer.getByRole('img', { name: 'Quadratic equations rendered board' })).toBeVisible()
  const [compactWordmarkBounds, compactActionsBounds] = await Promise.all([
    wordmark.boundingBox(),
    actions.boundingBox(),
  ])
  expect(compactActionsBounds.x).toBeCloseTo(compactWordmarkBounds.x, 0)
  expect(compactActionsBounds.y).toBeGreaterThan(compactWordmarkBounds.y)
  await expect(viewer.locator('main')).toHaveClass(/viewer--chalkboard/)
  await expect(viewer.getByRole('button', { name: 'Zoom in' })).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Fit to board' })).toBeVisible()
  await viewer.getByRole('button', { name: 'Zoom in' }).click()
  const zoomedLevel = await viewer.getByText(/\d+%/).textContent()
  await viewer.getByRole('button', { name: 'Fit to board' }).click()
  await expect(viewer.getByText(/\d+%/)).not.toHaveText(zoomedLevel)
  const fittedZoom = Number.parseInt((await viewer.getByText(/\d+%/).textContent()).replace('%', ''), 10)
  expect(fittedZoom).toBeGreaterThanOrEqual(60)
  await captureVisualEvidence('quadratic-chalkboard-compact.png')
  const compactZoom = await viewer.getByText(/\d+%/).textContent()

  await viewer.getByRole('button', { name: /Theme: Chalkboard/ }).click()
  await expect(viewer.locator('main')).toHaveClass(/viewer--light/)
  expect(await countCanvasInk(viewerCanvas, BOARD_THEMES.light.background)).toBeGreaterThan(0)
  expect(await countCanvasInk(viewerCanvas, BOARD_THEMES.light.grid)).toBeGreaterThan(0)
  await captureVisualEvidence('quadratic-light-compact.png')
  await expect(viewer.getByText(/\d+%/)).toHaveText(compactZoom)

  await viewer.getByRole('button', { name: /Theme: Light/ }).click()
  await expect(viewer.locator('main')).toHaveClass(/viewer--dark/)
  expect(await countCanvasInk(viewerCanvas, BOARD_THEMES.dark.background)).toBeGreaterThan(0)
  expect(await countCanvasInk(viewerCanvas, BOARD_THEMES.dark.grid)).toBeGreaterThan(0)
  await captureVisualEvidence('quadratic-dark-compact.png')
  await expect(viewer.getByText(/\d+%/)).toHaveText(compactZoom)

  const boardAfterAppearance = await observeWorkingBoard(workingRef)
  expect(boardAfterAppearance.isError).toBeUndefined()
  expect(boardAfterAppearance.structuredContent.version).toBe(boardBeforeAppearance.structuredContent.version)
  expect(boardAfterAppearance.structuredContent.objects).toEqual(boardBeforeAppearance.structuredContent.objects)
  const fixedFormula = boardAfterAppearance.structuredContent.objects
    .find(object => object.type === 'formula' && object.latex === 'x^2=4')
  expect(fixedFormula).toMatchObject({ fill: '#c62828', mathboardInkMode: 'fixed' })
  expect(viewerToolCalls).toHaveLength(viewCallsBeforeAppearance)
  expect(publishInvocations).toBe(publicationsBeforeAppearance)

  await page.setViewportSize({ width: 320, height: 740 })
  const compactViewerWidth = await viewer.locator('main').evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }))
  expect(compactViewerWidth.scrollWidth <= compactViewerWidth.clientWidth).toBe(true)
  const [narrowRootBounds, narrowWordmarkBounds, narrowActionsBounds, narrowOpenBounds] = await Promise.all([
    viewer.getByRole('main').boundingBox(),
    wordmark.boundingBox(),
    actions.boundingBox(),
    openAction.boundingBox(),
  ])
  expect(narrowActionsBounds.x).toBeCloseTo(narrowWordmarkBounds.x, 0)
  expect(narrowActionsBounds.x + narrowActionsBounds.width)
    .toBeLessThanOrEqual(narrowRootBounds.x + narrowRootBounds.width - 12)
  expect(narrowOpenBounds.x + narrowOpenBounds.width)
    .toBeLessThanOrEqual(narrowRootBounds.x + narrowRootBounds.width - 12)
  await expect(viewer.getByRole('button', { name: /Reset zoom to 100%/ })).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Fit to board' })).toBeVisible()

  await page.getByLabel('Block external navigation').check()
  await viewer.getByRole('button', { name: 'Open in MathBoard' }).click()
  await expect(viewer.getByRole('status')).toContainText('share is ready, but the host blocked opening it')
  await expect(viewer.getByRole('button', { name: 'Open editable copy' })).toBeVisible()
  expect(publishInvocations).toBe(2)

  await viewer.getByRole('button', { name: 'Refresh' }).click()
  await expect(viewer.getByText('Formula: x^2=4')).toHaveCount(1)
  await expect(viewer.locator('main')).toHaveClass(/viewer--dark/)
  await expect(viewer.getByRole('button', { name: 'Open editable copy' })).toBeVisible()
  expect(publishInvocations).toBe(2)

  await page.getByLabel('Block external navigation').uncheck()
  await page.setViewportSize({ width: 1280, height: 900 })
  await viewer.getByRole('button', { name: 'Open editable copy' }).click()
  await expect.poll(() => shareLink !== '').toBe(true)
  await expect(page.getByRole('button', { name: 'Formula' })).toBeVisible()
  expect(publishInvocations).toBe(2)

  const link = new URL(shareLink)
  const [, shareId, shareKey] = /^#b=([A-Za-z0-9_-]{22}),([A-Za-z0-9_-]{43})$/.exec(link.hash) || []
  expect(link.origin).toBe(hostOrigin)
  expect(shareId).toBeTruthy()
  expect(shareKey).toBeTruthy()
  const shareResponse = await fetch(`${hostOrigin}/api/shares/${shareId}`)
  expect(shareResponse.status).toBe(200)
  const remoteSnapshot = await decryptSharedBoard(new Uint8Array(await shareResponse.arrayBuffer()), shareKey)
  expect(remoteSnapshot.objects.find(object => object.latex === 'x^2=4')).toBeTruthy()

  await expect.poll(async () => {
    const records = await localBoardRecords(page)
    return records.some(record => record.title === 'Quadratic equations' && record.document?.objects?.length === 7)
  }).toBe(true)
  const imported = (await localBoardRecords(page)).find(record => record.title === 'Quadratic equations')
  const remoteIds = new Set(remoteSnapshot.objects.map(object => object.id))
  expect(imported.document.objects.every(object => !remoteIds.has(object.id))).toBe(true)
  const standaloneWordmark = await page.locator('.logo').evaluate(async logo => {
    await document.fonts.ready
    const style = getComputedStyle(logo)
    return {
      fontFamily: style.fontFamily,
      fontLoaded: document.fonts.check('24px Satisfy'),
      color: style.color,
      backgroundColor: style.backgroundColor,
      borderColor: style.borderColor,
      borderWidth: style.borderWidth,
      borderRadius: style.borderRadius,
    }
  })
  expect(standaloneWordmark.fontFamily).toContain('Satisfy')
  expect(standaloneWordmark).toMatchObject({
    fontLoaded: true,
    color: 'rgb(245, 245, 245)',
    backgroundColor: 'rgb(61, 61, 61)',
    borderColor: 'rgb(210, 180, 140)',
    borderWidth: '4px',
    borderRadius: '8px',
  })
  await expect(page.getByText('Loading board…')).toHaveCount(0)

  const formula = imported.document.objects.find(object => object.latex === 'x^2=4')
  expect(formula).toBeTruthy()
  await captureVisualEvidence('editable-copy-imported.png')
  const editorCanvas = page.locator('canvas.upper-canvas').first()
  const box = await editorCanvas.boundingBox()
  expect(box).toBeTruthy()
  await page.mouse.dblclick(
    box.x + formula.left + (formula.width || 40) / 2,
    box.y + formula.top + (formula.height || 40) / 2,
  )
  const formulaInput = page.getByLabel('LaTeX Formula:')
  await expect(formulaInput).toBeVisible()
  await formulaInput.fill('x^2-16=0')
  await page.getByRole('button', { name: 'Update', exact: true }).click()

  await expect.poll(async () => {
    const records = await localBoardRecords(page)
    const board = records.find(record => record.title === 'Quadratic equations')
    return board?.document?.objects?.find(object => object.type === 'formula' && object.id === formula.id)?.latex
  }).toBe('x^2-16=0')
  await page.reload()
  await expect.poll(async () => {
    const records = await localBoardRecords(page)
    const board = records.find(record => record.title === 'Quadratic equations')
    return board?.document?.objects?.find(object => object.type === 'formula' && object.id === formula.id)?.latex
  }).toBe('x^2-16=0')

  const auditClient = new Client({ name: 'MathBoard remote state audit', version: '1.0.0' })
  try {
    await auditClient.connect(new StreamableHTTPClientTransport(new URL(`${hostOrigin}/mcp`)))
    const observed = await auditClient.callTool({ name: 'mathboard_observe', arguments: { ref: workingRef } })
    expect(observed.isError).toBeUndefined()
    expect(observed.structuredContent.objects.find(object => object.latex === 'x^2=4')).toBeTruthy()
    expect(observed.structuredContent.objects.find(object => object.latex === 'x^2-16=0')).toBeUndefined()
  } finally {
    await auditClient.close()
  }

  const expectedStatelessGet = badResponses.filter(response => response.path === '/mcp'
    && response.method === 'GET' && response.status === 405)
  expect(expectedStatelessGet).toHaveLength(1)
  expect(badResponses.filter(response => !(response.path === '/mcp'
    && response.method === 'GET' && response.status === 405))).toEqual([])
  const chromium405Messages = consoleErrors.filter(message =>
    message === 'Failed to load resource: the server responded with a status of 405 (Method Not Allowed)')
  expect(chromium405Messages).toHaveLength(1)
  expect(consoleErrors.filter(message =>
    message !== 'Failed to load resource: the server responded with a status of 405 (Method Not Allowed)').length).toBe(0)
  await Promise.all(pendingConsoleCaptures)
  const sensitiveValues = [workingRef?.id, workingRef?.key, shareLink, new URL(shareLink).hash, shareId, shareKey].filter(Boolean)
  const leakedConsoleMessageCount = consoleMessages.filter(message =>
    sensitiveValues.some(value => message.includes(value))).length
  expect(leakedConsoleMessageCount).toBe(0)
  expect(pageErrors.length).toBe(0)
  expect(failedAssets.length).toBe(0)
})

test('uncertain share publication is checked before the viewer offers another write', async ({ page }) => {
  const calls = trackViewerCalls(page)
  let openedShare = false
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame() && new URL(frame.url()).hash.startsWith('#b=')) openedShare = true
  })
  const viewer = await openQuadraticViewer(page)

  await page.getByLabel('Block external navigation').check()
  await page.getByLabel('Viewer response (local test only)').selectOption('unknown-publish-result')
  await viewer.getByRole('button', { name: 'Open in MathBoard' }).click()
  await expect(viewer.getByRole('alert')).toContainText('outcome is unknown')
  await expect(viewer.getByRole('button', { name: 'Check publication' })).toBeVisible()
  expect(calls.filter(call => call.name === 'mathboard_publish_share')).toHaveLength(1)

  await viewer.getByRole('button', { name: 'Check publication' }).click()
  await expect(viewer.getByRole('status')).toContainText('share is ready, but the host blocked opening it')
  expect(calls.filter(call => call.name === 'mathboard_check_publication')).toHaveLength(1)
  expect(calls.filter(call => call.name === 'mathboard_publish_share')).toHaveLength(1)

  await page.getByLabel('Block external navigation').uncheck()
  await viewer.getByRole('button', { name: 'Open editable copy' }).click()
  await expect.poll(() => openedShare).toBe(true)
  expect(calls.filter(call => call.name === 'mathboard_publish_share')).toHaveLength(1)
})

test('a late publication result stays attached to its displayed board version', async ({ page }) => {
  const calls = trackViewerCalls(page)
  let openedShare = ''
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame() && new URL(frame.url()).hash.startsWith('#b=')) openedShare = frame.url()
  })
  const viewer = await openQuadraticViewer(page)

  await page.getByLabel('Block external navigation').check()
  await page.getByLabel('Viewer response (local test only)').selectOption('delay-publish-result')
  await viewer.getByRole('button', { name: 'Open in MathBoard' }).click()
  await expect(page.getByRole('button', { name: 'Release delayed publication result' })).toBeVisible()
  const initialPublishCalls = calls.filter(call => call.name === 'mathboard_publish_share')
  expect(initialPublishCalls).toHaveLength(1)
  const firstPublishCall = initialPublishCalls[0]
  expect(firstPublishCall.version).toBeTruthy()

  await page.getByRole('button', { name: 'Change equation through MCP' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Remote version' })).toBeVisible()
  await viewer.getByRole('button', { name: 'Refresh' }).click()
  await expect(viewer.getByText('Formula: x^2=4')).toHaveCount(1)

  await page.getByRole('button', { name: 'Release delayed publication result' }).click()
  await expect(viewer.getByRole('button', { name: 'Open in MathBoard' })).toBeVisible()
  await expect(viewer.getByRole('alert')).toContainText('earlier displayed version')
  expect(openedShare === '').toBe(true)

  await page.getByLabel('Block external navigation').uncheck()
  await viewer.getByRole('button', { name: 'Open in MathBoard' }).click()
  await expect.poll(() => openedShare !== '').toBe(true)
  const publishCalls = calls.filter(call => call.name === 'mathboard_publish_share')
  expect(publishCalls).toHaveLength(2)
  expect(publishCalls[1].version).toBeTruthy()
  expect(publishCalls[1].version).not.toBe(firstPublishCall.version)

  const link = new URL(openedShare)
  const [, shareId, shareKey] = /^#b=([A-Za-z0-9_-]{22}),([A-Za-z0-9_-]{43})$/.exec(link.hash) || []
  expect(Boolean(shareId && shareKey)).toBe(true)
  const response = await fetch(`${hostOrigin}/api/shares/${shareId}`)
  expect(response.status).toBe(200)
  const snapshot = await decryptSharedBoard(new Uint8Array(await response.arrayBuffer()), shareKey)
  expect(snapshot.objects.find(object => object.type === 'formula')?.latex).toBe('x^2=4')
})

test('a failed canvas render retains the last-good frame until retry', async ({ page }) => {
  const viewer = await openQuadraticViewer(page)
  const boardCanvas = viewer.getByRole('img', { name: 'Quadratic equations rendered board' })
  const frameA = await canvasFrameFingerprint(boardCanvas)

  await page.getByRole('button', { name: 'Change equation through MCP' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'viewer stays on its displayed version' })).toBeVisible()

  await boardCanvas.evaluate(canvas => {
    const realm = canvas.ownerDocument.defaultView
    const prototype = realm.CanvasRenderingContext2D.prototype
    const originalClearRect = prototype.clearRect
    prototype.clearRect = function (...args) {
      if (this.canvas === canvas) {
        prototype.clearRect = originalClearRect
        throw new Error('injected_canvas_render_failure')
      }
      return Reflect.apply(originalClearRect, this, args)
    }
  })

  await viewer.getByRole('button', { name: 'Refresh' }).click()
  await expect(viewer.getByRole('alert')).toContainText('last successfully rendered board is still displayed')
  await expect(viewer.getByText('Formula: x^2-4=0')).toHaveCount(1)
  await expect(viewer.getByText('Formula: x^2=4')).toHaveCount(0)
  expect(await canvasFrameFingerprint(boardCanvas)).toBe(frameA)

  await viewer.getByRole('button', { name: 'Refresh' }).click()
  await expect(viewer.getByText('Formula: x^2=4')).toHaveCount(1)
  expect(await canvasFrameFingerprint(boardCanvas)).not.toBe(frameA)
})

test('host cancellation ends the initial load and Refresh recovers through the real MCP endpoint', async ({ page }) => {
  await page.goto('/mcp/dev-host.html')
  await expect(page.getByRole('status').filter({ hasText: 'Connected to local MCP' })).toBeVisible()
  await page.getByLabel('Viewer response (local test only)').selectOption('cancel-initial-result')
  await page.getByRole('button', { name: 'Create quadratic board' }).click()

  const proxy = page.frameLocator('iframe[title="MathBoard MCP sandbox"]')
  const viewer = proxy.frameLocator('iframe[title="MathBoard board viewer"]')
  await expect(viewer.getByRole('alert')).toContainText('host cancelled loading this board')
  await expect(viewer.getByRole('button', { name: 'Open in MathBoard' })).toBeDisabled()
  await expect(viewer.getByRole('button', { name: 'Refresh' })).toBeEnabled()
  await viewer.getByRole('button', { name: 'Refresh' }).click()
  await expect(viewer.getByRole('img', { name: 'Quadratic equations rendered board' })).toBeVisible()
  await expect(viewer.getByText('Formula: x^2-4=0')).toHaveCount(1)
  await expect(viewer.getByRole('button', { name: 'Open in MathBoard' })).toBeEnabled()
})

test('replacing the local viewer tears down the old Vue view and keeps one publication handler', async ({ page }) => {
  let teardownCount = 0
  await page.exposeFunction('reportMathBoardViewerUnmount', () => { teardownCount += 1 })
  const calls = trackViewerCalls(page)
  await page.goto('/mcp/dev-host.html')
  await expect(page.getByRole('status').filter({ hasText: 'Connected to local MCP' })).toBeVisible()
  const createButton = page.getByRole('button', { name: 'Create quadratic board' })
  const proxy = page.frameLocator('iframe[title="MathBoard MCP sandbox"]')
  const viewer = proxy.frameLocator('iframe[title="MathBoard board viewer"]')

  await createButton.click()
  await expect(viewer.getByRole('img', { name: 'Quadratic equations rendered board' })).toBeVisible()
  await viewer.getByRole('main').evaluate(element => {
    const observer = new MutationObserver(() => {
      if (element.isConnected) return
      observer.disconnect()
      void window.reportMathBoardViewerUnmount()
    })
    observer.observe(element.parentNode, { childList: true })
  })
  await createButton.click()
  await expect.poll(() => teardownCount).toBe(1)
  await expect(page.getByRole('status').filter({ hasText: 'committed board is displayed' }))
    .toContainText('in the sandboxed viewer')
  await expect(viewer.getByText('Formula: x^2-4=0')).toHaveCount(1)

  await page.getByLabel('Block external navigation').check()
  await viewer.getByRole('button', { name: 'Open in MathBoard' }).click()
  await expect(viewer.getByRole('status')).toContainText('share is ready, but the host blocked opening it')
  await expect.poll(() => calls.filter(call => call.name === 'mathboard_publish_share').length).toBe(1)
})
