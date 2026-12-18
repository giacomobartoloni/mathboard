/*
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
*/

import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'
import { createEmptyBoardDocument } from '../src/board/persistence/schema.js'
import { executeDocumentCommand } from '../src/board/agent/document-commands.js'
import { BoardObjectPolicy } from '../src/board/BoardObjectPolicy.js'
import { materializeBoardDocument } from '../src/board/persistence/materializeBoardDocument.js'
import { BOARD_THEMES } from '../src/config/themes.js'

let component
let drawBoardComponent
let viteServer

before(async () => {
  viteServer = await createServer({
    configFile: false,
    root: process.cwd(),
    plugins: [vue()],
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: 'custom',
  })
  component = (await viteServer.ssrLoadModule('/agent/mcp-app/viewer/McpBoardViewer.vue')).default
  drawBoardComponent = (await viteServer.ssrLoadModule('/src/components/DrawBoard.vue')).default
})

after(async () => {
  await viteServer?.close()
})

function boardDocument(title) {
  return executeDocumentCommand(createEmptyBoardDocument(title), {
    method: 'create',
    params: { spec: { type: 'rect', left: 10, top: 20, width: 80, height: 40, fill: '#123456' } },
  }).document
}

function makeViewer() {
  const viewer = { ...component.data(), ...component.methods }
  const objects = []
  viewer.services = { boardObjectPolicy: new BoardObjectPolicy() }
  viewer.boardRef = { id: 'A'.repeat(22), key: 'B'.repeat(43) }
  viewer.canvas = {
    backgroundColor: '#ffffff',
    viewportTransform: [1, 0, 0, 1, 0, 0],
    add(...values) { objects.push(...values) },
    remove(...values) {
      values.forEach(value => {
        const index = objects.indexOf(value)
        if (index >= 0) objects.splice(index, 1)
      })
    },
    setViewportTransform(value) { this.viewportTransform = value },
    renderAll() {},
  }
  viewer.$nextTick = async () => {}
  viewer.preflightRender = async () => {}
  viewer.applyThemeToObjects = () => {}
  viewer.resizeCanvas = () => {}
  viewer.fitToBoard = () => {}
  return viewer
}

function setMeasuredLayout(viewer, { width, height, headerBottom, zoomTop, footerTop }) {
  const bounds = (top, bottom) => ({ left: 0, top, right: width, bottom, width, height: bottom - top })
  viewer.canvas.getWidth = () => width
  viewer.canvas.getHeight = () => height
  viewer.canvas.requestRenderAll = () => {}
  viewer.$refs = {
    viewport: { getBoundingClientRect: () => bounds(0, height) },
    header: { getBoundingClientRect: () => bounds(0, headerBottom) },
    zoomPanel: { $el: { getBoundingClientRect: () => bounds(zoomTop, height) } },
    footer: { getBoundingClientRect: () => bounds(footerTop, height) },
  }
  return { left: 0, top: headerBottom, right: width, bottom: Math.min(zoomTop, footerTop) }
}

function assertFittedObjectsInside(viewer, safeArea) {
  const bounds = viewer.objectBounds()
  const [scale, , , , translateX, translateY] = viewer.canvas.viewportTransform
  const fitted = {
    left: bounds.left * scale + translateX,
    top: bounds.top * scale + translateY,
    right: (bounds.left + bounds.width) * scale + translateX,
    bottom: (bounds.top + bounds.height) * scale + translateY,
  }
  const expectedZoom = Math.min(3,
    (safeArea.right - safeArea.left) / bounds.width,
    (safeArea.bottom - safeArea.top) / bounds.height)
  assert.ok(scale > 0, 'fit should keep a positive zoom')
  assert.ok(Math.abs(scale - expectedZoom) < 0.001, `zoom ${scale} should use the measured clear area (${expectedZoom})`)
  assert.ok(fitted.left >= safeArea.left - 1, `left ${fitted.left} should clear ${safeArea.left}`)
  assert.ok(fitted.top >= safeArea.top - 1, `top ${fitted.top} should clear ${safeArea.top}`)
  assert.ok(fitted.right <= safeArea.right + 1, `right ${fitted.right} should clear ${safeArea.right}`)
  assert.ok(fitted.bottom <= safeArea.bottom + 1, `bottom ${fitted.bottom} should clear ${safeArea.bottom}`)
}

function withGridDocument(callback) {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const patternCanvases = []
  globalThis.document = {
    createElement(tagName) {
      assert.equal(tagName, 'canvas')
      const operations = []
      const context = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 0,
        fillRect(...coordinates) { operations.push({ type: 'fill', color: this.fillStyle, coordinates }) },
        beginPath() { operations.push({ type: 'begin' }) },
        moveTo(...coordinates) { operations.push({ type: 'move', coordinates }) },
        lineTo(...coordinates) { operations.push({ type: 'line', coordinates }) },
        stroke() { operations.push({ type: 'stroke', color: this.strokeStyle, width: this.lineWidth }) },
      }
      const canvas = {
        width: 0,
        height: 0,
        operations,
        getContext: () => context,
      }
      patternCanvases.push(canvas)
      return canvas
    },
  }

  try {
    return callback(patternCanvases)
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else delete globalThis.document
  }
}

test('refresh preserves the viewport for both unchanged and changed revisions of the same board', async () => {
  const viewer = makeViewer()
  let fits = 0
  viewer.fitToBoard = () => { fits += 1 }
  const first = boardDocument('First revision')
  viewer.host = { app: { callServerTool: async () => ({ structuredContent: { document: first, version: 'R1' } }) } }

  await viewer.renderDocument(first, 'R1')
  const viewport = [2, 0, 0, 2, -60, 35]
  viewer.canvas.setViewportTransform(viewport)
  await viewer.refresh()
  viewer.host.app.callServerTool = async () => ({
    structuredContent: { document: boardDocument('Second revision'), version: 'R2' },
  })
  await viewer.refresh()

  assert.equal(viewer.displayedVersion, 'R2')
  assert.equal(viewer.title, 'Second revision')
  assert.deepEqual(viewer.canvas.viewportTransform, viewport)
  assert.equal(fits, 1)
})

