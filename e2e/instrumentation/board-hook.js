/*
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

/**
 * Playwright-only board observability. Loaded only when Vite MODE=e2e via
 * a compile-time gated dynamic import from src/main.js. Must never ship in dist/.
 */

import { snapshotObject } from '../../src/history/commandLog.js'

const E2E_MARKER = 'MATHBOARD_E2E_INSTRUMENTATION_V1'

function objectType(obj) {
  if (!obj) return null

  const names = [
    'Path',
    'Rect',
    'Circle',
    'Line',
    'IText',
    'Text',
    'Textbox',
    'Group',
    'ActiveSelection',
    'FabricImage',
    'Image',
    'MathBoardFormula',
    'MathBoardPlot',
  ]

  for (const name of names) {
    if (obj.isType?.(name)) return name
  }

  return obj.constructor?.name || null
}

function isComposite(obj) {
  if (typeof obj?.getObjects !== 'function') return false
  return Boolean(
    obj.isType?.('Group')
    || obj.isType?.('ActiveSelection')
    || obj.isType?.('MathBoardFormula')
    || obj.formulaType
    || obj.objectKind === 'plot',
  )
}

function collectVectorPaints(obj, out = []) {
  if (!obj) return out
  if (typeof obj.getObjects === 'function') {
    for (const child of obj.getObjects()) {
      collectVectorPaints(child, out)
    }
    return out
  }

  const fill = obj.fill
  const stroke = obj.stroke
  if (fill && fill !== 'none' && fill !== 'transparent') out.push(String(fill))
  if (stroke && stroke !== 'none' && stroke !== 'transparent') out.push(String(stroke))
  return out
}

function snapshotForE2e(obj, { includeChildren = true } = {}) {
  const composite = isComposite(obj)
  // snapshotObject converts ActiveSelection-local left/top to canvas plane.
  const layout = snapshotObject(obj)
  const vectorPaints = obj.formulaType ? collectVectorPaints(obj) : []

  const snapshot = {
    type: objectType(obj),
    objectKind: obj.objectKind || null,
    plotSpec: obj.objectKind === 'plot' ? structuredClone(obj.plotSpec) : null,
    plotBorder: obj.objectKind === 'plot' ? obj.getObjects().some(child => child.isType('Rect') && Boolean(child.stroke)) : null,
    plotAxisNumberCount: obj.objectKind === 'plot' ? obj.getObjects().filter(child => child.isType('Text')).length : null,
    plotBackground: obj.objectKind === 'plot' ? { fill: obj.getObjects()[0].fill, opacity: obj.getObjects()[0].opacity } : null,
    left: Number(layout.left) || 0,
    top: Number(layout.top) || 0,
    width: layout.width != null
      ? Number(layout.width)
      : (obj.width != null ? Number(obj.width) : null),
    height: layout.height != null
      ? Number(layout.height)
      : (obj.height != null ? Number(obj.height) : null),
    radius: layout.radius != null
      ? Number(layout.radius)
      : (obj.radius != null ? Number(obj.radius) : null),
    text: typeof obj.text === 'string' ? obj.text : null,
    latex: typeof obj.latex === 'string' ? obj.latex : null,
    mathboardId: typeof obj.mathboardId === 'string' ? obj.mathboardId : null,
    formulaType: typeof obj.formulaType === 'string'
      ? obj.formulaType
      : null,
    inkMode: obj.mathboardInkMode ?? null,
    stroke: typeof obj.stroke === 'string' ? obj.stroke : null,
    fill: typeof obj.fill === 'string' ? obj.fill : null,
    renderedInkIsLight: obj.mathboardRenderedInkIsLight === undefined
      ? null
      : Boolean(obj.mathboardRenderedInkIsLight),
    filterTypes: Array.isArray(obj.filters)
      ? obj.filters.map((filter) => filter?.type).filter(Boolean)
      : [],
    childCount: composite ? obj.getObjects().length : null,
    padding: obj.padding != null ? Number(obj.padding) : null,
    scaleX: layout.scaleX != null ? Number(layout.scaleX) : null,
    scaleY: layout.scaleY != null ? Number(layout.scaleY) : null,
    angle: layout.angle != null ? Number(layout.angle) : null,
    vectorPaints,
    isVectorFormula: Boolean(
      obj.formulaType
      && composite
      && (obj.getObjects?.().length || 0) > 0
      && !obj.isType?.('Image')
      && !obj.isType?.('FabricImage'),
    ),
  }

  if (includeChildren && composite) {
    snapshot.children = obj.getObjects().map((child) => (
      snapshotForE2e(child, { includeChildren: false })
    ))
  }

  return snapshot
}

function getBoardState(board) {
  const canvas = board?.canvas

  if (!canvas) {
    return {
      zoom: 1,
      viewportTransform: [1, 0, 0, 1, 0, 0],
      history: {
        length: 0,
        step: -1,
        tipType: null,
      },
      active: {
        type: null,
        selectionCount: 0,
      },
      objects: [],
    }
  }

  const history = board._boardHistory?.summary() ?? { length: 0, step: -1, tipType: null }
  const active = canvas.getActiveObject()

  const selectionCount = active
    ? (
        active.isType?.('ActiveSelection')
          ? active.getObjects().length
          : 1
      )
    : 0

  const persistence = board._persistence?.status || null

  return {
    zoom: Number(canvas.getZoom()),
    viewportTransform: [...canvas.viewportTransform],
    history,
    active: {
      type: objectType(active),
      selectionCount,
    },
    boardId: board._persistence?.boardId ?? null,
    persistence: persistence
      ? {
          state: persistence.state,
          lastSavedAt: persistence.lastSavedAt,
          error: persistence.error,
        }
      : null,
    objects: canvas.getObjects().map(snapshotForE2e),
  }
}

