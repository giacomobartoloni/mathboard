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

test('board tool input keeps refresh unavailable until its first result arrives', () => {
  const viewer = makeViewer()
  viewer.boardRef = null
  viewer.loading = false

  component.methods.onToolInput.call(viewer, {
    detail: { arguments: { ref: { id: 'C'.repeat(22), key: 'D'.repeat(43) } } },
  })

  assert.equal(viewer.loading, true)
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
  component.methods.applyThemeToObjects.call(viewer, canvas, viewerObjects)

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