test('board tool input keeps refresh unavailable until its first result arrives', () => {
  const viewer = makeViewer()
  viewer.boardRef = null
  viewer.loading = false

  component.methods.onToolInput.call(viewer, {
    detail: { arguments: { ref: { id: 'C'.repeat(22), key: 'D'.repeat(43) } } },
  })

  assert.equal(viewer.loading, true)
  assert.match(viewer.status, /Waiting for the host/)
  viewer.onToolCancelled()
})

test('viewer uses the native 40-unit themed grid as its canvas background', () => {
  withGridDocument(patternCanvases => {
    const viewer = makeViewer()
    for (const [themeName, theme] of Object.entries(BOARD_THEMES)) {
      viewer.themeName = themeName
      component.methods.applyThemeToObjects.call(viewer)

      const pattern = viewer.canvas.backgroundColor
      assert.equal(typeof pattern, 'object', `${themeName} should use a Fabric pattern`)
      assert.equal(pattern.repeat, 'repeat')
      assert.equal(pattern.source.width, 40)
      assert.equal(pattern.source.height, 40)
      assert.deepEqual(pattern.source.operations[0], {
        type: 'fill',
        color: theme.background,
        coordinates: [0, 0, 40, 40],
      })
      assert.equal(pattern.source.operations.filter(operation => operation.type === 'stroke').length, 2)
      assert.ok(pattern.source.operations
        .filter(operation => operation.type === 'stroke')
        .every(operation => operation.color === theme.grid && operation.width === 1))
    }
    assert.equal(patternCanvases.length, Object.keys(BOARD_THEMES).length)
  })
})

test('zoom reset restores 100 percent around the viewport center', () => {
  const viewer = makeViewer()
  viewer.zoom = 2
  viewer.translateX = 25
  viewer.translateY = -30
  viewer.canvas.getWidth = () => 400
  viewer.canvas.getHeight = () => 300
  viewer.canvas.requestRenderAll = () => {}

  component.methods.resetZoom?.call(viewer)

  assert.equal(viewer.zoom, 1)
  assert.deepEqual(viewer.canvas.viewportTransform, [1, 0, 0, 1, 112.5, 60])
})

test('theme changes retain the displayed version and viewport transform', () => {
  const viewer = makeViewer()
  viewer.themeName = 'light'
  viewer.zoom = 1.65
  viewer.translateX = -42
  viewer.translateY = 76
  viewer.displayedVersion = 'committed-version'
  viewer.canvas.viewportTransform = [1.65, 0, 0, 1.65, -42, 76]
  const viewportTransform = [...viewer.canvas.viewportTransform]

  viewer.setTheme('dark')

  assert.equal(viewer.themeName, 'dark')
  assert.equal(viewer.zoom, 1.65)
  assert.equal(viewer.translateX, -42)
  assert.equal(viewer.translateY, 76)
  assert.equal(viewer.displayedVersion, 'committed-version')
  assert.deepEqual(viewer.canvas.viewportTransform, viewportTransform)
})

test('fullscreen support follows available display modes from the host', () => {
  const viewer = makeViewer()

  assert.equal(viewer.fullscreenSupported, false)
  component.methods.applyHostContext.call(viewer, { availableDisplayModes: ['inline', 'fullscreen'] })
  assert.equal(viewer.fullscreenSupported, true)
  component.methods.applyHostContext.call(viewer, { displayMode: 'fullscreen' })
  assert.equal(viewer.fullscreenSupported, true)
  component.methods.applyHostContext.call(viewer, { availableDisplayModes: ['inline'] })
  assert.equal(viewer.fullscreenSupported, false)
})

test('fit measures visible overlays in short, narrow, wide, and fullscreen layouts', () => {
  const layouts = [
    { name: 'short embedded', width: 390, height: 300, headerBottom: 126, zoomTop: 244, footerTop: 218 },
    { name: 'short embedded with a tall board', width: 390, height: 300, headerBottom: 126, zoomTop: 244, footerTop: 218,
      objectBounds: { left: 0, top: 0, width: 200, height: 2000 } },
    { name: 'short embedded with the largest accepted board dimension', width: 390, height: 300,
      headerBottom: 126, zoomTop: 244, footerTop: 218, objectBounds: { left: 0, top: 0, width: 200, height: 100000 } },
    { name: 'short embedded with unusually tall measured text', width: 390, height: 300,
      headerBottom: 126, zoomTop: 244, footerTop: 218,
      objectBounds: { left: 0, top: 0, width: 200, height: 262273001 } },
    { name: 'narrow stacked header', width: 340, height: 450, headerBottom: 176, zoomTop: 394, footerTop: 360 },
    { name: 'wide', width: 1280, height: 800, headerBottom: 88, zoomTop: 744, footerTop: 720 },
    { name: 'fullscreen', width: 1440, height: 900, headerBottom: 100, zoomTop: 844, footerTop: 820 },
    { name: 'tall status message', width: 390, height: 500, headerBottom: 200, zoomTop: 444, footerTop: 410 },
  ]

  for (const layout of layouts) {
    const viewer = makeViewer()
    const objectBounds = layout.objectBounds || { left: -20, top: 12, width: 400, height: 500 }
    viewer.objects = [{ getBoundingRect: () => objectBounds }]
    const safeArea = setMeasuredLayout(viewer, layout)

    component.methods.fitToBoard.call(viewer)

    assert.ok(safeArea.bottom > safeArea.top, `${layout.name} should have a positive clear area`)
    assertFittedObjectsInside(viewer, safeArea)
  }
})

test('status changes do not reset the view and a new fit uses the resized header bounds', () => {
  const viewer = makeViewer()
  viewer.objects = [{ getBoundingRect: () => ({ left: 0, top: 0, width: 400, height: 500 }) }]
  const layout = { width: 390, height: 500, headerBottom: 126, zoomTop: 444, footerTop: 410 }
  const safeArea = setMeasuredLayout(viewer, layout)
  component.methods.fitToBoard.call(viewer)
  viewer.zoom = 1.7
  viewer.translateX = -34
  viewer.translateY = 62
  viewer.canvas.viewportTransform = [1.7, 0, 0, 1.7, -34, 62]
  const transform = [...viewer.canvas.viewportTransform]

  viewer.setStatus('A longer status message that wraps across multiple lines.', true)
  assert.deepEqual(viewer.canvas.viewportTransform, transform)

  layout.headerBottom = 190
  const resizedSafeArea = setMeasuredLayout(viewer, layout)
  component.methods.fitToBoard.call(viewer)
  assert.ok(resizedSafeArea.top > safeArea.top)
  assertFittedObjectsInside(viewer, resizedSafeArea)
})