/**
 * @param {() => object | null | undefined} getBoard
 * @returns {() => void} uninstall
 */
function setFormulaTransform(getBoard, latex, patch) {
  const board = getBoard?.()
  const canvas = board?.canvas
  if (!canvas || !latex) return false

  const formula = canvas.getObjects().find((obj) => obj.latex === latex)
  if (!formula) return false

  formula.set(patch)
  formula.setCoords()
  canvas.requestRenderAll()
  return true
}

export function installBoardE2eHook(getBoard, bootstrapGate) {
  const analyticsEffects = []
  const snapTrace = []
  let restoreAnalytics = null
  let formulaRenderGate = null
  // Canary string must remain in dist-e2e for assert:e2e-hook (void alone is DCE'd).
  window.__MATHBOARD_E2E__ = Object.freeze({
    marker: E2E_MARKER,
    isBootstrapWaiting: () => bootstrapGate?.isWaiting() || false,
    resumeBootstrap: () => bootstrapGate?.resume(),
    getState: () => getBoardState(getBoard()),
    startSnapTrace: () => {
      const board = getBoard()
      if (!board?.canvas) return false
      board.canvas.on('before:transform', ({ transform }) => {
        snapTrace.push({
          kind: 'before',
          action: transform?.action,
          enabled: board.snapToGrid,
          tool: board.selectedTool,
          hasSession: Boolean(board._gridSnapDrag?.session),
        })
      })
      board.canvas.on('object:moving', ({ target, e }) => {
        const bounds = target?.getBoundingRect?.()
        const session = board._gridSnapDrag?.session
        snapTrace.push({
          kind: 'move',
          left: bounds?.left,
          top: bounds?.top,
          step: session?.step,
          latchX: session?.latchX,
          latchY: session?.latchY,
          active: Boolean(session),
          alt: Boolean(e?.altKey),
        })
      })
      return true
    },
    takeSnapTrace: () => snapTrace.slice(),
    // E2E-only scene geometry oracle: Fabric origins need not equal the visual bbox.
    getSceneBounds: (id) => {
      const object = getBoard()?.canvas?.getObjects().find((item) => item.mathboardId === id)
      if (!object) return null
      const { left, top, width, height } = object.getBoundingRect()
      return { left, top, width, height }
    },
    setFormulaTransform: (latex, patch) => setFormulaTransform(getBoard, latex, patch),
    flushPersistence: () => getBoard()?.flushPersistence?.(),
    createObjects: (specs, options) => getBoard().getBoardController().createMany(specs, options),
    updateObject: (id, patch) => getBoard().getBoardController().update(id, patch),
    recolorSelected: (color, options) => getBoard().recolorSelection(color, options),
    failNextDocumentChange: () => {
      const persistence = getBoard()?._persistence
      if (!persistence) return false
      const original = persistence.notifyDocumentChanged
      persistence.notifyDocumentChanged = function (...args) {
        persistence.notifyDocumentChanged = original
        throw new Error('Injected document-change failure')
      }
      return true
    },
    deleteObject: (id) => getBoard().getBoardController().delete(id),
    measureObject: (id) => getBoard().getBoardController().measure(id),
    layoutObjects: (options) => getBoard().getBoardController().layout(options),
    observeBoard: () => getBoard().getBoardController().observe(),
    startAnalyticsCapture: () => {
      if (restoreAnalytics) return true
      const analytics = getBoard()?._boardAnalytics
      if (!analytics) return false
      const original = analytics.record
      analytics.record = (effect, context) => {
        analyticsEffects.push(structuredClone({ effect, context }))
        return original(effect, context)
      }
      restoreAnalytics = () => { analytics.record = original }
      return true
    },
    takeAnalyticsEffects: () => analyticsEffects.splice(0),
    groupSelection: () => getBoard()?.groupSelection(),
    undoBoard: () => getBoard()?.undo(),
    failNextPanelRefreshForCommand: (commandType) => {
      const board = getBoard()
      if (!board) return false
      const original = board.refreshSelectionPanel
      board.refreshSelectionPanel = function (...args) {
        if (this._boardHistory.summary().tipType === commandType) {
          this.refreshSelectionPanel = original
          throw new Error('Injected post-commit panel failure')
        }
        return original.apply(this, args)
      }
      return true
    },
    holdFormulaRenders: () => {
      if (formulaRenderGate) return false
      const renderer = getBoard()?._formulaRenderer
      if (!renderer) return false
      const original = renderer.render
      const pending = []
      renderer.render = async function (...args) {
        const formula = await original.apply(this, args)
        return new Promise((resolve) => {
          pending.push({ release: () => resolve(formula), released: false })
        })
      }
      formulaRenderGate = { renderer, original, pending }
      return true
    },
    pendingFormulaRenders: () => formulaRenderGate?.pending.length || 0,
    releaseFormulaRender: (index) => {
      const entry = formulaRenderGate?.pending[index]
      if (!entry || entry.released) return false
      entry.released = true
      entry.release()
      return true
    },
  })

  return () => {
    restoreAnalytics?.()
    if (formulaRenderGate) formulaRenderGate.renderer.render = formulaRenderGate.original
    delete window.__MATHBOARD_E2E__
  }
}
