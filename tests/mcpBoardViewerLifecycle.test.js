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
  component = (await viteServer.ssrLoadModule('/src/mcp/viewer/McpBoardViewer.vue')).default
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

test('board tool input keeps refresh unavailable until its first result arrives', () => {
  const viewer = makeViewer()
  viewer.boardRef = null
  viewer.loading = false

  component.methods.onToolInput.call(viewer, {
    detail: { arguments: { ref: { id: 'C'.repeat(22), key: 'D'.repeat(43) } } },
  })

  assert.equal(viewer.loading, true)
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

test('fit keeps board content inside the clear area beneath viewer overlays', () => {
  const viewer = makeViewer()
  viewer.canvas.getWidth = () => 1280
  viewer.canvas.getHeight = () => 800
  viewer.canvas.requestRenderAll = () => {}
  viewer.objects = [{ getBoundingRect: () => ({ left: 0, top: 0, width: 400, height: 500 }) }]

  component.methods.fitToBoard.call(viewer)

  assert.deepEqual(viewer.canvas.viewportTransform, [1.272, 0, 0, 1.272, 385.6, 88])
})

test('compact fit keeps board content clear of the stacked header and viewing controls', () => {
  const viewer = makeViewer()
  viewer.canvas.getWidth = () => 320
  viewer.canvas.getHeight = () => 740
  viewer.canvas.requestRenderAll = () => {}
  viewer.objects = [{ getBoundingRect: () => ({ left: 0, top: 0, width: 400, height: 500 }) }]

  component.methods.fitToBoard.call(viewer)

  assert.deepEqual(viewer.canvas.viewportTransform, [0.72, 0, 0, 0.72, 16, 210])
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

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

for (const state of ['newer render', 'component destruction']) {
  test(`preflight rejection disposes materialized objects after ${state}`, async () => {
    const viewer = makeViewer()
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
    if (state === 'component destruction') viewer.destroyed = true
    viewer.renderGeneration += 1
    failPreflight.reject(new Error('stale_preflight_failure'))
    await pending

    assert.equal(disposeCount, 1)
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
  const viewer = { ...component.data(), ...component.methods, themeName: 'dark', formulaRenderer: { syncInk() {} } }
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
  const viewer = { ...component.data(), ...component.methods, themeName: 'dark', formulaRenderer: { syncInk() {} } }
  const canvas = { backgroundColor: '', renderAll() {} }
  const viewerSync = []
  const editorSync = []
  viewer.formulaRenderer.syncInk = formula => viewerSync.push(formula.mathboardInkMode)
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
  test(`late publication ${outcome} cannot affect a replacement capability or release its busy state`, async () => {
    const viewer = publicationViewer()
    const oldRef = { ...viewer.boardRef }
    const first = deferred()
    const second = deferred()
    const calls = []
    const links = []
    const unknown = unknownPublication(viewer)
    viewer.host.app.callServerTool = request => {
      calls.push(request)
      return calls.length === 1 ? first.promise : second.promise
    }
    viewer.host.app.openLink = async request => { links.push(request) }

    const old = viewer.openEditableCopy()
    // Include a same-ID key change and an A -> B -> A transition.
    viewer.onToolInput({ detail: { arguments: { ref: { ...oldRef, key: 'C'.repeat(43) } } } })
    viewer.onToolInput({ detail: { arguments: { ref: oldRef } } })
    await viewer.onToolResult({ detail: { structuredContent: { document: boardDocument('Current'), version: 'R1' } } })
    const current = viewer.openEditableCopy()
    const currentStatus = viewer.status
    assert.equal(calls.length, 2)
    if (outcome === 'success') first.resolve({ structuredContent: { shareUrl: 'https://mathboard.test/#old' } })
    else if (outcome === 'unknown') first.resolve(unknown)
    else first.reject(new Error('late transport failure'))
    await old

    assert.equal(viewer.publishing, true)
    assert.equal(viewer.status, currentStatus)
    assert.equal(viewer.publicationUnknown, false)
    assert.equal(viewer.publicationRecovery, null)
    assert.equal(viewer.pendingShareUrl, '')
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
  assert.equal(viewer.publicationUnknown, true)
  assert.equal(viewer.publicationRecovery.expectedVersion, 'R1')

  await viewer.openEditableCopy()
  assert.equal(calls[1].name, 'mathboard_check_publication')
  assert.equal(calls[1].arguments.expectedVersion, 'R1')
  assert.equal(viewer.publicationUnknown, false)
  assert.equal(viewer.publicationRecovery, null)
  assert.match(viewer.status, /earlier displayed version/)
  assert.deepEqual(links, [])
})

test('late readback cannot restore a link or clear replacement publication state', async () => {
  const viewer = publicationViewer()
  const response = deferred()
  viewer.publicationUnknown = true
  viewer.publicationRecovery = unknownPublication(viewer).structuredContent.error.recovery
  viewer.host.app.callServerTool = () => response.promise
  const links = []
  viewer.host.app.openLink = async request => { links.push(request) }
  const pending = viewer.openEditableCopy()
  viewer.onToolInput({ detail: { arguments: { ref: { id: 'C'.repeat(22), key: 'D'.repeat(43) } } } })
  await viewer.onToolResult({ detail: { structuredContent: { document: boardDocument('Replacement'), version: 'R1' } } })
  viewer.publicationUnknown = true
  viewer.publicationRecovery = unknownPublication(viewer).structuredContent.error.recovery
  const recovery = viewer.publicationRecovery
  const status = viewer.status
  response.resolve({ structuredContent: { published: true, shareUrl: 'https://mathboard.test/#old' } })
  await pending

  assert.equal(viewer.publicationUnknown, true)
  assert.equal(viewer.publicationRecovery, recovery)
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
  assert.equal(viewer.pendingShareVersion, 'R1')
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
  assert.equal(viewer.publicationUnknown, false)
  assert.equal(disconnected, 1)
  assert.equal(disposed, 1)
})