test('viewer follows host theme until a local theme cycle pins the three-theme order', () => {
  const viewer = makeViewer()

  component.methods.applyHostContext.call(viewer, { theme: 'dark', displayMode: 'inline' })
  assert.equal(viewer.themeName, 'dark')
  assert.equal(viewer.themeMode, 'automatic')

  component.methods.cycleTheme?.call(viewer)
  assert.equal(viewer.themeName, 'chalkboard')
  assert.equal(viewer.themeMode, 'manual')

  component.methods.applyHostContext.call(viewer, { theme: 'light', displayMode: 'fullscreen' })
  assert.equal(viewer.themeName, 'chalkboard')
  assert.equal(viewer.displayMode, 'fullscreen')

  component.methods.cycleTheme.call(viewer)
  assert.equal(viewer.themeName, 'light')
  component.methods.cycleTheme.call(viewer)
  assert.equal(viewer.themeName, 'dark')
})

test('tool cancellation releases loading without replacing the committed frame', () => {
  const viewer = makeViewer()
  const objects = [{ id: 'existing-frame-object' }]
  viewer.loading = true
  viewer.objects = objects
  viewer.document = boardDocument('Revision two')
  viewer.displayedVersion = 'R2'

  component.methods.onToolCancelled.call(viewer, { detail: { reason: 'host cancelled' } })

  assert.equal(viewer.loading, false)
  assert.equal(viewer.displayedVersion, 'R2')
  assert.equal(viewer.document.title, 'Revision two')
  assert.equal(viewer.objects, objects)
})

test('a retained board frame cannot publish through a newly selected working-board capability', async () => {
  const viewer = makeViewer()
  const calls = []
  viewer.boardRef = { id: 'A'.repeat(22), key: 'B'.repeat(43) }
  viewer.displayedVersion = 'version-from-board-a'
  viewer.host = { app: { callServerTool: async request => {
    calls.push(request)
    return { isError: true, structuredContent: { error: { code: 'stale_version' } } }
  } } }

  component.methods.onToolInput.call(viewer, {
    detail: { arguments: { ref: { id: 'C'.repeat(22), key: 'D'.repeat(43) } } },
  })
  component.methods.onToolCancelled.call(viewer)
  await component.methods.openEditableCopy.call(viewer)

  assert.equal(viewer.displayedVersion, 'version-from-board-a')
  assert.equal(calls.length, 0)
})

function startHostRecovery(t, viewer) {
  const read = t.mock.method(viewer, 'readLatestDocument')
  t.mock.timers.tick(2000)
  return read.mock.calls[0].result
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

async function withFullscreenDocument(fakeDocument, callback) {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  globalThis.document = fakeDocument
  try {
    await callback()
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument)
    else delete globalThis.document
  }
}

test('failed replacement and failed rollback block publication and links until a successful render', async () => {
  const viewer = makeViewer()
  const calls = []
  const links = []
  const previousDocument = boardDocument('Revision one')
  const replacementDocument = boardDocument('Revision two')
  const previousObjects = [{ id: 'last-good-frame' }]
  viewer.document = previousDocument
  viewer.objects = previousObjects
  viewer.hasBoard = true
  viewer.canvas.add(...previousObjects)
  viewer.displayedVersion = 'R1'
  viewer.displayedBoardId = viewer.boardRef.id
  viewer.displayedFrameValid = true
  viewer.publication = { status: 'ready', version: 'R1', url: 'https://mathboard.test/#cached' }
  viewer.host = {
    events: new EventTarget(),
    app: {
      async callServerTool(request) {
        calls.push(request)
        return { structuredContent: { shareUrl: 'https://mathboard.test/#recovered' } }
      },
      async openLink(request) { links.push(request) },
    },
  }
  let renderCount = 0
  viewer.canvas.renderAll = () => {
    renderCount += 1
    if (renderCount <= 2) throw new Error('injected_render_failure')
  }

  await component.methods.renderDocument.call(viewer, replacementDocument, 'R2')

  assert.equal(viewer.document.title, 'Revision one')
  assert.equal(viewer.displayedVersion, 'R1')
  assert.equal(component.methods.canPublishDisplayedVersion.call(viewer), false)
  await component.methods.openEditableCopy.call(viewer)
  await component.methods.openPublishedShare.call(viewer, 'R1', viewer.capabilityGeneration)
  assert.deepEqual(calls, [])
  assert.deepEqual(links, [])

  viewer.preflightRender = async () => { throw new Error('injected_preflight_failure') }
  await component.methods.renderDocument.call(viewer, boardDocument('Retry after failure'), 'R3')
  assert.match(viewer.status, /valid canvas frame is unavailable/)
  assert.doesNotMatch(viewer.status, /still displayed/)

  viewer.preflightRender = async () => {}
  await component.methods.renderDocument.call(viewer, replacementDocument, 'R2')
  assert.equal(component.methods.canPublishDisplayedVersion.call(viewer), true)
  assert.equal(viewer.displayedVersion, 'R2')
  await component.methods.openEditableCopy.call(viewer)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'mathboard_publish_share')
  assert.equal(links.length, 1)
})

test('native fullscreen remains active when the host rejects and follows external host changes', async () => {
  const viewer = makeViewer()
  const root = { requestFullscreen: async () => { fakeDocument.fullscreenElement = root } }
  const fakeDocument = {
    fullscreenEnabled: true,
    fullscreenElement: null,
    async exitFullscreen() { this.fullscreenElement = null },
    removeEventListener() {},
  }
  viewer.$el = root
  viewer.fullscreenSupported = true
  viewer.host = { requestDisplayMode: async () => { throw new Error('host_rejected') } }

  await withFullscreenDocument(fakeDocument, async () => {
    await component.methods.toggleFullscreen.call(viewer)
    assert.equal(viewer.displayMode, 'fullscreen')
    assert.equal(viewer.nativeFullscreen, true)

    fakeDocument.fullscreenElement = null
    await component.methods.onFullscreenChange.call(viewer)
    assert.equal(viewer.displayMode, 'inline')
    assert.equal(viewer.nativeFullscreen, false)

    component.methods.applyHostContext.call(viewer, { displayMode: 'fullscreen' })
    assert.equal(viewer.displayMode, 'fullscreen')
    assert.equal(viewer.nativeFullscreen, false)
    component.methods.applyHostContext.call(viewer, { displayMode: 'inline' })
    assert.equal(viewer.displayMode, 'inline')
  })
})

test('host fullscreen works when browser fullscreen permission is unavailable', async () => {
  const viewer = makeViewer()
  const calls = []
  const root = { requestFullscreen: async () => assert.fail('native fullscreen must not be requested') }
  viewer.$el = root
  viewer.fullscreenSupported = true
  viewer.host = { requestDisplayMode: async mode => {
    calls.push(mode)
    return { mode }
  } }

  await withFullscreenDocument({ fullscreenEnabled: false, fullscreenElement: null }, async () => {
    await component.methods.toggleFullscreen.call(viewer)
  })

  assert.deepEqual(calls, ['fullscreen'])
  assert.equal(viewer.displayMode, 'fullscreen')
  assert.equal(viewer.nativeFullscreen, false)
})

test('host rejection of an inline request does not report that fullscreen stayed inline', async () => {
  const viewer = makeViewer()
  const calls = []
  viewer.fullscreenSupported = true
  viewer.hostDisplayMode = 'fullscreen'
  viewer.displayMode = 'fullscreen'
  viewer.host = { requestDisplayMode: async mode => {
    calls.push(mode)
    return { mode: 'fullscreen' }
  } }

  await withFullscreenDocument({ fullscreenEnabled: false, fullscreenElement: null }, async () => {
    await component.methods.toggleFullscreen.call(viewer)
  })

  assert.deepEqual(calls, ['inline'])
  assert.equal(viewer.displayMode, 'fullscreen')
  assert.match(viewer.status, /requested display mode/)
  assert.doesNotMatch(viewer.status, /kept the viewer inline/)
})

test('zoom controls continue smoothly from a small fit scale', () => {
  const viewer = makeViewer()
  viewer.canvas.getWidth = () => 390
  viewer.canvas.getHeight = () => 300
  viewer.canvas.requestRenderAll = () => {}
  viewer.zoom = 0.00000038

  component.methods.zoomBy.call(viewer, 1 / 1.2)
  const zoomedOut = viewer.zoom
  component.methods.zoomBy.call(viewer, 1.2)

  assert.ok(zoomedOut < 0.00000038)
  assert.ok(viewer.zoom > zoomedOut)
})

test('external native fullscreen exit asks the host to leave a viewer-synchronized fullscreen mode', async () => {
  const viewer = makeViewer()
  const modes = []
  viewer.$el = {}
  viewer.nativeFullscreen = true
  viewer.hostDisplayMode = 'fullscreen'
  viewer.viewerRequestedHostFullscreen = true
  viewer.host = { requestDisplayMode: async mode => {
    modes.push(mode)
    return { mode }
  } }

  await withFullscreenDocument({ fullscreenElement: null }, async () => {
    await component.methods.onFullscreenChange.call(viewer)
  })

  assert.deepEqual(modes, ['inline'])
  assert.equal(viewer.displayMode, 'inline')
  assert.equal(viewer.hostDisplayMode, 'inline')
})

test('external exit before the host fullscreen acknowledgement sends a newer inline request', async () => {
  const viewer = makeViewer()
  const acknowledgement = deferred()
  const modes = []
  const fakeDocument = {
    fullscreenEnabled: true,
    fullscreenElement: null,
  }
  const root = { requestFullscreen: async () => { fakeDocument.fullscreenElement = root } }
  viewer.$el = root
  viewer.fullscreenSupported = true
  viewer.host = { requestDisplayMode: mode => {
    modes.push(mode)
    return mode === 'fullscreen' ? acknowledgement.promise : Promise.resolve({ mode })
  } }

  await withFullscreenDocument(fakeDocument, async () => {
    const request = component.methods.toggleFullscreen.call(viewer)
    await Promise.resolve()
    assert.deepEqual(modes, ['fullscreen'])

    fakeDocument.fullscreenElement = null
    await component.methods.onFullscreenChange.call(viewer)
    acknowledgement.resolve({ mode: 'fullscreen' })
    await request
  })

  assert.deepEqual(modes, ['fullscreen', 'inline'])
  assert.equal(viewer.nativeFullscreen, false)
  assert.equal(viewer.hostDisplayMode, 'inline')
  assert.equal(viewer.displayMode, 'inline')
})

test('teardown during a native fullscreen request prevents a later host request', async () => {
  const viewer = makeViewer()
  const nativeRequest = deferred()
  const hostCalls = []
  const root = { requestFullscreen: () => nativeRequest.promise }
  viewer.$el = root
  viewer.fullscreenSupported = true
  viewer.host = {
    events: new EventTarget(),
    requestDisplayMode: async mode => { hostCalls.push(mode); return { mode } },
  }
  viewer.canvas.cancelRequestedRender = () => {}
  viewer.canvas.dispose = async () => {}

  await withFullscreenDocument({
    fullscreenEnabled: true,
    fullscreenElement: null,
    removeEventListener() {},
  }, async () => {
    const pending = component.methods.toggleFullscreen.call(viewer)
    await component.methods.dispose.call(viewer)
    nativeRequest.resolve()
    await pending
  })

  assert.deepEqual(hostCalls, [])
  assert.equal(viewer.destroyed, true)
})

for (const state of ['newer render', 'component destruction']) {
  test(`preflight rejection disposes materialized objects after ${state}`, async t => {
    const viewer = makeViewer()
    t.after(() => viewer.clearLoadingDeadline())
    const preflightStarted = deferred()
    const failPreflight = deferred()
    let disposeCount = 0
    viewer.preflightRender = objects => {
      objects.forEach(object => {
        const dispose = object.dispose.bind(object)
        object.dispose = () => {
          disposeCount += 1
          return dispose()
        }
      })
      preflightStarted.resolve()
      return failPreflight.promise
    }

    const pending = component.methods.renderDocument.call(viewer, boardDocument('Revision one'), 'R1')
    await preflightStarted.promise
    if (state === 'component destruction') {
      viewer.host = { events: new EventTarget() }
      viewer.canvas.cancelRequestedRender = () => {}
      viewer.canvas.dispose = async () => {}
      await viewer.dispose()
    } else {
      viewer.invalidateRender()
    }
    failPreflight.reject(new Error('stale_preflight_failure'))
    await pending

    assert.equal(disposeCount, 1)
    assert.equal(viewer.loadingDeadlineTimer, null)
  })
}

test('a late refresh response cannot replace a newer host-delivered board result', async () => {
  const viewer = makeViewer()
  const refreshResponse = deferred()
  viewer.host = { app: { callServerTool: () => refreshResponse.promise } }

  const pendingRefresh = component.methods.refresh.call(viewer)
  await component.methods.onToolResult.call(viewer, {
    detail: { structuredContent: { document: boardDocument('Revision two'), version: 'R2' } },
  })
  refreshResponse.resolve({
    structuredContent: { document: boardDocument('Revision one'), version: 'R1' },
  })
  await pendingRefresh

  assert.equal(viewer.displayedVersion, 'R2')
  assert.equal(viewer.document.title, 'Revision two')
  assert.equal(viewer.displayedBoardId, 'A'.repeat(22))
})

test('viewer theme changes preserve an AUTO rectangle with an explicitly absent stroke', async () => {
  const created = executeDocumentCommand(createEmptyBoardDocument('No-paint board'), {
    method: 'create',
    params: { spec: { type: 'rect', width: 80, height: 40, stroke: '#000000', strokeWidth: 3 } },
  }).document
  const document = executeDocumentCommand(created, {
    method: 'update',
    params: { id: created.objects[0].id, patch: { stroke: null, mathboardInkMode: 'auto' } },
  }).document
  const { objects: viewerObjects } = await materializeBoardDocument(document, { buildFormula: async () => null })
  const { objects: editorObjects } = await materializeBoardDocument(document, { buildFormula: async () => null })
  const viewer = makeViewer()
  viewer.themeName = 'dark'
  viewer.services.formulaRenderer = { syncInk() {} }
  const canvas = { backgroundColor: '', renderAll() {} }
  withGridDocument(() => component.methods.applyThemeToObjects.call(viewer, canvas, viewerObjects))

  drawBoardComponent.methods._syncObjectAutoInk.call({
    _boardObjectPolicy: new BoardObjectPolicy(),
    _formulaRenderer: { syncInk() {} },
  }, editorObjects[0], BOARD_THEMES.dark)

  assert.equal(editorObjects[0].stroke, null)
  assert.equal(viewerObjects[0].stroke, editorObjects[0].stroke)
})

test('viewer and editor recolor formulas only when their semantic ink mode is AUTO', () => {
  const viewer = makeViewer()
  viewer.themeName = 'dark'
  viewer.services.formulaRenderer = { syncInk() {} }
  const canvas = { backgroundColor: '', renderAll() {} }
  const viewerSync = []
  const editorSync = []
  viewer.services.formulaRenderer.syncInk = formula => viewerSync.push(formula.mathboardInkMode)
  const drawBoard = {
    _boardObjectPolicy: new BoardObjectPolicy(),
    _formulaRenderer: { syncInk: formula => editorSync.push(formula.mathboardInkMode) },
  }
  const formula = { objectKind: 'formula', latex: 'x=2' }
  const syncBoth = () => {
    component.methods.applyThemeToObjects.call(viewer, canvas, [formula])
    drawBoardComponent.methods._syncObjectAutoInk.call(drawBoard, formula, BOARD_THEMES.dark)
  }

  withGridDocument(() => {
    syncBoth()
    assert.deepEqual(viewerSync, [])
    assert.deepEqual(editorSync, [])
    formula.mathboardInkMode = 'auto'
    syncBoth()
    assert.deepEqual(viewerSync, ['auto'])
    assert.deepEqual(editorSync, ['auto'])
    formula.mathboardInkMode = 'fixed'
    syncBoth()
    assert.deepEqual(viewerSync, ['auto'])
    assert.deepEqual(editorSync, ['auto'])
  })
})


function publicationViewer() {
  const viewer = makeViewer()
  viewer.displayedBoardId = viewer.boardRef.id
  viewer.displayedVersion = 'R1'
  viewer.displayedFrameValid = true
  viewer.host = { events: new EventTarget(), app: {} }
  viewer.canvas.cancelRequestedRender = () => {}
  viewer.canvas.dispose = async () => {}
  return viewer
}

function unknownPublication(viewer, version = 'R1') {
  return {
    isError: true,
    structuredContent: {
      error: {
        code: 'unknown_execution_outcome',
        recovery: {
          sourceBoardId: viewer.boardRef.id,
          expectedVersion: version,
          publication: { id: 'S'.repeat(22), key: 'K'.repeat(43) },
        },
      },
    },
  }
}

for (const outcome of ['success', 'unknown', 'rejection']) {
  test(`late publication ${outcome} cannot affect a replacement capability or release its busy state`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const viewer = publicationViewer()
    const oldRef = { ...viewer.boardRef }
    const first = deferred()
    const second = deferred()
    const calls = []
    const links = []
    const unknown = unknownPublication(viewer)
    viewer.host.app.callServerTool = request => {
      if (request.name === 'mathboard_get_document') {
        return Promise.resolve({ structuredContent: { document: boardDocument('Current'), version: 'R1' } })
      }
      calls.push(request)
      return calls.length === 1 ? first.promise : second.promise
    }
    viewer.host.app.openLink = async request => { links.push(request) }

    const old = viewer.openEditableCopy()
    // Include a same-ID key change and an A -> B -> A transition.
    viewer.onToolInput({ detail: { arguments: { ref: { ...oldRef, key: 'C'.repeat(43) } } } })
    viewer.onToolInput({ detail: { arguments: { ref: oldRef } } })
    await startHostRecovery(t, viewer)
    const current = viewer.openEditableCopy()
    const currentStatus = viewer.status
    assert.equal(calls.length, 2)
    if (outcome === 'success') first.resolve({ structuredContent: { shareUrl: 'https://mathboard.test/#old' } })
    else if (outcome === 'unknown') first.resolve(unknown)
    else first.reject(new Error('late transport failure'))
    await old

    assert.equal(viewer.publishing, true)
    assert.equal(viewer.status, currentStatus)
    assert.deepEqual(viewer.publication, { status: 'idle' })
    assert.deepEqual(links, [])
    second.resolve({ isError: true, structuredContent: { error: { code: 'stale_version' } } })
    await current
    assert.equal(viewer.publishing, false)
  })
}

test('same-capability refresh retains uncertain publication recovery without opening the earlier version', async () => {
  const viewer = publicationViewer()
  const response = deferred()
  const unknown = unknownPublication(viewer)
  const calls = []
  const links = []
  viewer.host.app.callServerTool = request => {
    calls.push(request)
    return request.name === 'mathboard_publish_share'
      ? response.promise
      : Promise.resolve({ structuredContent: { published: true, shareUrl: 'https://mathboard.test/#old' } })
  }
  viewer.host.app.openLink = async request => { links.push(request) }

  const pending = viewer.openEditableCopy()
  await viewer.onToolResult({ detail: { structuredContent: { document: boardDocument('New revision'), version: 'R2' } } })
  response.resolve(unknown)
  await pending
  assert.equal(viewer.publication.status, 'unknown')
  assert.equal(viewer.publication.recovery.expectedVersion, 'R1')

  await viewer.openEditableCopy()
  assert.equal(calls[1].name, 'mathboard_check_publication')
  assert.equal(calls[1].arguments.expectedVersion, 'R1')
  assert.deepEqual(viewer.publication, { status: 'idle' })
  assert.match(viewer.status, /earlier displayed version/)
  assert.deepEqual(links, [])
})

test('late readback cannot restore a link or clear replacement publication state', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const viewer = publicationViewer()
  const response = deferred()
  viewer.publication = { status: 'unknown', recovery: unknownPublication(viewer).structuredContent.error.recovery }
  viewer.host.app.callServerTool = ({ name }) => name === 'mathboard_get_document'
    ? Promise.resolve({ structuredContent: { document: boardDocument('Replacement'), version: 'R1' } })
    : response.promise
  const links = []
  viewer.host.app.openLink = async request => { links.push(request) }
  const pending = viewer.openEditableCopy()
  viewer.onToolInput({ detail: { arguments: { ref: { id: 'C'.repeat(22), key: 'D'.repeat(43) } } } })
  await startHostRecovery(t, viewer)
  viewer.publication = { status: 'unknown', recovery: unknownPublication(viewer).structuredContent.error.recovery }
  const recovery = viewer.publication.recovery
  const status = viewer.status
  response.resolve({ structuredContent: { published: true, shareUrl: 'https://mathboard.test/#old' } })
  await pending

  assert.equal(viewer.publication.status, 'unknown')
  assert.equal(viewer.publication.recovery, recovery)
  assert.equal(viewer.status, status)
  assert.deepEqual(links, [])
})

test('publication and cached-link retry hold the busy state until openLink settles', async () => {
  const viewer = publicationViewer()
  const link = deferred()
  const retryLink = deferred()
  let publishCount = 0
  let openCount = 0
  viewer.host.app.callServerTool = async () => {
    publishCount += 1
    return { structuredContent: { shareUrl: 'https://mathboard.test/#share' } }
  }
  viewer.host.app.openLink = () => ++openCount === 1 ? link.promise : retryLink.promise

  const pending = viewer.openEditableCopy()
  await Promise.resolve()
  assert.equal(openCount, 1)
  assert.equal(viewer.publishing, true)
  await viewer.openEditableCopy()
  assert.equal(openCount, 1)
  link.resolve({ isError: true })
  await pending
  assert.equal(viewer.publishing, false)

  const retry = viewer.openEditableCopy()
  await viewer.openEditableCopy()
  assert.equal(viewer.publishing, true)
  assert.equal(publishCount, 1)
  assert.equal(openCount, 2)
  await viewer.onToolResult({ detail: { structuredContent: { document: boardDocument('New revision'), version: 'R2' } } })
  const status = viewer.status
  retryLink.resolve({})
  await retry
  assert.equal(viewer.status, status)
  assert.equal(viewer.publishing, false)
})

test('host rejection keeps the copy fallback after a concurrent same-version refresh', async () => {
  const viewer = publicationViewer()
  const link = deferred()
  const refresh = deferred()
  viewer.host.app.callServerTool = ({ name }) => name === 'mathboard_publish_share'
    ? Promise.resolve({ structuredContent: { shareUrl: 'https://mathboard.test/#share' } })
    : refresh.promise
  viewer.host.app.openLink = () => link.promise

  const opening = viewer.openEditableCopy()
  await Promise.resolve()
  const refreshing = viewer.refresh()
  link.resolve({ isError: true })
  await opening
  assert.match(viewer.status, /Refreshing/)
  refresh.resolve({ structuredContent: { document: boardDocument('Revision one'), version: 'R1' } })
  await refreshing

  assert.equal(viewer.canCopyPublishedLink(), true)
})

test('a publication resolving during refresh is retained for retry but does not open while loading', async () => {
  const viewer = publicationViewer()
  const response = deferred()
  const links = []
  viewer.host.app.callServerTool = () => response.promise
  viewer.host.app.openLink = async request => { links.push(request) }
  const pending = viewer.openEditableCopy()
  viewer.loading = true
  response.resolve({ structuredContent: { shareUrl: 'https://mathboard.test/#share' } })
  await pending
  assert.equal(viewer.publication.version, 'R1')
  assert.deepEqual(links, [])
  viewer.loading = false
  await viewer.openEditableCopy()
  assert.equal(links.length, 1)
})

test('viewer disposal invalidates publication, aborts the active render and disposes resources once', async () => {
  const viewer = publicationViewer()
  const response = deferred()
  viewer.host.app.callServerTool = () => response.promise
  const pending = viewer.openEditableCopy()
  const controller = new AbortController()
  viewer.renderAbortController = controller
  let disconnected = 0
  let disposed = 0
  let renderCancelled = false
  viewer.resizeObserver = { disconnect() { disconnected += 1 } }
  viewer.canvas.cancelRequestedRender = () => { renderCancelled = true }
  viewer.canvas.dispose = async () => {
    assert.equal(renderCancelled, true)
    disposed += 1
  }
  const status = viewer.status
  await viewer.dispose()
  await viewer.dispose()
  response.reject(new Error('transport closed'))
  await pending

  assert.equal(viewer.destroyed, true)
  assert.equal(controller.signal.aborted, true)
  assert.equal(viewer.canvas, null)
  assert.equal(viewer.status, status)
  assert.equal(viewer.publication.status, 'idle')
  assert.equal(disconnected, 1)
  assert.equal(disposed, 1)
})


test('missing host result triggers one recovery read and ignores a late notification', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const viewer = makeViewer()
  const response = deferred()
  const requests = []
  viewer.host = { app: { callServerTool: request => { requests.push(request); return response.promise } } }
  viewer.onToolInput({ detail: { arguments: { ref: viewer.boardRef } } })
  t.mock.timers.tick(1999)
  assert.equal(requests.length, 0)
  t.mock.timers.tick(1)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].name, 'mathboard_get_document')
  assert.deepEqual(requests[0].arguments.ref, viewer.boardRef)
  assert.match(viewer.status, /Recovering/)
  await viewer.onToolResult({ detail: {
    structuredContent: { document: boardDocument('Late'), version: 'R1' },
  } })
  assert.equal(viewer.displayedVersion, '')
  // Await the recovery render via the existing component method.
  const rendered = deferred()
  const render = viewer.renderDocument
  viewer.renderDocument = async (...args) => { await render.call(viewer, ...args); rendered.resolve() }
  response.resolve({ structuredContent: { document: boardDocument('Recovered'), version: 'R2' } })
  await rendered.promise
  viewer.onToolCancelled()
  t.mock.timers.tick(60000)
  assert.equal(requests.length, 1)
  assert.equal(viewer.title, 'Recovered')
  assert.equal(viewer.displayedVersion, 'R2')
  assert.equal(viewer.loading, false)
  viewer.host.app.callServerTool = async () => ({
    structuredContent: { document: boardDocument('Next'), version: 'R3' },
  })
  viewer.onToolInput({ detail: { arguments: { ref: viewer.boardRef } } })
  await startHostRecovery(t, viewer)
  assert.equal(viewer.displayedVersion, 'R3')
  assert.equal(viewer.loadingDeadlineTimer, null)
})

test('stalled automatic recovery times out and allows a manual refresh', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const viewer = makeViewer()
  const response = deferred()
  viewer.host = { app: { callServerTool: () => response.promise } }
  viewer.onToolInput({ detail: { arguments: { ref: viewer.boardRef } } })
  t.mock.timers.tick(2000)
  t.mock.timers.tick(20000)
  assert.equal(viewer.loading, false)
  assert.match(viewer.status, /automatic board recovery did not respond/)
  viewer.host.app.callServerTool = async () => ({
    structuredContent: { document: boardDocument('Manual retry'), version: 'R2' },
  })
  await viewer.refresh()
  response.resolve({ structuredContent: { document: boardDocument('Obsolete'), version: 'R1' } })
  await Promise.resolve()
  assert.equal(viewer.displayedVersion, 'R2')
  assert.equal(viewer.loadingDeadlineTimer, null)
})

test('new tool input supersedes a pending automatic recovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const viewer = makeViewer()
  const response = deferred()
  const replacement = deferred()
  const replacementRef = { id: 'C'.repeat(22), key: 'D'.repeat(43) }
  viewer.host = { app: { callServerTool: ({ arguments: { ref } }) =>
    ref.id === replacementRef.id ? replacement.promise : response.promise,
  } }
  viewer.onToolInput({ detail: { arguments: { ref: viewer.boardRef } } })
  t.mock.timers.tick(2000)
  viewer.onToolInput({ detail: { arguments: { ref: replacementRef } } })
  await viewer.onToolResult({ detail: {
    structuredContent: { document: boardDocument('Late host result'), version: 'R1' },
  } })
  assert.equal(viewer.canPublishDisplayedVersion(), false)
  const loading = startHostRecovery(t, viewer)
  response.resolve({ structuredContent: { document: boardDocument('Obsolete'), version: 'R1' } })
  replacement.resolve({ structuredContent: { document: boardDocument('Replacement'), version: 'R2' } })
  await loading
  assert.equal(viewer.title, 'Replacement')
  assert.equal(viewer.displayedBoardId, replacementRef.id)
  assert.equal(viewer.displayedVersion, 'R2')
  assert.equal(viewer.canPublishDisplayedVersion(), true)
  assert.equal(viewer.loadingDeadlineTimer, null)
})

test('host cancellation before fallback prevents any recovery read', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const viewer = makeViewer()
  let reads = 0
  viewer.host = { app: { callServerTool: () => { reads++; return Promise.resolve({}) } } }
  viewer.onToolInput({ detail: { arguments: { ref: viewer.boardRef } } })
  viewer.onToolCancelled()
  t.mock.timers.tick(60000)
  assert.equal(reads, 0)
  assert.equal(viewer.loading, false)
})

test('stalled refresh releases loading and cannot overwrite a successful retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const viewer = makeViewer()
  const response = deferred()
  viewer.host = { app: { callServerTool: () => response.promise } }
  const pending = viewer.refresh()
  t.mock.timers.tick(20000)
  assert.equal(viewer.loading, false)
  assert.match(viewer.status, /refresh did not respond/)
  viewer.host.app.callServerTool = async () => ({
    structuredContent: { document: boardDocument('Retry'), version: 'R2' },
  })
  await viewer.refresh()
  response.resolve({ structuredContent: { document: boardDocument('Late'), version: 'R1' } })
  await pending
  assert.equal(viewer.displayedVersion, 'R2')
  assert.equal(viewer.loadingDeadlineTimer, null)
})

test('stalled dependency preparation aborts the obsolete generation and permits recovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const viewer = makeViewer()
  const preparation = deferred()
  let signal
  viewer.prepareRenderDependencies = (_, currentSignal) => {
    signal = currentSignal
    return preparation.promise
  }
  const pending = viewer.renderDocument(boardDocument('Stalled'), 'R1')
  assert.match(viewer.status, /Loading rendering dependencies/)
  t.mock.timers.tick(30000)
  assert.equal(viewer.loading, false)
  assert.equal(signal.aborted, true)
  assert.match(viewer.status, /timed out \(dependencies\)/)
  viewer.prepareRenderDependencies = async () => null
  viewer.host = { app: { callServerTool: async () => ({
    structuredContent: { document: boardDocument('Recovered'), version: 'R2' },
  }) } }
  await viewer.refresh()
  preparation.resolve(null)
  await pending
  assert.equal(viewer.displayedVersion, 'R2')
  assert.equal(viewer.title, 'Recovered')
  assert.equal(viewer.loadingDeadlineTimer, null)
})

test('successful rendering clears the watchdog and cannot be expired later', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const viewer = makeViewer()
  let reads = 0
  viewer.host = { app: { callServerTool: () => { reads++; return Promise.resolve({}) } } }
  viewer.onToolInput({ detail: { arguments: { ref: viewer.boardRef } } })
  await viewer.onToolResult({ detail: {
    structuredContent: { document: boardDocument('Ready'), version: 'R1' },
  } })
  const status = viewer.status
  t.mock.timers.tick(60000)
  assert.equal(viewer.loading, false)
  assert.equal(viewer.status, status)
  assert.equal(viewer.displayedVersion, 'R1')
  assert.equal(viewer.loadingDeadlineTimer, null)
  assert.equal(reads, 0)
})

function gestureViewer() {
  const viewer = makeViewer()
  viewer.hasBoard = true
  setMeasuredLayout(viewer, { width: 400, height: 300, headerBottom: 0, zoomTop: 300, footerTop: 300 })
  const classes = new Set()
  const captured = []
  const target = {
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 150 }),
    setPointerCapture: id => captured.push(id),
    classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
  }
  const pointer = (pointerId, x, y, pointerType = 'touch') => ({
    pointerId, clientX: 10 + x / 2, clientY: 20 + y / 2, button: 0, pointerType, currentTarget: target,
  })
  return { viewer, pointer, classes, captured }
}

test('two touch pointers zoom around their moving midpoint and continue panning after release', () => {
  const { viewer, pointer, classes, captured } = gestureViewer()
  viewer.startPan(pointer(1, 100, 100))
  viewer.startPan(pointer(2, 200, 100))
  assert.deepEqual(viewer.canvas.viewportTransform, [1, 0, 0, 1, 0, 0])
  viewer.movePan(pointer(2, 300, 100))
  assert.deepEqual(viewer.canvas.viewportTransform, [2, 0, 0, 2, -100, -100])
  viewer.movePan(pointer(2, 200, 100))
  assert.deepEqual(viewer.canvas.viewportTransform, [1, 0, 0, 1, 0, 0])
  viewer.movePan(pointer(1, 120, 100))
  viewer.movePan(pointer(2, 220, 100))
  assert.ok(Math.abs(viewer.zoom - 1) < 1e-10)
  assert.ok(Math.abs(viewer.translateX - 20) < 1e-10)
  viewer.endPan(pointer(1, 120, 100))
  // Lost capture after pointerup must not terminate the remaining pointer.
  viewer.endPan(pointer(1, 120, 100))
  viewer.movePan(pointer(2, 230, 110))
  assert.ok(Math.abs(viewer.translateX - 30) < 1e-10)
  assert.ok(Math.abs(viewer.translateY - 10) < 1e-10)
  assert.equal(classes.has('viewer__viewport--panning'), true)
  viewer.endPan(pointer(2, 230, 110))
  assert.equal(classes.size, 0)
  assert.equal(viewer.activePointers.size, 0)
  assert.deepEqual(captured, [1, 2])
})

test('pinch respects the existing zoom limit and ignores unrelated pointers', () => {
  const { viewer, pointer, captured } = gestureViewer()
  viewer.startPan(pointer(1, 100, 100))
  viewer.startPan(pointer(2, 150, 100))
  viewer.startPan(pointer(3, 200, 100))
  viewer.movePan(pointer(3, 300, 100))
  viewer.endPan(pointer(3, 300, 100))
  assert.deepEqual(viewer.canvas.viewportTransform, [1, 0, 0, 1, 0, 0])
  viewer.movePan(pointer(2, 400, 100))
  assert.equal(viewer.zoom, 4)
  // The actual clamped zoom, not the requested factor, anchors the midpoint.
  assert.deepEqual(viewer.canvas.viewportTransform, [4, 0, 0, 4, -250, -300])
  viewer.movePan(pointer(2, 250, 100))
  assert.equal(viewer.zoom, 2)
  viewer.endPan(pointer(1, 100, 100))
  viewer.endPan(pointer(2, 250, 100))
  assert.deepEqual(captured, [1, 2])
})

test('mouse panning tracks only its captured pointer and controls still zoom around canvas center', () => {
  const { viewer, pointer, classes, captured } = gestureViewer()
  viewer.startPan(pointer(1, 100, 100, 'mouse'))
  viewer.startPan(pointer(2, 200, 100))
  viewer.movePan(pointer(2, 250, 100))
  viewer.endPan(pointer(2, 250, 100))
  viewer.movePan(pointer(1, 120, 130, 'mouse'))
  assert.deepEqual(viewer.canvas.viewportTransform, [1, 0, 0, 1, 20, 30])
  viewer.endPan(pointer(1, 120, 130, 'mouse'))
  viewer.movePan(pointer(1, 130, 140, 'mouse'))
  assert.deepEqual(viewer.canvas.viewportTransform, [1, 0, 0, 1, 20, 30])
  assert.equal(classes.size, 0)
  assert.deepEqual(captured, [1])
  viewer.zoomBy(2)
  assert.deepEqual(viewer.canvas.viewportTransform, [2, 0, 0, 2, -160, -90])
  viewer.resetZoom()
  assert.deepEqual(viewer.canvas.viewportTransform, [1, 0, 0, 1, 20, 30])
})
